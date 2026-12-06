# WATW MiDi Player ASCII: manual

*Version 1.0.0, December 2026.* This manual says what every button, key, panel and dialog does. How to install the app is in [README.md](README.md); how the sound is made and levelled is in [docs/AUDIO.md](docs/AUDIO.md).

The whole program is drawn from text characters, and everything can be done with the mouse or with the keyboard alone. Press `?` in the app at any time for the short version of the key list.

## Contents

1. [The welcome screen](#1-the-welcome-screen)
2. [Opening files](#2-opening-files)
3. [The main window](#3-the-main-window)
4. [Playing](#4-playing)
5. [Keyboard shortcuts](#5-keyboard-shortcuts)
6. [The panels](#6-the-panels)
7. [Colours](#7-colours)
8. [Instruments](#8-instruments)
9. [MIDI devices and playing live](#9-midi-devices-and-playing-live)
10. [Making music from scratch](#10-making-music-from-scratch)
11. [Exporting](#11-exporting)
12. [Settings](#12-settings)
13. [REFRESH, RESET and where settings live](#13-refresh-reset-and-where-settings-live)
14. [Panels in windows of their own](#14-panels-in-windows-of-their-own)
15. [Command line](#15-command-line)
16. [When something goes wrong](#16-when-something-goes-wrong)

---

## 1. The welcome screen

The welcome screen is the first thing you see. It comes back after **REFRESH** and **RESET** (section 13). It cannot be closed: it goes away when a file is open.

| Control | Key | What it does |
| --- | --- | --- |
| **OPEN .MID** | `O` | The file chooser for a `.mid`, `.midi`, `.kar` or `.rmi` file. |
| **NEW FROM SCRATCH** | `N` | Starts an empty project that you name yourself (section 10). |
| **SETTINGS** | `S` | MIDI devices, sound, colours and keys (section 12). |
| **HELP** | `?` | The key list and the About text. |
| Colour swatches | `T`, `Shift+T` | Twelve buttons without text, each split in two colours: the left half is the page colour, the right half the colour of the text. Click one and the whole app changes to it. The choice is remembered. `T` steps to the next pair, `Shift+T` to the previous one. |
| Recent files | `1` to `9` | The files you opened last, with their folders (desktop app only). Nine are shown, twelve are remembered. |
| Demo files | `A` to `L` | The twelve tracks of the album *Weather at the Window: Twelve Elements*, built into the app. |
| **RESET SETTINGS** | | Every setting back to the first-run defaults. It asks first. |

You can also drop a MIDI file anywhere on the window.

## 2. Opening files

| Way in | Notes |
| --- | --- |
| **OPEN .MID** (welcome screen), **LOAD .MID** (top menu), `Ctrl+O` | The file chooser. |
| Drag and drop | The first MIDI file of a drop opens. A drop is ignored while a dialog other than the welcome screen is open. |
| Recent files, demo files | On the welcome screen. |
| *Open with* in Explorer, or a double-click | The installer registers the app for `.mid`, `.midi`, `.kar` and `.rmi`, but it never changes the Windows *default app*. A double-click opens this app only for a type where Windows has no other choice yet; otherwise Windows keeps your player, or asks which one to use. To make this app the default, right-click a file, *Open with*, choose it and *Always* (or use Windows Settings, Apps, Default apps). If the player is already running, the file opens in that window instead of starting a second copy. The zip registers nothing. |
| Command line | `"WATW MiDi Player ASCII.exe" "C:\music\song.mid"` (section 15). |

What to expect:

* A file may be up to 64 MiB. A file that is not readable MIDI, or holds no tracks, gets a message that says so, and nothing else changes.
* The big title at the top is the **file name**, without its folder and extension. Underscores become spaces (when the name has no spaces) and accents are dropped. Up to 13 letters fit in the big letters; a longer name is split over two lines at a space, hyphen or underscore, or drawn in medium letters (26 per line); a name longer than that is shown as plain text, shortened in the middle with `...`.
* Opening a file, starting a new project or refreshing while there are unsaved changes asks first: **KEEP EDITING** (then use EXPORT to save) or **DISCARD**.
* A loaded file is never changed by the player. To write into it, use **EDIT A COPY** (section 10).
* From the notes of the file the player works out the layers (tracks and channels), the beat grid, the key, the chords, the sections, the drum map, the tempo map and the instruments (General MIDI programs and track names). Every panel is drawn from that.

## 3. The main window

### 3.1 Top menu

| Button | Key | What it does |
| --- | --- | --- |
| **NEW** | `Ctrl+N` | Start a new project from scratch (section 10). |
| **LOAD .MID** | `Ctrl+O` | Load a MIDI file. |
| **EXPORT** | `Ctrl+S` | Save as `.mid` or `.mp3` (section 11). Needs an open file or project. |
| **DEVICES** | | Opens SETTINGS on the MIDI page (section 9). |
| **SETTINGS** | `S` | Section 12. |
| **INSTRUMENTS** | `I` | The instrument rack (section 8). |
| **REFRESH** | `F5` | Back to the welcome screen, every setting kept (section 13). |
| **RESET** | | Every setting back to the first-run defaults, then the welcome screen (section 13). It asks first. |
| **?** | `?`, `F1` | Keys and About. |

### 3.2 Transport

* the rewind button (drawn as `[|<]`): back to the start (`Home`)
* **PLAY** / pause (`Space`)
* **STOP**: stops and goes back to the start
* **LOOP OFF** / **LOOP ON** (`L`): start again at the end
* `-` and `+` with the volume read-out: quieter and louder in steps of 5%
* **KEYS**: play the computer keyboard like a piano (section 9.3)
* twelve colour swatches (section 7)

### 3.3 The compose row

* **New project:** **PENCIL**, **REC**, **METRO**, **UNDO**, **REDO**, the **GRID** choice (1/4, 1/8, 1/16, 1/32), **RENAME** and the **CH** choice (channel 1 to 16). Section 10.
* **Loaded file:** **EDIT A COPY** and **CH**.

### 3.4 The seek bar

A slider under the buttons with the time. Click or drag it to jump anywhere in the piece.

### 3.5 The panels

Below the bar come the 24 panels, one under the other (a few sit side by side). Section 6 lists them. Panels that are scrolled out of view are drawn when they come into view. The last panel is a help strip with the main keys. Hovering the title of a panel shows a small `[W]`: click it to give the panel a window of its own (section 14).

## 4. Playing

* **Start the sound:** the sound engine starts on your first click or key press (a rule of Chromium, the browser engine inside the app). The `Now` line in SETTINGS, AUDIO names the engine that is running.
* `Space` plays and pauses. `Left` and `Right` jump 5 seconds, with `Shift` 30 seconds. `Home` and `End` go to the start and the end. The digits `0` to `9` jump to 0% to 90% of the piece.
* **LOOP** starts the piece again when it ends. Without it, playback stops at the end.
* **Volume:** `-` and `+`, the buttons, or SETTINGS, AUDIO. The scale is 0 to 100%; 100% is the loudness of the album (-17 LUFS) and the default is 80%. See [docs/AUDIO.md](docs/AUDIO.md).
* **Mute and solo:** in the LAYERS panel click `[M]` to mute and `[S]` to solo a layer. Mute and solo change what you hear and what the MP3 export contains.
* **Seeking:** click the seek bar, the ARRANGEMENT MAP, the PIANO ROLL (when the pencil is off) or a row of SECTIONS AND CHORDS. Jumping into the middle of a piece first sends the instrument, volume, pan, bend and pedal settings that every channel should have at that point, so a jump sounds right.
* **Hidden window:** a browser throttles pages that are not visible. The player keeps playing in the background by ticking from a worker, but its pictures are not drawn until it is visible again.

## 5. Keyboard shortcuts

Shortcuts do not fire while you type in a text field or while a dialog is open (a dialog has its own keys, listed below).

### 5.1 Main window

| Key | Action |
| --- | --- |
| `Space` | Play or pause (not while a button has the focus: `Space` then presses that button) |
| `Left`, `Right` | Jump 5 seconds back or forward; with `Shift`, 30 seconds |
| `Home`, `End` | Jump to the start or the end |
| `0` to `9` | Jump to 0% to 90% of the piece |
| `+` or `=`, `-` or `_` | Volume up or down by 5% |
| `L` | Loop on or off |
| `T`, `Shift+T` | Next or previous colour pair |
| `S` | Settings |
| `I` | Instrument rack |
| `W` | Panels in windows of their own |
| `?`, `F1` | Help and About |
| `F5` | REFRESH (desktop app only) |
| `Ctrl+O` | Open a file |
| `Ctrl+N` | New project |
| `Ctrl+S` | Export |

Only while a new project (or a copy of a file) is open:

| Key | Action |
| --- | --- |
| `P` | Pencil on or off |
| `R` | Arm recording |
| `M` | Metronome on or off (new projects only) |
| `Ctrl+Z` | Undo |
| `Ctrl+Y` or `Ctrl+Shift+Z` | Redo |

In a web browser `Ctrl+O`, `Ctrl+N` and `Ctrl+S` may belong to the browser: use the buttons there.

### 5.2 The computer keyboard as a piano

Turn it on with the **KEYS** button, or in SETTINGS, KEYS. While it is on, letters and digits are notes and **stop being shortcuts** (`+`, `-`, the arrows, `Home`, `End`, `?`, `F1` and `F5` still work). The keys are read by position, so they work on every keyboard layout.

```
   2 3   5 6 7          the black keys of the top row
  Q W E R T Y U         the top row: the next octave, C to B
   S D   G H J          the black keys of the bottom row
  Z X C V B N M         the bottom row: C to B
```

* `[` and `]` move the octave down and up (C0 to C8; the default lowest key is C4).
* Notes go to the **CH** channel of the header, at a fixed velocity.
* It works while a file or project is open.

### 5.3 The welcome screen

`O` open, `N` new, `S` settings, `1` to `9` recent files, `A` to `L` demo files, `T` and `Shift+T` colours, `?` help.

### 5.4 Dialogs

| Key | Action |
| --- | --- |
| `Esc` | Close the dialog |
| `Tab`, `Shift+Tab` | Next or previous control |
| `Enter`, `Space` | Press the focused button |
| Settings: `M`, `A`, `L`, `K` | Go to the MIDI, AUDIO, LOOK or KEYS page |
| Settings: `Left`, `Right` on a tab | Next or previous page |
| Instrument rack: `Up`, `Down` | Choose the channel |
| Instrument rack: `Right`, `Left` | Into the list of instruments, back to the channels |
| Instrument rack: type | Filter the list |
| Instrument rack: `Enter` | Choose the instrument and play a few notes |
| Export: `Left`, `Right` on a choice | Change the value |
| Export: `Enter` in the name field | Save |

## 6. The panels

Every panel is drawn from the open MIDI file, and a few of them also show the live sound. The list follows the order on the page.

| Panel | What it shows | Mouse |
| --- | --- | --- |
| Title banner | The file name in big letters, one info line | none (stays in the main window) |
| NOW PLAYING | File type, resolution, size, subdivision and swing, KEY, TEMPO range, METER, current section | none |
| Instrument rack summary | The 16 channels and the instrument of each | click a channel, or press `I`, to open the rack (stays in the main window) |
| ARRANGEMENT MAP | Note density of every layer over the whole piece, section starts | click to seek |
| PIANO ROLL | A 30-row piano roll with a playhead. Default window 16 seconds wide | click to seek; with the pencil on, click to add/delete or drag to draw a longer note |
| KEYBOARD | A0 to C8; keys that sound are drawn inverse. A `*` marks a key that you play yourself | none |
| LAYERS | Per layer: instrument, gain and pan (from controllers 7 and 10), a note-driven level bar | `[M]` mute, `[S]` solo |
| SPECTRUM ANALYSER | 30 Hz to 16 kHz on a log scale, -100 to -20 dB, with peak hold | none |
| SPECTROGRAM | The spectrum over time | none |
| OSCILLOSCOPE | Left channel above, right below, with a rising-edge trigger and automatic gain | none |
| GONIOMETER / PHASE / VU | Stereo picture, phase correlation and level | none |
| CHROMAGRAM | The twelve pitch classes as they sound now | none |
| DRUM STEP GRID | Drum hits on a step grid | none |
| TEMPO MAP | Tempo in beats per minute, bar by bar | none |
| TRACKER | The notes of one layer in tracker rows | `[<]` and `[>]` in the header page through the layers |
| MIDI MONITOR | Every message as it plays: notes, controllers, program changes, bends. Live input appears here too | none |
| DYNAMICS PER BAR | Loudness of each bar | none |
| POLYPHONY | How many notes sound at once | none |
| REGISTER PER LAYER | The pitch range of each layer | none |
| VELOCITY HEAT MAP | Layer by 16 velocity bins; darker means more notes, every row scaled to itself | none |
| NOTE LENGTHS | Layer by note duration (up to 0.1 s, 0.2, 0.4, 0.8, 1.6, 3.2, 6.4, longer) | none |
| PITCH CLASSES | How often each of the 12 notes is used, marking the tonic and the scale tones | none |
| INTERVALS | Melodic steps of the lead layer, -12 to +12 semitones | none |
| SECTIONS AND CHORDS | The sections the analysis found, with their chords | click a section to seek |

Notes:

* The spectrum panels (SPECTRUM ANALYSER, SPECTROGRAM, OSCILLOSCOPE, GONIOMETER) draw the real sound when the sound engine runs. When it does not (silent mode), they are estimated from the notes and say `[MIDI-derived]` in their title.
* In a new project, the PIANO ROLL with the pencil on has header buttons: `[-]` and `[+]` zoom out and in (2, 4, 8, 16, 32 or 64 seconds across), `[^]` and `[v]` move the 30 rows up and down by an octave. `Alt` + mouse wheel zooms, `Shift` + mouse wheel moves the rows by three semitones.
* Panels can be switched off (SETTINGS, LOOK): a panel that is off is not drawn at all, which makes the page lighter.
* Panel text never gets smaller than 7 pixels; on a window narrower than about 408 pixels the page scrolls sideways instead.

## 7. Colours

Twelve colour pairs. Every glyph on every window is drawn in them; the welcome screen, the dialogs and every window of its own follow the choice, and the window background is painted in the saved colours before the page loads, so there is no white flash.

| Pair | Look | Page / text / accent |
| --- | --- | --- |
| Paper | black on white (the first-run default) | `#ffffff` / `#000000` / `#000000` |
| Ink | white on black (paper inverted) | `#000000` / `#ffffff` / `#ffffff` |
| High contrast | white and yellow on black | `#000000` / `#ffffff` / `#ffff00` |
| High contrast light | black and blue on white | `#ffffff` / `#000000` / `#0000cc` |
| Violet | violet on deep cyan-blue | `#05293a` / `#c9a3ff` / `#8cecff` |
| Violet inverted | deep cyan-blue on violet | `#c9a3ff` / `#05293a` / `#4a1d8f` |
| Venom | red on poison deep green | `#07300f` / `#ff7070` / `#a6ff66` |
| Venom inverted | deep green on red | `#ff7070` / `#07300f` / `#5b0a0a` |
| Pure violet | vivid violet on vivid cyan | `#00ffff` / `#7f00ff` / `#c80028` |
| Pure violet inverted | vivid cyan on vivid violet | `#7f00ff` / `#00ffff` / `#66ff66` |
| Pure crimson | vivid crimson on vivid light green | `#66ff66` / `#c80028` / `#7f00ff` |
| Pure crimson inverted | vivid light green on vivid crimson | `#c80028` / `#66ff66` / `#00ffff` |

The crimson is `#c80028` rather than the pure `#ff0033` because `#ff0033` on light green has a contrast of only 3 to 1, too little to read comfortably.

Choose a pair by clicking a swatch (welcome screen, header or SETTINGS, LOOK), with `T` and `Shift+T`, or with the **Colour theme** choice in SETTINGS, LOOK, which also shows the text contrast of the pair. The pair is saved at once.

## 8. Instruments

**INSTRUMENTS** (or `I`, or a click on a channel in the rack summary) opens the **instrument rack**: left the 16 MIDI channels, right the sound engine and the instrument of the selected channel.

Three sound engines sit behind the same interface:

| Engine | What it is |
| --- | --- |
| **WATW synth** | Written for this project. An AudioWorklet with 13 synthesis models, every General MIDI program, 16 extra instruments of its own (the "WATW Originals", bank 1) and synthesized drum kits. |
| **SoundFont** | SpessaSynth playing the bundled GeneralUser GS 2.0.3 SoundFont (261 sounds in the rack). |
| **MIDI output** | Sends the channel to a MIDI device or software synth (section 9.2). |

Each channel can use **Default** (the engine chosen in SETTINGS, AUDIO) or a particular engine.

In the rack:

* `Up` and `Down` choose the channel, `Right` goes into the list, `Left` comes back, typing filters the list, `Enter` chooses the instrument and plays a few notes. Sounds are numbered from 1.
* **AUDITION** plays a few notes on the channel with the instrument that is set now.
* **FILE'S OWN** gives the channel back to what the file asks for.
* **RESET RACK** gives every channel back to what the file asks for, on the default engine.
* **DONE** closes the rack.

**A loaded file is never changed:** your choice is for listening, and the export uses it too. In a **new project** the choice is written into the project as the instrument of the channel from the first beat, and **UNDO** takes it back. EDIT A COPY takes your choices along.

Drum channels (channel 10) offer drum kits instead of instruments. The synth has the General MIDI kits Standard, Room, Power, Electronic, TR-808, Jazz and Brush.

## 9. MIDI devices and playing live

### 9.1 Input

Open SETTINGS, MIDI (or press **DEVICES**).

* **USE MIDI DEVICES** switches Web MIDI on. The app then lists the input devices; a device that you plug in later appears by itself. If access is refused or fails, the line says why and **TRY AGAIN** asks again.
* **ALL INPUTS** listens to every input, including ones plugged in later. Or tick the inputs one by one. A device that is unplugged stays remembered and listens again when it returns.
* **accept** 1 to 16, with **ALL** and **NONE**: the MIDI channels that are let through.
* **play into channel**: everything you play, whatever channel it arrives on, goes to this channel (the **CH** choice in the header).
* **snap recorded notes to the grid**: recorded notes start on the GRID of the header.
* **monitor**: the last messages that arrived, with the device name, and the number received since the app started. Use it to check that a controller works.

Played notes sound at once through the engine of the channel, show up in the KEYBOARD panel (inverse, `*`) and in the MIDI MONITOR, and are recorded when recording is armed.

### 9.2 Output

* **NONE** keeps all sound in the built-in engines.
* Choose an output device to play on a hardware or software MIDI synth. Then set a channel's engine to **MIDI output** in the instrument rack.
* **SEND A TEST NOTE** sends middle C to the output.
* System-exclusive messages are not sent unless the system grants them; notes, controllers and programs always work.

### 9.3 The computer keyboard

See section 5.2. Without a MIDI keyboard this is the way to play live.

## 10. Making music from scratch

**NEW** (or `N` on the welcome screen, or `Ctrl+N`) opens the new-project dialog:

| Field | Values |
| --- | --- |
| Title | up to 60 characters; it becomes the banner, the file name and the name in the MIDI file |
| Tempo | 20 to 300 beats per minute, default 120 |
| Time signature | 4/4, 3/4, 2/4, 6/8, 5/4, 7/8, 9/8, 12/8, 2/2 |
| Key | C, C#, D, Eb, E, F, F#, G, Ab, A, Bb, B, major or minor |
| Length | 8, 16, 32, 64 or 128 bars (you can play or draw past it) |

A project starts with the pencil on. You can write in three ways:

* **Pencil (`P`):** click an empty cell of the main PIANO ROLL for one grid step, or click a note to delete it. For a longer note, hold the left mouse button on an empty cell, drag horizontally and release. The preview stays on the starting pitch; both ends snap to the **GRID** (1/4, 1/8, 1/16, 1/32), including the release cell. Dragging left works too. One **UNDO** removes the whole stroke. Use `[-]`, `[+]`, `[^]`, `[v]` (or `Alt` and `Shift` with the wheel) to move around the roll.
* **Record (`R`):** arm recording, then play. The first note you play starts the take; notes are snapped when SETTINGS, MIDI says so. Press `R` again to stop. Turn on **METRO** (`M`) for a click on every beat.
* **Play and listen:** everything you play goes to the **CH** channel.

Also: **UNDO** and **REDO** (`Ctrl+Z`, `Ctrl+Y`) cover every change, including instrument choices. **RENAME** changes the title. When there are unsaved changes, opening something else asks first.

**A loaded file** is never changed. **EDIT A COPY** makes an editable copy of it at the current position, with the pencil on; the original file on disk and in the player is left alone.

To keep what you made, use EXPORT (section 11). The project exists only in the open window until you do.

## 11. Exporting

**EXPORT** (or `Ctrl+S`) opens the export dialog.

### 11.1 MIDI file

Saves the notes as a standard `.mid` file. A file that you loaded and did not change is saved **byte for byte as it was**; a project is written from its notes (the instrument choices of the project are in the file).

### 11.2 MP3 audio

Saves what you hear now as a recording.

| Option | Values |
| --- | --- |
| File name | up to 120 characters; illegal characters become `_` and reserved Windows names are avoided |
| Quality | 96, 128, 160, 192 (default), 256 or 320 kbps; the dialog shows the expected file size |
| Ending | quiet time after the last note so it can ring out: none, 1, 2 (default), 3, 5 or 8 seconds |
| Level | **album -17 LUFS** (default) or **as played** |
| Heard | which layers are in the file: every layer, or only the ones that are not muted (or only the soloed ones) |

How it works: playback pauses while the sound is rendered offline, with the same engines, SoundFont, instrument rack and effects as the player, much faster than real time (about 43 times in the tests). **Album level** then levels the loudness to -17 LUFS with a look-ahead limiter at -2 dBFS, **whatever the volume slider says**; **as played** keeps the engine's own level at full volume. The file is 44.1 kHz stereo with an ID3 tag (title, year, software, comment). Rendering can be cancelled, and the finished file is only saved when you press **SAVE**. A render is capped at 30 minutes. Details: [docs/AUDIO.md](docs/AUDIO.md).

The desktop app saves with a native Save dialog; a web browser downloads the file. The app refuses to save files whose names would make them programs (`.exe`, `.bat`, `.js` and the like).

## 12. Settings

**SETTINGS** (or `S`) has four pages. Switch with `M`, `A`, `L`, `K`, with the mouse, or with `Left` and `Right` on a tab.

| Page | Contains |
| --- | --- |
| **MIDI** (`M`) | Section 9: USE MIDI DEVICES, inputs, output, accepted channels, play-into channel, snap to grid, monitor. |
| **AUDIO** (`A`) | **Engine:** AUTO (the SoundFont, or the WATW synth when the SoundFont cannot load), WATW SYNTH or SOUNDFONT; a status line names what is running. **Volume** 0 to 100%. **Quality:** FULL, or LIGHT for slow computers (48 voices, no reverb or chorus). **Reverb and chorus** on or off (FULL only). **Output device** for the sound. **LOAD A SOUNDFONT...** loads your own SoundFont until you close the app (the export uses it too). **TEST SOUND** plays a C major chord. |
| **LOOK** (`L`) | The colour swatches and the colour choice, a switch for every panel, and **PANELS IN WINDOWS...** (section 14). |
| **KEYS** (`K`) | The computer-keyboard piano on or off, its lowest octave, the key layout, and **SHOW ALL SHORTCUTS**. |

A SoundFont file can be `.sf2`, `.sf3` or `.dls` and up to 512 MiB. Only `.sf2` has been tested; compressed `.sf3` fonts are not supported in this version (their decoder needs WebAssembly, which the app's security policy keeps off) and the dialog says so if you try.

## 13. REFRESH, RESET and where settings live

Everything below is saved automatically about a tenth of a second after each change, and again when the app closes, and read back at the next start:

* the colour pair
* volume, sound engine, quality, reverb and chorus, output device
* loop, metronome
* MIDI: on or off, the chosen input devices, the output device, accepted channels, play-into channel, computer-keyboard piano on or off and its octave, snap to grid
* which panels are shown
* the export choices: format, bit rate, ending and level
* the window size and position (desktop app)
* the list of recent files (desktop app)

**REFRESH** (`F5`): back to the welcome screen. Every setting is kept; what is saved is read back from disk. It asks first when there are unsaved changes.

**RESET**: every setting back to the first-run defaults (Paper colours, volume 80% and so on), the recent-file list is cleared, and the welcome screen comes back. It asks first, and says so when it would also lose unsaved changes.

Settings are stored in the folder `%APPDATA%\WATW MiDi Player ASCII` (usually `C:\Users\<you>\AppData\Roaming\WATW MiDi Player ASCII`) in two small files, `settings.json` and `recent.json`. Both the installed and the unzipped copy use that folder; nothing is kept next to the program. Deleting the folder is the same as RESET. The uninstaller leaves it in place. Development runs use `WATW MiDi Player ASCII (dev)` instead.

In a web browser the settings live in the page's local storage.

## 14. Panels in windows of their own

Any panel except the title banner and the rack summary can leave the main window, for instance to fill a second screen.

* Click the **`[W]`** that appears at the right end of a panel's title when you hover it, or press `W` and tick panels in the dialog (SETTINGS, LOOK has the same dialog behind **PANELS IN WINDOWS...**).
* The panel opens in a window that you can move and resize. The panels you choose together dock in one window.
* The main window keeps a small box in its place: *in a window of its own* with a **[ BRING BACK ]** button.
* The sound, the editing and the file stay in the main window. Windows of their own are **read-only** views: play, pause, seek, mute and volume work in both; to draw with the pencil, the piano roll comes back to the main window by itself.
* Colours and settings are shared: change the colour in one window and all follow. The windows close with the main window.

## 15. Command line

```
"WATW MiDi Player ASCII.exe" [file.mid ...] [--dev] [--smoke-test[=result.json]]
```

* Any argument that is not a flag is a file to open.
* `--dev` runs a separate development profile (`WATW MiDi Player ASCII (dev)`) with the developer tools enabled.
* `--smoke-test` runs the built-in self-checks of the program (shell, security rules, audio, MIDI, the in-app self-test) and exits with a code; with `=file` it writes a JSON report. It is meant for developers and for checking a download.

## 16. When something goes wrong

| Symptom | What to try |
| --- | --- |
| No sound | Click once or press a key (the sound engine starts on the first gesture). Check the volume (`+`), the `[M]` mute buttons, the output device in SETTINGS, AUDIO, and the `Now` line there. |
| Sound crackles, or the app is slow | SETTINGS, AUDIO, Quality: **LIGHT**. Switch off panels you do not need (SETTINGS, LOOK) or close windows of their own. |
| The SoundFont engine will not start | Choose **WATW SYNTH**, or **AUTO**, which falls back to it by itself. |
| A SoundFont does not load | Use a `.sf2` file. `.sf3` is not supported in this version. |
| No MIDI devices listed | Switch **USE MIDI DEVICES** on. Plug the device in (it appears by itself). Press **TRY AGAIN**. Close other programs that use the device: some Windows drivers allow only one program at a time. |
| A file will not open | The message names the reason: not a readable MIDI file, no tracks, or bigger than 64 MiB. |
| Windows says it protected your PC | The installer is not code-signed. See [README.md](README.md#download) for what to check before you run it. |
| Everything looks odd after a change | **REFRESH** (`F5`) reloads the welcome screen with your settings; **RESET** starts over. |
| Settings misbehave | Close the app, delete `%APPDATA%\WATW MiDi Player ASCII`, start again. |

Known limits are listed in the [README](README.md#known-limits).
