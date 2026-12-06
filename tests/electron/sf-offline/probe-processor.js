'use strict';
// Reports what the AudioWorkletGlobalScope really offers, so the SoundFont bundle can be checked against it.
class WatwProbe extends AudioWorkletProcessor {
  constructor() {
    super();
    const names = ['TextDecoder', 'TextEncoder', 'WebAssembly', 'atob', 'btoa', 'performance', 'structuredClone', 'setTimeout',
      'queueMicrotask', 'URL', 'fetch', 'Intl', 'SharedArrayBuffer', 'Atomics', 'MessageChannel', 'FinalizationRegistry'];
    const has = {};
    for (const name of names) has[name] = typeof globalThis[name];
    const report = (wasm) => this.port.postMessage({ type: 'scope', has, sampleRate, currentFrame, wasm });
    if (typeof WebAssembly === 'undefined') {
      report('missing');
    } else {
      WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(
        () => report('compiles'),
        (e) => report('blocked: ' + (e && e.message))
      );
    }
  }

  process() {
    return false;
  }
}

registerProcessor('watw-probe', WatwProbe);
