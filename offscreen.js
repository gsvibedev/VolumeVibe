/**
 * VolumeVibe Offscreen Audio Processor
 * 
 * Handles Web Audio API processing for per-tab audio enhancement.
 * Runs in a persistent offscreen document to maintain audio processing
 * even when the popup is closed.
 */

// Debug flag for non-critical logs
const DEBUG = false;
const debugLog = (...args) => { if (DEBUG) console.log(...args); };

debugLog('VolumeVibe Offscreen: Audio processor starting...');

/**
 * Storage for active audio pipelines per tab
 * @type {Object.<number, Object>}
 */
const audioPipelines = {};

/**
 * Best-effort: ensure AudioContext is running for a given tab's pipeline
 * (Some environments may suspend contexts; resume without blocking.)
 * @param {number} tabId
 */
function ensureAudioContextActive(tabId) {
  const p = audioPipelines[tabId];
  try {
    if (p && p.audioContext && p.audioContext.state === 'suspended') {
      p.audioContext.resume().catch(() => {});
    }
  } catch (_) {
    // non-fatal
  }
}

/**
 * Target RMS level for automatic gain control
 */
const TARGET_RMS = 0.3;

/**
 * Whitelist of allowed node/parameter combinations for adjustments
 * Prevents arbitrary property access on pipeline object
 */
const ALLOWED_NODE_PARAMS = {
  normalizer: new Set(['threshold']),
  gainNode: new Set(['gain']),
  stereoPanner: new Set(['pan'])
};

/**
 * Listen for messages from background script
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  debugLog('VolumeVibe Offscreen: Received message:', message.type, message);
  
  try {
    if (message.type === 'start-audio-processing') {
      // Validate payload
      if (typeof message.tabId !== 'number' || !message.streamId || typeof message.streamId !== 'string') {
        sendResponse({ success: false, error: 'Invalid start-audio-processing payload' });
        return true;
      }
      setupAudioPipelineFromStreamId(message.tabId, message.streamId)
        .then(result => {
          debugLog('VolumeVibe Offscreen: Setup result:', result);
          sendResponse(result);
        })
        .catch(error => {
          console.error('VolumeVibe Offscreen: Setup failed:', error);
          sendResponse({ success: false, error: error.message });
        });
      
    } else if (message.type === 'resume-and-reapply') {
      // Resume context if suspended and reapply last known settings for the tab
      (async () => {
        try {
          const result = await reapplySavedParameters(message.tabId);
          sendResponse(result);
        } catch (e) {
          console.error('VolumeVibe Offscreen: resume-and-reapply error:', e);
          sendResponse({ success: false, error: e.message });
        }
      })();
      
    } else if (message.type === 'adjust-feature') {
      // Basic validation and allowlist enforcement
      if (typeof message.tabId !== 'number' || typeof message.node !== 'string' || typeof message.param !== 'string') {
        sendResponse({ success: false, error: 'Invalid adjust-feature payload' });
        return true;
      }
      if (!ALLOWED_NODE_PARAMS[message.node] || !ALLOWED_NODE_PARAMS[message.node].has(message.param)) {
        sendResponse({ success: false, error: 'Disallowed node/param' });
        return true;
      }
      const result = adjustAudioParameter(message.tabId, message.node, message.param, message.value);
      sendResponse(result);
      
    } else if (message.type === 'adjust-volume-relative') {
      // Validate payload and clamp adjustment
      if (typeof message.tabId !== 'number') {
        sendResponse({ success: false, error: 'Invalid adjust-volume-relative payload' });
        return true;
      }
      let adj = message.adjustment;
      if (typeof adj !== 'number') {
        const parsed = Number(adj);
        if (Number.isNaN(parsed)) {
          sendResponse({ success: false, error: 'Invalid adjustment value' });
          return true;
        }
        adj = parsed;
      }
      adj = Math.max(-1.0, Math.min(1.0, adj));
      const result = adjustVolumeRelative(message.tabId, adj);
      sendResponse(result);
      
    } else if (message.type === 'cleanup-pipeline') {
      const result = dismantleAudioPipeline(message.tabId);
      sendResponse(result);
      
    } else {
      debugLog('VolumeVibe Offscreen: Unknown message type:', message.type);
      sendResponse({ success: false, error: 'Unknown message type' });
    }
  } catch (error) {
    console.error('VolumeVibe Offscreen: Error handling message:', error);
    sendResponse({ success: false, error: error.message });
  }
  
  return true; // Keep message channel open for async response
});

/**
 * Sets up complete Web Audio API pipeline for a tab using stream ID
 * @param {number} tabId - Chrome tab ID
 * @param {string} streamId - Media stream ID from tabCapture
 * @returns {Promise<Object>} Success/failure result
 */
async function setupAudioPipelineFromStreamId(tabId, streamId) {
  debugLog(`VolumeVibe Offscreen: Setting up audio pipeline for tab ${tabId} with stream ID:`, streamId);
  
  // Guard against invalid streamId
  if (!streamId || typeof streamId !== 'string') {
    return {
      success: false,
      error: 'Invalid or missing streamId'
    };
  }

  // Clean up any existing pipeline for this tab
  if (audioPipelines[tabId]) {
    debugLog('VolumeVibe Offscreen: Cleaning up existing pipeline for tab:', tabId);
    dismantleAudioPipeline(tabId);
  }
  
  try {
    // Get MediaStream from stream ID using getUserMedia
    debugLog('VolumeVibe Offscreen: Getting MediaStream from stream ID...');
    const mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId
        }
      }
    });
    
    debugLog('VolumeVibe Offscreen: MediaStream obtained:', mediaStream);
    
    // Create audio context and source
    const audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(mediaStream);
    
    debugLog('VolumeVibe Offscreen: AudioContext created, sample rate:', audioContext.sampleRate);
    
    // Create audio processing nodes in order:
    // Source -> Limiter -> Gain -> Normalizer -> Secondary Normalizer -> Compressor -> Stereo Panner -> Destination
    
    // 1. Safety limiter to prevent clipping (more transparent)
    const limiter = audioContext.createDynamicsCompressor();
    limiter.threshold.value = -0.5; // Only catch true peaks near 0 dBFS
    limiter.ratio.value = 20;       // Hard limiting
    limiter.attack.value = 0.002;   // Very fast attack
    limiter.release.value = 0.02;   // Fast release
    limiter.knee.value = 1;         // Slight knee for transparency
    
    // 2. Main gain control (volume) - Start with lower gain to compensate for processing chain
    const gainNode = audioContext.createGain();
    gainNode.gain.value = 0.7; // Compensate for compressor makeup gain to achieve neutral 100%
    
    // 3. Primary normalizer (disabled by default - threshold at minimum)
    const normalizer = audioContext.createDynamicsCompressor();
    normalizer.threshold.value = -30;  // Minimum threshold (effectively disabled)
    normalizer.ratio.value = 1;        // No compression ratio (neutral)
    normalizer.attack.value = 0.003;   // Fast attack to catch peaks
    normalizer.release.value = 0.1;    // Medium release
    normalizer.knee.value = 5;         // Soft knee for smoother compression
    
    // 4. Secondary normalizer (completely disabled to avoid interference)
    const secondaryNormalizer = audioContext.createDynamicsCompressor();
    secondaryNormalizer.threshold.value = -100; // Very low threshold (effectively disabled)
    secondaryNormalizer.ratio.value = 1;        // No compression ratio (neutral)
    secondaryNormalizer.attack.value = 0.01;    // Slower attack
    secondaryNormalizer.release.value = 0.2;    // Medium release
    secondaryNormalizer.knee.value = 10;        // Soft knee
    
    // 5. Final compressor (minimal by default)
    const compressor = audioContext.createDynamicsCompressor();
    compressor.threshold.value = -24; // Standard threshold
    compressor.ratio.value = 2;       // Minimal compression ratio for neutral sound
    compressor.attack.value = 0.01;   // Medium attack
    compressor.release.value = 0.25;  // Standard release
    compressor.knee.value = 8;        // Soft knee
    
    // 6. Stereo panner for stereo width control
    const stereoPanner = audioContext.createStereoPanner();
    stereoPanner.pan.value = 0; // Center position
    
    // 7. Makeup gain for automatic gain control (reduced for neutral sound)
    const makeupGain = audioContext.createGain();
    makeupGain.gain.value = 1.0; // Neutral makeup gain
    
    // 8. Analyser for RMS measurement and AGC
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    
    // Connect the audio chain
    source
      .connect(limiter)
      .connect(gainNode)
      .connect(normalizer)
      .connect(secondaryNormalizer)
      .connect(compressor)
      .connect(stereoPanner)
      .connect(makeupGain)
      .connect(analyser)
      .connect(audioContext.destination);
    
    debugLog('VolumeVibe Offscreen: Audio chain connected successfully');
    
    // Store pipeline data
    audioPipelines[tabId] = {
      audioContext,
      mediaStream,
      source,
      limiter,
      gainNode,
      normalizer,
      secondaryNormalizer,
      compressor,
      stereoPanner,
      makeupGain,
      analyser,
      streamId,
      agcInterval: null,
      agcEnabled: false,
      normalizerActive: false,
      // Track user's intended overall volume independent of normalization compensation
      userVolumeFactor: gainNode.gain.value * makeupGain.gain.value,
      // Current normalization compensation multiplier (1.0 = no added makeup)
      normalizerComp: 1.0,
      // Interval for dynamic anti-boost compensation loop
      normalizerCompInterval: null,
      // Persist last-applied parameters so we can reapply them on resume/focus
      savedParams: {
        volume: 1.0,
        stereoWidth: 0.0,
        normalizerThreshold: 0
      }
    };
    
    // Start automatic gain control loop
    startAutomaticGainControl(tabId);
    
    // Best-effort: immediately reapply any saved settings for this tab (from memory or session storage)
    try {
      await reapplySavedParameters(tabId);
    } catch (e) {
      console.warn('VolumeVibe Offscreen: Initial reapply of saved parameters failed (non-fatal):', e);
    }
    
    debugLog(`VolumeVibe Offscreen: Pipeline created successfully for tab ${tabId}`);
    
    // Notify popup/background that audio pipeline is ready so presets can be applied immediately
    try {
      chrome.runtime.sendMessage({ type: 'audio-ready', tabId });
      debugLog(`VolumeVibe Offscreen: Sent 'audio-ready' for tab ${tabId}`);
    } catch (notifyError) {
      console.warn('VolumeVibe Offscreen: Failed to send audio-ready message:', notifyError);
    }
    
    return {
      success: true,
      message: `Audio pipeline created for tab ${tabId}`,
      sampleRate: audioContext.sampleRate,
      streamId: streamId
    };
    
  } catch (error) {
    console.error('VolumeVibe Offscreen: Failed to setup audio pipeline:', error);
    return {
      success: false,
      error: `Failed to setup audio pipeline: ${error.message}`
    };
  }
}

/**
 * Reapplies last known settings to the audio pipeline for a tab and resumes context.
 * Falls back to session storage and then neutral defaults if not found.
 * @param {number} tabId
 * @returns {Promise<Object>} Success/failure result
 */
async function reapplySavedParameters(tabId) {
  const pipeline = audioPipelines[tabId];
  if (!pipeline) {
    return { success: false, error: `No active pipeline for tab ${tabId}` };
  }
  try {
    // Ensure audio context is running
    ensureAudioContextActive(tabId);

    // Prefer in-memory saved params
    let { volume, stereoWidth, normalizerThreshold } = pipeline.savedParams || {};

    // If missing, try session storage (set by popup)
    if (!Number.isFinite(volume) || !Number.isFinite(stereoWidth) || !Number.isFinite(normalizerThreshold)) {
      try {
        const sessionKey = `tabSettings_${tabId}`;
        const data = await chrome.storage.session.get(sessionKey);
        const s = data?.[sessionKey] || {};
        if (Number.isFinite(s.volume)) volume = s.volume;
        if (Number.isFinite(s.stereoWidth)) stereoWidth = s.stereoWidth;
        if (Number.isFinite(s.normalizerThreshold)) normalizerThreshold = s.normalizerThreshold;
      } catch (_) {
        // ignore session storage errors, try local fallback next
      }
    }

    // If still missing, try local storage fallback used by popup when session is unavailable
    if (!Number.isFinite(volume) || !Number.isFinite(stereoWidth) || !Number.isFinite(normalizerThreshold)) {
      try {
        const localKey = `session_tabSettings_${tabId}`;
        const dataLocal = await chrome.storage.local.get(localKey);
        const s2 = dataLocal?.[localKey] || {};
        if (!Number.isFinite(volume) && Number.isFinite(s2.volume)) volume = s2.volume;
        if (!Number.isFinite(stereoWidth) && Number.isFinite(s2.stereoWidth)) stereoWidth = s2.stereoWidth;
        if (!Number.isFinite(normalizerThreshold) && Number.isFinite(s2.normalizerThreshold)) normalizerThreshold = s2.normalizerThreshold;
      } catch (_) {
        // ignore local fallback errors
      }
    }

    // Defaults if still undefined
    if (!Number.isFinite(volume)) volume = 1.0;
    if (!Number.isFinite(stereoWidth)) stereoWidth = 0.0;
    if (!Number.isFinite(normalizerThreshold)) normalizerThreshold = 0;

    // Apply in a stable order: normalizer -> volume -> stereo
    const r1 = adjustAudioParameter(tabId, 'normalizer', 'threshold', normalizerThreshold);
    const r2 = adjustAudioParameter(tabId, 'gainNode', 'gain', volume);
    const r3 = adjustAudioParameter(tabId, 'stereoPanner', 'pan', stereoWidth);

    const ok = r1?.success !== false && r2?.success !== false && r3?.success !== false;
    if (ok) {
      // Update in-memory cache
      pipeline.savedParams = { volume, stereoWidth, normalizerThreshold };
      return { success: true, message: 'Reapplied saved parameters', details: { volume, stereoWidth, normalizerThreshold } };
    }
    return { success: false, error: 'One or more parameters failed to reapply', details: { r1, r2, r3 } };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

/**
 * Starts automatic gain control for a tab's audio pipeline
 * @param {number} tabId - Chrome tab ID
 */
function startAutomaticGainControl(tabId) {
  const pipeline = audioPipelines[tabId];
  if (!pipeline || !pipeline.analyser || !pipeline.makeupGain) {
    return;
  }
  
  const analyser = pipeline.analyser;
  const makeupGain = pipeline.makeupGain;
  const dataArray = new Uint8Array(analyser.frequencyBinCount);
  
  // AGC loop - runs every 100ms
  pipeline.agcInterval = setInterval(() => {
    // If AGC is disabled (e.g., normalizer active), do nothing
    if (!pipeline.agcEnabled) return;
    
    analyser.getByteFrequencyData(dataArray);
    
    // Calculate RMS
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
      const v = dataArray[i] / 255;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / dataArray.length);
    
    // Target RMS value for comfortable listening
    const targetGain = TARGET_RMS / rms;
    const adjustedGain = Math.max(0.1, Math.min(3.0, targetGain)); // Clamp between 0.1x and 3.0x
    
    // Smooth the adjustment
    const smoothingFactor = 0.05;
    const newGain = makeupGain.gain.value + (adjustedGain - makeupGain.gain.value) * smoothingFactor;
    
    makeupGain.gain.setValueAtTime(newGain, pipeline.audioContext.currentTime);
  }, 100);
}

/**
 * Adjusts audio parameter for a specific tab
 * @param {number} tabId - Chrome tab ID
 * @param {string} node - Audio node name
 * @param {string} param - Parameter name
 * @param {number} value - New parameter value
 * @returns {Object} Success/failure result
 */
function adjustAudioParameter(tabId, node, param, value) {
  debugLog(`VolumeVibe Offscreen: adjustAudioParameter called - tabId: ${tabId}, node: ${node}, param: ${param}, value: ${value}`);
  
  const pipeline = audioPipelines[tabId];
  if (!pipeline) {
    debugLog(`VolumeVibe Offscreen: No active pipeline for tab ${tabId}. Available pipelines:`, Object.keys(audioPipelines));
    return { success: false, error: `No active pipeline for tab ${tabId}` };
  }
  
  try {
    // Best-effort: wake audio context if suspended
    ensureAudioContextActive(tabId);

    // Basic type hardening
    if (typeof value !== 'number') {
      const parsed = Number(value);
      if (Number.isNaN(parsed)) {
        return { success: false, error: 'Invalid value type' };
      }
      value = parsed;
    }

    // Enforce allowlisted node/param pairs only
    if (!ALLOWED_NODE_PARAMS[node] || !ALLOWED_NODE_PARAMS[node].has(param)) {
      return { success: false, error: 'Disallowed node/param' };
    }

    const audioNode = pipeline[node];
    if (!audioNode) {
      console.error(`VolumeVibe Offscreen: Audio node '${node}' not found for tab ${tabId}`);
      return { success: false, error: `Audio node '${node}' not found` };
    }
    const parameter = audioNode[param];
    if (!parameter) {
      console.error(`VolumeVibe Offscreen: Parameter '${param}' not found on node '${node}' for tab ${tabId}`);
      return { success: false, error: `Parameter '${param}' not found on node '${node}'` };
    }
    
    const oldValue = parameter.value;
    
    // Special handling for normalizer - convert 0-100 scale to audio parameters
    if (node === 'normalizer' && param === 'threshold') {
      // Clamp input value to 0-100 range
      value = Math.max(0, Math.min(100, value));
      
      if (value <= 0) {
        // At 0, completely bypass normalizer by disconnecting it
        debugLog(`VolumeVibe Offscreen: Normalizer at 0, bypassing completely`);

        // Use user-intended volume baseline when disabling normalizer
        const userVol = Math.max(0, Math.min(6.0, pipeline.userVolumeFactor || 1.0));
        // Disable AGC; do not let AGC fight user volume even when normalizer is off
        pipeline.agcEnabled = false;
        // Track normalizer state
        pipeline.normalizerActive = false;
        pipeline.normalizerComp = 1.0;
        // Stop dynamic compensation loop if running
        try {
          if (pipeline.normalizerCompInterval) {
            clearInterval(pipeline.normalizerCompInterval);
            pipeline.normalizerCompInterval = null;
          }
        } catch (_) {}

        // Restore downstream compressor to defaults (light touch)
        try {
          pipeline.compressor.threshold.setValueAtTime(-24, pipeline.audioContext.currentTime);
          pipeline.compressor.ratio.setValueAtTime(2, pipeline.audioContext.currentTime);
          pipeline.compressor.attack.setValueAtTime(0.01, pipeline.audioContext.currentTime);
          pipeline.compressor.release.setValueAtTime(0.25, pipeline.audioContext.currentTime);
          pipeline.compressor.knee.setValueAtTime(8, pipeline.audioContext.currentTime);
        } catch (e) {
          console.warn('VolumeVibe Offscreen: Failed to restore compressor defaults:', e);
        }
        
        // Disconnect normalizer from the chain
        pipeline.gainNode.disconnect();
        pipeline.normalizer.disconnect();
        pipeline.secondaryNormalizer.disconnect();
        
        // Connect directly: gainNode -> compressor (skip both normalizers)
        pipeline.gainNode.connect(pipeline.compressor);

        // Apply baseline: pre-normalizer gain = userVolumeFactor, post makeup = 1.0
        try {
          pipeline.gainNode.gain.setValueAtTime(userVol, pipeline.audioContext.currentTime);
          pipeline.makeupGain.gain.setValueAtTime(1.0, pipeline.audioContext.currentTime);
        } catch (e) {
          console.warn('VolumeVibe Offscreen: Failed to transfer makeup to gain when disabling normalizer:', e);
        }
        
      } else {
        // Re-enable normalizer in the chain if it was bypassed
        debugLog(`VolumeVibe Offscreen: Re-enabling normalizer in chain`);
        
        // Safely reconnect the full chain: gainNode -> normalizer -> secondaryNormalizer -> compressor
        try {
          pipeline.gainNode.disconnect();
          pipeline.normalizer.disconnect();
          pipeline.secondaryNormalizer.disconnect();
          
          pipeline.gainNode.connect(pipeline.normalizer);
          pipeline.normalizer.connect(pipeline.secondaryNormalizer);
          pipeline.secondaryNormalizer.connect(pipeline.compressor);
        } catch (e) {
          console.warn('VolumeVibe Offscreen: Chain reconnection warning:', e);
        }
        
        // Convert 0-100 scale to audio parameters
        // 0 = no compression (bypassed), 100 = maximum compression
        // Threshold mapping: higher UI value => LOWER threshold (more compression)
        // 0% -> -12 dB (unused when bypassed); 100% -> -30 dB (very low)
        const audioThreshold = -12 - (value / 100) * 18; // Maps 0->-12 dB, 100->-30 dB
        
        // Ratio: reasonable scaling for musical content
        // 0% -> 1:1 (no compression), 100% -> 8:1 (strong but musical compression)
        const audioRatio = 1 + (value / 100) * 7; // Maps 0->1, 100->8
        
        // Set both threshold and ratio
        // Use direct value assignment for immediate reflect in logs
        pipeline.normalizer.threshold.value = audioThreshold;
        pipeline.normalizer.ratio.value = audioRatio;
        
        // Disable AGC when normalizer is active so effect is audible
        pipeline.agcEnabled = false;

        // Track normalizer state
        pipeline.normalizerActive = true;
        
        // Preserve perceived loudness relative to user's baseline; no static makeup
        try {
          const base = Math.max(0, Math.min(6.0, pipeline.userVolumeFactor || 1.0));
          const compensation = 1.0; // no static boost
          pipeline.normalizerComp = compensation;
          pipeline.gainNode.gain.setValueAtTime(1.0, pipeline.audioContext.currentTime);
          pipeline.makeupGain.gain.setValueAtTime(base * compensation, pipeline.audioContext.currentTime);
        } catch (e) {
          console.warn('VolumeVibe Offscreen: Failed to transfer gain to makeup when enabling normalizer:', e);
        }

        // Start dynamic anti-boost loop based on actual gain reduction
        try {
          if (pipeline.normalizerCompInterval) {
            clearInterval(pipeline.normalizerCompInterval);
            pipeline.normalizerCompInterval = null;
          }
          pipeline.normalizerCompInterval = setInterval(() => {
            try {
              if (!pipeline.normalizerActive) return;
              const reduction = typeof pipeline.normalizer.reduction === 'number' ? pipeline.normalizer.reduction : 0;
              const R = Math.max(0, -reduction); // positive dB amount of reduction
              const strength = Math.max(0, Math.min(1, (pipeline.savedParams?.normalizerThreshold || 0) / 100));
              // Anti-boost coefficient: ~0.22 dB pad per dB reduction, scaled by slider strength
              const k = 0.22;
              const maxPadDb = 4.0; // cap pad
              const padDb = Math.min(R * k * strength, maxPadDb * strength);
              const comp = Math.pow(10, -padDb / 20);
              pipeline.normalizerComp = comp;
              pipeline.makeupGain.gain.setValueAtTime(pipeline.userVolumeFactor * comp, pipeline.audioContext.currentTime);
            } catch (inner) {
              // no-op
            }
          }, 100);
        } catch (e) {
          console.warn('VolumeVibe Offscreen: Failed to start dynamic compensation loop:', e);
        }
        
        // Engage output limiter to prevent clipping after normalization/makeup
        try {
          pipeline.compressor.threshold.setValueAtTime(-1, pipeline.audioContext.currentTime);
          pipeline.compressor.ratio.setValueAtTime(20, pipeline.audioContext.currentTime);
          pipeline.compressor.attack.setValueAtTime(0.003, pipeline.audioContext.currentTime);
          pipeline.compressor.release.setValueAtTime(0.02, pipeline.audioContext.currentTime);
          pipeline.compressor.knee.setValueAtTime(1, pipeline.audioContext.currentTime);
        } catch (e) {
          console.warn('VolumeVibe Offscreen: Failed to neutralize compressor:', e);
        }
        
        debugLog(`VolumeVibe Offscreen: Normalizer strength=${value}%, threshold=${audioThreshold.toFixed(1)}dB, ratio=${audioRatio.toFixed(2)}, makeupGain=${pipeline.makeupGain.gain.value.toFixed(2)}`);
      }
      // Persist saved parameter
      try { pipeline.savedParams.normalizerThreshold = value; } catch (_) {}
    } else if (node === 'gainNode' && param === 'gain') {
      // Clamp desired output volume (0x to 6x)
      const clamped = Math.max(0, Math.min(6.0, value));

      // Disable AGC so it doesn't counteract user volume choice
      pipeline.agcEnabled = false;

      if (pipeline.normalizerActive) {
        // With normalizer ON, keep pre-normalizer gain neutral; apply user's volume on makeup with compensation
        pipeline.userVolumeFactor = clamped;
        pipeline.gainNode.gain.setValueAtTime(1.0, pipeline.audioContext.currentTime);
        pipeline.makeupGain.gain.setValueAtTime(pipeline.userVolumeFactor * (pipeline.normalizerComp || 1.0), pipeline.audioContext.currentTime);

        // Ensure output limiter is engaged when boosting with normalizer active
        if (clamped > 1.0) {
          try {
            pipeline.compressor.threshold.setValueAtTime(-1, pipeline.audioContext.currentTime);
            pipeline.compressor.ratio.setValueAtTime(20, pipeline.audioContext.currentTime);
            pipeline.compressor.attack.setValueAtTime(0.003, pipeline.audioContext.currentTime);
            pipeline.compressor.release.setValueAtTime(0.02, pipeline.audioContext.currentTime);
            pipeline.compressor.knee.setValueAtTime(1, pipeline.audioContext.currentTime);
          } catch (e) {
            console.warn('VolumeVibe Offscreen: Failed to neutralize compressor on boost (normalizer active):', e);
          }
        }
      } else {
        // Normalizer OFF: adjust pre-normalizer gain directly, update baseline
        pipeline.userVolumeFactor = clamped;
        parameter.setValueAtTime(pipeline.userVolumeFactor, pipeline.audioContext.currentTime);
        // Keep post-normalizer makeup neutral
        pipeline.makeupGain.gain.setValueAtTime(1.0, pipeline.audioContext.currentTime);

        // If boosting above 1.0, neutralize downstream compressor so it doesn't undo the boost
        if (clamped > 1.0) {
          try {
            pipeline.compressor.threshold.setValueAtTime(0, pipeline.audioContext.currentTime);
            pipeline.compressor.ratio.setValueAtTime(1, pipeline.audioContext.currentTime);
            pipeline.compressor.attack.setValueAtTime(0.005, pipeline.audioContext.currentTime);
            pipeline.compressor.release.setValueAtTime(0.2, pipeline.audioContext.currentTime);
            pipeline.compressor.knee.setValueAtTime(12, pipeline.audioContext.currentTime);
          } catch (e) {
            console.warn('VolumeVibe Offscreen: Failed to neutralize compressor on boost:', e);
          }
        } else {
          // If not boosting and normalizer is not active, restore compressor defaults
          if (!pipeline.normalizerActive) {
            try {
              pipeline.compressor.threshold.setValueAtTime(-24, pipeline.audioContext.currentTime);
              pipeline.compressor.ratio.setValueAtTime(2, pipeline.audioContext.currentTime);
              pipeline.compressor.attack.setValueAtTime(0.01, pipeline.audioContext.currentTime);
              pipeline.compressor.release.setValueAtTime(0.25, pipeline.audioContext.currentTime);
              pipeline.compressor.knee.setValueAtTime(8, pipeline.audioContext.currentTime);
            } catch (e) {
              console.warn('VolumeVibe Offscreen: Failed to restore compressor defaults on unboost:', e);
            }
          }
        }
      }
      // Persist saved parameter (store requested value, not clamped? store clamped to reflect actual)
      try { pipeline.savedParams.volume = clamped; } catch (_) {}

    } else if (node === 'stereoPanner' && param === 'pan') {
      // Clamp stereo pan to [-1.0, 1.0]
      const clampedPan = Math.max(-1.0, Math.min(1.0, value));
      try {
        parameter.setValueAtTime(clampedPan, pipeline.audioContext.currentTime);
      } catch (e) {
        console.warn('VolumeVibe Offscreen: Failed setting stereo pan:', e);
        return { success: false, error: 'Failed to set stereo pan' };
      }
      // Persist saved parameter
      try { pipeline.savedParams.stereoWidth = clampedPan; } catch (_) {}

    } else {
      // Set the parameter value with smooth transition for all other nodes
      try {
        parameter.setValueAtTime(value, pipeline.audioContext.currentTime);
      } catch (e) {
        console.warn('VolumeVibe Offscreen: Failed to set param value:', e);
        return { success: false, error: 'Failed to set parameter' };
      }
    }
    
    debugLog(`VolumeVibe Offscreen: Successfully adjusted ${node}.${param} from ${oldValue} to ${value} for tab ${tabId}`);
    
    // Enhanced response for normalizer to avoid unit confusion in logs
    if (node === 'normalizer' && param === 'threshold') {
      const isActive = !!pipeline.normalizerActive;
      const thresholdDb = isActive ? pipeline.normalizer.threshold.value : null;
      const ratio = isActive ? pipeline.normalizer.ratio.value : null;
      const reductionDb = isActive ? pipeline.normalizer.reduction : null;
      return {
        success: true,
        message: `Parameter adjusted: ${node}.${param} = ${value}`,
        oldValue: oldValue,
        newValue: value,
        actualValue: thresholdDb, // Report dB when active; null when bypassed
        normalizerActive: isActive,
        thresholdDb: thresholdDb,
        ratio: ratio,
        reductionDb: reductionDb
      };
    }
    
    // Default response for other parameters
    return {
      success: true,
      message: `Parameter adjusted: ${node}.${param} = ${value}`,
      oldValue: oldValue,
      newValue: value,
      actualValue: parameter.value
    };
    
  } catch (error) {
    console.error(`VolumeVibe Offscreen: Error adjusting parameter for tab ${tabId}:`, error);
    return { success: false, error: error.message };
  }
}

/**
 * Adjusts volume relatively (for keyboard shortcuts)
 * @param {number} tabId - Chrome tab ID
 * @param {number} adjustment - Volume adjustment (-1.0 to 1.0)
 * @returns {Object} Success/failure result
 */
function adjustVolumeRelative(tabId, adjustment) {
  const pipeline = audioPipelines[tabId];
  if (!pipeline || !pipeline.gainNode) {
    return { success: false, error: `No active pipeline for tab ${tabId}` };
  }
  // Best-effort: ensure context is active before reading/setting params
  try { ensureAudioContextActive(tabId); } catch (_) {}
  
  // Clamp adjustment to [-1.0, 1.0]
  if (typeof adjustment !== 'number') {
    const parsed = Number(adjustment);
    adjustment = Number.isNaN(parsed) ? 0 : parsed;
  }
  adjustment = Math.max(-1.0, Math.min(1.0, adjustment));

  const currentGain = pipeline.normalizerActive ? pipeline.makeupGain.gain.value : pipeline.gainNode.gain.value;
  const newGain = Math.max(0, Math.min(6.0, currentGain + adjustment));
  
  // Route via gainNode to respect allowlist; adjustAudioParameter will
  // internally map to makeupGain when normalizer is active.
  return adjustAudioParameter(tabId, 'gainNode', 'gain', newGain);
}

/**
 * Dismantles audio pipeline for a tab and frees resources
 * @param {number} tabId - Chrome tab ID
 * @returns {Object} Success/failure result
 */
function dismantleAudioPipeline(tabId) {
  debugLog(`VolumeVibe Offscreen: Dismantling audio pipeline for tab ${tabId}`);
  
  const pipeline = audioPipelines[tabId];
  if (!pipeline) {
    debugLog(`VolumeVibe Offscreen: No pipeline to dismantle for tab ${tabId}`);
    return { success: true, message: 'No pipeline existed' };
  }
  
  try {
    // Stop AGC interval
    if (pipeline.agcInterval) {
      clearInterval(pipeline.agcInterval);
      pipeline.agcInterval = null;
    }
    
    // Disconnect all nodes (defensively)
    try { pipeline.source && pipeline.source.disconnect(); } catch (_) {}
    try { pipeline.limiter && pipeline.limiter.disconnect(); } catch (_) {}
    try { pipeline.gainNode && pipeline.gainNode.disconnect(); } catch (_) {}
    try { pipeline.normalizer && pipeline.normalizer.disconnect(); } catch (_) {}
    try { pipeline.secondaryNormalizer && pipeline.secondaryNormalizer.disconnect(); } catch (_) {}
    try { pipeline.compressor && pipeline.compressor.disconnect(); } catch (_) {}
    try { pipeline.stereoPanner && pipeline.stereoPanner.disconnect(); } catch (_) {}
    try { pipeline.makeupGain && pipeline.makeupGain.disconnect(); } catch (_) {}
    try { pipeline.analyser && pipeline.analyser.disconnect(); } catch (_) {}
    
    // Stop media stream tracks
    if (pipeline.mediaStream) {
      pipeline.mediaStream.getTracks().forEach(track => {
        track.stop();
      });
    }
    
    // Close audio context
    if (pipeline.audioContext && pipeline.audioContext.state !== 'closed') {
      pipeline.audioContext.close().catch(error => {
        console.error('VolumeVibe Offscreen: Error closing audio context:', error);
      });
    }
    
    // Null out references to help GC
    pipeline.source = null;
    pipeline.limiter = null;
    pipeline.gainNode = null;
    pipeline.normalizer = null;
    pipeline.secondaryNormalizer = null;
    pipeline.compressor = null;
    pipeline.stereoPanner = null;
    pipeline.makeupGain = null;
    pipeline.analyser = null;
    pipeline.mediaStream = null;
    pipeline.audioContext = null;

    // Remove from storage
    delete audioPipelines[tabId];
    
    debugLog(`VolumeVibe Offscreen: Pipeline dismantled successfully for tab ${tabId}`);
    
    return {
      success: true,
      message: `Pipeline dismantled for tab ${tabId}`
    };
    
  } catch (error) {
    console.error(`VolumeVibe Offscreen: Error dismantling pipeline for tab ${tabId}:`, error);
    return { success: false, error: error.message };
  }
}

debugLog('VolumeVibe Offscreen: Audio processor initialized, ready to handle audio pipelines');