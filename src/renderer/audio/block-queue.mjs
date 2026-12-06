/* Sample-accurate event queue shared by the AudioWorklet processors (and their Node tests).
   Events are stored with an absolute frame number. process() renders one block and calls fire(value) exactly at each
   event's frame, splitting the block into run(offset, length) stretches in between. */

export class BlockQueue {
  constructor() { this.f = []; this.v = []; this.h = 0; }

  get length() { return this.f.length - this.h; }

  push(frame, value) {
    const f = this.f;
    if (f.length === this.h || f[f.length - 1] <= frame) { f.push(frame); this.v.push(value); return; }
    let lo = this.h, hi = f.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (f[m] <= frame) lo = m + 1; else hi = m; }
    f.splice(lo, 0, frame); this.v.splice(lo, 0, value);
  }

  clear() { this.f.length = 0; this.v.length = 0; this.h = 0; }

  process(f0, n, fire, run) {
    let pos = 0;
    while (pos < n) {
      while (this.h < this.f.length && this.f[this.h] <= f0 + pos) {
        const v = this.v[this.h];
        this.v[this.h++] = undefined;
        fire(v);
      }
      const end = this.h < this.f.length ? Math.min(n, this.f[this.h] - f0) : n;
      run(pos, end - pos);
      pos = end;
    }
    if (this.h > 512 && this.h * 2 > this.f.length) { this.f.splice(0, this.h); this.v.splice(0, this.h); this.h = 0; }
  }
}

/* Converts an AudioContext time in seconds to an absolute frame. A time of 0 or less means "as soon as possible". */
export function frameOf(when, sampleRate, nowFrame) {
  return when > 0 ? Math.max(nowFrame, Math.round(when * sampleRate)) : nowFrame;
}
