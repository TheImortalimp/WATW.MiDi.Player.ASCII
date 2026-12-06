/* The instrument choices for the rack (pure, no DOM, so Node can test it). The entries come from the preset list of a sound engine,
   an array of {bank, program, name, lsb?, family?} in which bank 128 marks the drum kits (a family is only given for sounds that are
   not General MIDI ones, the others take the family of their program number), or from the General MIDI tables when there is no list.
     W.inst.options(list, drum)      [{prog, bank, lsb, name, family, drum, code}] melodic or drum entries in listing order
     W.inst.filter(opts, text)       the entries that match every word of text (in the name, the family or the code)
     W.inst.find(opts, sel)          index of the entry that a channel set to sel = {prog, bank, lsb} sounds like, or -1
     W.inst.nameOf(opts, drum, sel)  a name for sel, also when the list has no such entry
     W.inst.optionsFor(list, drum)   options() made once per list
     W.inst.channels(S)              the 16 channels as the rack shows them (the file's instrument, the rack's choice, the engine, what is heard)
   Programs are numbered from 1 in the code, like synthesizer displays do; a variation reads bank:program ("8:005").
   A drum kit is written into a file as a program change on the drum channel with bank 0: bank 128 only exists inside SoundFonts. */
(function (W) {
  'use strict';
  const I = W.inst = {};
  const pad3 = function (n) { return ('00' + n).slice(-3); };
  const num = function (v, hi) { v = Math.round(+v); return v >= 0 && v <= hi ? v : 0; };

  const SHORT = { 'Chromatic Percussion': 'Chrom Perc', 'Synth Effects': 'Synth FX', 'Sound Effects': 'Sound FX' };
  // the family as it fits in a list column (10 characters)
  I.short = function (family) { return SHORT[family] || family; };

  const codeOf = function (prog, bank, lsb, drum) {
    if (drum) return 'K' + pad3(prog + 1);
    return bank || lsb ? bank + (lsb ? '.' + lsb : '') + ':' + pad3(prog + 1) : pad3(prog + 1);
  };
  const entry = function (prog, bank, lsb, name, drum, family) {
    const gm = W.gm;
    return { prog: prog, bank: bank, lsb: lsb, name: name, family: drum ? 'Drums' : (family || gm.family(prog)), drum: drum, code: codeOf(prog, bank, lsb, drum) };
  };

  // what a channel can be set to when the engine reports nothing: the General MIDI instruments, or the kits of General MIDI 2
  I.fallback = function (drum) {
    const gm = W.gm, out = [];
    if (drum) Object.keys(gm.kits).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) { out.push(entry(p, 0, 0, gm.kits[p], true)); });
    else gm.names.forEach(function (n, p) { out.push(entry(p, 0, 0, n, false)); });
    return out;
  };

  I.options = function (list, drum) {
    drum = !!drum;
    const out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function (p) {
      if (!p || typeof p.program !== 'number') return;
      const isDrum = p.bank === 128;
      if (isDrum !== drum) return;
      const prog = num(p.program, 127), bank = isDrum ? 0 : num(p.bank, 127), lsb = isDrum ? 0 : num(p.lsb || 0, 127);
      const key = (bank * 128 + lsb) * 128 + prog;
      if (seen[key]) return;
      seen[key] = true;
      out.push(entry(prog, bank, lsb, String(p.name || (drum ? W.gm.kitName(prog) : W.gm.name(prog))), drum, typeof p.family === 'string' ? p.family : ''));
    });
    if (!out.length) return I.fallback(drum);
    out.sort(function (a, b) { return a.prog - b.prog || a.bank - b.bank || a.lsb - b.lsb; });
    return out;
  };

  I.filter = function (opts, text) {
    const words = String(text === undefined || text === null ? '' : text).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return opts;
    return opts.filter(function (o) {
      const hay = (o.name + ' ' + o.family + ' ' + o.code).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
  };

  // an engine that lacks the exact bank plays the same program from bank 0, so that is the second choice
  I.find = function (opts, sel) {
    if (!sel || !(sel.prog >= 0)) return -1;
    const bank = sel.bank || 0, lsb = sel.lsb || 0;
    let plain = -1, other = -1;
    for (let i = 0; i < opts.length; i++) {
      const o = opts[i];
      if (o.prog !== sel.prog) continue;
      if (o.bank === bank && o.lsb === lsb) return i;
      if (o.bank === 0 && o.lsb === 0) { if (plain < 0) plain = i; } else if (other < 0) other = i;
    }
    return plain >= 0 ? plain : other;
  };

  I.nameOf = function (opts, drum, sel) {
    if (!sel || !(sel.prog >= 0)) return '';
    const i = I.find(opts, sel);
    if (i >= 0) return opts[i].name;
    return drum ? W.gm.kitName(sel.prog) : W.gm.name(sel.prog);
  };

  // The entries of an engine's list are made once per list, because the panel asks for them on every frame.
  const made = typeof WeakMap === 'function' ? new WeakMap() : null, plain = { m: null, d: null };
  I.optionsFor = function (list, drum) {
    const key = drum ? 'd' : 'm';
    if (!Array.isArray(list) || !list.length || !made) return plain[key] || (plain[key] = I.fallback(!!drum));
    let c = made.get(list);
    if (!c) { c = {}; made.set(list, c); }
    return c[key] || (c[key] = I.options(list, !!drum));
  };

  // What the song asks for is read once per analysis (S.M is a new object after every edit).
  const asked = typeof WeakMap === 'function' ? new WeakMap() : null;
  function fileInstruments(S) {
    if (!S || !S.doc || !S.doc.song || !W.compose) return [];
    if (!S.M || !asked) return W.compose.instruments(S.doc.song);
    let a = asked.get(S.M);
    if (!a) { a = W.compose.instruments(S.doc.song); asked.set(S.M, a); }
    return a;
  }

  const OFF = { engine: 'auto', prog: -1, bank: 0, lsb: 0 };
  // Every channel as the rack shows it (16 entries):
  //   own     what the file asks for, {prog, bank, lsb, how: 'program' | 'guess' | 'default'}, or null
  //   pin     what the rack was set to, {prog, bank, lsb}, or null for "as the file says"
  //   use     what is heard: the pin, else own
  //   name    the name of use, ownName the name of own ('' when there is none)
  //   used    the channel has notes
  //   engine  the rack's engine choice ('auto', 'sf', 'watw', 'out');  engineId  the engine whose instruments are listed;  via  the engine that plays it now
  //   opts    the instruments that the channel can be set to
  I.channels = function (S) {
    const A = S && S.A && S.A.rack ? S.A : null, ks = S && S.M && S.M.info && S.M.info.channels ? S.M.info.channels : [], exp = fileInstruments(S), out = [];
    for (let c = 0; c < 16; c++) {
      const r = A ? A.rack[c] : OFF, drum = c === 9, k = ks[c] || null;
      const engineId = A ? (r.engine === 'sf' || r.engine === 'watw' ? r.engine : A.engine) : '';
      const opts = I.optionsFor(A && engineId && A.presets ? A.presets(engineId) : null, drum);
      let own = null;
      if (exp[c]) own = { prog: exp[c].prog, bank: exp[c].bank, lsb: exp[c].lsb, how: 'program' };
      else if (k) own = { prog: k.gm, bank: 0, lsb: 0, how: k.src === 'name' || k.src === 'register' ? 'guess' : 'default' };
      const pin = r.prog >= 0 ? { prog: r.prog, bank: r.bank, lsb: r.lsb } : null, use = pin || own;
      out.push({ ch: c, drum: drum, used: !!k, own: own, ownName: own ? I.nameOf(opts, drum, own) : '', pin: pin, use: use,
        name: use ? I.nameOf(opts, drum, use) : '', why: k ? k.reason || '' : '', engine: r.engine, engineId: engineId, via: A && A.routeOf ? A.routeOf(c) : '', opts: opts });
    }
    return out;
  };
})(window.W = window.W || {});
