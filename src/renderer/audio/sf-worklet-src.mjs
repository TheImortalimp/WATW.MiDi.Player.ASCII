/* WATW SoundFont engine: spessasynth_core behind the shared audio-worklet protocol (processor 'watw-sf').
   SfEngine is plain JavaScript with injected sampleRate / frame counter / outbox, so Node tests drive it without
   AudioWorklet globals; the thin WatwSfProcessor at the bottom only registers itself inside a worklet scope.
   Messages in (see handle): midi, sysex, flush, panic, reset, config, soundfont, ping. Messages out: ready, soundfont,
   presets, stats, error, pong (the answer to ping: messages are handled in order, so it proves that everything sent
   before the ping has been received). Notes are scheduled with sample accuracy through BlockQueue. */

import { explain } from './sf-vorbis.mjs';
import { SoundBankLoader, SpessaLog, SpessaSynthProcessor } from 'spessasynth_core';
import { BlockQueue, frameOf } from './block-queue.mjs';

SpessaLog.setLogLevel(false, false, false);

const QUANTUM = 128;
const BANK_ID = 'main';
const DEFAULT_VOICES = 256;
const STATS_SECONDS = 0.1;
const FADE_SECONDS = 0.005;
const MAX_ERRORS = 8;
const MAX_RENDER_FAILURES = 3;

const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const c7 = (v) => (v > 127 ? 127 : v > 0 ? v | 0 : 0);
const c14 = (v) => (v > 16383 ? 16383 : v > 0 ? v | 0 : 0);

function asArrayBuffer(x) {
  if (x instanceof ArrayBuffer) return x;
  if (ArrayBuffer.isView(x) && x.buffer instanceof ArrayBuffer) {
    return x.byteOffset === 0 && x.byteLength === x.buffer.byteLength ? x.buffer : x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength);
  }
  return null;
}

/* Preset list for the UI. Drum kits (GM bank 128, GM2/XG bank 120 ...) all report bank 128; duplicates are dropped. */
function listPresets(bank) {
  const seen = new Set();
  const list = [];
  for (const p of bank.presets) {
    const b = p.isDrum ? 128 : p.bankMSB;
    const key = (b * 128 + p.bankLSB) * 128 + p.program;
    if (seen.has(key)) continue;
    seen.add(key);
    const e = { bank: b, program: p.program, name: p.name };
    if (p.bankLSB) e.lsb = p.bankLSB;
    list.push(e);
  }
  list.sort((x, y) => x.bank - y.bank || (x.lsb || 0) - (y.lsb || 0) || x.program - y.program);
  return list;
}

export class SfEngine {
  /* opts: { sampleRate, getFrame() -> frame of the block being (or about to be) rendered, post(msg), maxVoices } */
  constructor(opts) {
    const o = opts || {};
    this.sampleRate = o.sampleRate > 0 ? o.sampleRate : 48000;
    this.getFrame = o.getFrame || (() => 0);
    this.post = o.post || (() => {});
    this.queue = new BlockQueue();
    this.synth = new SpessaSynthProcessor(this.sampleRate, { maxBufferSize: QUANTUM, eventsEnabled: false, effectsEnabled: true });
    this.setVoiceCap(o.maxVoices === undefined ? DEFAULT_VOICES : o.maxVoices);
    this.ready = Promise.resolve(this.synth.ready).catch(() => {});

    this.rendered = false;
    this.nextFrame = 0;
    this.outL = null;
    this.outR = null;
    this.fadeLeft = 0;
    this.fadeTotal = 0;
    this.holdUntil = 0;
    this.pendingReset = false;
    this.failed = false;
    this.renderFailures = 0;
    this.errors = new Set();
    this.statInterval = Math.max(1, Math.round(STATS_SECONDS * this.sampleRate));
    this.statFrames = 0;
    this.peakL = 0;
    this.peakR = 0;
    this.hasBank = false;
    this.fireBound = (item) => this.fire(item);
    this.runBound = (offset, len) => this.run(offset, len);
  }

  handle(msg) {
    if (!msg || typeof msg !== 'object') return undefined;
    try {
      switch (msg.cmd) {
        case 'midi': this.onMidi(msg.evs); break;
        case 'sysex': this.onSysex(msg); break;
        case 'flush': this.queue.clear(); break;
        case 'panic': this.panic(false); break;
        case 'reset': this.panic(true); break;
        case 'config': this.config(msg); break;
        case 'ping': this.post({ type: 'pong', id: msg.id }); break;
        case 'soundfont': return this.loadSoundfont(msg);
        default: break;
      }
    } catch (e) {
      this.report(e);
    }
    return undefined;
  }

  report(e) {
    const message = explain(String((e && e.message) || e));
    if (this.errors.has(message) || this.errors.size >= MAX_ERRORS) return;
    this.errors.add(message);
    this.post({ type: 'error', message });
  }

  now() { return this.rendered ? this.nextFrame : this.getFrame(); }

  schedule(when, item) {
    let frame = frameOf(when, this.sampleRate, this.now());
    if (this.fadeLeft > 0 && frame < this.holdUntil) frame = this.holdUntil;
    this.queue.push(frame, item);
  }

  onMidi(evs) {
    if (!evs || typeof evs.length !== 'number') return;
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      if (ev && ev.length >= 4) this.schedule(ev[0], ev);
    }
  }

  onSysex(msg) {
    const d = msg.data;
    const bytes = d instanceof Uint8Array ? d : Array.isArray(d) ? Uint8Array.from(d) : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : d instanceof ArrayBuffer ? new Uint8Array(d) : null;
    if (bytes && bytes.length > 1) this.schedule(msg.when, bytes);
  }

  fire(item) {
    try {
      if (item instanceof Uint8Array) {
        if (item[0] === 0xF0) this.synth.systemExclusive(item.subarray(1));
        else if (item[0] !== 0xF7) this.synth.systemExclusive(item);
        return;
      }
      const s = this.synth;
      const ch = item[2] & 15;
      const a = item[3];
      const b = item[4];
      switch (item[1] & 0xF0) {
        case 0x80: s.noteOff(ch, c7(a)); break;
        case 0x90: if (c7(b) > 0) s.noteOn(ch, c7(a), c7(b)); else s.noteOff(ch, c7(a)); break;
        case 0xA0: s.polyPressure(ch, c7(a), c7(b)); break;
        case 0xB0: s.controllerChange(ch, c7(a), c7(b)); break;
        case 0xC0: s.programChange(ch, c7(a)); break;
        case 0xD0: s.channelPressure(ch, c7(a)); break;
        case 0xE0: s.pitchWheel(ch, c14(a)); break;
        default: break;
      }
    } catch (e) {
      this.report(e);
    }
  }

  setVoiceCap(n) {
    if (isNum(n)) this.synth.setSystemParameter('voiceCap', clamp(Math.round(n), 8, 256));
  }

  config(m) {
    const s = this.synth;
    if (isNum(m.master)) s.setSystemParameter('gain', clamp(m.master, 0, 2));
    if (isNum(m.reverb)) s.setSystemParameter('reverbGain', clamp(m.reverb, 0, 1));
    if (isNum(m.chorus)) s.setSystemParameter('chorusGain', clamp(m.chorus, 0, 1));
    if (m.maxVoices !== undefined) this.setVoiceCap(m.maxVoices);
  }

  /* Parses on the calling thread (about 30-40 ms for the 32 MB GeneralUser GS, which stalls the audio thread that long)
     and swaps the active bank. Playing voices keep the sample data of the old bank, so replacing while notes sound is
     safe. */
  async loadSoundfont(msg) {
    const id = msg.id;
    let reply;
    try {
      await this.ready;
      const buf = asArrayBuffer(msg.buffer);
      if (!buf || buf.byteLength === 0) throw new Error('no soundfont data');
      const t0 = clock();
      const bank = SoundBankLoader.fromArrayBuffer(buf, { copySampleData: false });
      const list = listPresets(bank);
      if (list.length === 0) throw new Error('soundfont has no presets');
      this.synth.soundBankManager.addSoundBank(bank, BANK_ID, 0, false);
      this.hasBank = true;
      this.failed = false;
      this.renderFailures = 0;
      reply = { type: 'soundfont', id, ok: true, name: String(bank.soundBankInfo.name || ''), presets: list.length, ms: Math.round((clock() - t0) * 10) / 10 };
      this.post(reply);
      this.post({ type: 'presets', list });
    } catch (e) {
      reply = { type: 'soundfont', id, ok: false, error: explain(String((e && e.message) || e)) };
      this.post(reply);
    }
    return reply;
  }

  /* panic: drop pending events, fade the output out over 5 ms, then hard-kill every voice, clear the effect memories and
     release the pedals. Events that arrive during the fade wait for its end so the wipe cannot kill them. */
  panic(withReset) {
    this.queue.clear();
    if (withReset) this.pendingReset = true;
    if (this.fadeLeft > 0) return;
    this.fadeTotal = this.fadeLeft = Math.max(16, Math.round(FADE_SECONDS * this.sampleRate));
    this.holdUntil = this.now() + this.fadeTotal;
  }

  killAll() {
    const s = this.synth;
    s.stopAll(true);
    for (let ch = 0; ch < 16; ch++) {
      s.controllerChange(ch, 64, 0);
      s.controllerChange(ch, 66, 0);
    }
    for (const fx of [s.gsReverbProcessor, s.gsDelayProcessor]) if (fx && typeof fx.clear === 'function') fx.clear();
    const chorus = s.gsChorusProcessor;
    if (chorus) {
      if (chorus.input && typeof chorus.input.clear === 'function') chorus.input.clear();
      if (chorus.delayLine && typeof chorus.delayLine.clear === 'function') chorus.delayLine.clear();
      chorus.feedbackSample = 0;
    }
  }

  finishPanic() {
    try {
      this.killAll();
      if (this.pendingReset) this.synth.reset('gs');
    } catch (e) {
      this.report(e);
    }
    this.pendingReset = false;
    this.failed = false;
    this.renderFailures = 0;
  }

  fade(offset, len) {
    const L = this.outL;
    const R = this.outR;
    const total = this.fadeTotal;
    let left = this.fadeLeft;
    for (let i = offset, end = offset + len; i < end; i++) {
      const g = left / total;
      L[i] *= g;
      R[i] *= g;
      if (left > 0) left--;
    }
    this.fadeLeft = left;
    if (left === 0) this.finishPanic();
  }

  run(offset, len) {
    const L = this.outL;
    const R = this.outR;
    if (!this.failed) {
      try {
        for (let pos = offset, end = offset + len; pos < end; pos += QUANTUM) {
          this.synth.process(L, R, pos, Math.min(QUANTUM, end - pos));
        }
        this.renderFailures = 0;
      } catch (e) {
        this.report(e);
        L.fill(0, offset, offset + len);
        R.fill(0, offset, offset + len);
        if (++this.renderFailures >= MAX_RENDER_FAILURES) this.failed = true;
        else {
          try { this.killAll(); } catch (e2) { this.report(e2); }
        }
      }
    }
    if (this.fadeLeft > 0) this.fade(offset, len);
  }

  /* Renders left.length frames (any length >= 1) into the two Float32Arrays. Never throws. */
  process(left, right) {
    const n = left.length;
    try {
      const f0 = this.getFrame();
      this.rendered = true;
      this.nextFrame = f0 + n;
      this.outL = left;
      this.outR = right;
      left.fill(0);
      right.fill(0);
      this.queue.process(f0, n, this.fireBound, this.runBound);
      let pl = this.peakL;
      let pr = this.peakR;
      for (let i = 0; i < n; i++) {
        let l = left[i];
        let r = right[i];
        if (!(l > -1e6 && l < 1e6)) left[i] = l = 0;
        if (!(r > -1e6 && r < 1e6)) right[i] = r = 0;
        if (l < 0) l = -l;
        if (r < 0) r = -r;
        if (l > pl) pl = l;
        if (r > pr) pr = r;
      }
      this.peakL = pl;
      this.peakR = pr;
      this.statFrames += n;
      if (this.statFrames >= this.statInterval) {
        this.statFrames = 0;
        this.post({ type: 'stats', voices: this.synth.voiceCount, peak: [pl, pr] });
        this.peakL = 0;
        this.peakR = 0;
      }
    } catch (e) {
      this.report(e);
      left.fill(0);
      right.fill(0);
    }
  }
}

if (typeof AudioWorkletProcessor === 'function' && typeof registerProcessor === 'function') {
  class WatwSfProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const po = (options && options.processorOptions) || {};
      this.sink = new Float32Array(QUANTUM);
      this.engine = new SfEngine({
        sampleRate,
        getFrame: () => currentFrame,
        post: (m) => this.port.postMessage(m),
        maxVoices: po.maxVoices
      });
      this.port.onmessage = (e) => { this.engine.handle(e.data); };
      this.port.postMessage({ type: 'ready' });
    }

    process(inputs, outputs) {
      const out = outputs[0];
      if (!out || !out[0]) return true;
      let right = out[1];
      if (!right) {
        if (this.sink.length !== out[0].length) this.sink = new Float32Array(out[0].length);
        right = this.sink;
      }
      this.engine.process(out[0], right);
      return true;
    }
  }
  registerProcessor('watw-sf', WatwSfProcessor);
}
