'use strict';
/* offline.js on fake Web Audio objects: which messages reach which engine, in which order, and what the render reports */
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./helpers.cjs');

const W = load('audio-core.js', 'offline.js');
const core = W.audioCore, O = W.offline;

const env = { opts: {}, log: null };
function reset(opts) { env.opts = opts || {}; env.log = { ctxs: [], nodes: [], gains: [], modules: [], fetches: 0 }; }

class Param { constructor(v) { this.value = v; } }
class FNode { constructor() { this.to = []; this.cut = false; } connect(n) { this.to.push(n); return n; } disconnect() { this.cut = true; this.to.length = 0; } }
class FGain extends FNode { constructor() { super(); this.gain = new Param(1); } }
class FComp extends FNode { constructor() { super(); ['threshold', 'knee', 'ratio', 'attack', 'release'].forEach((k) => { this[k] = new Param(0); }); } }
class FOffline {
  constructor(channels, length, sampleRate) {
    this.channels = channels; this.length = length; this.sampleRate = sampleRate;
    this.destination = new FNode(); this.marks = []; this.waitResume = null;
    this.audioWorklet = {
      addModule: (url) => {
        env.log.modules.push(url);
        return env.opts.failModule && env.opts.failModule.test(url) ? Promise.reject(new Error('refused')) : Promise.resolve();
      }
    };
    env.log.ctxs.push(this);
  }
  createGain() { const g = new FGain(); env.log.gains.push(g); return g; }
  createDynamicsCompressor() { return new FComp(); }
  suspend(t) { return new Promise((res) => { this.marks.push({ t, res }); }); }
  resume() { const r = this.waitResume; this.waitResume = null; if (r) r(); return Promise.resolve(); }
  async startRendering() {
    env.log.nodes.forEach((n) => { if (env.opts.say) n.say(env.opts.say); if (env.opts.crash) n.onprocessorerror(); });
    for (const m of this.marks.slice().sort((a, b) => a.t - b.t)) {
      const back = new Promise((r) => { this.waitResume = r; });
      m.res();
      await back;
    }
    const length = this.length, sampleRate = this.sampleRate;
    return { length, sampleRate, numberOfChannels: 2, getChannelData: (c) => new Float32Array(length).fill(c ? 0.5 : 0.25) };
  }
}
class FWorklet extends FNode {
  constructor(ctx, name, o) {
    super();
    this.name = name; this.options = o; this.sent = []; this.onprocessorerror = null;
    this.port = { onmessage: null, postMessage: (m) => this.got(m) };
    env.log.nodes.push(this);
    setTimeout(() => this.say({ type: 'ready' }), 0);
  }
  say(m) { if (this.port.onmessage) this.port.onmessage({ data: m }); }
  got(m) {
    this.sent.push(m);
    if (m.cmd === 'soundfont') setTimeout(() => this.say(env.opts.badFont ? { type: 'soundfont', id: m.id, ok: false, error: 'bad font' } : { type: 'soundfont', id: m.id, ok: true, name: 'Fake GS' }), 0);
    if (m.cmd === 'ping' && !env.opts.noPong) setTimeout(() => this.say({ type: 'pong', id: m.id }), 0);
  }
}
global.OfflineAudioContext = FOffline;
global.AudioWorkletNode = FWorklet;
const font = () => { env.log.fetches++; return Promise.resolve(new ArrayBuffer(64)); };

// a handcrafted document: a GM reset, a piano on channel 0 (program in the file), a line on channel 1 without a program change (the analyzer guessed
// program 33), and one note on each; layers 0 and 1
function fakeM(extra) {
  const rows = [
    [0, 0xF0, 0, 0, 0, -1], [0, 0xC0, 0, 5, 0, -1], [0, 0x90, 0, 60, 100, 0], [0.5, 0x80, 0, 60, 0, 0],
    [0.5, 0x90, 1, 40, 90, 1], [1.0, 0x80, 1, 40, 0, 1]
  ];
  const n = rows.length, ev = { n, t: new Float64Array(n), st: new Uint8Array(n), ch: new Uint8Array(n), a: new Uint16Array(n), b: new Uint8Array(n), lay: new Int16Array(n).fill(-1), sysex: [Uint8Array.from([0xF0, 0x7E, 0x7F, 9, 1, 0xF7])] };
  rows.forEach((r, i) => { ev.t[i] = r[0]; ev.st[i] = r[1]; ev.ch[i] = r[2]; ev.a[i] = r[3]; ev.b[i] = r[4]; ev.lay[i] = r[5]; });
  const channels = new Array(16).fill(null);
  channels[0] = { ch: 0, gm: 5, drum: false, src: 'program', notes: 1 };
  channels[1] = { ch: 1, gm: 33, drum: false, src: 'register', notes: 1 };
  return { info: Object.assign({ dur: 1, ev, channels }, extra) };
}
const sentTo = (node) => node.sent.map((m) => m.cmd);
const midiOf = (node) => node.sent.filter((m) => m.cmd === 'midi').reduce((a, m) => a.concat(m.evs), []);
const named = (name) => env.log.nodes.find((n) => n.name === name);

test('an offline render is built like the player: engine -> its level -> bus -> the shared limiter -> destination', async () => {
  reset();
  const r = await O.render(fakeM(), { font });
  const ctx = env.log.ctxs[0];
  assert.deepStrictEqual([ctx.channels, ctx.sampleRate, ctx.length], [2, 44100, Math.ceil(4 * 44100)], 'one second of music and three of tail');
  assert.deepStrictEqual(env.log.modules, ['audio/sf-worklet.js']);
  const node = env.log.nodes[0], level = node.to[0], bus = level.to[0], lim = bus.to[0];
  assert.strictEqual(node.name, 'watw-sf');
  assert.deepStrictEqual(node.options, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { maxVoices: 256 } });
  assert.ok(level instanceof FGain && level.gain.value === core.ENGINES.sf.level);
  assert.ok(bus instanceof FGain && lim instanceof FComp && lim.to[0] === ctx.destination);
  Object.keys(core.LIMITER).forEach((k) => assert.strictEqual(lim[k].value, core.LIMITER[k], 'limiter ' + k));
  assert.deepStrictEqual(r.engines, ['sf']);
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.sampleRate, 44100);
  assert.strictEqual(r.frames, ctx.length);
  assert.strictEqual(r.l[0], 0.25);
  assert.strictEqual(r.r[0], 0.5);
});

test('the messages: font, effects, sysex, then the notes in chunks, and a ping at the end that the render waits for', async () => {
  reset();
  await O.render(fakeM(), { font });
  const node = env.log.nodes[0];
  assert.deepStrictEqual(sentTo(node), ['soundfont', 'config', 'sysex', 'midi', 'ping']);
  assert.deepStrictEqual(node.sent[1], { cmd: 'config', reverb: 1, chorus: 1, maxVoices: 256 });
  assert.ok(node.sent[0].buffer instanceof ArrayBuffer);
  assert.deepStrictEqual(node.sent[2], { cmd: 'sysex', when: 0, data: Uint8Array.from([0xF0, 0x7E, 0x7F, 9, 1, 0xF7]) });
  assert.deepStrictEqual(midiOf(node), [
    [0, 0xC0, 1, 33, 0],                                                  // the guessed instrument of channel 1
    [0, 0xC0, 0, 5, 0], [0, 0x90, 0, 60, 100], [0.5, 0x80, 0, 60, 0], [0.5, 0x90, 1, 40, 90], [1, 0x80, 1, 40, 0]
  ]);
});

test('a long song is sent in chunks, in time order', async () => {
  reset();
  const M = fakeM(), n = 10000, ev = { n, t: new Float64Array(n), st: new Uint8Array(n).fill(0x90), ch: new Uint8Array(n), a: new Uint16Array(n).fill(60), b: new Uint8Array(n).fill(80), lay: new Int16Array(n).fill(0), sysex: [] };
  for (let i = 0; i < n; i++) ev.t[i] = i * 0.01;
  M.info.ev = ev; M.info.dur = 100;
  await O.render(M, { font, engine: 'sf' });
  const node = env.log.nodes[0], chunks = node.sent.filter((m) => m.cmd === 'midi');
  assert.deepStrictEqual(chunks.map((m) => m.evs.length), [4000, 4000, 2001], 'the guessed program of channel 1 goes first');
  const all = midiOf(node);
  for (let i = 1; i < all.length; i++) assert.ok(all[i][0] >= all[i - 1][0], 'time order at ' + i);
});

test('the quality and the reverb setting reach the engine', async () => {
  reset();
  await O.render(fakeM(), { font, quality: 'light' });
  assert.deepStrictEqual(env.log.nodes[0].sent.find((m) => m.cmd === 'config'), { cmd: 'config', reverb: 0, chorus: 0, maxVoices: 48 });
  assert.strictEqual(env.log.nodes[0].options.processorOptions.maxVoices, 48);
  reset();
  await O.render(fakeM(), { font, reverb: false });
  assert.deepStrictEqual(env.log.nodes[0].sent.find((m) => m.cmd === 'config'), { cmd: 'config', reverb: 0, chorus: 0, maxVoices: 256 });
});

test('a muted layer is left out, its note ends too', async () => {
  reset();
  await O.render(fakeM(), { font, aud: [true, false] });
  const ev = midiOf(env.log.nodes[0]);
  assert.ok(ev.every((e) => e[2] !== 1 || e[1] === 0xC0), 'only the guessed program of channel 1 remains');
  assert.strictEqual(ev.filter((e) => e[1] === 0x90 || e[1] === 0x80).length, 2);
});

test('the rack: a channel can choose the synth and its own instrument; the file\'s program changes for it are dropped', async () => {
  reset();
  const rack = [{ engine: 'watw', prog: 40, bank: 1, lsb: 2 }, { engine: 'out', prog: -1, bank: 0, lsb: 0 }];
  const r = await O.render(fakeM(), { font, rack });
  assert.deepStrictEqual(env.log.modules, ['audio/sf-worklet.js', 'audio/synth-worklet.mjs']);
  assert.deepStrictEqual(r.engines, ['sf', 'watw']);
  const sf = named('watw-sf'), synth = named('watw-synth');
  assert.deepStrictEqual(midiOf(synth), [[0, 0xB0, 0, 0, 1], [0, 0xB0, 0, 32, 2], [0, 0xC0, 0, 40, 0], [0, 0x90, 0, 60, 100], [0.5, 0x80, 0, 60, 0]]);
  assert.deepStrictEqual(midiOf(sf), [[0, 0xC0, 1, 33, 0], [0.5, 0x90, 1, 40, 90], [1, 0x80, 1, 40, 0]], 'channel 1 asked for a hardware synth, which an export cannot use');
  assert.ok(sentTo(sf).includes('sysex') && sentTo(synth).includes('sysex'), 'every engine gets the sysex');
  assert.strictEqual(env.log.fetches, 1, 'the font is read once, for the SoundFont engine');
  assert.strictEqual(synth.sent.find((m) => m.cmd === 'config').reverb, 1);
});

test('an engine that the rack asks for but no channel plays is not loaded', async () => {
  reset();
  const rack = []; rack[5] = { engine: 'watw', prog: -1, bank: 0, lsb: 0 };
  await O.render(fakeM(), { font, rack });
  assert.deepStrictEqual(env.log.modules, ['audio/sf-worklet.js']);
});

test('the default engine: the synth first when asked, and it needs no font', async () => {
  reset();
  const r = await O.render(fakeM(), { font, engine: 'watw' });
  assert.deepStrictEqual(env.log.modules, ['audio/synth-worklet.mjs']);
  assert.deepStrictEqual(r.engines, ['watw']);
  assert.strictEqual(env.log.fetches, 0);
  assert.strictEqual(env.log.nodes[0].options.processorOptions.maxVoices, 256);
});

test('fallbacks: the synth takes over when the SoundFont engine fails, and the render says so', async () => {
  reset({ failModule: /sf-worklet/ });
  const r = await O.render(fakeM(), { font });
  assert.deepStrictEqual(r.engines, ['watw']);
  assert.deepStrictEqual(r.warnings, ['SoundFont: could not load audio/sf-worklet.js (refused) (using the WATW synth)']);
  reset({ badFont: true });
  const b = await O.render(fakeM(), { font });
  assert.deepStrictEqual(b.engines, ['watw']);
  assert.match(b.warnings[0], /SoundFont: bad font \(using the WATW synth\)/);
  assert.strictEqual(env.log.nodes[0].name, 'watw-sf');
  assert.strictEqual(env.log.nodes[0].cut, true, 'the engine that failed is not left in the graph');
});

test('fallbacks: an engine that only the rack wanted fails quietly, its channels use the default engine', async () => {
  reset({ failModule: /synth-worklet/ });
  const rack = [{ engine: 'watw', prog: -1, bank: 0, lsb: 0 }];
  const r = await O.render(fakeM(), { font, rack });
  assert.deepStrictEqual(r.engines, ['sf']);
  assert.match(r.warnings[0], /^WATW synth: could not load audio\/synth-worklet\.mjs \(refused\) \(its channels use the SoundFont\)$/);
  assert.ok(midiOf(env.log.nodes[0]).some((e) => e[2] === 0 && e[1] === 0x90), 'channel 0 is played by the SoundFont engine');
});

test('no engine at all: the error names both reasons', async () => {
  reset({ failModule: /./ });
  await assert.rejects(O.render(fakeM(), { font }), /SoundFont: could not load audio\/sf-worklet\.js.*WATW synth: could not load audio\/synth-worklet\.mjs/);
});

test('a worklet that never answers fails the render instead of hanging', async () => {
  reset({ noPong: true });
  const was = O.wait.ping;
  O.wait.ping = 40;
  try { await assert.rejects(O.render(fakeM(), { font }), /the SoundFont did not answer/); } finally { O.wait.ping = was; }
});

test('progress: stages in order, fractions rising to 1, the render paused only at the marks', async () => {
  reset();
  const M = fakeM(), stages = [], fr = [];
  M.info.dur = 30;
  await O.render(M, { font, onStage: (s) => stages.push(s), onProgress: (f) => fr.push(f) });
  assert.deepStrictEqual(stages, ['engines', 'events', 'render']);
  assert.strictEqual(env.log.ctxs[0].marks.length, 15, 'a mark about every two seconds of the 33');
  assert.strictEqual(fr[fr.length - 1], 1);
  for (let i = 1; i < fr.length; i++) assert.ok(fr[i] > fr[i - 1], 'rising');
  assert.ok(fr[0] > 0 && fr[0] < 0.1);
});

test('a callback that throws does not stop the render', async () => {
  reset();
  const M = fakeM();
  M.info.dur = 12;
  const r = await O.render(M, { font, onProgress: () => { throw new Error('ui'); }, onStage: () => { throw new Error('ui'); } });
  assert.ok(r.frames > 0);
});

test('cancel: the render stops at the next mark with an error that says so', async () => {
  reset();
  const M = fakeM();
  M.info.dur = 60;
  let asked = 0;
  await assert.rejects(O.render(M, { font, cancel: () => ++asked > 3 }), (e) => e.cancelled === true && /cancelled/.test(e.message));
  assert.strictEqual(asked, 4);
});

test('what the worklets report comes back as warnings', async () => {
  reset({ say: { type: 'error', message: 'boom' }, crash: true });
  const r = await O.render(fakeM(), { font });
  assert.deepStrictEqual(r.warnings, ['the SoundFont stopped during the render (processor error)', 'SoundFont: boom']);
});

test('a document that is too long is refused before anything is loaded', async () => {
  reset();
  const M = fakeM();
  M.info.dur = 31 * 60;
  await assert.rejects(O.render(M, { font }), /too long to render \(the limit is 30 minutes\)/);
  assert.strictEqual(env.log.ctxs.length, 0);
});

test('the default font source is fetched once per render and a missing file explains how to get it', async () => {
  reset();
  let n = 0;
  global.fetch = () => { n++; return Promise.resolve({ ok: false, status: 404, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }); };
  const r = await O.render(fakeM(), {});
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(r.engines, ['watw']);
  assert.match(r.warnings[0], /SoundFont: the SoundFont file soundfonts\/GeneralUser-GS\.sf2 is missing \(HTTP 404\); run: npm run fetch:soundfont \(using the WATW synth\)/);
  global.fetch = () => Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
  const ok = await O.render(fakeM(), {});
  assert.deepStrictEqual(ok.engines, ['sf']);
});

test('the player\'s own font source is used when there is one (a font the user loaded)', async () => {
  reset();
  let asked = 0;
  W.audio = { fontSource: () => { asked++; return Promise.resolve(new ArrayBuffer(8)); } };
  try {
    await O.render(fakeM(), {});
    assert.strictEqual(asked, 1);
    assert.strictEqual(env.log.nodes[0].sent[0].buffer.byteLength, 8);
  } finally { delete W.audio; }
});
