'use strict';
/* edit.js on a real state object: the pencil, undo and redo, live takes, renaming and copying a loaded file. */
const test = require('node:test');
const assert = require('node:assert');
const { load, samples } = require('./helpers.cjs');

global.performance = global.performance || require('node:perf_hooks').performance;
const W = load('raster.js', 'font.js', 'gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js', 'model.js',
  'panels1.js', 'panels2.js', 'panels3.js', 'silent.js', 'state.js', 'compose.js', 'edit.js');
const C = W.compose;

function fresh(title) {
  const S = W.makeState();
  const E = W.edit.attach(S);
  const song = C.create({ title: title || 'Sketch', bpm: 120, bars: 8 });
  S.setDoc(W.doc.fromSong(song, { title: title || 'Sketch', kind: 'new', minEnd: 8 * C.barTicks(song) }));
  return { S: S, E: E };
}
const noteCount = function (S) { return C.notes(S.doc.song).length; };

test('the pencil adds a note on the grid, hears it, and a second click on it removes it', function () {
  const { S, E } = fresh();
  const heard = [];
  S.A = Object.assign({}, W.silent, { liveEvent: function (s, c, a, b) { heard.push([s, c, a, b]); } });
  const r = E.pencil(0.63, 64);                     // 120 bpm: 0.63 s is tick 604.8 and one 1/16 step is 120 ticks
  assert.ok(r && r.added);
  assert.strictEqual(r.added.t0, 600, 'the note starts at the beginning of the grid cell that was clicked');
  assert.strictEqual(noteCount(S), 1);
  assert.strictEqual(S.doc.dirty, true);
  assert.strictEqual(S.M.layers[0].n, 1, 'the model sees the note');
  assert.deepStrictEqual(heard[0], [0x90, 0, 64, 96]);
  const again = E.pencil(0.63, 64);
  assert.ok(again && again.removed);
  assert.strictEqual(noteCount(S), 0);
});

test('a backwards pencil stroke spans whole grid cells and undoes as one note', function () {
  const { S, E } = fresh();
  E.pencil(1.1, 64, 0.63);
  const [n] = C.notes(S.doc.song);
  assert.deepStrictEqual([n.t0, n.t1, n.pitch], [600, 1080, 64]);
  E.undoStep();
  assert.strictEqual(noteCount(S), 0);
});

test('undo and redo walk back and forth, and a new edit clears the redo stack', function () {
  const { S, E } = fresh();
  E.pencil(0.1, 60); E.pencil(0.6, 62); E.pencil(1.1, 64);
  assert.strictEqual(noteCount(S), 3);
  assert.ok(E.undoStep());
  assert.strictEqual(noteCount(S), 2);
  assert.ok(E.undoStep());
  assert.ok(E.redoStep());
  assert.strictEqual(noteCount(S), 2);
  E.pencil(2.1, 67);
  assert.strictEqual(E.redo.length, 0);
  assert.strictEqual(E.redoStep(), false);
  while (E.undoStep()) { /* back to the start */ }
  assert.strictEqual(noteCount(S), 0);
  assert.strictEqual(E.undoStep(), false);
});

test('a project that grows past its length gets more bars on the timeline', function () {
  const { S, E } = fresh();
  const before = S.M.info.nbars;
  E.pencil(8 * 4 * 0.5 + 3, 60);                   // 8 bars of 4/4 at 120 bpm last 16 s; click at 19 s
  assert.ok(S.M.info.nbars > before, 'bars ' + before + ' -> ' + S.M.info.nbars);
});

test('a recorded take lands on the grid, starts the transport and is one undo step', function () {
  const { S, E } = fresh();
  E.arm(true);
  assert.ok(S.rec);
  S.input(0x90, 5, 60, 100);                        // the first note starts the transport
  assert.strictEqual(S.playing, true);
  assert.strictEqual(S.live[60], 100);
  S.rec.evs[0].sec = 0.51;                          // the silent clock has barely moved: stamp by hand
  S.input(0x80, 5, 60, 0);
  S.rec.evs[1].sec = 0.77;
  assert.strictEqual(S.live[60], 0);
  E.takeDone(2);
  assert.strictEqual(S.rec.evs.length, 0);
  const ns = C.notes(S.doc.song);
  assert.strictEqual(ns.length, 1);
  assert.strictEqual(ns[0].ch, 0, 'the take goes to the target channel, not to the channel the device used');
  assert.strictEqual(ns[0].t0 % 120, 0, 'quantised to 1/16');
  assert.ok(ns[0].t1 > ns[0].t0);
  assert.ok(E.undoStep());
  assert.strictEqual(noteCount(S), 0);
  E.arm(false);
  assert.strictEqual(S.rec, null);
  S.stop();
});

test('renaming changes the banner title, the file name and the title inside the file', function () {
  const { S, E } = fresh();
  assert.strictEqual(E.rename('  Night   Train '), 'Night Train');
  assert.strictEqual(S.title, 'Night Train');
  assert.strictEqual(S.doc.fileName, 'Night Train.mid');
  const back = W.midi.parse(W.midi.write(S.doc.song));
  assert.strictEqual(back.tracks[0].name, 'Night Train');
  E.pencil(0.1, 60);
  E.undoStep();
  assert.strictEqual(S.doc.song.tracks[0].name, 'Night Train', 'undo does not bring the old title back');
});

test('an instrument written into a new project is one undo step, and is heard at once only while the song plays', function () {
  const { S, E } = fresh();
  let refreshed = 0;
  S.A = Object.assign({}, W.silent, { refresh: function () { refreshed++; } });
  E.target = 2;
  assert.strictEqual(E.setInstrument(2, { prog: 56, bank: 0, lsb: 0 }), true);
  assert.deepStrictEqual(C.instrumentOf(S.doc.song, 2), { prog: 56, bank: 0, lsb: 0 });
  assert.strictEqual(refreshed, 0, 'with the transport stopped reload() sets the engines up');
  E.pencil(0.1, 70);
  assert.strictEqual(S.info.layers.filter(function (l) { return l.ch === 2; })[0].gm, 56, 'the analysis follows');

  S.playing = true;
  E.setInstrument(2, { prog: 57, bank: 0, lsb: 0 });
  assert.strictEqual(refreshed, 1);
  E.pencil(0.6, 72);
  assert.strictEqual(refreshed, 1, 'a note is no reason to set the engines up again');
  E.undoStep();
  assert.strictEqual(refreshed, 1);
  E.undoStep();
  assert.deepStrictEqual(C.instrumentOf(S.doc.song, 2), { prog: 56, bank: 0, lsb: 0 }, 'undo brings the old instrument back');
  assert.strictEqual(refreshed, 2, 'and the engines hear it');
  E.redoStep();
  assert.deepStrictEqual(C.instrumentOf(S.doc.song, 2), { prog: 57, bank: 0, lsb: 0 });
  S.playing = false;
});

test('a loaded file is not edited, but can be copied into an editable project', function () {
  const S = W.makeState();
  const E = W.edit.attach(S);
  const s = samples()[0];
  const doc = W.doc.fromBytes(s.bytes, s.name);
  S.setDoc(doc);
  assert.strictEqual(E.pencil(1, 60), null);
  assert.strictEqual(E.arm(true), false);
  const copy = E.copy();
  assert.strictEqual(copy.kind, 'new');
  assert.strictEqual(copy.dirty, true);
  assert.strictEqual(copy.info.layers.length, doc.info.layers.length);
  assert.ok(Math.abs(copy.info.dur - doc.info.dur) < 0.01);
  S.setDoc(copy);
  assert.ok(E.pencil(1, 60));
});

test('a copy of a loaded file takes the instruments chosen in the rack along, and the file itself stays as it was', function () {
  const S = W.makeState();
  const E = W.edit.attach(S);
  const s = samples()[0];
  const doc = W.doc.fromBytes(s.bytes, s.name);
  S.setDoc(doc);
  const own = JSON.stringify(C.instruments(doc.song));
  const rack = [];
  for (let c = 0; c < 16; c++) rack.push({ engine: 'auto', prog: -1, bank: 0, lsb: 0 });
  rack[0] = { engine: 'watw', prog: 73, bank: 0, lsb: 0 };
  rack[12] = { engine: 'auto', prog: 24, bank: 8, lsb: 1 };
  S.A = Object.assign({}, W.silent, { rack: rack });
  const copy = E.copy();
  assert.deepStrictEqual(C.instrumentOf(copy.song, 0), { prog: 73, bank: 0, lsb: 0 });
  assert.deepStrictEqual(C.instrumentOf(copy.song, 12), { prog: 24, bank: 8, lsb: 1 }, 'also a channel the file does not use');
  assert.strictEqual(JSON.stringify(C.instruments(doc.song)), own);
  assert.strictEqual(copy.info.layers.filter(function (l) { return l.ch === 0; })[0].gm, 73);
  S.A = W.silent;
  assert.strictEqual(JSON.stringify(C.instruments(E.copy().song)), own, 'without a rack the copy keeps the file\'s own instruments');
});

const rollOf = function () { return W.panels.filter(function (p) { return p.id === 'roll'; })[0]; };
const draw = function (S, id) {
  const d = W.panels.filter(function (p) { return p.id === id; })[0];
  const r = new W.Raster(d.cols, typeof d.rows === 'function' ? d.rows(S) : d.rows);
  W.prep(S);
  d.draw(r, S);
  return r;
};

test('the roll in pencil mode turns a click into a note, shows a ghost cell, zooms and moves the pitch window', function () {
  const { S } = fresh();
  const roll = rollOf();
  S.pencil = true;
  draw(S, 'roll');
  const m = S.rmap;
  assert.strictEqual(m.spr, 1, 'one semitone per row, so every cell is one pitch');
  assert.ok(m.base <= 60 && m.base + 29 >= 60, 'middle C is inside the window of an empty project');

  assert.strictEqual(roll.move(50, m.Y0 + 4, {}, S), true);
  assert.deepStrictEqual([S.ghost.col, S.ghost.row], [50, m.Y0 + 4]);
  assert.strictEqual(roll.move(50, m.Y0 + 4, {}, S), false, 'the same cell again changes nothing');
  assert.strictEqual(roll.move(3, 3, {}, S), true, 'leaving the grid clears the ghost');
  assert.strictEqual(S.ghost, null);

  roll.click(50, m.Y0 + 4, {}, S);
  const ns = C.notes(S.doc.song);
  assert.strictEqual(ns.length, 1);
  assert.strictEqual(ns[0].pitch, m.base + 29 - 4);
  assert.ok(S.edit.last.indexOf('added') === 0, S.edit.last);

  const base = m.base;
  roll.click(97, 1, {}, S);                           // [^] one octave up
  draw(S, 'roll');
  assert.strictEqual(S.rmap.base, base + 12);
  assert.strictEqual(roll.wheel({ shiftKey: true, deltaY: 100 }, S), true);
  draw(S, 'roll');
  assert.strictEqual(S.rmap.base, base + 9, 'shift + wheel down moves three semitones down');
  assert.strictEqual(roll.wheel({ deltaY: 100 }, S), false, 'a plain wheel keeps scrolling the page');

  roll.click(86, 1, {}, S);                           // [+] zoom in
  assert.strictEqual(S.roll.span, 8);
  roll.click(82, 1, {}, S); roll.click(82, 1, {}, S);
  assert.strictEqual(S.roll.span, 32);
  assert.ok(S.rmap.cps > 0);
});

test('with the pencil off the roll only seeks, and a loaded file never shows the pencil', function () {
  const { S } = fresh();
  const roll = rollOf();
  draw(S, 'roll');
  roll.click(47, 10, {}, S);
  assert.ok(S.pos > 3 && S.pos < 4.5, 'seek to about 3.7 s, got ' + S.pos);
  assert.strictEqual(C.notes(S.doc.song).length, 0);

  const S2 = W.makeState();
  W.edit.attach(S2);
  const s = samples()[1];
  S2.setDoc(W.doc.fromBytes(s.bytes, s.name));
  S2.pencil = true;                                   // a stale flag must not draw on a file
  const before = C.notes(S2.doc.song).length;
  draw(S2, 'roll');
  rollOf().click(47, 10, {}, S2);
  assert.strictEqual(S2.doc.kind, 'file');
  assert.ok(S2.pos > 0, 'it sought instead');
  assert.strictEqual(before, C.notes(S2.doc.song).length);
});

test('the keyboard lights the keys that are played live', function () {
  const { S } = fresh();
  S.live[60] = 100;
  const rows = draw(S, 'keys').plain().split('\n');
  assert.ok(rows.some(function (l) { return l.indexOf('*') >= 0 && l.indexOf('KEYBOARD') < 0; }), 'a * marks the played key');
});
