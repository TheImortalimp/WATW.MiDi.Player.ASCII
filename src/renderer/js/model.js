/* Data model: wraps the analyzer output (W.midi.analyze) with the lookups the panels need.
   W.model.build(info) -> M.  M.trk is the analysis itself (nbars, tail, subdiv, swing, progs, bpm_min, bpm_max, ...). */
(function (W) {
  'use strict';

  const GLYPHS = '#@%&*+ox=~^s$';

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

  // "3: A' (bars 17-24)" -> "A'"
  function sectionName(label) {
    return String(label || '').replace(/^\s*\d+\s*[:.)-]\s*/, '').replace(/\s*\(\s*bars?\s[^)]*\)\s*$/i, '').trim() || String(label || '');
  }

  function build(info) {
    const bars = info.bars, nbars = info.nbars, beats = info.beats, nb = beats.length - 1, bob = info.barOfBeat;
    const M = { info: info, trk: info, bpb: info.bpb, beats: beats, nb: nb, nbars: nbars, dur: info.dur, total: info.total, drumMap: info.drumMap || {},
      key: info.key, ev: info.ev, tm: info.tm, empty: !!info.empty };
    const names = info.key.names;
    M.nn = function (p) { return names[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1); };
    M.pcName = function (pc) { return pc < 0 ? '-' : names[((pc % 12) + 12) % 12]; };

    // ---- layers: the analyzer's typed arrays plus the lookups the panels use ----
    M.layers = info.layers.map(function (L, li) {
      const n = L.n, du = L.du;
      let mx = 0;
      for (let k = 0; k < n; k++) if (du[k] > mx) mx = du[k];
      // one very long note must not make every "what is sounding now" lookup scan the whole layer:
      // notes longer than the 99th percentile are kept in a short side list
      let cap = mx, longK = [];
      if (n > 200) {
        const s = new Float32Array(du.subarray(0, n)).sort();
        cap = Math.max(2, s[Math.floor(n * 0.99)]);
        if (cap < mx) { for (let k = 0; k < n; k++) if (du[k] > cap) longK.push(k); } else cap = mx;
      }
      return {
        i: li, id: L.id, voice: L.voice, inst: L.inst, gm: L.gm, gmName: L.gmName, ch: L.ch, ti: L.ti, gain: L.gain, pan: L.pan,
        family: L.family, src: L.src, guess: L.guess, reason: L.reason, spec: L, drums: !!L.drums, empty: !!L.empty,
        n: n, t: L.t, p: L.p, du: du, v: L.v, gb: L.gb, maxdur: cap, longK: longK,
        lo: n ? L.lo : 60, hi: n ? L.hi : 72, glyph: GLYPHS.charAt(li % GLYPHS.length)
      };
    });

    // ---- bars, tempo, position ----
    const barT = new Float64Array(nbars + 1);
    for (let i = 0; i < nbars; i++) barT[i] = bars[i].t0;
    barT[nbars] = bars[nbars - 1].t1;
    M.bars = bars;
    M.barOfBeat = function (b) { return bob[clamp(b, 0, nb - 1)]; };
    M.barT = barT;
    M.barTime = function (bar) { return barT[clamp(bar, 0, nbars)]; };
    M.barAt = function (t) { return clamp(ub(barT, t, nbars) - 1, 0, nbars - 1); };
    M.beatAt = function (t) {
      const k = clamp(ub(beats, t) - 1, 0, nb - 1);
      return k + (t - beats[k]) / (beats[k + 1] - beats[k]);
    };
    M.timeAtBeat = function (b) {
      const k = clamp(Math.floor(b), 0, nb - 1);
      return beats[k] + (b - k) * (beats[k + 1] - beats[k]);
    };
    // quarter-note tempo from the file's tempo map
    M.bpmAt = function (t) { return info.tm.bpmAt(info.tm.toTick(Math.max(0, t))); };
    M.barBpm = [];
    for (let b = 0; b < nbars; b++) M.barBpm.push(60 * bars[b].q / Math.max(1e-6, barT[b + 1] - barT[b]));

    // ---- chords and sections ----
    M.chords = info.chords.map(function (c) { return { t0: c[0], t1: c[1], name: c[2], root: c[3], pcs: c[4], bass: c[5], tok: c[6] }; });
    const ct0 = new Float64Array(M.chords.length);
    M.chords.forEach(function (c, i) { ct0[i] = c.t0; });
    M.chordAt = function (t) { return ub(ct0, t) - 1; };
    M.sections = info.sections.map(function (s) {
      return Object.assign({}, s, { name: sectionName(s.label), t0: barT[clamp(s.b0, 0, nbars)], t1: barT[clamp(s.b0 + s.bars, 0, nbars)] });
    });
    const st0 = new Float64Array(M.sections.length);
    M.sections.forEach(function (s, i) { st0[i] = s.t0; });
    M.sectionAt = function (t) { return Math.max(0, ub(st0, t) - 1); };
    M.dynBar = info.dynBar;
    M.loudBar = info.loudBar;
    M.dynAtBar = function (bar) {
      const d = info.dynBar, b = clamp(bar, 0, nbars - 1), i = Math.floor(b), j = Math.min(nbars - 1, i + 1);
      return d[i] + (d[j] - d[i]) * (b - i);
    };

    M.at = function (pos) {
      const b = M.beatAt(pos);
      const bi = clamp(Math.floor(b), 0, nb - 1);
      const bar = bob[bi];
      const B = bars[bar];
      return { beat: b, bar: bar, inBar: bi - B.beat, frac: b - Math.floor(b), ci: M.chordAt(pos), si: M.sectionAt(pos), bpm: M.bpmAt(pos), n: B.n, num: B.num, den: B.den };
    };

    // ---- notes sounding at a time ----
    M.active = function (L, pos, out) {
      out.length = 0;
      let k = ub(L.t, pos, L.n) - 1;
      const lim = pos - L.maxdur;
      for (; k >= 0 && L.t[k] > lim; k--) {
        if (L.t[k] + L.du[k] > pos) out.push(k);
      }
      for (let q = 0; q < L.longK.length; q++) {
        const j = L.longK[q];
        if (L.t[j] <= lim && L.t[j] + L.du[j] > pos) out.push(j);
      }
      return out;
    };

    // fn(k) for every note of layer L that overlaps the time span [t0, t1]
    M.each = function (L, t0, t1, fn) {
      const i1 = lb(L.t, t1, L.n), t00 = t0 - L.maxdur;
      for (let k = lb(L.t, t00, L.n); k < i1; k++) if (L.t[k] + L.du[k] >= t0) fn(k);
      for (let q = 0; q < L.longK.length; q++) {
        const j = L.longK[q];
        if (L.t[j] < t00 && L.t[j] + L.du[j] >= t0) fn(j);
      }
    };

    // ---- monitor: file meta events and channel messages merged by time ----
    const meta = info.metaList.slice().sort(function (a, b) { return (a.tick - b.tick) || (a.track - b.track); });
    M.meta = meta;
    const E = info.ev;
    const total = E.n + meta.length;
    M.monT = new Float64Array(total);
    M.monK = new Int32Array(total); // >= 0: channel message index into M.ev, < 0: -(meta index + 1)
    for (let i = 0, a = 0, b = 0; i < total; i++) {
      if (b < meta.length && (a >= E.n || meta[b].t <= E.t[a])) { M.monT[i] = meta[b].t; M.monK[i] = -(b + 1); b++; }
      else { M.monT[i] = E.t[a]; M.monK[i] = a; a++; }
    }
    M.nMon = total;

    // ---- lead layer ----
    M.lead = M.layers[clamp(info.lead, 0, M.layers.length - 1)] || M.layers[0];

    // ---- statistics for the static graphs (computed once) ----
    M.stats = (function () {
      const S = {};
      S.vel = new Float32Array(nbars);
      S.cnt = new Int32Array(nbars);
      const sum = new Float64Array(nbars);
      M.layers.forEach(function (L) {
        for (let k = 0; k < L.n; k++) {
          const bar = bob[clamp(Math.floor(L.gb[k]), 0, nb - 1)];
          sum[bar] += L.v[k]; S.cnt[bar]++;
        }
      });
      for (let b = 0; b < nbars; b++) S.vel[b] = S.cnt[b] ? sum[b] / S.cnt[b] : 0;
      // polyphony in 0.25 s bins (pitched layers)
      const bin = 0.25, nbin = Math.ceil(M.total / bin) + 1;
      const df = new Int32Array(nbin + 1);
      M.layers.forEach(function (L) {
        if (L.drums) return;
        for (let k = 0; k < L.n; k++) {
          const a = Math.min(nbin - 1, Math.floor(L.t[k] / bin)), z = Math.min(nbin - 1, Math.floor((L.t[k] + L.du[k]) / bin));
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
        const a = new Uint8Array(L.p.subarray(0, L.n)).sort();
        const q_ = function (f) { return a[Math.min(a.length - 1, Math.floor(f * (a.length - 1) + 0.5))]; };
        return { min: a[0], p5: q_(0.05), p25: q_(0.25), med: q_(0.5), p75: q_(0.75), p95: q_(0.95), max: a[a.length - 1] };
      });
      // layer x velocity heat map (16 bins)
      S.heat = M.layers.map(function (L) {
        const h = new Int32Array(16);
        for (let k = 0; k < L.n; k++) h[Math.min(15, L.v[k] >> 3)]++;
        return h;
      });
      // pitch-class histogram (pitched layers)
      S.pc = new Int32Array(12);
      M.layers.forEach(function (L) { if (!L.drums) for (let k = 0; k < L.n; k++) S.pc[L.p[k] % 12]++; });
      // melodic intervals of the lead layer (highest note of simultaneous onsets)
      S.iv = new Int32Array(25);
      S.ivN = 0;
      const Ld = M.lead;
      if (Ld && !Ld.drums && Ld.n > 1) {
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

    M.cover = cover(M);
    return M;
  }

  // A 28 x 11 density thumbnail of the whole piece (time across, pitch up): the file's own "cover art".
  function cover(M) {
    const CW = 28, CH = 11, g = new Float32Array(CW * CH);
    let lo = 127, hi = 0, any = false;
    const pick = function (drums) {
      M.layers.forEach(function (L) { if (L.n && L.drums === drums) { any = true; lo = Math.min(lo, L.lo); hi = Math.max(hi, L.hi); } });
    };
    pick(false);
    let useDrums = false;
    if (!any) { pick(true); useDrums = true; }
    if (any) {
      if (hi - lo < 11) { const mid = (hi + lo) / 2; lo = Math.round(mid - 6); hi = lo + 12; }
      const T = Math.max(1e-6, M.total);
      M.layers.forEach(function (L) {
        if (L.drums !== useDrums) return;
        for (let k = 0; k < L.n; k++) {
          const x0 = clamp(Math.floor(L.t[k] / T * CW), 0, CW - 1), x1 = clamp(Math.floor((L.t[k] + L.du[k]) / T * CW), x0, CW - 1);
          const y = clamp(CH - 1 - Math.floor((L.p[k] - lo) / (hi - lo + 1) * CH), 0, CH - 1);
          const w = 0.4 + L.v[k] / 127;
          for (let x = x0; x <= x1; x++) g[y * CW + x] += x === x0 ? w : w * 0.5;
        }
      });
    }
    let mx = 0;
    for (let i = 0; i < g.length; i++) if (g[i] > mx) mx = g[i];
    const rows = [];
    for (let y = 0; y < CH; y++) {
      let s = '';
      for (let x = 0; x < CW; x++) s += mx ? W.dens(Math.sqrt(g[y * CW + x] / mx)) : ' ';
      rows.push(s);
    }
    return rows;
  }

  W.model = { build: build, sectionName: sectionName };
})(window.W = window.W || {});
