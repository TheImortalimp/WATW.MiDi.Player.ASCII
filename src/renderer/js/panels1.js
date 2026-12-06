/* Panels, part 1: per-frame preparation, banner, now playing, arrangement map, piano roll, keyboard, layer meters. */
(function (W) {
  'use strict';
  const U = W.u;
  const panels = W.panels = W.panels || [];

  // Drum voices come from the file as short labels (W.gm.drumLabel: kick, snare, hat, tomLF, ...). Each label gets a glyph, a lane
  // (low = under the melodic lane in the piano roll) and a 3-letter column name.
  const DR_RULES = [
    [/^kick/, 'K', 1], [/^sn/, 'S', 1], [/^clap/, 'C', 1], [/^tom/, 'T', 1], [/^(surd|bong|cng|timb)/, 'D', 1],
    [/^(rim|stick)/, 'r', 0], [/^ohat/, 'o', 0], [/^hat/, 'h', 0], [/^(crash|crsh|splsh|china)/, 'X', 0], [/^(ride|rbell)/, 'R', 0],
    [/^(tamb|jingl)/, 't', 0], [/^(shake|marac|cabas)/, 's', 0], [/^(cow|clave|wood|ago)/, 'w', 0], [/^tri/, '^', 0]
  ];
  const DR_AB = { kick: 'kic', kick2: 'kc2', snare: 'snr', snar2: 'sn2', clap: 'clp', rim: 'rim', hat: 'hat', hatP: 'hap', ohat: 'ohh', crash: 'crs',
    crsh2: 'cr2', ride: 'rid', ride2: 'ri2', china: 'chn', splsh: 'spl', rbell: 'rbl', tamb: 'tmb', cowbl: 'cow', shake: 'shk', marac: 'mar', clave: 'clv' };
  const drRule = function (nm) {
    nm = String(nm);
    for (let i = 0; i < DR_RULES.length; i++) if (DR_RULES[i][0].test(nm)) return DR_RULES[i];
    return null;
  };
  const DR = W.DR = {
    ch: function (nm) { const q = drRule(nm); return q ? q[1] : '*'; },
    low: function (nm) { const q = drRule(nm); return !!(q && q[2]); },
    ab: function (nm) {
      nm = String(nm);
      if (DR_AB[nm]) return DR_AB[nm];
      const m = /^([a-z]{2})[a-z]*([A-Z0-9])$/.exec(nm); // tomLF -> toF, woodH -> woH, cngM -> cnM
      return m ? m[1] + m[2] : nm.slice(0, 3);
    }
  };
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

  // ---------------------------------------------------------------- banner: the file name as big block letters
  const fmtN = function (n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  panels.push({
    id: 'banner', cols: 106, rows: 17, fps: 4, pop: false,
    draw: function (r, S) {
      const M = S.M, I = M.info;
      const sub = (S.kind === 'new' ? 'NEW PROJECT' : 'STANDARD MIDI FILE  FORMAT ' + I.format) + '   .   ' + M.layers.length + ' LAYER' + (M.layers.length === 1 ? '' : 'S') +
        '   .   ' + I.ppq + ' PPQ   .   ' + fmtN(M.stats.totalNotes) + ' NOTES   .   ' + U.fmtT(M.dur, 0);
      r.blit(W.banner.draw({ title: S.title, sub: sub, tag: 'piano roll . keyboard . tracker . monitor . spectrum . scope . goniometer . graphs' }, 106), 0, 0);
    }
  });

  // ---------------------------------------------------------------- now playing
  panels.push({
    id: 'now', cols: 106, rows: 16, fps: 12,
    draw: function (r, S) {
      const M = S.M, I = M.info, a = S.at, pos = S.pos;
      r.box(0, 0, 106, 16, 'NOW PLAYING');
      const ic = M.cover;
      for (let j = 0; j < 11; j++) r.text(3, 2 + j, ic[j]);
      const x = 33, LW = 105 - x - 1;
      const tx = function (y, s, st) { r.text(x, y, s, st || 0, LW); };
      const ttl = ' ' + W.banner.titleOf(S.title || '').toUpperCase().slice(0, 38) + ' ';
      tx(2, ttl, 1);
      if (I.text.title && I.text.title !== S.title) r.text(x + ttl.length + 1, 2, I.text.title, 2, LW - ttl.length - 1);
      tx(3, (S.kind === 'new' ? 'new project' : 'type ' + I.format + '  |  ' + I.ppq + ' ppq  |  ' + (I.bytes / 1024).toFixed(1) + ' KB') + '  |  subdiv ' + I.subdiv + '  |  swing ' + I.swing.toFixed(2), 2);
      tx(4, 'KEY ' + M.key.name + '  TEMPO ' + a.bpm.toFixed(1) + ' bpm (' + I.bpm_min.toFixed(1) + '-' + I.bpm_max.toFixed(1) + ')  METER ' + a.num + '/' + a.den);
      const sec = M.sections[a.si];
      tx(5, 'SECTION ' + pad2(a.si + 1) + '/' + pad2(M.sections.length) + '  ' + sec.name);
      tx(6, '        bars ' + (sec.b0 + 1) + '-' + (sec.b0 + sec.bars) + '  dyn ' + sec.dyn[0].toFixed(2) + '>' + sec.dyn[1].toFixed(2), 2);
      tx(7, 'BAR ' + U.lpad(a.bar + 1, 3) + '/' + I.nbars + '  BEAT ' + (a.inBar + 1) + '.' + Math.floor(a.frac * I.subdiv + 1) + '    TIME ' + U.fmtT(pos, 1) + ' / ' + U.fmtT(M.dur, 1) + '  (+' + I.tail + ' s tail)');
      const pf = Math.max(0, Math.min(1, pos / M.total));
      r.text(x, 8, '[', 0); r.hbar(x + 1, 8, 58, pf, '#', '.'); r.text(x + 59, 8, '] ' + U.lpad(Math.floor(pf * 100), 3) + '%');
      const c = a.ci >= 0 && M.chords[a.ci].root >= 0 ? M.chords[a.ci] : null, nx = a.ci >= 0 ? M.chords[a.ci + 1] : M.chords[0];
      r.text(x, 9, 'CHORD', 0);
      r.text(x + 6, 9, ' ' + (c ? c.name : '-') + ' ', 1);
      r.text(x + 6 + (c ? c.name.length : 1) + 3, 9, c ? '(' + c.tok + ', bass ' + M.pcName(c.bass) + ')' : '', 0, 20);
      r.text(x + 40, 9, nx && nx.root >= 0 ? 'NEXT ' + nx.name + ' in ' + Math.max(0, nx.t0 - pos).toFixed(1) + ' s' : 'NEXT -', 0, LW - 40);
      const sc = M.key.scale.slice().sort(function (p, q) { return ((p - M.key.tonic + 12) % 12) - ((q - M.key.tonic + 12) % 12); });
      tx(10, 'SCALE ' + sc.map(function (pc) { return M.pcName(pc); }).join(' '), 2);
      tx(11, 'PROG  ' + (I.progs[sec.prog] ? I.progs[sec.prog].text : ''), 2);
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
      tx(14, 'AUDIO ' + (S.audioInfo || 'silent (visual only)') + (S.liveInfo ? '   LIVE ' + S.liveInfo : ''), 0);
    }
  });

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
    id: 'map', cols: 106, rows: function (S) { return S.M.layers.length + 5; }, fps: 8,
    draw: function (r, S) {
      const M = S.M, nl = M.layers.length, md = mapData(S), H = nl + 5;
      r.box(0, 0, 106, H, 'ARRANGEMENT MAP  (note density per layer; click to seek; dim = still to come)');
      const STEPS = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
      let step = STEPS[STEPS.length - 1];
      for (let i = 0; i < STEPS.length; i++) if (STEPS[i] / M.total * MAP_W >= 7) { step = STEPS[i]; break; }
      for (let m = 0; m * step < M.total; m++) {
        const c = MAP_X + Math.floor(m * step / M.total * MAP_W), lab = U.fmtT(m * step, 0);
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
      const y = 2 + nl;
      r.text(1, y, '# sections', 0);
      M.sections.forEach(function (s) {
        const c = Math.min(MAP_W - 1, Math.floor(s.t0 / M.total * MAP_W));
        r.put(MAP_X + c, y, '|');
        const lab = String(s.i + 1);
        const nextC = Math.floor(s.t1 / M.total * MAP_W);
        if (nextC - c > lab.length + 1) r.text(MAP_X + c + 1, y, lab);
      });
      r.text(1, H - 2, '| section start, number = section (see SECTIONS)', 2);
      r.restyle(MAP_X + ph, 1, 1, nl + 2, 1);
    },
    click: function (col, row, ev, S) {
      if (col >= MAP_X && col < MAP_X + MAP_W) S.seek((col - MAP_X + 0.5) / MAP_W * S.M.total);
    }
  });

  // ---------------------------------------------------------------- piano roll
  const RX = 7, RWID = 97, NR = 30, BEFORE = 3, SPAN = 16;
  const SPANS = [2, 4, 8, 16, 32, 64];
  // the window of the roll: span seconds wide, the playhead a fixed share of the way in. The pencil likes it narrower.
  const geom = function (S) {
    const span = S.roll.span || SPAN;
    return { span: span, before: span * BEFORE / SPAN, cps: RWID / span };
  };
  // the lowest pitch of the pencil's 30-row window: centred on the music, or around middle C in an empty project
  const penStart = function (M) {
    let lo = 127, hi = 0;
    M.layers.forEach(function (L) { if (!L.drums && L.n) { lo = Math.min(lo, L.lo); hi = Math.max(hi, L.hi); } });
    return U.clamp((hi >= lo ? Math.round((lo + hi) / 2) : 62) - (NR >> 1), 0, 128 - NR);
  };
  // header buttons of the roll in pencil mode: [ - ] [ + ] zoom in time, [ ^ ] [ v ] move the pitch window by an octave
  const HEAD = [[82, 'z-', '[-]'], [86, 'z+', '[+]'], [97, 'up', '[^]'], [101, 'dn', '[v]']];
  const penCell = function (m, col, row) {
    if (!m || col < RX || col >= RX + RWID || row < m.Y0 || row >= m.Y0 + NR) return null;
    return { sec: m.t0 + (col - RX + 0.5) / m.cps, pitch: m.base + (NR - 1 - (row - m.Y0)) * m.spr };
  };
  panels.push({
    id: 'roll', cols: 106, rows: 42, fps: 30,
    beginStroke: function (col, row, S) {
      const m = S.rmap, doc = S.doc, start = penCell(m, col, row);
      if (!(S.pencil && S.kind === 'new' && S.edit && start)) return null;
      return {
        col: col, row: row, end: col, t0: m.t0,
        move: function (x) { this.end = U.clamp(x, RX, RX + RWID - 1); },
        finish: function (x) {
          if (S.doc !== doc || !S.pencil) return;
          this.move(x);
          S.edit.pencil(start.sec, start.pitch, this.end === col ? undefined : penCell(m, this.end, row).sec);
        }
      };
    },
    draw: function (r, S, stroke) {
      const M = S.M, pos = S.pos, nl = M.layers.length, G = geom(S), SPAN = G.span, BEFORE = G.before, cps = G.cps, t0 = stroke ? stroke.t0 : pos - BEFORE, t1 = t0 + SPAN;
      const pen = !!(S.pencil && S.kind === 'new'), R = S.roll;
      let lo, hi, spr, base;
      if (pen) {
        if (R.pen === undefined || R.pen === null) R.pen = penStart(M);
        R.pen = U.clamp(Math.round(R.pen), 0, 128 - NR);
        lo = base = R.pen; hi = lo + NR - 1; spr = 1;
      } else {
        let mn = 127, mx = 0;
        for (let li = 0; li < nl; li++) {
          const L = M.layers[li];
          if (L.drums || !S.aud[li]) continue;
          M.each(L, t0, t1, function (k) {
            if (L.p[k] < mn) mn = L.p[k];
            if (L.p[k] > mx) mx = L.p[k];
          });
        }
        if (mx >= mn) {
          const tlo = mn - 2, thi = mx + 2;
          if (R.lo === null) { R.lo = tlo; R.hi = thi; }
          else { R.lo += (tlo - R.lo) * 0.1; R.hi += (thi - R.hi) * 0.1; }
        } else if (R.lo === null) {
          const pl = M.layers.filter(function (L) { return !L.drums && L.n; })[0];
          R.lo = pl ? pl.lo - 2 : 48; R.hi = pl ? pl.hi + 2 : 84;
        }
        lo = Math.round(R.lo); hi = Math.round(R.hi);
        while (hi - lo + 1 < NR) { if (lo > 21) lo--; if (hi - lo + 1 < NR && hi < 108) hi++; if (lo <= 21 && hi >= 108) break; }
        spr = Math.max(1, Math.ceil((hi - lo + 1) / NR));
        base = lo - Math.floor((NR * spr - (hi - lo + 1)) / 2);
      }
      const Y0 = 2;
      const rowOf = function (p) { return NR - 1 - Math.floor((p - base) / spr); };
      S.rmap = { t0: t0, cps: cps, base: base, spr: spr, Y0: Y0, before: BEFORE };

      r.box(0, 0, 106, 42, pen
        ? 'PIANO ROLL  (click to add/delete, drag to draw a longer note; ' + SPAN + ' s window)'
        : 'PIANO ROLL  (' + SPAN + ' s window; playhead at ' + (Math.round(BEFORE * 10) / 10) + ' s; ' + spr + ' semitone' + (spr > 1 ? 's' : '') + ' per row; click to seek)');
      if (pen) {
        const g = S.ghost, GR = S.edit ? W.compose.GRIDS[S.edit.grid].name : '';
        r.text(2, 1, g ? 'pencil: ' + M.nn(g.pitch) + ' at ' + U.fmtT(g.sec, 2) + '  grid ' + GR : 'pencil  grid ' + GR + '  move over the roll', 0, 74);
        r.text(77, 1, 'zoom', 2);
        r.text(91, 1, 'pitch', 2);
        HEAD.forEach(function (h) { r.text(h[0], 1, h[2], 0); });
      } else {
        let leg = '';
        for (let li = 0; li < nl; li++) { const L = M.layers[li]; leg += L.glyph + L.id.slice(0, 5) + ' '; }
        r.text(2, 1, leg.slice(0, 102), 0);
      }

      for (let j = 0; j < NR; j++) {
        const pl = base + (NR - 1 - j) * spr;
        for (let q = 0; q < spr; q++) if ((pl + q) % 12 === 0 && pl + q >= 0 && pl + q < 128) r.textr(1, Y0 + j, 4, M.nn(pl + q), 0);
      }
      r.vline(5, Y0, NR, '|', 2);

      // bar lines (and, with the pencil, beat lines)
      const b0 = M.barAt(t0), b1 = Math.min(M.nbars, M.barAt(t1) + 1);
      const vlo = Y0, vhi = 2 + NR + 5;
      if (pen) {
        for (let b = Math.max(0, Math.ceil(M.beatAt(t0))); b <= M.beatAt(t1); b++) {
          const x = RX + Math.round((M.timeAtBeat(b) - t0) * cps);
          if (x < RX || x >= RX + RWID) continue;
          for (let y = vlo; y < Y0 + NR; y++) if (r.get(x, y) === 32) r.put(x, y, '.', 2);
        }
      }
      for (let b = b0; b <= b1; b++) {
        const x = RX + Math.round((M.barTime(b) - t0) * cps);
        if (x < RX || x >= RX + RWID) continue;
        for (let y = vlo; y <= vhi; y++) if (r.get(x, y) === 32 || r.get(x, y) === 46) r.put(x, y, ':', 2);
      }

      // notes: last layer first so the lead sits on top
      const vcol = new Uint8Array(RWID);
      const perc = [];
      for (let li = nl - 1; li >= 0; li--) {
        if (!S.aud[li]) continue;
        const L = M.layers[li];
        M.each(L, t0, t1, function (k) {
          const tn = L.t[k], te = tn + L.du[k];
          const xa = RX + Math.round((tn - t0) * cps);
          if (tn >= t0 && xa >= RX && xa < RX + RWID && L.v[k] > vcol[xa - RX]) vcol[xa - RX] = L.v[k];
          if (L.drums) { if (tn >= t0) perc.push(xa, M.drumMap[L.p[k]] || '?'); return; }
          const y = Y0 + rowOf(L.p[k]);
          if (y < Y0 || y >= Y0 + NR) return;
          const xb = Math.max(xa, RX + Math.round((te - t0) * cps) - 1);
          const live = tn <= pos && te > pos;
          for (let x = Math.max(RX, xa); x <= Math.min(RX + RWID - 1, xb); x++) {
            r.put(x, y, x === xa ? L.glyph : '-', live ? 1 : 0);
          }
        });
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
        if (nm !== '?' && perc[q] >= RX && perc[q] < RX + RWID) r.put(perc[q], DR.low(nm) ? PY : PY + 1, DR.ch(nm), 0);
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
      // the cell under the mouse in pencil mode
      if (pen && stroke) {
        r.hline(Math.min(stroke.col, stroke.end), stroke.row, 1 + Math.abs(stroke.end - stroke.col), '-', 1);
        r.put(stroke.col, stroke.row, '+', 1);
      } else if (pen && S.ghost) r.put(S.ghost.col, S.ghost.row, '+', 1);
      // playhead
      const px = RX + Math.round((pos - t0) * cps);
      if (px < RX + RWID && px >= RX) for (let y = Y0; y <= RY; y++) if (r.get(px, y) === 32 || r.get(px, y) === 58 || r.get(px, y) === 46) r.put(px, y, '|', 0);
    },
    click: function (col, row, ev, S) {
      const G = geom(S), m = S.rmap;
      if (S.pencil && S.kind === 'new' && m) {
        if (row === 1) {
          for (let i = 0; i < HEAD.length; i++) if (col >= HEAD[i][0] && col < HEAD[i][0] + 3) { rollTool(S, HEAD[i][1]); return; }
        }
        const at = penCell(m, col, row);
        if (at) {
          if (S.edit) S.edit.pencil(at.sec, at.pitch);
          return;
        }
      }
      if (col >= RX && col < RX + RWID) S.seek(S.pos - G.before + (col - RX + 0.5) / G.cps);
    },
    move: function (col, row, ev, S) {
      const m = S.rmap;
      if (S.pencil && S.kind === 'new' && m && col >= RX && col < RX + RWID && row >= m.Y0 && row < m.Y0 + NR) {
        if (S.ghost && S.ghost.col === col && S.ghost.row === row) return false;
        S.ghost = { col: col, row: row, sec: m.t0 + (col - RX + 0.5) / m.cps, pitch: m.base + (NR - 1 - (row - m.Y0)) * m.spr };
        return true;
      }
      if (S.ghost) { S.ghost = null; return true; }
      return false;
    },
    leave: function (S) { S.ghost = null; },
    // shift + wheel moves the pencil's pitch window, alt + wheel zooms in time
    wheel: function (e, S) {
      if (!(S.pencil && S.kind === 'new') || !(e.shiftKey || e.altKey)) return false;
      const d = (e.deltaY || e.deltaX) > 0 ? 1 : -1;
      rollTool(S, e.shiftKey ? (d > 0 ? 'dn3' : 'up3') : (d > 0 ? 'z-' : 'z+'));
      return true;
    }
  });
  const rollTool = function (S, name) {
    const R = S.roll;
    if (name === 'z-' || name === 'z+') {
      let i = SPANS.indexOf(R.span || SPAN);
      if (i < 0) i = SPANS.indexOf(SPAN);
      R.span = SPANS[U.clamp(i + (name === 'z-' ? 1 : -1), 0, SPANS.length - 1)];
    } else {
      const step = name === 'up' ? 12 : name === 'dn' ? -12 : name === 'up3' ? 3 : -3;
      R.pen = U.clamp((R.pen === undefined || R.pen === null ? penStart(S.M) : R.pen) + step, 0, 128 - NR);
    }
  };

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
      r.box(0, 0, 106, 9, 'KEYBOARD  (A0-C8; pressed keys inverse; letter = layer glyph; * = a key you play)');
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
        const lv = S.pressed[p], lk = S.live[p];
        if (!lv && !lk) continue;
        const g = lv ? M.layers[lv - 1].glyph : '*';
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
      const pitched = M.layers.filter(function (L) { return !L.drums && L.n; });
      r.text(1, 7, pitched.length
        ? 'range of the music: ' + M.nn(Math.min.apply(null, pitched.map(function (L) { return L.lo; }))) + ' to ' + M.nn(Math.max.apply(null, pitched.map(function (L) { return L.hi; }))) + '    middle C = C4 (MIDI 60)'
        : 'no pitched notes in this file    middle C = C4 (MIDI 60)', 2);
    }
  });

  // ---------------------------------------------------------------- layer meters
  panels.push({
    id: 'meters', cols: 106, rows: function (S) { return S.M.layers.length + 5; }, fps: 20,
    draw: function (r, S) {
      const M = S.M, nl = M.layers.length, H = nl + 5;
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
        r.text(95, y, L.drums ? 'perc' : (L.n ? M.nn(L.lo) + '-' + M.nn(L.hi) : '-'), 2);
      }
      r.text(1, H - 2, 'gain/pan = the file\'s CC 7 and CC 10 at its first note. The level bars follow the notes, not the audio.', 2, 103);
    },
    click: function (col, row, ev, S) {
      const li = row - 2;
      if (li < 0 || li >= S.M.layers.length) return;
      if (col >= 1 && col <= 3) S.toggleMute(li);
      else if (col >= 4 && col <= 6) S.toggleSolo(li);
    }
  });
})(window.W = window.W || {});
