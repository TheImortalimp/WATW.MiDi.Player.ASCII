/* The app's check of itself: window.__watwSelfTest(opts) looks at what a person would otherwise look at by eye (does every colour pair render, do the
   dialogs keep their shape, do the panels draw, do the workers and the MP3 export work in this very window) and resolves with
     {ok, total, passed, failed: [{name, why}], checks: [{name, ok, ms, n, why?, skipped?}], notes: [], info: {}, ms}
   The desktop app's smoke test (npm run smoke, src/main/smoke.cjs) calls it and fails when ok is false. In a browser, from the console:
     console.log(__watwSelfTest.format(await __watwSelfTest()))
   opts.only: ['themes', 'dialogs'] runs just those checks (the names are in __watwSelfTest.names).
   It makes no sound and keeps no change. From the welcome screen it opens a demo to have something to look at and returns to the welcome screen
   at the end; with a document open it leaves that document as it is. The colours and the settings are put back, the dialogs it opens are closed
   again, and a key press that it makes up does not start the sound engine (app.js only starts it for a real gesture). It does not ask for
   MIDI access. A page that is hidden (the desktop smoke test) has no animation frames and slow timers, so nothing here waits for either. */
(function (W) {
  'use strict';
  if (typeof document === 'undefined') return;

  const BUDGET = 40000;            // ms for the whole run; the desktop smoke test allows it 45 s
  const MAX_WHY = 8;               // messages kept for one check
  const PRINTABLE = /^[\x20-\x7e\n\t]*$/;
  const JUNK = /\bundefined\b|\bNaN\b|\bInfinity\b|\[object /;
  const JS = /(java|ecma)script/i;
  const $ = function (id) { return document.getElementById(id); };
  const now = function () { return performance.now(); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // a message-channel round trip: a task that is not slowed down in a hidden page, unlike a timer
  const yieldNow = function () {
    return new Promise(function (resolve) {
      const ch = new MessageChannel();
      ch.port1.onmessage = function () { ch.port1.close(); ch.port2.close(); resolve(); };
      ch.port2.postMessage(0);
    });
  };
  const limit = function (p, ms, what) {
    return new Promise(function (resolve, reject) {
      const t = setTimeout(function () { reject(new Error(what + ' took longer than ' + ms / 1000 + ' s')); }, ms);
      p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  };
  // {value}, {error} or {late}: how a promise ended within ms
  const settled = function (p, ms) {
    return new Promise(function (resolve) {
      const t = setTimeout(function () { resolve({ late: true }); }, ms);
      Promise.resolve(p).then(function (v) { clearTimeout(t); resolve({ value: v }); }, function (e) { clearTimeout(t); resolve({ error: e }); });
    });
  };

  const named = function (e) {
    return !!((e.getAttribute('aria-label') || '').trim() || (e.getAttribute('title') || '').trim() || (e.textContent || '').trim() ||
      (e.getAttribute('aria-labelledby') || '').trim() || (e.tagName === 'INPUT' && (e.value || '').trim()));
  };
  const stray = function (text) {
    for (let i = 0; i < text.length; i++) {
      const k = text.charCodeAt(i);
      if ((k < 32 && k !== 10 && k !== 9) || k > 126) {
        return 'U+' + ('0000' + k.toString(16).toUpperCase()).slice(-4) + ' near "' + text.slice(Math.max(0, i - 14), i + 14).replace(/[^\x20-\x7e]/g, '?') + '"';
      }
    }
    return '';
  };
  // 'rgb(1, 2, 3)' as '#010203' ('' for anything else, 'none' for transparent)
  const cssHex = function (s) {
    const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(String(s).trim());
    if (!m) return '';
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return 'none';
    return '#' + [m[1], m[2], m[3]].map(function (v) { v = +v; return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  };
  const finite = function (v) { return typeof v === 'number' && isFinite(v); };

  function Check(name) {
    this.name = name;
    this.fails = [];
    this.more = 0;
    this.notes = [];
    this.n = 0;
    this.skipped = '';
    this.dead = false;
    this.info = null;
  }
  Check.prototype.ok = function (cond, msg) {
    this.n++;
    if (cond) return true;
    if (this.fails.length < MAX_WHY) this.fails.push(typeof msg === 'function' ? msg() : msg); else this.more++;
    return false;
  };
  Check.prototype.note = function (msg) { if (this.notes.length < 6) this.notes.push(this.name + ': ' + msg); };
  Check.prototype.skip = function (why) { this.skipped = why; };
  // a check that was given up (its time ran out) must not go on opening dialogs
  Check.prototype.alive = function () { if (this.dead) throw new Error('given up'); };

  // ---------------------------------------------------------------- helpers for the dialogs
  const popTo = function (n) {
    const ui = W.ui;
    for (let guard = 0; ui.stack.length > n && guard < 40; guard++) ui.top().close('selftest');
  };
  const hasWelcome = function () { return W.ui.stack.some(function (d) { return d.o && d.o.full; }); };
  // a key press at the focused element; true when a handler called preventDefault
  const press = function (key, o) {
    const target = document.activeElement || document.body;
    const ev = new KeyboardEvent('keydown', Object.assign({ key: key, code: key, bubbles: true, cancelable: true }, o || {}));
    return !target.dispatchEvent(ev);
  };

  // what every dialog box must look like: every line exactly as wide as the box, nothing outside printable ASCII, every control named
  function shape(c, label, D) {
    const box = D.box;
    c.ok(box.getAttribute('role') === 'dialog' && box.getAttribute('aria-modal') === 'true' && !!box.getAttribute('aria-label'),
      label + ': it needs role=dialog, aria-modal and an aria-label');
    const lines = [].filter.call(box.children, function (e) { return e.classList.contains('ln'); });
    c.ok(lines.length >= 5, label + ': only ' + lines.length + ' lines');
    let wrong = 0, sample = '';
    lines.forEach(function (ln) {
      let bad = '';
      if (ln.querySelector('input, select, textarea, button.sw')) {
        // a text field or a colour button has the width that the style gives it, not one that its text shows: the line is measured instead
        const range = document.createRange();
        range.selectNodeContents(ln);
        const want = ln.getBoundingClientRect().width, got = range.getBoundingClientRect().width;
        if (Math.abs(got - want) > 1.5) bad = 'its content is ' + got.toFixed(1) + ' px wide in a line of ' + want.toFixed(1) + ' px: "' + ln.textContent.replace(/\s+$/, '').slice(0, 50) + '"';
      } else if (ln.textContent.length !== D.w) bad = ln.textContent.length + ' characters: "' + ln.textContent.replace(/\s+$/, '').slice(0, 50) + '"';
      if (bad) { wrong++; if (!sample) sample = bad; }
    });
    c.ok(!wrong, label + ': ' + wrong + ' of ' + lines.length + ' lines do not fill the box of ' + D.w + ' characters; the first is ' + sample);
    const text = box.textContent, bad = stray(text), junk = JUNK.exec(text);
    c.ok(!bad, label + ': text outside printable ASCII, ' + bad);
    c.ok(!junk, label + ': the text contains "' + (junk && junk[0]) + '"');
    const nameless = [].filter.call(box.querySelectorAll('button, input, select, [role="checkbox"], [role="tab"]'), function (e) { return !named(e); });
    c.ok(!nameless.length, label + ': ' + nameless.length + ' control(s) have no accessible name, for instance <' + (nameless[0] && nameless[0].outerHTML.slice(0, 80)) + '>');
    c.ok(box.scrollWidth <= box.clientWidth + 2, label + ': the box is ' + box.clientWidth + ' px wide but its lines need ' + box.scrollWidth);
    D.box.querySelectorAll('button.sw').forEach(function (b) {
      c.ok(!!W.themes.has(b.dataset.theme) && !!b.getAttribute('aria-label'), label + ': a theme button without a known theme or a label');
    });
  }

  // how a dialog is left: Escape closes what can be closed (and a promise settles), Tab stays inside; the page behind it is inert while it is there
  async function leave(c, name, D, ret, n0, o) {
    const ui = W.ui, app = $('app');
    o = o || {};
    c.ok(app.hasAttribute('inert'), name + ': the page behind it is not inert');
    c.ok(D.focusables().length >= 1, name + ': nothing in it can take the focus');
    if (document.hasFocus()) c.ok(D.box.contains(document.activeElement), name + ': the focus is not inside it');
    if (!D.closable) {
      press('Escape');
      c.ok(!D.closed && ui.stack.indexOf(D) >= 0, name + ': Escape closed a dialog that must stay');
      return;
    }
    c.ok(press('Tab'), name + ': Tab is not kept inside the dialog');
    if (document.hasFocus()) c.ok(D.box.contains(document.activeElement), name + ': Tab moved the focus out of it');
    press('Escape');
    c.ok(D.closed && ui.stack.length === n0, name + ': Escape does not close it (stack ' + ui.stack.length + ', expected ' + n0 + ')');
    if (!D.closed) popTo(n0);
    if (ret && typeof ret.then === 'function') {
      const s = await settled(ret, 1500);
      c.ok(!s.late && !s.error, name + ': the answer does not arrive when it is closed');
      if (!s.late && 'value' in o) c.ok(s.value === o.value, name + ': closed with Escape it answers ' + String(s.value) + ', expected ' + String(o.value));
    }
    c.ok(app.hasAttribute('inert') === (ui.stack.length > 0), name + ': the page is ' + (app.hasAttribute('inert') ? 'still inert' : 'not inert') + ' with ' + ui.stack.length + ' dialog(s) open');
  }

  async function whole(c, name, open, o) {
    const ui = W.ui, n0 = ui.stack.length;
    let ret, D;
    try { ret = open(); } catch (e) { c.ok(false, name + ': opening it threw ' + e.message); popTo(n0); return null; }
    D = ui.top();
    if (!c.ok(!!D && ui.stack.length === n0 + 1, name + ': opening it did not put one dialog on the stack (' + n0 + ' before, ' + ui.stack.length + ' after)')) { popTo(n0); return null; }
    shape(c, name, D);
    await leave(c, name, D, ret, n0, o);
    return D;
  }

  // a document to render and export that does not depend on what is open: eight bars with one chord in the first
  function tinyState() {
    const C = W.compose;
    const song = C.create({ title: 'Self test', bpm: 120, num: 4, den: 4, bars: 8, ppq: 480 });
    [60, 64, 67].forEach(function (p) { C.addNote(song, { t: 0, dur: 960, pitch: p, vel: 100, ch: 0 }); });
    const S = W.makeState();
    W.edit.attach(S);
    S.setDoc(W.doc.fromSong(song, { title: 'Self test', kind: 'new', minEnd: 8 * C.barTicks(song) }));
    return S;
  }

  // ---------------------------------------------------------------- the checks, in the order they run
  const CHECKS = [];
  const check = function (name, ms, run, o) { CHECKS.push(Object.assign({ name: name, limit: ms, run: run }, o || {})); };

  const MODULES = ['u', 'Raster', 'font', 'gm', 'midi', 'theory', 'model', 'banner', 'panels', 'silent', 'prep', 'doc', 'makeState', 'compose', 'edit', 'inst', 'audioCore',
    'audio', 'midiio', 'loudness', 'offline', 'mp3', 'exporter', 'APP', 'view', 'ui', 'dialogs', 'settingsDialog', 'exportDialog', 'instDialog', 'windowsDialog', 'sync',
    'popout', 'themes', 'settings', 'store', 'app', 'S'];
  const BRIDGE = ['openFile', 'readFile', 'pathForFile', 'getRecent', 'addRecent', 'clearRecent', 'getSettings', 'setSettings', 'saveFile', 'pickSoundFont', 'onOpenFile'];

  check('boot', 4000, function (c) {
    c.ok(window.__ready === true, 'the app has not finished starting (window.__ready is ' + window.__ready + ')');
    MODULES.forEach(function (k) { c.ok(W[k] !== undefined && W[k] !== null, 'W.' + k + ' is missing'); });
    if (W.themes) c.ok(W.themes.list.length >= 12, 'only ' + W.themes.list.length + ' colour themes');
    if (W.APP) c.ok(W.APP.samples.length === 12, W.APP.samples.length + ' demo names, not 12');
    if (W.view && W.panels) W.view.ids().forEach(function (id) { c.ok(W.panels.some(function (d) { return d.id === id; }), 'no panel is drawn for "' + id + '"'); });
    const banners = document.querySelectorAll('.err');
    c.ok(!banners.length, function () { return 'an error banner is showing: ' + banners[0].textContent.slice(0, 200); });
    c.ok(!!$('probe') && !!$('live') && !!$('layer') && !!$('wrap') && !!$('bar'), 'a part of the page is missing (probe, live, layer, wrap or bar)');
    c.ok(!!document.title && document.documentElement.lang === 'en', 'the page needs a title and a language');
    const w = window.watw, desktop = !!(w && w.isElectron);
    if (desktop) BRIDGE.forEach(function (k) { c.ok(typeof w[k] === 'function', 'window.watw.' + k + ' is not a function'); });
    const versions = {};
    if (w && w.versions && typeof w.versions === 'object') Object.keys(w.versions).slice(0, 8).forEach(function (k) { versions[k] = String(w.versions[k]); });
    c.info = {
      version: W.APP && W.APP.version, desktop: desktop, platform: String((w && w.platform) || navigator.platform || ''), versions: versions,
      agent: navigator.userAgent.slice(0, 160), window: window.innerWidth + 'x' + window.innerHeight + ' at ' + (window.devicePixelRatio || 1) + 'x',
      visibility: document.visibilityState, focus: document.hasFocus(), cols: W.view && W.view.cols, panels: W.panels && W.panels.length,
      api: { audio: typeof window.AudioContext, offline: typeof window.OfflineAudioContext, worklet: typeof window.AudioWorkletNode, midi: typeof navigator.requestMIDIAccess,
        worker: typeof window.Worker, broadcast: typeof window.BroadcastChannel }
    };
    c.ok(!!W.offline && W.offline.available, 'Web Audio with audio worklets is not available, so there is no MP3 export and no sound engine');
  });

  check('assets', 15000, async function (c, env) {
    const core = W.audioCore, engines = core && core.ENGINES ? core.ENGINES : {};
    const list = [
      { url: 'css/app.css', type: /css/i, min: 2000 }, { url: 'js/mp3-worker.js', type: JS, min: 200 }, { url: 'js/pulse-worker.js', type: JS, min: 100 },
      { url: 'audio/tick-worker.js', type: JS, min: 100 }, { url: 'vendor/lamejs.iife.js', type: JS, min: 100000 }
    ];
    Object.keys(engines).forEach(function (id) { list.push({ url: engines[id].module, type: JS, min: 500, generated: id === 'sf' }); });
    const desktop = !!(window.watw && window.watw.isElectron);
    const get = function (url) {
      return fetch(url, { cache: 'no-store' }).then(function (r) {
        return r.ok ? r.arrayBuffer().then(function (b) { return { r: r, bytes: b }; }) : { r: r, bytes: null };
      }, function (e) { return { error: e }; });
    };
    const names = W.APP.samples;
    const [files, demos] = await Promise.all([
      Promise.all(list.map(function (a) { return get(a.url); })),
      Promise.all(names.map(function (n) { return get('samples/' + encodeURIComponent(n) + '.mid'); }))
    ]);
    list.forEach(function (a, i) {
      const f = files[i];
      if (a.generated && (f.error || !f.r.ok) && !desktop) { c.note(a.url + ' is not served here (it is built by npm run build:worklets); the SoundFont engine will not start'); return; }
      if (!c.ok(!f.error && f.r.ok, a.url + ': ' + (f.error ? f.error.message : 'HTTP ' + f.r.status) + (a.generated ? ' (it is built by npm run build:worklets)' : ''))) return;
      const type = f.r.headers.get('content-type') || '';
      c.ok(a.type.test(type), a.url + ': served as "' + type + '"');
      c.ok(f.bytes.byteLength >= a.min, a.url + ': only ' + f.bytes.byteLength + ' bytes');
    });
    demos.forEach(function (f, i) {
      const n = names[i];
      if (!c.ok(!f.error && f.r.ok && f.bytes, 'the demo "' + n + '": ' + (f.error ? f.error.message : 'HTTP ' + (f.r && f.r.status)))) return;
      const u8 = new Uint8Array(f.bytes);
      c.ok(String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) === 'MThd', 'the demo "' + n + '" is not a MIDI file');
      try {
        const song = W.midi.parse(u8);
        c.ok(song.tracks.length >= 1, 'the demo "' + n + '" has no tracks');
      } catch (e) { c.ok(false, 'the demo "' + n + '" does not parse: ' + e.message); }
      if (i === 3) env.demo = { name: n, bytes: u8 };
    });
    try {
      const font = await fetch(core.FONT_URL, { cache: 'no-store' });
      if (font.ok) c.note('the SoundFont is installed (' + Math.round((+font.headers.get('content-length') || 0) / 1048576) + ' MB)');
      else c.note('no SoundFont (' + core.FONT_URL + ' is HTTP ' + font.status + '): the built-in synth plays; npm run fetch:soundfont adds the SoundFont engine');
      if (font.body && font.body.cancel) font.body.cancel();
    } catch (e) { c.note('the SoundFont could not be asked for: ' + e.message); }
  });

  check('welcome', 4000, async function (c, env) {
    if (!hasWelcome()) { c.skip('the welcome screen is not showing'); return; }
    await welcomeShape(c, 'welcome');
  });

  async function welcomeShape(c, label) {
    const ui = W.ui, D = ui.top();
    if (!c.ok(!!D && D.o.full && !D.closable, label + ': the welcome dialog is not the top dialog or can be closed')) return;
    shape(c, label, D);
    c.ok(D.root.classList.contains('full'), label + ': it is not the full-screen box');
    c.ok(D.box.querySelectorAll('button.sw').length === W.themes.list.length, label + ': there should be one theme button for each of the ' + W.themes.list.length + ' themes');
    c.ok(D.box.querySelectorAll('button[aria-label^="Open the demo"]').length === W.APP.samples.length, label + ': there should be a button for each of the ' + W.APP.samples.length + ' demos');
    ['OPEN .MID', 'NEW FROM SCRATCH', 'SETTINGS', 'HELP', 'RESET SETTINGS'].forEach(function (t) {
      c.ok([].some.call(D.box.querySelectorAll('button'), function (b) { return b.textContent.indexOf(t) >= 0; }), label + ': there is no ' + t + ' button');
    });
    const pressed = D.box.querySelectorAll('button.sw[aria-pressed="true"]');
    c.ok(pressed.length === 1 && pressed[0].dataset.theme === W.settings.get('theme'), label + ': the theme button that is pressed is not the current theme');
    press('Escape');
    c.ok(!D.closed && ui.top() === D, label + ': Escape closed it');
    await yieldNow();
  }

  // the first document of a run from the welcome screen: a demo, opened the way a click on it would
  check('open', 6000, function (c, env) {
    if (!env.fresh) { c.skip('a document is open already'); return; }
    if (!c.ok(!!env.demo, 'no demo bytes: the assets check found none')) return;
    // a person may have started the sound engine in this window already (a click on a demo, then REFRESH): that is not what is checked here
    const running = W.S.A !== W.silent;
    W.app.openBytes(env.demo.bytes, env.demo.name + '.mid', '');
    if (!c.ok(!!W.S.M, 'the demo "' + env.demo.name + '" did not open')) return;
    env.opened = true;
    c.ok(W.S.title.toUpperCase().indexOf('GROWTH') >= 0, 'the title of the demo is "' + W.S.title + '"');
    c.ok(!$('bar').hidden && !$('wrap').hidden, 'the header and the panels stay hidden although a document is open');
    c.ok(!W.ui.stack.length, 'a dialog is still open (' + W.ui.stack.length + ')');
    c.ok(running || W.S.A === W.silent, 'opening a demo started the sound engine');
  });

  check('menu', 4000, async function (c) {
    const S = W.S;
    if (!S || !S.M) { c.skip('no document is open'); return; }
    ['t-play', 't-rew', 't-stop', 't-loop', 't-vdn', 't-vup', 'm-new', 'm-load', 'm-export', 'm-dev', 'm-set', 'm-inst', 'm-refresh', 'm-reset', 'm-help'].forEach(function (id) {
      const b = $(id);
      if (c.ok(!!b && b.tagName === 'BUTTON', '#' + id + ' is not a button in the header')) c.ok(named(b), '#' + id + ' has no accessible name');
    });
    const bar = $('bar'), buttons = bar.querySelectorAll('button');
    c.ok(!bar.hidden && buttons.length >= 20, 'the header shows ' + buttons.length + ' buttons');
    [].forEach.call(buttons, function (b) { c.ok(named(b), 'a header button has no accessible name: ' + b.outerHTML.slice(0, 80)); });
    c.ok(bar.querySelectorAll('button.sw').length === W.themes.list.length, 'the header has ' + bar.querySelectorAll('button.sw').length + ' theme buttons');
    // the frame loop draws the seek bar a moment after a document opens (a hidden window can take a little longer)
    for (let t0 = now(); !($('seek') && $('seek').textContent.length > 20) && now() - t0 < 1500;) await sleep(25);
    c.ok(!!$('seek') && $('seek').textContent.length > 20, 'the seek bar is empty');
    c.ok($('app').getAttribute('inert') === null, 'the page is inert although no dialog is open');
  });

  check('themes', 8000, function (c, env) {
    const ST = W.settings, T = W.themes, html = document.documentElement;
    const probe = document.createElement('pre');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.position = 'absolute';
    probe.style.left = '-9999px';
    probe.style.top = '0';
    probe.innerHTML = '<i>x</i><u>x</u><b>x</b><em>x</em>';
    document.body.appendChild(probe);
    try {
      T.list.forEach(function (t) {
        ST.set('theme', t.id);
        const body = getComputedStyle(document.body), k = probe.children, cs = function (el, p) { return cssHex(getComputedStyle(el)[p]); };
        c.ok(ST.get('theme') === t.id, t.id + ': the setting did not take');
        c.ok(html.getAttribute('data-theme') === t.id, t.id + ': data-theme is "' + html.getAttribute('data-theme') + '"');
        c.ok(html.style.colorScheme === (t.dark ? 'dark' : 'light'), t.id + ': color-scheme is "' + html.style.colorScheme + '"');
        c.ok(cssHex(body.color) === t.fg && cssHex(body.backgroundColor) === t.bg, t.id + ': the page is ' + cssHex(body.color) + ' on ' + cssHex(body.backgroundColor) + ', expected ' + t.fg + ' on ' + t.bg);
        c.ok((document.querySelector('meta[name="theme-color"]') || { content: '' }).content === t.bg, t.id + ': the theme-color of the window is not the background');
        c.ok(cs(k[0], 'backgroundColor') === t.fg && cs(k[0], 'color') === t.bg, t.id + ': inverse text is not the background colour on the text colour');
        c.ok(cs(k[1], 'color') === t.dim, t.id + ': dim text is ' + cs(k[1], 'color') + ', expected ' + t.dim);
        c.ok(cs(k[2], 'backgroundColor') === t.dim && cs(k[2], 'color') === t.bg, t.id + ': dim blocks are not the background colour on the dim colour');
        c.ok(cs(k[3], 'color') === t.acc, t.id + ': accent text is ' + cs(k[3], 'color') + ', expected ' + t.acc);
        const min = t.min || 4.5, dimMin = t.dimMin || min;
        c.ok(T.contrast(cssHex(body.color), cssHex(body.backgroundColor)) >= min, t.id + ': the text contrast is below ' + min);
        c.ok(T.contrast(cs(k[1], 'color'), cssHex(body.backgroundColor)) >= dimMin, t.id + ': the dim text contrast is below ' + dimMin);
        c.ok(T.contrast(cs(k[3], 'color'), cssHex(body.backgroundColor)) >= min, t.id + ': the accent contrast is below ' + min);
        document.querySelectorAll('button.sw').forEach(function (b) {
          const want = b.dataset.theme === t.id ? 'true' : 'false';
          c.ok(b.getAttribute('aria-pressed') === want, t.id + ': the button of "' + b.dataset.theme + '" says aria-pressed=' + b.getAttribute('aria-pressed'));
        });
      });
    } finally {
      probe.remove();
      ST.set('theme', env.theme0);
      ST.flush();
    }
    c.ok(T.has(env.theme0) && html.getAttribute('data-theme') === env.theme0, 'the first theme (' + env.theme0 + ') did not come back');
  });

  check('fonts', 4000, function (c) {
    const box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    box.style.position = 'absolute';
    box.style.left = '-9999px';
    box.style.top = '0';
    box.style.visibility = 'hidden';
    box.style.whiteSpace = 'pre';
    const spans = [];
    for (let k = 32; k <= 126; k++) {
      const s = document.createElement('div');
      s.style.display = 'inline-block';
      s.textContent = new Array(101).join(String.fromCharCode(k));
      box.appendChild(s);
      box.appendChild(document.createElement('br'));
      spans.push(s);
    }
    document.body.appendChild(box);
    try {
      const ref = spans[77 - 32].getBoundingClientRect().width, off = [];
      spans.forEach(function (s, i) { if (Math.abs(s.getBoundingClientRect().width - ref) > 1) off.push(String.fromCharCode(32 + i) + ' (' + (s.getBoundingClientRect().width / 100).toFixed(2) + ' px)'); });
      c.ok(ref > 0, 'the text has no width');
      c.ok(!off.length, 'these characters are not as wide as "M" (' + (ref / 100).toFixed(2) + ' px), so the ASCII art would drift: ' + off.slice(0, 12).join(' '));
      const cs = getComputedStyle(document.body), lh = parseFloat(cs.lineHeight) / parseFloat(cs.fontSize);
      c.ok(Math.abs(lh - 1.14) < 0.01, 'the line height is ' + lh.toFixed(3) + ' times the font size, not 1.14');
      const probe = $('probe');
      c.ok(Math.abs(probe.getBoundingClientRect().width / 100 - ref / 100) < 0.01, 'the width of a cell that the page measures differs from the one of the text');
      c.info = { advance: +(ref / 100).toFixed(3), size: cs.fontSize, family: cs.fontFamily.split(',')[0].replace(/"/g, '') };
    } finally { box.remove(); }
  });

  check('dialogs', 15000, async function (c, env) {
    const ui = W.ui, n0 = ui.stack.length, LONG = 'This text has to be wrapped over several lines of the box, and it holds a file path that is longer than the box is wide: ' +
      'C:\\Users\\Someone\\Documents\\Music\\A folder with a rather long name\\Another long folder name to be sure\\a song with a long name.mid. The last sentence ends here.';
    const D = W.dialogs;
    await whole(c, 'help', function () { return D.help(); });
    await whole(c, 'new project', function () { return D.newProject({}); }, { value: null });
    await whole(c, 'rename', function () { return D.rename('Self test'); }, { value: null });
    await whole(c, 'confirm', function () { return D.confirm({ title: 'Self test', text: LONG, yes: 'YES', no: 'NO', danger: true }); }, { value: false });
    await whole(c, 'alert', function () { return D.alert({ title: 'Self test', text: LONG }); }, { value: undefined });
    c.alive();

    // the settings dialog has pages: every one is looked at in the same dialog, as a click on its tab would
    const SD = W.settingsDialog;
    let dlg = SD.open(SD.pages[0]);
    if (c.ok(!!dlg && ui.top() === dlg && SD.isOpen(), 'settings: it did not open')) {
      SD.pages.forEach(function (p) {
        SD.open(p);
        c.ok(SD.page === p, 'settings: the page "' + p + '" did not open (it shows "' + SD.page + '")');
        shape(c, 'settings/' + p, dlg);
      });
      await leave(c, 'settings', dlg, null, n0);
      c.ok(!SD.isOpen(), 'settings: still open after Escape');
    }
    c.alive();

    // typing into the dialogs that ask for a title, and answering them
    const make = function (open, field, button) {
      const p = open(), top = ui.top();
      const input = top && top.box.querySelector('input[aria-label="Project title"]');
      const go = top && [].find.call(top.box.querySelectorAll('button'), function (b) { return b.textContent.indexOf(button) >= 0; });
      if (!c.ok(!!input && !!go, field + ': the title field or the ' + button + ' button is missing')) { popTo(n0); return null; }
      input.value = 'Self test title';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      go.click();
      return p;
    };
    const created = make(function () { return D.newProject({}); }, 'new project', 'CREATE');
    if (created) {
      const s = await settled(created, 1500);
      c.ok(s.value && s.value.title === 'Self test title' && s.value.bpm === 120 && s.value.num === 4 && s.value.den === 4, 'new project: CREATE answered ' + JSON.stringify(s.value));
      c.ok(ui.stack.length === n0, 'new project: it did not close after CREATE');
    }
    const renamed = make(function () { return D.rename('Old name'); }, 'rename', 'RENAME');
    if (renamed) {
      const s = await settled(renamed, 1500);
      c.ok(s.value === 'Self test title', 'rename: RENAME answered ' + JSON.stringify(s.value));
      c.ok(ui.stack.length === n0, 'rename: it did not close after RENAME');
    }
    c.alive();

    if (W.S && W.S.M) {
      await whole(c, 'export', function () { return W.exportDialog.open(); });
      c.ok(!W.exportDialog.isOpen(), 'export: still open after Escape');
      await whole(c, 'instrument rack', function () { return W.instDialog.open(0); });
      c.ok(!W.instDialog.isOpen(), 'instrument rack: still open after Escape');
      await whole(c, 'windows', function () { return W.windowsDialog.open(); });
      c.ok(!W.windowsDialog.isOpen(), 'windows: still open after Escape');
    } else c.note('the export, instrument rack and windows dialogs need an open document');
    c.ok(ui.stack.length === n0, 'dialogs: ' + (ui.stack.length - n0) + ' were left open');
    popTo(n0);
  });

  check('panels', 15000, function (c, env) {
    if (!c.ok(!!env.demo, 'no demo bytes: the assets check found none')) return;
    // drawn from a state of their own, so that it does not matter what is open (or that nothing is)
    const S = W.makeState();
    W.edit.attach(S);
    S.setDoc(W.doc.fromBytes(env.demo.bytes, env.demo.name + '.mid', ''));
    let drawn = 0;
    [0, 0.4].forEach(function (f) {
      S.pos = f * S.M.total;
      W.prep(S);
      if (S.A && S.A.snapshot) S.A.snapshot(S, S.snap);
      W.panels.forEach(function (d) {
        c.alive();
        const label = d.id + (f ? ' at 40%' : '');
        try {
          const rows = typeof d.rows === 'function' ? d.rows(S) : d.rows;
          if (!c.ok(rows >= 1 && rows <= 200 && rows === Math.floor(rows) && d.cols >= 10 && d.cols <= 106, label + ': ' + d.cols + ' columns by ' + rows + ' rows')) return;
          const r = new W.Raster(d.cols, rows);
          r.clear();
          d.draw(r, S);
          drawn++;
          let junk = 0;
          for (let i = 0; i < r.ch.length; i++) if (r.ch[i] < 32 || r.ch[i] > 126 || r.st[i] > 4) junk++;
          c.ok(!junk, label + ': ' + junk + ' cells hold a character outside 32..126 or a style above 4');
          const text = r.plain(), bad = JUNK.exec(text);
          c.ok(text.replace(/\s/g, '').length >= 8, label + ': it draws (almost) nothing');
          c.ok(!bad, label + ': the picture contains "' + (bad && bad[0]) + '"');
        } catch (e) { c.ok(false, label + ' threw ' + e.message); }
      });
    });
    c.info = { drawn: drawn };

    // the panels of the page, drawn by the frame loop itself (a hidden page has no animation frames: one is made here)
    const V = W.view, live = W.S;
    if (!live || !live.M || !V.panels.length) { c.note('no document is open: the panels of the page were not drawn'); return; }
    const vis = V.panels.map(function (p) { return p.vis; });
    V.panels.forEach(function (p) { p.vis = true; p.last = -1e9; });
    live.touch();
    try { V.frame(now()); } finally { V.panels.forEach(function (p, i) { p.vis = vis[i]; }); }
    V.panels.forEach(function (p) {
      const id = p.d.id, text = p.pre.textContent;
      c.ok(!p.broken, 'the page panel "' + id + '" failed: ' + text.slice(0, 120));
      c.ok(text.replace(/\s/g, '').length >= 8, 'the page panel "' + id + '" is empty');
      c.ok(p.pre.getAttribute('role') === 'img' && !!p.pre.getAttribute('aria-label'), 'the page panel "' + id + '" has no role=img and aria-label');
      c.ok(!JUNK.test(text), 'the page panel "' + id + '" contains undefined, NaN or Infinity');
    });
    c.ok(!document.querySelector('.err'), 'the frame loop raised an error banner');
    c.ok(V.panels.length >= V.ids().length - V.hidden.length, 'the page holds ' + V.panels.length + ' panels');
  });

  check('ascii', 4000, function (c) {
    const check1 = function (what, text) { const bad = stray(text); c.ok(!bad, what + ' holds text outside printable ASCII: ' + bad); };
    const S = W.S, user = S && S.M ? String(S.title) + ' ' + String((S.doc && S.doc.fileName) || '') : '';
    // the title of a file that the person opened may be anything; the demo's is plain
    if (!PRINTABLE.test(user)) { c.note('the open document has a title outside ASCII, so the text of the page is not checked'); }
    else {
      check1('the page', $('app').textContent);
      check1('the status line', $('live').textContent);
    }
    check1('the dialog layer', $('layer').textContent);
    check1('the title of the window', document.title);
    let attrs = 0;
    document.querySelectorAll('[aria-label], [title]').forEach(function (e) {
      const t = (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '');
      if (!PRINTABLE.test(t) && PRINTABLE.test(user)) { attrs++; check1('an aria-label or title (' + e.tagName.toLowerCase() + ')', t); }
    });
    c.ok(!attrs, attrs + ' aria-labels or titles hold text outside ASCII');
  });

  check('settings', 6000, async function (c) {
    const ST = W.settings, before = ST.get('exp.tail'), next = Math.abs(before - 1.5) < 0.01 ? 2.5 : 1.5;
    try {
      ST.set('exp.tail', next);
      c.ok(ST.get('exp.tail') === next, 'a setting that was set reads back as ' + ST.get('exp.tail'));
      ST.flush();
      const env = await W.store.load();
      c.ok(!!env && !!env.s && !!env.s.exp && env.s.exp.tail === next, 'the saved settings do not hold the change: ' + JSON.stringify(env && env.s && env.s.exp));
      if (env && env.s) c.ok(JSON.stringify(ST.normalize(env.s)) === JSON.stringify(ST.data()), 'the saved settings are not the live ones');
      const w = window.watw;
      if (w && w.getSettings) {
        const t0 = now();
        let got;
        do {
          const e = await w.getSettings();
          got = e && ((e.s || e).exp || {}).tail;
          if (got === next) break;
          await sleep(60);
        } while (now() - t0 < 2500);
        c.ok(got === next, 'the desktop app has not stored the settings (it holds exp.tail ' + got + ', expected ' + next + ')');
      } else c.note('a browser: the settings live in localStorage only');
    } finally {
      ST.set('exp.tail', before);
      ST.flush();
    }
    c.ok(ST.get('exp.tail') === before, 'the setting that was changed did not come back');
  });

  check('workers', 12000, async function (c) {
    c.ok(typeof BroadcastChannel === 'function', 'there is no BroadcastChannel, so windows of their own cannot follow the main window');
    if (typeof BroadcastChannel === 'function') {
      const name = 'watw-selftest-' + Math.random().toString(36).slice(2), a = new BroadcastChannel(name), b = new BroadcastChannel(name);
      try {
        const got = new Promise(function (res) { b.onmessage = function (e) { res(e.data); }; });
        a.postMessage({ hello: 42 });
        const s = await settled(got, 3000);
        c.ok(!s.late && s.value && s.value.hello === 42, 'a message on a BroadcastChannel did not arrive');
      } finally { a.close(); b.close(); }
    }

    // a worker that keeps its pace in a hidden window: the beat of the windows that talk to each other, and the timer of the playing song
    const beat = async function (url, start, stop, wanted, what) {
      let w, n = 0;
      try { w = new Worker(url); } catch (e) { c.ok(false, what + ': it cannot be started: ' + e.message); return; }
      try {
        const done = new Promise(function (res, rej) {
          w.onmessage = function () { if (++n >= wanted) res(); };
          w.onerror = function (ev) { rej(new Error('the worker failed' + (ev && ev.message ? ' (' + ev.message + ')' : ''))); };
        });
        w.postMessage(start);
        const s = await settled(done, 4000);
        c.ok(!s.late && !s.error, what + ': ' + (s.error ? s.error.message : 'only ' + n + ' of ' + wanted + ' beats in 4 s'));
        w.postMessage(stop);
      } finally { w.terminate(); }
    };
    await beat('js/pulse-worker.js', { cmd: 'start', ms: 20 }, { cmd: 'stop' }, 5, 'the pulse worker');
    await beat('audio/tick-worker.js', 'start', 'stop', 4, 'the tick worker');
    c.alive();

    // the MP3 encoder worker, asked directly: half a second of a sine wave
    let w;
    try { w = new Worker('js/mp3-worker.js'); } catch (e) { c.ok(false, 'the MP3 worker cannot be started: ' + e.message); return; }
    try {
      const ev = function (test, ms, what) {
        return new Promise(function (res, rej) {
          const t = setTimeout(function () { rej(new Error(what + ': no answer in ' + ms / 1000 + ' s')); }, ms);
          const on = function (e) { if (test(e.data || {})) { clearTimeout(t); w.removeEventListener('message', on); res(e.data); } };
          w.addEventListener('message', on);
          w.addEventListener('error', function (x) { clearTimeout(t); rej(new Error(what + ': the worker failed' + (x && x.message ? ' (' + x.message + ')' : ''))); }, { once: true });
        });
      };
      await ev(function (m) { return m.type === 'ready'; }, 5000, 'the MP3 worker did not say it is ready');
      const n = 22050, l = new Float32Array(n), r = new Float32Array(n);
      for (let i = 0; i < n; i++) l[i] = r[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / 44100);
      const done = ev(function (m) { return m.type === 'done' || m.type === 'error'; }, 8000, 'the MP3 worker did not finish');
      w.postMessage({ cmd: 'encode', left: l, right: r, sampleRate: 44100, kbps: 128, level: null }, [l.buffer, r.buffer]);
      const m = await done;
      c.ok(m.type === 'done', 'the MP3 worker failed: ' + m.message);
      if (m.type === 'done') {
        const b = m.bytes;
        c.ok(b instanceof Uint8Array && b.length > 4000 && b.length < 20000, 'half a second of MP3 is ' + (b && b.length) + ' bytes');
        c.ok(b && b[0] === 0xFF && (b[1] & 0xE0) === 0xE0, 'the MP3 worker did not return MP3 frames');
      }
    } catch (e) { c.ok(false, e.message); } finally { w.terminate(); }
  });

  check('render', 20000, async function (c) {
    if (!W.offline.available) { c.skip('no OfflineAudioContext with audio worklets'); return; }
    const S = tinyState(), M = S.M, sr = 44100, tail = 0.3, stages = [];
    const r = await W.offline.render(M, { engine: 'watw', quality: 'light', reverb: false, tail: tail, sampleRate: sr, rack: [], aud: W.exporter.audible(S), onStage: function (s) { stages.push(s); } });
    const ev = M.info.ev, expected = Math.max(1, Math.ceil((Math.max(M.info.dur, ev.n ? ev.t[ev.n - 1] : 0) + tail) * sr));
    c.ok(r.engines.indexOf('watw') >= 0, 'the WATW synth did not play: engines ' + r.engines.join(','));
    c.ok(!r.warnings.length, 'the render warns: ' + r.warnings.join('; '));
    c.ok(r.frames === expected && r.sampleRate === sr && r.l.length === expected && r.r.length === expected, 'the render has ' + r.frames + ' frames at ' + r.sampleRate + ' Hz, expected ' + expected + ' at ' + sr);
    let peak = 0, bad = 0, sum = 0;
    for (let i = 0; i < r.frames; i++) {
      const a = r.l[i], b = r.r[i];
      if (!finite(a) || !finite(b)) { bad++; continue; }
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
      sum += a * a + b * b;
    }
    c.ok(!bad, bad + ' samples are not numbers');
    c.ok(peak > 0.01 && peak <= 1.0001, 'the peak of the render is ' + peak.toFixed(4) + ' (it should sound, and stay at or below 1)');
    c.ok(sum > 0, 'the render is silent');
    c.ok(stages.indexOf('render') >= 0, 'the render never reported its stages: ' + stages.join(','));
    // the chord is at the start: the first second holds the sound, the last second is its decay or silence
    let first = 0, last = 0;
    for (let i = 0; i < sr; i++) first += Math.abs(r.l[i]);
    for (let i = r.frames - sr; i < r.frames; i++) last += Math.abs(r.l[i]);
    c.ok(first > 10 * last, 'the chord is not at the start of the render (the first second ' + first.toFixed(1) + ', the last ' + last.toFixed(1) + ')');
    c.info = { seconds: +r.seconds.toFixed(2), peak: +peak.toFixed(3), engines: r.engines };
  });

  check('export', 30000, async function (c) {
    if (!W.offline.available) { c.skip('no OfflineAudioContext with audio worklets'); return; }
    const X = W.exporter, S = tinyState(), stages = {};
    const task = X.mp3(S, { kbps: 128, tail: 0.3, level: 'album', engine: 'watw', quality: 'light', reverb: false, rack: [], onProgress: function (f, st) { stages[st] = f; } });
    let res;
    try { res = await limit(task.promise, 25000, 'the MP3 export'); } catch (e) { task.cancel(); throw e; }
    const b = res.bytes;
    c.ok(b instanceof Uint8Array && b.length > 1000, 'the MP3 is ' + (b && b.length) + ' bytes');
    c.ok(String.fromCharCode(b[0], b[1], b[2]) === 'ID3', 'the MP3 has no ID3 tag at its start');
    const tag = 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127));
    c.ok(b[tag] === 0xFF && (b[tag + 1] & 0xE0) === 0xE0, 'no MP3 frame follows the ID3 tag (at byte ' + tag + ')');
    const est = W.mp3.estimate(res.seconds, res.kbps);
    c.ok(b.length > 0.8 * est && b.length < 1.2 * est, 'the MP3 is ' + b.length + ' bytes, about ' + est + ' were expected for ' + res.seconds.toFixed(2) + ' s at ' + res.kbps + ' kbps');
    c.ok(res.kbps === 128 && res.sampleRate === 44100 && res.level === 'album', 'the MP3 is ' + res.kbps + ' kbps at ' + res.sampleRate + ' Hz, level ' + res.level);
    c.ok(res.engines.indexOf('watw') >= 0 && !res.warnings.length, 'the export used ' + res.engines.join(',') + (res.warnings.length ? ' and warns: ' + res.warnings.join('; ') : ''));
    c.ok(!res.silent && finite(res.lufs) && res.lufs < -8 && res.lufs > -30, 'the loudness of the MP3 is ' + res.lufs + ' LUFS');
    c.ok(finite(res.peakDb) && res.peakDb <= -1.5, 'the highest peak of the MP3 is ' + res.peakDb + ' dBFS, above the -2 dBFS ceiling');
    c.ok(stages.render !== undefined && stages.encode !== undefined, 'the export reported only these stages: ' + Object.keys(stages).join(','));
    // what a player would hear: the file decoded again
    let dec;
    try { dec = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); } catch (e) { c.ok(false, 'the MP3 cannot be decoded: ' + (e && e.message || e)); }
    if (dec) {
      c.ok(dec.numberOfChannels === 2 && dec.sampleRate === 44100, 'the decoded MP3 has ' + dec.numberOfChannels + ' channels at ' + dec.sampleRate + ' Hz');
      c.ok(Math.abs(dec.duration - res.seconds) < 0.25, 'the decoded MP3 lasts ' + dec.duration.toFixed(2) + ' s, the render ' + res.seconds.toFixed(2) + ' s');
      const m = W.loudness.measure(dec.getChannelData(0), dec.getChannelData(1), dec.sampleRate);
      c.ok(Math.abs(m.lufs - res.lufs) < 1, 'the decoded MP3 measures ' + m.lufs.toFixed(2) + ' LUFS, the export said ' + res.lufs.toFixed(2));
      c.ok(m.peakDb <= -1, 'the decoded MP3 peaks at ' + m.peakDb.toFixed(2) + ' dBFS');
      c.info = { bytes: b.length, seconds: +res.seconds.toFixed(2), lufs: +res.lufs.toFixed(2), decodedLufs: +m.lufs.toFixed(2), peakDb: +res.peakDb.toFixed(2), reached: res.reached };
    }
    // and the .mid of the same project
    // the notes of the chord are all that a file keeps of the eight bars: a loaded file ends with its last note, not with the end marker of its track
    const mid = X.midi(S), back = W.doc.fromBytes(mid, 'self-test.mid', '');
    c.ok(mid[0] === 0x4D && mid[1] === 0x54 && mid[2] === 0x68 && mid[3] === 0x64, 'the exported MIDI file does not start with MThd');
    c.ok(back.info.stats.notes === 3, 'the exported MIDI file holds ' + back.info.stats.notes + ' notes, expected 3');
    c.ok(Math.abs(back.info.dur - 1) < 0.02, 'the exported MIDI file lasts ' + back.info.dur.toFixed(2) + ' s, expected 1 s');
  });

  check('home', 8000, async function (c, env) {
    if (!env.opened) { c.skip('no demo was opened by the self-test'); return; }
    W.app.goHome();
    // the welcome screen of the desktop app waits for the list of recent files, a message from the main process
    for (let t0 = now(), i = 0; !hasWelcome() && now() - t0 < 4000; i++) await (i < 200 ? yieldNow() : sleep(25));
    env.opened = false;
    c.ok(!W.S.M, 'a document is still open after going home');
    c.ok($('bar').hidden && $('wrap').hidden, 'the header or the panels are still showing');
    if (c.ok(hasWelcome(), 'the welcome screen did not come back')) await welcomeShape(c, 'welcome again');
  }, { must: true });

  check('midi', 2000, function (c) {
    const api = typeof navigator.requestMIDIAccess === 'function';
    c.info = { webMidi: api };
    if (!api) c.note('this window has no Web MIDI, so MIDI devices cannot be used (the self-test never asks for access)');
  });

  check('errors', 2000, function (c) {
    const banners = document.querySelectorAll('.err');
    c.ok(!banners.length, function () { return 'an error banner appeared: ' + banners[0].textContent.slice(0, 300); });
  }, { must: true });

  // ---------------------------------------------------------------- the run
  let running = null;

  async function go(opts) {
    const out = { ok: true, total: 0, passed: 0, failed: [], checks: [], notes: [], info: {}, ms: 0 };
    const t0 = now();
    if (!W.S) {
      if (W.satellite && W.satellite.active) { out.skipped = 'this is a window of panels, not the main window'; return out; }
      out.ok = false;
      out.failed.push({ name: 'boot', why: 'the app has no state (W.S): it did not start' });
      return out;
    }
    const ST = W.settings, ui = W.ui, S = W.S;
    const env = { t0: t0, theme0: ST.get('theme'), demo: null, fresh: !S.M, opened: false, n0: ui.stack.length };
    const ensure0 = W.app.ensureAudio;
    // nothing in a self-test may start the sound engine (the rack dialog asks for it when it opens)
    W.app.ensureAudio = function () { return Promise.resolve(false); };
    const only = opts && Array.isArray(opts.only) ? opts.only : null;
    try {
      for (let i = 0; i < CHECKS.length; i++) {
        const spec = CHECKS[i];
        if (only && only.indexOf(spec.name) < 0 && !(env.opened && spec.name === 'home')) continue;
        const c = new Check(spec.name), t = now(), left = BUDGET - (t - t0);
        if (left < 1500 && !spec.must) c.ok(false, 'not run: the ' + BUDGET / 1000 + ' s of the self-test were used up');
        else {
          try { await limit(Promise.resolve().then(function () { return spec.run(c, env); }), spec.must ? spec.limit : Math.min(spec.limit, left + 1000), spec.name); }
          catch (e) {
            c.dead = true;
            const where = e && e.stack ? ' at ' + String(e.stack).split('\n').slice(1, 2).join('').trim().replace(/^at /, '').slice(-80) : '';
            c.ok(false, e && e.message === 'given up' ? 'it was given up' : 'it stopped: ' + ((e && e.message) || e) + where);
          }
        }
        const r = { name: c.name, ok: !c.fails.length, ms: Math.round(now() - t), n: c.n };
        if (c.skipped) r.skipped = c.skipped;
        if (c.fails.length) r.why = c.fails.join(' | ') + (c.more ? ' (and ' + c.more + ' more)' : '');
        if (c.info) out.info[c.name] = c.info;
        out.checks.push(r);
        c.notes.forEach(function (n) { out.notes.push(n); });
        await yieldNow();
      }
    } finally {
      W.app.ensureAudio = ensure0;
      // whatever a failed check left behind: the first colours, the dialogs that were opened, and the welcome screen if it was the start
      try { if (ST.get('theme') !== env.theme0) ST.set('theme', env.theme0); ST.flush(); } catch (e) { /* the result says what failed */ }
      if (env.opened) { try { W.app.goHome(); } catch (e) { /* the result says what failed */ } }
      else popTo(env.n0);
    }
    out.info.mode = env.fresh ? 'from the welcome screen (a demo was opened and closed)' : 'with a document open (left as it was)';
    out.checks.forEach(function (k) {
      if (k.skipped) return;
      out.total++;
      if (k.ok) out.passed++; else out.failed.push({ name: k.name, why: k.why });
    });
    out.ok = !out.failed.length;
    out.ms = Math.round(now() - t0);
    return out;
  }

  function run(opts) {
    if (running) return running;
    running = go(opts || {}).then(function (r) { running = null; return r; }, function (e) { running = null; throw e; });
    return running;
  }

  run.names = CHECKS.map(function (k) { return k.name; });
  run.format = function (r) {
    const lines = ['WATW self-test: ' + (r.ok ? 'PASS' : 'FAIL') + ', ' + r.passed + ' of ' + r.total + ' checks passed in ' + (r.ms / 1000).toFixed(1) + ' s'];
    (r.checks || []).forEach(function (k) {
      lines.push((k.skipped ? 'skip' : k.ok ? 'ok  ' : 'FAIL') + '  ' + k.name + '  (' + k.ms + ' ms, ' + k.n + ' asserts)' + (k.skipped ? '  ' + k.skipped : '') + (k.why ? '\n        ' + k.why.split(' | ').join('\n        ') : ''));
    });
    (r.notes || []).forEach(function (n) { lines.push('note: ' + n); });
    return lines.join('\n');
  };
  window.__watwSelfTest = run;
})(window.W = window.W || {});
