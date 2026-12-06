/* The settings dialog: MIDI | AUDIO | LOOK | KEYS, one page at a time.
   Every control writes straight to W.settings (which saves it and tells the app) and the page is drawn again from the settings, so what the
   screen shows is what is stored. A page is also drawn again when a device comes or goes. The keyboard focus survives that through a
   data-fk key on each control. The MIDI monitor is the one thing that is updated in place, because it changes many times a second.
   W.settingsDialog.open(page)   .close()   .isOpen()   .page */
(function (W) {
  'use strict';
  if (typeof document === 'undefined' || !W.ui) return;
  const ui = W.ui, ST = W.settings, T = W.themes, fix = ui.fix;
  const SD = W.settingsDialog = {};
  const WIDTH = 100, MON = 6, NOTE_MS = 650;
  const desktop = !!(window.watw && window.watw.isElectron);
  const MAX_FONT = 512 * 1048576;

  const PAGES = [
    { id: 'midi', label: 'MIDI', key: 'm', hint: 'Keyboards, pads and a hardware synth' },
    { id: 'audio', label: 'AUDIO', key: 'a', hint: 'The sound engine and the SoundFont' },
    { id: 'look', label: 'LOOK', key: 'l', hint: 'Colours and panels' },
    { id: 'keys', label: 'KEYS', key: 'k', hint: 'The computer keyboard as a piano' }
  ];
  const label = function (id) { const p = PAGES.filter(function (x) { return x.id === id; })[0]; return p ? p.label : ''; };

  let dlg = null, page = 'midi', frame = 0, monFrame = 0, poll = 0, busy = '', sinks = null;
  let unsub = [];
  let monEls = [], countEl = null;
  const mon = [];                    // the newest MIDI messages, newest first

  const io = function () { return W.midiio || null; };
  const dim = function (t) { return { t: t, c: 'u' }; };
  const hot = function (t) { return { t: t, c: 'em' }; };
  const live = function () { return !!dlg && !dlg.closed; };
  // marks a control so that the focus can come back to it after the page was drawn again
  const fk = function (w, key) { (w.el || w).dataset.fk = key; return w; };
  const note = function (s, cls) { ui.wrap(s, dlg.inner - 4).forEach(function (l) { dlg.row('    ', cls ? { t: l, c: cls } : l); }); };

  // a check box that says what it did
  function chk(text, on, fn, key, o) {
    o = o || {};
    const w = ui.check(text, on, function (v) { fn(v); ui.say((o.aria || text.trim()) + (v ? ' on' : ' off')); }, { title: o.title });
    w.el.setAttribute('aria-label', o.aria || text.trim());
    return fk(w, key);
  }
  // one of a list of exclusive choices drawn as ( ) / (o)
  function radio(text, width, on, fn, key, o) {
    o = o || {};
    const w = ui.item((on ? '(o) ' : '( ) ') + text, width, fn, { sel: on, title: o.title, aria: o.aria || text });
    w.el.setAttribute('role', 'radio');
    w.el.setAttribute('aria-checked', on ? 'true' : 'false');
    return fk(w, key);
  }

  // ---------------------------------------------------------------- drawing
  function tabs() {
    const parts = ['  '];
    PAGES.forEach(function (p, i) {
      const b = ui.button(p.label, function () { go(p.id); }, { title: p.hint + ' (' + p.key.toUpperCase() + ')' });
      b.el.setAttribute('role', 'tab');
      b.el.setAttribute('aria-selected', p.id === page ? 'true' : 'false');
      b.el.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        go(PAGES[(i + (e.key === 'ArrowRight' ? 1 : PAGES.length - 1)) % PAGES.length].id);
      });
      parts.push(fk(b, 'tab:' + p.id), '  ');
    });
    const ln = dlg.row(parts);
    ln.setAttribute('role', 'tablist');
    ln.setAttribute('aria-label', 'Settings pages');
  }

  function render(want) {
    if (!live()) return;
    const active = document.activeElement;
    const key = want || (active && dlg.box.contains(active) && active.dataset ? active.dataset.fk || '' : '');
    if (poll) { clearInterval(poll); poll = 0; }
    monEls = [];
    countEl = null;
    dlg.reset();
    tabs();
    ({ midi: pageMidi, audio: pageAudio, look: pageLook, keys: pageKeys }[page] || pageMidi)();
    dlg.blank();
    dlg.row('  ', fk(ui.button('CLOSE', function () { dlg.close('button'); }, { title: 'Close (Escape)' }), 'close'));
    dlg.blank();
    dlg.footer();
    focusKey(key);
  }

  function focusKey(key) {
    let f = null;
    Array.prototype.forEach.call(dlg.box.querySelectorAll('[data-fk]'), function (n) {
      if (!f && !n.disabled && (n.dataset.fk === key || (!key && n.dataset.fk === 'tab:' + page))) f = n;
    });
    if (!f) f = tabEl();
    if (f) f.focus();
  }
  function tabEl() {
    let f = null;
    Array.prototype.forEach.call(dlg.box.querySelectorAll('[data-fk]'), function (n) { if (n.dataset.fk === 'tab:' + page) f = n; });
    return f;
  }

  // drawn again once per frame at most, however many settings or devices changed together
  function later() {
    if (frame || !live()) return;
    frame = requestAnimationFrame(function () { frame = 0; render(); });
  }

  function go(id) {
    if (!live() || !PAGES.some(function (p) { return p.id === id; })) return;
    page = id;
    render('tab:' + id);
    ui.say(label(id) + ' settings');
  }

  // ---------------------------------------------------------------- the MIDI page
  function setAll(on) {
    const o = io(), now = o.inputs().filter(function (r) { return r.connected; }).map(o.ref);
    ST.patch({ midi: on ? { inAll: true } : { inAll: false, inputs: now } });
  }
  function setInput(row, on) {
    const o = io(), m = ST.get('midi');
    let list = m.inAll ? o.inputs().filter(function (r) { return r.connected; }).map(o.ref) : m.inputs.slice();
    list = list.filter(function (d) { return !o.matches(d, row); });
    if (on) list.push(o.ref(row));
    ST.patch({ midi: { inAll: false, inputs: list } });
  }
  function setChannel(c, on) {
    const m = ST.get('midi').chMask;
    ST.set('midi.chMask', on ? (m | (1 << c)) : (m & ~(1 << c)));
  }
  function sendTest() {
    const o = io();
    if (!o || !o.canSend()) return;
    const ch = ST.get('midi.kbdCh');
    o.send([0x90 | ch, 60, 96], 0);
    setTimeout(function () { o.send([0x80 | ch, 60, 0], 0); }, NOTE_MS);
    ui.say('Sent middle C to the output device');
  }

  function deviceState(r) {
    if (r.error) return r.error;
    if (!r.connected) return 'unplugged (remembered)';
    return r.active ? 'listening' : 'plugged in, not used';
  }

  function paintMon() {
    monFrame = 0;
    for (let i = 0; i < monEls.length; i++) {
      const r = mon[i], e = monEls[i];
      e.className = r ? '' : 'dim';
      e.textContent = r ? fix(r.text, 42) + '  ' + fix(r.dev, 44) : fix(i === 0 ? 'waiting for a MIDI message: play a key or turn a knob' : '', 88);
    }
    if (countEl) countEl.textContent = fix('messages received since the app started: ' + (io() ? io().count : 0), 88);
  }
  function paintMonLater() { if (!monFrame && live()) monFrame = requestAnimationFrame(paintMon); }

  function pageMidi() {
    const o = io(), m = ST.get('midi');
    dlg.rule('midi devices');
    dlg.blank();
    if (!o) { note('MIDI is not part of this build.'); dlg.blank(); return; }
    const bad = m.enabled && (o.state === 'denied' || o.state === 'failed' || o.state === 'unsupported');
    dlg.row('  ', chk('USE MIDI DEVICES', m.enabled, function (v) { ST.set('midi.enabled', v); }, 'enable',
      { title: 'Listen to MIDI keyboards and pads, and play out to a MIDI device' }), '   ', bad ? hot('MIDI ' + o.state) : dim(o.summary()));
    if (bad) {
      note(o.reason, 'em');
      if (o.state !== 'unsupported') dlg.row('    ', fk(ui.button('TRY AGAIN', function () { o.init({ retry: true }); }, { title: 'Ask for MIDI access again' }), 'retry'));
    }
    if (m.enabled && o.state === 'ready' && m.out && !o.sysex) note('System exclusive messages (patch dumps) are not allowed here, so they are not sent to the output. Notes, controllers and programs work.', 'u');
    dlg.blank();

    dlg.rule('inputs: keyboards and controllers');
    const ins = o.inputs();
    if (!m.enabled) dlg.row('  ', dim('switch MIDI on to see the devices that are plugged in'));
    else if (!ins.length) dlg.row('  ', dim(o.state === 'ready' ? 'no MIDI input is plugged in. A device that you plug in appears here by itself.' : 'the devices are listed as soon as MIDI is ready'));
    else {
      dlg.row('  ', chk('ALL INPUTS, also the ones that are plugged in later', m.inAll, setAll, 'all', { aria: 'Listen to all MIDI inputs' }));
      ins.forEach(function (r) {
        const on = m.inAll ? r.connected : r.saved;
        dlg.row('    ', chk(fix(r.name, 34), on, function (v) { setInput(r, v); }, 'in:' + r.id,
          { aria: 'Listen to ' + r.name, title: r.name + (r.mfr ? ' by ' + r.mfr : '') }), ' ', dim(fix(r.mfr, 18)), ' ', r.error ? hot(fix(deviceState(r), 28)) : dim(fix(deviceState(r), 28)));
      });
    }
    dlg.blank();

    dlg.rule('output: play on a MIDI synth');
    const outs = o.outputs();
    if (!m.enabled) dlg.row('  ', dim('switch MIDI on to see the devices that are plugged in'));
    else {
      dlg.row('  ', radio('NONE: only the built-in sound engine', 60, !m.out, function () { ST.set('midi.out', null); }, 'out:none'));
      outs.forEach(function (r) {
        dlg.row('  ', radio(r.name, 40, r.saved, function () { ST.set('midi.out', o.ref(r)); }, 'out:' + r.id, { aria: 'Play on ' + r.name }), ' ',
          dim(fix(r.mfr, 18)), ' ', r.error ? hot(fix(deviceState(r), 28)) : dim(fix(r.saved ? (r.connected ? 'in use' : 'unplugged (remembered)') : '', 28)));
      });
      if (!outs.length) dlg.row('  ', dim('no MIDI output is plugged in'));
      dlg.row('    ', fk(ui.button('SEND A TEST NOTE', sendTest, { disabled: !o.canSend(), title: 'Sends middle C to the output device' }), 'otest'), '  ',
        dim('channels sent to OUT in the instrument rack play on the output'));
    }
    dlg.blank();

    dlg.rule('what is played');
    const mask = m.chMask;
    for (let from = 0; from < 16; from += 8) {
      const parts = ['  ', from ? '        ' : 'accept  '];
      for (let c = from; c < from + 8; c++) {
        parts.push(chk(fix(String(c + 1), 2), !!((mask >> c) & 1), function (v) { setChannel(c, v); }, 'ch' + c, { aria: 'Accept MIDI channel ' + (c + 1) }), ' ');
      }
      if (!from) parts.push(' ', dim('MIDI channels'));
      dlg.row(parts);
    }
    dlg.row('  ', '        ', fk(ui.button('ALL', function () { ST.set('midi.chMask', 65535); }), 'chall'), ' ', fk(ui.button('NONE', function () { ST.set('midi.chMask', 0); }), 'chnone'));
    const target = ui.choice('Channel that you play into', Array.apply(null, Array(16)).map(function (x, i) { return { v: i, t: String(i + 1) }; }), m.kbdCh,
      function (v) { ST.set('midi.kbdCh', v); }, { title: 'Everything you play goes to this channel: the CH choice in the header' });
    dlg.row('  ', 'play into channel ', fk(target, 'target'), '  ', dim('every key you play, whatever its MIDI channel'));
    dlg.row('  ', chk('snap recorded notes to the grid', m.quant, function (v) { ST.set('midi.quant', v); }, 'quant', { title: 'Recorded notes start on the GRID of the header' }));
    dlg.blank();

    dlg.rule('monitor');
    for (let i = 0; i < MON; i++) {
      const s = document.createElement('span');
      monEls.push(s);
      dlg.row('  ', { el: s, len: 88 });
    }
    countEl = document.createElement('span');
    countEl.className = 'dim';
    dlg.row('  ', { el: countEl, len: 88 });
    paintMon();
  }

  // ---------------------------------------------------------------- the AUDIO page
  function toBuffer(u8) {
    if (u8 instanceof ArrayBuffer) return u8;
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  }
  function loadFont(name, buf) {
    const A = W.audio;
    busy = 'loading ' + name + '...';
    later();
    return A.loadFont(name, buf).then(function (r) {
      busy = '';
      later();
      ui.say('SoundFont loaded: ' + (r && r.name ? r.name : name));
    }, function (e) {
      busy = '';
      later();
      return W.dialogs.alert({ title: 'SoundFont not loaded', text: 'The file "' + name + '" could not be used: ' + ((e && e.message) || e) });
    });
  }
  let picker = null;
  function pickFont() {
    const A = W.audio;
    if (!A || !A.eng || !A.eng.sf.node) {
      W.dialogs.alert({ title: 'SoundFont', text: 'The SoundFont engine is not running (yet). Choose the engine AUTO or SOUNDFONT, wait until the line "Now" names the SoundFont, then try again.' });
      return;
    }
    if (desktop && window.watw.pickSoundFont) {
      Promise.resolve(window.watw.pickSoundFont()).then(function (f) {
        if (f && f.bytes) return loadFont(f.name || 'SoundFont', toBuffer(f.bytes));
      }, function (e) { W.dialogs.alert({ title: 'SoundFont', text: (e && e.message) || String(e) }); });
      return;
    }
    if (!picker) {
      picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = '.sf2,.sf3,.dls';
      picker.hidden = true;
      picker.setAttribute('aria-hidden', 'true');
      picker.tabIndex = -1;
      document.body.appendChild(picker);
      picker.addEventListener('change', function () {
        const f = picker.files && picker.files[0];
        picker.value = '';
        if (!f) return;
        if (f.size > MAX_FONT) { W.dialogs.alert({ title: 'SoundFont', text: '"' + f.name + '" is bigger than 512 MiB.' }); return; }
        f.arrayBuffer().then(function (b) { return loadFont(f.name, b); }, function (e) { W.dialogs.alert({ title: 'SoundFont', text: (e && e.message) || String(e) }); });
      });
    }
    picker.click();
  }

  // three notes of a C major chord on the channel that is played into, to hear what the engine sounds like
  function testSound() {
    const app = W.app;
    if (!app || !app.ensureAudio) return;
    app.ensureAudio().then(function (ok) {
      const A = W.audio;
      if (!ok || !A || !W.S || W.S.A !== A) { ui.say('The sound engine is not running'); return; }
      const ch = ST.get('midi.kbdCh');
      [60, 64, 67].forEach(function (n, i) {
        setTimeout(function () { A.liveEvent(0x90, ch, n, 92); }, i * 110);
        setTimeout(function () { A.liveEvent(0x80, ch, n, 0); }, 800 + i * 110);
      });
      ui.say('Playing a C major chord');
    });
  }

  function engineNote(A, id) {
    const e = A && A.eng ? A.eng[id] : null;
    return e && e.state === 'failed' ? e.label + ': ' + e.error : '';
  }

  function pageAudio() {
    const a = ST.get('audio'), A = W.audio, S = W.S;
    dlg.rule('sound engine');
    dlg.blank();
    const engine = ui.choice('Sound engine', [{ v: 'auto', t: 'AUTO' }, { v: 'watw', t: 'WATW SYNTH' }, { v: 'sf', t: 'SOUNDFONT' }], a.engine,
      function (v) { ST.set('audio.engine', v); }, { title: 'AUTO is the SoundFont, or the WATW synth when the SoundFont cannot be loaded' });
    dlg.row('  Engine    ', fk(engine, 'engine'), '  ', dim('AUTO = the SoundFont, or else the synth'));
    const stat = document.createElement('span');
    dlg.row('  Now       ', { el: stat, len: 82 });
    const paintStatus = function () { stat.textContent = fix(busy || (S && S.audioInfo) || 'sound engine not started', 82); };
    paintStatus();
    poll = setInterval(paintStatus, 400);
    ['sf', 'watw'].forEach(function (id) { const t = engineNote(A, id); if (t) note(t, 'em'); });
    dlg.blank();

    const volumes = [];
    for (let v = 0; v <= 100; v += 5) volumes.push({ v: v, t: v + '%' });
    dlg.row('  Volume    ', fk(ui.choice('Volume', volumes, Math.round(a.volume * 20) * 5, function (v) { ST.set('audio.volume', v / 100); },
      { title: 'The same as the - and + keys' }), 'volume'), '  ', dim('-17 LUFS at 100%, the loudness of the album'));
    dlg.row('  Quality   ', fk(ui.choice('Quality', [{ v: 'full', t: 'FULL' }, { v: 'light', t: 'LIGHT' }], a.quality, function (v) { ST.set('audio.quality', v); },
      { title: 'LIGHT is for slow computers' }), 'quality'), '  ', dim('LIGHT = 48 voices and no reverb or chorus'));
    dlg.row('  Effects   ', chk('reverb and chorus', a.reverb, function (v) { ST.set('audio.reverb', v); }, 'reverb', { title: 'Only with the FULL quality' }));
    dlg.blank();

    dlg.rule('output device');
    if (!sinks) {
      sinks = [];
      if (A && A.sinks) A.sinks().then(function (l) { sinks = l; later(); });
    }
    const named = sinks.filter(function (s) { return s.id && s.id !== 'default'; });
    if (named.length) {
      const list = [{ v: '', t: 'system default' }].concat(named.map(function (s) { return { v: s.id, t: fix(s.label, 48).trim() }; }));
      dlg.row('  ', 'play on  ', fk(ui.choice('Sound output device', list, a.sink, function (v) { ST.set('audio.sink', v); }, { title: 'Where the sound comes out' }), 'sink'));
    } else dlg.row('  ', dim('system default (this system lists no other outputs; the operating system chooses)'));
    dlg.blank();

    dlg.rule('soundfont');
    const sf = A && A.eng ? A.eng.sf : null;
    dlg.row('  ', fk(ui.button('LOAD A SOUNDFONT...', pickFont, { title: 'A .sf2, .sf3 or .dls file replaces the bundled GeneralUser GS until you close the app' }), 'font'), '  ',
      dim(sf && sf.font ? fix('now: ' + sf.font + (sf.nPresets ? ' (' + sf.nPresets + ' presets)' : ''), 66) : 'the bundled GeneralUser GS is loaded with the engine'));
    dlg.row('  ', fk(ui.button('TEST SOUND', testSound, { title: 'Plays a C major chord' }), 'test'), '  ', dim('plays a chord on the channel that you play into'));
    dlg.blank();
    note('A SoundFont is used until the app is closed. The export uses the same one, so what you hear is what you get.', 'u');
  }

  // ---------------------------------------------------------------- the LOOK page
  function pageLook() {
    const cur = ST.get('theme'), t = T.get(cur), V = W.view;
    dlg.rule('colours');
    dlg.blank();
    dlg.row('  ', ui.swatches(cur, function (id) { ST.set('theme', id); }, { big: true }));
    dlg.blank();
    const names = T.list.map(function (x) { return { v: x.id, t: x.name }; });
    dlg.row('  ', fk(ui.choice('Colour theme', names, cur, function (id) { ST.set('theme', id); }, { title: 'T and SHIFT+T do the same anywhere in the app' }), 'theme'), '  ',
      dim(t.hint + ', text contrast ' + (Math.round(T.contrast(t.fg, t.bg) * 10) / 10) + ' : 1'));
    note('The left half of a button is the page colour, the right half the text. The colours are remembered and used in every window.', 'u');
    dlg.blank();

    const ids = V && V.ids && W.panels ? V.ids().filter(function (id) { return W.panels.some(function (d) { return d.id === id; }); }) : [];
    if (!ids.length) return;
    dlg.rule('panels');
    const hidden = ST.get('view.hidden');
    for (let i = 0; i < ids.length; i += 3) {
      const parts = ['  '];
      ids.slice(i, i + 3).forEach(function (id) {
        parts.push(chk(fix(V.label(id), 24), hidden.indexOf(id) < 0, function (v) {
          const h = ST.get('view.hidden').filter(function (x) { return x !== id; });
          if (!v) h.push(id);
          ST.set('view.hidden', h);
        }, 'pn:' + id, { aria: 'Show the panel ' + V.label(id) }), '  ');
      });
      dlg.row(parts);
    }
    dlg.blank();
    dlg.row('  ', dim('a panel that is switched off is not drawn at all, which makes the page lighter'));
    if (W.windowsDialog && W.popout && W.popout.ready && W.S && W.S.M) {
      dlg.blank();
      dlg.row('  ', fk(ui.button('PANELS IN WINDOWS...', function () { W.windowsDialog.open(); }, { title: 'Open panels in windows of their own (W)' }), 'win'),
        '  ', dim('a panel can also go to a second screen'));
    }
  }

  // ---------------------------------------------------------------- the KEYS page
  function pageKeys() {
    const m = ST.get('midi'), c = 'C' + m.kbdOct, c2 = 'B' + (m.kbdOct + 1);
    dlg.rule('computer keyboard as a piano');
    dlg.blank();
    dlg.row('  ', chk('PLAY WITH THE COMPUTER KEYBOARD', m.kbd, function (v) { ST.set('midi.kbd', v); }, 'kbd',
      { title: 'Letters play notes while this is on (the KEYS button in the header)' }), '   ', dim('letters stop being shortcuts while it is on'));
    const oct = [];
    for (let o = 0; o <= 8; o++) oct.push({ v: o, t: 'C' + o });
    dlg.row('  Octave    ', fk(ui.choice('Lowest octave', oct, m.kbdOct, function (v) { ST.set('midi.kbdOct', v); }, { title: 'The [ and ] keys do the same' }), 'oct'),
      '  ', dim('the bottom row starts at ' + c + ', the top row goes up to ' + c2));
    dlg.blank();
    [['      2 3   5 6 7', 'the black keys of the top row'], ['     q w e r t y u', 'the top row: the next octave, C to B'],
      ['      s d   g h j', 'the black keys of the bottom row'], ['     z x c v b n m', 'the bottom row: C to B']].forEach(function (r) {
      dlg.row('  ', fix(r[0], 24), dim(r[1]));
    });
    dlg.blank();
    dlg.row('  ', dim('[ and ] move the octave down and up, anywhere. ? lists every shortcut of the app.'));
    dlg.row('  ', fk(ui.button('SHOW ALL SHORTCUTS', function () { W.dialogs.help(); }), 'help'));
  }

  // ---------------------------------------------------------------- open and close
  function closed() {
    unsub.forEach(function (f) { try { f(); } catch (e) { /* already gone */ } });
    unsub = [];
    if (poll) { clearInterval(poll); poll = 0; }
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (monFrame) { cancelAnimationFrame(monFrame); monFrame = 0; }
    dlg = null;
    monEls = [];
    countEl = null;
  }

  SD.open = function (id) {
    const known = PAGES.some(function (p) { return p.id === id; });
    if (live()) { if (known) go(id); return dlg; }
    page = known ? id : 'midi';
    mon.length = 0;
    busy = '';
    sinks = null;
    dlg = ui.dialog({ title: 'Settings', width: WIDTH, onClose: closed });
    dlg.keys = {};
    PAGES.forEach(function (p) { dlg.keys[p.key] = function () { go(p.id); }; });
    unsub.push(ST.on(function () { later(); }));
    const o = io();
    if (o) {
      unsub.push(o.onChange(function () { if (page === 'midi' || page === 'audio') later(); }));
      unsub.push(o.onActivity(function (a) {
        mon.unshift(a);
        if (mon.length > MON) mon.length = MON;
        if (page === 'midi') paintMonLater();
      }));
    }
    render();
    dlg.o.focus = tabEl();
    dlg.open();
    ui.say('Settings, ' + label(page) + ' page. The left and right keys switch the page.');
    return dlg;
  };
  SD.close = function () { if (live()) dlg.close('api'); };
  SD.isOpen = live;
  Object.defineProperty(SD, 'page', { get: function () { return live() ? page : ''; } });
  SD.pages = PAGES.map(function (p) { return p.id; });
})(window.W = window.W || {});
