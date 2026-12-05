/**
 * Playback clock shared by every avatar on screen: "which second of the run are we at" and "how fast".
 * Time is derived from performance.now(), so it stays correct even if frames are dropped.
 */
export class PlayClock {
  private baseSeconds = 0;
  private baseWallMs = 0;
  private running = false;
  private speed = 1;
  private readonly durationSeconds: number;

  constructor(durationSeconds: number) {
    this.durationSeconds = durationSeconds;
  }

  /** Seconds since the start of the run, between 0 and the run's length. */
  now(): number {
    if (!this.running) return this.baseSeconds;
    const elapsed = ((performance.now() - this.baseWallMs) / 1000) * this.speed;
    const seconds = Math.min(this.baseSeconds + elapsed, this.durationSeconds);
    if (seconds >= this.durationSeconds) this.pauseAt(seconds);
    return seconds;
  }

  get playing(): boolean {
    return this.running;
  }

  get rate(): number {
    return this.speed;
  }

  play(): void {
    if (this.running) return;
    if (this.baseSeconds >= this.durationSeconds) this.baseSeconds = 0;
    this.baseWallMs = performance.now();
    this.running = true;
  }

  pause(): void {
    this.pauseAt(this.now());
  }

  /** Playback speed, e.g. 1 = real time, 10 = ten times faster. */
  setRate(rate: number): void {
    this.rebase();
    this.speed = rate;
  }

  seek(seconds: number): void {
    this.baseSeconds = Math.min(Math.max(seconds, 0), this.durationSeconds);
    this.baseWallMs = performance.now();
  }

  private pauseAt(seconds: number): void {
    this.baseSeconds = seconds;
    this.running = false;
  }

  /** Keeps the current position when the speed changes. */
  private rebase(): void {
    this.baseSeconds = this.now();
    this.baseWallMs = performance.now();
  }
}
