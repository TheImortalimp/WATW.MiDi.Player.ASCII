/* Application state and documents, without any DOM (so Node can exercise them).
   W.doc.fromBytes(bytes, name, path) -> doc   parse + analyse a .mid file (throws an Error with a readable message)
   W.doc.fromSong(song, {title, kind, minEnd}) -> doc
   W.doc.reanalyse(doc) -> doc                 after the song was edited
   doc = {kind: 'file'|'new', title, fileName, path, bytes, song, info, minEnd, dirty}
   W.makeState() -> S   the single state object every panel reads (S.M = model of the open document, S.pos = playback time) */
(function (W) {
  'use strict';
  const U = W.u, clamp = U.clamp;

  function analyse(song, minEnd) {
    return W.midi.analyze(song, minEnd ? { minEnd: minEnd } : undefined);
  }

  W.doc = {
    fromBytes: function (bytes, name, path) {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      let song;
      try { song = W.midi.parse(u8); } catch (e) { throw new Error('"' + (name || 'file') + '" is not a readable MIDI file (' + ((e && e.message) || e) + ')'); }
      if (!song.tracks.length) throw new Error('"' + (name || 'file') + '" holds no MIDI tracks');
      return {
        kind: 'file', title: W.banner.titleOf(name || 'untitled'), fileName: name || 'untitled.mid', path: path || '', bytes: u8, song: song,
        info: analyse(song, 0), minEnd: 0, dirty: false
      };
    },
    fromSong: function (song, o) {
      o = o || {};
      const title = o.title || 'Untitled';
      return {
        kind: o.kind || 'new', title: title, fileName: (o.fileName || title) + (/\.(mid|midi|kar|rmi)$/i.test(o.fileName || '') ? '' : '.mid'), path: '', bytes: null, song: song,
        info: analyse(song, o.minEnd || 0), minEnd: o.minEnd || 0, dirty: !!o.dirty
      };
    },
    reanalyse: function (doc) {
      doc.info = analyse(doc.song, doc.minEnd);
      return doc;
    }
  };

  W.makeState = function () {
    const S = {
      doc: null, M: null, info: null, title: '', kind: 'file',
      pos: 0, playing: false, loop: false, vol: 0.8, dirtyUntil: 0, A: W.silent,
      mute: [], solo: [], act: [], aud: [], lvl: new Float32Array(0), hits: [],
      pressed: new Int8Array(128), live: new Uint8Array(128), chrT: new Float32Array(12), chr: new Float32Array(12),
      roll: { lo: null, hi: null }, trkPage: 0, sg: null, snap: W.silent.makeSnap(),
      at: null, anySolo: false, nAct: 0, nLayAct: 0, audioInfo: '', liveInfo: '', pencil: false, rec: null, metro: false,
      listeners: []
    };

    // open (or replace) a document; keep = keep the position and the mute/solo choices of layers that still exist
    S.setDoc = function (doc, keep) {
      const oldMute = S.mute, oldSolo = S.solo, oldPos = S.pos;
      S.doc = doc;
      S.info = doc.info;
      S.title = doc.title;
      S.kind = doc.kind;
      S.M = W.model.build(doc.info);
      const nl = S.M.layers.length;
      S.mute = new Array(nl).fill(false);
      S.solo = new Array(nl).fill(false);
      if (keep) for (let i = 0; i < nl && i < oldMute.length; i++) { S.mute[i] = !!oldMute[i]; S.solo[i] = !!oldSolo[i]; }
      S.aud = new Array(nl).fill(true);
      S.act = S.M.layers.map(function () { return []; });
      S.lvl = new Float32Array(nl);
      S.hits = [];
      S._map = S._dn = S._db = S._dur = null;
      if (!keep) { S.roll = { lo: null, hi: null }; S.trkPage = 0; }
      S.sg = null;
      S.pos = keep ? clamp(oldPos, 0, S.M.total - 0.05) : 0;
      S.pressed.fill(0);
      if (!keep) S.chr.fill(0);
      W.prep(S);
      S.touch();
      return S;
    };
    S.closeDoc = function () {
      if (S.A && S.playing) { S.A.stop(); }
      S.playing = false;
      S.doc = S.M = S.info = null;
      S.title = '';
      S.pos = 0;
      S.pressed.fill(0);
    };

    S.touch = function () { S.dirtyUntil = (typeof performance !== 'undefined' ? performance.now() : 0) + 1600; };

    S.play = function () {
      if (S.playing || !S.M) return;
      S.A.play(S.pos);
      S.playing = true;
      S.touch();
      S.emit('transport');
    };
    S.pause = function () {
      if (!S.playing) return;
      S.pos = S.A.now();
      S.A.pause();
      S.playing = false;
      S.touch();
      S.emit('transport');
    };
    S.stop = function () {
      S.A.stop();
      S.playing = false;
      S.pos = 0;
      S.sg = null;
      if (S.M) W.prep(S);
      S.touch();
      S.emit('transport');
    };
    S.seek = function (t) {
      if (!S.M) return;
      t = clamp(t, 0, Math.max(0, S.M.total - 0.05));
      S.pos = t;
      if (S.sg) S.sg.cols.length = 0;
      S.A.seek(t);
      W.prep(S);
      S.touch();
    };
    S.tick = function () {
      if (!S.playing || !S.M) return;
      S.pos = S.A.now();
      if (S.pos >= S.M.total) {
        if (S.loop) S.seek(0);
        else { S.stop(); }
      }
    };
    const audChanged = function () { W.prep(S); S.A.audibleChanged(S); S.touch(); };
    S.toggleMute = function (li) { S.mute[li] = !S.mute[li]; audChanged(); };
    S.toggleSolo = function (li) { S.solo[li] = !S.solo[li]; audChanged(); };
    S.setVol = function (v) { S.vol = clamp(Math.round(v * 20) / 20, 0, 1); S.A.setVolume(S.vol); S.touch(); S.emit('volume'); };
    S.setLoop = function (b) { S.loop = !!b; S.emit('transport'); };

    S.on = function (fn) { S.listeners.push(fn); return function () { const i = S.listeners.indexOf(fn); if (i >= 0) S.listeners.splice(i, 1); }; };
    S.emit = function (what) { S.listeners.slice().forEach(function (fn) { try { fn(what, S); } catch (e) { /* a broken listener must not stop playback */ } }); };

    return S;
  };
})(window.W = window.W || {});
