/* WATW synth core: MIDI state, voice pool, control-rate engine and master effects.
   Pure ES module (no DOM, no AudioWorklet globals), deterministic: every random stream is seeded.

   Engine layout: a control "tick" runs every CB samples (CB = 32 at 44.1/48 kHz) no matter how render() calls are split.
   At each tick every voice advances its envelope/LFO/pitch and the model refreshes its coefficients; between ticks voices
   render in chunks of at most CB samples with a linear gain ramp, which also gives the anti-click attack and release. */

import { sinCyc, clamp, mtof, rnd, Reverb, Chorus, Limiter } from './synth-dsp.mjs';
import { MODELS_A } from './synth-models.mjs';
import { MODELS_B } from './synth-models2.mjs';
import { DRUM_MODEL } from './synth-drums.mjs';
import { melodicPreset, drumPreset, ORIGINALS } from './synth-programs.mjs';

export { ORIGINALS };

const MODELS = Object.assign({}, MODELS_A, MODELS_B, { drum: DRUM_MODEL });

const FREE = 0, ON = 1, REL = 2, DIE = 3;
const ATK = 0, DEC = 1, SUS = 2;
const CBMAX = 128;
const SLACK = 24;
const LN2_1200 = Math.LN2 / 1200;
const REV_IN = 0.30;
const REV_OUT = 0.55;
const CHO_OUT = 0.85;
const MASTER_TRIM = 1.2;

class Voice {
  constructor() {
    this.f = new Float64Array(320);
    this.i = new Int32Array(16);
    this.dl = null;
    this.tbl = null;
    this.st = FREE; this.stage = ATK;
    this.ch = 0; this.note = 0; this.vel = 0; this.vl = 0;
    this.drum = false; this.gate = false; this.hold = 0; this.group = 0;
    this.P = null; this.model = null;
    this.f0 = 440; this.freq = 440; this.t = 0; this.lfo = 0;
    this.lvl = 0; this.sus = 1; this.atkR = 0; this.decC = 0; this.relC = 0; this.relT = 0.2; this.fadeC = 0;
    this.gain0 = 0; this.gm = 1; this.g = 0; this.dg = 0; this.gT = 0;
    this.pl = 0.7071; this.pr = 0.7071; this.rs = 0; this.cs = 0; this.panS = 0;
    this.stereo = false;
    this.bri = 1; this.mod = 0; this.prs = 0;
    this.age = 0; this.loud = 0; this.eAcc = 0; this.nAcc = 0; this.done = false;
  }
}

class Chan {
  constructor(idx) { this.idx = idx; this.power(); }

  power() {
    this.prog = 0; this.bankM = 0; this.bankL = 0; this.rhythm = this.idx === 9;
    this.vol = 100; this.pan = 64; this.rev = 40; this.cho = 0;
    this.bendRange = 2; this.fine = 0; this.coarse = 0;
    this.resetCtl();
  }

  // The controllers CC121 ("reset all controllers") restores.
  resetCtl() {
    this.mod = 0; this.sus = 0; this.sost = 0; this.soft = 0; this.bend = 0; this.press = 0; this.expr = 127;
    this.rpnM = 127; this.rpnL = 127; this.nrpn = false; this.dataM = 0; this.dataL = 0;
    this.cc71 = 64; this.cc72 = 64; this.cc73 = 64; this.cc74 = 64; this.cc75 = 64;
    this.ratio = 1; this.gain = 0; this.panT = 0; this.atkMul = 1; this.relMul = 1; this.decMul = 1; this.briMul = 1;
    this.dirty = true;
  }
}

export class Synth {
  constructor(sampleRate, opts) {
    opts = opts || {};
    const sr = sampleRate > 0 ? sampleRate : 48000;
    this.sr = sr;
    const CB = sr <= 50000 ? 32 : sr <= 100000 ? 64 : 128;
    this.CB = CB;
    const S = this.S = {
      sr, CB, dt: CB / sr,
      vb: new Float64Array(CBMAX), vs: new Float64Array(CBMAX),
      t1: new Float64Array(CBMAX), t2: new Float64Array(CBMAX), t3: new Float64Array(CBMAX),
      tabs: new Map(),
      // Shared read-only single-cycle tables, built once per key.
      table(key, len, build) {
        let t = this.tabs.get(key);
        if (!t) {
          t = new Float32Array(len + 2);
          build(t);
          t[len] = t[0]; t[len + 1] = t[1];
          if (this.tabs.size >= 700) this.tabs.delete(this.tabs.keys().next().value);
          this.tabs.set(key, t);
        }
        return t;
      },
      dlSize: Math.max(4096, 1 << Math.ceil(Math.log2(sr / 12 + 8))),
    };
    this.chan = [];
    for (let i = 0; i < 16; i++) this.chan.push(new Chan(i));
    this.maxVoices = 64;
    this.voices = [];
    this.nLive = 0;
    this.ageCounter = 0;
    this.seedState = 0x2545F491;
    this.tickLeft = 0;
    this.mL = new Float64Array(CBMAX); this.mR = new Float64Array(CBMAX);
    this.rv = new Float64Array(CBMAX); this.cv = new Float64Array(CBMAX);
    this.rev = new Reverb(sr); this.cho = new Chorus(sr); this.lim = new Limiter(sr);
    this.master = 1; this.mVol = 1; this.mFine = 0; this.mCoarse = 0;
    this.revLevel = 0.5; this.choLevel = 0.5;
    this.revHold = 0; this.choHold = 0;
    this.fxGain = 1; this.fxDecay = false;
    this.config({
      maxVoices: typeof opts.maxVoices === 'number' ? opts.maxVoices : 64,
      master: opts.master, reverb: opts.reverb, chorus: opts.chorus,
    });
  }

  get voiceCount() { return this.nLive; }

  get activeVoices() {
    let n = 0;
    for (let i = 0; i < this.voices.length; i++) if (this.voices[i].st !== FREE) n++;
    return n;
  }

  // Linear peak (left, right) of the output since the last takePeak().
  get peak() { return [this.lim.pkL, this.lim.pkR]; }

  takePeak() {
    const p = [this.lim.pkL, this.lim.pkR];
    this.lim.pkL = 0; this.lim.pkR = 0;
    return p;
  }

  config(o) {
    if (!o) return;
    if (typeof o.master === 'number' && isFinite(o.master)) this.master = clamp(o.master, 0, 2);
    if (typeof o.reverb === 'number' && isFinite(o.reverb)) this.revLevel = clamp(o.reverb, 0, 1);
    if (typeof o.chorus === 'number' && isFinite(o.chorus)) this.choLevel = clamp(o.chorus, 0, 1);
    if (typeof o.maxVoices === 'number' && isFinite(o.maxVoices)) {
      this.maxVoices = clamp(Math.round(o.maxVoices), 8, 128);
      while (this.voices.length < this.maxVoices + SLACK) this.voices.push(new Voice());
      while (this.nLive > this.maxVoices) this._stealOne();
    }
  }

  // ---- MIDI input -------------------------------------------------------------------------------------------------------
  midi(status, ch, a, b) {
    if (ch === undefined || ch === null) ch = status & 15;
    ch &= 15;
    a = a | 0; b = b | 0;
    switch (status & 0xF0) {
      case 0x80: this._noteOff(ch, clamp(a, 0, 127)); break;
      case 0x90:
        if (b > 0) this._noteOn(ch, clamp(a, 0, 127), clamp(b, 1, 127)); else this._noteOff(ch, clamp(a, 0, 127));
        break;
      case 0xB0: this._cc(this.chan[ch], clamp(a, 0, 127), clamp(b, 0, 127)); break;
      case 0xC0: this.chan[ch].prog = clamp(a, 0, 127); break;
      case 0xD0: { const c = this.chan[ch]; c.press = clamp(a, 0, 127); break; }
      case 0xE0: { const c = this.chan[ch]; c.bend = (clamp(a, 0, 16383) - 8192) / 8192; c.dirty = true; break; }
      default: break;
    }
  }

  sysex(data) {
    if (!data || data.length < 5) return;
    let s = 0, e = data.length;
    if (data[0] === 0xF0) s = 1;
    if (data[e - 1] === 0xF7) e--;
    const d = Array.prototype.slice.call(data, s, e);
    if (d.length < 4) return;
    const id = d[0];
    if (id === 0x7E && d[2] === 0x09 && (d[3] === 0x01 || d[3] === 0x02 || d[3] === 0x03)) { this._resetAll(); return; }
    if (id === 0x7F && d[2] === 0x04 && d.length >= 6) {
      const v14 = (d[4] & 127) | ((d[5] & 127) << 7);
      if (d[3] === 0x01) { const x = v14 / 16383; this.mVol = x * x; }
      else if (d[3] === 0x03) { this.mFine = (v14 - 8192) * 100 / 8192; this._retune(); }
      else if (d[3] === 0x04) { this.mCoarse = (d[5] & 127) - 64; this._retune(); }
      return;
    }
    if (id === 0x41 && d.length >= 8 && d[2] === 0x42 && d[3] === 0x12 && d[4] === 0x40) {
      if (d[5] === 0x00 && d[6] === 0x7F) { this._resetAll(); return; }
      if (d[5] === 0x00 && d[6] === 0x04) { const x = clamp(d[7], 0, 127) / 127; this.mVol = x * x; return; }
      if ((d[5] & 0xF0) === 0x10 && d[6] === 0x15) {
        const x = d[5] & 15;
        const ch = x === 0 ? 9 : x < 10 ? x - 1 : x;
        this.chan[ch & 15].rhythm = d[7] > 0;
      }
      return;
    }
    if (id === 0x43 && d.length >= 7 && d[2] === 0x4C && d[3] === 0 && d[4] === 0 && d[5] === 0x7E) this._resetAll();
  }

  _retune() { for (let i = 0; i < 16; i++) this.chan[i].dirty = true; }

  _resetAll() {
    this.panic();
    for (let i = 0; i < 16; i++) this.chan[i].power();
    this.mVol = 1; this.mFine = 0; this.mCoarse = 0;
  }

  panic() {
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.st === ON || v.st === REL) this._fade(v, 0.008);
      v.hold = 0;
    }
    for (let i = 0; i < 16; i++) { this.chan[i].sus = 0; this.chan[i].sost = 0; this.chan[i].dirty = true; }
    this.fxDecay = true;
  }

  reset() { this._resetAll(); }

  _cc(c, num, val) {
    switch (num) {
      case 0: c.bankM = val; break;
      case 32: c.bankL = val; break;
      case 1: c.mod = val; break;
      case 6: c.dataM = val; c.dataL = 0; this._data(c, false); break;
      case 38: c.dataL = val; this._data(c, false); break;
      case 96: this._data(c, 1); break;
      case 97: this._data(c, -1); break;
      case 7: c.vol = val; c.dirty = true; break;
      case 10: c.pan = val; c.dirty = true; break;
      case 11: c.expr = val; c.dirty = true; break;
      case 64: this._pedal(c, val >= 64); break;
      case 66: this._sostenuto(c, val >= 64); break;
      case 67: c.soft = val; c.dirty = true; break;
      case 71: case 72: case 73: case 74: case 75: c['cc' + num] = val; c.dirty = true; break;
      case 91: c.rev = val; break;
      case 93: c.cho = val; break;
      case 98: c.rpnL = val; c.nrpn = true; break;
      case 99: c.rpnM = val; c.nrpn = true; break;
      case 100: c.rpnL = val; c.nrpn = false; break;
      case 101: c.rpnM = val; c.nrpn = false; break;
      case 120: this._allSoundOff(c.idx); break;
      case 121: c.resetCtl(); break;
      case 123: case 124: case 125: case 126: case 127: this._allNotesOff(c.idx); break;
      default: break;
    }
  }

  // Data entry for the selected RPN; NRPNs are accepted and ignored so they can never corrupt the RPN state.
  _data(c, step) {
    if (c.nrpn || c.rpnM !== 0) return;
    if (c.rpnL === 0) {
      if (step) c.bendRange = clamp(c.bendRange + step, 0, 24);
      else c.bendRange = clamp(c.dataM + c.dataL / 100, 0, 24);
    } else if (c.rpnL === 1) {
      if (!step) c.fine = (((c.dataM << 7) | c.dataL) - 8192) * 100 / 8192;
    } else if (c.rpnL === 2) {
      if (step) c.coarse = clamp(c.coarse + step, -24, 24);
      else c.coarse = clamp(c.dataM - 64, -24, 24);
    } else return;
    c.dirty = true;
  }

  _pedal(c, down) {
    const was = c.sus >= 64;
    c.sus = down ? 127 : 0;
    if (was && !down) {
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (v.st === ON && v.ch === c.idx && (v.hold & 1)) { v.hold &= ~1; if (!v.hold && !v.gate) this._release(v); }
      }
    }
  }

  _sostenuto(c, down) {
    const was = c.sost >= 64;
    c.sost = down ? 127 : 0;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.st !== ON || v.ch !== c.idx) continue;
      if (down && !was) { if (v.gate) v.hold |= 2; }
      else if (!down && was && (v.hold & 2)) { v.hold &= ~2; if (!v.hold && !v.gate) this._release(v); }
    }
  }

  _allSoundOff(ch) {
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.ch === ch && (v.st === ON || v.st === REL)) this._fade(v, 0.008);
    }
  }

  _allNotesOff(ch) {
    const c = this.chan[ch];
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.st !== ON || v.ch !== ch || v.drum || !v.gate) continue;
      v.gate = false;
      if (c.sus >= 64) v.hold |= 1;
      if (!v.hold) this._release(v);
    }
  }

  // ---- voices ---------------------------------------------------------------------------------------------------------------
  _isDrum(c) { return c.rhythm || c.bankM === 120 || c.bankM === 127; }

  _noteOn(ch, note, vel) {
    const c = this.chan[ch];
    if (c.dirty) this._chanUpdate(c);
    const drum = this._isDrum(c);
    const P = drum ? drumPreset(c.prog, note) : melodicPreset(c.bankM, c.prog);
    if (!P) return;
    const S = this.S;
    if (drum) {
      if (P.group) {
        for (let i = 0; i < this.voices.length; i++) {
          const o = this.voices[i];
          if ((o.st === ON || o.st === REL) && o.drum && o.ch === ch && o.group === P.group) this._fade(o, 0.012);
        }
      }
    } else {
      for (let i = 0; i < this.voices.length; i++) {
        const o = this.voices[i];
        if ((o.st === ON || o.st === REL) && o.ch === ch && o.note === note && !o.drum) this._fade(o, 0.012);
      }
    }
    const v = this._alloc();
    v.st = ON; v.stage = ATK;
    v.ch = ch; v.note = note; v.vel = vel; v.vl = vel / 127;
    v.drum = drum; v.gate = true; v.hold = 0; v.group = P.group | 0;
    v.P = P; v.model = MODELS[P.model];
    v.age = ++this.ageCounter;
    v.f.fill(0); v.i.fill(0);
    this.seedState = (Math.imul(this.seedState, 1664525) + 1013904223) | 0;
    v.i[0] = this.seedState | 1;
    v.t = 0; v.lvl = 0; v.done = false; v.gm = 1; v.stereo = false;
    v.g = 0; v.gT = 0; v.dg = 0;
    v.panS = c.panT;
    v.lfo = rnd(v.i);
    v.f0 = drum ? 1 : mtof(note + P.shift);
    v.freq = v.f0;
    v.atkR = 1 / Math.max(P.atk * c.atkMul, 0.0007);
    v.sus = P.sus;
    v.decC = Math.pow(10, -3 * S.dt / Math.max(P.dec * c.decMul, 0.004));
    v.relT = Math.max(P.rel * c.relMul, 0.004);
    v.gain0 = P.gain * Math.pow(v.vl, drum ? 1.25 : 1.5);
    v.loud = v.gain0 * c.gain * 0.2; v.eAcc = 0; v.nAcc = 0;
    v.bri = 1; v.mod = 0; v.prs = 0;
    v.model.init(S, v, P, note, vel);
    this.nLive++;
    if (this.tickLeft > 0) this._voiceTick(v, this.tickLeft);
  }

  _noteOff(ch, note) {
    const c = this.chan[ch];
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.st !== ON || v.ch !== ch || v.note !== note || !v.gate || v.drum) continue;
      v.gate = false;
      if (c.sus >= 64) v.hold |= 1;
      if (!v.hold) this._release(v);
    }
  }

  _release(v) {
    if (v.st !== ON) return;
    v.st = REL; v.gate = false;
    v.relC = Math.pow(10, -3 * this.S.dt / v.relT);
  }

  _fade(v, secs) {
    if (v.st === ON || v.st === REL) this.nLive--;
    v.st = DIE;
    v.fadeC = Math.pow(10, -3 * this.S.dt / secs);
  }

  _free(v) {
    if (v.st === ON || v.st === REL) this.nLive--;
    v.st = FREE;
  }

  _alloc() {
    if (this.nLive >= this.maxVoices) this._stealOne();
    const vs = this.voices;
    for (let i = 0; i < vs.length; i++) if (vs[i].st === FREE) return vs[i];
    // Every slot is busy fading: recycle the quietest one (an extreme, short-lived situation).
    let best = vs[0];
    for (let i = 1; i < vs.length; i++) if (vs[i].loud < best.loud) best = vs[i];
    this._free(best);
    return best;
  }

  _stealOne() {
    let best = null, bc = 9, bl = Infinity, ba = Infinity;
    const vs = this.voices;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      if (v.st !== ON && v.st !== REL) continue;
      const cls = v.st === REL ? 0 : v.hold ? 1 : 2;
      if (cls < bc || (cls === bc && (v.loud < bl || (v.loud === bl && v.age < ba)))) { best = v; bc = cls; bl = v.loud; ba = v.age; }
    }
    if (best) this._fade(best, 0.010);
  }

  // ---- control rate -------------------------------------------------------------------------------------------------------
  _chanUpdate(c) {
    c.dirty = false;
    c.ratio = Math.pow(2, (c.bend * c.bendRange + c.coarse + this.mCoarse + (c.fine + this.mFine) / 100) / 12);
    const a = c.vol / 127, e = c.expr / 127;
    c.gain = a * a * e * e * (c.soft >= 64 ? 0.7 : 1);
    c.atkMul = Math.pow(2, (c.cc73 - 64) / 32);
    c.relMul = Math.pow(2, (c.cc72 - 64) / 32);
    c.decMul = Math.pow(2, (c.cc75 - 64) / 32);
    c.briMul = Math.pow(2, (c.cc74 - 64) / 64) * (c.soft >= 64 ? 0.8 : 1);
    c.panT = clamp((c.pan - 64) / 63, -1, 1);
  }

  _tick() {
    const chans = this.chan;
    for (let i = 0; i < 16; i++) if (chans[i].dirty) this._chanUpdate(chans[i]);
    const vs = this.voices;
    for (let i = 0; i < vs.length; i++) if (vs[i].st !== FREE) this._voiceTick(vs[i], this.CB);
  }

  // Advances one voice by a control tick; `span` is the number of samples the new gain ramp lasts.
  _voiceTick(v, span) {
    const S = this.S, c = this.chan[v.ch], P = v.P;
    const dt = S.dt * span / S.CB;
    // Loudness for voice stealing is settled here, at a fixed sample position, so it does not depend on how render() was split.
    if (v.nAcc > 0) { v.loud = Math.sqrt(v.eAcc / v.nAcc) * v.gT; v.eAcc = 0; v.nAcc = 0; }
    let lvl = v.lvl;
    if (v.st === DIE) {
      lvl *= v.fadeC;
      if (lvl < 5e-4) { this._free(v); return; }
    } else if (v.st === REL) {
      lvl *= v.relC;
      if (lvl < 1e-4) { this._free(v); return; }
    } else if (v.stage === ATK) {
      lvl += dt * v.atkR;
      if (lvl >= 1) { lvl = 1; v.stage = DEC; }
    } else if (v.stage === DEC) {
      const s = v.sus;
      lvl = s + (lvl - s) * v.decC;
      if (lvl - s < 1e-4) { lvl = s; v.stage = SUS; }
      if (s < 1e-4 && lvl < 1e-4) { this._free(v); return; }
    } else if (v.sus < 1e-4) { this._free(v); return; }
    v.lvl = lvl;
    v.t += dt;

    let r = 1;
    if (!v.drum) {
      r = c.ratio;
      v.lfo += P.vibRate * dt;
      if (v.lfo >= 1) v.lfo -= 1;
      let d = c.mod * 0.3937 + c.press * 0.2;
      if (P.vib > 0) {
        const k = (v.t - P.vibDelay) / P.vibRise;
        d += P.vib * (k <= 0 ? 0 : k >= 1 ? 1 : k);
      }
      if (d > 0) r *= 1 + d * LN2_1200 * sinCyc(v.lfo);
    }
    v.freq = v.f0 * r;
    v.bri = c.briMul * (1 + 0.6 * c.press / 127);
    v.mod = c.mod / 127;
    v.prs = c.press / 127;
    v.model.ctl(S, v);
    if (v.done) { this._free(v); return; }

    const tg = v.gain0 * lvl * v.gm * c.gain;
    v.g = v.gT;
    v.dg = (tg - v.g) / span;
    v.gT = tg;

    v.panS += (c.panT - v.panS) * 0.06;
    const pp = clamp(v.panS + P.pan, -1, 1);
    const th = (pp + 1) * 0.125;
    v.pl = sinCyc(0.25 - th);
    v.pr = sinCyc(th);
    const rs = c.rev * P.rev * (REV_IN / 127);
    v.rs = rs < 1e-5 ? 0 : rs;
    const cs = c.cho * P.cho * (1 / 127);
    v.cs = cs < 1e-4 ? 0 : cs;
  }

  // ---- rendering --------------------------------------------------------------------------------------------------------
  render(outL, outR, start, len) {
    let pos = start | 0, left = len | 0;
    while (left > 0) {
      if (this.tickLeft <= 0) { this._tick(); this.tickLeft = this.CB; }
      const n = left < this.tickLeft ? left : this.tickLeft;
      this._chunk(outL, outR, pos, n);
      pos += n; left -= n; this.tickLeft -= n;
    }
  }

  _chunk(oL, oR, pos, n) {
    const S = this.S, vb = S.vb, vs = S.vs;
    const mL = this.mL, mR = this.mR, rv = this.rv, cv = this.cv;
    mL.fill(0, 0, n); mR.fill(0, 0, n); rv.fill(0, 0, n); cv.fill(0, 0, n);
    const pool = this.voices;
    let any = false;
    for (let k = 0; k < pool.length; k++) {
      const v = pool[k];
      if (v.st === FREE) continue;
      vb.fill(0, 0, n);
      const st = v.stereo;
      if (st) vs.fill(0, 0, n);
      v.model.run(S, v, n);
      let e = 0;
      for (let i = 0; i < n; i++) { const y = vb[i]; e += y * y; }
      if (st) for (let i = 0; i < n; i++) { const y = vs[i]; e += y * y; }
      if (!(e < 1e6)) { this._free(v); continue; }
      any = true;
      v.eAcc += e; v.nAcc += n;
      let g = v.g;
      const dg = v.dg, pl = v.pl, pr = v.pr, rs = v.rs, cs = v.cs;
      if (rs > 0) this.revHold = this.sr * 4;
      if (cs > 0) this.choHold = this.sr * 4;
      if (st) {
        for (let i = 0; i < n; i++) {
          const y = vb[i] * g, s = vs[i] * g;
          mL[i] += y * pl + s; mR[i] += y * pr - s; rv[i] += y * rs; cv[i] += y * cs;
          g += dg;
        }
      } else if (cs === 0) {
        for (let i = 0; i < n; i++) {
          const y = vb[i] * g;
          mL[i] += y * pl; mR[i] += y * pr; rv[i] += y * rs;
          g += dg;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const y = vb[i] * g;
          mL[i] += y * pl; mR[i] += y * pr; rv[i] += y * rs; cv[i] += y * cs;
          g += dg;
        }
      }
      v.g = g;
    }
    let fx = 1;
    if (this.fxDecay) {
      this.fxGain -= n / (0.015 * this.sr);
      if (this.fxGain <= 0) {
        this.fxDecay = false; this.fxGain = 1; fx = 0;
        this.rev.reset(); this.cho.reset(); this.revHold = 0; this.choHold = 0;
      } else fx = this.fxGain;
    }
    if (this.revHold > 0 && this.revLevel > 0) {
      this.rev.process(rv, mL, mR, n, this.revLevel * REV_OUT * fx);
      this.revHold -= n;
      any = true;
    }
    if (this.choHold > 0 && this.choLevel > 0) {
      this.cho.process(cv, mL, mR, n, this.choLevel * CHO_OUT * fx);
      this.choHold -= n;
      any = true;
    }
    if (!any) {
      oL.fill(0, pos, pos + n); oR.fill(0, pos, pos + n);
      this.lim.reset();
      return;
    }
    const t = mL[n - 1] + mR[n - 1];
    if (t - t !== 0) { this.rev.reset(); this.cho.reset(); this.lim.reset(); mL.fill(0, 0, n); mR.fill(0, 0, n); }
    this.lim.process(mL, mR, n, this.master * this.mVol * MASTER_TRIM, oL, oR, pos);
  }
}
