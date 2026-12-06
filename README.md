# WATW MiDi Player ASCII

**An all-ASCII MIDI file player and live-input DAW for Windows.** Open any `.mid` and watch it drawn as text in 24 live panels, hear it through built-in or SoundFont instruments, play along from a MIDI keyboard, write a piece from scratch and export it as `.mid` or `.mp3`. The file name of the MIDI becomes the big title.

Version **1.0.0 Full-Fixed**, public domain, by River Lyle Reuveni together with GitHub Copilot, December 2026.

![The welcome screen, in the Violet colours](docs/screenshot-welcome.png)

## About

*WATW* is *Weather at the Window*. The player grew out of a text-mode visualizer that was made for a twelve-track album of that name, and the album's twelve MIDI files still come with the app as demos (press `A` to `L` on the welcome screen). Where the idea came from is told in [NOTES.md](NOTES.md).

| | |
| --- | --- |
| **What** | An all-ASCII MIDI file player and live-input DAW for Windows |
| **Version** | 1.0.0 Full-Fixed, released 6 December 2026 |
| **Made by** | River Lyle Reuveni ([@TheImortalimp](https://github.com/TheImortalimp)) together with GitHub Copilot |
| **Website** | <https://www.imortalimp.nl> |
| **Licence** | Public domain, the [Unlicense](LICENSE) |
| **Built with** | Electron 45, plain JavaScript, [SpessaSynth](https://github.com/spessasus/spessasynth_core) and the GeneralUser GS SoundFont |
| **Status** | Released, and the repository is archived (read-only). The code is public domain: fork it and carry on |

## Download

| Windows x64 release | Installer (.exe) | Portable (.zip) | Verify |
| --- | --- | --- | --- |
| **Current: [1.0.0 Full-Fixed](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/tag/v1.0.0)** | [Install 1.0.0](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/WATW-MiDi-Player-ASCII-1.0.0-win-x64-setup.exe) | [Unzip 1.0.0](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/WATW-MiDi-Player-ASCII-1.0.0-win-x64.zip) | [SHA-256](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/SHA256SUMS.txt) |
| Previous: [0.1.0 original](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/tag/v0.1.0) | [Install 0.1.0](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/WATW-MiDi-Player-ASCII-0.1.0-win-x64-setup.exe) | [Unzip 0.1.0](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/WATW-MiDi-Player-ASCII-0.1.0-win-x64.zip) | [SHA-256](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v0.1.0/SHA256SUMS.txt) |

Choose **1.0.0** for live `[W]` windows, mouse-drawn note lengths and mute/solo without pausing. See the [bug fixes and regression smoke test](bugfixes.md).

The licence and all the documents are attached to the release as well, and they are inside both downloads. Requirements: Windows 10 or 11, 64-bit; speakers or headphones; a MIDI keyboard is optional. The program, its sounds and its SoundFont are all in the download.

**Windows may warn you.** The files are **not code-signed** (a signing certificate costs money, and this is a free gift), so Windows SmartScreen can say it protected your PC the first time. Compare the checksum with `SHA256SUMS.txt` (`Get-FileHash <file> -Algorithm SHA256` in PowerShell), read the source, or build the app yourself (below) before you decide to run it. More in [RELEASE.md](RELEASE.md).

## Quick start

1. Install the app, or unzip the zip, and start **WATW MiDi Player ASCII**.
2. On the welcome screen press `O` to open a MIDI file, drag one onto the window, or press `A` to `L` for one of the twelve demo tracks.
3. `Space` plays and pauses, `Left` and `Right` seek five seconds, `L` loops, `+` and `-` change the volume, `T` steps through the colours, `I` opens the instrument rack and `?` shows the keys.

Every function and every shortcut is described in [MANUAL.md](MANUAL.md).

![The player: title banner, now playing and the instrument rack, in the Paper colours](docs/screenshot-player.png)

## What it does

* **Plays MIDI.** `.mid`, `.midi`, `.kar` and `.rmi`, by drag and drop, the file chooser, the recent-files list, *Open with* in Explorer or the command line. Seek bar, loop, volume, mute and solo per layer.
* **Draws it as text.** 24 live panels: piano roll, keyboard, spectrum analyser, spectrogram, oscilloscope, goniometer, chromagram, tracker, heat maps and more (the table below). Click to seek, mute, solo, page through layers and draw.
* **Twelve colour pairs.** Black on white and its inverse, two high-contrast pairs, violet on deep cyan-blue, red on poison green, four vivid pairs and the inverted versions. Every window, dialog and the welcome screen follow the choice, and it is remembered.
* **Three sound engines.** The **WATW synth** written for this project, a **SoundFont engine** (SpessaSynth with the bundled GeneralUser GS) and **MIDI output** to your own hardware or software synths. The **instrument rack** picks the engine and the instrument of each channel. A loaded file is never changed.
* **Live play.** MIDI keyboards and controllers (Web MIDI), a device selector, a channel filter, a MIDI monitor, and the computer keyboard as a piano.
* **Write your own.** NEW FROM SCRATCH: name the project, set tempo, meter, key and length, then draw with the pencil or record what you play, with metronome, grid, undo and redo. EDIT A COPY turns any loaded file into an editable copy.
* **Export.** `.mid` (a file you did not touch is saved byte for byte) or `.mp3` (96 to 320 kbps) rendered offline, levelled to -17 LUFS by default or exported as played.
* **Remembers.** Colours, volume, engine, MIDI devices, panels, export choices and the window position come back at the next start. **REFRESH** returns to the welcome screen and keeps everything; **RESET** returns to the first-run state.
* **Windows of their own.** All 22 panels marked `[W]` can move to a second screen, even during playback or a recorded take.
* **Offline and narrow.** The program loads only its own content, blocks all network traffic, grants MIDI and nothing else, and reads only files you choose ([SECURITY.md](SECURITY.md)).

![The piano roll with its velocity lane and chord row, in the Violet colours](docs/screenshot-roll.png)

### The 24 panels

| Panel | What it shows |
| --- | --- |
| Title banner | The file name in big letters |
| NOW PLAYING | File type, resolution, key, tempo, meter, the current section, chord and sounding notes |
| Instrument rack | The 16 channels and the instrument of each |
| ARRANGEMENT MAP | Note density of every layer over the whole piece |
| PIANO ROLL | A piano roll with a playhead, a velocity lane and a chord row |
| KEYBOARD | A0 to C8, keys that sound drawn inverse |
| LAYERS | Instrument, gain, pan and a level bar per layer, with mute and solo |
| SPECTRUM ANALYSER | 30 Hz to 16 kHz, with peak hold |
| SPECTROGRAM | The spectrum over time |
| OSCILLOSCOPE | Left above, right below |
| GONIOMETER / PHASE / VU | Stereo picture, phase correlation and level |
| CHROMAGRAM | The twelve pitch classes as they sound |
| DRUM STEP GRID | Drum hits on a step grid |
| TEMPO MAP | Tempo bar by bar |
| TRACKER | The notes of one layer in tracker rows |
| MIDI MONITOR | Every message as it plays, live input included |
| DYNAMICS PER BAR | Loudness of each bar |
| POLYPHONY | How many notes sound at once |
| REGISTER PER LAYER | The pitch range of each layer |
| VELOCITY HEAT MAP | Layer by velocity |
| NOTE LENGTHS | Layer by note duration |
| PITCH CLASSES | How often each of the 12 notes is used |
| INTERVALS | Melodic steps of the lead layer |
| SECTIONS AND CHORDS | The sections the analysis found, with their chords |

### The 12 colour pairs

| Pair | Look |
| --- | --- |
| Paper, Ink | black on white, and white on black |
| High contrast, High contrast light | white and yellow on black, and black and blue on white |
| Violet, Violet inverted | violet on deep cyan-blue, and the other way round |
| Venom, Venom inverted | red on poison deep green, and the other way round |
| Pure violet, Pure violet inverted | vivid violet on vivid cyan, and the other way round |
| Pure crimson, Pure crimson inverted | vivid crimson on vivid light green, and the other way round |

The exact colours are in the [manual](MANUAL.md#7-colours).

![The layers and the live spectrum analyser, in the Venom colours](docs/screenshot-analysers.png)

## Run it from source

You need Node.js 22.12 or newer. The app itself runs on the Electron that comes with the project.

```
npm install                 # Electron, electron-builder, esbuild, SpessaSynth
npm run fetch:soundfont     # downloads GeneralUser GS; its SHA-256 is pinned and checked
npm start                   # the desktop app
npm run web                 # the same page in a browser at http://127.0.0.1:5173 (fewer MIDI features)
npm test                    # Node test suite
npm run smoke               # 23 checks in the real app, including native mouse input
```

Electron fetches its own program files the first time it runs, which needs a network connection. A recent npm may print that some install scripts were not run; none of them is needed.

## Build the installer and the zip

```
npm run prepackage          # verify SoundFont and rebuild worklets
npm run package:win         # dist\WATW-MiDi-Player-ASCII-1.0.0-win-x64-setup.exe and dist\WATW-MiDi-Player-ASCII-1.0.0-win-x64.zip
```

This fetches the SoundFont, bundles the audio worklets and runs electron-builder. The first build downloads electron-builder's packaging tools. The result is not code-signed.

## What is where

```
src/main        Electron main process: app:// protocol, windows, IPC, file rules, settings, --smoke-test
src/renderer    the app: MIDI reader and analyser, panels, dialogs, composer, exporter, audio engines
samples/        the twelve album tracks as demo files
soundfonts/     GeneralUser GS (fetched at build time) and its licence
scripts/        dev server, SoundFont fetch, worklet bundler, icon generator
tests/          node --test suites and two Electron audio checks
build/          the app icon and installer.nsh (extra rules for the Windows installer)
docs/           AUDIO.md, FRAMEWORK.md and the screenshots
```

## The documents

| File | What is in it |
| --- | --- |
| [README.md](README.md) | This file |
| [MANUAL.md](MANUAL.md) | Every function and every shortcut |
| [RELEASE.md](RELEASE.md) | The current release, downloads and installation |
| [bugfixes.md](bugfixes.md) | The three playtest regressions and how to repeat the smoke test |
| [NOTES.md](NOTES.md) | Where it came from, what it echoes, why it is built this way |
| [docs/AUDIO.md](docs/AUDIO.md) | How the sound is made, levelled and exported |
| [docs/FRAMEWORK.md](docs/FRAMEWORK.md) | The framework choice, the architecture and the modules |
| [SECURITY.md](SECURITY.md) | The security model and its limits |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | The open-source parts and their licences |
| [LICENSE](LICENSE) | The Unlicense |

## Known limits

* **Unsigned** installer and program (see the SmartScreen note above). **Windows x64 only**; other systems are not built.
* **MIDI hardware** was tried only with simulated devices. A real keyboard should work, but has not been tried yet.
* **The installer** was tried on one machine only (Windows 11, silent mode); the click-through wizard, Windows 10 and a clean machine were not. It never changes your Windows default app, so a double-click on a MIDI file opens this player only where Windows has no other choice yet. Use *Open with* and *Always* to make it the default. See [RELEASE.md](RELEASE.md).
* **The sound was judged by measurements** (levels, loudness, spectra), not by a listening panel.
* **`.sf3`** (compressed) SoundFonts are not supported: their decoder needs WebAssembly, which the app's security policy keeps off. `.sf2` works. `.dls` files are accepted by the chooser but have not been tested.
* **Windows of their own** are read-only views; the title banner and the rack summary always stay in the main window.
* Opening an exported `.mid` of a new project again drops trailing empty bars.
* Panels that are scrolled out of view are drawn when they come into view.
* Text never gets smaller than 7 pixels; a window narrower than about 408 pixels scrolls sideways.
* Labels and announcements for screen readers are there, but nobody has tried them with a real screen reader yet.
* The icon is a small pixel-art picture generated by `scripts/make-icons.cjs`.
* The repository is archived, so there will be no fixes here; see [RELEASE.md](RELEASE.md).

## Credits

Created by River Lyle Reuveni ([imortalimp.nl](https://www.imortalimp.nl)) together with GitHub Copilot, in December 2026. River set the direction, the names, the themes and the taste; Copilot wrote the code, the tests and the documents. The open-source parts that other people wrote, and the people behind them, are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [NOTES.md](NOTES.md).

## Licence

**Public domain, free to share.** The code, the ASCII art and icon, the documents and the twelve demo MIDI files are released under the [Unlicense](LICENSE): do what you like with them, no permission and no credit needed (credit is welcome).

This was made as a free, non-commercial gift, and the hope is that it stays that way: if you pass it on, please pass it on for free. That is a friendly request, not a licence condition; the Unlicense deliberately has no conditions.

The parts that other people wrote keep their own licences: Electron (MIT), SpessaSynth (Apache-2.0), fflate (MIT), stb-vorbis (an Apache-2.0 wrapper around stb_vorbis, which is public domain or MIT), lamejs (LGPL-3.0, replaceable) and the OpenMPT notice (BSD-3-Clause). The GeneralUser GS SoundFont is free to use but is **not** public domain. Details and licence texts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
