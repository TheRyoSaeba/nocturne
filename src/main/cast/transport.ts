import { EventEmitter } from 'node:events';
import type { CastPlayState } from '../../shared/cast';

export interface Media {
  url: string;
  mime: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artUrl: string | null;
  artMime: string | null;
  size: number;
}

export interface TransportStatus {
  state: CastPlayState;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  canSetVolume: boolean;
}

export class MediaError extends Error {
  constructor(message: string, readonly format = false) {
    super(message);
  }
}

export class Superseded extends Error {
  constructor() {
    super('Superseded');
  }
}

export interface TransportEvents {
  status: [];
  ended: [];
  failed: [message: string];
  lost: [message: string];
}

export abstract class Transport extends EventEmitter<TransportEvents> {
  readonly status: TransportStatus = {
    state: 'idle', position: 0, duration: 0, volume: 0.5, muted: false, canSetVolume: true,
  };

  abstract connect(): Promise<void>;
  abstract accepts(mime: string): string | null;
  abstract load(media: Media, startAt: number, autoplay: boolean, signal: AbortSignal): Promise<void>;
  abstract play(): Promise<void>;
  abstract pause(): Promise<void>;
  abstract seek(position: number): Promise<void>;
  abstract stop(): Promise<void>;
  abstract setVolume(volume: number): Promise<void>;
  abstract setMuted(muted: boolean): Promise<void>;
  abstract close(stop: boolean): Promise<void>;

  protected patch(patch: Partial<TransportStatus>): void {
    Object.assign(this.status, patch);
    this.emit('status');
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Superseded());
    const abort = () => {
      clearTimeout(timer);
      reject(new Superseded());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export class Clock {
  private base = 0;
  private since = 0;
  running = false;

  set(position: number): void {
    this.base = Math.max(0, position);
    this.since = Date.now();
  }

  start(): void {
    if (this.running) return;
    this.since = Date.now();
    this.running = true;
  }

  halt(): void {
    this.base = this.read();
    this.running = false;
  }

  read(): number {
    return this.running ? this.base + (Date.now() - this.since) / 1000 : this.base;
  }
}
