'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const h = require('./helpers.cjs');

const SR = 48000;
const audioDir = path.join(h.root, 'src', 'renderer', 'audio');
const imp = (name) => import(pathToFileURL(path.join(audioDir, name)).href);

let cache = null;
async function mods() {
  if (!cache) {
    const [core, prog, worklet, fx] = await Promise.all([imp('synth-core.mjs'), imp('synth-programs.mjs'), imp('synth-worklet.mjs'), imp('synth-models2.mjs')]);
    cache = { core, prog, worklet, fx };
  }
  return cache;
}

// ---- analysis helpers -------------------------------------------------------------------------------------------------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

function spectrum(x, from, len, nfft) {
  const re = new Float64Array(nfft), im = new Float64Array(nfft);
  for (let i = 0; i < len; i++) re[i] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / len));
  fft(re, im);
  const mag = new Float64Array(nfft / 2);
  for (let i = 0; i < nfft / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

// Pitch of a (possibly vibrato-modulated) tone: the power-weighted mean frequency around the strongest spectral peak
// within 60 cents of the expected frequency; returns the deviation from `fExpect` in cents.
function pitchCents(x, sr, fExpect, from, len) {
  let nfft = 1;
  while (nfft < len * 2) nfft <<= 1;
  const mag = spectrum(x, from, len, nfft);
  const bin = (f) => f * nfft / sr;
  const lo = Math.max(1, Math.floor(bin(fExpect * Math.pow(2, -60 / 1200)))), hi = Math.ceil(bin(fExpect * Math.pow(2, 60 / 1200)));
  let bi = lo;
  for (let i = lo; i <= hi; i++) if (mag[i] > mag[bi]) bi = i;
  const fp = bi * sr / nfft;
  const a = Math.floor(bin(fp * Math.pow(2, -35 / 1200))), b = Math.ceil(bin(fp * Math.pow(2, 35 / 1200)));
  let sw = 0, sf = 0;
  for (let i = a; i <= b; i++) { const p = mag[i] * mag[i]; sw += p; sf += p * i; }
  return 1200 * Math.log2((sf / sw) * sr / nfft / fExpect);
}

const rms = (x, a, b) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
const mtof = (n) => 440 * Math.pow(2, (n - 69) / 12);
const sec = (t) => Math.round(t * SR);

function allFinite(x) {
  for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) return false;
  return true;
}

function maxAbs(x, a, b) {
  let m = 0;
  for (let i = a === undefined ? 0 : a; i < (b === undefined ? x.length : b); i++) { const v = Math.abs(x[i]); if (v > m) m = v; }
  return m;
}

// Renders events [time, status, ch, a, b] or [time, 'sysex', bytes] in 128-frame blocks (or o.blockSize(i) frames),
// splitting blocks at event samples.
function render(core, evs, secs, o) {
  o = o || {};
  const sr = o.sr || SR;
  const s = o.synth || new core.Synth(sr, { maxVoices: o.maxVoices });
  if (o.cfg) s.config(o.cfg);
  const n = Math.round(secs * sr);
  const L = new Float32Array(n), R = new Float32Array(n);
  const list = evs.map((e) => ({ f: Math.round(e[0] * sr), e })).sort((a, b) => a.f - b.f);
  let pos = 0, k = 0, step = 0;
  while (pos < n) {
    const end = Math.min(n, pos + (o.blockSize ? o.blockSize(step++) : 128));
    let p = pos;
    while (p < end) {
      while (k < list.length && list[k].f <= p) {
        const e = list[k++].e;
        if (e[1] === 'sysex') s.sysex(e[2]);
        else if (e[1] === 'panic') s.panic();
        else if (e[1] === 'config') s.config(e[2]);
        else s.midi(e[1], e[2], e[3], e[4]);
      }
      const nxt = k < list.length ? Math.min(end, list[k].f) : end;
      s.render(L, R, p, nxt - p);
      p = nxt;
    }
    pos = end;
  }
  return { L, R, s };
}

const DRY = { reverb: 0, chorus: 0 };
const irregular = (i) => 1 + ((i + 1) * 37) % 301;

// GS rhythm-part switch (parameter address 40 1x 15) with its Roland checksum
const gsRhythm = (part, vv) => [0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, part, 0x15, vv, (128 - ((0x40 + part + 0x15 + vv) % 128)) % 128, 0xF7];
const sameBytes = (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const maxDiff = (a, b) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

// One note on channel `ch` after optional setup events.
function playNote(core, prog, note, vel, off, secs, o) {
  o = o || {};
  const ch = o.ch === undefined ? 0 : o.ch;
  const evs = [];
  if (o.bank) evs.push([0, 0xB0, ch, 0, o.bank]);
  evs.push([0, 0xC0, ch, prog, 0]);
  for (const e of (o.pre || [])) evs.push(e);
  evs.push([0.002, 0x90, ch, note, vel]);
  if (off !== null && off !== undefined) evs.push([off, 0x80, ch, note, 0]);
  return render(core, evs, secs, { cfg: o.cfg || DRY, sr: o.sr, maxVoices: o.maxVoices });
}

// Log-spaced band profile (dB, mean removed) of a window, for comparing timbres.
function profile(x, from, len) {
  const mag = spectrum(x, from, len, 16384);
  const bands = 24, f0 = 100, f1 = 12000, v = new Float64Array(bands);
  for (let b = 0; b < bands; b++) {
    const a = Math.floor(f0 * Math.pow(f1 / f0, b / bands) * 16384 / SR), z = Math.ceil(f0 * Math.pow(f1 / f0, (b + 1) / bands) * 16384 / SR);
    let e = 1e-12;
    for (let i = a; i <= z; i++) e += mag[i] * mag[i];
    v[b] = 10 * Math.log10(e);
  }
  let mean = 0;
  for (let b = 0; b < bands; b++) mean += v[b] / bands;
  for (let b = 0; b < bands; b++) v[b] -= mean;
  return v;
}

function distance(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) * (a[i] - b[i]);
  return Math.sqrt(s / a.length);
}

// ---- presets ---------------------------------------------------------------------------------------------------------
test('every GM program and every original has a preset built on an existing synthesis model', async () => {
  const { core, prog, fx } = await mods();
  const { gm, originals } = prog.allPresets();
  assert.equal(gm.length, 128);
  assert.equal(originals.length, 16);
  assert.equal(prog.GM_NAMES.length, 128);
  assert.equal(core.ORIGINALS.length, 16);
  assert.deepEqual(core.ORIGINALS, prog.ORIGINALS);
  for (const p of gm.concat(originals)) {
    assert.ok(prog.MODELS[p.model], 'model ' + p.model + ' of ' + p.id);
    assert.equal(typeof prog.MODELS[p.model].run, 'function');
  }
  // 13 melodic synthesis engines (the sound-effect engine counts once per effect recipe) plus the drum engine
  const models = new Set(gm.map((p) => p.model));
  const different = models.size - 1 + fx.FX_KINDS.length;
  assert.ok(models.size >= 13, 'the GM set uses at least 13 synthesis engines, got ' + models.size);
  assert.ok(different >= 15, 'at least 15 genuinely different sound generators, got ' + different);
  assert.ok(typeof prog.MODELS.drum.run === 'function');
  assert.ok(prog.melodicPreset(1, 3) === originals[3] && prog.melodicPreset(1, 40) === gm[40] && prog.melodicPreset(0, 3) === gm[3]);
});

// ---- pitch -----------------------------------------------------------------------------------------------------------
test('pitch is within +-10 cents for piano, vibraphone, organ, guitar, strings, flute and saw lead (A2, A4, C6)', async (t) => {
  const { core } = await mods();
  const progs = { piano: 0, vibraphone: 11, organ: 16, guitar: 25, strings: 48, flute: 73, 'saw lead': 81 };
  let worst = 0;
  for (const name of Object.keys(progs)) {
    for (const note of [45, 69, 84]) {
      const { L } = playNote(core, progs[name], note, 100, 1.3, 1.3);
      const err = pitchCents(L, SR, mtof(note), sec(0.25), sec(0.8));
      worst = Math.max(worst, Math.abs(err));
      assert.ok(Math.abs(err) <= 10, name + ' note ' + note + ' is ' + err.toFixed(1) + ' cents off');
    }
  }
  t.diagnostic('worst pitch error ' + worst.toFixed(1) + ' cents');
});

test('pitch holds at 44.1 kHz and 96 kHz', async () => {
  const { core } = await mods();
  for (const sr of [44100, 96000]) {
    for (const p of [0, 25, 81]) {
      const { L } = playNote(core, p, 69, 100, 1.3, 1.3, { sr });
      const err = pitchCents(L, sr, 440, Math.round(0.25 * sr), Math.round(0.8 * sr));
      assert.ok(Math.abs(err) <= 10, 'program ' + p + ' at ' + sr + ' is ' + err.toFixed(1) + ' cents off');
    }
  }
});

test('pitch bend reaches +-2 semitones by default and follows an RPN 0 range change', async () => {
  const { core } = await mods();
  const f0 = mtof(57);
  // deviation in cents of the sounding pitch from the note raised by `expected` cents
  const off = (pre, expected) => {
    const { L } = playNote(core, 81, 57, 100, 1.3, 1.3, { pre });
    return pitchCents(L, SR, f0 * Math.pow(2, expected / 1200), sec(0.25), sec(0.8));
  };
  assert.ok(Math.abs(off([[0, 0xE0, 0, 16383, 0]], 200)) <= 10, 'full bend up');
  assert.ok(Math.abs(off([[0, 0xE0, 0, 0, 0]], -200)) <= 10, 'full bend down');
  assert.ok(Math.abs(off([[0, 0xE0, 0, 8192, 0]], 0)) <= 5, 'centre');
  const range = (semis) => [[0, 0xB0, 0, 101, 0], [0, 0xB0, 0, 100, 0], [0, 0xB0, 0, 6, semis], [0, 0xB0, 0, 38, 0], [0, 0xE0, 0, 16383, 0]];
  assert.ok(Math.abs(off(range(12), 1200)) <= 12, 'range 12 semitones');
  assert.ok(Math.abs(off(range(7), 700)) <= 10, 'range 7 semitones');
  // CC121 puts the default controllers (and the bend) back
  assert.ok(Math.abs(off([[0, 0xE0, 0, 16383, 0], [0.001, 0xB0, 0, 121, 0]], 0)) <= 5, 'reset all controllers');
});

test('RPN fine and coarse tuning detune a channel', async () => {
  const { core } = await mods();
  const f0 = mtof(57);
  const tuned = (rpnL, msb, expected) => {
    const pre = [[0, 0xB0, 0, 101, 0], [0, 0xB0, 0, 100, rpnL], [0, 0xB0, 0, 6, msb], [0, 0xB0, 0, 38, 0]];
    const { L } = playNote(core, 81, 57, 100, 1.3, 1.3, { pre });
    return pitchCents(L, SR, f0 * Math.pow(2, expected / 1200), sec(0.25), sec(0.8));
  };
  assert.ok(Math.abs(tuned(2, 66, 200)) <= 8, 'coarse +2 semitones');
  assert.ok(Math.abs(tuned(1, 80, 25)) <= 8, 'fine tune up a quarter of a semitone');
  assert.ok(Math.abs(tuned(1, 48, -25)) <= 8, 'fine tune down a quarter of a semitone');
});

test('mod wheel adds vibrato and channel pressure changes the sound', async () => {
  const { core } = await mods();
  const spread = (pre) => {
    const { L } = playNote(core, 81, 69, 100, 1.5, 1.5, { pre });
    const nfft = 131072, mag = spectrum(L, sec(0.2), sec(1.1), nfft);
    const lo = Math.floor(400 * nfft / SR), hi = Math.ceil(480 * nfft / SR);
    let sw = 0, sf = 0;
    for (let i = lo; i <= hi; i++) { const p = mag[i] * mag[i]; sw += p; sf += p * i; }
    const mean = sf / sw;
    let v = 0;
    for (let i = lo; i <= hi; i++) { const p = mag[i] * mag[i]; v += p * (i - mean) * (i - mean); }
    return Math.sqrt(v / sw) * SR / nfft;
  };
  const still = spread([]), wheel = spread([[0, 0xB0, 0, 1, 127]]);
  assert.ok(wheel > still * 3 && wheel > 1.5, 'frequency spread ' + still.toFixed(2) + ' Hz -> ' + wheel.toFixed(2) + ' Hz');
  const a = playNote(core, 81, 69, 100, 1, 1.2).L;
  const b = playNote(core, 81, 69, 100, 1, 1.2, { pre: [[0, 0xD0, 0, 127, 0]] }).L;
  assert.ok(allFinite(b));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
  assert.ok(diff > 0.01, 'channel pressure must have an audible effect');
});

// ---- dynamics and controllers ----------------------------------------------------------------------------------------
test('velocity raises the loudness monotonically', async () => {
  const { core } = await mods();
  for (const p of [0, 11, 16, 25, 33, 48, 56, 73, 81]) {
    let last = 0;
    for (const vel of [10, 30, 55, 80, 105, 127]) {
      const { L } = playNote(core, p, 60, vel, 0.8, 0.8);
      const e = rms(L, 0, sec(0.7));
      assert.ok(e > last, 'program ' + p + ' velocity ' + vel + ': ' + e + ' <= ' + last);
      last = e;
    }
  }
});

test('note off releases the note and CC64 sustain holds it', async () => {
  const { core } = await mods();
  for (const p of [16, 73, 48, 81]) {
    const off = playNote(core, p, 60, 100, 0.6, 2.0).L;
    const held = rms(off, sec(0.5), sec(0.6)), later = rms(off, sec(1.4), sec(1.5));
    assert.ok(held > 1e-3, 'program ' + p + ' sounds while held');
    assert.ok(db(later) < db(held) - 40, 'program ' + p + ' decays after note off (' + db(held).toFixed(1) + ' -> ' + db(later).toFixed(1) + ' dB)');
    // pedal down before the note, released at 1.6 s
    const sus = playNote(core, p, 60, 100, 0.6, 2.4, { pre: [[0, 0xB0, 0, 64, 127], [1.6, 0xB0, 0, 64, 0]] }).L;
    const during = rms(sus, sec(1.2), sec(1.4)), after = rms(sus, sec(2.2), sec(2.3));
    assert.ok(db(during) > db(held) - 8, 'program ' + p + ' keeps sounding under the pedal');
    assert.ok(db(after) < db(during) - 30, 'program ' + p + ' releases when the pedal comes up');
  }
});

test('CC7 volume, CC11 expression and CC10 pan do what they say', async () => {
  const { core } = await mods();
  const level = (cc, val) => rms(playNote(core, 0, 60, 100, 0.6, 0.7, { pre: [[0, 0xB0, 0, cc, val]] }).L, 0, sec(0.5));
  for (const cc of [7, 11]) {
    const full = level(cc, 127), half = level(cc, 64), quiet = level(cc, 20), off = level(cc, 0);
    assert.ok(full > half && half > quiet, 'CC' + cc + ' is monotonic');
    assert.ok(db(half) - db(full) < -4 && db(half) - db(full) > -20, 'CC' + cc + ' 64 is a few dB down: ' + (db(half) - db(full)).toFixed(1));
    assert.ok(off < 1e-6, 'CC' + cc + ' 0 is silent');
  }
  const pan = (val) => {
    const { L, R } = playNote(core, 0, 60, 100, 0.6, 0.7, { pre: [[0, 0xB0, 0, 10, val]] });
    return [rms(L, 0, sec(0.5)), rms(R, 0, sec(0.5))];
  };
  const [l0, r0] = pan(0), [lc, rc] = pan(64), [l1, r1] = pan(127);
  assert.ok(db(r0) < db(l0) - 40, 'hard left');
  assert.ok(db(l1) < db(r1) - 40, 'hard right');
  assert.ok(Math.abs(db(lc) - db(rc)) < 0.5, 'centre is balanced');
  const power = (l, r) => 10 * Math.log10(l * l + r * r);
  assert.ok(Math.abs(power(l0, r0) - power(lc, rc)) < 1 && Math.abs(power(l1, r1) - power(lc, rc)) < 1, 'equal-power pan law');
});

test('CC120 silences, CC123 releases, reverb and chorus sends colour the sound', async () => {
  const { core } = await mods();
  const evs = [[0, 0xC0, 0, 16, 0], [0.01, 0x90, 0, 60, 100], [0.01, 0x90, 0, 64, 100]];
  const soundOff = render(core, evs.concat([[0.5, 0xB0, 0, 120, 0]]), 1.5, { cfg: DRY });
  assert.ok(rms(soundOff.L, sec(0.45), sec(0.5)) > 1e-3);
  assert.ok(rms(soundOff.L, sec(0.6), sec(1.5)) < 1e-4, 'CC120 stops the sound within 100 ms');
  assert.equal(soundOff.s.activeVoices, 0);
  const notesOff = render(core, evs.concat([[0.5, 0xB0, 0, 123, 0]]), 1.5, { cfg: DRY });
  assert.ok(rms(notesOff.L, sec(1.0), sec(1.5)) < 1e-4, 'CC123 releases all notes');
  const dry = playNote(core, 0, 60, 100, 0.3, 2.0, { pre: [[0, 0xB0, 0, 91, 0]], cfg: { reverb: 1, chorus: 0 } }).L;
  const wet = playNote(core, 0, 60, 100, 0.3, 2.0, { pre: [[0, 0xB0, 0, 91, 127]], cfg: { reverb: 1, chorus: 0 } }).L;
  assert.ok(db(rms(wet, sec(1.2), sec(2.0))) > db(rms(dry, sec(1.2), sec(2.0))) + 3, 'CC91 sends to the reverb');
  const cho = playNote(core, 0, 60, 100, 0.3, 1.0, { pre: [[0, 0xB0, 0, 93, 127]], cfg: { reverb: 0, chorus: 1 } }).L;
  const nocho = playNote(core, 0, 60, 100, 0.3, 1.0, { pre: [[0, 0xB0, 0, 93, 0]], cfg: { reverb: 0, chorus: 1 } }).L;
  let diff = 0;
  for (let i = 0; i < cho.length; i++) diff += Math.abs(cho[i] - nocho[i]);
  assert.ok(diff > 0.05, 'CC93 sends to the chorus');
});

test('master volume sysex and config scale the output', async () => {
  const { core } = await mods();
  const base = rms(playNote(core, 0, 60, 100, 0.6, 0.7).L, 0, sec(0.5));
  const half = rms(playNote(core, 0, 60, 100, 0.6, 0.7, { pre: [[0, 'sysex', Uint8Array.from([0xF0, 0x7F, 0x7F, 0x04, 0x01, 0x00, 0x40, 0xF7])]] }).L, 0, sec(0.5));
  assert.ok(half < base * 0.5 && half > base * 0.05, 'master volume sysex lowers the level');
  const cfg = rms(playNote(core, 0, 60, 100, 0.6, 0.7, { cfg: { reverb: 0, chorus: 0, master: 0.5 } }).L, 0, sec(0.5));
  assert.ok(Math.abs(db(cfg) - db(base) + 6.02) < 0.5, 'config master 0.5 is -6 dB');
});

// ---- all programs ----------------------------------------------------------------------------------------------------
test('every GM program renders bounded, finite, audible audio at three pitches', async () => {
  const { core } = await mods();
  const s = new core.Synth(SR);
  const quiet = [];
  for (let p = 0; p < 128; p++) {
    for (const note of [40, 60, 84]) {
      s.reset();
      const { L, R } = playNote(core, p, note, 100, 0.5, 0.9, { cfg: { reverb: 0.5, chorus: 0.5 }, pre: [[0, 'sysex', Uint8Array.from([0xF0, 0x7E, 0x7F, 0x09, 0x01, 0xF7])]] });
      assert.ok(allFinite(L) && allFinite(R), 'program ' + p + ' note ' + note + ' is finite');
      assert.ok(maxAbs(L) <= 1.0001 && maxAbs(R) <= 1.0001, 'program ' + p + ' note ' + note + ' is bounded');
      if (rms(L, 0, sec(0.5)) < 1e-3 && rms(R, 0, sec(0.5)) < 1e-3) quiet.push(p + '@' + note);
    }
  }
  assert.deepEqual(quiet, [], 'silent programs: ' + quiet.join(' '));
});

test('the 16 WATW Originals (bank 1) are distinct, audible and bank 1 falls back to GM above program 15', async () => {
  const { core } = await mods();
  const refs = [];
  for (let p = 0; p < 16; p++) {
    const { L } = playNote(core, p, 60, 100, 0.8, 1.2, { bank: 1 });
    assert.ok(allFinite(L) && maxAbs(L) <= 1.0001);
    assert.ok(rms(L, 0, sec(0.8)) > 1e-3, 'original ' + p + ' is audible');
    const gm = playNote(core, p, 60, 100, 0.8, 1.2).L;
    assert.ok(distance(profile(L, sec(0.2), sec(0.5)), profile(gm, sec(0.2), sec(0.5))) > 0.5, 'original ' + p + ' differs from GM ' + p);
    refs.push(profile(L, sec(0.2), sec(0.5)));
  }
  for (let i = 0; i < 16; i++) for (let j = i + 1; j < 16; j++) assert.ok(distance(refs[i], refs[j]) > 0.5, 'originals ' + i + ' and ' + j + ' differ');
  const a = playNote(core, 40, 60, 100, 0.8, 1.2, { bank: 1 }).L, b = playNote(core, 40, 60, 100, 0.8, 1.2).L;
  assert.ok(sameBytes(a, b), 'bank 1 programs above 15 are the GM programs');
});

test('programs from different families have measurably different spectra, neighbours differ too', async (t) => {
  const { core } = await mods();
  const prof = [];
  for (let p = 0; p < 128; p++) {
    const { L } = playNote(core, p, 60, 100, 1.2, 1.2);
    prof.push(profile(L, sec(0.15), sec(0.5)));
  }
  const reps = [0, 11, 16, 25, 33, 40, 52, 56, 65, 73, 81, 89, 105, 114, 123];
  let minFam = Infinity, pair = '';
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      const d = distance(prof[reps[i]], prof[reps[j]]);
      if (d < minFam) { minFam = d; pair = reps[i] + '/' + reps[j]; }
    }
  }
  t.diagnostic('closest family representatives ' + pair + ': ' + minFam.toFixed(2) + ' dB rms band distance');
  assert.ok(minFam > 3, 'family representatives must be at least 3 dB apart, closest ' + pair + ' = ' + minFam.toFixed(2));
  let minNb = Infinity, nb = '';
  for (let p = 0; p < 127; p++) {
    if ((p >> 3) !== ((p + 1) >> 3)) continue;
    const d = distance(prof[p], prof[p + 1]);
    if (d < minNb) { minNb = d; nb = p + '/' + (p + 1); }
  }
  t.diagnostic('closest neighbours ' + nb + ': ' + minNb.toFixed(2) + ' dB');
  assert.ok(minNb > 0.3, 'neighbouring programs must differ, closest ' + nb + ' = ' + minNb.toFixed(2));
});

// ---- drums -----------------------------------------------------------------------------------------------------------
test('every GM drum note 35-81 sounds on channel 10 in every kit', async () => {
  const { core } = await mods();
  for (const kit of [0, 8, 16, 24, 25, 32, 40, 99]) {
    for (let note = 35; note <= 81; note++) {
      const { L, R } = render(core, [[0, 0xC0, 9, kit, 0], [0.01, 0x90, 9, note, 100]], 1.0, { cfg: DRY });
      assert.ok(allFinite(L) && maxAbs(L) <= 1.0001 && maxAbs(R) <= 1.0001, 'kit ' + kit + ' note ' + note);
      assert.ok(rms(L, 0, sec(0.5)) > 1e-3 || rms(R, 0, sec(0.5)) > 1e-3, 'kit ' + kit + ' note ' + note + ' is audible');
    }
  }
});

test('drum kits differ, unknown kits fall back to the standard kit, other channels are melodic', async () => {
  const { core } = await mods();
  const hit = (kit, note, ch) => render(core, [[0, 0xC0, ch === undefined ? 9 : ch, kit, 0], [0.01, 0x90, ch === undefined ? 9 : ch, note, 100]], 0.8, { cfg: DRY }).L;
  const same = sameBytes;
  assert.ok(same(hit(0, 38), hit(99, 38)), 'program 99 is the standard kit');
  for (const kit of [8, 16, 24, 25, 32, 40]) {
    assert.ok(!same(hit(0, 36), hit(kit, 36)) || !same(hit(0, 38), hit(kit, 38)), 'kit ' + kit + ' differs from the standard kit');
  }
  const k808 = hit(25, 36), std = hit(0, 36);
  assert.ok(distance(profile(k808, 0, sec(0.4)), profile(std, 0, sec(0.4))) > 1, 'TR-808 kick has another spectrum');
  assert.ok(!same(hit(0, 38, 0), hit(0, 38, 9)), 'channel 1 plays a melodic voice, channel 10 a drum');
});

test('GS rhythm-part sysex turns another channel into a drum channel and back', async () => {
  const { core } = await mods();
  const gs = (part, vv) => Uint8Array.from(gsRhythm(part, vv));
  const on = render(core, [[0, 'sysex', gs(0x11, 1)], [0.01, 0x90, 0, 38, 100]], 0.6, { cfg: DRY }).L;
  const drum = render(core, [[0.01, 0x90, 9, 38, 100]], 0.6, { cfg: DRY }).L;
  assert.ok(sameBytes(on, drum), 'channel 1 as rhythm part equals channel 10');
  const melodic = render(core, [[0.01, 0x90, 0, 60, 100]], 0.6, { cfg: DRY }).L;
  const back = render(core, [[0, 'sysex', gs(0x11, 1)], [0.001, 'sysex', gs(0x11, 0)], [0.01, 0x90, 0, 60, 100]], 0.6, { cfg: DRY }).L;
  assert.ok(sameBytes(back, melodic), 'normal part again');
  const off = render(core, [[0, 'sysex', gs(0x10, 0)], [0.01, 0x90, 9, 60, 100]], 0.6, { cfg: DRY }).L;
  assert.ok(sameBytes(off, melodic), 'channel 10 switched to a normal part plays a melodic voice');
  const bank = render(core, [[0, 0xB0, 0, 0, 120], [0, 0xC0, 0, 0, 0], [0.01, 0x90, 0, 38, 100]], 0.6, { cfg: DRY }).L;
  assert.ok(sameBytes(bank, drum), 'bank 120 selects drums');
});

test('hi-hats choke each other and other voices keep ringing', async () => {
  const { core } = await mods();
  const tail = (evs) => rms(render(core, evs, 1.6, { cfg: DRY }).L, sec(0.7), sec(1.4));
  const open = tail([[0.01, 0x90, 9, 46, 100]]);
  assert.ok(open > 1e-4, 'the open hat rings');
  assert.ok(tail([[0.01, 0x90, 9, 46, 100], [0.3, 0x90, 9, 42, 100]]) < open * 0.01, 'closed hat chokes open hat');
  assert.ok(tail([[0.01, 0x90, 9, 46, 100], [0.3, 0x90, 9, 44, 100]]) < open * 0.01, 'pedal hat chokes open hat');
  assert.ok(tail([[0.01, 0x90, 9, 42, 100], [0.3, 0x90, 9, 46, 100]]) > open * 0.1, 'an open hat after a closed one rings');
  const crash = tail([[0.01, 0x90, 9, 49, 100]]);
  assert.ok(tail([[0.01, 0x90, 9, 49, 100], [0.3, 0x90, 9, 42, 100]]) > crash * 0.5, 'a crash is not choked by the hat');
  assert.ok(tail([[0.01, 0x90, 9, 46, 100], [0.3, 0x80, 9, 46, 0]]) > open * 0.5, 'drum note offs are ignored');
});

// ---- voices, stress, determinism -------------------------------------------------------------------------------------
test('the voice pool honours maxVoices, steals politely and does not leak voices', async () => {
  const { core } = await mods();
  for (const maxVoices of [8, 20]) {
    const s = new core.Synth(SR, { maxVoices });
    const L = new Float32Array(128), R = new Float32Array(128);
    for (let i = 0; i < 60; i++) {
      s.midi(0x90, i % 9, 40 + i, 100);
      s.render(L, R, 0, 128);
      assert.ok(s.voiceCount <= maxVoices, 'voices ' + s.voiceCount + ' > ' + maxVoices);
      assert.ok(allFinite(L) && maxAbs(L) <= 1.0001);
    }
    assert.ok(s.voiceCount >= maxVoices - 1, 'pool is used');
    s.config({ maxVoices: 8 });
    assert.ok(s.voiceCount <= 8, 'shrinking the pool takes effect at once');
  }
  // every program: note on, note off, long wait -> no voice may be left over
  const s = new core.Synth(SR, { maxVoices: 128 });
  for (let batch = 0; batch < 8; batch++) {
    const evs = [];
    for (let c = 0; c < 16; c++) {
      if (c === 9) continue;
      const prog = batch * 16 + c;
      evs.push([0, 0xC0, c, prog, 0], [0.01, 0x90, c, 55 + (c % 5), 100], [0.4, 0x80, c, 55 + (c % 5), 0]);
    }
    render(core, evs, 7, { synth: s });
    assert.equal(s.activeVoices, 0, 'batch ' + batch + ' left ' + s.activeVoices + ' voices');
  }
  const d = [];
  for (let n = 35; n <= 81; n++) d.push([0.01 + (n - 35) * 0.01, 0x90, 9, n, 110]);
  render(core, d, 8, { synth: s });
  assert.equal(s.activeVoices, 0, 'drums end by themselves');
});

function makeRandom(seed) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}

test('60 s of random MIDI stays finite, bounded and drains to silence after a panic', async (t) => {
  const { core } = await mods();
  const rnd = makeRandom(20240607);
  const int = (n) => Math.floor(rnd() * n);
  const s = new core.Synth(SR, { maxVoices: 32 });
  const L = new Float32Array(128), R = new Float32Array(128);
  const ccs = [0, 1, 6, 7, 10, 11, 32, 38, 64, 66, 67, 71, 72, 73, 74, 91, 93, 98, 99, 100, 101, 120, 121, 123];
  let limit = 32, peak = 0, maxSeen = 0, tiny = 0;
  const blocks = Math.floor(60 * SR / 128);
  const t0 = process.hrtime.bigint();
  for (let b = 0; b < blocks; b++) {
    if (b === Math.floor(blocks / 3)) { limit = 12; s.config({ maxVoices: 12 }); }
    if (b === Math.floor(2 * blocks / 3)) { limit = 48; s.config({ maxVoices: 48 }); }
    const n = rnd() < 0.5 ? 0 : 1 + int(3);
    for (let k = 0; k < n; k++) {
      const r = rnd(), ch = int(16);
      if (r < 0.5) s.midi(0x90, ch, int(128), int(128));
      else if (r < 0.75) s.midi(0x80, ch, int(128), int(128));
      else if (r < 0.84) s.midi(0xB0, ch, ccs[int(ccs.length)], int(128));
      else if (r < 0.9) s.midi(0xC0, ch, int(128), 0);
      else if (r < 0.94) s.midi(0xE0, ch, int(16384), 0);
      else if (r < 0.96) s.midi(0xD0, ch, int(128), 0);
      else if (r < 0.97) s.midi(0xA0, ch, int(128), int(128));
      else if (r < 0.985) s.sysex(Uint8Array.from([[0xF0, 0x7E, 0x7F, 0x09, 0x01, 0xF7], [0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, 0x00, 0x7F, 0x00, 0x41, 0xF7], [0xF0, 0x7F, 0x7F, 0x04, 0x01, int(128), int(128), 0xF7]][int(3)]));
      else if (r < 0.99) s.panic();
      else s.midi(0x90, ch + 16, 200, -5);
    }
    s.render(L, R, 0, 128);
    assert.ok(s.voiceCount <= limit, 'voices ' + s.voiceCount + ' > ' + limit + ' in block ' + b);
    maxSeen = Math.max(maxSeen, s.voiceCount);
    for (let i = 0; i < 128; i++) {
      const l = L[i], r = R[i];
      if (!(l - l === 0) || !(r - r === 0)) assert.fail('non-finite output in block ' + b);
      const a = Math.abs(l) > Math.abs(r) ? Math.abs(l) : Math.abs(r);
      if (a > peak) peak = a;
      if ((l !== 0 && Math.abs(l) < 1.17549435e-38) || (r !== 0 && Math.abs(r) < 1.17549435e-38)) tiny++;
    }
  }
  const secs = Number(process.hrtime.bigint() - t0) / 1e9;
  t.diagnostic('random stress: peak ' + peak.toFixed(3) + ', max voices ' + maxSeen + ', ' + secs.toFixed(2) + ' s for 60 s of audio (rtf ' + (secs / 60).toFixed(3) + ')');
  assert.ok(peak <= 1.0001, 'bounded output, peak ' + peak);
  assert.ok(maxSeen >= 8, 'the stress actually plays voices');
  assert.equal(tiny, 0, 'no denormal samples reach the output');
  s.panic();
  let tailPeak = 0;
  for (let b = 0; b < Math.ceil(0.5 * SR / 128); b++) { s.render(L, R, 0, 128); if (b >= Math.ceil(0.1 * SR / 128)) tailPeak = Math.max(tailPeak, maxAbs(L), maxAbs(R)); }
  assert.equal(s.voiceCount, 0);
  assert.equal(s.activeVoices, 0);
  assert.ok(tailPeak < 1e-6, 'silent after panic and its tail, got ' + tailPeak);
});

test('garbage input cannot produce NaN or throw', async () => {
  const { core } = await mods();
  const s = new core.Synth(SR);
  const L = new Float32Array(128), R = new Float32Array(128);
  const junk = [NaN, Infinity, -Infinity, -1, 1e9, 0.5, 255, undefined, null];
  for (const a of junk) {
    for (const b of junk) {
      s.midi(0x90, 0, a, b); s.midi(0xB0, 3, a, b); s.midi(0xE0, 5, a, b); s.midi(0xC0, 9, a, b); s.midi(0xD0, 2, a, b);
    }
  }
  s.sysex(null); s.sysex(new Uint8Array(0)); s.sysex(Uint8Array.from([0xF0, 0xF7])); s.sysex(Uint8Array.from([0xF0, 0x41, 0x10, 0x42, 0x12, 0x40, 0x11]));
  s.config({ master: NaN, reverb: Infinity, chorus: 'x', maxVoices: NaN });
  for (let i = 0; i < 40; i++) {
    s.render(L, R, 0, 128);
    assert.ok(allFinite(L) && allFinite(R) && maxAbs(L) <= 1.0001);
  }
  s.render(L, R, 10, 0);
  s.render(L, R, 0, 1);
  s.reset();
  assert.equal(s.voiceCount, 0);
});

test('the same events give bit-identical output, independent of block splitting', async () => {
  const { core } = await mods();
  const rnd = makeRandom(7);
  const evs = [];
  for (let i = 0; i < 300; i++) {
    const t = rnd() * 4;
    const ch = Math.floor(rnd() * 16);
    if (i % 25 === 0) evs.push([t, 0xC0, ch, Math.floor(rnd() * 128), 0]);
    else if (i % 7 === 0) evs.push([t, 0xB0, ch, [1, 7, 10, 11, 64, 91, 93][Math.floor(rnd() * 7)], Math.floor(rnd() * 128)]);
    else evs.push([t, rnd() < 0.7 ? 0x90 : 0x80, ch, 30 + Math.floor(rnd() * 70), 1 + Math.floor(rnd() * 126)]);
  }
  // 12 voices for 300 events: the pool is full all the time, so voice stealing is part of the comparison
  const o = { maxVoices: 12 };
  const a = render(core, evs, 5, o), b = render(core, evs, 5, o);
  assert.ok(sameBytes(a.L, b.L) && sameBytes(a.R, b.R), 'same events, same bits');
  assert.ok(rms(a.L, 0, a.L.length) > 1e-3, 'the sequence is audible');
  const cut = render(core, evs, 5, { maxVoices: 12, blockSize: irregular });
  assert.ok(maxDiff(a.L, cut.L) < 1e-4 && maxDiff(a.R, cut.R) < 1e-4, 'irregular blocks change the output by ' + maxDiff(a.L, cut.L));
  const single = render(core, evs, 1, { maxVoices: 12, blockSize: () => 1 });
  assert.ok(maxDiff(a.L.subarray(0, sec(1)), single.L) < 1e-4, 'one-sample blocks give the same sound');
});

test('every program and every drum note sounds the same however the audio is cut into blocks', async () => {
  const { core } = await mods();
  const bad = [];
  const check = (name, evs, secs) => {
    const a = render(core, evs, secs), b = render(core, evs, secs, { blockSize: irregular });
    const d = Math.max(maxDiff(a.L, b.L), maxDiff(a.R, b.R));
    if (!(d < 1e-4)) bad.push(name + ' (' + d.toExponential(1) + ')');
  };
  const setup = [[0, 0xB0, 0, 1, 90], [0, 0xD0, 0, 70, 0], [0, 0xE0, 0, 10000, 0], [0, 0xB0, 0, 91, 80], [0, 0xB0, 0, 93, 60]];
  for (let i = 0; i < 144; i++) {
    const bank = i < 128 ? 0 : 1, prog = bank ? i - 128 : i;
    check((bank ? 'original ' : 'program ') + prog,
      [[0, 0xB0, 0, 0, bank], [0, 0xC0, 0, prog, 0]].concat(setup, [[0.005, 0x90, 0, 48, 100], [0.011, 0x90, 0, 67, 80], [0.12, 0x80, 0, 48, 0]]), 0.22);
  }
  for (let n = 35; n <= 81; n++) check('drum ' + n, [[0.003, 0x90, 9, n, 100]], 0.2);
  assert.deepEqual(bad, [], 'block-size dependent output');
});

// ---- the worklet processor -------------------------------------------------------------------------------------------
class FakeBase {
  constructor() {
    const posted = [];
    this.port = { posted, postMessage(m) { posted.push(m); }, onmessage: null };
  }
}

async function makeProcessor(opts) {
  const { worklet } = await mods();
  const env = { frame: 0 };
  const Proc = worklet.createProcessorClass(FakeBase, { sampleRate: () => SR, frame: () => env.frame });
  const proc = new Proc({ processorOptions: opts || {} });
  const send = (msg) => proc.port.onmessage({ data: msg });
  const outL = [], outR = [];
  // renders `blocks` quanta of 128 frames, appending to outL / outR
  const run = (blocks) => {
    for (let i = 0; i < blocks; i++) {
      const out = [new Float32Array(128), new Float32Array(128)];
      assert.equal(proc.process([], [out]), true);
      env.frame += 128;
      for (let k = 0; k < 128; k++) { outL.push(out[0][k]); outR.push(out[1][k]); }
    }
  };
  return { proc, env, send, run, outL, outR, posted: proc.port.posted };
}

test('worklet: announces itself, applies events at the exact frame and reports stats', async () => {
  const w = await makeProcessor({ maxVoices: 16 });
  assert.deepEqual(w.posted[0], { type: 'ready' });
  const drum = [1000 / SR, 0x90, 9, 38, 120], piano = [3000 / SR, 0x90, 0, 60, 100];
  w.send({ cmd: 'midi', evs: [drum, piano] });
  w.send({ cmd: 'config', reverb: 0, chorus: 0 });
  w.run(200);
  const solo = await makeProcessor({ maxVoices: 16 });
  solo.send({ cmd: 'midi', evs: [drum] });
  solo.send({ cmd: 'config', reverb: 0, chorus: 0 });
  solo.run(200);
  let first = -1, second = -1;
  for (let i = 0; i < w.outL.length; i++) {
    if (first < 0 && (w.outL[i] !== 0 || w.outR[i] !== 0)) first = i;
    if (second < 0 && (w.outL[i] !== solo.outL[i] || w.outR[i] !== solo.outR[i])) second = i;
  }
  assert.ok(first >= 1000 && first <= 1002, 'first non-zero sample is ' + first + ', expected 1000');
  assert.ok(second >= 3000 && second <= 3003, 'the second note first changes the output at frame ' + second + ', expected 3000');
  const stats = w.posted.filter((m) => m.type === 'stats');
  assert.ok(stats.length >= 4 && stats.length <= 6, 'about every 100 ms: ' + stats.length + ' reports in ' + (w.outL.length / SR).toFixed(3) + ' s');
  assert.ok(stats.every((m) => Number.isFinite(m.voices) && m.peak.length === 2 && m.peak.every(Number.isFinite)));
  assert.ok(stats[0].peak[0] > 0 && stats[0].voices >= 1);
  assert.deepEqual(w.posted.filter((m) => m.type === 'error'), []);
});

test('worklet: ping is answered with its id (everything before it has been received)', async () => {
  const w = await makeProcessor();
  w.send({ cmd: 'midi', evs: [[0, 0x90, 0, 60, 100]] });
  w.send({ cmd: 'ping', id: 7 });
  assert.deepEqual(w.posted.filter((m) => m.type === 'pong'), [{ type: 'pong', id: 7 }]);
});

test('worklet: the list of instruments follows ready and has the shape of the SoundFont engine list', async () => {
  const w = await makeProcessor();
  assert.deepEqual(w.posted.map((m) => m.type), ['ready', 'presets']);
  const list = w.posted[1].list, { prog } = await mods();
  assert.equal(list.length, 128 + 16 + 7);
  assert.deepEqual(list.slice(0, 3).map((p) => p.name), ['Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano']);
  assert.deepEqual(list.filter((p) => p.bank === 1).map((p) => p.name), prog.ORIGINALS);
  assert.deepEqual(list.filter((p) => p.bank === 128).map((p) => p.program + ':' + p.name),
    ['0:Standard', '8:Room', '16:Power', '24:Electronic', '25:TR-808', '32:Jazz', '40:Brush']);
  assert.ok(list.every((p) => Number.isInteger(p.bank) && Number.isInteger(p.program) && typeof p.name === 'string' && p.name));
  assert.ok(list.filter((p) => p.bank === 128).every((p) => prog.drumKit(p.program) === p.program), 'every listed kit exists');
  // each entry is something the synth really plays: a melodic bank/program resolves to a preset with that name
  const { gm, originals } = prog.allPresets();
  assert.equal(prog.melodicPreset(1, 5), originals[5]);
  assert.equal(prog.melodicPreset(0, 5), gm[5]);
});

test('worklet: events in the past or with when <= 0 fire at the start of the next quantum', async () => {
  const w = await makeProcessor();
  w.env.frame = 128 * 100;
  w.run(1);
  w.send({ cmd: 'midi', evs: [[0, 0x90, 9, 38, 120], [-5, 0x90, 9, 42, 100], [0.0001, 0x90, 9, 36, 100]] });
  w.run(1);
  const start = w.outL.length - 128;
  assert.ok(w.outL.slice(start, start + 8).some((v) => v !== 0), 'sounds at the start of the next quantum');
});

test('worklet: flush drops pending events but not sounding notes; panic silences quickly', async () => {
  const w = await makeProcessor();
  w.send({ cmd: 'config', reverb: 0, chorus: 0 });
  w.send({ cmd: 'midi', evs: [[0, 0xC0, 0, 16, 0], [0, 0x90, 0, 60, 100], [0.5, 0x90, 0, 64, 100], [0.7, 0xB0, 0, 64, 127]] });
  w.run(10);
  w.send({ cmd: 'flush' });
  w.run(Math.ceil(0.9 * SR / 128));
  const tail = w.outL.slice(sec(0.55), sec(0.9));
  assert.ok(rms(Float32Array.from(tail), 0, tail.length) > 1e-3, 'the sounding note keeps sounding after a flush');
  // the E (64) was dropped: no energy at its frequency over the second half
  const seg = Float32Array.from(w.outL.slice(sec(0.55), sec(0.9)));
  const nfft = 32768, mag = spectrum(seg, 0, seg.length, nfft);
  const at = (f) => mag[Math.round(f * nfft / SR)];
  assert.ok(at(mtof(64)) < at(mtof(60)) * 0.05, 'the flushed note on never sounded');
  const n0 = w.outL.length;
  w.send({ cmd: 'midi', evs: [[(w.env.frame + 128 * 20) / SR, 0x90, 0, 67, 100]] });
  w.send({ cmd: 'panic' });
  w.run(Math.ceil(0.6 * SR / 128));
  assert.ok(rms(Float32Array.from(w.outL), n0 + sec(0.025), w.outL.length) < 1e-5, 'silent 25 ms after panic, and the queued note is gone');
  assert.equal(w.proc.engine.synth.activeVoices, 0);
  const stats = w.posted.filter((m) => m.type === 'stats');
  assert.equal(stats[stats.length - 1].voices, 0);
  // a note on after the panic still plays and keeps the program (organ) that was set before
  w.send({ cmd: 'midi', evs: [[0, 0x90, 0, 60, 100]] });
  w.run(20);
  assert.ok(rms(Float32Array.from(w.outL), w.outL.length - 1280, w.outL.length) > 1e-3);
  assert.equal(w.proc.engine.synth.chan[0].prog, 16);
});

test('worklet: reset restores the power-on GM state and survives bad messages', async () => {
  const w = await makeProcessor();
  const ch = w.proc.engine.synth.chan;
  w.send({ cmd: 'midi', evs: [[0, 0xC0, 3, 40, 0], [0, 0xB0, 3, 7, 20], [0, 0xB0, 3, 10, 0], [0, 0xE0, 3, 100, 0], [0, 0xB0, 3, 0, 1], [0, 0xB0, 3, 64, 127], [0, 0x90, 3, 60, 100], [0, 0xC0, 9, 25, 0]] });
  w.send({ cmd: 'sysex', when: 0, data: Uint8Array.from(gsRhythm(0x14, 1)) });
  w.run(2);
  assert.equal(ch[3].prog, 40);
  assert.equal(ch[3].vol, 20);
  assert.equal(ch[3].rhythm, true, 'GS part 4 is channel 4');
  assert.equal(ch[9].prog, 25);
  assert.ok(w.proc.engine.synth.activeVoices > 0);
  w.send({ cmd: 'reset' });
  for (const c of w.proc.engine.synth.chan) {
    assert.equal(c.prog, 0); assert.equal(c.vol, 100); assert.equal(c.pan, 64); assert.equal(c.expr, 127);
    assert.equal(c.bend, 0); assert.equal(c.bendRange, 2); assert.equal(c.bankM, 0); assert.equal(c.sus, 0);
    assert.equal(c.rhythm, c.idx === 9);
  }
  w.run(Math.ceil(0.1 * SR / 128));
  assert.equal(w.proc.engine.synth.activeVoices, 0, 'reset silences every voice');
  const before = w.posted.length;
  for (const bad of [null, undefined, 5, 'x', {}, { cmd: 'midi' }, { cmd: 'midi', evs: 'no' }, { cmd: 'midi', evs: [null, [1], 'x', [NaN, 0x90, 1, 2, 3]] }, { cmd: 'sysex' }, { cmd: 'sysex', data: 'abc' }, { cmd: 'config', master: 'loud' }, { cmd: 'nope' }]) w.send(bad);
  w.run(4);
  assert.ok(w.outL.every(Number.isFinite));
  assert.equal(w.posted.filter((m, i) => i >= before && m.type === 'error').length, 0);
  w.send({ cmd: 'config', master: 1.5, reverb: 0.2, chorus: 0.1, maxVoices: 24 });
  assert.equal(w.proc.engine.synth.maxVoices, 24);
  assert.equal(w.proc.engine.synth.master, 1.5);
});

test('worklet: mono outputs get a mix-down and a render failure is reported then recovered', async () => {
  const { worklet } = await mods();
  const env = { frame: 0 };
  const Proc = worklet.createProcessorClass(FakeBase, { sampleRate: () => SR, frame: () => env.frame });
  const proc = new Proc({});
  const mono = new Float32Array(128);
  proc.port.onmessage({ data: { cmd: 'midi', evs: [[0, 0x90, 0, 60, 100]] } });
  assert.equal(proc.process([], [[mono]]), true);
  env.frame += 128;
  assert.equal(proc.process([], [[mono]]), true);
  assert.ok(maxAbs(mono) > 0);
  assert.equal(proc.process([], []), true);
  const eng = proc.engine;
  eng.synth.render = () => { throw new Error('boom'); };
  for (let i = 0; i < 5; i++) { env.frame += 128; assert.equal(proc.process([], [[new Float32Array(128), new Float32Array(128)]]), true); }
  assert.equal(proc.port.posted.filter((m) => m.type === 'error' && m.message === 'boom').length, 1, 'the same error is reported once');
  assert.equal(eng.failed, true);
  proc.port.onmessage({ data: { cmd: 'reset' } });
  assert.equal(eng.failed, false, 'reset revives the engine');
  proc.port.onmessage({ data: { cmd: 'midi', evs: [[0, 0x90, 0, 60, 100]] } });
  const out = [new Float32Array(128), new Float32Array(128)];
  env.frame += 128;
  proc.process([], [out]);
  env.frame += 128;
  proc.process([], [out]);
  assert.ok(maxAbs(out[0]) > 0);
});

// ---- end to end: whole songs ----------------------------------------------------------------------------------------
function songEvents(info, from, secs) {
  const ev = info.ev, evs = [];
  for (let i = 0; i < ev.n; i++) {
    const t = ev.t[i];
    if (t > from + secs) break;
    const status = ev.st[i];
    const isNote = status === 0x90 || status === 0x80;
    if (t < from && isNote) continue;
    const at = Math.max(0, t - from);
    if (status === 0xF0) evs.push([at, 'sysex', ev.sysex[ev.a[i]]]);
    else evs.push([at, status, ev.ch[i], ev.a[i], ev.b[i]]);
  }
  return evs;
}

function busiestWindow(info, secs) {
  const ev = info.ev, bins = new Float64Array(Math.ceil(info.dur) + 2);
  for (let i = 0; i < ev.n; i++) if (ev.st[i] === 0x90 && ev.b[i] > 0) bins[Math.floor(ev.t[i])]++;
  let best = 0, bestAt = 0, sum = 0;
  for (let i = 0; i < bins.length; i++) {
    sum += bins[i];
    if (i >= secs) sum -= bins[i - secs];
    if (sum > best) { best = sum; bestAt = Math.max(0, i - secs + 1); }
  }
  return bestAt;
}

test('end to end: two sample songs render at a sane level without clipping or DC, in real time', async (t) => {
  const { core } = await mods();
  const W = h.load('gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js');
  const files = h.samples();
  assert.ok(files.length >= 2);
  const wanted = ['09 Mercury-Dance.mid', '01 Fire-Flame.mid'];
  const picked = wanted.map((n) => files.find((f) => f.name === n)).filter(Boolean);
  while (picked.length < 2) picked.push(files[picked.length]);
  const SECS = 30;
  for (const f of picked) {
    const info = W.midi.analyze(W.midi.parse(f.bytes));
    const from = busiestWindow(info, SECS);
    const evs = songEvents(info, from, SECS);
    const total = SECS + 2;
    const t0 = process.hrtime.bigint();
    const { L, R, s } = render(core, evs, total);
    const wall = Number(process.hrtime.bigint() - t0) / 1e9;
    let pk = 0, clipped = 0, dc = 0;
    for (let i = 0; i < L.length; i++) {
      pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
      if (Math.abs(L[i]) > 0.99) clipped++;
      if (Math.abs(R[i]) > 0.99) clipped++;
      dc += L[i] + R[i];
    }
    dc /= 2 * L.length;
    const level = db(Math.sqrt((rms(L, 0, L.length) ** 2 + rms(R, 0, R.length) ** 2) / 2));
    const rtf = wall / total;
    t.diagnostic(f.name + ' from ' + from + ' s: rms ' + level.toFixed(1) + ' dBFS, peak ' + pk.toFixed(2) + ', clipped ' + (100 * clipped / (2 * L.length)).toFixed(4) + '%, dc ' + dc.toExponential(1) + ', rtf ' + rtf.toFixed(3));
    assert.ok(allFinite(L) && allFinite(R));
    assert.ok(level > -40 && level < -8, f.name + ' rms ' + level.toFixed(1) + ' dBFS');
    assert.ok(pk > 0.1 && pk <= 1.0001, f.name + ' peak ' + pk);
    assert.ok(clipped / (2 * L.length) < 0.001, f.name + ' clipping');
    assert.ok(Math.abs(dc) < 0.005, f.name + ' dc offset ' + dc);
    assert.ok(rtf < 0.15, f.name + ' real-time factor ' + rtf);
    assert.ok(s.voiceCount <= 64);
  }
});

test('real-time factor stays below 0.15 for a dense load of about 48 voices at 48 kHz', async (t) => {
  const { core } = await mods();
  const rnd = makeRandom(99);
  const int = (n) => Math.floor(rnd() * n);
  const s = new core.Synth(SR, { maxVoices: 64 });
  const chans = [];
  for (let c = 0; c < 16; c++) {
    if (c === 9) continue;
    chans.push(c);
    s.midi(0xC0, c, int(128), 0);
    s.midi(0xB0, c, 93, 30);
  }
  const held = [];
  const L = new Float32Array(128), R = new Float32Array(128);
  let voices = 0, counted = 0;
  // every block lets one note go and tops the pool up again, so releasing and sounding voices add up to 48
  const block = (measure) => {
    if (held.length > 24) { const n = held.splice(int(held.length), 1)[0]; s.midi(0x80, n[0], n[1], 0); }
    for (let k = 0; k < 64 && s.voiceCount < 48; k++) {
      const n = [chans[int(chans.length)], 36 + int(48)];
      held.push(n);
      s.midi(0x90, n[0], n[1], 60 + int(60));
      if (rnd() < 0.05) s.midi(0x90, 9, [36, 38, 42, 46, 49][int(5)], 100);
    }
    s.render(L, R, 0, 128);
    if (measure) { voices += s.voiceCount; counted++; }
  };
  for (let i = 0; i < 100; i++) block(false);
  const blocks = Math.floor(5 * SR / 128);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < blocks; i++) block(true);
  const rtf = Number(process.hrtime.bigint() - t0) / 1e9 / (blocks * 128 / SR);
  t.diagnostic('dense load: ' + (voices / counted).toFixed(1) + ' voices on average, real-time factor ' + rtf.toFixed(3));
  assert.ok(voices / counted >= 44, 'the load really is dense: ' + (voices / counted).toFixed(1) + ' voices');
  assert.ok(rtf < 0.15, 'real-time factor ' + rtf);
});
