/* Standard MIDI File reader (formats 0, 1 and 2).
   W.midi.parse(bytes) -> song { format, ppq, smpte, tracks:[{name, events, endTick}], warnings }
   Events are small objects: channel events {t, s, c, a, b} with s = 0x80..0xE0 (note off, on, poly pressure, controller,
   program, channel pressure, pitch bend (a = 14-bit value)), meta events {t, s:0xFF, m, d}, system exclusive {t, s:0xF0, f, d}
   (f is the original status byte, 0xF0 or the 0xF7 escape).
   A note on with velocity 0 is returned as a note off. W.midi.tempoMap(song) converts between ticks and seconds. */
(function (W) {
  'use strict';
  const midi = W.midi = W.midi || {};

  function fourcc(u8, p) { return String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]); }
  function u16(u8, p) { return (u8[p] << 8) | u8[p + 1]; }
  function u32(u8, p) { return ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0; }

  // Text meta events are Latin-1 in older files and UTF-8 in newer ones; try UTF-8 first.
  function decodeText(d) {
    let ascii = true;
    for (let i = 0; i < d.length; i++) if (d[i] > 127) { ascii = false; break; }
    let s;
    if (ascii) s = String.fromCharCode.apply(null, d);
    else {
      try { s = new TextDecoder('utf-8', { fatal: true }).decode(d); } catch (e) { s = String.fromCharCode.apply(null, d); }
    }
    return s.replace(/\0+$/, '').replace(/[\r\n]+/g, ' ').trim();
  }
  midi.decodeText = decodeText;

  function parseTrack(u8, p, end, warn, ti) {
    const events = [];
    let tick = 0, running = 0, name = '', endTick = 0, sawEnd = false;
    while (p < end) {
      // delta time (variable length, at most 4 bytes)
      let delta = 0, n = 0, b;
      do {
        if (p >= end) { warn.push('track ' + ti + ': truncated delta time'); return { events: events, name: name, endTick: tick, p: end }; }
        b = u8[p++]; delta = (delta << 7) | (b & 127); n++;
      } while ((b & 128) && n < 4);
      if (b & 128) { warn.push('track ' + ti + ': bad delta time'); break; }
      tick += delta;
      if (p >= end) break;
      let s = u8[p];
      if (s < 0x80) {
        if (!running) { warn.push('track ' + ti + ': data byte without status at ' + p); break; }
        s = running;
      } else {
        p++;
        if (s < 0xF0) running = s;
      }
      if (s < 0xF0) {
        const hi = s & 0xF0, ch = s & 15, need = (hi === 0xC0 || hi === 0xD0) ? 1 : 2;
        if (p + need > end) { warn.push('track ' + ti + ': truncated event'); p = end; break; }
        const a = u8[p++] & 127, bb = need === 2 ? (u8[p++] & 127) : 0;
        if (hi === 0x90 && bb === 0) events.push({ t: tick, s: 0x80, c: ch, a: a, b: 0 });
        else if (hi === 0xE0) events.push({ t: tick, s: 0xE0, c: ch, a: a | (bb << 7), b: 0 });
        else events.push({ t: tick, s: hi, c: ch, a: a, b: bb });
      } else if (s === 0xFF) {
        if (p >= end) break;
        const type = u8[p++];
        let len = 0; n = 0;
        do { if (p >= end) { len = -1; break; } b = u8[p++]; len = (len << 7) | (b & 127); n++; } while ((b & 128) && n < 4);
        if (len < 0 || p + len > end) { warn.push('track ' + ti + ': truncated meta event ' + type.toString(16)); p = end; break; }
        const d = u8.subarray(p, p + len);
        p += len;
        if (type === 0x2F) { sawEnd = true; endTick = tick; events.push({ t: tick, s: 0xFF, m: 0x2F, d: d }); break; }
        if (type === 0x03 && !name) name = decodeText(d);
        events.push({ t: tick, s: 0xFF, m: type, d: d });
      } else if (s === 0xF0 || s === 0xF7) {
        let len = 0; n = 0;
        do { if (p >= end) { len = -1; break; } b = u8[p++]; len = (len << 7) | (b & 127); n++; } while ((b & 128) && n < 4);
        if (len < 0 || p + len > end) { warn.push('track ' + ti + ': truncated sysex'); p = end; break; }
        events.push({ t: tick, s: 0xF0, f: s, d: u8.subarray(p, p + len) });
        p += len;
      } else {
        // system common / real-time bytes do not belong in a file; skip them
        warn.push('track ' + ti + ': stray status ' + s.toString(16));
      }
    }
    if (!sawEnd) endTick = tick;
    return { events: events, name: name, endTick: endTick, p: end };
  }

  midi.parse = function (input) {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input.buffer ? input.buffer : input, input.byteOffset || 0, input.byteLength);
    const warn = [];
    let p = -1;
    const lim = Math.min(u8.length - 14, 4096);
    for (let i = 0; i <= lim; i++) if (u8[i] === 0x4D && u8[i + 1] === 0x54 && u8[i + 2] === 0x68 && u8[i + 3] === 0x64) { p = i; break; }
    if (p < 0) throw new Error('not a standard MIDI file (no MThd header)');
    if (p > 0) warn.push('header found at offset ' + p + ' (RIFF/RMID wrapper or junk before it)');
    const hlen = u32(u8, p + 4);
    const format = u16(u8, p + 8), declared = u16(u8, p + 10), division = u16(u8, p + 12);
    p += 8 + Math.max(6, hlen);
    let ppq, smpte = false;
    if (division & 0x8000) {
      const fps = 256 - (division >> 8), tpf = division & 255;
      smpte = true;
      ppq = Math.max(1, fps * tpf) / 2;
      warn.push('SMPTE time division: tempo events are ignored');
    } else ppq = division || 480;
    if (format > 2) warn.push('unknown format ' + format);
    const tracks = [];
    while (p + 8 <= u8.length) {
      const id = fourcc(u8, p);
      let len = u32(u8, p + 4);
      const start = p + 8;
      if (start + len > u8.length) { if (id === 'MTrk') warn.push('track ' + tracks.length + ': length runs past the end of file'); len = u8.length - start; }
      if (id === 'MTrk') {
        const tr = parseTrack(u8, start, start + len, warn, tracks.length);
        tracks.push({ name: tr.name, events: tr.events, endTick: tr.endTick });
      }
      p = start + len;
    }
    if (!tracks.length) throw new Error('MIDI file has no tracks');
    if (declared !== tracks.length) warn.push('header declares ' + declared + ' tracks, found ' + tracks.length);
    return { format: format, ppq: ppq, smpte: smpte, tracks: tracks, warnings: warn, bytes: u8.length };
  };

  // Tempo map: converts ticks <-> seconds, honouring every tempo change in every track.
  midi.tempoMap = function (song) {
    const ppq = song.ppq;
    const ev = [];
    if (!song.smpte) {
      song.tracks.forEach(function (tr) {
        tr.events.forEach(function (e) {
          if (e.s === 0xFF && e.m === 0x51 && e.d.length >= 3) {
            const us = (e.d[0] << 16) | (e.d[1] << 8) | e.d[2];
            if (us > 0) ev.push([e.t, us]);
          }
        });
      });
    }
    ev.sort(function (a, b) { return a[0] - b[0]; });
    const seg = [{ tick: 0, sec: 0, us: 500000 }];
    for (let i = 0; i < ev.length; i++) {
      const last = seg[seg.length - 1];
      if (ev[i][0] === last.tick) { last.us = ev[i][1]; continue; }
      seg.push({ tick: ev[i][0], sec: last.sec + (ev[i][0] - last.tick) * last.us / 1e6 / ppq, us: ev[i][1] });
    }
    function find(tick) {
      let lo = 0, hi = seg.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (seg[m].tick <= tick) lo = m; else hi = m - 1; }
      return seg[lo];
    }
    function findSec(sec) {
      let lo = 0, hi = seg.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (seg[m].sec <= sec) lo = m; else hi = m - 1; }
      return seg[lo];
    }
    return {
      seg: seg,
      ppq: ppq,
      toSec: function (tick) { const s = find(tick); return s.sec + (tick - s.tick) * s.us / 1e6 / ppq; },
      toTick: function (sec) { const s = findSec(sec); return s.tick + (sec - s.sec) * 1e6 * ppq / s.us; },
      bpmAt: function (tick) { return 60e6 / find(tick).us; }
    };
  };
})(window.W = window.W || {});
