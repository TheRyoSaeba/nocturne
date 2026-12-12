import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import type { CastFailure, CastSnapshot, RemoteInfo, RemoteState, RemoteTrack } from '../../shared/cast';
import type { Track } from '../../shared/types';
import { findFfmpeg, transcode } from '../transcode';
import { CastManager, type CastTrack, type ManagerOptions } from './manager';
import { RemoteServer, type RemoteServerOptions } from './remoteServer';

export interface CastHost {
  handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R): void;
  listen<A extends unknown[]>(channel: string, fn: (...args: A) => void): void;
  send(channel: string, payload?: unknown): void;
  library: {
    get(id: string): Track | undefined;
    allTracks(): Track[];
    readonly artDir: string;
    readonly transcodeDir: string;
  };
}

export interface CastOptions {
  manager?: Omit<ManagerOptions, 'resolveTrack'>;
  remote?: RemoteServerOptions;
}

export interface CastService {
  manager: CastManager;
  remote: RemoteServer;
  readonly active: boolean;
  dispose(): Promise<void>;
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', weba: 'audio/webm', webm: 'audio/webm',
};

const converting = new Map<string, Promise<string>>();

function toMp3(binary: string, track: Track, cacheDir: string): Promise<string> {
  const target = path.join(cacheDir, `${track.id}-${track.mtime}-cast.mp3`);
  let job = converting.get(target);
  if (!job) {
    job = (async () => {
      if (await fs.stat(target).then(() => true, () => false)) return target;
      const temp = `${target}.part`;
      await new Promise<void>((resolve, reject) => {
        execFile(
          binary,
          ['-v', 'error', '-y', '-i', track.path, '-vn', '-map_metadata', '-1', '-ar', '48000', '-ac', '2',
            '-c:a', 'libmp3lame', '-b:a', '320k', '-f', 'mp3', temp],
          { windowsHide: true, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 },
          (error) => (error ? reject(error) : resolve()),
        );
      });
      await fs.rename(temp, target);
      return target;
    })().finally(() => converting.delete(target));
    converting.set(target, job);
  }
  return job;
}

export async function resolveCastTrack(
  library: CastHost['library'], id: string, compatible: boolean,
): Promise<CastTrack | null> {
  const track = library.get(id);
  if (!track || track.missing) return null;
  let file = track.path;
  let mime = MIME[track.ext.toLowerCase()] ?? 'application/octet-stream';
  const ffmpeg = compatible ? await findFfmpeg() : null;
  if (ffmpeg && mime !== 'audio/mpeg') {
    file = await toMp3(ffmpeg, track, library.transcodeDir);
    mime = 'audio/mpeg';
  } else if (track.playable === 'transcode') {
    file = await transcode(track, library.transcodeDir);
    mime = 'audio/flac';
  }
  return {
    path: file,
    mime,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    artPath: track.artId ? path.join(library.artDir, track.artId) : null,
  };
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const forPhone = (t: Track): RemoteTrack => ({
  id: t.id, title: t.title, artist: t.artist, album: t.album, artId: t.artId, duration: t.duration,
});

export function searchTracks(tracks: Track[], query: string, limit = 50): RemoteTrack[] {
  const present = tracks.filter((t) => !t.missing);
  const q = fold(query).trim();
  const terms = q.split(/\s+/).filter(Boolean);
  if (!terms.length) return present.sort((a, b) => b.addedAt - a.addedAt).slice(0, limit).map(forPhone);
  const rank = (t: Track) => (fold(t.title).startsWith(q) ? 0 : fold(t.title).includes(q) ? 1 : 2);
  return present
    .filter((t) => {
      const text = fold(`${t.title} ${t.artist} ${t.albumArtist} ${t.album}`);
      return terms.every((term) => text.includes(term));
    })
    .map((t) => ({ t, rank: rank(t) }))
    .sort((a, b) => a.rank - b.rank || a.t.artist.localeCompare(b.t.artist) || a.t.album.localeCompare(b.t.album)
      || (a.t.discNo ?? 0) - (b.t.discNo ?? 0) || (a.t.trackNo ?? 0) - (b.t.trackNo ?? 0))
    .slice(0, limit)
    .map(({ t }) => forPhone(t));
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function setupCast(host: CastHost, options: CastOptions = {}): CastService {
  const { handle, listen, send, library } = host;
  const manager = new CastManager({
    ...options.manager,
    resolveTrack: (id, { compatible }) => resolveCastTrack(library, id, compatible),
  });

  let state: RemoteState | null = null;
  const remote = new RemoteServer({
    state: () => state,
    command: (command) => send('cast:remoteCommand', command),
    search: (query) => searchTracks(library.allTracks(), query),
    artFile: (artId) => path.join(library.artDir, artId),
  }, options.remote);

  let qr: { url: string; image: string } | null = null;
  let remoteError: string | null = null;

  async function remoteInfo(): Promise<RemoteInfo> {
    const url = remote.url;
    if (url && qr?.url !== url) {
      const image = await QRCode.toDataURL(url, {
        margin: 1, width: 560, errorCorrectionLevel: 'M', color: { dark: '#120d24', light: '#ffffff' },
      });
      qr = { url, image };
    }
    return { enabled: Boolean(url), url, qr: url ? qr!.image : null, clients: remote.clients, error: remoteError };
  }

  const announceRemote = () => void remoteInfo().then((info) => send('cast:remoteInfo', info));

  manager.on('devices', (devices) => send('cast:devices', devices));
  manager.on('status', (status) => send('cast:status', status));
  manager.on('ended', (ended) => send('cast:ended', ended));
  manager.on('failure', (failure) => send('cast:failure', failure));
  remote.on('clients', announceRemote);

  handle('cast:snapshot', async (): Promise<CastSnapshot> => {
    await remote.refresh();
    return {
      ...manager.listing(),
      status: manager.status(),
      remote: await remoteInfo(),
    };
  });
  listen('cast:scan', (on: boolean) => (on ? manager.startScan() : manager.stopScan()));
  handle('cast:connect', async (id: string) => {
    const name = manager.devices().find((d) => d.id === id)?.name ?? 'the device';
    try {
      await manager.connect(String(id));
    } catch (error) {
      console.error('Cast: could not connect:', (error as Error).message);
      const failure: CastFailure = { kind: 'connection', message: `Couldn’t connect to ${name}`, deviceId: id, trackId: null, token: 0 };
      send('cast:failure', failure);
    }
    return manager.status();
  });
  handle('cast:disconnect', () => manager.disconnect());

  listen('cast:load', (id: string, startAt: number, autoplay: boolean, token: number) => {
    if (typeof id === 'string' && finite(startAt) && finite(token)) void manager.load(id, startAt, Boolean(autoplay), token);
  });
  listen('cast:play', () => void manager.play());
  listen('cast:pause', () => void manager.pause());
  listen('cast:stop', () => void manager.stop());
  listen('cast:seek', (position: number) => {
    if (finite(position)) void manager.seek(position);
  });
  listen('cast:volume', (volume: number) => {
    if (finite(volume)) void manager.setVolume(volume);
  });
  listen('cast:mute', (muted: boolean) => void manager.setMuted(Boolean(muted)));

  handle('cast:setRemote', async (enabled: boolean): Promise<RemoteInfo> => {
    remoteError = null;
    try {
      if (enabled) await remote.start();
      else await remote.stop();
    } catch (error) {
      remoteError = (error as Error).message;
    }
    const info = await remoteInfo();
    send('cast:remoteInfo', info);
    return info;
  });
  listen('cast:remoteState', (next: RemoteState) => {
    state = next;
    remote.push(next);
  });

  return {
    manager,
    remote,
    get active() {
      return manager.status().phase !== 'off' || remote.url !== null;
    },
    async dispose() {
      await Promise.all([manager.dispose(), remote.stop()]);
    },
  };
}
