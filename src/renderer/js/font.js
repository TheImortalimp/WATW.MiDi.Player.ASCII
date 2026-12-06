/* ASCII banner font (3x5 pixels per glyph) and the banner panel: the MIDI file name drawn as big block letters.
   The title is fitted automatically: big (2 columns per pixel) -> two big lines -> medium (1 column per pixel) -> two medium lines
   -> plain text with a middle ellipsis. Every file name therefore fits, however long or unusual it is.
   W.font.glyph / W.font.width / W.font.draw, W.banner.titleOf / layout / draw, W.spaced */
(function (W) {
  'use strict';

  const G = {
    A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111', F: '111100110100100',
    G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111',
    M: '101111111101101', N: '111101101101101', O: '111101101101111', P: '110101110100100', Q: '010101101111011', R: '110101110101101',
    S: '011100010001110', T: '111010010010010', U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101',
    Y: '101101010010010', Z: '111001010100111',
    0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110', 4: '101101111001001',
    5: '111100110001110', 6: '011100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001110',
    ' ': '000000000000000', '-': '000000111000000', '_': '000000000000111', '.': '000000000000010', ',': '000000000010100',
    '!': '010010010000010', '?': '110001010000010', "'": '010010000000000', ':': '000010000010000', ';': '000010000010100',
    '(': '001010010010001', ')': '100010010010100', '&': '010101010101011', '+': '000010111010000', '#': '101111101111101',
    '/': '001001010100100', '@': '010101111100011', '=': '000111000111000', '*': '000101010101000', '~': '000011110000000',
    '[': '011010010010011', ']': '110010010010110', '%': '101001010100101', '<': '001010100010001', '>': '100010001010100'
  };

  const font = W.font = {
    glyph: function (c) {
      const g = G[c];
      return g === undefined ? G['?'] : g;
    },
    // width in columns of a string drawn at scale (columns per pixel); one blank pixel column between glyphs
    width: function (s, scale) { return s.length ? s.length * 4 * scale - scale : 0; },
    // draws str with its top-left corner at x,y; returns the x after the last glyph
    draw: function (r, x, y, s, scale, ch, st) {
      for (let i = 0; i < s.length; i++) {
        const g = font.glyph(s.charAt(i));
        for (let j = 0; j < 5; j++) {
          for (let k = 0; k < 3; k++) {
            if (g.charAt(j * 3 + k) !== '1') continue;
            for (let q = 0; q < scale; q++) r.put(x + k * scale + q, y + j, ch || '#', st || 0);
          }
        }
        x += 4 * scale;
      }
      return x - scale;
    }
  };

  // 'A B C' letter-spaced text
  W.spaced = function (s) { return String(s).toUpperCase().split('').join(' ').replace(/ {2,}/g, '   '); };

  // file name (or path) -> the words shown in the banner
  function titleOf(name) {
    let s = String(name || '');
    s = s.replace(/^.*[\\/]/, '').replace(/\.(mid|midi|kar|rmi)$/i, '');
    if (s.indexOf(' ') < 0) s = s.replace(/_+/g, ' ');
    s = s.normalize ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : s;
    return s.replace(/\s+/g, ' ').trim();
  }

  function splitLines(s, cap) {
    let best = null;
    for (let i = 1; i < s.length - 1; i++) {
      const c = s.charAt(i);
      let a, b;
      if (c === ' ') { a = s.slice(0, i); b = s.slice(i + 1); }
      else if (c === '-' || c === '_') { a = s.slice(0, i + 1); b = s.slice(i + 1); }
      else continue;
      if (!a.length || !b.length || a.length > cap || b.length > cap) continue;
      const d = Math.abs(a.length - b.length);
      if (!best || d < best.d) best = { d: d, lines: [a, b] };
    }
    return best ? best.lines : null;
  }

  function ellipsis(s, n) {
    if (s.length <= n) return s;
    const keep = n - 3, a = Math.ceil(keep / 2), b = Math.floor(keep / 2);
    return s.slice(0, a) + '...' + s.slice(s.length - b);
  }

  function layout(title, cols) {
    const t = titleOf(title) || 'UNTITLED';
    const up = t.toUpperCase();
    const capBig = Math.floor((cols + 2) / 8), capMed = Math.floor((cols + 1) / 4);
    if (up.length <= capBig) return { mode: 'big', scale: 2, lines: [up], title: t };
    let two = splitLines(up, capBig);
    if (two) return { mode: 'big', scale: 2, lines: two, title: t };
    if (up.length <= capMed) return { mode: 'med', scale: 1, lines: [up], title: t };
    two = splitLines(up, capMed);
    if (two) return { mode: 'med', scale: 1, lines: two, title: t };
    return { mode: 'plain', scale: 0, lines: [ellipsis(t, cols - 6)], title: t };
  }

  // The banner is always 17 rows tall, so the page below it never moves when another file is loaded.
  //   o.title  file name or project title      o.sub  one info line      o.tag  second small line
  function draw(o, cols) {
    cols = cols || 106;
    const r = new W.Raster(cols, 17);
    const L = layout(o.title, cols);
    r.hline(0, 0, cols, '=');
    r.hline(0, 16, cols, '=');
    const mid = function (y, s) { font.draw(r, Math.floor((cols - font.width(s, L.scale)) / 2), y, s, L.scale); };
    if (L.mode === 'plain') r.textc(0, 6, cols, L.lines[0], 1);
    else if (L.lines.length === 1) mid(L.mode === 'big' ? 4 : 5, L.lines[0]);
    else { mid(1, L.lines[0]); mid(7, L.lines[1]); }
    if (o.sub) r.textc(0, 13, cols, o.sub);
    if (o.tag) r.textc(0, 14, cols, o.tag, 2);
    return r;
  }

  W.banner = { titleOf: titleOf, layout: layout, draw: draw };
})(window.W = window.W || {});
