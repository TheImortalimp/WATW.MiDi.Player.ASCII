/* Panels, part 3: static graphs of the MIDI data with a moving playhead, and the section table. */
(function (W) {
  'use strict';
  const U = W.u;
  const panels = W.panels = W.panels || [];
  const GX = 8, GW = 96;

  function playhead(r, x, y0, y1) {
    for (let y = y0; y <= y1; y++) if (r.get(x, y) === 32) r.put(x, y, '|');
  }

  // ---------------------------------------------------------------- dynamics: velocity per bar and estimated loudness
  const DH = 12;
  // position in bars (fractional) at the current time
  function barPos(a) { return a.bar + (a.inBar + a.frac) / a.n; }
  panels.push({
    id: 'dyn', cols: 106, rows: DH + 6, fps: 6,
    draw: function (r, S) {
      const M = S.M, st = M.stats, nb = M.nbars;
      r.box(0, 0, 106, DH + 6, 'DYNAMICS PER BAR  (# mean note velocity, d estimated loudness from velocity and note density)');
      for (let x = 0; x < GW; x++) {
        const b0 = Math.min(nb - 1, Math.floor(x * nb / GW)), b1 = Math.max(b0 + 1, Math.floor((x + 1) * nb / GW));
        let sum = 0, c = 0;
        for (let b = b0; b < b1 && b < nb; b++) { if (st.cnt[b]) { sum += st.vel[b]; c++; } }
        if (c) r.vbar(GX + x, 1, DH, sum / c / 127, '#', 0, '.:+*');
        const dy = Math.round((DH - 1) * (1 - (M.dynAtBar((b0 + b1 - 1) / 2) - 0.3) / 0.9));
        if (dy >= 0 && dy < DH) r.put(GX + x, 1 + dy, 'd');
      }
      r.vline(GX - 1, 1, DH, '|', 2);
      [[1, '127'], [1 + Math.floor(DH / 2), '64'], [DH, '0']].forEach(function (l) { r.textr(1, l[0], GX - 3, l[1], 2); });
      r.hline(GX, DH + 1, GW, '-', 2);
      const step = Math.max(8, Math.round(nb / 8 / 8) * 8);
      for (let b = 0; b < nb; b += step) {
        const x = GX + Math.floor(b * GW / nb), lab = 'bar ' + (b + 1);
        r.put(x, DH + 1, '+');
        if (x + 1 + lab.length <= 105) r.text(x + 1, DH + 2, lab, 2);
      }
      r.text(2, DH + 3, 'loudness curve d is relative (0.3 quiet .. 1.2 loud); bars on the x axis; ' + nb + ' bars total', 2);
      playhead(r, GX + Math.min(GW - 1, Math.floor(barPos(S.at) / nb * GW)), 1, DH + 1);
    }
  });

  // ---------------------------------------------------------------- polyphony
  panels.push({
    id: 'poly', cols: 106, rows: 12, fps: 6,
    draw: function (r, S) {
      const M = S.M, st = M.stats, H = 7;
      r.box(0, 0, 106, 12, 'POLYPHONY  (notes sounding at once, pitched layers; max ' + st.polyMax + ')');
      for (let x = 0; x < GW; x++) {
        const i0 = Math.floor(x / GW * st.poly.length), i1 = Math.max(i0 + 1, Math.floor((x + 1) / GW * st.poly.length));
        let mx = 0;
        for (let i = i0; i < i1 && i < st.poly.length; i++) if (st.poly[i] > mx) mx = st.poly[i];
        r.vbar(GX + x, 1, H, mx / Math.max(1, st.polyMax), '#', 0, '.:+*');
      }
      r.vline(GX - 1, 1, H, '|', 2);
      r.textr(1, 1, GX - 3, String(st.polyMax), 2); r.textr(1, H, GX - 3, '0', 2);
      r.hline(GX, H + 1, GW, '-', 2);
      for (let m = 0; m * 60 < M.total; m++) {
        const x = GX + Math.floor(m * 60 / M.total * GW), lab = m + ':00';
        r.put(x, H + 1, '+');
        if (x + 1 + lab.length <= 105) r.text(x + 1, H + 2, lab, 2);
      }
      const ph = GX + Math.min(GW - 1, Math.floor(S.pos / M.total * GW));
      playhead(r, ph, 1, H + 1);
      const now = st.poly[Math.min(st.poly.length - 1, Math.floor(S.pos / st.polyBin))] || 0;
      r.text(2, 10, 'now ' + now + ' voices   (' + st.totalNotes + ' notes in the track)', 2);
    }
  });

  // ---------------------------------------------------------------- tempo map (half)
  panels.push({
    id: 'tempo', cols: 52, rows: 14, fps: 6,
    draw: function (r, S) {
      const M = S.M, bp = M.barBpm, nb = bp.length, H = 9, X = 7, WW = 43;
      r.box(0, 0, 52, 14, 'TEMPO MAP  (bpm per bar)');
      let mn = 1e9, mx = -1e9;
      bp.forEach(function (v) { if (v < mn) mn = v; if (v > mx) mx = v; });
      if (mx - mn < 2) { const c = (mx + mn) / 2; mn = c - 1; mx = c + 1; }
      for (let x = 0; x < WW; x++) {
        const b0 = Math.floor(x * nb / WW), b1 = Math.max(b0 + 1, Math.floor((x + 1) * nb / WW));
        let s = 0, c = 0;
        for (let b = b0; b < b1 && b < nb; b++) { s += bp[b]; c++; }
        const v = s / c, y = Math.round((H - 1) * (1 - (v - mn) / (mx - mn)));
        r.put(X + x, 1 + y, '*');
      }
      r.vline(X - 1, 1, H, '|', 2);
      r.textr(1, 1, 5, mx.toFixed(1), 2); r.textr(1, H, 5, mn.toFixed(1), 2);
      r.hline(X, H + 1, WW, '-', 2);
      r.text(X, H + 2, 'bar 1', 2); r.textr(X, H + 2, WW, 'bar ' + nb, 2);
      playhead(r, X + Math.min(WW - 1, Math.floor(barPos(S.at) / nb * WW)), 1, H + 1);
      r.text(2, 12, 'now ' + S.at.bpm.toFixed(1) + ' bpm   swing ' + M.info.swing.toFixed(2) + ' (0.50 = straight)', 2, 48);
    }
  });

  // ---------------------------------------------------------------- register box plot per layer
  panels.push({
    id: 'reg', cols: 106, rows: function (S) { return S.M.layers.filter(function (L) { return !L.drums; }).length + 5; }, fps: 4,
    draw: function (r, S) {
      const M = S.M, st = M.stats, pl = M.layers.filter(function (L) { return !L.drums && L.n; });
      const H = pl.length + 5, X = 22, WW = 80;
      r.box(0, 0, 106, H, 'REGISTER PER LAYER  (. min-max   = 5-95%   # 25-75%   | median)');
      if (!pl.length) { r.text(2, 1, 'no pitched notes in this file', 2); return; }
      let lo = 127, hi = 0;
      pl.forEach(function (L) { if (L.lo < lo) lo = L.lo; if (L.hi > hi) hi = L.hi; });
      lo = Math.max(0, lo - 1); hi = Math.min(127, hi + 1);
      const xp = function (p) { return X + Math.round((p - lo) / (hi - lo) * (WW - 1)); };
      pl.forEach(function (L, i) {
        const q = st.reg[L.i], y = 1 + i;
        r.text(1, y, L.glyph + ' ' + U.pad(L.id, 8) + ' ' + U.pad(M.nn(L.lo) + '-' + M.nn(L.hi), 8), S.aud[L.i] ? 0 : 2);
        if (!q) return;
        for (let x = xp(q.min); x <= xp(q.max); x++) r.put(x, y, '.');
        for (let x = xp(q.p5); x <= xp(q.p95); x++) r.put(x, y, '=');
        for (let x = xp(q.p25); x <= xp(q.p75); x++) r.put(x, y, '#');
        r.put(xp(q.med), y, '|');
      });
      const ay = pl.length + 1;
      r.hline(X, ay, WW, '-', 2);
      for (let p = lo; p <= hi; p++) if (p % 12 === 0) { const x = xp(p); r.put(x, ay, '+'); r.text(x - 1, ay + 1, M.nn(p), 2); }
      r.text(1, ay + 2, 'quantiles over all notes of the layer (' + st.totalNotes + ' notes in the track)', 2);
    }
  });

  // ---------------------------------------------------------------- layer x velocity heat map (half)
  panels.push({
    id: 'heat', cols: 52, rows: function (S) { return S.M.layers.length + 5; }, fps: 4,
    draw: function (r, S) {
      const M = S.M, st = M.stats, nl = M.layers.length, H = nl + 5;
      r.box(0, 0, 52, H, 'VELOCITY HEAT MAP  (layer x 16 bins)');
      for (let li = 0; li < nl; li++) {
        const L = M.layers[li], h = st.heat[li], y = 1 + li;
        let mx = 1;
        for (let b = 0; b < 16; b++) if (h[b] > mx) mx = h[b];
        r.text(1, y, L.glyph + ' ' + U.pad(L.id, 7), S.aud[li] ? 0 : 2);
        for (let b = 0; b < 16; b++) r.put(11 + b * 2, y, W.dens(Math.pow(h[b] / mx, 0.6)));
      }
      r.hline(11, nl + 1, 31, '-', 2);
      r.text(11, nl + 2, '0', 2); r.text(25, nl + 2, '64', 2); r.text(40, nl + 2, '127', 2);
      r.text(2, nl + 3, 'darker = more notes; each row scaled to itself', 2, 48);
    }
  });

  // ---------------------------------------------------------------- pitch-class histogram (half)
  panels.push({
    id: 'pch', cols: 52, rows: 15, fps: 4,
    draw: function (r, S) {
      const M = S.M, K = M.key, pc = M.stats.pc, H = 9;
      r.box(0, 0, 52, 15, 'PITCH CLASSES  (note counts, pitched layers)');
      let mx = 1;
      for (let i = 0; i < 12; i++) if (pc[i] > mx) mx = pc[i];
      const scale = {};
      K.scale.forEach(function (p) { scale[p] = 1; });
      for (let i = 0; i < 12; i++) {
        const p = (K.tonic + i) % 12, x = 3 + i * 4;
        r.vbar(x, 1, H, pc[p] / mx, '#', 0, '.:+*');
        r.vbar(x + 1, 1, H, pc[p] / mx, '#', 0, '.:+*');
        r.text(x, H + 1, U.pad(M.pcName(p), 2), scale[p] ? 0 : 2);
        r.text(x, H + 2, i === 0 ? 'T' : (scale[p] ? '^' : ' '), 0);
      }
      r.text(2, 13, 'T tonic   ^ scale tone   (' + K.name + ')', 2);
    }
  });

  // ---------------------------------------------------------------- melodic-interval histogram (half)
  panels.push({
    id: 'ivl', cols: 52, rows: 15, fps: 4,
    draw: function (r, S) {
      const M = S.M, iv = M.stats.iv, H = 9;
      r.box(0, 0, 52, 15, 'MELODIC INTERVALS  (' + M.lead.id + ', ' + M.stats.ivN + ' steps)');
      let mx = 1;
      for (let i = 0; i < 25; i++) if (iv[i] > mx) mx = iv[i];
      for (let i = 0; i < 25; i++) {
        const x = 1 + i * 2;
        r.vbar(x, 1, H, iv[i] / mx, '#', i === 12 ? 2 : 0, '.:+*');
      }
      r.hline(1, H + 1, 50, '-', 2);
      [[-12, '-12'], [-7, '-7'], [0, '0'], [7, '+7'], [12, '+12']].forEach(function (l) {
        const x = 1 + (l[0] + 12) * 2;
        r.put(x, H + 1, '+'); r.text(Math.max(1, Math.min(48, x - 1)), H + 2, l[1], 2);
      });
      r.text(2, 13, 'semitones from last note; ends = larger leaps', 2, 48);
    }
  });

  // ---------------------------------------------------------------- note-duration histogram (half)
  const DUR_EDGES = [0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 6.4];
  panels.push({
    id: 'durh', cols: 52, rows: function (S) { return S.M.layers.length + 5; }, fps: 4,
    draw: function (r, S) {
      const M = S.M, nl = M.layers.length, H = nl + 5;
      if (!S._dur || S._dur.M !== M) {
        const h = M.layers.map(function (L) {
          const a = new Int32Array(DUR_EDGES.length + 1);
          for (let k = 0; k < L.n; k++) { let b = 0; while (b < DUR_EDGES.length && L.du[k] > DUR_EDGES[b]) b++; a[b]++; }
          return a;
        });
        S._dur = { M: M, h: h };
      }
      r.box(0, 0, 52, H, 'NOTE LENGTHS  (layer x duration)');
      for (let li = 0; li < nl; li++) {
        const L = M.layers[li], h = S._dur.h[li], y = 1 + li;
        let mx = 1;
        for (let b = 0; b < h.length; b++) if (h[b] > mx) mx = h[b];
        r.text(1, y, L.glyph + ' ' + U.pad(L.id, 7), S.aud[li] ? 0 : 2);
        for (let b = 0; b < h.length; b++) r.put(11 + b * 4, y, W.dens(Math.pow(h[b] / mx, 0.6)));
      }
      r.hline(11, nl + 1, 31, '-', 2);
      ['.1', '.2', '.4', '.8', '1.6', '3.2', '6.4', '>'].forEach(function (s, b) { r.text(11 + b * 4, nl + 2, s, 2); });
      r.text(2, nl + 3, 'seconds (upper edge of each bin); darker = more notes', 2, 48);
    }
  });

  // ---------------------------------------------------------------- sections and chords
  panels.push({
    id: 'sections', cols: 106, rows: function (S) { return S.M.sections.length + 8; }, fps: 8,
    draw: function (r, S) {
      const M = S.M, nsec = M.sections.length, a = S.at, H = nsec + 8;
      r.box(0, 0, 106, H, 'SECTIONS AND CHORDS  (click a section to seek)');
      r.text(2, 1, '  #  name' + ' '.repeat(31) + 'bars       time        loudness     prog  layers', 2);
      M.sections.forEach(function (s, i) {
        const y = 2 + i, lab = s.name.length > 37 ? s.name.slice(0, 36) + '~' : s.name;
        const glyphs = s.layers.map(function (id) { const L = M.layers.filter(function (q) { return q.id === id; })[0]; return L ? L.glyph : '?'; }).join('');
        const line = U.lpad(i + 1, 3) + '  ' + U.pad(lab, 38) + U.pad((s.b0 + 1) + '-' + (s.b0 + s.bars), 11) + U.pad(U.fmtT(s.t0, 0) + '-' + U.fmtT(s.t1, 0), 12) +
          U.pad(s.dyn[0].toFixed(2) + '>' + s.dyn[1].toFixed(2), 13) + U.lpad(s.prog + 1, 2) + '    ' + glyphs;
        r.text(2, y, line, i === a.si ? 1 : 0, 102);
      });
      const sec = M.sections[a.si], y0 = nsec + 3;
      r.hline(1, y0 - 1, 104, '-', 2);
      const pr = M.info.progs[sec.prog];
      r.text(2, y0, 'CHORDS OF SECTION ' + (a.si + 1) + '  (' + (pr ? pr.text : '') + ')', 2, 102);
      let x = 2, y = y0 + 1;
      for (let ci = 0; ci < M.chords.length; ci++) {
        const c = M.chords[ci];
        if (c.t0 < sec.t0 - 1e-6 || c.t0 >= sec.t1 - 1e-6) continue;
        const txt = ' ' + c.name + ' ';
        if (x + txt.length > 103) { x = 2; y++; }
        if (y > H - 2) break;
        r.text(x, y, txt, ci === a.ci ? 1 : 0);
        x += txt.length + 1;
      }
    },
    click: function (col, row, ev, S) {
      const i = row - 2;
      if (i >= 0 && i < S.M.sections.length) S.seek(S.M.sections[i].t0);
    }
  });
})(window.W = window.W || {});
