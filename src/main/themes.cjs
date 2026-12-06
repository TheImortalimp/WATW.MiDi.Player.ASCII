'use strict';
// A window is painted in the colour of the saved theme before its page has loaded, so it never flashes white.
// The table repeats `bg` of every theme in src/renderer/js/themes.js (tests/shell.test.cjs compares the two).

const DEFAULT_THEME = 'paper';

const BACKGROUNDS = Object.freeze({
  paper: '#ffffff',
  ink: '#000000',
  'hc-dark': '#000000',
  'hc-light': '#ffffff',
  violet: '#05293a',
  'violet-inv': '#c9a3ff',
  venom: '#07300f',
  'venom-inv': '#ff7070',
  'pure-violet': '#00ffff',
  'pure-violet-inv': '#7f00ff',
  'pure-crimson': '#66ff66',
  'pure-crimson-inv': '#c80028'
});

function backgroundFor(themeId) {
  return Object.prototype.hasOwnProperty.call(BACKGROUNDS, themeId) ? BACKGROUNDS[themeId] : BACKGROUNDS[DEFAULT_THEME];
}

// The theme id inside what the page saved through window.watw.setSettings: { s: { theme } } or a bare { theme }.
function themeOf(saved) {
  if (!saved || typeof saved !== 'object') return DEFAULT_THEME;
  const s = saved.s && typeof saved.s === 'object' ? saved.s : saved;
  return typeof s.theme === 'string' ? s.theme : DEFAULT_THEME;
}

function savedBackground(saved) {
  return backgroundFor(themeOf(saved));
}

module.exports = { DEFAULT_THEME, BACKGROUNDS, backgroundFor, themeOf, savedBackground };
