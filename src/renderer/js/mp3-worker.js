/* The MP3 encoder in a Web Worker, so that the page keeps drawing while a long piece is levelled and encoded.
   In:  {cmd: 'encode', left, right (Float32Arrays, transferred), sampleRate, kbps, level (null, or {target, ceiling} for W.mp3.prepare)}
   Out: {type: 'ready'} once, then {type: 'progress', stage: 'level' | 'measure' | 'encode', f},
        and {type: 'done', bytes (transferred), loud (what W.mp3.prepare reports)} or {type: 'error', message}
   A cancel is a terminate() by the page. */
'use strict';
importScripts('../vendor/lamejs.iife.js', 'loudness.js', 'mp3-core.js');

let busy = false;
self.onmessage = function (e) {
  const m = e.data;
  if (!m || m.cmd !== 'encode' || busy) return;
  busy = true;
  const progress = function (stage, f) { self.postMessage({ type: 'progress', stage: stage, f: f }); };
  const fail = function (x) { self.postMessage({ type: 'error', message: (x && x.message) || String(x) }); busy = false; };
  let p;
  try {
    p = self.W.mp3.prepare(m.left, m.right, m.sampleRate, m.level || null, progress);
  } catch (x) { fail(x); return; }
  m.left = m.right = null;       // the 32-bit sound is no longer needed: the encoder takes the 16-bit copy
  self.W.mp3.encode(self.lamejs, p.left, p.right, m.sampleRate, {
    kbps: m.kbps,
    onProgress: function (f) { progress('encode', f); }
  }).then(function (bytes) {
    self.postMessage({ type: 'done', bytes: bytes, loud: p.loud }, [bytes.buffer]);
    busy = false;
  }, fail);
};
self.postMessage({ type: 'ready' });
