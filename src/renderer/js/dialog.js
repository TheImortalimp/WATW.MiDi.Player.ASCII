/* ASCII dialogs. A dialog is a box of text lines ("| ... |"); its controls are real <button> and <input> elements that merely look like text,
   so focus, keyboard and screen readers work. Everything takes its colours from the theme variables (see app.css).
     const D = W.ui.dialog({title, width, closable, full, onClose});
     D.row('text', W.ui.button('OK', fn), {t: 'styled', c: 'u'});  D.rule('SECTION');  D.open();
   Widgets are {el, len}: len is the number of character cells the element covers, used to pad the line to the right border. */
(function (W) {
  'use strict';
  if (typeof document === 'undefined') return;
  const ui = W.ui = { stack: [], globalKey: null };

  const el = ui.el = function (tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  const rep = ui.rep = function (c, n) { return n > 0 ? new Array(Math.floor(n) + 1).join(c) : ''; };
  // fixed width text: padded, or clipped with a ~ marker
  const fix = ui.fix = function (s, n) {
    s = String(s);
    return s.length <= n ? s + rep(' ', n - s.length) : (n > 1 ? s.slice(0, n - 1) + '~' : s.slice(0, n));
  };
  ui.say = function (msg) {
    const n = document.getElementById('live');
    if (!n) return;
    n.textContent = '';
    setTimeout(function () { n.textContent = msg; }, 25);
  };
  ui.wrap = function (text, w) {
    const out = [];
    String(text).split('\n').forEach(function (para) {
      let line = '';
      para.split(' ').forEach(function (word) {
        while (word.length > w) { if (line) { out.push(line); line = ''; } out.push(word.slice(0, w)); word = word.slice(w); }
        if (!line) line = word;
        else if (line.length + 1 + word.length <= w) line += ' ' + word;
        else { out.push(line); line = word; }
      });
      out.push(line);
    });
    return out;
  };

  // ---------------------------------------------------------------- widgets
  ui.button = function (label, fn, o) {
    o = o || {};
    const b = el('button', 'btn' + (o.cls ? ' ' + o.cls : ''));
    b.type = 'button';
    const txt = o.plain ? label : '[ ' + label + ' ]';
    b.textContent = txt;
    if (o.title) b.title = o.title;
    if (o.aria) b.setAttribute('aria-label', o.aria);
    if (o.id) b.id = o.id;
    if (o.disabled) b.disabled = true;
    if (fn) b.addEventListener('click', function (e) { fn(e, b); });
    return { el: b, len: txt.length };
  };

  ui.check = function (label, on, fn, o) {
    o = o || {};
    const b = el('button', 'btn chk');
    b.type = 'button';
    b.setAttribute('role', 'checkbox');
    if (o.title) b.title = o.title;
    const draw = function () { b.textContent = (on ? '[x] ' : '[ ] ') + label; b.setAttribute('aria-checked', on ? 'true' : 'false'); };
    draw();
    b.addEventListener('click', function () { on = !on; draw(); if (fn) fn(on); });
    return { el: b, len: label.length + 4 };
  };

  // < value >: a click or the left / right keys step through the values. values: strings or {v, t}
  ui.choice = function (label, values, cur, fn, o) {
    o = o || {};
    const vs = values.map(function (v) { return typeof v === 'object' ? v : { v: v, t: String(v) }; });
    const w = Math.max.apply(null, vs.map(function (v) { return v.t.length; }));
    let i = Math.max(0, vs.findIndex(function (v) { return v.v === cur; }));
    const b = el('button', 'btn cho');
    b.type = 'button';
    if (o.title) b.title = o.title;
    const draw = function () {
      b.textContent = '< ' + fix(vs[i].t, w) + ' >';
      b.setAttribute('aria-label', label + ': ' + vs[i].t + ' (left and right keys change it)');
    };
    const step = function (d) { i = (i + d + vs.length) % vs.length; draw(); if (fn) fn(vs[i].v, i); ui.say(label + ' ' + vs[i].t); };
    draw();
    b.addEventListener('click', function () { step(1); });
    b.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
    });
    return { el: b, len: w + 4, set: function (v) { const k = vs.findIndex(function (x) { return x.v === v; }); if (k >= 0) { i = k; draw(); } } };
  };

  // [ text ]: a text field of a fixed width in cells
  ui.input = function (value, width, fn, o) {
    o = o || {};
    const wrap = el('span', 'inp');
    const inp = el('input');
    inp.type = 'text';
    inp.value = value === undefined || value === null ? '' : String(value);
    inp.maxLength = o.max || width;
    inp.size = width;
    inp.style.width = width + 'ch';
    inp.spellcheck = false;
    inp.autocomplete = 'off';
    if (o.numeric) inp.inputMode = 'decimal';
    inp.setAttribute('aria-label', o.label || 'text');
    if (fn) inp.addEventListener('input', function () { fn(inp.value); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && o.onEnter) { e.preventDefault(); o.onEnter(inp.value); } });
    wrap.appendChild(document.createTextNode('['));
    wrap.appendChild(inp);
    wrap.appendChild(document.createTextNode(']'));
    return { el: wrap, len: width + 2, input: inp };
  };

  // a list item that looks like plain text: a button with a fixed width
  ui.item = function (text, width, fn, o) {
    o = o || {};
    const b = el('button', 'btn item' + (o.sel ? ' sel' : ''));
    b.type = 'button';
    b.textContent = fix(text, width);
    if (o.title) b.title = o.title;
    if (o.aria) b.setAttribute('aria-label', o.aria);
    if (o.disabled) b.disabled = true;
    if (fn) b.addEventListener('click', function (e) { fn(e, b); });
    return { el: b, len: width };
  };

  // the text-less two-colour theme buttons; the current theme is outlined. fn(id) is called on a click. o.big: wider buttons.
  // len is the width in columns (the compact buttons are 2 columns plus a 0.75 gap, the big ones 6 plus 2; see button.sw in app.css)
  ui.swatches = function (cur, fn, o) {
    const T = W.themes, big = !!(o && o.big), wrap = el('span', 'sws');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Colour theme');
    T.list.forEach(function (t) {
      const b = el('button', big ? 'sw big' : 'sw');
      b.type = 'button';
      b.dataset.theme = t.id;
      b.style.background = T.swatch(t.id);
      b.title = t.name + ': ' + t.hint;
      b.setAttribute('aria-label', 'Theme ' + t.name + ', ' + t.hint);
      b.setAttribute('aria-pressed', t.id === cur ? 'true' : 'false');
      b.addEventListener('click', function () { fn(t.id); });
      wrap.appendChild(b);
    });
    return { el: wrap, len: Math.ceil(T.list.length * (big ? 8 : 2.75) - (big ? 2 : 0.75)) };
  };
  // keeps every swatch group on the page in step with the active theme
  ui.markThemes = function (id) {
    const bs = document.querySelectorAll('button.sw');
    for (let i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', bs[i].dataset.theme === id ? 'true' : 'false');
  };

  // ---------------------------------------------------------------- dialogs
  function Dialog(o) {
    this.o = o = o || {};
    this.w = o.width || 72;
    this.inner = this.w - 4;
    this.closable = o.closable !== false;
    this.root = el('div', 'dlg-back' + (o.full ? ' full' : ''));
    this.box = el('div', 'dlg');
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-modal', 'true');
    this.box.setAttribute('aria-label', o.title || 'dialog');
    this.box.style.width = this.w + 'ch';
    this.root.appendChild(this.box);
    this.opened = false;
    this.closed = false;
    this.header();
  }
  const P = Dialog.prototype;

  P.header = function () {
    const D = this, t = D.o.title ? D.o.title.toUpperCase() : '';
    const ln = el('div', 'ln');
    ln.appendChild(document.createTextNode('+- '));
    if (t) { ln.appendChild(el('i', null, ' ' + t + ' ')); ln.appendChild(document.createTextNode(' ')); }
    const left = 3 + (t ? t.length + 3 : 0), right = D.closable && !D.o.full ? 9 : 1;
    ln.appendChild(document.createTextNode(rep('-', D.w - left - right)));
    if (D.closable && !D.o.full) {
      ln.appendChild(document.createTextNode(' '));
      const x = ui.button('X', function () { D.close('button'); }, { aria: 'Close (Escape)', title: 'Close (Escape)' });
      ln.appendChild(x.el);
      ln.appendChild(document.createTextNode(' -'));
    }
    ln.appendChild(document.createTextNode('+'));
    D.box.appendChild(ln);
  };

  P.row = function () {
    const D = this, ln = el('div', 'ln');
    ln.appendChild(document.createTextNode('| '));
    let len = 0;
    const add = function (p) {
      if (p === null || p === undefined || p === false) return;
      if (Array.isArray(p)) { p.forEach(add); return; }
      if (typeof p === 'string') { ln.appendChild(document.createTextNode(p)); len += p.length; }
      else if (p.el) { ln.appendChild(p.el); len += p.len; }
      else if (p.h !== undefined) { const s = el('span', 'ban'); s.innerHTML = p.h; ln.appendChild(s); len += p.len; }
      else if (p.t !== undefined) { ln.appendChild(el(p.c || 'span', null, p.t)); len += p.t.length; }
    };
    Array.prototype.forEach.call(arguments, add);
    ln.appendChild(document.createTextNode(rep(' ', D.inner - len) + ' |'));
    D.box.appendChild(ln);
    return ln;
  };
  P.blank = function () { return this.row(); };
  // one line of text, clipped to the box; cls: 'u' dim, 'i' inverse, 'em' accent
  P.text = function (s, cls) { s = String(s).slice(0, this.inner); return this.row(cls ? { t: s, c: cls } : s); };
  P.para = function (s, cls) { const D = this; ui.wrap(s, D.inner).forEach(function (l) { D.text(l, cls); }); };
  P.rule = function (title) {
    const D = this, ln = el('div', 'ln');
    const t = title ? title.toUpperCase() : '';
    ln.appendChild(document.createTextNode('+-' + (t ? ' ' : '')));
    if (t) { ln.appendChild(el('b', null, ' ' + t + ' ')); ln.appendChild(document.createTextNode(' ')); }
    ln.appendChild(document.createTextNode(rep('-', D.w - 2 - (t ? t.length + 4 : 0) - 1) + '+'));
    D.box.appendChild(ln);
    return ln;
  };
  P.footer = function () {
    const ln = el('div', 'ln');
    ln.appendChild(document.createTextNode('+' + rep('-', this.w - 2) + '+'));
    this.box.appendChild(ln);
    this.sealed = true;
  };
  // removes every line but the header, so a page can be rebuilt in place
  P.reset = function () {
    const keep = this.box.firstChild;
    while (this.box.lastChild !== keep) this.box.removeChild(this.box.lastChild);
    this.sealed = false;
  };

  P.focusables = function () {
    return Array.prototype.filter.call(this.box.querySelectorAll('button, input, select, [tabindex="0"]'), function (e) { return !e.disabled && e.offsetParent !== null; });
  };
  P.focus = function (target) {
    const f = target ? (target.input || target.el || target) : this.focusables()[0];
    if (f && f.focus) {
      f.focus();
      if (f.tagName === 'INPUT' && f.select) f.select();
    }
  };

  P.open = function () {
    const D = this;
    if (D.opened) return D;
    if (!D.sealed) D.footer();
    D.opened = true;
    D.prev = document.activeElement;
    (document.getElementById('layer') || document.body).appendChild(D.root);
    ui.stack.push(D);
    sync();
    D.focus(D.o.focus);
    return D;
  };
  P.close = function (reason) {
    const D = this;
    if (D.closed) return;
    D.closed = true;
    const i = ui.stack.indexOf(D);
    if (i >= 0) ui.stack.splice(i, 1);
    if (D.root.parentNode) D.root.parentNode.removeChild(D.root);
    sync();
    if (D.o.onClose) { try { D.o.onClose(reason || 'api'); } catch (e) { /* a broken handler must not leave the dialog open */ } }
    const top = ui.stack[ui.stack.length - 1];
    const back = D.prev && document.contains(D.prev) ? D.prev : null;
    if (top && !back) top.focus(); else if (back && !back.disabled) { try { back.focus(); } catch (e) { /* element gone */ } }
  };

  ui.dialog = function (o) { return new Dialog(o); };
  ui.top = function () { return ui.stack[ui.stack.length - 1] || null; };
  ui.closeAll = function () { while (ui.stack.length) ui.stack[ui.stack.length - 1].close('all'); };

  // while a dialog is open the page behind it is inert: no focus, no clicks, no keyboard shortcuts
  function sync() {
    const app = document.getElementById('app');
    if (app) { if (ui.stack.length) app.setAttribute('inert', ''); else app.removeAttribute('inert'); }
    ui.stack.forEach(function (d, i) { if (i < ui.stack.length - 1) d.root.setAttribute('inert', ''); else d.root.removeAttribute('inert'); });
  }

  document.addEventListener('keydown', function (e) {
    const D = ui.top();
    if (!D) return;
    const tg = e.target, field = tg && (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA');
    if (e.key === 'Escape') {
      if (D.closable) { e.preventDefault(); D.close('esc'); }
      return;
    }
    // a dialog with its own focus order (two panes, lists) handles Tab, arrows and paging itself; it returns true when it used the key
    if (D.nav && D.nav(e, tg)) { e.preventDefault(); return; }
    if (e.key === 'Tab') {
      const f = D.focusables();
      if (!f.length) { e.preventDefault(); return; }
      const i = f.indexOf(document.activeElement), n = f.length;
      e.preventDefault();
      f[(((i < 0 ? (e.shiftKey ? 0 : -1) : i) + (e.shiftKey ? -1 : 1)) % n + n) % n].focus();
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && tg && tg.tagName === 'BUTTON') {
      const f = D.focusables(), i = f.indexOf(tg);
      if (i >= 0) { e.preventDefault(); f[(i + (e.key === 'ArrowDown' ? 1 : -1) + f.length) % f.length].focus(); }
      return;
    }
    const hot = e.key.length === 1 ? e.key.toLowerCase() : '';
    if (!field && hot && D.keys && !e.ctrlKey && !e.metaKey && !e.altKey && Object.prototype.hasOwnProperty.call(D.keys, hot)) {
      e.preventDefault();
      D.keys[hot](e);
      return;
    }
    if (!field && ui.globalKey && !e.ctrlKey && !e.metaKey && !e.altKey) ui.globalKey(e, true);
  }, true);
})(window.W = window.W || {});
