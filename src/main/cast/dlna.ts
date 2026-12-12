import { didl, parseUpnpTime, upnpTime } from './didl';
import { request } from './http';
import type { Renderer, UpnpService } from './ssdp';
import { Clock, MediaError, sleep, Superseded, Transport, type Media } from './transport';
import { escapeXml, find, findAll, parseXml, textOf, type XmlNode } from './xml';

export interface DlnaTimings {
  poll: number;
  idlePoll: number;
  startTimeout: number;
  settle: number;
  overrun: number;
}

export const DLNA_TIMINGS: DlnaTimings = { poll: 1000, idlePoll: 2500, startTimeout: 15000, settle: 250, overrun: 6000 };

const VARIANTS: Record<string, string[]> = {
  'audio/mpeg': ['audio/mpeg', 'audio/mp3', 'audio/x-mpeg'],
  'audio/flac': ['audio/flac', 'audio/x-flac'],
  'audio/wav': ['audio/wav', 'audio/x-wav', 'audio/wave'],
  'audio/mp4': ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  'audio/aac': ['audio/aac', 'audio/x-aac', 'audio/vnd.dlna.adts'],
  'audio/ogg': ['audio/ogg', 'audio/x-ogg', 'application/ogg'],
};

class SoapError extends Error {
  constructor(readonly action: string, readonly code: number, description: string) {
    super(`${action} failed (${code}${description ? ` ${description}` : ''})`);
  }
}

const TRANSIENT = new Set([501, 701, 705, 710, 715]);

interface Loaded {
  key: string;
  duration: number;
  started: boolean;
  playAskedAt: number | null;
  pendingSeek: number | null;
  paused: boolean;
  done: boolean;
  stops: number;
  strangers: number;
  atEndSince: number | null;
  holdUntil: number;
}

export class DlnaTransport extends Transport {
  private volumeMax = 100;
  private sink: string[] = [];
  private track: Loaded | null = null;
  private readonly clock = new Clock();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private busy = 0;
  private failures = 0;
  private polls = 0;
  private holdVolumeUntil = 0;

  constructor(readonly renderer: Renderer, private readonly timings: DlnaTimings = DLNA_TIMINGS) {
    super();
  }

  async connect(): Promise<void> {
    await this.transportInfo();
    await Promise.all([this.readSink(), this.readVolumeRange()]);
    this.status.canSetVolume = Boolean(this.renderer.rendering);
    await this.readVolume().catch(() => { this.status.canSetVolume = false; });
    this.schedule();
  }

  accepts(mime: string): string | null {
    if (!this.sink.length || this.sink.includes('*')) return mime;
    return (VARIANTS[mime] ?? [mime]).find((v) => this.sink.includes(v)) ?? null;
  }

  async load(media: Media, startAt: number, autoplay: boolean, signal: AbortSignal): Promise<void> {
    this.busy++;
    this.track = null;
    this.clock.halt();
    try {
      await this.av('Stop', {}, signal).catch(() => {});
      if (signal.aborted) throw new Superseded();
      try {
        await this.retry(() => this.av('SetAVTransportURI', {
          CurrentURI: media.url, CurrentURIMetaData: didl(media),
        }, signal), signal);
      } catch (error) {
        if (error instanceof SoapError) throw new MediaError(error.message, error.code === 714);
        throw error;
      }
      const track: Loaded = {
        key: new URL(media.url).pathname.split('/').pop()!,
        duration: media.duration,
        started: false,
        playAskedAt: null,
        pendingSeek: startAt > 0 ? startAt : null,
        paused: !autoplay,
        done: false,
        stops: 0,
        strangers: 0,
        atEndSince: null,
        holdUntil: 0,
      };
      this.track = track;
      this.clock.set(startAt);
      this.patch({ state: autoplay ? 'loading' : 'paused', position: startAt, duration: media.duration });
      if (autoplay) await this.begin(track, signal);
    } catch (error) {
      const failed = this.track as Loaded | null;
      if (failed) failed.done = true;
      if (signal.aborted) throw new Superseded();
      this.patch({ state: 'idle' });
      throw error;
    } finally {
      this.busy--;
    }
  }

  private async begin(track: Loaded, signal?: AbortSignal): Promise<void> {
    track.paused = false;
    track.stops = 0;
    try {
      await this.retry(() => this.av('Play', { Speed: 1 }, signal), signal);
    } catch (error) {
      if (error instanceof SoapError) throw new MediaError(error.message);
      throw error;
    }
    track.playAskedAt = Date.now();
    const deadline = Date.now() + this.timings.startTimeout;
    let state = '';
    for (;;) {
      const info = await this.transportInfo(signal);
      state = info.state;
      if (info.error) throw new MediaError('The device reported a playback error');
      if (state === 'PLAYING' || Date.now() >= deadline) break;
      await sleep(this.timings.settle, signal);
    }
    if (state !== 'PLAYING') {
      if (state === 'TRANSITIONING') return;
      throw new MediaError('The device did not start playing');
    }
    track.started = true;
    if (track.pendingSeek !== null) {
      const target = track.pendingSeek;
      await this.jump(track, target, signal).catch(() => this.clock.set(0));
      track.pendingSeek = null;
    } else {
      this.clock.set(0);
    }
    this.clock.start();
    this.patch({ state: 'playing', position: this.clock.read() });
  }

  private async jump(track: Loaded, position: number, signal?: AbortSignal): Promise<void> {
    await this.retry(() => this.av('Seek', { Unit: 'REL_TIME', Target: upnpTime(position) }, signal), signal);
    this.clock.set(position);
    track.holdUntil = Date.now() + this.timings.poll * 1.5;
    track.atEndSince = null;
    track.stops = 0;
    this.patch({ position });
  }

  async play(): Promise<void> {
    const track = this.track;
    if (!track || track.done) return;
    await this.command(async () => {
      if (!track.started) {
        this.patch({ state: 'loading' });
        try {
          await this.begin(track);
        } catch (error) {
          track.done = true;
          this.patch({ state: 'idle' });
          throw error;
        }
        return;
      }
      await this.retry(() => this.av('Play', { Speed: 1 }));
      track.paused = false;
      track.stops = 0;
      track.holdUntil = Date.now() + this.timings.poll * 1.5;
      this.clock.start();
      this.patch({ state: 'playing' });
    });
  }

  async pause(): Promise<void> {
    const track = this.track;
    if (!track || track.done) return;
    await this.command(async () => {
      this.clock.halt();
      track.paused = true;
      try {
        await this.av('Pause');
      } catch (error) {
        if (!(error instanceof SoapError)) throw error;
        track.pendingSeek = this.clock.read();
        track.started = false;
        track.playAskedAt = null;
        await this.av('Stop');
      }
      track.holdUntil = Date.now() + this.timings.poll * 1.5;
      this.patch({ state: 'paused', position: this.clock.read() });
    });
  }

  async seek(position: number): Promise<void> {
    const track = this.track;
    if (!track || track.done) return;
    const target = Math.max(0, track.duration > 0 ? Math.min(position, track.duration - 0.5) : position);
    await this.command(async () => {
      if (!track.started) {
        track.pendingSeek = target;
        this.clock.set(target);
        this.patch({ position: target });
        return;
      }
      await this.jump(track, target);
    });
  }

  async stop(): Promise<void> {
    if (this.track) this.track.done = true;
    this.clock.halt();
    this.clock.set(0);
    await this.command(async () => {
      await this.av('Stop').catch(() => {});
      this.patch({ state: 'idle', position: 0 });
    });
  }

  async setVolume(volume: number): Promise<void> {
    if (!this.renderer.rendering) return;
    this.holdVolumeUntil = Date.now() + 3000;
    this.patch({ volume });
    await this.control('SetVolume', { Channel: 'Master', DesiredVolume: Math.round(volume * this.volumeMax) });
  }

  async setMuted(muted: boolean): Promise<void> {
    if (!this.renderer.rendering) return;
    this.holdVolumeUntil = Date.now() + 3000;
    this.patch({ muted });
    await this.control('SetMute', { Channel: 'Master', DesiredMute: muted ? 1 : 0 });
  }

  async close(stop: boolean): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const playing = this.track && !this.track.done;
    this.track = null;
    if (stop && playing) await this.soap(this.renderer.avTransport, 'Stop', {}, undefined, 2000).catch(() => {});
  }

  private schedule(): void {
    if (this.closed) return;
    const active = this.status.state === 'playing' || this.status.state === 'loading' || this.status.state === 'buffering';
    this.timer = setTimeout(() => void this.poll(), active ? this.timings.poll : this.timings.idlePoll);
  }

  private async poll(): Promise<void> {
    try {
      if (!this.busy) await this.read();
      this.failures = 0;
    } catch {
      if (++this.failures >= 4 && !this.closed) {
        this.closed = true;
        this.emit('lost', `Lost connection to ${this.renderer.name}`);
      }
    }
    this.schedule();
  }

  private async read(): Promise<void> {
    if (++this.polls % 4 === 0 && Date.now() > this.holdVolumeUntil) await this.readVolume().catch(() => {});
    const info = await this.transportInfo();
    const track = this.track;
    if (!track || track.done || this.busy) return;
    const position = await this.av('GetPositionInfo');
    if (track !== this.track || track.done || this.busy || this.closed) return;

    const now = Date.now();
    const holding = now < track.holdUntil;
    const reported = parseUpnpTime(textOf(position, 'RelTime'));
    const measured = parseUpnpTime(textOf(position, 'TrackDuration'));
    const duration = measured && measured > 1 ? measured : track.duration;
    const end = Math.min(duration || Infinity, track.duration || Infinity);
    const uri = textOf(position, 'TrackURI');

    if (info.state === 'PLAYING' && uri && !uri.includes(track.key) && !holding) {
      if (++track.strangers >= 2) {
        track.done = true;
        this.closed = true;
        this.emit('lost', `Another app is now using ${this.renderer.name}`);
      }
      return;
    }
    track.strangers = 0;

    if (info.error && this.clock.read() < 3) return this.fail(track, 'The device reported a playback error');

    switch (info.state) {
      case 'PLAYING': {
        track.started = true;
        track.stops = 0;
        if (track.pendingSeek !== null) {
          const target = track.pendingSeek;
          track.pendingSeek = null;
          await this.jump(track, target).catch(() => this.clock.set(0));
          return;
        }
        if (!holding) {
          track.paused = false;
          const estimate = this.clock.read();
          if (reported !== null && (reported > 0 || estimate < 2) && (!this.clock.running || Math.abs(reported - estimate) > 1.5)) {
            this.clock.set(reported);
          }
        }
        this.clock.start();
        const at = this.clock.read();
        const atEnd = end !== Infinity && (at >= end - 1 || (reported !== null && reported >= end - 1));
        track.atEndSince = atEnd ? track.atEndSince ?? now : null;
        if (track.atEndSince !== null && now - track.atEndSince > this.timings.overrun) return this.finish(track, duration);
        this.patch({ state: 'playing', position: Math.min(at, duration || at), duration });
        return;
      }
      case 'PAUSED_PLAYBACK': {
        if (holding && !track.paused) return;
        this.clock.halt();
        if (!track.paused && track.started && this.clock.read() >= end - 1.5) return this.finish(track, duration);
        track.paused = true;
        if (reported !== null && reported > 0) this.clock.set(reported);
        this.patch({ state: 'paused', position: this.clock.read(), duration });
        return;
      }
      case 'TRANSITIONING': {
        if (holding) return;
        this.clock.halt();
        this.patch({ state: track.started ? 'buffering' : 'loading', duration });
        return;
      }
      default: {
        if (holding) return;
        if (!track.started) {
          if (track.playAskedAt && now - track.playAskedAt > this.timings.startTimeout) {
            this.fail(track, 'The device could not play this song');
          }
          return;
        }
        if (track.paused) {
          track.started = false;
          track.playAskedAt = null;
          track.pendingSeek = this.clock.read();
          return;
        }
        if (++track.stops === 1) {
          this.clock.halt();
          const tolerance = Math.min(Math.max(4, Math.min(10, end * 0.04)), end / 2);
          if (end === Infinity || this.clock.read() >= end - tolerance) this.finish(track, duration);
        } else {
          track.done = true;
          this.patch({ state: 'idle', position: this.clock.read() });
        }
      }
    }
  }

  private finish(track: Loaded, duration: number): void {
    track.done = true;
    this.clock.halt();
    this.clock.set(duration);
    this.patch({ state: 'idle', position: duration });
    this.emit('ended');
  }

  private fail(track: Loaded, message: string): void {
    track.done = true;
    this.clock.halt();
    this.patch({ state: 'idle' });
    this.emit('failed', message);
  }

  private async transportInfo(signal?: AbortSignal): Promise<{ state: string; error: boolean }> {
    const reply = await this.av('GetTransportInfo', {}, signal);
    return {
      state: textOf(reply, 'CurrentTransportState'),
      error: textOf(reply, 'CurrentTransportStatus') === 'ERROR_OCCURRED',
    };
  }

  private async readSink(): Promise<void> {
    if (!this.renderer.connection) return;
    const reply = await this.soap(this.renderer.connection, 'GetProtocolInfo', {}).catch(() => null);
    if (!reply) return;
    this.sink = textOf(reply, 'Sink').split(',')
      .map((entry) => entry.split(':')[2]?.split(';')[0].trim().toLowerCase())
      .filter((mime): mime is string => Boolean(mime));
  }

  private async readVolumeRange(): Promise<void> {
    const url = this.renderer.rendering?.scpdUrl;
    if (!url) return;
    const reply = await request(url).catch(() => null);
    if (!reply || reply.status !== 200) return;
    const variable = findAll(parseXml(reply.body), 'stateVariable').find((v) => find(v, 'name')?.text.trim() === 'Volume');
    const max = Number(textOf(variable, 'maximum'));
    if (max > 0) this.volumeMax = max;
  }

  private async readVolume(): Promise<void> {
    if (!this.renderer.rendering) return;
    const reply = await this.control('GetVolume', { Channel: 'Master' });
    const raw = textOf(reply, 'CurrentVolume');
    const mute = await this.control('GetMute', { Channel: 'Master' }).catch(() => null);
    if (Date.now() <= this.holdVolumeUntil || raw === '') return;
    const volume = Math.min(1, Math.max(0, Number(raw) / this.volumeMax));
    const muted = mute ? /^(1|true|yes)$/i.test(textOf(mute, 'CurrentMute')) : this.status.muted;
    if (volume !== this.status.volume || muted !== this.status.muted) this.patch({ volume, muted });
  }

  private async command(run: () => Promise<void>): Promise<void> {
    this.busy++;
    try {
      await run();
    } finally {
      this.busy--;
    }
  }

  private async retry<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (attempt >= 6 || !(error instanceof SoapError) || !TRANSIENT.has(error.code)) throw error;
        await sleep(this.timings.settle * attempt, signal);
      }
    }
  }

  private av(action: string, args: Record<string, string | number> = {}, signal?: AbortSignal): Promise<XmlNode> {
    return this.soap(this.renderer.avTransport, action, args, signal);
  }

  private control(action: string, args: Record<string, string | number>): Promise<XmlNode> {
    return this.soap(this.renderer.rendering!, action, args);
  }

  private async soap(
    service: UpnpService, action: string, args: Record<string, string | number>, signal?: AbortSignal, timeout = 6000,
  ): Promise<XmlNode> {
    const fields = Object.entries({ ...(service === this.renderer.connection ? {} : { InstanceID: 0 }), ...args })
      .map(([name, value]) => `<${name}>${escapeXml(String(value))}</${name}>`)
      .join('');
    const body = '<?xml version="1.0" encoding="utf-8"?>'
      + '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
      + `<s:Body><u:${action} xmlns:u="${escapeXml(service.type)}">${fields}</u:${action}></s:Body></s:Envelope>`;
    const reply = await request(service.controlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${service.type}#${action}"` },
      body,
      timeout,
      signal,
    });
    const tree = parseXml(reply.body);
    if (reply.status !== 200) {
      throw new SoapError(action, Number(textOf(tree, 'errorCode')) || reply.status, textOf(tree, 'errorDescription'));
    }
    return tree;
  }
}
