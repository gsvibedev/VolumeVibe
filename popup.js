/**
 * VolumeVibe Popup UI Controller
 * 
 * Manages the user interface for per-tab audio controls with auto-save functionality.
 * Shows current active tab first, then other audible tabs.
 */

/**
 * Global state management
 */
const AppState = {
  debugMode: false, // Default off for production; can be enabled via saved setting
  autoEnhance: false,
  helpVisible: false,
  settingsVisible: false,
  tabSettings: {}, // Store settings per tab ID until tab closes
  isInitialized: false,
  theme: 'light',
  lastFocusEl: null
};

function debugLog(...args) {
  if (AppState.debugMode) console.log(...args);
}

/**
 * Generate favicon URL using Chrome's favicon API
 * @param {string} pageUrl - The URL of the page to get favicon for
 * @param {number} size - Size of the favicon (16, 32, 48, 64, 128)
 * @returns {string} Favicon URL
 */
function faviconURL(pageUrl, size = 16) {
  try {
    const url = new URL(chrome.runtime.getURL("/_favicon/"));
    url.searchParams.set("pageUrl", pageUrl);
    url.searchParams.set("size", size.toString());
    return url.toString();
  } catch (error) {
    console.warn('VolumeVibe: Failed to generate favicon URL:', error);
    // Return default fallback icon
    return 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTYiIGhlaWdodD0iMTYiIHZpZXdCb3g9IjAgMCAxNiAxNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHJlY3Qgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiBmaWxsPSIjRkZGRkZGIi8+CjxwYXRoIGQ9Ik04IDNMMTMgOEw4IDEzTDMgOEw4IDNaIiBmaWxsPSIjQ0NDQ0NDIi8+Cjwvc3ZnPg==';
  }
}

/**
 * Extracts hostname from tab URL for preset key generation
 * @param {string} url - Full tab URL
 * @returns {string|null} Hostname for preset storage
 */
function extractHostname(url) {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname.replace('www.', ''); // Normalize www subdomain
  } catch (error) {
    console.warn('VolumeVibe: Invalid URL for preset:', url);
    return null;
  }
}

/**
 * Formats volume value for display 
 * @param {number} value - Volume multiplier (0.0 to 6.0)
 * @returns {string} Formatted percentage
 */
function formatVolumeDisplay(value) {
  return `${Math.round(value * 100)}%`;
}

/**
 * Formats stereo width value for display 
 * @param {number} value - Stereo width (-1.0 to 1.0)
 * @returns {string} Formatted stereo position
 */
function formatStereoDisplay(value) {
  if (Math.abs(value) < 0.01) return 'Center';
  const percentage = Math.round(Math.abs(value) * 100);
  const side = value > 0 ? 'Right' : 'Left';
  return `${percentage}% ${side}`;
}

/**
 * Formats normalizer threshold value for display 
 * @param {number} value - Normalizer strength (0-100 scale)
 * @returns {string} Formatted normalizer strength with effect description
 */
function formatNormalizerDisplay(value) {
  if (value <= 0) return 'Off';
  if (value <= 20) return 'Light (Preserve Dynamics)';
  if (value <= 40) return 'Gentle (Mild Leveling)';
  if (value <= 60) return 'Medium (Balanced)';
  if (value <= 80) return 'Strong (Even Levels)';
  if (value <= 95) return 'Heavy (Consistent Volume)';
  return 'Maximum (Full Leveling)';
}

/**
 * Auto-saves a setting for a specific tab (in memory until tab closes)
 * @param {number} tabId - Tab ID
 * @param {string} setting - Setting name (volume, stereoWidth)
 * @param {number} value - Setting value
 */
async function autoSaveTabSetting(tabId, setting, value) {
  // Update in-memory state
  if (!AppState.tabSettings[tabId]) {
    AppState.tabSettings[tabId] = {};
  }
  AppState.tabSettings[tabId][setting] = value;
  
  // Persist to session storage with a key prefix, with local fallback
  const sessionKey = `tabSettings_${tabId}`;
  try {
    const existing = await chrome.storage.session.get(sessionKey);
    const tabSettings = existing[sessionKey] || {};
    tabSettings[setting] = value;
    await chrome.storage.session.set({ [sessionKey]: tabSettings });
    if (AppState.debugMode) {
      console.log(`VolumeVibe: Auto-saved ${setting}=${value} for tab ${tabId} to session storage`);
    }
  } catch (error) {
    console.warn(`VolumeVibe: Session storage unavailable, using local fallback:`, error);
    try {
      const localKey = `session_tabSettings_${tabId}`;
      const existingLocal = await chrome.storage.local.get(localKey);
      const tabSettingsLocal = existingLocal[localKey] || {};
      tabSettingsLocal[setting] = value;
      await chrome.storage.local.set({ [localKey]: tabSettingsLocal });
      if (AppState.debugMode) {
        console.log(`VolumeVibe: Auto-saved ${setting}=${value} for tab ${tabId} to local fallback`);
      }
    } catch (e2) {
      console.error('VolumeVibe: Failed to save setting to local fallback:', e2);
    }
  }
}

/**
 * Gets auto-saved settings for a tab
 * @param {number} tabId - Tab ID
 * @returns {Promise<Object|null>} Auto-saved settings or null
 */
async function getAutoSavedSettings(tabId) {
  // First check in-memory state
  if (AppState.tabSettings[tabId]) {
    return AppState.tabSettings[tabId];
  }
  
  // Then check session storage
  const sessionKey = `tabSettings_${tabId}`;
  try {
    const result = await chrome.storage.session.get(sessionKey);
    const tabSettings = result[sessionKey];
    
    if (isUsableAutoSavedSettings(tabSettings)) {
      // Update in-memory state for faster access
      AppState.tabSettings[tabId] = tabSettings;
      
      if (AppState.debugMode) {
        console.log(`VolumeVibe: Loaded session settings for tab ${tabId}:`, tabSettings);
      }
      
      return tabSettings;
    }
  } catch (error) {
    console.warn(`VolumeVibe: Failed to load session settings, will try local fallback:`, error);
  }
  // Fallback to local storage
  try {
    const localKey = `session_tabSettings_${tabId}`;
    const resultLocal = await chrome.storage.local.get(localKey);
    const tabSettingsLocal = resultLocal[localKey];
    if (isUsableAutoSavedSettings(tabSettingsLocal)) {
      AppState.tabSettings[tabId] = tabSettingsLocal;
      if (AppState.debugMode) {
        console.log(`VolumeVibe: Loaded local fallback settings for tab ${tabId}:`, tabSettingsLocal);
      }
      return tabSettingsLocal;
    }
  } catch (e2) {
    console.error('VolumeVibe: Failed to load local fallback settings:', e2);
  }
  
  return null;
}

/**
 * Gets neutral default values for audio processing
 * @returns {Object} Neutral default settings
 */
function getNeutralDefaults() {
  return {
    volume: 1.0,           // 100% - neutral volume (no change from original)
    stereoWidth: 0.0,      // Center - neutral stereo positioning
    normalizerThreshold: 0    // 0 - no normalization applied
  };
}

/**
 * Clamps numeric value to [min, max]
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  if (typeof v !== 'number' || Number.isNaN(v)) return min;
  return Math.min(max, Math.max(min, v));
}

/**
 * Returns a sanitized settings object with safe, clamped values
 * @param {Object} s { volume, stereoWidth, normalizerThreshold }
 * @returns {Object}
 */
function sanitizeSettings(s) {
  const defaults = getNeutralDefaults();
  const safe = {
    volume: clamp((s?.volume ?? defaults.volume), 0.0, 6.0),
    stereoWidth: clamp((s?.stereoWidth ?? defaults.stereoWidth), -1.0, 1.0),
    normalizerThreshold: clamp((s?.normalizerThreshold ?? defaults.normalizerThreshold), 0, 100)
  };
  return safe;
}

/**
 * Determines whether a value looks like a site preset object
 * We only clear keys matching this shape to avoid deleting unrelated settings
 * @param {any} v
 * @returns {boolean}
 */
function isPresetObject(v) {
  if (!v || typeof v !== 'object') return false;
  const vol = Number(v.volume);
  const sw = Number(v.stereoWidth);
  const nt = Number(v.normalizerThreshold);
  if (![vol, sw, nt].every(n => Number.isFinite(n))) return false;
  if (vol < 0.0 || vol > 6.0) return false;
  if (sw < -1.0 || sw > 1.0) return false;
  if (nt < 0 || nt > 100) return false;
  return true;
}

/**
 * Determines whether an auto-saved settings object is usable.
 * Accept if it has at least one finite numeric setting among known keys.
 */
function isUsableAutoSavedSettings(v) {
  if (!v || typeof v !== 'object') return false;
  const keys = ['volume', 'stereoWidth', 'normalizerThreshold'];
  for (const k of keys) {
    const n = Number(v[k]);
    if (Number.isFinite(n)) return true;
  }
  return false;
}

/**
 * Shows status message (placeholder for UI status display)
 * @param {string} message - Status message
 * @param {string} type - Status type (info, success, error)
 */
function showStatus(message, type = 'info') {
  if (AppState.debugMode) {
    console.log(`VolumeVibe Status [${type}]:`, message);
  }
}

/**
 * Safely updates the visual/state of a preset button
 * Prevents runtime errors if CSS hooks are missing and ensures accessible feedback
 * @param {HTMLButtonElement} button
 * @param {('default'|'saving'|'saved'|'error')} state
 * @param {string} [label]
 */
function showButtonState(button, state = 'default', label) {
  try {
    if (!button) return;
    const states = ['saving', 'saved', 'error', 'default'];
    // Remove previous state classes
    states.forEach(s => button.classList.remove(`is-${s}`));
    // Compute label
    const text = typeof label === 'string' && label.length > 0
      ? label
      : (state === 'saving' ? 'Saving...'
        : state === 'saved' ? '✓ Saved!'
        : state === 'error' ? 'Error!'
        : 'Save Preset');
    // Apply label and attributes
    button.textContent = text;
    button.setAttribute('data-state', state);
    button.setAttribute('aria-live', 'polite');
    // Add state class for optional styling
    button.classList.add(`is-${state}`);
    // Disable during saving to avoid double submits
    button.disabled = (state === 'saving');
  } catch (e) {
    // Never throw from a UI helper
    if (AppState.debugMode) console.warn('VolumeVibe: showButtonState failed:', e);
  }
}

/**
 * Send an adjust-feature message; if no pipeline exists, start it and retry once
 */
async function sendAdjustWithEnsurePipeline(tabId, node, param, value) {
  let response;
  try {
    response = await chrome.runtime.sendMessage({
      type: 'adjust-feature',
      tabId,
      node,
      param,
      value
    });
    if (response && response.error && String(response.error).includes('No active pipeline')) {
      // Start and retry once
      await chrome.runtime.sendMessage({ type: 'start-audio-processing', tabId });
      await new Promise(r => setTimeout(r, 200));
      response = await chrome.runtime.sendMessage({
        type: 'adjust-feature',
        tabId,
        node,
        param,
        value
      });
    }
  } catch (e) {
    throw e;
  }
  if (!response || !response.success) {
    throw new Error(response?.error || 'Failed to adjust audio parameter');
  }
  return response;
}

/**
 * Theme helpers: apply, load, toggle
 */
function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  // Apply to <html> to match CSS :root[data-theme="dark"] selector
  document.documentElement.setAttribute('data-theme', t);
  const btn = document.getElementById('theme-toggle');
  const icon = btn ? btn.querySelector('.icon') : null;
  if (icon) {
    icon.textContent = t === 'dark' ? '☀️' : '🌙';
  }
  if (btn) {
    // aria-pressed true when dark mode is active
    const pressed = t === 'dark';
    btn.setAttribute('aria-pressed', String(pressed));
    btn.setAttribute('aria-label', pressed ? 'Switch to light mode' : 'Switch to dark mode');
    btn.title = pressed ? 'Switch to light mode' : 'Switch to dark mode';
  }
}

async function loadSavedTheme() {
  try {
    const { theme } = await chrome.storage.sync.get(['theme']);
    AppState.theme = theme === 'dark' ? 'dark' : 'light';
    applyTheme(AppState.theme);
  } catch (e) {
    AppState.theme = 'light';
    applyTheme('light');
  }
}

async function toggleTheme() {
  const next = AppState.theme === 'dark' ? 'light' : 'dark';
  AppState.theme = next;
  applyTheme(next);
  try {
    await chrome.storage.sync.set({ theme: next });
  } catch (e) {
    // non-fatal
  }
}

/**
 * Creates a tab card element with audio controls
 * @param {Object} tab - Tab object from Chrome API
 * @param {boolean} isCurrentTab - Whether this is the current active tab
 * @param {boolean} isAudible - Whether this tab is playing audio
 * @returns {HTMLElement} Tab card element
 */
async function createTabCard(tab, isCurrentTab = false, isAudible = false) {
  const card = document.createElement('div');
  card.className = `tab-card ${isCurrentTab ? 'current-tab' : ''}`;
  card.dataset.tabId = tab.id;
  
  // Tab header
  const header = document.createElement('div');
  header.className = 'tab-header';
  
  const hostname = extractHostname(tab.url); // compute once here
  
  const favicon = document.createElement('img');
  favicon.className = 'tab-favicon';
  // Use Chrome's favicon API for better reliability
  favicon.src = faviconURL(tab.url, 16);
  favicon.alt = 'Tab icon';
  favicon.onerror = () => {
    // Fallback to default icon if favicon fails to load
    favicon.src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTYiIGhlaWdodD0iMTYiIHZpZXdCb3g9IjAgMCAxNiAxNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHJlY3Qgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiBmaWxsPSIjRkZGRkZGIi8+CjxwYXRoIGQ9Ik04IDNMMTMgOEw4IDEzTDMgOEw4IDNaIiBmaWxsPSIjQ0NDQ0NDIi8+Cjwvc3ZnPg==';
  };
  
  const titleContainer = document.createElement('div');
  titleContainer.className = 'tab-title-container';
  
  const title = document.createElement('div');
  title.className = 'tab-title';
  title.textContent = tab.title.length > 35 ? tab.title.substring(0, 35) + '...' : tab.title;
  title.title = tab.title; // Full title on hover
  
  const statusContainer = document.createElement('div');
  statusContainer.className = 'tab-status';
  
  if (isCurrentTab) {
    const currentBadge = document.createElement('span');
    currentBadge.className = 'status-badge current';
    currentBadge.textContent = 'Current Tab';
    statusContainer.appendChild(currentBadge);
    
    // Add URL next to current tab badge
    const url = document.createElement('span');
    url.className = 'tab-url-inline';
    url.textContent = hostname || 'Unknown site';
    statusContainer.appendChild(url);
  }
  
  if (isAudible) {
    const audioBadge = document.createElement('span');
    audioBadge.className = 'status-badge audio';
    audioBadge.textContent = '🔊 Playing';
    statusContainer.appendChild(audioBadge);
  }
  
  titleContainer.appendChild(title);
  titleContainer.appendChild(statusContainer);
  
  // Only add separate URL line for non-current tabs
  if (!isCurrentTab) {
    const url = document.createElement('div');
    url.className = 'tab-url';
    url.textContent = hostname || 'Unknown site';
    titleContainer.appendChild(url);
  }
  
  header.appendChild(favicon);
  header.appendChild(titleContainer);
  
  // Volume control - INCREASED TO 600% MAX
  const volumeGroup = document.createElement('div');
  volumeGroup.className = 'control-group';
  
  const volumeLabel = document.createElement('div');
  volumeLabel.className = 'control-label';
  volumeLabel.innerHTML = `
    <span>Volume</span>
    <span class="control-value" data-display="volume">100%</span>
  `;
  
  const volumeContainer = document.createElement('div');
  volumeContainer.className = 'slider-container';
  
  const volumeSlider = document.createElement('input');
  volumeSlider.type = 'range';
  volumeSlider.className = 'slider';
  volumeSlider.min = '0';
  volumeSlider.max = '6'; // 600% maximum
  volumeSlider.step = '0.01';
  volumeSlider.value = '1';
  volumeSlider.dataset.feature = 'volume';
  volumeSlider.dataset.node = 'gainNode';
  volumeSlider.dataset.param = 'gain';
  volumeSlider.setAttribute('aria-label', 'Volume control');
  
  volumeContainer.appendChild(volumeSlider);
  
  // Add caution message for high volume (200%+)
  const volumeCaution = document.createElement('div');
  volumeCaution.className = 'volume-caution';
  volumeCaution.innerHTML = `
    <span class="volume-caution-icon">⚠️</span>
    <strong>Caution:</strong> High volume levels may damage hearing or speakers. Use carefully.
  `;
  volumeContainer.appendChild(volumeCaution);
  
  volumeGroup.appendChild(volumeLabel);
  volumeGroup.appendChild(volumeContainer);
  
  // Stereo width control
  const stereoGroup = document.createElement('div');
  stereoGroup.className = 'control-group';
  
  const stereoLabel = document.createElement('div');
  stereoLabel.className = 'control-label';
  stereoLabel.innerHTML = `
    <span class="label-with-help">
      <span>Stereo Width</span>
      <button class="help-tooltip-trigger" data-tooltip="stereo" title="Learn about stereo width">
        <span class="help-icon-small">?</span>
      </button>
    </span>
    <span class="control-value" data-display="stereo">Center</span>
  `;
  
  const stereoContainer = document.createElement('div');
  stereoContainer.className = 'slider-container';
  
  const stereoSlider = document.createElement('input');
  stereoSlider.type = 'range';
  stereoSlider.className = 'slider';
  stereoSlider.min = '-1';
  stereoSlider.max = '1';
  stereoSlider.step = '0.01';
  stereoSlider.value = '0';
  stereoSlider.dataset.feature = 'stereo';
  stereoSlider.dataset.node = 'stereoPanner';
  stereoSlider.dataset.param = 'pan';
  stereoSlider.setAttribute('aria-label', 'Stereo width control');
  
  stereoContainer.appendChild(stereoSlider);
  stereoGroup.appendChild(stereoLabel);
  stereoGroup.appendChild(stereoContainer);
  
  // Volume Normalizer control - with help tooltip
  const normalizerGroup = document.createElement('div');
  normalizerGroup.className = 'control-group';
  
  const normalizerLabel = document.createElement('div');
  normalizerLabel.className = 'control-label';
  normalizerLabel.innerHTML = `
    <span class="label-with-help">
      <span>Volume Normalizer</span>
      <button class="help-tooltip-trigger" data-tooltip="normalizer" title="Learn about volume normalizer">
        <span class="help-icon-small">?</span>
      </button>
    </span>
    <span class="control-value" data-display="normalizer">Very Light</span>
  `;
  
  const normalizerContainer = document.createElement('div');
  normalizerContainer.className = 'slider-container';
  
  const normalizerSlider = document.createElement('input');
  normalizerSlider.type = 'range';
  normalizerSlider.className = 'slider';
  normalizerSlider.min = '0';     // No normalization (left side)
  normalizerSlider.max = '100';   // Maximum normalization (right side)
  normalizerSlider.step = '1';
  normalizerSlider.value = '0';   // Default to no normalization
  normalizerSlider.dataset.feature = 'normalizer';
  normalizerSlider.dataset.node = 'normalizer';
  normalizerSlider.dataset.param = 'threshold';
  normalizerSlider.setAttribute('aria-label', 'Volume normalizer - move right for stronger normalization');
  
  normalizerContainer.appendChild(normalizerSlider);
  normalizerGroup.appendChild(normalizerLabel);
  normalizerGroup.appendChild(normalizerContainer);

  // Preset controls with reset button
  const presetGroup = document.createElement('div');
  presetGroup.className = 'control-group preset-group';
  
  const buttonContainer = document.createElement('div');
  buttonContainer.className = 'preset-buttons';
  
  const resetBtn = document.createElement('button');
  resetBtn.className = 'preset-btn reset-btn';
  resetBtn.textContent = 'Reset to Default';
  resetBtn.dataset.action = 'reset-default';
  resetBtn.setAttribute('aria-label', 'Reset all controls to default values');
  
  const savePresetBtn = document.createElement('button');
  savePresetBtn.className = 'preset-btn save-preset';
  savePresetBtn.textContent = 'Save Preset';
  savePresetBtn.dataset.action = 'save-preset';
  savePresetBtn.setAttribute('aria-label', `Save audio preset for ${hostname}`);
  
  buttonContainer.appendChild(resetBtn);
  buttonContainer.appendChild(savePresetBtn);
  presetGroup.appendChild(buttonContainer);
  
  // Assemble the card (without audio status indicator)
  card.appendChild(header);
  card.appendChild(volumeGroup);
  card.appendChild(stereoGroup);
  card.appendChild(normalizerGroup);
  card.appendChild(presetGroup);
  
  return card;
}

/**
 * Handles slider input changes with real-time audio adjustment and auto-save
 * @param {Event} event - Input event from slider
 */
async function handleSliderChange(event) {
  const slider = event.target;
  const tabId = parseInt(slider.closest('.tab-card').dataset.tabId);
  const feature = slider.dataset.feature;
  const node = slider.dataset.node;
  const param = slider.dataset.param;
  const value = parseFloat(slider.value);
  
  debugLog(`VolumeVibe: Slider change - ${feature} = ${value} for tab ${tabId}`);
  
  // Update display value immediately
  const displayElement = slider.closest('.control-group').querySelector('.control-value');
  const cautionElement = slider.closest('.control-group').querySelector('.volume-caution');
  
  if (feature === 'volume') {
    displayElement.textContent = formatVolumeDisplay(value);
    
    // Handle volume warning states (only if warnings are enabled)
    slider.classList.remove('volume-warning', 'error');
    if (cautionElement) {
      cautionElement.classList.remove('show');
    }
    
    const showWarnings = AppState.settings?.volumeWarnings !== false;
    if (showWarnings) {
      if (value > 2.0) { // Show caution at 200%+
        if (cautionElement) {
          cautionElement.classList.add('show');
        }
      }
      
      if (value > 1.5) { // Purple animation at 150%+
        slider.classList.add('volume-warning');
      }
    }
    
    // Auto-save volume setting
    autoSaveTabSetting(tabId, 'volume', value);
    
  } else if (feature === 'stereo') {
    displayElement.textContent = formatStereoDisplay(value);
    
    // Auto-save stereo setting
    autoSaveTabSetting(tabId, 'stereoWidth', value);
  } else if (feature === 'normalizer') {
    displayElement.textContent = formatNormalizerDisplay(value);
    autoSaveTabSetting(tabId, 'normalizerThreshold', value);
  }
  
  // Send adjustment message to audio processor
  try {
    debugLog(`VolumeVibe: Sending message - type: adjust-feature, tabId: ${tabId}, node: ${node}, param: ${param}, value: ${value}`);
    
    let response = await chrome.runtime.sendMessage({
      type: 'adjust-feature',
      tabId: tabId,
      node: node,
      param: param,
      value: value
    });
    
    // If no pipeline, try to start processing once then retry
    if (response && response.error && response.error.includes('No active pipeline')) {
      console.warn(`VolumeVibe: No pipeline for tab ${tabId}. Attempting to start audio processing and retry...`);
      const startResponse = await chrome.runtime.sendMessage({
        type: 'start-audio-processing',
        tabId: tabId
      });
      debugLog('VolumeVibe: start-audio-processing response:', startResponse);
      // Retry once after small delay
      await new Promise(r => setTimeout(r, 200));
      response = await chrome.runtime.sendMessage({
        type: 'adjust-feature',
        tabId: tabId,
        node: node,
        param: param,
        value: value
      });
    }
    
    debugLog(`VolumeVibe: Response from background:`, response);
    
    if (!response || !response.success) {
      throw new Error(response?.error || 'Failed to adjust audio parameter');
    }
    
    // Success - remove error styling
    slider.classList.remove('error');
    
  } catch (error) {
    console.error(`VolumeVibe: Failed to adjust ${node}.${param} for tab ${tabId}:`, error);
    
    // Show visual feedback for failed adjustment - PURPLE INSTEAD OF RED
    slider.classList.add('error');
    setTimeout(() => {
      slider.classList.remove('error');
    }, 2000);
    
    showStatus(`Failed to adjust ${feature}: ${error.message}`, 'error');
  }
}

/**
 * Applies settings to a tab card and audio processor
 * @param {number} tabId - Tab ID
 * @param {Object} settings - Settings object {volume, stereoWidth}
 * @param {HTMLElement} card - Tab card element
 */
async function applySettingsToCard(tabId, settings, card) {
  const applyPromises = [];
  
  // Apply volume setting
  const volumeSlider = card.querySelector('[data-feature="volume"]');
  const volumeDisplay = card.querySelector('[data-display="volume"]');
  const volumeCaution = card.querySelector('.volume-caution');
  
  if (volumeSlider && settings.volume !== undefined) {
    volumeSlider.value = settings.volume;
    volumeDisplay.textContent = formatVolumeDisplay(settings.volume);
    
    // Apply volume warning classes and caution message
    volumeSlider.classList.remove('volume-warning');
    if (volumeCaution) {
      volumeCaution.classList.remove('show');
    }
    
    if (settings.volume > 2.0) { // Caution at 200%+
      if (volumeCaution) {
        volumeCaution.classList.add('show');
      }
    }
    
    if (settings.volume > 1.5) { // Warning animation at 150%+
      volumeSlider.classList.add('volume-warning');
    }
    
    // Auto-save immediately regardless of audio apply success
    autoSaveTabSetting(tabId, 'volume', settings.volume);
    // Send to audio processor (ensure pipeline)
    applyPromises.push(
      sendAdjustWithEnsurePipeline(tabId, 'gainNode', 'gain', settings.volume)
    );
  }
  
  // Apply stereo setting
  const stereoSlider = card.querySelector('[data-feature="stereo"]');
  const stereoDisplay = card.querySelector('[data-display="stereo"]');
  if (stereoSlider && settings.stereoWidth !== undefined) {
    stereoSlider.value = settings.stereoWidth;
    stereoDisplay.textContent = formatStereoDisplay(settings.stereoWidth);

    // Auto-save immediately regardless of audio apply success
    autoSaveTabSetting(tabId, 'stereoWidth', settings.stereoWidth);
    // Send to audio processor (ensure pipeline)
    applyPromises.push(
      sendAdjustWithEnsurePipeline(tabId, 'stereoPanner', 'pan', settings.stereoWidth)
    );
  }

  // Apply normalizer setting
  const normalizerSlider = card.querySelector('[data-feature="normalizer"]');
  const normalizerDisplay = card.querySelector('[data-display="normalizer"]');
  if (normalizerSlider && settings.normalizerThreshold !== undefined) {
    normalizerSlider.value = settings.normalizerThreshold;
    normalizerDisplay.textContent = formatNormalizerDisplay(settings.normalizerThreshold);

    // Auto-save immediately regardless of audio apply success
    autoSaveTabSetting(tabId, 'normalizerThreshold', settings.normalizerThreshold);
    // Send to audio processor (ensure pipeline)
    applyPromises.push(
      sendAdjustWithEnsurePipeline(tabId, 'normalizer', 'threshold', settings.normalizerThreshold)
    );
  }
  
  // Wait for all settings to be applied
  try {
    await Promise.all(applyPromises);
    if (AppState.debugMode) {
      console.log(`VolumeVibe: Applied settings to tab ${tabId}:`, settings);
    }
  } catch (error) {
    console.error(`VolumeVibe: Error applying settings to tab ${tabId}:`, error);
  }
}

/**
 * Loads preset for a tab from storage
 * @param {number} tabId - Tab ID
 * @param {string} url - Tab URL
 * @param {HTMLElement} card - Tab card element
 */
async function loadPresetForTab(tabId, url, card) {
  const hostname = extractHostname(url);
  
  try {
    // Priority order: 1) Auto-saved (current session), 2) Site preset, 3) Neutral defaults
    const autoSaved = await getAutoSavedSettings(tabId);
    if (autoSaved) {
      await applySettingsToCard(tabId, sanitizeSettings(autoSaved), card);
      if (AppState.debugMode) {
        console.log(`VolumeVibe: Loaded auto-saved settings for tab ${tabId}:`, autoSaved);
      }
      return;
    }
    
    // Check for site presets if hostname exists
    if (hostname) {
      // Try exact hostname first
      let keysToTry = [hostname];
      // Fallback to base domain (last two labels) for common cases like music.youtube.com -> youtube.com
      try {
        const parts = hostname.split('.');
        if (parts.length >= 3) {
          const base = parts.slice(-2).join('.');
          if (!keysToTry.includes(base)) keysToTry.push(base);
        }
      } catch (_) {}

      const result = await chrome.storage.sync.get(keysToTry);
      for (const key of keysToTry) {
        if (result[key]) {
          const safePreset = sanitizeSettings(result[key]);
          await applySettingsToCard(tabId, safePreset, card);
          // Auto-save the preset values so they persist during this session
          autoSaveTabSetting(tabId, 'volume', safePreset.volume);
          autoSaveTabSetting(tabId, 'stereoWidth', safePreset.stereoWidth);
          autoSaveTabSetting(tabId, 'normalizerThreshold', safePreset.normalizerThreshold);
          if (AppState.debugMode) {
            console.log(`VolumeVibe: Loaded preset for ${key} (requested: ${hostname}):`, safePreset);
          }
          return;
        }
      }
    }
    
    // No auto-saved or preset found, use neutral defaults
    const defaults = getNeutralDefaults();
    await applySettingsToCard(tabId, sanitizeSettings(defaults), card);
    // Auto-save the defaults so they persist during this session
    autoSaveTabSetting(tabId, 'volume', defaults.volume);
    autoSaveTabSetting(tabId, 'stereoWidth', defaults.stereoWidth);
    autoSaveTabSetting(tabId, 'normalizerThreshold', defaults.normalizerThreshold);
    
  } catch (error) {
    console.error(`VolumeVibe: Failed to load preset for ${hostname}:`, error);
  }
}

/**
 * Saves preset for a tab to storage
 * @param {HTMLElement} button - Save button element
 * @param {number} tabId - Tab ID
 * @param {string} url - Tab URL
 */
async function savePresetForTab(button, tabId, url) {
  const hostname = extractHostname(url);
  if (!hostname) {
    showStatus('Cannot save preset for this site', 'error');
    return;
  }
  
  showButtonState(button, 'saving', 'Saving...');
  
  try {
    const card = button.closest('.tab-card');
    const volumeSlider = card.querySelector('[data-feature="volume"]');
    const stereoSlider = card.querySelector('[data-feature="stereo"]');
    const normalizerSlider = card.querySelector('[data-feature="normalizer"]');
    
    // Sanitize only user-controlled numeric values
    const safeValues = sanitizeSettings({
      volume: volumeSlider ? parseFloat(volumeSlider.value) : 1.0,
      stereoWidth: stereoSlider ? parseFloat(stereoSlider.value) : 0.0,
      normalizerThreshold: normalizerSlider ? parseFloat(normalizerSlider.value) : 0
    });
    // Preserve metadata (e.g., timestamp) without letting it affect sanitization
    const preset = { ...safeValues, saved: Date.now() };
    
    await chrome.storage.sync.set({ [hostname]: preset });
    
    showButtonState(button, 'saved', '✓ Saved!');
    setTimeout(() => showButtonState(button, 'default', 'Save Preset'), 1500);
    
    showStatus(`Preset saved for ${hostname}`, 'success');
    
  } catch (error) {
    console.error(`VolumeVibe: Failed to save preset for ${hostname}:`, error);
    showButtonState(button, 'error', 'Error!');
    setTimeout(() => showButtonState(button, 'default', 'Save Preset'), 1500);
    showStatus('Failed to save preset', 'error');
  }
}

/**
 * Clears all saved presets
 */
async function clearAllPresets() {
  try {
    const confirmed = window.confirm('This will remove all saved site presets. Your settings (like auto-enhance) will be kept. Continue?');
    if (!confirmed) return;

    const all = await chrome.storage.sync.get(null);
    // Only remove keys that look like site presets (shape-based)
    const toRemove = Object.keys(all).filter(k => isPresetObject(all[k]));
    if (toRemove.length === 0) {
      showStatus('No presets to clear', 'info');
      return;
    }
    // Remove keys in one call if possible
    await chrome.storage.sync.remove(toRemove);
    showStatus('All presets cleared', 'success');
  } catch (error) {
    console.error('VolumeVibe: Failed to clear presets:', error);
    showStatus('Failed to clear presets', 'error');
  }
}

/**
 * Creates a beautiful error state with retry functionality
 */
function createErrorState(errorMessage) {
  const tabList = document.getElementById('tab-list');
  tabList.innerHTML = '';

  const container = document.createElement('div');
  container.className = 'error-state';

  const icon = document.createElement('div');
  icon.className = 'error-icon';
  icon.textContent = '⚠️';

  const title = document.createElement('div');
  title.className = 'error-title';
  title.textContent = 'Extension Error';

  const desc = document.createElement('div');
  desc.className = 'error-description';
  desc.textContent = String(errorMessage || 'An error occurred');

  const btn = document.createElement('button');
  btn.className = 'retry-btn';
  btn.textContent = 'Retry';
  btn.addEventListener('click', () => window.location.reload());

  container.appendChild(icon);
  container.appendChild(title);
  container.appendChild(desc);
  container.appendChild(btn);
  tabList.appendChild(container);
}

/**
 * Shows a lightweight loading state in the tab list area
 */
function createLoadingState() {
  const tabList = document.getElementById('tab-list');
  if (!tabList) {
    console.warn('VolumeVibe: Missing tab-list container for loading state');
    return;
  }
  tabList.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'loading-state';
  const spinner = document.createElement('div');
  spinner.className = 'loading-spinner';
  spinner.textContent = '⏳';
  const text = document.createElement('div');
  text.className = 'loading-text';
  text.textContent = 'Loading tabs...';
  container.appendChild(spinner);
  container.appendChild(text);
  tabList.appendChild(container);
}

/**
 * Shows an empty state when there are no relevant tabs
 */
function createEmptyState() {
  const tabList = document.getElementById('tab-list');
  if (!tabList) {
    console.warn('VolumeVibe: Missing tab-list container for empty state');
    return;
  }
  tabList.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'empty-state';
  const icon = document.createElement('div');
  icon.className = 'empty-icon';
  icon.textContent = '🔇';
  const title = document.createElement('div');
  title.className = 'empty-title';
  title.textContent = 'No playing tabs found';
  const desc = document.createElement('div');
  desc.className = 'empty-description';
  desc.textContent = 'Start audio in a tab and reopen the popup.';
  const button = document.createElement('button');
  button.className = 'retry-btn';
  button.textContent = 'Refresh';
  button.addEventListener('click', () => window.location.reload());
  container.appendChild(icon);
  container.appendChild(title);
  container.appendChild(desc);
  container.appendChild(button);
  tabList.appendChild(container);
}

/**
 * Main popup initialization function
 * Handles tab detection, UI generation, and audio processing setup
 */
async function initializePopup() {
  if (AppState.isInitialized) {
    debugLog('VolumeVibe: Popup already initialized');
    return;
  }
  
  try {
    debugLog('VolumeVibe: Initializing popup...');
    
    // Load saved settings first
    try {
      await loadSavedSettings();
      debugLog('VolumeVibe: Settings loaded successfully');
    } catch (settingsError) {
      console.warn('VolumeVibe: Failed to load settings:', settingsError);
      // Continue anyway with defaults
    }
    
    const tabList = document.getElementById('tab-list');
    const otherTabList = document.getElementById('other-tab-list');
    if (!tabList) {
      throw new Error('Tab list element not found');
    }
    
    // Show loading state
    createLoadingState();
    
    // Query for active tab first
    debugLog('VolumeVibe: Querying for active tab...');
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    debugLog('VolumeVibe: Active tab:', activeTab);
    
    // Query for all audible tabs
    debugLog('VolumeVibe: Querying for audible tabs...');
    const audibleTabs = await chrome.tabs.query({ audible: true });
    debugLog('VolumeVibe: Audible tabs:', audibleTabs);
    
    if (AppState.debugMode) {
      console.log('VolumeVibe: Active tab:', activeTab);
      console.log('VolumeVibe: Audible tabs:', audibleTabs);
    }
    
    // Clear loading state for current panel
    tabList.innerHTML = '';
    
    // Show current tab first (even if not audible)
    if (activeTab) {
      debugLog('VolumeVibe: Creating card for active tab...');
      const isAudible = audibleTabs.some(tab => tab.id === activeTab.id);
      const currentTabCard = await createTabCard(activeTab, true, isAudible);
      tabList.appendChild(currentTabCard);
      // Immediately load any session or site preset into the UI and attempt to apply
      try {
        await loadPresetForTab(activeTab.id, activeTab.url, currentTabCard);
      } catch (e) {
        console.warn('VolumeVibe: Failed to load settings immediately for current tab:', e);
      }
      
      try {
        debugLog(`VolumeVibe: Starting audio processing for current tab ${activeTab.id}`);
        
        // Initialize audio processing for current tab
        const response = await chrome.runtime.sendMessage({
          type: 'start-audio-processing',
          tabId: activeTab.id
        });
        
        debugLog(`VolumeVibe: Audio processing response for current tab:`, response);
        
      } catch (error) {
        console.error('Failed to start audio processing for current tab:', error);
      }
    }
    
    // Add other audible tabs (exclude current)
    const otherAudibleTabs = audibleTabs.filter(tab => tab.id !== activeTab?.id);
    if (otherTabList) {
      if (otherAudibleTabs.length > 0) {
        debugLog(`VolumeVibe: Adding ${otherAudibleTabs.length} other audible tabs...`);
        // Clear the default empty state
        otherTabList.innerHTML = '';
        for (const tab of otherAudibleTabs) {
          debugLog(`VolumeVibe: Creating card for audible tab ${tab.id}...`);
          const audibleTabCard = await createTabCard(tab, false, true);
          otherTabList.appendChild(audibleTabCard);
          // Immediately load any session or site preset into the UI and attempt to apply
          try {
            await loadPresetForTab(tab.id, tab.url, audibleTabCard);
          } catch (e) {
            console.warn(`VolumeVibe: Failed to load settings immediately for tab ${tab.id}:`, e);
          }
          try {
            debugLog(`VolumeVibe: Starting audio processing for audible tab ${tab.id}`);
            const response = await chrome.runtime.sendMessage({
              type: 'start-audio-processing',
              tabId: tab.id
            });
            debugLog(`VolumeVibe: Audio processing response for tab ${tab.id}:`, response);
          } catch (error) {
            console.error(`Failed to start audio processing for tab ${tab.id}:`, error);
          }
        }
      } else {
        // Keep the pre-rendered empty state in other-tab-list
        if (AppState.debugMode) console.log('VolumeVibe: No other audible tabs');
      }
    }
    
    // Show empty state if no tabs
    if (!activeTab && audibleTabs.length === 0) {
      debugLog('VolumeVibe: No tabs found, showing empty state');
      createEmptyState();
    }
    
    // Add event listeners for all sliders (using event delegation) in both panels
    tabList.addEventListener('input', (event) => {
      if (event.target.classList.contains('slider')) {
        handleSliderChange(event);
      }
    });
    if (otherTabList) {
      otherTabList.addEventListener('input', (event) => {
        if (event.target.classList.contains('slider')) {
          handleSliderChange(event);
        }
      });
    }
    
    // Add event listeners for preset and reset buttons in both panels
    tabList.addEventListener('click', async (event) => {
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const tabId = parseInt(actionEl.closest('.tab-card')?.dataset.tabId);
      if (actionEl.dataset.action === 'save-preset') {
        const tab = [...(activeTab ? [activeTab] : []), ...audibleTabs].find(t => t.id === tabId);
        if (tab) {
          savePresetForTab(actionEl, tabId, tab.url);
        }
      } else if (actionEl.dataset.action === 'reset-default') {
        if (tabId) {
          await resetToDefaults(tabId);
        }
      }
    });
    if (otherTabList) {
      otherTabList.addEventListener('click', async (event) => {
        const actionEl = event.target.closest('[data-action]');
        if (!actionEl) return;
        const tabId = parseInt(actionEl.closest('.tab-card')?.dataset.tabId);
        if (actionEl.dataset.action === 'save-preset') {
          const tab = [...(activeTab ? [activeTab] : []), ...audibleTabs].find(t => t.id === tabId);
          if (tab) {
            savePresetForTab(actionEl, tabId, tab.url);
          }
        } else if (actionEl.dataset.action === 'reset-default') {
          if (tabId) {
            await resetToDefaults(tabId);
          }
        }
      });
    }
    
    AppState.isInitialized = true;
    debugLog('VolumeVibe: Popup initialization completed successfully');
    
  } catch (error) {
    console.error('VolumeVibe: Critical error during initialization:', error);
    createErrorState(`Initialization failed: ${error.message}`);
    throw error; // Re-throw to be caught by the main error handler
  }
}

// Listen for offscreen pipeline readiness and apply presets immediately
chrome.runtime.onMessage.addListener(async (message) => {
  if (message?.type === 'audio-ready' && typeof message.tabId === 'number') {
    try {
      const tabId = message.tabId;
      // Find the card for this tab
      const card = document.querySelector(`.tab-card[data-tab-id="${tabId}"]`);
      if (!card) return;
      // Get the latest URL to resolve hostname
      const tab = await chrome.tabs.get(tabId);
      await loadPresetForTab(tabId, tab?.url || '', card);
    } catch (e) {
      console.error('VolumeVibe: Failed to apply settings after audio-ready:', e);
    }
  }
});

function toggleHelp() {
  const helpPanel = document.getElementById('help-panel');
  const settingsPanel = document.getElementById('settings-panel');
  
  // Close settings if open
  if (settingsPanel && !settingsPanel.classList.contains('hidden')) {
    settingsPanel.classList.add('hidden');
    settingsPanel.setAttribute('aria-hidden', 'true');
    AppState.settingsVisible = false;
  }
  
  // Toggle help
  if (helpPanel) {
    const willShow = helpPanel.classList.contains('hidden');
    helpPanel.classList.toggle('hidden');
    helpPanel.setAttribute('aria-hidden', willShow ? 'false' : 'true');
    AppState.helpVisible = willShow;
    if (willShow) {
      const backBtn = helpPanel.querySelector('.back-button');
      if (backBtn) backBtn.focus();
    } else if (AppState.lastFocusEl && typeof AppState.lastFocusEl.focus === 'function') {
      AppState.lastFocusEl.focus();
    }
    debugLog('VolumeVibe: Help panel toggled');
  }
}

/**
 * Toggles the settings panel visibility
 */
function toggleSettings() {
  const helpPanel = document.getElementById('help-panel');
  const settingsPanel = document.getElementById('settings-panel');
  
  // Close help if open
  if (helpPanel && !helpPanel.classList.contains('hidden')) {
    helpPanel.classList.add('hidden');
    helpPanel.setAttribute('aria-hidden', 'true');
    AppState.helpVisible = false;
  }
  
  // Toggle settings
  if (settingsPanel) {
    const willShow = settingsPanel.classList.contains('hidden');
    settingsPanel.classList.toggle('hidden');
    settingsPanel.setAttribute('aria-hidden', willShow ? 'false' : 'true');
    AppState.settingsVisible = willShow;
    if (willShow) {
      const backBtn = settingsPanel.querySelector('.back-button');
      if (backBtn) backBtn.focus();
    } else if (AppState.lastFocusEl && typeof AppState.lastFocusEl.focus === 'function') {
      AppState.lastFocusEl.focus();
    }
    debugLog('VolumeVibe: Settings panel toggled');
  }
}

/**
 * Closes the help panel
 */
function closeHelp() {
  const helpPanel = document.getElementById('help-panel');
  if (helpPanel) {
    helpPanel.classList.add('hidden');
    helpPanel.setAttribute('aria-hidden', 'true');
    AppState.helpVisible = false;
    if (AppState.lastFocusEl && typeof AppState.lastFocusEl.focus === 'function') {
      AppState.lastFocusEl.focus();
    }
    debugLog('VolumeVibe: Help panel closed');
  }
}

/**
 * Closes the settings panel
 */
function closeSettings() {
  const settingsPanel = document.getElementById('settings-panel');
  if (settingsPanel) {
    settingsPanel.classList.add('hidden');
    settingsPanel.setAttribute('aria-hidden', 'true');
    AppState.settingsVisible = false;
    if (AppState.lastFocusEl && typeof AppState.lastFocusEl.focus === 'function') {
      AppState.lastFocusEl.focus();
    }
    debugLog('VolumeVibe: Settings panel closed');
  }
}

/**
 * Handles keyboard shortcuts for quick access
 */
function handleKeyboardShortcuts(event) {
  // Only handle shortcuts if no input is focused
  if (document.activeElement.tagName === 'INPUT') return;
  // Respect setting to disable keyboard shortcuts
  if (AppState.settings && AppState.settings.keyboardShortcuts === false) return;
  
  switch(event.key.toLowerCase()) {
    case 'h':
      if (!event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        toggleHelp();
      }
      break;
    case 's':
      if (!event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        toggleSettings();
      }
      break;
    case 'n':
      if (!event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        toggleNormalizerForCurrentTab();
      }
      break;
    case 'escape':
      event.preventDefault();
      closeHelp();
      closeSettings();
      break;
  }
}

/**
 * Quickly toggles normalizer for the current tab
 */
function toggleNormalizerForCurrentTab() {
  const currentTabCard = document.querySelector('.tab-card.current-tab');
  if (!currentTabCard) return;
  
  const normalizerSlider = currentTabCard.querySelector('[data-feature="normalizer"]');
  if (!normalizerSlider) return;
  
  // Toggle between Light (40) and Strong (80) on 0–100 scale
  const currentValue = parseFloat(normalizerSlider.value);
  const newValue = currentValue <= 40 ? 80 : 40;
  
  normalizerSlider.value = newValue;
  
  // Trigger change event
  const event = new Event('input', { bubbles: true });
  normalizerSlider.dispatchEvent(event);
  
  // Show brief feedback
  showStatus(`Normalizer: ${formatNormalizerDisplay(newValue)}`, 'success');
}

/**
 * Handles auto-enhance setting toggle
 */
async function handleAutoEnhanceToggle(event) {
  const enabled = event.target.checked;
  try {
    await chrome.storage.sync.set({ autoEnhance: enabled });
    AppState.settings.autoEnhance = enabled;
    debugLog(`VolumeVibe: Auto-enhance ${enabled ? 'enabled' : 'disabled'}`);
    
    if (enabled) {
      // Apply current settings to all audible tabs
      await applyCurrentSettingsToAllTabs();
    }
  } catch (error) {
    console.error('VolumeVibe: Failed to save auto-enhance setting:', error);
  }
}

/**
 * Applies current tab's settings to all audible tabs
 */
async function applyCurrentSettingsToAllTabs() {
  try {
    // Get current active tab
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab) {
      debugLog('VolumeVibe: No active tab found for auto-enhance');
      return;
    }
    
    // Get current tab's settings
    const currentSettings = await getAutoSavedSettings(activeTab.id);
    if (!currentSettings) {
      debugLog('VolumeVibe: No settings found for current tab, using defaults');
      return;
    }
    
    debugLog('VolumeVibe: Applying settings to all tabs:', currentSettings);
    
    // Get all audible tabs
    const audibleTabs = await chrome.tabs.query({ audible: true });
    
    for (const tab of audibleTabs) {
      if (tab.id === activeTab.id) continue; // Skip current tab
      
      debugLog(`VolumeVibe: Applying auto-enhance to tab ${tab.id}: ${tab.title?.substring(0, 30)}...`);
      
      // Start audio processing for the tab
      try {
        await chrome.runtime.sendMessage({
          type: 'start-audio-processing',
          tabId: tab.id
        });
        
        // Wait a moment for processing to start
        await new Promise(resolve => setTimeout(resolve, 300));
        
        // Apply each setting
        if (currentSettings.volume !== undefined) {
          await chrome.runtime.sendMessage({
            type: 'adjust-feature',
            tabId: tab.id,
            node: 'gainNode',
            param: 'gain',
            value: currentSettings.volume
          });
        }
        
        if (currentSettings.stereoWidth !== undefined) {
          await chrome.runtime.sendMessage({
            type: 'adjust-feature',
            tabId: tab.id,
            node: 'stereoPanner',
            param: 'pan',
            value: currentSettings.stereoWidth
          });
        }
        
        if (currentSettings.normalizerThreshold !== undefined) {
          await chrome.runtime.sendMessage({
            type: 'adjust-feature',
            tabId: tab.id,
            node: 'normalizer',
            param: 'threshold',
            value: currentSettings.normalizerThreshold
          });
        }
        
        // Auto-save the settings for this tab
        await autoSaveTabSetting(tab.id, 'volume', currentSettings.volume || 1.0);
        await autoSaveTabSetting(tab.id, 'stereoWidth', currentSettings.stereoWidth || 0.0);
        await autoSaveTabSetting(tab.id, 'normalizerThreshold', currentSettings.normalizerThreshold || 0);
        
      } catch (error) {
        console.error(`VolumeVibe: Failed to apply auto-enhance to tab ${tab.id}:`, error);
      }
    }
    
    showStatus(`Auto-enhance applied to ${audibleTabs.length - 1} tabs`, 'success');
    
  } catch (error) {
    console.error('VolumeVibe: Failed to apply auto-enhance:', error);
    showStatus('Failed to apply auto-enhance', 'error');
  }
}

/**
 * Handles keyboard shortcuts setting toggle
 */
async function handleKeyboardShortcutsToggle(event) {
  const enabled = event.target.checked;
  try {
    await chrome.storage.sync.set({ keyboardShortcuts: enabled });
    // Update AppState immediately
    AppState.settings.keyboardShortcuts = enabled;
    debugLog(`VolumeVibe: Keyboard shortcuts ${enabled ? 'enabled' : 'disabled'}`);
  } catch (error) {
    console.error('VolumeVibe: Failed to save keyboard shortcuts setting:', error);
  }
}

/**
 * Handles volume warnings setting toggle
 */
async function handleVolumeWarningsToggle(event) {
  const enabled = event.target.checked;
  try {
    await chrome.storage.sync.set({ volumeWarnings: enabled });
    // Update AppState immediately so handleSliderChange uses the new value
    AppState.settings.volumeWarnings = enabled;
    debugLog(`VolumeVibe: Volume warnings ${enabled ? 'enabled' : 'disabled'}`);
    
    // Update all existing volume sliders to show/hide warnings
    const volumeSliders = document.querySelectorAll('[data-feature="volume"]');
    volumeSliders.forEach(slider => {
      const cautionElement = slider.closest('.control-group').querySelector('.volume-caution');
      if (cautionElement) {
        if (!enabled) {
          cautionElement.classList.remove('show');
          slider.classList.remove('volume-warning');
        } else {
          const value = parseFloat(slider.value);
          if (value > 2.0) {
            cautionElement.classList.add('show');
          }
          if (value > 1.5) {
            slider.classList.add('volume-warning');
          }
        }
      }
    });
  } catch (error) {
    console.error('VolumeVibe: Failed to save volume warnings setting:', error);
  }
}

/**
 * Handles debug mode toggle and persistence
 */
async function handleDebugModeToggle(event) {
  const enabled = event.target.checked;
  try {
    await chrome.storage.sync.set({ debugMode: enabled });
    // Update AppState immediately
    AppState.debugMode = enabled;
    debugLog(`VolumeVibe: Debug mode ${enabled ? 'enabled' : 'disabled'}`);
  } catch (error) {
    console.error('VolumeVibe: Failed to save debug mode setting:', error);
  }
}

/**
 * Wires up all static UI event listeners on popup load
 */
function setupEventListeners() {
  // Global keyboard shortcuts
  document.addEventListener('keydown', handleKeyboardShortcuts);
  
  // Settings toggles
  const autoEnhanceCheckbox = document.querySelector('#auto-enhance');
  if (autoEnhanceCheckbox) {
    autoEnhanceCheckbox.addEventListener('change', handleAutoEnhanceToggle);
  }
  
  const debugCheckbox = document.querySelector('#debug-mode');
  if (debugCheckbox) {
    debugCheckbox.addEventListener('change', handleDebugModeToggle);
  }
  
  const keyboardShortcutsCheckbox = document.querySelector('#keyboard-shortcuts');
  if (keyboardShortcutsCheckbox) {
    keyboardShortcutsCheckbox.addEventListener('change', handleKeyboardShortcutsToggle);
  }
  
  const volumeWarningsCheckbox = document.querySelector('#volume-warnings');
  if (volumeWarningsCheckbox) {
    volumeWarningsCheckbox.addEventListener('change', handleVolumeWarningsToggle);
  }

  // Tabs switching
  const tabCurrentBtn = document.getElementById('tab-current');
  const tabOtherBtn = document.getElementById('tab-other');
  const currentPanel = document.getElementById('current-tab-panel');
  const otherPanel = document.getElementById('other-tabs-panel');

  function switchTab(which) {
    const isCurrent = which === 'current';
    // Buttons
    if (tabCurrentBtn) {
      tabCurrentBtn.classList.toggle('active', isCurrent);
      tabCurrentBtn.setAttribute('aria-selected', String(isCurrent));
      tabCurrentBtn.tabIndex = isCurrent ? 0 : -1;
    }
    if (tabOtherBtn) {
      tabOtherBtn.classList.toggle('active', !isCurrent);
      tabOtherBtn.setAttribute('aria-selected', String(!isCurrent));
      tabOtherBtn.tabIndex = !isCurrent ? 0 : -1;
    }
    // Panels: toggle active class and hidden attribute
    if (currentPanel) {
      currentPanel.classList.toggle('active', isCurrent);
      if (isCurrent) {
        currentPanel.removeAttribute('hidden');
        currentPanel.setAttribute('aria-hidden', 'false');
      } else {
        currentPanel.setAttribute('hidden', '');
        currentPanel.setAttribute('aria-hidden', 'true');
      }
    }
    if (otherPanel) {
      otherPanel.classList.toggle('active', !isCurrent);
      if (!isCurrent) {
        otherPanel.removeAttribute('hidden');
        otherPanel.setAttribute('aria-hidden', 'false');
      } else {
        otherPanel.setAttribute('hidden', '');
        otherPanel.setAttribute('aria-hidden', 'true');
      }
    }
  }

  if (tabCurrentBtn) {
    tabCurrentBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchTab('current');
      tabCurrentBtn.focus();
    });
  }
  if (tabOtherBtn) {
    tabOtherBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchTab('other');
      tabOtherBtn.focus();
    });
  }

  // Keyboard navigation for tabs (ArrowLeft/ArrowRight/Home/End)
  const tabsNav = document.querySelector('.tabs-nav');
  if (tabsNav) {
    tabsNav.addEventListener('keydown', (e) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(e.key)) return;
      const tabs = [tabCurrentBtn, tabOtherBtn].filter(Boolean);
      const activeEl = document.activeElement;
      const idx = tabs.indexOf(activeEl);
      let targetIdx = idx;
      if (e.key === 'ArrowRight') {
        targetIdx = (idx + 1 + tabs.length) % tabs.length;
      } else if (e.key === 'ArrowLeft') {
        targetIdx = (idx - 1 + tabs.length) % tabs.length;
      } else if (e.key === 'Home') {
        targetIdx = 0;
      } else if (e.key === 'End') {
        targetIdx = tabs.length - 1;
      }
      if (targetIdx !== -1 && tabs[targetIdx]) {
        e.preventDefault();
        const target = tabs[targetIdx];
        const which = (target === tabCurrentBtn) ? 'current' : 'other';
        switchTab(which);
        target.focus();
      }
    });
  }

  // Data-action click delegation for all buttons/links
  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = el.getAttribute('data-action');
    // Remember source element for focus restoration
    AppState.lastFocusEl = el;
    switch (action) {
      case 'toggle-theme':
        event.preventDefault();
        toggleTheme();
        break;
      case 'toggle-help':
        event.preventDefault();
        toggleHelp();
        break;
      case 'toggle-settings':
        event.preventDefault();
        toggleSettings();
        break;
      case 'close-help':
        event.preventDefault();
        closeHelp();
        break;
      case 'close-settings':
        event.preventDefault();
        closeSettings();
        break;
      case 'clear-presets':
        event.preventDefault();
        clearAllPresets();
        break;
      case 'donate':
        event.preventDefault();
        openExternal(SUPPORT_LINKS.donate);
        break;
      case 'rate':
        event.preventDefault();
        openExternal(SUPPORT_LINKS.rate);
        break;
      default:
        break;
    }
  });
}

// External support links (replace with your real links when available)
const SUPPORT_LINKS = {
  donate: 'https://buymeacoffee.com/happyapps',
  rate: 'https://chromewebstore.google.com/detail/volumevibe/lhmobhicjjhgakglccljhkfhdlldifcp/reviews'
};

function openExternal(url) {
  try {
    if (!url) return;
    let u;
    try {
      u = new URL(url);
    } catch (_) {
      showStatus('Invalid link', 'error');
      return;
    }
    const scheme = u.protocol;
    if (scheme !== 'https:' && scheme !== 'http:') {
      showStatus('Blocked non-http(s) link', 'error');
      return;
    }
    chrome.tabs.create({ url: u.toString() });
  } catch (e) {
    console.error('VolumeVibe: Failed to open external link:', e);
    showStatus('Could not open link', 'error');
  }
}

/**
 * Loads and applies saved settings on startup
 */
async function loadSavedSettings() {
  try {
    const settings = await chrome.storage.sync.get([
      'autoEnhance', 
      'keyboardShortcuts', 
      'volumeWarnings',
      'debugMode'
    ]);
    
    // Apply auto-enhance setting (default: false)
    const autoEnhanceCheckbox = document.querySelector('#auto-enhance');
    if (autoEnhanceCheckbox) {
      autoEnhanceCheckbox.checked = settings.autoEnhance || false;
    }
    
    // Apply debug mode (default: false)
    const debugCheckbox = document.querySelector('#debug-mode');
    AppState.debugMode = settings.debugMode === true ? true : false;
    if (debugCheckbox) {
      debugCheckbox.checked = AppState.debugMode;
    }
    
    // Apply keyboard shortcuts setting (default: true)
    const keyboardShortcutsCheckbox = document.querySelector('#keyboard-shortcuts');
    if (keyboardShortcutsCheckbox) {
      keyboardShortcutsCheckbox.checked = settings.keyboardShortcuts !== false;
    }
    
    // Apply volume warnings setting (default: true)
    const volumeWarningsCheckbox = document.querySelector('#volume-warnings');
    if (volumeWarningsCheckbox) {
      volumeWarningsCheckbox.checked = settings.volumeWarnings !== false;
    }
    
    // Store settings in app state for easy access
    AppState.settings = {
      autoEnhance: settings.autoEnhance || false,
      keyboardShortcuts: settings.keyboardShortcuts !== false,
      volumeWarnings: settings.volumeWarnings !== false
    };
    
  } catch (error) {
    console.error('VolumeVibe: Failed to load saved settings:', error);
  }
}

/**
 * Sets up tooltip functionality for help icons
 */
function setupTooltips() {
  document.addEventListener('click', (event) => {
    if (event.target.closest('.help-tooltip-trigger')) {
      event.preventDefault();
      const trigger = event.target.closest('.help-tooltip-trigger');
      const tooltipType = trigger.dataset.tooltip;
      showTooltip(trigger, tooltipType);
    } else {
      // Close any open tooltips when clicking elsewhere
      hideAllTooltips();
    }
  });
}

/**
 * Shows a tooltip for the specified type
 */
function showTooltip(trigger, type) {
  hideAllTooltips(); // Close any existing tooltips
  
  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip';
  
  let content = '';
  switch (type) {
    case 'stereo':
      content = 'Controls left/right audio balance';
      break;
    case 'normalizer':
      content = 'Balances loud and quiet audio levels';
      break;
    default:
      content = 'Help information';
  }
  
  tooltip.innerHTML = content;
  trigger.appendChild(tooltip);
  
  // Position tooltip above the trigger (CSS handles positioning)
  // No need for manual positioning since CSS uses relative positioning
  
  // Show tooltip after a brief delay
  setTimeout(() => {
    tooltip.classList.add('show');
  }, 10);
  
  // Auto-hide after 3 seconds
  setTimeout(() => {
    hideAllTooltips();
  }, 3000);
}

/**
 * Hides all tooltips
 */
function hideAllTooltips() {
  const tooltips = document.querySelectorAll('.tooltip');
  tooltips.forEach(tooltip => {
    tooltip.classList.remove('show');
    setTimeout(() => {
      if (tooltip.parentNode) {
        tooltip.parentNode.removeChild(tooltip);
      }
    }, 300);
  });
}

/**
 * Resets all controls to default values
 */
async function resetToDefaults(tabId) {
  const card = document.querySelector(`[data-tab-id="${tabId}"]`);
  if (!card) return;
  
  // Get neutral defaults
  const defaults = getNeutralDefaults();
  
  // Clear auto-saved settings for this tab first
  if (AppState.tabSettings[tabId]) {
    delete AppState.tabSettings[tabId];
    debugLog(`VolumeVibe: Cleared auto-saved settings for tab ${tabId}`);
  }
  
  // Reset volume to neutral (100%)
  const volumeSlider = card.querySelector('[data-feature="volume"]');
  const volumeDisplay = card.querySelector('[data-display="volume"]');
  if (volumeSlider) {
    volumeSlider.value = defaults.volume.toString();
    volumeDisplay.textContent = formatVolumeDisplay(defaults.volume);
    
    // Send to audio processor
    chrome.runtime.sendMessage({
      type: 'adjust-feature',
      tabId: tabId,
      node: 'gainNode',
      param: 'gain',
      value: defaults.volume
    });
    
    // Auto-save the neutral value
    await autoSaveTabSetting(tabId, 'volume', defaults.volume);
  }
  
  // Reset stereo to neutral (center)
  const stereoSlider = card.querySelector('[data-feature="stereo"]');
  const stereoDisplay = card.querySelector('[data-display="stereo"]');
  if (stereoSlider) {
    stereoSlider.value = defaults.stereoWidth.toString();
    stereoDisplay.textContent = formatStereoDisplay(defaults.stereoWidth);
    
    // Send to audio processor
    chrome.runtime.sendMessage({
      type: 'adjust-feature',
      tabId: tabId,
      node: 'stereoPanner',
      param: 'pan',
      value: defaults.stereoWidth
    });
    
    // Auto-save the neutral value
    await autoSaveTabSetting(tabId, 'stereoWidth', defaults.stereoWidth);
  }
  
  // Reset normalizer to neutral (no normalization)
  const normalizerSlider = card.querySelector('[data-feature="normalizer"]');
  const normalizerDisplay = card.querySelector('[data-display="normalizer"]');
  if (normalizerSlider) {
    normalizerSlider.value = defaults.normalizerThreshold.toString();
    normalizerDisplay.textContent = formatNormalizerDisplay(defaults.normalizerThreshold);
    
    // Send to audio processor
    chrome.runtime.sendMessage({
      type: 'adjust-feature',
      tabId: tabId,
      node: 'normalizer',
      param: 'threshold',
      value: defaults.normalizerThreshold
    });
    
    // Auto-save the neutral value
    await autoSaveTabSetting(tabId, 'normalizerThreshold', defaults.normalizerThreshold);
  }
  
  // Clear any volume warning classes
  if (volumeSlider) {
    volumeSlider.classList.remove('volume-warning');
    const cautionElement = card.querySelector('.volume-caution');
    if (cautionElement) {
      cautionElement.classList.remove('show');
    }
  }
  
  showStatus('Controls reset to default', 'success');
}

/**
 * Initialize popup when DOM is ready
 */
document.addEventListener('DOMContentLoaded', async () => {
  try {
    debugLog('VolumeVibe: DOM loaded, initializing...');
    // Apply saved theme first to avoid flash and ensure consistent layout colors
    await loadSavedTheme();
    setupEventListeners();
    await initializePopup();
  } catch (error) {
    console.error('VolumeVibe: Failed to initialize:', error);
    createErrorState('Failed to initialize extension');
  }
});