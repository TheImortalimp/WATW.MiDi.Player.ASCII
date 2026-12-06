'use strict';
// Real-runtime check of the SoundFont worklet. A hidden Electron window renders a scheduled chord and a drum hit through
// an OfflineAudioContext and the built 'watw-sf' bundle; this process then checks the audio and compares it with the
// unit-tested core engine running in Node. Prints one JSON line; exit code 0 = pass, 1 = fail.
//   electron tests/electron/sf-offline [--wasm]     (--wasm adds 'wasm-unsafe-eval' to the page CSP, which .sf3 needs)
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');

if (!app) {
  console.log(JSON.stringify({ ok: false, error: 'start this with electron.exe (ELECTRON_RUN_AS_NODE must not be set)' }));
  process.exit(1);
}

const REPO = path.resolve(__dirname, '..', '..', '..');
const ENGINE = path.join(REPO, 'src', 'renderer', 'audio', 'sf-worklet-src.mjs');
const BUNDLE = path.join(REPO, 'src', 'renderer', 'audio', 'sf-worklet.js');
const SF2 = path.join(REPO, 'soundfonts', 'GeneralUser-GS.sf2');
const OUT_DIR = path.join(REPO, 'tests', 'out', 'sf-offline');
const TIMEOUT_MS = Number(process.env.SF_OFFLINE_TIMEOUT_MS) || 120000;

const SR = 48000;
const CHORD_AT = 0.5;
const DRUM_AT = 2.5;
const SCENARIO = {
  sampleRate: SR,
  frames: SR * 4,
  maxVoices: 128,
  messages: [
    { cmd: 'config', master: 1, reverb: 0.4, chorus: 0.2 },
    { cmd: 'sysex', when: 0, data: [0xF0, 0x7F, 0x7F, 0x04, 0x01, 0x00, 0x7F, 0xF7] },
    {
      cmd: 'midi',
      evs: [
        [0, 0xC0, 0, 0],
        [CHORD_AT, 0x90, 0, 60, 100], [CHORD_AT, 0x90, 0, 64, 100], [CHORD_AT, 0x90, 0, 67, 100],
        [1.2, 0x80, 0, 60, 0], [1.2, 0x80, 0, 64, 0], [1.2, 0x80, 0, 67, 0],
        [DRUM_AT, 0x90, 9, 36, 120], [DRUM_AT, 0x90, 9, 42, 100]
      ]
    }
  ]
};

// The page gets the same policy as the real app:// pages; the literal is only a fallback if protocol.cjs cannot load.
let CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
try {
  CSP = require(path.join(REPO, 'src', 'main', 'protocol.cjs')).CSP || CSP;
} catch (e) {
  // keep the fallback
}
if (process.argv.includes('--wasm') && !CSP.includes('wasm-unsafe-eval')) CSP = CSP.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");

const FILES = {
  '/page.html': [path.join(__dirname, 'page.html'), 'text/html; charset=utf-8'],
  '/page.js': [path.join(__dirname, 'page.js'), 'text/javascript; charset=utf-8'],
  '/probe-processor.js': [path.join(__dirname, 'probe-processor.js'), 'text/javascript; charset=utf-8'],
  '/audio/sf-worklet.js': [BUNDLE, 'text/javascript; charset=utf-8'],
  '/soundfonts/GeneralUser-GS.sf2': [SF2, 'application/octet-stream']
};

let finished = false;
let server = null;
let timer = null;
const consoleIssues = [];

function removeStaleProfiles() {
  const limit = Date.now() - 10 * 60 * 1000;
  for (const name of fs.readdirSync(OUT_DIR)) {
    const dir = path.join(OUT_DIR, name);
    try {
      if (name.startsWith('profile-') && fs.statSync(dir).mtimeMs < limit) fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      // still locked or already gone
    }
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
removeStaleProfiles();
const PROFILE = path.join(OUT_DIR, 'profile-' + process.pid + '-' + Date.now());
fs.mkdirSync(PROFILE);
app.setPath('userData', PROFILE);
app.setPath('sessionData', PROFILE);

function finish(result) {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  const line = JSON.stringify(result);
  try {
    fs.writeFileSync(path.join(OUT_DIR, 'result.json'), line + '\n');
  } catch (e) {
    // the printed line is the result
  }
  const quit = () => {
    try { server.close(); } catch (e) { /* not started */ }
    app.exit(result.ok ? 0 : 1);
  };
  try {
    process.stdout.write(line + '\n', quit);
  } catch (e) {
    quit();
  }
  setTimeout(quit, 2000);
}

function failure(message) {
  return { ok: false, failed: [message], consoleIssues };
}

function startServer(onPost) {
  server = http.createServer((req, res) => {
    const url = String(req.url || '/').split('?')[0];
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= 64 * 1024 * 1024) chunks.push(c);
      });
      req.on('end', () => {
        res.writeHead(size > 64 * 1024 * 1024 ? 413 : 204);
        res.end();
        if (size <= 64 * 1024 * 1024) onPost(url, Buffer.concat(chunks));
      });
      return;
    }
    if (url === '/scenario.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(SCENARIO));
      return;
    }
    const hit = FILES[url];
    if (!hit || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    fs.stat(hit[0], (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const headers = { 'Content-Type': hit[1], 'Content-Length': st.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      if (url === '/page.html') headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(hit[0]).pipe(res);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function reviveMessage(m) {
  return m.cmd === 'sysex' ? Object.assign({}, m, { data: Uint8Array.from(m.data) }) : m;
}

// The same scenario through the core engine in this Node process, one 128-frame block at a time.
async function renderReference(sfBytes) {
  const mod = await import(pathToFileURL(ENGINE).href);
  let frame = 0;
  const engine = new mod.SfEngine({ sampleRate: SR, getFrame: () => frame, post: () => {}, maxVoices: SCENARIO.maxVoices });
  const copy = sfBytes.buffer.slice(sfBytes.byteOffset, sfBytes.byteOffset + sfBytes.byteLength);
  const reply = await engine.handle({ cmd: 'soundfont', id: 1, buffer: copy });
  if (!reply || !reply.ok) throw new Error('reference engine could not load the soundfont: ' + (reply && reply.error));
  for (const m of SCENARIO.messages) engine.handle(reviveMessage(m));
  const l = new Float32Array(SCENARIO.frames);
  const r = new Float32Array(SCENARIO.frames);
  for (let o = 0; o < SCENARIO.frames; o += 128) {
    engine.process(l.subarray(o, o + 128), r.subarray(o, o + 128));
    frame += 128;
  }
  return { l, r };
}

function firstAbove(l, r, from, threshold) {
  for (let i = from; i < l.length; i++) if (Math.abs(l[i]) > threshold || Math.abs(r[i]) > threshold) return i;
  return -1;
}

function maxAbs(l, r, from, to) {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(l[i]), Math.abs(r[i]));
  return m;
}

function onsetOffsetMs(l, r, at) {
  const from = Math.round((at - 0.05) * SR);
  const before = maxAbs(l, r, from, Math.round(at * SR) - 48);
  const i = firstAbove(l, r, from, Math.max(1e-6, before * 3));
  return { before, offsetMs: i < 0 ? null : (i / SR - at) * 1000 };
}

async function verify(summary, pcmBytes) {
  const failed = [];
  const check = (ok, message) => { if (!ok) failed.push(message); };
  const sf = summary.soundfont || {};
  check(!summary.fatal, 'page failed: ' + summary.fatal);
  check(sf.ok === true, 'soundfont reply: ' + JSON.stringify(sf));
  check(/GeneralUser/.test(sf.name || ''), 'soundfont name ' + sf.name);
  check(summary.presets && summary.presets.count > 200 && summary.presets.count === sf.presets, 'presets message does not match the reply');
  check(summary.presets && summary.presets.violin && summary.presets.violin.name === 'Violin', 'preset list lacks bank 0 program 40 Violin');
  check(summary.presets && summary.presets.drumKits > 5, 'preset list lacks the drum kits (bank 128)');
  check(summary.transferred === true, 'the soundfont ArrayBuffer was copied, not transferred');
  check(summary.workerErrors.length === 0, 'worklet errors: ' + summary.workerErrors.join(' | '));
  check(summary.pageErrors.length === 0, 'page errors: ' + summary.pageErrors.join(' | '));
  check(consoleIssues.length === 0, 'console errors or warnings: ' + consoleIssues.join(' | '));
  check(summary.statsCount >= 30, 'only ' + summary.statsCount + ' stats messages for 4 s of audio');
  check(summary.maxVoices >= 3, 'stats never showed the 3 chord voices: ' + summary.maxVoices);

  const out = { soundfont: sf, scope: summary.scope };
  const ab = pcmBytes.buffer.slice(pcmBytes.byteOffset, pcmBytes.byteOffset + pcmBytes.byteLength);
  const pcm = new Float32Array(ab);
  check(pcm.length === SCENARIO.frames * 2, 'pcm has ' + pcm.length + ' samples');
  if (pcm.length === SCENARIO.frames * 2) {
    const l = pcm.subarray(0, SCENARIO.frames);
    const r = pcm.subarray(SCENARIO.frames);
    let peak = 0;
    let sum = 0;
    let nonFinite = 0;
    const a = Math.round(CHORD_AT * SR);
    const b = Math.round(3 * SR);
    for (let i = 0; i < SCENARIO.frames; i++) {
      if (!Number.isFinite(l[i]) || !Number.isFinite(r[i])) { nonFinite++; continue; }
      peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
      if (i >= a && i < b) sum += l[i] * l[i] + r[i] * r[i];
    }
    const rms = Math.sqrt(sum / ((b - a) * 2));
    check(nonFinite === 0, nonFinite + ' non-finite samples');
    check(peak > 0.05 && peak < 1, 'peak ' + peak);
    check(rms > 0.003, 'rms ' + rms);
    const preRoll = maxAbs(l, r, 0, a - 1);
    check(preRoll < 1e-6, 'sound before the first event: ' + preRoll);
    const chord = onsetOffsetMs(l, r, CHORD_AT);
    const drum = onsetOffsetMs(l, r, DRUM_AT);
    check(chord.offsetMs !== null && Math.abs(chord.offsetMs) <= 1, 'chord onset ' + chord.offsetMs + ' ms from its when');
    check(drum.before < 0.01, 'chord tail before the drum too loud to find the onset: ' + drum.before);
    check(drum.offsetMs !== null && Math.abs(drum.offsetMs) <= 1, 'drum onset ' + drum.offsetMs + ' ms from its when');
    Object.assign(out, { peak, rms, chordOnsetMs: chord.offsetMs, drumOnsetMs: drum.offsetMs, tailBeforeDrum: drum.before });

    try {
      const ref = await renderReference(fs.readFileSync(SF2));
      let maxDiff = 0;
      for (let i = 0; i < SCENARIO.frames; i++) maxDiff = Math.max(maxDiff, Math.abs(l[i] - ref.l[i]), Math.abs(r[i] - ref.r[i]));
      const refChord = onsetOffsetMs(ref.l, ref.r, CHORD_AT);
      const refDrum = onsetOffsetMs(ref.l, ref.r, DRUM_AT);
      check(maxDiff < 1e-4, 'worklet output differs from the Node core by ' + maxDiff);
      Object.assign(out, { maxDiffVsNode: maxDiff, nodeChordOnsetMs: refChord.offsetMs, nodeDrumOnsetMs: refDrum.offsetMs });
    } catch (e) {
      check(false, 'reference render failed: ' + e.message);
    }
  }
  return { failed, out };
}

app.whenReady().then(async () => {
  timer = setTimeout(() => finish(failure('timeout after ' + TIMEOUT_MS / 1000 + ' s')), TIMEOUT_MS);
  for (const [label, file] of [['bundle', BUNDLE], ['soundfont', SF2]]) {
    if (!fs.existsSync(file)) return finish(failure('missing ' + label + ' ' + file + (label === 'bundle' ? ' (npm run build:worklets)' : ' (node scripts/fetch-soundfont.cjs)')));
  }

  let pcm = null;
  const port = await startServer((url, body) => {
    if (url === '/pcm') {
      pcm = body;
      return;
    }
    if (url !== '/result') return;
    let summary;
    try {
      summary = JSON.parse(body.toString('utf8'));
    } catch (e) {
      finish(failure('unreadable result from the page'));
      return;
    }
    if (!pcm) {
      finish(Object.assign(failure('the page sent no audio'), { page: summary }));
      return;
    }
    verify(summary, pcm).then(({ failed, out }) => {
      finish(Object.assign({
        ok: failed.length === 0,
        failed,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        csp: (CSP.match(/script-src[^;]*/) || [''])[0],
        parseMsInWorklet: summary.soundfont && summary.soundfont.ms,
        soundfontRoundTripMs: Math.round(summary.soundfontRoundTripMs),
        fetchMs: Math.round(summary.fetchMs),
        addModuleMs: Math.round(summary.addModuleMs),
        readyMs: Math.round(summary.readyMs),
        renderMs: Math.round(summary.renderMs),
        statsMessages: summary.statsCount,
        maxVoices: summary.maxVoices,
        consoleIssues
      }, out));
    }, (e) => finish(failure('verification crashed: ' + e.message)));
  });

  const win = new BrowserWindow({
    show: false,
    width: 640,
    height: 480,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, devTools: false }
  });
  win.webContents.on('console-message', (event) => {
    const text = String(event.message);
    if (event.level === 'warning' || event.level === 'error') consoleIssues.push(text.length > 240 ? text.slice(0, 240) + '...' : text);
  });
  win.webContents.on('render-process-gone', (event, details) => finish(failure('renderer process gone: ' + details.reason)));
  win.webContents.on('did-fail-load', (event, code, description, url) => finish(failure('page failed to load: ' + description + ' ' + url)));
  win.loadURL('http://127.0.0.1:' + port + '/page.html');
}).catch((e) => finish(failure('main crashed: ' + ((e && e.stack) || e))));
