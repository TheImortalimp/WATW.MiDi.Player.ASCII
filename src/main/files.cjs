'use strict';
// File rules of the shell: extensions, size caps, the read allow-list, argv parsing, save-request validation.
const fs = require('node:fs');
const path = require('node:path');

const MiB = 1024 * 1024;
const LIMITS = Object.freeze({ midi: 64 * MiB, soundfont: 512 * MiB, save: 256 * MiB, settings: 64 * 1024 });
const MIDI_EXTS = Object.freeze(['.mid', '.midi', '.kar', '.rmi']);
const SOUNDFONT_EXTS = Object.freeze(['.sf2', '.sf3', '.dls']);
const DANGEROUS_EXTS = Object.freeze([
  '.exe', '.com', '.scr', '.pif', '.bat', '.cmd', '.ps1', '.psm1', '.psd1', '.ps1xml', '.psc1', '.vbs', '.vbe', '.js', '.jse', '.cjs', '.mjs',
  '.wsf', '.wsh', '.msi', '.msp', '.mst', '.dll', '.sys', '.cpl', '.lnk', '.url', '.hta', '.reg', '.inf', '.scf', '.jar', '.msc',
  '.gadget', '.application', '.appref-ms', '.diagcab', '.settingcontent-ms'
]);

function extOf(file) {
  return path.extname(String(file)).toLowerCase();
}

function isMidiPath(file) {
  return typeof file === 'string' && MIDI_EXTS.includes(extOf(file));
}

function isSoundFontPath(file) {
  return typeof file === 'string' && SOUNDFONT_EXTS.includes(extOf(file));
}

// Windows drops trailing dots/spaces from file names, so "x.exe." is an executable too.
function isDangerousSaveTarget(file) {
  const base = path.basename(String(file)).replace(/[. ]+$/, '');
  return DANGEROUS_EXTS.includes(path.extname(base).toLowerCase());
}

// Case-insensitive on Windows, absolute and normalized.
function pathKey(file) {
  const abs = path.resolve(file);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function checkPathArg(value, what) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096 || value.includes('\0')) {
    throw new TypeError(what + ': a file path string is required');
  }
  if (!path.isAbsolute(value)) throw new TypeError(what + ': the path must be absolute');
  return path.resolve(value);
}

class AllowList {
  constructor() { this.keys = new Set(); }
  add(file) { this.keys.add(pathKey(file)); }
  has(file) { return typeof file === 'string' && file.length > 0 && this.keys.has(pathKey(file)); }
  clear() { this.keys.clear(); }
}

// A Buffer can be a slice of Node's shared 8 KiB pool; IPC would then clone the whole pool. Hand out standalone bytes.
function standalone(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return u8.byteOffset === 0 && u8.buffer.byteLength === u8.byteLength ? u8 : Uint8Array.prototype.slice.call(u8);
}

async function readCapped(file, maxBytes, fsp = fs.promises) {
  const st = await fsp.stat(file);
  if (!st.isFile()) throw new Error('not a file: ' + path.basename(file));
  if (st.size > maxBytes) throw new Error('file too large: ' + path.basename(file) + ' is ' + st.size + ' bytes, the limit is ' + maxBytes);
  const buf = await fsp.readFile(file);
  if (buf.length > maxBytes) throw new Error('file too large: ' + path.basename(file) + ' grew past ' + maxBytes + ' bytes');
  return standalone(buf);
}

// readFile(path) of the renderer API: allow-listed MIDI files only.
async function readAllowedMidi(allow, value, fsp = fs.promises) {
  const abs = checkPathArg(value, 'readFile');
  if (!isMidiPath(abs)) throw new Error('readFile: only .mid, .midi, .kar and .rmi files can be read');
  if (!allow.has(abs)) throw new Error('readFile: this file was not opened by the user (use the Open dialog, drop it on the window or open it from the recent list first)');
  return { name: path.basename(abs), path: abs, bytes: await readCapped(abs, LIMITS.midi, fsp) };
}

function toBytes(value, what) {
  if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer)) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError(what + ': bytes must be a Uint8Array or ArrayBuffer');
}

function sanitizeFileName(value) {
  let name = typeof value === 'string' ? value : '';
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 200);
  return name || 'untitled';
}

function validateFilters(filters) {
  if (filters === undefined || filters === null) return [{ name: 'All files', extensions: ['*'] }];
  if (!Array.isArray(filters) || filters.length > 8) throw new TypeError('saveFile: filters must be an array of at most 8 entries');
  return filters.map(function (f) {
    if (!f || typeof f.name !== 'string' || f.name.length > 64 || !Array.isArray(f.extensions) || f.extensions.length === 0 || f.extensions.length > 16) {
      throw new TypeError('saveFile: each filter needs a name and an extensions array');
    }
    for (const e of f.extensions) {
      if (typeof e !== 'string' || !/^(?:[A-Za-z0-9]{1,10}|\*)$/.test(e)) throw new TypeError('saveFile: invalid filter extension');
    }
    return { name: f.name, extensions: f.extensions.slice() };
  });
}

function validateSaveRequest(req) {
  if (!req || typeof req !== 'object') throw new TypeError('saveFile: an options object is required');
  const bytes = toBytes(req.bytes, 'saveFile');
  if (bytes.byteLength > LIMITS.save) throw new RangeError('saveFile: data larger than ' + LIMITS.save + ' bytes');
  return { defaultName: sanitizeFileName(req.defaultName), bytes, filters: validateFilters(req.filters) };
}

// Command line: --dev, --smoke-test[=outfile]; everything else that is not a flag is a candidate file.
function parseCli(args) {
  const cli = { dev: false, smoke: false, smokeOut: null };
  for (const a of args) {
    if (typeof a !== 'string') continue;
    if (a === '--dev') cli.dev = true;
    else if (a === '--smoke-test') cli.smoke = true;
    else if (a.startsWith('--smoke-test=')) {
      cli.smoke = true;
      cli.smokeOut = a.slice('--smoke-test='.length) || null;
    }
  }
  return cli;
}

// Existing MIDI files named on a command line (flags and anything else are ignored).
function filesFromArgv(args, cwd = process.cwd(), statSync = fs.statSync) {
  const out = [];
  const seen = new Set();
  for (const a of args || []) {
    if (typeof a !== 'string' || a === '' || a.startsWith('-') || a.includes('\0')) continue;
    const abs = path.resolve(cwd, a);
    if (!isMidiPath(abs) || seen.has(pathKey(abs))) continue;
    try { if (!statSync(abs).isFile()) continue; } catch (e) { continue; }
    seen.add(pathKey(abs));
    out.push(abs);
  }
  return out;
}

module.exports = {
  LIMITS, MIDI_EXTS, SOUNDFONT_EXTS, DANGEROUS_EXTS, extOf, isMidiPath, isSoundFontPath, isDangerousSaveTarget, pathKey, checkPathArg,
  AllowList, standalone, readCapped, readAllowedMidi, toBytes, sanitizeFileName, validateFilters, validateSaveRequest, parseCli, filesFromArgv
};
