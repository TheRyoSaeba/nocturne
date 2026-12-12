import path from 'node:path';
import { cleanArt, cleanLyrics, packImages, unpackImages, type OnlineBackup } from './backup';
import { dialog, nativeImage, type BrowserWindow } from 'electron';
import {
  onlineSettings,
  type ArtTarget, type LyricsSearchQuery, type OnlineSettings,
} from '../../shared/online';
import type { LibraryDelta, Track } from '../../shared/types';
import { createArtworkService } from './artwork';
import { createHttp } from './http';
import { createLyricsService } from './lyrics';

export interface OnlineHost {
  handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R): void;
  listen<A extends unknown[]>(channel: string, fn: (...args: A) => void): void;
  send(channel: string, payload?: unknown): void;
  window(): BrowserWindow | null;
  dataDir: string;
  artDir: string;
  getTrack(id: string): Track | undefined;
  allTracks(): Track[];
  settings(): OnlineSettings | undefined;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

function target(value: unknown): ArtTarget {
  const t = value as { type?: unknown; key?: unknown; name?: unknown } | null;
  return t?.type === 'artist' ? { type: 'artist', name: text(t.name) } : { type: 'album', key: text(t?.key) };
}

export function registerOnline(host: OnlineHost) {
  const http = createHttp();
  const dir = path.join(host.dataDir, 'online');
  const settings = () => onlineSettings(host.settings());

  const lyrics = createLyricsService({ dir, http, getTrack: host.getTrack, settings });

  const art = createArtworkService({
    dir,
    artDir: host.artDir,
    http,
    getTrack: host.getTrack,
    allTracks: host.allTracks,
    settings,
    toJpeg: (data) => {
      const image = nativeImage.createFromBuffer(data);
      return image.isEmpty() ? null : image.toJPEG(92);
    },
    onProgress: (progress) => host.send('online:artProgress', progress),
    onOverrides: (overrides, albumKeys) => {
      host.send('online:artOverrides', overrides);
      if (!albumKeys.length) return;
      const changed = new Set(albumKeys);
      const upsert = host.allTracks().filter((t) => changed.has(t.albumKey)).map(art.apply);
      host.send('delta', { upsert, remove: [] } satisfies LibraryDelta);
    },
  });

  host.handle('online:lyrics', (id: string, options?: { fetch?: boolean }) => lyrics.get(text(id), { fetch: Boolean(options?.fetch) }));
  host.handle('online:searchLyrics', (id: string, query?: LyricsSearchQuery) =>
    lyrics.search(text(id), { title: query?.title === undefined ? undefined : text(query.title), artist: query?.artist === undefined ? undefined : text(query.artist) }));
  host.handle('online:previewLyrics', (candidate: string) => lyrics.preview(text(candidate)));
  host.handle('online:chooseLyrics', (id: string, candidate: string) => lyrics.choose(text(id), text(candidate)));
  host.handle('online:editLyrics', (id: string, value: string) => lyrics.edit(text(id), text(value)));
  host.listen('online:setLyricsOffset', (id: string, value: number) => lyrics.setOffset(text(id), Number(value)));
  host.handle('online:resetLyrics', (id: string) => lyrics.reset(text(id)));
  host.handle('online:saveLrc', (id: string, confirmed?: boolean) => lyrics.saveLrc(text(id), confirmed === true));
  host.handle('online:undoLyrics', (id: string) => lyrics.undo(text(id)));
  host.handle('online:undoSaveLrc', (id: string) => lyrics.undoSave(text(id)));

  host.handle('online:searchArt', (to: ArtTarget, query?: string) => art.search(target(to), text(query)));
  host.handle('online:artPreview', (candidate: string) => art.preview(text(candidate)));
  host.handle('online:useArt', (to: ArtTarget, candidate: string) => art.use(target(to), text(candidate)));
  host.handle('online:useArtFile', async (to: ArtTarget) => {
    const window = host.window();
    if (!window) return { ok: false };
    const result = await dialog.showOpenDialog(window, {
      title: 'Choose a picture',
      properties: ['openFile'],
      filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
    });
    return result.canceled || !result.filePaths[0] ? { ok: false } : art.useFile(target(to), result.filePaths[0]);
  });
  host.handle('online:clearArt', (to: ArtTarget) => art.clear(target(to)));
  host.handle('online:undoArt', (to: ArtTarget) => art.undo(target(to)));
  host.handle('online:undoArtFetch', () => art.undoFetch());
  host.handle('online:undoSaveCover', (key: string) => art.undoSaveCover(text(key)));
  host.handle('online:artOverrides', () => art.overrides());
  host.handle('online:saveCover', (key: string, confirmed?: boolean) => art.saveCover(text(key), confirmed === true));
  host.listen('online:fetchMissingArt', (auto?: boolean) => void art.fetchMissing(auto === true).catch((error) => console.error('Cover fetch failed', error)));
  host.listen('online:cancelArtFetch', () => art.cancel());
  host.handle('online:artProgress', () => art.progress());

  return {
    apply: art.apply,
    applyAll: (tracks: Track[]) => tracks.map(art.apply),
    applyDelta: (delta: LibraryDelta): LibraryDelta => ({ upsert: delta.upsert.map(art.apply), remove: delta.remove }),
    keepArtIds: art.keepArtIds,
    async exportData(): Promise<OnlineBackup> {
      const chosen = art.exportChoices();
      return { lyrics: lyrics.exportUser(), art: chosen, images: await packImages(host.artDir, chosen) };
    },
    async importData(data: unknown): Promise<void> {
      if (typeof data !== 'object' || data === null) return;
      const backup = data as Partial<OnlineBackup>;
      const present = await unpackImages(host.artDir, backup.images);
      lyrics.importUser(cleanLyrics(backup.lyrics));
      art.importChoices(cleanArt(backup.art, present));
    },
    moveAlbums: art.moveAlbums,
    flush(): void {
      art.cancel();
      lyrics.flush();
      art.flush();
    },
  };
}

export type Online = ReturnType<typeof registerOnline>;
