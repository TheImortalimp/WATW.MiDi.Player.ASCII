# Third-party notices

The original parts of this project (the code, the ASCII art and the icon, the documents and the twelve demo MIDI sequences) are dedicated to the
public domain by the Unlicense (see `LICENSE`). The components below were written by other people. They are **not** part of that dedication:
each one keeps its own licence, which applies to that component and to nothing else. Where a licence asks for its text to travel with the
program, the text is in the `licenses` folder next to the program (the installer and the zip both have it), and in this file.

| Component | Use | Licence |
| --- | --- | --- |
| [Electron](https://www.electronjs.org/) 45 | the application shell (Chromium and Node.js). Its licence file ships next to the program as `LICENSE.electron.txt`, the notices of Chromium and of the parts it contains as `LICENSES.chromium.html` | MIT; Chromium and its parts have their own licences, listed in `LICENSES.chromium.html` |
| [SpessaSynth](https://github.com/spessasus/spessasynth_core) `spessasynth_core` 4.4.15 | the SoundFont (SF2/SF3/DLS) engine. It is bundled into `src/renderer/audio/sf-worklet.js` when the app is built. Parts of it are ported from OpenMPT (see below) | Apache-2.0 (`licenses/Apache-2.0.txt`) |
| [fflate](https://github.com/101arrowz/fflate) 0.8.3 | a DEFLATE implementation that SpessaSynth uses; bundled with it | MIT (`licenses/fflate-MIT.txt`) |
| [stb-vorbis](https://github.com/spessasus/stb-vorbis) 0.0.8 | an Ogg Vorbis decoder for compressed SoundFonts (SF3), a WebAssembly build of [stb_vorbis](https://github.com/nothings/stb) by Sean Barrett; bundled with SpessaSynth (it stays idle unless a `.sf3` is loaded, see the manual) | Apache-2.0 for the wrapper (`licenses/Apache-2.0.txt`); stb_vorbis itself is public domain or MIT, at your choice |
| [lamejs](https://github.com/zhuker/lamejs), as published in `@breezystack/lamejs` 1.2.7 | the MP3 encoder behind EXPORT, a JavaScript port of the [LAME](https://lame.sourceforge.io/) encoder. A separate, unmodified file: `src/renderer/vendor/lamejs.iife.js` (see `src/renderer/vendor/README.md`) | LGPL-3.0 (`licenses/LGPL-3.0.txt`) |
| [GeneralUser GS](https://github.com/mrbumpy409/GeneralUser-GS) 2.0.3 by S. Christian Collins | the default General MIDI SoundFont (32 MB). It is downloaded when the app is built by `scripts/fetch-soundfont.cjs` and ships as the separate file `resources/soundfonts/GeneralUser-GS.sf2` | the GeneralUser GS License v2.0 (below). **It is not public domain.** |
| [electron-builder](https://www.electron.build/) | makes the installer and the zip (a build tool, not shipped) | MIT |
| [esbuild](https://esbuild.github.io/) | bundles the SoundFont worklet (a build tool, not shipped) | MIT |

## Replacing the MP3 encoder (LGPL-3.0)

The MP3 encoder is the only LGPL part. It is its own file and is never bundled into the code of the player, so you can swap it for another build
of the same library. Unpack the program archive, replace the file, and pack it again (this needs Node.js and a network connection, because `npx`
fetches the `@electron/asar` tool the first time; the steps were tried on the 0.1.0 zip):

```
npx @electron/asar extract resources\app.asar app-src
(replace app-src\src\renderer\vendor\lamejs.iife.js with your build)
npx @electron/asar pack app-src resources\app.asar
```

The program does not check the archive against a stored hash, so a repacked archive starts normally. Your build must define `lamejs.Mp3Encoder(channels, sampleRate, kbps)` with `encodeBuffer(left, right)` and `flush()`. The file we ship is the
unmodified `dist/lamejs.iife.js` of the npm package; its SHA-256 is `0be202ec162aa3042d5c5c4e6288ad326cff8cec7312c2894a0a91ad2f9aeda1`. The
corresponding source is in the package's repository.

## OpenMPT (BSD-3-Clause)

SpessaSynth ports a random table and other parts of its tracker-module reader from the sound library of [OpenMPT](https://openmpt.org/). The bundle
of the player is minified and drops comments, so the notice is repeated here, as the licence asks:

```
Copyright (c) 2004-2026, OpenMPT Project Developers and Contributors
Copyright (c) 1997-2003, Olivier Lapicque
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:
    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright
      notice, this list of conditions and the following disclaimer in the
      documentation and/or other materials provided with the distribution.
    * Neither the name of the OpenMPT project nor the
      names of its contributors may be used to endorse or promote products
      derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## GeneralUser GS License v2.0 (summary)

You may use GeneralUser GS without restriction for your own music creation, private or commercial. It is provided to the community free of charge,
and you may use it in software projects and modify the bank or its packaging. It inherits the usage rights of the samples it contains, which allow
full use in music production. The author cannot be sure where every sample came from and asks you to tell him if you find a restricted one. The full
text ships with the SoundFont as `resources\soundfonts\GeneralUser-GS-LICENSE.txt`.

## The demo MIDI files

`samples/` holds the twelve tracks of *Weather at the Window: Twelve Elements* by River Lyle Reuveni together with Copilot, as MIDI sequences. They are
dedicated to the public domain like the code. The twelve MP3 files of the album are a separate work and are not part of this repository.

## Trademarks

Windows, SoundFont and other names that appear in the documents belong to their owners. This program is not endorsed by or affiliated with the MIDI
Manufacturers Association, Microsoft, Creative Technology, Roland or Yamaha.
