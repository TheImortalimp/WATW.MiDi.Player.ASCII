/* Persistent settings: one validated object (theme, audio, MIDI devices, playback, export) saved on every change and reinstated on start.
   Storage: the Electron shell (window.watw.getSettings / setSettings) and a localStorage mirror; the newest copy wins.
   Other windows of the app (detached panels) are kept in sync through a BroadcastChannel.
   W.settings.get / set / patch / reset / on / load / flush */
(function (W) {
  'use strict';
  const KEY = 'watw.settings.v1';
  const CHANNEL = 'watw-settings';
  const ENGINES = ['auto', 'watw', 'sf'];
  const QUALITY = ['full', 'light'];
  const FORMATS = ['mp3', 'mid'];
  const KBPS = [96, 128, 160, 192, 256, 320];
  const LEVELS = ['album', 'raw'];

  const isBool = function (v, d) { return typeof v === 'boolean' ? v : d; };
  const num = function (v, d, lo, hi) { v = typeof v === 'number' && isFinite(v) ? v : d; return v < lo ? lo : (v > hi ? hi : v); };
  const int = function (v, d, lo, hi) { return Math.round(num(v, d, lo, hi)); };
  const one = function (v, list, d) { return list.indexOf(v) >= 0 ? v : d; };
  const str = function (v, d, max) { return typeof v === 'string' ? v.slice(0, max || 200) : d; };

  function device(v) {
    if (!v || typeof v !== 'object' || typeof v.id !== 'string') return null;
    return { id: v.id.slice(0, 200), name: str(v.name, '', 120), mfr: str(v.mfr, '', 120) };
  }

  function defaults() {
    const electron = typeof window !== 'undefined' && !!(window.watw && window.watw.isElectron);
    return {
      theme: W.themes ? W.themes.DEFAULT : 'paper',
      audio: { engine: 'auto', volume: 0.8, quality: 'full', reverb: true, sink: '' },
      play: { loop: false, metronome: false },
      midi: { enabled: electron, inAll: true, inputs: [], out: null, chMask: 65535, kbd: false, kbdOct: 4, kbdCh: 0, quant: true },
      view: { hidden: [] },
      exp: { format: 'mp3', kbps: 192, tail: 2, level: 'album' }
    };
  }

  // Merges whatever was stored over the defaults, keeping only known keys of the right type and range.
  function normalize(raw) {
    const d = defaults();
    const r = raw && typeof raw === 'object' ? raw : {};
    const a = r.audio || {}, p = r.play || {}, m = r.midi || {}, v = r.view || {}, e = r.exp || {};
    const inputs = Array.isArray(m.inputs) ? m.inputs.map(device).filter(Boolean).slice(0, 16) : d.midi.inputs;
    return {
      theme: W.themes && W.themes.has(r.theme) ? r.theme : d.theme,
      audio: { engine: one(a.engine, ENGINES, d.audio.engine), volume: num(a.volume, d.audio.volume, 0, 1), quality: one(a.quality, QUALITY, d.audio.quality),
        reverb: isBool(a.reverb, d.audio.reverb), sink: str(a.sink, '') },
      play: { loop: isBool(p.loop, d.play.loop), metronome: isBool(p.metronome, d.play.metronome) },
      midi: { enabled: isBool(m.enabled, d.midi.enabled), inAll: isBool(m.inAll, d.midi.inAll), inputs: inputs, out: device(m.out),
        chMask: int(m.chMask, d.midi.chMask, 0, 65535), kbd: isBool(m.kbd, d.midi.kbd),
        kbdOct: int(m.kbdOct, d.midi.kbdOct, 0, 8), kbdCh: int(m.kbdCh, d.midi.kbdCh, 0, 15), quant: isBool(m.quant, d.midi.quant) },
      view: { hidden: Array.isArray(v.hidden) ? v.hidden.filter(function (x) { return typeof x === 'string' && x.length <= 24; }).slice(0, 64) : [] },
      exp: { format: one(e.format, FORMATS, d.exp.format), kbps: one(e.kbps, KBPS, d.exp.kbps), tail: num(e.tail, d.exp.tail, 0, 10),
        level: one(e.level, LEVELS, d.exp.level) }
    };
  }

  // ---------------------------------------------------------------- storage
  const store = W.store = {
    // resolves with the newest saved envelope {t, s} or null
    load: function () {
      let local = null;
      try { local = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* storage may be blocked */ }
      const shell = typeof window !== 'undefined' && window.watw && window.watw.getSettings;
      const pick = function (remote) {
        const ok = function (x) { return x && typeof x === 'object' && (x.s || x.theme); };
        const a = ok(local) ? local : null, b = ok(remote) ? remote : null;
        if (a && b) return (b.t || 0) >= (a.t || 0) ? b : a;
        return b || a || null;
      };
      if (!shell) return Promise.resolve(pick(null));
      return Promise.resolve().then(function () { return window.watw.getSettings(); }).then(pick, function () { return pick(null); });
    },
    save: function (env) {
      try { localStorage.setItem(KEY, JSON.stringify(env)); } catch (e) { /* storage may be blocked */ }
      if (typeof window !== 'undefined' && window.watw && window.watw.setSettings) {
        try { Promise.resolve(window.watw.setSettings(env)).catch(function () {}); } catch (e) { /* shell not ready */ }
      }
    },
    clear: function () { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
  };

  // ---------------------------------------------------------------- state
  let data = normalize(null), stamp = 0, timer = null, bc = null;
  const listeners = [];

  function notify(path, value, reason) {
    listeners.slice().forEach(function (fn) { try { fn(path, value, reason); } catch (e) { /* a broken listener must not stop the others */ } });
  }
  const copy = function (x) { return x === undefined ? x : JSON.parse(JSON.stringify(x)); };

  function commit(next, reason) {
    const prev = data;
    data = next;
    if (reason === 'set' || reason === 'patch') {
      Object.keys(next).forEach(function (k) { if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) notify(k, copy(next[k]), reason); });
    } else notify('*', copy(next), reason);
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    stamp = Math.max(Date.now(), stamp + 1);
    const env = { t: stamp, s: data };
    store.save(env);
    if (bc) { try { bc.postMessage(env); } catch (e) { /* channel closed */ } }
  }
  function schedule() { if (!timer) timer = setTimeout(flush, 120); }

  function open() {
    if (bc || typeof BroadcastChannel === 'undefined') return;
    bc = new BroadcastChannel(CHANNEL);
    if (bc.unref) bc.unref(); // Node only: an open channel must not keep a test process alive
    bc.onmessage = function (e) {
      const env = e.data;
      if (!env || typeof env !== 'object' || !(env.t > stamp)) return;
      stamp = env.t;
      commit(normalize(env.s), 'sync');
    };
  }

  const API = W.settings = {
    defaults: defaults,
    normalize: normalize,
    get: function (path) {
      let x = data;
      const parts = path ? path.split('.') : [];
      for (let i = 0; i < parts.length && x !== undefined && x !== null; i++) x = x[parts[i]];
      return copy(x);
    },
    // set('audio.volume', 0.5); returns the stored (validated) value
    set: function (path, value) {
      const next = copy(data), parts = path.split('.');
      let o = next;
      for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
      o[parts[parts.length - 1]] = value;
      commit(normalize(next), 'set');
      schedule();
      return API.get(path);
    },
    // patch({audio: {volume: 0.5}, theme: 'ink'}): deep merge of plain objects
    patch: function (obj) {
      const merge = function (dst, src) {
        Object.keys(src).forEach(function (k) {
          if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k]) && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) merge(dst[k], src[k]);
          else dst[k] = src[k];
        });
        return dst;
      };
      commit(normalize(merge(copy(data), obj)), 'patch');
      schedule();
    },
    reset: function () { commit(normalize(null), 'reset'); flush(); },
    on: function (fn) { listeners.push(fn); return function () { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
    flush: flush,
    data: function () { return copy(data); },
    // reads the saved settings; call once at start
    load: function () {
      open();
      return store.load().then(function (env) {
        stamp = env && env.t ? env.t : 0;
        commit(normalize(env ? (env.s || env) : null), 'load');
        return API.data();
      });
    },
    // the synchronous part of loading, for the boot script that sets the theme before first paint
    peekTheme: function () {
      try {
        const env = JSON.parse(localStorage.getItem(KEY));
        const t = env && (env.s ? env.s.theme : env.theme);
        return W.themes && W.themes.has(t) ? t : (W.themes ? W.themes.DEFAULT : 'paper');
      } catch (e) { return W.themes ? W.themes.DEFAULT : 'paper'; }
    }
  };
})(window.W = window.W || {});
