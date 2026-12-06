/* Panels, part 1: per-frame preparation, banner, now playing, arrangement map, piano roll, keyboard, layer meters. */
(function (W) {
  'use strict';
  const U = W.u;
  const panels = W.panels = W.panels || [];

  const DR = W.DR = {
    ch: { kick: 'K', frame: 'F', taiko: 'T', drop: 'D', snare: 'S', clap: 'C', shaker: 's', hat: 'h', ohat: 'o', rim: 'r', brush: 'b', tamb: 't', wood: 'w', triangle: '^', ping: 'p' },
    low: { kick: 1, frame: 1, taiko: 1, drop: 1, snare: 1, clap: 1 },
    ab: { kick: 'kic', frame: 'frm', taiko: 'tai', drop: 'drp', snare: 'snr', clap: 'clp', shaker: 'shk', hat: 'hat', ohat: 'ohh', rim: 'rim', brush: 'brs', tamb: 'tmb', wood: 'wod', triangle: 'tri', ping: 'png' }
  };
  const AMB_CH = { wind: 'w', breath: 'b', rain: 'r', thunder: 't', fire: 'f', ocean: 'o', bubbles: 'u', birds: 'i', chimes: 'c', cicada: 'z', cosmic: 'x', dust: 'd' };
  W.AMB_CH = AMB_CH;
  const pad2 = function (n) { return (n < 10 ? '0' : '') + n; };

  // ---------------------------------------------------------------- per-frame preparation
  W.prep = function (S) {
    const M = S.M, pos = S.pos, nl = M.layers.length;
    S.at = M.at(pos);
    S.anySolo = S.solo.some(Boolean);
    S.pressed.fill(0);
    S.chrT.fill(0);
    S.nAct = 0;
    S.nLayAct = 0;
    S.hits.length = 0;
    for (let li = 0; li < nl; li++) {
      const L = M.layers[li];
      S.aud[li] = !S.mute[li] && (!S.anySolo || !!S.solo[li]);
      const a = M.active(L, pos, S.act[li]);
      let tgt = 0;
      for (let q = 0; q < a.length; q++) {
        const k = a[q];
        const vv = L.v[k] / 127;
        tgt += vv * (0.35 + 0.65 * Math.exp(-(pos - L.t[k]) / 0.9));
        if (!L.drums && S.aud[li]) {
          const p = L.p[k];
          if (!S.pressed[p]) S.pressed[p] = li + 1;
          S.chrT[p % 12] += vv;
        }
      }
      if (L.drums && S.aud[li]) {
        for (let k = U.ub(L.t, pos) - 1; k >= 0 && L.t[k] > pos - 0.14; k--) S.hits.push(M.drumMap[L.p[k]] || ('p' + L.p[k]));
      }
      if (S.aud[li]) { S.nAct += a.length; if (a.length) S.nLayAct++; }
      S.lvl[li] = Math.max(Math.min(1, tgt / 2.2), S.lvl[li] * 0.9);
    }
    for (let i = 0; i < 12; i++) S.chr[i] = Math.max(Math.min(1, S.chrT[i] / 3), S.chr[i] * 0.92);
  };

  // ---------------------------------------------------------------- banner
  const FONT = {
    W: ['101', '101', '101', '111', '101'], E: ['111', '100', '110', '100', '111'], A: ['010', '101', '111', '101', '101'],
    T: ['111', '010', '010', '010', '010'], H: ['101', '101', '111', '101', '101'], R: ['110', '101', '110', '101', '101'],
    I: ['111', '010', '010', '010', '111'], N: ['101', '111', '111', '101', '101'], D: ['110', '101', '101', '101', '110'],
    O: ['111', '101', '101', '101', '111']
  };
  function bigWidth(s) {
    let w = 0;
    for (let i = 0; i < s.length; i++) w += (s.charAt(i) === ' ' ? 6 : 6) + 2;
    return w - 2;
  }
  function bigText(r, y, s) {
    let x = Math.floor((r.cols - bigWidth(s)) / 2);
    for (let i = 0; i < s.length; i++) {
      const g = FONT[s.charAt(i)];
      if (g) {
        for (let j = 0; j < 5; j++) for (let k = 0; k < 3; k++) if (g[j].charAt(k) === '1') { r.put(x + k * 2, y + j, '#'); r.put(x + k * 2 + 1, y + j, '#'); }
      }
      x += 8;
    }
  }
  W.bannerHtml = function () {
    const r = new W.Raster(106, 17);
    bigText(r, 1, 'WEATHER AT');
    bigText(r, 7, 'THE WINDOW');
    r.hline(0, 0, 106, '=');
    r.textc(0, 13, 106, 'T W E L V E   E L E M E N T S     -     M I D I   P L A Y B A C K   S O U R C E');
    r.textc(0, 14, 106, 'piano roll . keyboard . tracker . monitor . spectrum . scope . goniometer . graphs');
    r.hline(0, 16, 106, '=');
    const nav = ['now', 'tracks', 'map', 'roll', 'keys', 'meters', 'spectrum', 'scope', 'drums', 'tracker', 'monitor', 'graphs', 'sections', 'readme'];
    let line = 'JUMP: ' + nav.map(function (n) { return '<a href="#p-' + n + '">' + n + '</a>'; }).join('  ');
    return r.html() + '\n' + line;
  };

  // ---------------------------------------------------------------- now playing
  panels.push({
    id: 'now', cols: 106, rows: 16, fps: 12,
    draw: function (r, S) {
      const M = S.M, T = M.trk, a = S.at, pos = S.pos;
      r.box(0, 0, 106, 16, 'NOW PLAYING');
      const ic = W.icons[T.n - 1];
      for (let j = 0; j < 11; j++) r.text(3, 2 + j, ic[j]);
      const x = 33, LW = 105 - x - 1;
      const tx = function (y, s, st) { r.text(x, y, s, st || 0, LW); };
      tx(2, ' ' + pad2(T.n) + '  ' + T.name.toUpperCase() + ' ', 1);
      r.text(x + 20, 2, T.stem + '  |  mp3 ' + U.fmtT(T.mp3, 1), 2, LW - 20);
      tx(4, 'KEY ' + T.key + '  TEMPO ' + a.bpm.toFixed(1) + ' bpm (' + T.bpm_min.toFixed(1) + '-' + T.bpm_max.toFixed(1) + ')  METER ' + T.bpb + '/4  SUBDIV ' + T.subdiv + '  SWING ' + T.swing);
      const sec = M.sections[a.si];
      tx(5, 'SECTION ' + pad2(a.si + 1) + '/' + pad2(M.sections.length) + '  ' + sec.label);
      tx(6, '        bars ' + (sec.b0 + 1) + '-' + (sec.b0 + sec.bars) + '  dyn ' + sec.dyn[0].toFixed(2) + '>' + sec.dyn[1].toFixed(2) + (sec.key ? '  key ' + sec.key : '  key (track)'), 2);
      tx(7, 'BAR ' + U.lpad(a.bar + 1, 3) + '/' + T.nbars + '  BEAT ' + (a.inBar + 1) + '.' + Math.floor(a.frac * T.subdiv + 1) + '    TIME ' + U.fmtT(pos, 1) + ' / ' + U.fmtT(M.dur, 1) + '  (+' + T.tail + ' s tail)');
      const pf = Math.max(0, Math.min(1, pos / M.total));
      r.text(x, 8, '[', 0); r.hbar(x + 1, 8, 58, pf, '#', '.'); r.text(x + 59, 8, '] ' + U.lpad(Math.floor(pf * 100), 3) + '%');
      const c = a.ci >= 0 ? M.chords[a.ci] : null, nx = a.ci >= 0 ? M.chords[a.ci + 1] : null;
      r.text(x, 9, 'CHORD', 0);
      r.text(x + 6, 9, ' ' + (c ? c.name : '-') + ' ', 1);
      r.text(x + 6 + (c ? c.name.length : 1) + 3, 9, c ? '(' + c.tok + ', bass ' + M.pcName(c.bass) + ')' : '', 0, 20);
      r.text(x + 40, 9, nx ? 'NEXT ' + nx.name + ' in ' + Math.max(0, nx.t0 - pos).toFixed(1) + ' s' : 'NEXT -', 0, LW - 40);
      tx(10, 'SCALE ' + T.scale.map(function (pc) { return M.pcName(pc); }).join(' '), 2);
      tx(11, 'PROG  ' + (T.progs[sec.prog] ? T.progs[sec.prog].text : ''), 2);
      const names = [];
      for (let li = 0; li < M.layers.length; li++) {
        if (M.layers[li].drums || !S.aud[li]) continue;
        const ac = S.act[li];
        for (let q = 0; q < ac.length; q++) names.push(M.layers[li].p[ac[q]]);
      }
      names.sort(function (p, q) { return p - q; });
      const seen = {}, uniq = [];
      names.forEach(function (p) { if (!seen[p]) { seen[p] = 1; uniq.push(p); } });
      let ns = uniq.slice(0, 14).map(function (p) { return M.nn(p); }).join(' ');
      if (uniq.length > 14) ns += ' +' + (uniq.length - 14);
      tx(12, 'SOUNDING ' + U.lpad(S.nAct, 2) + ' notes / ' + S.nLayAct + ' layers   ' + ns);
      tx(13, 'DRUM HITS ' + (S.hits.length ? S.hits.join(' ') : '-'));
      const cue = M.amb.filter(function (q) { return pos >= q.t0 && pos < q.t1; });
      tx(14, 'AMBIENCE ' + (cue.length ? cue.map(function (q) { return q.kind + ' ' + q.level.toFixed(0) + ' dB'; }).join(', ') : 'none') + '   MASTER ' + sgn(S.masterDb(pos)) + ' dB');
    }
  });
  function sgn(x) { return (x >= 0 ? '+' : '') + x.toFixed(1); }

  // ---------------------------------------------------------------- arrangement map
  const MAP_X = 12, MAP_W = 92;
  function mapData(S) {
    const M = S.M;
    if (S._map && S._map.M === M) return S._map;
    const grid = M.layers.map(function (L) {
      const g = new Float32Array(MAP_W);
      for (let k = 0; k < L.n; k++) g[Math.min(MAP_W - 1, Math.floor(L.t[k] / M.total * MAP_W))]++;
      let mx = 0;
      for (let c = 0; c < MAP_W; c++) if (g[c] > mx) mx = g[c];
      for (let c = 0; c < MAP_W; c++) g[c] = mx ? Math.pow(g[c] / mx, 0.6) : 0;
      return g;
    });
    S._map = { M: M, grid: grid };
    return S._map;
  }
  panels.push({
    id: 'map', cols: 106, rows: function (S) { return S.M.layers.length + 6; }, fps: 8,
    draw: function (r, S) {
      const M = S.M, nl = M.layers.length, md = mapData(S), H = nl + 6;
      r.box(0, 0, 106, H, 'ARRANGEMENT MAP  (note density per layer; click to seek; grey = still to come)');
      for (let m = 0; m * 60 < M.total; m++) {
        const c = MAP_X + Math.floor(m * 60 / M.total * MAP_W), lab = m + ':00';
        if (c + lab.length <= 105) r.text(c, 1, lab, 2);
      }
      const ph = Math.min(MAP_W - 1, Math.floor(S.pos / M.total * MAP_W));
      for (let li = 0; li < nl; li++) {
        const L = M.layers[li], y = 2 + li;
        r.text(1, y, L.glyph + ' ' + L.id.slice(0, 8), S.aud[li] ? 0 : 2);
        for (let c = 0; c < MAP_W; c++) {
          const ch = W.dens(md.grid[li][c]);
          if (ch !== ' ') r.put(MAP_X + c, y, ch, c > ph ? 2 : 0);
        }
      }
      let y = 2 + nl;
      r.text(1, y, '~ ambience', 0);
      M.amb.forEach(function (a) {
        const c0 = Math.floor(a.t0 / M.total * MAP_W), c1 = Math.max(c0, Math.min(MAP_W - 1, Math.floor(a.t1 / M.total * MAP_W)));
        const k = AMB_CH[a.kind] || '?';
        for (let c = c0; c <= c1; c++) r.put(MAP_X + c, y, c === c0 ? k.toUpperCase() : k, c > ph ? 2 : 0);
      });
      y++;
      r.text(1, y, '# sections', 0);
      M.sections.forEach(function (s) {
        const c = Math.floor(s.t0 / M.total * MAP_W);
        r.put(MAP_X + c, y, '|');
        const lab = String(s.i + 1);
        const nextC = Math.floor(s.t1 / M.total * MAP_W);
        if (nextC - c > lab.length + 1) r.text(MAP_X + c + 1, y, lab);
      });
      const kinds = {};
      M.amb.forEach(function (a) { kinds[a.kind] = 1; });
      r.text(1, H - 2, 'ambience key: ' + Object.keys(kinds).map(function (k) { return (AMB_CH[k] || '?') + '=' + k; }).join('  '), 2);
      r.restyle(MAP_X + ph, 1, 1, nl + 3, 1);
    },
    click: function (col, row, ev, S) {
      if (col >= MAP_X && col < MAP_X + MAP_W) S.seek((col - MAP_X + 0.5) / MAP_W * S.M.total);
    }
  });

  // ---------------------------------------------------------------- piano roll
  const RX = 7, RWID = 97, NR = 30, BEFORE = 3, SPAN = 16;
  panels.push({
    id: 'roll', cols: 106, rows: 42, fps: 30,
    draw: function (r, S) {
      const M = S.M, pos = S.pos, nl = M.layers.length, t0 = pos - BEFORE, t1 = t0 + SPAN, cps = RWID / SPAN;
      let mn = 127, mx = 0;
      for (let li = 0; li < nl; li++) {
        const L = M.layers[li];
        if (L.drums || !S.aud[li]) continue;
        const i1 = U.lb(L.t, t1);
        for (let k = U.lb(L.t, t0 - L.maxdur); k < i1; k++) {
          if (L.t[k] + L.du[k] < t0) continue;
          if (L.p[k] < mn) mn = L.p[k];
          if (L.p[k] > mx) mx = L.p[k];
        }
      }
      const R = S.roll;
      if (mx >= mn) {
        const tlo = mn - 2, thi = mx + 2;
        if (R.lo === null) { R.lo = tlo; R.hi = thi; }
        else { R.lo += (tlo - R.lo) * 0.1; R.hi += (thi - R.hi) * 0.1; }
      } else if (R.lo === null) { R.lo = M.layers[0].lo - 2; R.hi = M.layers[0].hi + 2; }
      let lo = Math.round(R.lo), hi = Math.round(R.hi);
      while (hi - lo + 1 < NR) { if (lo > 21) lo--; if (hi - lo + 1 < NR && hi < 108) hi++; if (lo <= 21 && hi >= 108) break; }
      const spr = Math.max(1, Math.ceil((hi - lo + 1) / NR));
      const base = lo - Math.floor((NR * spr - (hi - lo + 1)) / 2);
      const Y0 = 2;
      const rowOf = function (p) { return NR - 1 - Math.floor((p - base) / spr); };

      r.box(0, 0, 106, 42, 'PIANO ROLL  (' + SPAN + ' s window; playhead at ' + BEFORE + ' s; ' + spr + ' semitone' + (spr > 1 ? 's' : '') + ' per row; click to seek)');
      let leg = '';
      for (let li = 0; li < nl; li++) { const L = M.layers[li]; leg += L.glyph + L.id.slice(0, 5) + ' '; }
      r.text(2, 1, leg.slice(0, 102), 0);

      for (let j = 0; j < NR; j++) {
        const pl = base + (NR - 1 - j) * spr;
        for (let q = 0; q < spr; q++) if ((pl + q) % 12 === 0 && pl + q >= 0 && pl + q < 128) r.textr(1, Y0 + j, 4, M.nn(pl + q), 0);
      }
      r.vline(5, Y0, NR, '|', 2);

      // bar lines
      const b0 = Math.max(0, Math.floor(M.beatAt(t0) / M.bpb)), b1 = Math.min(M.trk.nbars, Math.ceil(M.beatAt(t1) / M.bpb));
      const vlo = Y0, vhi = 2 + NR + 5;
      for (let b = b0; b <= b1; b++) {
        const x = RX + Math.round((M.barTime(b) - t0) * cps);
        if (x < RX || x >= RX + RWID) continue;
        for (let y = vlo; y <= vhi; y++) if (r.get(x, y) === 32) r.put(x, y, ':', 2);
      }

      // notes: last layer first so the lead sits on top
      const vcol = new Uint8Array(RWID);
      const perc = [];
      for (let li = nl - 1; li >= 0; li--) {
        if (!S.aud[li]) continue;
        const L = M.layers[li];
        const i1 = U.lb(L.t, t1);
        for (let k = U.lb(L.t, t0 - L.maxdur); k < i1; k++) {
          const tn = L.t[k], te = tn + L.du[k];
          if (te < t0) continue;
          const xa = RX + Math.round((tn - t0) * cps);
          if (tn >= t0 && xa >= RX && xa < RX + RWID && L.v[k] > vcol[xa - RX]) vcol[xa - RX] = L.v[k];
          if (L.drums) { if (tn >= t0) perc.push(xa, M.drumMap[L.p[k]] || '?'); continue; }
          const y = Y0 + rowOf(L.p[k]);
          if (y < Y0 || y >= Y0 + NR) continue;
          const xb = Math.max(xa, RX + Math.round((te - t0) * cps) - 1);
          const live = tn <= pos && te > pos;
          for (let x = Math.max(RX, xa); x <= Math.min(RX + RWID - 1, xb); x++) {
            r.put(x, y, x === xa ? L.glyph : '-', live ? 1 : 0);
          }
        }
      }
      // velocity lane
      const VY = Y0 + NR;
      r.text(1, VY, 'vel', 0);
      r.text(1, VY + 1, '127', 2);
      for (let x = 0; x < RWID; x++) if (vcol[x]) r.vbar(RX + x, VY, 4, vcol[x] / 127, '#', 0, '.:+*');
      // percussion lane
      const PY = VY + 4;
      r.text(1, PY, 'perc', 0);
      for (let q = 0; q < perc.length; q += 2) {
        const nm = perc[q + 1];
        if (nm !== '?' && perc[q] >= RX && perc[q] < RX + RWID) r.put(perc[q], DR.low[nm] ? PY : PY + 1, DR.ch[nm] || '*', 0);
      }
      // chord ribbon
      const CY = PY + 2;
      r.text(1, CY, 'chord', 0);
      for (let ci = Math.max(0, M.chordAt(t0)); ci < M.chords.length; ci++) {
        const c = M.chords[ci];
        if (c.t0 > t1) break;
        const x = RX + Math.round((c.t0 - t0) * cps);
        const xe = Math.min(RX + RWID, RX + Math.round((c.t1 - t0) * cps));
        const live = c.t0 <= pos && pos < c.t1;
        if (x >= RX && x < RX + RWID) { r.put(x, CY, '|', live ? 1 : 0); r.put(x, CY + 1, '|', live ? 1 : 0); }
        const room = xe - Math.max(x, RX) - 1;
        if (room > 0) {
          r.text(Math.max(x, RX) + 1, CY, c.name, live ? 1 : 0, room);
          r.text(Math.max(x, RX) + 1, CY + 1, c.tok, 2, room);
        }
      }
      // ruler
      const RY = CY + 2;
      for (let s = Math.ceil(t0); s <= t1; s++) {
        const x = RX + Math.round((s - t0) * cps);
        if (x < RX || x >= RX + RWID) continue;
        if (s % 4 === 0) { r.put(x, RY, '+'); r.text(x + 1, RY, U.fmtT(s, 0), 2, RX + RWID - x - 1); }
        else r.put(x, RY, '.', 2);
      }
      // playhead
      const px = RX + Math.round(BEFORE * cps);
      for (let y = Y0; y <= RY; y++) if (r.get(px, y) === 32 || r.get(px, y) === 58) r.put(px, y, '|', 0);
    },
    click: function (col, row, ev, S) {
      if (col >= RX && col < RX + RWID) S.seek(S.pos - BEFORE + (col - RX + 0.5) / (RWID / SPAN));
    }
  });

  // ---------------------------------------------------------------- keyboard
  const WHITE = { 0: 1, 2: 1, 4: 1, 5: 1, 7: 1, 9: 1, 11: 1 };
  const KB = (function () {
    const wi = {};
    let n = 0;
    for (let p = 21; p <= 108; p++) if (WHITE[p % 12]) wi[p] = n++;
    return wi;
  })();
  panels.push({
    id: 'keys', cols: 106, rows: 9, fps: 30,
    draw: function (r, S) {
      const M = S.M;
      r.box(0, 0, 106, 9, 'KEYBOARD  (A0-C8; pressed keys inverse; letter = layer glyph)');
      // base white keys
      for (let p = 21; p <= 108; p++) {
        if (!WHITE[p % 12]) continue;
        const a = 1 + 2 * KB[p];
        const blackLeft = p > 21 && !WHITE[(p - 1) % 12];
        for (let y = 1; y <= 5; y++) {
          const bc = (y <= 3 && blackLeft) ? '#' : '|';
          r.put(a, y, bc);
        }
      }
      r.put(105, 0, '+');
      for (let p = 21; p <= 108; p++) {
        const lv = S.pressed[p];
        if (!lv) continue;
        const g = M.layers[lv - 1].glyph;
        if (WHITE[p % 12]) {
          const a = 1 + 2 * KB[p];
          const blackLeft = p > 21 && !WHITE[(p - 1) % 12];
          for (let y = 1; y <= 5; y++) {
            if (!(y <= 3 && blackLeft)) r.put(a, y, y === 5 ? g : ' ', 1);
            r.put(a + 1, y, y === 5 ? g : ' ', 1);
          }
        } else {
          const a = 1 + 2 * KB[p + 1];
          for (let y = 1; y <= 3; y++) r.put(a, y, y === 3 ? g : '#', 1);
        }
      }
      for (let p = 24; p <= 108; p += 12) {
        const a = 1 + 2 * KB[p];
        r.text(a, 6, 'C' + (p / 12 - 1), 2);
      }
      r.text(1, 7, 'range of the music: ' + M.nn(Math.min.apply(null, M.layers.filter(function (L) { return !L.drums; }).map(function (L) { return L.lo; }))) + ' to ' +
        M.nn(Math.max.apply(null, M.layers.filter(function (L) { return !L.drums; }).map(function (L) { return L.hi; }))) + '    middle C = C4 (MIDI 60)', 2);
    }
  });

  // ---------------------------------------------------------------- layer meters
  panels.push({
    id: 'meters', cols: 106, rows: function (S) { return S.M.layers.length + 6; }, fps: 20,
    draw: function (r, S) {
      const M = S.M, nl = M.layers.length, H = nl + 6, T = M.trk;
      r.box(0, 0, 106, H, 'LAYERS  (MIDI-driven meters; [M] mute, [S] solo: click)');
      r.text(1, 1, ' M  S  g  id       voice      gain   pan   level' + ' '.repeat(26) + 'on/total  range', 2);
      for (let li = 0; li < nl; li++) {
        const L = M.layers[li], y = 2 + li;
        r.text(1, y, '[M]', S.mute[li] ? 1 : 0);
        r.text(4, y, '[S]', S.solo[li] ? 1 : 0);
        r.text(8, y, L.glyph, S.aud[li] ? 0 : 2);
        r.text(10, y, U.pad(L.id, 8) + ' ' + U.pad(L.voice, 10) + U.lpad((L.gain >= 0 ? '+' : '') + L.gain.toFixed(1), 5) + ' ' + U.lpad(L.pan.toFixed(2), 5), S.aud[li] ? 0 : 2);
        const lv = S.lvl[li];
        r.text(42, y, '[', 0);
        r.hbar(43, y, 40, lv, '#', '.', S.aud[li] ? 0 : 2);
        r.text(83, y, ']', 0);
        r.text(85, y, U.lpad(S.act[li].length, 2) + '/' + U.pad(L.n, 5));
        r.text(95, y, L.drums ? 'perc' : M.nn(L.lo) + '-' + M.nn(L.hi), 2);
      }
      const m = T.master;
      r.text(1, H - 3, 'master: hp 28 Hz | eq ' + m.eq.map(function (e) { return e[0] + 'Hz ' + (e[1] > 0 ? '+' : '') + e[1] + 'dB'; }).join(', ') + ' | comp ' + m.comp[0] + ' dB ' + m.comp[1] + ':1 | hall ' + m.hall_rt + ' s room ' + m.room_rt + ' s' + (m.tape ? ' | tape' : ''), 2);
      r.text(1, H - 2, 'gain automation now ' + sgn(S.masterDb(S.pos)) + ' dB | duck ' + m.duck + ' dB | target ' + m.lufs + ' LUFS, ceiling ' + m.ceiling + ' dBTP', 2);
    },
    click: function (col, row, ev, S) {
      const li = row - 2;
      if (li < 0 || li >= S.M.layers.length) return;
      if (col >= 1 && col <= 3) S.toggleMute(li);
      else if (col >= 4 && col <= 6) S.toggleSolo(li);
    }
  });
})(window.W = window.W || {});
