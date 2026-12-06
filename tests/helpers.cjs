'use strict';
/* Shared helpers for the node test suite: the renderer scripts are plain browser scripts on window.W, so alias window to global. */
const fs = require('fs');
const path = require('path');

global.window = global;
global.W = global.W || {};

const root = path.resolve(__dirname, '..');
const jsDir = path.join(root, 'src', 'renderer', 'js');

function load() {
  for (let i = 0; i < arguments.length; i++) require(path.join(jsDir, arguments[i]));
  return global.W;
}

function samples() {
  const dir = path.join(root, 'samples');
  return fs.readdirSync(dir).filter(function (f) { return /\.mid$/i.test(f); }).sort().map(function (f) {
    return { name: f, bytes: new Uint8Array(fs.readFileSync(path.join(dir, f))) };
  });
}

// Builds a type-1 file from raw track byte arrays (each already containing its own end-of-track).
function rawFile(format, ppq, tracks) {
  const out = [0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, 0, tracks.length, (ppq >> 8) & 255, ppq & 255];
  tracks.forEach(function (t) {
    out.push(0x4D, 0x54, 0x72, 0x6B, (t.length >>> 24) & 255, (t.length >>> 16) & 255, (t.length >>> 8) & 255, t.length & 255);
    t.forEach(function (b) { out.push(b); });
  });
  return Uint8Array.from(out);
}

module.exports = { root: root, jsDir: jsDir, load: load, samples: samples, rawFile: rawFile };
