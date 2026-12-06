/* MP3 encoding with lamejs, and the ID3 tag. It has no DOM, so the page, a Web Worker (mp3-worker.js) and the tests all use it.
   W.mp3.prepare(l, r, rate, level, onProgress) -> {left, right: Int16Arrays, loud}   Float32 channels (changed in place when a level is given) to what the encoder takes
       level: {target (LUFS), ceiling (dBFS)} sets the loudness first (W.loudness.normalize); null leaves the sound as it is
       loud: {lufs, peakDb} of the result (-Infinity for silence), and with a level also {before (lufs), gainDb, limitDb, reached, silent}
       onProgress(stage, 0..1) with stage 'level' (a level was asked for) or 'measure'
   W.mp3.pcm16(float32)                       -> Int16Array     clamped to -1..1; full scale is -32768 / 32767
   W.mp3.encode(lame, left, right, rate, o)   -> Promise<Uint8Array>   left, right: Int16Arrays; the MP3 frames, without a tag
       o.kbps (192)   o.onProgress(0..1) at most ten times a second   o.shouldCancel() -> true stops it (the promise rejects with .cancelled = true)
       The work is done in slices of about 25 ms with a pause in between, which is when a worker hears about a message and a page can draw.
   W.mp3.id3({title, comment, software, year}) -> Uint8Array   an ID3v2.3 tag, to go in front of the frames
   W.mp3.join(tag, frames)                    -> Uint8Array
   W.mp3.estimate(seconds, kbps)              -> bytes (constant bit rate)
   loudness.js has to be loaded before prepare is called. */
(function (W) {
  'use strict';
  const M = W.mp3 = {};
  const FRAME = 1152;                  // samples in one MP3 frame
  const BLOCK = FRAME * 8;             // samples handed to the encoder at once (0.2 s at 44.1 kHz)
  const SLICE_MS = 25, REPORT_MS = 100;
  M.KBPS = [96, 128, 160, 192, 256, 320];

  const now = function () { return typeof performance !== 'undefined' ? performance.now() : Date.now(); };

  M.pcm16 = function (f) {
    const o = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const v = f[i];
      o[i] = Math.round(v > 1 ? 32767 : v < -1 ? -32768 : v < 0 ? v * 32768 : v * 32767);
    }
    return o;
  };

  M.prepare = function (l, r, rate, level, onProgress) {
    const say = typeof onProgress === 'function' ? onProgress : function () {}, L = W.loudness;
    if (!L) throw new Error('loudness.js is not loaded');
    let loud = null;
    if (level && typeof level === 'object') {
      const o = L.normalize(l, r, rate, { target: level.target, ceiling: level.ceiling, onProgress: function (f) { say('level', f); } });
      loud = { lufs: o.after.lufs, peakDb: o.after.peakDb, before: o.before.lufs, gainDb: o.gainDb, limitDb: o.limitDb, reached: o.reached, silent: o.silent };
    } else {
      say('measure', 0);
      const m = L.measure(l, r, rate);
      loud = { lufs: m.lufs, peakDb: m.peakDb };
      say('measure', 1);
    }
    return { left: M.pcm16(l), right: M.pcm16(r), loud: loud };
  };

  M.estimate = function (seconds, kbps) { return Math.round(Math.max(0, seconds) * kbps * 125); };

  M.encode = function (lame, left, right, rate, o) {
    o = o || {};
    const kbps = M.KBPS.indexOf(o.kbps) >= 0 ? o.kbps : 192, n = Math.min(left.length, right.length);
    const cancelled = function () { const x = new Error('cancelled'); x.cancelled = true; return x; };
    return new Promise(function (resolve, reject) {
      let enc;
      try { enc = new lame.Mp3Encoder(2, rate, kbps); } catch (x) { reject(x); return; }
      const parts = [];
      let pos = 0, size = 0, reported = 0;
      const keep = function (b) {
        if (!b || !b.length) return;
        parts.push(new Uint8Array(b.buffer, b.byteOffset, b.length));     // lamejs hands out Int8Arrays
        size += b.length;
      };
      const step = function () {
        try {
          if (o.shouldCancel && o.shouldCancel()) { reject(cancelled()); return; }
          const t0 = now();
          do {
            const m = Math.min(BLOCK, n - pos);
            if (m <= 0) break;
            keep(enc.encodeBuffer(left.subarray(pos, pos + m), right.subarray(pos, pos + m)));
            pos += m;
          } while (pos < n && now() - t0 < SLICE_MS);
          if (pos < n) {
            const t = now();
            if (o.onProgress && t - reported >= REPORT_MS) { reported = t; o.onProgress(pos / n); }
            setTimeout(step, 0);
            return;
          }
          keep(enc.flush());
          const out = new Uint8Array(size);
          let at = 0;
          parts.forEach(function (p) { out.set(p, at); at += p.length; });
          if (o.onProgress) o.onProgress(1);
          resolve(out);
        } catch (x) { reject(x); }
      };
      step();
    });
  };

  // ---------------------------------------------------------------- ID3v2.3
  const ascii = function (s) { const b = []; for (let i = 0; i < s.length; i++) b.push(s.charCodeAt(i) & 127); return b; };
  const be32 = function (n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; };
  const safe32 = function (n) { return [(n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]; };
  const latin = function (s) { for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) return false; return true; };
  // a string as the tag stores it: ISO-8859-1 when it fits, else UTF-16 with a byte order mark (the two encodings of ID3v2.3)
  const str = function (s) {
    const b = [];
    if (latin(s)) {
      for (let i = 0; i < s.length; i++) b.push(s.charCodeAt(i));
      return { enc: 0, bytes: b };
    }
    b.push(0xFF, 0xFE);
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b.push(c & 255, c >> 8); }
    return { enc: 1, bytes: b };
  };
  const frame = function (id, body) { return ascii(id).concat(be32(body.length), [0, 0], body); };
  const textFrame = function (id, s) { const t = str(s); return frame(id, [t.enc].concat(t.bytes)); };

  M.id3 = function (o) {
    o = o || {};
    const clip = function (s, n) { return String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').slice(0, n); };
    let body = [];
    if (o.title) body = body.concat(textFrame('TIT2', clip(o.title, 200)));
    if (o.year) body = body.concat(textFrame('TYER', clip(o.year, 4)));
    if (o.software) body = body.concat(textFrame('TSSE', clip(o.software, 200)));
    if (o.comment) {
      const c = str(clip(o.comment, 400));
      // encoding, language, an empty short description, then the text; UTF-16 strings repeat the byte order mark
      body = body.concat(frame('COMM', [c.enc].concat(ascii('eng'), c.enc ? [0xFF, 0xFE, 0, 0] : [0], c.bytes)));
    }
    return new Uint8Array(ascii('ID3').concat([3, 0, 0], safe32(body.length), body));
  };

  M.join = function (tag, frames) {
    const out = new Uint8Array(tag.length + frames.length);
    out.set(tag, 0);
    out.set(frames, tag.length);
    return out;
  };
})(typeof window !== 'undefined' ? (window.W = window.W || {}) : typeof self !== 'undefined' ? (self.W = self.W || {}) : (global.W = global.W || {}));
