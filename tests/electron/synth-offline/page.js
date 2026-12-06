'use strict';
// Runs inside the hidden Electron window: renders every scenario from main through the real 'watw-synth' worklet module
// graph in an OfflineAudioContext, then posts the raw PCM and a summary back to main, which makes all the assertions.
(function () {
  const logEl = document.getElementById('log');
  const summary = { pageErrors: [], runs: {} };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const log = (text) => { logEl.textContent += '\n' + text; };

  window.addEventListener('error', (e) => summary.pageErrors.push(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => summary.pageErrors.push('unhandled rejection: ' + String((e.reason && e.reason.message) || e.reason)));

  // Collects every message of a port from the moment it is attached; next() resolves on the first match, past or future.
  function inbox(port) {
    const seen = [];
    const waiters = [];
    port.onmessage = (e) => {
      const m = e.data;
      seen.push(m);
      for (const w of waiters.slice()) {
        if (w.test(m)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(m);
        }
      }
    };
    return {
      seen,
      next(test, ms, what) {
        const hit = seen.find(test);
        if (hit) return Promise.resolve(hit);
        return new Promise((resolve, reject) => {
          const w = { test };
          const timer = setTimeout(() => {
            const i = waiters.indexOf(w);
            if (i >= 0) waiters.splice(i, 1);
            reject(new Error('timed out waiting for ' + what));
          }, ms);
          w.resolve = (m) => { clearTimeout(timer); resolve(m); };
          waiters.push(w);
        });
      }
    };
  }

  async function post(url, body, type) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': type }, body });
    if (!res.ok) throw new Error('POST ' + url + ' answered ' + res.status);
  }

  async function renderScenario(name, scenario) {
    const run = { name };
    summary.runs[name] = run;
    const ctx = new OfflineAudioContext(2, scenario.frames, scenario.sampleRate);

    // the module graph (synth-worklet.mjs -> synth-core.mjs -> ...) is loaded through relative imports
    let t = performance.now();
    await ctx.audioWorklet.addModule('audio/synth-worklet.mjs');
    run.addModuleMs = performance.now() - t;

    const node = new AudioWorkletNode(ctx, 'watw-synth', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { maxVoices: scenario.maxVoices }
    });
    const box = inbox(node.port);
    node.connect(ctx.destination);
    t = performance.now();
    await box.next((m) => m.type === 'ready', 20000, 'the ready message');
    run.readyMs = performance.now() - t;

    for (const m of scenario.messages) {
      node.port.postMessage(m.cmd === 'sysex' ? Object.assign({}, m, { data: Uint8Array.from(m.data) }) : m);
    }
    await sleep(150);

    t = performance.now();
    const rendered = await ctx.startRendering();
    run.renderMs = performance.now() - t;
    await sleep(150);

    const stats = box.seen.filter((m) => m.type === 'stats');
    run.statsCount = stats.length;
    run.maxVoices = stats.reduce((a, m) => Math.max(a, m.voices), 0);
    run.badStats = stats.filter((m) => !(Number.isFinite(m.voices) && Array.isArray(m.peak) && m.peak.length === 2 && m.peak.every(Number.isFinite))).length;
    run.workerErrors = box.seen.filter((m) => m.type === 'error').map((m) => m.message);

    const left = rendered.getChannelData(0);
    const right = rendered.getChannelData(1);
    const pcm = new Float32Array(left.length + right.length);
    pcm.set(left, 0);
    pcm.set(right, left.length);
    run.frames = left.length;
    await post('pcm/' + name, pcm.buffer, 'application/octet-stream');
    log(name + ': rendered ' + left.length + ' frames in ' + run.renderMs.toFixed(0) + ' ms');
  }

  async function main() {
    const scenarios = await (await fetch('scenario.json')).json();
    for (const name of Object.keys(scenarios)) await renderScenario(name, scenarios[name]);
  }

  main().catch((e) => {
    summary.fatal = String((e && e.stack) || e);
  }).then(() => post('result', JSON.stringify(summary), 'application/json')).catch((e) => {
    log('could not report: ' + e);
  });
})();
