/* WATW synth models, part 1: struck, plucked, FM and tonewheel/wind-table instruments.
   Every model is { def, init(S, v, P, note, vel), ctl(S, v), run(S, v, n) }:
   init runs at note-on, ctl once per control tick (v.freq, v.bri, v.t ... are fresh), run renders n samples ADDING into S.vb
   (and S.vs when v.stereo). `def` lists the preset parameters of the model with their defaults. */

import {
  TAU, SIN, sinCyc, clamp, sat, noiseFill, rnd, svfSet, svfBand, svfBandAdd, tableAdd,
  resSet, resRetune, resTick, resRun, RB, burstInit, burstRun,
} from './synth-dsp.mjs';

export const TL = 1024;
const INV_TAU = 1 / TAU;
const SF = new Float64Array(64), SA = new Float64Array(64), ST = new Float64Array(64);

// ---- piano: modal string model ------------------------------------------------------------------------------------------
// Inharmonic partials (f_k = k f0 sqrt(1 + B k^2)), hammer-position comb, velocity-dependent hammer low-pass, register-
// dependent decay, pairs of slightly detuned strings for the low partials (beating / double decay) and a hammer-noise knock.
const piano = {
  def: { inh: 1, t60: 9, dk: 0.9, pos: 0.12, tilt: 0.35, hard: 1, nz: 0.5, det: 1.3, d2: 0.5, pairs: 8, level: 0.5 },

  init(S, v, P, note) {
    const f = v.f, sr = S.sr, f0 = v.f0, vl = v.vl;
    const B = P.inh * clamp(6e-5 * Math.pow(2, (note - 21) / 18), 2e-5, 0.02);
    const t60 = clamp(P.t60 * Math.pow(2, -(note - 60) / 20), 0.8, 40);
    const fcH = P.hard * (700 + 7000 * vl * vl);
    let K = 0, e2 = 0;
    for (let k = 1; K < 26; k++) {
      const fk = f0 * k * Math.sqrt(1 + B * k * k);
      if (fk > 0.45 * sr || fk > 16000) break;
      const x = fk / fcH;
      const a = Math.abs(Math.sin(Math.PI * k * P.pos)) / Math.pow(k, P.tilt) / (1 + x * x);
      SF[K] = fk; SA[K] = a; ST[K] = t60 / (1 + P.dk * fk / 1000);
      e2 += a * a; K++;
    }
    if (K === 0) { SF[0] = f0; SA[0] = 1; ST[0] = t60; e2 = 1; K = 1; }
    if (e2 < 1e-12) { SA[0] = 1; e2 = 1; }
    const sc = P.level / Math.sqrt(e2), cb = S.CB;
    let nr = 0;
    for (let j = 0; j < K; j++) resSet(f, RB, nr++, TAU * SF[j] / sr, Math.pow(10, -3 / (ST[j] * sr)), SA[j] * sc, cb);
    const nd = Math.min(P.pairs, K, 32 - K);
    for (let j = 0; j < nd; j++) {
      const df = Math.pow(2, P.det * (1 + 0.15 * j) / 1200);
      resSet(f, RB, nr++, TAU * SF[j] * df / sr, Math.pow(10, -3 / (ST[j] * 2.3 * sr)), SA[j] * sc * P.d2, cb);
    }
    v.i[2] = nr;
    f[1] = 3e-4; f[4] = 1;
    burstInit(v, sr, 1500 + 2500 * vl, 1.2, P.nz * (0.01 + 0.07 * vl), 0.004, 0.035);
  },

  ctl(S, v) {
    const f = v.f;
    v.i[2] = resTick(f, RB, v.i[2], f[1]);
    if (v.i[2] === 0 && v.i[1] <= 0) { v.done = true; return; }
    const ratio = v.freq / v.f0;
    if (Math.abs(ratio - f[4]) > 1e-6) { resRetune(f, RB, v.i[2], ratio); f[4] = ratio; }
  },

  run(S, v, n) {
    resRun(v.f, RB, v.i[2], S.vb, n);
    burstRun(S, v, n);
  },
};

// ---- modal: struck bars, bells, drums (resonator bank with optional pitch glide and tremolo) ------------------------------
const modal = {
  def: {
    ratios: [1, 2.76, 5.4], amps: [1, 0.5, 0.25], t60s: null, t60: 2, regk: 0.5, vt: 0.6,
    click: 0.2, clickF: 3000, clickT: 0.004, trem: 0, tremRate: 5, glide: 0, glideT: 0.08, det: 0, level: 0.5,
  },

  init(S, v, P, note) {
    const f = v.f, sr = S.sr, f0 = v.f0, vl = v.vl, R = P.ratios, A = P.amps, Tm = P.t60s;
    const reg = Math.pow(2, -(note - 60) / 12 * P.regk);
    let K = 0, e2 = 0;
    for (let j = 0; j < R.length && K < 30; j++) {
      const fj = f0 * R[j];
      if (fj > 0.45 * sr || fj > 18000) continue;
      const a = A[j] * Math.pow(vl, P.vt * j);
      SF[K] = fj; SA[K] = a; ST[K] = Math.max(0.03, P.t60 * (Tm ? Tm[j] : 1) * reg);
      e2 += a * a; K++;
    }
    if (K === 0) { SF[0] = Math.min(f0, 0.4 * sr); SA[0] = 1; ST[0] = 0.2; e2 = 1; K = 1; }
    const sc = P.level / Math.sqrt(e2), cb = S.CB;
    let nr = 0;
    for (let j = 0; j < K; j++) resSet(f, RB, nr++, TAU * SF[j] / sr, Math.pow(10, -3 / (ST[j] * sr)), SA[j] * sc, cb);
    if (P.det > 0) {
      const df = Math.pow(2, P.det / 1200);
      for (let j = 0; j < Math.min(3, K) && nr < 32; j++) {
        resSet(f, RB, nr++, TAU * SF[j] * df / sr, Math.pow(10, -3 / (ST[j] * 0.9 * sr)), SA[j] * sc * 0.8, cb);
      }
    }
    v.i[2] = nr;
    f[1] = 3e-4; f[4] = 1;
    f[6] = 1; f[7] = Math.pow(0.001, S.dt / Math.max(P.glideT * 4, 0.005));
    f[5] = rnd(v.i);
    if (P.click > 0) burstInit(v, sr, P.clickF * (0.7 + 0.6 * vl), 1.0, P.click * (0.02 + 0.2 * vl), P.clickT, P.clickT * 8);
  },

  ctl(S, v) {
    const f = v.f, P = v.P;
    v.i[2] = resTick(f, RB, v.i[2], f[1]);
    if (v.i[2] === 0 && v.i[1] <= 0) { v.done = true; return; }
    let ratio = v.freq / v.f0;
    if (P.glide) { ratio *= 1 + P.glide * f[6]; f[6] *= f[7]; if (f[6] < 1e-3) f[6] = 0; }
    if (Math.abs(ratio - f[4]) > 1e-6) { resRetune(f, RB, v.i[2], ratio); f[4] = ratio; }
    if (P.trem) {
      f[5] += P.tremRate * S.dt; if (f[5] >= 1) f[5] -= 1;
      v.gm = 1 - P.trem * (0.5 - 0.5 * sinCyc(f[5]));
    }
  },

  run(S, v, n) {
    resRun(v.f, RB, v.i[2], S.vb, n);
    burstRun(S, v, n);
  },
};

// ---- fm: two parallel modulators on a sine carrier (electric pianos, bells, metallic pads) -----------------------------------
const fm = {
  def: {
    cr: 1, r1: 1, i1: 1.5, tau1: 0.8, fl1: 0.1, r2: 14, i2: 0.8, tau2: 0.05, fl2: 0, vk: 0.7, level: 0.5,
    lfo: 0, lfoRate: 0.3,
  },

  init(S, v, P) {
    const f = v.f;
    f[0] = rnd(v.i); f[1] = rnd(v.i); f[2] = rnd(v.i);
    f[10] = 1; f[11] = 1;
    f[12] = Math.exp(-S.dt / Math.max(P.tau1, 1e-3)); f[13] = Math.exp(-S.dt / Math.max(P.tau2, 1e-3));
    f[14] = P.fl1; f[15] = P.fl2;
    const vs = (1 - P.vk) + P.vk * Math.pow(v.vl, 1.2);
    f[16] = P.i1 * vs; f[17] = P.i2 * vs;
    f[6] = f[16]; f[7] = f[17];
    f[18] = P.r1; f[19] = P.r2; f[20] = P.cr;
  },

  ctl(S, v) {
    const f = v.f, P = v.P, sr = S.sr, fr = v.freq, ph = S.dt / S.CB;
    f[3] = fr * f[20] / sr;
    f[4] = fr * f[18] / sr;
    f[5] = fr * f[19] / sr;
    f[10] *= f[12]; f[11] *= f[13];
    let t1 = (f[14] + (1 - f[14]) * f[10]) * f[16], t2 = (f[15] + (1 - f[15]) * f[11]) * f[17];
    if (P.lfo) { f[21] += P.lfoRate * S.dt; if (f[21] >= 1) f[21] -= 1; t1 *= 1 + P.lfo * sinCyc(f[21]); }
    if (f[4] > 0.45) t1 = 0;
    if (f[5] > 0.45) t2 = 0;
    f[8] = (t1 - f[6]) * ph / S.dt;
    f[9] = (t2 - f[7]) * ph / S.dt;
    if (f[10] < 1e-4 && f[11] < 1e-4 && f[14] === 0 && f[15] === 0 && P.sus < 1e-3 && v.lvl < 1e-4) v.done = true;
  },

  run(S, v, n) {
    const f = v.f, vb = S.vb;
    let pc = f[0], pm1 = f[1], pm2 = f[2], i1 = f[6], i2 = f[7];
    const ic = f[3], im1 = f[4], im2 = f[5], d1 = f[8], d2 = f[9], amp = v.P.level;
    for (let k = 0; k < n; k++) {
      const m = (i1 * sinCyc(pm1) + i2 * sinCyc(pm2)) * INV_TAU;
      vb[k] += amp * sinCyc(pc + m);
      pc += ic; if (pc >= 1) pc -= 1;
      pm1 += im1; if (pm1 >= 1) pm1 -= 1;
      pm2 += im2; if (pm2 >= 1) pm2 -= 1;
      i1 += d1; i2 += d2;
    }
    f[0] = pc; f[1] = pm1; f[2] = pm2; f[6] = i1; f[7] = i2;
  },
};

// ---- pluck: Karplus-Strong string with fractional delay, tuned one-pole damping and optional body/distortion/buzz ------------
// The loop damping filter is solved in closed form so the 5 kHz partial decays `tr` times faster than the fundamental, and
// its phase delay is subtracted from the loop length so the pitch stays exact.
function pluckCoefs(S, v, P) {
  const f = v.f, sr = S.sr, fr = v.freq, t60 = f[6];
  const w0 = TAU * fr / sr, wh = Math.min(TAU * P.hf / sr, 3.0);
  const lg = 3 / (fr * t60);
  const rho2 = Math.pow(10, -2 * lg * (1 / P.tr - 1));
  let p = 0;
  if (rho2 < 0.9999) {
    const c = (1 - rho2 * Math.cos(wh)) / (1 - rho2);
    p = c - Math.sqrt(Math.max(c * c - 1, 0));
  }
  // A one-pole loop filter can not lose less than it takes to damp the highs: cap p so |H(w0)| >= 10^-lg and the loop
  // gain g stays <= 1 (a gain above 1 at DC would make the loop ring a DC offset forever).
  const q = Math.max((Math.pow(10, 2 * lg) - 1) / (2 * (1 - Math.cos(w0))), 1e-6);
  const b = 2 + 1 / q;
  p = clamp(Math.min(p, 0.5 * (b - Math.sqrt(b * b - 4))), 0, 0.97);
  const h0 = (1 - p) / Math.sqrt(1 - 2 * p * Math.cos(w0) + p * p);
  f[3] = p;
  f[4] = Math.min(Math.pow(10, -lg) / h0, 0.9995);
  f[7] = Math.atan2(p * Math.sin(w0), 1 - p * Math.cos(w0)) / w0;
}

const pluck = {
  def: {
    t60: 4, regk: 0.5, tr: 0.1, hf: 4000, pos: 0.2, nz: 0.3, lp: 0.3,
    bodyF: 0, bodyQ: 2, bodyG: 0, dist: 0, buzz: 0, level: 0.5,
  },

  init(S, v, P, note) {
    const f = v.f, sr = S.sr, size = S.dlSize, vl = v.vl;
    if (!v.dl || v.dl.length !== size) v.dl = new Float32Array(size); else v.dl.fill(0);
    f[6] = clamp(P.t60 * Math.pow(2, -(note - 60) / 12 * P.regk), 0.05, 60);
    f[5] = v.f0;
    pluckCoefs(S, v, P);
    f[0] = clamp(sr / v.f0 - f[7], 2, size - 4);
    f[1] = 0;
    f[16] = 1;
    f[18] = Math.pow(10, -3 * S.dt / f[6]);
    f[17] = P.dist ? P.dist * (0.6 + 0.8 * vl) : 0;
    if (P.bodyG > 0) svfSet(f, 8, P.bodyF, P.bodyQ, sr);

    const dl = v.dl, mask = size - 1, w0 = size;
    const Nc = Math.ceil(f[0]) + 2;
    const pk = Math.max(2, clamp(P.pos, 0.03, 0.5) * Nc);
    const a = clamp(1 - P.lp + P.lp * vl, 0.05, 1);
    const lo = -pk / (Nc - pk);
    let y = 0, mean = 0, mx = 1e-9;
    for (let j = 0; j < Nc; j++) {
      const r = rnd(v.i) * 2 - 1;
      const x = (1 - P.nz) * (j < pk ? 1 : lo) + P.nz * r;
      y += a * (x - y);
      dl[(w0 - Nc + j) & mask] = y;
      mean += y;
    }
    mean /= Nc;
    for (let j = 0; j < Nc; j++) {
      const idx = (w0 - Nc + j) & mask;
      const s = dl[idx] - mean;
      dl[idx] = s;
      if (Math.abs(s) > mx) mx = Math.abs(s);
    }
    const sc = P.level / mx;
    for (let j = 0; j < Nc; j++) dl[(w0 - Nc + j) & mask] *= sc;
    v.i[2] = w0;
  },

  ctl(S, v) {
    const f = v.f, P = v.P, sr = S.sr;
    if (Math.abs(v.freq / f[5] - 1) > 0.002) { f[5] = v.freq; pluckCoefs(S, v, P); }
    const Nt = clamp(sr / v.freq - f[7], 2, S.dlSize - 4);
    f[1] = (Nt - f[0]) / S.CB;
    f[16] *= f[18];
    if (f[16] < 3e-4) v.done = true;
  },

  run(S, v, n) {
    const f = v.f, P = v.P, dl = v.dl, mask = dl.length - 1, t1 = S.t1, vb = S.vb;
    let N = f[0], ylp = f[2], w = v.i[2];
    const dN = f[1], p = f[3], g = f[4], omp = 1 - p, bz = P.buzz;
    if (bz > 0) {
      for (let i = 0; i < n; i++) {
        const pos = w - N, i0 = pos | 0, fr = pos - i0;
        const a = dl[i0 & mask];
        ylp = omp * (a + fr * (dl[(i0 + 1) & mask] - a)) + p * ylp;
        let out = ylp * g;
        out += bz * (sat(out * 5) * 0.2 - out);
        dl[w & mask] = out;
        t1[i] = ylp;
        w++; N += dN;
      }
    } else {
      for (let i = 0; i < n; i++) {
        const pos = w - N, i0 = pos | 0, fr = pos - i0;
        const a = dl[i0 & mask];
        ylp = omp * (a + fr * (dl[(i0 + 1) & mask] - a)) + p * ylp;
        dl[w & mask] = ylp * g;
        t1[i] = ylp;
        w++; N += dN;
      }
    }
    f[0] = N; f[2] = ylp;
    if (w > 1073741824) w -= 1073741824;
    v.i[2] = w;
    const drive = f[17];
    if (drive > 0) {
      const comp = 1 / sat(drive * 0.5);
      for (let i = 0; i < n; i++) t1[i] = sat(t1[i] * drive) * comp * 0.5;
    }
    if (P.bodyG > 0) svfBandAdd(f, 8, t1, vb, n, P.bodyG);
    for (let i = 0; i < n; i++) vb[i] += t1[i];
  },
};

// ---- organ: drawbar additive wavetable (a 2-period table so the 16' and 5-1/3' drawbars are integer harmonics) --------------
function buildOrgan(t, P, f0, sr) {
  const mults = [0.5, 1.5, 1, 2, 3, 4, 5, 6, 8];
  const amps = new Float64Array(17);
  for (let i = 0; i < 9; i++) {
    const l = P.bars[i];
    if (!(l > 0) || mults[i] * f0 > 0.45 * sr) continue;
    amps[Math.round(mults[i] * 2)] += Math.pow(10, -(8 - l) * 3 / 20);
  }
  let mx = 1e-9;
  for (let j = 0; j < TL; j++) {
    let s = 0;
    for (let m = 1; m <= 16; m++) if (amps[m]) s += amps[m] * SIN[(j * m * 2) & 2047];
    t[j] = s;
    if (Math.abs(s) > mx) mx = Math.abs(s);
  }
  for (let j = 0; j < TL; j++) t[j] /= mx;
}

const organ = {
  def: {
    bars: [0, 0, 8, 0, 0, 0, 0, 0, 0], click: 0.5, perc: 0, percH: 3, percTau: 0.25, rot: 0, rotRate: 6.5,
    level: 0.4,
  },

  init(S, v, P, note) {
    const f0 = v.f0, sr = S.sr, f = v.f;
    v.tbl = S.table(P.id + ':' + note, TL, (t) => buildOrgan(t, P, f0, sr));
    f[0] = rnd(v.i);
    f[5] = P.perc;
    f[6] = Math.exp(-S.dt / Math.max(P.percTau, 0.01));
    f[7] = rnd(v.i);
    if (P.click > 0) burstInit(v, sr, 2400, 0.9, P.click * 0.08, 0.0025, 0.012);
  },

  ctl(S, v) {
    const f = v.f, P = v.P;
    f[1] = v.freq / (2 * S.sr);
    if (f[5] > 1e-4) {
      f[4] = v.freq * P.percH / S.sr;
      f[5] *= f[6];
    }
    if (P.rot) {
      f[7] += P.rotRate * S.dt; if (f[7] >= 1) f[7] -= 1;
      v.gm = 1 - P.rot * (0.5 - 0.5 * sinCyc(f[7]));
    }
  },

  run(S, v, n) {
    const f = v.f, vb = S.vb, lv = v.P.level;
    tableAdd(f, 0, v.tbl, TL, vb, n, f[1], lv);
    const pa = f[5];
    if (pa > 1e-4) {
      let ph = f[3];
      const inc = f[4], a = pa * lv;
      for (let i = 0; i < n; i++) { vb[i] += a * sinCyc(ph); ph += inc; if (ph >= 1) ph -= 1; }
      f[3] = ph;
    }
    burstRun(S, v, n);
  },
};

// ---- reed / pipe: wavetable tone + breath noise + velocity-dependent low-pass --------------------------------------------
function buildReed(t, P, f0, sr) {
  const H = Math.max(1, Math.min(64, Math.floor(0.45 * sr / f0)));
  const amps = new Float64Array(H + 1);
  for (let h = 1; h <= H; h++) {
    let a;
    if (P.harm) a = h <= P.harm.length ? P.harm[h - 1] : 0;
    else {
      a = (h & 1 ? P.odd : P.even) * Math.pow(h, -P.roll);
      if (P.forms) {
        const fh = h * f0;
        for (let q = 0; q < P.forms.length; q++) { const F = P.forms[q], x = (fh - F[0]) / F[1]; a *= 1 + F[2] * Math.exp(-x * x); }
      }
    }
    amps[h] = a;
  }
  let mx = 1e-9;
  for (let j = 0; j < TL; j++) {
    let s = 0;
    for (let h = 1; h <= H; h++) if (amps[h]) s += amps[h] * SIN[(j * h * 2) & 2047];
    t[j] = s;
    if (Math.abs(s) > mx) mx = Math.abs(s);
  }
  for (let j = 0; j < TL; j++) t[j] /= mx;
}

function makeTone(def) {
  return {
    def,

    init(S, v, P, note) {
      const f = v.f, sr = S.sr;
      v.tbl = S.table(P.id + ':' + note, TL, (t) => buildReed(t, P, v.f0, sr));
      f[0] = rnd(v.i); f[3] = rnd(v.i); f[16] = rnd(v.i);
      svfSet(f, 8, v.f0 * P.nzF, P.nzQ, sr);
      if (P.chiff > 0) burstInit(v, sr, v.f0 * P.chiffF, 1.5, P.chiff * (0.4 + 0.6 * v.vl), P.chiffT, P.chiffT * 6);
    },

    ctl(S, v) {
      const f = v.f, P = v.P, sr = S.sr;
      f[1] = v.freq / sr;
      if (P.det) f[4] = v.freq * Math.pow(2, P.det / 1200) / sr;
      if (P.sub) f[17] = v.freq * 0.5 / sr;
      const fc = v.freq * (P.lp + P.bri * v.vl * v.bri * (1 + 0.5 * v.prs));
      const x = TAU * Math.min(fc, 0.45 * sr) / sr;
      f[5] = x / (1 + x);
      f[6] = P.nz * (0.35 + 0.65 * Math.exp(-v.t / 0.18)) * (0.5 + 0.5 * v.vl);
      if (f[6] > 1e-4) svfSet(f, 8, v.freq * P.nzF, P.nzQ, sr);
    },

    run(S, v, n) {
      const f = v.f, P = v.P, vb = S.vb, t1 = S.t1, t2 = S.t2;
      t1.fill(0, 0, n);
      tableAdd(f, 0, v.tbl, TL, t1, n, f[1], 1);
      if (P.det) tableAdd(f, 3, v.tbl, TL, t1, n, f[4], 1);
      if (P.sub) tableAdd(f, 16, v.tbl, TL, t1, n, f[17], P.sub);
      const k = f[5], lv = P.level;
      let y = f[2];
      for (let i = 0; i < n; i++) { y += k * (t1[i] - y); vb[i] += lv * y; }
      f[2] = y;
      const nz = f[6];
      if (nz > 1e-4) {
        noiseFill(v.i, 0, t2, n, 1);
        svfBand(f, 8, t2, n);
        const a = 3 * nz * lv;
        for (let i = 0; i < n; i++) vb[i] += a * t2[i];
      }
      burstRun(S, v, n);
    },
  };
}

const reed = makeTone({
  odd: 1, even: 0.6, roll: 1, forms: null, harm: null, nz: 0.05, nzF: 2.5, nzQ: 1.5, lp: 3, bri: 14, det: 0, sub: 0,
  chiff: 0, chiffF: 3, chiffT: 0.03, level: 0.45,
});

const pipe = makeTone({
  odd: 1, even: 1, roll: 1, forms: null, harm: [1, 0.12, 0.04], nz: 0.1, nzF: 2, nzQ: 2.5, lp: 4, bri: 6, det: 0, sub: 0,
  chiff: 0.3, chiffF: 3, chiffT: 0.035, level: 0.45,
});

export const MODELS_A = { piano, modal, fm, pluck, organ, reed, pipe };
