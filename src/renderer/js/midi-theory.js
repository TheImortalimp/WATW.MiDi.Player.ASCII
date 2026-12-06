/* Music-theory helpers for the analyzer: key estimation (Krumhansl-Schmuckler with modal refinement), chord recognition
   (Viterbi over chord templates) and section segmentation. Pure functions on typed arrays; no DOM access. */
(function (W) {
  'use strict';
  const T = W.theory = {};

  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MAJOR = [0, 2, 4, 5, 7, 9, 11];
  const MODES = [['major', 0], ['dorian', 2], ['phrygian', 4], ['lydian', 5], ['mixolydian', 7], ['minor', 9], ['locrian', 11]];
  // collection root (pitch class of the parent major scale) -> signed number of sharps, spelled with at most 6 sharps / 5 flats
  const SF_OF_ROOT = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
  const DEG = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];

  T.MODES = MODES;
  T.rootOfSf = function (sf) { return (((sf * 7) % 12) + 12) % 12; };
  T.spell = function (sf) {
    const n = (sf < 0 ? FLAT : SHARP).slice();
    if (sf >= 6) n[5] = 'E#';
    if (sf <= -6) n[11] = 'Cb';
    return n;
  };
  T.degree = function (pc, tonic) { return DEG[(((pc - tonic) % 12) + 12) % 12]; };

  // ---- key ----
  const KMAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KMIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function swapped(base, pairs) {
    const p = base.slice();
    pairs.forEach(function (q) { const t = p[q[0]]; p[q[0]] = p[q[1]]; p[q[1]] = t; });
    return p;
  }
  // the other modes reuse the major/minor profiles with the characteristic degree moved into its modal slot
  const PROFILE = {
    major: KMAJ,
    dorian: swapped(KMIN, [[8, 9]]),
    phrygian: swapped(KMIN, [[1, 2]]),
    lydian: swapped(KMAJ, [[5, 6]]),
    mixolydian: swapped(KMAJ, [[10, 11]]),
    minor: KMIN,
    locrian: swapped(swapped(KMIN, [[1, 2]]), [[6, 7]])
  };
  const KEY_GAMMA = 0.5;   // weight of "how much of the music lies inside the 7-note collection"
  const KEY_PRIOR = 0.07;  // preference for plain major / minor over the church modes
  // phrygian and locrian are never offered: bass pedals on the dominant make them win by accident far more often than they are right
  T.MODE_SET = [0, 1, 3, 4, 5];
  const KEY_BASS = 0.4;    // weight of the tonic's share among the bass notes
  const KEY_LAST = 0.06;   // bonus when the piece ends on the tonic's bass note

  function corr(h, prof, shift) {
    let mh = 0, mp = 0;
    for (let i = 0; i < 12; i++) { mh += h[i]; mp += prof[i]; }
    mh /= 12; mp /= 12;
    let num = 0, dh = 0, dp = 0;
    for (let i = 0; i < 12; i++) {
      const a = h[(i + shift) % 12] - mh, b = prof[i] - mp;
      num += a * b; dh += a * a; dp += b * b;
    }
    return dh > 0 && dp > 0 ? num / Math.sqrt(dh * dp) : 0;
  }

  T.makeKey = function (root, tonic, mode, conf, src) {
    const sf = SF_OF_ROOT[root];
    const names = T.spell(sf);
    const scale = MAJOR.map(function (s) { return (root + s) % 12; }).sort(function (a, b) { return a - b; });
    const mname = MODES[mode][0];
    return {
      tonic: tonic, root: root, mode: mname, modeIdx: mode, sf: sf, flats: sf < 0, names: names, scale: scale,
      minorThird: mname === 'minor' || mname === 'dorian' || mname === 'phrygian' || mname === 'locrian',
      name: names[tonic] + ' ' + mname, conf: conf, src: src
    };
  };

  // key signature meta (sf = -7..7 sharps, mi = 1 for minor)
  T.keyFromSig = function (sf, mi) {
    if (sf > 127) sf -= 256;
    if (sf < -7 || sf > 7) return null;
    const root = T.rootOfSf(sf);
    return mi ? T.makeKey(root, (root + 9) % 12, 5, 1, 'meta') : T.makeKey(root, root, 0, 1, 'meta');
  };

  T.keyCorr = function (hist, tonic, mode) { return corr(hist, PROFILE[MODES[mode][0]], tonic); };

  T.fit = function (hist, root) {
    let total = 0, inside = 0;
    for (let i = 0; i < 12; i++) total += hist[i];
    for (let k = 0; k < 7; k++) inside += hist[(root + MAJOR[k]) % 12];
    return total > 0 ? inside / total : 0;
  };

  // extra (optional): {bass: 12 counts of lowest-note pitch classes, bassSum, last: pitch class of the final bass note or -1}.
  // The tonic usually lives in the bass and in the last note, which settles tonic-versus-dominant and mode confusions.
  T.keyScore = function (hist, extra, root, mode) {
    const tonic = (root + MODES[mode][1]) % 12;
    const c = corr(hist, PROFILE[MODES[mode][0]], tonic);
    let s = c + KEY_GAMMA * T.fit(hist, root) + (mode === 0 || mode === 5 ? KEY_PRIOR : 0);
    if (extra) {
      if (extra.bassSum > 0) s += KEY_BASS * extra.bass[tonic] / extra.bassSum;
      if (extra.last === tonic) s += KEY_LAST;
    }
    return { s: s, c: c, tonic: tonic };
  };

  // hist: 12 duration-weighted pitch-class weights
  T.estimateKey = function (hist, extra) {
    let total = 0;
    for (let i = 0; i < 12; i++) total += hist[i];
    if (!(total > 0)) return null;
    let best = null;
    for (let root = 0; root < 12; root++) {
      for (let mi = 0; mi < T.MODE_SET.length; mi++) {
        const m = T.MODE_SET[mi];
        const k = T.keyScore(hist, extra, root, m);
        if (!best || k.s > best.s) best = { s: k.s, c: k.c, root: root, tonic: k.tonic, mode: m };
      }
    }
    return T.makeKey(best.root, best.tonic, best.mode, Math.max(0, Math.min(1, best.c)), 'estimate');
  };

  // ---- chords ----
  // [name suffix, intervals above the root, degree-token suffix, complexity penalty]
  const QUAL = [
    ['', [0, 4, 7], '', 0], ['m', [0, 3, 7], 'm', 0], ['dim', [0, 3, 6], 'o', 0.04], ['aug', [0, 4, 8], '+', 0.06],
    ['sus4', [0, 5, 7], 'sus4', 0.05], ['sus2', [0, 2, 7], 'sus2', 0.05], ['5', [0, 7], '5', 0.07],
    ['maj7', [0, 4, 7, 11], 'M7', 0.04], ['7', [0, 4, 7, 10], '7', 0.02], ['m7', [0, 3, 7, 10], 'm7', 0.02],
    ['m7b5', [0, 3, 6, 10], 'm7b5', 0.06], ['dim7', [0, 3, 6, 9], 'o7', 0.08], ['6', [0, 4, 7, 9], '6', 0.08],
    ['m6', [0, 3, 7, 9], 'm6', 0.09], ['mMaj7', [0, 3, 7, 11], 'mM7', 0.10], ['add9', [0, 2, 4, 7], 'add9', 0.08],
    ['madd9', [0, 2, 3, 7], 'madd9', 0.09]
  ];
  T.QUAL = QUAL;
  const NQ = QUAL.length;
  const CHORD_SWITCH = 0.28;
  const SEG_SD = 0.45;     // a novelty peak must exceed mean + SEG_SD standard deviations to start a section

  T.chordName = function (root, q, names) { return names[root] + QUAL[q][0]; };
  T.chordToken = function (root, q, tonic) { return T.degree(root, tonic) + QUAL[q][2]; };
  T.chordPcs = function (root, q) { return QUAL[q][1].map(function (k) { return (root + k) % 12; }); };

  // chroma: nb x 12 weights per beat; bass: lowest sounding pitch class per beat (-1 none); strong: switch-cost factor per beat.
  // Returns an Int16Array with one state per beat: -1 = no chord, else root * NQ + quality.
  T.detectChords = function (chroma, bass, strong, nb, inScale) {
    const S = 12 * NQ + 1, NC = S - 1;
    const path = new Int16Array(nb);
    if (!nb) return path;
    const from = new Int16Array(nb * S);
    let prev = new Float32Array(S), cur = new Float32Array(S);
    const emit = new Float32Array(S), w = new Float32Array(12);
    for (let i = 0; i < nb; i++) {
      let total = 0;
      for (let k = 0; k < 12; k++) total += chroma[i * 12 + k];
      if (total < 1e-3) {
        emit.fill(-3); emit[NC] = 0.5;
      } else {
        for (let k = 0; k < 12; k++) w[k] = chroma[i * 12 + k] / total;
        const b = bass[i];
        for (let r = 0; r < 12; r++) {
          for (let q = 0; q < NQ; q++) {
            const iv = QUAL[q][1];
            let cover = 0, miss = 0, bassIn = false, foreign = 0;
            for (let j = 0; j < iv.length; j++) {
              const pc = (r + iv[j]) % 12;
              cover += w[pc];
              if (w[pc] < 0.03) miss++;
              if (pc === b) bassIn = true;
              if (inScale && !inScale[pc]) foreign++;
            }
            let e = 2 * cover - 1 + 0.15 * w[r] - QUAL[q][3] - 0.06 * miss - 0.045 * foreign;
            if (b >= 0) e += b === r ? 0.12 : (bassIn ? 0.04 : -0.06);
            emit[r * NQ + q] = e;
          }
        }
        emit[NC] = -0.5;
      }
      if (i === 0) {
        for (let s = 0; s < S; s++) cur[s] = emit[s];
      } else {
        let bp = 0, bv = prev[0];
        for (let s = 1; s < S; s++) if (prev[s] > bv) { bv = prev[s]; bp = s; }
        const sw = bv - CHORD_SWITCH * (strong ? strong[i] : 1), base = i * S;
        for (let s = 0; s < S; s++) {
          if (prev[s] >= sw) { cur[s] = prev[s] + emit[s]; from[base + s] = -1; }
          else { cur[s] = sw + emit[s]; from[base + s] = bp; }
        }
      }
      const t = prev; prev = cur; cur = t;
    }
    let s = 0, bv = prev[0];
    for (let k = 1; k < S; k++) if (prev[k] > bv) { bv = prev[k]; s = k; }
    for (let i = nb - 1; i >= 0; i--) {
      path[i] = s === NC ? -1 : s;
      if (i > 0) { const f = from[i * S + s]; if (f >= 0) s = f; }
    }
    return path;
  };

  // ---- sections ----
  // F: nb x D per-bar features. Returns sorted boundary bars (always starting with 0).
  T.segment = function (F, D, nb, minLen) {
    minLen = minLen || 4;
    if (nb < 2 * minLen) return [0];
    const k = Math.max(2, Math.min(4, Math.round(nb / 16)));
    const P = new Float64Array((nb + 1) * D);
    for (let b = 0; b < nb; b++) for (let d = 0; d < D; d++) P[(b + 1) * D + d] = P[b * D + d] + F[b * D + d];
    const nov = new Float64Array(nb);
    for (let b = 1; b < nb; b++) {
      const a0 = Math.max(0, b - k), z1 = Math.min(nb, b + k);
      const n1 = b - a0, n2 = z1 - b;
      let s = 0;
      for (let d = 0; d < D; d++) {
        const m1 = (P[b * D + d] - P[a0 * D + d]) / n1, m2 = (P[z1 * D + d] - P[b * D + d]) / n2;
        s += (m1 - m2) * (m1 - m2);
      }
      nov[b] = Math.sqrt(s) * Math.min(n1, n2) / k;
    }
    // phrases start on a regular grid of 4 / 8 bars: see where the novelty peaks sit modulo 8, then favour that grid.
    // Bar 0 unless one other phase clearly dominates (a pickup bar shifts the grid).
    const votes = new Float64Array(8);
    let vsum = 0, vbest = 0;
    for (let b = 1; b < nb - 1; b++) if (nov[b] >= nov[b - 1] && nov[b] > nov[b + 1]) { votes[b % 8] += nov[b]; vsum += nov[b]; }
    for (let p = 1; p < 8; p++) if (votes[p] > votes[vbest]) vbest = p;
    const ph = votes[vbest] >= 0.4 * vsum ? vbest : 0;
    for (let b = 1; b < nb; b++) {
      const rel = (((b - ph) % 8) + 8) % 8;
      nov[b] *= rel === 0 ? 1.5 : rel === 4 ? 1.25 : rel % 2 === 0 ? 1.08 : 1;
    }
    let mean = 0, sd = 0;
    for (let b = 1; b < nb; b++) mean += nov[b];
    mean /= Math.max(1, nb - 1);
    for (let b = 1; b < nb; b++) sd += (nov[b] - mean) * (nov[b] - mean);
    sd = Math.sqrt(sd / Math.max(1, nb - 1));
    const th = mean + SEG_SD * sd;
    const cand = [];
    for (let b = minLen; b <= nb - minLen; b++) {
      if (nov[b] >= th && nov[b] >= nov[b - 1] && nov[b] > (b + 1 < nb ? nov[b + 1] : 0)) cand.push({ b: b, v: nov[b] });
    }
    cand.sort(function (x, y) { return y.v - x.v; });
    const out = [0];
    cand.forEach(function (c) {
      for (let i = 0; i < out.length; i++) if (Math.abs(out[i] - c.b) < minLen) return;
      if (nb - c.b < minLen) return;
      out.push(c.b);
    });
    out.sort(function (x, y) { return x - y; });
    return out;
  };

  // Groups sections that sound alike under the same letter. cents: one mean feature vector per section.
  T.cluster = function (cents, D) {
    const n = cents.length, lab = new Int32Array(n);
    let norm = 0;
    cents.forEach(function (c) { let s = 0; for (let d = 0; d < D; d++) s += c[d] * c[d]; norm += Math.sqrt(s); });
    norm = n ? norm / n : 1;
    const thr = 0.28 * norm;
    const reps = [];
    for (let i = 0; i < n; i++) {
      let best = -1, bd = Infinity;
      for (let j = 0; j < reps.length; j++) {
        let s = 0;
        for (let d = 0; d < D; d++) { const x = cents[i][d] - reps[j][d]; s += x * x; }
        s = Math.sqrt(s);
        if (s < bd) { bd = s; best = j; }
      }
      if (best >= 0 && bd < thr) lab[i] = best;
      else { reps.push(cents[i]); lab[i] = reps.length - 1; }
    }
    return lab;
  };
})(window.W = window.W || {});
