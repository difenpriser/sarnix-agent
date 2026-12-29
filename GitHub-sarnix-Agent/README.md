# Sarnix Agent

Persian Windows desktop assistant with permission-controlled tools, Telegram remote commands, Gmail integration and optional local speech recognition.

This repository contains source code only. It does not contain API keys, personal settings, task history, user projects, desktop executables or model downloads.

## Development

Requires Node.js 22+ on Windows. Run npm test for automated checks; optional installed-model tests may skip without runtime assets. Run npm start for the local web interface. Full desktop use requires Electron, speech assets and a separately assembled portable distribution; this source snapshot is not a one-click desktop installer. Build the Windows UI helper with desktop/build-desktop-host.ps1. The desktop controller currently expects SarnixDesktopHost-v4.exe; copy the built helper to that filename.

Enter credentials through the local app settings; never put them into tracked files. Private runtime data is excluded by .gitignore. See the Persian guides for features and limitations.

## Licensing

Source is provided under GPL-3.0-or-later. See LICENSE. Optional TinyASR engine/models use GPL-3.0-or-later; obtain them from the official upstream and comply with its corresponding-source obligations when distributing binaries. Other optional runtime dependencies retain their own licenses; see desktop/THIRD-PARTY-NOTICES.md. No third-party model or executable is included here.

## Publication

Review staged changes before publishing. Enable GitHub secret scanning and push protection. A local scan is not a guarantee that every sensitive value has been detected.
