# WATW.MiDi.Player.ASCII

An all-ASCII **MIDI file player and live-input DAW**. Open any `.mid`, see it drawn in 22 character-cell visualizers (piano roll, keyboard, spectrum, scope, tracker, chroma, heat maps and more), hear it through built-in or SoundFont instruments, and play along from a MIDI keyboard.

It grew out of the single-file *Weather at the Window - MIDI Visualizer* (a visual playback source for the album *Weather at the Window: Twelve Elements*, dedicated to December). The file name of the loaded MIDI becomes the title banner.

```
 #   #  #####  #####  #####   . M i D i . P l a y e r . A S C I I
 #   #  #   #    #      #
 # # #  #####    #      #     black on white  |  white on black
 ## ##  #   #    #      #     high contrast   |  22 live panels
 #   #  #   #    #      #
```

## Status

| # | Item | State |
| --- | --- | --- |
| 0 | Framework: Electron + electron-builder, `.exe` installer and `.zip` ([docs/FRAMEWORK.md](docs/FRAMEWORK.md)) | done |
| 1 | ASCII welcome / file-loader dialog | in progress |
| 2 | Main window: HTML layout, themes (paper, ink, high contrast), file-name title | in progress |
| 3 | MIDI input + device selector settings panel | planned |
| 4 | Instruments: WATW synth (self-coded), SoundFont engine (SpessaSynth + GeneralUser GS), MIDI out | planned |
| 5 | Detachable and interactive visualizers | planned |

## Run it

```
npm install
npm run fetch:soundfont     # downloads GeneralUser GS (SHA-256 pinned)
npm start                   # desktop app
npm run web                 # same UI in a browser at http://127.0.0.1:5173
npm test                    # node --test
```

## Build the installer and the portable zip

```
npm run package:win         # dist/*-setup.exe  and  dist/*-portable.zip
```

## Layout

```
src/main        Electron main process (app:// protocol, IPC, hardening)
src/preload     contextBridge API
src/renderer    the app: midi parser/analyser, panels, dialogs, audio engines
samples/        the twelve album tracks as demo files
soundfonts/     GeneralUser GS (fetched at build time) and its license
scripts/        dev server, fetch/bundle/icon tools
tests/          node --test suites
docs/           framework and usage notes
```

## Credits

Created by River Lyle Reuveni ([imortalimp.nl](https://www.imortalimp.nl)) together with Copilot, in December 2026. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the open-source parts and [SECURITY.md](SECURITY.md) for the security model. MIT licensed.
