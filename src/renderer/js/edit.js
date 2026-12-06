/* Editing and live playing: the pencil, recorded takes, undo and redo, renaming. Only a project that was started from scratch
   (doc.kind === 'new') can be edited; a loaded file is copied first (E.copy). No DOM in here, so Node can run it.
   W.edit.attach(S) adds   S.edit   the editor settings and the undo stacks
                           S.input(s, c, a, b)   one live MIDI message: sounds, lights the keyboard and is recorded while REC is armed */
(function (W) {
  'use strict';
  const C = W.compose, clamp = W.u.clamp, DEPTH = 60;

  W.edit = {
    attach: function (S) {
      // grid: index into C.GRIDS (2 = 1/16 notes); target: the channel (0..15) of the pencil and of everything played live
      const E = S.edit = { grid: 2, target: 0, vel: 96, quant: true, undo: [], redo: [] };

      const can = E.can = function () { return !!(S.doc && S.doc.kind === 'new'); };
      const gridTicks = function (song) { return C.gridTicks(song, C.GRIDS[clamp(E.grid, 0, C.GRIDS.length - 1)].div); };
      const reload = function () { if (S.A.reload) S.A.reload(S.M); else S.A.load(S.M); };
      const snap = function () { return { tracks: C.snapshot(S.doc.song), minEnd: S.doc.minEnd }; };
      // The engines learn the song's instruments when they are set up. A change of instrument while the song plays only reaches them
      // when they are set up again; with the transport stopped, reload() does that already.
      const heardInstruments = function () { return JSON.stringify(C.instruments(S.doc.song)); };
      const instrumentsChanged = function (was) { if (S.playing && S.A.refresh && heardInstruments() !== was) S.A.refresh(); };

      // the song was changed: analyse it again and tell the audio, keeping the position and the mute / solo choices
      E.commit = function () {
        const doc = S.doc, song = doc.song, bar = C.barTicks(song);
        doc.minEnd = Math.max(doc.minEnd || 0, (Math.floor(C.lastTick(song) / bar) + 2) * bar);
        doc.dirty = true;
        W.doc.reanalyse(doc);
        S.setDoc(doc, true);
        reload();
        S.emit('edit');
      };

      // runs fn(song) as one undo step; fn returns false when it changed nothing
      E.apply = function (fn) {
        if (!can()) return false;
        const before = snap(), was = heardInstruments();
        const res = fn(S.doc.song);
        if (res === false || res === null) return false;
        E.undo.push(before);
        if (E.undo.length > DEPTH) E.undo.shift();
        E.redo.length = 0;
        E.commit();
        instrumentsChanged(was);
        return true;
      };

      const restore = function (s) {
        const doc = S.doc, was = heardInstruments();
        C.restore(doc.song, s.tracks);
        C.setTitle(doc.song, doc.title);
        doc.minEnd = s.minEnd;
        doc.dirty = true;
        W.doc.reanalyse(doc);
        S.setDoc(doc, true);
        reload();
        instrumentsChanged(was);
        S.emit('edit');
      };
      E.undoStep = function () {
        if (!can() || !E.undo.length) return false;
        E.redo.push(snap());
        restore(E.undo.pop());
        return true;
      };
      E.redoStep = function () {
        if (!can() || !E.redo.length) return false;
        E.undo.push(snap());
        restore(E.redo.pop());
        return true;
      };
      E.resetHistory = function () { E.undo.length = 0; E.redo.length = 0; };

      // a short sound so a drawn note can be heard before the song is played
      E.audition = function (pitch, ch) {
        const A = S.A;
        if (!A || !A.liveEvent) return;
        ch = ch === undefined ? E.target : ch;
        A.liveEvent(0x90, ch, pitch, E.vel);
        if (typeof setTimeout === 'function') setTimeout(function () { A.liveEvent(0x80, ch, pitch, 0); }, 260);
      };

      // A click toggles one note. A drag draws through the release cell, in either direction.
      E.pencil = function (sec, pitch, endSec) {
        if (!can() || !(sec > -1e-9) || pitch < 0 || pitch > 127) return null;
        let res = null;
        E.apply(function (song) {
          const tm = W.midi.tempoMap(song), t = tm.toTick(Math.max(0, sec)), g = gridTicks(song);
          const hit = endSec === undefined && C.noteAt(song, t, pitch, -1);
          if (hit) { C.removeNote(song, hit); res = { removed: hit }; return true; }
          const end = endSec === undefined ? t : tm.toTick(Math.max(0, endSec));
          const cell = function (tick) { return Math.floor(tick / g + 1e-6) * g; };
          res = { added: C.addNote(song, { t: cell(Math.min(t, end)), dur: Math.abs(cell(end) - cell(t)) + g, pitch: pitch, vel: E.vel, ch: E.target }) };
          return true;
        });
        if (res && res.added) E.audition(pitch, res.added.ch);
        if (res) {
          const at = S.M.at(sec), n = S.M.nn(pitch);
          E.last = (res.added ? 'added ' : 'removed ') + n + ' at bar ' + (at.bar + 1) + ', beat ' + (at.inBar + 1);
          S.emit('note');
        }
        return res;
      };

      // ---- live input and recording
      S.input = function (s, c, a, b) {
        const st = s & 0xF0, ch = clamp(E.target, 0, 15);
        if (st === 0x90 || st === 0x80) S.live[a & 127] = st === 0x90 && b > 0 ? b : 0;
        if (S.A.liveEvent) S.A.liveEvent(st, ch, a, b);
        const r = S.rec;
        if (r && can()) {
          if (!S.playing && S.M) S.play();
          r.evs.push({ sec: S.A.now(), s: st, c: ch, a: a, b: b || 0 });
        }
        S.touch();
      };
      // lets go of every key that is held on the computer or a device
      E.release = function () {
        for (let k = 0; k < 128; k++) {
          if (S.live[k]) { S.live[k] = 0; if (S.A.liveEvent) S.A.liveEvent(0x80, E.target, k, 0); }
        }
        S.touch();
      };

      // REC: the first note that is played starts the transport, and the take is merged in when it stops
      E.arm = function (on) {
        if (on && !can()) return false;
        if (!on && S.rec) E.takeDone(S.playing ? S.A.now() : undefined);
        S.rec = on ? { evs: [] } : null;
        S.touch();
        S.emit('rec');
        return !!S.rec;
      };
      // merges what was played into the project as one undo step. endSec (song time) releases notes that are still held.
      E.takeDone = function (endSec) {
        const r = S.rec;
        if (!r || !r.evs.length || !can()) { if (r) r.evs = []; return null; }
        const evs = r.evs;
        r.evs = [];
        let res = null;
        E.apply(function (song) {
          res = C.addTake(song, evs, { ch: E.target, grid: E.quant ? gridTicks(song) : 0, endSec: endSec, minDur: Math.max(1, Math.round(song.ppq / 16)) });
          return !!res;
        });
        return res;
      };

      // ---- titles and copies
      E.rename = function (title) {
        const doc = S.doc;
        if (!doc || doc.kind !== 'new') return null;
        title = C.cleanTitle(title);
        C.setTitle(doc.song, title);
        doc.title = title;
        doc.fileName = C.fileSafe(title) + '.mid';
        doc.dirty = true;
        W.doc.reanalyse(doc);
        S.setDoc(doc, true);
        S.emit('edit');
        return title;
      };
      // an editable project made from the open file; the file itself is never changed. What was chosen in the instrument rack
      // for listening to the file becomes part of the copy.
      E.copy = function () {
        const doc = S.doc;
        if (!doc) return null;
        const song = W.midi.parse(W.midi.write(doc.song));
        const rack = S.A && S.A.rack;
        if (rack) rack.forEach(function (r, ch) { if (r.prog >= 0) C.setInstrument(song, ch, { prog: r.prog, bank: r.bank, lsb: r.lsb }); });
        return W.doc.fromSong(song, { kind: 'new', title: doc.title, fileName: C.fileSafe(doc.title) + '.mid', minEnd: doc.info.endTick, dirty: true });
      };

      // the instrument of a channel for the whole song, as one undo step (o = {prog, bank, lsb})
      E.setInstrument = function (ch, o) {
        return E.apply(function (song) { C.setInstrument(song, ch, o); return true; });
      };

      return E;
    }
  };
})(window.W = window.W || {});
