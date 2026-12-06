'use strict';
/* mp3-core.js (the encoder around lamejs and the ID3 tag) and export.js (file names, .mid bytes, the MP3 task, saving) */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { load, root, samples } = require('./helpers.cjs');

// the vendored build, loaded the way a worker does: a script that defines `lamejs`
const lame = new Function(fs.readFileSync(path.join(root, 'src', 'renderer', 'vendor', 'lamejs.iife.js'), 'utf8') + '\n;return lamejs;')();
global.lamejs = lame;
const W = load('midi-parse.js', 'midi-write.js', 'loudness.js', 'mp3-core.js', 'export.js');
const M = W.mp3, X = W.exporter;

function sine(f, amp, rate, secs) {
  const n = Math.round(rate * secs), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin(2 * Math.PI * f * i / rate);
  return x;
}

// ---------------------------------------------------------------- readers
function readTag(b) {
  assert.deepStrictEqual(Array.from(b.slice(0, 6)), [0x49, 0x44, 0x33, 3, 0, 0], 'ID3 v2.3 header');
  assert.ok(b.slice(6, 10).every(function (x) { return x < 0x80; }), 'the size is sync-safe');
  const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
  assert.strictEqual(b.length, 10 + size, 'the size covers the frames');
  const frames = {};
  let p = 10;
  while (p < 10 + size) {
    const id = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    const n = ((b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]) >>> 0;
    frames[id] = b.slice(p + 10, p + 10 + n);
    p += 10 + n;
  }
  assert.strictEqual(p, 10 + size, 'the frames end where the tag ends');
  return frames;
}
function textOf(body) {
  let s = '';
  if (body[0] === 0) { for (let i = 1; i < body.length; i++) s += String.fromCharCode(body[i]); return s; }
  assert.strictEqual(body[0], 1);
  assert.deepStrictEqual([body[1], body[2]], [0xFF, 0xFE], 'UTF-16 byte order mark');
  for (let i = 3; i + 1 < body.length; i += 2) s += String.fromCharCode(body[i] | (body[i + 1] << 8));
  return s;
}
const BR = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], SR = [44100, 48000, 32000];
// walks the frames of an MP3 stream; every one must start with a sync word and carry the expected rate
function walk(b, kbps, rate) {
  let p = 0, n = 0;
  while (p + 4 <= b.length) {
    assert.strictEqual(b[p], 0xFF, 'sync at ' + p);
    assert.strictEqual(b[p + 1] & 0xE0, 0xE0, 'sync at ' + p);
    assert.strictEqual((b[p + 1] >> 3) & 3, 3, 'MPEG-1');
    assert.strictEqual((b[p + 1] >> 1) & 3, 1, 'layer III');
    const br = BR[(b[p + 2] >> 4) & 15], sr = SR[(b[p + 2] >> 2) & 3];
    assert.strictEqual(br, kbps, 'bit rate at ' + p);
    assert.strictEqual(sr, rate, 'sample rate at ' + p);
    p += Math.floor(144 * br * 1000 / sr) + ((b[p + 2] >> 1) & 1);
    n++;
  }
  assert.strictEqual(p, b.length, 'the stream ends on a frame boundary');
  return n;
}

// ---------------------------------------------------------------- mp3-core
test('pcm16 clamps, rounds and keeps full scale', () => {
  const o = M.pcm16(Float32Array.from([0, 1, -1, 0.5, -0.5, 2, -3, NaN]));
  assert.deepStrictEqual(Array.from(o), [0, 32767, -32768, 16384, -16384, 32767, -32768, 0]);
  assert.ok(o instanceof Int16Array);
});

const once = function (a) { return a.filter(function (s, i, b) { return b.indexOf(s) === i; }); };

test('prepare only measures without a level, and sets the loudness in place with one', () => {
  const rate = 44100, tone = sine(997, 0.05, rate, 5), db = 20 * Math.log10(0.05);
  const l0 = tone.slice(), r0 = tone.slice(), seen0 = [];
  const p0 = M.prepare(l0, r0, rate, null, function (s) { seen0.push(s); });
  assert.ok(p0.left instanceof Int16Array && p0.right instanceof Int16Array);
  assert.deepStrictEqual(Array.from(p0.left), Array.from(M.pcm16(tone)), 'the sound as it is');
  assert.deepStrictEqual(Array.from(l0), Array.from(tone), 'the input is left alone');
  assert.ok(Math.abs(p0.loud.lufs - db) < 0.05 && Math.abs(p0.loud.peakDb - db) < 0.05, JSON.stringify(p0.loud));
  assert.strictEqual(p0.loud.gainDb, undefined);
  assert.deepStrictEqual(once(seen0), ['measure']);

  const l1 = tone.slice(), r1 = tone.slice(), seen1 = [];
  const p1 = M.prepare(l1, r1, rate, { target: -17, ceiling: -2 }, function (s) { seen1.push(s); });
  assert.deepStrictEqual(once(seen1), ['level']);
  assert.ok(Math.abs(p1.loud.before - db) < 0.05, 'before ' + p1.loud.before);
  assert.ok(Math.abs(p1.loud.lufs + 17) < 0.1, 'after ' + p1.loud.lufs);
  assert.ok(Math.abs(p1.loud.gainDb - (-17 - db)) < 0.1, 'gain ' + p1.loud.gainDb);
  assert.strictEqual(p1.loud.reached, true);
  assert.strictEqual(p1.loud.silent, false);
  const k = Math.pow(10, p1.loud.gainDb / 20);
  assert.ok(Math.abs(l1[1234] - tone[1234] * k) < 1e-5, 'the channels were changed in place');
  assert.ok(Math.abs(p1.left[1234] - Math.round(l1[1234] * (l1[1234] < 0 ? 32768 : 32767))) <= 1, 'and the 16-bit copy is of that');
});

test('prepare keeps every 16-bit sample under the ceiling, clicks and all', () => {
  const rate = 44100, l = sine(997, 0.05, rate, 6), r = l.slice();
  for (let t = 0.25; t < 6; t += 0.5) {
    const i0 = Math.round(t * rate);
    for (let i = i0; i < i0 + 44; i++) { l[i] = 0.5; r[i] = -0.4; }
  }
  const p = M.prepare(l, r, rate, { target: -17, ceiling: -2 });
  const cap = Math.ceil(32768 * Math.pow(10, -2 / 20));
  let top = 0;
  for (let i = 0; i < p.left.length; i++) top = Math.max(top, Math.abs(p.left[i]), Math.abs(p.right[i]));
  assert.ok(top <= cap, 'highest sample ' + top + ' of ' + cap);
  assert.ok(top > cap * 0.97, 'and the limiter is not taking more than it must: ' + top);
  assert.ok(p.loud.limitDb > 1, 'limiting ' + p.loud.limitDb);
  assert.ok(p.loud.peakDb <= -2 + 0.01, 'peak ' + p.loud.peakDb);
});

test('prepare of silence says so, and changes nothing', () => {
  const z = new Float32Array(44100 * 2), p = M.prepare(z, z.slice(), 44100, { target: -17, ceiling: -2 });
  assert.strictEqual(p.loud.silent, true);
  assert.strictEqual(p.loud.lufs, -Infinity);
  assert.strictEqual(p.loud.gainDb, 0);
  assert.ok(p.left.every(function (v) { return v === 0; }));
});

test('the size of a constant bit rate file', () => {
  assert.strictEqual(M.estimate(10, 192), 240000);
  assert.strictEqual(M.estimate(-5, 192), 0);
});

test('id3 writes an ID3v2.3 tag that a reader can walk', () => {
  const t = M.id3({ title: 'Rain-Clouds', year: '2026', software: 'WATW 0.1.0', comment: 'Rendered from 08 Rain-Clouds.mid' });
  const f = readTag(t);
  assert.deepStrictEqual(Object.keys(f).sort(), ['COMM', 'TIT2', 'TSSE', 'TYER']);
  assert.strictEqual(textOf(f.TIT2), 'Rain-Clouds');
  assert.strictEqual(textOf(f.TYER), '2026');
  assert.strictEqual(textOf(f.TSSE), 'WATW 0.1.0');
  assert.strictEqual(f.COMM[0], 0);
  assert.strictEqual(String.fromCharCode(f.COMM[1], f.COMM[2], f.COMM[3]), 'eng');
  assert.strictEqual(f.COMM[4], 0, 'an empty description');
  assert.strictEqual(String.fromCharCode.apply(null, Array.from(f.COMM.slice(5))), 'Rendered from 08 Rain-Clouds.mid');
  assert.strictEqual(readTag(M.id3({})).length, undefined, 'an empty tag has no frames');
});

test('id3 uses UTF-16 only when the text needs it, and drops control characters', () => {
  const f = readTag(M.id3({ title: 'Caf\u00e9 \u2614', comment: 'na\u00efve' }));
  assert.strictEqual(f.TIT2[0], 1);
  assert.strictEqual(textOf(f.TIT2), 'Caf\u00e9 \u2614');
  assert.strictEqual(f.COMM[0], 0, 'Latin-1 text stays Latin-1');
  assert.strictEqual(f.COMM[f.COMM.length - 3], 0xEF, 'the i-diaeresis is one Latin-1 byte');
  assert.strictEqual(textOf(readTag(M.id3({ title: 'a\nb\u0000c' })).TIT2), 'a b c');
});

test('encode gives a well-formed constant bit rate stream of the right length', async () => {
  const l = M.pcm16(sine(440, 0.5, 44100, 1)), r = M.pcm16(sine(660, 0.4, 44100, 1));
  for (const kbps of [128, 192, 320]) {
    const out = await M.encode(lame, l, r, 44100, { kbps: kbps });
    assert.ok(out instanceof Uint8Array);
    const frames = walk(out, kbps, 44100);
    assert.ok(frames >= 38 && frames <= 41, kbps + ' kbps: ' + frames + ' frames for one second');
    assert.ok(Math.abs(out.length - kbps * 125) < kbps * 125 * 0.07, kbps + ' kbps: ' + out.length + ' bytes');
  }
  assert.strictEqual((await M.encode(lame, l, r, 44100, { kbps: 777 })).length > 0, true, 'an unknown bit rate falls back to 192');
  walk(await M.encode(lame, l, r, 44100, { kbps: 777 }), 192, 44100);
});

test('encode reports its progress in order, and can be stopped', async () => {
  const l = M.pcm16(sine(440, 0.5, 44100, 20)), r = l.slice();
  const seen = [];
  const out = await M.encode(lame, l, r, 44100, { kbps: 128, onProgress: function (f) { seen.push(f); } });
  assert.ok(out.length > 0);
  assert.ok(seen.length >= 2, 'progress was reported: ' + seen.length);
  assert.strictEqual(seen[seen.length - 1], 1);
  seen.forEach(function (f, i) { assert.ok(f >= 0 && f <= 1 && (!i || f >= seen[i - 1]), 'in order: ' + f); });

  let calls = 0;
  await assert.rejects(M.encode(lame, l, r, 44100, { shouldCancel: function () { return ++calls > 2; } }), function (e) { return e.cancelled === true; });
  assert.strictEqual(calls, 3, 'it stopped at the first look after the request');
});

test('encode copes with nothing and with channels of unequal length', async () => {
  const none = await M.encode(lame, new Int16Array(0), new Int16Array(0), 44100, { kbps: 128 });
  assert.ok(none.length === 0 || walk(none, 128, 44100) >= 0);
  const a = M.pcm16(sine(440, 0.5, 44100, 1)), b = M.pcm16(sine(440, 0.5, 44100, 0.5));
  walk(await M.encode(lame, a, b, 44100, { kbps: 128 }), 128, 44100);
});

test('join puts the tag first', () => {
  const j = M.join(Uint8Array.from([1, 2]), Uint8Array.from([3, 4, 5]));
  assert.deepStrictEqual(Array.from(j), [1, 2, 3, 4, 5]);
});

// ---------------------------------------------------------------- export.js
test('safeName makes a name any file system takes', () => {
  assert.strictEqual(X.safeName('Rain-Clouds'), 'Rain-Clouds');
  assert.strictEqual(X.safeName('a/b:c*d?"e"<f>|g\\h'), 'a_b_c_d__e__f__g_h');
  assert.strictEqual(X.safeName('  my   song.mid  '), 'my song');
  assert.strictEqual(X.safeName('Rain-Clouds.MP3'), 'Rain-Clouds');
  assert.strictEqual(X.safeName('...'), 'untitled');
  assert.strictEqual(X.safeName(''), 'untitled');
  assert.strictEqual(X.safeName(null), 'untitled');
  assert.strictEqual(X.safeName('CON'), '_CON');
  assert.strictEqual(X.safeName('nul'), '_nul');
  assert.strictEqual(X.safeName('x'.repeat(300)).length, 120);
  assert.strictEqual(X.safeName('a\u0000b'), 'a_b');
  assert.strictEqual(X.safeName('Caf\u00e9 \u2614'), 'Caf\u00e9 \u2614');
});

test('audible follows MUTE and SOLO', () => {
  const S = { M: { layers: [{}, {}, {}, {}] }, mute: [false, true, false, false], solo: [false, false, false, false] };
  assert.deepStrictEqual(X.audible(S), [true, false, true, true]);
  S.solo = [false, false, true, false];
  assert.deepStrictEqual(X.audible(S), [false, false, true, false]);
  S.solo = [false, true, false, false];
  assert.deepStrictEqual(X.audible(S), [false, false, false, false], 'a muted layer stays silent even when it is soloed');
  assert.deepStrictEqual(X.audible({ M: null, mute: [], solo: [] }), []);
});

test('midi hands back a loaded file as it was until it is changed, and markSaved ends the change', () => {
  const bytes = samples()[0].bytes, song = W.midi.parse(bytes), heard = [];
  const S = { doc: { bytes: bytes, song: song, dirty: false }, emit: function (w) { heard.push(w); } };
  const a = X.midi(S);
  assert.deepStrictEqual(Array.from(a), Array.from(bytes));
  assert.notStrictEqual(a, bytes, 'a copy');
  S.doc.dirty = true;
  const b = X.midi(S);
  assert.strictEqual(String.fromCharCode(b[0], b[1], b[2], b[3]), 'MThd');
  assert.strictEqual(W.midi.parse(b).tracks.length, song.tracks.length);
  X.markSaved(S, b);
  assert.strictEqual(S.doc.dirty, false);
  assert.deepStrictEqual(heard, ['edit']);
  assert.deepStrictEqual(Array.from(S.doc.bytes), Array.from(b), 'what was saved is what is handed back next time');
  X.markSaved(S, b);
  assert.deepStrictEqual(heard, ['edit'], 'nothing to announce when nothing was unsaved');
  S.doc = { bytes: null, song: song, dirty: true };
  assert.strictEqual(String.fromCharCode.apply(null, Array.from(X.midi(S).slice(0, 4))), 'MThd', 'a new project is written from its song');
  assert.throws(function () { X.midi({ doc: null }); }, /nothing is open/);
});

test('save hands the file to the desktop bridge, with a name and a filter', async () => {
  const calls = [];
  let answer = function (o) { return { path: 'C:\\Users\\x\\Music\\' + o.defaultName }; };
  window.watw = { saveFile: async function (o) { calls.push(o); return answer(o); } };
  try {
    const bytes = Uint8Array.from([1, 2, 3]);
    const r = await X.save(bytes, 'Rain: Clouds?', 'mp3');
    assert.deepStrictEqual(r, { name: 'Rain_ Clouds_.mp3', path: 'C:\\Users\\x\\Music\\Rain_ Clouds_.mp3' });
    assert.strictEqual(calls[0].defaultName, 'Rain_ Clouds_.mp3');
    assert.strictEqual(calls[0].bytes, bytes);
    assert.deepStrictEqual(calls[0].filters, [{ name: 'MP3 audio', extensions: ['mp3'] }]);
    await X.save(bytes, 'x', 'mid');
    assert.deepStrictEqual(calls[1].filters, [{ name: 'MIDI file', extensions: ['mid'] }]);
    assert.strictEqual(calls[1].defaultName, 'x.mid');
    answer = function () { return null; };
    assert.strictEqual(await X.save(bytes, 'x', 'mid'), null, 'a closed Save dialog is null');
  } finally { delete window.watw; }
});

// ---------------------------------------------------------------- the MP3 task
function setup(render, level) {
  const given = {};
  W.settings = { get: function (p) { return { 'exp.kbps': 128, 'exp.tail': 2, 'exp.level': level || 'album', 'audio.engine': 'sf', 'audio.reverb': true, 'audio.quality': 'full' }[p]; } };
  W.audio = { rack: Array.from({ length: 16 }, function (_, c) { return { engine: c === 9 ? 'watw' : 'auto', prog: c === 1 ? 40 : -1, bank: 0, lsb: 0 }; }), fontSource: function () { return Promise.resolve(new ArrayBuffer(1)); } };
  W.offline = { available: true, render: function (M0, o) { given.opts = o; given.M = M0; return render(o); } };
  W.APP = { version: '9.9.9' };
  return given;
}
const S0 = function () {
  return { M: { layers: [{}, {}], dur: 3 }, mute: [false, true], solo: [false, false], title: 'Rain-Clouds', doc: { fileName: '08 Rain-Clouds.mid' } };
};

test('the MP3 task renders what is heard, measures it, encodes it and tags it', async () => {
  const x = sine(997, 0.1, 44100, 4), steps = [];
  const given = setup(async function (o) {
    o.onStage('events'); o.onStage('render'); o.onProgress(0.5);
    return { l: x.slice(), r: x.slice(), sampleRate: 44100, seconds: 4, engines: ['sf'], warnings: ['the synth did not start'] };
  }, 'raw');
  const S = S0();
  const t = X.mp3(S, { onProgress: function (f, s) { steps.push([f, s]); } });
  const r = await t.promise;

  assert.strictEqual(given.M, S.M);
  assert.deepStrictEqual(given.opts.aud, [true, false], 'the muted layer is left out');
  assert.strictEqual(given.opts.engine, 'sf');
  assert.strictEqual(given.opts.tail, 2);
  assert.strictEqual(given.opts.sampleRate, 44100);
  assert.strictEqual(given.opts.rack.length, 16);
  assert.deepStrictEqual(given.opts.rack[1], { engine: 'auto', prog: 40, bank: 0, lsb: 0 });
  assert.notStrictEqual(given.opts.rack[1], W.audio.rack[1], 'the rack is copied');
  assert.strictEqual(typeof given.opts.font, 'function');

  assert.strictEqual(r.kbps, 128);
  assert.strictEqual(r.seconds, 4);
  assert.deepStrictEqual(r.warnings, ['the synth did not start']);
  assert.ok(Math.abs(r.lufs + 20) < 0.2, 'loudness ' + r.lufs);
  assert.ok(Math.abs(r.peakDb + 20) < 0.1, 'peak ' + r.peakDb);
  assert.strictEqual(r.level, 'raw');
  assert.strictEqual(r.gainDb, 0);
  assert.strictEqual(r.beforeLufs, r.lufs, 'as played: what it was is what it is');
  assert.strictEqual(r.limitDb, 0);
  assert.strictEqual(r.reached, null);
  assert.strictEqual(r.silent, false);

  const f = readTag(r.bytes.slice(0, 10 + ((r.bytes[6] << 21) | (r.bytes[7] << 14) | (r.bytes[8] << 7) | r.bytes[9])));
  assert.strictEqual(textOf(f.TIT2), 'Rain-Clouds');
  assert.strictEqual(textOf(f.TSSE), 'WATW.MiDi.Player.ASCII 9.9.9');
  const tag = 10 + ((r.bytes[6] << 21) | (r.bytes[7] << 14) | (r.bytes[8] << 7) | r.bytes[9]);
  const n = walk(r.bytes.slice(tag), 128, 44100);
  assert.ok(n >= 150 && n <= 156, '4 s are about 153 frames, not ' + n);

  assert.deepStrictEqual(steps.map(function (s) { return s[1]; }).filter(function (s, i, a) { return a.indexOf(s) === i; }), ['engines', 'events', 'render', 'measure', 'encode']);
  steps.forEach(function (s, i) { assert.ok(s[0] >= 0 && s[0] <= 1 && (!i || s[0] >= steps[i - 1][0] - 1e-9), 'the bar never goes back: ' + JSON.stringify(steps.slice(i - 1, i + 1))); });
  assert.strictEqual(steps[steps.length - 1][0], 1);
});

test('the MP3 task sets the album level, and says what it did', async () => {
  const x = sine(997, 0.1, 44100, 4), steps = [];
  setup(async function () { return { l: x.slice(), r: x.slice(), sampleRate: 44100, seconds: 4, engines: ['sf'], warnings: [] }; });
  const r = await X.mp3(S0(), { onProgress: function (f, s) { steps.push([f, s]); } }).promise;
  assert.strictEqual(r.level, 'album');
  assert.ok(Math.abs(r.beforeLufs + 20) < 0.2, 'was ' + r.beforeLufs);
  assert.ok(Math.abs(r.lufs - X.TARGET) < 0.1, 'is ' + r.lufs);
  assert.ok(Math.abs(r.gainDb - 3) < 0.2, 'gain ' + r.gainDb);
  assert.ok(Math.abs(r.peakDb + 17) < 0.1, 'a sine at -17 LUFS peaks at -17 dBFS: ' + r.peakDb);
  assert.ok(r.peakDb <= X.CEILING);
  assert.strictEqual(r.limitDb, 0);
  assert.strictEqual(r.reached, true);
  assert.strictEqual(r.silent, false);
  assert.deepStrictEqual(steps.map(function (s) { return s[1]; }).filter(function (s, i, a) { return a.indexOf(s) === i; }), ['engines', 'level', 'encode']);
  steps.forEach(function (s, i) { assert.ok(!i || s[0] >= steps[i - 1][0] - 1e-9, 'the bar never goes back: ' + JSON.stringify(steps.slice(i - 1, i + 1))); });

  // asking for 'raw' in the options beats the setting
  setup(async function () { return { l: x.slice(), r: x.slice(), sampleRate: 44100, seconds: 4, engines: ['sf'], warnings: [] }; });
  const q = await X.mp3(S0(), { level: 'raw' }).promise;
  assert.strictEqual(q.level, 'raw');
  assert.ok(Math.abs(q.lufs + 20) < 0.2, 'untouched: ' + q.lufs);
});

test('the MP3 task reports silence as null, and refuses what cannot be rendered', async () => {
  setup(async function () { const z = new Float32Array(44100); return { l: z, r: z.slice(), sampleRate: 44100, seconds: 1, engines: ['sf'], warnings: [] }; });
  const r = await X.mp3(S0()).promise;
  assert.strictEqual(r.lufs, null);
  assert.strictEqual(r.peakDb, null);
  assert.strictEqual(r.silent, true);
  assert.strictEqual(r.beforeLufs, null);
  assert.strictEqual(r.gainDb, 0, 'nothing to level');

  setup(async function () { throw new Error('no engine'); });
  await assert.rejects(X.mp3(S0()).promise, /no engine/);
  W.offline.available = false;
  await assert.rejects(X.mp3(S0()).promise, /not available/);
  await assert.rejects(X.mp3({ M: null }).promise, /nothing is open/);
});

test('the MP3 task can be cancelled while it renders and while it encodes', async () => {
  setup(function () { return new Promise(function () { /* a render that never ends */ }); });
  const t1 = X.mp3(S0()), p1 = t1.promise;
  setTimeout(function () { t1.cancel(); }, 20);
  await assert.rejects(p1, function (e) { return e.cancelled === true; });
  t1.cancel();

  const long = sine(440, 0.3, 44100, 40);
  setup(async function () { return { l: long.slice(), r: long.slice(), sampleRate: 44100, seconds: 40, engines: ['sf'], warnings: [] }; });
  const t2 = X.mp3(S0(), { onProgress: function (f, s) { if (s === 'encode' && f > 0.55) t2.cancel(); } });
  const t0 = Date.now();
  await assert.rejects(t2.promise, function (e) { return e.cancelled === true; });
  assert.ok(Date.now() - t0 < 3000, 'it stopped soon after the request');
});
