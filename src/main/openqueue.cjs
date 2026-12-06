'use strict';
// Files the OS asked us to open (command line, second instance, open-file) wait here until the renderer has subscribed.
const MAX_PENDING = 16;

class OpenQueue {
  // load(path) -> Promise<payload>; send(payload) delivers it to the renderer; onError(err, path) reports a failed load or send.
  constructor({ load, send, onError = () => {}, max = MAX_PENDING }) {
    this.load = load;
    this.send = send;
    this.onError = onError;
    this.max = max;
    this.pending = [];
    this.subscribed = false;
    this.running = false;
  }

  push(files) {
    for (const file of files) {
      if (this.pending.includes(file)) continue;
      if (this.pending.length >= this.max) this.pending.shift();
      this.pending.push(file);
    }
    this.pump();
  }

  subscribe() {
    this.subscribed = true;
    this.pump();
  }

  unsubscribe() {
    this.subscribed = false;
  }

  // The renderer went away (reload, crash, close): keep what is waiting for the next subscriber.
  reset() {
    this.subscribed = false;
  }

  pump() {
    if (this.running) return;
    this.running = true;
    this.drain().catch((e) => this.onError(e, null));
  }

  // `running` is cleared in the same synchronous step as the last emptiness check, so a push can never be missed.
  async drain() {
    try {
      while (this.subscribed && this.pending.length > 0) {
        const file = this.pending.shift();
        let payload;
        try {
          payload = await this.load(file);
        } catch (e) {
          this.onError(e, file);
          continue;
        }
        if (!this.subscribed) {
          this.pending.unshift(file);
          break;
        }
        try { this.send(payload); } catch (e) { this.onError(e, file); }
      }
    } finally {
      this.running = false;
    }
  }
}

module.exports = { OpenQueue, MAX_PENDING };
