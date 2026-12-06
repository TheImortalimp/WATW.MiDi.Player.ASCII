/* The page behind the dialogs: font fitting, the panel layout, the frame loop and the seek bar. It only reads the state S;
   everything that changes a document lives in app.js.
   A panel can also live in a window of its own (see sync.js and popout.js): V.detached lists the panels that are away from this page, and a
   small box stands in their place (a click calls V.onDock(id)). V.popOk says whether the [W] button is drawn at the right end of each
   title, V.onPopOut(id) is called when it is clicked, and V.cols is the width of the page in columns (106, or less in a window that shows
   one narrow panel). V.lastFrame is the time of the last frame: a hidden window draws none, and the one that plays must then tick on its own.
   V.rebuild says the page was not built again after the set of detached panels changed (no document was open): the next V.build is needed. */
(function (W) {
  'use strict';
  if (typeof document === 'undefined') return;
  const U = W.u, clamp = U.clamp;
  const $ = function (id) { return document.getElementById(id); };
  const V = W.view = { S: null, panels: [], hidden: [], detached: [], cols: 106, maxPx: 16, popOk: false, onPopOut: null, onDock: null, lastFrame: 0, rebuild: false };
  const POP = ' [W] ', POP_X = 7; // drawn at column cols - POP_X, five cells wide, on the top border of a panel

  const SNAP_PANELS = { spectrum: 1, spectro: 1, scope: 1, gonio: 1 };
  const LAYOUT = ['banner', 'now', 'inst', 'map', 'roll', 'keys', 'meters', 'spectrum', 'spectro', 'scope', ['gonio', 'chroma'], ['drums', 'tempo'],
    'tracker', 'monitor', 'dyn', 'poly', 'reg', ['heat', 'durh'], ['pch', 'ivl'], 'sections', 'foot'];
  // what a screen reader is told about each picture
  const LABELS = {
    banner: 'Title', now: 'Now playing', inst: 'Instrument rack', map: 'Arrangement map', roll: 'Piano roll', keys: 'Keyboard', meters: 'Layer meters',
    spectrum: 'Spectrum analyser', spectro: 'Spectrogram', scope: 'Oscilloscope', gonio: 'Goniometer', chroma: 'Chroma wheel', drums: 'Drum grid',
    tempo: 'Tempo curve', tracker: 'Tracker', monitor: 'MIDI monitor', dyn: 'Dynamics', poly: 'Polyphony', reg: 'Register', heat: 'Velocity heat map',
    durh: 'Duration histogram', pch: 'Pitch classes', ivl: 'Intervals', sections: 'Sections', foot: 'Help'
  };
  V.label = function (id) { return LABELS[id] || id; };
  V.ids = function () { return LAYOUT.reduce(function (a, it) { return a.concat(it); }, []).filter(function (id) { return id !== 'foot'; }); };
  // the title banner and the rack are controls, not pictures: they stay in the main window, where their dialogs are (pop: false)
  V.canDetach = function (id) { return W.panels.some(function (d) { return d.id === id && d.pop !== false; }); };
  V.detachable = function () { return V.ids().filter(V.canDetach); };
  // do these panels draw from the analyser (the sound of the main window), which a window of its own must ask for?
  V.wantsSnap = function (ids) { return ids.some(function (id) { return !!SNAP_PANELS[id]; }); };
  const canPop = function (p) { return V.popOk && p.d.pop !== false; };

  let seekR = new W.Raster(106, 3);
  let barLast = 0, io = null, errCount = 0;
  const errSeen = {};

  function el(tag, cls, id) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (id) e.id = id;
    return e;
  }

  // a runtime error, shown above the page so it cannot be missed
  V.error = function (msg) {
    if (errSeen[msg] || errCount > 6) return;
    errSeen[msg] = 1; errCount++;
    try { console.error(msg); } catch (e) { /* no console */ }
    const host = $('app');
    if (!host) return;
    const d = el('div', 'err');
    d.setAttribute('role', 'alert');
    d.textContent = msg;
    host.insertBefore(d, host.firstChild);
  };

  V.init = function (S) {
    V.S = S;
    $('probe').textContent = new Array(101).join('M');
  };

  // the width of the page in columns (css reads it as --cols)
  V.setCols = function (n) {
    V.cols = n;
    document.documentElement.style.setProperty('--cols', String(n));
  };

  // font size: make V.cols monospace columns fill the window (a window of one panel may grow the letters further than the main one)
  V.fit = function () {
    const root = document.documentElement, probe = $('probe');
    const fs = parseFloat(getComputedStyle(root).fontSize) || 13;
    const adv = probe.getBoundingClientRect().width / 100;
    if (!(adv > 0)) return;
    const px = clamp(Math.floor((root.clientWidth - 14) / (V.cols * adv / fs) * 4) / 4, 7, V.maxPx);
    root.style.setProperty('--fs', px + 'px');
  };

  // ---------------------------------------------------------------- panels
  function sizePanel(p) {
    const rows = typeof p.d.rows === 'function' ? p.d.rows(V.S) : p.d.rows;
    if (!p.r || p.r.rows !== rows) {
      p.r = new W.Raster(p.d.cols, rows);
      p.pre.style.height = (rows * 1.14) + 'em';
    }
    p.html = null;
  }

  function addPanel(host, d) {
    const sec = el('section', 'panel', 'p-' + d.id);
    const pre = el('pre', d.click ? 'click' : '', 'pre-' + d.id);
    pre.setAttribute('role', 'img');
    pre.setAttribute('aria-label', V.label(d.id) + (d.stub ? ' (in a window of its own)' : ''));
    sec.appendChild(pre);
    host.appendChild(sec);
    const p = { d: d, sec: sec, pre: pre, r: null, vis: true, last: -1e9, html: null, broken: false, hot: false };
    V.panels.push(p);
    sizePanel(p);
    const cell = function (e) {
      const rc = pre.getBoundingClientRect();
      return [Math.floor((e.clientX - rc.left) / (rc.width / d.cols)), Math.floor((e.clientY - rc.top) / (rc.height / p.r.rows))];
    };
    // the [W] button: the five cells on the top border that draw() leaves to the frame loop
    const onPop = function (c) { return canPop(p) && c[1] === 0 && c[0] >= d.cols - POP_X && c[0] < d.cols - POP_X + POP.length; };
    const heat = function (on) {
      if (on === p.hot) return;
      p.hot = on;
      p.last = -1e9;
      pre.classList.toggle('hot', on);
      if (on) pre.title = 'open this panel in a window of its own'; else pre.removeAttribute('title');
      V.S.touch();
    };
    let strokeClick = false;
    if (d.beginStroke) {
      pre.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 || !e.isPrimary || p.stroke) return;
        strokeClick = false;
        const c = cell(e);
        p.stroke = d.beginStroke(c[0], c[1], V.S);
        if (!p.stroke) return;
        p.stroke.pointer = e.pointerId;
        pre.setPointerCapture(e.pointerId);
        e.preventDefault(); // no native text selection or drag
        V.S.touch();
      });
      pre.addEventListener('pointermove', function (e) {
        if (!p.stroke || p.stroke.pointer !== e.pointerId) return;
        p.stroke.move(cell(e)[0]);
        V.S.touch();
      });
      const end = function (e) {
        const stroke = p.stroke;
        if (!stroke || stroke.pointer !== e.pointerId) return;
        p.stroke = null;
        strokeClick = true;
        if (e.type === 'pointerup') stroke.finish(cell(e)[0]);
        V.S.touch();
      };
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (type) { pre.addEventListener(type, end); });
    }
    pre.addEventListener('click', function (e) {
      if (strokeClick) { strokeClick = false; return; }
      const c = cell(e);
      if (onPop(c)) { if (V.onPopOut) V.onPopOut(d.id); return; }
      if (d.click) { d.click(c[0], c[1], e, V.S); V.S.touch(); }
    });
    pre.addEventListener('mousemove', function (e) {
      if (!d.move && !canPop(p)) return;
      const c = cell(e), on = onPop(c);
      heat(on);
      if (d.move && !on && d.move(c[0], c[1], e, V.S) !== false) V.S.touch();
    });
    pre.addEventListener('mouseleave', function () {
      heat(false);
      if (d.leave) { d.leave(V.S); V.S.touch(); }
    });
    if (d.wheel) {
      pre.addEventListener('wheel', function (e) { if (d.wheel(e, V.S)) { e.preventDefault(); V.S.touch(); } }, { passive: false });
    }
    return p;
  }

  // what is left of a panel that has a window of its own: a box that says so, and a click brings the panel back
  function stubOf(d) {
    const w = d.cols;
    return {
      id: d.id, cols: w, rows: 3, fps: 5, pop: false, stub: true,
      draw: function (r) {
        r.box(0, 0, w, 3, V.label(d.id).toUpperCase());
        r.text(2, 1, 'in a window of its own', 2);
        r.textr(1, 1, w - 2, ' [ BRING BACK ] ', 1);
      },
      click: function () { if (V.onDock) V.onDock(d.id); }
    };
  }

  function buildFoot(host) {
    const sec = el('section', 'panel', 'p-foot');
    const pre = el('pre', '', 'foot');
    const rule = ' ' + new Array(105).join('=');
    pre.textContent = rule + '\n' +
      '  SPACE play/pause   LEFT/RIGHT seek 5 s   HOME restart   L loop   + - volume   T colours   ? help\n' +
      '  click the seek bar, the map, the piano roll or a section row to seek\n' +
      '  click [M] / [S] on a meter row to mute / solo a layer\n' +
      '  click the tracker header [<] [>] to page through the layers\n' +
      (V.popOk ? '  click [W] at the right end of a panel title, or press W, to open that panel in a window of its own\n' : '') + rule + '\n' +
      '  ' + W.APP.name + ' ' + W.APP.version + '. Every graph is drawn from the MIDI file that is open. Made with GitHub Copilot.';
    sec.appendChild(pre);
    host.appendChild(sec);
  }

  function observe() {
    if (io) io.disconnect();
    io = null;
    if (!('IntersectionObserver' in window)) return;
    io = new IntersectionObserver(function (ents) {
      ents.forEach(function (en) {
        for (let i = 0; i < V.panels.length; i++) {
          if (V.panels[i].sec === en.target) { V.panels[i].vis = en.isIntersecting; if (en.isIntersecting) V.panels[i].html = null; }
        }
      });
      V.S.touch();
    }, { rootMargin: '120px 0px' });
    V.panels.forEach(function (p) { p.vis = false; io.observe(p.sec); });
  }

  const byIdOf = function () {
    const byId = {};
    W.panels.forEach(function (d) { byId[d.id] = d; });
    return byId;
  };

  // (re)builds the whole page; hidden = panel ids the user switched off. A panel that is in a window of its own leaves a small box behind.
  V.build = function (hidden) {
    const wrap = $('wrap');
    V.hidden = hidden || [];
    V.rebuild = false;
    wrap.innerHTML = '';
    V.panels = [];
    const byId = byIdOf();
    const off = function (id) { return V.hidden.indexOf(id) >= 0 || (!byId[id] && id !== 'foot'); };
    const add = function (host, id) { addPanel(host, V.detached.indexOf(id) >= 0 ? stubOf(byId[id]) : byId[id]); };
    LAYOUT.forEach(function (it) {
      if (Array.isArray(it)) {
        const ids = it.filter(function (id) { return !off(id); });
        if (!ids.length) return;
        const row = el('div', 'row');
        ids.forEach(function (id) {
          const half = el('div', 'half');
          add(half, id);
          row.appendChild(half);
        });
        wrap.appendChild(row);
      } else if (it === 'foot') buildFoot(wrap);
      else if (!off(it)) add(wrap, it);
    });
    observe();
    V.S.touch();
  };

  // a window that shows some panels of its own: only these, one under the other, and the widest one decides the width of the page.
  // Returns the ids that were built.
  V.buildOnly = function (ids) {
    const wrap = $('wrap');
    wrap.innerHTML = '';
    V.panels = [];
    const byId = byIdOf();
    const list = V.ids().filter(function (id) { return ids.indexOf(id) >= 0 && byId[id] && byId[id].pop !== false; });
    let widest = 0;
    list.forEach(function (id) {
      const p = addPanel(wrap, byId[id]);
      p.sec.style.width = byId[id].cols + 'ch';
      widest = Math.max(widest, byId[id].cols);
    });
    V.setCols(Math.max(56, widest));
    observe();
    V.S.touch();
    return list;
  };

  // the panels that are in windows of their own are taken off this page (false: nothing changed). With no document open there is no page
  // to build: V.rebuild remembers that the next one must be.
  V.setDetached = function (ids) {
    const next = (ids || []).filter(V.canDetach);
    if (next.join() === V.detached.join()) return false;
    V.detached = next;
    if (V.S && V.S.M) V.build(V.hidden); else V.rebuild = true;
    return true;
  };

  // after another document was opened: panels whose height depends on it get new rasters
  V.relayout = function () {
    V.panels.forEach(function (p) { if (typeof p.d.rows === 'function') sizePanel(p); else p.html = null; });
    V.S.touch();
  };

  V.focusPanel = function (id) {
    const s = $('p-' + id);
    if (s && s.scrollIntoView) s.scrollIntoView({ block: 'start' });
  };

  // ---------------------------------------------------------------- the seek bar (3 rows under the buttons)
  V.drawBar = function () {
    const S = V.S, M = S.M, seek = $('seek');
    if (!M || !seek) return;
    const C = V.cols, BW = C - 2, narrow = C < 90;
    if (seekR.cols !== C) seekR = new W.Raster(C, 3);
    const r = seekR, a = S.at || M.at(S.pos);
    r.clear();
    const ttl = ' ' + String(S.title || '').toUpperCase().slice(0, narrow ? 18 : 34) + (S.doc && S.doc.dirty ? ' *' : '') + ' ';
    const x0 = r.text(0, 0, ttl, 1);
    const hint = narrow ? '' : S.pencil ? 'pencil on: draw in the roll, seek below ' : 'click below to seek ';
    // what does not fit between the title and the hint is left out, the least important first
    const parts = [U.fmtT(S.pos, 1) + ' / ' + U.fmtT(M.total, 1), 'bar ' + (a.bar + 1) + '/' + M.info.nbars, a.bpm.toFixed(1) + ' bpm', M.key.name,
      'section ' + (a.si + 1) + '/' + M.sections.length];
    const room = C - hint.length - x0 - 2;
    let info = '';
    for (let i = 0; i < parts.length; i++) {
      const next = info ? info + '   ' + parts[i] : parts[i];
      if (next.length > room) break;
      info = next;
    }
    r.text(x0 + 1, 0, info, 0);
    if (hint) r.textr(0, 0, C, hint, 2);
    const pf = clamp(S.pos / M.total, 0, 1);
    r.put(0, 1, '['); r.put(C - 1, 1, ']');
    r.hbar(1, 1, BW, pf, '#', '.');
    r.put(1 + Math.min(BW - 1, Math.floor(pf * BW)), 1, '|', 1);
    r.hline(1, 2, BW, ' ');
    M.sections.forEach(function (s, i) {
      const c0 = 1 + Math.floor(s.t0 / M.total * BW);
      const c1 = i + 1 < M.sections.length ? 1 + Math.floor(M.sections[i + 1].t0 / M.total * BW) : 1 + Math.floor(M.dur / M.total * BW);
      r.put(c0, 2, '|');
      r.text(c0 + 1, 2, String(i + 1), 0, Math.max(0, c1 - c0 - 1));
      if (i === a.si) r.restyle(c0, 2, Math.max(1, c1 - c0), 1, 1);
    });
    const h = r.html();
    if (seek._h !== h) { seek.innerHTML = h; seek._h = h; }
  };

  // a click on the seek bar: rows 1 and 2, columns 1..V.cols-2. loose (while dragging): any row, and a pointer outside the bar counts as its end
  V.seekAt = function (e, loose) {
    const S = V.S, seek = $('seek');
    if (!S.M || !seek) return;
    const C = V.cols, BW = C - 2;
    const rc = seek.getBoundingClientRect();
    let col = Math.floor((e.clientX - rc.left) / (rc.width / C));
    const row = Math.floor((e.clientY - rc.top) / (rc.height / 3));
    if (loose) col = clamp(col, 1, BW);
    if ((loose || row >= 1) && col >= 1 && col <= BW) S.seek((col - 1 + 0.5) / BW * S.M.total);
  };

  // ---------------------------------------------------------------- frame loop
  V.frame = function (ts) {
    const S = V.S;
    V.lastFrame = ts;
    S.tick();
    if (!S.M || !(S.playing || ts < S.dirtyUntil)) return;
    W.prep(S);
    let need = false;
    for (let i = 0; i < V.panels.length; i++) if (V.panels[i].vis && SNAP_PANELS[V.panels[i].d.id]) { need = true; break; }
    if (need) S.A.snapshot(S, S.snap);
    for (let i = 0; i < V.panels.length; i++) {
      const p = V.panels[i];
      if (!p.vis || p.broken || !p.d.draw) continue;
      if (ts - p.last < 1000 / p.d.fps - 4) continue;
      p.last = ts;
      try {
        // a panel whose height depends on the document (the rack lists the channels that have notes) follows an edit
        if (typeof p.d.rows === 'function' && p.d.rows(S) !== p.r.rows) sizePanel(p);
        p.r.clear();
        p.d.draw(p.r, S, p.stroke);
        if (canPop(p)) p.r.text(p.d.cols - POP_X, 0, POP, p.hot ? 1 : 0);
        const h = p.r.html();
        if (h !== p.html) { p.pre.innerHTML = h; p.html = h; }
      } catch (e) {
        p.broken = true;
        p.pre.textContent = 'panel "' + p.d.id + '" failed: ' + e.message;
        V.error('panel ' + p.d.id + ': ' + e.message + (e.stack ? '\n' + String(e.stack).split('\n').slice(0, 3).join('\n') : ''));
      }
    }
    if (ts - barLast > 60) { barLast = ts; V.drawBar(); }
  };
})(window.W = window.W || {});
