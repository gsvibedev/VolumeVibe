/**
 * VolumeVibe Background Service Worker
 * 
 * Manages offscreen document lifecycle, handles tab events, and routes messages
 * between popup and audio processing logic.
 */

const DEBUG = false;
function debugLog(...args) { if (DEBUG) console.log(...args); }
debugLog('VolumeVibe Background: Service worker starting...');

/**
 * Creates offscreen document if it doesn't exist
 * @returns {Promise<void>}
 */
async function createOffscreenDocument() {
  debugLog('VolumeVibe Background: Checking for existing offscreen document...');
  
  if (await chrome.offscreen.hasDocument()) {
    debugLog('VolumeVibe Background: Offscreen document already exists');
    return;
  }
  
  debugLog('VolumeVibe Background: Creating new offscreen document...');
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Required for persistent Web Audio API processing of tab audio streams'
  });
  debugLog('VolumeVibe Background: Offscreen document created successfully');
}

/**
 * Handles incoming messages from popup and routes to offscreen document
 */
chrome.runtime.onMessage.addListener(async (message, sender, sendResponse) => {
  debugLog('VolumeVibe Background: Received message:', message.type, message);
  
  try {
    await createOffscreenDocument();
    
    const allowedTypes = new Set([
      'start-audio-processing',
      'adjust-feature',
      'adjust-volume-relative',
      'cleanup-pipeline',
      'resume-and-reapply'
    ]);

    if (!allowedTypes.has(message?.type)) {
      console.warn('VolumeVibe Background: Rejected unknown/disallowed message type:', message?.type);
      sendResponse({ success: false, error: 'Disallowed message type' });
      return true;
    }

    if (message.type === 'start-audio-processing') {
      debugLog('VolumeVibe Background: Starting audio processing for tab', message.tabId);
      
      // Get tab information
      const tab = await chrome.tabs.get(message.tabId);
      debugLog('VolumeVibe Background: Tab info:', {
        id: tab.id,
        audible: tab.audible,
        status: tab.status,
        url: tab.url,
        title: tab.title?.substring(0, 50) + '...'
      });
      
      // Avoid recapturing if already captured
      debugLog('VolumeVibe Background: Checking if tab is already captured...');
      const capturedTabs = await chrome.tabCapture.getCapturedTabs();
      const alreadyCaptured = Array.isArray(capturedTabs) && capturedTabs.some(t => t.tabId === message.tabId && t.status === 'active');
      if (alreadyCaptured) {
        debugLog('VolumeVibe Background: Tab already captured, resuming and reapplying');
        const response = await sendMessageToOffscreen({ type: 'resume-and-reapply', tabId: message.tabId });
        debugLog('VolumeVibe Background: Sending response for start-audio-processing (resume):', response);
        sendResponse(response);
      } else {
        // Get stream ID using Manifest V3 API
        debugLog('VolumeVibe Background: Getting media stream ID...');
        try {
          const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: message.tabId });
          debugLog('VolumeVibe Background: Got stream ID:', streamId);
          
          // Send stream ID to offscreen document for processing
          const response = await sendMessageToOffscreen({
            type: 'start-audio-processing',
            tabId: message.tabId,
            streamId
          });
          
          debugLog('VolumeVibe Background: Sending response for start-audio-processing:', response);
          sendResponse(response);
        } catch (e) {
          const msg = String(e?.message || e);
          if (msg.includes('active stream')) {
            console.warn('VolumeVibe Background: Capture already active; resuming and reapplying');
            const response = await sendMessageToOffscreen({ type: 'resume-and-reapply', tabId: message.tabId });
            sendResponse(response);
          } else {
            throw e;
          }
        }
      }
      
    } else if (message.type === 'adjust-feature') {
      debugLog('VolumeVibe Background: Forwarding adjust-feature to offscreen:', message);
      
      // Basic validation
      if (typeof message.tabId !== 'number' || typeof message.node !== 'string' || typeof message.param !== 'string') {
        sendResponse({ success: false, error: 'Invalid adjust-feature payload' });
        return true;
      }

      const response = await sendMessageToOffscreen(message);
      debugLog('VolumeVibe Background: Response from offscreen:', response);
      sendResponse(response);
      
    } else if (message.type === 'adjust-volume-relative') {
      if (typeof message.tabId !== 'number' || typeof message.adjustment !== 'number') {
        sendResponse({ success: false, error: 'Invalid adjust-volume-relative payload' });
        return true;
      }
      const response = await sendMessageToOffscreen(message);
      sendResponse(response);
    } else if (message.type === 'cleanup-pipeline') {
      if (typeof message.tabId !== 'number') {
        sendResponse({ success: false, error: 'Invalid cleanup-pipeline payload' });
        return true;
      }
      const response = await sendMessageToOffscreen(message);
      sendResponse(response);
    } else if (message.type === 'resume-and-reapply') {
      if (typeof message.tabId !== 'number') {
        sendResponse({ success: false, error: 'Invalid resume-and-reapply payload' });
        return true;
      }
      const response = await sendMessageToOffscreen(message);
      sendResponse(response);
    }
    
  } catch (error) {
    console.error('VolumeVibe Background: Error handling message:', error);
    sendResponse({ 
      success: false, 
      error: error.message 
    });
  }
  
  return true; // Keep message channel open for async response
});

/**
 * Sends message to offscreen document with retry logic
 */
async function sendMessageToOffscreen(message, attempt = 1) {
  const maxAttempts = 3;
  
  try {
    debugLog(`VolumeVibe Background: Sending to offscreen (attempt ${attempt}):`, message.type);
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    console.error(`VolumeVibe Background: Send attempt ${attempt} failed:`, error);
    
    if (attempt < maxAttempts) {
      debugLog(`VolumeVibe Background: Retrying in 100ms...`);
      await new Promise(resolve => setTimeout(resolve, 100));
      return sendMessageToOffscreen(message, attempt + 1);
    } else {
      throw new Error(`Failed to send message after ${maxAttempts} attempts: ${error.message}`);
    }
  }
}

/**
 * Resume audio context (if suspended) and reapply saved params for a tab.
 */
async function resumeAndReapply(tabId) {
  try {
    if (typeof tabId !== 'number') return;
    await createOffscreenDocument();
    await sendMessageToOffscreen({ type: 'resume-and-reapply', tabId });
    debugLog('VolumeVibe Background: resume-and-reapply sent for tab', tabId);
  } catch (e) {
    console.warn('VolumeVibe Background: resume-and-reapply failed:', e?.message || e);
  }
}

/**
 * Clean up audio pipelines when tabs are closed
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  debugLog('VolumeVibe Background: Tab removed:', tabId);
  sendMessageToOffscreen({
    type: 'cleanup-pipeline',
    tabId: tabId
  }).catch(error => {
    console.error('VolumeVibe Background: Error cleaning up pipeline:', error);
  });

  // Clean up any per-tab auto-saved session/local keys
  (async () => {
    const sessionKey = `tabSettings_${tabId}`;
    const localKey = `session_tabSettings_${tabId}`;
    try {
      await chrome.storage.session.remove(sessionKey);
      debugLog('VolumeVibe Background: Removed session key for closed tab:', sessionKey);
    } catch (e) {
      console.warn('VolumeVibe Background: Could not remove session key (may be unavailable):', e);
    }
    try {
      await chrome.storage.local.remove(localKey);
      debugLog('VolumeVibe Background: Removed local fallback key for closed tab:', localKey);
    } catch (e2) {
      console.warn('VolumeVibe Background: Could not remove local fallback key:', e2);
    }
  })();
});

/**
 * Handle keyboard shortcuts for volume control
 */
chrome.commands.onCommand.addListener(async (command) => {
  debugLog('VolumeVibe Background: Keyboard command:', command);
  
  try {
    // Get active tab
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab) {
      debugLog('VolumeVibe Background: No active tab found');
      return;
    }
    
    const tabId = activeTab.id;
    let adjustmentValue = 0;
    
    if (command === 'increase-volume') {
      adjustmentValue = 0.1; // Increase by 10%
    } else if (command === 'decrease-volume') {
      adjustmentValue = -0.1; // Decrease by 10%
    }
    
    if (adjustmentValue !== 0) {
      debugLog(`VolumeVibe Background: Adjusting volume by ${adjustmentValue} for tab ${tabId}`);
      
      await sendMessageToOffscreen({
        type: 'adjust-volume-relative',
        tabId: tabId,
        adjustment: adjustmentValue
      });
    }
  } catch (error) {
    console.error('VolumeVibe Background: Error handling command:', error);
  }
});

/**
 * Handle tab updates to auto-start processing if needed
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Only act when tab becomes audible or finishes loading with audio
  if ((changeInfo.audible === true) || (changeInfo.status === 'complete' && tab.audible)) {
    debugLog('VolumeVibe Background: Tab became audible or finished loading with audio:', tabId);
    
    try {
      // Ensure offscreen document exists before sending messages
      await createOffscreenDocument();

      // Check if auto-enhance is enabled
      const result = await chrome.storage.sync.get(['autoEnhance']);
      if (result.autoEnhance) {
        debugLog('VolumeVibe Background: Auto-enhance enabled, starting processing for tab:', tabId);
        
        // Avoid recapture if already captured
        const capturedTabs = await chrome.tabCapture.getCapturedTabs();
        const alreadyCaptured = Array.isArray(capturedTabs) && capturedTabs.some(t => t.tabId === tabId && t.status === 'active');
        if (alreadyCaptured) {
          debugLog('VolumeVibe Background: Auto-enhance: tab already captured, resume/reapply');
          await sendMessageToOffscreen({ type: 'resume-and-reapply', tabId });
        } else {
          try {
            const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
            await sendMessageToOffscreen({ type: 'start-audio-processing', tabId, streamId });
          } catch (e) {
            const msg = String(e?.message || e);
            if (msg.includes('active stream')) {
              console.warn('VolumeVibe Background: Auto-enhance: capture already active, resume/reapply');
              await sendMessageToOffscreen({ type: 'resume-and-reapply', tabId });
            } else {
              throw e;
            }
          }
        }
      }
      // Regardless of autoEnhance, best-effort resume and reapply saved settings
      await resumeAndReapply(tabId);
    } catch (error) {
      console.error('VolumeVibe Background: Error with auto-enhance:', error);
    }
  }
});

/**
 * Reapply when user switches active tab.
 */
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    await resumeAndReapply(activeInfo.tabId);
  } catch (e) {
    console.warn('VolumeVibe Background: onActivated reapply failed:', e?.message || e);
  }
});

/**
 * Reapply when Chrome window regains focus.
 */
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  try {
    if (windowId === chrome.windows.WINDOW_ID_NONE) return; // No focused window
    const [activeTab] = await chrome.tabs.query({ active: true, windowId });
    if (activeTab && typeof activeTab.id === 'number') {
      await resumeAndReapply(activeTab.id);
    }
  } catch (e) {
    console.warn('VolumeVibe Background: onFocusChanged reapply failed:', e?.message || e);
  }
});

debugLog('VolumeVibe Background: Service worker initialized');