/* The parts of playback that need no audio hardware, so that Node can test them: which events go to which engine and when, and what a jump to the
   middle of a song must send first so that every channel has the right instrument, volume, pan, bend and pedal ("chasing").
   W.audio (audio.js) is the Web Audio side that uses these.
   ev is the flattened stream of the analyzer: {n, t (seconds, sorted), st, ch, a, b, lay (layer of a note, else -1), sysex[]}. */
(function (W) {
  'use strict';
  // controllers whose order matters (bank select, RPN / NRPN with data entry): all of them are replayed, not only the last value
  const ORDERED = { 0: 1, 32: 1, 6: 1, 38: 1, 96: 1, 97: 1, 98: 1, 99: 1, 100: 1, 101: 1 };
  const MAX_ORDERED = 256, MAX_SYSEX = 400;
  const core = W.audioCore = {};

  // The two sound engines (audio worklets that speak one message protocol) and the limiter after them, shared by the player (audio.js) and by the
  // offline renderer (offline.js) so that an export is made by the same signal path as the sound that was heard.
  // `level` is the makeup gain that brings an engine to the loudness of the album masters, -17 LUFS integrated at 100% volume. Measured by rendering the
  // twelve album files through each engine and the limiter at level 1 (W.loudness, BS.1770-4): the SoundFont engine had a median of -20.6 LUFS (-26.2 to
  // -17.9), the synth -17.0 (-20.5 to -15.1). See docs/AUDIO.md.
  core.ENGINES = {
    sf: { id: 'sf', label: 'SoundFont', module: 'audio/sf-worklet.js', proc: 'watw-sf', font: true, level: 1.52 },
    watw: { id: 'watw', label: 'WATW synth', module: 'audio/synth-worklet.mjs', proc: 'watw-synth', font: false, level: 1 }
  };
  core.LIMITER = { threshold: -2, knee: 3, ratio: 20, attack: 0.002, release: 0.1 };
  core.limiter = function (ctx) {
    const n = ctx.createDynamicsCompressor();
    for (const k in core.LIMITER) n[k].value = core.LIMITER[k];
    return n;
  };
  core.FONT_URL = 'soundfonts/GeneralUser-GS.sf2';
  core.fetchFont = function () {
    return fetch(core.FONT_URL).then(function (r) {
      if (!r.ok) throw new Error('the SoundFont file ' + core.FONT_URL + ' is missing (HTTP ' + r.status + '); run: npm run fetch:soundfont');
      return r.arrayBuffer();
    });
  };

  core.lowerBound = function (t, n, x) {
    let lo = 0, hi = n;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (t[m] < x) lo = m + 1; else hi = m;
    }
    return lo;
  };

  // The state of the channels at song time `pos`: [{st, ch, a, b}] in time order, and the system exclusive messages before it.
  // Only the last program change, bend, pressure and plain controller of each channel is kept.
  core.chase = function (ev, pos, pinned) {
    const end = core.lowerBound(ev.t, ev.n, pos), seen = Object.create(null), ctl = [], ordered = [], sysex = [];
    for (let i = end - 1; i >= 0; i--) {
      const st = ev.st[i];
      if (st === 0xF0) { sysex.push(ev.sysex[ev.a[i]]); continue; }
      if (st === 0x90 || st === 0x80 || st === 0xA0) continue;
      const ch = ev.ch[i], a = ev.a[i];
      if (pinned && pinned(ch) && (st === 0xC0 || (st === 0xB0 && (a === 0 || a === 32)))) continue;
      let key;
      if (st === 0xB0) {
        if (ORDERED[a]) { if (ordered.length < MAX_ORDERED) ordered.push({ i: i, st: st, ch: ch, a: a, b: ev.b[i] }); continue; }
        key = ch * 1024 + a;
      } else key = ch * 1024 + 256 + (st >> 4);
      if (seen[key]) continue;
      seen[key] = 1;
      ctl.push({ i: i, st: st, ch: ch, a: a, b: ev.b[i] });
    }
    const all = ctl.concat(ordered).sort(function (x, y) { return x.i - y.i; });
    sysex.reverse();
    return { ctl: all, sysex: sysex.slice(0, MAX_SYSEX) };
  };

  /* Moves the events from index i whose time is before tEnd into out, and returns the index to continue from.
     out[engine] collects [when, status, channel, a, b]; out.sysex collects {when, data}.
     c = {route(ch) -> engine id ('' = none), audible(layer) -> bool, pinned(ch) -> bool, when(songSeconds) -> context seconds,
          note?(status, ch, key, layer, engine, when) called for every note event that is sent}.
     The notes of a layer that is not audible are dropped, both their starts and their ends: whatever sounded when the layer was muted has been
     silenced by then (see W.audio.audibleChanged), and a stray end must not cut the same key of another layer. */
  core.pull = function (ev, i, tEnd, c, out) {
    const n = ev.n;
    for (; i < n && ev.t[i] < tEnd; i++) {
      const st = ev.st[i], when = c.when(ev.t[i]);
      if (st === 0xF0) { out.sysex.push({ when: when, data: ev.sysex[ev.a[i]] }); continue; }
      const ch = ev.ch[i], a = ev.a[i], isNote = st === 0x90 || st === 0x80;
      if (isNote && ev.lay[i] >= 0 && !c.audible(ev.lay[i])) continue;
      if (c.pinned(ch) && (st === 0xC0 || (st === 0xB0 && (a === 0 || a === 32)))) continue;
      const eng = c.route(ch);
      if (!eng) continue;
      (out[eng] || (out[eng] = [])).push([when, st, ch, a, ev.b[i]]);
      if (isNote && c.note) c.note(st, ch, a, ev.lay[i], eng, when);
    }
    return i;
  };

  // beat times of the model: [{t, accent}] for the beats from index k that fall before `to`; the first beat of a bar is accented
  core.beats = function (M, k, to, out) {
    const bt = M.beats, bo = M.info.barOfBeat, n = M.nb;
    for (; k < n && bt[k] < to; k++) out.push({ t: bt[k], accent: k === 0 || bo[k] !== bo[k - 1] });
    return k;
  };
})(typeof window !== 'undefined' ? (window.W = window.W || {}) : (global.W = global.W || {}));
