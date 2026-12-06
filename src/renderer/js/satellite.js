/* A window of its own for some panels of the main window. The main window starts this page (popout.js) as
     index.html?panel=roll,keys&host=<the main window>&sid=<this window>
   and it builds only those panels, under a slim header: dock, transport, colours and the seek bar.
   It has no document of its own. A sync.Remote (sync.js) fills the state S with the document, the position and the analyser data of the
   main window, so the panels draw exactly as they do there, and turns every play, seek, mute, solo, volume or loop of this window into a
   command for the main window. Nothing here changes the document and nothing here makes a sound: the main window plays.
   The panels are built when the first document arrives: several of them need a document to know their height. */
(function (W) {
  'use strict';
  if (typeof document === 'undefined') return;
  const ID = /^[a-z0-9]{1,16}$/, HID = /^[a-z0-9]{4,24}$/;
  const Q = new URLSearchParams(location.search);
  const asked = [];
  (Q.get('panel') || '').split(',').forEach(function (s) { if (ID.test(s) && asked.indexOf(s) < 0 && asked.length < 8) asked.push(s); });
  const Sat = W.satellite = {
    active: asked.length > 0, ids: asked, hid: HID.test(Q.get('host') || '') ? Q.get('host') : '', sid: HID.test(Q.get('sid') || '') ? Q.get('sid') : '',
    S: null, remote: null, start: start
  };

  const $ = function (id) { return document.getElementById(id); };
  const B = {};
  let S = null, R = null, mine = [], page = false, said = '', closing = false;

  function el(tag, cls, text, id) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    if (id) e.id = id;
    return e;
  }

  function fatal(e) {
    const p = el('pre', 'err');
    p.setAttribute('role', 'alert');
    p.textContent = 'This window could not start: ' + ((e && e.stack) || e);
    document.body.insertBefore(p, document.body.firstChild);
    try { console.error(e); } catch (x) { /* no console */ }
  }

  // a button of the header: a mouse click gives the focus back to the page so that SPACE keeps playing and pausing
  function mk(host, label, fn, o) {
    const b = W.ui.button(label, function (e) { if (e && e.detail > 0) b.el.blur(); fn(e); }, o);
    host.appendChild(b.el);
    return b.el;
  }

  // ---------------------------------------------------------------- what the header shows
  function syncTitle() {
    const V = W.view;
    const what = mine.length ? V.label(mine[0]) + (mine.length > 1 ? ' +' + (mine.length - 1) : '') : 'Panel';
    document.title = what + ' - ' + (S.M ? S.title + ' - ' : '') + W.APP.name;
  }

  function syncButtons() {
    const has = !!S.M;
    B.play.textContent = '[ ' + (S.playing ? 'PAUSE' : 'PLAY ') + ' ]';
    B.loop.textContent = '[ LOOP ' + (S.loop ? 'ON ' : 'OFF') + ' ]';
    B.loop.setAttribute('aria-pressed', S.loop ? 'true' : 'false');
    B.play.disabled = B.stop.disabled = B.rew.disabled = B.loop.disabled = B.vdn.disabled = B.vup.disabled = !has;
    $('vol').textContent = W.ui.fix('VOL ' + Math.round(S.vol * 100) + '%', 8);
  }

  function syncSlider() {
    const sk = $('seek');
    if (!sk || !S.M) return;
    sk.setAttribute('aria-valuemin', '0');
    sk.setAttribute('aria-valuemax', String(Math.round(S.M.total)));
    sk.setAttribute('aria-valuenow', String(Math.round(S.pos)));
    sk.setAttribute('aria-valuetext', W.u.fmtT(S.pos, 0) + ' of ' + W.u.fmtT(S.M.total, 0));
  }

  // what this window has to say about the main window: nothing at all while everything is fine
  function note() {
    let text = '', retry = false;
    if (closing || (R && R.docked)) text = 'This window is not connected to the main window any more. Close it, or reload it to connect again.';
    else if (R && R.status === 'lost') {
      text = (S.M ? 'The main window does not answer.' : 'The main window was not found.') + ' It may be closed or reloading: this window keeps looking for it.';
      retry = true;
    } else if (!S.M) text = R && R.status === 'ok' ? 'The main window has no MIDI file open. Open or create one there and it appears here.' : 'Looking for the main window...';
    const box = $('sat-msg');
    box.hidden = !text;
    box.firstChild.textContent = text;
    B.retry.hidden = !retry;
    if (text && text !== said) W.ui.say(text);
    said = text;
  }

  // ---------------------------------------------------------------- the commands of this window (the main window carries them out)
  function toggle() { if (S.M) { if (S.playing) S.pause(); else S.play(); } }
  function seekBy(d) { if (S.M) S.seek(S.pos + d); }
  function cycleTheme(dir) { W.settings.set('theme', W.themes.cycle(W.settings.get('theme'), dir)); }

  // the panels go back into the main window; a window that was not opened by the main window cannot close itself
  function dock() {
    if (R) R.leave();
    window.close();
    setTimeout(function () { closing = true; note(); }, 400);
  }

  function onKey(e) {
    if (e.defaultPrevented || W.ui.top()) return;
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key, has = !!S.M;
    if (k === ' ') {
      if (tag !== 'BUTTON' && tag !== 'A') { e.preventDefault(); toggle(); }
      return;
    }
    switch (k) {
      case 'ArrowLeft': if (has) { e.preventDefault(); seekBy(e.shiftKey ? -30 : -5); } return;
      case 'ArrowRight': if (has) { e.preventDefault(); seekBy(e.shiftKey ? 30 : 5); } return;
      case 'Home': if (has) { e.preventDefault(); S.seek(0); } return;
      case 'End': if (has) { e.preventDefault(); S.seek(S.M.total); } return;
      case '+': case '=': e.preventDefault(); S.setVol(S.vol + 0.05); return;
      case '-': case '_': e.preventDefault(); S.setVol(S.vol - 0.05); return;
      default: break;
    }
    if (k.length !== 1) return;
    switch (k.toLowerCase()) {
      case 'l': S.setLoop(!S.loop); break;
      case 't': cycleTheme(e.shiftKey ? -1 : 1); break;
      default:
        if (has && k >= '0' && k <= '9') S.seek((+k) / 10 * S.M.total);
    }
  }

  // ---------------------------------------------------------------- the page
  function buildBar() {
    const ui = W.ui, ST = W.settings, V = W.view;
    const bar = $('bar');
    bar.innerHTML = '';
    const inn = el('div', 'in');
    bar.appendChild(inn);
    const t = el('div', 'mrow', '', 'transport');
    t.setAttribute('role', 'toolbar');
    t.setAttribute('aria-label', 'Transport');
    inn.appendChild(t);
    B.dock = mk(t, 'DOCK', dock, { id: 's-dock', title: 'Put the panel back into the main window' });
    t.appendChild(el('span', 'sep', '|'));
    B.rew = mk(t, '[|<]', function () { if (S.M) S.seek(0); }, { id: 't-rew', plain: true, title: 'Back to the start (Home)', aria: 'Back to the start' });
    B.play = mk(t, 'PLAY ', toggle, { id: 't-play', title: 'Play or pause the main window (Space)' });
    B.stop = mk(t, 'STOP', function () { if (S.M) S.stop(); }, { id: 't-stop', title: 'Stop and go back to the start' });
    B.loop = mk(t, 'LOOP OFF', function () { S.setLoop(!S.loop); }, { id: 't-loop', title: 'Start again at the end (L)', aria: 'Loop' });
    B.vdn = mk(t, '-', function () { S.setVol(S.vol - 0.05); }, { id: 't-vdn', title: 'Quieter (-)', aria: 'Quieter' });
    t.appendChild(el('span', '', '', 'vol'));
    B.vup = mk(t, '+', function () { S.setVol(S.vol + 0.05); }, { id: 't-vup', title: 'Louder (+)', aria: 'Louder' });
    t.appendChild(ui.swatches(ST.get('theme'), function (id) { ST.set('theme', id); }).el);

    const seek = el('pre', '', '', 'seek');
    seek.tabIndex = 0;
    seek.hidden = true;
    seek.setAttribute('role', 'slider');
    seek.setAttribute('aria-label', 'Position in the song');
    inn.appendChild(seek);
    let drag = false;
    seek.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || !S.M) return;
      drag = true;
      try { seek.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events have no pointer to capture */ }
      V.seekAt(e);
    });
    seek.addEventListener('pointermove', function (e) { if (drag) V.seekAt(e, true); });
    const end = function () { drag = false; };
    seek.addEventListener('pointerup', end);
    seek.addEventListener('pointercancel', end);

    const box = el('div', '', '', 'sat-msg');
    box.hidden = true;
    const txt = el('pre');
    txt.setAttribute('role', 'status');
    box.appendChild(txt);
    const r = el('div', 'mrow');
    box.appendChild(r);
    B.retry = mk(r, 'RETRY', function () { if (R) R.retry(); }, { id: 's-retry', title: 'Look for the main window again' });
    $('app').insertBefore(box, $('wrap'));
  }

  // the first document builds the panels, later ones only ask them to measure again
  function onDoc() {
    const V = W.view;
    if (!page) { V.buildOnly(mine); page = true; V.fit(); window.scrollTo(0, 0); } else V.relayout();
    $('wrap').hidden = false;
    $('seek').hidden = false;
    syncTitle();
    syncButtons();
    syncSlider();
    note();
    S.touch();
  }

  function onClose() {
    $('wrap').hidden = true;
    $('seek').hidden = true;
    syncTitle();
    syncButtons();
    note();
  }

  function start() {
    const ui = W.ui, T = W.themes, ST = W.settings, V = W.view;
    try {
      if (typeof BroadcastChannel === 'undefined') throw new Error('this browser cannot connect windows (there is no BroadcastChannel)');
      document.documentElement.dataset.mode = 'satellite';
      mine = V.ids().filter(function (id) { return asked.indexOf(id) >= 0 && V.canDetach(id); });
      if (!mine.length) throw new Error('there is no such panel: ' + asked.join(', '));
      S = Sat.S = W.S = W.makeState();
      S.vol = ST.get('audio.volume');
      S.loop = ST.get('play.loop');
      V.init(S);
      V.maxPx = 28;
      // the width of the page is known from the panels, before there is a document to build them from
      V.setCols(Math.max(56, W.panels.filter(function (d) { return mine.indexOf(d.id) >= 0; }).reduce(function (m, d) { return Math.max(m, d.cols); }, 0)));
      buildBar();
      $('wrap').hidden = true;
      $('bar').hidden = false;
      V.fit();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { V.fit(); });

      // the colours are the main window's: a change in either window reaches the other through the settings
      ST.on(function (path) {
        if (path !== '*' && path !== 'theme') return;
        const id = ST.get('theme');
        T.apply(id);
        ui.markThemes(id);
        S.touch();
      });
      ui.globalKey = function (e) {
        if (e.key === 't' || e.key === 'T') { e.preventDefault(); cycleTheme(e.shiftKey ? -1 : 1); }
      };

      const ch = new BroadcastChannel(W.sync.CHANNEL);
      R = Sat.remote = new W.sync.Remote(S, {
        channel: ch, now: function () { return performance.now(); }, sid: Sat.sid, hid: Sat.hid, panels: mine, snap: V.wantsSnap(mine),
        onDoc: onDoc, onClose: onClose, onStatus: note, onDock: dock, onError: function (m) { V.error(m); }
      });
      S.on(function (what) { if (what === 'transport' || what === 'volume') syncButtons(); });

      window.addEventListener('resize', function () { V.fit(); S.touch(); });
      document.addEventListener('keydown', onKey);
      window.addEventListener('pagehide', function () { if (R) R.leave(); try { ch.close(); } catch (e) { /* closed already */ } });
      window.addEventListener('error', function (e) {
        V.error((e.message || 'error') + (e.filename ? ' (' + String(e.filename).replace(/^.*[\\\/]/, '') + ':' + e.lineno + ')' : ''));
      });
      window.addEventListener('unhandledrejection', function (e) { V.error('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });

      syncTitle();
      syncButtons();
      note();
      const frame = function (ts) {
        try { V.frame(ts); } catch (e) { V.error('frame: ' + e.message); }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      // a window that is hidden draws nothing, but it still has to look for the main window and keep its clock honest
      W.pulse(250, function () { R.step(); S.tick(); });
      setInterval(syncSlider, 400);
      window.__ready = true;
    } catch (e) { fatal(e); }
  }
})(window.W = window.W || {});
