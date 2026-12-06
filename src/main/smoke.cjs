'use strict';
// --smoke-test: load the real page in a hidden window, probe the platform and the security rules, write one JSON result.
const fs = require('node:fs');
const path = require('node:path');

const SAMPLE_PREFERRED = '01 Fire-Flame.mid';
const WORKLET_PREFERRED = 'audio/block-queue.mjs';

function withTimeout(promise, ms, what) {
  let timer;
  const limit = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(what + ' timed out after ' + ms + ' ms')), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function listDir(dir) {
  try { return fs.readdirSync(dir); } catch (e) { return []; }
}

function pickFixtures(roots) {
  const mids = listDir(roots.samples).filter((f) => /\.(mid|midi|kar|rmi)$/i.test(f));
  const sample = mids.includes(SAMPLE_PREFERRED) ? SAMPLE_PREFERRED : mids[0] || null;
  const sampleAbs = sample ? path.join(roots.samples, sample) : null;
  const sampleSize = sampleAbs ? fs.statSync(sampleAbs).size : 0;

  const sf = listDir(roots.soundfonts).filter((f) => /\.sf2$/i.test(f)).sort()[0];
  const soundfont = sf ? { name: sf, size: fs.statSync(path.join(roots.soundfonts, sf)).size } : null;

  let worklet = null;
  if (fs.existsSync(path.join(roots.renderer, ...WORKLET_PREFERRED.split('/')))) worklet = WORKLET_PREFERRED;
  else {
    const alt = listDir(path.join(roots.renderer, 'audio')).find((f) => /\.m?js$/i.test(f));
    if (alt) worklet = 'audio/' + alt;
  }
  return { sample, sampleAbs, sampleSize, soundfont, worklet };
}

// ---- Page side: these functions are stringified and run inside the page; they may only use their own scope. ----

async function pageFunctional(p) {
  const checks = {};
  const info = {};
  const failures = {};
  const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
  const timeout = (promise, ms, what) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(what + ' timed out after ' + ms + ' ms')), ms))]);
  async function check(name, fn, ms) {
    try {
      const out = await timeout(Promise.resolve().then(fn), ms || 15000, name);
      checks[name] = true;
      if (out !== undefined && out !== true) info[name] = out;
    } catch (e) {
      checks[name] = false;
      failures[name] = String((e && e.message) || e);
    }
  }
  const tag = (u8, from, to) => String.fromCharCode.apply(null, Array.from(u8.subarray(from, to)));
  const rejects = async (fn, what) => {
    try { await fn(); } catch (e) { return String((e && e.message) || e); }
    throw new Error(what + ' should have been rejected');
  };
  const w = window.watw;

  await check('page', async () => {
    expect(location.protocol === 'app:' && location.host === 'watw', 'unexpected location ' + location.href);
    expect(location.origin === 'app://watw', 'unexpected origin ' + location.origin);
    expect(window.isSecureContext === true, 'the page is not a secure context');
    expect(document.readyState === 'complete', 'document.readyState is ' + document.readyState);
    return { title: document.title, sharedArrayBuffer: typeof SharedArrayBuffer, crossOriginIsolated: window.crossOriginIsolated === true };
  });

  await check('isolation', async () => {
    const leaked = ['require', 'process', 'module', 'exports', 'Buffer', 'global', 'ipcRenderer', 'electron'].filter((k) => typeof window[k] !== 'undefined');
    expect(leaked.length === 0, 'Node/Electron globals visible to the page: ' + leaked.join(', '));
  });

  await check('bridge', async () => {
    expect(w && w.isElectron === true, 'window.watw is missing');
    const names = ['openFile', 'readFile', 'pathForFile', 'getRecent', 'addRecent', 'clearRecent', 'getSettings', 'setSettings', 'saveFile', 'pickSoundFont', 'onOpenFile', 'toggleFullscreen'];
    const missing = names.filter((k) => typeof w[k] !== 'function');
    expect(missing.length === 0, 'missing functions: ' + missing.join(', '));
    expect(typeof w.platform === 'string' && w.platform.length > 0, 'platform is missing');
    const v = w.versions || {};
    for (const k of ['electron', 'chrome', 'node', 'app']) expect(typeof v[k] === 'string' && v[k].length > 0, 'versions.' + k + ' is missing');
    expect(v.app === p.appVersion, 'versions.app is ' + v.app + ', expected ' + p.appVersion);
    expect(w.pathForFile(new File(['x'], 'x.mid')) === '', 'pathForFile of a script-made File should be empty');
    const off = w.onOpenFile(() => {});
    expect(typeof off === 'function', 'onOpenFile must return an unsubscribe function');
    off();
    return { platform: w.platform, versions: v };
  });

  await check('midi', async () => {
    expect(typeof navigator.requestMIDIAccess === 'function', 'navigator.requestMIDIAccess is not available');
    const plain = await navigator.requestMIDIAccess();
    const sysex = await navigator.requestMIDIAccess({ sysex: true });
    const state = await navigator.permissions.query({ name: 'midi' }).then((s) => s.state, (e) => 'query failed: ' + e.message);
    return { inputs: plain.inputs.size, outputs: plain.outputs.size, sysexEnabled: sysex.sysexEnabled === true, permission: state };
  });

  await check('worklet', async () => {
    expect(!!p.workletUrl, 'no worklet module found under src/renderer/audio');
    let ctx;
    let mode = 'realtime';
    try {
      ctx = new AudioContext();
    } catch (e) {
      mode = 'offline (AudioContext failed: ' + e.message + ')';
      ctx = new OfflineAudioContext(2, 128, 44100);
    }
    try {
      await ctx.audioWorklet.addModule(p.workletUrl);
      return { mode, state: ctx.state, sampleRate: ctx.sampleRate, module: p.workletUrl };
    } finally {
      if (mode === 'realtime') await ctx.close().catch(() => {});
    }
  }, 20000);

  await check('sample', async () => {
    expect(!!p.sample, 'no sample .mid file found');
    const url = 'app://watw/samples/' + p.sample;
    const res = await fetch(url);
    expect(res.status === 200, 'GET ' + url + ' -> ' + res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.length === p.sampleSize, 'received ' + bytes.length + ' bytes, expected ' + p.sampleSize);
    expect(tag(bytes, 0, 4) === 'MThd' || tag(bytes, 0, 4) === 'RIFF', 'the sample does not start with MThd/RIFF');
    const head = await fetch(url, { method: 'HEAD' });
    expect(head.status === 200 && Number(head.headers.get('content-length')) === p.sampleSize, 'HEAD -> ' + head.status + ' / ' + head.headers.get('content-length'));
    const part = await fetch(url, { headers: { Range: 'bytes=0-3' } });
    expect(part.status === 206, 'Range request -> ' + part.status);
    expect(part.headers.get('content-range') === 'bytes 0-3/' + p.sampleSize, 'Content-Range is ' + part.headers.get('content-range'));
    expect(tag(new Uint8Array(await part.arrayBuffer()), 0, 4) === tag(bytes, 0, 4), 'Range body differs');
    return { url, bytes: bytes.length, contentType: res.headers.get('content-type') };
  });

  await check('soundfont', async () => {
    if (!p.soundfont) return { skipped: 'no .sf2 file in the soundfonts folder' };
    const url = 'app://watw/soundfonts/' + encodeURIComponent(p.soundfont.name);
    const t0 = performance.now();
    const res = await fetch(url);
    expect(res.status === 200, 'GET ' + url + ' -> ' + res.status);
    expect(Number(res.headers.get('content-length')) === p.soundfont.size, 'Content-Length is ' + res.headers.get('content-length'));
    const reader = res.body.getReader();
    const head = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (head.length < 12) head.push(...value.subarray(0, 12 - head.length));
      total += value.length;
    }
    expect(total === p.soundfont.size, 'streamed ' + total + ' of ' + p.soundfont.size + ' bytes');
    const magic = tag(Uint8Array.from(head), 0, 4) + tag(Uint8Array.from(head), 8, 12);
    expect(magic === 'RIFFsfbk', 'not a SoundFont (' + magic + ')');
    const mid = await fetch(url, { headers: { Range: 'bytes=1000000-1000015' } });
    expect(mid.status === 206 && (await mid.arrayBuffer()).byteLength === 16, 'mid-file Range request failed');
    return { name: p.soundfont.name, bytes: total, ms: Math.round(performance.now() - t0) };
  }, 40000);

  await check('headers', async () => {
    const page = await fetch('app://watw/');
    expect(page.status === 200, 'GET / -> ' + page.status);
    expect((page.headers.get('content-type') || '').startsWith('text/html'), 'index content-type is ' + page.headers.get('content-type'));
    expect(page.headers.get('content-security-policy') === p.csp, 'CSP header is ' + page.headers.get('content-security-policy'));
    expect(page.headers.get('x-content-type-options') === 'nosniff', 'nosniff is missing');
    if (p.workletUrl) {
      const mod = await fetch(p.workletUrl, { method: 'HEAD' });
      expect(mod.headers.get('content-type') === 'text/javascript; charset=utf-8', 'module content-type is ' + mod.headers.get('content-type'));
    }
  });

  await check('ipc', async () => {
    const wanted = { smoke: { n: 1, text: 'caf\u00e9' } };
    await w.setSettings(wanted);
    expect(JSON.stringify(await w.getSettings()) === JSON.stringify(wanted), 'settings did not round-trip');
    await rejects(() => w.setSettings([1]), 'setSettings(array)');
    await rejects(() => w.setSettings('text'), 'setSettings(string)');
    await rejects(() => w.setSettings({ big: 'x'.repeat(70000) }), 'setSettings(>64 KiB)');
    await w.setSettings({});

    await w.clearRecent();
    expect((await w.getRecent()).length === 0, 'recent list is not empty after clearRecent');
    await rejects(() => w.readFile(p.sampleAbs), 'readFile of a file nobody opened');
    await w.addRecent(p.sampleAbs);
    const file = await w.readFile(p.sampleAbs);
    expect(file.bytes.length === p.sampleSize && tag(file.bytes, 0, 4) === 'MThd', 'readFile returned wrong bytes');
    const recent = await w.getRecent();
    expect(recent.length === 1 && recent[0].name === file.name, 'recent list: ' + JSON.stringify(recent));
    await w.clearRecent();
    expect((await w.getRecent()).length === 0, 'clearRecent did not empty the list');

    await rejects(() => w.readFile('C:\\Windows\\win.ini'), 'readFile(non-MIDI)');
    await rejects(() => w.readFile('relative.mid'), 'readFile(relative path)');
    await rejects(() => w.readFile(5), 'readFile(number)');
    await rejects(() => w.addRecent(p.packageJsonAbs), 'addRecent(non-MIDI)');
    await rejects(() => w.addRecent('Z:\\does\\not\\exist.mid'), 'addRecent(missing file)');
    await rejects(() => w.saveFile({ defaultName: 'x.mid', bytes: 'not bytes' }), 'saveFile(string bytes)');
    await rejects(() => w.saveFile(null), 'saveFile(null)');
    return { sampleRead: file.name, bytes: file.bytes.length };
  });

  return { checks, info, failures };
}

async function pageNegative(p) {
  const checks = {};
  const info = {};
  const failures = {};
  const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function check(name, fn) {
    try {
      const out = await fn();
      checks[name] = true;
      if (out !== undefined && out !== true) info[name] = out;
    } catch (e) {
      checks[name] = false;
      failures[name] = String((e && e.message) || e);
    }
  }

  await check('traversal', async () => {
    const urls = [
      'app://watw/..%2f..%2fpackage.json',
      'app://watw/%2e%2e/%2e%2e/package.json',
      'app://watw/..%5c..%5cpackage.json',
      'app://watw/samples/..%2f..%2fpackage.json',
      'app://watw/samples/%2e%2e/package.json',
      'app://watw/soundfonts/%2e%2e%2f%2e%2e%2fpackage.json',
      'app://watw/C:/Windows/win.ini',
      'app://watw/C%3A%5CWindows%5Cwin.ini',
      'app://watw/index.html%00.png',
      'app://watw/%00',
      'app://watw/package.json',
      'app://watw/src/main/main.cjs',
      'app://watw/samples',
      'app://watw/samples/',
      'app://watw/audio/',
      'app://other/index.html'
    ];
    const served = [];
    for (const url of urls) {
      let status;
      try { status = (await fetch(url)).status; } catch (e) { status = 'blocked'; }
      if (status !== 404 && status !== 'blocked') served.push(url + ' -> ' + status);
    }
    expect(served.length === 0, 'served: ' + served.join('; '));
    return { tried: urls.length };
  });

  await check('methods', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await fetch('app://watw/', { method, body: method === 'DELETE' ? undefined : 'x' });
      expect(res.status === 405, method + ' -> ' + res.status);
    }
  });

  await check('csp', async () => {
    const seen = [];
    const onViolation = (e) => seen.push(e.effectiveDirective + ' ' + (e.blockedURI || ''));
    document.addEventListener('securitypolicyviolation', onViolation);
    const probe = (window.__cspProbe = {});
    const added = [];
    try {
      const inline = document.createElement('script');
      inline.textContent = 'window.__cspProbe.inline = true';
      document.head.appendChild(inline);
      added.push(inline);
      const img = document.createElement('img');
      img.setAttribute('onerror', 'window.__cspProbe.handler = true');
      img.src = 'app://watw/csp-probe-missing.png';
      document.documentElement.appendChild(img);
      added.push(img);
      const remote = document.createElement('script');
      remote.src = 'https://example.invalid/csp-probe.js';
      document.head.appendChild(remote);
      added.push(remote);
      let evalBlocked = false;
      let functionBlocked = false;
      try { (0, eval)('window.__cspProbe.eval = true'); } catch (e) { evalBlocked = true; }
      try { new Function('window.__cspProbe.fn = true')(); } catch (e) { functionBlocked = true; }
      await sleep(500);
      expect(probe.inline !== true, 'an inline <script> ran');
      expect(probe.handler !== true, 'an inline event handler ran');
      expect(evalBlocked && probe.eval !== true, 'eval() was not blocked');
      expect(functionBlocked && probe.fn !== true, 'new Function() was not blocked');
      expect(seen.length >= 3, 'expected CSP violation events, got ' + JSON.stringify(seen));
      return { violations: seen };
    } finally {
      document.removeEventListener('securitypolicyviolation', onViolation);
      added.forEach((el) => el.remove());
      delete window.__cspProbe;
    }
  });

  await check('permissions', async () => {
    const out = {};
    out.notifications = typeof Notification === 'undefined' ? 'unavailable' : await Notification.requestPermission();
    out.media = await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'granted'; }, (e) => e.name);
    out.geolocation = await new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve('granted'), (e) => resolve('error ' + e.code), { timeout: 4000 }));
    out.clipboardRead = await navigator.clipboard.readText().then(() => 'granted', (e) => e.name);
    for (const k of Object.keys(out)) expect(out[k] !== 'granted', k + ' was granted');
    return out;
  });

  return { checks, info, failures };
}

// ---- Main side ----

function runInPage(wc, fn, params, ms, what) {
  const code = '(' + fn.toString() + ')(' + JSON.stringify(params) + ')';
  return withTimeout(wc.executeJavaScript(code, true), ms, what);
}

function merge(target, part) {
  Object.assign(target.checks, part.checks);
  Object.assign(target.info, part.info);
  for (const [name, reason] of Object.entries(part.failures)) target.failed.push(name + ': ' + reason);
}

async function runSmokeTest(ctx) {
  const { app, BrowserWindow, win, roots, csp, appVersion, isPackaged, permissionLog, loadUrl = 'app://watw/' } = ctx;
  const wc = win.webContents;
  const started = Date.now();
  const result = { ok: false, checks: {}, failed: [], errors: [], info: {} };
  let collecting = true;
  const noteError = (text) => { if (collecting && result.errors.length < 40) result.errors.push(String(text).slice(0, 500)); };
  const mark = (name, ok, detail) => {
    result.checks[name] = !!ok;
    if (!ok) result.failed.push(name + (detail ? ': ' + detail : ''));
  };

  wc.on('console-message', (event) => {
    if (event.level === 'error') noteError('console: ' + event.message + ' (' + event.sourceId + ':' + event.lineNumber + ')');
  });
  wc.on('render-process-gone', (event, details) => noteError('render-process-gone: ' + details.reason));
  wc.on('did-fail-load', (event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) noteError('did-fail-load: ' + code + ' ' + description + ' ' + url);
  });
  wc.on('unresponsive', () => noteError('the page became unresponsive'));

  const fixtures = pickFixtures(roots);
  result.info.fixtures = { sample: fixtures.sample, soundfont: fixtures.soundfont, worklet: fixtures.worklet, packaged: isPackaged };

  try {
    await withTimeout(wc.loadURL(loadUrl), 30000, 'loading ' + loadUrl);
    mark('load', wc.getURL().startsWith('app://watw/'), 'landed on ' + wc.getURL());
  } catch (e) {
    mark('load', false, e.message);
    return finish();
  }
  await sleep(1000);

  const params = {
    appVersion,
    csp,
    sample: fixtures.sample,
    sampleAbs: fixtures.sampleAbs,
    sampleSize: fixtures.sampleSize,
    soundfont: fixtures.soundfont,
    workletUrl: fixtures.worklet ? 'app://watw/' + fixtures.worklet : null,
    packageJsonAbs: path.join(roots.renderer, '..', '..', 'package.json')
  };

  try {
    merge(result, await runInPage(wc, pageFunctional, params, 90000, 'page checks'));
  } catch (e) {
    mark('pageChecks', false, e.message);
  }

  try {
    const outcome = await withTimeout(wc.executeJavaScript(
      '(async () => { if (typeof window.__watwSelfTest !== "function") return { absent: true };' +
      ' const r = await window.__watwSelfTest(); return JSON.parse(JSON.stringify(r === undefined ? { ok: true } : r)); })()', true), 45000, '__watwSelfTest');
    if (outcome && outcome.absent) result.info.selfTest = 'not defined by the page';
    else {
      result.info.selfTest = outcome;
      mark('selfTest', !outcome || outcome.ok !== false, 'the page reported ' + JSON.stringify(outcome).slice(0, 300));
    }
  } catch (e) {
    mark('selfTest', false, e.message);
  }

  await require('./smoke-input.cjs')(wc, BrowserWindow, result, mark);

  // The probes below provoke console errors on purpose (404s, CSP violations).
  collecting = false;
  try {
    merge(result, await runInPage(wc, pageNegative, {}, 30000, 'negative checks'));
  } catch (e) {
    mark('negativeChecks', false, e.message);
  }
  checkPermissionLog(permissionLog);
  checkHardening();
  await checkPopout();
  await checkPaint();
  collecting = true;

  function checkPermissionLog(log) {
    const granted = new Set(log.filter((x) => x.granted).map((x) => x.permission));
    const denied = new Set(log.filter((x) => !x.granted).map((x) => x.permission));
    const wrongGrant = [...granted].filter((p) => p !== 'midi' && p !== 'midiSysex');
    mark('permissionPolicy', wrongGrant.length === 0 && granted.has('midi') && denied.size > 0, 'granted: ' + [...granted].join(',') + '; denied: ' + [...denied].join(','));
    result.info.permissions = { granted: [...granted], denied: [...denied] };
  }

  function checkHardening() {
    const prefs = wc.getLastWebPreferences();
    const bad = [];
    if (prefs.contextIsolation !== true) bad.push('contextIsolation');
    if (prefs.sandbox !== true) bad.push('sandbox');
    if (prefs.nodeIntegration === true) bad.push('nodeIntegration');
    if (prefs.webSecurity === false) bad.push('webSecurity');
    if (prefs.allowRunningInsecureContent === true) bad.push('allowRunningInsecureContent');
    if (prefs.webviewTag === true) bad.push('webviewTag');
    if (prefs.nodeIntegrationInWorker === true || prefs.nodeIntegrationInSubFrames === true) bad.push('nodeIntegrationInWorker/SubFrames');
    mark('windowHardening', bad.length === 0, 'unsafe webPreferences: ' + bad.join(', '));
  }

  // A same-origin window.open must give a hardened pop-out with the bridge; every other target must be refused.
  async function checkPopout() {
    try {
      const before = BrowserWindow.getAllWindows().length;
      const created = new Promise((resolve) => app.once('browser-window-created', (event, w) => resolve(w)));
      const opened = await wc.executeJavaScript('(() => !!window.open("app://watw/index.html", "_blank", "width=420,height=300"))()', true);
      const child = await withTimeout(created, 10000, 'pop-out creation');
      if (child.webContents.isLoading()) await withTimeout(new Promise((resolve) => child.webContents.once('did-finish-load', resolve)), 15000, 'pop-out load');
      const prefs = child.webContents.getLastWebPreferences();
      const bridge = await child.webContents.executeJavaScript('typeof window.watw === "object" && window.watw.isElectron === true', true);
      const refused = await wc.executeJavaScript(
        '["file:///C:/Windows/win.ini", "http://example.com/", "javascript:void(0)", "data:text/html,x", "ftp://example.com/"].map((u) => window.open(u) === null)', true);
      const count = BrowserWindow.getAllWindows().length;
      child.destroy();
      const hardened = prefs.sandbox === true && prefs.contextIsolation === true && prefs.nodeIntegration !== true && prefs.webSecurity !== false;
      mark('popout', opened && bridge && hardened && refused.every(Boolean) && count === before + 1, JSON.stringify({ opened, bridge, hardened, refused, windows: count - before }));
    } catch (e) {
      mark('popout', false, e.message);
    }
  }

  // A window is painted in the colour of the saved theme, follows a theme change at once, and a pop-out opens in that colour
  // at the size that window.open asked for (the inside of the window, as in a browser).
  async function checkPaint() {
    let saved = null;
    const send = (env) => wc.executeJavaScript('window.watw.setSettings(' + JSON.stringify(env) + ').then(() => true)', true);
    try {
      saved = await wc.executeJavaScript('window.watw.getSettings()', true);
      const base = saved && typeof saved === 'object' ? saved : {};
      const seen = {};
      for (const [id, hex] of [['violet', '#05293a'], ['pure-crimson-inv', '#c80028'], ['paper', '#ffffff']]) {
        await send({ s: Object.assign({}, base.s, { theme: id }) });
        seen[id] = win.getBackgroundColor().toLowerCase();
        if (seen[id] !== hex) throw new Error('the window was painted ' + seen[id] + ' for ' + id + ', expected ' + hex);
      }
      await send({ s: Object.assign({}, base.s, { theme: 'violet' }) });
      const created = new Promise((resolve) => app.once('browser-window-created', (event, w) => resolve(w)));
      await wc.executeJavaScript('(() => !!window.open("app://watw/index.html", "_blank", "width=420,height=300"))()', true);
      const child = await withTimeout(created, 10000, 'pop-out creation');
      const popColor = child.getBackgroundColor().toLowerCase();
      const content = child.getContentSize();
      child.destroy();
      if (popColor !== '#05293a') throw new Error('the pop-out was painted ' + popColor + ', expected #05293a');
      if (Math.abs(content[0] - 420) > 2 || Math.abs(content[1] - 300) > 2) throw new Error('the pop-out content is ' + content.join('x') + ', expected 420x300');
      result.info.paint = { seen, popout: { color: popColor, content } };
      mark('windowPaint', true);
    } catch (e) {
      mark('windowPaint', false, e.message);
    } finally {
      try { await send(saved && typeof saved === 'object' ? saved : {}); } catch (e) { /* the page is gone */ }
    }
  }

  // Pop-outs only mirror the main window, so closing it must take them along. This runs last: it ends the session, and the
  // app's quit-on-last-window rule is parked so that the result can still be written.
  async function checkPopoutsClose() {
    try {
      const created = new Promise((resolve) => app.once('browser-window-created', (event, w) => resolve(w)));
      await wc.executeJavaScript('(() => !!window.open("app://watw/index.html", "_blank", "width=420,height=300"))()', true);
      const child = await withTimeout(created, 10000, 'pop-out creation');
      const gone = new Promise((resolve) => child.once('closed', resolve));
      collecting = false;
      app.removeAllListeners('window-all-closed');
      app.on('window-all-closed', () => {});
      win.close();
      await withTimeout(gone, 5000, 'the pop-out closing with the main window');
      mark('popoutsClose', true);
    } catch (e) {
      mark('popoutsClose', false, e.message);
    }
  }

  await checkPopoutsClose();
  return finish();

  function finish() {
    result.info.durationMs = Date.now() - started;
    result.ok = Object.values(result.checks).every(Boolean) && result.errors.length === 0 && result.failed.length === 0;
    return result;
  }
}

module.exports = { runSmokeTest, pickFixtures, withTimeout, sleep };
