// Person 4 — GUI Integration: serialized commands, independent of WebGL frames.
export class Playback {
  constructor({api, visuals, onFrame, onStatus, onTransition, onError}) {
    Object.assign(this, {api, visuals, onFrame, onStatus, onTransition, onError});
    this.frame = null;
    this.running = false;
    this.busy = false;
    this.speed = 1;
    this.generation = 0;
    this.blocked = false;
    this.pauseVersion = 0;
    this.pauseRequested = false;
  }
  notify() { this.onStatus(this); }
  pause() {
    this.pauseVersion++;
    this.pauseRequested = this.busy;
    this.running = false;
    clearTimeout(this.timer);
    this.notify();
  }
  play() {
    if (!this.frame || this.frame.snapshot.terminated || this.blocked) return;
    clearTimeout(this.timer);
    this.pauseRequested = false;
    this.running = true;
    this.notify();
    if (!this.busy) this.step(true);
  }
  setSpeed(speed) {
    if (![0.5, 1, 2, 5].includes(speed)) throw new Error('Unsupported speed');
    this.speed = speed;
  }
  async replace(settings) {
    this.pause();
    const generation = ++this.generation;
    const previous = this.frame;
    this.visuals.cancel();
    this.busy = true;
    this.notify();
    try {
      const next = await this.api.start(settings);
      if (generation !== this.generation) { this.api.remove(next.session_id); return; }
      this.frame = next;
      this.blocked = false;
      this.onFrame(next);
      if (previous) this.api.remove(previous.session_id);
    } catch (error) {
      if (generation === this.generation) { this.blocked = true; this.onError(error); }
    } finally {
      if (generation === this.generation) { this.busy = false; this.notify(); }
    }
  }
  async step(autoplay = false) {
    if (this.busy || this.blocked || !this.frame || this.frame.snapshot.terminated) return;
    if (this.running && !autoplay) return;
    this.pauseRequested = false;
    this.busy = true;
    this.notify();
    const generation = this.generation, previous = this.frame;
    try {
      const next = await this.api.step(previous);
      if (generation !== this.generation) return;
      if (next.session_id !== previous.session_id || next.revision <= previous.revision) throw new Error('Outdated transition rejected');
      this.frame = next;
      this.onTransition(next);
      await this.visuals.animate(next, 1600 / this.speed);
      if (generation !== this.generation) return;
      this.onFrame(next);
      if (next.snapshot.terminated) this.running = false;
    } catch (error) {
      if (generation !== this.generation) return;
      this.running = false;
      this.visuals.cancel();
      // A timed-out command may have committed. Read state, never blindly re-step.
      try {
        const latest = await this.api.read(previous.session_id);
        if (generation === this.generation) { this.frame = latest; this.onFrame(latest); }
      } catch { if (generation === this.generation) this.blocked = true; }
      if (generation === this.generation) this.onError(error);
    } finally {
      if (generation === this.generation) {
        this.busy = false;
        this.notify();
        if (this.running && !this.frame.snapshot.terminated) this.timer = setTimeout(() => this.step(true), 30);
      }
    }
  }
}
