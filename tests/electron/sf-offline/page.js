'use strict';
// Runs inside the hidden Electron window: renders the scenario from main through the real 'watw-sf' worklet in an
// OfflineAudioContext, then posts the raw PCM and a summary back to main, which makes all the assertions.
(function () {
  const logEl = document.getElementById('log');
  const summary = { pageErrors: [], workerErrors: [], statsCount: 0, maxVoices: 0 };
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

  async function run() {
    const scenario = await (await fetch('scenario.json')).json();
    const ctx = new OfflineAudioContext(2, scenario.frames, scenario.sampleRate);

    await ctx.audioWorklet.addModule('probe-processor.js');
    const probe = new AudioWorkletNode(ctx, 'watw-probe', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    summary.scope = await inbox(probe.port).next((m) => m.type === 'scope', 15000, 'the worklet scope probe');

    let t = performance.now();
    await ctx.audioWorklet.addModule('audio/sf-worklet.js');
    summary.addModuleMs = performance.now() - t;

    const node = new AudioWorkletNode(ctx, 'watw-sf', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { maxVoices: scenario.maxVoices }
    });
    const box = inbox(node.port);
    node.connect(ctx.destination);
    t = performance.now();
    await box.next((m) => m.type === 'ready', 20000, 'the ready message');
    summary.readyMs = performance.now() - t;

    t = performance.now();
    const file = await fetch('soundfonts/GeneralUser-GS.sf2');
    if (!file.ok) throw new Error('soundfont fetch answered ' + file.status);
    const buffer = await file.arrayBuffer();
    summary.fetchMs = performance.now() - t;
    summary.soundfontBytes = buffer.byteLength;

    t = performance.now();
    node.port.postMessage({ cmd: 'soundfont', id: 1, buffer }, [buffer]);
    summary.transferred = buffer.byteLength === 0;
    summary.soundfont = await box.next((m) => m.type === 'soundfont' && m.id === 1, 60000, 'the soundfont reply');
    summary.soundfontRoundTripMs = performance.now() - t;
    const presets = await box.next((m) => m.type === 'presets', 10000, 'the presets list');
    summary.presets = {
      count: presets.list.length,
      violin: presets.list.find((p) => p.bank === 0 && p.program === 40) || null,
      drumKits: presets.list.filter((p) => p.bank === 128).length
    };
    log('soundfont ' + JSON.stringify(summary.soundfont));

    for (const m of scenario.messages) {
      node.port.postMessage(m.cmd === 'sysex' ? Object.assign({}, m, { data: Uint8Array.from(m.data) }) : m);
    }
    await sleep(150);

    t = performance.now();
    const rendered = await ctx.startRendering();
    summary.renderMs = performance.now() - t;
    await sleep(150);

    const stats = box.seen.filter((m) => m.type === 'stats');
    summary.statsCount = stats.length;
    summary.maxVoices = stats.reduce((a, m) => Math.max(a, m.voices), 0);
    summary.workerErrors = box.seen.filter((m) => m.type === 'error').map((m) => m.message);

    const left = rendered.getChannelData(0);
    const right = rendered.getChannelData(1);
    const pcm = new Float32Array(left.length + right.length);
    pcm.set(left, 0);
    pcm.set(right, left.length);
    summary.frames = left.length;
    await post('pcm', pcm.buffer, 'application/octet-stream');
    log('rendered ' + left.length + ' frames in ' + summary.renderMs.toFixed(0) + ' ms');
  }

  run().catch((e) => {
    summary.fatal = String((e && e.stack) || e);
  }).then(() => post('result', JSON.stringify(summary), 'application/json')).catch((e) => {
    log('could not report: ' + e);
  });
})();
