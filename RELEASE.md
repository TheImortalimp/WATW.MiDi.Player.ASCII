# WATW MiDi Player ASCII 0.1.0: release notes

**Released 6 December 2026.** The first public release.

An all-ASCII **MIDI file player and live-input DAW for Windows**. Open any `.mid` and watch it drawn as text in 24 live panels, hear it through built-in or SoundFont instruments, play along from a MIDI keyboard, write a piece from scratch, and export it as `.mid` or `.mp3`. The file name of the MIDI becomes the big title.

Free to use, copy and share: public domain ([Unlicense](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/main/LICENSE)). Made by River Lyle Reuveni ([@TheImortalimp](https://github.com/TheImortalimp), [imortalimp.nl](https://www.imortalimp.nl)) together with GitHub Copilot, as a December 2026 gift.

## Download

All files are on the release page: <https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/tag/v0.1.0>

| File | Size | What it is |
| --- | --- | --- |
| [WATW-MiDi-Player-ASCII-0.1.0-win-x64-setup.exe](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/WATW-MiDi-Player-ASCII-0.1.0-win-x64-setup.exe) | about 150 MB | **Installer** for the current user. Choose the folder, get desktop and Start-menu shortcuts, and the player is offered for `.mid`, `.midi`, `.kar` and `.rmi` files. |
| [WATW-MiDi-Player-ASCII-0.1.0-win-x64.zip](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/WATW-MiDi-Player-ASCII-0.1.0-win-x64.zip) | about 183 MB | **Unpackable zip.** Nothing to install: unzip anywhere and run `WATW MiDi Player ASCII.exe`. |
| [SHA256SUMS.txt](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/SHA256SUMS.txt) | tiny | The SHA-256 checksum of the installer and of the zip. |
| [LICENSE](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/LICENSE) | | The licence: the Unlicense (public domain). |
| [README.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/README.md) | | What it is, how to install and build it. |
| [MANUAL.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/MANUAL.md) | | Every function and every shortcut. |
| [RELEASE.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/RELEASE.md) | | This file. |
| [NOTES.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/NOTES.md) | | Where it came from and what inspired it. |
| [THIRD_PARTY_NOTICES.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/THIRD_PARTY_NOTICES.md) | | The open-source parts and their licences. |
| [SECURITY.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/SECURITY.md) | | The security model and its limits. |
| [AUDIO.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/AUDIO.md) | | How the sound is made, levelled and exported. |
| [FRAMEWORK.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/FRAMEWORK.md) | | The design: the framework choice, the architecture and the modules. |

The licence and the documents are also **inside both downloads**: `LICENSE.txt`, `README.md`, `MANUAL.md`, `RELEASE.md`, `NOTES.md`, `THIRD_PARTY_NOTICES.md` and `SECURITY.md` sit next to the program, `AUDIO.md` and `FRAMEWORK.md` are in its `docs` folder, and the licence texts of the third-party parts are in its `licenses` folder.

The checksums are on the release page, not in this file: this file is packed into the two downloads, so it cannot contain their checksums. To check a download, open PowerShell in the folder that holds it and run

```
Get-FileHash .\WATW-MiDi-Player-ASCII-0.1.0-win-x64-setup.exe -Algorithm SHA256
Get-FileHash .\WATW-MiDi-Player-ASCII-0.1.0-win-x64.zip -Algorithm SHA256
```

then compare the result with `SHA256SUMS.txt`.

## Requirements

* Windows 10 or 11, 64-bit (x64).
* Speakers or headphones. A MIDI keyboard or controller is optional.
* No other software is needed: the program, its sounds and its SoundFont are all in the download.

## Install

**Installer:** run `WATW-MiDi-Player-ASCII-0.1.0-win-x64-setup.exe`, pick a folder (or keep the default in your user profile), and finish. It needs no administrator rights. Start the player from the Start menu or the desktop shortcut, or open a MIDI file with it: right-click the file, *Open with*, and choose *Always* if you want it as the default. The installer never changes your Windows default app by itself, so a double-click opens this player only for a type where Windows has no other choice yet; otherwise Windows keeps your player or asks which one to use.

**Zip:** unzip the whole archive to a folder you like and run `WATW MiDi Player ASCII.exe`. To remove it, delete the folder.

**Windows may warn you.** The files are **not code-signed** (a signing certificate costs money, and this is a free gift), so Windows SmartScreen can say it protected your PC the first time. You can compare the checksum, read the source (it is all in the repository, and the build is described in the README), or build the app yourself before you decide to run it.

**Uninstall:** Windows Settings, Apps, *WATW MiDi Player ASCII*. Your settings stay in `%APPDATA%\WATW MiDi Player ASCII`; delete that folder to forget them too.

## What is in 0.1.0

* **Player.** Opens `.mid`, `.midi`, `.kar` and `.rmi` (drag and drop, the file chooser, recent files, *Open with* in Explorer, command line). The title banner is the file name. Seek bar, loop, volume, mute and solo.
* **24 panels, all text.** The title banner, NOW PLAYING, the instrument rack, ARRANGEMENT MAP, PIANO ROLL, KEYBOARD, LAYERS, SPECTRUM ANALYSER, SPECTROGRAM, OSCILLOSCOPE, GONIOMETER, CHROMAGRAM, DRUM STEP GRID, TEMPO MAP, TRACKER, MIDI MONITOR, DYNAMICS PER BAR, POLYPHONY, REGISTER PER LAYER, VELOCITY HEAT MAP, NOTE LENGTHS, PITCH CLASSES, INTERVALS and SECTIONS AND CHORDS. Click to seek, mute, solo, page through layers and draw.
* **12 colour pairs.** Paper (black on white) and Ink (its inverse), High contrast and High contrast light, Violet (violet on deep cyan-blue) and Venom (red on poison green) each with an inverted version, and four **vivid** pairs: Pure violet (vivid violet on vivid cyan) and Pure crimson (vivid crimson on vivid light green), each with an inverted version. Every window, dialog and the welcome screen follow the choice, and the choice is remembered.
* **Three sound engines.** The **WATW synth** written for this project (13 synthesis models, every General MIDI program, 16 instruments of its own, synthesized drum kits, reverb, chorus), a **SoundFont engine** (SpessaSynth with the bundled GeneralUser GS), and **MIDI output** to your own hardware or software synths. An **instrument rack** picks the engine and the instrument of each channel; a loaded file is never changed.
* **Live play.** MIDI keyboards and controllers (Web MIDI), a device selector, accepted-channel filter, play-into channel, MIDI monitor, and the computer keyboard as a piano.
* **Write your own.** NEW FROM SCRATCH: name the project, set tempo, meter, key and length, then draw with the pencil or record what you play, with a metronome, grid, undo and redo. EDIT A COPY turns any loaded file into an editable copy.
* **Export.** `.mid` (a file you did not touch is saved byte for byte) or `.mp3` (96 to 320 kbps) rendered offline, levelled to the album's -17 LUFS by default, or as played.
* **Remembers.** Colours, volume, sound engine, quality, MIDI devices, panels, export choices, window position. **REFRESH** returns to the welcome screen and keeps everything; **RESET** returns to the first-run state.
* **Windows of their own.** Any panel can move to its own window, for a second screen.
* **Twelve demo files.** The tracks of *Weather at the Window: Twelve Elements*, built into the app (`A` to `L` on the welcome screen).
* **Safe by design.** The window runs sandboxed and context-isolated, loads only its own `app://` content, blocks all network traffic, grants MIDI and nothing else, and reads only files you choose. See [SECURITY.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/main/SECURITY.md).

## How it was tested

* 289 automated tests (`npm test`) covering the MIDI reader and writer, analysis, synth, SoundFont engine, loudness, export, themes, settings, sync between windows, the shell security rules and the UI.
* A 20-check smoke test of the real packaged app (`--smoke-test`), including the in-app 17-check self-test that drives the whole player.
* The installer, run for real on Windows 11 in its silent mode: it installed for the current user in about 8 seconds without an administrator prompt, the installed program passed the same 20-check smoke test, a `.kar` file opened in it through Explorer's file association (a second file was handed to the running window instead of starting another copy), and the uninstaller took out the program, both shortcuts, the uninstall entry and every file-type key the installer had written. The registry and the shortcut folders were then the same as before the install.
* Hand-run checks in the running app: welcome screen, opening files, drag and drop, live signal, mute, solo, volume, loop, composing, recording, renaming, REFRESH and RESET, LOAD, export to `.mid` (byte-exact) and `.mp3` (valid, -17.19 LUFS in the test), the four vivid colour pairs, and narrow windows.
* The sound was judged by measurements (levels, loudness, spectra), not by a listening panel.

## Known limits

* **Unsigned** installer and program (see the SmartScreen note above). Windows x64 only; other systems are not built.
* **MIDI hardware** was tried only with simulated devices. A real keyboard should work, but has not been tried yet.
* **`.sf3`** (compressed) SoundFonts are not supported: their decoder needs WebAssembly, which the app's security policy keeps off. `.sf2` works.
* **Windows of their own** are read-only views; the title banner and the rack summary always stay in the main window.
* Opening an exported `.mid` of a new project again drops trailing empty bars.
* Panels that are scrolled out of view are drawn when they come into view.
* Text never gets smaller than 7 pixels; a window narrower than about 408 pixels scrolls sideways.
* Labels and announcements for screen readers are there, but nobody has tried them with a real screen reader yet.
* The icon is a small pixel-art picture generated by `scripts/make-icons.cjs`.
* **The installer** was tried on one machine only (Windows 11, silent mode). The click-through wizard, Windows 10 and a clean machine were not tried. On that machine `.kar` opened in the player straight away, while `.mid`, `.midi` and `.rmi` kept the player or the "Pick an app" question that Windows already had for them; after the uninstall `.kar` was back at "Pick an app" too. Making this player the default with *Open with*, *Always* and then uninstalling was not tried.

## Licence

**Public domain, free to share.** The code, the ASCII art and icon, the documents and the twelve demo MIDI files are released under the [Unlicense](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/main/LICENSE): do what you like with them, no permission and no credit needed (credit is welcome).

This was made as a free, non-commercial gift, and the hope is that it stays that way: if you pass it on, please pass it on for free. That is a friendly request, not a licence condition; the Unlicense deliberately has no conditions.

The parts that other people wrote keep their own licences (Electron, SpessaSynth, fflate, stb-vorbis, lamejs, GeneralUser GS). They are listed with their texts in [THIRD_PARTY_NOTICES.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/main/THIRD_PARTY_NOTICES.md). The GeneralUser GS SoundFont is free to use but is **not** public domain, and the MP3 encoder is LGPL-3.0 and can be replaced (the steps are in that file).

## After this release

This repository is **archived** (read-only) as of this release, so 0.1.0 is also the last version here. Because the code is public domain you can fork it and carry on without asking anyone; ideas that never got built are listed in [NOTES.md](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/blob/main/NOTES.md).
