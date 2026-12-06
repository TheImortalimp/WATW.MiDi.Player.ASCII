# Framework and architecture

What WATW MiDi Player ASCII is built on, why, how the parts fit together and where each part lives. It began as the "framework proposal" at the start of the project and was brought up to date for version 0.1.0.

## Decision

| Layer | Choice | Why |
| --- | --- | --- |
| Shell | **Electron 45** (45.6.1: Chromium 156, Node 24 inside) | The visualizer was already HTML and JavaScript. Chromium brings Web Audio and AudioWorklet (a synth with sample-accurate timing), Web MIDI (devices), several windows (the detached panels) and native file dialogs, with no rewrite. |
| Packaging | **electron-builder 26** | The `nsis` target is the installer `.exe` (per-user, choose the folder, desktop and start-menu shortcuts, `.mid` `.midi` `.kar` `.rmi` registered as file types). The `zip` target is the unpackable portable build. Neither is code-signed. |
| UI | **Plain JavaScript, one global namespace (`W`), no bundler** | The panel code was already written that way. Every panel draws into a character-cell `Raster`, so the whole UI, dialogs included, is text. The controls in a dialog are real `<button>` and `<input>` elements that merely look like text, so focus, keyboard and screen readers work. Less tooling, and Node can run most of it in tests. esbuild is used for one thing only: it bundles the SoundFont engine into an audio worklet. |
| Audio engines | **WATW synth** (written for this project), **SoundFont** (SpessaSynth, Apache-2.0, with GeneralUser GS) and **MIDI out** (Web MIDI) | Three ways to make a sound. The two worklets speak one message protocol; a 16-channel rack decides which engine plays which MIDI channel. |
| Tests | `node --test`, two Electron audio checks, `electron . --smoke-test`, the in-app self-test | Most of what matters runs headless. The smoke test starts the real app, packaged or not, and checks it from the inside. See [Tests](#tests). |

### Alternatives that were weighed

| Option | Verdict |
| --- | --- |
| **Tauri** (Rust and WebView2) | A smaller installer, but it needs the Rust toolchain, and the behaviour of Web MIDI and AudioWorklet in WebView2 is less predictable. Rejected. |
| **.NET with WinForms or WPF** | Would mean rewriting the 24 panels and the synth. Rejected. |
| **JUCE and C++** | The best latency and the slowest iteration, with no reuse. Rejected. |
| **A web page (PWA)** | Works, and the app also runs this way (`npm run web`), but it has no installer, no file association and no detached windows with native frames, and the browser decides which MIDI features you get. Kept as a bonus target for development. |

## Architecture

```
+------------------------------------------------------------------------+
| ELECTRON MAIN  (src/main/main.cjs)                                      |
|  app:// protocol ......... serves src/renderer, samples/ and soundfonts/ |
|  windows ................. main window and the windows of detached panels|
|  file dialogs, recent files, settings store ... over IPC                 |
|  hardening: sandbox, contextIsolation, CSP, no network, MIDI-only rights |
+----------------------------------+-------------------------------------+
                                   | contextBridge  (src/main/preload.cjs)
+----------------------------------v-------------------------------------+
| RENDERER  (src/renderer, global namespace W)                             |
|                                                                          |
|  FILE.mid                                                                |
|    |  midi-parse.js     SMF 0, 1 and 2, running status, tempo map, meta   |
|    v                                                                     |
|  midi-analyze.js        layers, beat grid, key, chords, sections,         |
|    |                    drum map, instrument scan (GM program and name)   |
|    v                                                                     |
|  model.js               typed note arrays and the lookups panels need     |
|    |                                                                     |
|    +--> ui: raster, 24 panels, 12 themes, ASCII dialogs, detached windows |
|    |                                                                     |
|    +--> audio: scheduler (0.18 s look-ahead, timer in a Worker)           |
|                  |                                                       |
|                  v                                                       |
|           16-channel rack --> WATW synth   (AudioWorklet 'watw-synth')    |
|                  ^         +-> SoundFont    (AudioWorklet 'watw-sf')      |
|                  |         +-> MIDI OUT     (Web MIDI)                    |
|                  |                                                       |
|   live input: Web MIDI in, the computer keyboard                          |
|                  |                                                       |
|        analysers --> spectrum, spectrogram, scope, goniometer             |
+--------------------------------------------------------------------------+
```

### Data flow in one sentence

A file is parsed to events and analysed into a model (layers, beats, key, chords, sections). The model drives the panels, and the scheduler hands the same events, a fraction of a second ahead of the audio clock, to the rack, which passes them to whichever engine owns each MIDI channel. Live MIDI joins the rack at the same point, and a recording is written back into a new project.

### Windows of their own

A panel can leave the main window. The extra window is the same page started again with `?panel=<id>`; it owns only its view and talks to the main window over a `BroadcastChannel`. The main window keeps the document, the transport and the sound, so a detached panel draws exactly what the main one would and turns its clicks into commands. See `popout.js`, `satellite.js` and `sync.js`.

## Modules

### `src/main` (Electron main process, `.cjs`)

| File | Role |
| --- | --- |
| `main.cjs` | Windows, session setup (permissions, network refusal), single-instance lock, window state, `--smoke-test` and `--dev`. |
| `preload.cjs` | The only bridge: `window.watw`, with 13 fixed channels. |
| `ipc.cjs` | The handlers behind those channels; each one checks that the sender is the top frame of an `app://watw/` page. |
| `protocol.cjs`, `paths.cjs` | The `app://watw/` origin: what it serves, the path rules, headers, ranges, the Content-Security-Policy. |
| `urls.cjs` | Which addresses may open (a pop-out, a link in the browser) and which permissions are granted. |
| `files.cjs` | What may be read and written, size limits, name cleaning, command-line files. |
| `store.cjs` | The settings store and the recent-files list (atomic writes, validated). |
| `openqueue.cjs` | Files that arrive before the page is ready (double-click, second start). |
| `themes.cjs` | The window background of each theme, so a window never flashes the wrong colour. |
| `smoke.cjs` | The self-checks run by `--smoke-test`. |

### `src/renderer` (the app)

| File | Role |
| --- | --- |
| `index.html`, `css/app.css`, `icon.png` | The page. |
| `js/midi-parse.js`, `midi-write.js` | Standard MIDI File reader and writer. |
| `js/midi-analyze.js`, `midi-theory.js` | Layers, beat grid, key (Krumhansl-Schmuckler), chords (Viterbi), sections, drum map, instrument scan. |
| `js/model.js`, `state.js` | The data model the panels read, and the application state and documents (no DOM, so Node can test them). |
| `js/gm.js`, `instruments.js` | General MIDI names and families; the instrument choices of the rack. |
| `js/raster.js`, `font.js` | The character-cell canvas and the 3x5 banner font that draws the file name. |
| `js/panels1.js`, `panels2.js`, `panels3.js`, `panels-inst.js` | The 24 ASCII panels. |
| `js/view.js` | Layout, font fitting, the frame loop and the seek bar. |
| `js/app.js` | The page itself: menu, transport, keys, opening, creating, refreshing, resetting, drag and drop. |
| `js/dialog.js`, `dialogs.js`, `dialog-settings.js`, `dialog-inst.js`, `dialog-export.js`, `dialog-windows.js` | The ASCII dialog toolkit, the welcome and help dialogs, settings, the rack, export and the windows list. |
| `js/themes.js`, `theme-boot.js` | The 12 colour pairs and the code that applies the saved one before the first paint. |
| `js/settings.js` | One validated settings object, saved on every change and kept in step between windows. |
| `js/compose.js`, `edit.js` | Composing from scratch; the pencil, recording, undo and redo. |
| `js/midi-io.js` | Web MIDI inputs and the one MIDI output. |
| `js/audio.js`, `audio-core.js` | The Web Audio graph, the engines, the scheduler; the parts that need no audio hardware (routing, chasing, engine levels). |
| `js/offline.js`, `loudness.js` | The offline renderer for exports; the BS.1770 loudness meter and the levelling. |
| `js/export.js`, `mp3-core.js`, `mp3-worker.js` | Saving `.mid`, rendering and encoding MP3. |
| `js/silent.js` | A stand-in backend (a clock and made-up analyser data) for when Web Audio is unavailable or not started yet. |
| `js/popout.js`, `satellite.js`, `sync.js`, `pulse-worker.js` | Detached panels, their protocol and a steady timer for windows that talk to each other. |
| `js/selftest.js`, `app-info.js` | The in-app self-test; facts about the app (name, version, demo files). |
| `audio/synth-*.mjs` | The WATW synth: core and voices, DSP blocks, the models, the General MIDI program map, the drum kits and the worklet. |
| `audio/sf-worklet-src.mjs`, `sf-vorbis.mjs` | The SoundFont engine, and the guard around the `.sf3` decoder. `sf-worklet.js` is the bundled result (generated by `npm run build:worklets`, not committed). |
| `audio/block-queue.mjs`, `tick-worker.js` | The sample-accurate event queue shared by the worklets; the scheduler's timer. |
| `vendor/` | lamejs (the MP3 encoder, LGPL-3.0) with its licence and notes. |

### Everything else

| Path | Role |
| --- | --- |
| `samples/` | The twelve album tracks as demo `.mid` files. |
| `soundfonts/` | GeneralUser GS and its licence. The `.sf2` is fetched at build time, not committed. |
| `scripts/` | `serve.cjs` (the web build), `fetch-soundfont.cjs` (pinned, SHA-256 checked), `build-worklets.cjs`, `make-icons.cjs`. |
| `build/` | The application icon (`icon.ico`, `icon.png`) and `installer.nsh`, the extra rules for the Windows installer (see [Packaging](#packaging)). |
| `tests/` | The test suites. |
| `docs/` | This document, [AUDIO.md](AUDIO.md) and the screenshots. |

## Themes

A theme is three colours: a background, a text colour and an accent. Every other colour is derived from those, and every pair is checked for contrast by `tests/themes.test.cjs`. An inverted theme is the exact text and background swap of its partner. There are 12:

| Id | Look |
| --- | --- |
| `paper`, `ink` | black on white, and white on black |
| `hc-dark`, `hc-light` | high contrast: white and yellow on black, black and blue on white |
| `violet`, `violet-inv` | violet on deep cyan-blue, and the swap |
| `venom`, `venom-inv` | red on poison green, and the swap |
| `pure-violet`, `pure-violet-inv` | vivid violet on vivid cyan, and the swap |
| `pure-crimson`, `pure-crimson-inv` | vivid crimson on vivid light green, and the swap |

One table drives the page, the dialogs, the detached windows and the colour swatches. The hex values are in the [manual](../MANUAL.md#7-colours).

## Security model

The page runs sandboxed with context isolation, loads only from its own `app://watw/` origin under a strict Content-Security-Policy, has no network access, may use only MIDI permissions and can read only MIDI files that you picked. [SECURITY.md](../SECURITY.md) has the details and the limits.

## Packaging

| Artifact | Command | Notes |
| --- | --- | --- |
| Installer `.exe` | `npm run package:win` | NSIS, per user, choose the folder, shortcuts, file associations. |
| Portable `.zip` | the same command | Unpack anywhere and run `WATW MiDi Player ASCII.exe`. |
| Browser build | `npm run web` | Serves `src/renderer` on `http://127.0.0.1:5173` for quick tests. |

`npm run package:win` first fetches the SoundFont and bundles the worklets (the `prepackage` step). The downloads contain the program, the 12 demo files and the SoundFont, a copy of the licence, the documents in this repository and the licence texts of the open-source parts.

### The installer's own rules

electron-builder picks up `build/installer.nsh` by its name and adds it to the stock NSIS script. It does three things:

* **Always per user.** The installer never asks for administrator rights and never offers "anyone who uses this computer": everything it writes is in your own profile and your own registry hive (`HKCU`).
* **A quoted open command.** The stock script writes the command that opens a MIDI file as the program path followed by `"%1"`, with no quotes around the path, which holds spaces. The installer rewrites it with the path in quotes, and tells Explorer that the file types changed.
* **A clean uninstall.** The stock uninstall removes the file class and the *Open with* entry but leaves the default it wrote on each extension (`.mid`, `.midi`, `.kar`, `.rmi`), pointing at a class that is gone. The uninstall now drops this program's entries on each of the four extensions and deletes a key only when nothing else is left in it.

The installer never touches the Windows *default app* choice (`UserChoice`). If another player is already your default for `.mid`, it stays the default and this one is offered under *Open with*. The settings folder `%APPDATA%\WATW MiDi Player ASCII` is kept on uninstall. `tests/shell.test.cjs` checks that the class name in `installer.nsh` equals the one in `package.json`.

## Tests

| What | Command | What it covers |
| --- | --- | --- |
| Node suites | `npm test` | 17 suites: MIDI reading and writing, analysis, composing and editing, themes, the synth, the SoundFont engine and the rack's instrument choices, the event queue and the scheduler, loudness, offline rendering, export, MIDI devices, detached-window sync, the shell rules and the UI. |
| Electron audio checks | `npm run test:electron:synth`, `npm run test:electron:sf` | Renders the engines inside a real window and compares them with the Node versions. |
| Smoke test | `npm run smoke` | Starts the real app hidden and runs 20 checks: page load, isolation, the bridge, MIDI permission, worklets, demo files, SoundFont, headers, settings and file rules, path traversal, refused methods, the policy, other permissions, window settings, pop-outs (opening, painting, closing) and the self-test. It also works on the packaged program. |
| Self-test | `window.__watwSelfTest()` in the page, or through the smoke test | 17 checks of the running page: every colour pair, the dialogs, the panels, the workers and the MP3 export. It makes no sound and keeps no change. |

## Milestones

| # | Item | Status |
| --- | --- | --- |
| 0 | Framework, repository and documents | done |
| 1 | ASCII welcome and file-loader dialog | done |
| 2 | Main window (the layout of the HTML page, 12 colour themes, file name as title) | done |
| 3 | DAW: MIDI input, device settings, recording | done |
| 4 | Instruments: WATW synth, SoundFont engine, MIDI out, the rack | done |
| 5 | Extras: windows of their own, interactive panels, export to `.mid` and `.mp3` | done |

Version 0.1.0 is the first and last release of this repository.
