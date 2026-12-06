/* Colour themes. A theme is a background, a foreground and an accent colour; every other colour is derived from those three
   (the dim text of the vivid pairs is set by hand), and tests/themes.test.cjs checks every contrast. The same table drives the
   page, the dialogs, the detached windows and the text-less two-colour swatch buttons. Inverted themes are exact fg/bg swaps
   of their partner. */
(function (W) {
  'use strict';
  const T = W.themes = {};

  function rgb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.slice(i, i + 2), 16); }); }
  function hex(c) {
    return '#' + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }
  function lin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function lum(h) { const c = rgb(h); return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]); }
  function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function mix(a, b, t) { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map(function (i) { return x[i] + (y[i] - x[i]) * t; })); }
  // the most faded colour between fg and bg that still reaches `min` against bg
  function soft(fg, bg, min) {
    for (let t = 0.62; t > 0; t -= 0.01) { const c = mix(fg, bg, t); if (contrast(c, bg) >= min) return c; }
    return fg;
  }
  // a faint tint of bg towards fg for surfaces behind text (selected rows, code): as strong as `f`, but the text on it keeps 4:1
  function tint(bg, fg, f) {
    for (; f > 0; f -= 0.005) { const c = mix(bg, fg, f); if (contrast(fg, c) >= 4) return c; }
    return bg;
  }

  // bg / fg / acc: background, text, emphasis. mono: the accent is the text colour (underlined). min: contrast of every colour
  // (7 for high contrast). dim: the dim-text colour when it must keep the hue of the text instead of fading towards the
  // background; dimMin: the contrast it reaches. Two vivid colours only have about 5:1 between them, so there the dim text is
  // a lighter or deeper shade of the same hue at about 3.5:1 (4.5:1 would be the same shade as the text).
  const BASE = [
    { id: 'paper', name: 'Paper', hint: 'black on white', bg: '#ffffff', fg: '#000000', acc: '#000000', dark: false, mono: true },
    { id: 'ink', name: 'Ink', hint: 'white on black (inverted)', bg: '#000000', fg: '#ffffff', acc: '#ffffff', dark: true, mono: true },
    { id: 'hc-dark', name: 'High contrast', hint: 'white and yellow on black', bg: '#000000', fg: '#ffffff', acc: '#ffff00', dark: true, min: 7 },
    { id: 'hc-light', name: 'High contrast light', hint: 'black and blue on white', bg: '#ffffff', fg: '#000000', acc: '#0000cc', dark: false, min: 7 },
    { id: 'violet', name: 'Violet', hint: 'violet on deep cyan-blue', bg: '#05293a', fg: '#c9a3ff', acc: '#8cecff', dark: true },
    { id: 'violet-inv', name: 'Violet inverted', hint: 'deep cyan-blue on violet', bg: '#c9a3ff', fg: '#05293a', acc: '#4a1d8f', dark: false },
    { id: 'venom', name: 'Venom', hint: 'red on poison deep green', bg: '#07300f', fg: '#ff7070', acc: '#a6ff66', dark: true },
    { id: 'venom-inv', name: 'Venom inverted', hint: 'deep green on red', bg: '#ff7070', fg: '#07300f', acc: '#5b0a0a', dark: false },
    // vivid colour-wheel pairs; each one's accent is the other pair's colour. The crimson is a deep #c80028 because the
    // brightest crimson (#ff0033) is only 3:1 on the light green.
    { id: 'pure-violet', name: 'Pure violet', hint: 'vivid violet on vivid cyan', bg: '#00ffff', fg: '#7f00ff', acc: '#c80028', dim: '#a144ff', dimMin: 3.4, dark: false },
    { id: 'pure-violet-inv', name: 'Pure violet inverted', hint: 'vivid cyan on vivid violet', bg: '#7f00ff', fg: '#00ffff', acc: '#66ff66', dim: '#00d7d7', dimMin: 3.4, dark: true },
    { id: 'pure-crimson', name: 'Pure crimson', hint: 'vivid crimson on vivid light green', bg: '#66ff66', fg: '#c80028', acc: '#7f00ff', dim: '#ec002f', dimMin: 3.4, dark: false },
    { id: 'pure-crimson-inv', name: 'Pure crimson inverted', hint: 'vivid light green on vivid crimson', bg: '#c80028', fg: '#66ff66', acc: '#00ffff', dim: '#00e400', dimMin: 3.4, dark: true }
  ];

  T.DEFAULT = 'paper';
  T.list = BASE.map(function (b) {
    const dim = b.dim || soft(b.fg, b.bg, b.min || 4.5);
    return Object.assign({}, b, {
      dim: dim,
      vars: {
        '--bg': b.bg, '--fg': b.fg, '--dim': dim, '--acc': b.acc,
        '--hover': tint(b.bg, b.fg, 0.13), '--zebra': tint(b.bg, b.fg, 0.06), '--code': tint(b.bg, b.fg, 0.1),
        '--deco': b.mono ? 'underline' : 'none'
      }
    });
  });
  T.byId = {};
  T.list.forEach(function (t) { T.byId[t.id] = t; });
  T.ids = T.list.map(function (t) { return t.id; });
  T.has = function (id) { return Object.prototype.hasOwnProperty.call(T.byId, id); };
  T.get = function (id) { return T.has(id) ? T.byId[id] : T.byId[T.DEFAULT]; };
  T.contrast = contrast;
  T.mix = mix;

  // next / previous theme in the list (dir = 1 or -1)
  T.cycle = function (id, dir) {
    const i = T.ids.indexOf(T.get(id).id), n = T.ids.length;
    return T.ids[(((i + (dir || 1)) % n) + n) % n];
  };

  // CSS background of a swatch: the theme's background colour and its text colour side by side, no text
  T.swatch = function (id) {
    const t = T.get(id);
    return 'linear-gradient(135deg, ' + t.bg + ' 0%, ' + t.bg + ' 50%, ' + t.fg + ' 50%, ' + t.fg + ' 100%)';
  };

  // Sets the CSS variables on <html> (or any element with setAttribute / style.setProperty). Safe to call repeatedly.
  T.apply = function (id, root) {
    const t = T.get(id);
    if (!root && typeof document !== 'undefined') root = document.documentElement;
    if (!root) return t;
    root.setAttribute('data-theme', t.id);
    Object.keys(t.vars).forEach(function (k) { root.style.setProperty(k, t.vars[k]); });
    root.style.colorScheme = t.dark ? 'dark' : 'light';
    if (typeof document !== 'undefined' && root === document.documentElement) {
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', t.bg);
    }
    return t;
  };
})(window.W = window.W || {});
