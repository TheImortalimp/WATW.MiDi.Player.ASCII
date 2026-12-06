'use strict';
/* instruments.js: the entries of the instrument rack are built from the preset list of an engine, filtered by words and matched to what
   a channel plays. The real lists of the synthesizer and the General MIDI tables are used; the SoundFont list is a small stand-in. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { load } = require('./helpers.cjs');

const W = load('raster.js', 'font.js', 'gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js', 'model.js',
  'panels1.js', 'panels2.js', 'panels3.js', 'silent.js', 'state.js', 'compose.js', 'edit.js', 'instruments.js');
const I = W.inst, C = W.compose;

// what the SoundFont engine reports for GeneralUser GS: GM in bank 0, variations in other banks, every drum kit under bank 128
const SF = [
  { bank: 0, program: 1, name: 'Bright Acoustic Piano' }, { bank: 0, program: 0, name: 'Stereo Grand' }, { bank: 8, program: 0, name: 'Slow Grand' },
  { bank: 16, program: 4, lsb: 3, name: 'Detuned EP 1' }, { bank: 0, program: 4, name: 'Electric Piano 1' },
  { bank: 128, program: 0, name: 'Standard' }, { bank: 128, program: 8, name: 'Room' }, { bank: 128, program: 8, lsb: 1, name: 'Room again' }
];

test('options split melodic entries from drum kits, sort them and give each a code', function () {
  const mel = I.options(SF, false);
  assert.deepStrictEqual(mel.map(function (o) { return o.code; }), ['001', '8:001', '002', '005', '16.3:005']);
  assert.deepStrictEqual(mel.map(function (o) { return o.name; }), ['Stereo Grand', 'Slow Grand', 'Bright Acoustic Piano', 'Electric Piano 1', 'Detuned EP 1']);
  assert.ok(mel.every(function (o) { return !o.drum && o.family === 'Piano'; }));
  assert.deepStrictEqual({ prog: mel[4].prog, bank: mel[4].bank, lsb: mel[4].lsb }, { prog: 4, bank: 16, lsb: 3 });
  const kits = I.options(SF, true);
  assert.deepStrictEqual(kits.map(function (o) { return [o.name, o.prog, o.bank, o.lsb, o.code, o.family]; }),
    [['Standard', 0, 0, 0, 'K001', 'Drums'], ['Room', 8, 0, 0, 'K009', 'Drums']], 'a kit is written with bank 0, and two kits of one program count once');
});

test('without a list the General MIDI tables stand in', function () {
  const mel = I.options(null, false), kits = I.options([], true);
  assert.strictEqual(mel.length, 128);
  assert.strictEqual(mel[0].name, 'Acoustic Grand Piano');
  assert.strictEqual(mel[127].code, '128');
  assert.strictEqual(mel[73].family, 'Pipe');
  assert.deepStrictEqual(kits.map(function (o) { return o.prog; }), [0, 8, 16, 24, 25, 32, 40, 48, 56]);
  assert.strictEqual(I.options([{ bank: 128, program: 0, name: 'Standard' }], false).length, 128, 'a list with kits only has no melodic entries: the tables are used');
});

test('filtering wants every word, in the name, the family or the code', function () {
  const all = I.options(null, false);
  assert.strictEqual(I.filter(all, '').length, 128);
  assert.strictEqual(I.filter(all, '   ').length, 128);
  assert.deepStrictEqual(I.filter(all, 'grand piano').map(function (o) { return o.name; }), ['Acoustic Grand Piano', 'Electric Grand Piano']);
  assert.deepStrictEqual(I.filter(all, 'GUITAR clean').map(function (o) { return o.name; }), ['Electric Guitar (clean)']);
  assert.strictEqual(I.filter(all, 'ethnic').length, 8, 'the family counts');
  assert.deepStrictEqual(I.filter(all, '041').map(function (o) { return o.name; }), ['Violin']);
  assert.deepStrictEqual(I.filter(all, 'nothing like this'), []);
  assert.deepStrictEqual(I.filter(I.options(SF, false), '8:').map(function (o) { return o.name; }), ['Slow Grand']);
});

test('find takes the exact bank, then bank 0 of the program, then any bank, else nothing', function () {
  const mel = I.options(SF, false);
  const at = function (sel) { const i = I.find(mel, sel); return i < 0 ? null : mel[i].name; };
  assert.strictEqual(at({ prog: 0, bank: 8, lsb: 0 }), 'Slow Grand');
  assert.strictEqual(at({ prog: 0, bank: 24, lsb: 0 }), 'Stereo Grand', 'a bank the engine does not have plays bank 0');
  assert.strictEqual(at({ prog: 4, bank: 0, lsb: 1 }), 'Electric Piano 1');
  assert.strictEqual(at({ prog: 4, bank: 16, lsb: 3 }), 'Detuned EP 1');
  assert.strictEqual(I.find([{ prog: 9, bank: 16, lsb: 0 }], { prog: 9, bank: 0, lsb: 0 }), 0, 'any bank is better than nothing');
  assert.strictEqual(I.find(mel, { prog: 99, bank: 0, lsb: 0 }), -1);
  assert.strictEqual(I.find(mel, { prog: -1, bank: 0, lsb: 0 }), -1);
  assert.strictEqual(I.find(mel, null), -1);
  assert.strictEqual(I.nameOf(mel, false, { prog: 99, bank: 0, lsb: 0 }), 'FX 4 (atmosphere)', 'the General MIDI name when the list has none');
  assert.strictEqual(I.nameOf(I.options(SF, true), true, { prog: 24, bank: 0, lsb: 0 }), 'Electronic Kit');
  assert.strictEqual(I.nameOf(mel, false, { prog: -1 }), '');
});

test('the synthesizer list gives 128 General MIDI instruments, its own, and 7 drum kits', async function () {
  const prog = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'audio', 'synth-programs.mjs')).href);
  const list = prog.presetList();
  const mel = I.options(list, false), kits = I.options(list, true);
  assert.strictEqual(mel.filter(function (o) { return o.bank === 0; }).length, 128);
  const own = mel.filter(function (o) { return o.bank === 1; });
  assert.strictEqual(own.length, 16, 'the originals live in bank 1');
  assert.ok(own.every(function (o) { return o.code.indexOf('1:') === 0 && o.family === 'Original'; }), 'their own family, not the one of their program number');
  assert.strictEqual(I.filter(mel, 'original').length, 16);
  assert.ok(mel.filter(function (o) { return o.bank === 0; }).every(function (o) { return o.family !== 'Original'; }));
  assert.deepStrictEqual(kits.map(function (o) { return o.prog; }), [0, 8, 16, 24, 25, 32, 40]);
  assert.ok(kits.every(function (o) { return o.bank === 0 && o.lsb === 0 && o.name; }));
  assert.ok(mel.concat(kits).every(function (o) { return o.name && o.name.length <= 31; }), 'names fit the list column');
});

test('the entries of one list are made once', function () {
  assert.strictEqual(I.optionsFor(SF, false), I.optionsFor(SF, false));
  assert.notStrictEqual(I.optionsFor(SF, false), I.optionsFor(SF, true));
  assert.strictEqual(I.optionsFor(null, false), I.optionsFor([], false), 'the tables are shared');
  assert.strictEqual(I.optionsFor(null, true).length, 9);
  assert.deepStrictEqual(I.optionsFor(SF, true).map(function (o) { return o.name; }), ['Standard', 'Room']);
});

function project() {
  const S = W.makeState(), E = W.edit.attach(S);
  const song = C.create({ title: 'Rack', bpm: 120, bars: 4 });
  S.setDoc(W.doc.fromSong(song, { title: 'Rack', kind: 'new', minEnd: 4 * C.barTicks(song) }));
  E.pencil(0.1, 60);
  E.target = 9;
  E.pencil(0.6, 36);
  E.target = 0;
  return { S: S, E: E };
}
function backend(S, engine, presets) {
  const rack = [];
  for (let c = 0; c < 16; c++) rack.push({ engine: 'auto', prog: -1, bank: 0, lsb: 0 });
  S.A = Object.assign({}, W.silent, { rack: rack, engine: engine, presets: function (id) { return presets[id] || null; },
    routeOf: function (c) { return rack[c].engine === 'auto' ? engine : rack[c].engine; } });
  return rack;
}

test('every channel as the rack shows it: what the file asks for, the pin, the engine and what is heard', function () {
  const { S, E } = project();
  const rack = backend(S, 'sf', { sf: SF });
  let ch = I.channels(S);
  assert.strictEqual(ch.length, 16);
  assert.strictEqual(ch[0].used, true);
  assert.deepStrictEqual(ch[0].own, { prog: 0, bank: 0, lsb: 0, how: 'program' }, 'a new project starts with a piano');
  assert.strictEqual(ch[0].name, 'Stereo Grand', 'the name comes from the list of the engine');
  assert.strictEqual(ch[0].pin, null);
  assert.strictEqual(ch[0].via, 'sf');
  assert.strictEqual(ch[9].used, true);
  assert.strictEqual(ch[9].drum, true);
  assert.strictEqual(ch[9].name, 'Standard', 'channel 10 is a drum kit');
  assert.strictEqual(ch[3].used, false);
  assert.strictEqual(ch[3].use, null);
  assert.strictEqual(ch[3].name, '');

  rack[0].prog = 40;
  ch = I.channels(S);
  assert.deepStrictEqual(ch[0].pin, { prog: 40, bank: 0, lsb: 0 });
  assert.strictEqual(ch[0].name, 'Violin', 'the General MIDI name when the list has no entry');
  assert.strictEqual(ch[0].ownName, 'Stereo Grand', 'the file is still asked for what it says');

  rack[0].engine = 'watw';
  ch = I.channels(S);
  assert.strictEqual(ch[0].engineId, 'watw');
  assert.strictEqual(ch[0].via, 'watw');
  assert.strictEqual(ch[0].opts.length, 128, 'an engine without a list: the tables');
  assert.strictEqual(ch[1].engineId, 'sf');

  rack[0].prog = -1;
  E.setInstrument(0, { prog: 24, bank: 0, lsb: 0 });
  assert.strictEqual(I.channels(S)[0].ownName, 'Acoustic Guitar (nylon)', 'an edit is seen at once, not after the next analysis');
  assert.strictEqual(I.channels(S)[0].own.prog, 24);
});

test('without a sound engine the rack still describes the file', function () {
  const { S } = project();
  assert.strictEqual(S.A, W.silent);
  const ch = I.channels(S);
  assert.strictEqual(ch[0].name, 'Acoustic Grand Piano');
  assert.strictEqual(ch[0].via, '');
  assert.strictEqual(ch[0].engineId, '');
  assert.strictEqual(ch[0].pin, null);
  assert.strictEqual(I.channels(W.makeState()).every(function (c) { return !c.used && !c.use; }), true, 'no document at all');
});
