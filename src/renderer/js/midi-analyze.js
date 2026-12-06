/* MIDI analyzer: turns a parsed song into everything the visualizers and the player need.
   W.midi.analyze(song, opts) -> info
     info.layers      one per (track, channel): instrument scan result and typed note arrays (t, du in seconds; p, v; gb = beat position)
     info.beats/bars  beat grid in seconds with meter changes (bars[k] = {beat, tick, t0, t1, n, num, den, q})
     info.key         {tonic, mode, name, sf, flats, names[12], scale[], src}
     info.chords      [t0, t1, name, root, pcs, bass, token] (root -1 = no chord)
     info.sections    [{i, label, short, b0, bars, dyn, prog, layers}] from markers or novelty segmentation
     info.ev          flattened channel events for playback (typed arrays, sorted)
   Instruments come from program changes; channels without any are guessed from names and register (layer.guess).
   opts.minEnd (ticks) makes the timeline at least that long, so an empty new project still has bars to draw. */
(function (W) {
  'use strict';
  const midi = W.midi = W.midi || {};

  const MAX_BEATS = 60000;
  // markers that announce sound-design cues rather than song sections
  const CUE_RE = /^(AMBIENCE|CUE|SFX)\b/i;
  const MIN_DUR = 0.01;
  const clamp = function (x, a, b) { return x < a ? a : (x > b ? b : x); };
  const log2 = Math.log2;

  // Beat unit: quarters per beat and beats per bar. Compound meters (6/8, 9/8, 12/8) count dotted beats.
  function beatUnit(nn, dd) {
    const den = 1 << dd;
    if (den >= 8 && nn >= 6 && nn % 3 === 0) return { u: 12 / den, bpb: nn / 3 };
    if (den <= 4) return { u: 1, bpb: nn * 4 / den };
    return { u: 4 / den, bpb: nn };
  }

  function buildGrid(song, endTick) {
    const ppq = song.ppq, ms = [];
    const all = [];
    if (!song.smpte) {
      song.tracks.forEach(function (tr) {
        tr.events.forEach(function (e) {
          if (e.s === 0xFF && e.m === 0x58 && e.d.length >= 2 && e.d[0] > 0) all.push({ tick: e.t, nn: e.d[0], dd: Math.min(e.d[1], 6) });
        });
      });
    }
    all.sort(function (a, b) { return a.tick - b.tick; });
    all.forEach(function (m) { if (ms.length && ms[ms.length - 1].tick === m.tick) ms[ms.length - 1] = m; else ms.push(m); });
    if (!ms.length || ms[0].tick > 0) ms.unshift({ tick: 0, nn: 4, dd: 2 });
    const beatTick = [], bars = [];
    let tick = 0, mi = 0;
    while (tick < endTick && beatTick.length < MAX_BEATS) {
      while (mi + 1 < ms.length && ms[mi + 1].tick <= tick + 1e-6) mi++;
      const m = ms[mi], g = beatUnit(m.nn, m.dd), bl = g.u * ppq;
      let nb = g.bpb, end = tick + nb * bl;
      const next = mi + 1 < ms.length ? ms[mi + 1].tick : Infinity;
      if (next < end - 1e-6) { nb = Math.max(1, Math.ceil((next - tick) / bl - 1e-6)); end = next; }
      bars.push({ beat: beatTick.length, tick: tick, n: nb, num: m.nn, den: 1 << m.dd, q: (end - tick) / ppq });
      for (let k = 0; k < nb; k++) beatTick.push(tick + k * bl);
      tick = end;
    }
    beatTick.push(tick);
    return { beatTick: beatTick, bars: bars, meters: ms };
  }

  function locator(beatTick) {
    const n = beatTick.length - 1;
    return function (tick) {
      if (tick <= 0) return 0;
      if (tick >= beatTick[n]) return n + (tick - beatTick[n]) / Math.max(1, beatTick[n] - beatTick[n - 1]);
      let lo = 0, hi = n;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (beatTick[m] <= tick) lo = m; else hi = m - 1; }
      return lo + (tick - beatTick[lo]) / (beatTick[lo + 1] - beatTick[lo]);
    };
  }

  function uniqueId(base, used) {
    let id = base.slice(0, 8), n = 1;
    while (used[id]) { n++; const suf = String(n); id = base.slice(0, 8 - suf.length) + suf; }
    used[id] = 1;
    return id;
  }

  function hexOf(bytes, max) {
    const out = [];
    for (let i = 0; i < bytes.length && i < max; i++) out.push((bytes[i] < 16 ? '0' : '') + bytes[i].toString(16).toUpperCase());
    return out.join(' ') + (bytes.length > max ? ' ..' : '');
  }

  // The lead is the layer that most often holds the highest sounding note, keeps doing so across the whole piece
  // (a sparkle that appears twice does not count) and is not a bass line. Fallback: the busiest pitched layer.
  function pickLead(layers, nbars, bAct) {
    const nl = layers.length, ord = [];
    layers.forEach(function (L, li) { if (!L.drum) for (let k = 0; k < L.n; k++) ord.push([L.t[k], li, k]); });
    if (!ord.length) return 0;
    ord.sort(function (a, b) { return a[0] - b[0]; });
    const top = new Float64Array(nl);
    let act = [];
    for (let q = 0; q < ord.length;) {
      const t = ord[q][0];
      let r = q;
      while (r < ord.length && ord[r][0] - t < 0.025) r++;
      act = act.filter(function (a) { return a[0] > t; });
      let hi = -1;
      act.forEach(function (a) { if (a[1] > hi) hi = a[1]; });
      for (let i = q; i < r; i++) { const L = layers[ord[i][1]], p = L.p[ord[i][2]]; if (p > hi) hi = p; }
      for (let i = q; i < r; i++) {
        const L = layers[ord[i][1]], k = ord[i][2];
        if (L.p[k] === hi) top[ord[i][1]]++;
        act.push([L.t[k] + L.du[k], L.p[k]]);
      }
      q = r;
    }
    let best = -1, bestScore = -1;
    layers.forEach(function (L, li) {
      if (L.drum || L.n < 4) return;
      let bars = 0;
      for (let b = 0; b < nbars; b++) if (bAct[b * nl + li]) bars++;
      const reg = clamp((L.avgPitch - 42) / 14, 0, 1);
      const s = (top[li] / L.n) * (0.35 + 0.65 * bars / Math.max(1, nbars)) * Math.sqrt(L.n) * (0.05 + 0.95 * reg);
      if (s > bestScore) { bestScore = s; best = li; }
    });
    if (best < 0) layers.forEach(function (L, li) { if (!L.drum && L.n && (best < 0 || L.n > layers[best].n)) best = li; });
    return best < 0 ? 0 : best;
  }

  const META_NAME = { 0x01: 'text', 0x02: 'copyright', 0x03: 'track name', 0x04: 'instrument', 0x05: 'lyric', 0x06: 'marker', 0x07: 'cue point', 0x08: 'program name', 0x09: 'device name' };

  midi.analyze = function (song, opts) {
    opts = opts || {};
    const gm = W.gm, th = W.theory;
    const ppq = song.ppq, tm = midi.tempoMap(song), warnings = song.warnings.slice();

    // ---- 1. channel events of all tracks in time order (program changes before notes, note offs before note ons) ----
    const evs = [];
    song.tracks.forEach(function (tr, ti) {
      tr.events.forEach(function (e) {
        if (e.s !== 0xFF) evs.push({ e: e, ti: ti, k: e.s === 0x90 ? 3 : (e.s === 0x80 ? 2 : 1) });
      });
    });
    evs.sort(function (a, b) { return (a.e.t - b.e.t) || (a.k - b.k); });

    // ---- 2. one pass: channel state, note pairing, layers ----
    const prog = new Int16Array(16).fill(-1), bankM = new Uint8Array(16), cc7 = new Uint8Array(16).fill(100), cc10 = new Uint8Array(16).fill(64);
    const rhythm = new Uint8Array(16); rhythm[9] = 1;
    const recs = new Map(), open = new Map(), openCh = [];
    for (let c = 0; c < 16; c++) openCh.push(new Set());
    const chansIn = song.tracks.map(function () { return new Set(); });

    function closeChannel(ch, tick) {
      openCh[ch].forEach(function (key) {
        const q = open.get(key);
        if (q) { q.forEach(function (r) { r[0].off[r[1]] = tick; }); q.length = 0; }
      });
      openCh[ch].clear();
    }

    evs.forEach(function (r) {
      const e = r.e, ch = e.c;
      if (e.s === 0x90) {
        const key = r.ti * 16 + ch;
        let L = recs.get(key);
        if (!L) {
          L = { ti: r.ti, ch: ch, on: [], off: [], p: [], v: [], pg: [], dr: 0, cc7: cc7[ch], cc10: cc10[ch] };
          recs.set(key, L);
          chansIn[r.ti].add(ch);
        }
        const idx = L.on.length;
        L.on.push(e.t); L.off.push(-1); L.p.push(e.a); L.v.push(e.b); L.pg.push(prog[ch]);
        if (rhythm[ch] || bankM[ch] === 120 || bankM[ch] === 127) L.dr++;
        const ok = r.ti * 2048 + ch * 128 + e.a;
        let q = open.get(ok);
        if (!q) { q = []; open.set(ok, q); }
        q.push([L, idx]);
        openCh[ch].add(ok);
      } else if (e.s === 0x80) {
        const q = open.get(r.ti * 2048 + ch * 128 + e.a);
        if (q && q.length) { const x = q.shift(); x[0].off[x[1]] = e.t; }
      } else if (e.s === 0xB0) {
        if (e.a === 0) bankM[ch] = e.b;
        else if (e.a === 7) cc7[ch] = e.b;
        else if (e.a === 10) cc10[ch] = e.b;
        else if (e.a === 120 || e.a === 123) closeChannel(ch, e.t);
      } else if (e.s === 0xC0) {
        prog[ch] = e.a;
      } else if (e.s === 0xF0 && e.f !== 0xF7) {
        const d = e.d;
        if (d.length >= 9 && d[0] === 0x41 && d[2] === 0x42 && d[3] === 0x12 && d[4] === 0x40 && (d[5] & 0xF0) === 0x10 && d[6] === 0x15) {
          const x = d[5] & 15;
          rhythm[x === 0 ? 9 : (x < 10 ? x - 1 : x)] = d[7] ? 1 : 0;
        } else if ((d.length >= 9 && d[0] === 0x41 && d[2] === 0x42 && d[3] === 0x12 && d[4] === 0x40 && d[5] === 0 && d[6] === 0x7F) ||
                   (d.length >= 4 && d[0] === 0x7E && d[2] === 0x09 && d[3] === 1)) {
          rhythm.fill(0); rhythm[9] = 1;
        }
      }
    });
    recs.forEach(function (L) {
      for (let k = 0; k < L.on.length; k++) {
        if (L.off[k] < 0) L.off[k] = Math.max(song.tracks[L.ti].endTick || 0, L.on[k] + ppq / 8);
      }
    });

    // ---- 3. text, markers, key signatures, track names ----
    const text = { title: '', copyright: '', markers: [], cues: [], lyrics: [], texts: [], instruments: [] };
    const trackName = song.tracks.map(function (tr) { return tr.name || ''; });
    const instName = song.tracks.map(function () { return ''; });
    const sigs = [];
    const metaEv = [];
    song.tracks.forEach(function (tr, ti) {
      tr.events.forEach(function (e) {
        if (e.s !== 0xFF) return;
        const m = e.m;
        if (m >= 1 && m <= 9) {
          const s = midi.decodeText(e.d);
          if (m === 4 && !instName[ti]) instName[ti] = s;
          if (m === 2 && !text.copyright) text.copyright = s;
          if (m === 6 && !CUE_RE.test(s)) text.markers.push({ tick: e.t, text: s });
          else if (m === 6 || m === 7) text.cues.push({ tick: e.t, text: s });
          else if (m === 5) text.lyrics.push({ tick: e.t, text: s });
          else if (m === 1 && s) text.texts.push({ tick: e.t, text: s });
          if (m === 3 && ti === 0 && !text.title && s) text.title = s;
          if (m === 1 && ti === 0 && e.t === 0 && !text.title && s) text.title = s;
        } else if (m === 0x59 && e.d.length >= 2) {
          sigs.push({ tick: e.t, sf: e.d[0] > 127 ? e.d[0] - 256 : e.d[0], mi: e.d[1] ? 1 : 0 });
        }
        if (metaEv.length < 4000 && m !== 0x2F) metaEv.push({ tick: e.t, m: m, d: e.d, ti: ti });
      });
    });
    sigs.sort(function (a, b) { return a.tick - b.tick; });

    // ---- 4. layers: scan instruments, order, grid ----
    const list = [];
    recs.forEach(function (L) { list.push(L); });
    let endTick = 0;
    list.forEach(function (L) { for (let k = 0; k < L.off.length; k++) if (L.off[k] > endTick) endTick = L.off[k]; });
    if (!list.length) {
      warnings.push('this file contains no notes');
      evs.forEach(function (r) { if (r.e.t > endTick) endTick = r.e.t; });
      list.push({ ti: 0, ch: 0, on: [], off: [], p: [], v: [], pg: [], dr: 0, cc7: 100, cc10: 64, empty: true });
    }
    endTick = Math.max(endTick, ppq * 2, opts.minEnd || 0); // minEnd (ticks) gives a new project room on the timeline

    list.forEach(function (L) {
      const n = L.on.length;
      L.drum = n > 0 && L.dr > n / 2;
      let sum = 0, mono = 0, prevEnd = -1;
      for (let k = 0; k < n; k++) {
        sum += L.p[k];
        if (L.on[k] >= prevEnd) mono++;
        prevEnd = L.off[k];
      }
      L.avg = n ? sum / n : 60;
      L.mono = n > 1 ? (mono - 1) / (n - 1) : 1;
      const tally = new Map();
      let explicit = 0;
      for (let k = 0; k < n; k++) {
        if (L.pg[k] >= 0) { explicit++; tally.set(L.pg[k], (tally.get(L.pg[k]) || 0) + 1); }
      }
      L.programs = Array.from(tally.entries()).sort(function (a, b) { return b[1] - a[1]; });
      const top = L.programs.length ? L.programs[0][0] : 0;
      if (L.drum) {
        L.gm = top; L.src = 'drums'; L.guess = false;
        L.reason = L.ch === 9 ? 'channel 10 is percussion' : 'drum bank / GS rhythm part';
      } else if (n && explicit >= n / 2) {
        L.gm = top; L.src = 'program'; L.guess = false; L.reason = 'program change ' + top;
      } else {
        L.gm = 0; L.src = 'default'; L.guess = false; L.reason = 'no program change (General MIDI default)';
        const lone = chansIn[L.ti].size === 1;
        const cands = lone ? [['instrument name', instName[L.ti]], song.format === 0 ? null : ['track name', trackName[L.ti]]] : [];
        for (let i = 0; i < cands.length; i++) {
          if (!cands[i] || !cands[i][1]) continue;
          const g = gm.guess(cands[i][1]);
          if (g >= 0) { L.gm = g; L.src = 'name'; L.guess = true; L.reason = cands[i][0] + ' "' + cands[i][1] + '"'; break; }
        }
        if (L.src === 'default' && n > 3 && L.avg < 52 && L.mono > 0.75) {
          L.gm = 33; L.src = 'register'; L.guess = true; L.reason = 'low monophonic line (bass)';
        }
      }
    });
    list.sort(function (a, b) { return ((a.drum ? 1 : 0) - (b.drum ? 1 : 0)) || (a.ti - b.ti) || (a.ch - b.ch); });
    const nl = list.length;
    const layIndex = new Map();
    list.forEach(function (L, i) { layIndex.set(L.ti * 16 + L.ch, i); });

    const grid = buildGrid(song, endTick);
    const beatTick = grid.beatTick, bars = grid.bars, nbars = bars.length, nbt = beatTick.length - 1;
    const beatSec = new Float64Array(nbt + 1);
    for (let i = 0; i <= nbt; i++) beatSec[i] = tm.toSec(beatTick[i]);
    const locate = locator(beatTick);
    bars.forEach(function (b, i) { b.t0 = beatSec[b.beat]; b.t1 = beatSec[i + 1 < nbars ? bars[i + 1].beat : nbt]; });
    const barOfBeat = new Int32Array(nbt + 1);
    for (let b = 0; b < nbars; b++) {
      const e1 = b + 1 < nbars ? bars[b + 1].beat : nbt;
      for (let i = bars[b].beat; i < e1; i++) barOfBeat[i] = b;
    }
    barOfBeat[nbt] = nbars - 1;

    // ---- 5. note arrays in seconds, plus the per-beat / per-bar material for the theory modules ----
    const chroma = new Float32Array(nbt * 12), bassMin = new Uint8Array(nbt).fill(255), hist = new Float64Array(12);
    const bOn = new Float32Array(nbars), bDr = new Float32Array(nbars), bVel = new Float32Array(nbars), bAll = new Float32Array(nbars), bPitch = new Float32Array(nbars);
    const bAct = new Uint16Array(nbars * nl);
    const used = {};
    let notesTotal = 0;
    const layers = list.map(function (L, li) {
      const n = L.on.length;
      const t = new Float64Array(n), p = new Uint8Array(n), du = new Float32Array(n), v = new Uint8Array(n), gb = new Float32Array(n);
      let lo = 127, hi = 0, vs = 0;
      for (let k = 0; k < n; k++) {
        t[k] = tm.toSec(L.on[k]);
        du[k] = Math.max(MIN_DUR, tm.toSec(L.off[k]) - t[k]);
        p[k] = L.p[k]; v[k] = L.v[k];
        const sb = locate(L.on[k]);
        gb[k] = sb;
        if (p[k] < lo) lo = p[k];
        if (p[k] > hi) hi = p[k];
        vs += v[k];
        const bar = barOfBeat[Math.min(nbt - 1, Math.floor(sb))];
        if (bAct[bar * nl + li] < 65535) bAct[bar * nl + li]++;
        bAll[bar]++; bVel[bar] += v[k];
        if (L.drum) { bDr[bar]++; continue; }
        bOn[bar]++; bPitch[bar] += p[k];
        const len = Math.max(locate(L.off[k]) - sb, 0.05), vw = 0.4 + 0.6 * v[k] / 127, pc = p[k] % 12;
        hist[pc] += Math.pow(Math.min(len, 2), 0.7) * vw;
        const i0 = Math.min(nbt - 1, Math.floor(sb)), i1 = Math.min(nbt - 1, Math.max(i0, Math.ceil(sb + len) - 1));
        for (let i = i0; i <= i1; i++) {
          const ov = Math.min(sb + len, i + 1) - Math.max(sb, i);
          if (ov <= 0) continue;
          chroma[i * 12 + pc] += ov * vw;
          if (ov >= 0.35 && p[k] < bassMin[i]) bassMin[i] = p[k];
        }
      }
      notesTotal += n;
      const drum = L.drum;
      const kit = gm.kitName(L.gm);
      const base = drum ? 'drums' : gm.ids[L.gm & 127];
      const gain = 20 * Math.log10(Math.max(1, L.cc7) / 100);
      return {
        i: li, id: uniqueId(base, used), ti: L.ti, ch: L.ch, drum: drum, drums: drum, voice: drum ? 'drums' : gm.voiceOf(L.gm),
        gm: L.gm, gmName: drum ? kit : gm.name(L.gm), inst: drum ? kit : gm.name(L.gm), family: drum ? 'Percussion' : gm.family(L.gm),
        src: L.src, guess: L.guess, reason: L.reason, programs: L.programs, trackName: trackName[L.ti], instName: instName[L.ti],
        gain: gain, pan: clamp((L.cc10 - 64) / 63, -1, 1), n: n, t: t, p: p, du: du, v: v, gb: gb, lo: n ? lo : 0, hi: hi,
        avgPitch: L.avg, avgVel: n ? vs / n : 0, mono: L.mono, empty: !!L.empty
      };
    });

    // ---- 6. key ----
    let key = null;
    const kx = { bass: new Float64Array(12), bassSum: 0, last: -1 };
    for (let i = 0; i < nbt; i++) if (bassMin[i] < 255) { kx.bass[bassMin[i] % 12]++; kx.bassSum++; kx.last = bassMin[i] % 12; }
    const est = th.estimateKey(hist, kx);
    const metaSig = sigs.filter(function (s) { return s.sf !== 0 || s.mi !== 0; })[0] || null;
    if (metaSig) {
      const mk = th.keyFromSig(metaSig.sf, metaSig.mi);
      if (mk && (!est || th.fit(hist, est.root) - th.fit(hist, mk.root) < 0.08)) {
        key = mk;
        // a key signature fixes the seven notes, not the tonic: let the music pick the mode on those notes
        const own = th.keyScore(hist, kx, mk.root, mk.modeIdx).s;
        let bm = -1, bs = -1, bk = null;
        for (let mi = 0; mi < th.MODE_SET.length; mi++) {
          const m = th.MODE_SET[mi];
          if (m === mk.modeIdx) continue;
          const k = th.keyScore(hist, kx, mk.root, m);
          // the relative major / minor pair is ambiguous by nature, so the declared one needs a clear contradiction to lose
          if (k.s > own + ((m === 0 || m === 5) ? 0.12 : 0.04) && k.s > bs) { bs = k.s; bm = m; bk = k; }
        }
        if (bm >= 0) key = th.makeKey(mk.root, bk.tonic, bm, Math.max(0, Math.min(1, bk.c)), 'meta+music');
      }
    }
    if (!key && est) key = est;
    if (!key) { key = th.keyFromSig(0, 0); key.src = 'none'; }
    const inScale = new Uint8Array(12);
    key.scale.forEach(function (pc) { inScale[pc] = 1; });

    // ---- 7. chords ----
    const strong = new Float32Array(nbt), bassPc = new Int8Array(nbt);
    bars.forEach(function (b) {
      for (let k = 0; k < b.n; k++) strong[b.beat + k] = k === 0 ? 0.55 : ((b.n >= 4 && b.n % 2 === 0 && k === b.n / 2) ? 0.8 : 1.2);
    });
    for (let i = 0; i < nbt; i++) bassPc[i] = bassMin[i] < 255 ? bassMin[i] % 12 : -1;
    const path = th.detectChords(chroma, bassPc, strong, nbt, inScale);
    const NQ = th.QUAL.length, chords = [];
    for (let i = 0; i < nbt;) {
      let j = i + 1;
      while (j < nbt && path[j] === path[i]) j++;
      const st = path[i];
      if (st < 0) {
        chords.push([beatSec[i], beatSec[j], 'N.C.', -1, [], -1, '-']);
      } else {
        const root = Math.floor(st / NQ), q = st % NQ, votes = new Int32Array(12);
        let bass = -1, bv = 0;
        for (let x = i; x < j; x++) if (bassPc[x] >= 0) { votes[bassPc[x]]++; if (votes[bassPc[x]] > bv) { bv = votes[bassPc[x]]; bass = bassPc[x]; } }
        chords.push([beatSec[i], beatSec[j], th.chordName(root, q, key.names), root, th.chordPcs(root, q), bass < 0 ? root : bass, th.chordToken(root, q, key.tonic)]);
      }
      i = j;
    }

    // ---- 8. sections ----
    const D = 29, F = new Float32Array(nbars * D), dynBar = new Float32Array(nbars), dens = new Float32Array(nbars);
    let loudMax = 1e-9;
    const loud = new Float32Array(nbars);
    for (let b = 0; b < nbars; b++) {
      const nbBeats = bars[b].n, o = b * D;
      let cs = 0;
      for (let b2 = bars[b].beat; b2 < bars[b].beat + nbBeats; b2++) for (let k = 0; k < 12; k++) cs += chroma[b2 * 12 + k];
      for (let b2 = bars[b].beat; b2 < bars[b].beat + nbBeats; b2++) {
        if (cs > 0) for (let k = 0; k < 12; k++) F[o + k] += 2.5 * chroma[b2 * 12 + k] / cs;
      }
      dens[b] = (bOn[b] + bDr[b]) / nbBeats;
      F[o + 12] = clamp(log2(1 + bOn[b] / nbBeats) / 4, 0, 1);
      F[o + 13] = bAll[b] ? bVel[b] / bAll[b] / 127 : 0;
      F[o + 14] = bOn[b] ? 1.5 * bPitch[b] / bOn[b] / 127 : 0;
      let act = 0;
      for (let l = 0; l < nl; l++) {
        const c = bAct[b * nl + l];
        if (c) act++;
        // who is playing how much: this is what tells an arrangement's sections apart
        F[o + 17 + (l % 12)] += 0.9 * clamp(log2(1 + c / nbBeats) / 3, 0, 1);
      }
      F[o + 15] = 1.5 * act / Math.max(1, nl);
      F[o + 16] = clamp(log2(1 + bDr[b] / nbBeats) / 4, 0, 1);
      loud[b] = F[o + 13] * (0.55 + 0.45 * clamp(log2(1 + dens[b]) / 3, 0, 1));
      if (loud[b] > loudMax) loudMax = loud[b];
    }
    for (let b = 0; b < nbars; b++) dynBar[b] = 0.3 + 0.9 * loud[b] / loudMax;

    function barAt(tick) {
      let lo = 0, hi = nbars - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bars[m].tick <= tick) lo = m; else hi = m - 1; }
      const nextTick = lo + 1 < nbars ? bars[lo + 1].tick : beatTick[nbt];
      return (tick - bars[lo].tick) > 0.5 * (nextTick - bars[lo].tick) ? Math.min(lo + 1, nbars - 1) : lo;
    }
    let bounds, names = null;
    const marks = text.markers.filter(function (m) { return m.text; });
    if (marks.length >= 2) {
      const seen = {};
      bounds = [0];
      names = ['intro'];
      marks.forEach(function (m) {
        const b = barAt(m.tick);
        if (b === 0) { names[0] = m.text; return; }
        if (seen[b]) return;
        seen[b] = 1; bounds.push(b); names[bounds.length - 1] = m.text;
      });
      const order = bounds.map(function (b, i) { return [b, names[i]]; }).sort(function (a, b) { return a[0] - b[0]; });
      bounds = order.map(function (x) { return x[0]; });
      names = order.map(function (x) { return x[1]; });
    } else {
      bounds = th.segment(F, D, nbars, nbars >= 64 ? 8 : 4);
    }
    const nsec = bounds.length;
    const cents = bounds.map(function (b0, i) {
      const b1 = i + 1 < nsec ? bounds[i + 1] : nbars, c = new Float32Array(D);
      for (let b = b0; b < b1; b++) for (let d = 0; d < D; d++) c[d] += F[b * D + d] / (b1 - b0);
      return c;
    });
    const letters = th.cluster(cents, D);
    const sections = bounds.map(function (b0, i) {
      const b1 = i + 1 < nsec ? bounds[i + 1] : nbars, len = b1 - b0;
      const third = Math.max(1, Math.round(len / 3));
      let d0 = 0, d1 = 0;
      for (let b = b0; b < b0 + third; b++) d0 += dynBar[b] / third;
      for (let b = b1 - third; b < b1; b++) d1 += dynBar[b] / third;
      let label, short;
      if (names) { label = names[i]; short = label.slice(0, 3); }
      else { const L = String.fromCharCode(65 + (letters[i] % 26)) + (letters[i] >= 26 ? String(Math.floor(letters[i] / 26)) : ''); label = 'section ' + L; short = L; }
      const ids = [];
      for (let l = 0; l < nl; l++) {
        for (let b = b0; b < b1; b++) if (bAct[b * nl + l]) { ids.push(layers[l].id); break; }
      }
      return { i: i, label: label, short: short, b0: b0, bars: len, dyn: [d0, d1], key: null, prog: 0, layers: ids };
    });
    if (!names && nsec >= 3) {
      const mean = function (a, b0, b1) { let s = 0; for (let b = b0; b < b1; b++) s += a[b]; return s / Math.max(1, b1 - b0); };
      const allDens = mean(dens, 0, nbars), allLoud = mean(loud, 0, nbars);
      const s0 = sections[0], sl = sections[nsec - 1];
      if (s0.bars <= 8 && mean(dens, s0.b0, s0.b0 + s0.bars) < 0.7 * allDens) { s0.label = 'intro'; s0.short = 'int'; }
      if (sl.bars <= 8 && mean(loud, sl.b0, nbars) < 0.7 * allLoud) { sl.label = 'outro'; sl.short = 'out'; }
    }
    const progs = [], progIdx = {};
    sections.forEach(function (s) {
      const t0 = bars[s.b0].t0, t1 = bars[Math.min(nbars - 1, s.b0 + s.bars - 1)].t1, toks = [];
      chords.forEach(function (c) {
        if (c[3] < 0 || c[0] < t0 - 1e-6 || c[0] >= t1 - 1e-6) return;
        if (toks[toks.length - 1] !== c[6]) toks.push(c[6]);
      });
      const txt = toks.slice(0, 12).join(' ') + (toks.length > 12 ? ' ..' : '');
      if (progIdx[txt] === undefined) { progIdx[txt] = progs.length; progs.push({ id: progs.length, text: txt, key: null }); }
      s.prog = progIdx[txt];
    });

    // ---- 9. groove: which grid the onsets sit on, and whether the off-beat eighths are swung ----
    const fr = [], step = Math.max(1, Math.floor(notesTotal / 20000));
    layers.forEach(function (L) { for (let k = 0; k < L.n; k += step) fr.push(L.gb[k] - Math.floor(L.gb[k])); });
    let subdiv = 2, swing = 0.5;
    if (fr.length >= 8) {
      const share = function (c, tol) {
        let k = 0;
        for (let i = 0; i < fr.length; i++) { let d = Math.abs(fr[i] - c); if (d > 0.5) d = 1 - d; if (d < tol) k++; }
        return k / fr.length;
      };
      // onsets on odd sixteenths mean a sixteenth grid; onsets on both thirds mean triplets;
      // a single off-beat cluster later than the half-beat is swing
      if (share(0.25, 0.04) + share(0.75, 0.04) >= 0.06) subdiv = 4;
      else if (share(1 / 3, 0.045) >= 0.04 && share(2 / 3, 0.045) >= 0.04) subdiv = 3;
      else {
        const off = fr.filter(function (x) { return x > 0.4 && x < 0.8; }).sort(function (a, b) { return a - b; });
        if (off.length >= 24) { const med = off[off.length >> 1]; if (med > 0.52) swing = Math.round(Math.min(0.75, med) * 100) / 100; }
      }
    }

    // ---- 10. tempo statistics ----
    let bmin = Infinity, bmax = 0, wsum = 0, wt = 0;
    for (let i = 0; i < tm.seg.length; i++) {
      const s = tm.seg[i];
      if (i > 0 && s.tick >= endTick) break;
      const nextTick = Math.min(i + 1 < tm.seg.length ? tm.seg[i + 1].tick : endTick, endTick);
      const secs = Math.max(0, (nextTick - s.tick) * s.us / 1e6 / ppq), bpm = 60e6 / s.us;
      if (bpm < bmin) bmin = bpm;
      if (bpm > bmax) bmax = bpm;
      wsum += bpm * secs; wt += secs;
    }
    if (!isFinite(bmin)) { bmin = bmax = 120; }
    const tempo = { min: bmin, max: bmax, avg: wt > 0 ? wsum / wt : bmin, first: 60e6 / tm.seg[0].us, changes: tm.seg.length - 1 };

    // ---- 11. lead layer, channels, drum map ----
    let lead = pickLead(layers, nbars, bAct);
    const channels = [];
    for (let c = 0; c < 16; c++) {
      const ls = layers.filter(function (L) { return L.ch === c && L.n; });
      if (!ls.length) { channels.push(null); continue; }
      const main = ls.reduce(function (a, b) { return b.n > a.n ? b : a; });
      channels.push({ ch: c, layers: ls.map(function (L) { return L.i; }), gm: main.gm, drum: main.drum, src: main.src, guess: main.guess, reason: main.reason,
        notes: ls.reduce(function (s, L) { return s + L.n; }, 0) });
    }
    const drumMap = {};
    layers.forEach(function (L) {
      if (!L.drum) return;
      for (let k = 0; k < L.n; k++) if (!drumMap[L.p[k]]) drumMap[L.p[k]] = gm.drumLabel(L.p[k]);
    });

    // ---- 12. monitor list (meta events) and the flattened playback stream ----
    const metaList = metaEv.map(function (x) {
      const d = x.d, m = x.m;
      let txt;
      if (m === 0x51 && d.length >= 3) txt = 'tempo ' + (60e6 / ((d[0] << 16) | (d[1] << 8) | d[2])).toFixed(2) + ' bpm';
      else if (m === 0x58 && d.length >= 2) txt = 'time signature ' + d[0] + '/' + (1 << d[1]);
      else if (m === 0x59 && d.length >= 2) txt = 'key signature ' + (d[0] > 127 ? d[0] - 256 : d[0]) + (d[1] ? ' minor' : ' major') + ' (sf, mi)';
      else if (META_NAME[m]) txt = META_NAME[m] + ' "' + midi.decodeText(d) + '"';
      else if (m === 0x20) txt = 'channel prefix ' + (d[0] || 0);
      else if (m === 0x21) txt = 'port ' + (d[0] || 0);
      else if (m === 0x54) txt = 'SMPTE offset';
      else if (m === 0x7F) txt = 'sequencer specific';
      else txt = 'meta 0x' + m.toString(16);
      return { t: tm.toSec(x.tick), tick: x.tick, hex: 'FF ' + (m < 16 ? '0' : '') + m.toString(16).toUpperCase() + ' ' + (d.length < 16 ? '0' : '') + d.length.toString(16).toUpperCase() + (d.length ? ' ' + hexOf(d, 6) : ''), txt: txt, track: x.ti };
    });
    const nev = evs.length;
    const ev = { n: nev, t: new Float64Array(nev), st: new Uint8Array(nev), ch: new Uint8Array(nev), a: new Uint16Array(nev), b: new Uint8Array(nev), lay: new Int16Array(nev).fill(-1), sysex: [] };
    evs.forEach(function (r, i) {
      const e = r.e;
      ev.t[i] = tm.toSec(e.t);
      ev.st[i] = e.s;
      if (e.s === 0xF0) { ev.a[i] = ev.sysex.length; ev.sysex.push(e.f === 0xF7 ? Uint8Array.from([0xF7].concat(Array.from(e.d))) : Uint8Array.from([0xF0].concat(Array.from(e.d)))); }
      else {
        ev.ch[i] = e.c; ev.a[i] = e.a; ev.b[i] = e.b;
        if (e.s === 0x90 || e.s === 0x80) { const li = layIndex.get(r.ti * 16 + e.c); if (li !== undefined) ev.lay[i] = li; }
      }
    });

    const dur = Math.max(tm.toSec(endTick), 0.1);
    const meters = grid.meters.map(function (m) { return { tick: m.tick, t: tm.toSec(m.tick), num: m.nn, den: 1 << m.dd }; });
    return {
      format: song.format, ppq: ppq, smpte: song.smpte, bytes: song.bytes, warnings: warnings, tm: tm,
      title: text.title, copyright: text.copyright, text: text,
      dur: dur, tail: 2, total: dur + 2, endTick: endTick,
      tempo: tempo, bpm_min: bmin, bpm_max: bmax,
      meters: meters, bpb: bars[0].n, beats: beatSec, beatTick: beatTick, bars: bars, nbars: nbars, barOfBeat: barOfBeat,
      subdiv: subdiv, swing: swing,
      key: key, keySigs: sigs,
      layers: layers, lead: lead, channels: channels, drumMap: drumMap,
      chords: chords, sections: sections, progs: progs, dynBar: dynBar, loudBar: loud,
      cues: text.cues.map(function (c) { return { t: tm.toSec(c.tick), text: c.text }; }),
      metaList: metaList, ev: ev, empty: !!layers[0].empty,
      stats: { notes: notesTotal, layers: layers.length, events: nev }
    };
  };
})(window.W = window.W || {});
