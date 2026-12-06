/* The EXPORT dialog: save the open document as an .mp3 (rendered with the sound engine) or as a .mid file.
   One dialog, drawn again for each phase: form -> work (MP3 only) -> saved | unsaved | error. The progress bar is updated in place.
   While a render is running, the CANCEL button stops it and goes back to the form; Escape and X stop it and close the dialog.
   The settings keep the format, the bit rate, the ending and the level (exp.format, exp.kbps, exp.tail, exp.level).
   W.exportDialog.open()   .close()   .isOpen()   .phase */
(function (W) {
  'use strict';
  if (typeof document === 'undefined' || !W.ui || !W.exporter) return;
  const ui = W.ui, ST = W.settings, X = W.exporter, fix = ui.fix;
  const XD = W.exportDialog = {};
  const WIDTH = 76, BAR = 50, TEXT = 69;                 // TEXT: the cells left in a row after its three spaces of indent
  const TAILS = [{ v: 0, t: 'none' }, { v: 1, t: '1 s' }, { v: 2, t: '2 s' }, { v: 3, t: '3 s' }, { v: 5, t: '5 s' }, { v: 8, t: '8 s' }];
  const LEVELS = [{ v: 'album', t: 'album ' + X.TARGET + ' LUFS' }, { v: 'raw', t: 'as played' }];
  const STAGE_TEXT = {
    engines: 'Starting the sound engine and loading the SoundFont',
    events: 'Handing the notes to the engine',
    render: 'Playing the piece through the engine, faster than real time',
    measure: 'Measuring the loudness',
    level: 'Setting the loudness to the album level (' + X.TARGET + ' LUFS)',
    encode: 'Encoding the MP3'
  };

  let dlg = null, phase = 'form', name = '', task = null, result = null, saved = null, failure = '', startedAt = 0, ticker = 0;
  let total = 0, stage = '', spin = 0;
  let barEl = null, stageEl = null, timeEl = null, sizeEl = null;

  const live = function () { return !!dlg && !dlg.closed; };
  const dim = function (t) { return { t: t, c: 'u' }; };
  const hot = function (t) { return { t: t, c: 'em' }; };
  const fk = function (w, key) { (w.input || w.el || w).dataset.fk = key; return w; };
  const clip = function (s, n) { s = String(s); return s.length <= n ? s : s.slice(0, n - 1) + '~'; };
  const mmss = function (s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); };
  const bytesText = function (n) { return n < 1e6 ? Math.max(1, Math.round(n / 1000)) + ' KB' : (n / 1e6).toFixed(1) + ' MB'; };
  const nearest = function (list, v) { return list.reduce(function (b, x) { return Math.abs(x.v - v) < Math.abs(b.v - v) ? x : b; }, list[0]).v; };
  const note = function (s, cls) { ui.wrap(s, TEXT).forEach(function (l) { dlg.row('   ', cls ? { t: l, c: cls } : l); }); };
  const format = function () { return ST.get('exp.format') === 'mid' || !(W.offline && W.offline.available) ? 'mid' : 'mp3'; };
  const tailNow = function () { return nearest(TAILS, ST.get('exp.tail')); };
  const levelNow = function () { return ST.get('exp.level') === 'raw' ? 'raw' : 'album'; };
  const heard = function () { return X.audible(W.S).filter(Boolean).length; };
  const signed = function (v) { return (v < 0 ? '-' : '+') + Math.abs(v).toFixed(1); };

  // what the saved page says about the level of the file just made
  function levelNote(r) {
    if (r.silent) return 'The level was not set: there is no sound to measure.';
    if (r.level === 'raw') return 'Level: as played, not changed.';
    const from = signed(r.gainDb) + ' dB (was ' + r.beforeLufs.toFixed(1) + ' LUFS)';
    if (r.reached) return 'Level: ' + from + (r.limitDb >= 0.05 ? ', peaks limited by up to ' + r.limitDb.toFixed(1) + ' dB' : '') + '.';
    return 'Level: ' + from + ', now ' + r.lufs.toFixed(1) + ' LUFS, short of the album level (' + X.TARGET + ' LUFS): ' +
      (r.gainDb >= 23.9 ? 'the piece is very quiet, and 24 dB is the most gain it gets.' : 'more would need the loudest peaks flattened by over 6 dB.');
  }

  // a widget whose text is changed in place; its width is fixed, so that the right border stays where it is
  function slot(len) {
    const el = document.createElement('span');
    el.textContent = fix('', len);
    return { el: el, len: len, set: function (s) { el.textContent = fix(s, len); } };
  }
  function radio(text, on, fn, key, off) {
    const w = ui.item((on ? '(o) ' : '( ) ') + text, 16, fn, { sel: on, aria: text, disabled: !!off });
    w.el.setAttribute('role', 'radio');
    w.el.setAttribute('aria-checked', on ? 'true' : 'false');
    return fk(w, key);
  }

  // ---------------------------------------------------------------- the pages
  function sizeText() {
    const S = W.S;
    try {
      if (format() === 'mid') return 'about ' + bytesText(X.midi(S).length);
      return 'about ' + bytesText(W.mp3.estimate(S.M.dur + tailNow(), ST.get('exp.kbps'))) + ' for ' + mmss(S.M.dur + tailNow());
    } catch (e) { return ''; }
  }

  function pageForm() {
    const S = W.S, fmt = format(), mp3 = fmt === 'mp3', silent = mp3 && heard() === 0, canMp3 = !!(W.offline && W.offline.available);
    dlg.blank();
    dlg.row('   ', 'Save "' + clip(S.title, 52) + '" as');
    dlg.blank();
    dlg.row('   ', radio('MP3 audio', mp3, function () { pick('mp3'); }, 'fmt:mp3', !canMp3), '  ',
      dim(canMp3 ? 'what you hear now, as a recording' : 'needs Web Audio with audio worklets'));
    dlg.row('   ', radio('MIDI file', !mp3, function () { pick('mid'); }, 'fmt:mid'), '  ', dim('the notes as a standard .mid file'));
    dlg.blank();
    const input = ui.input(name, 44, function (v) { name = v; }, { label: 'File name', max: 120, onEnter: function () { go(); } });
    dlg.row('   ', 'File name  ', fk(input, 'name'), mp3 ? ' .mp3' : ' .mid');
    sizeEl = null;
    if (mp3) {
      const kb = ui.choice('Quality', W.mp3.KBPS.map(function (k) { return { v: k, t: k + ' kbps' }; }), ST.get('exp.kbps'), function (v) {
        ST.patch({ exp: { kbps: v } });
        paintSize();
      }, { title: 'Bit rate: more is a larger file and a cleaner sound (left and right keys)' });
      sizeEl = slot(TEXT - 11 - kb.len - 2);
      dlg.row('   ', 'Quality    ', fk(kb, 'kbps'), '  ', sizeEl);
      const tl = ui.choice('Ending', TAILS, tailNow(), function (v) {
        ST.patch({ exp: { tail: v } });
        paintSize();
      }, { title: 'Quiet time after the last note, so that it can ring out (left and right keys)' });
      dlg.row('   ', 'Ending     ', fk(tl, 'tail'), '  ', dim(fix('quiet time after the last note', TEXT - 11 - tl.len - 2)));
      const lv = ui.choice('Level', LEVELS, levelNow(), function (v) {
        ST.patch({ exp: { level: v } });
        render('level');
      }, { title: 'Loudness of the file: the same as the album, or as the engine plays it (left and right keys)' });
      dlg.row('   ', 'Level      ', fk(lv, 'level'), '  ',
        dim(fix(levelNow() === 'album' ? 'evened out to the album\'s ' + X.TARGET + ' LUFS' : 'the engine at full volume, as is', TEXT - 11 - lv.len - 2)));
      const n = X.audible(S).length, h = heard();
      dlg.row('   ', 'Heard      ', h === n ? 'every layer' : { t: h + ' of ' + n + ' layers' + (h ? ' (the muted ones are left out)' : ': everything is muted'), c: h ? undefined : 'em' });
    } else {
      sizeEl = slot(TEXT - 11);
      dlg.row('   ', 'Size       ', sizeEl);
    }
    paintSize();
    dlg.blank();
    if (mp3) {
      note('Playback is paused while the sound is rendered. ' + (levelNow() === 'album'
        ? 'The loudness is then set to ' + X.TARGET + ' LUFS like the album, with a limiter at ' + X.CEILING + ' dBFS, whatever the volume slider says.'
        : 'It is saved as the engine plays it at full volume, whatever the volume slider says.'), 'u');
      dlg.blank();
    }
    dlg.row('   ', fk(ui.button('SAVE', function () { go(); }, { id: 'x-save', disabled: silent, title: 'Render and save (Enter in the name field)' }), 'save'),
      '  ', fk(ui.button('CANCEL', function () { dlg.close('button'); }, { title: 'Close without saving (Escape)' }), 'cancel'));
  }

  function paintSize() { if (sizeEl) sizeEl.set(sizeText()); }

  function pageWork() {
    dlg.blank();
    dlg.row('   ', 'Rendering "' + clip(W.S.title, 40) + '" to MP3');
    dlg.blank();
    stageEl = slot(TEXT);
    barEl = slot(BAR + 7);
    barEl.el.setAttribute('role', 'progressbar');
    barEl.el.setAttribute('aria-label', 'Export progress');
    barEl.el.setAttribute('aria-valuemin', '0');
    barEl.el.setAttribute('aria-valuemax', '100');
    timeEl = slot(TEXT);
    dlg.row('   ', stageEl);
    dlg.row('   ', barEl);
    dlg.row('   ', timeEl);
    dlg.blank();
    dlg.row('   ', fk(ui.button('CANCEL', function () { cancelWork(); }, { title: 'Stop the export and go back to the settings' }), 'cancel'));
    paintWork();
  }

  function paintWork() {
    if (!stageEl) return;
    const pct = Math.max(0, Math.min(100, Math.round(total * 100))), k = Math.round(pct * BAR / 100);
    spin = (spin + 1) % 4;
    stageEl.set('|/-\\'.charAt(spin) + ' ' + (STAGE_TEXT[stage] || 'Working'));
    barEl.set('[' + new Array(k + 1).join('#') + new Array(BAR - k + 1).join('.') + '] ' + ('   ' + pct).slice(-3) + '%');
    barEl.el.setAttribute('aria-valuenow', String(pct));
    timeEl.set(mmss((Date.now() - startedAt) / 1000) + ' elapsed');
  }

  function pageSaved() {
    const r = result;
    dlg.blank();
    dlg.row('   ', hot('Saved'), '  ', clip(saved.name, TEXT - 8));
    if (saved.path) note(saved.path, 'u');
    dlg.blank();
    if (r) {
      note(bytesText(r.bytes.length) + '   ' + mmss(r.seconds) + '   ' + r.kbps + ' kbps   ' +
        (r.lufs === null ? 'silent' : r.lufs.toFixed(1) + ' LUFS   peak ' + (r.peakDb === null ? '-inf' : r.peakDb.toFixed(1)) + ' dBFS'));
      note(levelNote(r), 'u');
      r.warnings.forEach(function (w) { note('Note: ' + w, 'u'); });
    } else note('The notes were written as a standard MIDI file. The project counts as saved now.');
    dlg.blank();
    dlg.row('   ', fk(ui.button('DONE', function () { dlg.close('button'); }), 'done'), '  ', fk(ui.button('EXPORT ANOTHER', function () { again(); }), 'again'));
  }

  function pageUnsaved() {
    dlg.blank();
    dlg.row('   ', hot('Not saved yet'));
    note(failure || 'The Save dialog was closed, so no file was written. The MP3 is ready: ' + bytesText(result.bytes.length) + '.');
    dlg.blank();
    dlg.row('   ', fk(ui.button('SAVE', function () { saveResult(); }, { title: 'Save the finished MP3' }), 'save'), '  ',
      fk(ui.button('BACK', function () { again(); }, { title: 'Back to the options (the finished MP3 is dropped)' }), 'back'), '  ',
      fk(ui.button('CLOSE', function () { dlg.close('button'); }), 'cancel'));
  }

  function pageError() {
    dlg.blank();
    dlg.row('   ', hot('The export failed'));
    note(failure || 'Unknown error');
    dlg.blank();
    dlg.row('   ', fk(ui.button('BACK', function () { again(); }), 'back'), '  ', fk(ui.button('CLOSE', function () { dlg.close('button'); }), 'cancel'));
  }

  // ---------------------------------------------------------------- drawing
  function render(want) {
    if (!live()) return;
    const active = document.activeElement;
    const key = want || (active && dlg.box.contains(active) && active.dataset ? active.dataset.fk || '' : '');
    barEl = stageEl = timeEl = sizeEl = null;
    dlg.reset();
    ({ form: pageForm, work: pageWork, saved: pageSaved, unsaved: pageUnsaved, error: pageError }[phase] || pageForm)();
    dlg.blank();
    dlg.footer();
    let f = null;
    Array.prototype.forEach.call(dlg.box.querySelectorAll('[data-fk]'), function (n) { if (!f && !n.disabled && n.dataset.fk === key) f = n; });
    if (!f) f = dlg.box.querySelector(phase === 'form' ? '[data-fk="name"]' : '[data-fk]:not([disabled])');
    if (f) { f.focus(); if (f.tagName === 'INPUT' && !want) f.select(); }
  }

  function pick(f) {
    ST.patch({ exp: { format: f } });
    render('fmt:' + f);
    ui.say(f === 'mp3' ? 'MP3 audio' : 'MIDI file');
  }

  // ---------------------------------------------------------------- the work
  function again() {
    result = null;
    saved = null;
    failure = '';
    phase = 'form';
    render('name');
  }

  function go() {
    const S = W.S;
    if (!live() || phase !== 'form' || !S.M) return;
    if (!String(name).trim()) name = X.safeName(S.title);
    if (format() === 'mid') { saveMidi(); return; }
    if (heard() === 0) { ui.say('Every layer is muted, so there would be no sound'); return; }
    if (S.playing) S.pause();
    phase = 'work';
    total = 0;
    stage = 'engines';
    startedAt = Date.now();
    result = null;
    render('cancel');
    ticker = setInterval(paintWork, 500);
    ui.say('Rendering the MP3. The Escape key stops it and closes this window.');
    const t = task = X.mp3(S, {
      kbps: ST.get('exp.kbps'), tail: tailNow(), level: levelNow(),
      onProgress: function (f, s) {
        total = f;
        if (s !== stage) { stage = s; ui.say(STAGE_TEXT[s] || ''); }
        paintWork();
      }
    });
    t.promise.then(function (r) {
      if (task !== t) return null;
      task = null;
      clearInterval(ticker);
      ticker = 0;
      result = r;
      return saveResult();
    }, function (e) {
      if (task !== t) return;
      task = null;
      clearInterval(ticker);
      ticker = 0;
      if (e && e.cancelled) return;
      fail((e && e.message) || String(e));
    });
  }

  function saveResult() {
    if (!live() || !result) return Promise.resolve();
    return X.save(result.bytes, name, 'mp3').then(function (r) {
      if (!live()) return;
      failure = '';
      if (r) { saved = r; phase = 'saved'; } else phase = 'unsaved';
      render('done');
      ui.say(r ? 'Saved ' + r.name : 'Not saved yet');
    }, function (e) {
      if (!live()) return;
      failure = 'The file could not be written: ' + ((e && e.message) || e);
      phase = 'unsaved';
      render('save');
      ui.say(failure);
    });
  }

  function saveMidi() {
    const S = W.S;
    let bytes;
    try { bytes = X.midi(S); } catch (e) { fail((e && e.message) || String(e)); return; }
    X.save(bytes, name, 'mid').then(function (r) {
      if (!live()) return;
      if (!r) { ui.say('Not saved'); render('save'); return; }
      X.markSaved(S, bytes);
      result = null;
      saved = r;
      phase = 'saved';
      render('done');
      ui.say('Saved ' + r.name);
    }, function (e) { if (live()) fail('The file could not be written: ' + ((e && e.message) || e)); });
  }

  function fail(msg) {
    failure = msg;
    phase = 'error';
    render('back');
    ui.say('The export failed. ' + msg);
  }

  function cancelWork() {
    if (task) { const t = task; task = null; t.cancel(); }
    clearInterval(ticker);
    ticker = 0;
    if (live() && phase === 'work') { phase = 'form'; render('name'); ui.say('Export cancelled'); }
  }

  function closed() {
    if (task) { const t = task; task = null; t.cancel(); ui.say('Export cancelled'); }
    clearInterval(ticker);
    ticker = 0;
    dlg = null;
    result = saved = null;
    barEl = stageEl = timeEl = sizeEl = null;
  }

  XD.open = function () {
    const S = W.S;
    if (!S || !S.M) return null;
    if (live()) return dlg;
    phase = 'form';
    name = X.safeName(S.title);
    failure = '';
    result = saved = null;
    dlg = ui.dialog({ title: 'Export', width: WIDTH, onClose: closed });
    render('name');
    dlg.o.focus = dlg.box.querySelector('[data-fk="name"]');
    dlg.open();
    ui.say('Export. Choose MP3 or MIDI, then press Save.');
    return dlg;
  };
  XD.close = function () { if (live()) dlg.close('api'); };
  XD.isOpen = live;
  Object.defineProperty(XD, 'phase', { get: function () { return live() ? phase : ''; } });
})(window.W = window.W || {});
