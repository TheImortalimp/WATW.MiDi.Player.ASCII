# Framework proposal (step 0)

> Goal: turn the single-file "Weather at the Window - MIDI Visualizer" into a desktop **MIDI file player and live-input DAW** that is ASCII all the way down, ships as an **`.exe` installer** and an **unpackable `.zip`**, and keeps the code open to hacking.

## Decision

| Layer | Choice | Why |
| --- | --- | --- |
| Shell | **Electron 45** (Chromium + Node) | The visualizer is already HTML + JS. Chromium gives us Web Audio + AudioWorklet (sample-accurate synth), Web MIDI (devices), multi-window (detached visualizers) and native file dialogs with no rewrite. Same stack as the sibling app *Glitch-Canvas-Projector-App*. |
| Packaging | **electron-builder 26** | `nsis` target = the installer `.exe` (choose install dir, desktop and start-menu shortcuts, `.mid` file association); `zip` target = the unpackable portable build. |
| UI | **Plain JS, one global namespace (`W`), no bundler** | The existing panel code is already written that way. Every panel draws into a character-cell `Raster`, so the whole UI (dialogs included) is ASCII. Less tooling, easier to read and to test with `node`. |
| Audio engines | **WATW synth** (self-coded AudioWorklet) + **SoundFont engine** (open-source SpessaSynth, Apache-2.0, with GeneralUser GS) + **MIDI out** (Web MIDI) | Three interchangeable back ends behind one `Engine` interface. A per-channel rack decides who plays what. |
| Tests | `node --test` for MIDI, analysis, synth and panels; `electron . --smoke-test` for the shell | Everything that matters can run headless. |

### Alternatives that were weighed

| Option | Verdict |
| --- | --- |
| **Tauri** (Rust + WebView2) | Smaller installer, but needs the Rust toolchain and WebView2's Web MIDI and AudioWorklet behaviour is less predictable. Rejected for now. |
| **.NET / WinForms or WPF** | Would mean rewriting 22 panels and the synth. Rejected. |
| **JUCE / C++** | Best latency, worst iteration speed, no reuse. Rejected. |
| **Pure web page (PWA)** | Works, and the app also runs this way (`npm run web`), but no installer, no file association, no detached windows with native chrome. Kept as a bonus target. |

## Architecture

```
+----------------------------------------------------------------------+
| ELECTRON MAIN  (src/main/main.cjs)                                     |
|  app:// protocol ........ serves src/renderer, samples/, soundfonts/    |
|  window manager ......... main window + detached panel windows           |
|  file dialog / recent / settings store ... over IPC                      |
|  hardening: sandbox, contextIsolation, CSP, permissions = MIDI only      |
+---------------------------------+------------------------------------+
                                  | contextBridge  (src/preload/preload.cjs)
+---------------------------------v------------------------------------+
| RENDERER  (src/renderer, global namespace W)                            |
|                                                                         |
|  FILE.mid                                                               |
|    |  midi-parse.js     SMF 0/1/2, running status, tempo map, meta      |
|    v                                                                    |
|  midi-analyze.js        layers, beat grid, key, chords, sections,       |
|    |                    drum map, instrument scan (GM program / name)   |
|    v                                                                    |
|  model.js               typed note arrays + lookups used by the panels  |
|    |                                                                    |
|    +--> ui: raster, 22 panels, themes, ASCII dialogs, detach/sync       |
|    |                                                                    |
|    +--> audio: scheduler (look-ahead, Worker clock)                      |
|                  |                                                      |
|                  v                                                      |
|               router (16-channel rack) --> WATW synth  (AudioWorklet)   |
|                  ^                    +-> SoundFont   (SpessaSynth)     |
|                  |                    +-> MIDI OUT    (Web MIDI)        |
|   live input: Web MIDI in / computer keyboard / on-screen keys           |
|                  |                                                      |
|               analysers --> spectrum, spectrogram, scope, goniometer     |
+------------------------------------------------------------------------+
```

### Data flow in one sentence

A file is parsed to events, analysed to a model (layers, beats, key, chords, sections), the model drives the panels, and the scheduler pushes the same events a few milliseconds ahead of the audio clock to the router, which hands them to whichever engine owns each MIDI channel; live MIDI joins the router at the same point.

## Modules

| Path | Role |
| --- | --- |
| `src/main/main.cjs` | Windows, `app://` protocol, IPC, permissions, single-instance and file-open handling, `--smoke-test`. |
| `src/preload/preload.cjs` | The only bridge: `watw.openFile`, `readFile`, `recent`, `settings`, `pathForFile`, `app` info. |
| `src/renderer/js/midi-parse.js` | Standard MIDI File reader (and `midi-write.js` for recordings). |
| `src/renderer/js/midi-analyze.js` | Everything that turns notes into musical structure; also picks instruments. |
| `src/renderer/js/gm.js` | General MIDI names, families, drum names. |
| `src/renderer/js/raster.js`, `font.js` | Character-cell canvas and the 3x5 banner font. |
| `src/renderer/js/panels*.js` | The 22 ASCII visualizers. |
| `src/renderer/js/dialogs.js` | ASCII dialog toolkit, welcome, settings, rack, help. |
| `src/renderer/audio/` | Scheduler, router, engines, WATW synth core and worklet, SoundFont worklet. |
| `scripts/` | Dev server, SoundFont fetch (SHA-256 pinned), worklet bundler, icon generator. |

## Themes

Four palettes drive every glyph through CSS variables, so adding one is a single block of CSS:

| Id | Look |
| --- | --- |
| `paper` | black on white (the original page) |
| `ink` | inverted, white on black |
| `hc-dark` | high contrast: white on black, bold, no greys, yellow focus |
| `hc-light` | high contrast: black on white, bold, no greys |

## Security model

* `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; the preload exposes a handful of functions, nothing generic.
* The page only ever loads from the custom `app://watw/` origin; a strict Content-Security-Policy is added to every response.
* Permission handler: only `midi` (and `midiSysex`) for our own origin; everything else is denied.
* The main process reads only files the user picked (dialog, drop, association) or that are in the recent list, only `.mid/.midi/.kar/.rmi`, size-capped.
* No remote code, no telemetry. TLS and certificate checks are never touched.

## Packaging

| Artifact | Command | Notes |
| --- | --- | --- |
| Installer `.exe` | `npm run package:win` | NSIS, per-user, choose folder, shortcuts, `.mid` association. |
| Portable `.zip` | same command | Unpack anywhere and run `WATW MiDi Player ASCII.exe`. |
| Browser build | `npm run web` | Serves `src/renderer` on `http://127.0.0.1:5173` for quick tests. |

The SoundFont is not committed. `npm run fetch:soundfont` downloads a pinned revision of GeneralUser GS and verifies its SHA-256 before it is bundled as an extra resource.

## Milestones

| # | Item | Status |
| --- | --- | --- |
| 0 | Framework proposal, repo, docs, CI | this document |
| 1 | ASCII welcome / file-loader dialog | in progress |
| 2 | Main window (HTML layout, 4 themes, modular file-name title) | in progress |
| 3 | DAW: MIDI input, device selector settings panel | planned |
| 4 | Instruments: WATW synth, SoundFont engine, MIDI out, rack, auto-assign | planned |
| 5 | Extras: detachable interactive visualizers, recorder, hover/zoom/click | planned |

Status is kept current in `README.md`.
