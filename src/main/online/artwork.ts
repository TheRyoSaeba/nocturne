import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  IDLE_ART_PROGRESS,
  type ArtCandidate, type ArtOverrides, type ArtProgress, type ArtProviderId, type ArtResult,
  type ArtSearch, type ArtTarget, type OnlineSettings, type SaveResult,
} from '../../shared/online';
import type { Track } from '../../shared/types';
import { JsonStore } from '../jsonStore';
import { artHost, createArtProviders, type AlbumWanted, type ArtHit, type ArtProvider } from './artProviders';
import { sniffImage, type Http, type Image } from './http';
import { known, matchAlbum, similarity } from './match';

interface ArtFile extends ArtOverrides {
  fetched: Record<string, true>;
}

export interface ArtDeps {
  dir: string;
  artDir: string;
  http: Http;
  getTrack(id: string): Track | undefined;
  allTracks(): Track[];
  settings(): OnlineSettings;
  onOverrides(overrides: ArtOverrides, albumKeys: string[]): void;
  onProgress(progress: ArtProgress): void;
  toJpeg?(data: Buffer): Buffer | null;
  providers?: Record<ArtProviderId, ArtProvider>;
  pause?: number;
}

const VARIOUS = 'Various Artists';
const LOCAL_LIMIT = 20 * 1024 * 1024;
const RETRY_AFTER = 14 * 86_400_000;

function albumFolder(file: string): string {
  const dir = path.dirname(file);
  return /^(cd|dis[ck])[\s._-]*\d+$/i.test(path.basename(dir)) ? path.dirname(dir) : dir;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) return resolve();
  const done = () => { clearTimeout(timer); resolve(); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', done); resolve(); }, ms);
  signal.addEventListener('abort', done, { once: true });
});

export function createArtworkService(deps: ArtDeps) {
  const providers = deps.providers ?? createArtProviders(deps.http);
  const store = new JsonStore<ArtFile>(path.join(deps.dir, 'art.json'), { albums: {}, artists: {}, fetched: {} }, 400);
  const misses = new JsonStore<Record<string, number>>(path.join(deps.dir, 'art-misses.json'), {}, 2000);
  store.data = { albums: store.data.albums ?? {}, artists: store.data.artists ?? {}, fetched: store.data.fetched ?? {} };

  const before = new Map<string, { artId: string | undefined; fetched: boolean }>();
  let lastFetched: string[] = [];
  const written = new Map<string, { target: string; previous: Buffer | null }>();
  const candidates = new Map<string, ArtHit>();
  const previews = new Map<string, Promise<string | null>>();
  let counter = 0;
  let job: AbortController | null = null;
  let progress: ArtProgress = IDLE_ART_PROGRESS;

  const enabled = () => deps.settings().artProviders.filter((p) => p.enabled).map((p) => p.id);
  const overrides = (): ArtOverrides => ({ albums: { ...store.data.albums }, artists: { ...store.data.artists } });
  const tracksOf = (key: string) => deps.allTracks().filter((t) => t.albumKey === key);

  function albumInfo(tracks: Track[]): AlbumWanted {
    const artists = new Set(tracks.map((t) => t.albumArtist));
    const artist = artists.size === 1 ? tracks[0].albumArtist : '';
    return {
      album: tracks[0].album === 'Unknown Album' ? '' : tracks[0].album,
      artist: artist === VARIOUS || !known(artist) ? '' : artist,
    };
  }

  function overrideFor(track: Track): string | undefined {
    const id = store.data.albums[track.albumKey];
    return id && !(store.data.fetched[track.albumKey] && track.artId) ? id : undefined;
  }

  function apply(track: Track): Track {
    const id = overrideFor(track);
    return id && id !== track.artId ? { ...track, artId: id } : track;
  }

  const validTarget = (target: ArtTarget) =>
    target?.type === 'album' ? tracksOf(target.key).length > 0
      : target?.type === 'artist' && typeof target.name === 'string' && target.name.length > 0 && target.name.length < 400;

  const nameOf = (target: ArtTarget) => (target.type === 'album' ? `album:${target.key}` : `artist:${target.name}`);

  function assign(target: ArtTarget, artId: string | null, fetched = false, remember = true): void {
    const map = target.type === 'album' ? store.data.albums : store.data.artists;
    const key = target.type === 'album' ? target.key : target.name;
    if (remember) before.set(nameOf(target), { artId: map[key], fetched: target.type === 'album' && Boolean(store.data.fetched[key]) });
    if (artId) map[key] = artId;
    else delete map[key];
    if (target.type === 'album') {
      if (artId && fetched) store.data.fetched[key] = true;
      else delete store.data.fetched[key];
      delete misses.data[key];
    }
    store.save();
    deps.onOverrides(overrides(), target.type === 'album' ? [key] : []);
  }

  async function keep(image: Image): Promise<string> {
    const id = `${createHash('sha1').update(image.data).digest('hex')}.${image.ext}`;
    const target = path.join(deps.artDir, id);
    if (!await fs.stat(target).then(() => true, () => false)) {
      await fs.mkdir(deps.artDir, { recursive: true });
      const temp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(temp, image.data);
      await fs.rename(temp, target).catch(async (error) => {
        await fs.rm(temp, { force: true });
        throw error;
      });
    }
    return id;
  }

  async function download(hit: ArtHit, signal?: AbortSignal): Promise<Image> {
    let failure: unknown = new Error('The service has no image for this one');
    for (const url of hit.full) {
      try {
        const image = await deps.http.image(url, { allow: artHost, signal, timeout: 25_000 });
        if (image) return image;
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }

  async function search(target: ArtTarget, query?: string): Promise<ArtSearch> {
    if (!validTarget(target)) return { candidates: [], failed: [] };
    const text = typeof query === 'string' ? query.trim().slice(0, 200) : '';
    const info = target.type === 'album' ? albumInfo(tracksOf(target.key)) : null;
    const failed: ArtProviderId[] = [];

    const lists = await Promise.all(enabled().map(async (id) => {
      const provider = providers[id];
      try {
        if (target.type === 'artist') return await provider.artists?.(text || target.name) ?? [];
        return await provider.albums({ ...info!, text: text || undefined });
      } catch {
        failed.push(id);
        return [];
      }
    }));

    const score = (hit: ArtHit) => (target.type === 'artist'
      ? similarity(text || target.name, hit.title)
      : matchAlbum(info!, { album: hit.title, artist: hit.artist }).score);
    const found = lists.flat().map((hit) => ({ hit, score: score(hit) })).sort((a, b) => b.score - a.score);

    previews.clear();
    return {
      failed,
      candidates: found.slice(0, 36).map(({ hit, score: s }): ArtCandidate => {
        const id = `a${++counter}`;
        candidates.set(id, hit);
        if (candidates.size > 400) candidates.delete(candidates.keys().next().value!);
        return { id, provider: hit.provider, title: hit.title, artist: hit.artist, score: Math.round(s * 100) / 100 };
      }),
    };
  }

  function preview(candidateId: string): Promise<string | null> {
    let pending = previews.get(candidateId);
    if (!pending) {
      const hit = candidates.get(candidateId);
      pending = hit
        ? deps.http.image(hit.thumb, { allow: artHost, maxBytes: 3 * 1024 * 1024, timeout: 20_000 })
          .then((image) => image && `data:image/${image.ext === 'jpg' ? 'jpeg' : image.ext};base64,${Buffer.from(image.data).toString('base64')}`)
          .catch(() => null)
        : Promise.resolve(null);
      previews.set(candidateId, pending);
    }
    return pending;
  }

  async function use(target: ArtTarget, candidateId: string): Promise<ArtResult> {
    const hit = candidates.get(candidateId);
    if (!hit || !validTarget(target)) return { ok: false, error: 'That result is no longer available' };
    try {
      const artId = await keep(await download(hit));
      assign(target, artId);
      return { ok: true, artId };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Download failed' };
    }
  }

  async function useFile(target: ArtTarget, file: string): Promise<ArtResult> {
    if (!validTarget(target)) return { ok: false };
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > LOCAL_LIMIT) return { ok: false, error: 'That image is too large' };
      const data = await fs.readFile(file);
      const ext = sniffImage(data);
      if (!ext) return { ok: false, error: 'Not a JPEG, PNG, WebP or GIF image' };
      const artId = await keep({ data, ext });
      assign(target, artId);
      return { ok: true, artId };
    } catch {
      return { ok: false, error: 'Could not read that image' };
    }
  }

  function clear(target: ArtTarget): void {
    if (target?.type === 'album' || target?.type === 'artist') assign(target, null);
  }

  function undo(target: ArtTarget): void {
    const last = before.get(nameOf(target));
    if (!last) return;
    before.delete(nameOf(target));
    assign(target, last.artId ?? null, last.fetched, false);
  }

  function undoFetch(): void {
    for (const key of lastFetched.splice(0)) {
      if (store.data.fetched[key]) assign({ type: 'album', key }, null);
    }
    report({ total: 0, done: 0, found: 0 });
  }

  function moveAlbums(moves: Iterable<readonly [string, string]>): void {
    const moved: string[] = [];
    for (const [from, to] of moves) {
      const artId = store.data.albums[from];
      if (!artId || from === to) continue;
      if (!store.data.albums[to]) {
        store.data.albums[to] = artId;
        if (store.data.fetched[from]) store.data.fetched[to] = true;
      }
      delete store.data.albums[from];
      delete store.data.fetched[from];
      moved.push(from, to);
    }
    if (!moved.length) return;
    store.save();
    deps.onOverrides(overrides(), moved);
  }

  async function saveCover(albumKey: string, confirmed = false): Promise<SaveResult> {
    const tracks = tracksOf(albumKey).filter((t) => !t.missing);
    if (!tracks.length) return { status: 'failed' };
    const artId = tracks.map((t) => overrideFor(t) ?? t.artId).find(Boolean);
    if (!artId) return { status: 'nothing' };

    const folders = new Map(tracks.map((t) => [albumFolder(t.path).toLowerCase(), albumFolder(t.path)]));
    if (folders.size !== 1) return { status: 'scattered' };
    const [lower, folder] = [...folders][0];
    if (!confirmed && deps.allTracks().some((t) => t.albumKey !== albumKey && !t.missing && albumFolder(t.path).toLowerCase() === lower)) {
      return { status: 'shared' };
    }

    try {
      let data: Buffer = await fs.readFile(path.join(deps.artDir, artId));
      let ext = path.extname(artId).slice(1);
      const jpeg = ext !== 'jpg' ? deps.toJpeg?.(data) : null;
      if (jpeg?.length) {
        data = jpeg;
        ext = 'jpg';
      }
      const file = `cover.${ext}`;
      const target = path.join(folder, file);
      const temp = path.join(folder, `.${file}.${process.pid}.tmp`);
      const previous = confirmed ? await fs.readFile(target).catch(() => null) : null;
      await fs.writeFile(temp, data);
      try {
        if (confirmed) await fs.rename(temp, target);
        else await fs.copyFile(temp, target, constants.COPYFILE_EXCL);
      } finally {
        await fs.rm(temp, { force: true });
      }
      written.set(albumKey, { target, previous });
      return { status: 'saved', file };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === 'EEXIST' ? { status: 'exists', file: 'cover.jpg' } : { status: 'failed' };
    }
  }

  async function undoSaveCover(albumKey: string): Promise<boolean> {
    const last = written.get(albumKey);
    if (!last) return false;
    try {
      if (last.previous) await fs.writeFile(last.target, last.previous);
      else await fs.rm(last.target, { force: true });
      written.delete(albumKey);
      return true;
    } catch {
      return false;
    }
  }

  function report(patch: Partial<ArtProgress>): void {
    progress = { ...progress, ...patch };
    deps.onProgress(progress);
  }

  function missingAlbums(auto: boolean): { key: string; wanted: AlbumWanted }[] {
    const groups = new Map<string, Track[]>();
    for (const track of deps.allTracks()) {
      const group = groups.get(track.albumKey);
      if (group) group.push(track);
      else groups.set(track.albumKey, [track]);
    }
    return [...groups]
      .filter(([key, tracks]) => !tracks.some((t) => t.artId || t.missing) && !store.data.albums[key]
        && !(auto && Date.now() - (misses.data[key] ?? 0) < RETRY_AFTER))
      .map(([key, tracks]) => ({ key, wanted: albumInfo(tracks) }))
      .filter((a) => a.wanted.album);
  }

  async function fetchMissing(auto = false): Promise<void> {
    if (job) return;
    const controller = new AbortController();
    job = controller;
    const { signal } = controller;
    const albums = missingAlbums(auto);
    lastFetched = [];
    progress = IDLE_ART_PROGRESS;
    report({ running: albums.length > 0, total: albums.length });
    let unreachable = 0;
    try {
      for (const { key, wanted } of albums) {
        if (signal.aborted) break;
        report({ current: wanted.album });
        const ids = enabled();
        if (!ids.length) break;
        let errors = 0;
        let got = false;
        for (const id of ids) {
          try {
            const best = (await providers[id].albums(wanted, signal))
              .map((hit) => ({ hit, match: matchAlbum(wanted, { album: hit.title, artist: hit.artist }) }))
              .filter((r) => r.match.sure)
              .sort((a, b) => b.match.score - a.match.score)[0];
            if (!best) continue;
            const artId = await keep(await download(best.hit, signal));
            if (signal.aborted || store.data.albums[key]) break;
            assign({ type: 'album', key }, artId, true);
            lastFetched.push(key);
            got = true;
            break;
          } catch {
            errors++;
          }
        }
        if (signal.aborted) break;
        if (!got && !errors) {
          misses.data[key] = Date.now();
          misses.save();
        }
        unreachable = errors === ids.length ? unreachable + 1 : 0;
        report({ done: progress.done + 1, found: progress.found + (got ? 1 : 0) });
        if (unreachable >= 3 || (unreachable && unreachable === albums.length)) {
          report({ offline: true });
          break;
        }
        if (progress.done < progress.total) await sleep(deps.pause ?? 3200, signal);
      }
    } finally {
      if (job === controller) {
        job = null;
        report({ running: false, current: '' });
      }
    }
  }

  function cancel(): void {
    job?.abort();
    job = null;
    report({ running: false, current: '' });
  }

  return {
    search, preview, use, useFile, clear, undo, undoFetch, moveAlbums, saveCover, undoSaveCover, fetchMissing, cancel, apply,
    overrides,
    progress: () => progress,
    keepArtIds: () => [...Object.values(store.data.albums), ...Object.values(store.data.artists)],
    exportChoices: (): ArtOverrides => ({
      albums: Object.fromEntries(Object.entries(store.data.albums).filter(([key]) => !store.data.fetched[key])),
      artists: { ...store.data.artists },
    }),
    importChoices(choices: ArtOverrides): void {
      const found = Object.fromEntries(Object.entries(store.data.albums).filter(([key]) => store.data.fetched[key]));
      for (const key of Object.keys(choices.albums)) delete store.data.fetched[key];
      const changed = [...new Set([...Object.keys(store.data.albums), ...Object.keys(choices.albums)])];
      store.data.albums = { ...found, ...choices.albums };
      store.data.artists = { ...choices.artists };
      before.clear();
      store.save();
      deps.onOverrides(overrides(), changed);
    },
    flush: () => { store.flush(); misses.flush(); },
  };
}

export type ArtworkService = ReturnType<typeof createArtworkService>;
