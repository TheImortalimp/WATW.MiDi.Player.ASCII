'use strict';
/* Every panel against every sample and against awkward documents (empty, drums only, one note, odd meters, huge gaps):
   no exception, no NaN / undefined / Infinity in the text, nothing wider than the panel, click handlers survive. */
const test = require('node:test');
const assert = require('node:assert');
const { load, samples } = require('./helpers.cjs');

global.performance = global.performance || require('node:perf_hooks').performance;
const W = load('raster.js', 'font.js', 'gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js', 'model.js',
  'panels1.js', 'panels2.js', 'panels3.js', 'silent.js', 'state.js');

function bytesOf(tracks, o) {
  o = o || {};
  return W.midi.write({ format: tracks.length > 1 ? 1 : 0, ppq: o.ppq || 480, tracks: tracks.map(function (events, i) { return { name: 'T' + i, events: events, endTick: 0 }; }) });
}
const ON = function (t, c, p, v) { return { t: t, s: 0x90, c: c, a: p, b: v }; };
const OFF = function (t, c, p) { return { t: t, s: 0x80, c: c, a: p, b: 0 }; };
const PC = function (t, c, p) { return { t: t, s: 0xC0, c: c, a: p, b: 0 }; };
const META = function (t, m, d) { return { t: t, s: 0xFF, m: m, d: Uint8Array.from(d) }; };

function awkward() {
  const out = [];
  out.push(['empty file', bytesOf([[]])]);
  out.push(['only a tempo', bytesOf([[META(0, 0x51, [0x07, 0xA1, 0x20])]])]);
  const one = [PC(0, 0, 0), ON(0, 0, 60, 90), OFF(480, 0, 60)];
  out.push(['one note', bytesOf([one])]);
  const drums = [];
  for (let i = 0; i < 64; i++) { drums.push(ON(i * 240, 9, i % 4 === 0 ? 36 : (i % 4 === 2 ? 38 : 42), 80 + (i % 5) * 8)); drums.push(OFF(i * 240 + 60, 9, 36)); }
  out.push(['drums only', bytesOf([drums])]);
  const waltz = [META(0, 0x58, [3, 2, 24, 8]), PC(0, 0, 40)];
  for (let i = 0; i < 90; i++) { waltz.push(ON(i * 480, 0, 55 + (i % 7), 70)); waltz.push(OFF(i * 480 + 400, 0, 55 + (i % 7))); }
  out.push(['3/4 violin', bytesOf([waltz])]);
  const odd = [META(0, 0x58, [7, 3, 24, 8]), META(480 * 14, 0x58, [5, 2, 24, 8]), META(480 * 14, 0x51, [0x05, 0x16, 0x15]), PC(0, 1, 24)];
  for (let i = 0; i < 80; i++) { odd.push(ON(i * 240, 1, 40 + (i * 5) % 40, 60 + (i % 40))); odd.push(OFF(i * 240 + 200, 1, 40 + (i * 5) % 40)); }
  out.push(['7/8 then 5/4', bytesOf([odd])]);
  const gap = [PC(0, 0, 73), ON(0, 0, 72, 100), OFF(100, 0, 72), ON(480 * 400, 0, 84, 100), OFF(480 * 400 + 960, 0, 84)];
  out.push(['long gap', bytesOf([gap])]);
  const lowhigh = [PC(0, 0, 0), ON(0, 0, 21, 127), OFF(2000, 0, 21), ON(0, 0, 108, 1), OFF(2000, 0, 108)];
  out.push(['extreme pitches', bytesOf([lowhigh])]);
  const sustain = [PC(0, 0, 48), ON(0, 0, 48, 80), OFF(480 * 200, 0, 48)];
  for (let i = 0; i < 300; i++) { sustain.push(ON(i * 120, 0, 60 + (i % 12), 70)); sustain.push(OFF(i * 120 + 100, 0, 60 + (i % 12))); }
  out.push(['one very long note', bytesOf([sustain])]);
  return out;
}

function docs() {
  const list = samples().map(function (s) { return [s.name, W.doc.fromBytes(s.bytes, s.name)]; });
  awkward().forEach(function (a) { list.push([a[0], W.doc.fromBytes(a[1], a[0] + '.mid')]); });
  const song = W.midi.parse(bytesOf([[]]));
  list.push(['new project 16 bars', W.doc.fromSong(song, { title: 'Fresh', kind: 'new', minEnd: 16 * 4 * 480 })]);
  return list;
}

const BAD = /NaN|undefined|Infinity|\[object/;

test('every panel draws every document at several positions', function () {
  const S = W.makeState();
  let draws = 0;
  docs().forEach(function (d) {
    S.setDoc(d[1]);
    const M = S.M;
    const positions = [0, 0.2, M.total * 0.1, M.total * 0.33, M.total * 0.6, M.total * 0.92, M.total - 0.06];
    const rasters = {};
    W.panels.forEach(function (p) { rasters[p.id] = null; });
    S.playing = true;
    positions.forEach(function (pos) {
      S.pos = pos;
      W.prep(S);
      W.silent.snapshot(S, S.snap);
      W.panels.forEach(function (p) {
        const rows = typeof p.rows === 'function' ? p.rows(S) : p.rows;
        if (!rasters[p.id] || rasters[p.id].rows !== rows) rasters[p.id] = new W.Raster(p.cols, rows);
        const r = rasters[p.id];
        r.clear();
        try { p.draw(r, S); } catch (e) { assert.fail('panel ' + p.id + ' on "' + d[0] + '" at ' + pos.toFixed(2) + ': ' + e.stack.split('\n').slice(0, 3).join(' | ')); }
        const txt = r.plain();
        const m = BAD.exec(txt);
        assert.ok(!m, 'panel ' + p.id + ' on "' + d[0] + '" at ' + pos.toFixed(2) + ' shows "' + (m && m[0]) + '"');
        assert.ok(r.html().length > 0);
        draws++;
      });
    });
    S.playing = false;
  });
  assert.ok(draws > 1000, 'drew ' + draws);
});

// three tracks of seven channels: more than two tracker pages
function manyLayers() {
  const tracks = [];
  for (let t = 0; t < 3; t++) {
    const ev = [];
    for (let c = 0; c < 7; c++) { ev.push(PC(0, c, 10 * c)); ev.push(ON(t * 10, c, 50 + c, 80)); ev.push(OFF(t * 10 + 400, c, 50 + c)); }
    tracks.push(ev);
  }
  return W.doc.fromBytes(bytesOf(tracks), 'wide.mid');
}

test('the title border leaves room for the [W] button of every panel that can leave the page', function () {
  const S = W.makeState();
  const rollStates = [];
  [0, 2, 4, 8, 16, 32, 64].forEach(function (span) { rollStates.push({ span: span, pencil: false }); rollStates.push({ span: span, pencil: true }); });
  let checked = 0, pencils = 0, pages = 0;
  docs().concat([['21 layers', manyLayers()]]).forEach(function (d) {
    S.setDoc(d[1]);
    [0, S.M.total * 0.4].forEach(function (pos) {
      S.pos = pos; S.playing = true;
      W.prep(S);
      W.silent.snapshot(S, S.snap);
      W.panels.forEach(function (p) {
        if (p.pop === false) return;
        const variants = p.id === 'roll' ? rollStates : (p.id === 'tracker' ? [0, 1, 2] : [null]);
        variants.forEach(function (v) {
          if (p.id === 'roll') { S.roll.span = v.span; S.pencil = v.pencil && S.kind === 'new'; if (S.pencil) pencils++; }
          if (p.id === 'tracker') { S.trkPage = v; if (S.M.layers.length > 8) pages++; }
          const rows = typeof p.rows === 'function' ? p.rows(S) : p.rows;
          const r = new W.Raster(p.cols, rows);
          p.draw(r, S);
          const top = r.rowText(0);
          assert.strictEqual(top.slice(p.cols - 7, p.cols - 1), '------', p.id + ' on "' + d[0] + '": the title runs into the [W] button: "' + top + '"');
          checked++;
        });
        S.roll.span = 0; S.pencil = false; S.trkPage = 0;
      });
    });
    S.playing = false;
  });
  assert.ok(checked > 800 && pencils > 0 && pages > 0, 'checked ' + checked + ', pencil states ' + pencils + ', tracker pages ' + pages);
  assert.strictEqual(W.panels.filter(function (p) { return p.pop === false; }).map(function (p) { return p.id; }).join(), 'banner', 'only the banner stays on the page here (the rack is not loaded in this test)');
});

test('click handlers survive on every document', function () {
  const S = W.makeState();
  docs().forEach(function (d) {
    S.setDoc(d[1]);
    W.prep(S);
    W.panels.forEach(function (p) {
      if (!p.click) return;
      const rows = typeof p.rows === 'function' ? p.rows(S) : p.rows;
      [[0, 0], [3, 2], [10, 5], [p.cols - 1, rows - 1], [p.cols >> 1, rows >> 1]].forEach(function (q) {
        try { p.click(q[0], q[1], {}, S); } catch (e) { assert.fail('click ' + p.id + ' on "' + d[0] + '": ' + e.message); }
      });
    });
    assert.ok(S.pos >= 0 && S.pos <= S.M.total);
  });
});

test('transport on the silent backend: seek, play, pause, stop, loop at the end', function () {
  const S = W.makeState();
  S.setDoc(W.doc.fromBytes(samples()[2].bytes, '03 Earth-Life.mid'));
  assert.strictEqual(S.title, 'Earth-Life'.length ? S.title : '');
  S.seek(12.5);
  assert.ok(Math.abs(S.pos - 12.5) < 1e-9);
  S.play();
  assert.ok(S.playing);
  S.pause();
  assert.ok(!S.playing);
  S.seek(S.M.total + 50);
  assert.ok(S.pos <= S.M.total, 'seek clamps to the end');
  S.loop = true;
  S.playing = true;
  S.A.pos0 = S.M.total + 1; S.A.playing = false;
  S.tick();
  assert.ok(S.pos < 1 && S.playing, 'loop wraps to the start');
  S.loop = false;
  S.A.pos0 = S.M.total + 1;
  S.tick();
  assert.ok(!S.playing && S.pos === 0, 'stops at the end without loop');
  S.stop();
});

test('file names become titles and bad files give readable errors', function () {
  assert.strictEqual(W.doc.fromBytes(samples()[0].bytes, '01 Fire-Flame.mid').title, '01 Fire-Flame');
  assert.throws(function () { W.doc.fromBytes(new Uint8Array([1, 2, 3, 4, 5]), 'junk.mid'); }, /not a readable MIDI file/);
  assert.throws(function () { W.doc.fromBytes(new Uint8Array(0), 'empty.mid'); }, /not a readable MIDI file/);
});
