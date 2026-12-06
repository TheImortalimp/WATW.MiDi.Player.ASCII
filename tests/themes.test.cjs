'use strict';
const test = require('node:test');
const assert = require('node:assert');
const h = require('./helpers.cjs');

const W = h.load('themes.js', 'settings.js');
const T = W.themes;

test('twelve uniquely named themes, paper is the default', () => {
  assert.strictEqual(T.list.length, 12);
  assert.strictEqual(new Set(T.ids).size, 12);
  assert.strictEqual(new Set(T.list.map((t) => t.name)).size, 12);
  assert.strictEqual(T.DEFAULT, 'paper');
  ['paper', 'ink', 'hc-dark', 'hc-light', 'violet', 'violet-inv', 'venom', 'venom-inv',
    'pure-violet', 'pure-violet-inv', 'pure-crimson', 'pure-crimson-inv'].forEach((id) => assert.ok(T.has(id), id));
  assert.strictEqual(T.get('nope').id, 'paper');
});

test('text, dim text and accent keep their contrast on every theme (7:1 for high contrast, 3.4:1 for the dim text of the vivid pairs)', () => {
  T.list.forEach((t) => {
    const min = t.min || 4.5, dimMin = t.dimMin || min;
    assert.ok(T.contrast(t.fg, t.bg) >= min, t.id + ' fg ' + T.contrast(t.fg, t.bg).toFixed(2));
    assert.ok(T.contrast(t.dim, t.bg) >= dimMin, t.id + ' dim ' + T.contrast(t.dim, t.bg).toFixed(2));
    assert.ok(T.contrast(t.acc, t.bg) >= min, t.id + ' acc ' + T.contrast(t.acc, t.bg).toFixed(2));
    // the inverse block (text on fg) is used for selections and must stay readable too
    assert.ok(T.contrast(t.bg, t.fg) >= min, t.id + ' inverse');
    // the dim text is a different shade from the text, or the dimming would be invisible
    assert.ok(T.contrast(t.dim, t.fg) >= 1.15, t.id + ' dim against fg ' + T.contrast(t.dim, t.fg).toFixed(2));
    // text on the tinted surfaces (selected rows, code) keeps 4:1
    ['--hover', '--zebra', '--code'].forEach((v) => assert.ok(T.contrast(t.fg, t.vars[v]) >= 4, t.id + ' ' + v));
  });
});

test('inverted themes are exact fg/bg swaps of their partner', () => {
  [['paper', 'ink'], ['violet', 'violet-inv'], ['venom', 'venom-inv'], ['pure-violet', 'pure-violet-inv'], ['pure-crimson', 'pure-crimson-inv']].forEach(([a, b]) => {
    assert.strictEqual(T.get(a).bg, T.get(b).fg, a);
    assert.strictEqual(T.get(a).fg, T.get(b).bg, a);
  });
});

test('the two muted theme families use the requested colours', () => {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const v = T.get('violet'), g = T.get('venom');
  const [vr, vg, vb] = rgb(v.fg), [br, bg, bb] = rgb(v.bg);
  assert.ok(vb > vg && vr > vg, 'violet text has more blue and red than green');
  assert.ok(bb > bg && bg > br, 'deep cyan-blue background: blue > green > red');
  const [rr, rg, rb] = rgb(g.fg), [gr, gg, gb] = rgb(g.bg);
  assert.ok(rr > rg * 1.5 && rr > rb * 1.5, 'venom text is red');
  assert.ok(gg > gr * 3 && gg > gb * 3, 'venom background is deep green');
});

// hue in degrees, saturation and value (all 0..1) of a #rrggbb colour
function hsv(h) {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mx = Math.max(...c), mn = Math.min(...c), d = mx - mn;
  let hue = 0;
  if (d) {
    hue = mx === c[0] ? ((c[1] - c[2]) / d) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { h: hue, s: mx ? d / mx : 0, v: mx };
}
const hueGap = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

test('the vivid pairs are pure colour-wheel violet, cyan, crimson and light green', () => {
  const violet = hsv(T.get('pure-violet').fg), cyan = hsv(T.get('pure-violet').bg);
  assert.ok(hueGap(violet.h, 270) <= 10 && violet.s >= 0.95 && violet.v >= 0.95, 'violet ' + JSON.stringify(violet));
  assert.ok(hueGap(cyan.h, 180) <= 2 && cyan.s >= 0.95 && cyan.v >= 0.95, 'cyan ' + JSON.stringify(cyan));
  const crimson = hsv(T.get('pure-crimson').fg), green = hsv(T.get('pure-crimson').bg);
  assert.ok(hueGap(crimson.h, 348) <= 8 && crimson.s >= 0.95 && crimson.v >= 0.7, 'crimson ' + JSON.stringify(crimson));
  assert.ok(hueGap(green.h, 120) <= 10 && green.s >= 0.5 && green.v >= 0.95, 'light green ' + JSON.stringify(green));
  // the inverted versions are the same four colours the other way round
  assert.strictEqual(T.get('pure-violet-inv').fg, T.get('pure-violet').bg);
  assert.strictEqual(T.get('pure-crimson-inv').bg, T.get('pure-crimson').fg);
});

test('the dim text of the vivid pairs is a shade of the text colour, not another colour', () => {
  ['pure-violet', 'pure-violet-inv', 'pure-crimson', 'pure-crimson-inv'].forEach((id) => {
    const t = T.get(id), f = hsv(t.fg), d = hsv(t.dim);
    assert.ok(hueGap(f.h, d.h) <= 6, id + ' dim hue ' + d.h.toFixed(0) + ' vs ' + f.h.toFixed(0));
    assert.ok(d.s >= 0.7, id + ' dim stays vivid ' + d.s.toFixed(2));
    assert.ok(T.contrast(t.dim, t.bg) < T.contrast(t.fg, t.bg), id + ' dim is fainter than the text');
  });
});

test('swatches are two-coloured gradients and cycling wraps both ways', () => {
  T.list.forEach((t) => {
    const s = T.swatch(t.id);
    assert.ok(s.includes(t.bg) && s.includes(t.fg), t.id);
  });
  assert.strictEqual(T.cycle('venom-inv', 1), 'pure-violet');
  assert.strictEqual(T.cycle('pure-crimson-inv', 1), 'paper');
  assert.strictEqual(T.cycle('paper', -1), 'pure-crimson-inv');
  // the four vivid swatches look unlike every other one (paper/ink and the two high-contrast themes share black and white)
  ['pure-violet', 'pure-violet-inv', 'pure-crimson', 'pure-crimson-inv'].forEach((id) => {
    T.list.filter((t) => t.id !== id).forEach((t) => assert.notStrictEqual(T.swatch(t.id), T.swatch(id), id + ' vs ' + t.id));
  });
});

test('apply sets the variables on any element-like root', () => {
  const vars = {}, attrs = {};
  const root = { setAttribute: (k, v) => { attrs[k] = v; }, style: { setProperty: (k, v) => { vars[k] = v; } } };
  T.apply('violet', root);
  assert.strictEqual(attrs['data-theme'], 'violet');
  assert.strictEqual(vars['--bg'], T.get('violet').bg);
  assert.strictEqual(root.style.colorScheme, 'dark');
  T.apply('paper', root);
  assert.strictEqual(root.style.colorScheme, 'light');
  // colour-scheme follows the background: light on cyan and light green, dark on violet and crimson
  [['pure-violet', 'light'], ['pure-violet-inv', 'dark'], ['pure-crimson', 'light'], ['pure-crimson-inv', 'dark']].forEach(([id, scheme]) => {
    T.apply(id, root);
    assert.strictEqual(root.style.colorScheme, scheme, id);
    assert.strictEqual(vars['--dim'], T.get(id).dim, id);
  });
});

// ---------------------------------------------------------------- settings
function memoryStorage() {
  const m = {};
  global.localStorage = { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } };
  return m;
}

test('settings: defaults, validation and clamping', () => {
  memoryStorage();
  const S = W.settings;
  const d = S.normalize(null);
  assert.strictEqual(d.theme, 'paper');
  assert.strictEqual(d.audio.volume, 0.8);
  const n = S.normalize({ theme: 'bogus', audio: { volume: 7, engine: 'x' }, midi: { kbdOct: 99, inputs: [{ id: 'a', name: 'Piano' }, { nope: 1 }, null] }, exp: { kbps: 123 } });
  assert.strictEqual(n.theme, 'paper');
  assert.strictEqual(n.audio.volume, 1);
  assert.strictEqual(n.audio.engine, 'auto');
  assert.strictEqual(n.midi.kbdOct, 8);
  assert.deepStrictEqual(n.midi.inputs, [{ id: 'a', name: 'Piano', mfr: '' }]);
  assert.strictEqual(n.exp.kbps, 192);
  assert.strictEqual(d.exp.level, 'album', 'the album level is what an export does unless it is asked not to');
  assert.strictEqual(n.exp.level, 'album');
  assert.strictEqual(S.normalize({ exp: { level: 'raw' } }).exp.level, 'raw');
  assert.strictEqual(S.normalize({ exp: { level: 'loud' } }).exp.level, 'album');
});

test('settings: saved on change, reinstated by load, wiped by reset', async () => {
  const mem = memoryStorage();
  const S = W.settings;
  await S.load();
  S.set('theme', 'violet-inv');
  S.set('midi.inputs', [{ id: 'dev-1', name: 'Keystation', mfr: 'M-Audio' }]);
  S.set('midi.out', { id: 'out-1', name: 'Synth', mfr: '' });
  S.patch({ audio: { volume: 0.3 } });
  S.flush();
  const saved = JSON.parse(mem['watw.settings.v1']);
  assert.strictEqual(saved.s.theme, 'violet-inv');
  assert.strictEqual(S.peekTheme(), 'violet-inv');

  // a "restart": fresh state in the same storage
  S.reset();
  S.set('theme', 'venom');
  S.flush();
  Object.keys(mem).forEach((k) => { mem[k] = JSON.stringify(Object.assign(JSON.parse(mem[k]), { s: saved.s, t: Date.now() + 5000 })); });
  const back = await S.load();
  assert.strictEqual(back.theme, 'violet-inv');
  assert.strictEqual(back.audio.volume, 0.3);
  assert.deepStrictEqual(back.midi.inputs, [{ id: 'dev-1', name: 'Keystation', mfr: 'M-Audio' }]);
  assert.strictEqual(back.midi.out.name, 'Synth');

  S.reset();
  assert.strictEqual(S.get('theme'), 'paper');
  assert.deepStrictEqual(S.get('midi.inputs'), []);
  assert.strictEqual(S.get('midi.out'), null);
  assert.strictEqual(S.peekTheme(), 'paper');
});

test('settings: every theme id, the vivid pairs included, is accepted and remembered', async () => {
  memoryStorage();
  const S = W.settings;
  await S.load();
  T.ids.forEach((id) => {
    assert.strictEqual(S.normalize({ theme: id }).theme, id, id);
    S.set('theme', id);
    S.flush();
    assert.strictEqual(S.peekTheme(), id, id);
  });
  S.reset();
});

test('settings: listeners hear about changes; the newest stored copy wins over the shell copy', async () => {
  memoryStorage();
  const S = W.settings;
  const heard = [];
  const off = S.on((k, v, why) => heard.push([k, why]));
  S.set('play.loop', true);
  assert.ok(heard.some((x) => x[0] === 'play' && x[1] === 'set'));
  off();
  S.set('play.loop', false);
  assert.strictEqual(heard.length, 1);

  localStorage.setItem('watw.settings.v1', JSON.stringify({ t: 100, s: { theme: 'ink' } }));
  global.window.watw = { isElectron: true, getSettings: () => Promise.resolve({ t: 200, s: { theme: 'hc-dark' } }), setSettings: () => Promise.resolve(true) };
  assert.strictEqual((await S.load()).theme, 'hc-dark');
  global.window.watw = { getSettings: () => Promise.resolve({ t: 50, s: { theme: 'venom' } }) };
  assert.strictEqual((await S.load()).theme, 'ink');
  delete global.window.watw;
});
