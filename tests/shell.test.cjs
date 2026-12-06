'use strict';
// Pure-Node tests for the Electron shell logic (no Electron needed): node --test tests/shell.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const urls = require('../src/main/urls.cjs');
const { getRoots, resolveAppUrl, isInside } = require('../src/main/paths.cjs');
const protocol = require('../src/main/protocol.cjs');
const F = require('../src/main/files.cjs');
const store = require('../src/main/store.cjs');
const { OpenQueue } = require('../src/main/openqueue.cjs');
const { CHANNELS, isTrustedSender, registerIpc } = require('../src/main/ipc.cjs');
const themes = require('../src/main/themes.cjs');

const REPO = path.resolve(__dirname, '..');
const REAL_ROOTS = getRoots({ appRoot: REPO, resourcesPath: path.join(REPO, 'no-resources'), isPackaged: false });
const FAKE_ROOTS = getRoots({ appRoot: 'C:\\fake\\app', resourcesPath: 'C:\\fake\\resources', isPackaged: true });
const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

// A tiny synchronous in-memory stand-in for the fs functions the stores use.
function memFs(initial) {
  const files = new Map(Object.entries(initial || {}));
  const dirs = new Set();
  const enoent = (p) => Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' });
  return {
    files,
    mkdirSync: (d) => { dirs.add(d); },
    statSync: (p) => {
      if (!files.has(p) && !dirs.has(p)) throw enoent(p);
      return { size: files.has(p) ? Buffer.byteLength(files.get(p)) : 0, isFile: () => files.has(p), isDirectory: () => dirs.has(p) };
    },
    readFileSync: (p) => { if (!files.has(p)) throw enoent(p); return files.get(p); },
    writeFileSync: (p, text) => { files.set(p, String(text)); },
    renameSync: (a, b) => { if (!files.has(a)) throw enoent(a); files.set(b, files.get(a)); files.delete(a); },
    unlinkSync: (p) => { files.delete(p); }
  };
}

// ---------- URLs and permissions ----------

test('isAppUrl accepts only app://watw (any case, any path) without port or credentials', () => {
  for (const ok of ['app://watw', 'app://watw/', 'app://WATW/x', 'app://watw/a/b.html?x=1#y']) assert.equal(urls.isAppUrl(ok), true, ok);
  for (const bad of ['app://watw.evil.com/', 'app://evil/', 'app://watw:80/', 'app://user@watw/', 'app://watw@evil/', 'http://watw/', 'https://watw/', 'file:///C:/x', 'javascript:1', '', 'app:', null, undefined, 42, {}]) {
    assert.equal(urls.isAppUrl(bad), false, String(bad));
  }
});

test('window.open policy: same origin = pop-out, https = external, everything else denied', () => {
  assert.equal(urls.classifyWindowOpen('app://watw/viz.html'), 'popout');
  assert.equal(urls.classifyWindowOpen('https://www.imortalimp.nl/'), 'external');
  for (const bad of ['http://example.com/', 'file:///C:/Windows/win.ini', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/', 'https://user:pw@example.com/', 'app://other/', 'mailto:a@b.c', 'about:blank', '']) {
    assert.equal(urls.classifyWindowOpen(bad), 'deny', bad);
  }
});

test('only midi and midiSysex are granted, and only to the app origin', () => {
  assert.equal(urls.isPermissionAllowed('midi', 'app://watw'), true);
  assert.equal(urls.isPermissionAllowed('midiSysex', 'app://watw/'), true);
  for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'openExternal', 'usb', 'hid', 'serial', 'camera', 'microphone', 'display-capture', 'pointerLock', 'unknown']) {
    assert.equal(urls.isPermissionAllowed(p, 'app://watw'), false, p);
  }
  assert.equal(urls.isPermissionAllowed('midi', 'https://example.com'), false);
  assert.equal(urls.isPermissionAllowed('midi', 'file:///C:/x.html'), false);
  assert.equal(urls.isPermissionAllowed('midi', ''), false);
});

test('popoutSize reads width/height from the feature string and clamps them', () => {
  assert.deepEqual(urls.popoutSize('width=800,height=500,popup'), { width: 800, height: 500 });
  assert.deepEqual(urls.popoutSize('innerWidth=640, innerHeight=360'), { width: 640, height: 360 });
  assert.deepEqual(urls.popoutSize('width=99999,height=1'), { width: 8192, height: 200 });
  assert.deepEqual(urls.popoutSize(''), { width: 960, height: 600 });
  assert.deepEqual(urls.popoutSize(undefined), { width: 960, height: 600 });
  assert.deepEqual(urls.popoutSize('width=abc'), { width: 960, height: 600 });
});

// ---------- URL -> file ----------

test('resolveAppUrl maps the three roots', () => {
  const r = FAKE_ROOTS;
  assert.deepEqual(resolveAppUrl('app://watw/', r), { file: path.join(r.renderer, 'index.html'), root: 'renderer' });
  assert.deepEqual(resolveAppUrl('app://watw', r), { file: path.join(r.renderer, 'index.html'), root: 'renderer' });
  assert.deepEqual(resolveAppUrl('app://watw/audio/block-queue.mjs?v=3#x', r), { file: path.join(r.renderer, 'audio', 'block-queue.mjs'), root: 'renderer' });
  assert.deepEqual(resolveAppUrl('app://watw/samples/01 Fire-Flame.mid', r), { file: path.join(r.samples, '01 Fire-Flame.mid'), root: 'samples' });
  assert.deepEqual(resolveAppUrl('app://watw/samples/01%20Fire-Flame.mid', r), { file: path.join(r.samples, '01 Fire-Flame.mid'), root: 'samples' });
  assert.deepEqual(resolveAppUrl('app://watw/soundfonts/GeneralUser-GS.sf2', r), { file: path.join('C:\\fake\\resources', 'soundfonts', 'GeneralUser-GS.sf2'), root: 'soundfonts' });
  const dev = getRoots({ appRoot: 'C:\\fake\\app', resourcesPath: 'C:\\fake\\resources', isPackaged: false });
  assert.equal(dev.soundfonts, path.join('C:\\fake\\app', 'soundfonts'));
});

test('resolveAppUrl refuses traversal, drive letters, streams, NUL, device names and foreign hosts', () => {
  const bad = [
    'app://watw/..%2f..%2fpackage.json',
    'app://watw/%2e%2e/%2e%2e/package.json',
    'app://watw/%2E%2E/package.json',
    'app://watw/..%5c..%5cpackage.json',
    'app://watw/samples/..%2fpackage.json',
    'app://watw/samples/%2e%2e/package.json',
    'app://watw/soundfonts/..%2f..%2fx',
    'app://watw/a%5cb.html',
    'app://watw/C:/Windows/win.ini',
    'app://watw/C%3A%5CWindows%5Cwin.ini',
    'app://watw/index.html:stream',
    'app://watw/index.html%00.png',
    'app://watw/%00',
    'app://watw/con',
    'app://watw/NUL.txt',
    'app://watw/samples/com1.mid',
    'app://watw/trailing-dot.',
    'app://watw/trailing-space%20',
    'app://watw//index.html',
    'app://watw/samples',
    'app://watw/samples/',
    'app://watw/audio/',
    'app://watw/bad%zz',
    'app://watw/a%2fb%2f..%2f..%2f..%2fc',
    'app://other/index.html',
    'app://watw:81/index.html',
    'http://watw/index.html',
    'file:///C:/Windows/win.ini',
    ''
  ];
  for (const u of bad) assert.equal(resolveAppUrl(u, FAKE_ROOTS), null, u);
});

test('resolveAppUrl never leaves its roots, even for odd but legal-looking names', () => {
  for (const u of ['app://watw/%252e%252e/x', 'app://watw/...', 'app://watw/a..b', 'app://watw/%7e/x', 'app://watw/samples/%2e%2e%2e/x']) {
    const hit = resolveAppUrl(u, FAKE_ROOTS);
    if (hit) assert.equal(isInside(FAKE_ROOTS[hit.root], hit.file), true, u);
  }
  // Dot segments are refused outright (not collapsed into another file), however they are spelled.
  for (const u of ['app://watw/../package.json', 'app://watw/a/../../package.json', 'app://watw/samples/../../package.json', 'app://watw/./index.html', 'app://watw/audio/.%2E/index.html', 'app://watw/%2e/index.html']) {
    assert.equal(resolveAppUrl(u, FAKE_ROOTS), null, u);
  }
  // ...while names that merely contain dots are fine.
  assert.deepEqual(resolveAppUrl('app://watw/js/a.b.js', FAKE_ROOTS), { file: path.join(FAKE_ROOTS.renderer, 'js', 'a.b.js'), root: 'renderer' });
  assert.deepEqual(resolveAppUrl('app://watw/audio/block-queue.mjs?v=1.0#..', FAKE_ROOTS), { file: path.join(FAKE_ROOTS.renderer, 'audio', 'block-queue.mjs'), root: 'renderer' });
  // The query string and the fragment never take part in finding the file (the pop-out windows open /?panel=...).
  assert.deepEqual(resolveAppUrl('app://watw/?../../x', FAKE_ROOTS), { file: path.join(FAKE_ROOTS.renderer, 'index.html'), root: 'renderer' });
});

// ---------- protocol handler ----------

test('MIME table: modules and scripts are text/javascript, the rest as documented', () => {
  const m = protocol.mimeFor;
  assert.equal(m('a.mjs'), 'text/javascript; charset=utf-8');
  assert.equal(m('a.js'), 'text/javascript; charset=utf-8');
  assert.equal(m('A.MJS'), 'text/javascript; charset=utf-8');
  assert.equal(m('a.html'), 'text/html; charset=utf-8');
  assert.equal(m('a.css'), 'text/css; charset=utf-8');
  assert.equal(m('a.json'), 'application/json; charset=utf-8');
  assert.equal(m('a.txt'), 'text/plain; charset=utf-8');
  for (const e of ['mid', 'midi', 'kar', 'rmi']) assert.equal(m('a.' + e), 'audio/midi');
  assert.equal(m('a.sf2'), 'application/octet-stream');
  assert.equal(m('a.sf3'), 'application/octet-stream');
  assert.equal(m('a.png'), 'image/png');
  assert.equal(m('a.svg'), 'image/svg+xml');
  assert.equal(m('a.ico'), 'image/x-icon');
  assert.equal(m('a.wasm'), 'application/wasm');
  assert.equal(m('a.unknown'), 'application/octet-stream');
  assert.equal(m('noext'), 'application/octet-stream');
});

test('CSP is exactly the contract string', () => {
  assert.equal(protocol.CSP,
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
});

test('parseRange handles single ranges and ignores what it cannot serve', () => {
  const p = protocol.parseRange;
  assert.deepEqual(p('bytes=0-3', 10), { start: 0, end: 3 });
  assert.deepEqual(p('bytes=5-', 10), { start: 5, end: 9 });
  assert.deepEqual(p('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(p('bytes=0-999', 10), { start: 0, end: 9 });
  assert.deepEqual(p('bytes=-999', 10), { start: 0, end: 9 });
  assert.equal(p('bytes=10-', 10), 'unsatisfiable');
  assert.equal(p('bytes=-0', 10), 'unsatisfiable');
  assert.equal(p('bytes=0-', 0), 'unsatisfiable');
  for (const ignored of ['bytes=5-2', 'bytes=0-1,5-6', 'items=0-1', 'bytes=-', 'garbage', '', null, undefined]) assert.equal(p(ignored, 10), null, String(ignored));
});

test('app handler serves real files with the right headers', async () => {
  const handle = protocol.createAppHandler({ roots: REAL_ROOTS, dev: false });
  const page = await handle(new Request('app://watw/'));
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(page.headers.get('content-security-policy'), protocol.CSP);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('cache-control'), null);
  assert.equal((await page.text()).length, fs.statSync(path.join(REAL_ROOTS.renderer, 'index.html')).size > 0 ? (await (await handle(new Request('app://watw/index.html'))).text()).length : -1);

  const worklet = path.join(REAL_ROOTS.renderer, 'audio', 'block-queue.mjs');
  if (fs.existsSync(worklet)) {
    const res = await handle(new Request('app://watw/audio/block-queue.mjs'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(res.headers.get('content-security-policy'), protocol.CSP);
    assert.equal(Buffer.from(await res.arrayBuffer()).equals(fs.readFileSync(worklet)), true);
  }

  const dev = protocol.createAppHandler({ roots: REAL_ROOTS, dev: true });
  assert.equal((await dev(new Request('app://watw/'))).headers.get('cache-control'), 'no-store');
});

test('app handler: samples (spaces in the name), HEAD, ranges', async () => {
  const handle = protocol.createAppHandler({ roots: REAL_ROOTS });
  const file = path.join(REAL_ROOTS.samples, '01 Fire-Flame.mid');
  const bytes = fs.readFileSync(file);

  const res = await handle(new Request('app://watw/samples/01 Fire-Flame.mid'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/midi');
  assert.equal(res.headers.get('content-length'), String(bytes.length));
  assert.equal(res.headers.get('accept-ranges'), 'bytes');
  assert.equal(res.headers.get('content-security-policy'), null);
  assert.equal(Buffer.from(await res.arrayBuffer()).equals(bytes), true);

  const head = await handle(new Request('app://watw/samples/01%20Fire-Flame.mid', { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(await head.text(), '');

  const part = await handle(new Request('app://watw/samples/01 Fire-Flame.mid', { headers: { Range: 'bytes=0-3' } }));
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 0-3/' + bytes.length);
  assert.equal(Buffer.from(await part.arrayBuffer()).toString('latin1'), 'MThd');

  const tail = await handle(new Request('app://watw/samples/01 Fire-Flame.mid', { headers: { Range: 'bytes=-4' } }));
  assert.equal(tail.status, 206);
  assert.equal(Buffer.from(await tail.arrayBuffer()).equals(bytes.subarray(bytes.length - 4)), true);

  const past = await handle(new Request('app://watw/samples/01 Fire-Flame.mid', { headers: { Range: 'bytes=' + bytes.length + '-' } }));
  assert.equal(past.status, 416);
  assert.equal(past.headers.get('content-range'), 'bytes */' + bytes.length);

  const junk = await handle(new Request('app://watw/samples/01 Fire-Flame.mid', { headers: { Range: 'bytes=5-2' } }));
  assert.equal(junk.status, 200);
  assert.equal((await junk.arrayBuffer()).byteLength, bytes.length);
});

test('app handler streams the soundfont when it is present', async (t) => {
  const sf = path.join(REAL_ROOTS.soundfonts, 'GeneralUser-GS.sf2');
  if (!fs.existsSync(sf)) return t.skip('no soundfont downloaded');
  const handle = protocol.createAppHandler({ roots: REAL_ROOTS });
  const size = fs.statSync(sf).size;
  const head = await handle(new Request('app://watw/soundfonts/GeneralUser-GS.sf2', { method: 'HEAD' }));
  assert.equal(head.headers.get('content-length'), String(size));
  const mid = await handle(new Request('app://watw/soundfonts/GeneralUser-GS.sf2', { headers: { Range: 'bytes=0-11' } }));
  assert.equal(mid.status, 206);
  const b = Buffer.from(await mid.arrayBuffer());
  assert.equal(b.subarray(0, 4).toString('latin1') + b.subarray(8, 12).toString('latin1'), 'RIFFsfbk');
});

test('app handler: 404 for traversal and misses, 405 for other methods, 404 for directories', async () => {
  const handle = protocol.createAppHandler({ roots: REAL_ROOTS });
  for (const u of ['app://watw/nope.txt', 'app://watw/..%2f..%2fpackage.json', 'app://watw/%2e%2e/package.json', 'app://watw/package.json', 'app://watw/C:/Windows/win.ini',
    'app://watw/samples/', 'app://watw/samples', 'app://watw/audio/', 'app://watw/audio', 'app://other/index.html']) {
    const res = await handle(new Request(u));
    assert.equal(res.status, 404, u);
    await res.arrayBuffer();
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = await handle(new Request('app://watw/', { method, body: 'x' }));
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get('allow'), 'GET, HEAD');
  }
});

test('app handler reads files inside an .asar into memory and still honours ranges', async () => {
  const asarRoots = getRoots({ appRoot: 'C:\\fake\\resources\\app.asar', resourcesPath: 'C:\\fake\\resources', isPackaged: true });
  const asarFile = path.join(asarRoots.renderer, 'a.txt');
  const fake = {
    promises: {
      stat: async (p) => { if (p !== asarFile) throw new Error('ENOENT'); return { isFile: () => true, size: 5 }; },
      readFile: async (p) => { assert.equal(p, asarFile); return Buffer.from('hello'); }
    },
    createReadStream: () => { throw new Error('streams must not be used inside an asar'); }
  };
  const handle = protocol.createAppHandler({ roots: asarRoots, fsApi: fake });
  assert.equal(await (await handle(new Request('app://watw/a.txt'))).text(), 'hello');
  const part = await handle(new Request('app://watw/a.txt', { headers: { Range: 'bytes=1-3' } }));
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'ell');
  assert.equal(protocol.isInsideAsar('C:\\x\\app.asar\\src\\a.js'), true);
  assert.equal(protocol.isInsideAsar('C:\\x\\app.asar.unpacked\\a.node'), false);
  assert.equal(protocol.isInsideAsar('C:\\x\\resources\\soundfonts\\a.sf2'), false);
});

test('app handler turns unexpected failures into a plain 500', async () => {
  const fake = { promises: { stat: async () => ({ isFile: () => true, size: 3 }), readFile: async () => { throw new Error('boom'); } }, createReadStream: () => { throw new Error('boom'); } };
  const res = await protocol.createAppHandler({ roots: FAKE_ROOTS, fsApi: fake })(new Request('app://watw/a.txt'));
  assert.equal(res.status, 500);
});

// ---------- files, extensions, sizes, allow-list ----------

test('extension helpers', () => {
  for (const f of ['a.mid', 'a.MIDI', 'x\\y\\a.Kar', 'a.rmi']) assert.equal(F.isMidiPath(f), true, f);
  for (const f of ['a.mp3', 'a.mid.txt', 'mid', '', 5, null]) assert.equal(F.isMidiPath(f), false, String(f));
  for (const f of ['a.sf2', 'a.SF3', 'a.dls']) assert.equal(F.isSoundFontPath(f), true, f);
  for (const f of ['a.mid', 'a.sf2.exe', 'a']) assert.equal(F.isSoundFontPath(f), false, f);
  assert.equal(F.LIMITS.midi, 64 * 1024 * 1024);
  assert.equal(F.LIMITS.soundfont, 512 * 1024 * 1024);
  assert.equal(F.LIMITS.save, 256 * 1024 * 1024);
  assert.equal(F.LIMITS.settings, 64 * 1024);
});

test('checkPathArg wants an absolute string without NUL', () => {
  assert.equal(F.checkPathArg('C:\\a\\b.mid', 'x'), path.resolve('C:\\a\\b.mid'));
  for (const bad of ['relative.mid', '', 'C:\\a\0b.mid', 'C:\\' + 'x'.repeat(5000), 5, null, undefined, {}, ['C:\\a.mid']]) {
    assert.throws(() => F.checkPathArg(bad, 'x'), TypeError, String(bad).slice(0, 20));
  }
});

test('allow-list matches paths case-insensitively and normalizes them', () => {
  const allow = new F.AllowList();
  allow.add('C:\\Music\\Song.MID');
  assert.equal(allow.has('C:\\Music\\Song.MID'), true);
  assert.equal(allow.has('c:\\music\\song.mid'), true);
  assert.equal(allow.has('C:\\Music\\..\\Music\\Song.MID'), true);
  assert.equal(allow.has('C:\\Music\\Other.mid'), false);
  assert.equal(allow.has(''), false);
  assert.equal(allow.has(null), false);
  allow.clear();
  assert.equal(allow.has('C:\\Music\\Song.MID'), false);
});

test('readAllowedMidi only reads allow-listed MIDI files', async () => {
  const sample = path.join(REAL_ROOTS.samples, '01 Fire-Flame.mid');
  const allow = new F.AllowList();
  await assert.rejects(() => F.readAllowedMidi(allow, sample), /not opened by the user/);
  allow.add(sample);
  const got = await F.readAllowedMidi(allow, sample);
  assert.equal(got.name, '01 Fire-Flame.mid');
  assert.equal(got.path, sample);
  assert.equal(got.bytes.length, fs.statSync(sample).size);
  assert.equal(Buffer.from(got.bytes.subarray(0, 4)).toString('latin1'), 'MThd');
  assert.equal(got.bytes.byteOffset, 0);
  assert.equal(got.bytes.buffer.byteLength, got.bytes.byteLength);

  const pkg = path.join(REPO, 'package.json');
  allow.add(pkg);
  await assert.rejects(() => F.readAllowedMidi(allow, pkg), /only \.mid/);
  await assert.rejects(() => F.readAllowedMidi(allow, 'relative.mid'), /absolute/);
  await assert.rejects(() => F.readAllowedMidi(allow, 42), /path string/);
});

test('readCapped enforces the size limit and rejects non-files', async () => {
  const sample = path.join(REAL_ROOTS.samples, '01 Fire-Flame.mid');
  await assert.rejects(() => F.readCapped(sample, 10), /too large/);
  await assert.rejects(() => F.readCapped(REAL_ROOTS.samples, 1 << 20), /not a file/);
  await assert.rejects(() => F.readCapped(path.join(REPO, 'does-not-exist.mid'), 1 << 20), /ENOENT/);
  assert.equal((await F.readCapped(sample, 1 << 20)).length, fs.statSync(sample).size);
});

test('standalone() copies views that are only a window into a bigger buffer', () => {
  const pooled = Buffer.from('MThd-and-more').subarray(0, 4);
  const out = F.standalone(pooled);
  assert.equal(out.byteOffset, 0);
  assert.equal(out.buffer.byteLength, 4);
  const whole = new Uint8Array([1, 2, 3]);
  assert.equal(F.standalone(whole), whole);
});

test('save requests: bytes, name and filters are validated; executables are refused', () => {
  const ok = F.validateSaveRequest({ defaultName: 'a/b:c?.mid', bytes: new Uint8Array(3), filters: [{ name: 'MIDI', extensions: ['mid'] }] });
  assert.equal(ok.defaultName, 'a_b_c_.mid');
  assert.equal(ok.bytes.byteLength, 3);
  assert.deepEqual(ok.filters, [{ name: 'MIDI', extensions: ['mid'] }]);
  assert.deepEqual(F.validateSaveRequest({ defaultName: '', bytes: new ArrayBuffer(1) }).filters, [{ name: 'All files', extensions: ['*'] }]);
  assert.equal(F.validateSaveRequest({ defaultName: '..', bytes: new Uint8Array(1) }).defaultName, 'untitled');
  assert.equal(F.validateSaveRequest({ bytes: new Uint8Array(1) }).defaultName, 'untitled');
  for (const bad of [null, undefined, 'x', {}, { bytes: 'text' }, { bytes: [1, 2, 3] }, { bytes: 5 }]) assert.throws(() => F.validateSaveRequest(bad), TypeError, JSON.stringify(bad));
  const withFilters = (filters) => ({ bytes: new Uint8Array(1), filters });
  assert.throws(() => F.validateSaveRequest(withFilters('x')), TypeError);
  assert.throws(() => F.validateSaveRequest(withFilters([{ name: 'x', extensions: ['m/d'] }])), TypeError);
  assert.throws(() => F.validateSaveRequest(withFilters([{ name: 'x', extensions: [] }])), TypeError);
  assert.throws(() => F.validateSaveRequest(withFilters(new Array(9).fill({ name: 'x', extensions: ['a'] }))), TypeError);

  for (const bad of ['a.exe', 'A.EXE', 'a.exe.', 'a.bat ', 'C:\\x\\Startup\\a.lnk', 'a.ps1', 'a.js', 'a.msi', 'a.dll', 'a.hta', 'a.reg', 'a.scr']) assert.equal(F.isDangerousSaveTarget(bad), true, bad);
  for (const fine of ['a.mid', 'a.wav', 'a.json', 'a.txt', 'a.mp3', 'a.exe.mid', 'noext']) assert.equal(F.isDangerousSaveTarget(fine), false, fine);
});

test('command line: flags are parsed, only existing MIDI files are taken as files', () => {
  assert.deepEqual(F.parseCli(['C:\\x\\electron.exe', '.', '--dev']), { dev: true, smoke: false, smokeOut: null });
  assert.deepEqual(F.parseCli(['--smoke-test']), { dev: false, smoke: true, smokeOut: null });
  assert.deepEqual(F.parseCli(['--smoke-test=C:\\a b\\out.json']), { dev: false, smoke: true, smokeOut: 'C:\\a b\\out.json' });
  assert.deepEqual(F.parseCli(['--smoke-test=']), { dev: false, smoke: true, smokeOut: null });
  assert.deepEqual(F.parseCli([]), { dev: false, smoke: false, smokeOut: null });

  const present = new Set([path.resolve('C:\\cwd', 'a.mid'), path.resolve('D:\\m\\b.KAR'), path.resolve('C:\\cwd', 'dir.mid')].map((p) => p.toLowerCase()));
  const statSync = (p) => {
    if (!present.has(p.toLowerCase())) throw new Error('ENOENT');
    return { isFile: () => !p.endsWith('dir.mid') };
  };
  const args = ['--dev', '--smoke-test=x.mid', '--user-data-dir=C:\\u', '.', 'a.mid', 'A.MID', 'D:\\m\\b.KAR', 'c.rmi', 'notes.txt', 'dir.mid', '', 'bad\0.mid'];
  assert.deepEqual(F.filesFromArgv(args, 'C:\\cwd', statSync), [path.resolve('C:\\cwd', 'a.mid'), path.resolve('D:\\m\\b.KAR')]);
  assert.deepEqual(F.filesFromArgv(undefined, 'C:\\cwd', statSync), []);
});

// ---------- settings, recent files, window bounds ----------

test('settings validation: plain object, JSON only, at most 64 KiB, reserved key dropped', () => {
  assert.deepEqual(store.validateSettings({ a: 1, b: [1, 'x'], c: { d: null }, u: undefined }), { a: 1, b: [1, 'x'], c: { d: null } });
  assert.deepEqual(store.validateSettings({ _main: { evil: true }, a: 1 }), { a: 1 });
  assert.deepEqual(store.validateSettings(Object.create(null)), {});
  for (const bad of [null, undefined, [], [1], 'x', 5, true, new Date(), new Map(), () => 1]) assert.throws(() => store.validateSettings(bad), TypeError, String(bad));
  const circular = {};
  circular.self = circular;
  assert.throws(() => store.validateSettings(circular), TypeError);
  assert.throws(() => store.validateSettings({ big: 1n }), TypeError);
  assert.throws(() => store.validateSettings({ big: 'x'.repeat(64 * 1024) }), RangeError);
  assert.doesNotThrow(() => store.validateSettings({ big: 'x'.repeat(64 * 1024 - 20) }));
  assert.throws(() => store.validateSettings({ big: '\u00e9'.repeat(40000) }), RangeError);
});

test('SettingsStore round-trips, keeps window state private and survives corrupt files', () => {
  const file = 'C:\\profile\\settings.json';
  const mem = memFs();
  const s = new store.SettingsStore(file, mem);
  assert.deepEqual(s.get(), {});
  s.set({ theme: 'inverted', volume: 0.5 });
  s.setMain('window', { width: 900, height: 700, maximized: false });
  s.set({ theme: 'white' });
  assert.deepEqual(s.get(), { theme: 'white' });
  assert.equal('_main' in s.get(), false);
  assert.deepEqual(s.getMain('window'), { width: 900, height: 700, maximized: false });

  const reloaded = new store.SettingsStore(file, mem);
  assert.deepEqual(reloaded.get(), { theme: 'white' });
  assert.deepEqual(reloaded.getMain('window'), { width: 900, height: 700, maximized: false });
  assert.equal(JSON.parse(mem.files.get(file))._main.window.width, 900);
  assert.deepEqual([...mem.files.keys()], [file]);

  for (const junk of ['{not json', '[1,2]', '"text"', '', 'null']) {
    assert.deepEqual(new store.SettingsStore(file, memFs({ [file]: junk })).get(), {}, junk);
  }
});

test('RecentStore: newest first, deduped, limited to 12, vanished files dropped', () => {
  const file = 'C:\\profile\\recent.json';
  const mem = memFs();
  let clock = 1000;
  const mk = () => new store.RecentStore(file, { fsApi: mem, now: () => clock++ });
  const r = mk();
  const song = (n) => 'C:\\music\\song' + n + '.mid';
  for (let n = 1; n <= 15; n++) {
    mem.files.set(song(n), 'x');
    r.add(song(n));
  }
  let list = r.list();
  assert.equal(list.length, 12);
  assert.equal(list[0].path, song(15));
  assert.equal(list[11].path, song(4));
  assert.equal(list[0].name, 'song15.mid');
  assert.deepEqual(list.map((x) => x.t), list.map((x) => x.t).sort((a, b) => b - a));

  r.add('c:\\MUSIC\\SONG9.MID');
  mem.files.set('c:\\MUSIC\\SONG9.MID', 'x');
  list = r.list();
  assert.equal(list.length, 12);
  assert.equal(list.filter((x) => x.path.toLowerCase() === song(9).toLowerCase()).length, 1);
  assert.equal(list[0].path.toLowerCase(), song(9).toLowerCase());

  r.add('C:\\music\\notes.txt');
  assert.equal(r.list().some((x) => x.name === 'notes.txt'), false);

  mem.files.delete(song(15));
  list = r.list();
  assert.equal(list.some((x) => x.path === song(15)), false);
  assert.equal(JSON.parse(mem.files.get(file)).items.some((x) => x.path === song(15)), false);

  const again = mk();
  assert.deepEqual(again.list().map((x) => x.path), list.map((x) => x.path));

  r.clear();
  assert.deepEqual(r.list(), []);
  assert.deepEqual(mk().list(), []);
});

test('RecentStore ignores corrupt or hostile files', () => {
  const file = 'C:\\profile\\recent.json';
  const hostile = JSON.stringify({ items: [{ path: 'relative.mid', t: 5 }, { path: 'C:\\a.exe', t: 4 }, { path: 42 }, null, 'x', { path: 'C:\\ok.mid', t: 1 }] });
  const mem = memFs({ [file]: hostile, 'C:\\ok.mid': 'x' });
  assert.deepEqual(new store.RecentStore(file, { fsApi: mem }).list().map((x) => x.path), ['C:\\ok.mid']);
  for (const junk of ['{oops', '[]', '{"items":5}', '']) assert.deepEqual(new store.RecentStore(file, { fsApi: memFs({ [file]: junk }) }).list(), []);
});

test('atomic writes go through a tmp file and leave nothing behind', () => {
  const mem = memFs();
  store.writeFileAtomic('C:\\profile\\x.json', '{"a":1}', mem);
  assert.deepEqual([...mem.files.keys()], ['C:\\profile\\x.json']);
  let attempts = 0;
  const flaky = memFs();
  const realRename = flaky.renameSync;
  flaky.renameSync = (a, b) => {
    if (++attempts < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    realRename(a, b);
  };
  store.writeFileAtomic('C:\\profile\\y.json', '{}', flaky);
  assert.equal(flaky.files.get('C:\\profile\\y.json'), '{}');
  assert.equal(attempts, 3);
  const broken = memFs();
  broken.renameSync = () => { throw Object.assign(new Error('denied'), { code: 'ENOSPC' }); };
  assert.throws(() => store.writeFileAtomic('C:\\profile\\z.json', '{}', broken), /denied/);
  assert.deepEqual([...broken.files.keys()], []);
});

test('sanitizeBounds keeps a visible position, clamps the size and drops lost windows', () => {
  const one = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  const two = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1280, height: 1000 }];
  assert.deepEqual(store.sanitizeBounds(undefined, one), { bounds: { width: 1280, height: 900 }, maximized: false });
  assert.deepEqual(store.sanitizeBounds(undefined, [{ x: 0, y: 0, width: 1366, height: 728 }]), { bounds: { width: 1280, height: 728 }, maximized: false });
  assert.deepEqual(store.sanitizeBounds({ x: 100, y: 50, width: 1000, height: 700, maximized: true }, one), { bounds: { x: 100, y: 50, width: 1000, height: 700 }, maximized: true });
  assert.deepEqual(store.sanitizeBounds({ x: 5000, y: 5000, width: 1000, height: 700 }, one), { bounds: { width: 1000, height: 700 }, maximized: false });
  assert.deepEqual(store.sanitizeBounds({ x: 2100, y: 10, width: 1000, height: 700 }, two).bounds, { x: 2100, y: 10, width: 1000, height: 700 });
  assert.deepEqual(store.sanitizeBounds({ x: 2100, y: 10, width: 1000, height: 700 }, one).bounds, { width: 1000, height: 700 });
  assert.deepEqual(store.sanitizeBounds({ width: 100, height: 100 }, one).bounds, { width: 800, height: 600 });
  assert.deepEqual(store.sanitizeBounds({ width: 90000, height: 90000 }, one).bounds, { width: 1920, height: 1040 });
  assert.equal(store.sanitizeBounds({ width: 1000, height: 700, maximized: 'true' }, one).maximized, false);
  for (const junk of [null, 'x', [], 5, { width: 'a', height: 'b' }, { x: NaN, y: NaN, width: NaN, height: NaN }]) {
    assert.deepEqual(store.sanitizeBounds(junk, one).bounds, { width: 1280, height: 900 }, JSON.stringify(junk));
  }
});

// ---------- open queue ----------

test('open queue waits for a subscriber, keeps order and drops duplicates', async () => {
  const sent = [];
  const q = new OpenQueue({ load: async (f) => ({ path: f }), send: (p) => sent.push(p.path) });
  q.push(['a', 'b', 'a']);
  await tick();
  assert.deepEqual(sent, []);
  q.subscribe();
  await tick();
  assert.deepEqual(sent, ['a', 'b']);
  q.push(['c']);
  await tick();
  assert.deepEqual(sent, ['a', 'b', 'c']);
});

test('open queue caps what it holds and survives reset', async () => {
  const sent = [];
  const q = new OpenQueue({ load: async (f) => ({ path: f }), send: (p) => sent.push(p.path), max: 3 });
  q.push(['1', '2', '3', '4', '5']);
  q.subscribe();
  await tick();
  assert.deepEqual(sent, ['3', '4', '5']);
  q.reset();
  q.push(['6']);
  await tick();
  assert.deepEqual(sent, ['3', '4', '5']);
  q.subscribe();
  await tick();
  assert.deepEqual(sent, ['3', '4', '5', '6']);
  q.unsubscribe();
  q.push(['7']);
  await tick();
  assert.equal(sent.length, 4);
});

test('open queue reports failed loads and carries on; a subscriber lost mid-load does not lose the file', async () => {
  const sent = [];
  const errors = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const q = new OpenQueue({
    load: async (f) => {
      if (f === 'bad') throw new Error('unreadable');
      if (f === 'slow') await gate;
      return { path: f };
    },
    send: (p) => sent.push(p.path),
    onError: (e, f) => errors.push(f + ':' + e.message)
  });
  q.subscribe();
  q.push(['bad', 'good']);
  await tick();
  assert.deepEqual(errors, ['bad:unreadable']);
  assert.deepEqual(sent, ['good']);

  q.push(['slow']);
  await tick();
  q.reset();
  release();
  await tick();
  assert.deepEqual(sent, ['good']);
  q.subscribe();
  await tick();
  assert.deepEqual(sent, ['good', 'slow']);
});

test('a failing send is reported, not thrown', async () => {
  const errors = [];
  const q = new OpenQueue({ load: async (f) => ({ path: f }), send: () => { throw new Error('window gone'); }, onError: (e) => errors.push(e.message) });
  q.subscribe();
  q.push(['a']);
  await tick();
  assert.deepEqual(errors, ['window gone']);
});

// ---------- IPC trust and the preload contract ----------

test('only the top frame of an app:// page is a trusted IPC sender', () => {
  const frame = (url, parent = null) => ({ senderFrame: { url, parent } });
  assert.equal(isTrustedSender(frame('app://watw/')), true);
  assert.equal(isTrustedSender(frame('app://watw/index.html?x=1')), true);
  assert.equal(isTrustedSender(frame('app://watw/', {})), false);
  for (const url of ['https://evil.example/', 'file:///C:/x.html', 'app://watw.evil/', 'app://watw@evil/', 'app://watw:8/', 'about:blank', 'devtools://devtools/', '']) assert.equal(isTrustedSender(frame(url)), false, url);
  assert.equal(isTrustedSender({ senderFrame: null }), false);
  assert.equal(isTrustedSender({}), false);
  assert.equal(isTrustedSender(null), false);
});

test('the sandboxed preload repeats the IPC channel names exactly and requires nothing but electron', () => {
  const src = fs.readFileSync(path.join(REPO, 'src', 'main', 'preload.cjs'), 'utf8');
  const block = /const CH = \{([\s\S]*?)\};/.exec(src);
  assert.ok(block, 'CH block not found');
  const names = {};
  for (const m of block[1].matchAll(/(\w+):\s*'([^']+)'/g)) names[m[1]] = m[2];
  assert.deepEqual(names, CHANNELS);
  assert.deepEqual([...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]), ['electron']);
  for (const api of ['openFile', 'readFile', 'pathForFile', 'getRecent', 'addRecent', 'clearRecent', 'getSettings', 'setSettings', 'saveFile', 'pickSoundFont', 'onOpenFile', 'toggleFullscreen']) {
    assert.match(src, new RegExp('\\b' + api + '\\b'), api);
  }
  assert.match(src, /contextBridge\.exposeInMainWorld\('watw'/);
});

// ---------- window colours ----------

test('the window background table matches the background of every renderer theme', () => {
  const T = require('./helpers.cjs').load('themes.js').themes;
  assert.deepEqual(Object.keys(themes.BACKGROUNDS).sort(), T.ids.slice().sort());
  for (const t of T.list) assert.equal(themes.backgroundFor(t.id), t.bg, t.id);
  assert.equal(themes.DEFAULT_THEME, T.DEFAULT);
});

test('the saved theme is read from what the page saves, with a safe fallback', () => {
  assert.equal(themes.savedBackground({ s: { theme: 'violet' } }), '#05293a');
  assert.equal(themes.savedBackground({ theme: 'ink' }), '#000000');
  for (const bad of [null, undefined, 5, 'ink', [], {}, { s: null }, { s: { theme: 7 } }, { theme: 'no-such-theme' }, { theme: '__proto__' }, { theme: 'constructor' }]) {
    assert.equal(themes.savedBackground(bad), '#ffffff', JSON.stringify(bad));
  }
});

test('saving settings repaints the windows, and a failing repaint does not fail the save', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn), on() {} };
  const saved = [];
  let painted = 0;
  let fail = false;
  registerIpc({
    ipcMain, dialog: {}, BrowserWindow: {}, app: {}, allow: {}, recent: {}, queue: {}, getPrimaryContents: () => null,
    settings: { set: (v) => saved.push(v), get: () => saved[saved.length - 1] },
    onSettings: () => { painted++; if (fail) throw new Error('window gone'); }
  });
  const save = handlers.get(CHANNELS.setSettings);
  const page = { senderFrame: { url: 'app://watw/', parent: null } };
  await save(page, { s: { theme: 'ink' } });
  assert.equal(painted, 1);
  fail = true;
  await save(page, { s: { theme: 'paper' } });
  assert.equal(painted, 2);
  assert.equal(saved.length, 2);
  assert.throws(() => save({ senderFrame: { url: 'https://evil.example/', parent: null } }, {}), /blocked/);
  assert.equal(saved.length, 2);
});

test('installer: the uninstall clean-up names the file class electron-builder registers, and installs stay per-user', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  const nsh = fs.readFileSync(path.join(REPO, 'build', 'installer.nsh'), 'utf8');
  const assoc = pkg.build.fileAssociations[0];
  assert.match(assoc.name, /^[A-Za-z][A-Za-z0-9.]{0,38}$/, 'a ProgId has no spaces and at most 39 characters');
  assert.ok(nsh.includes(`!define WATW_FILECLASS "${assoc.name}"`));
  for (const ext of assoc.ext) assert.ok(nsh.includes(`!insertmacro watwDropFileType "${ext}"`), ext);
  assert.match(nsh, /!macro customInstallMode\s+StrCpy \$isForceCurrentInstall "1"/);
  assert.ok(nsh.includes('shell\\open\\command" "" `"$appExe" "%1"`'), 'the open command quotes the program path');
});
