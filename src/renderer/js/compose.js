/* Composing from scratch (pure, no DOM): builds and edits the song object that W.midi.parse returns and W.midi.write saves.
   create(o) makes a new two-track project (conductor + piano); the note helpers add, find and remove notes in place;
   addTake merges a live recording. Times are MIDI ticks unless a name says "sec".
   Events keep the parser's shape: channel events {t, s, c, a, b} (for pitch bend `a` is the 14-bit value), meta events {t, s: 0xFF, m, d}. */
(function (W) {
  'use strict';
  const C = W.compose = {};
  const clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };

  // collection root (pitch class of the parent major scale) -> signed number of sharps
  const SF_OF_ROOT = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
  C.KEY_ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  C.METERS = ['4/4', '3/4', '2/4', '6/8', '5/4', '7/8', '9/8', '12/8', '2/2'];
  C.GRIDS = [{ name: '1/4', div: 1 }, { name: '1/8', div: 2 }, { name: '1/16', div: 4 }, { name: '1/32', div: 8 }];
  const DENOMS = [1, 2, 4, 8, 16, 32];
  const KEEP_CC = { 1: 1, 2: 1, 11: 1, 64: 1, 66: 1, 67: 1 };

  C.sfOf = function (pc, minor) {
    pc = ((pc % 12) + 12) % 12;
    if (minor) {
      if (pc === 3) return -6;
      pc = (pc + 3) % 12;
    }
    return SF_OF_ROOT[pc];
  };

  C.cleanTitle = function (s) {
    s = String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length > 60) s = s.slice(0, 60).trim();
    return s || 'Untitled';
  };
  // a title as a file name: no path characters, no Windows reserved names
  C.fileSafe = function (s) {
    s = String(s === undefined || s === null ? '' : s).replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
    if (s.length > 80) s = s.slice(0, 80).trim();
    if (!s) return 'untitled';
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s) ? '_' + s : s;
  };

  const utf8 = function (s) { return new TextEncoder().encode(s); };
  const meta = function (t, m, d) { return { t: t, s: 0xFF, m: m, d: d }; };
  const tempoData = function (bpm) {
    const us = Math.round(60e6 / clamp(bpm, 20, 400));
    return Uint8Array.of((us >> 16) & 255, (us >> 8) & 255, us & 255);
  };
  const sigData = function (num, den) { return Uint8Array.of(num, Math.round(Math.log2(den)), 24, 8); };

  // o: {title, bpm, num, den, sf, mi, ppq, bars}
  C.create = function (o) {
    o = o || {};
    const ppq = clamp(Math.round(o.ppq || 480), 24, 960);
    const num = clamp(Math.round(o.num || 4), 1, 32);
    const den = DENOMS.indexOf(o.den) >= 0 ? o.den : 4;
    const bars = clamp(Math.round(o.bars || 32), 1, 999);
    const title = C.cleanTitle(o.title);
    const sf = clamp(Math.round(o.sf || 0), -7, 7);
    const end = bars * Math.round(ppq * 4 * num / den);
    const cond = {
      name: title, endTick: end,
      events: [meta(0, 0x03, utf8(title)), meta(0, 0x58, sigData(num, den)), meta(0, 0x59, Uint8Array.of(sf & 255, o.mi ? 1 : 0)), meta(0, 0x51, tempoData(o.bpm || 120))]
    };
    const piano = { name: 'Piano', endTick: end, events: [meta(0, 0x03, utf8('Piano')), { t: 0, s: 0xC0, c: 0, a: 0, b: 0 }] };
    return { format: 1, ppq: ppq, smpte: false, tracks: [cond, piano], warnings: [] };
  };

  C.meter = function (song) {
    for (let i = 0; i < song.tracks.length; i++) {
      const ev = song.tracks[i].events;
      for (let k = 0; k < ev.length; k++) {
        if (ev[k].s === 0xFF && ev[k].m === 0x58 && ev[k].d.length >= 2) return { num: ev[k].d[0] || 4, den: 1 << Math.min(5, ev[k].d[1]) };
      }
    }
    return { num: 4, den: 4 };
  };
  C.barTicks = function (song) { const m = C.meter(song); return Math.max(1, Math.round(song.ppq * 4 * m.num / m.den)); };
  C.gridTicks = function (song, div) { return Math.max(1, Math.round(song.ppq / div)); };
  C.snap = function (t, grid) { return grid > 0 ? Math.round(t / grid) * grid : t; };

  C.lastTick = function (song) {
    let last = 0;
    song.tracks.forEach(function (tr) { tr.events.forEach(function (e) { if (e.s !== 0xFF || e.m !== 0x2F) last = Math.max(last, e.t); }); });
    return last;
  };

  C.setTitle = function (song, title) {
    title = C.cleanTitle(title);
    const tr = song.tracks[0];
    let done = false;
    tr.events.forEach(function (e) { if (e.s === 0xFF && e.m === 0x03 && !done) { e.d = utf8(title); done = true; } });
    if (!done) tr.events.unshift(meta(0, 0x03, utf8(title)));
    tr.name = title;
    return title;
  };
  C.setTempo = function (song, bpm) {
    const d = tempoData(bpm);
    for (let i = 0; i < song.tracks.length; i++) {
      const ev = song.tracks[i].events;
      for (let k = 0; k < ev.length; k++) if (ev[k].s === 0xFF && ev[k].m === 0x51 && ev[k].t === 0) { ev[k].d = d; return; }
    }
    song.tracks[0].events.unshift(meta(0, 0x51, d));
  };

  // ---- ordering: at one tick meta events come first, then controllers, then note-offs, then note-ons ----
  const rank = function (e) { return e.s === 0xFF ? 0 : (e.s === 0x80 ? 2 : (e.s === 0x90 ? 3 : 1)); };
  const cmp = function (a, b) { return a.t - b.t || rank(a) - rank(b); };
  C.sortTrack = function (tr) { tr.events.sort(cmp); return tr; };
  function insert(tr, e) {
    const ev = tr.events;
    let lo = 0, hi = ev.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cmp(ev[m], e) <= 0) lo = m + 1; else hi = m; }
    ev.splice(lo, 0, e);
    return e;
  }
  const usesChannel = function (tr, ch) { return tr.events.some(function (e) { return e.s !== 0xFF && e.s !== 0xF0 && e.c === ch; }); };

  // the track that holds a channel; make = start a new one when the channel is unused
  C.trackFor = function (song, ch, make) {
    for (let i = 0; i < song.tracks.length; i++) if (usesChannel(song.tracks[i], ch)) return song.tracks[i];
    if (!make) return null;
    const name = ch === 9 ? 'Drums' : 'Channel ' + (ch + 1);
    const tr = { name: name, events: [meta(0, 0x03, utf8(name))], endTick: song.tracks[0] ? song.tracks[0].endTick : 0 };
    song.tracks.push(tr);
    return tr;
  };

  // every note of the song as {track, ch, pitch, t0, t1, vel, on, off}; a note that is never released lasts to the end of its track
  C.notes = function (song) {
    const out = [];
    song.tracks.forEach(function (tr, ti) {
      const open = {};
      const first = out.length;
      tr.events.slice().sort(cmp).forEach(function (e) {
        const k = e.c * 128 + e.a;
        if (e.s === 0x90 && e.b > 0) {
          const n = { track: ti, ch: e.c, pitch: e.a, t0: e.t, t1: -1, vel: e.b, on: e, off: null };
          (open[k] = open[k] || []).push(n);
          out.push(n);
        } else if (e.s === 0x80 || (e.s === 0x90 && e.b === 0)) {
          const q = open[k];
          if (q && q.length) { const n = q.shift(); n.t1 = e.t; n.off = e; }
        }
      });
      for (let i = first; i < out.length; i++) if (out[i].t1 < 0) out[i].t1 = Math.max(tr.endTick || 0, out[i].t0 + 1);
    });
    return out;
  };

  // the note sounding at tick t on a pitch; ch < 0 (or undefined) looks on every channel. The last match wins, it is drawn on top.
  C.noteAt = function (song, t, pitch, ch) {
    const all = C.notes(song);
    for (let i = all.length - 1; i >= 0; i--) {
      const n = all[i];
      if (n.pitch === pitch && (ch === undefined || ch < 0 || n.ch === ch) && n.t0 <= t && t < n.t1) return n;
    }
    return null;
  };

  C.removeNote = function (song, n) {
    const tr = song.tracks[n.track];
    [n.on, n.off].forEach(function (e) {
      if (!e) return;
      const i = tr.events.indexOf(e);
      if (i >= 0) tr.events.splice(i, 1);
    });
  };

  // o: {t, dur, pitch, vel, ch}. A note of the same pitch that is already sounding is cut short at the new start, and a note
  // that starts inside the new one shortens it, so the file never holds two overlapping notes of one pitch.
  C.addNote = function (song, o) {
    const ch = clamp(Math.round(o.ch || 0), 0, 15), pitch = clamp(Math.round(o.pitch), 0, 127);
    const vel = clamp(Math.round(o.vel === undefined ? 96 : o.vel), 1, 127);
    const t0 = Math.max(0, Math.round(o.t));
    let t1 = t0 + Math.max(1, Math.round(o.dur || song.ppq / 4));
    C.notes(song).forEach(function (n) {
      if (n.ch !== ch || n.pitch !== pitch || n.t1 <= t0 || n.t0 >= t1) return;
      if (n.t0 >= t0) { if (n.t0 === t0) C.removeNote(song, n); else t1 = n.t0; }
      else if (n.off) {
        const tr = song.tracks[n.track];
        tr.events.splice(tr.events.indexOf(n.off), 1);
        n.off.t = t0;
        insert(tr, n.off);
      }
    });
    const tr = C.trackFor(song, ch, true);
    const on = insert(tr, { t: t0, s: 0x90, c: ch, a: pitch, b: vel });
    const off = insert(tr, { t: t1, s: 0x80, c: ch, a: pitch, b: 0 });
    if ((tr.endTick || 0) < t1) tr.endTick = t1;
    return { track: song.tracks.indexOf(tr), ch: ch, pitch: pitch, t0: t0, t1: t1, vel: vel, on: on, off: off };
  };

  // pencil click: a note under the tick is removed, otherwise one is added. Returns {added} or {removed}
  C.toggleNote = function (song, t, pitch, o) {
    o = o || {};
    const hit = C.noteAt(song, t, pitch, -1);
    if (hit) { C.removeNote(song, hit); return { removed: hit }; }
    return { added: C.addNote(song, { t: o.snap ? C.snap(t, o.snap) : t, dur: o.dur, pitch: pitch, vel: o.vel, ch: o.ch }) };
  };

  C.setProgram = function (song, ch, prog) {
    prog = clamp(Math.round(prog), 0, 127);
    let found = false;
    song.tracks.forEach(function (tr) { tr.events.forEach(function (e) { if (e.s === 0xC0 && e.c === ch && e.t === 0) { e.a = prog; found = true; } }); });
    if (!found) insert(C.trackFor(song, ch, true), { t: 0, s: 0xC0, c: ch, a: prog, b: 0 });
    return prog;
  };
  C.programOf = function (song, ch) {
    let p = -1;
    song.tracks.forEach(function (tr) { tr.events.forEach(function (e) { if (e.s === 0xC0 && e.c === ch && p < 0) p = e.a; }); });
    return p;
  };

  // The instrument a channel starts with is a program change at tick 0, behind a bank select (CC 0, CC 32) when the bank is not 0.
  // Gives the channel that one instrument for the whole song: its earlier program and bank changes are replaced.
  C.setInstrument = function (song, ch, o) {
    ch = clamp(Math.round(ch), 0, 15);
    const prog = clamp(Math.round(o.prog), 0, 127), bank = clamp(Math.round(o.bank || 0), 0, 127), lsb = clamp(Math.round(o.lsb || 0), 0, 127);
    // the track comes first: a track that holds nothing but the old program change would not be found afterwards
    const home = C.trackFor(song, ch, true);
    song.tracks.forEach(function (tr) {
      const ev = tr.events;
      for (let i = ev.length - 1; i >= 0; i--) {
        const e = ev[i];
        if (e.c === ch && (e.s === 0xC0 || (e.s === 0xB0 && (e.a === 0 || e.a === 32)))) ev.splice(i, 1);
      }
    });
    if (bank) insert(home, { t: 0, s: 0xB0, c: ch, a: 0, b: bank });
    if (lsb) insert(home, { t: 0, s: 0xB0, c: ch, a: 32, b: lsb });
    insert(home, { t: 0, s: 0xC0, c: ch, a: prog, b: 0 });
    return { prog: prog, bank: bank, lsb: lsb };
  };

  // What every channel starts with according to the song: 16 entries, {prog, bank, lsb} or null where nothing asks for a program.
  // The earliest program change of a channel wins, with the bank select that came before it in its own track.
  C.instruments = function (song) {
    const out = [];
    for (let c = 0; c < 16; c++) out.push(null);
    song.tracks.forEach(function (tr) {
      const bank = [], lsb = [], seen = [];
      for (let c = 0; c < 16; c++) { bank.push(0); lsb.push(0); seen.push(false); }
      tr.events.forEach(function (e) {
        if (e.c === undefined || e.c < 0 || e.c > 15) return;
        if (e.s === 0xB0) {
          if (e.a === 0) bank[e.c] = e.b;
          else if (e.a === 32) lsb[e.c] = e.b;
        } else if (e.s === 0xC0 && !seen[e.c]) {
          seen[e.c] = true;
          if (!out[e.c] || e.t < out[e.c].t) out[e.c] = { prog: e.a, bank: bank[e.c], lsb: lsb[e.c], t: e.t };
        }
      });
    });
    return out.map(function (o) { return o ? { prog: o.prog, bank: o.bank, lsb: o.lsb } : null; });
  };
  C.instrumentOf = function (song, ch) { return C.instruments(song)[ch & 15]; };

  // live events stamped in seconds of song time [{sec, s, c, a, b}] -> notes and a few controllers merged into the song.
  //   o.ch      record everything to this channel (default: each event keeps its own)
  //   o.grid    snap note starts to this many ticks (0 = leave as played); a note keeps its length
  //   o.endSec  releases notes that are still held at the end of the take
  //   o.minDur  shortest note in ticks
  // Returns {notes, t0, t1} (t1 is the last tick written) or null when nothing was played.
  C.addTake = function (song, evs, o) {
    o = o || {};
    const tm = W.midi.tempoMap(song), grid = o.grid > 0 ? o.grid : 0, minDur = Math.max(1, o.minDur || 1);
    const tk = function (sec) { return Math.max(0, Math.round(tm.toTick(sec))); };
    const open = {}, notes = [], other = [];
    const sorted = evs.slice().sort(function (a, b) { return a.sec - b.sec; });
    const chOf = function (e) { return o.ch === undefined || o.ch < 0 ? e.c : clamp(o.ch, 0, 15); };
    sorted.forEach(function (e) {
      const ch = chOf(e), t = tk(e.sec), k = ch * 128 + e.a;
      if (e.s === 0x90 && e.b > 0) {
        const n = { ch: ch, pitch: e.a, t0: t, t1: -1, vel: e.b };
        (open[k] = open[k] || []).push(n);
        notes.push(n);
      } else if (e.s === 0x80 || (e.s === 0x90 && e.b === 0)) {
        const q = open[k];
        if (q && q.length) q.shift().t1 = Math.max(t, 0);
      } else if (e.s === 0xB0 && KEEP_CC[e.a]) other.push({ t: t, s: 0xB0, c: ch, a: e.a, b: e.b });
      else if (e.s === 0xE0 || e.s === 0xD0) other.push({ t: t, s: e.s, c: ch, a: e.a, b: e.b || 0 });
    });
    const endT = o.endSec !== undefined ? tk(o.endSec) : (sorted.length ? tk(sorted[sorted.length - 1].sec) : 0);
    if (!notes.length && !other.length) return null;
    let t0 = Infinity, t1 = 0;
    notes.forEach(function (n) {
      const held = n.t1 < 0;
      const start = grid ? Math.round(n.t0 / grid) * grid : n.t0;
      // a released note keeps its length when its start moves; a held one ends where the take ends
      const end = held ? Math.max(endT, start + minDur) : start + Math.max(minDur, n.t1 - n.t0);
      const tr = C.trackFor(song, n.ch, true);
      insert(tr, { t: start, s: 0x90, c: n.ch, a: n.pitch, b: clamp(n.vel, 1, 127) });
      insert(tr, { t: end, s: 0x80, c: n.ch, a: n.pitch, b: 0 });
      t0 = Math.min(t0, start);
      t1 = Math.max(t1, end);
      if ((tr.endTick || 0) < end) tr.endTick = end;
    });
    other.forEach(function (e) {
      const tr = C.trackFor(song, e.c, true);
      insert(tr, e);
      t0 = Math.min(t0, e.t);
      t1 = Math.max(t1, e.t);
    });
    return { notes: notes.length, t0: t0 === Infinity ? 0 : t0, t1: t1 };
  };

  // ---- undo: whole-song snapshots (events are small objects; the byte arrays inside meta events are never edited in place) ----
  const copyTracks = function (tracks) {
    return tracks.map(function (tr) { return { name: tr.name, endTick: tr.endTick, events: tr.events.map(function (e) { return Object.assign({}, e); }) }; });
  };
  C.snapshot = function (song) { return copyTracks(song.tracks); };
  C.restore = function (song, snap) { song.tracks = copyTracks(snap); return song; };
})(window.W = window.W || {});
