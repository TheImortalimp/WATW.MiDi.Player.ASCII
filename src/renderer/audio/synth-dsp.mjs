/* WATW synth - shared DSP building blocks: lookup tables, noise, filters, band-limited oscillators, a modal resonator bank
   and the master effects (FDN reverb, 3-voice chorus, soft limiter). Pure ES module: no DOM, no AudioWorklet globals. */

export const TAU = Math.PI * 2;
export const SIN_N = 2048;
export const SIN_MASK = SIN_N - 1;
export const SIN = new Float64Array(SIN_N + 2);
for (let i = 0; i < SIN.length; i++) SIN[i] = Math.sin(TAU * i / SIN_N);

export function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
export function mtof(n) { return 440 * Math.pow(2, (n - 69) / 12); }

// Sine of a phase given in cycles; valid for phases above -64 so the integer part stays positive.
export function sinCyc(x) {
  const t = (x + 64) * SIN_N;
  const i = t | 0;
  const j = i & SIN_MASK;
  return SIN[j] + (t - i) * (SIN[j + 1] - SIN[j]);
}

// Fast tanh-like saturator (Pade), exact at +-3 and bounded to +-1.
export function sat(x) {
  if (x > 3) return 1;
  if (x < -3) return -1;
  return x * (27 + x * x) / (27 + 9 * x * x);
}

// ---- noise: xorshift32 with the state kept in an Int32Array so every voice owns an independent stream -------------------
export const NOISE_K = 1 / 2147483648;

export function noiseFill(i32, k, buf, n, amp) {
  let s = i32[k];
  const a = amp * NOISE_K;
  for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; buf[i] = s * a; }
  i32[k] = s;
}

// One uniform random number in [0, 1) from the voice's own stream (v.i[0]).
export function rnd(i32) {
  let s = i32[0];
  s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
  i32[0] = s;
  return (s >>> 0) / 4294967296;
}

// ---- state variable filter (TPT form). State at f[o..o+6]: ic1, ic2, g, k, a1, a2, a3 ----------------------------------
export function svfSet(f, o, fc, q, sr) {
  if (fc < 10) fc = 10; else if (fc > sr * 0.45) fc = sr * 0.45;
  const g = Math.tan(Math.PI * fc / sr), k = 1 / q, a1 = 1 / (1 + g * (g + k));
  f[o + 2] = g; f[o + 3] = k; f[o + 4] = a1; f[o + 5] = g * a1; f[o + 6] = g * g * a1;
}

export function svfLow(f, o, b, n) {
  let ic1 = f[o], ic2 = f[o + 1];
  const a1 = f[o + 4], a2 = f[o + 5], a3 = f[o + 6];
  for (let i = 0; i < n; i++) {
    const v3 = b[i] - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    b[i] = v2;
  }
  f[o] = ic1; f[o + 1] = ic2;
}

export function svfHigh(f, o, b, n) {
  let ic1 = f[o], ic2 = f[o + 1];
  const k = f[o + 3], a1 = f[o + 4], a2 = f[o + 5], a3 = f[o + 6];
  for (let i = 0; i < n; i++) {
    const v0 = b[i], v3 = v0 - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    b[i] = v0 - k * v1 - v2;
  }
  f[o] = ic1; f[o + 1] = ic2;
}

// Band-pass with unity gain at the centre frequency.
export function svfBand(f, o, b, n) {
  let ic1 = f[o], ic2 = f[o + 1];
  const k = f[o + 3], a1 = f[o + 4], a2 = f[o + 5], a3 = f[o + 6];
  for (let i = 0; i < n; i++) {
    const v3 = b[i] - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    b[i] = k * v1;
  }
  f[o] = ic1; f[o + 1] = ic2;
}

// dst[i] += gain * bandpass(src[i]); src is left untouched.
export function svfBandAdd(f, o, src, dst, n, gain) {
  let ic1 = f[o], ic2 = f[o + 1];
  const k = f[o + 3], a1 = f[o + 4], a2 = f[o + 5], a3 = f[o + 6], kg = k * gain;
  for (let i = 0; i < n; i++) {
    const v3 = src[i] - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    dst[i] += kg * v1;
  }
  f[o] = ic1; f[o + 1] = ic2;
}

// ---- PolyBLEP oscillators (state: phase at f[o]); they ADD into buf ---------------------------------------------------
export function sawAdd(f, o, buf, n, inc, amp) {
  let ph = f[o];
  const lim = 1 - inc;
  for (let i = 0; i < n; i++) {
    let y = 2 * ph - 1;
    if (ph < inc) { const t = ph / inc; y -= t + t - t * t - 1; }
    else if (ph > lim) { const t = (ph - 1) / inc; y -= t * t + t + t + 1; }
    buf[i] += amp * y;
    ph += inc; if (ph >= 1) ph -= 1;
  }
  f[o] = ph;
}

export function pulseAdd(f, o, buf, n, inc, pw, amp) {
  let ph = f[o];
  const lim = 1 - inc;
  for (let i = 0; i < n; i++) {
    let y = ph < pw ? 1 : -1;
    if (ph < inc) { const t = ph / inc; y += t + t - t * t - 1; }
    else if (ph > lim) { const t = (ph - 1) / inc; y += t * t + t + t + 1; }
    let q = ph - pw; if (q < 0) q += 1;
    if (q < inc) { const t = q / inc; y -= t + t - t * t - 1; }
    else if (q > lim) { const t = (q - 1) / inc; y -= t * t + t + t + 1; }
    buf[i] += amp * y;
    ph += inc; if (ph >= 1) ph -= 1;
  }
  f[o] = ph;
}

// Single-cycle wavetable oscillator with linear interpolation; table length tl (+2 guard samples); ADDs into buf.
export function tableAdd(f, o, tab, tl, buf, n, inc, amp) {
  let ph = f[o];
  for (let i = 0; i < n; i++) {
    const t = ph * tl, j = t | 0;
    buf[i] += amp * (tab[j] + (t - j) * (tab[j + 1] - tab[j]));
    ph += inc; if (ph >= 1) ph -= 1;
  }
  f[o] = ph;
}

// ---- modal resonator bank: damped 2-pole oscillators y[n] = a1*y[n-1] + a2*y[n-2] ----------------------------------------
// Per-resonator state lives at f[o + group * RB_N + k]: 0 y1, 1 y2, 2 a1, 3 a2, 4 amplitude tracker, 5 decay per chunk,
// 6 base angle, 7 decay per sample.
export const RB_N = 32;
export const RB_SLOTS = RB_N * 8;

export function resSet(f, o, k, w, r, amp, cb) {
  f[o + k] = -amp * Math.sin(w) / r;
  f[o + RB_N + k] = -amp * Math.sin(2 * w) / (r * r);
  f[o + 2 * RB_N + k] = 2 * r * Math.cos(w);
  f[o + 3 * RB_N + k] = -r * r;
  f[o + 4 * RB_N + k] = amp;
  f[o + 5 * RB_N + k] = Math.pow(r, cb);
  f[o + 6 * RB_N + k] = w;
  f[o + 7 * RB_N + k] = r;
}

export function resRetune(f, o, nr, ratio) {
  const A1 = o + 2 * RB_N, W = o + 6 * RB_N, R = o + 7 * RB_N;
  for (let k = 0; k < nr; k++) {
    const w = f[W + k] * ratio;
    f[A1 + k] = w < 3.1 ? 2 * f[R + k] * Math.cos(w) : -2 * f[R + k];
  }
}

// Advances the amplitude trackers by one control tick and drops resonators below thr. Returns the new count.
export function resTick(f, o, nr, thr) {
  const AMP = o + 4 * RB_N, RC = o + 5 * RB_N;
  for (let k = 0; k < nr;) {
    const a = f[AMP + k] * f[RC + k];
    f[AMP + k] = a;
    if (a < thr) {
      nr--;
      if (k !== nr) for (let g = 0; g < 8; g++) f[o + g * RB_N + k] = f[o + g * RB_N + nr];
    } else k++;
  }
  return nr;
}

export function resRun(f, o, nr, buf, n) {
  const Y1 = o, Y2 = o + RB_N, A1 = o + 2 * RB_N, A2 = o + 3 * RB_N;
  let k = 0;
  for (; k + 3 < nr; k += 4) {
    let y1a = f[Y1 + k], y2a = f[Y2 + k], y1b = f[Y1 + k + 1], y2b = f[Y2 + k + 1];
    let y1c = f[Y1 + k + 2], y2c = f[Y2 + k + 2], y1d = f[Y1 + k + 3], y2d = f[Y2 + k + 3];
    const a1a = f[A1 + k], a2a = f[A2 + k], a1b = f[A1 + k + 1], a2b = f[A2 + k + 1];
    const a1c = f[A1 + k + 2], a2c = f[A2 + k + 2], a1d = f[A1 + k + 3], a2d = f[A2 + k + 3];
    for (let i = 0; i < n; i++) {
      const ta = a1a * y1a + a2a * y2a, tb = a1b * y1b + a2b * y2b, tc = a1c * y1c + a2c * y2c, td = a1d * y1d + a2d * y2d;
      y2a = y1a; y1a = ta; y2b = y1b; y1b = tb; y2c = y1c; y1c = tc; y2d = y1d; y1d = td;
      buf[i] += (ta + tb) + (tc + td);
    }
    f[Y1 + k] = y1a; f[Y2 + k] = y2a; f[Y1 + k + 1] = y1b; f[Y2 + k + 1] = y2b;
    f[Y1 + k + 2] = y1c; f[Y2 + k + 2] = y2c; f[Y1 + k + 3] = y1d; f[Y2 + k + 3] = y2d;
  }
  for (; k + 1 < nr; k += 2) {
    let y1a = f[Y1 + k], y2a = f[Y2 + k], y1b = f[Y1 + k + 1], y2b = f[Y2 + k + 1];
    const a1a = f[A1 + k], a2a = f[A2 + k], a1b = f[A1 + k + 1], a2b = f[A2 + k + 1];
    for (let i = 0; i < n; i++) {
      const ta = a1a * y1a + a2a * y2a, tb = a1b * y1b + a2b * y2b;
      y2a = y1a; y1a = ta; y2b = y1b; y1b = tb;
      buf[i] += ta + tb;
    }
    f[Y1 + k] = y1a; f[Y2 + k] = y2a; f[Y1 + k + 1] = y1b; f[Y2 + k + 1] = y2b;
  }
  if (k < nr) {
    let y1 = f[Y1 + k], y2 = f[Y2 + k];
    const a1 = f[A1 + k], a2 = f[A2 + k];
    for (let i = 0; i < n; i++) { const t = a1 * y1 + a2 * y2; y2 = y1; y1 = t; buf[i] += t; }
    f[Y1 + k] = y1; f[Y2 + k] = y2;
  }
}

// ---- shared voice-state layout helpers -------------------------------------------------------------------------------------
// v.f layout: [0..23] model scalars, [24..32] noise burst (env, decay, SVF), [40..295] resonator bank.
export const RB = 40;
export const BURST = 24;

// Starts a short band-passed noise burst (mallet/hammer/key click). Runs while v.i[1] > 0. The burst draws from its own noise
// stream (v.i[3]) so that how render() is split into chunks never changes which random values the voice's other noise gets.
export function burstInit(v, sr, fc, q, amp, tau, dur) {
  const f = v.f;
  svfSet(f, BURST + 2, fc, q, sr);
  f[BURST] = amp;
  f[BURST + 1] = Math.exp(-1 / (Math.max(tau, 1e-4) * sr));
  v.i[1] = Math.round(dur * sr);
  if (v.i[3] === 0) v.i[3] = (v.i[0] ^ 0x2545F491) | 1;
}

export function burstRun(S, v, n) {
  const cnt = v.i[1];
  if (cnt <= 0) return;
  const m = cnt < n ? cnt : n, f = v.f, t1 = S.t1, vb = S.vb;
  noiseFill(v.i, 3, t1, m, 1);
  svfBand(f, BURST + 2, t1, m);
  let e = f[BURST];
  const d = f[BURST + 1];
  for (let i = 0; i < m; i++) { vb[i] += t1[i] * e; e *= d; }
  f[BURST] = e;
  v.i[1] = cnt - m;
}

// ---- master effects -----------------------------------------------------------------------------------------------------
function nextPrime(n) {
  n |= 1;
  for (;; n += 2) {
    let ok = true;
    for (let d = 3; d * d <= n; d += 2) if (n % d === 0) { ok = false; break; }
    if (ok) return n;
  }
}

/* Stereo feedback delay network: 8 damped delay lines, Hadamard feedback matrix, 3 input diffusers. Mono in, stereo out
   (added to oL/oR). A 1e-20 floor in the damping filters keeps the tail clear of denormals. */
export class Reverb {
  constructor(sr) {
    this.sr = sr;
    const base = [1129, 1301, 1493, 1693, 1889, 2083, 2297, 2539];
    this.len = new Int32Array(8);
    this.off = new Int32Array(8);
    let total = 0;
    for (let i = 0; i < 8; i++) {
      this.len[i] = nextPrime(Math.round(base[i] * sr / 48000));
      this.off[i] = total; total += this.len[i];
    }
    this.buf = new Float32Array(total);
    this.pos = new Int32Array(8);
    this.lp = new Float64Array(8);
    this.g = new Float64Array(8);
    this.apLen = [nextPrime(Math.round(0.0047 * sr)), nextPrime(Math.round(0.0071 * sr)), nextPrime(Math.round(0.0103 * sr))];
    this.apOff = [0, this.apLen[0], this.apLen[0] + this.apLen[1]];
    this.apBuf = new Float32Array(this.apLen[0] + this.apLen[1] + this.apLen[2]);
    this.apPos = new Int32Array(3);
    this.hp = 0;
    this.hpK = 1 - Math.exp(-TAU * 160 / sr);
    this.damp = 0.42;
    this.setDecay(2.6);
  }

  setDecay(rt60) {
    this.rt60 = rt60;
    for (let i = 0; i < 8; i++) this.g[i] = Math.pow(10, -3 * this.len[i] / (this.sr * rt60));
  }

  reset() {
    this.buf.fill(0); this.apBuf.fill(0); this.pos.fill(0); this.apPos.fill(0); this.lp.fill(0); this.hp = 0;
  }

  process(inp, oL, oR, n, gain) {
    const buf = this.buf, off = this.off, len = this.len, pos = this.pos, lp = this.lp, g = this.g;
    const o0 = off[0], o1 = off[1], o2 = off[2], o3 = off[3], o4 = off[4], o5 = off[5], o6 = off[6], o7 = off[7];
    const n0 = len[0], n1 = len[1], n2 = len[2], n3 = len[3], n4 = len[4], n5 = len[5], n6 = len[6], n7 = len[7];
    const g0 = g[0], g1 = g[1], g2 = g[2], g3 = g[3], g4 = g[4], g5 = g[5], g6 = g[6], g7 = g[7];
    let p0 = pos[0], p1 = pos[1], p2 = pos[2], p3 = pos[3], p4 = pos[4], p5 = pos[5], p6 = pos[6], p7 = pos[7];
    let l0 = lp[0], l1 = lp[1], l2 = lp[2], l3 = lp[3], l4 = lp[4], l5 = lp[5], l6 = lp[6], l7 = lp[7];
    const d = this.damp, c = 1 - d, H = 0.35355339059327373, hpK = this.hpK;
    const ab = this.apBuf, ao0 = this.apOff[0], ao1 = this.apOff[1], ao2 = this.apOff[2];
    const an0 = this.apLen[0], an1 = this.apLen[1], an2 = this.apLen[2];
    let q0 = this.apPos[0], q1 = this.apPos[1], q2 = this.apPos[2];
    let hp = this.hp;
    const ga = 0.62, E = 1e-20;
    for (let i = 0; i < n; i++) {
      let x = inp[i];
      hp += hpK * (x - hp); x -= hp;
      // input diffusion: three Schroeder all-passes in series
      let vd = ab[ao0 + q0], v = x + ga * vd; x = vd - ga * v; ab[ao0 + q0] = v; if (++q0 >= an0) q0 = 0;
      vd = ab[ao1 + q1]; v = x + ga * vd; x = vd - ga * v; ab[ao1 + q1] = v; if (++q1 >= an1) q1 = 0;
      vd = ab[ao2 + q2]; v = x + ga * vd; x = vd - ga * v; ab[ao2 + q2] = v; if (++q2 >= an2) q2 = 0;

      const r0 = buf[o0 + p0], r1 = buf[o1 + p1], r2 = buf[o2 + p2], r3 = buf[o3 + p3];
      const r4 = buf[o4 + p4], r5 = buf[o5 + p5], r6 = buf[o6 + p6], r7 = buf[o7 + p7];
      l0 = c * r0 + d * l0 + E; l1 = c * r1 + d * l1 + E; l2 = c * r2 + d * l2 + E; l3 = c * r3 + d * l3 + E;
      l4 = c * r4 + d * l4 + E; l5 = c * r5 + d * l5 + E; l6 = c * r6 + d * l6 + E; l7 = c * r7 + d * l7 + E;
      const y0 = l0 * g0, y1 = l1 * g1, y2 = l2 * g2, y3 = l3 * g3, y4 = l4 * g4, y5 = l5 * g5, y6 = l6 * g6, y7 = l7 * g7;
      // fast Walsh-Hadamard transform (orthogonal feedback matrix)
      const a0 = y0 + y1, a1 = y0 - y1, a2 = y2 + y3, a3 = y2 - y3, a4 = y4 + y5, a5 = y4 - y5, a6 = y6 + y7, a7 = y6 - y7;
      const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
      buf[o0 + p0] = (b0 + b4) * H + x; buf[o1 + p1] = (b1 + b5) * H - x;
      buf[o2 + p2] = (b2 + b6) * H + x; buf[o3 + p3] = (b3 + b7) * H + x;
      buf[o4 + p4] = (b0 - b4) * H - x; buf[o5 + p5] = (b1 - b5) * H + x;
      buf[o6 + p6] = (b2 - b6) * H - x; buf[o7 + p7] = (b3 - b7) * H - x;
      if (++p0 >= n0) p0 = 0; if (++p1 >= n1) p1 = 0; if (++p2 >= n2) p2 = 0; if (++p3 >= n3) p3 = 0;
      if (++p4 >= n4) p4 = 0; if (++p5 >= n5) p5 = 0; if (++p6 >= n6) p6 = 0; if (++p7 >= n7) p7 = 0;
      oL[i] += gain * ((l0 - l1) + (l2 - l3) + (l4 - l5) + (l6 - l7));
      oR[i] += gain * ((l0 + l1) - (l2 + l3) + (l4 + l5) - (l6 + l7));
    }
    pos[0] = p0; pos[1] = p1; pos[2] = p2; pos[3] = p3; pos[4] = p4; pos[5] = p5; pos[6] = p6; pos[7] = p7;
    lp[0] = l0; lp[1] = l1; lp[2] = l2; lp[3] = l3; lp[4] = l4; lp[5] = l5; lp[6] = l6; lp[7] = l7;
    this.apPos[0] = q0; this.apPos[1] = q1; this.apPos[2] = q2;
    this.hp = hp;
  }
}

/* Three-voice chorus (slowly modulated delay taps). Mono in, stereo out (added to oL/oR). */
export class Chorus {
  constructor(sr) {
    this.sr = sr;
    let size = 1024; while (size < sr * 0.06) size <<= 1;
    this.buf = new Float32Array(size);
    this.mask = size - 1;
    this.w = 0;
    this.ph = new Float64Array([0.05, 0.38, 0.71]);
    this.inc = new Float64Array([0.47, 0.61, 0.79]).map(function (r) { return r / sr; });
    this.base = new Float64Array([0.0125, 0.0175, 0.0225]).map(function (t) { return t * sr; });
    this.depth = 0.0019 * sr;
  }

  reset() { this.buf.fill(0); }

  process(inp, oL, oR, n, gain) {
    const buf = this.buf, mask = this.mask, depth = this.depth;
    const b0 = this.base[0], b1 = this.base[1], b2 = this.base[2];
    const i0 = this.inc[0], i1 = this.inc[1], i2 = this.inc[2];
    let p0 = this.ph[0], p1 = this.ph[1], p2 = this.ph[2], w = this.w;
    const gl0 = gain * 0.62, gr0 = gain * 0.2, gl1 = gain * 0.45, gr1 = gain * 0.45, gl2 = gain * 0.2, gr2 = gain * 0.62;
    for (let i = 0; i < n; i++) {
      buf[w & mask] = inp[i];
      const d0 = b0 + depth * sinCyc(p0), d1 = b1 + depth * sinCyc(p1), d2 = b2 + depth * sinCyc(p2);
      const s0 = w - d0, s1 = w - d1, s2 = w - d2;
      const f0 = Math.floor(s0), f1 = Math.floor(s1), f2 = Math.floor(s2);
      const j0 = f0 & mask, j1 = f1 & mask, j2 = f2 & mask;
      const t0 = buf[j0] + (s0 - f0) * (buf[(j0 + 1) & mask] - buf[j0]);
      const t1 = buf[j1] + (s1 - f1) * (buf[(j1 + 1) & mask] - buf[j1]);
      const t2 = buf[j2] + (s2 - f2) * (buf[(j2 + 1) & mask] - buf[j2]);
      oL[i] += gl0 * t0 + gl1 * t1 + gl2 * t2;
      oR[i] += gr0 * t0 + gr1 * t1 + gr2 * t2;
      p0 += i0; if (p0 >= 1) p0 -= 1;
      p1 += i1; if (p1 >= 1) p1 -= 1;
      p2 += i2; if (p2 >= 1) p2 -= 1;
      w++;
    }
    this.ph[0] = p0; this.ph[1] = p1; this.ph[2] = p2; this.w = w & mask;
  }
}

/* Peak-follower limiter (no look-ahead, so no latency) followed by a smooth clipper. Output is always within +-1.
   Reads the bus pair, applies the master gain `pre` and writes into oL/oR starting at `off`. Non-finite input -> silence. */
export class Limiter {
  constructor(sr) {
    this.env = 0; this.gain = 1; this.pkL = 0; this.pkR = 0;
    this.envRel = Math.exp(-1 / (0.09 * sr));
    this.att = 1 - Math.exp(-1 / (0.0007 * sr));
    this.rel = 1 - Math.exp(-1 / (0.03 * sr));
    this.thr = 0.82;
  }

  reset() { this.env = 0; this.gain = 1; }

  process(L, R, n, pre, oL, oR, off) {
    let env = this.env, gain = this.gain, pkL = this.pkL, pkR = this.pkR;
    const envRel = this.envRel, att = this.att, rel = this.rel, thr = this.thr, knee = 0.9;
    for (let i = 0; i < n; i++) {
      let l = L[i] * pre, r = R[i] * pre;
      if (!(l > -64 && l < 64)) l = 0;
      if (!(r > -64 && r < 64)) r = 0;
      const a = Math.max(l < 0 ? -l : l, r < 0 ? -r : r);
      env = a > env ? a : env * envRel;
      const tg = env > thr ? thr / env : 1;
      gain += (tg - gain) * (tg < gain ? att : rel);
      l *= gain; r *= gain;
      if (l > knee) l = knee + 0.1 * sat((l - knee) * 10); else if (l < -knee) l = -knee + 0.1 * sat((l + knee) * 10);
      if (r > knee) r = knee + 0.1 * sat((r - knee) * 10); else if (r < -knee) r = -knee + 0.1 * sat((r + knee) * 10);
      oL[off + i] = l; oR[off + i] = r;
      const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
      if (al > pkL) pkL = al;
      if (ar > pkR) pkR = ar;
    }
    this.env = env < 1e-30 ? 0 : env; this.gain = gain; this.pkL = pkL; this.pkR = pkR;
  }
}
