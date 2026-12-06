/* WATW synth: synthesized GM drum kit. One model ("drum") renders every percussion sound from a recipe made of up to
   two swept sine tones, a filtered-noise part (single hit, burst train or amplitude-modulated), a modal resonator bank
   and a stick click. drumRecipe(kitProgram, note) returns the recipe for a note of one of the kits:
   0 standard, 8 room, 16 power, 24 electronic, 25 TR-808, 32 jazz, 40 brush (unknown programs fall back to standard). */

import {
  TAU, sinCyc, noiseFill, svfSet, svfLow, svfHigh, svfBand, resSet, resTick, resRun, RB, burstInit, burstRun,
} from './synth-dsp.mjs';

const K = 296;

function tone(f, o, kk, n, vb, isr) {
  let ph = f[o], s = f[o + 1], e = f[o + 2];
  const sw = f[K + 2 * kk], da = f[K + 1 + 2 * kk], fs = f[K + 4 + 2 * kk], fe = f[K + 5 + 2 * kk], lv = f[K + 8 + kk];
  const d = fs - fe;
  for (let i = 0; i < n; i++) {
    ph += (fe + d * s) * isr; if (ph >= 1) ph -= 1;
    vb[i] += lv * e * sinCyc(ph);
    s *= sw; e *= da;
  }
  f[o] = ph; f[o + 1] = s; f[o + 2] = e;
}

const drum = {
  def: {
    t1f: 0, t1e: 0, t1s: 0.03, t1a: 0.1, t1l: 0, ph1: 0,
    t2f: 0, t2e: 0, t2s: 0.03, t2a: 0.05, t2l: 0,
    nm: 0, nf: 3000, nq: 0.8, nl: 0, nat: 0, nd: 0.05, nb: 1, nsp: 0.01, ntl: 0, am: 0, amd: 0,
    mf: 0, mr: null, ma: null, mt: 0.3, mtx: 0.1, ml: 0,
    ck: 0, ckf: 3000, ckt: 0.003,
    dur: 0.3, level: 1,
  },

  init(S, v, P) {
    const f = v.f, sr = S.sr, vl = v.vl;
    if (P.t1l > 0) {
      f[0] = P.ph1; f[1] = 1; f[2] = 1;
      f[K] = Math.exp(-1 / (Math.max(P.t1s, 1e-3) * sr)); f[K + 1] = Math.exp(-1 / (P.t1a * sr));
      f[K + 4] = P.t1f * (0.88 + 0.24 * vl); f[K + 5] = P.t1e; f[K + 8] = P.t1l * P.level;
    }
    if (P.t2l > 0) {
      f[3] = P.ph1; f[4] = 1; f[5] = 1;
      f[K + 2] = Math.exp(-1 / (Math.max(P.t2s, 1e-3) * sr)); f[K + 3] = Math.exp(-1 / (P.t2a * sr));
      f[K + 6] = P.t2f * (0.88 + 0.24 * vl); f[K + 7] = P.t2e; f[K + 9] = P.t2l * P.level;
    }
    if (P.nm) {
      svfSet(f, 8, P.nf * (0.75 + 0.5 * vl), P.nq, sr);
      f[15] = P.nb;
      f[17] = P.nat > 0 ? 1 : 0;
      f[18] = Math.exp(-1 / (P.nd * sr));
      f[19] = Math.exp(-1 / ((P.ntl || P.nd) * sr));
      f[20] = P.nat > 0 ? Math.exp(-1 / (P.nat * sr)) : 0;
      f[21] = P.nsp * sr;
      f[22] = P.am / sr;
      f[K + 10] = P.nl * P.level;
    }
    if (P.mr && P.ml > 0) {
      let nr = 0;
      for (let j = 0; j < P.mr.length && nr < 32; j++) {
        const fj = P.mf * P.mr[j];
        if (fj > 0.45 * sr) continue;
        const t60 = Math.max(0.02, P.mt / (1 + P.mtx * (P.mr[j] - 1)));
        const a = (P.ma ? P.ma[j] : 1 / (1 + 0.12 * j)) * P.ml * P.level;
        resSet(f, RB, nr++, TAU * fj / sr, Math.pow(10, -3 / (t60 * sr)), a, S.CB);
      }
      v.i[2] = nr;
    }
    if (P.ck > 0) burstInit(v, sr, P.ckf, 1.0, P.ck * (0.05 + 0.2 * vl) * P.level, P.ckt, P.ckt * 6);
  },

  ctl(S, v) {
    if (v.i[2] > 0) v.i[2] = resTick(v.f, RB, v.i[2], 3e-4);
    if (v.t > v.P.dur) v.done = true;
  },

  run(S, v, n) {
    const f = v.f, P = v.P, vb = S.vb, isr = 1 / S.sr;
    if (P.t1l > 0) tone(f, 0, 0, n, vb, isr);
    if (P.t2l > 0) tone(f, 3, 1, n, vb, isr);
    if (P.nm) {
      const t1 = S.t1;
      noiseFill(v.i, 0, t1, n, 1);
      if (P.nm === 1) svfBand(f, 8, t1, n); else if (P.nm === 2) svfHigh(f, 8, t1, n); else svfLow(f, 8, t1, n);
      let e = f[6], cnt = f[7], left = f[15], g = f[17], ap = f[16];
      const dB = f[18], dT = f[19], a1 = f[20], sp = f[21], ai = f[22], amd = P.amd, lv = f[K + 10];
      let dc = left > 0 ? dB : dT;
      for (let i = 0; i < n; i++) {
        if (cnt <= 0 && left > 0) { e = 1; left--; cnt = sp; dc = left > 0 ? dB : dT; }
        cnt--;
        let y = t1[i] * e;
        if (g > 1e-4) { y *= 1 - g; g *= a1; }
        if (amd > 0) { y *= 1 - amd + amd * (0.5 + 0.5 * sinCyc(ap)); ap += ai; if (ap >= 1) ap -= 1; }
        vb[i] += lv * y;
        e *= dc;
      }
      f[6] = e; f[7] = cnt; f[15] = left; f[16] = ap; f[17] = g;
    }
    if (v.i[2] > 0) resRun(f, RB, v.i[2], vb, n);
    burstRun(S, v, n);
  },
};

export const DRUM_MODEL = drum;
export const DRUM_DEFAULTS = drum.def;

// ---- kit styles ------------------------------------------------------------------------------------------------------------
const MET = [1, 1.4471, 1.617, 1.9265, 2.5028, 2.6637, 3.1, 3.74, 4.37, 5.1];
const CRASH = [1, 1.19, 1.41, 1.62, 1.83, 2.07, 2.31, 2.62, 2.93, 3.34, 3.77, 4.31, 4.83, 5.4];
const RIDE = [1, 1.48, 1.93, 2.41, 3.12, 3.78, 4.6];
const BELL = [1, 2.31, 3.37, 4.93, 6.1];

const STD = {
  kick: { f: 135, fe: 52, sw: 0.035, d: 0.17, click: 0.25, sub: 0.35 },
  snare: { f: 190, d: 0.07, tone: 0.6, nl: 1, nd: 0.11, nf: 2200, brush: 0 },
  tom: { s: 1, d: 1, sw: 0.03, pure: 0 },
  hat: { nf: 7500, cd: 0.02, pd: 0.03, od: 0.28, ml: 0.25, nl: 1, mf: 2700 },
  cym: { d: 1, nl: 1, ml: 1 },
  clap: { nf: 1500, nb: 4, nsp: 0.011, nd: 0.006, tail: 0.09, nl: 1.2, nq: 1 },
  cow: { f: 562, r: 1.504, d: 0.45 },
  rev: 1, gain: 1,
};

function kit(over) {
  const o = {};
  for (const k in STD) {
    const s = STD[k];
    o[k] = s !== null && typeof s === 'object' ? Object.assign({}, s, over[k]) : (k in over ? over[k] : s);
  }
  return o;
}

const KITS = {
  0: kit({}),
  8: kit({
    kick: { f: 125, fe: 48, d: 0.22, click: 0.2 }, snare: { f: 180, nd: 0.15, d: 0.09 }, tom: { s: 0.9, d: 1.25 },
    hat: { od: 0.34 }, cym: { d: 1.25 }, rev: 2.1,
  }),
  16: kit({
    kick: { f: 120, fe: 42, sw: 0.04, d: 0.27, click: 0.4, sub: 0.45 }, snare: { f: 172, d: 0.1, tone: 0.8, nd: 0.2, nl: 1.2, nf: 1900 },
    tom: { s: 0.88, d: 1.3 }, hat: { nl: 1.15, od: 0.34 }, cym: { d: 1.2, nl: 1.2 }, rev: 1.3, gain: 1.1,
  }),
  24: kit({
    kick: { f: 175, fe: 48, sw: 0.025, d: 0.21, click: 0.12, sub: 0.2 }, snare: { f: 215, d: 0.06, tone: 0.45, nd: 0.16, nf: 1500, nl: 1.1 },
    tom: { s: 1.05, d: 1.2, sw: 0.045, pure: 1 }, hat: { nf: 9000, ml: 0, nl: 1.2, cd: 0.025, od: 0.25 }, cym: { ml: 0, nl: 1.2 },
    clap: { nf: 1200, nb: 3, nsp: 0.009, nd: 0.005, tail: 0.14, nq: 1.4 }, rev: 0.9,
  }),
  25: kit({
    kick: { f: 150, fe: 45, sw: 0.03, d: 0.75, click: 0.07, sub: 0 }, snare: { f: 180, d: 0.1, tone: 0.55, nd: 0.15, nf: 2000, nl: 1.1 },
    tom: { s: 0.95, d: 1.35, sw: 0.05, pure: 1 }, hat: { nf: 8200, ml: 0.3, cd: 0.022, od: 0.3 }, cym: { d: 0.8 },
    clap: { nf: 1300, nb: 4, nsp: 0.0105, nd: 0.0055, tail: 0.1, nq: 1.3 }, cow: { f: 540, r: 1.48, d: 0.4 }, rev: 0.8,
  }),
  32: kit({
    kick: { f: 160, fe: 68, sw: 0.03, d: 0.1, click: 0.35, sub: 0.2 }, snare: { f: 200, d: 0.06, tone: 0.5, nl: 0.8, nd: 0.09 },
    tom: { s: 1.25, d: 0.8 }, hat: { cd: 0.024, nl: 0.9 }, cym: { d: 0.85, nl: 0.9 }, rev: 1, gain: 0.95,
  }),
  40: kit({
    kick: { f: 110, fe: 58, d: 0.09, click: 0.05, sub: 0.3 }, snare: { f: 185, brush: 1 },
    tom: { s: 1, d: 0.75 }, hat: { nl: 0.55, ml: 0.15, od: 0.2 }, cym: { d: 0.9, nl: 0.7, ml: 0.7 }, rev: 1.3, gain: 0.95,
  }),
};

export const DRUM_KITS = Object.keys(KITS).map(Number);

// [pan, reverb multiplier] per note
const INFO = {
  35: [0, 0.4], 36: [0, 0.4], 37: [0.15, 1], 38: [0, 1.2], 39: [-0.1, 1.2], 40: [0, 1.2], 41: [0.55, 1], 42: [0.3, 0.5],
  43: [0.4, 1], 44: [0.3, 0.5], 45: [0.2, 1], 46: [0.3, 0.7], 47: [0, 1], 48: [-0.2, 1], 49: [-0.5, 0.9], 50: [-0.4, 1],
  51: [0.5, 0.8], 52: [0.4, 0.9], 53: [0.45, 0.8], 54: [-0.3, 0.9], 55: [-0.4, 0.9], 56: [0.25, 0.8], 57: [-0.35, 0.9],
  58: [0.3, 1], 59: [0.35, 0.8], 60: [-0.3, 1], 61: [-0.4, 1], 62: [0.3, 1], 63: [0.4, 1], 64: [0.5, 1], 65: [-0.45, 1],
  66: [-0.55, 1], 67: [0.4, 1], 68: [0.5, 1], 69: [-0.25, 1], 70: [0.25, 1], 71: [-0.2, 1], 72: [-0.2, 1], 73: [0.2, 1],
  74: [0.2, 1], 75: [-0.1, 1], 76: [-0.3, 1], 77: [-0.4, 1], 78: [0.3, 1], 79: [0.3, 1], 80: [0.1, 1.2], 81: [0.1, 1.2],
  82: [0.2, 1], 83: [-0.2, 1.2], 84: [0.3, 1.3], 85: [-0.15, 1], 86: [0, 1], 87: [0, 1],
};

// Per-note loudness trims measured against the target peak levels (see tests/synth.test.cjs for the level check).
const DG = {
  35: 0.939, 36: 0.909, 37: 1.34, 38: 0.961, 39: 2.75, 40: 0.956, 41: 0.792, 42: 0.919, 43: 0.789, 44: 0.75, 45: 0.789,
  46: 0.559, 47: 0.803, 48: 0.818, 49: 1.2, 50: 0.821, 51: 1.29, 52: 0.825, 53: 1.02, 54: 0.765, 55: 1.02, 56: 1.28,
  57: 1.2, 58: 0.869, 59: 1.28, 60: 0.727, 61: 0.701, 62: 0.874, 63: 0.668, 64: 0.652, 65: 0.93, 66: 0.931, 67: 1.1,
  68: 1.1, 69: 1.21, 70: 1.54, 71: 0.78, 72: 0.655, 73: 2.83, 74: 2.03, 75: 0.907, 76: 0.976, 77: 0.892, 78: 0.637,
  79: 0.555, 80: 1.71, 81: 0.888, 82: 1.71, 83: 0.616, 84: 0.804, 85: 1.48, 86: 0.946, 87: 0.78,
};

const GROUPS = { 42: 1, 44: 1, 46: 1, 71: 2, 72: 2, 73: 3, 74: 3, 78: 4, 79: 4, 80: 5, 81: 5 };

function kick(k, note) {
  const o = k.kick, s = note === 35 ? 0.93 : 1;
  return {
    t1f: o.f * s, t1e: o.fe * s, t1s: o.sw, t1a: o.d, t1l: 1, ph1: 0.25,
    t2f: 62 * s, t2e: 50 * s, t2s: 0.01, t2a: o.d * 1.4, t2l: o.sub,
    ck: o.click, ckf: 3200, ckt: 0.0025,
  };
}

function snare(k, note) {
  const o = k.snare, e = note === 40;
  if (o.brush) {
    return e
      ? { nm: 1, nf: 3800, nq: 0.6, nl: 1.1, nat: 0.07, nd: 0.4 }
      : { nm: 1, nf: 4200, nq: 0.6, nl: 1.3, nat: 0.012, nd: 0.07, t1f: 185, t1e: 170, t1s: 0.02, t1a: 0.05, t1l: 0.25 };
  }
  return {
    t1f: o.f * 1.12, t1e: o.f * (e ? 1.1 : 1), t1s: 0.015, t1a: o.d, t1l: o.tone,
    t2f: o.f * 1.7, t2e: o.f * 1.7, t2a: o.d * 0.5, t2l: o.tone * 0.5,
    nm: 2, nf: o.nf * (e ? 1.15 : 1), nq: 0.7, nl: o.nl, nat: 0.0008, nd: o.nd * (e ? 1.15 : 1),
    ck: 0.15, ckf: 4500, ckt: 0.002,
  };
}

const TOMS = [41, 43, 45, 47, 48, 50], TOMF = [82, 98, 118, 140, 170, 205];

function tom(k, note) {
  const o = k.tom, idx = TOMS.indexOf(note), f = TOMF[idx] * o.s, d = (0.34 - 0.03 * idx) * o.d;
  return {
    t1f: f * (o.pure ? 1.35 : 1.55), t1e: f, t1s: o.sw, t1a: d, t1l: 1, ph1: 0.25,
    t2f: f * 1.58, t2e: f * 1.58, t2a: d * 0.4, t2l: o.pure ? 0 : 0.22,
    ck: o.pure ? 0.1 : 0.28, ckf: 2400, ckt: 0.003,
  };
}

function hat(k, note) {
  const o = k.hat, pedal = note === 44, d = note === 42 ? o.cd : pedal ? o.pd : o.od;
  return {
    nm: 2, nf: o.nf * (pedal ? 0.85 : 1), nq: 0.7, nl: o.nl * (pedal ? 0.8 : 1), nat: 0.0005, nd: d,
    mf: o.mf, mr: MET, mt: d * 5.5, mtx: 0.12, ml: o.ml,
  };
}

function cymbal(k, note) {
  const o = k.cym, d = o.d;
  switch (note) {
    case 49: case 57:
      return { mf: note === 57 ? 1780 : 1900, mr: CRASH, mt: 2.6 * d, mtx: 0.12, ml: 0.1 * o.ml, nm: 2, nf: 4800, nq: 0.7, nl: 0.55 * o.nl, nat: 0.0015, nd: 0.8 * d };
    case 51: case 59:
      return { mf: note === 59 ? 1320 : 1400, mr: RIDE, mt: 2.2 * d, mtx: 0.1, ml: 0.16 * o.ml, nm: 2, nf: 6200, nq: 0.7, nl: 0.25 * o.nl, nat: 0.001, nd: 0.25 * d };
    case 52:
      return { mf: 1500, mr: CRASH, mt: 2.0 * d, mtx: 0.1, ml: 0.08 * o.ml, nm: 2, nf: 3600, nq: 0.8, nl: 0.75 * o.nl, nat: 0.002, nd: 0.55 * d };
    case 53:
      return { mf: 820, mr: BELL, ma: [1, 0.7, 0.5, 0.35, 0.2], mt: 1.6 * d, mtx: 0.1, ml: 0.3 * o.ml, nm: 2, nf: 6500, nq: 0.7, nl: 0.1 * o.nl, nat: 0.001, nd: 0.12 };
    default:
      return { mf: 2600, mr: CRASH, mt: 1.0 * d, mtx: 0.15, ml: 0.1 * o.ml, nm: 2, nf: 5500, nq: 0.7, nl: 0.5 * o.nl, nat: 0.001, nd: 0.35 * d };
  }
}

function clap(k) {
  const o = k.clap;
  return { nm: 1, nf: o.nf, nq: o.nq, nl: o.nl, nb: o.nb, nsp: o.nsp, nd: o.nd, ntl: o.tail };
}

function perc(k, note) {
  switch (note) {
    case 37: return { t1f: 480, t1e: 420, t1s: 0.004, t1a: 0.025, t1l: 0.7, t2f: 1300, t2e: 1250, t2a: 0.012, t2l: 0.4, nm: 1, nf: 2500, nq: 1.2, nl: 0.6, nd: 0.008, ck: 0.3, ckf: 3000, ckt: 0.002 };
    case 39: return clap(k);
    case 54: return { nm: 2, nf: 6500, nq: 0.7, nl: 0.7, nat: 0.003, nd: 0.1, mf: 5200, mr: [1, 1.19, 1.43, 1.77], mt: 0.35, ml: 0.3 };
    case 56: return {
      mf: k.cow.f, mr: [1, k.cow.r, 2.09], ma: [1, 0.8, 0.25], mt: k.cow.d, mtx: 0.05, ml: 0.35, ck: 0.3, ckf: 2500, ckt: 0.002,
    };
    case 58: return { mf: 650, mr: [1, 1.77, 2.64, 3.5], mt: 0.8, ml: 0.3, nm: 1, nf: 3500, nq: 1.5, nl: 0.7, nat: 0.01, nd: 0.35, am: 62, amd: 0.9 };
    case 60: return { t1f: 480, t1e: 400, t1s: 0.015, t1a: 0.1, t1l: 1, t2f: 770, t2e: 650, t2a: 0.04, t2l: 0.3, nm: 1, nf: 3000, nq: 1.2, nl: 0.3, nd: 0.008 };
    case 61: return { t1f: 340, t1e: 285, t1s: 0.015, t1a: 0.12, t1l: 1, t2f: 540, t2e: 450, t2a: 0.05, t2l: 0.3, nm: 1, nf: 2600, nq: 1.2, nl: 0.3, nd: 0.008 };
    case 62: return { t1f: 390, t1e: 330, t1s: 0.01, t1a: 0.05, t1l: 1, nm: 1, nf: 2200, nq: 1.2, nl: 0.5, nd: 0.01, ck: 0.3, ckf: 2000, ckt: 0.003 };
    case 63: return { t1f: 370, t1e: 320, t1s: 0.02, t1a: 0.2, t1l: 1, t2f: 640, t2e: 560, t2a: 0.06, t2l: 0.25, nm: 1, nf: 2200, nq: 1.2, nl: 0.4, nd: 0.01 };
    case 64: return { t1f: 235, t1e: 200, t1s: 0.02, t1a: 0.24, t1l: 1, t2f: 400, t2e: 350, t2a: 0.07, t2l: 0.25, nm: 1, nf: 1800, nq: 1.2, nl: 0.4, nd: 0.01 };
    case 65: case 66: {
      const hi = note === 65;
      return {
        t1f: hi ? 640 : 480, t1e: hi ? 620 : 465, t1s: 0.01, t1a: 0.12, t1l: 0.6,
        mf: hi ? 1560 : 1180, mr: [1, 2.3, 3.5], mt: 0.5, ml: 0.25, ck: 0.35, ckf: 4000, ckt: 0.002,
      };
    }
    case 67: case 68: return { mf: note === 67 ? 1350 : 1010, mr: [1, 2.74, 5.4], ma: [1, 0.5, 0.25], mt: 0.55, mtx: 0.3, ml: 0.4, ck: 0.2, ckf: 3500, ckt: 0.002 };
    case 69: return { nm: 2, nf: 5500, nq: 0.7, nl: 0.6, nat: 0.006, nd: 0.045 };
    case 70: return { nm: 2, nf: 7000, nq: 0.7, nl: 0.5, nat: 0.004, nd: 0.03 };
    case 71: return { t1f: 2650, t1e: 2700, t1s: 0.05, t1a: 0.1, t1l: 0.6, nm: 1, nf: 3000, nq: 5, nl: 0.2, nat: 0.01, nd: 0.1 };
    case 72: return { t1f: 2650, t1e: 2700, t1s: 0.05, t1a: 0.5, t1l: 0.6, nm: 1, nf: 3000, nq: 5, nl: 0.2, nat: 0.01, nd: 0.5 };
    case 73: return { nm: 1, nf: 3200, nq: 2.5, nl: 0.9, nb: 5, nsp: 0.022, nd: 0.004, ntl: 0.02 };
    case 74: return { nm: 1, nf: 3200, nq: 2.5, nl: 0.9, nb: 14, nsp: 0.02, nd: 0.004, ntl: 0.03 };
    case 75: return { t1f: 2400, t1e: 2300, t1s: 0.03, t1a: 0.045, t1l: 1, ck: 0.3, ckf: 4000, ckt: 0.002 };
    case 76: return { t1f: 1850, t1e: 1800, t1s: 0.02, t1a: 0.035, t1l: 1, t2f: 4400, t2e: 4300, t2a: 0.012, t2l: 0.3, ck: 0.25, ckf: 3500, ckt: 0.002 };
    case 77: return { t1f: 1250, t1e: 1200, t1s: 0.02, t1a: 0.045, t1l: 1, t2f: 3000, t2e: 2900, t2a: 0.015, t2l: 0.3, ck: 0.25, ckf: 3000, ckt: 0.002 };
    case 78: return { t1f: 280, t1e: 420, t1s: 0.1, t1a: 0.09, t1l: 0.8, t2f: 560, t2e: 840, t2s: 0.1, t2a: 0.06, t2l: 0.3, nm: 1, nf: 900, nq: 2, nl: 0.25, nd: 0.1, am: 52, amd: 0.8 };
    case 79: return { t1f: 240, t1e: 500, t1s: 0.2, t1a: 0.25, t1l: 0.8, t2f: 480, t2e: 1000, t2s: 0.2, t2a: 0.15, t2l: 0.3, nm: 1, nf: 900, nq: 2, nl: 0.25, nd: 0.2, am: 52, amd: 0.8 };
    case 80: case 81: {
      const open = note === 81;
      return { mf: 2900, mr: [1, 2.45, 3.97, 5.5], ma: [1, 0.55, 0.4, 0.2], mt: open ? 2.6 : 0.15, mtx: 0.1, ml: 0.3, ck: 0.2, ckf: 4500, ckt: 0.002 };
    }
    case 82: return { nm: 2, nf: 7500, nq: 0.7, nl: 0.6, nat: 0.02, nd: 0.05 };
    case 83: return { mf: 3800, mr: [1, 1.18, 1.51, 1.77, 2.31], mt: 0.9, ml: 0.3, nm: 2, nf: 7000, nq: 0.7, nl: 0.4, nd: 0.05, nat: 0.004 };
    case 84: return { mf: 3200, mr: CRASH.slice(0, 12), mt: 1.8, mtx: 0.05, ml: 0.18, ck: 0.2, ckf: 6000, ckt: 0.003 };
    case 85: return { t1f: 1900, t1e: 1850, t1s: 0.02, t1a: 0.012, t1l: 0.8, nm: 1, nf: 3200, nq: 1.2, nl: 0.7, nd: 0.012, nb: 2, nsp: 0.02 };
    case 86: return { t1f: 120, t1e: 80, t1s: 0.03, t1a: 0.1, t1l: 1, ph1: 0.25, ck: 0.1, ckf: 1500, ckt: 0.004 };
    case 87: return { t1f: 120, t1e: 70, t1s: 0.04, t1a: 0.55, t1l: 1, ph1: 0.25, ck: 0.1, ckf: 1500, ckt: 0.004 };
    default: return null;
  }
}

// Plain recipe for a note on a kit, or null when the note has no sound.
export function drumRecipe(kitProg, note) {
  const k = KITS[kitProg] || KITS[0], info = INFO[note];
  if (!info) return null;
  let p;
  if (note === 35 || note === 36) p = kick(k, note);
  else if (note === 38 || note === 40) p = snare(k, note);
  else if (TOMS.indexOf(note) >= 0) p = tom(k, note);
  else if (note === 42 || note === 44 || note === 46) p = hat(k, note);
  else if (note === 49 || note === 51 || note === 52 || note === 53 || note === 55 || note === 57 || note === 59) p = cymbal(k, note);
  else p = perc(k, note);
  if (!p) return null;
  p.pan = info[0];
  p.rev = info[1] * k.rev;
  p.gain = k.gain * (DG[note] || 1);
  p.group = GROUPS[note] || 0;
  p.dur = dur(p);
  return p;
}

function dur(p) {
  const d = Object.assign({}, drum.def, p);
  let t = 0.06;
  if (d.t1l > 0) t = Math.max(t, 7 * d.t1a);
  if (d.t2l > 0) t = Math.max(t, 7 * d.t2a);
  if (d.nm) t = Math.max(t, d.nat * 3 + (d.nb > 1 ? (d.nb - 1) * d.nsp : 0) + 7 * (d.ntl || d.nd));
  if (d.mr && d.ml > 0) t = Math.max(t, d.mt * 1.15);
  if (d.ck > 0) t = Math.max(t, d.ckt * 8);
  return t + 0.02;
}
