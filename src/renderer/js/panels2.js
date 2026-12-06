/* Panels, part 2: audio analysers (spectrum, spectrogram, scope, goniometer), chromagram, drum grid, tracker, MIDI monitor. */
(function (W) {
  'use strict';
  const U = W.u;
  const DR = W.DR;
  const panels = W.panels = W.panels || [];
  const FMIN = 30, FMAX = 16000;

  function clean(v) { return v > -160 ? v : -160; }

  // dB per column over a log frequency axis (with a gentle +3 dB/oct tilt so highs stay visible)
  function bands(sn, out, n) {
    const N = sn.spec.length, binHz = sn.sr / 2 / N, ratio = Math.pow(FMAX / FMIN, 1 / n);
    let f0 = FMIN;
    for (let x = 0; x < n; x++) {
      const f1 = f0 * ratio, b0 = f0 / binHz, b1 = f1 / binHz;
      let db;
      if (b1 - b0 < 1) {
        const bc = (b0 + b1) / 2, i = Math.min(N - 2, Math.floor(bc)), fr = bc - i;
        const a = clean(sn.spec[i]), b = clean(sn.spec[i + 1]);
        db = a + (b - a) * fr;
      } else {
        db = -200;
        for (let i = Math.ceil(b0); i <= Math.floor(b1) && i < N; i++) { const v = clean(sn.spec[i]); if (v > db) db = v; }
      }
      out[x] = db + 3 * Math.log2(Math.sqrt(f0 * f1) / 1000);
      f0 = f1;
    }
  }

  // ---------------------------------------------------------------- spectrum
  const SX = 7, SW = 98, SH = 16;
  panels.push({
    id: 'spectrum', cols: 106, rows: 21, fps: 24,
    draw: function (r, S) {
      const sn = S.snap;
      r.box(0, 0, 106, 21, 'SPECTRUM ANALYSER  (log 30 Hz - 16 kHz, -100..-20 dB, peak hold)' + (sn.fake ? '  [MIDI-derived: no audio]' : ''));
      if (!S.spPk || S.spPk.length !== SW) { S.spPk = new Float32Array(SW); S.spDb = new Float32Array(SW); }
      bands(sn, S.spDb, SW);
      for (let x = 0; x < SW; x++) {
        const f = Math.max(0, Math.min(1, (S.spDb[x] + 100) / 80));
        S.spPk[x] = Math.max(f, S.spPk[x] - 0.012);
        r.vbar(SX + x, 1, SH, f, '#', 0, '.:+*');
        const pr = 1 + SH - 1 - Math.round(S.spPk[x] * (SH - 1));
        if (S.spPk[x] > 0.04 && r.get(SX + x, pr) === 32) r.put(SX + x, pr, '=', 0);
      }
      [[1, '-20'], [5, '-40'], [9, '-60'], [13, '-80'], [16, '-100']].forEach(function (a) { r.textr(1, a[0], 5, a[1], 2); });
      r.vline(6, 1, SH, '|', 2);
      r.hline(SX, SH + 1, SW, '-', 2);
      [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach(function (f) {
        const x = SX + Math.round(Math.log(f / FMIN) / Math.log(FMAX / FMIN) * SW);
        r.put(x, SH + 1, '+');
        const lab = f >= 1000 ? (f / 1000) + 'k' : String(f);
        r.text(x - Math.floor(lab.length / 2), SH + 2, lab, 2);
      });
      let wpl = 1e-6, wpr = 1e-6;
      for (let i = 0; i < sn.wl.length; i++) { const a = Math.abs(sn.wl[i]), b = Math.abs(sn.wr[i]); if (a > wpl) wpl = a; if (b > wpr) wpr = b; }
      const pl = 20 * Math.log10(wpl), pr_ = 20 * Math.log10(wpr);
      r.text(2, 19, 'peak L ' + U.lpad(pl.toFixed(1), 6) + ' dBFS   R ' + U.lpad(pr_.toFixed(1), 6) + ' dBFS   sample rate ' + sn.sr + ' Hz   fft ' + sn.spec.length * 2, 2);
    }
  });

  // ---------------------------------------------------------------- spectrogram
  const GH = 16;
  panels.push({
    id: 'spectro', cols: 106, rows: 20, fps: 24,
    draw: function (r, S) {
      const sn = S.snap;
      if (!S.sg) S.sg = { cols: [], last: 0 };
      const now = performance.now();
      if (S.playing && now - S.sg.last > 75) {
        const col = new Float32Array(GH);
        bands(sn, col, GH);
        S.sg.cols.push(col);
        if (S.sg.cols.length > SW) S.sg.cols.shift();
        S.sg.last = now;
      }
      r.box(0, 0, 106, 20, 'SPECTROGRAM  (time flows left to right, ~' + (SW * 0.075).toFixed(1) + ' s; low frequencies at the bottom)' + (sn.fake ? '  [MIDI-derived]' : ''));
      const n = S.sg.cols.length;
      for (let x = 0; x < n; x++) {
        const col = S.sg.cols[x], xx = SX + SW - n + x;
        for (let y = 0; y < GH; y++) {
          const ch = W.dens((col[GH - 1 - y] + 95) / 62);
          if (ch !== ' ') r.put(xx, 1 + y, ch);
        }
      }
      r.vline(6, 1, GH, '|', 2);
      r.hline(SX, GH + 1, SW, '-', 2);
      [['16k', 1], ['4k', 4], ['1k', 8], ['250', 11], ['60', 14]].forEach(function (a) { r.textr(1, a[1], 5, a[0], 2); });
      r.text(SX, 18, 'darker = louder   (dB scale -95 .. -33, tilt-compensated)', 2);
    }
  });

  // ---------------------------------------------------------------- oscilloscope
  const SPAN = 1024;
  function trig(buf) {
    for (let i = 1; i < 900; i++) if (buf[i - 1] <= 0 && buf[i] > 0) return i;
    return 0;
  }
  function trace(r, buf, t0, y0, h, g) {
    const cy = y0 + (h >> 1), amp = (h >> 1);
    r.hline(SX, cy, SW, '-', 2);
    let prev = null;
    for (let x = 0; x < SW; x++) {
      const i0 = t0 + Math.floor(x * SPAN / SW), i1 = t0 + Math.floor((x + 1) * SPAN / SW);
      let lo = 9, hi = -9, sum = 0, c = 0;
      for (let i = i0; i <= i1 && i < buf.length; i++) { const v = buf[i] * g; if (v < lo) lo = v; if (v > hi) hi = v; sum += v; c++; }
      if (!c) continue;
      const yl = Math.max(-amp, Math.min(amp, Math.round(lo * amp))), yh = Math.max(-amp, Math.min(amp, Math.round(hi * amp)));
      const ya = Math.max(-amp, Math.min(amp, Math.round(sum / c * amp)));
      for (let k = yl; k <= yh; k++) r.put(SX + x, cy - k, '|');
      r.put(SX + x, cy - ya, '*');
      if (prev !== null && Math.abs(prev - ya) > 1) {
        const a = Math.min(prev, ya), b = Math.max(prev, ya);
        for (let k = a; k <= b; k++) if (r.get(SX + x, cy - k) === 32 || r.get(SX + x, cy - k) === 45) r.put(SX + x, cy - k, '|');
      }
      prev = ya;
    }
  }
  panels.push({
    id: 'scope', cols: 106, rows: 19, fps: 30,
    draw: function (r, S) {
      const sn = S.snap;
      r.box(0, 0, 106, 19, 'OSCILLOSCOPE  (rising-edge trigger, auto gain; L above, R below)' + (sn.fake ? '  [MIDI-derived]' : ''));
      let pk = 1e-4;
      for (let i = 0; i < sn.wl.length; i++) { const a = Math.abs(sn.wl[i]), b = Math.abs(sn.wr[i]); if (a > pk) pk = a; if (b > pk) pk = b; }
      S.scG = (S.scG || 4) + (Math.max(1, Math.min(60, 0.9 / pk)) - (S.scG || 4)) * 0.12;
      const t0 = trig(sn.wl);
      trace(r, sn.wl, t0, 1, 7, S.scG);
      r.hline(1, 8, 104, '.', 2);
      trace(r, sn.wr, t0, 9, 7, S.scG);
      r.text(1, 4, 'L', 0); r.text(1, 12, 'R', 0);
      r.vline(6, 1, 7, '|', 2); r.vline(6, 9, 7, '|', 2);
      r.text(2, 17, 'window ' + (SPAN / sn.sr * 1000).toFixed(1) + ' ms   gain x' + S.scG.toFixed(1) + '   peak ' + (20 * Math.log10(pk)).toFixed(1) + ' dBFS', 2);
    }
  });

  // ---------------------------------------------------------------- goniometer + correlation + VU
  panels.push({
    id: 'gonio', cols: 52, rows: 18, fps: 24,
    draw: function (r, S) {
      const sn = S.snap, cx = 16, cy = 7, gw = 15, gh = 7;
      r.box(0, 0, 52, 18, 'GONIOMETER / PHASE / VU' + (sn.fake ? '  [MIDI-derived]' : ''));
      const grid = new Uint8Array(33 * 15);
      let sl = 0, sr_ = 0, slr = 0, pl = 1e-6, pr = 1e-6, mm = 1e-9, ss = 1e-9;
      const n = Math.min(sn.wl.length, 1536);
      for (let i = 0; i < n; i++) {
        const l = sn.wl[i], rr = sn.wr[i];
        sl += l * l; sr_ += rr * rr; slr += l * rr;
        if (Math.abs(l) > pl) pl = Math.abs(l);
        if (Math.abs(rr) > pr) pr = Math.abs(rr);
        const m = (l + rr) * 0.7071, s = (l - rr) * 0.7071;
        mm += m * m; ss += s * s;
      }
      const pk = Math.max(pl, pr);
      S.goG = (S.goG || 4) + (Math.max(1, Math.min(40, 0.9 / pk)) - (S.goG || 4)) * 0.1;
      const g = S.goG;
      for (let i = 0; i < n; i++) {
        const m = (sn.wl[i] + sn.wr[i]) * 0.7071 * g, s = (sn.wl[i] - sn.wr[i]) * 0.7071 * g;
        const gx = cx - Math.round(Math.max(-1, Math.min(1, s)) * gw), gy = cy - Math.round(Math.max(-1, Math.min(1, m)) * gh);
        grid[gy * 33 + gx]++;
      }
      r.vline(2 + cx, 1, 15, '.', 2); r.hline(2, 1 + cy, 33, '.', 2);
      for (let y = 0; y < 15; y++) for (let x = 0; x < 33; x++) {
        const c = grid[y * 33 + x];
        if (c) r.put(2 + x, 1 + y, c > 6 ? '#' : (c > 3 ? '*' : (c > 1 ? ':' : '.')));
      }
      r.text(2 + cx, 1, 'M', 0); r.text(1, 1 + cy, 'S', 0); r.text(2 + 2 * cx + 2, 1 + cy, 'S', 0);
      r.text(3, 1, 'L', 2); r.text(33, 1, 'R', 2);
      const corr = slr / Math.sqrt(sl * sr_ + 1e-12);
      const X = 38;
      r.text(X, 1, 'CORR', 0);
      r.text(X, 2, '-1  0  +1', 2);
      const bx = Math.round((corr + 1) / 2 * 12);
      r.hline(X, 3, 13, '-', 2); r.put(X + 6, 3, '+'); r.put(X + Math.max(0, Math.min(12, bx)), 3, '#', 1);
      r.text(X, 4, (corr >= 0 ? '+' : '') + corr.toFixed(2), 0);
      r.text(X, 6, 'WIDTH', 0);
      r.text(X, 7, Math.round(100 * ss / (mm + ss)) + '% side', 0);
      r.text(X, 9, 'L', 0); r.text(X, 11, 'R', 0);
      const dbl = 20 * Math.log10(pl), dbr = 20 * Math.log10(pr);
      S.vuL = Math.max((dbl + 60) / 60, (S.vuL || 0) - 0.02); S.vuR = Math.max((dbr + 60) / 60, (S.vuR || 0) - 0.02);
      r.hbar(X + 2, 9, 10, Math.max(0, S.vuL), '#', '.'); r.hbar(X + 2, 11, 10, Math.max(0, S.vuR), '#', '.');
      r.text(X + 2, 10, U.lpad(dbl.toFixed(0), 4) + ' dB', 2); r.text(X + 2, 12, U.lpad(dbr.toFixed(0), 4) + ' dB', 2);
      r.text(2, 16, 'mid (up) / side (across); auto gain x' + g.toFixed(1), 2);
    }
  });

  // ---------------------------------------------------------------- chromagram (MIDI-derived)
  const DEG = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];
  panels.push({
    id: 'chroma', cols: 52, rows: 18, fps: 24,
    draw: function (r, S) {
      const M = S.M, K = M.key, a = S.at;
      r.box(0, 0, 52, 18, 'CHROMAGRAM  (pitch classes sounding)');
      const chord = a.ci >= 0 && M.chords[a.ci].root >= 0 ? M.chords[a.ci] : null;
      const scale = {};
      K.scale.forEach(function (pc) { scale[pc] = 1; });
      const ct = {};
      if (chord) chord.pcs.forEach(function (pc) { ct[pc % 12] = 1; });
      for (let i = 0; i < 12; i++) {
        const pc = (K.tonic + i) % 12, y = 2 + i;
        r.text(2, y, U.pad(DEG[i], 2), 2);
        r.text(5, y, U.pad(M.pcName(pc), 2), scale[pc] ? 0 : 2);
        r.text(8, y, ct[pc] ? '*' : (scale[pc] ? 'o' : ' '), 0);
        r.hbar(10, y, 34, S.chr[pc], '#', '.', scale[pc] ? 0 : 2);
      }
      r.text(2, 15, 'o scale tone   * chord tone (' + (chord ? chord.name : '-') + ')', 2);
      r.text(2, 16, 'key ' + K.name + '; rows run up from the tonic', 2);
    }
  });

  // ---------------------------------------------------------------- drum step grid
  function drumInfo(S) {
    const M = S.M;
    if (S._dn && S._dn.M === M) return S._dn;
    const cnt = {};
    M.layers.forEach(function (L) {
      if (!L.drums) return;
      for (let k = 0; k < L.n; k++) { const nm = M.drumMap[L.p[k]] || ('p' + L.p[k]); cnt[nm] = (cnt[nm] || 0) + 1; }
    });
    const names = Object.keys(cnt).sort(function (a, b) {
      const la = DR.low(a) ? 0 : 1, lb = DR.low(b) ? 0 : 1;
      return (la - lb) || (cnt[b] - cnt[a]);
    });
    S._dn = { M: M, names: names.slice(0, 16), cnt: cnt };
    return S._dn;
  }
  // beats of a bar that fit in the 52 column panel, and the steps they hold
  const DX = 9;
  function drumBeats(M, bar) { return Math.max(1, Math.min(M.bars[bar].n, Math.floor((50 - DX) / (M.info.subdiv * 2 + 1)))); }
  function drumBar(S, bar) {
    if (S._db && S._db.M === S.M && S._db.bar === bar) return S._db;
    const M = S.M, sub = M.info.subdiv, B = M.bars[bar], steps = B.n * sub, cells = {};
    const tA = M.barTime(bar) - 0.3, tB = M.barTime(bar + 1) + 0.3;
    M.layers.forEach(function (L, li) {
      if (!L.drums) return;
      const i1 = U.lb(L.t, tB, L.n);
      for (let k = U.lb(L.t, tA, L.n); k < i1; k++) {
        const gb = L.gb[k], bi = Math.floor(gb + 1e-3);
        if (bi < B.beat || bi >= B.beat + B.n) continue;
        const step = Math.min(steps - 1, Math.max(0, Math.round((gb - B.beat) * sub)));
        const nm = M.drumMap[L.p[k]] || ('p' + L.p[k]);
        const key = nm + ':' + step;
        const prev = cells[key];
        if (!prev || prev.v < L.v[k]) cells[key] = { v: L.v[k], li: li };
      }
    });
    S._db = { M: M, bar: bar, cells: cells };
    return S._db;
  }
  panels.push({
    id: 'drums', cols: 52, rows: function (S) { return Math.max(10, drumInfo(S).names.length + 7); }, fps: 24,
    draw: function (r, S) {
      const M = S.M, a = S.at, sub = M.info.subdiv, di = drumInfo(S);
      const nbt = drumBeats(M, a.bar), steps = M.bars[a.bar].n * sub;
      const H = Math.max(10, di.names.length + 7);
      r.box(0, 0, 52, H, 'DRUM STEP GRID  (bar ' + (a.bar + 1) + ', ' + steps + ' steps)');
      if (!di.names.length) { r.text(2, 2, 'no percussion in this file', 2); return; }
      const db = drumBar(S, a.bar);
      const X = DX;
      const count = ['1', 'e', '+', 'a'];
      for (let b = 0; b < nbt; b++) {
        const x = X + b * (sub * 2 + 1);
        r.put(x, 1, '|', 2);
        for (let s = 0; s < sub; s++) r.text(x + 1 + s * 2, 1, s === 0 ? String(b + 1) : (sub === 4 ? count[s] : '.'), 2);
      }
      di.names.forEach(function (nm, row) {
        const y = 2 + row;
        r.text(2, y, U.pad(nm, 6), 0);
        for (let b = 0; b < nbt; b++) {
          const x = X + b * (sub * 2 + 1);
          r.put(x, y, '|', 2);
          for (let s = 0; s < sub; s++) {
            const step = b * sub + s, c = db.cells[nm + ':' + step];
            const px = x + 1 + s * 2;
            if (c && S.aud[c.li]) r.put(px, y, c.v < 50 ? 'o' : (c.v < 80 ? 'O' : '@'));
            else r.put(px, y, '.', 2);
          }
        }
      });
      const curStep = Math.min(steps - 1, Math.floor((a.inBar + a.frac) * sub));
      const cb = Math.floor(curStep / sub), cs = curStep % sub;
      if (cb < nbt) r.restyle(X + cb * (sub * 2 + 1) + 1 + cs * 2, 1, 1, di.names.length + 1, 1);
      r.text(2, H - 4, 'o soft  O medium  @ hard    step ' + (curStep + 1) + '/' + steps + (nbt < M.bars[a.bar].n ? '  (first ' + nbt + ' beats)' : ''), 2);
      r.text(2, H - 3, 'hits now: ' + (S.hits.length ? S.hits.join(' ') : '-'), 0, 48);
      const tot = Object.keys(di.cnt).map(function (k) { return k + ' ' + di.cnt[k]; }).join('  ');
      r.text(2, H - 2, tot, 2, 48);
    }
  });

  // ---------------------------------------------------------------- tracker
  const TROWS = 24, TBEFORE = 6, TCW = 11, TX = 11;
  const TPG = 77; // the page control ends at column 96, before the [W] button of the title border
  panels.push({
    id: 'tracker', cols: 106, rows: TROWS + 5, fps: 15,
    draw: function (r, S) {
      const M = S.M, a = S.at, sub = M.info.subdiv, nl = M.layers.length;
      const pages = Math.ceil(nl / 8);
      if (S.trkPage >= pages) S.trkPage = 0;
      r.box(0, 0, 106, TROWS + 5, 'TRACKER  (rows = ' + sub + ' steps per beat; lowest note, velocity, +n more)');
      if (pages > 1) {
        r.text(TPG, 0, '[<] layers ' + (S.trkPage * 8 + 1) + '-' + Math.min(nl, S.trkPage * 8 + 8) + ' [>]');
      }
      const cur = Math.floor(a.beat * sub), s0 = cur - TBEFORE;
      const tA = M.timeAtBeat(Math.max(0, s0 / sub - 0.6)), tB = M.timeAtBeat(Math.max(0, (s0 + TROWS) / sub + 0.6));
      const vis = [];
      for (let q = S.trkPage * 8; q < Math.min(nl, S.trkPage * 8 + 8); q++) vis.push(q);
      r.text(2, 1, 'bar.b.s', 2);
      vis.forEach(function (li, ci) {
        const L = M.layers[li];
        r.text(TX + ci * TCW, 1, L.glyph + ' ' + L.id, S.aud[li] ? 0 : 2, TCW - 1);
      });
      r.hline(1, 2, 104, '-', 2);
      const cells = [];
      for (let i = 0; i < TROWS; i++) cells.push(new Array(vis.length));
      vis.forEach(function (li, ci) {
        const L = M.layers[li], i1 = U.lb(L.t, tB, L.n);
        for (let k = U.lb(L.t, tA, L.n); k < i1; k++) {
          const ri = Math.round(L.gb[k] * sub) - s0;
          if (ri < 0 || ri >= TROWS) continue;
          (cells[ri][ci] = cells[ri][ci] || []).push(k);
        }
      });
      for (let i = 0; i < TROWS; i++) {
        const step = s0 + i, y = 3 + i, gbeat = Math.floor(step / sub);
        if (step < 0 || gbeat >= M.nb) continue;
        const bb = M.bars[M.barOfBeat(gbeat)], ss = step - gbeat * sub, beat = gbeat - bb.beat;
        const lab = U.lpad(M.barOfBeat(gbeat) + 1, 3) + '.' + (beat + 1) + '.' + (ss + 1);
        r.text(2, y, lab, ss === 0 ? 0 : 2);
        if (beat === 0 && ss === 0) r.text(2, y, lab, 3);
        vis.forEach(function (li, ci) {
          const L = M.layers[li], list = cells[i][ci], x = TX + ci * TCW;
          if (!list) { r.text(x, y, '.', 2); return; }
          let txt;
          if (L.drums) {
            const seen = {}, nm = [];
            list.forEach(function (k) { const n_ = DR.ab(M.drumMap[L.p[k]] || 'drm'); if (!seen[n_]) { seen[n_] = 1; nm.push(n_); } });
            txt = nm.join('+');
          } else {
            let low = list[0];
            list.forEach(function (k) { if (L.p[k] < L.p[low]) low = k; });
            txt = U.pad(M.nn(L.p[low]), 3) + ' ' + U.lpad(L.v[low], 3) + (list.length > 1 ? ' +' + (list.length - 1) : '');
          }
          r.text(x, y, txt, S.aud[li] ? 0 : 2, TCW - 1);
        });
      }
      r.restyle(1, 3 + TBEFORE, 104, 1, 1);
      r.text(2, TROWS + 3, 'current step ' + (cur + 1) + '   (notes sit on the nearest step of the beat grid; playback keeps their exact timing)', 2, 102);
    },
    click: function (col, row, ev, S) {
      const pages = Math.ceil(S.M.layers.length / 8);
      if (row === 0 && pages > 1) {
        if (col >= TPG && col <= TPG + 2) S.trkPage = (S.trkPage + pages - 1) % pages;
        else if (col >= TPG + 15 && col <= TPG + 20) S.trkPage = (S.trkPage + 1) % pages;
      }
    }
  });

  // ---------------------------------------------------------------- MIDI monitor
  const MROWS = 20;
  const CC_NAME = { 0: 'bank select MSB', 1: 'modulation', 2: 'breath', 4: 'foot', 5: 'portamento time', 6: 'data entry MSB', 7: 'volume', 8: 'balance',
    10: 'pan', 11: 'expression', 32: 'bank select LSB', 38: 'data entry LSB', 64: 'sustain', 65: 'portamento', 66: 'sostenuto', 67: 'soft pedal',
    71: 'resonance', 72: 'release', 73: 'attack', 74: 'brightness', 91: 'reverb', 93: 'chorus', 98: 'NRPN LSB', 99: 'NRPN MSB', 100: 'RPN LSB', 101: 'RPN MSB',
    120: 'all sound off', 121: 'reset controllers', 123: 'all notes off' };
  function hexBytes(bytes, max) {
    let s = '';
    for (let i = 0; i < bytes.length && i < max; i++) s += (i ? ' ' : '') + U.hex2(bytes[i]);
    return bytes.length > max ? s + ' ..' : s;
  }
  // one monitor line for channel-message index i of M.ev: { hex, kind, text }
  function decodeEv(M, i) {
    const E = M.info.ev, st = E.st[i], ch = E.ch[i], a = E.a[i], b = E.b[i];
    if (st === 0xF0) {
      const d = E.sysex[a];
      return { hex: hexBytes(d, 6), kind: 'SYX', text: 'system exclusive, ' + d.length + ' bytes' };
    }
    const L = E.lay[i] >= 0 ? M.layers[E.lay[i]] : null;
    const chn = 'ch ' + U.lpad(ch + 1, 2);
    if (st === 0x90 || st === 0x80) {
      const nm = ch === 9 || (L && L.drums) ? (M.drumMap[a] || W.gm.drumLabel(a)) : M.nn(a);
      const on = st === 0x90;
      return { hex: U.hex2(st | ch) + ' ' + U.hex2(a) + ' ' + U.hex2(b), kind: on ? 'ON ' : 'OFF',
        text: U.pad(L ? L.id : '-', 8) + ' ' + U.pad(nm, 6) + (on ? ' vel ' + U.lpad(b, 3) : '') };
    }
    if (st === 0xB0) return { hex: U.hex2(st | ch) + ' ' + U.hex2(a) + ' ' + U.hex2(b), kind: 'CC ', text: chn + '  ' + U.pad(CC_NAME[a] || 'controller ' + a, 18) + ' = ' + b };
    if (st === 0xC0) return { hex: U.hex2(st | ch) + ' ' + U.hex2(a), kind: 'PC ', text: chn + '  program ' + (a + 1) + '  ' + (ch === 9 ? W.gm.kitName(a) : W.gm.name(a)) };
    if (st === 0xE0) return { hex: U.hex2(st | ch) + ' ' + U.hex2(a & 127) + ' ' + U.hex2(a >> 7), kind: 'PB ', text: chn + '  bend ' + (a - 8192 >= 0 ? '+' : '') + (a - 8192) };
    if (st === 0xD0) return { hex: U.hex2(st | ch) + ' ' + U.hex2(a), kind: 'AT ', text: chn + '  channel pressure ' + a };
    if (st === 0xA0) return { hex: U.hex2(st | ch) + ' ' + U.hex2(a) + ' ' + U.hex2(b), kind: 'PAT', text: chn + '  key pressure ' + M.nn(a) + ' = ' + b };
    return { hex: U.hex2(st), kind: '?  ', text: '' };
  }
  panels.push({
    id: 'monitor', cols: 106, rows: MROWS + 4, fps: 15,
    draw: function (r, S) {
      const M = S.M, pos = S.pos, monT = M.monT, monK = M.monK, nMon = M.nMon;
      r.box(0, 0, 106, MROWS + 4, 'MIDI MONITOR  (every message of the .mid file as it plays; newest at the bottom)');
      const last = U.ub(monT, pos, nMon) - 1;
      const rate = last - (U.ub(monT, pos - 1, nMon) - 1);
      r.text(2, 1, 'event ' + Math.max(0, last + 1) + ' of ' + nMon + '   ' + rate + ' events/s   hex = status data1 data2   (9n on, 8n off, Bn cc, Cn program, En bend)', 2, 102);
      r.hline(1, 2, 104, '-', 2);
      for (let j = 0; j < MROWS; j++) {
        const idx = last - (MROWS - 1 - j);
        if (idx < 0) continue;
        const code = monK[idx], t = monT[idx], y = 3 + j;
        let line;
        if (code < 0) {
          const m = M.meta[-code - 1];
          line = U.lpad(U.fmtT(t, 3), 9) + '   ' + U.pad(m.hex.slice(0, 23), 24) + 'META ' + m.txt;
        } else {
          const d = decodeEv(M, code);
          line = U.lpad(U.fmtT(t, 3), 9) + '   ' + U.pad(d.hex, 24) + d.kind + ' ' + d.text;
        }
        r.text(2, y, line, j === MROWS - 1 ? 1 : 0, 102);
      }
      if (!nMon) r.text(2, 4, 'this file holds no events', 2);
    }
  });
})(window.W = window.W || {});
