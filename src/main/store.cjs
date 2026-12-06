'use strict';
// Persistence: atomic JSON writes, settings.json (window state lives under a reserved key) and the recent-files list.
const fs = require('node:fs');
const path = require('node:path');
const { LIMITS, isMidiPath, pathKey } = require('./files.cjs');

const RECENT_MAX = 12;
const MAIN_KEY = '_main';
const MAX_STORED_BYTES = 1024 * 1024;
const WINDOW_MIN = Object.freeze({ width: 800, height: 600 });
const WINDOW_DEFAULT = Object.freeze({ width: 1280, height: 900 });
const WINDOW_MAX = 16384;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// mkdir -p that also accepts a drive root ("D:\"), where Windows reports EPERM instead of "exists".
function ensureDir(dir, fsApi = fs) {
  try {
    fsApi.mkdirSync(dir, { recursive: true });
  } catch (e) {
    let isDir = false;
    try { isDir = fsApi.statSync(dir).isDirectory(); } catch (e2) { /* fall through */ }
    if (!isDir) throw e;
  }
}

// tmp file + rename; antivirus or indexers can hold the target for a moment on Windows, so retry briefly.
function writeFileAtomic(file, text, fsApi = fs) {
  ensureDir(path.dirname(file), fsApi);
  const tmp = file + '.' + process.pid + '.tmp';
  fsApi.writeFileSync(tmp, text);
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fsApi.renameSync(tmp, file);
      return;
    } catch (e) {
      lastErr = e;
      if (e.code !== 'EPERM' && e.code !== 'EBUSY' && e.code !== 'EACCES') break;
      sleep(20 * (attempt + 1));
    }
  }
  try { fsApi.unlinkSync(tmp); } catch (e) { /* nothing to clean */ }
  throw lastErr;
}

function readJsonFile(file, fsApi = fs) {
  try {
    if (fsApi.statSync(file).size > MAX_STORED_BYTES) return null;
    return JSON.parse(fsApi.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Returns a normalized copy (what JSON would keep) or throws.
function validateSettings(value) {
  if (!isPlainObject(value)) throw new TypeError('setSettings: a plain object is required');
  let text;
  try { text = JSON.stringify(value); } catch (e) { throw new TypeError('setSettings: the object is not JSON-serializable'); }
  if (typeof text !== 'string') throw new TypeError('setSettings: the object is not JSON-serializable');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.settings) throw new RangeError('setSettings: settings are larger than ' + LIMITS.settings + ' bytes');
  const copy = JSON.parse(text);
  delete copy[MAIN_KEY];
  return copy;
}

class SettingsStore {
  constructor(file, fsApi = fs) {
    this.file = file;
    this.fsApi = fsApi;
    this.data = {};
    this.main = {};
    const parsed = readJsonFile(file, fsApi);
    if (isPlainObject(parsed)) {
      this.main = isPlainObject(parsed[MAIN_KEY]) ? parsed[MAIN_KEY] : {};
      this.data = Object.assign({}, parsed);
      delete this.data[MAIN_KEY];
    }
  }

  get() {
    return JSON.parse(JSON.stringify(this.data));
  }

  set(value) {
    this.data = validateSettings(value);
    this.flush();
  }

  getMain(key) {
    return this.main[key];
  }

  setMain(key, value) {
    this.main[key] = value;
    this.flush();
  }

  flush() {
    const out = Object.assign({}, this.data);
    if (Object.keys(this.main).length > 0) out[MAIN_KEY] = this.main;
    writeFileAtomic(this.file, JSON.stringify(out), this.fsApi);
  }
}

class RecentStore {
  constructor(file, { fsApi = fs, now = Date.now, max = RECENT_MAX } = {}) {
    this.file = file;
    this.fsApi = fsApi;
    this.now = now;
    this.max = max;
    this.items = [];
    const parsed = readJsonFile(file, fsApi);
    const raw = parsed && Array.isArray(parsed.items) ? parsed.items : [];
    for (const it of raw) this.items = this.merge(this.items, it);
  }

  // Newest first, deduped by path, only absolute MIDI-extension paths.
  merge(list, item) {
    if (!item || typeof item.path !== 'string' || !path.isAbsolute(item.path) || !isMidiPath(item.path)) return list;
    const t = Number.isFinite(item.t) ? item.t : 0;
    const key = pathKey(item.path);
    const rest = list.filter((x) => pathKey(x.path) !== key);
    rest.push({ path: path.resolve(item.path), name: path.basename(item.path), t });
    rest.sort((a, b) => b.t - a.t);
    return rest.slice(0, this.max);
  }

  add(file) {
    if (!isMidiPath(file)) return;
    const key = pathKey(file);
    const rest = this.items.filter((x) => pathKey(x.path) !== key);
    rest.unshift({ path: path.resolve(file), name: path.basename(file), t: Math.max(this.now(), this.items.length ? this.items[0].t + 1 : 0) });
    this.items = rest.slice(0, this.max);
    this.save();
  }

  // Entries whose file vanished are dropped (and forgotten).
  list() {
    const alive = this.items.filter((x) => {
      try { return this.fsApi.statSync(x.path).isFile(); } catch (e) { return false; }
    });
    if (alive.length !== this.items.length) {
      this.items = alive;
      this.save();
    }
    return alive.map((x) => ({ path: x.path, name: x.name, t: x.t }));
  }

  clear() {
    this.items = [];
    this.save();
  }

  save() {
    try { writeFileAtomic(this.file, JSON.stringify({ items: this.items }), this.fsApi); } catch (e) { /* a read-only profile must not break playback */ }
  }
}

function overlap(a1, a2, b1, b2) {
  return Math.min(a2, b2) - Math.max(a1, b1);
}

// saved: { x, y, width, height, maximized }; workAreas: [{ x, y, width, height }] of the current displays.
function sanitizeBounds(saved, workAreas) {
  const areas = Array.isArray(workAreas) ? workAreas : [];
  const maxW = areas.reduce((m, a) => Math.max(m, a.width), 0) || WINDOW_MAX;
  const maxH = areas.reduce((m, a) => Math.max(m, a.height), 0) || WINDOW_MAX;
  const fit = (w, h) => ({
    width: Math.max(Math.min(Math.round(w), maxW, WINDOW_MAX), Math.min(WINDOW_MIN.width, maxW)),
    height: Math.max(Math.min(Math.round(h), maxH, WINDOW_MAX), Math.min(WINDOW_MIN.height, maxH))
  });
  const result = { bounds: fit(WINDOW_DEFAULT.width, WINDOW_DEFAULT.height), maximized: false };
  if (!isPlainObject(saved)) return result;
  if (Number.isFinite(saved.width) && Number.isFinite(saved.height) && saved.width > 0 && saved.height > 0) {
    result.bounds = fit(saved.width, saved.height);
  }
  result.maximized = saved.maximized === true;
  if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const x = Math.round(saved.x);
    const y = Math.round(saved.y);
    const visible = areas.some((a) => overlap(x, x + result.bounds.width, a.x, a.x + a.width) >= 100 && overlap(y, y + result.bounds.height, a.y, a.y + a.height) >= 40);
    if (visible) {
      result.bounds.x = x;
      result.bounds.y = y;
    }
  }
  return result;
}

module.exports = {
  RECENT_MAX, MAIN_KEY, WINDOW_MIN, WINDOW_DEFAULT, ensureDir, writeFileAtomic, readJsonFile, isPlainObject, validateSettings, SettingsStore, RecentStore, sanitizeBounds
};
