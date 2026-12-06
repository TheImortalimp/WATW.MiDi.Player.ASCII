'use strict';
/* loudness.js against the numbers of ITU-R BS.1770-4 */
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./helpers.cjs');

const W = load('loudness.js');
const L = W.loudness;

function sine(f, amp, fs, secs) {
  const n = Math.round(fs * secs), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / fs);
  return x;
}
const near = function (a, b, tol, msg) { assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' is not within ' + tol + ' of ' + b); };

test('the K-weighting filters are the ones of the standard at 48 kHz', () => {
  const s = L.shelf(48000), h = L.highpass(48000);
  [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585].forEach((v, i) => near(s[i], v, 1e-6, 'shelf ' + i));
  [1, -2, 1, -1.99004745483398, 0.99007225036621].forEach((v, i) => near(h[i], v, 1e-6, 'high-pass ' + i));
});

test('a 997 Hz sine in both channels measures its own level in LUFS, whatever the sample rate', () => {
  [48000, 44100, 96000].forEach((fs) => {
    const x = sine(997, 0.1, fs, 6), m = L.measure(x, x.slice(), fs);
    near(m.lufs, -20, 0.1, fs + ' Hz integrated');
    near(m.momMax, -20, 0.1, fs + ' Hz momentary');
    near(m.peakDb, -20, 0.01, fs + ' Hz peak');
    near(m.rmsDb, -23.01, 0.01, fs + ' Hz plain rms');
  });
});

test('the same sine in one channel is 3 LU quieter, and a mono signal counts as two identical channels', () => {
  const x = sine(997, 0.1, 48000, 5), silent = new Float32Array(x.length);
  near(L.measure(x, silent, 48000).lufs, -23.01, 0.1, 'left only');
  near(L.measure(x, null, 48000).lufs, -20, 0.1, 'mono');
});

test('twice the amplitude is 6.02 LU louder; the level of the filters: high notes count more than 1 kHz, low rumble much less', () => {
  const a = sine(997, 0.05, 48000, 5), b = sine(997, 0.1, 48000, 5);
  near(L.measure(b, b, 48000).lufs - L.measure(a, a, 48000).lufs, 6.02, 0.01);
  const hi = sine(10000, 0.1, 48000, 5), lo = sine(30, 0.1, 48000, 5), ref = L.measure(b, b, 48000).lufs;
  const dh = L.measure(hi, hi, 48000).lufs - ref, dl = L.measure(lo, lo, 48000).lufs - ref;
  assert.ok(dh > 2.8 && dh < 4.2, 'a 10 kHz sine is about 3.5 LU above a 1 kHz one: ' + dh.toFixed(2));
  assert.ok(dl < -6, 'a 30 Hz sine is far below a 1 kHz one: ' + dl.toFixed(2));
});

// the 3 blocks that straddle the end of a tone still pass the gates and cost it a fraction of a dB, so the tones are long
function gated(first, second) {
  const x = new Float32Array(first.length + second.length);
  x.set(first, 0);
  x.set(second, first.length);
  return x;
}

test('the gates: silence (absolute) and a much quieter passage (relative) do not pull the integrated level down', () => {
  const fs = 48000, tone = sine(997, 0.1, fs, 10);
  const afterSilence = gated(tone, sine(997, 0.00001, fs, 6)), afterQuiet = gated(tone, sine(997, 0.001, fs, 10));
  near(L.measure(afterSilence, afterSilence, fs).lufs, -20, 0.1, 'after -100 dBFS');
  near(L.measure(afterQuiet, afterQuiet, fs).lufs, -20, 0.1, 'after -40 dB, which is above the absolute gate but 40 LU under the average');
  near(L.measure(afterQuiet, afterQuiet, fs).rmsDb, -26.02, 0.05, 'the plain rms has no gate and is pulled down by half');
  const n = new Float32Array(fs * 3);
  const m = L.measure(n, n, fs);
  assert.strictEqual(m.lufs, -Infinity);
  assert.strictEqual(m.peakDb, -Infinity);
  assert.strictEqual(m.rmsDb, -Infinity);
});

test('a signal shorter than one block measures nothing, instead of crashing', () => {
  const x = sine(997, 0.1, 48000, 0.2), m = L.measure(x, x, 48000);
  assert.strictEqual(m.lufs, -Infinity);
  near(m.peakDb, -20, 0.01);
});

// ---------------------------------------------------------------- normalize
const maxAbs = function (x) { let m = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > m) m = a; } return m; };
const lin = function (db) { return Math.pow(10, db / 20); };

test('normalize takes a quiet tone up and a loud one down to the target, as a plain gain', () => {
  const fs = 48000;
  [0.02, 0.8].forEach((amp) => {
    const l = sine(997, amp, fs, 6), r = l.slice(), was = l.slice(), seen = [];
    const o = L.normalize(l, r, fs, { target: -17, ceiling: -2, onProgress: (f) => seen.push(f) });
    near(o.after.lufs, -17, 0.06, 'amplitude ' + amp);
    near(L.measure(l, r, fs).lufs, o.after.lufs, 0.001, 'the report is the signal');
    near(o.gainDb, -17 - o.before.lufs, 0.1, 'the gain');
    assert.strictEqual(o.limitDb, 0, 'a sine needs no limiter');
    assert.ok(o.reached && !o.silent);
    const k = lin(o.gainDb);
    for (let i = 0; i < l.length; i += 977) near(l[i], was[i] * k, 1e-5, 'sample ' + i);
    assert.strictEqual(seen[0], 0);
    assert.strictEqual(seen[seen.length - 1], 1);
    seen.forEach((f, i) => assert.ok(!i || f >= seen[i - 1], 'progress goes forward'));
  });
});

// a quiet tone with a 1 ms click in every half second: the clicks are what the limiter has to catch
function clicks(fs, secs, tone, click) {
  const l = sine(997, tone, fs, secs), r = l.slice(), len = Math.round(fs * 0.001);
  for (let t = 0.25; t < secs; t += 0.5) {
    const i0 = Math.round(t * fs);
    for (let i = i0; i < i0 + len; i++) { l[i] = click; r[i] = -click / 2; }
  }
  return { l: l, r: r };
}

test('normalize catches clicks with the limiter, and the level still gets to the target', () => {
  const fs = 48000, { l, r } = clicks(fs, 8, 0.05, 0.5);
  const o = L.normalize(l, r, fs, { target: -17, ceiling: -2 });
  assert.ok(maxAbs(l) <= lin(-2) && maxAbs(r) <= lin(-2), 'nothing past the ceiling: ' + maxAbs(l) + ' ' + maxAbs(r));
  assert.ok(o.limitDb > 2 && o.limitDb <= 6.5, 'the clicks were pulled down: ' + o.limitDb.toFixed(2) + ' dB');
  assert.ok(o.reached, 'reached: ' + o.after.lufs.toFixed(2));
  near(o.after.lufs, -17, 0.25);
  near(o.after.peakDb, -2, 0.1, 'the peak sits at the ceiling');
  near(maxAbs(sliceOf(l, fs * 0.68, fs * 0.72)), 0.05 * lin(o.gainDb), 0.002, 'the tone between two clicks, after the release, has only the gain');
});
function sliceOf(x, a, b) { return x.subarray(Math.round(a), Math.round(b)); }

test('normalize never lets a sample past the ceiling, even when the target cannot be reached', () => {
  const fs = 44100, n = fs * 4, l = new Float32Array(n), r = new Float32Array(n);
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  for (let i = 0; i < n; i++) {
    l[i] = rnd() * 0.3 * (i % 7000 < 40 ? 6 : 1);
    r[i] = rnd() * 0.3 * (i % 9000 < 30 ? 6 : 1);
  }
  const o = L.normalize(l, r, fs, { target: -8, ceiling: -3 });
  assert.ok(maxAbs(l) <= lin(-3) && maxAbs(r) <= lin(-3), 'nothing past the ceiling: ' + maxAbs(l) + ' ' + maxAbs(r));
  assert.ok(o.limitDb <= 6.5, 'no peak is pulled down by more than maxLimit: ' + o.limitDb.toFixed(2));
  assert.strictEqual(o.reached, false, 'loud bursts do not let it reach -8 LUFS: ' + o.after.lufs.toFixed(2));
  assert.ok(o.after.lufs > o.before.lufs, 'it still got as close as it could');
});

test('normalize leaves silence alone, and stops at maxGain for a tone that is far too quiet', () => {
  const fs = 48000, z = new Float32Array(fs * 3), zr = z.slice();
  const s = L.normalize(z, zr, fs);
  assert.ok(s.silent && !s.reached);
  assert.strictEqual(s.gainDb, 0);
  assert.ok(z.every((v) => v === 0) && zr.every((v) => v === 0));

  const q = sine(997, 0.0005, fs, 6), qr = q.slice();
  const p = L.normalize(q, qr, fs, { target: -17, maxGain: 24 });
  near(p.gainDb, 24, 0.001, 'the gain is capped');
  near(p.after.lufs, p.before.lufs + 24, 0.05);
  assert.ok(!p.reached);
});

test('normalize takes one array that is given as both channels for a single channel: the gain is applied once', () => {
  const fs = 48000, x = sine(997, 0.02, fs, 6);
  const o = L.normalize(x, x, fs, { target: -17 });
  near(o.after.lufs, -17, 0.06);
  near(maxAbs(x), 0.02 * lin(o.gainDb), 1e-4);
});
