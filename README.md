# Pulse Audio Visualizer

A standalone, local audio visualizer. A pure-black ferrofluid orb floats on a white canvas and moves toward the viewer with bass, while treble and rhythm create fine surface ripples and pulses. The orb is a subdivided 3D sphere deformed by GPU vertex shaders with animated Perlin noise. Load music files, listen to room audio through a microphone, or share system audio from another app. Audio stays on your device.

## Run it in a browser

Open `index.html` in a modern browser. No install, server, or build step is required. Use **Add tracks** to select one or more audio files, or drag files onto the visualizer or queue. WAV, FLAC, M4A, MP3, AAC, OGG, AIFF, and other audio formats can be selected. Actual playback depends on the codecs built into your browser; selecting a file does not guarantee the browser can decode it.

## Build the Windows app

Install Node.js 22 or newer, then run `npm install` and `npm run dist:win` from this folder. The build creates `release/Pulse Audio Visualizer-Setup-1.0.0-x64.exe` and `release/Pulse Audio Visualizer-Portable-1.0.0-x64.exe`. The setup version installs the app; the portable version runs without installation. The desktop app opens maximized to use the full screen. Audio is still loaded locally from the computer.

## Controls

- Play/pause, previous/next track, track seeking, and volume.
- The loop button cycles between off, repeat-current-track, and repeat-queue. The queue button opens a glassy queue window; press Escape, the close control, or the queue button again to dismiss it.
- The visualizer fits the browser window without page-level scrolling. Long queues scroll within the queue window.
- Playback, audio-input, fullscreen, and queue controls are grouped within the white workspace.
- The app opens in a clean, full-window visualizer view. The top-right control toggles browser fullscreen without revealing the old player interface.
- The clean view keeps custom previous, play/pause, next, loop, and queue buttons below the orb.
- Use **Room mic** to visualize sound picked up by your microphone, or **System audio** to choose a screen and visualize audio from other apps. Both inputs are opt-in and analyzed locally. The Windows desktop app asks which screen to share and captures system loopback audio; browser and other-platform support depends on the available capture APIs.
- Bass from 60–150 Hz drives the orb's forward movement; bass (20–150 Hz) also drives the speed and amplitude of traveling waves. Treble (2,000–4,000 Hz) adds fine ripples, and detected beats pulse the surface. Mids (150–2,000 Hz) continue to drive broader surface ripples. Frequency levels are smoothed with a quick attack and slower release for a viscous response.
- MP3 ID3 title and contributing-artist tags are shown when available; the filename is used as a fallback.
- Tap or click the orb to send ripples across its surface. On supported mobile devices, tilt after tapping the orb to move the fluid toward the lower edge.
- Next and queue selections switch tracks immediately. Select a queued track to play it; **Clear** removes the queue.
- The live magnetic-fluid orb is the visualizer.
- The visualizer uses a white background and a monochrome black-and-white control theme.

Audio playback and frequency analysis use the browser's Web Audio API; the orb renders with WebGL. Browser autoplay rules may require pressing Play before audio can start.
