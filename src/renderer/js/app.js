/* The page itself: the menu and transport above the panels, opening / creating / refreshing / resetting, the keys, drag and drop.
   The parts without a DOM (state, edit, compose, settings, themes) live in their own files; the dialogs are in dialogs.js. */
(function (W) {
  'use strict';
  if (typeof document === 'undefined') return;
  const ui = W.ui, T = W.themes, ST = W.settings, V = W.view, APP = W.APP, C = W.compose, dialogs = W.dialogs, U = W.u, clamp = U.clamp;
  const watw = window.watw || null, desktop = !!(watw && watw.isElectron);
  const $ = function (id) { return document.getElementById(id); };
  const noop = function () {};
  const say = function (m) { ui.say(m); };
  const MAX_BYTES = 64 * 1048576;

  const App = W.app = { desktop: desktop };
  let S = null, E = null, welcome = null, welcomeToken = 0, built = null, audioP = null, wasPlaying = false;
  const B = {};
  let gridC = null, chC = [];

  // ---------------------------------------------------------------- small helpers
  function el(tag, cls, text, id) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    if (id) e.id = id;
    return e;
  }
  const tog = function (b, on) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
  // a button of the header: a mouse click gives the focus back to the page so that SPACE keeps playing and pausing
  function mk(host, label, fn, o) {
    const b = ui.button(label, function (e) { if (e && e.detail > 0) b.el.blur(); fn(e); }, o);
    host.appendChild(b.el);
    return b.el;
  }
  const sep = function (host) { host.appendChild(el('span', 'sep', '|')); };
  function row(host, id, label) {
    const r = el('div', 'mrow', '', id);
    r.setAttribute('role', 'toolbar');
    r.setAttribute('aria-label', label);
    host.appendChild(r);
    return r;
  }
  function fail(title, e) { return dialogs.alert({ title: title, text: (e && e.message) || String(e) }); }
  function fatal(e) {
    const p = el('pre', 'err');
    p.setAttribute('role', 'alert');
    p.textContent = 'WATW MIDI Player could not start: ' + ((e && e.stack) || e);
    document.body.insertBefore(p, document.body.firstChild);
    try { console.error(e); } catch (x) { /* no console */ }
  }

  // ---------------------------------------------------------------- the header
  function buildBar() {
    const bar = $('bar');
    bar.innerHTML = '';
    const inn = el('div', 'in');
    bar.appendChild(inn);

    const m = row(inn, 'menu', 'Menu');
    B.new = mk(m, 'NEW', newProject, { id: 'm-new', title: 'Start a new project from scratch (Ctrl+N)' });
    B.load = mk(m, 'LOAD .MID', openFile, { id: 'm-load', title: 'Load a MIDI file (Ctrl+O)' });
    B.export = mk(m, 'EXPORT', openExport, { id: 'm-export', title: 'Save as a .mid or .mp3 file (Ctrl+S)' });
    sep(m);
    B.dev = mk(m, 'DEVICES', function () { openSettings('midi'); }, { id: 'm-dev', title: 'Choose the MIDI keyboard or controller' });
    B.set = mk(m, 'SETTINGS', function () { openSettings(); }, { id: 'm-set', title: 'Devices, sound, colours and keys (S)' });
    B.inst = mk(m, 'INSTRUMENTS', openRack, { id: 'm-inst', title: 'The instrument and the sound engine of each channel (I)' });
    sep(m);
    B.refresh = mk(m, 'REFRESH', refresh, { id: 'm-refresh', title: 'Back to the welcome screen. Every setting is kept (F5)' });
    B.reset = mk(m, 'RESET', resetAll, { id: 'm-reset', cls: 'danger', title: 'Every setting back to the first-run defaults, then the welcome screen' });
    B.help = mk(m, '?', showHelp, { id: 'm-help', title: 'Keys and about (?)', aria: 'Help' });

    const t = row(inn, 'transport', 'Transport');
    B.rew = mk(t, '[|<]', function () { if (S.M) S.seek(0); }, { id: 't-rew', plain: true, title: 'Back to the start (Home)', aria: 'Back to the start' });
    B.play = mk(t, 'PLAY ', togglePlay, { id: 't-play', title: 'Play or pause (Space)' });
    B.stop = mk(t, 'STOP', stopAll, { id: 't-stop', title: 'Stop and go back to the start' });
    B.loop = mk(t, 'LOOP OFF', function () { S.setLoop(!S.loop); }, { id: 't-loop', title: 'Start again at the end (L)', aria: 'Loop' });
    B.vdn = mk(t, '-', function () { S.setVol(S.vol - 0.05); }, { id: 't-vdn', title: 'Quieter (-)', aria: 'Quieter' });
    t.appendChild(el('span', '', '', 'vol'));
    B.vup = mk(t, '+', function () { S.setVol(S.vol + 0.05); }, { id: 't-vup', title: 'Louder (+)', aria: 'Louder' });
    B.keys = mk(t, 'KEYS', toggleKeys, { id: 't-keys', title: 'Play the computer keyboard like a piano (see HELP)' });
    t.appendChild(ui.swatches(ST.get('theme'), function (id) { ST.set('theme', id); }).el);

    const c = el('div', '', '', 'compose');
    c.hidden = true;
    inn.appendChild(c);
    const cn = row(c, 'c-new', 'Composing'), cf = row(c, 'c-file', 'Editing');
    B.pencil = mk(cn, 'PENCIL', togglePencil, { id: 'c-pencil', title: 'Draw notes in the piano roll (P)' });
    B.rec = mk(cn, 'REC', toggleRec, { id: 'c-rec', title: 'Arm recording: the first note you play starts the take (R)' });
    B.metro = mk(cn, 'METRO', function () { ST.set('play.metronome', !S.metro); }, { id: 'c-metro', title: 'A click on every beat while playing (M)' });
    B.undo = mk(cn, 'UNDO', undo, { id: 'c-undo', title: 'Undo (Ctrl+Z)' });
    B.redo = mk(cn, 'REDO', redo, { id: 'c-redo', title: 'Redo (Ctrl+Y)' });
    cn.appendChild(el('span', 'lab', 'GRID'));
    gridC = ui.choice('Grid', C.GRIDS.map(function (g, i) { return { v: i, t: g.name }; }), E.grid, function (v) { E.grid = v; S.touch(); },
      { title: 'Length of a drawn note, and the grid that drawn and recorded notes snap to' });
    cn.appendChild(gridC.el);
    B.rename = mk(cn, 'RENAME', renameProject, { id: 'c-rename', title: 'Change the title of the project' });
    const channels = function () { return Array.apply(null, Array(16)).map(function (x, i) { return { v: i, t: String(i + 1) }; }); };
    const chOne = function (host) {
      host.appendChild(el('span', 'lab', 'CH'));
      const ch = ui.choice('Channel', channels(), E.target, setChannel, { title: 'The MIDI channel of drawn notes and of everything you play' });
      host.appendChild(ch.el);
      chC.push(ch);
    };
    chOne(cn);
    B.copy = mk(cf, 'EDIT A COPY', editCopy, { id: 'c-copy', title: 'A loaded file is never changed: make an editable copy to draw or record' });
    cf.appendChild(el('span', 'lab', 'a loaded file stays as it is'));
    chOne(cf);

    const seek = el('pre', '', '', 'seek');
    seek.tabIndex = 0;
    seek.setAttribute('role', 'slider');
    seek.setAttribute('aria-label', 'Position in the song');
    inn.appendChild(seek);
    let drag = false;
    seek.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || !S.M) return;
      drag = true;
      try { seek.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events have no pointer to capture */ }
      V.seekAt(e);
    });
    seek.addEventListener('pointermove', function (e) { if (drag) V.seekAt(e, true); });
    const end = function () { drag = false; };
    seek.addEventListener('pointerup', end);
    seek.addEventListener('pointercancel', end);
  }

  function drawVol() { const v = $('vol'); if (v) v.textContent = ui.fix('VOL ' + Math.round(S.vol * 100) + '%', 8); }

  function syncButtons() {
    const has = !!S.M;
    B.play.textContent = '[ ' + (S.playing ? 'PAUSE' : 'PLAY ') + ' ]';
    B.loop.textContent = '[ LOOP ' + (S.loop ? 'ON ' : 'OFF') + ' ]';
    tog(B.loop, S.loop);
    tog(B.keys, ST.get('midi.kbd'));
    B.play.disabled = B.stop.disabled = B.rew.disabled = !has;
    B.export.disabled = !has;
    B.inst.disabled = !has;
    drawVol();
  }

  function syncCompose() {
    const has = !!S.doc, isNew = has && S.doc.kind === 'new';
    $('compose').hidden = !has;
    $('c-new').hidden = !isNew;
    $('c-file').hidden = !has || isNew;
    if (isNew) {
      tog(B.pencil, S.pencil);
      tog(B.rec, !!S.rec);
      tog(B.metro, S.metro);
      B.undo.disabled = !E.undo.length;
      B.redo.disabled = !E.redo.length;
      gridC.set(E.grid);
    }
    chC.forEach(function (c) { c.set(E.target); });
  }

  function syncTitle() {
    document.title = (S.doc ? (S.doc.dirty ? '* ' : '') + S.title + ' - ' : '') + APP.name;
    S.touch();                                           // the seek bar shows the unsaved mark too, and nothing else would draw it again while paused
  }

  // the DEVICES button says what MIDI is doing in its tooltip, and a device that comes or goes is announced
  let midiSig = null;
  function syncMidi() {
    const io = W.midiio;
    if (!B.dev || !io) return;
    const names = function (rows) { return rows.filter(function (r) { return r.active; }).map(function (r) { return r.name; }); };
    const ins = names(io.inputs()), outs = names(io.outputs());
    B.dev.title = 'Choose the MIDI keyboard or controller. ' + io.summary();
    const sig = io.state + '|' + ins.join(',') + '|' + outs.join(',');
    if (midiSig !== null && sig !== midiSig && io.state === 'ready') {
      say(ins.length || outs.length ? 'MIDI: ' + (ins.length ? 'input ' + ins.join(', ') : 'no input') + (outs.length ? '; output ' + outs.join(', ') : '') : 'MIDI: no device is connected');
    }
    midiSig = sig;
  }

  // the slider role of the seek bar is updated a few times a second, not on every frame, so that a screen reader is not flooded
  function syncSlider() {
    const sk = $('seek');
    if (!sk || !S.M) return;
    sk.setAttribute('aria-valuemin', '0');
    sk.setAttribute('aria-valuemax', String(Math.round(S.M.total)));
    sk.setAttribute('aria-valuenow', String(Math.round(S.pos)));
    sk.setAttribute('aria-valuetext', U.fmtT(S.pos, 0) + ' of ' + U.fmtT(S.M.total, 0));
  }

  // ---------------------------------------------------------------- transport and editing commands
  // play and pause are also what a window of its own asks for (popout.js), hence the two halves
  function playNow() {
    if (S.M && !S.playing) ensureAudio().then(function () { S.play(); });
  }
  function pauseNow() {
    if (!S.M || !S.playing) return;
    if (S.rec) E.takeDone(S.A.now());
    S.pause();
  }
  function togglePlay() {
    if (!S.M) return;
    if (S.playing) pauseNow(); else playNow();
  }
  function stopAll() {
    if (!S.M) return;
    if (S.rec) E.takeDone(S.playing ? S.A.now() : undefined);
    S.stop();
  }
  function seekBy(d) { if (S.M) S.seek(S.pos + d); }

  function togglePencil() {
    if (!E.can()) return;
    S.pencil = !S.pencil;
    S.ghost = null;
    syncCompose();
    S.touch();
    // a window of its own only shows the piano roll, the drawing happens in this one
    const back = S.pencil && W.popout.away('roll');
    if (back) W.popout.dock('roll');
    say(S.pencil ? 'Pencil on. ' + (back ? 'The piano roll came back into this window. ' : '') + 'Click to add or delete a note. Drag across the roll for a longer note.' : 'Pencil off. Clicking the piano roll seeks.');
  }
  function toggleRec() {
    if (!E.can()) return;
    const on = E.arm(!S.rec);
    if (on) ensureAudio();
    syncCompose();
    say(on ? 'Recording armed. The first note you play starts the take.' : 'Recording off. The take is in the project.');
  }
  function undo() {
    if (!E.can()) return;
    say(E.undoStep() ? 'Undone' : 'Nothing to undo');
    syncCompose();
  }
  function redo() {
    if (!E.can()) return;
    say(E.redoStep() ? 'Redone' : 'Nothing to redo');
    syncCompose();
  }
  function renameProject() {
    if (!E.can()) return;
    dialogs.rename(S.title).then(function (t) {
      if (t && t !== S.title) { E.rename(t); say('Renamed to ' + t); }
    });
  }
  function editCopy() {
    if (!S.doc || S.doc.kind !== 'file') return;
    const pos = S.pos, doc = E.copy();
    openDoc(doc, true);
    S.seek(pos);
    say('Editing a copy of ' + doc.title + '. The original file is not changed.' + (W.popout.away('roll') ? ' The pencil is on: bring the piano roll back into this window to add notes.' : ''));
  }
  function setChannel(v) {
    E.release();
    ST.set('midi.kbdCh', v);
  }
  function toggleKeys() {
    const on = !ST.get('midi.kbd');
    releaseKeys();
    ST.set('midi.kbd', on);
    say(on ? 'Computer keyboard piano on. Letters play notes; see help for the keys.' : 'Computer keyboard piano off.');
  }
  function cycleTheme(dir) { ST.set('theme', T.cycle(ST.get('theme'), dir)); }

  // ---------------------------------------------------------------- audio (the sound engine is created on the first gesture)
  function ensureAudio() {
    if (audioP) return audioP;
    S.audioInfo = 'silent (visual only)';
    if (!W.audio || !W.audio.init) { audioP = Promise.resolve(false); return audioP; }
    S.audioInfo = 'starting the sound engine...';
    audioP = Promise.resolve().then(function () { return W.audio.init(S, ST.get('audio')); }).then(function () {
      S.A = W.audio;
      S.snap = S.A.makeSnap();
      S.A.setVolume(S.vol);
      if (S.M) { S.A.load(S.M); if (S.pos > 0) S.A.seek(S.pos); }
      return true;
    }).catch(function (e) {
      S.A = W.silent;
      S.audioInfo = 'silent (the sound engine did not start)';
      V.error('The sound engine did not start: ' + ((e && e.message) || e));
      return false;
    });
    return audioP;
  }

  // ---------------------------------------------------------------- opening, creating, leaving documents
  // keep: the copy of a file that was made with EDIT A COPY already has the rack's instruments in it, so only the pins are cleared and the engines stay
  function openDoc(doc, keep) {
    if (S.rec) E.arm(false);
    S.stop();
    ui.closeAll();
    welcome = null;
    S.setDoc(doc);
    S.pencil = doc.kind === 'new';
    S.ghost = null;
    E.resetHistory();
    if (W.audio && W.audio.resetRack) W.audio.resetRack(!!keep);
    S.A.load(S.M);
    $('bar').hidden = false;
    $('wrap').hidden = false;
    const hidden = ST.get('view.hidden'), key = JSON.stringify(hidden);
    if (built !== key || V.rebuild) { V.build(hidden); built = key; } else V.relayout();
    document.documentElement.dataset.kind = doc.kind;
    syncCompose();
    syncButtons();
    syncTitle();
    syncSlider();
    window.scrollTo(0, 0);
    S.touch();
    W.popout.docOpened();
    B.play.focus({ preventScroll: true });
    say('Opened ' + doc.title + (doc.kind === 'new'
      ? (W.popout.away('roll') ? '. The pencil is on: bring the piano roll back into this window to add notes.' : '. The pencil is on: click the piano roll to add notes.')
      : '. Press space to play.'));
  }

  function openBytes(bytes, name, path) {
    let doc;
    try { doc = W.doc.fromBytes(bytes, name, path); } catch (e) { return fail('Cannot open this file', e); }
    openDoc(doc);
  }

  function openFileObject(file) {
    if (file.size > MAX_BYTES) return dialogs.alert({ title: 'File too large', text: '"' + file.name + '" is bigger than 64 MiB, which is far more than a MIDI file.' });
    return file.arrayBuffer().then(function (buf) {
      let p = '';
      if (desktop && watw.pathForFile) { try { p = watw.pathForFile(file) || ''; } catch (e) { p = ''; } }
      if (p && watw.addRecent) Promise.resolve(watw.addRecent(p)).catch(noop);
      openBytes(new Uint8Array(buf), file.name, p);
    }, function (e) { return fail('Cannot read the file', e); });
  }

  let picker = null;
  function pickInBrowser() {
    if (!picker) {
      picker = el('input');
      picker.type = 'file';
      picker.accept = APP.exts.join(',') + ',audio/midi,audio/x-midi';
      picker.hidden = true;
      picker.setAttribute('aria-hidden', 'true');
      picker.tabIndex = -1;
      document.body.appendChild(picker);
      picker.addEventListener('change', function () {
        const f = picker.files && picker.files[0];
        picker.value = '';
        if (f) openFileObject(f);
      });
    }
    picker.click();
  }

  function openFile() {
    guardDirty('load another file').then(function (ok) {
      if (!ok) return;
      if (desktop && watw.openFile) {
        Promise.resolve(watw.openFile()).then(function (f) { if (f) openBytes(f.bytes, f.name, f.path); }, function (e) { fail('Cannot open the file', e); });
      } else pickInBrowser();
    });
  }
  function openPath(path, name) {
    Promise.resolve(watw.readFile(path)).then(function (f) { openBytes(f.bytes, f.name || name, f.path || path); }, function (e) {
      fail('Cannot open ' + (name || path), e).then(function () { if (!S.M) showWelcome(); });
    });
  }
  function openSample(name) {
    fetch('samples/' + encodeURIComponent(name) + '.mid').then(function (r) {
      if (!r.ok) throw new Error('the demo "' + name + '" could not be loaded (' + r.status + ')');
      return r.arrayBuffer();
    }).then(function (buf) { openBytes(new Uint8Array(buf), name + '.mid', ''); }, function (e) { fail('Cannot open the demo', e); });
  }
  // a file the operating system handed to the app (double-click, "open with", a second launch)
  function onExternalOpen(p) {
    if (!p) return;
    guardDirty('open the new file').then(function (ok) {
      if (!ok) return;
      if (typeof p === 'string') openPath(p);
      else if (p.bytes) openBytes(p.bytes, p.name || 'file.mid', p.path || '');
      else if (p.path) openPath(p.path, p.name);
    });
  }

  function newProject() {
    guardDirty('start a new project').then(function (ok) {
      if (!ok) return;
      dialogs.newProject({}).then(function (r) {
        if (!r) return;
        const song = C.create({ title: r.title, bpm: r.bpm, num: r.num, den: r.den, sf: r.sf, mi: r.mi, bars: r.bars });
        openDoc(W.doc.fromSong(song, { title: r.title, kind: 'new', minEnd: r.bars * C.barTicks(song), dirty: true }));
      });
    });
  }

  // asks before anything that would throw away unsaved work; resolves true to go on
  function guardDirty(what) {
    if (!S.doc || !S.doc.dirty) return Promise.resolve(true);
    return dialogs.confirm({
      title: 'Unsaved changes', yes: 'DISCARD', no: 'KEEP EDITING', danger: true,
      text: '"' + S.title + '" has changes that are not saved. Choose KEEP EDITING and use EXPORT to save it first, or DISCARD to ' + what + ' and lose them.'
    });
  }

  // ---------------------------------------------------------------- the welcome screen, REFRESH and RESET
  function showWelcome(msg) {
    const token = ++welcomeToken;
    if (welcome) { try { welcome.close('again'); } catch (e) { /* already gone */ } welcome = null; }
    const finish = function (recents) {
      if (token !== welcomeToken || S.M) return;
      welcome = dialogs.welcome({
        theme: ST.get('theme'), desktop: desktop, recents: recents || [], samples: APP.samples,
        open: openFile, create: newProject, settings: function () { openSettings(); }, help: showHelp,
        openRecent: function (r) { openPath(r.path, r.name); }, openSample: openSample,
        setTheme: function (id) { ST.set('theme', id); }, reset: resetAll
      });
      if (msg) setTimeout(function () { say(msg); }, 120);
    };
    if (desktop && watw.getRecent) Promise.resolve(watw.getRecent()).then(finish, function () { finish([]); });
    else finish([]);
  }

  function goHome(msg) {
    welcomeToken++;
    if (S.rec) E.arm(false);
    S.stop();
    S.closeDoc();
    W.popout.docClosed();
    S.pencil = false;
    S.ghost = null;
    E.resetHistory();
    releaseKeys();
    ui.closeAll();
    $('bar').hidden = true;
    $('wrap').hidden = true;
    document.documentElement.removeAttribute('data-kind');
    syncTitle();
    syncCompose();
    syncButtons();
    window.scrollTo(0, 0);
    showWelcome(msg);
  }

  // REFRESH: the welcome screen again; what is saved is read back, nothing is reset
  function refresh() {
    guardDirty('refresh').then(function (ok) {
      if (!ok) return;
      ST.flush();
      const done = function () { goHome('Refreshed. Every setting is kept.'); };
      ST.load().then(done, done);
    });
  }

  // RESET: every setting (colours, devices, volume, panels, recent files) back to the first-run state, then the welcome screen
  function resetAll() {
    const dirty = S.doc && S.doc.dirty;
    dialogs.confirm({
      title: 'Reset settings', yes: 'RESET', no: 'CANCEL', danger: true,
      text: 'Every setting goes back to the first-run defaults: colours, MIDI devices, volume, panels and the list of recent files.' +
        (dirty ? ' The unsaved changes to "' + S.title + '" are lost too.' : '')
    }).then(function (ok) {
      if (!ok) return;
      ST.reset();
      if (desktop && watw.clearRecent) Promise.resolve(watw.clearRecent()).catch(noop);
      goHome('Settings reset to the first-run defaults.');
    });
  }

  function showHelp() { return dialogs.help(); }
  function openSettings(page) {
    if (W.settingsDialog) W.settingsDialog.open(page);
    else dialogs.alert({ title: 'Settings', text: 'The settings dialog is not part of this build.' });
  }
  function openExport() {
    if (!S.M) return;
    if (W.exportDialog) W.exportDialog.open();
    else dialogs.alert({ title: 'Export', text: 'The export dialog is not part of this build.' });
  }
  function openRack(ch) {
    if (!S.M) return;
    if (W.instDialog) W.instDialog.open(typeof ch === 'number' ? ch : undefined);
    else dialogs.alert({ title: 'Instruments', text: 'The instrument rack is not part of this build.' });
  }
  function openWindows() {
    if (!S.M) return;
    if (W.windowsDialog && W.popout.ready) W.windowsDialog.open();
    else dialogs.alert({ title: 'Windows', text: 'Panels in windows of their own are not part of this build.' });
  }

  // ---------------------------------------------------------------- keys
  // the computer keyboard as a piano, by physical key so that it works on every layout: two rows, an octave each
  const PIANO = { KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11,
    KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23 };
  const down = {};
  function pianoOn(code, n) {
    const note = (ST.get('midi.kbdOct') + 1) * 12 + n;
    if (note < 0 || note > 127) return;
    down[code] = note;
    ensureAudio();
    S.input(0x90, E.target, note, E.vel);
  }
  function pianoOff(code) {
    const note = down[code];
    if (note === undefined) return;
    delete down[code];
    S.input(0x80, E.target, note, 0);
  }
  function releaseKeys() {
    Object.keys(down).forEach(pianoOff);
    if (S && E) E.release();
  }

  function onKeyDown(e) {
    if (e.defaultPrevented || ui.top()) return;
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey, has = !!S.M;
    if (mod) {
      if (e.altKey) return;
      const low = k.toLowerCase();
      if (low === 'o') { e.preventDefault(); openFile(); }
      else if (low === 'n') { e.preventDefault(); newProject(); }
      else if (low === 's' && has) { e.preventDefault(); openExport(); }
      else if (low === 'z' && has && E.can()) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (low === 'y' && has && E.can()) { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    if (k === ' ' || k === 'Enter') {
      if (k === ' ' && tag !== 'BUTTON' && tag !== 'A' && tag !== 'SUMMARY') { e.preventDefault(); togglePlay(); }
      return;
    }
    const piano = has && ST.get('midi.kbd');
    if (piano) {
      const n = PIANO[e.code];
      if (n !== undefined) {
        e.preventDefault();
        if (!e.repeat && down[e.code] === undefined) pianoOn(e.code, n);
        return;
      }
      if (k === '[' || k === ']') {
        e.preventDefault();
        releaseKeys();
        const o = clamp(ST.get('midi.kbdOct') + (k === ']' ? 1 : -1), 0, 8);
        ST.set('midi.kbdOct', o);
        say('Keyboard octave ' + o + ', the lowest key is ' + (has ? S.M.nn((o + 1) * 12) : ''));
        return;
      }
    }
    switch (k) {
      case 'ArrowLeft': if (has) { e.preventDefault(); seekBy(e.shiftKey ? -30 : -5); } return;
      case 'ArrowRight': if (has) { e.preventDefault(); seekBy(e.shiftKey ? 30 : 5); } return;
      case 'Home': if (has) { e.preventDefault(); S.seek(0); } return;
      case 'End': if (has) { e.preventDefault(); S.seek(S.M.total); } return;
      case '+': case '=': e.preventDefault(); S.setVol(S.vol + 0.05); return;
      case '-': case '_': e.preventDefault(); S.setVol(S.vol - 0.05); return;
      case '?': case 'F1': e.preventDefault(); showHelp(); return;
      case 'F5': if (desktop) { e.preventDefault(); refresh(); } return;
      default: break;
    }
    if (piano || k.length !== 1) return; // with the piano on, letters and digits are notes, not shortcuts
    switch (k.toLowerCase()) {
      case 'l': S.setLoop(!S.loop); break;
      case 'm': if (E.can()) ST.set('play.metronome', !S.metro); break;
      case 'p': togglePencil(); break;
      case 'r': toggleRec(); break;
      case 't': cycleTheme(e.shiftKey ? -1 : 1); break;
      case 's': openSettings(); break;
      case 'i': if (has) openRack(); break;
      case 'w': if (has) openWindows(); break;
      default:
        if (has && k >= '0' && k <= '9') S.seek((+k) / 10 * S.M.total);
    }
  }
  // a released key is always let go of, also while a dialog is open or after the piano was switched off
  function onKeyUp(e) {
    if (down[e.code] !== undefined) { e.preventDefault(); pianoOff(e.code); }
  }

  // ---------------------------------------------------------------- drag and drop of files onto the window
  function bindDrop() {
    let depth = 0, veil = null;
    const files = function (e) { const t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; };
    const blocked = function () { const d = ui.top(); return !!d && d !== welcome; };
    const show = function (on) {
      document.body.classList.toggle('dragging', on);
      if (on && !veil) {
        veil = el('div', 'drop');
        veil.setAttribute('aria-hidden', 'true');
        veil.textContent = ['+---------------------------------+', '|                                 |', '|   DROP A .MID FILE TO OPEN IT   |',
          '|                                 |', '+---------------------------------+'].join('\n');
        document.body.appendChild(veil);
      } else if (!on && veil) { veil.remove(); veil = null; }
    };
    window.addEventListener('dragenter', function (e) { if (!files(e)) return; e.preventDefault(); depth++; if (!blocked()) show(true); });
    window.addEventListener('dragover', function (e) {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = blocked() ? 'none' : 'copy';
    });
    window.addEventListener('dragleave', function (e) { if (!files(e)) return; depth = Math.max(0, depth - 1); if (!depth) show(false); });
    window.addEventListener('drop', function (e) {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      show(false);
      if (blocked()) return;
      const list = Array.prototype.slice.call(e.dataTransfer.files || []);
      const f = list.filter(function (x) { return /\.(mid|midi|kar|rmi)$/i.test(x.name); })[0];
      if (!f) { dialogs.alert({ title: 'Not a MIDI file', text: 'Drop a ' + APP.exts.join(' ') + ' file.' }); return; }
      guardDirty('open the dropped file').then(function (ok) { if (ok) openFileObject(f); });
    });
  }

  // ---------------------------------------------------------------- settings and state listeners
  function applyMidi() {
    const m = ST.get('midi');
    E.quant = m.quant;
    if (E.target !== m.kbdCh) { E.release(); E.target = m.kbdCh; }
    if (W.midiio) {
      if (!App.midiHooked && W.midiio.onMessage) {
        App.midiHooked = true;
        W.midiio.onMessage(function (s, c, a, b) { ensureAudio(); S.input(s, c, a, b); });
        W.midiio.onRelease(function () { E.release(); });
        W.midiio.onChange(function () { syncMidi(); });
      }
      W.midiio.apply(m);
    }
    syncButtons();
    syncCompose();
  }

  function onSetting(path, val, reason) {
    const all = path === '*';
    if (all || path === 'theme') {
      const id = ST.get('theme');
      T.apply(id);
      ui.markThemes(id);
      if (reason !== 'load') say('Colours: ' + T.get(id).name);
      S.touch();
    }
    if (all || path === 'audio') {
      const a = ST.get('audio');
      if (Math.abs(a.volume - S.vol) > 1e-6) S.setVol(a.volume);
      if (W.audio && W.audio.configure && S.A === W.audio) W.audio.configure(a);
      drawVol();
    }
    if (all || path === 'play') {
      const p = ST.get('play');
      if (S.loop !== p.loop) S.setLoop(p.loop);
      S.metro = !!p.metronome;
      syncButtons();
      syncCompose();
    }
    if (all || path === 'midi') applyMidi();
    if ((all || path === 'view') && S.M && JSON.stringify(ST.get('view.hidden')) !== built) {
      built = JSON.stringify(ST.get('view.hidden'));
      V.build(ST.get('view.hidden'));
    }
  }

  function onState(what) {
    if (what === 'transport') {
      syncButtons();
      if (ST.get('play.loop') !== S.loop) ST.set('play.loop', S.loop);
      if (!S.playing && S.rec && S.rec.evs.length) E.takeDone();
      if (S.playing !== wasPlaying) {
        wasPlaying = S.playing;
        say(S.playing ? 'Playing' : (S.pos > 0 ? 'Paused' : 'Stopped'));
      }
    } else if (what === 'volume') {
      drawVol();
      if (ST.get('audio.volume') !== S.vol) ST.set('audio.volume', S.vol);
      say('Volume ' + Math.round(S.vol * 100) + ' percent');
    } else if (what === 'edit' || what === 'rec') {
      syncCompose();
      syncTitle();
      if (what === 'edit') W.popout.docEdited();
    } else if (what === 'note') {
      if (E.last) { say(E.last); E.last = ''; }
    }
  }

  // ---------------------------------------------------------------- start
  function bindWindow() {
    window.addEventListener('resize', function () { V.fit(); S.touch(); });
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseKeys);
    window.addEventListener('pagehide', function () { ST.flush(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') ST.flush(); });
    window.addEventListener('beforeunload', function (e) {
      ST.flush();
      // a browser asks before a project that was not exported is lost; the desktop app asks through its own buttons
      if (!desktop && S.doc && S.doc.dirty) { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('error', function (e) {
      V.error((e.message || 'error') + (e.filename ? ' (' + String(e.filename).replace(/^.*[\\\/]/, '') + ':' + e.lineno + ')' : ''));
    });
    window.addEventListener('unhandledrejection', function (e) { V.error('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
    // the sound engine starts with the first real key or click; an event that a script made up is no gesture (and the self-test must stay silent)
    const warm = function (e) {
      if (e && e.isTrusted === false) return;
      document.removeEventListener('pointerdown', warm, true);
      document.removeEventListener('keydown', warm, true);
      ensureAudio();
    };
    document.addEventListener('pointerdown', warm, true);
    document.addEventListener('keydown', warm, true);
    ui.globalKey = function (e) {
      if (e.key === 't' || e.key === 'T') { e.preventDefault(); cycleTheme(e.shiftKey ? -1 : 1); }
    };
    bindDrop();
  }

  function frame(ts) {
    try { V.frame(ts); } catch (e) { V.error('frame: ' + e.message); }
    requestAnimationFrame(frame);
  }

  function start() {
    try {
      T.apply(ST.get('theme'));
      // started as ?panel=...: this page is a window of its own for some panels, and satellite.js runs it
      if (W.satellite && W.satellite.active) { W.satellite.start(); return; }
      S = App.S = W.S = W.makeState();
      E = W.edit.attach(S);
      S.vol = ST.get('audio.volume');
      S.loop = ST.get('play.loop');
      S.metro = ST.get('play.metronome');
      V.init(S);
      W.popout.init(S, { play: playNow, pause: pauseNow, stop: stopAll });
      buildBar();
      bindWindow();
      ST.on(onSetting);
      S.on(onState);
      V.fit();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { V.fit(); });
      applyMidi();
      syncButtons();
      syncCompose();
      syncTitle();
      showWelcome();
      if (desktop && watw.onOpenFile) watw.onOpenFile(onExternalOpen);
      requestAnimationFrame(frame);
      setInterval(function () { S.tick(); }, 250);
      setInterval(syncSlider, 400);
      window.__ready = true;
    } catch (e) { fatal(e); }
  }

  Object.assign(App, { openBytes: function (b, n, p) { return openBytes(b, n, p); }, openSample: openSample, goHome: goHome, refresh: refresh, resetAll: resetAll, openRack: openRack,
    newProject: newProject, ensureAudio: function () { return ensureAudio(); }, cycleTheme: cycleTheme, openDoc: openDoc, onKeyDown: onKeyDown,
    openWindows: openWindows });

  const go = function () { start(); };
  ST.load().then(go, go);
})(window.W = window.W || {});
