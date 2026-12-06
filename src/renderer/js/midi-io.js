/* Web MIDI for the app: the keyboards and pads that play into it, and the one device that it can play out to (a hardware synth, the GS synth of
   Windows). The browser and the desktop shell both have navigator.requestMIDIAccess. No DOM in here, so Node tests it with fake ports.

   W.midiio.apply(settings.midi)  makes the open ports match the saved choice {enabled, inAll, inputs: [{id, name, mfr}], out, chMask}. Call it as often
                                  as the settings change: the access is requested on the first call with enabled = true, never again after a refusal
   W.midiio.onMessage(fn)         fn(status, channel, a, b) for each accepted message: note on / off, key pressure, controller, program, channel
                                  pressure and pitch bend (a = the 14-bit value, b = 0). A note on with velocity 0 arrives as a note off
   W.midiio.onRelease(fn)         fn() when an input went away or was switched off, so that the keys held on it can be let go
   W.midiio.send(bytes, ms)       to the output device at the performance.now() time ms (0 = at once); false when it cannot be sent
   W.midiio.canSend()             an output device is chosen and plugged in
   W.midiio.init({retry, sysex})  asks for the access now (the settings panel's ENABLE button); resolves with the state
   W.midiio.state / reason        'idle' | 'asking' | 'ready' | 'denied' | 'failed' | 'unsupported', and a sentence that says why
   W.midiio.inputs() / outputs()  [{id, name, mfr, connected, active, saved, error}] for the device lists; saved devices that are unplugged are listed
   W.midiio.ref(row) / matches(saved, row)  what to store of a listed device, and whether a stored device is that row
   W.midiio.onChange(fn)          fn({kind}) when the state or the devices change        W.midiio.onActivity(fn)   fn({at, dev, text}) per message */
(function (W) {
  'use strict';
  const M = W.midiio = {};
  const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const MAX_SEND = 1 << 20;
  const noop = function () {};

  let access = null, asking = null, state = 'idle', reason = '', sysex = false;
  let want = null, out = null, count = 0, last = null;
  const bound = new Map();     // input id -> the port that is listened to
  const fails = new Map();     // 'in:' / 'out:' + id -> why a port could not be opened
  const lists = { msg: [], change: [], act: [], rel: [] };

  const call = function (list, a, b, c, d) {
    list.slice().forEach(function (fn) { try { fn(a, b, c, d); } catch (e) { /* a broken listener must not stop the others */ } });
  };
  const sub = function (list, fn) { list.push(fn); return function () { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); }; };
  const supported = function () { return typeof navigator !== 'undefined' && !!navigator && typeof navigator.requestMIDIAccess === 'function'; };
  const inShell = function () { return typeof window !== 'undefined' && !!window.watw && !!window.watw.isElectron; };
  const now = function () { return typeof performance !== 'undefined' ? performance.now() : Date.now(); };

  function set(s, why) {
    if (s === state && why === reason) return;
    state = s;
    reason = why || '';
    call(lists.change, { kind: 'state' });
  }

  function explain(e) {
    const n = e && e.name, msg = (e && e.message) || String(e);
    if (n === 'SecurityError' || n === 'NotAllowedError') return 'MIDI access was refused. Allow MIDI for this app (in a browser: the lock icon beside the address), then press ENABLE again.';
    return 'MIDI is not available here (' + msg + '). The system may have no MIDI driver.';
  }

  // a saved device {id, name, mfr} and a port are the same when the ids agree, or the names and makers do (an id can change when a device moves to another socket)
  const same = function (d, p) { return !!d && (d.id === p.id || (!!d.name && d.name === p.name && (d.mfr || '') === (p.manufacturer || ''))); };
  const has = function (list, p) { return !!list && list.some(function (d) { return same(d, p); }); };

  function find(map, d) {
    let hit = null;
    map.forEach(function (p) { if (p.state === 'connected' && (!hit || (p.id === d.id && hit.id !== d.id)) && same(d, p)) hit = p; });
    return hit;
  }

  function opened(p, key) {
    let r;
    try { r = p.open(); } catch (e) { r = Promise.reject(e); }
    Promise.resolve(r).then(function () { if (fails.delete(key)) call(lists.change, { kind: 'devices' }); }, function (e) {
      fails.set(key, 'could not be opened (' + ((e && e.message) || 'in use?') + '): another program may be using it');
      call(lists.change, { kind: 'devices' });
    });
  }

  // brings the listened inputs and the output in line with the settings and the devices that are plugged in now
  function bind() {
    if (!access) return;
    const on = !!(want && want.enabled), keep = new Map();
    if (on) access.inputs.forEach(function (p) { if (p.state === 'connected' && (want.inAll || has(want.inputs, p))) keep.set(p.id, p); });
    let dropped = false;
    bound.forEach(function (p, id) {
      if (keep.get(id) === p) return;
      p.onmidimessage = null;
      try { Promise.resolve(p.close()).catch(noop); } catch (e) { /* the port is gone */ }
      fails.delete('in:' + id);
      bound.delete(id);
      dropped = true;
    });
    keep.forEach(function (p, id) {
      if (bound.has(id)) return;
      p.onmidimessage = function (e) { onData(p, e && e.data); };
      bound.set(id, p);
      opened(p, 'in:' + id);
    });
    const o = on && want.out ? find(access.outputs, want.out) : null;
    if (o !== out) {
      if (out) fails.delete('out:' + out.id);
      out = o;
      if (out) opened(out, 'out:' + out.id);
    }
    if (dropped) call(lists.rel);
  }

  function describe(st, ch, a, b) {
    const c = 'ch ' + (ch + 1) + '  ', pitch = function (n) { return NOTE[n % 12] + (Math.floor(n / 12) - 1) + ' (' + n + ')'; };
    switch (st) {
      case 0x90: return c + 'NOTE ON  ' + pitch(a) + '  vel ' + b;
      case 0x80: return c + 'NOTE OFF ' + pitch(a);
      case 0xA0: return c + 'KEY PRESSURE ' + pitch(a) + '  ' + b;
      case 0xB0: return c + 'CONTROL ' + a + ' = ' + b;
      case 0xC0: return c + 'PROGRAM ' + a;
      case 0xD0: return c + 'PRESSURE ' + a;
      default: return c + 'BEND ' + (a >= 8192 ? '+' : '') + (a - 8192);
    }
  }

  function onData(p, d) {
    if (!want || !d || d.length < 2) return;
    const s = d[0];
    if (s < 0x80 || s >= 0xF0) return;       // sysex, clock, active sensing and the like are not for a player
    let st = s & 0xF0, a = d[1] & 127, b = 0;
    const ch = s & 15, short = st === 0xC0 || st === 0xD0;
    if (!((want.chMask >> ch) & 1)) return;
    if (!short) {
      if (d.length < 3) return;
      b = d[2] & 127;
    }
    if (st === 0x90 && b === 0) st = 0x80;
    else if (st === 0xE0) { a = a | (b << 7); b = 0; }
    count++;
    last = { at: now(), dev: p.name || '', text: describe(st, ch, a, b) };
    call(lists.msg, st, ch, a, b);
    call(lists.act, last);
  }

  function rows(map, saved, active, key) {
    const r = [];
    if (map) map.forEach(function (p) {
      r.push({ id: p.id, name: p.name || 'MIDI device', mfr: p.manufacturer || '', connected: p.state === 'connected', active: active(p), saved: has(saved, p), error: fails.get(key + p.id) || '' });
    });
    (saved || []).forEach(function (d) {
      const there = r.some(function (x) { return same(d, { id: x.id, name: x.name, manufacturer: x.mfr }); });
      if (!there) r.push({ id: d.id, name: d.name || 'MIDI device', mfr: d.mfr || '', connected: false, active: false, saved: true, error: '' });
    });
    return r.sort(function (x, y) { return x.name < y.name ? -1 : (x.name > y.name ? 1 : 0); });
  }

  Object.defineProperties(M, {
    state: { get: function () { return state; } },
    reason: { get: function () { return reason; } },
    sysex: { get: function () { return sysex; } },
    supported: { get: function () { return supported(); } },
    count: { get: function () { return count; } },
    last: { get: function () { return last; } }
  });

  M.init = function (o) {
    o = o || {};
    if (o.retry && (state === 'denied' || state === 'failed')) state = 'idle';
    if (state === 'ready') return Promise.resolve(state);
    if (asking) return asking;
    if (!supported()) { set('unsupported', 'this browser has no Web MIDI; the desktop app has it'); return Promise.resolve(state); }
    const wantSysex = o.sysex !== undefined ? !!o.sysex : inShell();
    const ask = function (sx) {
      return navigator.requestMIDIAccess({ sysex: sx }).catch(function (e) {
        if (!sx) throw e;
        return ask(false);                    // the system exclusive permission is optional: playing needs none
      });
    };
    set('asking', '');
    asking = Promise.resolve().then(function () { return ask(wantSysex); }).then(function (a) {
      access = a;
      sysex = !!a.sysexEnabled;
      a.onstatechange = function () { M.refresh(); };
      bind();
      set('ready', '');
    }, function (e) {
      set(e && (e.name === 'SecurityError' || e.name === 'NotAllowedError') ? 'denied' : 'failed', explain(e));
    }).then(function () { asking = null; return state; });
    return asking;
  };

  M.apply = function (m) {
    want = m && typeof m === 'object' ? {
      enabled: !!m.enabled, inAll: m.inAll !== false, inputs: Array.isArray(m.inputs) ? m.inputs : [], out: m.out || null,
      chMask: typeof m.chMask === 'number' ? m.chMask & 65535 : 65535
    } : null;
    if (want && want.enabled && state === 'idle') M.init();
    else bind();
    call(lists.change, { kind: 'devices' });
  };

  M.refresh = function () { bind(); call(lists.change, { kind: 'devices' }); };

  M.send = function (bytes, ms) {
    if (!out || out.state !== 'connected' || !bytes || !(bytes.length > 0) || bytes.length > MAX_SEND) return false;
    const d = Uint8Array.from(bytes, function (x) { return x & 255; });
    if (d[0] === 0xF0 && !sysex) return false;
    try {
      if (ms > 0) out.send(d, ms); else out.send(d);
    } catch (e) { return false; }
    return true;
  };
  M.canSend = function () { return !!out && out.state === 'connected'; };

  M.inputs = function () { return rows(access && access.inputs, want && want.inputs, function (p) { return bound.get(p.id) === p; }, 'in:'); };
  M.outputs = function () { return rows(access && access.outputs, want && want.out ? [want.out] : [], function (p) { return p === out; }, 'out:'); };
  // what the settings keep of a listed device
  M.ref = function (row) { return { id: row.id, name: row.name, mfr: row.mfr }; };
  // whether a saved device {id, name, mfr} is the one that a row of inputs() / outputs() lists
  M.matches = function (d, row) { return !!d && !!row && same(d, { id: row.id, name: row.name, manufacturer: row.mfr }); };
  M.summary = function () {
    if (!want || !want.enabled) return 'MIDI off';
    if (state !== 'ready') return 'MIDI ' + state;
    const n = bound.size;
    return 'MIDI ' + n + (n === 1 ? ' input' : ' inputs') + (out ? ', out: ' + out.name : '');
  };

  M.onMessage = function (fn) { return sub(lists.msg, fn); };
  M.onRelease = function (fn) { return sub(lists.rel, fn); };
  M.onChange = function (fn) { return sub(lists.change, fn); };
  M.onActivity = function (fn) { return sub(lists.act, fn); };

  // drops the access and every port (for tests; a reload does the same)
  M.forget = function () {
    bound.forEach(function (p) { p.onmidimessage = null; });
    bound.clear();
    fails.clear();
    if (access) access.onstatechange = null;
    access = null; asking = null; out = null; want = null; state = 'idle'; reason = ''; sysex = false; count = 0; last = null;
    Object.keys(lists).forEach(function (k) { lists[k].length = 0; });
  };
})(typeof window !== 'undefined' ? (window.W = window.W || {}) : (global.W = global.W || {}));
