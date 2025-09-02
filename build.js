const fs = require('fs');
const path = require('path');

// Build directory
const buildDir = 'VolumeVibe-build';

// Files to copy for the Chrome extension
const filesToCopy = [
  'manifest.json',
  'background.js',
  'popup.html',
  'popup.js',
  'popup.css',
  'offscreen.html',
  'offscreen.js',
  'icon.png',
  'icon.svg',
  'privacy.html',
  'assets/Logo.png',
  'icons/icon-16.png',
  'icons/icon-48.png',
  'icons/icon-128.png'
];

// Create build directory
if (fs.existsSync(buildDir)) {
  fs.rmSync(buildDir, { recursive: true, force: true });
}
fs.mkdirSync(buildDir, { recursive: true });

// Copy files
console.log('Building VolumeVibe extension...');
filesToCopy.forEach(file => {
  const srcPath = path.join(__dirname, file);
  const destPath = path.join(__dirname, buildDir, file);
  
  if (fs.existsSync(srcPath)) {
    // Create directory if it doesn't exist (for nested paths like assets/Logo.png)
    const destDir = path.dirname(destPath);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }
    fs.copyFileSync(srcPath, destPath);
    console.log(`✓ Copied ${file}`);
  } else {
    console.warn(`⚠ File not found: ${file}`);
  }
});

// Verify manifest-declared assets and critical files exist in build
try {
  const manifestPath = path.join(__dirname, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const required = new Set();

  // From manifest
  if (manifest.background && manifest.background.service_worker) {
    required.add(manifest.background.service_worker);
  }
  if (manifest.action && manifest.action.default_popup) {
    required.add(manifest.action.default_popup);
  }
  if (manifest.icons) {
    Object.values(manifest.icons).forEach(p => required.add(String(p)));
  }

  // Critical files referenced indirectly by HTML/JS
  ['popup.css', 'popup.js', 'offscreen.html', 'offscreen.js'].forEach(p => required.add(p));

  const missing = [];
  for (const rel of required) {
    const p = path.join(__dirname, buildDir, rel);
    if (!fs.existsSync(p)) {
      missing.push(rel);
    }
  }
  if (missing.length) {
    console.error('❌ Build verification failed. Missing files in build:', missing);
    process.exitCode = 1;
  } else {
    console.log('✓ Build verification passed. All required assets present.');
  }
} catch (e) {
  console.warn('⚠ Build verification skipped due to error reading manifest:', e.message);
}

console.log(`\n🎉 Build complete! Extension ready in ${buildDir}/`);
console.log('\nTo test:');
console.log('1. Open Chrome and go to chrome://extensions/');
console.log('2. Enable "Developer mode" (top right toggle)');
console.log('3. Click "Load unpacked" and select the VolumeVibe-build folder');
console.log('4. The extension should now be loaded and ready for testing');
