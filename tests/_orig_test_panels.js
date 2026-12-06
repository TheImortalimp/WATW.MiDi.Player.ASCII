// Node harness: loads the web sources the way the page does and exercises every panel against all 12 tracks.
global.window = global;
const fs = require('fs'), path = require('path');
const W = global.W = {};
const ORDER = ['markdown.js', 'icons.js', 'model.js', 'raster.js', 'panels1.js', 'panels2.js', 'panels3.js', 'silent.js', 'app.js'];
for (const f of ORDER) require(path.join(__dirname, f));
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
global.performance = global.performance || require('perf_hooks').performance;

const show = process.argv[2] ? process.argv[2].split(',') : [];
const trkSel = process.argv[3] ? parseInt(process.argv[3], 10) - 1 : -1;
const posSel = process.argv[4] ? parseFloat(process.argv[4]) : -1;

const S = W.makeState(data);
S.seek = function () {}; S.toggleMute = function () {}; S.toggleSolo = function () {};
let fails = 0, draws = 0, t0 = Date.now();
const timing = {};

for (let ti = 0; ti < 12; ti++) {
  if (trkSel >= 0 && ti !== trkSel) continue;
  S.setTrack(ti);
  S.playing = true;
  const M = S.M;
  const positions = posSel >= 0 ? [posSel] : [0.2, 20, M.total * 0.33, M.total * 0.6, M.total * 0.92, M.total - 0.1];
  const rasters = {};
  W.panels.forEach(function (d) {
    const rows = typeof d.rows === 'function' ? d.rows(S) : d.rows;
    rasters[d.id] = new W.Raster(d.cols, rows);
  });
  for (const pos of positions) {
    S.pos = pos;
    W.prep(S);
    W.silent.snapshot(S, S.snap);
    for (const d of W.panels) {
      const r = rasters[d.id];
      const tt = process.hrtime.bigint();
      try {
        r.clear();
        d.draw(r, S);
        const h = r.html();
        draws++;
        if (show.indexOf(d.id) >= 0 && (posSel >= 0 || pos === positions[2])) {
          console.log('===== ' + d.id + '  track ' + (ti + 1) + '  pos ' + pos.toFixed(1) + '  (' + d.cols + 'x' + r.rows + ')');
          console.log(h.replace(/<\/?[iub]>/g, ''));
        }
      } catch (e) {
        fails++;
        console.log('FAIL panel ' + d.id + ' track ' + (ti + 1) + ' pos ' + pos + ': ' + e.stack.split('\n').slice(0, 4).join(' | '));
      }
      const dt = Number(process.hrtime.bigint() - tt) / 1e6;
      timing[d.id] = Math.max(timing[d.id] || 0, dt);
    }
  }
}
console.log('draws ' + draws + '  failures ' + fails + '  ' + (Date.now() - t0) + ' ms');
console.log('slowest (ms): ' + Object.keys(timing).sort(function (a, b) { return timing[b] - timing[a]; }).slice(0, 8).map(function (k) { return k + ' ' + timing[k].toFixed(1); }).join('  '));
// click handlers must not throw either
let clickFails = 0;
for (const d of W.panels) {
  if (!d.click) continue;
  try { d.click(10, 3, {}, S); d.click(0, 0, {}, S); d.click(105, 20, {}, S); } catch (e) { clickFails++; console.log('CLICK FAIL ' + d.id + ': ' + e.message); }
}
console.log('click handlers ok: ' + (clickFails === 0));
