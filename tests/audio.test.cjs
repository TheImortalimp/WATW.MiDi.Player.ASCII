'use strict';
/* The audio layer without audio hardware.
   audio-core.js on hand-made event streams and on the twelve album files; audio.js on fake AudioContext / AudioWorkletNode / Worker / fetch objects:
   starting the engines and falling back, the look-ahead scheduler, seeking, muting, the instrument rack, the metronome and the MIDI output. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { load, samples, jsDir } = require('./helpers.cjs');

global.performance = global.performance || require('node:perf_hooks').performance;
const W = load('raster.js', 'font.js', 'gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js', 'model.js',
  'panels1.js', 'panels2.js', 'panels3.js', 'silent.js', 'state.js', 'compose.js', 'audio-core.js');
const core = W.audioCore, C = W.compose;
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
const r6 = function (x) { return Math.round(x * 1e6) / 1e6; };
const near = function (a, b, msg) { assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ' ' + a + ' is not ' + b); };

// ---------------------------------------------------------------- audio-core on hand-made streams
function stream(list) {
  const n = list.length, sysex = [];
  const ev = { n: n, t: new Float64Array(n), st: new Uint8Array(n), ch: new Uint8Array(n), a: new Uint16Array(n), b: new Uint8Array(n), lay: new Int16Array(n).fill(-1), sysex: sysex };
  list.forEach(function (e, i) {
    ev.t[i] = e[0]; ev.st[i] = e[1]; ev.ch[i] = e[2];
    if (e[1] === 0xF0) { ev.a[i] = sysex.length; sysex.push(Uint8Array.from(e[3])); } else { ev.a[i] = e[3]; ev.b[i] = e[4] || 0; if (e[5] !== undefined) ev.lay[i] = e[5]; }
  });
  return ev;
}
const SYS = [0xF0, 0x7E, 0x7F, 0x09, 0x01, 0xF7];
function song1() {
  return stream([
    [0, 0xB0, 0, 0, 0], [0, 0xC0, 0, 5], [0, 0xB0, 0, 7, 100], [0, 0xF0, 0, SYS],
    [1, 0x90, 0, 60, 90, 0], [2, 0xB0, 0, 7, 50], [2, 0xC0, 0, 9], [2, 0xE0, 0, 9000],
    [2.5, 0xB0, 1, 64, 127], [3, 0x80, 0, 60, 0, 0], [4, 0xB0, 0, 7, 20]
  ]);
}
const flat = function (l) { return l.map(function (e) { return [e.st, e.ch, e.a, e.b]; }); };

test('lowerBound finds the first index at or after a time', function () {
  const t = Float64Array.of(0, 0, 1, 2, 2, 5);
  assert.deepStrictEqual([-1, 0, 0.5, 1, 2, 3, 5, 6].map(function (x) { return core.lowerBound(t, t.length, x); }), [0, 0, 2, 2, 3, 5, 5, 6]);
  assert.strictEqual(core.lowerBound(t, 0, 1), 0);
});

test('chase keeps the last program, volume, bend and pedal of every channel, in time order, and the system exclusive before the position', function () {
  const r = core.chase(song1(), 3.5);
  assert.deepStrictEqual(flat(r.ctl), [[0xB0, 0, 0, 0], [0xB0, 0, 7, 50], [0xC0, 0, 9, 0], [0xE0, 0, 9000, 0], [0xB0, 1, 64, 127]]);
  assert.deepStrictEqual(r.sysex.map(function (d) { return Array.from(d); }), [SYS]);
  assert.deepStrictEqual(flat(core.chase(song1(), 0).ctl), [], 'nothing happened before the start');
});

test('chase leaves out what happens at the position itself: that is the first thing the scheduler plays', function () {
  assert.deepStrictEqual(flat(core.chase(song1(), 2).ctl), [[0xB0, 0, 0, 0], [0xC0, 0, 5, 0], [0xB0, 0, 7, 100]]);
});

test('chase skips the program and bank of a channel that the rack has pinned', function () {
  const r = core.chase(song1(), 3.5, function (ch) { return ch === 0; });
  assert.deepStrictEqual(flat(r.ctl), [[0xB0, 0, 7, 50], [0xE0, 0, 9000, 0], [0xB0, 1, 64, 127]]);
});

test('chase replays every RPN and bank message in order, because the last one alone would mean nothing', function () {
  const ev = stream([[0, 0xB0, 0, 101, 0], [0, 0xB0, 0, 100, 0], [0, 0xB0, 0, 6, 12], [1, 0xB0, 0, 101, 0], [1, 0xB0, 0, 100, 0], [1, 0xB0, 0, 6, 2]]);
  assert.deepStrictEqual(core.chase(ev, 5).ctl.map(function (e) { return e.a + ':' + e.b; }), ['101:0', '100:0', '6:12', '101:0', '100:0', '6:2']);
});

test('pull sends a window of events to their engines, drops muted notes and pinned programs, and tells the caller about each note', function () {
  const ev = stream([
    [0.0, 0xC0, 0, 5], [0.0, 0xC0, 1, 6],
    [0.1, 0x90, 0, 60, 90, 0], [0.1, 0x90, 1, 64, 90, 1], [0.1, 0x90, 2, 50, 90, 2],
    [0.2, 0xF0, 0, SYS],
    [0.3, 0x80, 0, 60, 0, 0], [0.3, 0x80, 1, 64, 0, 1],
    [0.5, 0x90, 0, 62, 90, 0]
  ]);
  const noted = [];
  const c = {
    route: function (ch) { return ch === 2 ? '' : (ch === 0 ? 'sf' : 'watw'); },
    audible: function (l) { return l !== 1; },
    pinned: function (ch) { return ch === 1; },
    when: function (s) { return 10 + s; },
    note: function (st, ch, a, lay, eng, when) { noted.push([st, ch, a, lay, eng, r6(when)]); }
  };
  const out = { sysex: [] };
  const next = core.pull(ev, 0, 0.4, c, out);
  const rnd = function (l) { return l.map(function (e) { return [r6(e[0])].concat(e.slice(1)); }); };
  assert.strictEqual(next, 8, 'continues at the first event of the next window');
  assert.deepStrictEqual(rnd(out.sf), [[10, 0xC0, 0, 5, 0], [10.1, 0x90, 0, 60, 90], [10.3, 0x80, 0, 60, 0]]);
  assert.strictEqual(out.watw, undefined, 'channel 1: its program is pinned and its only layer is muted');
  assert.deepStrictEqual(out.sysex.map(function (s) { return [r6(s.when), Array.from(s.data)]; }), [[10.2, SYS]]);
  assert.deepStrictEqual(noted, [[0x90, 0, 60, 0, 'sf', 10.1], [0x80, 0, 60, 0, 'sf', 10.3]]);
  const rest = { sysex: [] };
  assert.strictEqual(core.pull(ev, next, 1, c, rest), 9);
  assert.deepStrictEqual(rnd(rest.sf), [[10.5, 0x90, 0, 62, 90]]);
});

test('pulling a whole album file hands every event to the engine once, and muting a layer removes exactly its notes', function () {
  samples().forEach(function (s) {
    const info = W.doc.fromBytes(s.bytes, s.name).info, ev = info.ev;
    const run = function (audible) {
      const out = { sysex: [] };
      const next = core.pull(ev, 0, Infinity, { route: function () { return 'e'; }, audible: audible, pinned: function () { return false; }, when: function (t) { return t; } }, out);
      assert.strictEqual(next, ev.n, s.name);
      return (out.e ? out.e.length : 0) + out.sysex.length;
    };
    assert.strictEqual(run(function () { return true; }), ev.n, s.name);
    info.layers.forEach(function (L, li) {
      let k = 0;
      for (let i = 0; i < ev.n; i++) if (ev.lay[i] === li) k++;
      assert.strictEqual(run(function (l) { return l !== li; }), ev.n - k, s.name + ' layer ' + li);
    });
  });
});

test('chasing a real file finds exactly the last program change of each channel before the position', function () {
  samples().forEach(function (s) {
    const ev = W.doc.fromBytes(s.bytes, s.name).info.ev;
    [0.3, 0.6, 0.95].forEach(function (f) {
      const pos = ev.t[ev.n - 1] * f, end = core.lowerBound(ev.t, ev.n, pos), want = {}, got = {};
      for (let i = 0; i < end; i++) if (ev.st[i] === 0xC0) want[ev.ch[i]] = ev.a[i];
      const r = core.chase(ev, pos);
      r.ctl.forEach(function (e) {
        assert.ok(e.st !== 0x90 && e.st !== 0x80 && e.st !== 0xA0, 'no notes in a chase');
        if (e.st === 0xC0) { assert.ok(!(e.ch in got), s.name + ': two program changes for channel ' + e.ch); got[e.ch] = e.a; }
      });
      assert.deepStrictEqual(got, want, s.name + ' at ' + pos);
      for (let i = 1; i < r.ctl.length; i++) assert.ok(r.ctl[i].i > r.ctl[i - 1].i, 'time order');
    });
  });
});

test('beats lists the beats of the model with the first beat of each bar accented, and can continue where it stopped', function () {
  const info = W.doc.fromBytes(samples()[3].bytes, samples()[3].name).info, M = W.model.build(info);
  const all = [];
  core.beats(M, 0, M.dur + 100, all);
  assert.strictEqual(all.length, M.nb);
  assert.strictEqual(all[0].accent, true);
  assert.strictEqual(all.filter(function (b) { return b.accent; }).length, new Set(Array.prototype.slice.call(info.barOfBeat, 0, M.nb)).size);
  const a = [], b = [], mid = M.dur / 2;
  const k = core.beats(M, 0, mid, a);
  core.beats(M, k, M.dur + 100, b);
  assert.deepStrictEqual(a.concat(b), all);
  assert.ok(a.length > 0 && b.length > 0);
});

// ---------------------------------------------------------------- W.audio on fake Web Audio objects
const env = { opts: {}, log: null };
function resetEnv(opts) { env.opts = opts || {}; env.log = { nodes: [], ctxs: [], workers: [], modules: [], clicks: [], fetches: 0 }; }

class Param {
  constructor(v) { this.value = v; this.calls = []; }
  setValueAtTime(v, t) { this.calls.push(['set', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.calls.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, k) { this.value = v; this.calls.push(['target', v, t, k]); return this; }
}
class FNode { constructor() { this.to = []; } connect(n) { this.to.push(n); return n; } disconnect() { this.to.length = 0; } }
class FGain extends FNode { constructor() { super(); this.gain = new Param(1); } }
class FComp extends FNode { constructor() { super(); ['threshold', 'knee', 'ratio', 'attack', 'release'].forEach((k) => { this[k] = new Param(0); }); } }
class FAnalyser extends FNode {
  constructor() { super(); this.fftSize = 2048; }
  getFloatFrequencyData(a) { a.fill(-60); if (env.opts.holes) { a[3] = -Infinity; a[4] = NaN; } }
  getFloatTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = Math.sin(i / 10) * 0.5; }
}
class FOsc extends FNode {
  constructor() { super(); this.frequency = new Param(440); this.t0 = -1; env.log.clicks.push(this); }
  start(t) { this.t0 = t; }
  stop() {}
}
class FCtx {
  constructor(o) {
    this.opts = o || {}; this.currentTime = 0; this.state = 'suspended'; this.sampleRate = 48000; this.outputLatency = 0; this.destination = new FNode();
    this.audioWorklet = { addModule: function (url) { env.log.modules.push(url); return env.opts.failModule && env.opts.failModule.test(url) ? Promise.reject(new Error('refused')) : Promise.resolve(); } };
    env.log.ctxs.push(this);
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
  getOutputTimestamp() { return env.opts.stamp || { contextTime: 0, performanceTime: 0 }; }
  createGain() { return new FGain(); }
  createDynamicsCompressor() { return new FComp(); }
  createAnalyser() { return new FAnalyser(); }
  createChannelSplitter() { return new FNode(); }
  createOscillator() { return new FOsc(); }
}
class FWorklet extends FNode {
  constructor(ctx, name, o) {
    super();
    this.name = name; this.options = o; this.sent = [];
    this.port = { onmessage: null, postMessage: (m) => this.got(m) };
    env.log.nodes.push(this);
    setTimeout(() => this.say({ type: 'ready' }), 0);
  }
  say(m) { if (this.port.onmessage) this.port.onmessage({ data: m }); }
  got(m) {
    this.sent.push(m);
    if (m && m.cmd === 'soundfont') setTimeout(() => this.say(env.opts.badFont ? { type: 'soundfont', id: m.id, ok: false, error: 'bad font' } : { type: 'soundfont', id: m.id, ok: true, name: 'Fake GS', presets: 3 }), 0);
  }
}
class FWorker {
  constructor(url) { this.url = url; this.msgs = []; env.log.workers.push(this); }
  postMessage(m) { this.msgs.push(m); }
  terminate() {}
}
global.AudioContext = FCtx;
global.AudioWorkletNode = FWorklet;
global.Worker = FWorker;
global.fetch = function () {
  env.log.fetches++;
  const ok = !env.opts.noFont;
  return Promise.resolve({ ok: ok, status: ok ? 200 : 404, arrayBuffer: function () { return Promise.resolve(new ArrayBuffer(64)); } });
};

function freshAudio() {
  delete require.cache[path.join(jsDir, 'audio.js')];
  delete global.W.audio;
  delete global.W.midiio;
  require(path.join(jsDir, 'audio.js'));
  return global.W.audio;
}

// 120 bpm in 4/4 with 480 ticks per beat: a beat is 0.5 s. Channel 0 is a piano (program 0 in the file); channel 2 is a low line without a program
// change, which the analyzer takes for a bass.
function project() {
  const song = C.create({ title: 'Fixture', bpm: 120, bars: 8 }), q = song.ppq;
  [0, 1, 2, 3].forEach(function (i) { C.addNote(song, { t: i * q, dur: q, pitch: 60 + i, vel: 90, ch: 0 }); });
  [0, 1, 2, 3, 4].forEach(function (i) { C.addNote(song, { t: i * q, dur: q / 2, pitch: 40, vel: 80, ch: 2 }); });
  const S = W.makeState();
  S.setDoc(W.doc.fromSong(song, { title: 'Fixture', kind: 'new', minEnd: 8 * C.barTicks(song) }));
  return S;
}
async function boot(opts, cfg) {
  resetEnv(opts);
  const A = freshAudio(), S = project();
  await A.init(S, Object.assign({ engine: 'auto', volume: 0.8 }, cfg));
  S.A = A;
  A.load(S.M);
  return { A: A, S: S, node: env.log.nodes[0], ctx: env.log.ctxs[0] };
}
const cmds = function (node, from) { return node.sent.slice(from || 0).map(function (m) { return m.cmd; }); };
const midi = function (node, from) {
  const out = [];
  node.sent.slice(from || 0).forEach(function (m) { if (m.cmd === 'midi') m.evs.forEach(function (e) { out.push(e); }); });
  return out;
};
const layerOf = function (S, ch) { return S.M.layers.findIndex(function (L) { return L.ch === ch; }); };

test('the fixture is what the tests below assume', function () {
  const S = project();
  assert.strictEqual(S.info.channels[0].src, 'program');
  assert.strictEqual(S.info.channels[2].src, 'register');
  assert.strictEqual(S.info.channels[2].gm, 33);
  assert.ok(layerOf(S, 0) >= 0 && layerOf(S, 2) >= 0 && layerOf(S, 0) !== layerOf(S, 2));
  assert.strictEqual(S.info.ev.sysex.length, 0);
});

test('start: the SoundFont engine loads its font and is the default; the synth stays unloaded', async function () {
  const { A, node } = await boot();
  assert.strictEqual(A.ready, true);
  assert.strictEqual(A.engine, 'sf');
  assert.deepStrictEqual(env.log.modules, ['audio/sf-worklet.js']);
  assert.strictEqual(env.log.nodes.length, 1);
  assert.strictEqual(node.name, 'watw-sf');
  assert.deepStrictEqual(node.options, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { maxVoices: 256 } });
  const font = node.sent.find(function (m) { return m.cmd === 'soundfont'; });
  assert.ok(font && font.buffer instanceof ArrayBuffer, 'the font is sent as a buffer');
  assert.deepStrictEqual(node.sent.find(function (m) { return m.cmd === 'config'; }), { cmd: 'config', reverb: 1, chorus: 1, maxVoices: 256 });
  assert.match(A.status(), /^SoundFont Fake GS {2}48 kHz {2}voices 0/);
  assert.strictEqual(A.eng.watw.state, 'idle');
});

test('start: with the WATW synth preferred the font is never fetched', async function () {
  const { A } = await boot({}, { engine: 'watw' });
  assert.strictEqual(A.engine, 'watw');
  assert.deepStrictEqual(env.log.modules, ['audio/synth-worklet.mjs']);
  assert.strictEqual(env.log.fetches, 0);
  assert.match(A.status(), /^WATW synth/);
});

test('start: when the SoundFont engine cannot load, the synth takes over and says so', async function () {
  const { A } = await boot({ failModule: /sf-worklet/ });
  assert.strictEqual(A.engine, 'watw');
  assert.strictEqual(A.eng.sf.state, 'failed');
  assert.match(A.eng.sf.error, /could not load audio\/sf-worklet\.js \(refused\)/);
  assert.deepStrictEqual(env.log.modules, ['audio/sf-worklet.js', 'audio/synth-worklet.mjs']);
  assert.ok([...A.errs].some(function (m) { return /SoundFont: .*using the WATW synth/.test(m); }), 'the fallback is reported');
});

test('start: a missing or unreadable font also falls back, and the font is fetched again next time', async function () {
  const missing = await boot({ noFont: true });
  assert.strictEqual(missing.A.engine, 'watw');
  assert.match(missing.A.eng.sf.error, /SoundFont file soundfonts\/GeneralUser-GS\.sf2 is missing \(HTTP 404\).*fetch:soundfont/);
  assert.strictEqual(missing.A.fontP, null);
  const bad = await boot({ badFont: true });
  assert.strictEqual(bad.A.engine, 'watw');
  assert.match(bad.A.eng.sf.error, /bad font/);
});

test('start: with no engine that works init rejects with both reasons and lets the next try start over', async function () {
  resetEnv({ failModule: /./ });
  const A = freshAudio(), S = project();
  await assert.rejects(A.init(S, {}), /SoundFont: .*WATW synth: /);
  assert.strictEqual(A.initP, null);
  assert.strictEqual(env.log.ctxs[0].state, 'closed');
});

test('play: events go to the engine a little ahead of the clock, in context time, each exactly once', async function () {
  const { A, S, node, ctx } = await boot();
  assert.ok(cmds(node).includes('flush') && cmds(node).includes('reset'), 'loading puts the engine in its start state');
  A.play(0);
  assert.strictEqual(ctx.state, 'running');
  assert.strictEqual(r6(A.c0), 0.06);
  assert.strictEqual(env.log.workers.length, 1);
  assert.deepStrictEqual(env.log.workers[0].msgs, ['start']);
  const mark = node.sent.length;
  ctx.currentTime = 0;
  A.tick();
  const first = midi(node, mark).map(function (e) { return [r6(e[0])].concat(e.slice(1)); });
  assert.ok(first.some(function (e) { return e[0] === 0.06 && e[1] === 0xC0 && e[2] === 0 && e[3] === 0; }), 'the file\'s own program change');
  assert.ok(first.some(function (e) { return e[0] === 0.06 && e[1] === 0x90 && e[2] === 0 && e[3] === 60 && e[4] === 90; }), 'the first piano note');
  assert.ok(first.some(function (e) { return e[0] === 0.06 && e[1] === 0x90 && e[2] === 2 && e[3] === 40 && e[4] === 80; }), 'the first bass note');
  assert.ok(first.every(function (e) { return e[0] < 0.2; }), 'nothing from the future');
  ctx.currentTime = 0.5;
  A.tick();
  const second = midi(node, mark).slice(first.length).map(function (e) { return [r6(e[0])].concat(e.slice(1)); });
  assert.ok(second.some(function (e) { return e[0] === 0.31 && e[1] === 0x80 && e[2] === 2; }), 'the bass note ends at 0.25 s of the song');
  assert.ok(second.some(function (e) { return e[0] === 0.56 && e[1] === 0x90 && e[2] === 0 && e[3] === 61; }), 'the second piano note starts at 0.5 s of the song');
  for (let cur = 0.5; cur < S.M.total + 1; cur += 0.05) { ctx.currentTime = cur; A.tick(); }
  assert.strictEqual(midi(node, mark).length, S.info.ev.n, 'every event of the song was sent, none twice');
});

test('play: a channel without a program change gets the instrument the analyzer guessed, before its first note', async function () {
  const { A, node } = await boot();
  const mark = node.sent.length;
  A.play(0);
  const sent = midi(node, mark);
  assert.deepStrictEqual(sent[0], [0, 0xC0, 2, 33, 0], 'a bass for the low line');
  assert.strictEqual(sent.some(function (e) { return e[2] === 0 && e[1] === 0xC0; }), false, 'channel 0 has its program in the file');
  A.auto = false;
  const mark2 = node.sent.length;
  A.play(0);
  assert.strictEqual(midi(node, mark2).length, 0);
});

test('now: follows the audio clock from where play began', async function () {
  const { A, ctx } = await boot();
  A.play(3);
  ctx.currentTime = 0;
  near(A.now(), 3, 'before the first sound');
  ctx.currentTime = 1.06;
  near(A.now(), 4, 'one second later');
  ctx.currentTime = 1.03;
  near(A.now(), 4, 'a clock that steps back a little (under 50 ms) never moves the position back');
  ctx.currentTime = 0.56;
  near(A.now(), 3.5, 'a real jump back is followed');
  ctx.currentTime = 1.06;
  A.pause();
  near(A.pos0, 4);
  assert.strictEqual(A.playing, false);
  assert.deepStrictEqual(env.log.workers[0].msgs, ['start', 'stop']);
  A.stop();
  assert.strictEqual(A.pos0, 0);
});

test('seek: while playing the engine falls silent at once and restarts when the scrubbing has stopped', async function () {
  const { A, node, ctx } = await boot();
  A.play(0);
  ctx.currentTime = 0;
  A.tick();
  const mark = node.sent.length;
  A.seek(2);
  assert.deepStrictEqual(cmds(node, mark), ['flush', 'panic']);
  assert.strictEqual(A.gate, true);
  ctx.currentTime = 0.01;
  A.tick();
  assert.strictEqual(node.sent.length, mark + 2, 'nothing is scheduled during the pause between seeks');
  A.seek(2.5);
  A.seek(2);
  await sleep(90);
  assert.strictEqual(A.gate, false);
  const after = node.sent.slice(mark + 6);
  assert.deepStrictEqual(after.map(function (m) { return m.cmd; }), ['flush', 'reset', 'midi'], 'three seeks, one restart');
  const chased = after[2].evs;
  assert.deepStrictEqual(chased[0], [0, 0xC0, 2, 33, 0]);
  assert.ok(chased.some(function (e) { return e[1] === 0xC0 && e[2] === 0 && e[3] === 0; }), 'the piano is chased');
  ctx.currentTime = 0.1;
  A.tick();
  const next = midi(node, mark + 9);
  assert.strictEqual(r6(next[0][0]), 0.1, 'the song time 2 s plays at c0 of the last seek: 0.01 + 0.06 + 0.03');
  assert.ok(next.some(function (e) { return e[1] === 0x90 && e[2] === 2 && e[3] === 40; }), 'the bass note at 2 s');
});

test('a stalled page: the schedule jumps to the clock instead of dumping the missed events', async function () {
  const { A, node, ctx } = await boot();
  A.play(0);
  const mark = node.sent.length;
  ctx.currentTime = 5;
  A.tick();
  assert.deepStrictEqual(cmds(node, mark).slice(0, 2), ['flush', 'reset']);
  near(A.sched, 5, 'resumes at the position of the clock');
  assert.strictEqual(midi(node, mark).filter(function (e) { return e[1] === 0x90; }).length, 0, 'the notes that were missed are not played late');
});

test('muting a layer stops its sounding notes at once, drops its later notes, and unmuting brings it back', async function () {
  const { A, S, node, ctx } = await boot();
  const piano = layerOf(S, 0);
  A.play(0);
  ctx.currentTime = 0;
  A.tick();
  let mark = node.sent.length;
  S.toggleMute(piano);
  const kills = midi(node, mark).filter(function (e) { return e[1] === 0x80; });
  assert.deepStrictEqual(kills.map(function (e) { return [r6(e[0]), e[2], e[3]]; }), [[0.062, 0, 60]], 'the note-on is still in the future: the note-off follows it');
  mark = node.sent.length;
  ctx.currentTime = 0.5;
  A.tick();
  ctx.currentTime = 1.0;
  A.tick();
  const muted = midi(node, mark);
  assert.strictEqual(muted.filter(function (e) { return e[2] === 0 && (e[1] === 0x90 || e[1] === 0x80); }).length, 0, 'no piano notes');
  assert.ok(muted.filter(function (e) { return e[2] === 2 && e[1] === 0x90; }).length >= 2, 'the bass plays on');
  S.toggleMute(piano);
  mark = node.sent.length;
  ctx.currentTime = 1.5;
  A.tick();
  ctx.currentTime = 2.0;
  A.tick();
  assert.ok(midi(node, mark).some(function (e) { return e[2] === 0 && e[1] === 0x90; }), 'the piano is back');
});

test('solo silences every other layer', async function () {
  const { A, S, node, ctx } = await boot();
  A.play(0);
  S.toggleSolo(layerOf(S, 2));
  const mark = node.sent.length;
  for (let cur = 0; cur < 3; cur += 0.05) { ctx.currentTime = cur; A.tick(); }
  const sent = midi(node, mark);
  assert.ok(sent.length > 0);
  assert.strictEqual(sent.filter(function (e) { return (e[1] === 0x90 || e[1] === 0x80) && e[2] !== 2; }).length, 0);
});

test('the rack: a pinned instrument replaces the file\'s program and bank, and releasing it brings the file\'s own back', async function () {
  const { A, S, node, ctx } = await boot();
  let mark = node.sent.length;
  A.setChannel(0, { prog: 40, bank: 0, lsb: 0 });
  const set = midi(node, mark);
  assert.deepStrictEqual(set.slice(-3), [[0, 0xB0, 0, 0, 0], [0, 0xB0, 0, 32, 0], [0, 0xC0, 0, 40, 0]]);
  A.play(0);
  mark = node.sent.length;
  ctx.currentTime = 0;
  A.tick();
  assert.strictEqual(midi(node, mark).filter(function (e) { return e[2] === 0 && e[1] === 0xC0; }).length, 0, 'the file\'s program change for channel 0 is dropped');
  A.setChannel(0, { prog: -1 });
  mark = node.sent.length;
  A.pause();
  A.play(0);
  ctx.currentTime = 0;
  A.tick();
  assert.ok(midi(node, mark).some(function (e) { return e[2] === 0 && e[1] === 0xC0 && e[3] === 0; }), 'and now it is sent again');
});

test('the rack: a channel that asks for an engine that is not running is played by the default engine', async function () {
  const { A, node } = await boot();
  A.setChannel(2, { engine: 'watw' });
  const mark = node.sent.length;
  A.liveEvent(0x90, 2, 45, 100);
  assert.deepStrictEqual(midi(node, mark), [[0, 0x90, 2, 45, 100]]);
  assert.strictEqual(env.log.nodes.length, 1);
});

test('switching the engine in the settings loads the other one and moves the music to it', async function () {
  const { A, S, node, ctx } = await boot();
  A.configure({ engine: 'watw', reverb: false, quality: 'full' });
  await sleep(40);
  assert.strictEqual(A.engine, 'watw');
  assert.strictEqual(env.log.nodes.length, 2);
  const synth = env.log.nodes[1];
  assert.strictEqual(synth.name, 'watw-synth');
  assert.deepStrictEqual(node.sent.filter(function (m) { return m.cmd === 'config'; }).pop(), { cmd: 'config', reverb: 0, chorus: 0, maxVoices: 256 });
  A.play(0);
  const m1 = node.sent.length, m2 = synth.sent.length;
  ctx.currentTime = 0;
  A.tick();
  assert.strictEqual(midi(node, m1).length, 0, 'the SoundFont engine is idle');
  assert.ok(midi(synth, m2).some(function (e) { return e[1] === 0x90; }));
});

test('the light quality setting limits the voices and drops the effects', async function () {
  const { A, node } = await boot();
  A.setQuality('light');
  assert.deepStrictEqual(node.sent.filter(function (m) { return m.cmd === 'config'; }).pop(), { cmd: 'config', reverb: 0, chorus: 0, maxVoices: 48 });
});

test('a channel routed to the MIDI output sends bytes with performance timestamps and never reaches the engines', async function () {
  const { A, S, node, ctx } = await boot();
  const sent = [];
  W.midiio = { canSend: function () { return true; }, send: function (b, t) { sent.push([Array.from(b), t]); } };
  A.setChannel(2, { engine: 'out' });
  A.liveEvent(0x90, 2, 45, 100);
  assert.deepStrictEqual(sent[sent.length - 1], [[0x92, 45, 100], 0]);
  A.liveEvent(0xE0, 2, 8192 + 100, 0);
  assert.deepStrictEqual(sent[sent.length - 1][0], [0xE2, (8192 + 100) & 127, (8192 + 100) >> 7]);
  assert.strictEqual(node.sent.some(function (m) { return m.cmd === 'midi' && m.evs.some(function (e) { return e[2] === 2 && e[3] === 45; }); }), false);
  env.opts.stamp = { contextTime: 1, performanceTime: 5000 };
  A.play(0);
  sent.length = 0;
  ctx.currentTime = 0;
  A.tick();
  const bass = sent.find(function (m) { return m[0][0] === 0x92 && m[0][1] === 40; });
  assert.ok(bass, 'the bass note went to the output');
  near(bass[1], 5000 + (0.06 - 1) * 1000, 'context time is converted to the performance clock');
  A.pause();
  assert.ok(sent.some(function (m) { return m[0][0] === 0xB2 && m[0][1] === 123; }), 'pausing sends all-notes-off');
  delete W.midiio;
});

test('the metronome clicks on every beat of the model, louder on the first of the bar', async function () {
  const { A, S, ctx } = await boot();
  S.metro = true;
  A.play(0);
  ctx.currentTime = 0;
  A.tick();
  ctx.currentTime = 0.5;
  A.tick();
  ctx.currentTime = 1.0;
  A.tick();
  const c = env.log.clicks;
  assert.deepStrictEqual(c.map(function (o) { return [r6(o.t0), o.frequency.value]; }), [[0.06, 1760], [0.56, 1175], [1.06, 1175]]);
  S.metro = false;
  ctx.currentTime = 1.5;
  A.tick();
  assert.strictEqual(env.log.clicks.length, 3);
});

test('the volume follows a square law, and is set smoothly', async function () {
  const { A } = await boot();
  assert.ok(Math.abs(A.master.gain.value - 0.64) < 1e-9);
  A.setVolume(0.5);
  assert.deepStrictEqual(A.master.gain.calls.pop().slice(0, 2), ['target', 0.25]);
  A.setVolume(0);
  assert.strictEqual(A.master.gain.value, 0);
});

test('the snapshot feeds the visualisers with real data and no -Infinity', async function () {
  const { A, S } = await boot({ holes: true });
  const snap = A.makeSnap();
  assert.strictEqual(snap.fake, false);
  assert.strictEqual(snap.ok, false);
  assert.strictEqual(snap.spec.length, 2048);
  A.snapshot(S, snap);
  assert.strictEqual(snap.ok, true);
  assert.strictEqual(snap.sr, 48000);
  assert.strictEqual(snap.spec[0], -60);
  assert.strictEqual(snap.spec[3], -140);
  assert.strictEqual(snap.spec[4], -140);
  assert.ok(Math.abs(snap.wl[15] - Math.sin(1.5) * 0.5) < 1e-6);
});

test('a user SoundFont: a bad one is refused and the running bank stays', async function () {
  const { A } = await boot();
  env.opts.badFont = true;
  await assert.rejects(A.loadFont('mine.sf2', new ArrayBuffer(8)), /bad font/);
  assert.strictEqual(A.eng.sf.state, 'ready');
  assert.strictEqual(A.eng.sf.font, 'Fake GS');
  env.opts.badFont = false;
  const r = await A.loadFont('mine.sf2', new ArrayBuffer(8));
  assert.strictEqual(r.ok, true);
});

test('live notes before any file is loaded still reach the engine', async function () {
  resetEnv();
  const A = freshAudio(), S = W.makeState();
  await A.init(S, {});
  S.A = A;
  const node = env.log.nodes[0], mark = node.sent.length;
  A.liveEvent(0x90, 0, 60, 90);
  assert.deepStrictEqual(midi(node, mark), [[0, 0x90, 0, 60, 90]]);
  assert.strictEqual(env.log.ctxs[0].state, 'running', 'the first key press wakes the audio context');
});
