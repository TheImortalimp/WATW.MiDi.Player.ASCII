# Third-party notices

This project is MIT licensed (see `LICENSE`). It uses, bundles or downloads the following open-source components.

| Component | Use | License |
| --- | --- | --- |
| [Electron](https://www.electronjs.org/) | application shell | MIT |
| [electron-builder](https://www.electron.build/) | packaging (dev only) | MIT |
| [esbuild](https://esbuild.github.io/) | bundles the SoundFont worklet (dev only) | MIT |
| [SpessaSynth](https://github.com/spessasus/spessasynth_core) (`spessasynth_core`) | SoundFont (SF2/SF3/DLS) synthesis engine, bundled into `src/renderer/audio/sf-worklet.js` | Apache-2.0 |
| [GeneralUser GS](https://github.com/mrbumpy409/GeneralUser-GS) v2.0.3 by S. Christian Collins | default General MIDI SoundFont, downloaded at build time by `scripts/fetch-soundfont.cjs` and shipped next to the executable | GeneralUser GS License v2.0 (see below) |

## GeneralUser GS License v2.0 (summary)

You may use GeneralUser GS without restriction for your own music creation, private or commercial. It is provided to the community free of charge, and you may use it in software projects and modify the bank or its packaging. It inherits the usage rights of the samples it contains. The full text is shipped with the SoundFont as `soundfonts/GeneralUser-GS-LICENSE.txt`.

## Sample MIDI files

`samples/` contains the twelve tracks of *Weather at the Window: Twelve Elements* by River Lyle Reuveni and Copilot (MIDI sequences exported from the album), included under this repository's MIT license.

## Everything else

The WATW synth, the MIDI parser and analyser, the ASCII panels and dialogs are original code in this repository.
