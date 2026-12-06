/* Silent backend: a wall-clock transport plus a MIDI-derived stand-in for the analyser data (used when Web Audio is unavailable or not started). */
(function (W) {
  'use strict';
  const SR = 32000, NBIN = 2048, NW = 2048, TWO_PI = Math.PI * 2;
  // drum label (W.gm.drumLabel) -> [low Hz, high Hz, strength], by label family
  const BANDS = [
    [/^kick/, [35, 130, 1]], [/^tom/, [70, 500, 0.8]], [/^sn/, [180, 7000, 0.5]], [/^clap/, [800, 6500, 0.5]],
    [/^(rim|stick|click|clave|wood|casta|metro|slap|vslap)/, [700, 5000, 0.4]], [/^(hat|ohat)/, [6000, 15000, 0.4]],
    [/^(crash|crsh|ride|china|splsh|rbell|mbell)/, [3000, 15000, 0.45]], [/^(tamb|jingl|shake|marac|cabas|guir|whis|btree|tri)/, [3500, 14000, 0.35]],
    [/^(bong|cng|timb|ago|cuic|surd|cowbl)/, [300, 3500, 0.45]]
  ];
  const bandCache = {};
  function drumBand(name) {
    let b = bandCache[name];
    if (!b) {
      b = [600, 6000, 0.3];
      for (let i = 0; i < BANDS.length; i++) if (BANDS[i][0].test(name)) { b = BANDS[i][1]; break; }
      bandCache[name] = b;
    }
    return b;
  }
  const lin = new Float32Array(NBIN);
  const parts = [];
  let pool = [];

  function makeSnap() {
    return { ok: true, fake: true, sr: SR, spec: new Float32Array(NBIN).fill(-140), wl: new Float32Array(NW), wr: new Float32Array(NW) };
  }

  function addPartial(f, a, gl, gr) {
    const b = f / (SR / 2 / NBIN), i = Math.floor(b), fr = b - i, p = a * a;
    if (i < 1 || i > NBIN - 4) return;
    lin[i] += p * (1 - fr); lin[i + 1] += p * fr;
    lin[i - 1] += 0.2 * p * (1 - fr); lin[i + 2] += 0.2 * p * fr;
    let o = pool.pop();
    if (!o) o = { f: 0, a: 0, l: 0, r: 0 };
    o.f = f; o.a = a; o.l = gl; o.r = gr;
    parts.push(o);
  }

  const A = W.silent = {
    name: 'silent', available: true, mode: 'silent', M: null, playing: false, pos0: 0, t0: 0, vol: 0.8,
    init: function () { return Promise.resolve(true); },
    load: function (M) { A.M = M; A.pos0 = 0; A.playing = false; },
    reload: function (M) { A.M = M; },
    play: function (pos) { A.pos0 = pos; A.t0 = performance.now(); A.playing = true; },
    pause: function () { if (A.playing) { A.pos0 = A.now(); A.playing = false; } },
    stop: function () { A.pos0 = 0; A.playing = false; },
    seek: function (pos) { A.pos0 = pos; A.t0 = performance.now(); },
    now: function () { return A.playing ? A.pos0 + (performance.now() - A.t0) / 1000 : A.pos0; },
    setVolume: function (v) { A.vol = v; },
    setQuality: function () {},
    audibleChanged: function () {},
    status: function () { return 'silent (visual only)'; },
    makeSnap: makeSnap,
    snapshot: function (S, snap) {
      const M = S.M, pos = S.pos, nl = M.layers.length;
      lin.fill(0);
      while (parts.length) pool.push(parts.pop());
      if (S.playing) {
        for (let li = 0; li < nl; li++) {
          const L = M.layers[li];
          if (!S.aud[li] || L.drums) continue;
          const sus = !!W.gm.sustained[L.voice], g = Math.pow(10, L.gain / 20), th = (L.pan + 1) * Math.PI / 4, gl = Math.cos(th), gr = Math.sin(th);
          const ac = S.act[li];
          for (let q = 0; q < ac.length; q++) {
            const k = ac[q], p = L.p[k], age = pos - L.t[k];
            const f0 = 440 * Math.pow(2, (p - 69) / 12);
            const tau = sus ? 1e9 : 1.4 * Math.pow(2, (60 - p) / 24);
            const a0 = Math.pow(L.v[k] / 127, 1.4) * 0.22 * g * Math.exp(-age / tau) * Math.min(1, age / (sus ? 0.25 : 0.012) + 0.03);
            const nh = sus ? 7 : 9;
            for (let h = 1; h <= nh; h++) {
              const f = f0 * h;
              if (f > 15500) break;
              addPartial(f, a0 / Math.pow(h, sus ? 1.5 : 1.15), gl, gr);
            }
          }
        }
        for (let q = 0; q < S.hits.length; q++) {
          const bd = drumBand(S.hits[q]);
          const i0 = Math.max(1, Math.floor(bd[0] / (SR / 2 / NBIN))), i1 = Math.min(NBIN - 2, Math.floor(bd[1] / (SR / 2 / NBIN)));
          const e = 0.012 * bd[2] * bd[2] / Math.sqrt(Math.max(1, (i1 - i0) / 40));
          for (let i = i0; i <= i1; i++) lin[i] += e;
        }
      }
      const spec = snap.spec;
      for (let i = 0; i < NBIN; i++) {
        const db = 10 * Math.log10(lin[i] * 0.25 + 3e-12);
        const v = spec[i] - 1.6;
        spec[i] = db > v ? db : v;
      }
      parts.sort(function (x, y) { return y.a - x.a; });
      const np = Math.min(14, parts.length), wl = snap.wl, wr = snap.wr;
      for (let i = 0; i < NW; i++) {
        const t = pos + i / SR;
        let l = 0, r = 0;
        for (let j = 0; j < np; j++) {
          const o = parts[j], s = Math.sin(TWO_PI * o.f * t) * o.a;
          l += s * o.l; r += s * o.r;
        }
        wl[i] = Math.tanh(1.4 * l) * 0.6;
        wr[i] = Math.tanh(1.4 * r) * 0.6;
      }
      snap.ok = true; snap.fake = true;
    }
  };
})(window.W = window.W || {});
