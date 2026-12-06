'use strict';
/* SoundFont engine (src/renderer/audio/sf-worklet-src.mjs) driven in Node without AudioWorklet globals, using the real
   GeneralUser GS bank. The bundle smoke test at the end needs `npm run build:worklets` to have run first. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { load, samples, root } = require('./helpers.cjs');

const SF2 = path.join(root, 'soundfonts', 'GeneralUser-GS.sf2');
const SRC = path.join(root, 'src', 'renderer', 'audio', 'sf-worklet-src.mjs');
const BUNDLE = path.join(root, 'src', 'renderer', 'audio', 'sf-worklet.js');
const skipSf = fs.existsSync(SF2) ? false : 'soundfonts/GeneralUser-GS.sf2 is missing (run: npm run fetch:soundfont)';
const skipBundle = skipSf || (fs.existsSync(BUNDLE) ? false : 'src/renderer/audio/sf-worklet.js is missing (run: npm run build:worklets)');

let sfBytes = null;
const sfBuffer = () => {
  if (!sfBytes) { const f = fs.readFileSync(SF2); sfBytes = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength); }
  return sfBytes;
};
let modPromise = null;
const engineModule = () => modPromise || (modPromise = import(pathToFileURL(SRC).href));

/* A fake audio thread: render() runs the engine in 128-frame quanta and advances the frame counter like currentFrame. */
async function makeRig(opts) {
  const o = Object.assign({ sr: 48000, soundfont: true, dry: false }, opts);
  const mod = await engineModule();
  const rig = { sr: o.sr, frame: 0, msgs: [] };
  rig.engine = new mod.SfEngine({ sampleRate: o.sr, getFrame: () => rig.frame, post: (m) => rig.msgs.push(m), maxVoices: o.maxVoices });
  rig.send = (...evs) => rig.engine.handle({ cmd: 'midi', evs });
  rig.cmd = (cmd, extra) => rig.engine.handle(Object.assign({ cmd }, extra));
  rig.t = (sec) => (rig.frame + Math.round(sec * rig.sr)) / rig.sr;
  rig.render = (frames) => {
    const l = new Float32Array(frames);
    const r = new Float32Array(frames);
    for (let off = 0; off < frames; off += 128) {
      const n = Math.min(128, frames - off);
      rig.engine.process(l.subarray(off, off + n), r.subarray(off, off + n));
      rig.frame += n;
    }
    return { l, r };
  };
  rig.sec = (s) => Math.round(s * rig.sr);
  rig.errors = () => rig.msgs.filter((m) => m.type === 'error');
  if (o.soundfont) {
    const reply = await rig.cmd('soundfont', { id: 1, buffer: sfBuffer() });
    assert.equal(reply.ok, true, reply.error);
  }
  if (o.dry) rig.cmd('config', { reverb: 0, chorus: 0 });
  return rig;
}

const peakOf = (x, a = 0, b = x.length) => { let p = 0; for (let i = a; i < b; i++) { const v = Math.abs(x[i]); if (v > p) p = v; } return p; };
const rmsOf = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };
const rms2 = (o, a = 0, b = o.l.length) => Math.sqrt((rmsOf(o.l, a, b) ** 2 + rmsOf(o.r, a, b) ** 2) / 2);
const dB = (ratio) => 20 * Math.log10(Math.max(ratio, 1e-12));
const finite = (x) => { for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) return false; return true; };
const maxStep = (x, a, b) => { let m = 0; for (let i = a + 1; i < b; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; };
const firstNonZero = (o, from = 0) => { for (let i = from; i < o.l.length; i++) if (o.l[i] !== 0 || o.r[i] !== 0) return i; return -1; };

/* Cents away from `guess` of the strongest partial near it: Hann-windowed DFT scanned at 0.5-cent steps, parabolic peak. */
function centsFrom(x, sr, guess) {
  const n = x.length;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  const steps = 241;
  const mag = new Float64Array(steps);
  for (let k = 0; k < steps; k++) {
    const wd = (2 * Math.PI * guess * Math.pow(2, ((k - 120) * 0.5) / 1200)) / sr;
    const c = Math.cos(wd);
    const s = Math.sin(wd);
    let cr = 1, ci = 0, re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      re += w[i] * cr; im += w[i] * ci;
      const t = cr * c - ci * s; ci = cr * s + ci * c; cr = t;
    }
    mag[k] = Math.hypot(re, im);
  }
  let best = 0;
  for (let k = 1; k < steps; k++) if (mag[k] > mag[best]) best = k;
  let off = 0;
  if (best > 0 && best < steps - 1) {
    const a = mag[best - 1], b = mag[best], c = mag[best + 1];
    off = (0.5 * (a - c)) / (a - 2 * b + c);
  }
  return (best - 120 + off) * 0.5;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

function powerSpectrum(x, from) {
  const n = 4096;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  const p = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return p;
}

function centroid(x, from, sr) {
  const p = powerSpectrum(x, from);
  let num = 0, den = 0;
  for (let i = 1; i < p.length; i++) { num += (i * sr / 4096) * p[i]; den += p[i]; }
  return num / Math.max(den, 1e-30);
}

/* 20 log-spaced band levels (100 Hz - 10 kHz) in dB with the mean removed: a loudness-independent timbre fingerprint. */
function timbre(x, from, sr) {
  const p = powerSpectrum(x, from);
  const bands = new Float64Array(20);
  for (let b = 0; b < 20; b++) {
    const lo = Math.max(1, Math.round((100 * Math.pow(100, b / 20)) * 4096 / sr));
    const hi = Math.max(lo + 1, Math.round((100 * Math.pow(100, (b + 1) / 20)) * 4096 / sr));
    let s = 0;
    for (let i = lo; i < hi; i++) s += p[i];
    bands[b] = 10 * Math.log10(s / (hi - lo) + 1e-20);
  }
  const mean = bands.reduce((a, v) => a + v, 0) / 20;
  return bands.map((v) => v - mean);
}
const timbreDistance = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);

/* One note on channel 0 in a fresh dry rig: returns the rendered stereo audio. */
async function playNote({ prog = 0, bank = null, key = 69, vel = 100, sec = 0.8, pre = [], sr = 48000, dry = true, ch = 0 }) {
  const rig = await makeRig({ sr, dry });
  const evs = [];
  if (bank !== null) evs.push([0, 0xB0, ch, 0, bank]);
  evs.push([0, 0xC0, ch, prog]);
  for (const e of pre) evs.push(e);
  evs.push([0, 0x90, ch, key, vel]);
  rig.send(...evs);
  return { rig, out: rig.render(Math.round(sec * sr)) };
}

const hz = (key) => 440 * Math.pow(2, (key - 69) / 12);

test('chord on program 0: audible, finite, bounded; stats arrive about every 100 ms', { skip: skipSf }, async () => {
  const rig = await makeRig();
  rig.send([0, 0xC0, 0, 0], [0, 0x90, 0, 60, 100], [0, 0x90, 0, 64, 100], [0, 0x90, 0, 67, 100]);
  const { l, r } = rig.render(rig.sr * 2);
  assert.ok(finite(l) && finite(r));
  const pk = Math.max(peakOf(l), peakOf(r));
  assert.ok(pk > 0.03 && pk < 2, 'peak ' + pk);
  assert.ok(rms2({ l, r }, 0, 24000) > 0.005, 'rms');
  const stats = rig.msgs.filter((m) => m.type === 'stats');
  assert.ok(stats.length >= 19 && stats.length <= 21, 'stats count ' + stats.length);
  assert.ok(stats.some((s) => s.voices >= 3), 'voices stat');
  assert.ok(Math.abs(Math.max(...stats.map((s) => Math.max(s.peak[0], s.peak[1]))) - pk) < pk * 0.01, 'peak stat matches output');
  assert.equal(rig.errors().length, 0);
});

test('ping is answered with its id (everything sent before it has been received)', { skip: skipSf }, async () => {
  const rig = await makeRig({ soundfont: false });
  rig.send([0, 0x90, 0, 60, 100]);
  rig.cmd('ping', { id: 5 });
  assert.deepEqual(rig.msgs.filter((m) => m.type === 'pong'), [{ type: 'pong', id: 5 }]);
});

for (const sr of [48000, 44100]) {
  test('pitch accuracy within +-10 cents at ' + sr + ' Hz (A2, A4, C6 on organ, square lead and piano)', { skip: skipSf }, async (t) => {
    const worst = [];
    for (const prog of [19, 80, 0]) {
      for (const key of [45, 69, 84]) {
        const { out } = await playNote({ prog, key, sr, sec: 1.0 });
        const seg = out.l.subarray(Math.round(0.25 * sr), Math.round(0.85 * sr));
        const cents = centsFrom(seg, sr, hz(key));
        worst.push(prog + '/' + key + ':' + cents.toFixed(1));
        assert.ok(Math.abs(cents) <= 10, 'program ' + prog + ' key ' + key + ' is ' + cents.toFixed(1) + ' cents off');
      }
    }
    t.diagnostic('cents ' + worst.join(' '));
  });
}

test('velocity: loudness rises monotonically with velocity', { skip: skipSf }, async () => {
  const levels = [];
  for (const vel of [10, 30, 60, 90, 127]) {
    const { out } = await playNote({ prog: 0, vel, sec: 0.5 });
    levels.push(rms2(out));
  }
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i] > levels[i - 1] * 1.05, 'levels ' + levels.map((v) => v.toFixed(4)).join(' '));
  assert.ok(dB(levels[4] / levels[0]) > 8, 'dynamic range');
});

test('note-off releases, CC64 sustain holds until the pedal is released', { skip: skipSf }, async () => {
  const run = async (pedal) => {
    const rig = await makeRig({ dry: true });
    const evs = [[0, 0xC0, 0, 19]];
    if (pedal) evs.push([0, 0xB0, 0, 64, 127]);
    evs.push([0, 0x90, 0, 60, 100], [0.4, 0x80, 0, 60, 0]);
    if (pedal) evs.push([1.2, 0xB0, 0, 64, 0]);
    rig.send(...evs);
    const o = rig.render(rig.sr * 2);
    const m = (a, b) => rms2(o, rig.sec(a), rig.sec(b));
    return { held: m(0.2, 0.4), afterOff: m(0.9, 1.1), afterPedal: m(1.6, 1.8) };
  };
  const plain = await run(false);
  assert.ok(plain.held > 0.01, 'held ' + plain.held);
  assert.ok(plain.afterOff < plain.held * 0.03, 'released note keeps sounding: ' + dB(plain.afterOff / plain.held).toFixed(1) + ' dB');
  const pedal = await run(true);
  assert.ok(pedal.afterOff > pedal.held * 0.5, 'pedal does not hold: ' + dB(pedal.afterOff / pedal.held).toFixed(1) + ' dB');
  assert.ok(pedal.afterPedal < pedal.held * 0.03, 'pedal release: ' + dB(pedal.afterPedal / pedal.held).toFixed(1) + ' dB');
});

test('pitch bend: +-2 semitones by default, RPN 0 changes the range', { skip: skipSf }, async () => {
  // SF2 spec scaling (as in FluidSynth): the range controller is divided by 128, so +-2 semitones reaches 198.4 cents
  const bentCents = (bend, range) => ((bend - 8192) / 8192) * range * 100 * (127 / 128);
  // centsFrom only scans +-60 cents, so aim it at the pitch the bend should produce
  const deviation = async (key, range, bend) => {
    const rpn = range === 2 ? [] : [[0, 0xB0, 0, 101, 0], [0, 0xB0, 0, 100, 0], [0, 0xB0, 0, 6, range], [0, 0xB0, 0, 38, 0], [0, 0xB0, 0, 101, 127], [0, 0xB0, 0, 100, 127]];
    const { out, rig } = await playNote({ prog: 19, key, sec: 0.8, pre: [...rpn, [0, 0xE0, 0, bend]] });
    const expected = 440 * Math.pow(2, (key - 69) / 12 + bentCents(bend, range) / 1200);
    return centsFrom(out.l.subarray(rig.sec(0.2), rig.sec(0.8)), rig.sr, expected);
  };
  const check = (what, cents) => assert.ok(Math.abs(cents) < 10, what + ': ' + cents.toFixed(1) + ' cents off');
  check('centre', await deviation(69, 2, 8192));
  check('default range up', await deviation(69, 2, 16383));
  check('default range down', await deviation(69, 2, 0));
  check('half bend', await deviation(69, 2, 12288));
  check('RPN range 12 up (A3 to A4)', await deviation(57, 12, 16383));
  check('RPN range 12 down', await deviation(81, 12, 0));
  check('RPN range 7 up', await deviation(69, 7, 16383));
});

test('CC7 volume and CC10 pan', { skip: skipSf }, async () => {
  const levels = [];
  for (const v of [0, 30, 64, 100, 127]) {
    const { out } = await playNote({ prog: 19, sec: 0.5, pre: [[0, 0xB0, 0, 7, v]] });
    levels.push(rms2(out));
  }
  assert.ok(levels[0] < 1e-4, 'CC7 0 must be silent: ' + levels[0]);
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i] > levels[i - 1] * 1.1, 'CC7 levels ' + levels.map((v) => v.toFixed(4)).join(' '));
  const side = async (pan) => {
    const { out } = await playNote({ prog: 19, sec: 0.5, pre: [[0, 0xB0, 0, 10, pan]] });
    return dB(rmsOf(out.l) / rmsOf(out.r));
  };
  assert.ok((await side(0)) > 12, 'hard left moves energy left');
  assert.ok((await side(127)) < -12, 'hard right moves energy right');
  assert.ok(Math.abs(await side(64)) < 2, 'centre is balanced');
});

test('bank and program changes select different instruments', { skip: skipSf }, async () => {
  const piano = (await playNote({ prog: 0 })).out;
  const violin = (await playNote({ prog: 40 })).out;
  assert.ok(rms2(piano) > 0.005 && rms2(violin) > 0.005);
  const d = timbreDistance(timbre(piano.l, 4800, 48000), timbre(violin.l, 4800, 48000));
  assert.ok(d > 4, 'piano and violin spectra too similar: ' + d.toFixed(2) + ' dB');
  const tine = (await playNote({ prog: 4 })).out;
  const chorusedTine = (await playNote({ prog: 4, bank: 8 })).out;
  assert.ok(rms2(chorusedTine) > 0.005);
  let diff = 0;
  for (let i = 0; i < tine.l.length; i++) diff += (tine.l[i] - chorusedTine.l[i]) ** 2;
  assert.ok(Math.sqrt(diff / tine.l.length) > 0.2 * rmsOf(tine.l), 'bank 8 variation must differ from bank 0');
  const again = (await playNote({ prog: 40 })).out;
  assert.deepEqual(Array.from(again.l.subarray(0, 2000)), Array.from(violin.l.subarray(0, 2000)), 'rendering is deterministic');
});

test('drum channel (10) notes produce distinct energetic sounds; program change picks another kit', { skip: skipSf }, async () => {
  const hit = async (key, prog) => {
    const rig = await makeRig({ dry: true });
    rig.send(...(prog === undefined ? [] : [[0, 0xC0, 9, prog]]), [0, 0x90, 9, key, 110]);
    return rig.render(rig.sec(0.6));
  };
  const cents = {};
  for (const [name, key] of [['kick', 36], ['snare', 38], ['hat', 42], ['crash', 49], ['tom', 45]]) {
    const o = await hit(key);
    assert.ok(peakOf(o.l) > 0.02 && finite(o.l), name + ' is silent');
    cents[name] = centroid(o.l, 0, 48000);
  }
  assert.ok(cents.kick * 3 < cents.hat, 'kick ' + cents.kick.toFixed(0) + ' Hz vs hat ' + cents.hat.toFixed(0) + ' Hz');
  const std = await hit(36);
  const electro = await hit(36, 24);
  let diff = 0;
  for (let i = 0; i < std.l.length; i++) diff += (std.l[i] - electro.l[i]) ** 2;
  assert.ok(Math.sqrt(diff / std.l.length) > 0.2 * rmsOf(std.l), 'program 24 selects the Electronic kit');
});

test('onset is sample accurate: mid-block, block edge and across blocks, at 48 and 44.1 kHz', { skip: skipSf }, async (t) => {
  const offsets = [];
  for (const sr of [48000, 44100]) {
    for (const f of [391, 128 * 7, 128 * 9 + 127, 5000, 12345, 30001]) {
      const rig = await makeRig({ sr, dry: true });
      rig.send([f / sr, 0x90, 9, 36, 127]);
      const o = rig.render(f + 4000);
      const first = firstNonZero(o);
      offsets.push(first - f);
      assert.ok(Math.abs(first - f) <= 1, 'sr ' + sr + ' frame ' + f + ' started at ' + first);
    }
  }
  t.diagnostic('onset offsets in frames: ' + offsets.join(' '));
});

test('flush drops pending events but lets sounding notes ring', { skip: skipSf }, async () => {
  const rig = await makeRig({ dry: true });
  rig.send([rig.t(0.1), 0x90, 0, 60, 100], [rig.t(0.2), 0x90, 0, 64, 100], [10, 0x90, 0, 67, 100]);
  assert.equal(rig.engine.queue.length, 3);
  rig.cmd('flush');
  assert.equal(rig.engine.queue.length, 0);
  assert.equal(peakOf(rig.render(rig.sec(0.5)).l), 0, 'flushed notes must never sound');
  rig.send([0, 0xC0, 0, 19], [0, 0x90, 0, 60, 100], [rig.t(0.4), 0x90, 0, 67, 100]);
  const early = rms2(rig.render(rig.sec(0.2)));
  rig.cmd('flush');
  const later = rig.render(rig.sec(0.6));
  assert.ok(rms2(later, rig.sec(0.3), rig.sec(0.6)) > early * 0.5, 'flush must not stop a sounding note');
  assert.ok(Math.abs(centsFrom(later.l.subarray(rig.sec(0.3), rig.sec(0.6)), rig.sr, hz(60))) < 15, 'only the first note is left sounding');
});

test('panic silences everything within 20 ms without a click and clears reverb tails', { skip: skipSf }, async () => {
  const rig = await makeRig();
  rig.send([0, 0xC0, 0, 19], [0, 0xB0, 0, 64, 127], [0, 0x90, 0, 48, 120], [0, 0x90, 0, 60, 120], [0, 0x90, 0, 64, 120], [0, 0x90, 0, 67, 120]);
  const before = rig.render(128 * 190);
  const P = rig.frame;
  rig.cmd('panic');
  const after = rig.render(rig.sr);
  assert.ok(rms2(before, P - 4800, P) > 0.02, 'there is something to silence');
  let last = -1;
  for (let i = 0; i < after.l.length; i++) if (Math.abs(after.l[i]) > 1e-6 || Math.abs(after.r[i]) > 1e-6) last = i;
  assert.ok(last < rig.sec(0.02), 'still audible ' + (last / rig.sr * 1000).toFixed(1) + ' ms after the panic');
  const ref = maxStep(before.l, before.l.length - 2400, before.l.length);
  const fadePeak = peakOf(before.l, before.l.length - 2400, before.l.length);
  assert.ok(maxStep(after.l, 0, 480) <= 1.5 * ref + (2 * fadePeak) / 240, 'click: step ' + maxStep(after.l, 0, 480) + ' vs normal ' + ref);
  assert.equal(peakOf(after.l, rig.sec(0.02), after.l.length), 0, 'the reverb tail must be gone');
  assert.equal(peakOf(after.r, rig.sec(0.02), after.r.length), 0);
  assert.equal(rig.engine.queue.length, 0);

  // programs and controllers stay; the pedal is released; the next note is not swallowed by the wipe
  rig.send([0, 0x90, 0, 60, 100], [rig.t(0.3), 0x80, 0, 60, 0]);
  const next = rig.render(rig.sr);
  const onset = firstNonZero(next);
  assert.ok(onset >= 0 && onset <= rig.sec(0.012), 'note after panic starts after ' + onset + ' frames');
  assert.ok(rms2(next, rig.sec(0.1), rig.sec(0.28)) > 0.02, 'program 19 (organ) is still selected');
  assert.ok(rms2(next, rig.sec(0.7), rig.sec(0.9)) < rms2(next, rig.sec(0.1), rig.sec(0.28)) * 0.05, 'sustain pedal was released by the panic');
});

test('reset restores the power-on GM state on every channel', { skip: skipSf }, async () => {
  const state = async (disturb) => {
    const rig = await makeRig({ dry: true });
    if (disturb) {
      const evs = [];
      for (let ch = 0; ch < 16; ch++) evs.push([0, 0xC0, ch, 19], [0, 0xB0, ch, 7, 20], [0, 0xB0, ch, 10, 0], [0, 0xB0, ch, 64, 127], [0, 0xE0, ch, 0]);
      evs.push([0, 0x90, 0, 60, 100]);
      rig.send(...evs);
      rig.render(rig.sec(0.2));
      rig.cmd('reset');
      rig.render(rig.sec(0.05));
    }
    rig.send([0, 0x90, 0, 69, 100], [rig.t(0.4), 0x80, 0, 69, 0], [0, 0x90, 9, 38, 100]);
    const o = rig.render(rig.sec(1));
    return { early: rms2(o, 0, rig.sec(0.1)), late: rms2(o, rig.sec(0.6), rig.sec(0.9)), bal: dB(rmsOf(o.l, 0, rig.sec(0.4)) / rmsOf(o.r, 0, rig.sec(0.4))), o };
  };
  const fresh = await state(false);
  const reset = await state(true);
  assert.ok(Math.abs(dB(reset.early / fresh.early)) < 0.7, 'level after reset differs by ' + dB(reset.early / fresh.early).toFixed(2) + ' dB');
  assert.ok(Math.abs(reset.bal - fresh.bal) < 1, 'pan after reset');
  assert.ok(Math.abs(dB(reset.late / fresh.late)) < 3, 'sustain pedal / program survived the reset');
  assert.ok(timbreDistance(timbre(fresh.o.l, 2400, 48000), timbre(reset.o.l, 2400, 48000)) < 1.5, 'timbre after reset');
});

test('sysex: master volume and GS rhythm part reach the synth', { skip: skipSf }, async () => {
  const rig = await makeRig({ dry: true });
  rig.send([0, 0xC0, 0, 19], [0, 0x90, 0, 60, 100]);
  const base = rms2(rig.render(rig.sec(0.3)), rig.sec(0.1), rig.sec(0.3));
  rig.cmd('sysex', { when: 0, data: Uint8Array.from([0xF0, 0x7F, 0x7F, 0x04, 0x01, 0x00, 0x20, 0xF7]) });
  const o = rig.render(rig.sec(0.6));
  const quiet = rms2(o, rig.sec(0.4), rig.sec(0.6));
  assert.ok(quiet < base * 0.6, 'master volume sysex ignored: ' + dB(quiet / base).toFixed(1) + ' dB');
  rig.cmd('sysex', { when: 0, data: Uint8Array.from([0xF0, 0x7E, 0x7F, 0x09, 0x01, 0xF7]) });
  rig.render(rig.sec(0.05));

  const asDrum = async (sysex) => {
    const r = await makeRig({ dry: true });
    if (sysex) r.cmd('sysex', { when: 0, data: Uint8Array.from([0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, 0x11, 0x15, 0x01, 0x19, 0xF7]) });
    r.send([0, 0x90, 0, 38, 110]);
    return r.render(r.sec(0.4));
  };
  const melodic = await asDrum(false);
  const drum = await asDrum(true);
  let diff = 0;
  for (let i = 0; i < drum.l.length; i++) diff += (drum.l[i] - melodic.l[i]) ** 2;
  assert.ok(peakOf(drum.l) > 0.02 && Math.sqrt(diff / drum.l.length) > 0.3 * rmsOf(drum.l), 'GS rhythm part switch had no effect');
});

test('config: master, reverb, chorus, maxVoices; unknown keys are ignored', { skip: skipSf }, async () => {
  const level = async (cfg) => {
    const rig = await makeRig();
    rig.cmd('config', cfg);
    rig.send([0, 0xC0, 0, 19], [0, 0x90, 0, 60, 100]);
    return rms2(rig.render(rig.sec(0.5)), rig.sec(0.1), rig.sec(0.5));
  };
  const full = await level({});
  assert.ok(Math.abs(dB((await level({ master: 0.5 })) / full) + 6.02) < 0.5, 'master 0.5');
  assert.ok(Math.abs(dB((await level({ master: 100 })) / full) - 6.02) < 0.5, 'master is clamped to 2');
  assert.ok(Math.abs(dB((await level({ bogus: 1, master: 'loud' })) / full)) < 0.01, 'unknown or invalid values change nothing');

  // a short flute note with full reverb send: after its own release only the reverb is left
  const tail = async (cfg) => {
    const rig = await makeRig();
    rig.cmd('config', cfg);
    rig.send([0, 0xC0, 0, 73], [0, 0xB0, 0, 91, 127], [0, 0x90, 0, 72, 100], [0.1, 0x80, 0, 72, 0]);
    return rms2(rig.render(rig.sec(0.6)), rig.sec(0.2), rig.sec(0.4));
  };
  const wet = await tail({});
  const half = await tail({ reverb: 0.5 });
  const dryTail = await tail({ reverb: 0 });
  assert.ok(wet > half * 1.5 && half > dryTail * 3, 'reverb gain should scale the tail: ' + [wet, half, dryTail].map((v) => v.toExponential(1)).join(' '));

  // organ with full chorus send: the chorus adds a signal that scales with the gain and vanishes at 0
  const chorused = async (cfg) => {
    const rig = await makeRig();
    rig.cmd('config', { reverb: 0, ...cfg });
    rig.send([0, 0xC0, 0, 19], [0, 0xB0, 0, 93, 127], [0, 0x90, 0, 60, 100]);
    return rig.render(rig.sec(0.5)).l;
  };
  const noChorus = await chorused({ chorus: 0 });
  const extra = async (cfg) => {
    const x = await chorused(cfg);
    let d = 0, e = 0;
    for (let i = 0; i < x.length; i++) { d += (x[i] - noChorus[i]) ** 2; e += noChorus[i] ** 2; }
    return Math.sqrt(d / e);
  };
  const fullChorus = await extra({});
  const halfChorus = await extra({ chorus: 0.5 });
  assert.ok(fullChorus > 0.2, 'chorus 1 adds nothing: ' + fullChorus.toFixed(3));
  assert.ok(Math.abs(halfChorus / fullChorus - 0.5) < 0.1, 'chorus gain is linear: ' + (halfChorus / fullChorus).toFixed(3));

  const rig = await makeRig({ maxVoices: 12 });
  rig.cmd('config', { maxVoices: 10 });
  const evs = [[0, 0xC0, 0, 19]];
  for (let k = 40; k < 70; k++) evs.push([0, 0x90, 0, k, 90]);
  rig.send(...evs);
  rig.render(rig.sec(0.5));
  const peakVoices = Math.max(...rig.msgs.filter((m) => m.type === 'stats').map((m) => m.voices));
  assert.ok(peakVoices <= 10 && peakVoices >= 8, 'voice cap ' + peakVoices);
  rig.cmd('config', { maxVoices: 1000 });
  rig.cmd('config', { maxVoices: -5 });
  rig.render(rig.sec(0.1));
  assert.equal(rig.errors().length, 0);
});

test('soundfont replacement while notes sound keeps them going and reports presets', { skip: skipSf }, async () => {
  const rig = await makeRig();
  rig.send([0, 0xC0, 0, 19], [0, 0x90, 0, 60, 100], [0, 0x90, 0, 67, 100]);
  const a = rig.render(rig.sec(0.2));
  assert.ok(rms2(a, rig.sec(0.1)) > 0.01);
  const pending = rig.cmd('soundfont', { id: 2, buffer: sfBuffer().slice(0) });
  const b = rig.render(rig.sec(0.1));
  const reply = await pending;
  const c = rig.render(rig.sec(0.3));
  assert.equal(reply.ok, true, reply.error);
  assert.ok(finite(b.l) && finite(c.l) && finite(c.r));
  assert.ok(rms2(b) > 0.01 && rms2(c) > 0.01, 'notes must survive the swap');
  assert.equal(rig.errors().length, 0);
  const presets = rig.msgs.filter((m) => m.type === 'presets').pop();
  assert.ok(presets.list.length > 200 && presets.list.length === reply.presets);
  assert.deepEqual(presets.list.find((p) => p.bank === 0 && p.program === 40), { bank: 0, program: 40, name: 'Violin' });
  assert.ok(presets.list.some((p) => p.bank === 128 && p.program === 0), 'drum kits are listed as bank 128');
  assert.equal(rig.msgs.filter((m) => m.type === 'soundfont').pop().id, 2);
  rig.send([0, 0xC0, 1, 40], [0, 0x90, 1, 72, 100]);
  assert.ok(rms2(rig.render(rig.sec(0.3)), rig.sec(0.1)) > 0.01);
});

test('events before a soundfont arrives are dropped without errors', { skip: skipSf }, async () => {
  const rig = await makeRig({ soundfont: false });
  rig.send([0, 0xC0, 0, 0], [0, 0x90, 0, 60, 100], [0, 0x90, 9, 36, 100], [0, 0xB0, 0, 7, 100], [0, 0xE0, 0, 9000]);
  rig.cmd('sysex', { when: 0, data: Uint8Array.from([0xF0, 0x7E, 0x7F, 0x09, 0x01, 0xF7]) });
  rig.cmd('panic');
  rig.cmd('reset');
  rig.cmd('config', { master: 1 });
  const o = rig.render(rig.sec(0.5));
  assert.equal(peakOf(o.l) + peakOf(o.r), 0);
  assert.equal(rig.errors().length, 0);
  const reply = await rig.cmd('soundfont', { id: 5, buffer: sfBuffer() });
  assert.equal(reply.ok, true);
  rig.send([0, 0x90, 0, 60, 100]);
  assert.ok(rms2(rig.render(rig.sec(0.3)), rig.sec(0.1)) > 0.005);
});

test('malformed soundfont buffers answer ok:false and leave the working bank alone', { skip: skipSf }, async () => {
  const rig = await makeRig();
  const real = sfBuffer();
  const riff = new Uint8Array(64);
  riff.set([0x52, 0x49, 0x46, 0x46, 0x38, 0, 0, 0, 0x73, 0x66, 0x62, 0x6B]);
  const bad = [new ArrayBuffer(0), new Uint8Array(1000).fill(7).buffer, riff.buffer, real.slice(0, 2000000), real.slice(0, 40), null, 'text', { byteLength: 5 }, 42];
  let id = 100;
  for (const buffer of bad) {
    const reply = await rig.cmd('soundfont', { id: ++id, buffer });
    assert.equal(reply.ok, false, 'accepted ' + Object.prototype.toString.call(buffer) + ' of ' + (buffer && buffer.byteLength));
    assert.equal(reply.id, id);
    assert.equal(typeof reply.error, 'string');
    assert.ok(reply.error.length > 0);
  }
  const replies = rig.msgs.filter((m) => m.type === 'soundfont');
  assert.equal(replies.length, 1 + bad.length);
  rig.send([0, 0xC0, 0, 40], [0, 0x90, 0, 69, 100]);
  assert.ok(rms2(rig.render(rig.sec(0.3)), rig.sec(0.1)) > 0.005, 'the previous bank must keep working');
});

test('a DLS bank (the SF2 converted by spessasynth) loads through the same soundfont message and plays', { skip: skipSf }, async () => {
  const { SoundBankLoader } = await import('spessasynth_core');
  const dls = SoundBankLoader.fromArrayBuffer(sfBuffer()).writeDLS();
  const rig = await makeRig({ soundfont: false });
  const reply = await rig.cmd('soundfont', { id: 3, buffer: dls });
  assert.equal(reply.ok, true, reply.error);
  assert.ok(reply.presets > 200);
  rig.send([0, 0xC0, 0, 40], [0, 0x90, 0, 69, 100]);
  assert.ok(rms2(rig.render(rig.sec(0.3)), rig.sec(0.1)) > 0.005);
  assert.equal(rig.errors().length, 0);
});

test('garbage messages never throw and never poison the output', { skip: skipSf }, async () => {
  const rig = await makeRig();
  const junk = [null, undefined, 42, 'x', [], {}, { cmd: 'nope' }, { cmd: 'midi' }, { cmd: 'midi', evs: 'abc' }, { cmd: 'midi', evs: [null, [], [0], [NaN, NaN, NaN, NaN, NaN], { length: 9 }] },
    { cmd: 'midi', evs: [[0, 0x90, 99, 1000, -5], [0, 0xE0, 0, 99999], [0, 0xE0, 0, -4], [0, 0xF8, 0, 0, 0], [0, 0xB0, 3, 300, 300], [0, 0x90, 0.5, 60.7, 99.9], [Infinity, 0x90, 0, 60, 100], [-5, 0xC0, 0, 500]] },
    { cmd: 'sysex' }, { cmd: 'sysex', data: 5 }, { cmd: 'sysex', when: 0, data: Uint8Array.from([0xF0]) }, { cmd: 'sysex', when: 0, data: Uint8Array.from([0xF0, 0xF7]) },
    { cmd: 'sysex', when: 0, data: Uint8Array.from([0xF0, 0x43, 0x10, 0x4C, 0x08, 0x00, 0x00, 0x7F, 0xF7]) }, { cmd: 'sysex', when: 0, data: [0xF7, 1, 2, 3] },
    { cmd: 'config', master: NaN, reverb: Infinity, chorus: 'x', maxVoices: null }, { cmd: 'soundfont' }];
  for (const m of junk) assert.doesNotThrow(() => rig.engine.handle(m));
  await rig.engine.handle({ cmd: 'soundfont', id: 9, buffer: 'nope' });
  const o = rig.render(rig.sec(0.5));
  assert.ok(finite(o.l) && finite(o.r));
  assert.ok(rig.errors().length <= 8);
  rig.cmd('reset');
  rig.render(rig.sec(0.05));
  rig.send([0, 0x90, 0, 60, 100]);
  assert.ok(rms2(rig.render(rig.sec(0.3)), rig.sec(0.1)) > 0.005, 'engine still plays after garbage');
});

function playSong(rig, ev, seconds) {
  const total = Math.round(seconds * rig.sr);
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  let next = 0, fedUntil = 0, voices = 0;
  const t0 = process.hrtime.bigint();
  const cpu0 = process.cpuUsage();
  for (let off = 0; off < total; off += 128) {
    while (fedUntil < rig.frame / rig.sr + 0.25) {
      fedUntil += 0.1;
      const evs = [];
      for (; next < ev.n && ev.t[next] < fedUntil; next++) {
        const when = 0.05 + ev.t[next];
        if (ev.st[next] === 0xF0) rig.cmd('sysex', { when, data: ev.sysex[ev.a[next]] });
        else evs.push([when, ev.st[next], ev.ch[next], ev.a[next], ev.b[next]]);
      }
      if (evs.length) rig.send(...evs);
    }
    const n = Math.min(128, total - off);
    rig.engine.process(l.subarray(off, off + n), r.subarray(off, off + n));
    rig.frame += n;
  }
  const wall = Number(process.hrtime.bigint() - t0) / 1e9;
  const cpu = process.cpuUsage(cpu0);
  for (const m of rig.msgs) if (m.type === 'stats') voices = Math.max(voices, m.voices);
  return { l, r, wall, cpu: (cpu.user + cpu.system) / 1e6, voices };
}

test('end to end: demo MIDI files render sanely at 48 kHz, report the real-time factor', { skip: skipSf }, async (t) => {
  const W = load('gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js');
  const files = samples().filter((s) => /Fire-Flame|Mercury-Dance/.test(s.name));
  assert.equal(files.length, 2);
  for (const f of files) {
    const info = W.midi.analyze(W.midi.parse(f.bytes));
    const rig = await makeRig();
    const seconds = 30;
    const o = playSong(rig, info.ev, seconds);
    assert.ok(finite(o.l) && finite(o.r));
    let clipped = 0;
    for (let i = 0; i < o.l.length; i++) { if (Math.abs(o.l[i]) >= 1) clipped++; if (Math.abs(o.r[i]) >= 1) clipped++; }
    const frac = clipped / (2 * o.l.length);
    const rms = rms2(o);
    const pk = Math.max(peakOf(o.l), peakOf(o.r));
    t.diagnostic(f.name + ': rms ' + rms.toFixed(4) + ' peak ' + pk.toFixed(3) + ' clipped ' + (frac * 100).toFixed(4) + '% voices<=' + o.voices + ' wall ' + o.wall.toFixed(2) + ' s cpu ' + o.cpu.toFixed(2) + ' s for ' + seconds + ' s audio: real-time factor ' + (o.wall / seconds).toFixed(4) + ' (cpu ' + (o.cpu / seconds).toFixed(4) + ')');
    assert.ok(rms > 0.005 && rms < 0.5, f.name + ' rms ' + rms);
    assert.ok(pk > 0.05, f.name + ' peak ' + pk);
    assert.ok(frac < 0.001, f.name + ' clips ' + (frac * 100).toFixed(3) + '% of the samples');
    assert.ok(o.wall / seconds < 0.5, f.name + ' real-time factor ' + o.wall / seconds);
    assert.equal(rig.errors().length, 0);
  }
});

test('the built worklet bundle registers watw-sf, announces ready and renders', { skip: skipBundle }, async () => {
  const registry = new Map();
  const posted = [];
  let frame = 0;
  const saved = new Map();
  const define = (name, descriptor) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, Object.assign({ configurable: true }, descriptor));
  };
  class FakeProcessor { constructor() { this.port = { postMessage: (m) => posted.push(m), onmessage: null }; } }
  define('AudioWorkletProcessor', { value: FakeProcessor, writable: true });
  define('registerProcessor', { value: (name, ctor) => registry.set(name, ctor), writable: true });
  define('sampleRate', { value: 48000, writable: true });
  define('currentFrame', { get: () => frame });
  try {
    const code = fs.readFileSync(BUNDLE, 'utf8');
    assert.ok(!/^\s*import[\s{"']/m.test(code), 'bundle must have no import statements');
    await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
    const Proc = registry.get('watw-sf');
    assert.equal(typeof Proc, 'function');
    const node = new Proc({ processorOptions: { maxVoices: 64 } });
    assert.deepEqual(posted[0], { type: 'ready' });
    node.port.onmessage({ data: { cmd: 'midi', evs: [[0, 0x90, 0, 60, 100]] } });
    node.port.onmessage({ data: { cmd: 'soundfont', id: 3, buffer: sfBuffer() } });
    for (let i = 0; i < 200 && !posted.some((m) => m.type === 'presets'); i++) await new Promise((res) => setImmediate(res));
    const reply = posted.find((m) => m.type === 'soundfont');
    assert.ok(reply && reply.ok && reply.id === 3 && reply.presets > 200, JSON.stringify(reply));
    node.port.onmessage({ data: { cmd: 'midi', evs: [[0, 0xC0, 0, 0], [0, 0x90, 0, 60, 100], [0, 0x90, 0, 64, 100]] } });
    let energy = 0;
    for (let b = 0; b < 100; b++) {
      const out = [[new Float32Array(128), new Float32Array(128)]];
      assert.equal(node.process([], out), true);
      for (const x of out[0][0]) energy += x * x;
      frame += 128;
    }
    assert.ok(energy > 0.01, 'no audio from the bundle');
    assert.equal(posted.filter((m) => m.type === 'error').length, 0);
    assert.ok(posted.some((m) => m.type === 'stats'));
  } finally {
    for (const [name, d] of saved) { if (d) Object.defineProperty(globalThis, name, d); else delete globalThis[name]; }
  }
});
