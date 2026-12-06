/* The loudness of stereo PCM as ITU-R BS.1770-4 / EBU R128 define it: K-weighting, 400 ms blocks every 100 ms, an absolute gate at -70 LUFS and a
   relative gate 10 LU below the average. Used to level the sound engines against each other and to show the level of an export.
   W.loudness.measure(l, r, sampleRate) -> {lufs (integrated), momMax (loudest 400 ms), peak (linear, sample peak), peakDb, rmsDb (plain, ungated)}
   W.loudness.normalize(l, r, sampleRate, o) takes the Float32Arrays to a target loudness in place, with a look-ahead peak limiter (see below). */
(function (W) {
  'use strict';
  const L = W.loudness = {};
  const OFFSET = -0.691;

  // the two biquads of the K-weighting for any sample rate: [b0, b1, b2, a1, a2]
  L.shelf = function (fs) {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan(Math.PI * f0 / fs), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    return [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  };
  L.highpass = function (fs) {
    const f0 = 38.13547087602444, Q = 0.5003270373238773;
    const K = Math.tan(Math.PI * f0 / fs), a0 = 1 + K / Q + K * K;
    return [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  };

  // the sums of the squared K-weighted samples in every 100 ms hop, and the sample peak and the plain energy of the channel
  function hops(x, fs, hop) {
    const s = L.shelf(fs), h = L.highpass(fs), n = x.length, out = new Float64Array(Math.ceil(n / hop));
    let a1 = 0, a2 = 0, c1 = 0, c2 = 0, peak = 0, energy = 0;   // direct form II transposed state of both stages
    let k = 0, acc = 0;
    for (let i = 0; i < n; i++) {
      const v = x[i], av = v < 0 ? -v : v;
      if (av > peak) peak = av;
      energy += v * v;
      const y1 = s[0] * v + a1;
      a1 = s[1] * v - s[3] * y1 + a2;
      a2 = s[2] * v - s[4] * y1;
      const y2 = h[0] * y1 + c1;
      c1 = h[1] * y1 - h[3] * y2 + c2;
      c2 = h[2] * y1 - h[4] * y2;
      acc += y2 * y2;
      if (++k === hop) { out[(i / hop) | 0] = acc; acc = 0; k = 0; }
    }
    if (k) out[out.length - 1] = acc;
    return { sums: out, peak: peak, energy: energy };
  }

  const db = function (x) { return x > 0 ? 20 * Math.log10(x) : -Infinity; };

  L.measure = function (l, r, fs) {
    const hop = Math.round(fs * 0.1), blk = Math.round(fs * 0.4), per = blk / hop;
    const a = hops(l, fs, hop), b = r && r !== l ? hops(r, fs, hop) : null;
    const n = l.length, nh = a.sums.length, z = [];
    const energy = a.energy + (b ? b.energy : 0), count = n * (b ? 2 : 1);
    const peak = Math.max(a.peak, b ? b.peak : 0);
    // the mono case is measured as two identical channels, which is how a mono file is played on two speakers
    for (let j = 0; j + per <= nh; j++) {
      let s = 0;
      for (let k = 0; k < per; k++) s += a.sums[j + k] + (b ? b.sums[j + k] : a.sums[j + k]);
      z.push(s / blk);
    }
    const lk = function (v) { return v > 0 ? OFFSET + 10 * Math.log10(v) : -Infinity; };
    let momMax = -Infinity, sum = 0, cnt = 0;
    for (let j = 0; j < z.length; j++) {
      const v = lk(z[j]);
      if (v > momMax) momMax = v;
      if (v > -70) { sum += z[j]; cnt++; }
    }
    let lufs = -Infinity;
    if (cnt) {
      const gate = lk(sum / cnt) - 10;
      let s2 = 0, c2 = 0;
      for (let j = 0; j < z.length; j++) if (lk(z[j]) > gate) { s2 += z[j]; c2++; }
      if (c2) lufs = lk(s2 / c2);
    }
    return { lufs: lufs, momMax: momMax, peak: peak, peakDb: db(peak), rmsDb: energy > 0 ? 10 * Math.log10(energy / count) : -Infinity };
  };

  // ---------------------------------------------------------------- levelling
  const AHEAD = 0.003, RELEASE = 0.1;   // seconds: how far the limiter looks ahead (and how long its attack ramp is), and how slowly it lets go

  // Multiplies l and r in place by g and keeps every sample at or under `ceil` (linear) with a look-ahead limiter that is linked across the channels.
  // The gain a peak needs is the lowest of the `ahead` samples from it on, averaged over the `ahead` windows that contain it. That is at or below
  // what the peak needs when the peak arrives, and it was reached in a smooth ramp. The gain returns slowly. Gives the deepest reduction in dB.
  function gainLimit(l, r, g, ceil, fs) {
    const n = l.length, st = !!r && r !== l;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      let a = l[i];
      if (a < 0) a = -a;
      if (a > peak) peak = a;
      if (st) { let b = r[i]; if (b < 0) b = -b; if (b > peak) peak = b; }
    }
    if (peak * g <= ceil) {
      for (let i = 0; i < n; i++) { l[i] *= g; if (st) r[i] *= g; }
      return 0;
    }
    const ahead = Math.max(2, Math.round(fs * AHEAD)), size = ahead + 1, rel = 1 - Math.exp(-1 / (RELEASE * fs));
    const qv = new Float64Array(size), qi = new Int32Array(size), ring = new Float64Array(ahead);   // the minimum of the window: a deque of the rising values
    let head = 0, tail = 0, cnt = 0, ri = 0, sum = 0, gr = 1, deepest = 1;
    const push = function (j) {
      let v = 1;
      if (j < n) {
        let a = l[j] * g;
        if (a < 0) a = -a;
        if (st) { let b = r[j] * g; if (b < 0) b = -b; if (b > a) a = b; }
        if (a > ceil) v = ceil / a;
      }
      while (cnt > 0) {
        const last = tail === 0 ? size - 1 : tail - 1;
        if (qv[last] < v) break;
        tail = last;
        cnt--;
      }
      qv[tail] = v;
      qi[tail] = j;
      if (++tail === size) tail = 0;
      cnt++;
    };
    for (let j = 0; j < ahead - 1; j++) push(j);
    for (let i = 0; i < n; i++) {
      push(i + ahead - 1);
      while (qi[head] < i) { if (++head === size) head = 0; cnt--; }
      const gm = qv[head];
      if (i === 0) { ring.fill(gm); sum = gm * ahead; }   // the windows before the start are taken to be the first one
      sum += gm - ring[ri];
      ring[ri] = gm;
      if (++ri === ahead) ri = 0;
      const gs = sum / ahead, up = gr + (1 - gr) * rel;
      gr = gs < up ? gs : up;
      if (gr < deepest) deepest = gr;
      const k = g * gr;
      l[i] *= k;
      if (st) r[i] *= k;
    }
    return Math.max(0, -20 * Math.log10(deepest));
  }

  // Takes l and r (Float32Arrays, changed in place) to a loudness: a gain, then the limiter, measured again and corrected until it is close
  // (the limiter takes a little loudness back). o.target (LUFS, -17), o.ceiling (dBFS of the highest sample, -2), o.maxGain (dB in all, 24),
  // o.maxLimit (dB a peak may have to be pulled down, 6; a piece that would need more stops short of the target), o.onProgress(0..1)
  // -> {before, after (both as measure gives them), gainDb (in all), limitDb (the deepest reduction), reached (within 0.25 LU), silent}
  L.normalize = function (l, r, fs, o) {
    o = o || {};
    const target = typeof o.target === 'number' ? o.target : -17, ceilDb = typeof o.ceiling === 'number' ? o.ceiling : -2;
    const maxUp = typeof o.maxGain === 'number' ? o.maxGain : 24, maxLimit = typeof o.maxLimit === 'number' ? o.maxLimit : 6;
    const ceil = Math.pow(10, ceilDb / 20) * 0.9999, say = typeof o.onProgress === 'function' ? o.onProgress : function () {}, PASSES = 4;
    say(0);
    let m = L.measure(l, r, fs);
    const out = { before: m, after: m, gainDb: 0, limitDb: 0, reached: false, silent: !isFinite(m.lufs) };
    if (out.silent) { say(1); return out; }
    const room = ceilDb + maxLimit - m.peakDb;   // the most gain the loudest sample may be given in all
    say(0.15);
    for (let pass = 0; pass < PASSES; pass++) {
      const want = Math.min(target - m.lufs, maxUp - out.gainDb, room - out.gainDb);
      if (Math.abs(want) < (pass ? 0.05 : 0.001)) break;
      const deep = gainLimit(l, r, Math.pow(10, want / 20), ceil, fs);
      out.gainDb += want;
      if (deep > out.limitDb) out.limitDb = deep;
      m = L.measure(l, r, fs);
      say(0.15 + 0.85 * (pass + 1) / PASSES);
    }
    out.after = m;
    out.reached = Math.abs(target - m.lufs) <= 0.25;
    say(1);
    return out;
  };
})(typeof window !== 'undefined' ? (window.W = window.W || {}) : typeof self !== 'undefined' ? (self.W = self.W || {}) : (global.W = global.W || {}));
