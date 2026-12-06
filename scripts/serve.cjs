'use strict';
/* Static dev server for testing the renderer in a browser: node scripts/serve.cjs [port]
   Serves src/renderer at /, samples/ at /samples/ and soundfonts/ at /soundfonts/ (the same layout the app:// protocol uses).
   Listens on 127.0.0.1 only. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const MOUNTS = [
  ['/samples/', path.join(root, 'samples')],
  ['/soundfonts/', path.join(root, 'soundfonts')],
  ['/', path.join(root, 'src', 'renderer')]
];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mid': 'audio/midi', '.midi': 'audio/midi',
  '.kar': 'audio/midi', '.rmi': 'audio/midi', '.sf2': 'application/octet-stream', '.sf3': 'application/octet-stream',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm'
};

function resolve(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); } catch (e) { return null; }
  if (p.indexOf('\0') >= 0) return null;
  for (const [prefix, dir] of MOUNTS) {
    if (!p.startsWith(prefix)) continue;
    const rel = p.slice(prefix.length) || 'index.html';
    const full = path.resolve(dir, rel);
    if (full !== dir && !full.startsWith(dir + path.sep)) return null;
    return full;
  }
  return null;
}

function create() {
  return http.createServer(function (req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    const file = resolve(req.url || '/');
    if (!file) { res.writeHead(404); res.end('not found'); return; }
    fs.stat(file, function (err, st) {
      if (err || !st.isFile()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    });
  });
}

module.exports = { create, resolve, MIME };

if (require.main === module) {
  const port = parseInt(process.argv[2] || process.env.PORT || '5173', 10);
  create().listen(port, '127.0.0.1', function () { console.log('WATW dev server: http://127.0.0.1:' + port + '/'); });
}
