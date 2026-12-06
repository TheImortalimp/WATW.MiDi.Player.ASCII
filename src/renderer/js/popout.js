/* The main window's side of panels in windows of their own. The protocol is in sync.js, the other side (the window) in satellite.js.
   A window is this page started again as  ?panel=<id>&host=<this window>&sid=<the window>  and it shows that panel of the open document.
   This file opens such windows, takes them back, and keeps the page in step with the ones that are there: a panel that is away leaves a
   small box behind (view.js), and the box brings it back.
   W.popout.init(S, {play, pause, stop})   once, before the page is built: it switches the [W] buttons on
   .open(id)  .dock(id)  .dockAll()  .focus(id)  .away(id)  .count()  .on(fn)  .ready  .hid
   .docOpened()  .docEdited()  .docClosed()  .stop()      what the main window tells the windows
   W.pulse(ms, fn) -> {stop()}   a steady beat that a hidden window cannot slow down (a worker; a plain timer when there is none) */
(function (W) {
  'use strict';
  if (typeof document === 'undefined') return;
  const noop = function () {};
  const now = function () { return performance.now(); };

  W.pulse = function (ms, fn) {
    let w = null, id = 0, live = true;
    const timer = function () { if (live && !id) id = setInterval(fn, ms); };
    try {
      w = new Worker('js/pulse-worker.js');
      w.onmessage = function () { if (live) fn(); };
      w.onerror = function (e) {
        if (e && e.preventDefault) e.preventDefault();
        try { w.terminate(); } catch (x) { /* already gone */ }
        w = null;
        timer();
      };
      w.postMessage({ cmd: 'start', ms: ms });
    } catch (e) { w = null; timer(); }
    return {
      stop: function () {
        live = false;
        if (w) { try { w.postMessage({ cmd: 'stop' }); w.terminate(); } catch (e) { /* already gone */ } w = null; }
        if (id) { clearInterval(id); id = 0; }
      }
    };
  };

  const P = W.popout = {
    hid: '', ready: false, init: noop,
    open: function () { return false; }, dock: noop, dockAll: noop, focus: noop, away: function () { return false; }, count: function () { return 0; },
    on: function () { return noop; }, docOpened: noop, docEdited: noop, docClosed: noop, stop: noop
  };
  if (!W.sync || !W.view || !W.ui || typeof BroadcastChannel === 'undefined') return;

  const V = W.view, ui = W.ui;
  let S = null, host = null, beat = null, beats = 0, slot = 0;
  const wins = {};                 // sid -> {id, win, t0, joined}: the windows this page opened, also while they are still loading
  const listeners = [];

  function tell() { listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { /* a broken listener must not stop the others */ } }); }
  const label = function (id) { return V.label(id); };

  // ---------------------------------------------------------------- the windows that are there
  // the host heard that a window came, changed or went: the page shows a box for every panel that is away
  function onSats(list) {
    const ids = [], sids = [];
    list.forEach(function (s) {
      sids.push(s.sid);
      s.panels.forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    });
    Object.keys(wins).forEach(function (sid) {
      if (sids.indexOf(sid) >= 0) wins[sid].joined = true;
      else if (wins[sid].joined) delete wins[sid];
    });
    if (list.length) ensureBeat();
    V.setDetached(ids);
    tell();
  }

  // a window that was closed with its own button says nothing when the browser kills it: look for those, and give up on windows that never came
  function watch() {
    const t = now();
    let changed = false;
    Object.keys(wins).forEach(function (sid) {
      const w = wins[sid];
      let shut = false;
      try { shut = !w.win || w.win.closed; } catch (e) { shut = true; }
      if (shut) { delete wins[sid]; host.drop(sid); changed = true; }
      else if (!w.joined && t - w.t0 > 15000) { delete wins[sid]; changed = true; }
    });
    if (changed) tell();
  }

  function pulse() {
    if (!beat) return;
    if (!host) { stopBeat(); return; }
    host.step();
    if (++beats % 12 === 0) watch();
    if (!host.count() && !Object.keys(wins).length) stopBeat();
  }
  function ensureBeat() { if (!beat && host) beat = W.pulse(20, pulse); }
  function stopBeat() { if (beat) { beat.stop(); beat = null; } }

  // ---------------------------------------------------------------- opening and taking back
  // the size of a window for a panel: the panel at the size it has here, and the slim header over it. window.open takes the inside of a
  // browser window and the outside of a desktop window.
  function features(id) {
    const d = W.panels.filter(function (p) { return p.id === id; })[0];
    const rows = typeof d.rows === 'function' ? d.rows(S) : d.rows;
    const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 13;
    const probe = document.getElementById('probe');
    const adv = (probe && probe.getBoundingClientRect().width / 100) || fs * 0.6;
    const sw = screen.availWidth || 1280, sh = screen.availHeight || 800;
    let w = Math.ceil(Math.max(56, d.cols) * adv) + 18, h = Math.ceil((rows * 1.14 + 9.2) * fs);
    if (W.app && W.app.desktop) {
      w += Math.max(0, window.outerWidth - window.innerWidth);
      h += Math.max(0, window.outerHeight - window.innerHeight);
    }
    w = Math.min(w, sw); h = Math.min(h, sh);
    const k = slot++ % 6;
    const left = Math.max(0, Math.min(Math.round((window.screenX || 0) + 40 + k * 34), sw - w));
    const top = Math.max(0, Math.min(Math.round((window.screenY || 0) + 56 + k * 34), sh - h));
    return 'popup=yes,width=' + w + ',height=' + h + ',left=' + left + ',top=' + top;
  }

  P.open = function (id) {
    if (!host || !S || !S.M || !V.canDetach(id)) return false;
    if (P.away(id)) { P.focus(id); return true; }
    const sid = W.sync.newId();
    const url = new URL(location.href);
    url.search = '?panel=' + id + '&host=' + host.hid + '&sid=' + sid;
    url.hash = '';
    let win = null;
    try { win = window.open(url.href, 'watw-' + id, features(id)); } catch (e) { win = null; }
    if (!win) {
      tell();
      if (W.dialogs) {
        W.dialogs.alert({ title: 'Window blocked', text: 'The browser did not open a window for "' + label(id) + '". Allow pop-ups for this page, then try again.' });
      }
      return false;
    }
    wins[sid] = { id: id, win: win, t0: now(), joined: false };
    ensureBeat();
    ui.say('Opening ' + label(id) + ' in a window of its own.');
    tell();
    return true;
  };

  P.focus = function (id) {
    Object.keys(wins).forEach(function (sid) {
      if (wins[sid].id !== id) return;
      try { wins[sid].win.focus(); } catch (e) { /* the window is gone */ }
    });
  };

  P.away = function (id) {
    return V.detached.indexOf(id) >= 0 || Object.keys(wins).some(function (sid) { return wins[sid].id === id; });
  };

  P.count = function () { return host ? Math.max(host.count(), Object.keys(wins).length) : 0; };

  // the window is asked to close itself; one that does not answer is closed from here and forgotten
  P.dock = function (id) {
    if (!host) return;
    const sats = host.list().filter(function (s) { return s.panels.indexOf(id) >= 0; });
    Object.keys(wins).forEach(function (sid) {
      if (wins[sid].id !== id || wins[sid].joined) return;
      try { wins[sid].win.close(); } catch (e) { /* the window is gone */ }
      delete wins[sid];
    });
    sats.forEach(function (s) { host.dock(s.sid); });
    if (sats.length) {
      setTimeout(function () {
        if (!host) return;
        host.list().forEach(function (s) {
          if (sats.every(function (x) { return x.sid !== s.sid; })) return;
          if (wins[s.sid]) { try { wins[s.sid].win.close(); } catch (e) { /* the window is gone */ } delete wins[s.sid]; }
          host.drop(s.sid);
        });
      }, 900);
    }
    ui.say(label(id) + ' goes back into the main window.');
    tell();
  };

  P.dockAll = function () {
    const ids = V.detached.slice();
    Object.keys(wins).forEach(function (sid) { if (ids.indexOf(wins[sid].id) < 0) ids.push(wins[sid].id); });
    ids.forEach(P.dock);
  };

  P.on = function (fn) {
    listeners.push(fn);
    return function () { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
  };

  // ---------------------------------------------------------------- what the main window tells the windows
  P.docOpened = function () { if (host) host.docOpened(); };
  P.docEdited = function () { if (host) host.docEdited(); };
  P.docClosed = function () { if (host) host.docClosed(); };

  P.stop = function () {
    stopBeat();
    if (host) { try { host.stop(); } catch (e) { /* the channel is closed already */ } host = null; }
    P.ready = false;
  };

  // act: what a play, pause or stop of a window does here (the main window knows about the sound engine and a take that is being recorded)
  P.init = function (state, act) {
    if (host) return;
    let ch = null;
    try { ch = new BroadcastChannel(W.sync.CHANNEL); } catch (e) { return; }
    S = state;
    host = new W.sync.Host(S, {
      channel: ch,
      now: now,
      doc: function (st) { return W.exporter ? W.exporter.midi(st) : null; },
      act: act || {},
      stale: function () { return now() - V.lastFrame > 150; },
      onSats: onSats
    });
    P.hid = host.hid;
    P.ready = true;
    V.popOk = true;
    V.onPopOut = P.open;
    V.onDock = P.dock;
    window.addEventListener('pagehide', P.stop);
  };
})(window.W = window.W || {});
