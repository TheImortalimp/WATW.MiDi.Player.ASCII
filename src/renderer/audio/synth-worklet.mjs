/* WATW synth worklet: the self-coded General MIDI synthesizer behind the shared audio-worklet protocol (processor 'watw-synth').
   Messages in (see handle): midi, sysex, flush, panic, reset, config, ping. Messages out: ready, presets (the list of instruments, right after ready), stats,
   error, pong (the answer to ping: messages are handled in order, so it proves that everything sent before the ping has been received).
   SynthEngine is plain JavaScript with an injected sample rate / frame counter / outbox so Node tests drive it without
   AudioWorklet globals; createProcessorClass() wraps it for any AudioWorkletProcessor base class and the registration at
   the bottom only runs inside a worklet scope. Events are scheduled with sample accuracy through BlockQueue. */

import { Synth } from './synth-core.mjs';
import { presetList } from './synth-programs.mjs';
import { BlockQueue, frameOf } from './block-queue.mjs';

const STATS_SECONDS = 0.1;
const MAX_ERRORS = 8;
const MAX_FAILURES = 3;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (isNum(v) ? v : 0);

function toBytes(d) {
  if (d instanceof Uint8Array) return d;
  if (Array.isArray(d)) return Uint8Array.from(d);
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  return null;
}

export class SynthEngine {
  /* opts: { sampleRate, getFrame() -> first frame of the block being (or about to be) rendered, post(msg), maxVoices } */
  constructor(opts) {
    const o = opts || {};
    this.sampleRate = o.sampleRate > 0 ? o.sampleRate : 48000;
    this.getFrame = o.getFrame || (() => 0);
    this.post = o.post || (() => {});
    this.maxVoices = isNum(o.maxVoices) ? o.maxVoices : 64;
    this.synth = new Synth(this.sampleRate, { maxVoices: this.maxVoices });
    this.queue = new BlockQueue();
    this.outL = null;
    this.outR = null;
    this.mono = null;
    this.statInterval = Math.max(1, Math.round(STATS_SECONDS * this.sampleRate));
    this.statFrames = 0;
    this.errors = new Set();
    this.failures = 0;
    this.failed = false;
    this.fireBound = (item) => this.fire(item);
    this.runBound = (offset, len) => this.run(offset, len);
  }

  handle(msg) {
    if (!msg || typeof msg !== 'object') return;
    try {
      switch (msg.cmd) {
        case 'midi': this.onMidi(msg.evs); break;
        case 'sysex': this.onSysex(msg); break;
        case 'flush': this.queue.clear(); break;
        case 'panic': this.queue.clear(); this.synth.panic(); break;
        case 'reset': this.queue.clear(); this.recover(); break;
        case 'config': this.config(msg); break;
        case 'ping': this.post({ type: 'pong', id: msg.id }); break;
        default: break;
      }
    } catch (e) {
      this.report(e);
    }
  }

  report(e) {
    const message = String((e && e.message) || e);
    if (this.errors.has(message) || this.errors.size >= MAX_ERRORS) return;
    this.errors.add(message);
    this.post({ type: 'error', message });
  }

  // A reset also revives an engine that was stopped by repeated render failures.
  recover() {
    if (this.failed) {
      this.synth = new Synth(this.sampleRate, { maxVoices: this.maxVoices });
      this.failed = false;
    } else {
      this.synth.reset();
    }
    this.failures = 0;
  }

  schedule(when, item) {
    this.queue.push(frameOf(num(when), this.sampleRate, this.getFrame()), item);
  }

  onMidi(evs) {
    if (!evs || typeof evs.length !== 'number') return;
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      if (ev && ev.length >= 4) this.schedule(ev[0], ev);
    }
  }

  onSysex(msg) {
    const bytes = toBytes(msg.data);
    if (bytes && bytes.length > 1) this.schedule(msg.when, bytes);
  }

  fire(item) {
    try {
      if (item instanceof Uint8Array) this.synth.sysex(item);
      else this.synth.midi(num(item[1]) & 0xF0, num(item[2]) & 15, num(item[3]), num(item[4]));
    } catch (e) {
      this.report(e);
    }
  }

  config(m) {
    const o = {};
    if (isNum(m.master)) o.master = m.master;
    if (isNum(m.reverb)) o.reverb = m.reverb;
    if (isNum(m.chorus)) o.chorus = m.chorus;
    if (isNum(m.maxVoices)) { o.maxVoices = m.maxVoices; this.maxVoices = m.maxVoices; }
    this.synth.config(o);
  }

  run(offset, len) {
    if (this.failed) {
      this.outL.fill(0, offset, offset + len);
      this.outR.fill(0, offset, offset + len);
      return;
    }
    try {
      this.synth.render(this.outL, this.outR, offset, len);
    } catch (e) {
      this.report(e);
      this.outL.fill(0, offset, offset + len);
      this.outR.fill(0, offset, offset + len);
      if (++this.failures >= MAX_FAILURES) this.failed = true;
      else {
        try { this.synth.reset(); } catch (e2) { this.report(e2); }
      }
    }
  }

  /* Renders left.length frames (any length >= 1) into the two Float32Arrays. Never throws. */
  process(left, right) {
    const n = left.length;
    try {
      this.outL = left;
      this.outR = right;
      this.queue.process(this.getFrame(), n, this.fireBound, this.runBound);
      this.statFrames += n;
      if (this.statFrames >= this.statInterval) {
        this.statFrames = 0;
        const p = this.synth.takePeak();
        this.post({ type: 'stats', voices: this.synth.voiceCount, peak: [p[0], p[1]] });
      }
    } catch (e) {
      this.report(e);
      left.fill(0);
      right.fill(0);
    }
  }

  // Mono outputs get the mix-down of both channels.
  processMono(out) {
    const n = out.length;
    if (!this.mono || this.mono.length < n) this.mono = new Float32Array(n);
    const r = this.mono.length === n ? this.mono : this.mono.subarray(0, n);
    this.process(out, r);
    for (let i = 0; i < n; i++) out[i] = 0.5 * (out[i] + r[i]);
  }
}

export function createProcessorClass(Base, env) {
  return class WatwSynthProcessor extends Base {
    constructor(options) {
      super();
      const po = (options && options.processorOptions) || {};
      this.engine = new SynthEngine({
        sampleRate: env.sampleRate(),
        getFrame: env.frame,
        post: (m) => this.port.postMessage(m),
        maxVoices: po.maxVoices,
      });
      this.port.onmessage = (e) => this.engine.handle(e.data);
      this.port.postMessage({ type: 'ready' });
      this.port.postMessage({ type: 'presets', list: presetList() });
    }

    process(inputs, outputs) {
      const out = outputs && outputs[0];
      if (!out || out.length === 0) return true;
      if (out.length === 1) this.engine.processMono(out[0]);
      else this.engine.process(out[0], out[1]);
      return true;
    }
  };
}

/* global registerProcessor, AudioWorkletProcessor, sampleRate, currentFrame */
if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
  registerProcessor('watw-synth', createProcessorClass(AudioWorkletProcessor, {
    sampleRate: () => sampleRate,
    frame: () => currentFrame,
  }));
}
