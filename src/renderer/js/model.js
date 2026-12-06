/* Data model: decodes data.json into typed arrays and exposes the lookups the panels need. */
(function (W) {
  'use strict';

  const GLYPHS = '#@%&*+ox=~^s$';
  const LEAD_PREF = ['plead', 'lead', 'mar', 'kal', 'choir'];

  function lb(a, x, n) {
    let lo = 0, hi = n === undefined ? a.length : n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
    return lo;
  }
  function ub(a, x, n) {
    let lo = 0, hi = n === undefined ? a.length : n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; }
    return lo;
  }
  const clamp = function (x, a, b) { return x < a ? a : (x > b ? b : x); };
  const pad = function (s, n) { s = String(s); return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length); };
  const lpad = function (s, n) { s = String(s); return s.length >= n ? s.slice(s.length - n) : ' '.repeat(n - s.length) + s; };
  const hex2 = function (x) { return (x < 16 ? '0' : '') + (x | 0).toString(16); };
  function fmtT(t, dec) {
    dec = dec === undefined ? 1 : dec;
    const q = Math.pow(10, dec);
    t = Math.round(Math.max(0, t) * q) / q;
    const m = Math.floor(t / 60);
    const s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(dec);
  }
  W.u = { lb: lb, ub: ub, clamp: clamp, pad: pad, lpad: lpad, hex2: hex2, fmtT: fmtT, GLYPHS: GLYPHS };

  const KEYSIG = { major: 0, minor: 1, dorian: 1, lydian: 0 };

  function build(trk, drumMap) {
    const bpb = trk.bpb, beats = trk.beats, nb = beats.length - 1;
    const M = { trk: trk, n: trk.n, bpb: bpb, beats: beats, nb: nb, dur: trk.dur, total: trk.dur + trk.tail, drumMap: drumMap };
    const names = trk.names;
    M.nn = function (p) { return names[p % 12] + (Math.floor(p / 12) - 1); };
    M.pcName = function (pc) { return names[((pc % 12) + 12) % 12]; };

    // ---- layers ----
    M.layers = trk.layers.map(function (L, li) {
      const n = L.n, d = L.d;
      const t = new Float64Array(n), p = new Uint8Array(n), du = new Float32Array(n), v = new Uint8Array(n), gb = new Float32Array(n);
      let ms = 0, gs = 0, mx = 0, lo = 127, hi = 0;
      for (let k = 0, j = 0; k < n; k++, j += 5) {
        ms += d[j]; t[k] = ms / 1000;
        p[k] = d[j + 1]; du[k] = d[j + 2] / 1000; v[k] = d[j + 3];
        gs += d[j + 4]; gb[k] = gs / 1000;
        if (du[k] > mx) mx = du[k];
        if (p[k] < lo) lo = p[k];
        if (p[k] > hi) hi = p[k];
      }
      return {
        i: li, id: L.id, voice: L.voice, inst: L.inst, gm: L.gm, gmName: L.gmName, ch: L.ch, gain: L.gain, pan: L.pan,
        spec: L, drums: L.voice === 'drums', n: n, t: t, p: p, du: du, v: v, gb: gb, maxdur: mx, lo: lo, hi: hi,
        glyph: GLYPHS.charAt(li % GLYPHS.length)
      };
    });

    // ---- chords and sections ----
    M.chords = trk.chords.map(function (c) { return { t0: c[0], t1: c[1], name: c[2], root: c[3], pcs: c[4], bass: c[5], tok: c[6] }; });
    const ct0 = new Float64Array(M.chords.length);
    M.chords.forEach(function (c, i) { ct0[i] = c.t0; });
    M.chordAt = function (t) {
      return ub(ct0, t) - 1;
    };
    M.sections = trk.sections.map(function (s) {
      return Object.assign({}, s, { t0: beats[Math.min(s.b0 * bpb, nb)], t1: beats[Math.min((s.b0 + s.bars) * bpb, nb)] });
    });
    const st0 = new Float64Array(M.sections.length);
    M.sections.forEach(function (s, i) { st0[i] = s.t0; });
    M.sectionAt = function (t) { return Math.max(0, ub(st0, t) - 1); };

    M.amb = trk.amb.map(function (a) { return { kind: a[0], t0: a[1], t1: a[2], level: a[3], params: a[4], bar: a[5] }; });

    // ---- tempo / position ----
    M.beatAt = function (t) {
      const k = clamp(ub(beats, t) - 1, 0, nb - 1);
      return k + (t - beats[k]) / (beats[k + 1] - beats[k]);
    };
    M.timeAtBeat = function (b) {
      const k = clamp(Math.floor(b), 0, nb - 1);
      return beats[k] + (b - k) * (beats[k + 1] - beats[k]);
    };
    M.bpmAt = function (t) {
      const k = clamp(ub(beats, t) - 1, 0, nb - 1);
      return 60 / (beats[k + 1] - beats[k]);
    };
    M.at = function (pos) {
      const b = M.beatAt(pos);
      const bi = Math.floor(b);
      const bar = Math.max(0, Math.floor(bi / bpb));
      return { beat: b, bar: bar, inBar: bi - bar * bpb, frac: b - bi, ci: M.chordAt(pos), si: M.sectionAt(pos), bpm: M.bpmAt(pos) };
    };
    M.barTime = function (bar) { return beats[clamp(bar * bpb, 0, nb)]; };
    M.masterAtBar = function (bar) {
      const au = trk.master.auto;
      if (!au.length) return 0;
      if (bar <= au[0][0]) return au[0][1];
      for (let i = 1; i < au.length; i++) {
        if (bar <= au[i][0]) return au[i - 1][1] + (au[i][1] - au[i - 1][1]) * (bar - au[i - 1][0]) / (au[i][0] - au[i - 1][0]);
      }
      return au[au.length - 1][1];
    };
    M.secDynAtBar = function (bar) {
      const s = M.sections[clamp(M.sectionAt(M.barTime(Math.floor(bar)) + 1e-6), 0, M.sections.length - 1)];
      return s.dyn[0] + (s.dyn[1] - s.dyn[0]) * clamp((bar - s.b0) / s.bars, 0, 1);
    };
    M.barBpm = [];
    for (let b = 0; b < trk.nbars; b++) {
      M.barBpm.push(60 * bpb / (beats[Math.min((b + 1) * bpb, nb)] - beats[b * bpb]));
    }

    // ---- notes sounding at a time ----
    M.active = function (L, pos, out) {
      out.length = 0;
      let k = ub(L.t, pos) - 1;
      const lim = pos - L.maxdur;
      for (; k >= 0 && L.t[k] > lim; k--) {
        if (L.t[k] + L.du[k] > pos) out.push(k);
      }
      return out;
    };

    // ---- merged MIDI-style event list for the monitor ----
    const meta = [];
    meta.push({ t: 0, hex: 'FF 58 04 ' + hex2(bpb).toUpperCase() + ' 02 18 08', txt: 'time signature ' + bpb + '/4' });
    meta.push({ t: 0, hex: 'FF 59 02 ' + hex2(trk.sf & 255).toUpperCase() + ' ' + hex2(trk.mode === 'minor' ? 1 : 0).toUpperCase(),
      txt: 'key signature ' + trk.key + ' (sf ' + trk.sf + ')' });
    for (let b = 0; b < trk.nbars; b++) {
      const us = Math.round((beats[b * bpb + 1] - beats[b * bpb]) * 1e6);
      const h = [(us >> 16) & 255, (us >> 8) & 255, us & 255].map(function (x) { return hex2(x).toUpperCase(); }).join(' ');
      meta.push({ t: beats[b * bpb], hex: 'FF 51 03 ' + h, txt: 'tempo ' + (60e6 / us).toFixed(2) + ' bpm  (bar ' + (b + 1) + ')' });
    }
    M.chords.forEach(function (c) { meta.push({ t: c.t0, hex: 'FF 01 ' + hex2(c.name.length).toUpperCase(), txt: 'text "' + c.name + '"  ' + c.tok }); });
    M.sections.forEach(function (s) {
      meta.push({ t: s.t0, hex: 'FF 06 ' + hex2(Math.min(255, s.label.length + 12)).toUpperCase(),
        txt: 'marker "' + s.i + ': ' + s.label + ' (bars ' + (s.b0 + 1) + '-' + (s.b0 + s.bars) + ')"' });
    });
    M.amb.forEach(function (a) {
      meta.push({ t: a.t0, hex: 'FF 07 ' + hex2(Math.min(255, a.kind.length + 17)).toUpperCase(), txt: 'cue "AMBIENCE ' + a.kind + ' ' + a.level.toFixed(1) + ' dB"' });
    });
    M.meta = meta;

    let total = meta.length;
    M.layers.forEach(function (L) { total += 2 * L.n; });
    const evT = new Float64Array(total), evC = new Int32Array(total), evP = new Uint8Array(total);
    let q = 0;
    meta.forEach(function (m, i) { evT[q] = m.t; evC[q] = -(i + 1); evP[q] = 0; q++; });
    M.layers.forEach(function (L) {
      for (let k = 0; k < L.n; k++) {
        evT[q] = L.t[k] + L.du[k]; evC[q] = k * 32 + L.i * 2; evP[q] = 1; q++;
        evT[q] = L.t[k]; evC[q] = k * 32 + L.i * 2 + 1; evP[q] = 2; q++;
      }
    });
    const ord = new Uint32Array(total);
    for (let i = 0; i < total; i++) ord[i] = i;
    const sorted = Array.prototype.slice.call(ord).sort(function (a, b) { return (evT[a] - evT[b]) || (evP[a] - evP[b]) || (a - b); });
    M.evT = new Float64Array(total);
    M.evC = new Int32Array(total);
    for (let i = 0; i < total; i++) { M.evT[i] = evT[sorted[i]]; M.evC[i] = evC[sorted[i]]; }
    M.nEvents = total;

    // ---- lead layer ----
    let lead = null;
    for (let i = 0; i < LEAD_PREF.length && !lead; i++) {
      lead = M.layers.filter(function (L) { return L.id === LEAD_PREF[i] && !L.drums && L.voice !== 'timpani'; })[0] || null;
    }
    if (!lead) lead = M.layers.filter(function (L) { return !L.drums && L.voice !== 'timpani'; })[0] || M.layers[0];
    M.lead = lead;

    // ---- statistics for the static graphs (computed once) ----
    M.stats = (function () {
      const S = {};
      const nbars = trk.nbars;
      // mean velocity per bar
      S.vel = new Float32Array(nbars);
      S.cnt = new Int32Array(nbars);
      const sum = new Float64Array(nbars);
      M.layers.forEach(function (L) {
        for (let k = 0; k < L.n; k++) {
          const bar = clamp(Math.floor(M.beatAt(L.t[k]) / bpb), 0, nbars - 1);
          sum[bar] += L.v[k]; S.cnt[bar]++;
        }
      });
      for (let b = 0; b < nbars; b++) S.vel[b] = S.cnt[b] ? sum[b] / S.cnt[b] : 0;
      // polyphony in 0.25 s bins (pitched, non-percussion layers)
      const bin = 0.25, nbin = Math.ceil(M.total / bin) + 1;
      const df = new Int32Array(nbin + 1);
      M.layers.forEach(function (L) {
        if (L.drums) return;
        for (let k = 0; k < L.n; k++) {
          const a = Math.floor(L.t[k] / bin), z = Math.min(nbin - 1, Math.floor((L.t[k] + L.du[k]) / bin));
          df[a]++; df[z + 1]--;
        }
      });
      S.poly = new Int32Array(nbin);
      let run = 0;
      for (let i = 0; i < nbin; i++) { run += df[i]; S.poly[i] = run; }
      S.polyBin = bin;
      S.polyMax = 0;
      for (let i = 0; i < nbin; i++) if (S.poly[i] > S.polyMax) S.polyMax = S.poly[i];
      // register quantiles per pitched layer
      S.reg = M.layers.map(function (L) {
        if (L.drums || !L.n) return null;
        const a = Array.prototype.slice.call(L.p).sort(function (x, y) { return x - y; });
        const q_ = function (f) { return a[Math.min(a.length - 1, Math.floor(f * (a.length - 1) + 0.5))]; };
        return { min: a[0], p5: q_(0.05), p25: q_(0.25), med: q_(0.5), p75: q_(0.75), p95: q_(0.95), max: a[a.length - 1] };
      });
      // layer x velocity heat map (16 bins)
      S.heat = M.layers.map(function (L) {
        const h = new Int32Array(16);
        for (let k = 0; k < L.n; k++) h[Math.min(15, L.v[k] >> 3)]++;
        return h;
      });
      // pitch-class histogram (pitched layers) and per-layer note counts
      S.pc = new Int32Array(12);
      M.layers.forEach(function (L) { if (!L.drums) for (let k = 0; k < L.n; k++) S.pc[L.p[k] % 12]++; });
      // melodic intervals of the lead layer (highest note of simultaneous onsets)
      S.iv = new Int32Array(25);
      S.ivN = 0;
      const Ld = M.lead;
      if (Ld && Ld.n > 1) {
        const seq = [];
        for (let k = 0; k < Ld.n; k++) {
          if (seq.length && Ld.t[k] - seq[seq.length - 1].t < 0.03) { if (Ld.p[k] > seq[seq.length - 1].p) seq[seq.length - 1].p = Ld.p[k]; }
          else seq.push({ t: Ld.t[k], p: Ld.p[k] });
        }
        for (let k = 1; k < seq.length; k++) {
          S.iv[clamp(seq[k].p - seq[k - 1].p, -12, 12) + 12]++;
          S.ivN++;
        }
      }
      S.totalNotes = 0;
      M.layers.forEach(function (L) { S.totalNotes += L.n; });
      return S;
    })();

    return M;
  }

  W.model = { build: build };
})(window.W = window.W || {});
