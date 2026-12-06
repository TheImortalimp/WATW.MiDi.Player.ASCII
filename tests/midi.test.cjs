'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers.cjs');
const W = h.load('midi-parse.js', 'midi-write.js');

function countNotes(song) {
  let n = 0;
  song.tracks.forEach(function (t) { t.events.forEach(function (e) { if (e.s === 0x90) n++; }); });
  return n;
}
// note-on events in a parsed song are returned as s=0x90 only when velocity > 0, so count both kinds separately
function counts(song) {
  const c = { on: 0, off: 0, other: 0, meta: 0 };
  song.tracks.forEach(function (t) {
    t.events.forEach(function (e) {
      if (e.s === 0x90) c.on++; else if (e.s === 0x80) c.off++; else if (e.s === 0xFF) c.meta++; else c.other++;
    });
  });
  return c;
}
function signature(song) {
  const parts = [];
  song.tracks.forEach(function (t, ti) {
    t.events.forEach(function (e) {
      if (e.m === 0x2F) return;
      parts.push(ti + ':' + e.t + ':' + e.s + ':' + (e.c === undefined ? '' : e.c) + ':' + (e.a === undefined ? '' : e.a) + ':' + (e.b === undefined ? '' : e.b) +
        ':' + (e.m === undefined ? '' : e.m) + ':' + (e.d ? Array.prototype.join.call(e.d, ',') : ''));
    });
  });
  return parts.join('|');
}

test('the 12 sample files parse cleanly and hold 36,544 notes', function () {
  let total = 0;
  h.samples().forEach(function (f) {
    const song = W.midi.parse(f.bytes);
    assert.deepEqual(song.warnings, [], f.name);
    assert.equal(song.ppq, 960, f.name);
    total += countNotes(song);
  });
  assert.equal(total, 36544);
});

test('write -> parse round trip keeps every event (also with running status)', function () {
  h.samples().forEach(function (f) {
    const song = W.midi.parse(f.bytes);
    const back = W.midi.parse(W.midi.write(song));
    assert.deepEqual(back.warnings, [], f.name);
    assert.equal(back.ppq, song.ppq);
    assert.equal(back.tracks.length, song.tracks.length);
    assert.equal(signature(back), signature(song), f.name);
  });
});

test('running status, note-on with velocity 0, and pitch bend decode', function () {
  const trk = [
    0x00, 0x90, 60, 100,        // note on
    0x10, 62, 90,               // running status: note on 62
    0x10, 60, 0,                // running status: velocity 0 = note off
    0x00, 0xE1, 0x00, 0x40,     // pitch bend ch 1 -> 0x2000
    0x00, 0xC2, 5,              // program change ch 2
    0x00, 0xFF, 0x2F, 0
  ];
  const song = W.midi.parse(h.rawFile(0, 480, [trk]));
  const ev = song.tracks[0].events;
  assert.equal(ev[0].s, 0x90); assert.equal(ev[0].t, 0);
  assert.equal(ev[1].s, 0x90); assert.equal(ev[1].a, 62); assert.equal(ev[1].t, 16);
  assert.equal(ev[2].s, 0x80); assert.equal(ev[2].a, 60); assert.equal(ev[2].t, 32);
  assert.equal(ev[3].s, 0xE0); assert.equal(ev[3].c, 1); assert.equal(ev[3].a, 0x2000);
  assert.equal(ev[4].s, 0xC0); assert.equal(ev[4].c, 2); assert.equal(ev[4].a, 5);
  assert.deepEqual(song.warnings, []);
});

test('truncated files are tolerated and reported', function () {
  const good = W.midi.write({ format: 0, ppq: 480, tracks: [{ events: [
    { t: 0, s: 0x90, c: 0, a: 60, b: 90 }, { t: 480, s: 0x80, c: 0, a: 60, b: 0 }, { t: 960, s: 0x90, c: 0, a: 64, b: 90 }], endTick: 1440 }] });
  const cut = good.subarray(0, good.length - 6);
  const song = W.midi.parse(cut);
  assert.ok(song.warnings.length > 0);
  assert.ok(song.tracks[0].events.length >= 2);
  assert.throws(function () { W.midi.parse(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])); }, /MThd/);
});

test('an RMID wrapper and chunks of unknown type are skipped', function () {
  const inner = W.midi.write({ format: 0, ppq: 480, tracks: [{ events: [{ t: 0, s: 0x90, c: 0, a: 60, b: 90 }, { t: 240, s: 0x80, c: 0, a: 60, b: 0 }], endTick: 240 }] });
  const wrapped = new Uint8Array(20 + inner.length);
  wrapped.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x52, 0x4D, 0x49, 0x44, 0x64, 0x61, 0x74, 0x61, 0, 0, 0, 0], 0);
  wrapped.set(inner, 20);
  const song = W.midi.parse(wrapped);
  assert.equal(countNotes(song), 1);
  assert.ok(song.warnings.some(function (w) { return /header found at offset 20/.test(w); }));

  const track = [0x00, 0x90, 60, 90, 0x60, 0x80, 60, 0, 0x00, 0xFF, 0x2F, 0];
  const withJunk = h.rawFile(1, 480, [track]);
  const bytes = new Uint8Array(withJunk.length + 12);
  bytes.set(withJunk.subarray(0, 14), 0);
  bytes.set([0x58, 0x58, 0x58, 0x58, 0, 0, 0, 4, 1, 2, 3, 4], 14);
  bytes.set(withJunk.subarray(14), 26);
  assert.equal(countNotes(W.midi.parse(bytes)), 1);
});

test('tempo map converts ticks and seconds across tempo changes', function () {
  const tempo = function (t, us) { return { t: t, s: 0xFF, m: 0x51, d: Uint8Array.of((us >> 16) & 255, (us >> 8) & 255, us & 255) }; };
  const song = { ppq: 480, smpte: false, tracks: [{ events: [tempo(0, 500000), tempo(960, 250000)], endTick: 3000 }, { events: [tempo(1920, 1000000)], endTick: 3000 }] };
  const tm = W.midi.tempoMap(song);
  assert.equal(tm.toSec(0), 0);
  assert.ok(Math.abs(tm.toSec(960) - 1) < 1e-9);          // two quarters at 120 bpm
  assert.ok(Math.abs(tm.toSec(1920) - 1.5) < 1e-9);       // two quarters at 240 bpm
  assert.ok(Math.abs(tm.toSec(2400) - 2.5) < 1e-9);       // one quarter at 60 bpm
  assert.ok(Math.abs(tm.toTick(2.5) - 2400) < 1e-6);
  assert.ok(Math.abs(tm.bpmAt(1000) - 240) < 1e-9);
  assert.ok(Math.abs(tm.bpmAt(0) - 120) < 1e-9);
});

test('SMPTE time division is converted and tempo events are ignored', function () {
  const bytes = h.rawFile(0, 0, [[0x00, 0xFF, 0x51, 3, 0x0F, 0x42, 0x40, 0x00, 0x90, 60, 90, 0x00, 0xFF, 0x2F, 0]]);
  bytes[12] = 0xE7; bytes[13] = 40;                       // -25 fps, 40 ticks per frame = 1000 ticks per second
  const song = W.midi.parse(bytes);
  assert.equal(song.smpte, true);
  const tm = W.midi.tempoMap(song);
  assert.ok(Math.abs(tm.toSec(1000) - 1) < 1e-9);
});

test('fromTimed builds a recordable one-millisecond-per-tick file', function () {
  const song = W.midi.fromTimed([
    { ms: 0, s: 0x90, c: 0, a: 60, b: 100 }, { ms: 500, s: 0x80, c: 0, a: 60, b: 0 }, { ms: 750, s: 0xE0, c: 0, a: 9000, b: 0 }], { name: 'Live take' });
  const back = W.midi.parse(W.midi.write(song));
  const tm = W.midi.tempoMap(back);
  assert.equal(back.tracks[0].name, 'Live take');
  assert.ok(Math.abs(tm.toSec(500) - 0.5) < 1e-9);
  assert.equal(counts(back).on, 1);
  assert.equal(back.tracks[0].events.filter(function (e) { return e.s === 0xE0; })[0].a, 9000);
  assert.deepEqual(W.midi.decodeShort([0x93, 60, 0]), { s: 0x80, c: 3, a: 60, b: 0 });
  assert.deepEqual(W.midi.decodeShort([0xE0, 0x00, 0x40]), { s: 0xE0, c: 0, a: 0x2000, b: 0 });
  assert.equal(W.midi.decodeShort([0xF8]), null);
});
