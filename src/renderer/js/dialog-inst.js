/* The instrument rack: which instrument and which sound engine each of the 16 MIDI channels uses.
   Left the 16 channels, right the engine of the selected channel and the instruments that it can play, with a filter.
   On a loaded file a choice is only for listening (and for the export): the file is never changed, EDIT A COPY takes the choices along.
   On a new project a choice is written into the project as the instrument of the channel, and UNDO takes it back.
   Keys: up and down choose the channel, right enters the list, left comes back, typing in the list filters it, Enter chooses and plays a few notes.
   The page is drawn again from the state of the app (W.inst.channels reads it); only the rows of the list are updated in place, so that the focus
   and the caret of the filter stay where they are while the list scrolls.
   W.instDialog.open(channel)   .close()   .isOpen()   .channel */
(function (W) {
  'use strict';
  if (typeof document === 'undefined' || !W.ui || !W.inst) return;
  const ui = W.ui, I = W.inst, fix = ui.fix, rep = ui.rep;
  const ID = W.instDialog = {};
  const WIDTH = 100, LEFT = 38, NAME = 27, ITEM = 54, VIS = 12, GAP = '  ';
  const ENGINE = { auto: 'Default', sf: 'SoundFont', watw: 'WATW synth', out: 'MIDI output' };
  const TAG = { sf: 'sf  ', watw: 'watw', out: 'out ' };
  const ACTIONS = ['aud', 'own', 'rst', 'done'];

  let dlg = null, ch = 0, lastCh = -1, filter = '', all = [], view = [], top = 0, cur = 0, now = null, wid = { cw: 7, nw: 31 };
  let frame = 0, wake = 0, unsub = [], timers = [], held = [], parts = null;

  const clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };
  const pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  const dim = function (t) { return { t: t, c: 'u' }; };
  const live = function () { return !!dlg && !dlg.closed; };
  const sound = function () { const S = W.S; return S && S.A && S.A.rack ? S.A : null; };
  const editable = function () { const S = W.S; return !!(S && S.edit && S.edit.can()); };
  const fk = function (w, key) { (w.el || w).dataset.fk = key; return w; };
  const engineName = function (id) { return W.audioCore && W.audioCore.ENGINES[id] ? W.audioCore.ENGINES[id].label : (ENGINE[id] || id); };

  // ---------------------------------------------------------------- the list
  function widths() {
    let cw = 4;
    all.forEach(function (o) { if (o.code.length > cw) cw = o.code.length; });
    cw = Math.min(9, cw);
    return { cw: cw, nw: ITEM - 4 - cw - 1 - 1 - 10 };
  }
  // keeps the row of the cursor inside the window of the list
  function fit(center) {
    const max = Math.max(0, view.length - VIS);
    if (cur < top || cur >= top + VIS) top = center ? cur - (VIS >> 1) : (cur < top ? cur : cur - VIS + 1);
    top = clamp(top, 0, max);
  }
  // the cursor goes to the instrument that is heard now, or to the first one
  function home(d) {
    const i = d ? I.find(view, d.use) : -1;
    cur = i >= 0 ? i : 0;
    top = 0;
    fit(true);
  }
  function barChar(r, n) {
    if (n <= VIS) return ' ';
    const len = Math.max(1, Math.round(VIS * VIS / n)), pos = Math.round(top / (n - VIS) * (VIS - len));
    return r >= pos && r < pos + len ? '#' : ':';
  }

  function paintList() {
    if (!live() || !parts || !now) return;
    const n = view.length, heard = I.find(view, now.use);
    for (let r = 0; r < VIS; r++) {
      const b = parts.btns[r], i = top + r, o = view[i];
      parts.bars[r].textContent = barChar(r, n);
      b.disabled = false;
      b.style.textDecoration = '';
      if (!o) {
        b.style.visibility = r === 0 && !n ? '' : 'hidden';
        b.tabIndex = -1;
        b.classList.remove('sel');
        b.removeAttribute('aria-checked');
        b.removeAttribute('aria-posinset');
        b.removeAttribute('aria-label');
        b.title = '';
        if (r === 0 && !n) {
          b.textContent = fix('(nothing matches "' + filter + '")', ITEM);
          b.disabled = true;
          b.style.textDecoration = 'none';
        } else b.textContent = rep(' ', ITEM);
        continue;
      }
      const on = i === heard;
      b.style.visibility = '';
      b.textContent = (on ? '(o) ' : '( ) ') + fix(o.code, wid.cw) + ' ' + fix(o.name, wid.nw) + ' ' + fix(I.short(o.family), 10);
      b.classList.toggle('sel', on);
      b.tabIndex = i === cur ? 0 : -1;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setAttribute('aria-posinset', String(i + 1));
      b.setAttribute('aria-setsize', String(n));
      b.setAttribute('aria-label', o.name + ', ' + o.family + ', code ' + o.code + (on ? ', in use' : ''));
      b.title = o.name + ' (' + o.family + ', ' + o.code + ')';
    }
    parts.count.textContent = fix(n === all.length ? n + (now.drum ? ' kits' : ' sounds') : n + ' of ' + all.length, 12);
  }

  function scroll(d) {
    const n = view.length;
    top = clamp(top + d, 0, Math.max(0, n - VIS));
    cur = clamp(cur, top, top + VIS - 1);
    paintList();
  }
  function move(d, absolute) {
    const n = view.length;
    if (!n) return;
    cur = clamp(absolute ? d : cur + d, 0, n - 1);
    fit(false);
    paintList();
    const b = parts.btns[cur - top];
    if (b) { b.focus(); ui.say(b.getAttribute('aria-label') || ''); }
  }
  function onFilter(v) {
    filter = v;
    view = I.filter(all, filter);
    if (filter.trim()) { cur = 0; top = 0; } else home(now);
    paintList();
  }
  // a letter typed in the list goes to the filter, where it belongs
  function typeFilter(k) {
    const inp = parts && parts.filter;
    if (!inp) return;
    inp.focus();
    inp.value = k === null ? inp.value.slice(0, -1) : (inp.value + k).slice(0, inp.maxLength);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // ---------------------------------------------------------------- what the rack does
  function audition() {
    const A = sound();
    if (!A) return;
    silence();
    const drum = ch === 9, notes = drum ? [36, 42, 38, 42] : [60, 64, 67, 72], c = ch;
    notes.forEach(function (n, i) {
      timers.push(setTimeout(function () { A.liveEvent(0x90, c, n, 96); held.push(n); }, i * 150));
      timers.push(setTimeout(function () {
        A.liveEvent(0x80, c, n, 0);
        const k = held.indexOf(n);
        if (k >= 0) held.splice(k, 1);
      }, i * 150 + (drum ? 110 : 480)));
    });
  }
  function silence() {
    timers.forEach(clearTimeout);
    timers = [];
    const A = sound();
    if (A) held.forEach(function (n) { A.liveEvent(0x80, ch, n, 0); });
    held = [];
  }

  function choose(o) {
    if (!o || !live()) return;
    const S = W.S, A = sound(), sel = { prog: o.prog, bank: o.bank, lsb: o.lsb }, d = I.channels(S)[ch];
    if (editable()) {
      const own = d.own;
      if (!own || own.prog !== sel.prog || own.bank !== sel.bank || own.lsb !== sel.lsb) S.edit.setInstrument(ch, sel);
      if (A && A.rack[ch].prog >= 0) A.setChannel(ch, { prog: -1, bank: 0, lsb: 0 });
    } else if (A) A.setChannel(ch, sel);
    else { ui.say('The sound engine is not running, so this cannot be heard.'); return; }
    audition();
    render('l' + clamp(cur - top, 0, VIS - 1));
    ui.say('Channel ' + (ch + 1) + ': ' + o.name + (editable() ? ', written into the project' : ', for listening'));
  }
  function fileOwn() {
    const A = sound();
    if (!A || A.rack[ch].prog < 0) return;
    A.setChannel(ch, { prog: -1, bank: 0, lsb: 0 });
    render('own');
    ui.say('Channel ' + (ch + 1) + ' plays what the file asks for: ' + (now && now.ownName ? now.ownName : 'nothing'));
  }
  function resetRack() {
    const A = sound();
    if (!A) return;
    silence();
    A.resetRack(false);
    A.refresh();
    render('c' + ch);
    ui.say('Every channel plays what the file asks for, on the default engine');
  }
  function setEngine(v) {
    const A = sound();
    if (!A) return;
    A.setChannel(ch, { engine: v });
    if ((v === 'sf' || v === 'watw') && A.eng[v].state !== 'ready') A.ensure(v).then(soon, soon);
    render('eng');
  }
  function select(c) {
    c = clamp(c, 0, 15);
    if (c === ch) return;
    silence();
    ch = c;
    render('c' + c);
    const d = I.channels(W.S)[c];
    ui.say('Channel ' + (c + 1) + ', ' + (d.use ? d.name : 'no notes') + ', ' + (d.via ? engineName(d.via) : 'no engine'));
  }
  function pick(r) {
    const i = top + r;
    if (!view[i]) return;
    cur = i;
    choose(view[i]);
  }

  // ---------------------------------------------------------------- drawing
  function status(d) {
    const A = sound();
    if (!A) return 'starting the sound engine...';
    const want = d.engine === 'sf' || d.engine === 'watw' ? d.engine : '', e = want ? A.eng[want] : null;
    if (e && e.state === 'loading') return 'loading the ' + e.label + '...';
    if (e && e.state === 'failed') return e.label + ' did not start: ' + e.error;
    if (d.engine === 'out' && d.via !== 'out') return 'no MIDI output is connected: the default engine plays this channel';
    if (!d.via) return 'no engine can play this channel';
    return 'now: ' + (d.name || 'nothing') + (d.pin ? '  (your choice)' : '  (the file)');
  }

  function channelRow(d) {
    const sel = d.ch === ch, name = d.use ? d.name : '(no notes)', tag = TAG[d.via] || '--  ';
    const text = (sel ? '> ' : '  ') + pad2(d.ch + 1) + ' ' + fix(name, NAME) + (d.pin ? '*' : ' ') + ' ' + tag;
    const aria = 'Channel ' + (d.ch + 1) + (d.drum ? ' (drums)' : '') + ': ' + (d.use ? d.name : 'no notes') + (d.via ? ', ' + engineName(d.via) : '') +
      (d.pin ? ', chosen by you' : '') + (sel ? ', selected' : '');
    const w = ui.item(text, LEFT, function () { select(d.ch); }, { sel: sel, aria: aria, title: 'Channel ' + (d.ch + 1) + (d.pin ? ' (* = your choice)' : '') });
    w.el.tabIndex = sel ? 0 : -1;
    if (sel) w.el.setAttribute('aria-current', 'true');
    if (!d.use || (!d.used && !d.pin)) w.el.classList.add('dim');
    return fk(w, 'c' + d.ch);
  }

  function engineValues(d) {
    const v = [{ v: 'auto', t: ENGINE.auto }, { v: 'sf', t: ENGINE.sf }, { v: 'watw', t: ENGINE.watw }];
    if ((W.midiio && W.midiio.canSend && W.midiio.canSend()) || d.engine === 'out') v.push({ v: 'out', t: ENGINE.out });
    return v;
  }

  function listRow(r) {
    const b = ui.item(rep(' ', ITEM), ITEM, function () { pick(r); }, {});
    b.el.setAttribute('role', 'radio');
    b.el.dataset.fk = 'l' + r;
    b.el.dataset.lane = 'list';
    const bar = ui.el('span', 'sb');
    bar.dataset.lane = 'list';
    bar.setAttribute('aria-hidden', 'true');
    bar.addEventListener('click', function () {
      const n = view.length;
      if (n <= VIS) return;
      top = clamp(Math.round(r / (VIS - 1) * (n - VIS)), 0, n - VIS);
      cur = clamp(cur, top, top + VIS - 1);
      paintList();
    });
    parts.btns.push(b.el);
    parts.bars.push(bar);
    return [b, ' ', { el: bar, len: 1 }];
  }

  function hints() {
    const out = [];
    if (editable()) out.push('Your choice is written into the project as the instrument of the channel, from the first beat. UNDO takes it back.');
    else out.push('A loaded file is never changed: your choice is for listening, and the export uses it too. EDIT A COPY takes it along.');
    out.push('Up and down choose the channel, right enters the list, left comes back, typing in the list filters it, Enter chooses and plays a few notes. Sounds are numbered from 1.');
    return out;
  }

  function render(want) {
    if (!live()) return;
    const S = W.S, A = sound(), infos = I.channels(S), d = infos[ch], rack = A ? A.rack : null;
    const a = document.activeElement, mine = !!a && dlg.box.contains(a) && !!a.dataset;
    const key = want || (mine ? a.dataset.fk || '' : '');
    const caret = mine && a.dataset.fk === 'flt' ? [a.selectionStart, a.selectionEnd] : null;
    const fresh = d.opts !== all || ch !== lastCh;
    now = d;
    all = d.opts;
    lastCh = ch;
    view = I.filter(all, filter);
    if (fresh) home(d);
    cur = clamp(cur, 0, Math.max(0, view.length - 1));
    fit(false);
    wid = widths();
    dlg.reset();
    parts = { btns: [], bars: [], count: ui.el('span', 'cnt'), filter: null };

    const head = 'CHANNEL ' + (ch + 1) + (d.drum ? ' - DRUM KITS' : '');
    dlg.row(dim(fix('  CH INSTRUMENT IN USE', LEFT - 4) + 'ENG '), GAP, { t: head, c: 'em' }, dim(fix('  file: ' + (d.ownName || 'nothing'), 56 - head.length)));

    const eng = ui.choice('Engine', engineValues(d), d.engine, setEngine, { title: 'The sound engine that plays this channel. Default is the engine of the SETTINGS' });
    fk(eng, 'eng');
    const flt = ui.input(filter, 20, onFilter, { label: 'Filter the instruments', max: 40 });
    flt.input.dataset.fk = 'flt';
    parts.filter = flt.input;
    const via = d.via ? engineName(d.via) : 'none';

    for (let r = 0; r < 16; r++) {
      const left = channelRow(infos[r]);
      let right;
      if (r === 0) right = ['ENGINE  ', eng, '  ', dim(fix('now: ' + via, 56 - 10 - eng.len))];
      else if (r === 1) right = ['FILTER  ', flt, '  ', { el: parts.count, len: 12 }];
      else if (r === 2) right = [dim(fix('    ' + fix('CODE', wid.cw) + ' ' + fix('NAME', wid.nw) + ' ' + fix('FAMILY', 10), ITEM))];
      else if (r < 15) right = listRow(r - 3);
      else right = [dim(fix(status(d), 56))];
      dlg.row(left, GAP, right);
    }

    dlg.blank();
    const pinned = !!(rack && rack.some(function (x) { return x.prog >= 0 || x.engine !== 'auto'; }));
    dlg.row('  ',
      fk(ui.button('AUDITION', audition, { disabled: !A, title: 'Play a few notes on this channel with the instrument that is set now' }), 'aud'), '  ',
      fk(ui.button("FILE'S OWN", fileOwn, { disabled: !A || editable() || !d.pin, title: 'This channel plays what the file asks for again' }), 'own'), '  ',
      fk(ui.button('RESET RACK', resetRack, { disabled: !pinned, title: 'Every channel plays what the file asks for, on the default engine' }), 'rst'), '  ',
      fk(ui.button('DONE', function () { dlg.close('button'); }, { title: 'Close (Escape)' }), 'done'));
    dlg.blank();
    hints().forEach(function (t) { ui.wrap(t, dlg.inner - 2).forEach(function (l) { dlg.row('  ', dim(l)); }); });
    dlg.blank();
    dlg.footer();
    paintList();
    focusKey(key, caret);
    if (S.touch) S.touch();
  }

  function focusKey(key, caret) {
    let f = null;
    if (/^l\d+$/.test(key) && parts && view.length) f = parts.btns[clamp(cur - top, 0, VIS - 1)];
    else if (key) f = dlg.box.querySelector('[data-fk="' + key + '"]');
    if (!f || f.disabled || f.style.visibility === 'hidden') f = dlg.box.querySelector('[data-fk="c' + ch + '"]');
    if (!f) return;
    f.focus();
    if (f.tagName === 'INPUT' && caret && caret[0] !== null) { try { f.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text field */ } }
  }

  // drawn again once per frame at most, however many things changed together
  function later() {
    if (frame || !live()) return;
    frame = requestAnimationFrame(function () { frame = 0; render(); });
  }
  // an engine says that it is ready a moment before its list of instruments has arrived
  function soon() {
    later();
    if (wake) clearTimeout(wake);
    wake = setTimeout(function () { wake = 0; later(); }, 250);
  }

  // ---------------------------------------------------------------- the keyboard
  // Tab runs through the stops of the dialog: the selected channel, the engine, the filter, the row of the list, the buttons
  function stops() {
    const q = function (key) { return dlg.box.querySelector('[data-fk="' + key + '"]'); };
    const list = view.length && parts ? parts.btns[clamp(cur - top, 0, VIS - 1)] : null;
    return [q('c' + ch), q('eng'), q('flt'), list, q('aud'), q('own'), q('rst'), q('done')].filter(function (e) { return e && !e.disabled; });
  }
  function focusEl(e) {
    if (!e) return;
    e.focus();
    if (e.tagName === 'INPUT' && e.select) e.select();
  }
  function tab(tg, dir) {
    const s = stops();
    if (!s.length) return;
    let i = s.indexOf(tg);
    i = i < 0 ? (dir > 0 ? 0 : s.length - 1) : (i + dir + s.length) % s.length;
    focusEl(s[i]);
  }
  function focusList() {
    if (view.length && parts) focusEl(parts.btns[clamp(cur - top, 0, VIS - 1)]);
  }
  function nav(e, tg) {
    if (!live() || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key, f = tg && tg.dataset && tg.dataset.fk ? tg.dataset.fk : '';
    if (k === 'Tab') { tab(tg, e.shiftKey ? -1 : 1); return true; }
    if (!f) return false;
    const lane = /^c\d+$/.test(f) ? 'c' : /^l\d+$/.test(f) ? 'l' : f;
    if (lane === 'c') {
      if (k === 'ArrowDown' || k === 'ArrowUp') { select(ch + (k === 'ArrowDown' ? 1 : -1)); return true; }
      if (k === 'Home' || k === 'End') { select(k === 'Home' ? 0 : 15); return true; }
      if (k === 'ArrowRight' || k === 'Enter') { focusList(); return true; }
      return false;
    }
    if (lane === 'l') {
      switch (k) {
        case 'ArrowDown': move(1); return true;
        case 'ArrowUp': if (cur > 0) move(-1); else focusEl(parts.filter); return true;
        case 'PageDown': move(VIS); return true;
        case 'PageUp': move(-VIS); return true;
        case 'Home': move(0, true); return true;
        case 'End': move(view.length - 1, true); return true;
        case 'ArrowLeft': focusKey('c' + ch); return true;
        case 'ArrowRight': return true;
        case 'Backspace': typeFilter(null); return true;
        default: break;
      }
      if (k.length === 1 && k !== ' ') { typeFilter(k); return true; }
      return false;
    }
    if (lane === 'flt') {
      if (k === 'ArrowDown' || k === 'Enter') { focusList(); return true; }
      if (k === 'ArrowUp') { focusKey('eng'); return true; }
      return false;
    }
    if (lane === 'eng') {
      if (k === 'ArrowUp') { focusKey('c' + ch); return true; }
      if (k === 'ArrowDown') { focusKey('flt'); return true; }
      return false;
    }
    if (ACTIONS.indexOf(lane) >= 0) {
      if (k === 'ArrowUp') { focusList(); return true; }
      if (k === 'ArrowDown') return true;
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        const on = ACTIONS.map(function (a) { return dlg.box.querySelector('[data-fk="' + a + '"]'); }).filter(function (b) { return b && !b.disabled; });
        const i = on.indexOf(tg);
        if (i >= 0) focusEl(on[(i + (k === 'ArrowRight' ? 1 : on.length - 1)) % on.length]);
        return true;
      }
    }
    return false;
  }

  // ---------------------------------------------------------------- open and close
  function closed() {
    silence();
    unsub.forEach(function (f) { try { f(); } catch (e) { /* already gone */ } });
    unsub = [];
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (wake) { clearTimeout(wake); wake = 0; }
    dlg = null;
    parts = null;
    now = null;
    all = [];
    view = [];
    lastCh = -1;
    if (W.S && W.S.touch) W.S.touch();
  }

  ID.open = function (c) {
    const known = typeof c === 'number' && c >= 0 && c < 16;
    if (live()) { if (known) select(c); return dlg; }
    const S = W.S;
    filter = '';
    all = [];
    ch = known ? c : 0;
    if (!known && S) {
      if (editable()) ch = clamp(S.edit.target, 0, 15);
      else { const first = I.channels(S).filter(function (x) { return x.used; })[0]; if (first) ch = first.ch; }
    }
    dlg = ui.dialog({ title: 'Instrument rack', width: WIDTH, onClose: closed });
    dlg.nav = nav;
    dlg.box.addEventListener('wheel', function (e) {
      const t = e.target && e.target.closest ? e.target.closest('[data-lane="list"], .sb') : null;
      if (!t || view.length <= VIS) return;
      e.preventDefault();
      scroll(e.deltaY > 0 ? 3 : -3);
    }, { passive: false });
    if (S) unsub.push(S.on(function (what) { if (what === 'edit') later(); }));
    if (W.midiio && W.midiio.onChange) unsub.push(W.midiio.onChange(function () { later(); }));
    if (!sound() && W.app && W.app.ensureAudio) W.app.ensureAudio().then(soon, soon);
    render();
    dlg.o.focus = dlg.box.querySelector('[data-fk="c' + ch + '"]');
    dlg.open();
    ui.say('Instrument rack. Channel ' + (ch + 1) + ' is selected. Up and down choose the channel, right enters the list of instruments.');
    return dlg;
  };
  ID.close = function () { if (live()) dlg.close('api'); };
  ID.isOpen = live;
  Object.defineProperty(ID, 'channel', { get: function () { return live() ? ch : -1; } });
})(window.W = window.W || {});
