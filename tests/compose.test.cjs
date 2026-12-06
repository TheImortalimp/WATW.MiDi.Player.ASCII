'use strict';
/* compose.js: a new project is a valid song, edits keep the song consistent through a write / parse round trip, and live takes
   land on the right ticks. */
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./helpers.cjs');

const W = load('gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js', 'compose.js');
const C = W.compose;

function again(song) { return W.midi.parse(W.midi.write(song)); }
function notesOf(song) { return C.notes(song).map(function (n) { return [n.ch, n.pitch, n.t0, n.t1]; }); }

test('a new project carries its title, tempo, meter and key through a save and load', function () {
  const song = C.create({ title: '  My   Song  ', bpm: 96, num: 6, den: 8, sf: C.sfOf(2, true), mi: 1, bars: 16 });
  const back = again(song);
  assert.strictEqual(back.tracks[0].name, 'My Song');
  const info = W.midi.analyze(back, { minEnd: 16 * C.barTicks(song) });
  assert.strictEqual(info.title, 'My Song');
  assert.ok(Math.abs(info.bpm_min - 96) < 0.1, 'tempo ' + info.bpm_min);
  assert.deepStrictEqual(C.meter(back), { num: 6, den: 8 });
  assert.strictEqual(C.barTicks(song), 1440);
  assert.strictEqual(info.nbars, 16);
  assert.strictEqual(info.key.name, 'D minor');
  assert.strictEqual(info.empty, true);
});

test('key signatures follow the circle of fifths for every root', function () {
  const majors = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1 };
  Object.keys(majors).forEach(function (pc) { assert.strictEqual(C.sfOf(+pc, false), majors[pc], 'major ' + pc); });
  const minors = { 9: 0, 4: 1, 11: 2, 6: 3, 1: 4, 8: 5, 2: -1, 7: -2, 0: -3, 5: -4, 10: -5, 3: -6 };
  Object.keys(minors).forEach(function (pc) { assert.strictEqual(C.sfOf(+pc, true), minors[pc], 'minor ' + pc); });
});

test('pencil clicks add and remove notes, and notes of one pitch never overlap', function () {
  const song = C.create({ title: 'x', bpm: 120 });
  const q = 120;
  const a = C.toggleNote(song, 10, 60, { snap: q, dur: 480, ch: 0 });
  assert.ok(a.added);
  assert.deepStrictEqual(notesOf(song), [[0, 60, 0, 480]]);
  assert.ok(C.noteAt(song, 479, 60, -1) && !C.noteAt(song, 480, 60, -1) && !C.noteAt(song, 100, 61, -1));
  // a note that starts inside the sounding one cuts it short
  C.addNote(song, { t: 240, dur: 480, pitch: 60, ch: 0 });
  assert.deepStrictEqual(notesOf(song), [[0, 60, 0, 240], [0, 60, 240, 720]]);
  // a note on top of another one at the same start replaces it
  C.addNote(song, { t: 240, dur: 120, pitch: 60, ch: 0 });
  assert.deepStrictEqual(notesOf(song), [[0, 60, 0, 240], [0, 60, 240, 360]]);
  // a new note that runs into a later one is shortened so it ends where that one starts
  C.addNote(song, { t: 200, dur: 4800, pitch: 62, ch: 0 });
  C.addNote(song, { t: 100, dur: 4800, pitch: 62, ch: 0 });
  assert.deepStrictEqual(notesOf(song).filter(function (n) { return n[1] === 62; }), [[0, 62, 100, 200], [0, 62, 200, 5000]]);
  const removed = C.toggleNote(song, 300, 60, {});
  assert.ok(removed.removed);
  assert.deepStrictEqual(notesOf(song).filter(function (n) { return n[1] === 60; }), [[0, 60, 0, 240]]);
});

test('edits survive a save, with note-offs written before note-ons at the same tick', function () {
  const song = C.create({ title: 'round', bpm: 120 });
  C.addNote(song, { t: 480, dur: 480, pitch: 64, ch: 0 });
  C.addNote(song, { t: 0, dur: 480, pitch: 64, ch: 0 });
  const back = again(song);
  const ev = back.tracks[1].events.filter(function (e) { return e.s === 0x80 || e.s === 0x90; }).map(function (e) { return [e.t, e.s === 0x90 ? 'on' : 'off']; });
  assert.deepStrictEqual(ev, [[0, 'on'], [480, 'off'], [480, 'on'], [960, 'off']]);
  const info = W.midi.analyze(back, {});
  assert.strictEqual(info.layers.length, 1);
  assert.strictEqual(info.layers[0].n, 2);
  assert.deepStrictEqual(notesOf(back), [[0, 64, 0, 480], [0, 64, 480, 960]]);
});

test('instruments go to the right channel and track', function () {
  const song = C.create({ title: 'inst' });
  assert.strictEqual(C.programOf(song, 0), 0);
  C.setProgram(song, 0, 40);
  assert.strictEqual(C.programOf(song, 0), 40);
  assert.strictEqual(song.tracks.length, 2);
  C.setProgram(song, 3, 73);
  assert.strictEqual(song.tracks.length, 3);
  assert.strictEqual(song.tracks[2].name, 'Channel 4');
  C.addNote(song, { t: 0, dur: 240, pitch: 72, ch: 3 });
  const info = W.midi.analyze(again(song), {});
  const flute = info.layers.filter(function (l) { return l.ch === 3; })[0];
  assert.ok(flute && flute.gm === 73, 'layer ' + JSON.stringify(flute && flute.gm));
  C.addNote(song, { t: 0, dur: 120, pitch: 36, ch: 9 });
  assert.strictEqual(song.tracks[3].name, 'Drums');
});

test('an instrument is a program change at tick 0 behind its bank select, and replaces what the channel had', function () {
  const song = C.create({ title: 'inst2' });
  C.addNote(song, { t: 0, dur: 240, pitch: 60, ch: 0 });
  // an older change in the middle of the song, in another track, must go too; the bank select of another channel must stay
  song.tracks.push({ name: 'x', endTick: 0, events: [{ t: 960, s: 0xC0, c: 0, a: 5, b: 0 }, { t: 960, s: 0xB0, c: 0, a: 0, b: 8 }, { t: 960, s: 0xB0, c: 1, a: 0, b: 3 }] });
  const r = C.setInstrument(song, 0, { prog: 4, bank: 8, lsb: 2 });
  assert.deepStrictEqual(r, { prog: 4, bank: 8, lsb: 2 });
  const mine = function (tr) { return tr.events.filter(function (e) { return e.c === 0 && (e.s === 0xC0 || (e.s === 0xB0 && (e.a === 0 || e.a === 32))); }).map(function (e) { return [e.t, e.s, e.a, e.b]; }); };
  assert.deepStrictEqual(mine(song.tracks[1]), [[0, 0xB0, 0, 8], [0, 0xB0, 32, 2], [0, 0xC0, 4, 0]], 'bank select, then fine bank, then the program');
  assert.deepStrictEqual(mine(song.tracks[2]), []);
  assert.strictEqual(song.tracks[2].events.length, 1, 'channel 1 keeps its bank select');
  assert.deepStrictEqual(C.instrumentOf(again(song), 0), { prog: 4, bank: 8, lsb: 2 });
  const gm = W.midi.analyze(again(song), {}).layers.filter(function (l) { return l.ch === 0; })[0];
  assert.ok(gm && gm.gm === 4, 'the analysis hears the new program: ' + JSON.stringify(gm && gm.gm));
  // bank 0 needs no bank select, and values are kept inside 0..127
  C.setInstrument(song, 0, { prog: 300, bank: -3 });
  assert.deepStrictEqual(mine(song.tracks[1]), [[0, 0xC0, 127, 0]]);
});

test('giving an instrument to a channel whose track only holds a program change does not start another track', function () {
  const song = C.create({ title: 'orphan' });
  C.setProgram(song, 6, 10);
  const n = song.tracks.length;
  C.setInstrument(song, 6, { prog: 20 });
  assert.strictEqual(song.tracks.length, n);
  assert.strictEqual(C.programOf(song, 6), 20);
  C.setInstrument(song, 11, { prog: 33 });
  assert.strictEqual(song.tracks.length, n + 1, 'an unused channel gets a track of its own');
  assert.strictEqual(song.tracks[n].name, 'Channel 12');
});

test('the instruments of a song: the earliest program change of a channel with its own bank select, nothing for unused channels', function () {
  const song = C.create({ title: 'who' });
  song.tracks.push({ name: 'a', endTick: 0, events: [
    { t: 100, s: 0xB0, c: 3, a: 0, b: 1 }, { t: 100, s: 0xB0, c: 3, a: 32, b: 2 }, { t: 100, s: 0xC0, c: 3, a: 40, b: 0 },
    { t: 480, s: 0xC0, c: 0, a: 9, b: 0 }, { t: 900, s: 0xC0, c: 3, a: 45, b: 0 }
  ] });
  song.tracks.push({ name: 'b', endTick: 0, events: [{ t: 50, s: 0xC0, c: 3, a: 41, b: 0 }, { t: 0, s: 0xC0, c: 9, a: 8, b: 0 }] });
  const all = C.instruments(song);
  assert.strictEqual(all.length, 16);
  assert.deepStrictEqual(all[0], { prog: 0, bank: 0, lsb: 0 }, 'the first change wins, not the later one');
  assert.deepStrictEqual(all[3], { prog: 41, bank: 0, lsb: 0 }, 'the earlier change wins, and the bank select of another track does not count');
  assert.deepStrictEqual(all[9], { prog: 8, bank: 0, lsb: 0 });
  assert.strictEqual(all[1], null);
  assert.strictEqual(C.instrumentOf(song, 15), null);
});

test('a live take lands on the right ticks, snaps its starts and keeps the pedal', function () {
  const song = C.create({ title: 'take', bpm: 120 });
  // 120 bpm at 480 ppq: one second is 960 ticks
  const evs = [
    { sec: 0.51, s: 0x90, c: 2, a: 60, b: 100 }, { sec: 0.98, s: 0x80, c: 2, a: 60, b: 0 },
    { sec: 1.0, s: 0xB0, c: 2, a: 64, b: 127 }, { sec: 1.2, s: 0xB0, c: 2, a: 7, b: 10 }, { sec: 1.2, s: 0xB0, c: 2, a: 123, b: 0 },
    { sec: 1.03, s: 0x90, c: 2, a: 64, b: 80 },
    { sec: 1.5, s: 0x90, c: 2, a: 67, b: 70 }
  ];
  const r = C.addTake(song, evs, { ch: 0, grid: 120, endSec: 2 });
  assert.strictEqual(r.notes, 3);
  assert.deepStrictEqual(notesOf(song), [[0, 60, 480, 931], [0, 64, 960, 1920], [0, 67, 1440, 1920]]);
  const pedals = song.tracks[1].events.filter(function (e) { return e.s === 0xB0; });
  assert.deepStrictEqual(pedals.map(function (e) { return [e.a, e.b, e.t]; }), [[64, 127, 960]]);
  assert.strictEqual(C.addTake(song, [], { endSec: 1 }), null);
  // without a channel override events keep their own channel and open a track for it
  C.addTake(song, [{ sec: 0, s: 0x90, c: 5, a: 50, b: 90 }, { sec: 0.25, s: 0x80, c: 5, a: 50, b: 0 }], {});
  assert.deepStrictEqual(notesOf(song).filter(function (n) { return n[0] === 5; }), [[5, 50, 0, 240]]);
});

test('snapshots restore the song exactly', function () {
  const song = C.create({ title: 'undo' });
  C.addNote(song, { t: 0, dur: 240, pitch: 60, ch: 0 });
  const snap = C.snapshot(song);
  C.addNote(song, { t: 480, dur: 240, pitch: 62, ch: 0 });
  C.setProgram(song, 5, 20);
  C.restore(song, snap);
  assert.deepStrictEqual(notesOf(song), [[0, 60, 0, 240]]);
  assert.strictEqual(song.tracks.length, 2);
  C.addNote(song, { t: 960, dur: 240, pitch: 64, ch: 0 });
  assert.strictEqual(snap[1].events.filter(function (e) { return e.s === 0x90; }).length, 1);
});

test('titles are cleaned and file names are safe', function () {
  assert.strictEqual(C.cleanTitle(''), 'Untitled');
  assert.strictEqual(C.cleanTitle(' \t\n '), 'Untitled');
  assert.strictEqual(C.cleanTitle('a\u0000b\n c'), 'a b c');
  assert.strictEqual(C.cleanTitle(new Array(90).join('x')).length, 60);
  assert.strictEqual(C.fileSafe('a/b:c*?"<>|d'), 'a_b_c______d');
  assert.strictEqual(C.fileSafe('CON'), '_CON');
  assert.strictEqual(C.fileSafe('nul.txt'), '_nul.txt');
  assert.strictEqual(C.fileSafe('...'), 'untitled');
  assert.strictEqual(C.fileSafe('song. '), 'song');
  const song = C.create({ title: 'before' });
  assert.strictEqual(C.setTitle(song, '  After  '), 'After');
  assert.strictEqual(again(song).tracks[0].name, 'After');
  C.setTempo(song, 150);
  assert.ok(Math.abs(W.midi.tempoMap(again(song)).bpmAt(0) - 150) < 0.01);
});
