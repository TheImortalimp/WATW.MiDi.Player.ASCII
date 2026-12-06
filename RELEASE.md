# WATW MiDi Player ASCII 1.0.0 Full-Fixed

**Current release: 6 December 2026, Windows x64.** This update addresses the three issues River found while playing the first public build. It keeps the same file formats, settings profile, instruments and twelve colour themes.

| Version | Installer | Portable | Checksums |
| --- | --- | --- | --- |
| **1.0.0 Full-Fixed (current)** | [Download 1.0.0 EXE](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/WATW-MiDi-Player-ASCII-1.0.0-win-x64-setup.exe) | [Download 1.0.0 ZIP](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/WATW-MiDi-Player-ASCII-1.0.0-win-x64.zip) | [1.0.0 SHA-256](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/SHA256SUMS.txt) |
| 0.1.0 (original, superseded) | [Download 0.1.0 EXE](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/WATW-MiDi-Player-ASCII-0.1.0-win-x64-setup.exe) | [Download 0.1.0 ZIP](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/WATW-MiDi-Player-ASCII-0.1.0-win-x64.zip) | [0.1.0 SHA-256](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/SHA256SUMS.txt) |

## What changed

* Click **[W]** without stopping playback or recording. All 22 marked panels can open in their own windows, including the MIDI monitor. The banner and instrument rack stay in the main window.
* In **PENCIL** mode, hold the left mouse button and drag across the main piano roll to draw one longer note. Release to commit it; one undo removes it. A click still adds one grid step or deletes an existing note.
* Click **[M]** or **[S]** again to unmute or unsolo while playback continues. The highlighted text no longer loses mouse clicks when the meters redraw.

See the [regression smoke test and reproduction steps](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/v1.0.0/bugfixes.md) and the [packaged smoke results](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/smoke-test.json).

## Install or run portably

On 64-bit Windows 10 or 11, close the old player and run the per-user installer, or extract the **entire ZIP** to a separate folder and run `WATW MiDi Player ASCII.exe`. Neither requires administrator rights. A MIDI device is optional. The installer does not change your default MIDI player.

The downloads are **unsigned**. Compare `Get-FileHash <download> -Algorithm SHA256` with the checksum file for that version. The release also includes the [manual](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/v1.0.0/MANUAL.md), source and documentation. The [0.1.0 release and its original notes](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/tag/v0.1.0) remain available unchanged.

Made by River Lyle Reuveni and GitHub Copilot. The app and demos are public domain under the Unlicense; keeping them free is a request, not a restriction. Bundled third-party components retain [their own licences](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/v1.0.0/THIRD_PARTY_NOTICES.md).
