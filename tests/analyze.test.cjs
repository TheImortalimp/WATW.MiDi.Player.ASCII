'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers.cjs');
const W = h.load('gm.js', 'midi-parse.js', 'midi-write.js', 'midi-theory.js', 'midi-analyze.js');

const PPQ = 480;
const E = {
  on: function (t, c, p, v) { return { t: t, s: 0x90, c: c, a: p, b: v === undefined ? 90 : v }; },
  off: function (t, c, p) { return { t: t, s: 0x80, c: c, a: p, b: 0 }; },
  pc: function (t, c, n) { return { t: t, s: 0xC0, c: c, a: n, b: 0 }; },
  cc: function (t, c, n, v) { return { t: t, s: 0xB0, c: c, a: n, b: v }; },
  meta: function (t, m, d) { return { t: t, s: 0xFF, m: m, d: Uint8Array.from(d) }; },
  sysex: function (t, d) { return { t: t, s: 0xF0, f: 0xF0, d: Uint8Array.from(d) }; }
};
const text = function (t, m, s) { return E.meta(t, m, Array.from(Buffer.from(s, 'latin1'))); };
const tempo = function (t, bpm) { const us = Math.round(60e6 / bpm); return E.meta(t, 0x51, [(us >> 16) & 255, (us >> 8) & 255, us & 255]); };
const tsig = function (t, nn, den) { return E.meta(t, 0x58, [nn, Math.round(Math.log2(den)), 24, 8]); };
function note(ev, t, d, c, p, v) { ev.push(E.on(t, c, p, v), E.off(t + d, c, p)); }

function parsed(tracks, opts) {
  opts = opts || {};
  return W.midi.parse(W.midi.write({
    format: tracks.length > 1 ? 1 : 0, ppq: opts.ppq || PPQ,
    tracks: tracks.map(function (events) { return { events: events, endTick: opts.endTick || 0 }; })
  }));
}
function analyze(tracks, opts) { return W.midi.analyze(parsed(tracks, opts)); }
function bar(n, nn) { return n * (nn || 4) * PPQ; }

// ---- the 12 album files -------------------------------------------------------------------------------------------
// Ground truth from the generator that made the album. Tracks 5 and 9 are modal by design (B lydian, B dorian) and are read
// as the major key that shares their seven notes; track 8 is F# minor.
const TRUTH = [
  { key: 'D major', bpb: 4, sub: 4, layers: 8, sections: 16 }, { key: 'A major', bpb: 4, sub: 2, layers: 8, sections: 18 },
  { key: 'E dorian', bpb: 4, sub: 2, layers: 9, sections: 14 }, { key: 'G major', bpb: 4, sub: 2, layers: 10, sections: 21 },
  { key: 'F# major', bpb: 3, sub: 2, layers: 11, sections: 17 }, { key: 'C# minor', bpb: 4, sub: 2, layers: 10, sections: 12 },
  { key: 'F# major', bpb: 4, sub: 3, layers: 9, sections: 10 }, { key: 'F# minor', bpb: 4, sub: 2, layers: 8, sections: 15 },
  { key: 'A major', bpb: 4, sub: 2, layers: 9, sections: 14 }, { key: 'C minor', bpb: 3, sub: 2, layers: 8, sections: 18, drums: false },
  { key: 'E major', bpb: 4, sub: 2, layers: 10, sections: 13 }, { key: 'A minor', bpb: 4, sub: 2, layers: 13, sections: 15 }
];
const infos = h.samples().map(function (f) { return W.midi.analyze(W.midi.parse(f.bytes)); });

test('album files: the beat grid, bars, events and layers are well formed', function () {
  infos.forEach(function (info, i) {
    const name = 'track ' + (i + 1);
    for (let b = 1; b < info.beats.length; b++) assert.ok(info.beats[b] > info.beats[b - 1], name + ' beats increase');
    assert.ok(info.beats[info.beats.length - 1] >= info.dur - 1e-6, name + ' grid covers the music');
    let beat = 0;
    info.bars.forEach(function (br, k) {
      assert.equal(br.beat, beat, name + ' bar ' + k + ' starts where the last ended');
      assert.ok(br.t1 > br.t0, name + ' bar has length');
      beat += br.n;
    });
    assert.equal(beat, info.beats.length - 1, name + ' bars use every beat');
    for (let k = 1; k < info.ev.n; k++) assert.ok(info.ev.t[k] >= info.ev.t[k - 1], name + ' events sorted');
    const ids = new Set();
    info.layers.forEach(function (L) {
      assert.ok(!ids.has(L.id), name + ' unique layer id ' + L.id);
      ids.add(L.id);
      for (let k = 1; k < L.n; k++) assert.ok(L.t[k] >= L.t[k - 1], name + ' ' + L.id + ' notes sorted');
    });
    for (let k = 1; k < info.chords.length; k++) assert.equal(info.chords[k][0], info.chords[k - 1][1], name + ' chords are contiguous');
    assert.equal(info.warnings.length, 0, name);
  });
});

test('album files: meter, groove, key, layers and sections match the generator', function () {
  infos.forEach(function (info, i) {
    const T = TRUTH[i], name = 'track ' + (i + 1);
    assert.equal(info.bpb, T.bpb, name + ' beats per bar');
    assert.equal(info.subdiv, T.sub, name + ' subdivision');
    assert.equal(info.key.name, T.key, name + ' key');
    assert.equal(info.layers.length, T.layers, name + ' layers');
    assert.equal(info.sections.length, T.sections, name + ' sections');
    assert.equal(info.layers.some(function (L) { return L.drum; }), T.drums !== false, name + ' drum layer');
    assert.ok(info.layers.every(function (L) { return L.src === 'program' || L.src === 'drums'; }), name + ' instruments come from program changes');
  });
  assert.ok(Math.abs(infos[1].swing - 0.62) < 0.03, 'Summer-Heat is swung');
  assert.ok(Math.abs(infos[7].swing - 0.57) < 0.03, 'Rain-Clouds is lightly swung');
  assert.equal(infos[6].swing, 0.5, 'triplets are not swing');
});

test('album files: markers become sections, AMBIENCE markers become cues', function () {
  infos.forEach(function (info, i) {
    assert.ok(info.cues.length > 0, 'track ' + (i + 1) + ' has ambience cues');
    assert.ok(info.cues.every(function (c) { return /^AMBIENCE/.test(c.text); }));
    assert.ok(info.sections.every(function (s) { return !/^AMBIENCE/.test(s.label) && s.b0 % 8 === 0; }), 'track ' + (i + 1) + ' sections start on 8-bar phrases');
    assert.equal(info.sections[0].b0, 0);
    assert.ok(info.sections.every(function (s, k) { return k === 0 || s.b0 > info.sections[k - 1].b0; }));
  });
});

test('album files: without markers, novelty finds most section starts and few false ones', function () {
  let hit = 0, truth = 0, mine = 0;
  h.samples().forEach(function (f, i) {
    const song = W.midi.parse(f.bytes);
    song.tracks.forEach(function (tr) { tr.events = tr.events.filter(function (e) { return !(e.s === 0xFF && (e.m === 6 || e.m === 7)); }); });
    const found = W.midi.analyze(song).sections.map(function (s) { return s.b0; }).filter(function (b) { return b > 0; });
    const real = infos[i].sections.map(function (s) { return s.b0; }).filter(function (b) { return b > 0; });
    real.forEach(function (b) { if (found.some(function (x) { return Math.abs(x - b) <= 1; })) hit++; });
    truth += real.length; mine += found.length;
  });
  assert.ok(hit / truth >= 0.65, 'recall ' + hit + '/' + truth);
  assert.ok(hit / mine >= 0.8, 'precision ' + hit + '/' + mine);
});

// ---- grid ---------------------------------------------------------------------------------------------------------
test('a time-signature change reshapes the bars (4/4 then 3/4)', function () {
  const conductor = [tempo(0, 120), tsig(0, 4, 4), tsig(bar(4), 3, 4)];
  const mel = [];
  for (let b = 0; b < 4; b++) for (let k = 0; k < 4; k++) note(mel, bar(b) + k * PPQ, PPQ, 0, 60 + k);
  for (let b = 0; b < 4; b++) for (let k = 0; k < 3; k++) note(mel, bar(4) + b * 3 * PPQ + k * PPQ, PPQ, 0, 60 + k);
  const info = analyze([conductor, mel]);
  assert.equal(info.meters.length, 2);
  assert.equal(info.meters[1].num, 3);
  assert.equal(info.bars[3].n, 4);
  assert.equal(info.bars[4].n, 3);
  assert.equal(info.bars[5].tick, bar(4) + 3 * PPQ);
});

test('6/8 is counted in dotted-quarter beats', function () {
  const mel = [];
  for (let b = 0; b < 4; b++) for (let k = 0; k < 6; k++) note(mel, b * 6 * (PPQ / 2) + k * (PPQ / 2), PPQ / 2, 0, 60 + (k % 3));
  const info = analyze([[tempo(0, 90), tsig(0, 6, 8)], mel]);
  assert.equal(info.bars[0].n, 2);
  assert.equal(info.beatTick[1], PPQ * 1.5);
  assert.equal(info.bars[1].tick, 6 * (PPQ / 2));
  assert.equal(info.subdiv, 3);
});

test('tempo changes are reflected in bar times and statistics', function () {
  const mel = [];
  for (let b = 0; b < 5; b++) note(mel, bar(b), PPQ * 3, 0, 60);
  const info = analyze([[tempo(0, 120), tempo(bar(2), 60)], mel]);
  assert.ok(Math.abs(info.tempo.max - 120) < 1e-6 && Math.abs(info.tempo.min - 60) < 1e-6);
  assert.equal(info.tempo.changes, 1);
  assert.ok(Math.abs(info.bars[2].t0 - 4) < 1e-6);
  assert.ok(Math.abs(info.bars[3].t0 - 8) < 1e-6);
});

test('a file without notes still yields one empty layer and no crash', function () {
  const info = analyze([[tempo(0, 100)]]);
  assert.equal(info.empty, true);
  assert.equal(info.layers.length, 1);
  assert.ok(info.warnings.some(function (w) { return /no notes/.test(w); }));
  assert.ok(info.dur > 0 && info.bars.length >= 1 && info.chords.length >= 0);
});

test('SMPTE files analyse with a duration measured in seconds', function () {
  const bytes = h.rawFile(0, 0, [[0x00, 0x90, 60, 90, 0x87, 0x68, 0x80, 60, 0, 0x00, 0xFF, 0x2F, 0]]);
  bytes[12] = 0xE7; bytes[13] = 40;                       // 25 fps x 40 ticks = 1000 ticks per second; note lasts 1000 ticks
  const info = W.midi.analyze(W.midi.parse(bytes));
  assert.equal(info.smpte, true);
  assert.ok(info.dur >= 1 && info.dur < 3, 'duration ' + info.dur);
});

test('the lead layer is the melody on top, never the bass line or the drums', function () {
  infos.forEach(function (info, i) {
    const L = info.layers[info.lead];
    assert.ok(!L.drum && L.avgPitch >= 54, 'file ' + (i + 1) + ' lead ' + L.id + ' avg pitch ' + L.avgPitch);
  });
  // a busy bass under a sparse tune in the register above: the tune is the lead
  const bass = [], tune = [];
  for (let b = 0; b < 16; b++) for (let s = 0; s < 8; s++) note(bass, b * bar(1) + s * PPQ / 2, PPQ / 2, 1, 36 + (s % 3) * 2, 90);
  for (let b = 0; b < 16; b++) { note(tune, b * bar(1), PPQ, 0, 72 + (b % 5), 90); note(tune, b * bar(1) + 2 * PPQ, PPQ, 0, 74, 90); }
  const info = analyze([[tempo(0, 120), tsig(0, 4, 4)].concat(bass, tune)]);
  assert.equal(info.layers[info.lead].ch, 0);
  assert.equal(analyze([[tempo(0, 100)]]).lead, 0);
});

// ---- instruments --------------------------------------------------------------------------------------------------
test('instrument detection: program changes, names, bass register, defaults and drums', function () {
  const line = function (c, pitches, extra) {
    const ev = (extra || []).slice();
    pitches.forEach(function (p, i) { note(ev, i * PPQ, PPQ, c, p); });
    return ev;
  };
  const run = function (n, base) { const a = []; for (let i = 0; i < n; i++) a.push(base + (i % 5)); return a; };
  const majority = line(1, run(22, 64), [E.pc(0, 1, 40)]);
  majority.push(E.pc(20 * PPQ, 1, 56));                        // the last two notes switch instrument
  const guitar = line(0, run(20, 60), [E.pc(0, 0, 24)]);
  const named = line(2, run(16, 72), [text(0, 0x03, 'Violin')]);
  const bassy = line(3, [36, 38, 40, 41, 43, 41, 40, 38], []);
  const chords = []; for (let b = 0; b < 4; b++) { [72, 76, 79].forEach(function (p) { note(chords, bar(b), bar(1), 4, p); }); }
  const drums = []; for (let k = 0; k < 16; k++) note(drums, k * PPQ, PPQ / 4, 9, k % 2 ? 38 : 36);
  const info = analyze([[tempo(0, 120)], guitar, majority, named, bassy, chords, drums]);
  const by = function (ch) { return info.layers.filter(function (L) { return L.ch === ch; })[0]; };
  assert.equal(by(0).gm, 24); assert.equal(by(0).src, 'program');
  assert.equal(by(1).gm, 40); assert.equal(by(1).src, 'program'); assert.equal(by(1).programs.length, 2);
  assert.equal(by(2).gm, 40); assert.equal(by(2).src, 'name'); assert.equal(by(2).guess, true);
  assert.equal(by(3).gm, 33); assert.equal(by(3).src, 'register');
  assert.equal(by(4).gm, 0); assert.equal(by(4).src, 'default'); assert.equal(by(4).guess, false);
  assert.equal(by(9).drum, true); assert.equal(by(9).id, 'drums');
  assert.equal(info.layers[info.layers.length - 1].drum, true, 'drums sort last');
  assert.equal(info.channels[2].gm, 40);
  assert.equal(info.channels[5], null);
});

test('a GS rhythm-part SysEx turns an ordinary channel into a drum layer', function () {
  const mk = function (withSysex) {
    const ev = withSysex ? [E.sysex(0, [0x41, 0x10, 0x42, 0x12, 0x40, 0x14, 0x15, 0x02, 0x15, 0xF7])] : [];
    for (let k = 0; k < 12; k++) note(ev, k * PPQ, PPQ / 4, 3, k % 3 === 0 ? 36 : 42);
    return analyze([ev]);
  };
  assert.equal(mk(true).layers[0].drum, true);
  assert.equal(mk(false).layers[0].drum, false);
});

test('CC 123 ends sounding notes; unmatched notes end with the track', function () {
  const a = [E.on(0, 0, 60), E.cc(PPQ * 2, 0, 123, 0), E.on(PPQ * 3, 0, 64), E.off(PPQ * 3 + 100, 0, 64)];
  const infoA = analyze([[tempo(0, 120)], a], { endTick: PPQ * 4 });
  const L = infoA.layers[0];
  assert.ok(Math.abs(L.du[0] - 1) < 1e-3, 'CC123 closes the first note after one second: ' + L.du[0]);
  const b = [E.on(0, 0, 60)];
  const infoB = analyze([[tempo(0, 120)], b], { endTick: PPQ * 4 });
  assert.ok(Math.abs(infoB.layers[0].du[0] - 2) < 1e-3, 'an open note lasts until the end of the track: ' + infoB.layers[0].du[0]);
});

test('the same channel on two tracks stays two layers', function () {
  const mk = function (p0) { const ev = []; for (let k = 0; k < 8; k++) note(ev, k * PPQ, PPQ, 0, p0 + k); return ev; };
  const info = analyze([[tempo(0, 120)], mk(60), mk(48)]);
  assert.equal(info.layers.length, 2);
  assert.deepEqual(info.layers.map(function (L) { return L.ti; }), [1, 2]);
  assert.notEqual(info.layers[0].id, info.layers[1].id);
});

// ---- theory -------------------------------------------------------------------------------------------------------
test('chords and key are read from the notes (C Am F G in C major)', function () {
  const pad = [E.pc(0, 0, 48)], bass = [E.pc(0, 1, 33)];
  const prog = [[48, 60, 64, 67], [45, 57, 60, 64], [41, 53, 57, 60], [43, 55, 59, 62]];
  for (let rep = 0; rep < 4; rep++) {
    prog.forEach(function (ch, k) {
      const t = bar(rep * 4 + k);
      ch.slice(1).forEach(function (p) { note(pad, t, bar(1), 0, p); });
      note(bass, t, bar(1), 1, ch[0]);
    });
  }
  [60, 64, 67].forEach(function (p) { note(pad, bar(16), bar(1), 0, p); });
  note(bass, bar(16), bar(1), 1, 48);
  const info = analyze([[tempo(0, 100)], pad, bass]);
  assert.deepEqual(info.chords.slice(0, 4).map(function (c) { return c[2]; }), ['C', 'Am', 'F', 'G']);
  assert.deepEqual(info.chords.slice(0, 4).map(function (c) { return c[6]; }), ['1', '6m', '4', '5']);
  assert.deepEqual(info.key.scale, [0, 2, 4, 5, 7, 9, 11]);
  assert.equal(info.key.name, 'C major');
  assert.equal(info.key.src, 'estimate');
});

test('a key signature wins unless the music says otherwise, and the file without one falls back to C major', function () {
  const mel = [];
  [62, 64, 66, 67, 69, 71, 73, 74].forEach(function (p, k) { note(mel, k * PPQ, PPQ, 0, p); });
  const withSig = analyze([[tempo(0, 120), E.meta(0, 0x59, [2, 0])], mel]);
  assert.equal(withSig.key.name, 'D major');
  assert.equal(withSig.key.src, 'meta');
  assert.equal(withSig.key.names[6], 'F#');
  const none = analyze([[tempo(0, 120)], [E.pc(0, 0, 0)]]);
  assert.equal(none.key.src, 'none');
  assert.equal(none.key.name, 'C major');
});

test('groove: straight eighths, swing, sixteenths and triplets', function () {
  const groove = function (offsets) {
    const ev = [];
    for (let b = 0; b < 8; b++) for (let k = 0; k < 4; k++) offsets.forEach(function (o, j) { note(ev, bar(b) + k * PPQ + Math.round(o * PPQ), 60, 0, 60 + j); });
    return analyze([[tempo(0, 100)], ev]);
  };
  const straight = groove([0, 0.5]);
  assert.equal(straight.subdiv, 2); assert.equal(straight.swing, 0.5);
  const swung = groove([0, 0.62]);
  assert.equal(swung.subdiv, 2); assert.ok(Math.abs(swung.swing - 0.62) < 0.02, 'swing ' + swung.swing);
  assert.equal(groove([0, 0.25, 0.5, 0.75]).subdiv, 4);
  const trip = groove([0, 1 / 3, 2 / 3]);
  assert.equal(trip.subdiv, 3); assert.equal(trip.swing, 0.5);
});

test('markers name the sections', function () {
  const mel = [];
  for (let b = 0; b < 12; b++) note(mel, bar(b), bar(1), 0, 60 + (b % 4));
  const info = analyze([[tempo(0, 120), text(0, 6, 'Verse'), text(bar(4), 6, 'Chorus'), text(bar(8), 6, 'Outro'), text(bar(6), 7, 'cue only')], mel]);
  assert.deepEqual(info.sections.map(function (s) { return s.label; }), ['Verse', 'Chorus', 'Outro']);
  assert.deepEqual(info.sections.map(function (s) { return s.b0; }), [0, 4, 8]);
  assert.equal(info.cues.length, 1);
  assert.equal(info.cues[0].text, 'cue only');
});

test('General MIDI tables are complete', function () {
  assert.equal(W.gm.names.length, 128);
  assert.equal(W.gm.ids.length, 128);
  W.gm.ids.forEach(function (id, i) { assert.ok(id && id.length <= 8, 'id ' + i + ' ' + id); });
  assert.equal(W.gm.guess('Violin'), 40);
  assert.equal(W.gm.guess('Electric Bass'), 33);
  assert.ok(W.gm.guess('Drums') < 0);
  assert.equal(W.gm.guess('qwertyuiop'), -1);
  assert.equal(W.gm.drumName(38).length > 0, true);
});
