/* Panels in windows of their own.
   The main window (the host) and every extra window (a satellite: it shows some panels of the same document) talk over a BroadcastChannel,
   so no server and no shared memory are needed. The host owns the document, the transport and the sound; a satellite owns only its view
   (zoom, tracker page) and sends commands.

   host -> all         hello {rev, has}   doc {rev, fresh, name, title, kind, minEnd, bytes}   close {rev}   tick {rev, has, pos, playing, ...}
                       snap {spec, wl, wr}   dock {to}   bye
   satellite -> host   join {panels, snap}   find   need   cmd {c, v}   bye

   Every message is {ver: 1, t: type, hid: id of the host, sid: id of the satellite, ...}. A satellite listens to its own host only and a host
   to the satellites that joined with its id. A command is checked before it is used: a satellite can seek, play, pause, stop, mute and solo
   a layer, set the volume and the loop mode, and nothing else.

   Nothing here touches the DOM. The channel (postMessage / onmessage, like BroadcastChannel) and the clock (milliseconds) are passed in,
   so Node runs a host and a satellite against each other in the tests.

   new W.sync.Host(S, {channel, now, hid, doc(S) -> Uint8Array, act: {play, pause, stop}, stale(), onSats(list)})
       .step()                 every 40 ms while satellites exist: forgets silent ones, sends the state and the analyser data
       .docOpened()  .docEdited()  .docClosed()  .list()  .count()  .dock(sid)  .drop(sid)  .stop()
   new W.sync.Remote(S, {channel, now, sid, hid, panels, snap, onDoc(fresh), onClose(), onStatus(status), onDock(), onError(msg)})
       .step()  .retry()  .leave()   and S itself becomes a mirror of the host (S.play, S.seek ... send commands)
   W.sync.newId()  W.sync.CHANNEL  W.sync.TIMES */
(function (W) {
  'use strict';
  const VER = 1;
  const TIMES = {
    satLive: 4000,   // a satellite that was silent this long is gone (it says it is there every second)
    hostLost: 3500,  // a satellite that has not heard its host this long looks for a host
    join: 1000, find: 2000, need: 1000,
    tickPlay: 90, tickIdle: 1000, snapEvery: 40, snapTail: 1500, docDelay: 200, hold: 300
  };
  const ID_RE = /^[a-z0-9]{4,24}$/, PANEL_RE = /^[a-z0-9]{1,16}$/;
  const NBIN = 2048, MAX_DOC = 32 * 1024 * 1024;
  const scratch = new Uint8Array(128);

  const clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };
  const newId = function () { return (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)).slice(-12); };
  const valid = function (m) { return !!m && typeof m === 'object' && m.ver === VER && typeof m.t === 'string'; };
  const num = function (x) { return typeof x === 'number' && isFinite(x); };
  const post = function (ch, m) { m.ver = VER; try { ch.postMessage(m); return true; } catch (e) { return false; } };
  const cleanPanels = function (list) {
    return Array.isArray(list) ? list.filter(function (p) { return typeof p === 'string' && PANEL_RE.test(p); }).slice(0, 8) : [];
  };
  const noop = function () {};

  // ================================================================ the host (the main window)
  function Host(S, o) {
    const H = this;
    H.S = S;
    H.o = o || {};
    H.ch = H.o.channel;
    H.now = H.o.now || function () { return Date.now(); };
    H.hid = H.o.hid && ID_RE.test(H.o.hid) ? H.o.hid : newId();
    H.sats = {};
    H.has = !!S.doc;
    H.rev = 0;
    H.due = null;                  // {at, fresh}: a doc message is to be sent
    H.lastTick = -1e9; H.sig = ''; H.force = true;
    H.lastSnap = -1e9; H.snapUntil = 0; H.snap = null; H.snapA = null;
    H.ch.onmessage = function (ev) { H.onmsg(ev && ev.data); };
    H.send({ t: 'hello', rev: H.rev, has: H.has });
  }

  Host.prototype.send = function (m) { m.hid = this.hid; return post(this.ch, m); };
  Host.prototype.count = function () { return Object.keys(this.sats).length; };
  Host.prototype.list = function () {
    const H = this;
    return Object.keys(H.sats).map(function (id) { return { sid: id, panels: H.sats[id].panels.slice(), snap: H.sats[id].snap }; });
  };
  Host.prototype.changed = function () {
    if (this.o.onSats) { try { this.o.onSats(this.list()); } catch (e) { /* the caller's problem must not stop the protocol */ } }
  };

  Host.prototype.onmsg = function (m) {
    const H = this;
    if (!valid(m)) return;
    const now = H.now();
    if (m.t === 'find') {
      if (typeof m.sid === 'string' && ID_RE.test(m.sid)) H.send({ t: 'hello', rev: H.rev, has: H.has, to: m.sid });
      return;
    }
    if (m.hid !== H.hid || typeof m.sid !== 'string' || !ID_RE.test(m.sid)) return;
    let s = H.sats[m.sid];
    switch (m.t) {
      case 'join': {
        const panels = cleanPanels(m.panels), snap = !!m.snap;
        if (!panels.length) return;
        const fresh = !s;
        if (!s) s = H.sats[m.sid] = { panels: panels, snap: snap, last: now };
        const same = s.snap === snap && s.panels.join() === panels.join();
        s.last = now; s.panels = panels; s.snap = snap;
        if (fresh) {
          H.send({ t: 'hello', rev: H.rev, has: H.has, to: m.sid });
          H.sendDoc(m.sid, false);
          H.force = true;
        }
        if (fresh || !same) H.changed();
        break;
      }
      case 'need':
        if (s) { s.last = now; H.sendDoc(m.sid, false); }
        break;
      case 'cmd':
        if (s) { s.last = now; H.command(m.c, m.v); }
        break;
      case 'bye':
        if (s) { delete H.sats[m.sid]; H.changed(); }
        break;
      default: break;
    }
  };

  // what a satellite may ask for. Anything else, and any value of the wrong kind, is ignored.
  Host.prototype.command = function (c, v) {
    const H = this, S = H.S, a = H.o.act || {};
    if (c === 'vol') { if (num(v)) S.setVol(clamp(v, 0, 1)); H.force = true; return; }
    if (c === 'loop') { if (typeof v === 'boolean') S.setLoop(v); H.force = true; return; }
    if (!S.M) return;
    switch (c) {
      case 'seek': if (num(v)) S.seek(clamp(v, 0, S.M.total)); break;
      case 'play': if (a.play) a.play(); else S.play(); break;
      case 'pause': if (a.pause) a.pause(); else S.pause(); break;
      case 'stop': if (a.stop) a.stop(); else S.stop(); break;
      case 'mute': case 'solo': {
        const li = v && v.li;
        if (Number.isInteger(li) && li >= 0 && li < S.M.layers.length && typeof v.on === 'boolean') {
          const list = c === 'mute' ? S.mute : S.solo;
          if (!!list[li] !== v.on) { if (c === 'mute') S.toggleMute(li); else S.toggleSolo(li); }
        }
        break;
      }
      default: return;
    }
    H.force = true;
  };

  // the document: opened (fresh), edited (soon, the edits of a few moments go in one message) or closed
  Host.prototype.docOpened = function () {
    this.has = true;
    this.queue(true, 0);
  };
  Host.prototype.docEdited = function () {
    if (this.has) this.queue(false, TIMES.docDelay);
  };
  Host.prototype.docClosed = function () {
    this.has = false;
    this.due = null;
    this.rev++;
    this.force = true;
    this.send({ t: 'close', rev: this.rev });
  };
  Host.prototype.queue = function (fresh, delay) {
    const H = this, at = H.now() + delay;
    // nobody to tell: a satellite that joins later is given the document as it is then
    if (!H.count()) { H.due = null; H.rev++; return; }
    if (!H.due) H.due = { at: at, fresh: !!fresh };
    else { H.due.fresh = H.due.fresh || !!fresh; H.due.at = Math.min(H.due.at, at); }
    if (delay === 0 && H.count()) H.step();
  };

  Host.prototype.sendDoc = function (to, fresh) {
    const H = this, S = H.S, d = S.doc;
    if (!d || !H.has) return false;
    let bytes = null;
    try { bytes = H.o.doc ? H.o.doc(S) : null; } catch (e) { bytes = null; }
    if (!bytes) return false;
    return H.send({ t: 'doc', rev: H.rev, fresh: !!fresh, name: d.fileName, title: d.title, kind: d.kind, minEnd: d.minEnd || 0, bytes: bytes, to: to });
  };

  Host.prototype.tickMsg = function () {
    const H = this, S = H.S, live = [];
    if (S.live) for (let i = 0; i < 128; i++) if (S.live[i]) live.push(i, S.live[i]);
    return {
      t: 'tick', rev: H.rev, has: H.has, pos: S.playing ? S.A.now() : S.pos, playing: !!S.playing, loop: !!S.loop, vol: S.vol,
      mute: S.mute.slice(), solo: S.solo.slice(), live: live, ai: S.audioInfo || '', li: S.liveInfo || ''
    };
  };

  Host.prototype.sendSnap = function () {
    const H = this, S = H.S, A = S.A;
    if (!A || !A.makeSnap || !A.snapshot) return;
    if (!H.snap || H.snapA !== A) { H.snap = A.makeSnap(); H.snapA = A; }
    // a minimised main window draws nothing, so nothing has worked out who sounds now: do it here
    if (H.o.stale && H.o.stale() && W.prep) W.prep(S);
    A.snapshot(S, H.snap);
    const s = H.snap;
    H.send({ t: 'snap', ok: !!s.ok, fake: !!s.fake, sr: s.sr, spec: s.spec, wl: s.wl, wr: s.wr });
  };

  Host.prototype.step = function () {
    const H = this, S = H.S, now = H.now();
    let gone = false;
    Object.keys(H.sats).forEach(function (id) { if (now - H.sats[id].last > TIMES.satLive) { delete H.sats[id]; gone = true; } });
    if (gone) H.changed();
    if (!H.count()) { H.due = null; return; }
    if (H.due && now >= H.due.at) {
      const fresh = H.due.fresh;
      H.due = null;
      H.rev++;
      H.sendDoc(undefined, fresh);
      H.force = true;
    }
    if (S.M && H.o.stale && H.o.stale()) S.tick();
    const sig = JSON.stringify([H.rev, H.has, !!S.playing, !!S.playing ? 0 : S.pos, !!S.loop, S.vol, S.mute, S.solo, S.live ? Array.prototype.join.call(S.live, '') : '',
      S.audioInfo, S.liveInfo]);
    if (H.force || sig !== H.sig || (S.playing && now - H.lastTick >= TIMES.tickPlay) || now - H.lastTick >= TIMES.tickIdle) {
      H.sig = sig; H.force = false; H.lastTick = now;
      H.send(H.tickMsg());
    }
    const sats = H.sats;
    if (S.M && Object.keys(sats).some(function (id) { return sats[id].snap; })) {
      if (S.playing) H.snapUntil = now + TIMES.snapTail;
      if (now < H.snapUntil && now - H.lastSnap >= TIMES.snapEvery) { H.lastSnap = now; H.sendSnap(); }
    }
  };

  Host.prototype.dock = function (sid) { this.send({ t: 'dock', to: sid }); };
  Host.prototype.drop = function (sid) { if (this.sats[sid]) { delete this.sats[sid]; this.changed(); } };
  Host.prototype.stop = function () {
    this.send({ t: 'bye' });
    this.sats = {};
    try { this.ch.close(); } catch (e) { /* closed already */ }
  };

  // ================================================================ the satellite (a window with some panels)
  function Remote(S, o) {
    const R = this;
    R.S = S;
    R.o = o || {};
    R.ch = R.o.channel;
    R.now = R.o.now || function () { return Date.now(); };
    R.sid = R.o.sid && ID_RE.test(R.o.sid) ? R.o.sid : newId();
    R.hid = R.o.hid && ID_RE.test(R.o.hid) ? R.o.hid : '';
    R.panels = cleanPanels(R.o.panels);
    R.wantSnap = !!R.o.snap;
    R.rev = -2; R.hasDoc = false; R.status = 'waiting'; R.docked = false;
    R.began = R.now(); R.heard = -1e9;
    R.lastJoin = -1e9; R.lastFind = -1e9; R.lastNeed = -1e9;
    R.base = 0; R.t0 = R.began; R.playing = false; R.hold = 0; R.held = null; R.lastSnap = null;
    R.ch.onmessage = function (ev) { R.onmsg(ev && ev.data); };
    R.backend = makeBackend(R);
    attach(R);
    if (R.hid) R.join();
    else R.find();
  }

  Remote.prototype.post = function (m) { m.sid = this.sid; if (this.hid) m.hid = this.hid; return post(this.ch, m); };
  Remote.prototype.join = function () { this.lastJoin = this.now(); this.post({ t: 'join', panels: this.panels, snap: this.wantSnap }); };
  Remote.prototype.find = function () { this.lastFind = this.now(); this.post({ t: 'find' }); };
  Remote.prototype.need = function () {
    const now = this.now();
    if (now - this.lastNeed < TIMES.need) return;
    this.lastNeed = now;
    this.post({ t: 'need' });
  };
  Remote.prototype.cmd = function (c, v) { if (this.hid && !this.docked) this.post({ t: 'cmd', c: c, v: v }); };
  Remote.prototype.setStatus = function (st) {
    if (this.status === st) return;
    this.status = st;
    if (this.o.onStatus) this.o.onStatus(st);
  };
  Remote.prototype.adopt = function (hid) {
    this.hid = hid;
    this.rev = -2;
    this.join();
  };
  // the user asked again (RETRY)
  Remote.prototype.retry = function () {
    this.began = this.now();
    this.lastFind = -1e9;
    this.setStatus('waiting');
    this.find();
    if (this.hid) this.join();
  };
  // going away (DOCK, or the window closes)
  Remote.prototype.leave = function () {
    if (this.docked) return;
    this.post({ t: 'bye' });
    this.docked = true;
  };

  // the main window is gone: the clock stops where it is instead of playing on for ever
  Remote.prototype.freeze = function () {
    const R = this, S = R.S;
    if (!R.playing) return;
    R.base = R.backend.now();
    if (S.M) R.base = Math.min(R.base, S.M.total);
    R.playing = false;
    R.held = null;
    S.playing = false;
    S.pos = R.base;
    S.touch();
    S.emit('transport');
  };

  Remote.prototype.step = function () {
    const R = this, now = R.now();
    if (R.docked) return;
    // the host stood still when it answered a seek: that answer was kept back and is shown as soon as the hold is over
    if (R.held && now >= R.hold) { const m = R.held; R.held = null; R.applyTick(m); }
    if (R.hid && now - R.lastJoin >= TIMES.join) R.join();
    if (now - R.heard > TIMES.hostLost && now - R.began > TIMES.hostLost) {
      R.freeze();
      R.setStatus('lost');
      if (now - R.lastFind >= TIMES.find) R.find();
    }
  };

  Remote.prototype.onmsg = function (m) {
    const R = this;
    if (!valid(m) || R.docked) return;
    // the host signs with its own id only: a message with a satellite id is the traffic of another window (join, need, cmd, bye)
    // and says nothing about whether the main window is there
    if (m.sid !== undefined) return;
    const now = R.now();
    if (m.t === 'hello' && m.hid !== R.hid) {
      // another main window announces itself: take it only when the one that was there is gone
      if ((!R.hid || R.status === 'lost') && typeof m.hid === 'string' && ID_RE.test(m.hid) && (!m.to || m.to === R.sid)) R.adopt(m.hid);
      else return;
    }
    if (m.hid !== R.hid || (m.to && m.to !== R.sid)) return;
    R.heard = now;
    R.setStatus('ok');
    switch (m.t) {
      case 'hello':
        // the document itself follows a join; here only the news that there is none
        if (!m.has && R.hasDoc) R.drop();
        break;
      case 'doc': R.applyDoc(m); break;
      case 'close': R.rev = num(m.rev) ? m.rev : R.rev; R.drop(); break;
      case 'tick': R.applyTick(m); break;
      case 'snap':
        if (ArrayBuffer.isView(m.spec) && m.spec.length === NBIN && ArrayBuffer.isView(m.wl) && ArrayBuffer.isView(m.wr) && m.wl.length === m.wr.length) R.lastSnap = m;
        break;
      case 'dock': if (R.o.onDock) R.o.onDock(); break;
      case 'bye': R.heard = -1e9; R.began = -1e9; break;
      default: break;
    }
  };

  Remote.prototype.applyDoc = function (m) {
    const R = this, S = R.S;
    let doc;
    try {
      const raw = m.bytes;
      const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : ArrayBuffer.isView(raw) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) : null;
      if (!bytes || bytes.length < 14 || bytes.length > MAX_DOC) throw new Error('no MIDI data');
      doc = W.doc.fromSong(W.midi.parse(bytes), { title: String(m.title || 'Untitled').slice(0, 120), kind: m.kind === 'new' ? 'new' : 'file',
        minEnd: num(m.minEnd) ? clamp(m.minEnd, 0, 2147483647) : 0, fileName: String(m.name || 'untitled.mid').slice(0, 200) });
    } catch (e) {
      if (R.o.onError) R.o.onError('the document of the main window could not be read: ' + ((e && e.message) || e));
      return;
    }
    const keep = !m.fresh && !!S.M;
    try {
      S.pencil = false;
      S.setDoc(doc, keep);
    } catch (e) {
      if (R.o.onError) R.o.onError('the document of the main window could not be shown: ' + ((e && e.message) || e));
      return;
    }
    R.rev = num(m.rev) ? m.rev : 0;
    R.hasDoc = true;
    R.held = null;
    if (!keep) { R.base = 0; R.t0 = R.now(); R.playing = false; S.playing = false; }
    if (R.o.onDoc) R.o.onDoc(!keep);
  };

  Remote.prototype.drop = function () {
    const R = this, S = R.S;
    if (!R.hasDoc && !S.M) return;
    R.hasDoc = false;
    R.playing = false;
    R.held = null;
    R.base = 0;
    S.closeDoc();
    S.touch();
    if (R.o.onClose) R.o.onClose();
  };

  Remote.prototype.applyTick = function (m) {
    const R = this, S = R.S, now = R.now();
    if (!m.has) { if (R.hasDoc) R.drop(); return; }
    if (m.rev !== R.rev || !R.hasDoc || !S.M) { R.need(); return; }
    const was = { playing: S.playing, loop: S.loop, vol: S.vol, pos: S.pos };
    let pos = num(m.pos) ? m.pos : S.pos;
    pos = clamp(pos, 0, S.M.total);
    // a seek of this window is not undone by a state that was sent before the host heard of it
    const holding = now < R.hold;
    R.held = holding && m.playing !== true ? m : null;
    if (!holding) {
      if (Math.abs(pos - R.backend.now()) > 0.5 && S.sg) S.sg.cols.length = 0;
      R.base = pos; R.t0 = now;
    }
    R.playing = m.playing === true;
    S.playing = R.playing;
    S.pos = R.backend.now();
    S.loop = m.loop === true;
    S.vol = num(m.vol) ? clamp(m.vol, 0, 1) : S.vol;
    let changed = was.playing !== S.playing || was.vol !== S.vol || (!S.playing && Math.abs(S.pos - was.pos) > 1e-6);
    const same = function (a, b) { for (let i = 0; i < a.length; i++) if (!!a[i] !== !!b[i]) return false; return true; };
    if (Array.isArray(m.mute) && m.mute.length === S.mute.length && !same(m.mute, S.mute)) { S.mute = m.mute.map(Boolean); changed = true; }
    if (Array.isArray(m.solo) && m.solo.length === S.solo.length && !same(m.solo, S.solo)) { S.solo = m.solo.map(Boolean); changed = true; }
    if (changed) W.prep(S);
    scratch.fill(0);
    if (Array.isArray(m.live)) {
      for (let i = 0; i + 1 < m.live.length; i += 2) {
        const p = m.live[i] | 0;
        if (p >= 0 && p < 128) scratch[p] = clamp(m.live[i + 1] | 0, 0, 127);
      }
    }
    for (let i = 0; i < 128; i++) if (scratch[i] !== S.live[i]) { changed = true; break; }
    S.live.set(scratch);
    const ai = typeof m.ai === 'string' ? m.ai.slice(0, 300) : '', li = typeof m.li === 'string' ? m.li.slice(0, 300) : '';
    if (ai !== S.audioInfo || li !== S.liveInfo) changed = true;
    S.audioInfo = ai; S.liveInfo = li;
    if (changed) S.touch();
    if (was.playing !== S.playing || was.loop !== S.loop) S.emit('transport');
    if (was.vol !== S.vol) S.emit('volume');
  };

  // the sound of a satellite: no sound, only a clock that runs between two ticks of the host, and the analyser data that the host sends
  function makeBackend(R) {
    const silent = W.silent;
    const A = Object.create(silent);
    A.name = 'remote';
    A.mode = 'remote';
    A.status = function () { return 'in another window'; };
    A.now = function () { return R.playing ? R.base + (R.now() - R.t0) / 1000 : R.base; };
    ['init', 'load', 'reload', 'play', 'pause', 'stop', 'seek', 'setVolume', 'setQuality', 'audibleChanged'].forEach(function (k) {
      A[k] = k === 'init' ? function () { return Promise.resolve(true); } : noop;
    });
    A.snapshot = function (S, out) {
      const s = R.lastSnap;
      if (s && s.spec.length === out.spec.length && s.wl.length === out.wl.length) {
        out.spec.set(s.spec); out.wl.set(s.wl); out.wr.set(s.wr);
        out.ok = !!s.ok; out.fake = !!s.fake;
        if (num(s.sr)) out.sr = s.sr;
      } else silent.snapshot(S, out);
    };
    return A;
  }

  // S becomes a mirror: reading works as usual, every change is a command to the host
  function attach(R) {
    const S = R.S, A = R.backend;
    S.A = A;
    S.snap = A.makeSnap();
    S.play = function () { if (S.M) R.cmd('play'); };
    S.pause = function () { if (S.M) R.cmd('pause'); };
    S.stop = function () { if (S.M) R.cmd('stop'); };
    S.seek = function (t) {
      if (!S.M || !num(t)) return;
      t = clamp(t, 0, Math.max(0, S.M.total - 0.05));
      R.base = t; R.t0 = R.now(); R.hold = R.t0 + TIMES.hold; R.held = null;
      S.pos = t;
      if (S.sg) S.sg.cols.length = 0;
      W.prep(S);
      S.touch();
      R.cmd('seek', t);
    };
    S.tick = function () {
      if (S.playing && S.M) S.pos = Math.min(A.now(), S.M.total);
    };
    const layer = function (list, li, name) {
      if (!S.M || !(li >= 0 && li < list.length)) return;
      list[li] = !list[li];
      W.prep(S);
      S.touch();
      R.cmd(name, { li: li, on: list[li] });
    };
    S.toggleMute = function (li) { layer(S.mute, li, 'mute'); };
    S.toggleSolo = function (li) { layer(S.solo, li, 'solo'); };
    S.setVol = function (v) {
      S.vol = clamp(Math.round(v * 20) / 20, 0, 1);
      S.touch();
      S.emit('volume');
      R.cmd('vol', S.vol);
    };
    S.setLoop = function (b) {
      S.loop = !!b;
      S.emit('transport');
      R.cmd('loop', S.loop);
    };
  }

  W.sync = { Host: Host, Remote: Remote, newId: newId, CHANNEL: 'watw-sync', TIMES: TIMES };
})(window.W = window.W || {});
