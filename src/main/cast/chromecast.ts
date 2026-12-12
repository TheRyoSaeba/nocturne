import { randomBytes } from 'node:crypto';
import { createCastClient, type CastClient } from './castv2';
import { Clock, MediaError, sleep, Superseded, Transport, type Media } from './transport';

export const DEFAULT_MEDIA_RECEIVER = 'CC1AD845';

const NS = {
  connection: 'urn:x-cast:com.google.cast.tp.connection',
  heartbeat: 'urn:x-cast:com.google.cast.tp.heartbeat',
  receiver: 'urn:x-cast:com.google.cast.receiver',
  media: 'urn:x-cast:com.google.cast.media',
};
const RECEIVER = 'receiver-0';
const PLAYABLE = new Set(['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/flac', 'audio/wav', 'audio/ogg', 'audio/webm']);

export interface CastTimings {
  ping: number;
  silence: number;
  poll: number;
  timeout: number;
  load: number;
  retries: number[];
}

export const CAST_TIMINGS: CastTimings = {
  ping: 5000, silence: 17_000, poll: 1000, timeout: 8000, load: 25_000, retries: [800, 2000, 4000],
};

interface Application {
  appId: string;
  sessionId: string;
  transportId: string;
}

interface ReceiverStatus {
  applications?: Application[];
  volume?: { level?: number; muted?: boolean; controlType?: string };
}

interface MediaEntry {
  mediaSessionId: number;
  playerState: 'IDLE' | 'PLAYING' | 'PAUSED' | 'BUFFERING';
  idleReason?: 'CANCELLED' | 'INTERRUPTED' | 'FINISHED' | 'ERROR';
  currentTime?: number;
  media?: { duration?: number | null };
}

interface Message {
  type: string;
  requestId?: number;
  status?: unknown;
}

type Take = (message: Message) => boolean;

interface Pending {
  resolve(message: Message): void;
  reject(error: Error): void;
  take?: Take;
}

export class ChromecastTransport extends Transport {
  private client: CastClient | null = null;
  private readonly sender = `sender-${randomBytes(4).toString('hex')}`;
  private requestId = 0;
  private readonly pending = new Map<number, Pending>();
  private app: Application | null = null;
  private mediaSessionId: number | null = null;
  private previousSessionId: number | null = null;
  private readonly clock = new Clock();
  private heartbeat: NodeJS.Timeout | null = null;
  private poller: NodeJS.Timeout | null = null;
  private heard = 0;
  private closed = false;
  private loading = false;
  private rejoining = false;
  private outcome: 'ended' | 'error' | null = null;
  private holdVolumeUntil = 0;

  constructor(
    private readonly address: { host: string; port: number; name: string },
    private readonly timings: CastTimings = CAST_TIMINGS,
  ) {
    super();
  }

  async connect(): Promise<void> {
    await this.open();
    const reply = await this.ask(NS.receiver, RECEIVER, { type: 'GET_STATUS' });
    this.receiverStatus(reply.status as ReceiverStatus);
    await this.launch();
    this.poller = setInterval(() => this.poll(), this.timings.poll);
  }

  accepts(mime: string): string | null {
    return PLAYABLE.has(mime) ? mime : null;
  }

  async load(media: Media, startAt: number, autoplay: boolean, signal: AbortSignal): Promise<void> {
    this.loading = true;
    this.mediaSessionId = null;
    this.outcome = null;
    this.clock.halt();
    this.clock.set(startAt);
    try {
      if (!this.app) await this.launch(signal);
      this.patch({ state: 'loading', position: startAt, duration: media.duration });
      const reply = await this.ask(
        NS.media,
        this.app!.transportId,
        {
          type: 'LOAD',
          sessionId: this.app!.sessionId,
          autoplay,
          currentTime: startAt,
          media: {
            contentId: media.url,
            contentType: media.mime,
            streamType: 'BUFFERED',
            duration: media.duration || undefined,
            metadata: {
              type: 0,
              metadataType: 3,
              title: media.title,
              artist: media.artist,
              albumName: media.album,
              images: media.artUrl ? [{ url: media.artUrl }] : [],
            },
          },
        },
        this.timings.load,
        signal,
        (message) => {
          if (message.type !== 'MEDIA_STATUS') return true;
          const entry = (message.status as MediaEntry[] | undefined)?.find((e) =>
            e.mediaSessionId !== this.previousSessionId && e.idleReason !== 'INTERRUPTED' && e.idleReason !== 'CANCELLED');
          if (!entry) return false;
          this.mediaSessionId = this.previousSessionId = entry.mediaSessionId;
          this.apply(entry);
          return true;
        },
      );
      if (reply.type === 'LOAD_CANCELLED') throw new Superseded();
      if (reply.type !== 'MEDIA_STATUS') throw new MediaError('The device could not play this song');
      const outcome = this.outcome as 'ended' | 'error' | null;
      if (outcome === 'error') throw new MediaError('The device could not play this song');
      if (outcome === 'ended') queueMicrotask(() => this.emit('ended'));
    } catch (error) {
      this.mediaSessionId = null;
      if (!(error instanceof Superseded)) this.patch({ state: 'idle' });
      throw error;
    } finally {
      this.loading = false;
    }
  }

  async play(): Promise<void> {
    await this.control({ type: 'PLAY' });
  }

  async pause(): Promise<void> {
    await this.control({ type: 'PAUSE' });
  }

  async seek(position: number): Promise<void> {
    const max = this.status.duration ? this.status.duration - 0.5 : position;
    const target = Math.max(0, Math.min(position, max));
    this.clock.set(target);
    this.patch({ position: target });
    await this.control({ type: 'SEEK', currentTime: target });
  }

  async stop(): Promise<void> {
    const id = this.mediaSessionId;
    this.mediaSessionId = null;
    this.clock.halt();
    this.clock.set(0);
    this.patch({ state: 'idle', position: 0 });
    if (id !== null && this.app) {
      await this.ask(NS.media, this.app.transportId, { type: 'STOP', mediaSessionId: id }).catch(() => {});
    }
  }

  async setVolume(volume: number): Promise<void> {
    this.holdVolumeUntil = Date.now() + 1500;
    this.patch({ volume });
    await this.ask(NS.receiver, RECEIVER, { type: 'SET_VOLUME', volume: { level: volume } });
  }

  async setMuted(muted: boolean): Promise<void> {
    this.holdVolumeUntil = Date.now() + 1500;
    this.patch({ muted });
    await this.ask(NS.receiver, RECEIVER, { type: 'SET_VOLUME', volume: { muted } });
  }

  async close(stop: boolean): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.poller) clearInterval(this.poller);
    const client = this.client;
    if (client?.ps) {
      if (stop && this.app) {
        await this.ask(NS.receiver, RECEIVER, { type: 'STOP', sessionId: this.app.sessionId }, 2000).catch(() => {});
      }
      try {
        if (this.app) this.send(NS.connection, this.app.transportId, { type: 'CLOSE' });
        this.send(NS.connection, RECEIVER, { type: 'CLOSE' });
      } catch { }
    }
    this.client = null;
    client?.socket?.destroy();
    this.abandon();
  }

  private async open(): Promise<void> {
    const client = createCastClient();
    client.on('error', () => {});
    await new Promise<void>((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        client.socket?.destroy();
        reject(new Error(`Could not connect to ${this.address.name}`));
      };
      const timer = setTimeout(fail, this.timings.timeout);
      client.once('error', fail);
      client.once('close', fail);
      client.connect({ host: this.address.host, port: this.address.port }, () => {
        clearTimeout(timer);
        client.removeListener('error', fail);
        client.removeListener('close', fail);
        resolve();
      });
    });
    if (this.closed) {
      client.socket?.destroy();
      throw new Superseded();
    }
    this.client = client;
    this.heard = Date.now();
    client.on('message', (source: string, _destination: string, namespace: string, data: unknown) => {
      if (client === this.client) this.receive(source, namespace, data);
    });
    client.once('close', () => void this.dropped(client));
    this.send(NS.connection, RECEIVER, { type: 'CONNECT' });
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (Date.now() - this.heard > this.timings.silence) this.client?.socket?.destroy();
      else {
        try { this.send(NS.heartbeat, RECEIVER, { type: 'PING' }); } catch { }
      }
    }, this.timings.ping);
  }

  private async dropped(client: CastClient): Promise<void> {
    if (client !== this.client || this.closed) return;
    this.client = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.abandon();
    if (this.rejoining) return;
    const app = this.app;
    if (!app) return this.lose(`Lost connection to ${this.address.name}`);
    this.rejoining = true;
    this.clock.halt();
    if (this.status.state !== 'idle') this.patch({ state: 'buffering' });
    try {
      for (const delay of this.timings.retries) {
        await sleep(delay);
        if (this.closed) return;
        try {
          await this.open();
          const reply = await this.ask(NS.receiver, RECEIVER, { type: 'GET_STATUS' });
          const running = (reply.status as ReceiverStatus).applications?.some((a) => a.sessionId === app.sessionId);
          if (!running) return this.lose(`Casting was stopped on ${this.address.name}`);
          this.send(NS.connection, app.transportId, { type: 'CONNECT' });
          this.poll();
          return;
        } catch {
          const stale = this.client as CastClient | null;
          this.client = null;
          stale?.socket?.destroy();
        }
      }
      this.lose(`Lost connection to ${this.address.name}`);
    } finally {
      this.rejoining = false;
    }
  }

  private lose(message: string): void {
    if (this.closed) return;
    this.app = null;
    this.mediaSessionId = null;
    this.emit('lost', message);
  }

  private abandon(): void {
    for (const request of this.pending.values()) request.reject(new Error('Connection closed'));
    this.pending.clear();
  }

  private async launch(signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + this.timings.load;
    let reply = await this.ask(
      NS.receiver, RECEIVER, { type: 'LAUNCH', appId: DEFAULT_MEDIA_RECEIVER }, this.timings.load, signal,
    );
    for (;;) {
      if (reply.type === 'LAUNCH_ERROR') break;
      const app = (reply.status as ReceiverStatus | undefined)?.applications?.find((a) => a.appId === DEFAULT_MEDIA_RECEIVER);
      if (app?.transportId) {
        this.app = app;
        this.send(NS.connection, app.transportId, { type: 'CONNECT' });
        return;
      }
      if (Date.now() > deadline) break;
      await sleep(300, signal);
      reply = await this.ask(NS.receiver, RECEIVER, { type: 'GET_STATUS' }, this.timings.timeout, signal);
    }
    throw new Error(`${this.address.name} could not start its media player`);
  }

  private send(namespace: string, destination: string, data: object): void {
    if (!this.client?.ps) throw new Error('Not connected');
    this.client.send(this.sender, destination, namespace, JSON.stringify(data));
  }

  private ask(
    namespace: string, destination: string, data: object, timeout = this.timings.timeout,
    signal?: AbortSignal, take?: Take,
  ): Promise<Message> {
    const requestId = ++this.requestId;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Superseded());
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.pending.delete(requestId);
      };
      const abort = () => {
        settle();
        reject(new Superseded());
      };
      const timer = setTimeout(() => {
        settle();
        reject(new Error('The device did not answer in time'));
      }, timeout);
      signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(requestId, {
        take,
        resolve: (message) => { settle(); resolve(message); },
        reject: (error) => { settle(); reject(error); },
      });
      try {
        this.send(namespace, destination, { ...data, requestId });
      } catch (error) {
        settle();
        reject(error as Error);
      }
    });
  }

  private receive(source: string, namespace: string, data: unknown): void {
    this.heard = Date.now();
    if (typeof data !== 'string') return;
    let message: Message;
    try {
      message = JSON.parse(data) as Message;
    } catch {
      return;
    }
    if (namespace === NS.heartbeat) {
      if (message.type === 'PING') {
        try { this.send(NS.heartbeat, source, { type: 'PONG' }); } catch { }
      }
      return;
    }
    if (namespace === NS.connection) {
      if (message.type !== 'CLOSE') return;
      if (source === this.app?.transportId) this.lose(`Casting was stopped on ${this.address.name}`);
      else if (source === RECEIVER) this.client?.socket?.destroy();
      return;
    }
    const request = message.requestId ? this.pending.get(message.requestId) : undefined;
    if (namespace === NS.receiver && message.type === 'RECEIVER_STATUS') this.receiverStatus(message.status as ReceiverStatus);
    if (namespace === NS.media && message.type === 'MEDIA_STATUS') {
      for (const entry of (message.status as MediaEntry[] | undefined) ?? []) {
        if (entry.mediaSessionId === this.mediaSessionId) this.apply(entry);
      }
    }
    if (request && (request.take?.(message) ?? true)) request.resolve(message);
  }

  private receiverStatus(status: ReceiverStatus | undefined): void {
    if (!status) return;
    const volume = status.volume;
    if (volume && Date.now() >= this.holdVolumeUntil) {
      const next = {
        volume: volume.level ?? this.status.volume,
        muted: volume.muted ?? this.status.muted,
        canSetVolume: volume.controlType !== 'fixed',
      };
      if (next.volume !== this.status.volume || next.muted !== this.status.muted || next.canSetVolume !== this.status.canSetVolume) {
        this.patch(next);
      }
    }
    if (this.app && !status.applications?.some((a) => a.sessionId === this.app!.sessionId)) {
      if (this.loading) this.app = null;
      else this.lose(`Casting was stopped on ${this.address.name}`);
    }
  }

  private apply(entry: MediaEntry): void {
    const duration = entry.media?.duration && entry.media.duration > 0 ? entry.media.duration : this.status.duration;
    const reported = entry.currentTime;
    if (entry.playerState === 'IDLE') {
      if (!entry.idleReason) return;
      this.mediaSessionId = null;
      this.clock.halt();
      if (entry.idleReason === 'FINISHED') {
        this.clock.set(duration);
        this.patch({ state: 'idle', position: duration, duration });
        if (this.loading) this.outcome = 'ended';
        else this.emit('ended');
      } else if (entry.idleReason === 'ERROR') {
        this.patch({ state: 'idle', duration });
        if (this.loading) this.outcome = 'error';
        else this.emit('failed', 'The device could not play this song');
      } else if (entry.idleReason === 'INTERRUPTED' && !this.loading) {
        this.patch({ state: 'idle' });
        this.lose(`Another app is now using ${this.address.name}`);
      } else {
        this.patch({ state: 'idle' });
      }
      return;
    }
    if (reported !== undefined) this.clock.set(reported);
    if (entry.playerState === 'PLAYING') {
      this.clock.start();
      this.patch({ state: 'playing', position: this.clock.read(), duration });
    } else {
      this.clock.halt();
      this.patch({ state: entry.playerState === 'PAUSED' ? 'paused' : 'buffering', position: this.clock.read(), duration });
    }
  }

  private async control(command: { type: string; currentTime?: number }): Promise<void> {
    if (this.mediaSessionId === null || !this.app) return;
    await this.ask(NS.media, this.app.transportId, { ...command, mediaSessionId: this.mediaSessionId });
  }

  private poll(): void {
    const id = this.mediaSessionId;
    if (id === null || !this.app || this.loading || !this.client?.ps) return;
    void this.ask(NS.media, this.app.transportId, { type: 'GET_STATUS' }, this.timings.timeout).then((reply) => {
      if (reply.type !== 'MEDIA_STATUS' || this.mediaSessionId !== id || (reply.status as unknown[]).length) return;
      const nearEnd = this.status.duration > 0 && this.clock.read() >= this.status.duration - 3;
      this.apply({ mediaSessionId: id, playerState: 'IDLE', idleReason: nearEnd ? 'FINISHED' : 'CANCELLED' });
    }, () => {});
  }
}
