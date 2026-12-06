/* The instrument rack panel: one row per channel that has notes (or a choice of the rack, or is the pencil's channel in a new project).
   What the file asks for, what is heard, the engine, a level bar and the number of notes. A click on a row opens the rack on that channel. */
(function (W) {
  'use strict';
  const U = W.u;
  const panels = W.panels = W.panels || [];
  const BAR = 24;

  const fit = function (s, n) {
    s = String(s);
    return s.length <= n ? s : (n > 1 ? s.slice(0, n - 1) + '~' : s.slice(0, n));
  };
  const pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  const engineLabel = function (id) {
    if (!id) return '-';
    if (id === 'out') return 'MIDI out';
    const E = W.audioCore && W.audioCore.ENGINES;
    return E && E[id] ? E[id].label : id;
  };

  // the channels that are listed, as numbers: cheap, because the page asks for the height of the panel on every frame
  function shown(S) {
    const ks = S.M && S.M.info && S.M.info.channels ? S.M.info.channels : [], rack = S.A && S.A.rack ? S.A.rack : null;
    const target = S.edit && S.edit.can() ? S.edit.target : -1, out = [];
    for (let c = 0; c < 16; c++) if (ks[c] || (rack && rack[c].prog >= 0) || c === target) out.push(c);
    return out;
  }
  // how loud a channel is now: its loudest layer, and whether any of its layers can be heard
  function level(S, c) {
    let lv = 0, aud = false;
    S.M.layers.forEach(function (L, li) {
      if (L.ch !== c) return;
      if (S.lvl[li] > lv) lv = S.lvl[li];
      if (S.aud[li]) aud = true;
    });
    return { lv: lv, aud: aud };
  }

  panels.push({
    id: 'inst', cols: 106, rows: function (S) { return 4 + Math.max(1, shown(S).length); }, fps: 10, pop: false,
    draw: function (r, S) {
      const list = shown(S), H = 4 + Math.max(1, list.length), chans = W.inst.channels(S), target = S.edit && S.edit.can() ? S.edit.target : -1;
      r.box(0, 0, 106, H, 'INSTRUMENT RACK  (click a channel to choose its instrument and engine; or press I)');
      r.text(2, 1, 'CH', 2);
      r.text(6, 1, 'THE FILE ASKS FOR', 2);
      r.text(34, 1, 'PLAYS', 2);
      r.text(61, 1, 'ENGINE', 2);
      r.text(72, 1, 'LEVEL', 2);
      r.text(99, 1, 'NOTES', 2);
      if (!list.length) r.text(2, 2, 'no notes yet: draw some, then choose the instrument of the channel here', 2);
      list.forEach(function (c, i) {
        const d = chans[c], y = 2 + i, lv = level(S, c), ks = S.M.info.channels[c], st = lv.aud || !ks ? 0 : 2;
        r.text(2, y, pad2(c + 1), c === target ? 1 : st);
        r.text(6, y, fit(d.ownName ? d.ownName + (d.own && d.own.how === 'guess' ? ' ?' : '') : '-', 26), 2);
        r.text(34, y, fit(d.use ? d.name : '-', 25) + (d.pin ? '*' : ''), st);
        r.text(61, y, fit(engineLabel(d.via), 10), st);
        r.text(72, y, '[', st);
        r.hbar(73, y, BAR, lv.lv, '#', '.', st);
        r.text(73 + BAR, y, ']', st);
        r.text(98, y, U.lpad(ks ? ks.notes : 0, 6), st);
      });
      // only the marks that are on show are explained, so the line always fits
      const key = [];
      if (list.some(function (c) { return chans[c].pin; })) key.push('* = your choice, listening only (file unchanged)');
      if (list.some(function (c) { return chans[c].own && chans[c].own.how === 'guess'; })) key.push('? = guessed, no program change in the file');
      if (target >= 0) key.push('highlighted number = pencil channel');
      r.text(2, H - 2, key.length ? key.join('   ') : 'LEVEL = loudest layer of the channel now; a dim row is not heard (muted, or another layer is solo)', 2, 102);
    },
    click: function (col, row, ev, S) {
      const c = shown(S)[row - 2];
      if (c !== undefined && W.instDialog) W.instDialog.open(c);
    }
  });
})(window.W = window.W || {});
