'use strict';
// Real-runtime check of the WATW synth worklet. A hidden Electron window renders a scheduled chord + drum hit and a dense
// 48-voice load through OfflineAudioContexts and the real module graph behind 'watw-synth'
// (src/renderer/audio/synth-worklet.mjs and its relative imports); this process then checks the audio and compares it with
// the unit-tested engine running in Node. Prints one JSON line; exit code 0 = pass, 1 = fail.
//   electron tests/electron/synth-offline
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
const AUDIO_DIR = path.join(REPO, 'src', 'renderer', 'audio');
const OUT_DIR = path.join(REPO, 'tests', 'out', 'synth-offline');
const TIMEOUT_MS = Number(process.env.SYNTH_OFFLINE_TIMEOUT_MS) || 120000;

const SR = 48000;
const CHORD_AT = 0.5;
const DRUM_AT = 2.0;

const HEAD = [
  { cmd: 'config', master: 1, reverb: 0.4, chorus: 0.2 },
  { cmd: 'sysex', when: 0, data: [0xF0, 0x7E, 0x7F, 0x09, 0x01, 0xF7] },
  { cmd: 'sysex', when: 0, data: [0xF0, 0x7F, 0x7F, 0x04, 0x01, 0x00, 0x7F, 0xF7] }
];

// [when, status, channel, a, b]: a piano chord (released at 1.2 s), then kick + closed hat on the drum channel
function basicScenario(withDrum) {
  const evs = [
    [0, 0xC0, 0, 0, 0],
    [CHORD_AT, 0x90, 0, 60, 100], [CHORD_AT, 0x90, 0, 64, 100], [CHORD_AT, 0x90, 0, 67, 100],
    [1.2, 0x80, 0, 60, 0], [1.2, 0x80, 0, 64, 0], [1.2, 0x80, 0, 67, 0]
  ];
  if (withDrum) evs.push([DRUM_AT, 0x90, 9, 36, 120], [DRUM_AT, 0x90, 9, 42, 100]);
  return { sampleRate: SR, frames: SR * 3, maxVoices: 64, messages: HEAD.concat([{ cmd: 'midi', evs }]) };
}

// 48 sounding notes on 15 channels with 15 different programs; every 100 ms one note is released and a new one starts
function denseScenario() {
  let x = 20240607;
  const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
  const progs = [0, 4, 11, 16, 25, 29, 33, 40, 48, 52, 56, 65, 73, 81, 89];
  const chans = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  const evs = [];
  const live = [];
  const start = (when) => {
    const ch = chans[Math.floor(rnd() * chans.length)];
    const note = 38 + Math.floor(rnd() * 46);
    evs.push([when, 0x90, ch, note, 70 + Math.floor(rnd() * 50)]);
    live.push([ch, note]);
  };
  chans.forEach((ch, i) => evs.push([0, 0xC0, ch, progs[i], 0]));
  for (let i = 0; i < 48; i++) start(0);
  for (let step = 1; step <= 55; step++) {
    const gone = live.splice(Math.floor(rnd() * live.length), 1)[0];
    evs.push([step * 0.1, 0x80, gone[0], gone[1], 0]);
    start(step * 0.1);
  }
  return { sampleRate: SR, frames: SR * 6, maxVoices: 64, messages: [{ cmd: 'config', master: 1, reverb: 0.3, chorus: 0.2 }, { cmd: 'midi', evs }] };
}

const SCENARIOS = { basic: basicScenario(true), dense: denseScenario() };

// The page gets the same policy as the real app:// pages; the literal is only a fallback if protocol.cjs cannot load.
let CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
try {
  CSP = require(path.join(REPO, 'src', 'main', 'protocol.cjs')).CSP || CSP;
} catch (e) {
  // keep the fallback
}

const JS = 'text/javascript; charset=utf-8';
const FILES = {
  '/page.html': [path.join(__dirname, 'page.html'), 'text/html; charset=utf-8'],
  '/page.js': [path.join(__dirname, 'page.js'), JS]
};
for (const name of fs.readdirSync(AUDIO_DIR)) {
  if (/^[\w.-]+\.mjs$/.test(name)) FILES['/audio/' + name] = [path.join(AUDIO_DIR, name), JS];
}

let finished = false;
let server = null;
let timer = null;
const consoleIssues = [];

// Chromium still holds files when the process exits, so a finished run's profile is removed by the next run.
function ownerAlive(name) {
  const m = /^profile-(\d+)-/.exec(name);
  if (!m) return true;
  try {
    process.kill(Number(m[1]), 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function removeStaleProfiles() {
  const limit = Date.now() - 10 * 60 * 1000;
  for (const name of fs.readdirSync(OUT_DIR)) {
    const dir = path.join(OUT_DIR, name);
    try {
      if (name.startsWith('profile-') && (!ownerAlive(name) || fs.statSync(dir).mtimeMs < limit)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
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
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) { /* removed with the next run */ }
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
      res.end(JSON.stringify(SCENARIOS));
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

// The same messages through the engine in this process, one 128-frame quantum at a time, like the worklet.
async function renderReference(scenario) {
  const mod = await import(pathToFileURL(path.join(AUDIO_DIR, 'synth-worklet.mjs')).href);
  let frame = 0;
  const engine = new mod.SynthEngine({ sampleRate: scenario.sampleRate, getFrame: () => frame, post: () => {}, maxVoices: scenario.maxVoices });
  for (const m of scenario.messages) engine.handle(reviveMessage(m));
  const l = new Float32Array(scenario.frames);
  const r = new Float32Array(scenario.frames);
  const t0 = process.hrtime.bigint();
  for (let o = 0; o < scenario.frames; o += 128) {
    engine.process(l.subarray(o, o + 128), r.subarray(o, o + 128));
    frame += 128;
  }
  return { l, r, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

function firstAbove(l, r, from, threshold) {
  for (let i = from; i < l.length; i++) if (Math.abs(l[i]) > threshold || Math.abs(r[i]) > threshold) return i;
  return -1;
}

// First frame at or after `from` where the two renders differ by more than the threshold.
function firstDifference(l, r, l2, r2, from, threshold) {
  for (let i = from; i < l.length; i++) if (Math.abs(l[i] - l2[i]) > threshold || Math.abs(r[i] - r2[i]) > threshold) return i;
  return -1;
}

function maxAbs(l, r, from, to) {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(l[i]), Math.abs(r[i]));
  return m;
}

function maxDiff(l, r, l2, r2) {
  let m = 0;
  for (let i = 0; i < l.length; i++) m = Math.max(m, Math.abs(l[i] - l2[i]), Math.abs(r[i] - r2[i]));
  return m;
}

const round = (v, digits) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(digits === undefined ? 0 : digits)) : v);

async function verifyRun(name, run, body, check) {
  const scenario = SCENARIOS[name];
  const frames = scenario.frames;
  const out = {
    addModuleMs: round(run.addModuleMs),
    readyMs: round(run.readyMs),
    renderMs: round(run.renderMs),
    statsMessages: run.statsCount,
    maxVoices: run.maxVoices
  };
  check(run.frames === frames, name + ': rendered ' + run.frames + ' frames, expected ' + frames);
  check((run.workerErrors || []).length === 0, name + ': worklet errors: ' + (run.workerErrors || []).join(' | '));
  check(run.badStats === 0, name + ': malformed stats messages');
  check(run.statsCount >= Math.floor(frames / SR * 8), name + ': only ' + run.statsCount + ' stats messages');
  const ab = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
  const pcm = new Float32Array(ab);
  check(pcm.length === frames * 2, name + ': pcm has ' + pcm.length + ' samples');
  if (pcm.length !== frames * 2) return out;
  const l = pcm.subarray(0, frames);
  const r = pcm.subarray(frames);
  let nonFinite = 0;
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    if (!Number.isFinite(l[i]) || !Number.isFinite(r[i])) { nonFinite++; continue; }
    peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
  }
  check(nonFinite === 0, name + ': ' + nonFinite + ' non-finite samples');
  check(peak > 0.05 && peak <= 1.0001, name + ': peak ' + peak);
  out.peak = round(peak, 4);

  const ref = await renderReference(scenario);
  const diff = maxDiff(l, r, ref.l, ref.r);
  check(diff < 1e-4, name + ': worklet output differs from the Node engine by ' + diff);
  out.maxDiffVsNode = diff;
  const audioMs = frames / scenario.sampleRate * 1000;
  out.electronRtf = round(run.renderMs / audioMs, 3);
  out.nodeRtf = round(ref.ms / audioMs, 3);

  if (name === 'basic') {
    const a = Math.round(CHORD_AT * SR);
    const b = Math.round(1.5 * SR);
    let sum = 0;
    for (let i = a; i < b; i++) sum += l[i] * l[i] + r[i] * r[i];
    const rms = Math.sqrt(sum / ((b - a) * 2));
    check(rms > 0.003, 'basic: rms ' + rms);
    check(run.maxVoices >= 3, 'basic: stats never showed the 3 chord voices (' + run.maxVoices + ')');
    const preRoll = maxAbs(l, r, 0, a - 1);
    check(preRoll < 1e-9, 'basic: sound before the first event: ' + preRoll);
    const first = firstAbove(l, r, 0, 1e-6);
    const chordMs = first < 0 ? null : (first / SR - CHORD_AT) * 1000;
    check(chordMs !== null && chordMs >= -0.001 && chordMs <= 1, 'basic: chord onset ' + chordMs + ' ms from its when');
    // the drum shows up as the first difference from a render of the same messages without it
    const chordOnly = await renderReference(basicScenario(false));
    const hit = firstDifference(l, r, chordOnly.l, chordOnly.r, a, 1e-5);
    const drumMs = hit < 0 ? null : (hit / SR - DRUM_AT) * 1000;
    check(drumMs !== null && drumMs >= -0.001 && drumMs <= 1, 'basic: drum onset ' + drumMs + ' ms from its when');
    Object.assign(out, { rms: round(rms, 4), chordOnsetMs: round(chordMs, 3), drumOnsetMs: round(drumMs, 3), preRoll });
  } else {
    let sum = 0;
    for (let i = 0; i < frames; i++) sum += l[i] * l[i] + r[i] * r[i];
    const rms = Math.sqrt(sum / (frames * 2));
    check(rms > 0.01, name + ': rms ' + rms);
    check(run.maxVoices >= 40 && run.maxVoices <= scenario.maxVoices, name + ': voices in stats ' + run.maxVoices);
    check(out.electronRtf < 0.5, name + ': real-time factor in Electron ' + out.electronRtf);
    out.rms = round(rms, 4);
  }
  return out;
}

async function verify(summary, pcms) {
  const failed = [];
  const check = (ok, message) => { if (!ok) failed.push(message); };
  check(!summary.fatal, 'page failed: ' + summary.fatal);
  check(summary.pageErrors.length === 0, 'page errors: ' + summary.pageErrors.join(' | '));
  check(consoleIssues.length === 0, 'console errors or warnings: ' + consoleIssues.join(' | '));
  const runs = {};
  for (const name of Object.keys(SCENARIOS)) {
    const run = summary.runs[name];
    if (!run || !pcms[name]) {
      check(false, name + ': the page sent no audio');
      continue;
    }
    runs[name] = await verifyRun(name, run, pcms[name], check);
  }
  return { failed, runs };
}

app.whenReady().then(async () => {
  timer = setTimeout(() => finish(failure('timeout after ' + TIMEOUT_MS / 1000 + ' s')), TIMEOUT_MS);

  const pcms = {};
  const port = await startServer((url, body) => {
    if (url.startsWith('/pcm/')) {
      pcms[url.slice(5)] = body;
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
    verify(summary, pcms).then(({ failed, runs }) => {
      finish(Object.assign({
        ok: failed.length === 0,
        failed,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        csp: (CSP.match(/script-src[^;]*/) || [''])[0],
        consoleIssues
      }, runs));
    }, (e) => finish(failure('verification crashed: ' + ((e && e.stack) || e))));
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
