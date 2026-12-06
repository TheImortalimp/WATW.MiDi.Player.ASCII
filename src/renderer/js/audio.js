/* Real sound for the player: a Web Audio graph (engines -> analysers -> volume -> limiter), the engines themselves (audio worklets that all speak
   one message protocol: the SoundFont player and the WATW synth), a look-ahead scheduler driven by a worker timer, and an optional Web MIDI output.
   It has the same interface as W.silent (silent.js), so the state can use either one. What needs no audio hardware lives in audio-core.js. */
(function (W) {
  'use strict';
  const core = W.audioCore;
  const LOOK = 0.18;        // seconds of events handed to the engines ahead of the clock
  const LATE = 0.35;        // further behind than this (a stalled page) and the schedule jumps to the clock instead of bursting
  const START = 0.06;       // seconds between PLAY and the first sound
  const DEBOUNCE = 0.03;    // scrubbing: the engines restart only when the seeks have stopped for this long
  const NBIN = 2048, NW = 2048;
  const DEFS = core.ENGINES;
  const noop = function () {};
  const rack = [];
  for (let c = 0; c < 16; c++) rack.push({ engine: 'auto', prog: -1, bank: 0, lsb: 0 });
  const held = new Map();   // sounding (or scheduled) notes: channel * 128 + key -> {lay, eng, when}

  // ---------------------------------------------------------------- an engine = one worklet node speaking the shared protocol
  function Engine(def) {
    this.def = def; this.id = def.id; this.label = def.label;
    this.state = 'idle'; this.error = ''; this.node = null; this.gain = null; this.p = null;
    this.voices = 0; this.peak = [0, 0]; this.presets = null; this.font = ''; this.nPresets = 0; this.waiters = [];
  }
  Engine.prototype.post = function (msg, xfer) {
    if (this.node) this.node.port.postMessage(msg, xfer || []);
  };
  Engine.prototype.expect = function (type, ms, id) {
    const me = this;
    return new Promise(function (res, rej) {
      const w = { type: type, id: id, res: res, rej: rej, t: 0 };
      w.t = setTimeout(function () {
        const i = me.waiters.indexOf(w);
        if (i >= 0) me.waiters.splice(i, 1);
        rej(new Error('the ' + me.label + ' did not answer (' + type + ')'));
      }, ms);
      me.waiters.push(w);
    });
  };
  Engine.prototype.onMsg = function (m) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'stats') { this.voices = m.voices | 0; if (m.peak) this.peak = m.peak; A.statsTick(); return; }
    if (m.type === 'presets') { this.presets = m.list || null; return; }
    if (m.type === 'error') { A.report(this, String(m.message)); return; }
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.type === m.type && (w.id === undefined || w.id === m.id)) { this.waiters.splice(i, 1); clearTimeout(w.t); w.res(m); return; }
    }
  };
  Engine.prototype.fail = function (e) {
    const me = this;
    me.state = 'failed';
    me.error = String((e && e.message) || e);
    me.p = null;
    if (me.node) { try { me.node.disconnect(); } catch (x) { /* already gone */ } me.node = null; }
    if (me.gain) { try { me.gain.disconnect(); } catch (x) { /* already gone */ } me.gain = null; }
    me.waiters.splice(0).forEach(function (w) { clearTimeout(w.t); w.rej(new Error(me.error)); });
    A.info();
  };
  Engine.prototype.loadFont = function (name, bytes) {
    const me = this;
    let used = null;
    return (bytes ? Promise.resolve(bytes) : A.fontBytes()).then(function (buf) {
      used = buf;
      const id = ++A.fontId, copy = buf.slice(0), wait = me.expect('soundfont', 30000, id);
      me.post({ cmd: 'soundfont', id: id, buffer: copy }, [copy]);
      return wait;
    }).then(function (r) {
      if (!r.ok) throw new Error(r.error || 'the SoundFont could not be read');
      me.font = r.name || name || 'SoundFont';
      A.fontUsed = used;
      me.nPresets = typeof r.presets === 'number' ? r.presets : (me.presets ? me.presets.length : 0);
      return r;
    });
  };
  Engine.prototype.load = function () {
    const me = this;
    if (me.p) return me.p;
    me.state = 'loading';
    A.info();
    me.p = Promise.resolve().then(function () {
      return A.ctx.audioWorklet.addModule(me.def.module).catch(function (e) {
        throw new Error('could not load ' + me.def.module + (e && e.message ? ' (' + e.message + ')' : ''));
      });
    }).then(function () {
      const node = new window.AudioWorkletNode(A.ctx, me.def.proc, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { maxVoices: A.voices() } });
      node.onprocessorerror = function () { me.fail('the ' + me.label + ' stopped (processor error)'); };
      node.port.onmessage = function (e) { me.onMsg(e.data); };
      me.gain = A.ctx.createGain();
      me.gain.gain.value = me.def.level;
      node.connect(me.gain);
      me.gain.connect(A.bus);
      me.node = node;
      return me.expect('ready', 10000);
    }).then(function () {
      return me.def.font ? me.loadFont() : null;
    }).then(function () {
      me.state = 'ready';
      me.error = '';
      A.fx(me);
      A.info();
      return me;
    }).catch(function (e) {
      me.fail(e);
      throw e;
    });
    return me.p;
  };

  // ---------------------------------------------------------------- routing and sending
  const ready = function (id) { return !!A.eng[id] && A.eng[id].state === 'ready'; };
  const pinned = function (ch) { return rack[ch & 15].prog >= 0; };
  const outOk = function () { return !!(W.midiio && W.midiio.send && W.midiio.canSend && W.midiio.canSend()); };

  // the engine that plays a channel: its own choice if that one is ready, else the default engine; '' = nothing can play it
  function route(ch) {
    const want = rack[ch & 15].engine;
    if (want === 'out') { if (outOk()) return 'out'; }
    else if (want !== 'auto' && ready(want)) return want;
    return ready(A.engine) ? A.engine : '';
  }

  function stamp() {
    const c = A.ctx, t = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
    return t && t.performanceTime > 0 && t.contextTime > 0 ? { ct: t.contextTime, pt: t.performanceTime } : { ct: c.currentTime, pt: performance.now() };
  }
  function bytesOf(st, ch, a, b) {
    if (st === 0xE0) return [0xE0 | ch, a & 127, (a >> 7) & 127];
    if (st === 0xC0 || st === 0xD0) return [st | ch, a & 127];
    return [st | ch, a & 127, b & 127];
  }

  function send(id, evs) {
    if (!id || !evs.length) return;
    if (id === 'out') {
      const m = stamp();
      for (let i = 0; i < evs.length; i++) { const e = evs[i]; W.midiio.send(bytesOf(e[1], e[2], e[3], e[4]), e[0] > 0 ? m.pt + (e[0] - m.ct) * 1000 : 0); }
      return;
    }
    const en = A.eng[id];
    if (en && en.node) en.post({ cmd: 'midi', evs: evs });
  }
  function sendSysex(when, data) {
    for (const id in A.eng) { const e = A.eng[id]; if (e.state === 'ready') e.post({ cmd: 'sysex', when: when, data: data }); }
    if (outOk()) { const m = stamp(); W.midiio.send(Array.from(data), when > 0 ? m.pt + (when - m.ct) * 1000 : 0); }
  }
  function silenceOut(reset) {
    if (!outOk()) return;
    for (let c = 0; c < 16; c++) {
      W.midiio.send([0xB0 | c, 120, 0], 0);
      W.midiio.send([0xB0 | c, 123, 0], 0);
      W.midiio.send([0xB0 | c, 64, 0], 0);
      if (reset) W.midiio.send([0xB0 | c, 121, 0], 0);
    }
  }
  function silence() {
    for (const id in A.eng) { const e = A.eng[id]; if (e.node) { e.post({ cmd: 'flush' }); e.post({ cmd: 'panic' }); } }
    silenceOut(false);
    held.clear();
  }

  // Puts every channel into the state it has at song time pos: fresh engines, then sysex, guessed instruments, controllers, the rack's own choices.
  function chase(pos) {
    const M = A.M;
    if (!M || !A.ctx) return;
    for (const id in A.eng) { const e = A.eng[id]; if (e.state === 'ready') { e.post({ cmd: 'flush' }); e.post({ cmd: 'reset' }); } }
    silenceOut(true);
    held.clear();
    const info = M.info, st = core.chase(info.ev, pos, pinned), out = {};
    const add = function (s, c, a, b) { const id = route(c); if (id) (out[id] || (out[id] = [])).push([0, s, c, a, b]); };
    st.sysex.forEach(function (d) { sendSysex(0, d); });
    if (A.auto) {
      for (let c = 0; c < 16; c++) {
        const k = info.channels[c];
        if (k && !k.drum && (k.src === 'name' || k.src === 'register') && !pinned(c)) add(0xC0, c, k.gm, 0);
      }
    }
    st.ctl.forEach(function (e) { add(e.st, e.ch, e.a, e.b); });
    for (let c = 0; c < 16; c++) if (pinned(c)) { const r = rack[c]; add(0xB0, c, 0, r.bank); add(0xB0, c, 32, r.lsb); add(0xC0, c, r.prog, 0); }
    for (const id in out) send(id, out[id]);
  }

  // ---------------------------------------------------------------- the scheduler
  const pc = {
    route: route,
    audible: function (l) { return !A.S || A.S.aud[l] !== false; },
    pinned: pinned,
    when: function (s) { return A.c0 + (s - A.pos0); },
    note: function (st, ch, a, lay, eng, when) {
      const k = ch * 128 + a;
      if (st === 0x90) held.set(k, { lay: lay, eng: eng, when: when }); else held.delete(k);
    }
  };

  function click(when, accent) {
    const c = A.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.32, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.045);
    o.connect(g);
    g.connect(A.master);
    o.start(when);
    o.stop(when + 0.06);
  }
  function clicks(from, to) {
    const M = A.M, out = [];
    core.beats(M, core.lowerBound(M.beats, M.nb, from), to, out);
    for (let i = 0; i < out.length; i++) click(pc.when(out[i].t), out[i].accent);
  }

  function clockOn() {
    if (A.clockT) return;
    if (A.clockW) { A.clockW.postMessage('start'); return; }
    if (!A.noWorker) {
      try {
        const w = new window.Worker('audio/tick-worker.js');
        w.onmessage = function () { A.tick(); };
        w.onerror = function () { w.terminate(); A.clockW = null; A.noWorker = true; if (A.playing) clockOn(); };
        w.postMessage('start');
        A.clockW = w;
        return;
      } catch (e) { A.noWorker = true; }
    }
    A.clockT = setInterval(function () { A.tick(); }, 25);
  }
  function clockOff() {
    if (A.clockW) A.clockW.postMessage('stop');
    if (A.clockT) { clearInterval(A.clockT); A.clockT = 0; }
  }

  // where the listener is, in song seconds: the sample that leaves the speakers now, not the one the engines are rendering
  function heard() {
    const c = A.ctx;
    if (c.state !== 'running') return c.currentTime;
    if (c.getOutputTimestamp) {
      const t = c.getOutputTimestamp();
      if (t && t.performanceTime > 0 && t.contextTime > 0) {
        const est = t.contextTime + (performance.now() - t.performanceTime) / 1000, lag = c.currentTime - est;
        if (lag > -0.05 && lag < 1) return est;
      }
    }
    return c.currentTime - Math.min(0.5, c.outputLatency || 0);
  }

  const gainOf = function (v) { return v <= 0 ? 0 : v * v; };

  // ---------------------------------------------------------------- the backend
  const A = W.audio = {
    name: 'audio', mode: 'audio',
    get available() { return !!(window.AudioContext || window.webkitAudioContext) && typeof window.AudioWorkletNode === 'function'; },
    M: null, S: null, playing: false, pos0: 0, c0: 0, sched: 0, vol: 0.8, last: 0, gate: false, gt: 0,
    ctx: null, bus: null, master: null, lim: null, anS: null, anL: null, anR: null,
    eng: { sf: new Engine(DEFS.sf), watw: new Engine(DEFS.watw) }, engine: '', want: 'auto',
    quality: 'full', reverb: true, auto: true, sink: '', ready: false, initP: null,
    clockW: null, clockT: 0, noWorker: false, fontId: 0, fontUsed: null, errs: new Set(), lastInfo: 0, rack: rack,

    voices: function () { return A.quality === 'light' ? 48 : 256; },

    fontBytes: function () {
      if (!A.fontP) A.fontP = core.fetchFont().catch(function (e) { A.fontP = null; throw e; });
      return A.fontP;
    },
    // the bytes of the SoundFont the engine is playing now (a font loaded by the user, else the bundled one): the export renders with the same one
    fontSource: function () { return A.fontUsed ? Promise.resolve(A.fontUsed) : A.fontBytes(); },

    init: function (S, cfg) {
      if (A.initP) return A.initP;
      A.S = S;
      A.initP = (function () {
        if (!A.available) return Promise.reject(new Error('Web Audio with audio worklets is not available here'));
        cfg = cfg || {};
        A.vol = typeof cfg.volume === 'number' ? cfg.volume : S.vol;
        A.reverb = cfg.reverb !== false;
        A.quality = cfg.quality === 'light' ? 'light' : 'full';
        A.sink = cfg.sink || '';
        A.build();
        return A.pick(cfg.engine || 'auto').then(function () {
          A.ready = true;
          A.info();
          if (A.M) A.setup(A.pos0);
          return true;
        });
      })();
      A.initP.catch(function () {
        A.initP = null;
        if (A.ctx) { try { A.ctx.close(); } catch (e) { /* closed already */ } A.ctx = null; }
      });
      return A.initP;
    },

    build: function () {
      const AC = window.AudioContext || window.webkitAudioContext, o = { latencyHint: 'interactive' };
      if (A.sink) o.sinkId = A.sink;
      let c;
      try { c = new AC(o); } catch (e) { c = new AC({ latencyHint: 'interactive' }); }
      A.ctx = c;
      A.bus = c.createGain();
      A.master = c.createGain();
      A.master.gain.value = gainOf(A.vol);
      A.lim = core.limiter(c);
      A.anS = c.createAnalyser(); A.anS.fftSize = NBIN * 2; A.anS.smoothingTimeConstant = 0.55; A.anS.minDecibels = -140; A.anS.maxDecibels = 0;
      A.anL = c.createAnalyser(); A.anL.fftSize = NW;
      A.anR = c.createAnalyser(); A.anR.fftSize = NW;
      const sp = c.createChannelSplitter(2);
      A.bus.connect(A.anS);
      A.bus.connect(sp);
      sp.connect(A.anL, 0);
      sp.connect(A.anR, 1);
      A.bus.connect(A.master);
      A.master.connect(A.lim);
      A.lim.connect(c.destination);
      c.onstatechange = function () { A.info(); };
    },

    // loads the engines in the order the setting prefers; the first that works becomes the default
    pick: function (want) {
      A.want = want;
      const order = want === 'watw' ? ['watw', 'sf'] : ['sf', 'watw'], why = [];
      let p = Promise.reject(new Error(''));
      order.forEach(function (id) {
        p = p.catch(function () {
          return A.eng[id].load().then(function () { A.engine = id; return id; }, function (e) { why.push(A.eng[id].label + ': ' + ((e && e.message) || e)); throw e; });
        });
      });
      return p.catch(function () { throw new Error(why.join('; ') || 'no sound engine could be started'); }).then(function (id) {
        if (why.length) A.report(null, why.join('; ') + ' (using the ' + A.eng[id].label + ')');
        return id;
      });
    },

    configure: function (c) {
      if (!c) return;
      A.reverb = c.reverb !== false;
      A.quality = c.quality === 'light' ? 'light' : 'full';
      A.fx();
      if (c.engine && c.engine !== A.want && A.ctx) {
        A.pick(c.engine).then(function () { A.refresh(); A.info(); }, function (e) { A.report(null, e.message); });
      }
      if (c.sink !== undefined && c.sink !== A.sink) A.setSink(c.sink);
    },
    fx: function (only) {
      const fxOn = A.reverb && A.quality !== 'light' ? 1 : 0, msg = { cmd: 'config', reverb: fxOn, chorus: fxOn, maxVoices: A.voices() };
      for (const id in A.eng) { const e = A.eng[id]; if ((!only || only === e) && e.node) e.post(msg); }
    },
    setSink: function (id) {
      A.sink = id || '';
      if (A.ctx && A.ctx.setSinkId) return A.ctx.setSinkId(A.sink).catch(function (e) { A.report(null, 'the output device could not be selected: ' + ((e && e.message) || e)); });
      return Promise.resolve();
    },
    sinks: function () {
      const md = navigator.mediaDevices;
      if (!md || !md.enumerateDevices) return Promise.resolve([]);
      return md.enumerateDevices().then(function (l) {
        return l.filter(function (d) { return d.kind === 'audiooutput'; }).map(function (d, i) { return { id: d.deviceId, label: d.label || 'output ' + (i + 1) }; });
      }, function () { return []; });
    },
    setQuality: function (q) { A.quality = q === 'light' ? 'light' : 'full'; A.fx(); },
    setVolume: function (v) {
      A.vol = v;
      if (A.master) A.master.gain.setTargetAtTime(gainOf(v), A.ctx.currentTime, 0.015);
    },

    // the rack: which engine and which instrument a channel uses (prog -1 = what the file asks for)
    setChannel: function (ch, o) {
      const r = rack[ch & 15];
      ['engine', 'prog', 'bank', 'lsb'].forEach(function (k) { if (o[k] !== undefined) r[k] = o[k]; });
      A.refresh();
    },
    // every channel back to the file's own instruments (and the default engine unless keepEngines); the caller sets the audio up again
    resetRack: function (keepEngines) {
      rack.forEach(function (r) {
        if (!keepEngines) r.engine = 'auto';
        r.prog = -1; r.bank = 0; r.lsb = 0;
      });
    },
    presets: function (id) { const e = A.eng[id]; return e && e.presets ? e.presets : null; },
    // the engine that plays a channel now: 'sf', 'watw', 'out', or '' when nothing can
    routeOf: function (ch) { return A.ctx ? route(ch) : ''; },
    // starts an engine that nothing needed yet (only the preferred one is loaded at the start), so that a channel can be given to it
    ensure: function (id) {
      const e = A.eng[id];
      if (!e) return Promise.reject(new Error('unknown sound engine ' + id));
      if (!A.ctx) return Promise.reject(new Error('the sound engine is not started'));
      if (e.state === 'ready') return Promise.resolve(e);
      return e.load().then(function () { A.refresh(); A.info(); return e; });
    },
    loadFont: function (name, bytes) {
      const e = A.eng.sf;
      if (!e.node) return Promise.reject(new Error('the SoundFont engine is not running'));
      return e.loadFont(name, bytes).then(function (r) { A.refresh(); A.info(); return r; });
    },

    // ---- transport
    load: function (M) {
      A.M = M; A.pos0 = 0; A.playing = false; A.gate = false;
      clockOff();
      if (A.ready) A.setup(0);
    },
    reload: function (M) {
      A.M = M;
      if (A.ready && !A.playing) A.setup(A.pos0);
    },
    // engines exactly as they would be at pos (so live notes sound with the right instruments), nothing scheduled
    setup: function (pos) { chase(pos); },
    // a jump of the schedule: the engines restart at song time pos
    restart: function (pos) { A.sched = pos; chase(pos); },
    // after a change of engine or rack
    refresh: function () {
      if (!A.ctx || !A.M || !A.ready) return;
      if (A.playing) { A.pos0 = A.now(); A.c0 = A.ctx.currentTime + START; A.last = 0; A.restart(A.pos0); } else A.setup(A.pos0);
    },
    songAt: function (t) { return A.pos0 + (t - A.c0); },
    play: function (pos) {
      A.pos0 = pos; A.playing = true; A.gate = false; A.last = 0;
      if (!A.ctx || !A.M) return;
      if (A.ctx.state !== 'running') A.ctx.resume().catch(noop);
      A.c0 = A.ctx.currentTime + START;
      A.restart(pos);
      clockOn();
    },
    pause: function () {
      if (!A.playing) return;
      A.pos0 = A.now();
      A.playing = false;
      clearTimeout(A.gt); A.gate = false;
      clockOff();
      if (A.ctx) silence();
    },
    stop: function () {
      A.pause();
      A.pos0 = 0;
    },
    seek: function (pos) {
      A.pos0 = pos; A.last = 0;
      if (!A.playing || !A.ctx) return;
      A.c0 = A.ctx.currentTime + START + DEBOUNCE;
      A.gate = true;
      silence();
      clearTimeout(A.gt);
      A.gt = setTimeout(function () { A.gate = false; if (A.playing) A.restart(A.pos0); }, DEBOUNCE * 1000);
    },
    now: function () {
      if (!A.playing || !A.ctx) return A.pos0;
      let v = Math.max(A.pos0, A.pos0 + (heard() - A.c0));
      if (v < A.last && A.last - v < 0.05) v = A.last;
      A.last = v;
      return v;
    },
    tick: function () {
      if (!A.playing || A.gate || !A.ctx || !A.M) return;
      const cur = A.ctx.currentTime;
      if (A.sched < A.songAt(cur) - LATE) { A.restart(A.songAt(cur + START)); return; }
      const hz = A.songAt(cur + LOOK);
      if (hz <= A.sched) return;
      const from = A.sched, ev = A.M.info.ev, out = { sysex: [] };
      core.pull(ev, core.lowerBound(ev.t, ev.n, from), hz, pc, out);
      A.sched = hz;
      out.sysex.forEach(function (s) { sendSysex(s.when, s.data); });
      for (const id in out) if (id !== 'sysex') send(id, out[id]);
      if (A.S && A.S.metro) clicks(from, hz);
    },

    // a muted layer falls silent at once, even in the middle of a long note
    audibleChanged: function (S) {
      if (!held.size || !A.ctx) return;
      const kill = {}, now = A.ctx.currentTime;
      held.forEach(function (h, k) {
        if (S.aud[h.lay] !== false) return;
        held.delete(k);
        (kill[h.eng] || (kill[h.eng] = [])).push([h.when > now ? h.when + 0.002 : 0, 0x80, k >> 7, k & 127, 0]);
      });
      for (const id in kill) send(id, kill[id]);
    },
    // live notes (keyboard, MIDI input, the pencil's audition)
    liveEvent: function (st, ch, a, b) {
      if (!A.ctx) return;
      if (A.ctx.state !== 'running') A.ctx.resume().catch(noop);
      const id = route(ch);
      if (id) send(id, [[0, st, ch, a, b || 0]]);
    },

    // ---- what the visualisers read
    makeSnap: function () {
      return { ok: false, fake: false, sr: A.ctx ? A.ctx.sampleRate : 48000, spec: new Float32Array(NBIN).fill(-140), wl: new Float32Array(NW), wr: new Float32Array(NW) };
    },
    snapshot: function (S, snap) {
      if (!A.ctx) return;
      const sp = snap.spec;
      A.anS.getFloatFrequencyData(sp);
      for (let i = 0; i < NBIN; i++) if (!(sp[i] > -140)) sp[i] = -140;
      A.anL.getFloatTimeDomainData(snap.wl);
      A.anR.getFloatTimeDomainData(snap.wr);
      snap.sr = A.ctx.sampleRate; snap.ok = true; snap.fake = false;
    },

    // ---- reporting
    status: function () {
      if (!A.ctx) return 'sound engine not started';
      const e = A.eng[A.engine];
      if (!e) {
        const l = Object.keys(A.eng).filter(function (k) { return A.eng[k].state === 'loading'; });
        return l.length ? 'loading the ' + A.eng[l[0]].label + '...' : 'no sound engine';
      }
      let s = e.label + (e.font ? ' ' + e.font : '') + '  ' + (Math.round(A.ctx.sampleRate / 100) / 10) + ' kHz  voices ' + e.voices;
      if (A.ctx.state !== 'running') s += '  [' + A.ctx.state + ']';
      return s;
    },
    info: function () {
      if (A.S && (A.S.A === A || !A.ready)) A.S.audioInfo = A.status();
    },
    statsTick: function () {
      const t = performance.now();
      if (t - A.lastInfo > 250) { A.lastInfo = t; A.info(); }
    },
    report: function (eng, msg) {
      const text = (eng ? eng.label + ': ' : '') + msg;
      if (A.errs.has(text) || A.errs.size >= 6) return;
      A.errs.add(text);
      if (W.view && W.view.error) W.view.error(text);
    }
  };
})(window.W = window.W || {});
