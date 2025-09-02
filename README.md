# VolumeVibe 🔊

A minimalist, secure Chrome extension for per-tab audio enhancement with professional-grade Web Audio API processing. Now with enhanced UI, help system, settings, and donation support!

## 🎉 **What's New in v1.0.0**

### 🎛️ **Enhanced User Interface**
- **Help System**: Built-in help panel with usage instructions and keyboard shortcuts
- **Settings Panel**: Debug mode, auto-enhance options, and preset management
- **Professional Icon**: Beautiful gradient icon with speaker and sound wave design
- **Status Indicators**: Real-time connection and processing status
- **Donation Support**: Support development with coffee donations and ratings

### 📋 **Better User Experience**
- **Enhanced Empty State**: Clear instructions and test audio button
- **Improved Descriptions**: Detailed explanations and tooltips throughout
- **Visual Feedback**: Better button states, animations, and user feedback
- **Responsive Design**: Optimized for different screen sizes
- **Error Handling**: Comprehensive troubleshooting and error messages

## Features

### 🎚️ **Per-Tab Audio Control**
- **Volume Boost**: Increase volume up to 200% with safety limiting and visual warnings
- **Stereo Width**: Adjust stereo positioning from full left to full right with live feedback
- **Dynamic Compression**: Automatic audio clarity enhancement for better sound quality
- **Real-time Processing**: Instant audio adjustments with professional-grade processing

### 💾 **Site-Specific Presets**
- **Auto-Save Settings**: Save custom audio settings for each website automatically
- **Instant Loading**: Automatically apply your preferred settings when visiting sites
- **Sync Across Devices**: Settings sync via Chrome's built-in encrypted system
- **Visual Feedback**: See when presets are loaded and saved

### ⚡ **Keyboard Shortcuts**
- `Ctrl+Shift+↑` - Increase active tab volume by 10%
- `Ctrl+Shift+↓` - Decrease active tab volume by 10%
- Works even when the popup is closed

### 🎨 **Modern Design**
- **Clean Interface**: Minimalist design that feels native to Chrome
- **Dark Mode Support**: Automatic theme switching based on system preferences
- **Responsive Layout**: Optimized for all screen sizes and accessibility
- **Professional Icons**: Emoji-enhanced controls for better visual recognition

### 🛠️ **Advanced Features**
- **Debug Mode**: Enable detailed logging for troubleshooting
- **Test Audio**: Quick access to audio sources for testing
- **Settings Management**: Comprehensive settings and preset management
- **Help & Support**: Built-in help system and donation options

## Installation

### Method 1: Load as Unpacked Extension (Development)

1. **Download the Extension**
   ```bash
   git clone <repository-url>
   cd VolumeVibe
   ```

2. **Open Chrome Extensions Page**
   - Navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top-right corner)

3. **Load the Extension**
   - Click "Load unpacked"
   - Select the `VolumeVibe` folder
   - The extension icon should appear in your toolbar

### Method 2: Chrome Web Store (Coming Soon)
The extension will be available on the Chrome Web Store once published.

## Usage

### 🚀 **Getting Started**
1. **Install Extension**: Load the extension using the instructions above
2. **Play Audio**: Start playing audio in any tab (YouTube, Spotify, Netflix, etc.)
3. **Open VolumeVibe**: Click the extension icon in your toolbar
4. **Adjust Settings**: Use the sliders to control volume and stereo width
5. **Save Presets**: Click "Save Preset" to remember settings for that site

### 📚 **Using the Help System**
- Click the **?** button in the top-right of the popup for detailed instructions
- Access keyboard shortcuts, usage tips, and troubleshooting information
- Toggle help on/off as needed

### ⚙️ **Settings Panel**
- Click the **⚙️** button to access settings
- Enable **Debug Mode** for detailed console logging
- Enable **Auto-enhance** for automatic audio processing
- Clear all presets with one click

### 🎵 **Testing Audio**
- Use the "Open Test Audio" button when no tabs are playing audio
- Quickly access popular audio sources for testing the extension
- Perfect for demonstrating the extension's capabilities

### Supported Sites
VolumeVibe works with any website that plays audio, including:
- **Video Platforms**: YouTube, Netflix, Amazon Prime Video, Vimeo
- **Music Streaming**: Spotify, Apple Music, SoundCloud, Bandcamp
- **Live Streaming**: Twitch, YouTube Live, Facebook Live
- **Podcasts**: Spotify Podcasts, Apple Podcasts, Google Podcasts
- **Education**: Coursera, Khan Academy, Udemy
- **Any HTML5 audio/video content**

### Understanding the Controls

#### 🔊 Volume Control
- **Range**: 0% to 200% (0x to 2x amplification)
- **Default**: 100% (no change)
- **Safety**: Visual warning (orange slider) above 150% to prevent hearing damage
- **Protection**: Hard limiting prevents audio clipping at any volume

#### 🎧 Stereo Width Control
- **Range**: Full Left (-100%) to Full Right (+100%)
- **Center**: 0% (no panning)
- **Live Display**: Shows percentage and direction in real-time
- **Use Cases**: Balance audio, create stereo effects, compensate for hearing differences

## Privacy & Security

### 🔒 **Privacy-First Design**
- **Local Processing**: All audio processing happens on your device
- **No Data Collection**: Zero personal information collected or transmitted
- **No Audio Recording**: Audio content is never saved or analyzed
- **Minimal Permissions**: Only essential permissions requested

### 🛡️ **Security Features**
- **No Script Injection**: Never modifies website content
- **Manifest V3**: Latest security standards compliance
- **Open Source**: Code can be audited for security and privacy

### 📊 **What Data is Stored**
- **Site Preferences**: Only hostname (e.g., "youtube.com") and your audio settings
- **Settings**: Debug mode and auto-enhance preferences
- **Sync Storage**: Uses Chrome's encrypted sync system
- **No Tracking**: No analytics, advertising, or user tracking

## Technical Details

### Architecture
```
User Interface (popup.js)
    ↓ Messages
Background Service Worker (background.js)
    ↓ Message Forwarding  
Offscreen Audio Processor (offscreen.js)
    ↓ Web Audio API
Browser Tab Audio Output
```

### Audio Processing Chain
```
Tab Audio Input
    ↓
Safety Limiter (prevents clipping)
    ↓
Gain Node (volume control)
    ↓
Dynamic Compressor (clarity enhancement)
    ↓
Stereo Panner (width control)
    ↓
Audio Output
```

### Browser Compatibility
- ✅ Google Chrome (v88+)
- ✅ Microsoft Edge (v88+)
- ✅ Brave Browser
- ✅ Any Chromium-based browser with Manifest V3 support

## Development

### Project Structure
```
VolumeVibe/
├── docs/                    # Comprehensive documentation
├── manifest.json           # Extension configuration
├── background.js           # Service worker
├── offscreen.js           # Audio processing engine
├── offscreen.html         # Offscreen document
├── popup.html             # Enhanced user interface
├── popup.css              # Complete design system
├── popup.js               # Enhanced UI controller
├── privacy.html           # Privacy policy
├── icon.svg              # Vector icon source
└── icon.png              # Extension icon
```

### Development Setup
1. Clone the repository
2. Make changes to the code
3. Reload the extension in `chrome://extensions/`
4. Test functionality with audio-playing tabs
5. Use debug mode for detailed logging

### Contributing
1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly across different browsers and sites
5. Submit a pull request with detailed description

## Troubleshooting

### Extension Not Working?
1. **Check Permissions**: Ensure the extension has necessary permissions
2. **Reload Extension**: Go to `chrome://extensions/` and click the reload button
3. **Restart Browser**: Sometimes a browser restart is needed
4. **Enable Debug Mode**: Use settings panel to enable detailed logging
5. **Check Console**: Open DevTools and check for error messages

### No Audio Controls Showing?
1. **Verify Audio**: Make sure the tab is actually playing audio (look for speaker icon in tab)
2. **Try Test Audio**: Use the "Open Test Audio" button to test with known working sources
3. **Refresh Popup**: Close and reopen the extension popup
4. **Check Tab Status**: Ensure tab audio isn't muted in Chrome
5. **Try Different Sites**: Test with YouTube or Spotify to verify functionality

### Presets Not Saving?
1. **Storage Permissions**: Verify storage permission is granted in extension settings
2. **Chrome Sync**: Check if Chrome sync is enabled (optional but recommended)
3. **Clear and Retry**: Use settings panel to clear all presets and try again
4. **Check Debug Logs**: Enable debug mode to see detailed save/load information

### Audio Quality Issues?
1. **Check Source**: Ensure the original audio source is high quality
2. **Reset Settings**: Try default settings (100% volume, center stereo)
3. **Disable Auto-enhance**: Turn off auto-enhance in settings if enabled
4. **Test Different Sites**: Some sites may have different audio characteristics

### Keyboard Shortcuts Not Working?
1. **Check Chrome Settings**: Go to `chrome://extensions/shortcuts` to verify shortcuts
2. **Resolve Conflicts**: Make sure no other extensions use the same shortcuts
3. **Active Tab**: Ensure the tab with audio is the active tab
4. **Extension Permissions**: Verify the extension has proper permissions

## FAQ

**Q: Does this work with Netflix/Spotify/YouTube Premium?**
A: Yes! VolumeVibe works with any website that plays audio through your browser, including premium services.

**Q: Will this damage my speakers or hearing?**
A: No. VolumeVibe includes multiple safety features: hard limiting prevents audio clipping, visual warnings appear at high volumes, and you maintain full control over all settings.

**Q: Does this slow down my browser?**
A: No. The extension uses efficient Web Audio API processing with minimal CPU overhead and automatic resource cleanup.

**Q: Can I use this in incognito mode?**
A: Yes, but you'll need to enable the extension for incognito mode in Chrome settings (`chrome://extensions/`).

**Q: What happens to my settings if I uninstall?**
A: All settings and presets are automatically removed when you uninstall the extension. Your privacy is fully protected.

**Q: How do I support the developer?**
A: Use the donation buttons in the extension popup! You can buy the developer a coffee or rate the extension 5 stars.

**Q: Can I suggest new features?**
A: Absolutely! Open an issue on GitHub with your feature request and detailed explanation.

## Support Development

### 💝 **Show Your Support**
- ☕ **Buy me a coffee**: Help fuel late-night coding sessions
- ⭐ **Rate 5 stars**: Help others discover VolumeVibe
- 🐛 **Report bugs**: Help improve the extension for everyone
- 💡 **Suggest features**: Share your ideas for future updates

### 📞 **Get Help**
- **Built-in Help**: Click the ? button in the extension popup
- **GitHub Issues**: Report bugs and request features
- **Privacy Questions**: Review our comprehensive privacy policy
- **Technical Support**: Check troubleshooting section above

## Version History

### v1.0.0 (Current) - The Complete Experience
- ✨ **New**: Enhanced UI with help system and settings
- ✨ **New**: Donation support and rating system
- ✨ **New**: Professional gradient icon design
- ✨ **New**: Debug mode and detailed error handling
- ✨ **New**: Test audio functionality
- ✨ **New**: Comprehensive status indicators
- 🎚️ **Core**: Per-tab volume control up to 200%
- 🎧 **Core**: Stereo width adjustment with live feedback
- 💾 **Core**: Site-specific presets with auto-loading
- ⚡ **Core**: Keyboard shortcuts for quick access
- 🎨 **Core**: Modern UI with dark mode support
- 🔒 **Core**: Complete privacy protection and security

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- Thanks to the Web Audio API for enabling high-quality audio processing
- Inspired by the need for better browser audio control
- Built with love for the Chrome extension community

---

**Made with ❤️ for better web audio experiences**

*Enjoying VolumeVibe? Consider supporting development with a coffee donation! ☕* 