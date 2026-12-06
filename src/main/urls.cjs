'use strict';
// URL policy of the shell: what counts as "our" origin, what window.open may do, which permissions are granted.

const APP_SCHEME = 'app';
const APP_HOST = 'watw';
const APP_URL = APP_SCHEME + '://' + APP_HOST + '/';
const GRANTED_PERMISSIONS = Object.freeze(['midi', 'midiSysex']);
const POPOUT_DEFAULT = Object.freeze({ width: 960, height: 600 });
const POPOUT_MIN = 200;
const POPOUT_MAX = 8192;

function parseUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 8192) return null;
  try { return new URL(value); } catch (e) { return null; }
}

// True for app://watw, app://watw/ and anything below it (no port, no credentials).
function isAppUrl(value) {
  const u = parseUrl(value);
  return !!u && u.protocol === APP_SCHEME + ':' && u.hostname.toLowerCase() === APP_HOST && u.port === '' && u.username === '' && u.password === '';
}

// 'popout' (same-origin window), 'external' (https link for the default browser) or 'deny'.
function classifyWindowOpen(value) {
  if (isAppUrl(value)) return 'popout';
  const u = parseUrl(value);
  if (u && u.protocol === 'https:' && u.username === '' && u.password === '') return 'external';
  return 'deny';
}

function isPermissionAllowed(permission, origin) {
  return GRANTED_PERMISSIONS.includes(permission) && isAppUrl(origin);
}

function clampSize(value, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(POPOUT_MAX, Math.max(POPOUT_MIN, n));
}

// window.open() feature string ("width=800,height=500,...") -> size for the pop-out window.
function popoutSize(features) {
  const out = { width: POPOUT_DEFAULT.width, height: POPOUT_DEFAULT.height };
  if (typeof features !== 'string') return out;
  for (const part of features.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();
    if (key === 'width' || key === 'innerwidth') out.width = clampSize(val, out.width);
    else if (key === 'height' || key === 'innerheight') out.height = clampSize(val, out.height);
  }
  return out;
}

module.exports = { APP_SCHEME, APP_HOST, APP_URL, GRANTED_PERMISSIONS, parseUrl, isAppUrl, classifyWindowOpen, isPermissionAllowed, popoutSize };
