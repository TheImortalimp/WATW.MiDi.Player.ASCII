# Third-party code that ships as a separate file

## lamejs.iife.js - the MP3 encoder

| | |
|---|---|
| What | A JavaScript port of the LAME MP3 encoder (https://lame.sourceforge.io/) |
| Package | `@breezystack/lamejs` 1.2.7 on npm (a maintained fork of https://github.com/zhuker/lamejs) |
| File | `dist/lamejs.iife.js` of that package, **unmodified** |
| SHA-256 of the file | `0be202ec162aa3042d5c5c4e6288ad326cff8cec7312c2894a0a91ad2f9aeda1` |
| SHA-256 of the npm tarball | `2fbd5d15a3c89a1ca60237b3b8b0036c9bc756c100a7be34ef812cfc2598d85d` |
| Licence | LGPL-3.0 (`LGPL-3.0.txt`; it incorporates the GPL-3.0, https://www.gnu.org/licenses/gpl-3.0.txt). The note of the LAME project is in `lamejs-NOTE.txt` |
| Used for | Export to .mp3 (`js/mp3-core.js`, `js/mp3-worker.js`) |

It is the only LGPL part of the player. It is loaded as its own file (`importScripts` in a Web Worker, or a `<script>` tag as the fallback),
never bundled into the code of the player, so that it can be replaced: put any build that defines `lamejs.Mp3Encoder(channels, sampleRate, kbps)`
with `encodeBuffer(left, right)` and `flush()` at this path. The player's own code (public domain) makes no change to it.

Everything else under `src/renderer` is the project's own code or is listed in `THIRD_PARTY_NOTICES.md`.
