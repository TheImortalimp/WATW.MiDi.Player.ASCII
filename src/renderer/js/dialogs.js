/* The app's dialogs, all drawn as ASCII boxes by dialog.js: confirm, alert, welcome, new project and help.
   Each returns the dialog, or a promise for its answer. The settings and export dialogs live in their own files. */
(function (W) {
  'use strict';
  if (typeof document === 'undefined' || !W.ui) return;
  const ui = W.ui, APP = W.APP, fix = ui.fix, clamp = W.u.clamp;
  const dialogs = W.dialogs = {};

  const baseName = function (p) { return String(p || '').replace(/^.*[\\\/]/, ''); };
  const dirName = function (p) { const m = /^(.*)[\\\/][^\\\/]*$/.exec(String(p || '')); return m ? m[1] : ''; };
  const clipLeft = function (s, n) { return s.length <= n ? s : '~' + s.slice(s.length - n + 1); };
  const later = function (fn, arg) { return function () { fn(arg); }; };

  // ---------------------------------------------------------------- yes / no and a plain notice
  // o: {title, text, yes, no, danger}. Resolves true for yes; Escape and the close button mean no. A dangerous question starts on "no".
  dialogs.confirm = function (o) {
    return new Promise(function (resolve) {
      let done = false, dlg = null;
      const fin = function (v) { if (done) return; done = true; resolve(v); if (dlg) dlg.close('answer'); };
      dlg = ui.dialog({ title: o.title || 'Please confirm', width: 66, onClose: function () { fin(false); } });
      dlg.blank();
      dlg.para(o.text || '');
      dlg.blank();
      const no = ui.button(o.no || 'NO', function () { fin(false); });
      const yes = ui.button(o.yes || 'YES', function () { fin(true); }, { cls: o.danger ? 'danger' : '' });
      dlg.row(yes, '   ', no);
      dlg.blank();
      dlg.o.focus = o.danger ? no : yes;
      dlg.open();
      ui.say((o.title || 'Please confirm') + '. ' + (o.text || ''));
    });
  };

  // o: {title, text, ok}. Resolves when it is closed.
  dialogs.alert = function (o) {
    return new Promise(function (resolve) {
      const dlg = ui.dialog({ title: o.title || 'Notice', width: 66, onClose: function () { resolve(); } });
      dlg.blank();
      dlg.para(o.text || '');
      dlg.blank();
      const ok = ui.button(o.ok || 'OK', function () { dlg.close('ok'); });
      dlg.row(ok);
      dlg.blank();
      dlg.o.focus = ok;
      dlg.open();
      ui.say((o.title || 'Notice') + '. ' + (o.text || ''));
    });
  };

  // ---------------------------------------------------------------- welcome and file loader
  // ctx: {theme, desktop, recents:[{path,name}], samples:[name], open(), create(), settings(), help(),
  //       openRecent(item), openSample(name), setTheme(id), reset() (optional)}
  // A full-screen box that cannot be dismissed: it goes away when a document is loaded.
  dialogs.welcome = function (ctx) {
    const inner = 96, recents = (ctx.recents || []).slice(0, 9), demos = ctx.samples || [];
    const dlg = ui.dialog({ title: APP.name, width: inner + 4, closable: false, full: true });

    const tag = 'v' + APP.version + '  |  public domain, free to share  |  made with GitHub Copilot';
    W.banner.draw({ title: APP.caps, sub: 'play, watch and write MIDI as text', tag: tag }, inner).html(true).split('\n').forEach(function (h) {
      dlg.row({ h: h, len: inner });
    });

    dlg.blank();
    const bOpen = ui.button('OPEN .MID', ctx.open, { title: 'Choose a MIDI file (O)' });
    dlg.row('  ', bOpen, '   ', ui.button('NEW FROM SCRATCH', ctx.create, { title: 'Start an empty project and name it (N)' }),
      '   ', ui.button('SETTINGS', ctx.settings, { title: 'MIDI devices, audio, colours and keys (S)' }),
      '   ', ui.button('HELP', ctx.help, { title: 'Keys and about (?)' }));
    dlg.blank();
    dlg.row('  ', { t: 'or drop a ' + APP.exts.join(' ') + ' file anywhere on this window', c: 'u' });

    // text-less two-colour buttons: left half = the page colour, right half = the text colour of that theme
    dlg.rule('colours');
    dlg.blank();
    dlg.row('  ', ui.swatches(ctx.theme, ctx.setTheme, { big: true }));
    dlg.blank();
    dlg.row('  ', { t: 'pick a colour pair, it is remembered. T steps through them, SHIFT+T goes back.', c: 'u' });

    const keys = { o: ctx.open, n: ctx.create, s: ctx.settings, '?': ctx.help };

    if (ctx.desktop) {
      dlg.rule('recent files');
      if (!recents.length) dlg.row('  ', { t: 'nothing opened yet: the last files you open are listed here', c: 'u' });
      recents.forEach(function (r, i) {
        const name = r.name || baseName(r.path);
        dlg.row('  ', ui.item((i + 1) + '  ' + name, 44, later(ctx.openRecent, r), { title: r.path, aria: 'Open ' + name }), '  ',
          { t: clipLeft(dirName(r.path), 48), c: 'u' });
        keys[String(i + 1)] = later(ctx.openRecent, r);
      });
    }

    if (demos.length) {
      dlg.rule('demo files: twelve elements');
      const half = Math.ceil(demos.length / 2);
      const mk = function (name, i) {
        const letter = String.fromCharCode(97 + i);
        keys[letter] = later(ctx.openSample, name);
        return ui.item(letter + '  ' + name, 46, later(ctx.openSample, name), { title: 'Open the demo ' + name, aria: 'Open the demo ' + name });
      };
      for (let k = 0; k < half; k++) dlg.row('  ', mk(demos[k], k), '  ', demos[k + half] ? mk(demos[k + half], k + half) : '');
    }

    dlg.rule('keys');
    dlg.row('  ', { t: 'O open   N new   S settings   1-9 recent   A-L demos   T colours   ? help', c: 'u' });
    if (!ctx.desktop) dlg.row('  ', { t: 'a browser keeps no recent-file list and has fewer MIDI features; the desktop app has them all', c: 'u' });
    if (ctx.reset) {
      dlg.blank();
      dlg.row('  ', ui.button('RESET SETTINGS', ctx.reset, { cls: 'danger', title: 'Forget the colours, MIDI devices and every other setting' }),
        '  ', { t: 'back to the first-run defaults (asks first)', c: 'u' });
    }

    dlg.keys = keys;
    dlg.o.focus = bOpen;
    dlg.open();
    ui.say('Welcome to ' + APP.name + '. Open a MIDI file, start a new project, or pick a demo.');
    return dlg;
  };

  // ---------------------------------------------------------------- new project
  // init: {title, bpm, meter, root, minor, bars}. Resolves {title, bpm, num, den, sf, mi, bars} or null when cancelled.
  dialogs.newProject = function (init) {
    init = init || {};
    const C = W.compose;
    return new Promise(function (resolve) {
      const v = { title: init.title || 'Untitled', meter: init.meter || '4/4', root: init.root || 0, minor: !!init.minor, bars: init.bars || 32 };
      let done = false, dlg = null, bpm = null;
      const fin = function (r) { if (done) return; done = true; resolve(r); if (dlg) dlg.close('answer'); };
      const create = function () {
        const m = v.meter.split('/');
        fin({
          title: C.cleanTitle(v.title), bpm: clamp(parseInt(bpm.input.value, 10) || 120, 20, 300), num: +m[0], den: +m[1],
          sf: C.sfOf(v.root, v.minor), mi: v.minor ? 1 : 0, bars: v.bars
        });
      };
      dlg = ui.dialog({ title: 'New project', width: 68, onClose: function () { fin(null); } });
      const title = ui.input(v.title, 40, function (s) { v.title = s; }, { label: 'Project title', max: 60, onEnter: function () { create(); } });
      bpm = ui.input(String(init.bpm || 120), 3, null, { label: 'Tempo in beats per minute', numeric: true, max: 3, onEnter: function () { create(); } });
      const meter = ui.choice('Time signature', C.METERS, v.meter, function (x) { v.meter = x; });
      const root = ui.choice('Key', C.KEY_ROOTS.map(function (n, i) { return { v: i, t: n }; }), v.root, function (x) { v.root = x; });
      const mode = ui.choice('Mode', [{ v: false, t: 'major' }, { v: true, t: 'minor' }], v.minor, function (x) { v.minor = x; });
      const bars = ui.choice('Length', [8, 16, 32, 64, 128].map(function (n) { return { v: n, t: n + ' bars' }; }), v.bars, function (x) { v.bars = x; });
      dlg.blank();
      dlg.row('  Title   ', title);
      dlg.row('  Tempo   ', bpm, ' BPM');
      dlg.row('  Meter   ', meter);
      dlg.row('  Key     ', root, ' ', mode);
      dlg.row('  Length  ', bars, { t: '  you can play or draw past it', c: 'u' });
      dlg.blank();
      dlg.row('  ', ui.button('CREATE', create), '   ', ui.button('CANCEL', function () { fin(null); }));
      dlg.blank();
      dlg.row('  ', { t: 'the title is the big banner, the file name and the MIDI name', c: 'u' });
      dlg.o.focus = title;
      dlg.open();
    });
  };

  // ---------------------------------------------------------------- rename
  // Resolves the new title, or null when cancelled.
  dialogs.rename = function (title) {
    const C = W.compose;
    return new Promise(function (resolve) {
      let done = false, dlg = null, inp = null;
      const fin = function (v) { if (done) return; done = true; resolve(v); if (dlg) dlg.close('answer'); };
      const ok = function () { fin(C.cleanTitle(inp.input.value)); };
      dlg = ui.dialog({ title: 'Rename project', width: 68, onClose: function () { fin(null); } });
      inp = ui.input(title || '', 40, null, { label: 'Project title', max: 60, onEnter: ok });
      dlg.blank();
      dlg.row('  Title   ', inp);
      dlg.blank();
      dlg.row('  ', ui.button('RENAME', ok), '   ', ui.button('CANCEL', function () { fin(null); }));
      dlg.blank();
      dlg.o.focus = inp;
      dlg.open();
    });
  };

  // ---------------------------------------------------------------- help and about
  dialogs.help = function () {
    const dlg = ui.dialog({ title: 'Help', width: 90 });
    const kr = function (k1, d1, k2, d2) { return '  ' + fix(k1, 14) + (k2 ? fix(d1, 27) + fix(k2, 15) + d2 : d1); };
    dlg.rule('playing');
    dlg.text(kr('SPACE', 'play / pause', 'HOME', 'back to the start'));
    dlg.text(kr('LEFT RIGHT', 'jump 5 seconds', 'SHIFT+arrows', 'jump 30 seconds'));
    dlg.text(kr('L', 'loop on / off', '+  -', 'volume'));
    dlg.text(kr('0 - 9', 'jump to 0% - 90%', 'T  SHIFT+T', 'next / previous colours'));
    dlg.rule('files and the top menu');
    dlg.text(kr('CTRL+O', 'open a .mid file', 'CTRL+N', 'new project'));
    dlg.text(kr('CTRL+S', 'export .mid or .mp3', '', ''));
    dlg.text('  REFRESH   back to the welcome screen, every setting is kept');
    dlg.text('  RESET     every setting back to the first-run defaults, then the welcome screen');
    dlg.text('  in a web browser CTRL+O, CTRL+N, CTRL+S may belong to the browser: use the buttons');
    dlg.rule('instruments (the INSTRUMENTS button, or I)');
    dlg.text('  choose the instrument and the sound engine of each channel, and hear it at once');
    dlg.text('  a loaded file is not changed (the choice is for listening and for the export);');
    dlg.text('  in a new project the choice is written into the project, UNDO takes it back');
    dlg.text(kr('UP DOWN', 'channel', 'RIGHT LEFT', 'into the list / back'));
    dlg.text(kr('TYPE', 'filter the list', 'ENTER', 'choose and play'));
    dlg.rule('composing: new projects');
    dlg.text(kr('P', 'pencil: click the piano roll', '', ''));
    dlg.text('                to add a note, click a note to delete it');
    dlg.text(kr('R', 'arm recording, then play', 'M', 'metronome click'));
    dlg.text(kr('CTRL+Z', 'undo', 'CTRL+Y', 'redo'));
    dlg.rule('computer keyboard as a piano (the KEYS button, or SETTINGS)');
    dlg.text('  z s x d c v g b h n j m   one octave from the low C    [ and ]   octave down / up');
    dlg.text('  q 2 w 3 e r 5 t 6 y 7 u   the octave above it         letters stop being shortcuts');
    dlg.rule('panels in windows of their own (the W key)');
    dlg.text('  click [W] at the right end of a panel title, or press W and tick the panels:');
    dlg.text('  they open in windows that you can move to a second screen. The sound, the editing');
    dlg.text('  and the file stay here; play, pause, seek, mute and volume work in both');
    dlg.rule('about');
    dlg.text('  ' + APP.name + ' ' + APP.version + '  |  public domain (Unlicense), free to share');
    dlg.text('  ' + APP.repo);
    dlg.text('  made by @TheImortalimp with GitHub Copilot');
    dlg.text('  the open-source parts and their licences are listed in THIRD_PARTY_NOTICES.md');
    dlg.blank();
    const close = ui.button('CLOSE', function () { dlg.close('button'); });
    dlg.row('  ', close);
    dlg.blank();
    dlg.o.focus = close;
    dlg.open();
    return dlg;
  };
})(window.W = window.W || {});
