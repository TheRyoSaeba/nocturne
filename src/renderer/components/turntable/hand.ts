import { SECONDS_PER_TURN, TURN } from './geometry';

export interface Transport {
  position(): number;
  duration(): number;
  playing(): boolean;
  speed(): number;
  pause(): void;
  hold(): void;
  play(): void;
  seek(time: number): void;
}

export interface ScratchVoice {
  canSound(time: number): boolean;
  grab(time: number): void;
  move(time: number, speed: number): void;
  drop(): void;
}

export type HandPhase = 'off' | 'held' | 'free';

const CATCH = 0.14;
const SPIN_UP = 0.2;
const BRAKE = 0.32;
const DRAG = 0.42;
const MAX_SPEED = 14;

export class Hand {
  phase: HandPhase = 'off';
  time = 0;
  velocity = 0;
  resume = false;
  private tau = CATCH;
  private freeFor = 0;
  private samples: { at: number; time: number }[] = [];
  private gap = 0.016;
  private lastEvent = 0;

  constructor(private readonly transport: Transport, private readonly voice: ScratchVoice) {}

  private clamp(time: number): number {
    const end = this.transport.duration();
    return end > 0 ? Math.min(Math.max(0, time), Math.max(0, end - 0.05)) : Math.max(0, time);
  }

  private take(): void {
    this.resume = this.transport.playing();
    this.time = this.transport.position();
    this.voice.grab(this.time);
    this.transport.hold();
  }

  grab(now: number): void {
    if (this.phase === 'off') this.take();
    this.phase = 'held';
    this.velocity = 0;
    this.lastEvent = 0;
    this.samples = [{ at: now, time: this.time }];
  }

  turn(radians: number, now: number): void {
    if (this.phase !== 'held') return;
    this.time = this.clamp(this.time + (radians / TURN) * SECONDS_PER_TURN);
    this.samples.push({ at: now, time: this.time });
    const gap = now - this.lastEvent;
    if (this.lastEvent && gap < 0.4) this.gap += (gap - this.gap) * 0.35;
    this.lastEvent = now;
  }

  private patience(): number {
    return Math.min(0.32, Math.max(0.07, this.gap * 2.2));
  }

  private handSpeed(now: number): number {
    const patience = this.patience();
    const recent = Math.max(0.12, patience * 1.7);
    while (this.samples.length > 3 && this.samples[1].at < now - recent) this.samples.shift();
    const n = this.samples.length;
    const last = this.samples[n - 1];
    if (n < 2 || now - last.at > patience || last.at - this.samples[0].at < 0.004) return 0;
    let at = 0;
    let time = 0;
    for (const s of this.samples) {
      at += s.at / n;
      time += s.time / n;
    }
    let top = 0;
    let bottom = 0;
    for (const s of this.samples) {
      top += (s.at - at) * (s.time - time);
      bottom += (s.at - at) ** 2;
    }
    return Math.max(-MAX_SPEED, Math.min(MAX_SPEED, top / bottom));
  }

  release(now: number): void {
    if (this.phase !== 'held') return;
    this.velocity = this.handSpeed(now);
    this.coast(this.resume ? CATCH : DRAG);
  }

  private coast(tau: number): void {
    this.phase = 'free';
    this.tau = tau;
    this.freeFor = 0;
  }

  brake(): void {
    if (this.phase === 'off') {
      if (!this.transport.playing()) return;
      if (!this.voice.canSound(this.transport.position())) return this.transport.pause();
      this.take();
      this.velocity = this.transport.speed();
    }
    this.resume = false;
    this.coast(BRAKE);
  }

  spin(): void {
    if (this.phase === 'off') {
      if (this.transport.playing()) return;
      if (!this.voice.canSound(this.transport.position())) return this.transport.play();
      this.take();
      this.velocity = 0;
    }
    this.resume = true;
    this.coast(SPIN_UP);
  }

  tick(now: number, dt: number): void {
    if (this.phase === 'off') return;
    if (this.phase === 'held') {
      this.velocity = this.handSpeed(now);
      const age = Math.max(0, Math.min(this.patience() * 0.8, now - this.samples[this.samples.length - 1].at));
      this.voice.move(this.clamp(this.time + this.velocity * age), this.velocity);
      return;
    }
    const motor = this.resume ? this.transport.speed() : 0;
    this.velocity += (motor - this.velocity) * (1 - Math.exp(-dt / this.tau));
    const next = this.time + this.velocity * dt;
    this.time = this.clamp(next);
    if (next !== this.time) this.velocity = 0;
    this.freeFor += dt;
    this.voice.move(this.time, this.velocity);
    const settled = Math.abs(motor - this.velocity) < (this.resume ? 0.04 : 0.06);
    const stuck = this.velocity === 0 && next !== this.time;
    if (settled || stuck || this.freeFor > 2.5) this.finish();
  }

  finish(): void {
    if (this.phase === 'off') return;
    this.phase = 'off';
    this.velocity = 0;
    this.transport.seek(this.time);
    if (this.resume) this.transport.play();
    else this.transport.pause();
    this.voice.drop();
  }

  cancel(): void {
    if (this.phase === 'off') return;
    this.phase = 'off';
    this.velocity = 0;
    this.voice.drop();
  }
}
