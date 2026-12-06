'use strict';
// Draws the application icon and writes it as build/icon.ico (16..256 px), build/icon.png (512 px) and src/renderer/icon.png (256 px).
// A violet "W" over a row of equalizer bars inside a thin frame, on the deep cyan-blue of the violet theme: the look of the ASCII panels.
// The pixel grid is 32 x 32 and everything is centred on it.
// No dependencies; run with `npm run icons`.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');
const GRID = 32;
const PALETTE = { bg: [5, 41, 58], violet: [201, 163, 255], cyan: [140, 236, 255] };

// The design as a GRID x GRID matrix of palette names (null = transparent).
function design() {
  const g = Array.from({ length: GRID }, () => new Array(GRID).fill(null));
  const R = 5;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const dx = Math.max(R - x - 0.5, 0, x + 0.5 - (GRID - R));
      const dy = Math.max(R - y - 0.5, 0, y + 0.5 - (GRID - R));
      if (dx * dx + dy * dy <= R * R) g[y][x] = 'bg';
    }
  }
  const put = (x, y, name) => { if (g[y] && g[y][x]) g[y][x] = name; };

  for (let i = 2; i <= GRID - 3; i++) {
    put(i, 2, 'violet');
    put(i, GRID - 3, 'violet');
    put(2, i, 'violet');
    put(GRID - 3, i, 'violet');
  }

  // the W is drawn as its left half and mirrored, so that it is centred exactly on the grid
  const half = [];
  const stroke = (x0, y0, x1, y1, thick) => {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      const x = Math.round(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
      for (let k = 0; k < thick; k++) half.push([x + k, y]);
    }
  };
  stroke(5, 5, 10, 18, 3);
  stroke(10, 18, 15, 9, 3);
  half.forEach(([x, y]) => {
    put(x, y, 'violet');
    put(GRID - 1 - x, y, 'violet');
  });

  [3, 5, 2, 6, 4, 3].forEach((h, i) => {
    for (let y = GRID - 6; y > GRID - 6 - h; y--) {
      put(5 + i * 4, y, 'cyan');
      put(6 + i * 4, y, 'cyan');
    }
  });
  return g;
}

// size x size RGBA: each pixel averages a 4 x 4 sample of the design (alpha-weighted), so small sizes stay smooth and large ones crisp.
function render(grid, size) {
  const out = Buffer.alloc(size * size * 4);
  const N = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const cx = Math.min(GRID - 1, Math.floor(((px + (sx + 0.5) / N) / size) * GRID));
          const cy = Math.min(GRID - 1, Math.floor(((py + (sy + 0.5) / N) / size) * GRID));
          const name = grid[cy][cx];
          if (!name) continue;
          const c = PALETTE[name];
          r += c[0];
          g += c[1];
          b += c[2];
          a += 1;
        }
      }
      const o = (py * size + px) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round((a / (N * N)) * 255);
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function png(rgba, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// An .ico whose images are all PNG-compressed (supported since Windows Vista; 256 is stored as 0).
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((im, i) => {
    const e = 6 + i * 16;
    head[e] = im.size >= 256 ? 0 : im.size;
    head[e + 1] = im.size >= 256 ? 0 : im.size;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(im.data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += im.data.length;
  });
  return Buffer.concat([head, ...images.map((im) => im.data)]);
}

function write(rel, data) {
  const file = path.join(ROOT, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log('wrote ' + rel + ' (' + data.length + ' bytes)');
}

function main() {
  const grid = design();
  const pngAt = (size) => png(render(grid, size), size);
  write('build/icon.ico', ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: pngAt(size) }))));
  write('build/icon.png', pngAt(512));
  write('src/renderer/icon.png', pngAt(256));
}

if (require.main === module) main();

module.exports = { design, render, png, ico };
