'use strict';
/* The protocol between the main window and the windows that show some panels on their own (src/renderer/js/sync.js),
   run in Node with a stand-in for BroadcastChannel and a clock that the test moves by hand. */
const test = require('node:test');
const assert = require('node:assert');
const { load, samples } = require('./helpers.cjs');

global.performance = global.performance || require('node:perf_hooks').performance;
const W = load('raster.js', 'font.js', 'gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js', 'model.js',
  'panels1.js', 'panels2.js', 'panels3.js', 'silent.js', 'state.js', 'sync.js');
const T = W.sync.TIMES;

const ON = function (t, c, p, v) { return { t: t, s: 0x90, c: c, a: p, b: v }; };
const OFF = function (t, c, p) { return { t: t, s: 0x80, c: c, a: p, b: 0 }; };
const PC = function (t, c, p) { return { t: t, s: 0xC0, c: c, a: p, b: 0 }; };

// two layers and about half a minute at 120 bpm, so there is something to seek in and to mute
function song(extra) {
  const lead = [PC(0, 0, 0), ON(0, 0, 60, 90), OFF(480, 0, 60), ON(480, 0, 64, 90), OFF(960, 0, 64)];
  const bass = [PC(0, 1, 33), ON(0, 1, 36, 90), OFF(480 * 60, 1, 36)];
  if (extra) { lead.push(ON(480 * 60, 0, 67, 90), OFF(480 * 61, 0, 67)); }
  return W.midi.write({ format: 1, ppq: 480, tracks: [{ name: 'lead', events: lead, endTick: 0 }, { name: 'bass', events: bass, endTick: 0 }] });
}

// BroadcastChannel stand-in: a message is cloned and handed to every other port, in order, when pump() runs
function hub() {
  const ports = [], queue = [];
  return {
    port: function () {
      const p = {
        onmessage: null, closed: false,
        postMessage: function (m) { if (p.closed) throw new Error('closed'); queue.push([p, structuredClone(m)]); },
        close: function () { p.closed = true; }
      };
      ports.push(p);
      return p;
    },
    pump: function () {
      let n = 0;
      while (queue.length) {
        const q = queue.shift();
        ports.forEach(function (p) { if (p !== q[0] && !p.closed && p.onmessage) p.onmessage({ data: q[1] }); });
        if (++n > 20000) throw new Error('the messages never stop');
      }
      return n;
    }
  };
}

// a sound engine whose clock is the test's clock
function fakeAudio(clock) {
  const A = Object.create(W.silent);
  let base = 0, t0 = 0, run = false;
  A.now = function () { return run ? base + (clock.t - t0) / 1000 : base; };
  A.play = function (p) { base = p; t0 = clock.t; run = true; };
  A.pause = function () { base = A.now(); run = false; };
  A.stop = function () { base = 0; run = false; };
  A.seek = function (p) { base = p; t0 = clock.t; };
  return A;
}

const docBytes = function (S) { return S.doc.bytes && !S.doc.dirty ? new Uint8Array(S.doc.bytes) : W.midi.write(S.doc.song); };

function rig(bytes, name) {
  const r = { clock: { t: 5000 }, hub: hub(), sats: [], log: [] };
  r.S = W.makeState();
  r.S.A = fakeAudio(r.clock);
  r.S.setDoc(W.doc.fromBytes(bytes || song(), name || 'demo.mid'));
  r.stale = false;
  r.changes = [];
  r.host = new W.sync.Host(r.S, { channel: r.hub.port(), now: function () { return r.clock.t; }, doc: docBytes, stale: function () { return r.stale; },
    onSats: function (list) { r.changes.push(list.length); } });
  const spy = r.hub.port();
  spy.onmessage = function (ev) { r.log.push(ev.data); };
  r.pump = function () { r.hub.pump(); };
  r.satellite = function (o) {
    o = o || {};
    const s = { S: W.makeState(), events: { doc: [], close: 0, status: [], dock: 0, error: [] } };
    s.remote = new W.sync.Remote(s.S, {
      channel: r.hub.port(), now: function () { return r.clock.t; }, hid: o.hid === undefined ? r.host.hid : o.hid, panels: o.panels || ['roll'], snap: !!o.snap,
      onDoc: function (fresh) { s.events.doc.push(fresh); }, onClose: function () { s.events.close++; }, onStatus: function (st) { s.events.status.push(st); },
      onDock: function () { s.events.dock++; }, onError: function (m) { s.events.error.push(m); }
    });
    r.sats.push(s);
    r.pump();
    return s;
  };
  // time passes in steps of the 40 ms timer of the real windows
  r.advance = function (ms) {
    const n = Math.max(1, Math.round(ms / 40));
    for (let i = 0; i < n; i++) {
      r.clock.t += ms / n;
      r.host.step();
      r.sats.forEach(function (s) { s.remote.step(); });
      r.pump();
    }
  };
  return r;
}

test('a satellite is given the document and the state of the main window', function () {
  const r = rig();
  const a = r.satellite({ panels: ['roll', 'tracker'] });
  assert.strictEqual(r.host.count(), 1);
  assert.deepStrictEqual(r.host.list()[0].panels, ['roll', 'tracker']);
  assert.deepStrictEqual(r.changes, [1], 'the window list is announced once');
  assert.ok(a.S.M, 'it has a model');
  assert.strictEqual(a.S.M.total, r.S.M.total);
  assert.strictEqual(a.S.M.layers.length, 2);
  assert.strictEqual(a.S.title, r.S.title);
  assert.strictEqual(a.S.kind, 'file');
  assert.deepStrictEqual(a.events.doc, [true], 'the first document is a new one');
  assert.strictEqual(a.events.status[a.events.status.length - 1], 'ok');
  assert.strictEqual(a.S.A.status(), 'in another window');
});

test('every album sample and every kind of document survives the trip', function () {
  samples().forEach(function (smp) {
    const r = rig(smp.bytes, smp.name);
    const a = r.satellite();
    assert.ok(a.S.M, smp.name);
    assert.strictEqual(a.S.M.layers.length, r.S.M.layers.length, smp.name + ': layers');
    assert.ok(Math.abs(a.S.M.total - r.S.M.total) < 1e-6, smp.name + ': length');
    assert.strictEqual(a.S.title, r.S.title, smp.name + ': title');
  });
  // a project made from scratch keeps its title, its kind and the bars that were added past the last note
  const r = rig();
  const fresh = W.doc.fromSong(W.midi.parse(song()), { title: 'Fresh', kind: 'new', minEnd: 16 * 4 * 480, fileName: 'Fresh.mid' });
  r.S.setDoc(fresh);
  r.host.docOpened();
  const a = r.satellite();
  assert.strictEqual(a.S.title, 'Fresh');
  assert.strictEqual(a.S.kind, 'new');
  assert.strictEqual(a.S.doc.minEnd, 16 * 4 * 480);
  assert.ok(Math.abs(a.S.M.total - r.S.M.total) < 1e-6, 'the empty bars at the end count');
});

test('play, pause, seek, mute, solo, volume and loop are commands that the host carries out and reports back', function () {
  const r = rig();
  const a = r.satellite();
  a.S.play();
  r.pump();
  assert.strictEqual(r.S.playing, true, 'the host plays');
  r.advance(400);
  assert.strictEqual(a.S.playing, true, 'and says so');
  a.S.tick();
  assert.ok(Math.abs(a.S.pos - r.S.A.now()) < 0.12, 'the clock of the satellite follows: ' + a.S.pos + ' / ' + r.S.A.now());
  r.advance(2000);
  a.S.tick();
  assert.ok(Math.abs(a.S.pos - r.S.A.now()) < 0.12, 'and keeps following');
  assert.ok(a.S.pos > 2.2, 'it moved: ' + a.S.pos);

  a.S.seek(20);
  r.pump();
  assert.ok(Math.abs(r.S.A.now() - 20) < 0.01, 'seek reaches the engine of the host');
  assert.ok(Math.abs(a.S.pos - 20) < 0.01, 'and the satellite did not jump back');

  a.S.pause();
  r.advance(T.hold + 200);
  assert.strictEqual(r.S.playing, false);
  assert.strictEqual(a.S.playing, false);
  assert.ok(Math.abs(a.S.pos - r.S.pos) < 1e-6, 'it shows where the host stopped: ' + a.S.pos + ' / ' + r.S.pos);
  const still = a.S.pos;
  r.advance(1000);
  assert.strictEqual(a.S.pos, still, 'paused is paused');

  a.S.toggleMute(1);
  r.pump();
  assert.deepStrictEqual(r.S.mute, [false, true]);
  a.S.toggleSolo(0);
  r.pump();
  assert.deepStrictEqual(r.S.solo, [true, false]);
  r.advance(200);
  assert.deepStrictEqual(a.S.mute, [false, true]);
  assert.deepStrictEqual(a.S.solo, [true, false]);
  a.S.toggleSolo(0);
  a.S.toggleMute(1);
  r.pump();
  assert.deepStrictEqual(r.S.mute.concat(r.S.solo), [false, false, false, false], 'and back');

  a.S.setVol(0.35);
  a.S.setLoop(true);
  r.pump();
  assert.strictEqual(r.S.vol, 0.35);
  assert.strictEqual(r.S.loop, true);
  r.advance(200);
  assert.strictEqual(a.S.vol, 0.35);
  assert.strictEqual(a.S.loop, true);

  a.S.play();
  r.pump();
  a.S.stop();
  r.advance(200);
  assert.strictEqual(r.S.playing, false);
  assert.strictEqual(r.S.pos, 0);
  assert.strictEqual(a.S.pos, 0);
});

test('what happens in the main window shows up in the satellites', function () {
  const r = rig();
  const a = r.satellite(), b = r.satellite({ panels: ['piano'] });
  r.S.toggleSolo(1);
  r.S.toggleMute(0);
  r.S.live[64] = 99;
  r.S.audioInfo = 'sound engine ready';
  r.S.seek(12.5);
  r.advance(200);
  [a, b].forEach(function (s) {
    assert.deepStrictEqual(s.S.solo, [false, true]);
    assert.deepStrictEqual(s.S.mute, [true, false]);
    assert.strictEqual(s.S.live[64], 99);
    assert.strictEqual(s.S.live[65], 0);
    assert.strictEqual(s.S.audioInfo, 'sound engine ready');
    assert.ok(Math.abs(s.S.pos - 12.5) < 1e-6);
  });
  r.S.live[64] = 0;
  r.advance(200);
  assert.strictEqual(a.S.live[64], 0, 'a key that was released is released here too');
  assert.strictEqual(a.S.pencil, false, 'a satellite never edits');
});

test('a seek of the satellite is not undone by a state that was sent before the host heard of it', function () {
  const r = rig();
  const a = r.satellite();
  r.S.seek(10);
  r.advance(120);
  r.host.force = true;
  r.host.step();                // the old position is on its way ...
  a.S.seek(25);                 // ... when the user clicks the seek bar
  r.pump();
  assert.ok(Math.abs(a.S.pos - 25) < 0.01, 'the click holds: ' + a.S.pos);
  r.advance(200);
  assert.ok(Math.abs(r.S.pos - 25) < 0.01);
  assert.ok(Math.abs(a.S.pos - 25) < 0.01);
});

test('commands are checked, and only satellites that joined are obeyed', function () {
  const r = rig();
  const x = r.hub.port();
  const say = function (m) { if (m && typeof m === 'object' && m.ver === undefined) m.ver = 1; x.postMessage(m); r.pump(); };
  const hid = r.host.hid, sid = 'rawsid01';
  const cmd = function (c, v, who) { say({ t: 'cmd', hid: hid, sid: who || sid, c: c, v: v }); };

  cmd('seek', 20, 'stranger1');
  assert.strictEqual(r.S.pos, 0, 'a window that never joined is not obeyed');
  say({ t: 'join', hid: hid, sid: sid, panels: ['roll'], snap: false });
  assert.strictEqual(r.host.count(), 1);
  cmd('seek', 20);
  assert.strictEqual(r.S.pos, 20);

  [NaN, Infinity, -Infinity, '5', null, undefined, {}, [3], true].forEach(function (bad) {
    cmd('seek', bad);
    assert.strictEqual(r.S.pos, 20, 'seek ' + String(bad));
  });
  cmd('seek', -50);
  assert.strictEqual(r.S.pos, 0, 'before the start is the start');
  cmd('seek', 1e9);
  assert.ok(r.S.pos < r.S.M.total && r.S.pos > r.S.M.total - 0.1, 'past the end is the end');

  [{ li: 99, on: true }, { li: -1, on: true }, { li: 1.5, on: true }, { li: '0', on: true }, { li: 0, on: 'yes' }, { li: 0 }, 5, null, 'mute'].forEach(function (bad) {
    cmd('mute', bad);
    cmd('solo', bad);
  });
  assert.deepStrictEqual(r.S.mute.concat(r.S.solo), [false, false, false, false]);
  cmd('mute', { li: 0, on: true });
  cmd('mute', { li: 0, on: true });
  assert.deepStrictEqual(r.S.mute, [true, false], 'asking twice for the same state does not flip it back');
  cmd('mute', { li: 0, on: false });
  assert.deepStrictEqual(r.S.mute, [false, false]);

  cmd('vol', 7);
  assert.strictEqual(r.S.vol, 1);
  cmd('vol', -3);
  assert.strictEqual(r.S.vol, 0);
  cmd('vol', 'loud');
  assert.strictEqual(r.S.vol, 0);
  cmd('loop', true);
  assert.strictEqual(r.S.loop, true);
  cmd('loop', 'yes');
  cmd('loop', 1);
  assert.strictEqual(r.S.loop, true, 'only a true or false is taken');
  cmd('loop', false);
  assert.strictEqual(r.S.loop, false);

  cmd('exec', 'alert(1)');
  cmd('__proto__', {});
  cmd(5, 5);
  assert.strictEqual(r.S.playing, false);

  say({ t: 'cmd', hid: 'someotherhost', sid: sid, c: 'seek', v: 5 });
  say({ ver: 2, t: 'cmd', hid: hid, sid: sid, c: 'seek', v: 5 });
  say({ t: 'cmd', hid: hid, sid: 'a/../b', c: 'seek', v: 5 });
  say({ t: 'cmd', hid: hid, sid: sid, c: 'play' });
  assert.strictEqual(r.S.playing, true, 'a good one still works');
  assert.notStrictEqual(r.S.pos, 5);
  assert.doesNotThrow(function () { say(null); say('hello'); say(7); say({}); say({ ver: 1 }); say({ ver: 1, t: 5 }); });
});

test('a satellite that was silent is forgotten, one that says goodbye at once, and one that was forgotten comes back', function () {
  const r = rig();
  const a = r.satellite(), b = r.satellite({ panels: ['scope'] });
  assert.strictEqual(r.host.count(), 2);
  b.remote.leave();
  r.pump();
  assert.strictEqual(r.host.count(), 1, 'bye');
  assert.deepStrictEqual(r.changes, [1, 2, 1]);

  a.S.toggleMute(1);
  r.pump();
  r.clock.t += T.satLive + 100;             // the window was frozen for a while
  r.host.step();
  assert.strictEqual(r.host.count(), 0, 'silent for too long');
  assert.deepStrictEqual(r.changes, [1, 2, 1, 0]);
  r.advance(T.join + 100);                  // and wakes up
  assert.strictEqual(r.host.count(), 1);
  assert.deepStrictEqual(a.S.mute, [false, true], 'its own state survived');
  assert.deepStrictEqual(a.events.doc, [true, false], 'the document was sent again, this time as an update');
});

test('an edited document reaches the satellites as an update that keeps position and mute', function () {
  const r = rig();
  const a = r.satellite();
  a.S.toggleMute(0);
  a.S.seek(9);
  r.advance(200);
  const song0 = r.S.doc.song;
  const bass = song0.tracks[1].events;
  bass.push(ON(480 * 60, 1, 40, 80), OFF(480 * 70, 1, 40));
  r.S.doc.dirty = true;
  W.doc.reanalyse(r.S.doc);
  r.S.setDoc(r.S.doc, true);
  const before = a.S.M.total;
  r.host.docEdited();
  r.advance(100);
  assert.strictEqual(a.S.M.total, before, 'a burst of edits is sent once the burst is over');
  r.advance(T.docDelay);
  assert.ok(a.S.M.total > before, 'then it is there: ' + a.S.M.total + ' > ' + before);
  assert.ok(Math.abs(a.S.M.total - r.S.M.total) < 1e-6);
  assert.deepStrictEqual(a.events.doc, [true, false]);
  assert.deepStrictEqual(a.S.mute, [true, false]);
  assert.ok(Math.abs(a.S.pos - 9) < 1e-6);
});

test('opening another file replaces the document and starts at the beginning; closing it empties the satellites', function () {
  const r = rig();
  const a = r.satellite();
  a.S.seek(15);
  a.S.toggleSolo(1);
  r.advance(200);
  r.S.setDoc(W.doc.fromBytes(song(true), 'other.mid'));
  r.host.docOpened();
  r.pump();
  assert.strictEqual(a.S.title, 'other');
  assert.deepStrictEqual(a.events.doc, [true, true]);
  assert.strictEqual(a.S.pos, 0);
  assert.deepStrictEqual(a.S.solo, [false, false]);

  r.S.closeDoc();
  r.host.docClosed();
  r.pump();
  assert.strictEqual(a.S.M, null);
  assert.strictEqual(a.events.close, 1);
  r.advance(1200);
  assert.strictEqual(a.S.M, null, 'the keep-alive ticks do not bring it back');
  assert.doesNotThrow(function () { a.S.play(); a.S.seek(3); a.S.toggleMute(0); a.S.tick(); });
  assert.strictEqual(r.S.playing, false);

  r.S.setDoc(W.doc.fromBytes(song(), 'again.mid'));
  r.host.docOpened();
  r.pump();
  assert.strictEqual(a.S.title, 'again');
});

test('analyser data is sent only to satellites that asked for it and arrives in the same shape', function () {
  const r = rig();
  r.S.A.snapshot = function (S, out) { out.spec.fill(-42); out.wl.fill(0.25); out.wr.fill(-0.25); out.sr = 44100; out.ok = true; out.fake = false; };
  const quiet = r.satellite({ panels: ['roll'], snap: false });
  r.S.play();
  r.advance(400);
  assert.strictEqual(r.log.filter(function (m) { return m.t === 'snap'; }).length, 0, 'nobody asked');

  const loud = r.satellite({ panels: ['spectrum', 'gonio'], snap: true });
  r.advance(400);
  const snaps = r.log.filter(function (m) { return m.t === 'snap'; });
  assert.ok(snaps.length >= 6 && snaps.length <= 14, 'about 25 per second: ' + snaps.length);
  loud.S.A.snapshot(loud.S, loud.S.snap);
  assert.strictEqual(loud.S.snap.spec[100], -42);
  assert.strictEqual(loud.S.snap.wl[7], 0.25);
  assert.strictEqual(loud.S.snap.wr[7], -0.25);
  assert.strictEqual(loud.S.snap.sr, 44100);
  assert.strictEqual(loud.S.snap.fake, false);
  assert.strictEqual(loud.S.snap.spec.length, 2048);

  r.S.pause();
  r.advance(T.snapTail + 600);
  const n = r.log.length;
  r.advance(1000);
  assert.strictEqual(r.log.slice(n).filter(function (m) { return m.t === 'snap'; }).length, 0, 'a paused song makes no traffic of this kind');

  // before the host has sent any, a satellite derives the picture from the notes, like a main window without sound
  const late = r.satellite({ panels: ['scope'], snap: true });
  late.S.A.snapshot(late.S, late.S.snap);
  assert.strictEqual(late.S.snap.fake, true);
  assert.strictEqual(late.S.snap.spec.length, 2048);
});

test('malformed data is refused without harm', function () {
  const r = rig();
  const a = r.satellite();
  const x = r.hub.port();
  const doc = function (o) { x.postMessage(Object.assign({ ver: 1, t: 'doc', hid: r.host.hid, to: a.remote.sid, rev: 9, fresh: true, name: 'x.mid', title: 'x', kind: 'file', minEnd: 0 }, o)); r.pump(); };
  const total = a.S.M.total;
  doc({ bytes: 5 });
  doc({ bytes: new Uint8Array(3) });
  doc({ bytes: new Uint8Array(64) });
  doc({ bytes: 'MThd' });
  doc({ bytes: null });
  assert.strictEqual(a.events.error.length, 5);
  assert.strictEqual(a.S.M.total, total, 'the old document stays');
  assert.ok(a.events.error[0].indexOf('main window') >= 0);

  [{ t: 'tick', rev: 0, has: true, pos: 'x', playing: 1, loop: 1, vol: 'x', mute: 'a', solo: [1], live: [300, 5, -1, 4, 64], ai: 7, li: {} },
    { t: 'snap', spec: new Float32Array(3), wl: new Float32Array(3), wr: new Float32Array(3) },
    { t: 'snap', spec: [1, 2], wl: 1, wr: 2 }, { t: 'dock', to: 'someoneelse' }, { t: 'hello', has: 'maybe' }
  ].forEach(function (m) {
    x.postMessage(Object.assign({ ver: 1, hid: r.host.hid, rev: a.remote.rev }, m));
    assert.doesNotThrow(function () { r.pump(); }, m.t);
  });
  assert.strictEqual(a.events.dock, 0, 'a dock that was meant for another window is not obeyed');
  assert.ok(a.S.pos >= 0 && a.S.pos <= a.S.M.total);
  assert.ok(a.S.vol >= 0 && a.S.vol <= 1);
  assert.ok(a.S.live.every(function (v) { return v === 0; }), 'keys out of range are ignored');
});

test('a window that is told to dock says so; a window that leaves is not heard any more', function () {
  const r = rig();
  const a = r.satellite();
  r.host.dock(a.remote.sid);
  r.pump();
  assert.strictEqual(a.events.dock, 1);
  a.remote.leave();
  r.pump();
  assert.strictEqual(r.host.count(), 0);
  const was = r.S.pos;
  a.S.seek(7);
  a.S.play();
  r.pump();
  r.advance(T.join * 2);
  assert.strictEqual(r.S.pos, was, 'after leaving it sends nothing');
  assert.strictEqual(r.host.count(), 0, 'and does not come back');
});

test('satellites of different main windows do not mix', function () {
  const one = rig(song(), 'one.mid');
  const S2 = W.makeState();
  S2.A = fakeAudio(one.clock);
  S2.setDoc(W.doc.fromBytes(song(true), 'two.mid'));
  const host2 = new W.sync.Host(S2, { channel: one.hub.port(), now: function () { return one.clock.t; }, doc: docBytes });
  assert.notStrictEqual(host2.hid, one.host.hid);
  const a = one.satellite();
  const b = one.satellite({ hid: host2.hid });
  one.pump();
  assert.strictEqual(a.S.title, 'one');
  assert.strictEqual(b.S.title, 'two');
  assert.strictEqual(one.host.count(), 1);
  assert.strictEqual(host2.count(), 1);
  a.S.seek(11);
  one.advance(100);
  assert.ok(Math.abs(one.S.pos - 11) < 1e-6);
  assert.strictEqual(S2.pos, 0, 'the other main window did not move');
  b.S.toggleMute(0);
  one.advance(100);
  assert.deepStrictEqual(S2.mute, [true, false]);
  assert.deepStrictEqual(one.S.mute, [false, false]);
});

test('a satellite finds the main window again after it was reloaded, with a new identity', function () {
  const r = rig(song(), 'first.mid');
  const a = r.satellite();
  const old = r.host.hid;
  r.host.ch.close();                         // the page is gone without a word
  r.advance(T.hostLost - 500);
  assert.strictEqual(a.remote.status, 'ok', 'a short silence is not yet a loss');
  r.advance(1000);
  assert.strictEqual(a.remote.status, 'lost');

  const S2 = W.makeState();
  S2.A = fakeAudio(r.clock);
  S2.setDoc(W.doc.fromBytes(song(true), 'second.mid'));
  const host2 = new W.sync.Host(S2, { channel: r.hub.port(), now: function () { return r.clock.t; }, doc: docBytes });
  r.pump();
  assert.strictEqual(a.remote.hid, host2.hid, 'the new main window announced itself to a window that was looking');
  r.sats.forEach(function (s) { s.remote.step(); });
  r.pump();
  assert.notStrictEqual(a.remote.hid, old);
  assert.strictEqual(host2.count(), 1);
  assert.strictEqual(a.remote.status, 'ok');
  assert.strictEqual(a.S.title, 'second');
  a.S.toggleMute(1);
  r.pump();
  assert.deepStrictEqual(S2.mute, [false, true]);
});

test('a satellite that loses the main window while playing stops its clock where it is', function () {
  const r = rig();
  const a = r.satellite();
  r.S.play();
  r.advance(1000);
  assert.strictEqual(a.S.playing, true);
  r.host.ch.close();
  r.advance(T.hostLost + 1500);
  assert.strictEqual(a.remote.status, 'lost');
  assert.strictEqual(a.S.playing, false, 'it does not play on for ever');
  const at = a.remote.backend.now();
  assert.ok(at > 0.5, 'it stopped after the start: ' + at);
  r.advance(3000);
  assert.strictEqual(a.remote.backend.now(), at);
  assert.strictEqual(a.S.pos, at);
});

test('satellites do not mistake each other for the main window', function () {
  const r = rig();
  const a = r.satellite();
  const b = r.satellite({ panels: ['scope'] });
  r.host.ch.close();                         // the main window is gone; the two windows go on saying that they are there
  r.advance(T.hostLost + 1500);
  assert.strictEqual(a.remote.status, 'lost', 'the heartbeat of the other window is not the main window');
  assert.strictEqual(b.remote.status, 'lost');
});

test('a window that closes does not make the others think that the main window left', function () {
  const r = rig();
  const a = r.satellite();
  const b = r.satellite({ panels: ['scope'] });
  r.S.play();
  r.advance(500);
  assert.strictEqual(b.S.playing, true);
  a.remote.leave();
  r.pump();
  r.advance(40);
  assert.ok(b.events.status.indexOf('lost') < 0, 'no moment of "lost" in the window that stays: ' + b.events.status.join());
  assert.strictEqual(b.S.playing, true, 'and its clock did not stop');
  assert.strictEqual(r.host.count(), 1, 'only the window that left is forgotten');
});

test('a satellite that was opened without the identity of a main window asks for one', function () {
  const r = rig();
  const s = { S: W.makeState(), status: [] };
  s.remote = new W.sync.Remote(s.S, { channel: r.hub.port(), now: function () { return r.clock.t; }, hid: '', panels: ['roll'], onStatus: function (x) { s.status.push(x); } });
  r.sats.push(s);
  r.pump();
  assert.strictEqual(s.remote.hid, r.host.hid, 'any main window answers and is taken');
  assert.strictEqual(r.host.count(), 1);
  assert.ok(s.S.M, 'and gives the document');
  assert.strictEqual(s.status[s.status.length - 1], 'ok');
});

test('a satellite without a main window keeps looking, and RETRY looks at once', function () {
  const clock = { t: 100 }, h = hub(), log = [];
  const spy = h.port();
  spy.onmessage = function (ev) { log.push(ev.data); };
  const S = W.makeState(), status = [];
  const remote = new W.sync.Remote(S, { channel: h.port(), now: function () { return clock.t; }, hid: 'nobodyhome1', panels: ['roll'], onStatus: function (x) { status.push(x); } });
  const step = function (ms) { clock.t += ms; remote.step(); h.pump(); };
  const finds = function () { return log.filter(function (m) { return m.t === 'find'; }).length; };
  h.pump();
  assert.deepStrictEqual(log.map(function (m) { return m.t; }), ['join'], 'it knocks first');

  step(T.hostLost - 200);
  assert.deepStrictEqual(status, [], 'a short silence is not a loss');
  assert.strictEqual(finds(), 0);
  step(400);
  assert.deepStrictEqual(status, ['lost']);
  assert.strictEqual(finds(), 1);
  step(T.find + 50);
  assert.strictEqual(finds(), 2, 'and again every couple of seconds');

  remote.retry();
  h.pump();
  assert.strictEqual(status[status.length - 1], 'waiting');
  assert.strictEqual(finds(), 3, 'RETRY asks at once');
  step(T.hostLost + 100);
  assert.strictEqual(status[status.length - 1], 'lost', 'and gives up again');
  assert.ok(finds() >= 4);
});

test('a hidden main window is ticked by the host timer so that the satellites keep moving', function () {
  const r = rig();
  const a = r.satellite();
  r.S.play();
  r.stale = true;
  let ticks = 0;
  const tick = r.S.tick;
  r.S.tick = function () { ticks++; return tick(); };
  r.advance(400);
  assert.ok(ticks >= 8, 'ticks: ' + ticks);
  r.stale = false;
  ticks = 0;
  r.advance(400);
  assert.strictEqual(ticks, 0, 'a window that draws takes care of itself');
  assert.strictEqual(a.S.playing, true);
});
