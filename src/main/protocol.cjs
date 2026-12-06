'use strict';
// The privileged app:// protocol: MIME table, CSP, Range parsing and the request handler (pure Node, no Electron import).
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { resolveAppUrl } = require('./paths.cjs');

const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.mid': 'audio/midi',
  '.midi': 'audio/midi',
  '.kar': 'audio/midi',
  '.rmi': 'audio/midi',
  '.sf2': 'application/octet-stream',
  '.sf3': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm'
});

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

const CSP_EXTS = new Set(['.html', '.js', '.mjs']);

function mimeFor(file) {
  return MIME[path.extname(String(file)).toLowerCase()] || 'application/octet-stream';
}

// One "bytes=a-b" / "bytes=a-" / "bytes=-n" range. null = no usable Range header (serve everything),
// 'unsatisfiable' = 416, otherwise { start, end } (inclusive).
function parseRange(header, size) {
  if (typeof header !== 'string') return null;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start;
  let end;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0 || size === 0) return 'unsatisfiable';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? Infinity : Number(m[2]);
    if (end < start) return null;
    if (start >= size) return 'unsatisfiable';
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

function isInsideAsar(file) {
  return /\.asar[\\/]/i.test(file);
}

function textResponse(status, text, extra) {
  return new Response(text, {
    status,
    headers: Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra)
  });
}

// roots: { renderer, samples, soundfonts } absolute directories (see paths.getRoots).
function createAppHandler({ roots, dev = false, fsApi = fs }) {
  return async function handleAppRequest(request) {
    try {
      const method = String(request.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') return textResponse(405, 'method not allowed', { Allow: 'GET, HEAD' });

      const hit = resolveAppUrl(request.url, roots);
      if (!hit) return textResponse(404, 'not found');
      let st;
      try { st = await fsApi.promises.stat(hit.file); } catch (e) { return textResponse(404, 'not found'); }
      if (!st.isFile()) return textResponse(404, 'not found');

      const size = st.size;
      const headers = {
        'Content-Type': mimeFor(hit.file),
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff'
      };
      if (dev) headers['Cache-Control'] = 'no-store';
      // Documents need the policy; scripts carry it too so that dedicated workers started from them are restricted as well.
      if (CSP_EXTS.has(path.extname(hit.file).toLowerCase())) headers['Content-Security-Policy'] = CSP;

      const range = parseRange(request.headers && request.headers.get('range'), size);
      if (range === 'unsatisfiable') {
        headers['Content-Range'] = 'bytes */' + size;
        return new Response(null, { status: 416, headers });
      }
      const start = range ? range.start : 0;
      const end = range ? range.end : size - 1;
      const length = size === 0 ? 0 : end - start + 1;
      headers['Content-Length'] = String(length);
      if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
      const status = range ? 206 : 200;

      if (method === 'HEAD') return new Response(null, { status, headers });
      if (length === 0) return new Response(new Uint8Array(0), { status, headers });
      if (isInsideAsar(hit.file)) {
        const buf = await fsApi.promises.readFile(hit.file);
        return new Response(range ? buf.subarray(start, end + 1) : buf, { status, headers });
      }
      const stream = fsApi.createReadStream(hit.file, { start, end, highWaterMark: 1 << 20 });
      return new Response(Readable.toWeb(stream), { status, headers });
    } catch (e) {
      return textResponse(500, 'internal error');
    }
  };
}

module.exports = { MIME, CSP, CSP_EXTS, mimeFor, parseRange, isInsideAsar, createAppHandler };
