/* The WINDOWS dialog (the W key): a check box for every panel that can have a window of its own. Ticking one opens the window (the click
   is the gesture that a browser wants before it opens one), clearing it brings the panel back. What the boxes show is always what
   popout.js says is away, so a window that was closed by its own button clears its box too. The keyboard focus survives the redraw
   through a data-fk key on each control, as in the settings dialog.
   W.windowsDialog.open()   .close()   .isOpen() */
(function (W) {
  'use strict';
  if (typeof document === 'undefined' || !W.ui || !W.popout || !W.view) return;
  const ui = W.ui, V = W.view, P = W.popout, fix = ui.fix;
  const WD = W.windowsDialog = {};
  const WIDTH = 100;

  let dlg = null, off = null, frame = 0;
  const live = function () { return !!dlg && !dlg.closed; };
  const dim = function (t) { return { t: t, c: 'u' }; };
  const fk = function (w, key) { (w.el || w).dataset.fk = key; return w; };
  const note = function (s) { ui.wrap(s, dlg.inner - 4).forEach(function (l) { dlg.row('  ', { t: l, c: 'u' }); }); };

  function render(want) {
    if (!live()) return;
    const active = document.activeElement;
    const key = want || (active && dlg.box.contains(active) && active.dataset ? active.dataset.fk || '' : '');
    dlg.reset();
    const ids = V.detachable();
    const away = ids.filter(P.away);

    dlg.rule('panels in windows of their own');
    dlg.blank();
    note('A panel in a window of its own can go to a second screen. It follows the file that is open here: the position, mute, solo, volume ' +
      'and colours are shared, and play, pause and seek in a window work on this one. The sound stays in this window, and so does editing.');
    dlg.blank();
    for (let i = 0; i < ids.length; i += 3) {
      const parts = ['  '];
      ids.slice(i, i + 3).forEach(function (id) {
        const on = P.away(id);
        const c = ui.check(fix(V.label(id), 24), on, function (v) {
          if (v) P.open(id); else P.dock(id);
          later();
        }, { title: on ? 'Bring ' + V.label(id) + ' back into this window' : 'Open ' + V.label(id) + ' in a window of its own' });
        c.el.setAttribute('aria-label', 'Show ' + V.label(id) + ' in a window of its own');
        parts.push(fk(c, 'w:' + id), '  ');
      });
      dlg.row(parts);
    }
    dlg.blank();
    dlg.row('  ', dim(away.length ? away.length + (away.length === 1 ? ' panel is' : ' panels are') + ' in a window of its own' : 'every panel is in this window'));
    note('[W] at the right end of a panel title does the same. The banner and the instrument rack stay here: they are controls.');
    dlg.blank();
    dlg.row('  ', fk(ui.button('BRING ALL BACK', function () { P.dockAll(); later(); }, { disabled: !away.length && !P.count(), title: 'Close every window and put the panels back here' }), 'all'),
      '  ', fk(ui.button('CLOSE', function () { dlg.close('button'); }, { title: 'Close (Escape)' }), 'close'));
    dlg.blank();
    dlg.footer();
    focusKey(key);
  }

  function focusKey(key) {
    let f = null, first = null;
    Array.prototype.forEach.call(dlg.box.querySelectorAll('[data-fk]'), function (n) {
      if (n.disabled) return;
      if (!first) first = n;
      if (!f && n.dataset.fk === key) f = n;
    });
    (f || first || dlg.box).focus();
  }

  // drawn again once per frame at most, however many windows came or went together
  function later() {
    if (frame || !live()) return;
    frame = requestAnimationFrame(function () { frame = 0; render(); });
  }

  function closed() {
    if (off) { off(); off = null; }
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    dlg = null;
  }

  WD.open = function () {
    if (live()) return dlg;
    dlg = ui.dialog({ title: 'Windows', width: WIDTH, onClose: closed });
    dlg.keys = {};
    off = P.on(later);
    render();
    dlg.o.focus = dlg.box.querySelector('[data-fk]');
    dlg.open();
    ui.say('Windows. A check box for each panel: tick it to open the panel in a window of its own.');
    return dlg;
  };
  WD.close = function () { if (live()) dlg.close('api'); };
  WD.isOpen = live;
})(window.W = window.W || {});
