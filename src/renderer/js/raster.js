/* Character-cell raster. Every panel draws into one of these and the result becomes the innerHTML of a <pre>.
   Styles: 0 normal, 1 inverse (background colour on text colour), 2 dim text, 3 dim block (background colour on dim),
   4 accent colour. The colours come from the active theme (css variables), never from this file. */
(function (W) {
  'use strict';
  const ESC = { 38: '&amp;', 60: '&lt;', 62: '&gt;' };
  const TAG = ['', 'i', 'u', 'b', 'em'];
  const DENS = ' .:-=+*#%@';

  function Raster(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.ch = new Uint16Array(cols * rows);
    this.st = new Uint8Array(cols * rows);
    this.clear();
  }
  const P = Raster.prototype;

  P.clear = function () { this.ch.fill(32); this.st.fill(0); return this; };

  P.put = function (x, y, c, s) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    this.ch[i] = typeof c === 'number' ? c : c.charCodeAt(0);
    this.st[i] = s || 0;
  };

  P.get = function (x, y) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return 32;
    return this.ch[y * this.cols + x];
  };

  P.text = function (x, y, str, s, maxw) {
    str = String(str);
    const n = maxw === undefined ? str.length : Math.min(str.length, maxw);
    for (let k = 0; k < n; k++) this.put(x + k, y, str.charCodeAt(k), s);
    return x + n;
  };

  P.textc = function (x, y, w, str, s) {
    str = String(str).slice(0, w);
    this.text(x + Math.floor((w - str.length) / 2), y, str, s);
  };

  P.textr = function (x, y, w, str, s) {
    str = String(str).slice(0, w);
    this.text(x + w - str.length, y, str, s);
  };

  P.rect = function (x, y, w, h, c, s) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, c, s);
  };

  P.restyle = function (x, y, w, h, s) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const xx = x + i, yy = y + j;
        if (xx >= 0 && yy >= 0 && xx < this.cols && yy < this.rows) this.st[yy * this.cols + xx] = s;
      }
    }
  };

  P.hline = function (x, y, w, c, s) { for (let i = 0; i < w; i++) this.put(x + i, y, c, s); };
  P.vline = function (x, y, h, c, s) { for (let j = 0; j < h; j++) this.put(x, y + j, c, s); };

  // copies another raster (or a part of it) onto this one; style-0 spaces are copied too, so it overwrites what is underneath
  P.blit = function (src, x, y) {
    for (let j = 0; j < src.rows; j++) {
      for (let i = 0; i < src.cols; i++) this.put(x + i, y + j, src.ch[j * src.cols + i], src.st[j * src.cols + i]);
    }
  };

  // the text of one row, for tests and screen readers
  P.rowText = function (y) {
    let s = '';
    for (let x = 0; x < this.cols; x++) s += String.fromCharCode(this.ch[y * this.cols + x]);
    return s;
  };
  P.plain = function () {
    const out = [];
    for (let y = 0; y < this.rows; y++) out.push(this.rowText(y).replace(/ +$/, ''));
    return out.join('\n');
  };

  P.box = function (x, y, w, h, title) {
    this.hline(x + 1, y, w - 2, '-');
    this.hline(x + 1, y + h - 1, w - 2, '-');
    this.vline(x, y + 1, h - 2, '|');
    this.vline(x + w - 1, y + 1, h - 2, '|');
    this.put(x, y, '+'); this.put(x + w - 1, y, '+');
    this.put(x, y + h - 1, '+'); this.put(x + w - 1, y + h - 1, '+');
    if (title) this.text(x + 2, y, ' ' + title + ' ');
  };

  // vertical bar, bottom-anchored, with a fractional top cell drawn from ramp
  P.vbar = function (x, y, h, frac, c, s, ramp) {
    const tot = Math.max(0, Math.min(1, frac)) * h;
    const full = Math.floor(tot);
    for (let k = 0; k < full; k++) this.put(x, y + h - 1 - k, c, s);
    const part = tot - full;
    if (ramp && full < h && part > 0.1) {
      this.put(x, y + h - 1 - full, ramp.charAt(Math.min(ramp.length - 1, Math.floor(part * ramp.length))), s);
    }
  };

  P.hbar = function (x, y, w, frac, c, empty, s) {
    const f = Math.round(Math.max(0, Math.min(1, frac)) * w);
    for (let i = 0; i < w; i++) this.put(x + i, y, i < f ? c : empty, s);
  };

  // full: keep the trailing spaces of each row (a dialog needs the exact width)
  P.html = function (full) {
    const out = [];
    const cols = this.cols, ch = this.ch, st = this.st;
    for (let y = 0; y < this.rows; y++) {
      const base = y * cols;
      let line = '';
      let x = 0;
      while (x < cols) {
        const s = st[base + x];
        let e = x + 1;
        while (e < cols && st[base + e] === s) e++;
        let seg = '';
        for (let k = x; k < e; k++) { const c = ch[base + k]; seg += ESC[c] || String.fromCharCode(c); }
        if (!full && s === 0 && e === cols) seg = seg.replace(/ +$/, '');
        line += s ? '<' + TAG[s] + '>' + seg + '</' + TAG[s] + '>' : seg;
        x = e;
      }
      out.push(line);
    }
    return out.join('\n');
  };

  function dens(v) {
    v = v < 0 ? 0 : (v > 1 ? 1 : v);
    return DENS.charAt(Math.min(DENS.length - 1, Math.floor(v * DENS.length)));
  }

  W.Raster = Raster;
  W.dens = dens;
  W.DENS = DENS;
})(window.W = window.W || {});
