'use strict';
/* midi-io.js on fake Web MIDI ports: which devices are listened to, what reaches the app, what reaches the output, and what happens when devices come and go */
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./helpers.cjs');

const W = load('midi-io.js');
const M = W.midiio;

let access = null, asks = [];
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 4; i++) await tick(); };

// a port that behaves like Chromium's: opening and closing it fires statechange on the access
function port(type, id, name, mfr) {
  const p = { type, id, name, manufacturer: mfr || '', state: 'connected', connection: 'closed', onmidimessage: null, opens: 0, closes: 0, sent: [], failOpen: false };
  p.open = () => {
    p.opens++;
    if (p.failOpen) return Promise.reject(Object.assign(new Error('busy'), { name: 'InvalidAccessError' }));
    p.connection = 'open';
    changed(p);
    return Promise.resolve(p);
  };
  p.close = () => { p.closes++; p.connection = 'closed'; changed(p); return Promise.resolve(p); };
  p.send = (d, t) => { p.sent.push([Array.from(d), t]); };
  return p;
}
const changed = (p) => { Promise.resolve().then(() => { if (access && access.onstatechange) access.onstatechange({ port: p }); }); };
const keys = port.bind(null, 'input', 'in-keys', 'Keystation 49');
function plug(ins, outs, o) {
  asks = [];
  access = { inputs: new Map(ins.map((p) => [p.id, p])), outputs: new Map(outs.map((p) => [p.id, p])), sysexEnabled: !!(o && o.sysex), onstatechange: null };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, writable: true,
    value: { requestMIDIAccess: (opts) => { asks.push(opts); return o && o.fail ? o.fail(opts) : Promise.resolve(access); } }
  });
}
const fresh = () => { M.forget(); delete global.window.watw; };
const settings = (x) => Object.assign({ enabled: true, inAll: true, inputs: [], out: null, chMask: 65535 }, x);
const feed = (p, ...bytes) => p.onmidimessage({ data: Uint8Array.from(bytes) });
const heard = () => { const a = []; M.onMessage((...m) => a.push(m)); return a; };

test('without Web MIDI the state says so, and nothing throws', async () => {
  fresh();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: {} });
  M.apply(settings());
  await settle();
  assert.strictEqual(M.state, 'unsupported');
  assert.match(M.reason, /no Web MIDI/);
  assert.strictEqual(M.canSend(), false);
  assert.strictEqual(M.send([0x90, 60, 100]), false);
  assert.deepStrictEqual(M.inputs(), []);
  assert.strictEqual(M.supported, false);
});

test('nothing is asked for while MIDI is switched off; the first apply that enables it asks once', async () => {
  fresh();
  plug([keys()], []);
  M.apply(settings({ enabled: false }));
  await settle();
  assert.strictEqual(asks.length, 0);
  assert.strictEqual(M.state, 'idle');
  M.apply(settings());
  M.apply(settings({ kbdOct: 5 }));
  assert.strictEqual(M.state, 'asking');
  await settle();
  assert.strictEqual(asks.length, 1, 'a second apply while the request is pending does not ask again');
  assert.strictEqual(M.state, 'ready');
  assert.strictEqual(M.summary(), 'MIDI 1 input');
});

test('system exclusive: asked for by the desktop shell only, and playing works when it is refused', async () => {
  fresh();
  plug([], []);
  M.apply(settings());
  await settle();
  assert.deepStrictEqual(asks, [{ sysex: false }], 'a browser asks for no more than it needs');
  fresh();
  global.window.watw = { isElectron: true };
  plug([], [], { sysex: true });
  M.apply(settings());
  await settle();
  assert.deepStrictEqual(asks, [{ sysex: true }]);
  assert.strictEqual(M.sysex, true);
  fresh();
  global.window.watw = { isElectron: true };
  plug([], [], { fail: (o) => (o.sysex ? Promise.reject(Object.assign(new Error('no'), { name: 'SecurityError' })) : Promise.resolve(access)) });
  M.apply(settings());
  await settle();
  assert.deepStrictEqual(asks, [{ sysex: true }, { sysex: false }]);
  assert.strictEqual(M.state, 'ready');
  assert.strictEqual(M.sysex, false);
});

test('a refusal is reported, not asked again by later settings changes, and ENABLE asks again', async () => {
  fresh();
  plug([keys()], [], { fail: () => Promise.reject(Object.assign(new Error('blocked'), { name: 'SecurityError' })) });
  M.apply(settings());
  await settle();
  assert.strictEqual(M.state, 'denied');
  assert.match(M.reason, /refused/);
  M.apply(settings({ chMask: 3 }));
  await settle();
  assert.strictEqual(asks.length, 1);
  plug([keys()], []);
  await M.init({ retry: true });
  assert.strictEqual(M.state, 'ready');
  assert.strictEqual(asks.length, 1);
  fresh();
  plug([], [], { fail: () => Promise.reject(Object.assign(new Error('no driver'), { name: 'InvalidStateError' })) });
  M.apply(settings());
  await settle();
  assert.strictEqual(M.state, 'failed');
  assert.match(M.reason, /no driver/);
});

test('all inputs: every plugged-in input is listened to, each is opened once, and switching off lets go of all', async () => {
  fresh();
  const a = keys(), b = port('input', 'in-pads', 'Pads', 'Acme'), gone = port('input', 'in-old', 'Old', 'X');
  gone.state = 'disconnected';
  plug([a, b, gone], []);
  const released = [];
  M.onRelease(() => released.push(1));
  M.apply(settings());
  await settle();
  assert.ok(a.onmidimessage && b.onmidimessage, 'both are listened to');
  assert.strictEqual(gone.onmidimessage, null, 'an unplugged one is not');
  assert.deepStrictEqual([a.opens, b.opens, gone.opens], [1, 1, 0], 'the statechange that opening causes does not make it loop');
  M.apply(settings({ enabled: false }));
  await settle();
  assert.strictEqual(a.onmidimessage, null);
  assert.deepStrictEqual([a.closes, b.closes], [1, 1]);
  assert.strictEqual(released.length, 1);
  assert.strictEqual(M.summary(), 'MIDI off');
});

test('chosen inputs: only those are listened to; a device is recognised by its name when its id changed; an unplugged saved one stays listed', async () => {
  fresh();
  const a = keys(), b = port('input', 'in-pads', 'Pads', 'Acme');
  plug([a, b], []);
  M.apply(settings({ inAll: false, inputs: [{ id: 'old-id', name: 'Pads', mfr: 'Acme' }, { id: 'in-missing', name: 'Gone', mfr: 'Z' }] }));
  await settle();
  assert.strictEqual(a.onmidimessage, null);
  assert.ok(b.onmidimessage, 'found by name and maker');
  const rows = M.inputs();
  assert.deepStrictEqual(rows.map((r) => [r.name, r.connected, r.active, r.saved]), [
    ['Gone', false, false, true], ['Keystation 49', true, false, false], ['Pads', true, true, true]
  ]);
  assert.deepStrictEqual(M.ref(rows[2]), { id: 'in-pads', name: 'Pads', mfr: 'Acme' });
});

test('matches: a saved device is the row with its id, or with its name and maker when the id changed', async () => {
  fresh();
  const k = keys(), p = port('input', 'in-pads', 'Pads', 'Acme');
  plug([k, p], []);
  M.apply(settings({}));
  await settle();
  const [rk, rp] = M.inputs();
  assert.ok(M.matches(M.ref(rk), rk) && M.matches(M.ref(rp), rp), 'a row matches its own reference');
  assert.ok(M.matches({ id: 'old-id', name: 'Pads', mfr: 'Acme' }, rp), 'same name and maker, new id');
  assert.ok(M.matches({ id: 'in-pads', name: 'renamed', mfr: 'Other' }, rp), 'same id');
  assert.ok(!M.matches({ id: 'old-id', name: 'Pads', mfr: 'Other' }, rp), 'same name, other maker');
  assert.ok(!M.matches({ id: 'old-id', name: 'Pads 2', mfr: 'Acme' }, rp), 'other name');
  assert.ok(!M.matches({ id: 'old-id', name: '', mfr: '' }, { id: 'x', name: '', mfr: '' }), 'an empty name never matches by name');
  assert.ok(!M.matches(null, rp) && !M.matches(undefined, rp) && !M.matches(M.ref(rp), null));
  assert.ok(!M.matches(M.ref(rk), rp), 'two different devices');
});

test('messages: what reaches the app, in the form that S.input expects', async () => {
  fresh();
  const a = keys();
  plug([a], []);
  const got = heard();
  M.apply(settings());
  await settle();
  feed(a, 0x92, 60, 100);              // note on, channel 3
  feed(a, 0x92, 60, 0);                // note on with velocity 0 = note off
  feed(a, 0x82, 62, 40);
  feed(a, 0xB0, 64, 127);              // sustain pedal
  feed(a, 0xC1, 5);                    // program change
  feed(a, 0xD0, 33);                   // channel pressure
  feed(a, 0xA0, 60, 20);               // key pressure
  feed(a, 0xE0, 0x00, 0x40);          // pitch bend, centre
  feed(a, 0xE3, 0x7F, 0x7F);          // pitch bend, top
  feed(a, 0xF8);                       // clock
  feed(a, 0xFE);                       // active sensing
  feed(a, 0xF0, 0x7E, 0x7F, 9, 1, 0xF7);
  feed(a, 0x90, 60);                   // truncated
  feed(a, 0x40, 1, 2);                 // data bytes without a status
  assert.deepStrictEqual(got, [
    [0x90, 2, 60, 100], [0x80, 2, 60, 0], [0x80, 2, 62, 40], [0xB0, 0, 64, 127], [0xC0, 1, 5, 0], [0xD0, 0, 33, 0], [0xA0, 0, 60, 20],
    [0xE0, 0, 8192, 0], [0xE0, 3, 16383, 0]
  ]);
  assert.strictEqual(M.count, 9);
});

test('the channel filter: only the ticked channels get through', async () => {
  fresh();
  const a = keys();
  plug([a], []);
  const got = heard();
  M.apply(settings({ chMask: (1 << 1) | (1 << 9) }));
  await settle();
  [0, 1, 2, 9, 15].forEach((c) => feed(a, 0x90 | c, 60, 90));
  assert.deepStrictEqual(got.map((m) => m[1]), [1, 9]);
  M.apply(settings({ chMask: 0 }));
  feed(a, 0x90, 60, 90);
  assert.strictEqual(got.length, 2, 'no channel at all');
});

test('the monitor text and the activity listeners', async () => {
  fresh();
  const a = keys();
  plug([a], []);
  const seen = [];
  const off = M.onActivity((x) => seen.push(x.text + ' | ' + x.dev));
  M.apply(settings());
  await settle();
  feed(a, 0x90, 60, 96); feed(a, 0x80, 61, 0); feed(a, 0xB1, 7, 100); feed(a, 0xC2, 40); feed(a, 0xE0, 0x00, 0x30); feed(a, 0xE0, 0x00, 0x50); feed(a, 0xD0, 9); feed(a, 0xA0, 72, 5);
  assert.deepStrictEqual(seen, [
    'ch 1  NOTE ON  C4 (60)  vel 96 | Keystation 49', 'ch 1  NOTE OFF C#4 (61) | Keystation 49', 'ch 2  CONTROL 7 = 100 | Keystation 49',
    'ch 3  PROGRAM 40 | Keystation 49', 'ch 1  BEND -2048 | Keystation 49', 'ch 1  BEND +2048 | Keystation 49', 'ch 1  PRESSURE 9 | Keystation 49',
    'ch 1  KEY PRESSURE C5 (72)  5 | Keystation 49'
  ]);
  assert.strictEqual(M.last.text, 'ch 1  KEY PRESSURE C5 (72)  5');
  off();
  feed(a, 0x90, 61, 96);
  assert.strictEqual(seen.length, 8, 'unsubscribed');
});

test('a listener that throws does not stop the others or the playing', async () => {
  fresh();
  const a = keys();
  plug([a], []);
  M.onMessage(() => { throw new Error('ui'); });
  const got = heard();
  M.apply(settings());
  await settle();
  feed(a, 0x90, 60, 90);
  assert.strictEqual(got.length, 1);
});

test('hot-plug: an unplugged keyboard is released and dropped, and listened to again when it returns', async () => {
  fresh();
  const a = keys();
  plug([a], []);
  const got = heard(), released = [];
  M.onRelease(() => released.push(1));
  M.apply(settings());
  await settle();
  a.state = 'disconnected';
  access.onstatechange({ port: a });
  await settle();
  assert.strictEqual(a.onmidimessage, null);
  assert.strictEqual(released.length, 1);
  assert.deepStrictEqual(M.inputs().map((r) => [r.connected, r.active]), [[false, false]]);
  const back = keys();                                    // a new port object with the same id, as a re-plug gives
  access.inputs.set(back.id, back);
  access.onstatechange({ port: back });
  await settle();
  assert.ok(back.onmidimessage);
  feed(back, 0x90, 64, 80);
  assert.deepStrictEqual(got, [[0x90, 0, 64, 80]]);
  const bystander = keys();
  access.onstatechange({ port: bystander });
  await settle();
  assert.strictEqual(back.opens, 1, 'state changes elsewhere do not reopen a port');
});

test('a port that cannot be opened is listed with the reason', async () => {
  fresh();
  const a = keys();
  a.failOpen = true;
  plug([a], []);
  M.apply(settings());
  await settle();
  assert.match(M.inputs()[0].error, /could not be opened \(busy\)/);
  a.failOpen = false;
  M.apply(settings({ enabled: false }));
  M.apply(settings());
  await settle();
  assert.strictEqual(M.inputs()[0].error, '');
});

test('the output: chosen by id or by name, sends with its time, and reports when it goes', async () => {
  fresh();
  const o1 = port('output', 'out-gs', 'Microsoft GS Wavetable Synth', 'Microsoft'), o2 = port('output', 'out-usb', 'USB Synth', 'Acme');
  plug([], [o1, o2]);
  M.apply(settings({ out: { id: 'stale', name: 'USB Synth', mfr: 'Acme' } }));
  await settle();
  assert.strictEqual(M.canSend(), true);
  assert.deepStrictEqual(M.outputs().map((r) => [r.name, r.active]), [['Microsoft GS Wavetable Synth', false], ['USB Synth', true]]);
  assert.strictEqual(M.summary(), 'MIDI 0 inputs, out: USB Synth');
  assert.strictEqual(M.send([0x93, 60, 100], 1234.5), true);
  assert.strictEqual(M.send([0xB0, 123, 0], 0), true);
  assert.strictEqual(M.send(Uint8Array.from([0xC0, 7])), true);
  assert.deepStrictEqual(o2.sent, [[[0x93, 60, 100], 1234.5], [[0xB0, 123, 0], undefined], [[0xC0, 7], undefined]]);
  assert.strictEqual(o2.opens, 1);
  assert.deepStrictEqual(o1.sent, []);
  M.apply(settings({ out: { id: 'out-gs', name: 'x', mfr: 'x' } }));
  await settle();
  M.send([0x90, 1, 1]);
  assert.strictEqual(o1.sent.length, 1, 'the choice moved to the other device');
  o1.state = 'disconnected';
  assert.strictEqual(M.canSend(), false);
  assert.strictEqual(M.send([0x90, 1, 1]), false);
  M.apply(settings({ out: null }));
  assert.strictEqual(M.canSend(), false);
});

test('sending is guarded: system exclusive needs the permission, and rubbish is refused', async () => {
  fresh();
  const o = port('output', 'o', 'Synth', 'A');
  plug([], [o]);
  M.apply(settings({ out: { id: 'o', name: 'Synth', mfr: 'A' } }));
  await settle();
  const gm = [0xF0, 0x7E, 0x7F, 9, 1, 0xF7];
  assert.strictEqual(M.send(gm), false, 'no system exclusive permission');
  assert.strictEqual(M.send([]), false);
  assert.strictEqual(M.send(null), false);
  assert.strictEqual(M.send(new Uint8Array((1 << 20) + 1)), false);
  assert.strictEqual(o.sent.length, 0);
  fresh();
  plug([], [o], { sysex: true });
  o.sent.length = 0;
  M.apply(settings({ out: { id: 'o', name: 'Synth', mfr: 'A' } }));
  await settle();
  assert.strictEqual(M.send(gm), true);
  assert.deepStrictEqual(o.sent[0][0], gm);
  o.send = () => { throw new Error('port closed'); };
  assert.strictEqual(M.send([0x90, 1, 1]), false, 'a throwing port is a refusal, not a crash');
});

test('a change listener hears about the state and the devices, and can leave', async () => {
  fresh();
  const a = keys();
  plug([a], []);
  const kinds = [];
  const off = M.onChange((e) => kinds.push(e.kind));
  M.apply(settings());
  await settle();
  assert.ok(kinds.includes('state') && kinds.includes('devices'));
  off();
  const n = kinds.length;
  M.refresh();
  assert.strictEqual(kinds.length, n);
});
