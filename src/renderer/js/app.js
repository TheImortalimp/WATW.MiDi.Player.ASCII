/* Application: state, transport, layout, panel scheduling, track list, README dropdown, keyboard. */
(function (W) {
  'use strict';
  const U = W.u, clamp = U.clamp;
  const pad2 = function (n) { return (n < 10 ? '0' : '') + n; };

  // ---------------------------------------------------------------- state (no DOM, so it can be exercised from node)
  W.makeState = function (data) {
    const S = {
      data: data, idx: 0, M: null, pos: 0, playing: false, loop: false, auto: true, light: false, vol: 0.8, dirtyUntil: 0,
      mute: [], solo: [], act: [], aud: [], lvl: new Float32Array(0), hits: [],
      pressed: new Int8Array(128), chrT: new Float32Array(12), chr: new Float32Array(12),
      roll: { lo: null, hi: null }, trkPage: 0, sg: null, snap: W.silent.makeSnap(),
      at: null, anySolo: false, nAct: 0, nLayAct: 0
    };
    S.setTrack = function (i) {
      S.idx = i;
      S.M = W.model.build(data.tracks[i], data.drums);
      const nl = S.M.layers.length;
      S.mute = new Array(nl).fill(false);
      S.solo = new Array(nl).fill(false);
      S.aud = new Array(nl).fill(true);
      S.act = S.M.layers.map(function () { return []; });
      S.lvl = new Float32Array(nl);
      S.hits = [];
      S.roll = { lo: null, hi: null };
      S.trkPage = 0;
      S.sg = null;
      S.pos = 0;
      S.pressed.fill(0);
      S.chr.fill(0);
      W.prep(S);
    };
    S.masterDb = function (pos) { return S.M.masterAtBar(S.M.beatAt(pos) / S.M.bpb); };
    S.touch = function () { S.dirtyUntil = (typeof performance !== 'undefined' ? performance.now() : 0) + 1600; };
    return S;
  };

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- DOM application
  const $ = function (id) { return document.getElementById(id); };
  const KEY = 'weather-at-the-window.midi-visualizer.v1';
  const SNAP_PANELS = { spectrum: 1, spectro: 1, scope: 1, gonio: 1 };
  const LAYOUT = ['banner', 'now', 'tracks', 'map', 'roll', 'keys', 'meters', 'spectrum', 'spectro', 'scope',
    ['gonio', 'chroma'], ['drums', 'tempo'], 'tracker', 'monitor', '#graphs', 'dyn', 'poly', 'reg', ['heat', 'durh'], ['pch', 'ivl'],
    'sections', 'readme', 'foot'];
  let S = null, A = W.silent, panels = [], errCount = 0, errSeen = {}, barLast = 0, statusLast = '';
  const seekR = new W.Raster(106, 3);

  function el(tag, cls, id) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (id) e.id = id;
    return e;
  }
  function showError(msg) {
    if (errSeen[msg] || errCount > 6) return;
    errSeen[msg] = 1; errCount++;
    const w = $('wrap');
    if (!w) return;
    const d = el('div', 'err');
    d.textContent = msg;
    w.insertBefore(d, w.firstChild);
  }
  window.addEventListener('error', function (e) {
    showError('error: ' + (e.message || e) + (e.filename ? '  (' + String(e.filename).split('/').pop() + ':' + e.lineno + ')' : ''));
  });
  window.addEventListener('unhandledrejection', function (e) {
    showError('promise: ' + ((e.reason && e.reason.message) || e.reason));
  });

  function loadPrefs() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function savePrefs() {
    try { localStorage.setItem(KEY, JSON.stringify({ vol: S.vol, loop: S.loop, auto: S.auto, light: S.light, idx: S.idx })); } catch (e) { /* storage may be blocked on file: pages */ }
  }

  // ---- font size: make 106 monospace columns fill the window
  function fit() {
    const root = document.documentElement, probe = $('probe');
    const fs = parseFloat(getComputedStyle(root).fontSize) || 13;
    const adv = probe.getBoundingClientRect().width / 100;
    if (!(adv > 0)) return;
    const px = clamp(Math.floor((root.clientWidth - 14) / (106 * adv / fs) * 4) / 4, 7, 16);
    root.style.setProperty('--fs', px + 'px');
  }

  // ---------------------------------------------------------------- panels
  function sizePanel(p) {
    const rows = typeof p.d.rows === 'function' ? p.d.rows(S) : p.d.rows;
    if (!p.r || p.r.rows !== rows) {
      p.r = new W.Raster(p.d.cols, rows);
      p.pre.style.height = (rows * 1.14) + 'em';
    }
    p.html = null;
  }

  function addPanel(host, d) {
    const sec = el('section', 'panel', 'p-' + d.id);
    const pre = el('pre', d.click ? 'click' : '', 'pre-' + d.id);
    sec.appendChild(pre);
    host.appendChild(sec);
    const p = { d: d, sec: sec, pre: pre, r: null, vis: true, last: -1e9, html: null, broken: false };
    panels.push(p);
    sizePanel(p);
    if (d.click) {
      pre.addEventListener('click', function (e) {
        const rc = pre.getBoundingClientRect();
        const col = Math.floor((e.clientX - rc.left) / (rc.width / d.cols)), row = Math.floor((e.clientY - rc.top) / (rc.height / p.r.rows));
        d.click(col, row, e, S);
        S.touch();
      });
    }
    return p;
  }

  // ---- track list
  const TCOLS = [
    ['#', 3, 1, function (T) { return pad2(T.n); }],
    ['TRACK', 16, 0, function (T) { return T.name; }],
    ['KEY', 9, 0, function (T) { return T.key; }],
    ['BPM', 5, 1, function (T) { return Math.round(T.bpm); }],
    ['METER', 5, 1, function (T) { return T.bpb + '/4'; }],
    ['TIME', 6, 1, function (T) { return U.fmtT(T.mp3, 0); }],
    ['BARS', 5, 1, function (T) { return T.nbars; }],
    ['LAYERS', 6, 1, function (T) { return T.layers.length; }],
    ['CUES', 5, 1, function (T) { return T.amb.length; }],
    ['NOTES', 14, 0, function (T) { return [T.master.tape ? 'tape' : '', T.sections.some(function (s) { return s.key; }) ? 'modulates' : ''].filter(Boolean).join(' '); }]
  ];
  function tcell(c, v) { return c[2] ? U.lpad(v, c[1]) : U.pad(v, c[1]); }
  function trackLine(T) { return ' ' + TCOLS.map(function (c) { return tcell(c, c[3](T)); }).join('  '); }
  function trackHead() { return ' ' + TCOLS.map(function (c) { return tcell(c, c[0]); }).join('  '); }
  function buildTracks(host, data) {
    const sec = el('section', 'panel', 'p-tracks');
    const box = el('div', '', 'tracks');
    const hd = el('pre', 'hd');
    hd.textContent = ' ' + '-'.repeat(104) + '\n' + U.pad(trackHead(), 98) + 'MIDI\n ' + '-'.repeat(104);
    box.appendChild(hd);
    data.tracks.forEach(function (T, i) {
      const row = el('div', 'tr');
      const b = el('button', 'trk');
      b.type = 'button'; b.dataset.i = String(i);
      b.textContent = U.pad(trackLine(T), 98);
      b.title = 'Play ' + T.stem;
      b.addEventListener('click', function () {
        if (S.idx === i) { if (S.playing) S.pause(); else S.play(); } else S.goTrack(i, true);
        b.blur();
      });
      const a = el('a', 'mid');
      a.href = encodeURI('MIDI/' + T.stem + '.mid');
      a.setAttribute('download', T.stem + '.mid');
      a.title = 'Download the MIDI sequence of this track';
      a.textContent = '[.mid]';
      row.appendChild(b); row.appendChild(a);
      box.appendChild(row);
    });
    const ft = el('pre', 'hd');
    ft.textContent = ' ' + '-'.repeat(104);
    box.appendChild(ft);
    sec.appendChild(box);
    host.appendChild(sec);
  }
  function markTrack() {
    const bs = document.querySelectorAll('#tracks .trk');
    for (let i = 0; i < bs.length; i++) bs[i].classList.toggle('sel', i === S.idx);
  }

  // ---- README dropdown
  function buildReadme(host, text) {
    const sec = el('section', 'panel', 'p-readme');
    const det = el('details', '', 'readme');
    const sum = el('summary');
    const label = 'README.md  -  the MIDI sequences, instruments and effects of all twelve tracks';
    sum.textContent = '[+] ' + label + '   (click to open)';
    const bar = el('div', '', 'mdbar');
    bar.innerHTML = '<span>JUMP TO <select id="md-jump" aria-label="Jump to a README section"></select></span>' +
      '<a id="md-save" download="README.md" href="#">[ save README.md ]</a><a href="README.md" id="md-open">[ open README.md ]</a>';
    const md = el('div', '', 'md');
    det.appendChild(sum); det.appendChild(bar); det.appendChild(md);
    sec.appendChild(det);
    host.appendChild(sec);
    let done = false;
    function jump(slug) {
      const h = document.getElementById('md-' + slug);
      if (h) md.scrollTo({ top: Math.max(0, h.offsetTop - 6) });
    }
    function render() {
      done = true;
      const res = W.md.render(text);
      md.innerHTML = res.html;
      const sel = $('md-jump');
      let opts = '<option value="">- choose a section -</option>';
      res.toc.forEach(function (t) {
        if (t.lvl < 2 || t.lvl > 3) return;
        opts += '<option value="' + t.id + '">' + (t.lvl === 3 ? '\u00a0\u00a0\u00a0\u00a0' : '') + W.md.esc(t.text) + '</option>';
      });
      sel.innerHTML = opts;
      sel.addEventListener('change', function () { if (sel.value) jump(sel.value); sel.blur(); });
      md.addEventListener('click', function (e) {
        const a = e.target.closest ? e.target.closest('a[data-md]') : null;
        if (a) { e.preventDefault(); jump(a.getAttribute('data-md')); }
      });
      try { $('md-save').href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); } catch (e) { $('md-save').style.display = 'none'; }
    }
    det.addEventListener('toggle', function () {
      sum.textContent = (det.open ? '[-] ' : '[+] ') + label + (det.open ? '' : '   (click to open)');
      if (det.open && !done) render();
    });
    function openIfTarget() { if (location.hash === '#p-readme' && !det.open) det.open = true; }
    window.addEventListener('hashchange', openIfTarget);
    document.addEventListener('click', function (e) {
      const a = e.target.closest ? e.target.closest('a[href="#p-readme"]') : null;
      if (a) { det.open = true; }
    });
  }

  function buildFoot(host) {
    const sec = el('section', 'panel', 'p-foot');
    const pre = el('pre', '', 'foot');
    pre.textContent = ' ' + '='.repeat(104) + '\n' +
      '  SPACE play/pause   LEFT/RIGHT seek 5 s (SHIFT 30 s)   [ and ] previous/next track   L loop   A auto-next   Q synth detail\n' +
      '  + and - volume   HOME stop   0-9 jump to 0-90 %   click the seek bar, the arrangement map, the piano roll or a section row to seek\n' +
      '  click [M] / [S] on a meter row to mute / solo a layer   click the tracker header [<] [>] to page through the layers\n' +
      ' ' + '='.repeat(104) + '\n' +
      '  Weather at the Window: Twelve Elements. Every graph is drawn from the embedded MIDI sequences (12 files, 960 PPQ). One self-contained file.';
    sec.appendChild(pre);
    host.appendChild(sec);
  }

  function buildLayout(data, readmeText) {
    const wrap = $('wrap');
    wrap.innerHTML = '';
    panels = [];
    const byId = {};
    W.panels.forEach(function (d) { byId[d.id] = d; });
    LAYOUT.forEach(function (it) {
      if (Array.isArray(it)) {
        const row = el('div', 'row');
        it.forEach(function (id) {
          const half = el('div', 'half');
          addPanel(half, byId[id]);
          row.appendChild(half);
        });
        wrap.appendChild(row);
      } else if (it === 'banner') {
        const sec = el('section', 'panel', 'p-banner');
        const pre = el('pre', '', 'banner');
        pre.innerHTML = W.bannerHtml();
        sec.appendChild(pre); wrap.appendChild(sec);
      } else if (it === 'tracks') buildTracks(wrap, data);
      else if (it === 'readme') buildReadme(wrap, readmeText);
      else if (it === 'foot') buildFoot(wrap);
      else if (it.charAt(0) === '#') { const m = el('span', 'mark', 'p-' + it.slice(1)); wrap.appendChild(m); }
      else addPanel(wrap, byId[it]);
    });
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(function (ents) {
        ents.forEach(function (en) {
          for (let i = 0; i < panels.length; i++) {
            if (panels[i].sec === en.target) { panels[i].vis = en.isIntersecting; if (en.isIntersecting) panels[i].html = null; }
          }
        });
        S.touch();
      }, { rootMargin: '120px 0px' });
      panels.forEach(function (p) { p.vis = false; io.observe(p.sec); });
    }
  }

  // ---------------------------------------------------------------- transport
  function relayout() { panels.forEach(function (p) { if (typeof p.d.rows === 'function') sizePanel(p); else p.html = null; }); }

  function initEngine() {
    if (!W.engine || !W.engine.available) { S.note = 'Web Audio is not available here: silent visual mode'; return Promise.resolve(); }
    return W.engine.init().then(function (ok) {
      if (!ok) { S.note = 'audio engine could not start (' + W.engine.error + '): silent visual mode'; return; }
      A = W.engine;
      S.snap = A.makeSnap();
      A.load(S.M); A.setVolume(S.vol); A.setQuality(S.light); A.audibleChanged(S);
      S.note = '';
    }, function (e) { S.note = 'audio engine failed (' + ((e && e.message) || e) + '): silent visual mode'; });
  }

  function install() {
    S.play = function () {
      if (S.playing || S.starting) return;
      const go = function () { S.starting = false; A.play(S.pos); S.playing = true; S.touch(); updateButtons(); };
      if (!S.audioTried) { S.audioTried = true; S.starting = true; initEngine().then(go, go); } else go();
    };
    S.pause = function () { if (!S.playing) return; S.pos = A.now(); A.pause(); S.playing = false; S.touch(); updateButtons(); };
    S.stop = function () { A.stop(); S.playing = false; S.pos = 0; S.sg = null; W.prep(S); S.touch(); updateButtons(); };
    S.seek = function (t) {
      t = clamp(t, 0, S.M.total - 0.05);
      S.pos = t;
      if (S.sg) S.sg.cols.length = 0;
      A.seek(t);
      W.prep(S);
      S.touch();
    };
    S.goTrack = function (i, play) {
      const n = S.data.tracks.length;
      i = ((i % n) + n) % n;
      const was = play === undefined ? S.playing : play;
      A.stop(); S.playing = false;
      S.setTrack(i);
      relayout();
      A.load(S.M); A.setQuality(S.light); A.setVolume(S.vol);
      markTrack();
      document.title = pad2(S.M.n) + ' ' + S.M.trk.name + ' - Weather at the Window - MIDI Visualizer';
      savePrefs();
      S.touch();
      if (was) S.play(); else updateButtons();
    };
    const audChanged = function () { W.prep(S); A.audibleChanged(S); S.touch(); };
    S.toggleMute = function (li) { S.mute[li] = !S.mute[li]; audChanged(); };
    S.toggleSolo = function (li) { S.solo[li] = !S.solo[li]; audChanged(); };
    S.setVol = function (v) { S.vol = clamp(Math.round(v * 20) / 20, 0, 1); A.setVolume(S.vol); savePrefs(); S.touch(); };
    S.setLoop = function (b) { S.loop = b; savePrefs(); updateButtons(); };
    S.setAuto = function (b) { S.auto = b; savePrefs(); updateButtons(); };
    S.setLight = function (b) { S.light = b; A.setQuality(b); savePrefs(); updateButtons(); };
  }

  function onEnd() {
    if (S.loop) { S.seek(0); return; }
    if (S.auto && S.idx < S.data.tracks.length - 1) { S.goTrack(S.idx + 1, true); return; }
    S.stop();
  }
  function tick() {
    if (!S.playing) return;
    S.pos = A.now();
    if (S.pos >= S.M.total) onEnd();
  }

  // ---------------------------------------------------------------- header bar
  function updateButtons() {
    const set = function (id, txt, on) {
      const b = $(id);
      if (b.textContent !== txt) b.textContent = txt;
      if (on !== undefined) b.setAttribute('aria-pressed', on ? 'true' : 'false');
    };
    set('b-play', S.starting ? '[ ... ]' : (S.playing ? '[ PAUSE ]' : '[ PLAY ]'));
    set('b-loop', S.loop ? '[ LOOP: ON ]' : '[ LOOP: OFF ]', S.loop);
    set('b-auto', S.auto ? '[ NEXT: ON ]' : '[ NEXT: OFF ]', S.auto);
    set('b-q', S.light ? '[ SYNTH: LIGHT ]' : '[ SYNTH: FULL ]', S.light);
  }
  function drawBar() {
    const M = S.M, T = M.trk, r = seekR, a = S.at || M.at(S.pos);
    r.clear();
    const x0 = r.text(0, 0, ' ' + pad2(T.n) + ' ' + T.name.toUpperCase() + ' ', 1);
    r.text(x0 + 1, 0, U.fmtT(S.pos, 1) + ' / ' + U.fmtT(M.total, 1) + '   bar ' + (a.bar + 1) + '/' + T.nbars + '   ' + a.bpm.toFixed(1) + ' bpm   ' + T.key + '   section ' + (a.si + 1) + '/' + M.sections.length);
    r.textr(0, 0, 106, 'click below to seek ', 2);
    const BW = 104, pf = clamp(S.pos / M.total, 0, 1);
    r.put(0, 1, '['); r.put(105, 1, ']');
    r.hbar(1, 1, BW, pf, '#', '.');
    r.put(1 + Math.min(BW - 1, Math.floor(pf * BW)), 1, '|', 1);
    r.hline(1, 2, BW, ' ');
    M.sections.forEach(function (s, i) {
      const c0 = 1 + Math.floor(s.t0 / M.total * BW), c1 = i + 1 < M.sections.length ? 1 + Math.floor(M.sections[i + 1].t0 / M.total * BW) : 1 + Math.floor(M.dur / M.total * BW);
      r.put(c0, 2, '|');
      r.text(c0 + 1, 2, String(i + 1), 0, Math.max(0, c1 - c0 - 1));
      if (i === a.si) r.restyle(c0, 2, Math.max(1, c1 - c0), 1, 1);
    });
    const h = r.html();
    const seek = $('seek');
    if (seek._h !== h) { seek.innerHTML = h; seek._h = h; }
    const st = 'VOL ' + Math.round(S.vol * 100) + '%  ' + (S.note ? S.note : A.status());
    if (st !== statusLast) { $('status').textContent = st; statusLast = st; }
  }

  // ---------------------------------------------------------------- frame loop
  function frame(ts) {
    requestAnimationFrame(frame);
    tick();
    if (!(S.playing || ts < S.dirtyUntil)) return;
    W.prep(S);
    let need = false;
    for (let i = 0; i < panels.length; i++) if (panels[i].vis && SNAP_PANELS[panels[i].d.id]) { need = true; break; }
    if (need) A.snapshot(S, S.snap);
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      if (!p.vis || p.broken) continue;
      if (ts - p.last < 1000 / p.d.fps - 4) continue;
      p.last = ts;
      try {
        p.r.clear();
        p.d.draw(p.r, S);
        const h = p.r.html();
        if (h !== p.html) { p.pre.innerHTML = h; p.html = h; }
      } catch (e) {
        p.broken = true;
        p.pre.textContent = 'panel "' + p.d.id + '" failed: ' + e.message;
        showError('panel ' + p.d.id + ': ' + e.message + (e.stack ? '\n' + String(e.stack).split('\n').slice(0, 3).join('\n') : ''));
      }
    }
    if (ts - barLast > 60) { barLast = ts; drawBar(); }
  }

  // ---------------------------------------------------------------- input
  function bindButtons() {
    const bind = function (id, fn) { const b = $(id); b.addEventListener('click', function () { fn(); b.blur(); }); };
    bind('b-play', function () { if (S.playing) S.pause(); else S.play(); });
    bind('b-stop', function () { S.stop(); });
    bind('b-prev', function () { if (S.pos > 3) S.seek(0); else S.goTrack(S.idx - 1); });
    bind('b-next', function () { S.goTrack(S.idx + 1); });
    bind('b-loop', function () { S.setLoop(!S.loop); });
    bind('b-auto', function () { S.setAuto(!S.auto); });
    bind('b-q', function () { S.setLight(!S.light); });
    bind('b-vd', function () { S.setVol(S.vol - 0.1); });
    bind('b-vu', function () { S.setVol(S.vol + 0.1); });
    $('seek').addEventListener('click', function (e) {
      const rc = $('seek').getBoundingClientRect();
      const col = Math.floor((e.clientX - rc.left) / (rc.width / 106)), row = Math.floor((e.clientY - rc.top) / (rc.height / 3));
      if (row >= 1 && col >= 1 && col <= 104) S.seek((col - 1 + 0.5) / 104 * S.M.total);
    });
    document.addEventListener('click', function (e) {
      const a = e.target.closest ? e.target.closest('a') : null;
      if (a) setTimeout(function () { a.blur(); }, 0);
    });
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'SELECT' || tg === 'TEXTAREA' || tg === 'SUMMARY' || tg === 'BUTTON' || tg === 'A') return;
      const k = e.key;
      let used = true;
      if (k === ' ') { if (S.playing) S.pause(); else S.play(); }
      else if (k === 'ArrowLeft') S.seek(S.pos - (e.shiftKey ? 30 : 5));
      else if (k === 'ArrowRight') S.seek(S.pos + (e.shiftKey ? 30 : 5));
      else if (k === '[' || k === ',') { if (S.pos > 3) S.seek(0); else S.goTrack(S.idx - 1); }
      else if (k === ']' || k === '.') S.goTrack(S.idx + 1);
      else if (k === 'l' || k === 'L') S.setLoop(!S.loop);
      else if (k === 'a' || k === 'A') S.setAuto(!S.auto);
      else if (k === 'q' || k === 'Q') S.setLight(!S.light);
      else if (k === '+' || k === '=') S.setVol(S.vol + 0.1);
      else if (k === '-' || k === '_') S.setVol(S.vol - 0.1);
      else if (k === 'Home') S.stop();
      else if (k.length === 1 && k >= '0' && k <= '9') S.seek(S.M.total * (k.charCodeAt(0) - 48) / 10);
      else used = false;
      if (used) e.preventDefault();
    });
  }

  // ---------------------------------------------------------------- boot
  function boot() {
    const probe = el('span', '', 'probe');
    probe.textContent = 'M'.repeat(100);
    document.body.appendChild(probe);
    const data = JSON.parse($('data-json').textContent);
    const readme = JSON.parse($('readme-json').textContent);
    const pr = loadPrefs();
    S = W.makeState(data);
    S.vol = typeof pr.vol === 'number' ? clamp(pr.vol, 0, 1) : 0.8;
    S.loop = !!pr.loop; S.auto = pr.auto !== false; S.light = !!pr.light;
    S.setTrack(clamp(pr.idx | 0, 0, data.tracks.length - 1));
    S.note = W.engine && W.engine.available ? 'audio ready - the in-page synth starts on PLAY' : 'Web Audio is not available here: silent visual mode';
    install();
    fit();
    buildLayout(data, readme);
    bindButtons();
    A.load(S.M);
    markTrack();
    updateButtons();
    document.title = pad2(S.M.n) + ' ' + S.M.trk.name + ' - Weather at the Window - MIDI Visualizer';
    window.addEventListener('resize', function () { fit(); S.touch(); });
    document.addEventListener('visibilitychange', function () { S.touch(); });
    setInterval(tick, 250);
    S.touch();
    requestAnimationFrame(frame);
    W.S = S;
    window.__ready = true;
  }

  try { boot(); } catch (e) { showError('startup failed: ' + e.message + (e.stack ? '\n' + e.stack : '')); }
})(window.W = window.W || {});
