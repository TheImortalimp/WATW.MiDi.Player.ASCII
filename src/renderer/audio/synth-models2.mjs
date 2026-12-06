/* WATW synth models, part 2: bowed strings, choir, brass, analog synth, pads and noise effects.
   Same model interface as synth-models.mjs ({ def, init, ctl, run }); `def` holds the preset parameter defaults. */

import {
  TAU, sinCyc, clamp, sat, noiseFill, rnd, svfSet, svfLow, svfBand, svfBandAdd, sawAdd, pulseAdd, burstInit, burstRun,
} from './synth-dsp.mjs';

const cents = (c) => Math.pow(2, c / 1200);

// ---- bowed: detuned band-limited saws -> bow-pressure low-pass -> two fixed body resonances --------------------------------
const bowed = {
  def: {
    n: 2, det: 6, lp: 3, bri: 8, q: 0.8, bow: 0.5, bowT: 0.05,
    body: [[550, 3, 0.5], [1500, 4, 0.35]], trem: 0, tremRate: 10, level: 0.4,
  },

  init(S, v, P) {
    const f = v.f, sr = S.sr, half = (P.n - 1) / 2;
    for (let j = 0; j < P.n; j++) { f[j] = rnd(v.i); f[40 + j] = cents((j - half) * P.det); }
    if (P.body.length > 0) svfSet(f, 16, P.body[0][0], P.body[0][1], sr);
    if (P.body.length > 1) svfSet(f, 33, P.body[1][0], P.body[1][1], sr);
    f[15] = rnd(v.i);
    if (P.bow > 0) burstInit(v, sr, 2500, 0.8, P.bow * (0.02 + 0.06 * v.vl), P.bowT, P.bowT * 3);
  },

  ctl(S, v) {
    const f = v.f, P = v.P, fr = v.freq / S.sr;
    for (let j = 0; j < P.n; j++) f[3 + j] = fr * f[40 + j];
    svfSet(f, 8, v.freq * (P.lp + P.bri * v.vl * v.bri), P.q, S.sr);
    if (P.trem > 0) {
      f[15] += P.tremRate * S.dt; if (f[15] >= 1) f[15] -= 1;
      v.gm = 1 - P.trem * (0.5 - 0.5 * sinCyc(f[15]));
    }
  },

  run(S, v, n) {
    const f = v.f, P = v.P, vb = S.vb, t1 = S.t1, lv = P.level, a = 1 / Math.sqrt(P.n), b = P.body;
    t1.fill(0, 0, n);
    for (let j = 0; j < P.n; j++) sawAdd(f, j, t1, n, f[3 + j], a);
    svfLow(f, 8, t1, n);
    if (b.length > 0) svfBandAdd(f, 16, t1, vb, n, b[0][2] * lv);
    if (b.length > 1) svfBandAdd(f, 33, t1, vb, n, b[1][2] * lv);
    for (let i = 0; i < n; i++) vb[i] += lv * t1[i];
    burstRun(S, v, n);
  },
};

// ---- choir: detuned saws + breath -> three parallel formant resonators (vowel morphing optional) --------------------------
const VOW = [[800, 1150, 2800], [350, 600, 2700], [270, 2300, 3000], [530, 1840, 2480], [500, 700, 2800]];
const VOWG = [[1, 0.5, 0.2], [1, 0.45, 0.1], [1, 0.4, 0.25], [1, 0.45, 0.2], [1, 0.4, 0.12]];

function choirForm(S, v, P, m) {
  const f = v.f, a = VOW[P.vow], g = VOWG[P.vow];
  let F0 = a[0], F1 = a[1], F2 = a[2], G0 = g[0], G1 = g[1], G2 = g[2];
  if (P.vow2 >= 0) {
    const b = VOW[P.vow2], h = VOWG[P.vow2];
    F0 += (b[0] - F0) * m; F1 += (b[1] - F1) * m; F2 += (b[2] - F2) * m;
    G0 += (h[0] - G0) * m; G1 += (h[1] - G1) * m; G2 += (h[2] - G2) * m;
  }
  svfSet(f, 8, F0 * P.fs, 6 * P.q, S.sr);
  svfSet(f, 16, F1 * P.fs, 8 * P.q, S.sr);
  svfSet(f, 33, F2 * P.fs, 10 * P.q, S.sr);
  f[44] = G0; f[45] = G1; f[46] = G2;
}

const choir = {
  def: { n: 2, det: 8, vow: 0, vow2: -1, morphRate: 0.2, fs: 1, q: 1, lpHz: 700, dry: 0.12, nz: 0.04, level: 0.5 },

  init(S, v, P) {
    const f = v.f, half = (P.n - 1) / 2;
    for (let j = 0; j < P.n; j++) { f[j] = rnd(v.i); f[40 + j] = cents((j - half) * P.det); }
    const x = TAU * P.lpHz / S.sr;
    f[6] = x / (1 + x);
    f[15] = rnd(v.i);
    choirForm(S, v, P, 0);
  },

  ctl(S, v) {
    const f = v.f, P = v.P, fr = v.freq / S.sr;
    for (let j = 0; j < P.n; j++) f[3 + j] = fr * f[40 + j];
    if (P.vow2 >= 0) {
      f[15] += P.morphRate * S.dt; if (f[15] >= 1) f[15] -= 1;
      choirForm(S, v, P, 0.5 - 0.5 * sinCyc(f[15]));
    }
  },

  run(S, v, n) {
    const f = v.f, P = v.P, vb = S.vb, t1 = S.t1, t2 = S.t2, lv = P.level, a = 1 / Math.sqrt(P.n);
    t1.fill(0, 0, n);
    for (let j = 0; j < P.n; j++) sawAdd(f, j, t1, n, f[3 + j], a);
    if (P.nz > 0) {
      noiseFill(v.i, 0, t2, n, P.nz);
      for (let i = 0; i < n; i++) t1[i] += t2[i];
    }
    let y = f[7];
    const k = f[6];
    for (let i = 0; i < n; i++) { y += k * (t1[i] - y); t1[i] = y; }
    f[7] = y;
    svfBandAdd(f, 8, t1, vb, n, f[44] * lv);
    svfBandAdd(f, 16, t1, vb, n, f[45] * lv);
    svfBandAdd(f, 33, t1, vb, n, f[46] * lv);
    if (P.dry > 0) { const d = P.dry * lv * 2.5; for (let i = 0; i < n; i++) vb[i] += d * t1[i]; }
  },
};

// ---- brass: saw stack -> low-pass whose cutoff swells open after the attack (louder = brighter), optional lip scoop/mute ----
const brass = {
  def: {
    n: 2, det: 3, fmin: 2, fmax: 9, swell: 0.08, scoop: 20, scoopT: 0.05, q: 1, mute: 0, muteF: 1200, nz: 0.03, level: 0.4,
  },

  init(S, v, P) {
    const f = v.f, half = (P.n - 1) / 2;
    for (let j = 0; j < P.n; j++) { f[j] = rnd(v.i); f[40 + j] = cents((j - half) * P.det); }
    f[3] = 1; f[4] = Math.exp(-S.dt / Math.max(P.scoopT, 0.005));
    f[6] = 1 - Math.exp(-S.dt / Math.max(P.swell, 0.005));
    if (P.mute > 0) svfSet(f, 16, P.muteF, 2.5, S.sr);
  },

  ctl(S, v) {
    const f = v.f, P = v.P, sr = S.sr;
    f[5] += (1 - f[5]) * f[6];
    const fr = v.freq * (1 - P.scoop * 0.000578 * f[3]) / sr;
    f[3] *= f[4];
    for (let j = 0; j < P.n; j++) f[43 + j] = fr * f[40 + j];
    svfSet(f, 8, v.freq * (P.fmin + (P.fmax - P.fmin) * f[5] * (0.3 + 0.7 * v.vl) * v.bri), P.q, sr);
  },

  run(S, v, n) {
    const f = v.f, P = v.P, vb = S.vb, t1 = S.t1, t2 = S.t2, lv = P.level, a = 1 / Math.sqrt(P.n);
    t1.fill(0, 0, n);
    for (let j = 0; j < P.n; j++) sawAdd(f, j, t1, n, f[43 + j], a);
    if (P.nz > 0) {
      noiseFill(v.i, 0, t2, n, P.nz);
      for (let i = 0; i < n; i++) t1[i] += t2[i];
    }
    svfLow(f, 8, t1, n);
    if (P.mute > 0) svfBandAdd(f, 16, t1, vb, n, P.mute * lv);
    for (let i = 0; i < n; i++) vb[i] += lv * t1[i];
  },
};

// ---- analog: up to 4 saw/pulse oscillators + sub -> resonant low-pass (12 or 24 dB) with envelope, PWM and drive -----------
// osc rows: [wave 0 saw | 1 pulse, semitones, cents, level, pulse width]
const analog = {
  def: {
    osc: [[0, 0, 0, 1, 0.5]], sub: 0, nz: 0, fc: 300, kt: 1, fenv: 2, fdec: 0.3, fsus: 0.3, fvel: 1, q: 1.2, pole4: 0,
    pwm: 0, pwmRate: 0.8, drive: 0, chiff: 0, chiffF: 3000, level: 0.4,
  },

  init(S, v, P) {
    const f = v.f, O = P.osc;
    let e2 = P.sub * P.sub;
    for (let j = 0; j < O.length; j++) {
      f[j] = rnd(v.i);
      f[40 + j] = Math.pow(2, O[j][1] / 12 + O[j][2] / 1200);
      e2 += O[j][3] * O[j][3];
    }
    f[16] = rnd(v.i); f[17] = rnd(v.i);
    f[18] = 1;
    f[19] = Math.exp(-S.dt / Math.max(P.fdec, 0.005));
    f[21] = P.level / Math.sqrt(e2 || 1);
    if (P.chiff > 0) burstInit(v, S.sr, P.chiffF * (0.7 + 0.6 * v.vl), 1.5, P.chiff * (0.05 + 0.1 * v.vl), 0.03, 0.12);
  },

  ctl(S, v) {
    const f = v.f, P = v.P, sr = S.sr, fr = v.freq / sr, O = P.osc;
    for (let j = 0; j < O.length; j++) f[4 + j] = fr * f[40 + j];
    f[23] = fr * 0.5;
    f[18] = P.fsus + (f[18] - P.fsus) * f[19];
    if (P.pwm > 0) {
      f[17] += P.pwmRate * S.dt; if (f[17] >= 1) f[17] -= 1;
      f[22] = P.pwm * 0.4 * sinCyc(f[17]);
    }
    const cut = (P.fc + P.kt * v.freq) * Math.pow(2, P.fenv * f[18] + P.fvel * (v.vl - 0.6)) * v.bri;
    svfSet(f, 8, cut, P.q, sr);
    if (P.pole4) for (let k = 2; k < 7; k++) f[33 + k] = f[8 + k];
  },

  run(S, v, n) {
    const f = v.f, P = v.P, vb = S.vb, t1 = S.t1, t2 = S.t2, O = P.osc;
    t1.fill(0, 0, n);
    for (let j = 0; j < O.length; j++) {
      const o = O[j];
      if (o[0] === 1) pulseAdd(f, j, t1, n, f[4 + j], clamp(o[4] + f[22], 0.06, 0.94), o[3]);
      else sawAdd(f, j, t1, n, f[4 + j], o[3]);
    }
    if (P.sub > 0) pulseAdd(f, 16, t1, n, f[23], 0.5, P.sub);
    if (P.nz > 0) {
      noiseFill(v.i, 0, t2, n, P.nz);
      for (let i = 0; i < n; i++) t1[i] += t2[i];
    }
    svfLow(f, 8, t1, n);
    if (P.pole4) svfLow(f, 33, t1, n);
    const g = f[21];
    if (P.drive > 0) {
      const d = P.drive;
      for (let i = 0; i < n; i++) vb[i] += g * 0.75 * sat(t1[i] * d);
    } else {
      for (let i = 0; i < n; i++) vb[i] += g * t1[i];
    }
    burstRun(S, v, n);
  },
};

// ---- pad: supersaw stack split over L/R, each side through its own low-pass with opposed LFO motion (mid/side output) -------
const pad = {
  def: {
    n: 5, spread: 16, wave: 0, pw: 0.5, lp: 6, bri: 3, q: 0.9, lfoDepth: 0.35, lfoRate: 0.25, sweep: 0, swT: 2, nz: 0.015,
    level: 0.35,
  },

  init(S, v, P) {
    const f = v.f, n = P.n, half = (n - 1) / 2;
    v.stereo = true;
    let l = 0;
    for (let j = 0; j < n; j++) {
      f[j] = rnd(v.i);
      f[40 + j] = n > 1 ? cents((j - half) / half * P.spread) : 1;
      if (n & 1 && j === half) f[56 + j] = 2; else f[56 + j] = l++ & 1;
    }
    f[23] = rnd(v.i);
  },

  ctl(S, v) {
    const f = v.f, P = v.P, sr = S.sr, fr = v.freq / sr;
    for (let j = 0; j < P.n; j++) f[48 + j] = fr * f[40 + j];
    f[23] += P.lfoRate * S.dt; if (f[23] >= 1) f[23] -= 1;
    const lf = sinCyc(f[23]) * P.lfoDepth;
    const sw = P.sweep ? 1 + P.sweep * (1 - Math.exp(-v.t / P.swT)) : 1;
    const base = v.freq * (P.lp + P.bri * v.vl * v.bri) * sw;
    svfSet(f, 8, base * Math.exp(lf * 0.6931), P.q, sr);
    svfSet(f, 16, base * Math.exp(-lf * 0.6931), P.q, sr);
  },

  run(S, v, n) {
    const f = v.f, P = v.P, vb = S.vb, vs = S.vs, t1 = S.t1, t2 = S.t2, t3 = S.t3, lv = P.level, a = 1 / Math.sqrt(P.n);
    t1.fill(0, 0, n); t2.fill(0, 0, n); t3.fill(0, 0, n);
    for (let j = 0; j < P.n; j++) {
      const side = f[56 + j], buf = side === 0 ? t1 : side === 1 ? t2 : t3;
      if (P.wave === 1) pulseAdd(f, j, buf, n, f[48 + j], P.pw, a);
      else sawAdd(f, j, buf, n, f[48 + j], a);
    }
    for (let i = 0; i < n; i++) { const c = 0.7 * t3[i]; t1[i] += c; t2[i] += c; }
    if (P.nz > 0) {
      noiseFill(v.i, 0, t3, n, P.nz);
      for (let i = 0; i < n; i++) { t1[i] += t3[i]; t2[i] -= t3[i]; }
    }
    svfLow(f, 8, t1, n);
    svfLow(f, 16, t2, n);
    const m = 0.5 * lv, s = 0.354 * lv;
    for (let i = 0; i < n; i++) { const l = t1[i], r = t2[i]; vb[i] += m * (l + r); vs[i] += s * (l - r); }
  },
};

// ---- noise effects: GM 96 and 119-127 ------------------------------------------------------------------------------------
const FX = {
  fret: {
    init(S, v) {
      const f = v.f;
      f[1] = 1; f[2] = Math.exp(-S.dt / 0.05); f[3] = 1; f[4] = Math.exp(-S.dt / 0.12);
    },
    ctl(S, v) {
      const f = v.f;
      f[1] *= f[2]; f[3] *= f[4];
      v.gm = f[3];
      svfSet(f, 8, 700 + 2200 * (1 - f[1]), 3, S.sr);
      f[5] = (900 + 1100 * (1 - f[1])) / S.sr;
      if (f[3] < 0.003) v.done = true;
    },
    run(S, v, n) {
      const f = v.f, vb = S.vb, t1 = S.t1, lv = v.P.level, inc = f[5];
      noiseFill(v.i, 0, t1, n, 1);
      svfBandAdd(f, 8, t1, vb, n, lv);
      let ph = f[0];
      for (let i = 0; i < n; i++) { vb[i] += 0.25 * lv * sinCyc(ph); ph += inc; if (ph >= 1) ph -= 1; }
      f[0] = ph;
    },
  },

  breath: {
    init(S, v) { svfSet(v.f, 8, 1700, 0.6, S.sr); svfSet(v.f, 16, 5200, 0.9, S.sr); },
    ctl() {},
    run(S, v, n) {
      const f = v.f, vb = S.vb, t1 = S.t1, lv = v.P.level;
      noiseFill(v.i, 0, t1, n, 1);
      svfBandAdd(f, 8, t1, vb, n, lv);
      svfBandAdd(f, 16, t1, vb, n, lv * 0.5);
    },
  },

  sea: {
    init(S, v) { v.f[0] = rnd(v.i); v.f[1] = rnd(v.i); },
    ctl(S, v) {
      const f = v.f, dt = S.dt;
      f[0] += dt * 0.11; if (f[0] >= 1) f[0] -= 1;
      f[1] += dt * 0.043; if (f[1] >= 1) f[1] -= 1;
      const sw = clamp((0.5 - 0.5 * sinCyc(f[0])) * (0.7 + 0.3 * sinCyc(f[1])), 0, 1);
      v.gm = 0.12 + 0.88 * sw * sw;
      svfSet(f, 8, 260 + 1700 * sw, 0.7, S.sr);
    },
    run(S, v, n) {
      const t1 = S.t1, vb = S.vb, lv = v.P.level;
      noiseFill(v.i, 0, t1, n, 1);
      svfLow(v.f, 8, t1, n);
      for (let i = 0; i < n; i++) vb[i] += lv * t1[i];
    },
  },

  bird: {
    init(S, v, P, note) {
      const f = v.f;
      f[5] = 4; f[6] = 2000 * Math.pow(2, (note - 72) / 24);
    },
    ctl(S, v) {
      const f = v.f, dt = S.dt;
      if (f[3] > 0) {
        f[3] -= dt; f[1] += f[2] * dt;
        v.gm = sinCyc(0.5 * clamp(1 - f[3] / f[7], 0, 1));
        if (f[3] <= 0) {
          f[4] = f[5] > 0 ? 0.03 + 0.1 * rnd(v.i) : 0.7 + 1.3 * rnd(v.i);
          if (f[5] <= 0) f[5] = 3 + Math.floor(rnd(v.i) * 5);
        }
      } else {
        v.gm = 0;
        f[4] -= dt;
        if (f[4] <= 0) {
          const len = 0.04 + 0.09 * rnd(v.i);
          f[7] = len; f[3] = len; f[5] -= 1;
          f[1] = clamp(f[6] * (0.75 + 0.9 * rnd(v.i)), 600, 0.4 * S.sr);
          f[2] = f[1] * (rnd(v.i) * 2.2 - 0.7) / len * 0.5;
        }
      }
    },
    run(S, v, n) {
      const f = v.f;
      if (f[3] <= 0) return;
      const vb = S.vb, lv = v.P.level, inc = f[1] / S.sr, vi = 34 / S.sr;
      let ph = f[0], vp = f[8];
      for (let i = 0; i < n; i++) {
        vb[i] += lv * (sinCyc(ph) + 0.22 * sinCyc(2 * ph));
        ph += inc * (1 + 0.07 * sinCyc(vp)); if (ph >= 1) ph -= 1;
        vp += vi; if (vp >= 1) vp -= 1;
      }
      f[0] = ph; f[8] = vp;
    },
  },

  phone: {
    init() {},
    ctl(S, v) {
      const c = v.t % 1.5;
      v.gm = c < 0.4 || (c > 0.6 && c < 1.0) ? 1 : 0;
    },
    run(S, v, n) {
      const f = v.f, vb = S.vb, lv = v.P.level, sr = S.sr;
      let p1 = f[0], p2 = f[1], am = f[2];
      const i1 = 1400 / sr, i2 = 2060 / sr, ai = 20 / sr;
      for (let i = 0; i < n; i++) {
        vb[i] += lv * (0.5 + 0.5 * sinCyc(am)) * (sinCyc(p1) + 0.8 * sinCyc(p2));
        p1 += i1; if (p1 >= 1) p1 -= 1;
        p2 += i2; if (p2 >= 1) p2 -= 1;
        am += ai; if (am >= 1) am -= 1;
      }
      f[0] = p1; f[1] = p2; f[2] = am;
    },
  },

  heli: {
    init(S, v) {
      const f = v.f;
      f[0] = rnd(v.i); f[1] = rnd(v.i); f[2] = rnd(v.i);
      svfSet(f, 8, 320, 0.7, S.sr);
    },
    ctl(S, v) {
      const f = v.f;
      f[4] += S.dt * 0.3; if (f[4] >= 1) f[4] -= 1;
      f[3] = (9.5 + 0.6 * sinCyc(f[4])) / S.sr;
    },
    run(S, v, n) {
      const f = v.f, vb = S.vb, t1 = S.t1, lv = v.P.level, sr = S.sr;
      noiseFill(v.i, 0, t1, n, 1);
      svfLow(f, 8, t1, n);
      let rp = f[0], tp = f[1], wp = f[2];
      const ri = f[3], ti = 58 / sr, wi = 2600 / sr;
      for (let i = 0; i < n; i++) {
        const c = sinCyc(rp), e = 0.2 + (c > 0 ? 0.8 * c * c : 0);
        vb[i] += lv * (e * (2.2 * t1[i] + 0.6 * sinCyc(tp)) + 0.02 * sinCyc(wp));
        rp += ri; if (rp >= 1) rp -= 1;
        tp += ti; if (tp >= 1) tp -= 1;
        wp += wi; if (wp >= 1) wp -= 1;
      }
      f[0] = rp; f[1] = tp; f[2] = wp;
    },
  },

  applause: {
    init(S, v, P) {
      const f = v.f;
      f[3] = rnd(v.i);
      v.i[2] = (v.i[0] ^ 0x5bd1e995) | 1;
      f[2] = Math.exp(-1 / (0.0045 * S.sr));
      svfSet(f, 8, 1900, 0.9, S.sr);
    },
    ctl(S, v) {
      const f = v.f;
      f[3] += S.dt * 0.13; if (f[3] >= 1) f[3] -= 1;
      f[1] = v.P.rate * (0.55 + 0.45 * sinCyc(f[3])) / S.sr * 4294967296;
    },
    run(S, v, n) {
      const f = v.f, vb = S.vb, t1 = S.t1, lv = v.P.level;
      let s = v.i[2], e = f[0];
      const thr = f[1], dec = f[2];
      noiseFill(v.i, 0, t1, n, 1);
      for (let i = 0; i < n; i++) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        if ((s >>> 0) < thr) {
          s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
          e = 0.25 + 0.75 * ((s >>> 0) / 4294967296);
        }
        t1[i] *= e; e *= dec;
      }
      v.i[2] = s; f[0] = e < 1e-20 ? 0 : e;
      svfBandAdd(f, 8, t1, vb, n, lv);
    },
  },

  gun: {
    init(S, v) {
      const f = v.f;
      f[0] = 1; f[1] = Math.exp(-1 / (0.045 * S.sr));
      f[2] = 1; f[3] = Math.exp(-1 / (0.45 * S.sr));
      f[4] = 1; f[5] = Math.exp(-1 / (0.06 * S.sr));
      svfSet(f, 16, 700, 0.7, S.sr);
    },
    ctl(S, v) {
      const f = v.f;
      svfSet(f, 8, 900 + 6500 * f[0], 0.7, S.sr);
      if (f[2] < 0.002) v.done = true;
    },
    run(S, v, n) {
      const f = v.f, vb = S.vb, t1 = S.t1, t2 = S.t2, lv = v.P.level;
      noiseFill(v.i, 0, t1, n, 1);
      for (let i = 0; i < n; i++) t2[i] = t1[i];
      svfLow(f, 8, t1, n);
      svfLow(f, 16, t2, n);
      let e1 = f[0], e2 = f[2], e3 = f[4], tp = f[6];
      const d1 = f[1], d2 = f[3], d3 = f[5], isr = 1 / S.sr;
      for (let i = 0; i < n; i++) {
        vb[i] += lv * (e1 * 1.4 * t1[i] + e2 * 0.35 * t2[i] + 0.7 * e3 * sinCyc(tp));
        tp += (45 + 120 * e3) * isr; if (tp >= 1) tp -= 1;
        e1 *= d1; e2 *= d2; e3 *= d3;
      }
      f[0] = e1; f[2] = e2; f[4] = e3; f[6] = tp;
    },
  },

  rev: {
    init() {},
    ctl(S, v) {
      const f = v.f, x = v.t / v.P.dur;
      if (f[7]) { v.done = true; return; }
      if (x >= 1) { f[7] = 1; v.gm = 0; return; }
      v.gm = x * x * (0.35 + 0.65 * x);
      svfSet(f, 8, 1800 * Math.pow(5, x), 0.9, S.sr);
    },
    run(S, v, n) {
      const t1 = S.t1, vb = S.vb, lv = v.P.level;
      noiseFill(v.i, 0, t1, n, 1);
      svfBandAdd(v.f, 8, t1, vb, n, lv);
    },
  },

  rain: {
    init(S, v) { v.f[0] = rnd(v.i); v.f[1] = rnd(v.i); },
    ctl(S, v) {
      const f = v.f, fr = v.freq / S.sr;
      f[2] = fr * cents(-6); f[3] = fr * cents(6);
      if (rnd(v.i) < v.P.rate * S.dt) {
        let k = 0, lo = 9;
        for (let q = 0; q < 4; q++) if (f[42 + 4 * q] < lo) { lo = f[42 + 4 * q]; k = q; }
        const b = 40 + 4 * k;
        f[b] = 0;
        f[b + 1] = (1500 + 4500 * rnd(v.i)) / S.sr;
        f[b + 2] = 0.3 + 0.7 * rnd(v.i);
        f[b + 3] = Math.exp(-1 / ((0.01 + 0.03 * rnd(v.i)) * S.sr));
      }
    },
    run(S, v, n) {
      const f = v.f, vb = S.vb, lv = v.P.level;
      let p1 = f[0], p2 = f[1];
      const i1 = f[2], i2 = f[3];
      for (let i = 0; i < n; i++) {
        vb[i] += 0.3 * lv * (sinCyc(p1) + sinCyc(p2));
        p1 += i1; if (p1 >= 1) p1 -= 1;
        p2 += i2; if (p2 >= 1) p2 -= 1;
      }
      f[0] = p1; f[1] = p2;
      for (let q = 0; q < 4; q++) {
        const b = 40 + 4 * q;
        let e = f[b + 2];
        if (e < 1e-4) { f[b + 2] = 0; continue; }
        let ph = f[b];
        const inc = f[b + 1], d = f[b + 3];
        for (let i = 0; i < n; i++) { vb[i] += lv * e * sinCyc(ph); ph += inc; if (ph >= 1) ph -= 1; e *= d; }
        f[b] = ph; f[b + 2] = e;
      }
    },
  },
};

const noisefx = {
  def: { kind: 'breath', level: 0.4, dur: 2, rate: 80 },
  init(S, v, P, note, vel) { FX[P.kind].init(S, v, P, note, vel); },
  ctl(S, v) { FX[v.P.kind].ctl(S, v); },
  run(S, v, n) { FX[v.P.kind].run(S, v, n); },
};

export const MODELS_B = { bowed, choir, brass, analog, pad, noisefx };
export const FX_KINDS = Object.keys(FX);
