/* stb-vorbis, the .sf3 decoder inside spessasynth_core, compiles its WebAssembly module while it is imported. A page CSP
   without 'wasm-unsafe-eval' makes that fail. Only .sf3 files need the decoder, so the failure is remembered here
   instead of surfacing as an unhandled rejection in the console. Import this module before spessasynth_core, whose
   sound bank class captures the promise when it is evaluated. */

import { StbVorbis } from 'stb-vorbis';

export const vorbis = { error: '' };

StbVorbis.ready = StbVorbis.ready.catch((e) => {
  vorbis.error = String((e && e.message) || e);
});

export function explain(message) {
  return vorbis.error && /vorbis/i.test(message) ? message + ' [' + vorbis.error + ']' : message;
}
