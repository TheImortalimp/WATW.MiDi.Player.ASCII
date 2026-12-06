'use strict';
// app://watw/<path> -> file on disk. Only three roots are ever served; everything else is "not found".
const path = require('node:path');
const { isAppUrl } = require('./urls.cjs');

// Characters that can never be part of a served file name (Windows reserved set, controls, drive/stream colon, backslash).
const BAD_SEGMENT = /[\u0000-\u001f<>:"|?*\\]/;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

function getRoots({ appRoot, resourcesPath, isPackaged }) {
  return {
    renderer: path.join(appRoot, 'src', 'renderer'),
    samples: path.join(appRoot, 'samples'),
    soundfonts: isPackaged ? path.join(resourcesPath, 'soundfonts') : path.join(appRoot, 'soundfonts')
  };
}

function isInside(root, file) {
  const rel = path.relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function validSegment(seg) {
  if (seg === '' || seg === '.' || seg === '..') return false;
  if (BAD_SEGMENT.test(seg) || DEVICE_NAME.test(seg)) return false;
  return !/[. ]$/.test(seg);
}

// URL parsers collapse "." and ".." (and their %2e spellings) before the handler sees them, which would quietly turn
// app://watw/%2e%2e/x into another file. The app never asks for such a URL, so one that still has a dot segment in
// its raw text is refused outright.
function hasDotSegment(urlString) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/i.exec(urlString);
  return !!m && m[1].split('/').some((seg) => /^(?:\.|%2e){1,2}$/i.test(seg));
}

// Returns { file, root } (root is 'renderer' | 'samples' | 'soundfonts') or null.
function resolveAppUrl(urlString, roots) {
  if (!isAppUrl(urlString) || hasDotSegment(urlString)) return null;
  let pathname;
  try { pathname = decodeURIComponent(new URL(urlString).pathname); } catch (e) { return null; }
  if (pathname === '' || pathname === '/') pathname = '/index.html';
  if (pathname[0] !== '/') return null;

  const segs = pathname.slice(1).split('/');
  if (!segs.every(validSegment)) return null;

  let root = 'renderer';
  let rel = segs;
  if (segs[0] === 'samples' || segs[0] === 'soundfonts') {
    if (segs.length === 1) return null; // the bare name of a root is a directory, not a file
    root = segs[0];
    rel = segs.slice(1);
  }
  const dir = roots[root];
  const file = path.join(dir, ...rel);
  return isInside(dir, file) ? { file, root } : null;
}

module.exports = { getRoots, isInside, resolveAppUrl };
