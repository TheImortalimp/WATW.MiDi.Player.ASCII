/* Standard MIDI File writer.
   W.midi.write(song) -> Uint8Array, for songs shaped like the output of W.midi.parse.
   W.midi.fromTimed(events, {name}) builds a one-track song from live events [{ms, s, c, a, b}] (used by the recorder);
   one tick equals one millisecond. W.midi.decodeShort(bytes) turns a raw 1-3 byte message into such an event. */
(function (W) {
  'use strict';
  const midi = W.midi = W.midi || {};

  function vlq(out, v) {
    v = Math.max(0, Math.min(0x0FFFFFFF, Math.floor(v)));
    const tmp = [v & 127];
    v = Math.floor(v / 128);
    while (v > 0) { tmp.push((v & 127) | 128); v = Math.floor(v / 128); }
    for (let i = tmp.length - 1; i >= 0; i--) out.push(tmp[i]);
  }
  function push(out, d) { for (let i = 0; i < d.length; i++) out.push(d[i] & 255); }

  function trackBytes(tr) {
    const ev = tr.events.filter(function (e) { return !(e.s === 0xFF && e.m === 0x2F); });
    ev.sort(function (a, b) { return a.t - b.t; });
    const out = [];
    let tick = 0, running = 0;
    ev.forEach(function (e) {
      const t = Math.max(tick, Math.round(e.t));
      vlq(out, t - tick); tick = t;
      if (e.s === 0xFF) {
        out.push(0xFF, e.m & 255); vlq(out, e.d.length); push(out, e.d); running = 0;
      } else if (e.s === 0xF0) {
        out.push(e.f === 0xF7 ? 0xF7 : 0xF0); vlq(out, e.d.length); push(out, e.d); running = 0;
      } else {
        const hi = e.s & 0xF0, st = hi | (e.c & 15);
        if (st !== running) { out.push(st); running = st; }
        if (hi === 0xE0) out.push(e.a & 127, (e.a >> 7) & 127);
        else if (hi === 0xC0 || hi === 0xD0) out.push(e.a & 127);
        else out.push(e.a & 127, (e.b || 0) & 127);
      }
    });
    const end = Math.max(tick, Math.round(tr.endTick || 0));
    vlq(out, end - tick);
    out.push(0xFF, 0x2F, 0);
    return out;
  }

  midi.write = function (song) {
    const bodies = song.tracks.map(trackBytes);
    const format = song.tracks.length > 1 ? Math.max(1, song.format || 1) : (song.format === 2 ? 2 : 0);
    const out = [0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, (bodies.length >> 8) & 255, bodies.length & 255];
    const ppq = Math.max(1, Math.min(0x7FFF, Math.round(song.ppq || 480)));
    out.push((ppq >> 8) & 255, ppq & 255);
    bodies.forEach(function (b) {
      const n = b.length;
      out.push(0x4D, 0x54, 0x72, 0x6B, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
      for (let i = 0; i < n; i++) out.push(b[i]);
    });
    return Uint8Array.from(out);
  };

  midi.decodeShort = function (d) {
    if (!d || !d.length) return null;
    const s = d[0];
    if (s < 0x80 || s >= 0xF0) return null;
    const hi = s & 0xF0, c = s & 15;
    const a = (d[1] || 0) & 127, b = (d[2] || 0) & 127;
    if (hi === 0x90 && b === 0) return { s: 0x80, c: c, a: a, b: 0 };
    if (hi === 0xE0) return { s: 0xE0, c: c, a: a | (b << 7), b: 0 };
    if (hi === 0xC0 || hi === 0xD0) return { s: hi, c: c, a: a, b: 0 };
    return { s: hi, c: c, a: a, b: b };
  };

  midi.fromTimed = function (events, opts) {
    opts = opts || {};
    const evs = [{ t: 0, s: 0xFF, m: 0x51, d: Uint8Array.of(0x07, 0xA1, 0x20) }];
    if (opts.name) evs.push({ t: 0, s: 0xFF, m: 0x03, d: new TextEncoder().encode(opts.name) });
    let last = 0;
    events.forEach(function (e) {
      const t = Math.max(0, Math.round(e.ms));
      if (t > last) last = t;
      evs.push({ t: t, s: e.s, c: e.c, a: e.a, b: e.b });
    });
    return { format: 0, ppq: 500, tracks: [{ name: opts.name || '', events: evs, endTick: last + 250 }], warnings: [] };
  };
})(window.W = window.W || {});
