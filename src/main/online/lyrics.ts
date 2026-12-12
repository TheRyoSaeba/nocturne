import fs from 'node:fs/promises';
import path from 'node:path';
import {
  hasLyrics, parseLyricsText, serializeLrc,
  type LyricsCandidate, type LyricsDoc, type LyricsProviderId, type LyricsSearch, type LyricsSearchQuery,
  type LyricsSource, type OnlineSettings, type SaveResult, type SongLyrics,
} from '../../shared/online';
import type { Track } from '../../shared/types';
import { JsonStore } from '../jsonStore';
import type { Http } from './http';
import { lrcPath, readLocalLyrics } from './local';
import { createLyricsProviders, type Hit, type LyricsProvider } from './lyricsProviders';
import { known, matchSong, type Match, type Wanted } from './match';

interface UserEntry {
  offset?: number;
  doc?: LyricsDoc;
  source?: LyricsSource;
}

interface CacheEntry {
  v: 1;
  signature: string;
  source: LyricsProviderId | null;
  doc: LyricsDoc | null;
  expires: number | null;
}

interface Found {
  doc: LyricsDoc;
  source: LyricsProviderId;
}

interface Outcome {
  found: Found | null;
  failed: number;
  asked: number;
}

const DAY = 86_400_000;
const EMPTY: LyricsDoc = { synced: null, plain: null, instrumental: false };

export interface LyricsDeps {
  dir: string;
  http: Http;
  getTrack(id: string): Track | undefined;
  settings(): OnlineSettings;
  providers?: Record<LyricsProviderId, LyricsProvider>;
}

const wantedOf = (track: Track): Wanted => ({
  title: track.title,
  artist: track.artist,
  album: track.album === 'Unknown Album' ? '' : track.album,
  duration: track.duration || null,
});

const signatureOf = (w: Wanted) => [w.artist, w.title, w.album, Math.round(w.duration ?? 0)].join('\n').toLowerCase();

function rank(hit: Hit, match: Match, wanted: Wanted): number {
  const timed = hit.synced !== false && match.timingFits;
  const words = timed && hit.words && Math.abs((hit.duration ?? 0) - (wanted.duration ?? 0)) <= 3;
  return match.score + (timed && hit.synced ? 0.2 : timed ? 0.15 : 0) + (words ? 0.03 : 0);
}

function untimed(doc: LyricsDoc): LyricsDoc {
  const plain = doc.synced ? doc.synced.map((l) => l.text).join('\n').replace(/\n{3,}/g, '\n\n').trim() : doc.plain;
  return { synced: null, plain: plain || null, instrumental: doc.instrumental };
}

export async function bestFrom(provider: LyricsProvider, wanted: Wanted, signal?: AbortSignal): Promise<LyricsDoc | null> {
  let exactFailed: unknown = null;
  const exact = provider.exact
    ? await provider.exact(wanted, signal).catch((error) => { exactFailed = error; return null; })
    : null;
  if (exact?.synced && exact.words) {
    const match = matchSong(wanted, exact);
    const doc = match.accept && match.timingFits ? await exact.load(signal) : null;
    if (doc?.synced) return doc;
  }

  let results: Hit[] = [];
  try {
    results = await provider.search(wanted, signal);
  } catch (error) {
    if (!exact) throw error;
  }
  if (exactFailed && !results.length) throw exactFailed;

  const ranked = [...(exact ? [exact] : []), ...results]
    .map((hit) => ({ hit, match: matchSong(wanted, hit) }))
    .filter((r) => r.match.accept)
    .sort((a, b) => rank(b.hit, b.match, wanted) - rank(a.hit, a.match, wanted));

  let fallback: LyricsDoc | null = null;
  for (const { hit, match } of ranked.slice(0, 3)) {
    let doc = await hit.load(signal);
    if (!doc || !hasLyrics(doc)) continue;
    if (doc.synced && !match.timingFits) doc = untimed(doc);
    if (doc.instrumental && match.score < 0.85) continue;
    if (doc.synced || doc.instrumental) return doc;
    fallback ??= doc;
  }
  return fallback;
}

export function createLyricsService(deps: LyricsDeps) {
  const providers = deps.providers ?? createLyricsProviders(deps.http);
  const cacheDir = path.join(deps.dir, 'lyrics');
  const user = new JsonStore<Record<string, UserEntry>>(path.join(deps.dir, 'lyrics-user.json'), {}, 400);
  const before = new Map<string, UserEntry | undefined>();
  const written = new Map<string, { target: string; previous: Buffer | null; entry: UserEntry | undefined }>();
  const candidates = new Map<string, Hit>();
  const inFlight = new Map<string, Promise<SongLyrics>>();
  let counter = 0;

  const enabled = () => deps.settings().lyricsProviders.filter((p) => p.enabled).map((p) => p.id);

  const answer = (
    trackId: string, doc: LyricsDoc | null, source: LyricsSource | null, state?: SongLyrics['state'],
  ): SongLyrics => ({
    ...(doc ?? EMPTY),
    trackId,
    source: doc ? source : null,
    state: state ?? (hasLyrics(doc) ? 'found' : 'none'),
    pinned: Boolean(user.data[trackId]?.doc),
    offset: user.data[trackId]?.offset ?? 0,
  });

  const cacheFile = (id: string) => path.join(cacheDir, `${id.replace(/[^\w-]/g, '_')}.json`);

  async function readCache(id: string, signature: string): Promise<CacheEntry | null> {
    try {
      const entry = JSON.parse(await fs.readFile(cacheFile(id), 'utf8')) as CacheEntry;
      if (entry.v !== 1 || entry.signature !== signature) return null;
      return entry.expires !== null && entry.expires < Date.now() ? null : entry;
    } catch {
      return null;
    }
  }

  async function writeCache(id: string, entry: CacheEntry): Promise<void> {
    try {
      await fs.mkdir(cacheDir, { recursive: true });
      await fs.writeFile(cacheFile(id), JSON.stringify(entry));
    } catch (error) {
      console.error('Could not cache lyrics', error);
    }
  }

  async function lookUp(wanted: Wanted): Promise<Outcome> {
    let fallback: Found | null = null;
    let failed = 0;
    let asked = 0;
    for (const id of enabled()) {
      asked++;
      try {
        const doc = await bestFrom(providers[id], wanted);
        if (!doc) continue;
        if (doc.synced || doc.instrumental) return { found: { doc, source: id }, failed, asked };
        fallback ??= { doc, source: id };
      } catch {
        failed++;
      }
    }
    return { found: fallback, failed, asked };
  }

  async function resolve(trackId: string, force: boolean): Promise<SongLyrics> {
    const track = deps.getTrack(trackId);
    if (!track) return answer(trackId, null, null, 'none');

    const mine = user.data[trackId];
    if (mine?.doc) return answer(trackId, mine.doc, mine.source ?? 'edited');

    const local = await readLocalLyrics(track.path);
    if (local) return answer(trackId, local.doc, local.source);

    const wanted = wantedOf(track);
    const signature = signatureOf(wanted);
    const cached = await readCache(trackId, signature);
    if (cached?.doc && cached.source) return answer(trackId, cached.doc, cached.source);
    if (cached && !force) return answer(trackId, null, null, 'none');

    if (!force && !deps.settings().autoLyrics) return answer(trackId, null, null, 'off');
    if (!force && !known(wanted.artist)) return answer(trackId, null, null, 'none');

    const { found, failed, asked } = await lookUp(wanted);
    const since = user.data[trackId];
    if (since?.doc) return answer(trackId, since.doc, since.source ?? 'edited');
    if (!asked) return answer(trackId, null, null, 'off');
    if (found) {
      const partial = failed > 0 && !found.doc.synced && !found.doc.instrumental;
      await writeCache(trackId, { v: 1, signature, source: found.source, doc: found.doc, expires: partial ? Date.now() + DAY : null });
      return answer(trackId, found.doc, found.source);
    }
    if (failed === asked) return answer(trackId, null, null, 'unreachable');
    await writeCache(trackId, { v: 1, signature, source: null, doc: null, expires: Date.now() + (failed ? DAY / 4 : 7 * DAY) });
    return answer(trackId, null, null, 'none');
  }

  function get(trackId: string, options: { fetch?: boolean } = {}): Promise<SongLyrics> {
    const force = Boolean(options.fetch);
    const key = `${trackId}:${force}`;
    let pending = inFlight.get(key);
    if (!pending) {
      const started: Promise<SongLyrics> = resolve(trackId, force).finally(() => {
        if (inFlight.get(key) === started) inFlight.delete(key);
      });
      inFlight.set(key, started);
      pending = started;
    }
    return pending;
  }

  function remember(hit: Hit): string {
    const id = `l${++counter}`;
    candidates.set(id, hit);
    if (candidates.size > 300) candidates.delete(candidates.keys().next().value!);
    return id;
  }

  async function search(trackId: string, override: LyricsSearchQuery = {}): Promise<LyricsSearch> {
    const track = deps.getTrack(trackId);
    if (!track) return { candidates: [], failed: [] };
    const base = wantedOf(track);
    const typed = { title: override.title?.trim().slice(0, 200), artist: override.artist?.trim().slice(0, 200) };
    const changed = (typed.title !== undefined && typed.title !== base.title) || (typed.artist !== undefined && typed.artist !== base.artist);
    const wanted: Wanted = {
      title: typed.title || base.title,
      artist: typed.artist ?? base.artist,
      album: changed ? '' : base.album,
      duration: base.duration,
    };

    const failed: LyricsProviderId[] = [];
    const lists = await Promise.all(enabled().map(async (id) => {
      try {
        const provider = providers[id];
        const [exact, found] = await Promise.all([
          provider.exact?.(wanted).catch(() => null) ?? null,
          provider.search(wanted),
        ]);
        return [...(exact ? [exact] : []), ...found];
      } catch {
        failed.push(id);
        return [];
      }
    }));

    const seen = new Set<string>();
    const results = lists.flatMap((hits) => hits
      .map((hit) => ({ hit, match: matchSong(wanted, hit) }))
      .sort((a, b) => rank(b.hit, b.match, wanted) - rank(a.hit, a.match, wanted))
      .filter(({ hit }) => {
        const key = [hit.provider, hit.title, hit.artist, Math.round(hit.duration ?? 0), hit.synced, hit.words].join('|').toLowerCase();
        return !seen.has(key) && Boolean(seen.add(key));
      })
      .slice(0, 12));

    results.sort((a, b) => rank(b.hit, b.match, wanted) - rank(a.hit, a.match, wanted));
    return {
      failed,
      candidates: results.map(({ hit, match }): LyricsCandidate => ({
        id: remember(hit),
        provider: hit.provider,
        title: hit.title,
        artist: hit.artist,
        album: hit.album,
        duration: hit.duration,
        synced: hit.synced,
        words: hit.words,
        score: Math.round(match.score * 100) / 100,
      })),
    };
  }

  async function preview(candidateId: string): Promise<LyricsDoc | null> {
    const hit = candidates.get(candidateId);
    if (!hit) return null;
    const doc = await hit.load().catch(() => null);
    return doc && hasLyrics(doc) ? doc : null;
  }

  function put(trackId: string, entry: UserEntry | undefined): void {
    inFlight.delete(`${trackId}:false`);
    inFlight.delete(`${trackId}:true`);
    if (entry) user.data[trackId] = entry;
    else delete user.data[trackId];
    user.save();
  }

  function pin(trackId: string, doc: LyricsDoc, source: LyricsSource): void {
    before.set(trackId, user.data[trackId]);
    put(trackId, { doc, source });
  }

  async function undo(trackId: string): Promise<SongLyrics> {
    if (before.has(trackId)) {
      put(trackId, before.get(trackId));
      before.delete(trackId);
    }
    return get(trackId);
  }

  async function choose(trackId: string, candidateId: string): Promise<SongLyrics> {
    const hit = candidates.get(candidateId);
    const doc = deps.getTrack(trackId) && hit ? await hit.load().catch(() => null) : null;
    if (!hit || !doc || !hasLyrics(doc)) return get(trackId);
    pin(trackId, doc, hit.provider);
    return answer(trackId, doc, hit.provider);
  }

  async function edit(trackId: string, text: string): Promise<SongLyrics> {
    if (!deps.getTrack(trackId)) return answer(trackId, null, null, 'none');
    const doc = parseLyricsText(text.slice(0, 200_000));
    if (!hasLyrics(doc)) return reset(trackId);
    pin(trackId, doc, 'edited');
    return answer(trackId, doc, 'edited');
  }

  function setOffset(trackId: string, value: number): void {
    if (!deps.getTrack(trackId) || !Number.isFinite(value)) return;
    const offset = Math.round(Math.max(-600, Math.min(600, value)) * 100) / 100;
    const entry = { ...user.data[trackId], offset: offset || undefined };
    if (entry.offset === undefined && !entry.doc) delete user.data[trackId];
    else user.data[trackId] = entry;
    user.save();
  }

  async function reset(trackId: string): Promise<SongLyrics> {
    before.set(trackId, user.data[trackId]);
    put(trackId, undefined);
    await fs.rm(cacheFile(trackId), { force: true }).catch(() => {});
    return get(trackId);
  }

  async function saveLrc(trackId: string, confirmed = false): Promise<SaveResult> {
    const track = deps.getTrack(trackId);
    if (!track) return { status: 'failed' };
    const current = await get(trackId);
    if (!current.synced) return { status: 'nothing' };
    const target = lrcPath(track.path);
    const file = path.basename(target);
    const previous = await fs.readFile(target).catch(() => null);
    if (!confirmed && previous) return { status: 'exists', file };
    try {
      const temp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(temp, `${serializeLrc(current.synced, current.offset)}\n`, 'utf8');
      await fs.rename(temp, target).catch(async (error) => {
        await fs.rm(temp, { force: true });
        throw error;
      });
    } catch {
      return { status: 'failed', file };
    }
    written.set(trackId, { target, previous, entry: user.data[trackId] });
    put(trackId, undefined);
    return { status: 'saved', file };
  }

  async function undoSave(trackId: string): Promise<SongLyrics> {
    const last = written.get(trackId);
    if (last) {
      try {
        if (last.previous) await fs.writeFile(last.target, last.previous);
        else await fs.rm(last.target, { force: true });
        put(trackId, last.entry);
        written.delete(trackId);
      } catch (error) {
        console.error('Could not undo saving lyrics', error);
      }
    }
    return get(trackId);
  }

  const exportUser = () => structuredClone(user.data);
  function importUser(entries: Record<string, UserEntry>): void {
    user.data = entries;
    before.clear();
    user.save();
  }

  return { get, search, preview, choose, edit, setOffset, reset, saveLrc, undo, undoSave, exportUser, importUser, flush: () => user.flush() };
}

export type LyricsService = ReturnType<typeof createLyricsService>;
