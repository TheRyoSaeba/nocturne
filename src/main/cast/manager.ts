import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CastDevice, CastDevices, CastEnded, CastFailure, CastPhase, CastStatus } from '../../shared/cast';
import { ChromecastTransport, type CastTimings } from './chromecast';
import { DlnaTransport, type DlnaTimings } from './dlna';
import { CastScanner, type CastService } from './mdns';
import { MediaServer } from './mediaServer';
import { addressFor, lanAddresses } from './net';
import { describeRenderer, SsdpScanner, type Renderer, type SsdpOptions } from './ssdp';
import { MediaError, Superseded, type Transport } from './transport';

export interface CastTrack {
  path: string;
  mime: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artPath: string | null;
}

export type ResolveTrack = (
  id: string, options: { compatible: boolean },
) => CastTrack | null | Promise<CastTrack | null>;

export type DeviceTarget =
  | { kind: 'chromecast'; id?: string; name: string; host: string; port?: number; model?: string }
  | { kind: 'dlna'; location: string };

export interface ManagerOptions {
  resolveTrack: ResolveTrack;
  discovery?: boolean;
  ssdp?: SsdpOptions;
  dlnaTimings?: DlnaTimings;
  castTimings?: CastTimings;
}

interface Events {
  devices: [CastDevices];
  status: [CastStatus];
  ended: [CastEnded];
  failure: [CastFailure];
}

interface Target {
  device: CastDevice;
  create(): Transport;
  fixed: boolean;
  seen: number;
}

interface Current {
  trackId: string;
  token: number;
  startAt: number;
  autoplay: boolean;
  compatible: boolean;
  duration: number;
  url: string;
  pending: boolean;
  ended: boolean;
}

const IMAGE: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
};

export class CastManager extends EventEmitter<Events> {
  private readonly targets = new Map<string, Target>();
  private readonly media = new MediaServer();
  private transport: Transport | null = null;
  private device: CastDevice | null = null;
  private phase: CastPhase = 'off';
  private current: Current | null = null;
  private abort: AbortController | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private connection = 0;
  private tokens = 0;
  private wantedVolume: number | null = null;
  private volumeTask: Promise<void> | null = null;
  private ssdp: SsdpScanner | null = null;
  private mdns: CastScanner | null = null;
  private prune: NodeJS.Timeout | null = null;

  constructor(private readonly options: ManagerOptions) {
    super();
  }

  get scanning(): boolean {
    return this.ssdp !== null;
  }

  devices(): CastDevice[] {
    return [...this.targets.values()].map((t) => t.device).sort((a, b) => a.name.localeCompare(b.name));
  }

  startScan(): void {
    if (this.scanning || this.options.discovery === false) return this.announce();
    const started = Date.now();
    this.ssdp = new SsdpScanner(this.options.ssdp);
    this.ssdp.on('found', (renderer) => this.addRenderer(renderer, false));
    this.ssdp.on('lost', (id) => this.remove(`dlna:${id}`));
    this.ssdp.start();
    if (!this.options.ssdp?.target) {
      this.mdns = new CastScanner();
      this.mdns.on('found', (service) => this.addService(service, false));
      this.mdns.on('lost', (id) => this.remove(`cast:${id}`));
      this.mdns.start();
    }
    this.prune = setTimeout(() => {
      for (const [id, target] of this.targets) if (!target.fixed && target.seen < started) this.remove(id);
    }, 12_000);
    this.announce();
  }

  stopScan(): void {
    if (this.prune) clearTimeout(this.prune);
    this.prune = null;
    this.ssdp?.stop();
    this.ssdp = null;
    this.mdns?.stop();
    this.mdns = null;
    this.announce();
  }

  async addDevice(target: DeviceTarget): Promise<CastDevice | null> {
    if (target.kind === 'chromecast') {
      return this.addService({
        id: target.id ?? `${target.host}:${target.port ?? 8009}`,
        name: target.name,
        model: target.model ?? '',
        host: target.host,
        port: target.port ?? 8009,
      }, true);
    }
    const renderer = await describeRenderer(target.location);
    return renderer ? this.addRenderer(renderer, true) : null;
  }

  private addService(service: CastService, fixed: boolean): CastDevice {
    return this.add(
      { id: `cast:${service.id}`, kind: 'chromecast', name: service.name, model: service.model, host: service.host },
      () => new ChromecastTransport(service, this.options.castTimings),
      fixed,
    );
  }

  private addRenderer(renderer: Renderer, fixed: boolean): CastDevice {
    return this.add(
      { id: `dlna:${renderer.id}`, kind: 'dlna', name: renderer.name, model: renderer.model, host: renderer.host },
      () => new DlnaTransport(renderer, this.options.dlnaTimings),
      fixed,
    );
  }

  private add(device: CastDevice, create: () => Transport, fixed: boolean): CastDevice {
    const known = this.targets.get(device.id);
    this.targets.set(device.id, { device, create, fixed: fixed || Boolean(known?.fixed), seen: Date.now() });
    if (!known || known.device.name !== device.name || known.device.host !== device.host) this.announce();
    return device;
  }

  private remove(id: string): void {
    if (this.device?.id !== id && this.targets.delete(id)) this.announce();
  }

  listing(): CastDevices {
    const network = this.options.discovery === false || lanAddresses().length > 0;
    return { devices: this.devices(), scanning: this.scanning, network };
  }

  private announce(): void {
    this.emit('devices', this.listing());
  }

  status(): CastStatus {
    const from = this.transport?.status;
    const current = this.current;
    const pending = current?.pending ?? false;
    return {
      phase: this.phase,
      device: this.device,
      state: pending ? 'loading' : current && from ? from.state : 'idle',
      trackId: current?.trackId ?? null,
      token: current?.token ?? 0,
      position: pending ? current!.startAt : current ? from?.position ?? 0 : 0,
      duration: (pending ? 0 : from?.duration) || current?.duration || 0,
      volume: from?.volume ?? 0,
      muted: from?.muted ?? false,
      canSetVolume: from?.canSetVolume ?? false,
    };
  }

  private emitStatus(): void {
    this.emit('status', this.status());
  }

  async connect(deviceId: string): Promise<void> {
    const target = this.targets.get(deviceId);
    if (!target) throw new Error('That device is no longer there');
    if (this.device?.id === deviceId && this.phase !== 'off') return;
    await this.teardown(true);
    const generation = ++this.connection;
    const transport = target.create();
    this.transport = transport;
    this.device = target.device;
    this.phase = 'connecting';
    this.wire(transport);
    this.emitStatus();
    let gone = false;
    transport.once('lost', () => { gone = true; });
    try {
      await transport.connect();
      if (gone) throw new Error('The connection closed while connecting');
      if (generation !== this.connection) throw new Superseded();
      await this.media.start(await addressFor(target.device.host));
      if (generation !== this.connection) throw new Superseded();
      this.phase = 'connected';
      this.emitStatus();
    } catch (error) {
      await transport.close(false).catch(() => {});
      if (generation !== this.connection) return;
      await this.teardown(false);
      throw error;
    }
  }

  disconnect(): Promise<void> {
    return this.teardown(true);
  }

  async dispose(): Promise<void> {
    this.stopScan();
    await this.teardown(true);
    this.removeAllListeners();
  }

  private async teardown(stop: boolean): Promise<void> {
    this.connection++;
    this.abort?.abort();
    this.abort = null;
    this.current = null;
    const transport = this.transport;
    if (!transport && this.phase === 'off') return;
    this.transport = null;
    this.device = null;
    this.phase = 'off';
    this.emitStatus();
    await transport?.close(stop).catch(() => {});
    if (!this.transport) await this.media.stop();
  }

  private wire(transport: Transport): void {
    const mine = () => transport === this.transport;
    transport.on('status', () => {
      if (mine()) this.emitStatus();
    });
    transport.on('ended', () => {
      const current = this.current;
      if (!mine() || !current || current.pending || current.ended) return;
      current.ended = true;
      this.emit('ended', { trackId: current.trackId, token: current.token });
    });
    transport.on('failed', (message) => {
      const current = this.current;
      if (!mine() || !current || current.pending || current.ended) return;
      this.trackFailed(current, message, current.autoplay);
    });
    transport.on('lost', (message) => {
      if (!mine() || this.phase === 'connecting') return;
      const failure: CastFailure = {
        kind: 'connection',
        message,
        deviceId: this.device?.id ?? null,
        trackId: this.current?.trackId ?? null,
        token: this.current?.token ?? 0,
      };
      this.emit('failure', failure);
      void this.teardown(false);
    });
  }

  load(trackId: string, startAt = 0, autoplay = true, token = ++this.tokens): Promise<void> {
    return this.start({ trackId, token, startAt: Math.max(0, startAt), autoplay, compatible: false });
  }

  play(): Promise<void> {
    return this.command((t) => t.play());
  }

  pause(): Promise<void> {
    return this.command((t) => t.pause());
  }

  seek(position: number): Promise<void> {
    return this.command((t) => t.seek(position));
  }

  stop(): Promise<void> {
    this.abort?.abort();
    this.current = null;
    return this.command((t) => t.stop());
  }

  setVolume(volume: number): Promise<void> {
    this.wantedVolume = Math.min(1, Math.max(0, volume));
    this.volumeTask ??= this.sendVolume();
    return this.volumeTask;
  }

  async setMuted(muted: boolean): Promise<void> {
    await this.transport?.setMuted(muted).catch((error: Error) => this.reportCommand(error));
  }

  private async sendVolume(): Promise<void> {
    try {
      await Promise.resolve();
      while (this.wantedVolume !== null) {
        const volume = this.wantedVolume;
        this.wantedVolume = null;
        await this.transport?.setVolume(volume).catch((error: Error) => this.reportCommand(error));
      }
    } finally {
      this.volumeTask = null;
    }
  }

  private serial(task: () => Promise<void>): Promise<void> {
    const run = this.chain.then(task, task);
    this.chain = run.catch(() => {});
    return run;
  }

  private command(run: (transport: Transport) => Promise<void>): Promise<void> {
    const transport = this.transport;
    return this.serial(async () => {
      if (!transport || transport !== this.transport || this.phase !== 'connected') return;
      try {
        await run(transport);
      } catch (error) {
        if (transport !== this.transport || error instanceof Superseded) return;
        const current = this.current;
        if (!(error instanceof MediaError) || !current) this.reportCommand(error as Error);
        else if (!current.ended) this.trackFailed(current, error.message, true, error.format);
      }
    });
  }

  private start(request: Pick<Current, 'trackId' | 'token' | 'startAt' | 'autoplay' | 'compatible'>): Promise<void> {
    const transport = this.transport;
    if (!transport || this.phase !== 'connected') return Promise.resolve();
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    const current: Current = { ...request, duration: 0, url: '', pending: true, ended: false };
    this.current = current;
    this.emitStatus();
    const stale = () => abort.signal.aborted || current !== this.current || transport !== this.transport;
    return this.serial(async () => {
      while (!stale()) {
        try {
          await this.perform(current, transport, abort.signal);
          if (stale()) return;
          current.pending = false;
          this.emitStatus();
          return;
        } catch (error) {
          if (stale() || error instanceof Superseded) return;
          const format = error instanceof MediaError && error.format;
          if (error instanceof MediaError && !current.compatible && (format || this.reachable(current))) {
            current.compatible = true;
            continue;
          }
          current.pending = false;
          current.ended = true;
          this.reportTrack(current, (error as Error).message, format);
          return;
        }
      }
    });
  }

  private async perform(current: Current, transport: Transport, signal: AbortSignal): Promise<void> {
    const resolve = async (compatible: boolean): Promise<CastTrack> => {
      let track: CastTrack | null;
      try {
        track = await this.options.resolveTrack(current.trackId, { compatible });
      } catch (error) {
        console.error('Could not prepare a song for casting:', (error as Error).message);
        throw new Error('This song could not be prepared for the device');
      }
      if (!track) throw new Error('That song is not available');
      return track;
    };
    let track = await resolve(current.compatible);
    if (!transport.accepts(track.mime) && !current.compatible) {
      current.compatible = true;
      track = await resolve(true);
    }
    const info = await fs.stat(track.path).catch(() => null);
    if (!info?.isFile()) throw new Error('That file is no longer available');
    if (signal.aborted) throw new Superseded();

    const mime = transport.accepts(track.mime) ?? track.mime;
    const artMime = track.artPath ? IMAGE[path.extname(track.artPath).toLowerCase()] ?? null : null;
    current.duration = track.duration;
    current.url = this.media.add(track.path, mime);
    const artUrl = track.artPath && artMime ? this.media.add(track.artPath, artMime) : null;

    await transport.load({
      url: current.url,
      mime,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      artUrl,
      artMime,
      size: info.size,
    }, current.startAt, current.autoplay, signal);
  }

  private trackFailed(current: Current, message: string, autoplay: boolean, format = false): void {
    current.ended = true;
    if (!current.compatible && (format || this.reachable(current))) {
      const position = this.transport?.status.position ?? 0;
      void this.start({ ...current, autoplay, compatible: true, startAt: position > 2 ? position : current.startAt });
    } else {
      this.reportTrack(current, message, format);
    }
  }

  private reachable(current: Current): boolean {
    return Boolean(current.url) && this.media.listening && this.media.hits(current.url) > 0;
  }

  private reportTrack(current: Current, message: string, format = false): void {
    const unreachable = !format && Boolean(current.url) && this.media.listening && !this.media.hits(current.url);
    this.emit('failure', {
      kind: unreachable ? 'unreachable' : 'track',
      message: unreachable
        ? `${this.device?.name ?? 'The device'} couldn’t reach this computer. Allow Nocturne in Windows Firewall for private networks.`
        : message,
      deviceId: this.device?.id ?? null,
      trackId: current.trackId,
      token: current.token,
    });
    this.emitStatus();
  }

  private reportCommand(error: Error): void {
    console.error('Cast command failed:', error.message);
    this.emit('failure', {
      kind: 'command',
      message: `${this.device?.name ?? 'The device'} didn’t respond`,
      deviceId: this.device?.id ?? null,
      trackId: this.current?.trackId ?? null,
      token: this.current?.token ?? 0,
    });
  }
}
