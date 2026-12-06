/* What EXPORT does apart from the dialog (dialog-export.js): the file name, the .mid bytes, the MP3 render and the saving.
   W.exporter.safeName(title)          a file name without an extension
   W.exporter.audible(S)               per layer: is it heard (MUTE and SOLO)
   W.exporter.midi(S)                  the open document as .mid bytes
   W.exporter.markSaved(S, bytes)      the document is saved: its changes are no longer "unsaved"
   W.exporter.mp3(S, o)                -> task {promise, cancel()}; the promise gives {bytes, seconds, kbps, sampleRate, lufs, peakDb, engines, warnings,
                                          level, gainDb, beforeLufs, limitDb, reached, silent}
       o.kbps, o.tail, o.level, o.engine, o.quality, o.reverb (default: the settings)   o.rack (default: the instrument rack of the player)
       o.onProgress(total 0..1, stage)
       stage: engines | events | render | measure or level | encode
       The sound is what the player plays: the same engines, SoundFont, instrument rack and effects, at full level, without the metronome.
       level 'album' (the default) then sets the loudness to X.TARGET LUFS, with a look-ahead limiter at X.CEILING dBFS (W.loudness.normalize);
       'raw' keeps it as the engine plays it. lufs and peakDb are those of the file (null for silence), beforeLufs those before the level was set
       (the same as lufs for 'raw'), gainDb what was applied, limitDb the deepest the limiter pulled a peak down, and reached tells whether the
       target was met within 0.25 LU (null for 'raw').
       The levelling and the encoding are done in a Web Worker (mp3-worker.js); the page does them itself when it cannot have one.
   W.exporter.save(bytes, base, kind)  -> Promise<{name, path} | null>   kind: 'mp3' | 'mid'; null = the Save dialog was closed */
(function (W) {
  'use strict';
  const X = W.exporter = {};
  const RATE = 44100;
  X.TARGET = -17;      // LUFS: the loudness the album was mastered to
  X.CEILING = -2;      // dBFS: the highest sample of the album
  // how much of the whole bar each stage owns: the render and the encoder take about as long as each other. Setting the level and only
  // measuring it are two ways through the same part of the bar.
  const SPAN = { engines: [0, 0.06], events: [0.06, 0.08], render: [0.08, 0.45], measure: [0.45, 0.55], level: [0.45, 0.55], encode: [0.55, 1] };
  X.STAGES = Object.keys(SPAN);

  X.safeName = function (s) {
    const n = String(s === undefined || s === null ? '' : s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim()
      .replace(/\.(mid|midi|kar|rmi|mp3)$/i, '').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120).replace(/[. ]+$/, '');
    if (!n) return 'untitled';
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(n) ? '_' + n : n;
  };

  X.audible = function (S) {
    const n = S.M ? S.M.layers.length : 0, solo = (S.solo || []).some(Boolean), a = [];
    for (let i = 0; i < n; i++) a.push(!(S.mute || [])[i] && (!solo || !!S.solo[i]));
    return a;
  };

  // a file that was loaded and not touched is saved exactly as it was; anything else is written from the song
  X.midi = function (S) {
    const d = S.doc;
    if (!d) throw new Error('nothing is open');
    return d.bytes && !d.dirty ? new Uint8Array(d.bytes) : W.midi.write(d.song);
  };

  X.markSaved = function (S, bytes) {
    const d = S.doc;
    if (!d) return;
    d.bytes = new Uint8Array(bytes);
    if (d.dirty) { d.dirty = false; S.emit('edit'); }
  };

  const cancelled = function () { const x = new Error('cancelled'); x.cancelled = true; return x; };
  const tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };

  // The levelling and the encoder in a Web Worker. The sound is only handed over once the worker has said that it runs, so that a failure to
  // start still leaves it with the page, which then does the work itself (e.noWorker)
  function inWorker(left, right, rate, kbps, level, progress, hooks) {
    return new Promise(function (resolve, reject) {
      let w = null, done = false, booted = false, timer = 0;
      const end = function () { done = true; clearTimeout(timer); try { if (w) w.terminate(); } catch (e) { /* gone */ } };
      const fail = function (e, early) { if (done) return; end(); if (early) e.noWorker = true; reject(e); };
      try { w = new window.Worker('js/mp3-worker.js'); } catch (e) { reject(Object.assign(e, { noWorker: true })); return; }
      timer = setTimeout(function () { fail(new Error('the MP3 worker did not start'), true); }, 8000);
      hooks.push(end);
      w.onerror = function (ev) { fail(new Error('the MP3 worker failed' + (ev && ev.message ? ' (' + ev.message + ')' : '')), !booted); };
      w.onmessage = function (ev) {
        const m = ev.data || {};
        if (m.type === 'ready') {
          booted = true;
          clearTimeout(timer);
          w.postMessage({ cmd: 'encode', left: left, right: right, sampleRate: rate, kbps: kbps, level: level }, [left.buffer, right.buffer]);
        } else if (m.type === 'progress') progress(m.stage, m.f);
        else if (m.type === 'done') { end(); resolve({ bytes: m.bytes, loud: m.loud }); }
        else if (m.type === 'error') fail(new Error(m.message || 'the MP3 encoder failed'), false);
      };
    });
  }

  function loadLame() {
    if (window.lamejs) return Promise.resolve(window.lamejs);
    return new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = 'vendor/lamejs.iife.js';
      s.onload = function () { if (window.lamejs) resolve(window.lamejs); else reject(new Error('the MP3 encoder did not load')); };
      s.onerror = function () { reject(new Error('the MP3 encoder (vendor/lamejs.iife.js) could not be loaded')); };
      document.head.appendChild(s);
    });
  }

  X.mp3 = function (S, o) {
    o = o || {};
    const ST = W.settings, A = W.audio, hooks = [];
    const kbps = o.kbps || ST.get('exp.kbps'), tail = o.tail !== undefined ? o.tail : ST.get('exp.tail');
    const mode = (o.level || ST.get('exp.level')) === 'raw' ? 'raw' : 'album';
    const level = mode === 'album' ? { target: X.TARGET, ceiling: X.CEILING } : null;
    let stop = null;
    const gate = new Promise(function (_, reject) { stop = reject; });
    gate.catch(function () { /* it is only raced */ });
    const task = {
      cancelled: false,
      cancel: function () {
        if (task.cancelled) return;
        task.cancelled = true;
        hooks.forEach(function (f) { try { f(); } catch (e) { /* nothing to undo */ } });
        stop(cancelled());
      }
    };
    const hold = function (p) { return Promise.race([p, gate]); };
    const say = function (stage, f) {
      const s = SPAN[stage];
      try { if (o.onProgress) o.onProgress(s[0] + (s[1] - s[0]) * Math.max(0, Math.min(1, f || 0)), stage); } catch (e) { /* a faulty callback */ }
    };

    task.promise = (async function () {
      if (!S.M) throw new Error('nothing is open');
      if (!W.offline || !W.offline.available) throw new Error('Web Audio with audio worklets is not available here, so the sound cannot be rendered');
      say('engines', 0);
      const rack = o.rack || (A && A.rack ? A.rack.map(function (r) { return { engine: r.engine, prog: r.prog, bank: r.bank, lsb: r.lsb }; }) : []);
      const r = await hold(W.offline.render(S.M, {
        engine: o.engine || ST.get('audio.engine'), rack: rack, aud: X.audible(S), sampleRate: RATE, tail: tail,
        reverb: o.reverb !== undefined ? o.reverb : ST.get('audio.reverb'), quality: o.quality || ST.get('audio.quality'),
        font: A && A.fontSource ? A.fontSource : undefined,
        onStage: function (s) { say(s, 0); },
        onProgress: function (f) { say('render', f); },
        cancel: function () { return task.cancelled; }
      }));
      // the channels of an AudioBuffer are views of its own memory, which cannot be handed to a worker: they are copied
      const left = r.l.slice(), right = r.r.slice(), rate = r.sampleRate;
      r.l = r.r = null;
      await hold(tick());
      const progress = function (stage, f) { say(stage, f); };
      let out;
      try {
        out = await hold(inWorker(left, right, rate, kbps, level, progress, hooks));
      } catch (e) {
        if (!e || !e.noWorker) throw e;
        const lame = await hold(loadLame());
        const p = W.mp3.prepare(left, right, rate, level, progress);
        await hold(tick());
        const frames = await hold(W.mp3.encode(lame, p.left, p.right, rate, {
          kbps: kbps, onProgress: function (f) { say('encode', f); }, shouldCancel: function () { return task.cancelled; }
        }));
        out = { bytes: frames, loud: p.loud };
      }
      const app = W.APP || {}, loud = out.loud || {};
      const num = function (v) { return typeof v === 'number' && isFinite(v) ? v : null; };
      const tag = W.mp3.id3({
        title: S.title, year: String(new Date().getFullYear()), software: 'WATW.MiDi.Player.ASCII ' + (app.version || ''),
        comment: 'Rendered from ' + ((S.doc && S.doc.fileName) || S.title) + ' with WATW.MiDi.Player.ASCII'
      });
      say('encode', 1);
      return {
        bytes: W.mp3.join(tag, out.bytes), seconds: r.seconds, kbps: kbps, sampleRate: rate,
        lufs: num(loud.lufs), peakDb: num(loud.peakDb), engines: r.engines, warnings: r.warnings,
        level: mode, gainDb: level ? num(loud.gainDb) : 0, beforeLufs: level ? num(loud.before) : num(loud.lufs),
        limitDb: level ? num(loud.limitDb) : 0, reached: level ? !!loud.reached : null, silent: num(loud.lufs) === null
      };
    })();
    return task;
  };

  X.save = function (bytes, base, kind) {
    const ext = kind === 'mp3' ? 'mp3' : 'mid', name = X.safeName(base) + '.' + ext, w = window.watw;
    if (w && typeof w.saveFile === 'function') {
      return Promise.resolve(w.saveFile({
        defaultName: name, bytes: bytes, filters: [{ name: ext === 'mp3' ? 'MP3 audio' : 'MIDI file', extensions: [ext] }]
      })).then(function (r) { return r && r.path ? { name: String(r.path).replace(/^.*[\\/]/, ''), path: r.path } : null; });
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: ext === 'mp3' ? 'audio/mpeg' : 'audio/midi' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return Promise.resolve({ name: name, path: '' });
  };
})(typeof window !== 'undefined' ? (window.W = window.W || {}) : (global.W = global.W || {}));
