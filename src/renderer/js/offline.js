/* Renders an open document to PCM with the engines, levels and limiter of the player (audio-core.js), in an OfflineAudioContext and much faster than
   real time. The export to MP3 and the loudness measurements use it.
   W.offline.render(M, opts) -> Promise<{l, r, sampleRate, frames, seconds, engines, warnings}>      l and r are Float32Arrays
   opts.engine      the engine for the channels that do not choose one: 'auto' (the SoundFont engine, else the synth), 'sf' or 'watw'
   opts.rack        per channel {engine: 'auto' | 'sf' | 'watw' | 'out', prog, bank, lsb}, like W.audio.rack; a channel for 'out' (a hardware synth)
                    is played by the default engine
   opts.aud         the audible layers (S.aud): false = a muted layer, which is left out
   opts.sampleRate  44100        opts.tail  seconds of release and reverb after the last note (3)
   opts.reverb      false = no reverb and chorus        opts.quality  'light' = 48 voices and no effects, else 256 voices
   opts.font        () -> Promise<ArrayBuffer>: the SoundFont bytes (default: the ones the player uses)
   opts.onStage     ('engines' | 'events' | 'render') as the work moves on: loading the engines and the SoundFont takes a few seconds before there is any progress
   opts.onProgress  (fraction 0..1) while rendering         opts.cancel  () -> true stops the render; the promise then rejects with an error whose .cancelled is true */
(function (W) {
  'use strict';
  const core = W.audioCore;
  const O = W.offline = {};
  const MAX_SECONDS = 30 * 60;         // an AudioBuffer holds the whole render: 30 minutes of stereo at 44.1 kHz are 635 MB
  const CHUNK = 4000;                  // events per message to a worklet
  const WAIT = O.wait = { start: 15000, font: 120000, ping: 60000 };   // ms (exposed so that the tests need not wait a minute)
  const NONE = { engine: 'auto', prog: -1, bank: 0, lsb: 0 };
  let pings = 0;

  Object.defineProperty(O, 'available', {
    get: function () { return typeof window.OfflineAudioContext === 'function' && typeof window.AudioWorkletNode === 'function'; }
  });

  // the messages of a worklet port from the moment it is attached; the stats (ten a second of audio) are dropped
  function inbox(port) {
    const seen = [], waiters = [];
    port.onmessage = function (e) {
      const m = e.data;
      if (!m || typeof m !== 'object' || m.type === 'stats') return;
      seen.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (!waiters[i].test(m)) continue;
        const w = waiters.splice(i, 1)[0];
        clearTimeout(w.t);
        w.res(m);
      }
    };
    return {
      seen: seen,
      next: function (test, ms, what) {
        const hit = seen.find(test);
        if (hit) return Promise.resolve(hit);
        return new Promise(function (res, rej) {
          const w = { test: test, res: res, t: 0 };
          w.t = setTimeout(function () {
            waiters.splice(waiters.indexOf(w), 1);
            rej(new Error('the ' + what + ' did not answer'));
          }, ms);
          waiters.push(w);
        });
      }
    };
  }

  // one engine in the offline context: its worklet, wired to dest through its level, with the font loaded and the effects set
  function startEngine(ctx, def, dest, cfg) {
    const e = { def: def, node: null, box: null, stopped: false };
    return Promise.resolve().then(function () {
      return ctx.audioWorklet.addModule(def.module).catch(function (x) {
        throw new Error('could not load ' + def.module + (x && x.message ? ' (' + x.message + ')' : ''));
      });
    }).then(function () {
      e.node = new window.AudioWorkletNode(ctx, def.proc, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { maxVoices: cfg.voices } });
      e.node.onprocessorerror = function () { e.stopped = true; };
      e.box = inbox(e.node.port);
      const g = ctx.createGain();
      g.gain.value = def.level;
      e.node.connect(g);
      g.connect(dest);
      return e.box.next(function (m) { return m.type === 'ready'; }, WAIT.start, def.label);
    }).then(function () {
      if (!def.font) return null;
      return cfg.font().then(function (buf) {
        const copy = buf.slice(0);
        e.node.port.postMessage({ cmd: 'soundfont', id: 1, buffer: copy }, [copy]);
        return e.box.next(function (m) { return m.type === 'soundfont' && m.id === 1; }, WAIT.font, def.label + ' (reading the SoundFont)');
      }).then(function (r) {
        if (!r.ok) throw new Error(r.error || 'the SoundFont could not be read');
      });
    }).then(function () {
      e.node.port.postMessage({ cmd: 'config', reverb: cfg.fx, chorus: cfg.fx, maxVoices: cfg.voices });
      return e;
    }).catch(function (x) {
      // a failed engine must not stay in the graph
      try { if (e.node) e.node.disconnect(); } catch (y) { /* already gone */ }
      throw x;
    });
  }

  // resolves when the worklet has handled every message sent to it so far (messages are handled in order)
  function synced(e) {
    const id = ++pings;
    e.node.port.postMessage({ cmd: 'ping', id: id });
    return e.box.next(function (m) { return m.type === 'pong' && m.id === id; }, WAIT.ping, e.def.label);
  }

  function cancelled() {
    const x = new Error('cancelled');
    x.cancelled = true;
    return x;
  }

  O.render = function (M, o) {
    o = o || {};
    const info = M.info, ev = info.ev, sr = o.sampleRate > 0 ? o.sampleRate : 44100, tail = o.tail >= 0 ? o.tail : 3;
    const rack = o.rack || [], aud = o.aud || [], light = o.quality === 'light';
    const cfg = { voices: light ? 48 : 256, fx: o.reverb === false || light ? 0 : 1, font: o.font || (W.audio && W.audio.fontSource ? W.audio.fontSource : core.fetchFont) };
    const end = Math.max(info.dur, ev.n ? ev.t[ev.n - 1] : 0);
    if (end + tail > MAX_SECONDS) return Promise.reject(new Error('this is ' + Math.round(end / 60) + ' minutes long, which is too long to render (the limit is ' + MAX_SECONDS / 60 + ' minutes)'));
    if (!O.available) return Promise.reject(new Error('Web Audio with audio worklets is not available here'));

    const frames = Math.max(1, Math.ceil((end + tail) * sr)), total = frames / sr;
    const ctx = new window.OfflineAudioContext(2, frames, sr), bus = ctx.createGain(), lim = core.limiter(ctx);
    bus.connect(lim);
    lim.connect(ctx.destination);

    const run = {}, warnings = [], why = [];
    const rackOf = function (c) { return rack[c] || NONE; };
    const pinned = function (c) { return rackOf(c).prog >= 0; };
    let def = '';
    const stage = function (s) { try { if (o.onStage) o.onStage(s); } catch (x) { /* ignored */ } };
    stage('engines');
    // the engines: the preferred one for the channels that do not choose, then those that the rack asks for
    const order = o.engine === 'watw' ? ['watw', 'sf'] : ['sf', 'watw'];
    const first = order.reduce(function (p, id) {
      return p.then(function () {
        if (def) return null;
        return startEngine(ctx, core.ENGINES[id], bus, cfg).then(function (e) { run[id] = e; def = id; }, function (x) { why.push(core.ENGINES[id].label + ': ' + ((x && x.message) || x)); });
      });
    }, Promise.resolve());

    return first.then(function () {
      if (!def) throw new Error(why.join('; ') || 'no sound engine could be started');
      if (why.length) warnings.push(why.join('; ') + ' (using the ' + core.ENGINES[def].label + ')');
      const extra = [];
      for (let c = 0; c < 16; c++) {
        const want = rackOf(c).engine;
        if (info.channels[c] && (want === 'sf' || want === 'watw') && !run[want] && extra.indexOf(want) < 0) extra.push(want);
      }
      return extra.reduce(function (p, id) {
        return p.then(function () {
          return startEngine(ctx, core.ENGINES[id], bus, cfg).then(function (e) { run[id] = e; }, function (x) {
            warnings.push(core.ENGINES[id].label + ': ' + ((x && x.message) || x) + ' (its channels use the ' + core.ENGINES[def].label + ')');
          });
        });
      }, Promise.resolve());
    }).then(function () {
      stage('events');
      const route = function (c) {
        const want = rackOf(c).engine;
        return (want === 'sf' || want === 'watw') && run[want] ? want : def;
      };
      const out = { sysex: [] };
      const add = function (c, st, a, b) { const id = route(c); (out[id] || (out[id] = [])).push([0, st, c, a, b]); };
      // the instruments that the analyzer guessed for channels without a program change, and the rack's own choices
      if (o.auto !== false) {
        for (let c = 0; c < 16; c++) {
          const k = info.channels[c];
          if (k && !k.drum && (k.src === 'name' || k.src === 'register') && !pinned(c)) add(c, 0xC0, k.gm, 0);
        }
      }
      for (let c = 0; c < 16; c++) {
        if (!pinned(c)) continue;
        const r = rackOf(c);
        add(c, 0xB0, 0, r.bank | 0);
        add(c, 0xB0, 32, r.lsb | 0);
        add(c, 0xC0, r.prog, 0);
      }
      core.pull(ev, 0, Infinity, { route: route, pinned: pinned, audible: function (l) { return aud[l] !== false; }, when: function (s) { return s; } }, out);

      // sysex first: a reset at time 0 must come before the notes at time 0
      out.sysex.forEach(function (s) {
        for (const id in run) run[id].node.port.postMessage({ cmd: 'sysex', when: s.when, data: s.data });
      });
      for (const id in out) {
        if (id === 'sysex' || !run[id]) continue;
        const evs = out[id];
        for (let i = 0; i < evs.length; i += CHUNK) run[id].node.port.postMessage({ cmd: 'midi', evs: evs.slice(i, i + CHUNK) });
      }
      return Promise.all(Object.keys(run).map(function (id) { return synced(run[id]); }));
    }).then(function () {
      stage('render');
      return new Promise(function (resolve, reject) {
        // progress and cancelling: the render pauses at a few points, which is when the page gets to hear about it
        const marks = Math.min(100, Math.max(0, Math.floor(total / 2) - 1));
        let over = false;
        for (let k = 1; k <= marks; k++) {
          ctx.suspend(k * total / (marks + 1)).then(function () {
            if (over) { ctx.resume(); return; }
            // a faulty callback of the page must not leave the render suspended
            let stop = false;
            try { stop = !!(o.cancel && o.cancel()); } catch (x) { stop = false; }
            if (stop) {
              // a render cannot be aborted: cut the engines off, so that the rest runs through as silence and the context can be released
              over = true;
              try { bus.disconnect(); } catch (x) { /* nothing to cut */ }
              reject(cancelled());
              ctx.resume();
              return;
            }
            try { if (o.onProgress) o.onProgress(k / (marks + 1)); } catch (x) { /* ignored */ }
            ctx.resume();
          }, function () { /* a mark that cannot be set only costs a progress report */ });
        }
        ctx.startRendering().then(resolve, reject);
      });
    }).then(function (buf) {
      for (const id in run) {
        const label = run[id].def.label;
        if (run[id].stopped) warnings.push('the ' + label + ' stopped during the render (processor error)');
        run[id].box.seen.forEach(function (m) {
          const w = label + ': ' + m.message;
          if (m.type === 'error' && warnings.indexOf(w) < 0) warnings.push(w);
        });
      }
      try { if (o.onProgress) o.onProgress(1); } catch (x) { /* ignored */ }
      return { l: buf.getChannelData(0), r: buf.getChannelData(1), sampleRate: buf.sampleRate, frames: buf.length, seconds: buf.length / buf.sampleRate, engines: Object.keys(run), warnings: warnings };
    });
  };
})(typeof window !== 'undefined' ? (window.W = window.W || {}) : (global.W = global.W || {}));
