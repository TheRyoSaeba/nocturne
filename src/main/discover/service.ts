import path from 'node:path';
import {
  COUNTRIES, GENRES, remoteKey,
  type AboutLink, type CollectionListing, type DiscoverItem, type Listing, type OpenTarget, type SearchListing,
  type Shelf, type StreamEvent, type Trouble,
} from '../../shared/discover';
import { JsonStore } from '../jsonStore';
import { createApple } from './apple';
import { createArchive, fileAddress } from './archive';
import { createAudius } from './audius';
import { tidy, type Entry } from './entry';
import { NetError, troubleOf, type Net } from './net';
import { createRadio } from './radio';
import { icyDemux, openAudio, relay, type Relay, type Upstream } from './stream';

export interface DiscoverHost {
  handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R): void;
  listen<A extends unknown[]>(channel: string, fn: (...args: A) => void): void;
  send(channel: string, payload?: unknown): void;
  dataDir: string;
  net: Net;
  openExternal(url: string): void;
}

interface ShelfFile {
  version: 1;
  saved: Entry[];
  recent: Entry[];
}

const SAVED_LIMIT = 500;
const RECENT_LIMIT = 40;
const REGISTRY_LIMIT = 30_000;
const ART_BUDGET = 48 * 1024 * 1024;
const MINUTE = 60_000;

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const refusal = (status: number) => new Response(null, { status, headers: CORS });

const ABOUT: Record<AboutLink, string> = {
  radio: 'https://www.radio-browser.info/',
  apple: 'https://www.apple.com/legal/internet-services/itunes/',
  audius: 'https://audius.co/',
  'audius-terms': 'https://audius.co/legal/api-terms',
  'audius-privacy': 'https://audius.co/legal/privacy-policy',
  archive: 'https://archive.org/details/etree',
};

export function imageType(data: Uint8Array): string | null {
  const at = (offset: number, ...bytes: number[]) => bytes.every((b, i) => data[offset + i] === b);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x00, 0x00, 0x01, 0x00)) return 'image/x-icon';
  return null;
}

export function cleanKept(value: unknown): Entry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((e: Entry) => e
    && typeof e.item?.key === 'string' && /^[a-f0-9]{24}$/.test(e.item.key)
    && typeof e.item.title === 'string' && typeof e.item.subtitle === 'string'
    && ['station', 'song', 'playlist', 'concert'].includes(e.item.kind)
    && ['radio', 'apple', 'audius', 'archive'].includes(e.item.source)
    && ['live', 'preview', 'full', 'list'].includes(e.item.play)
    && typeof e.ref?.id === 'string');
}

function keepable(found: Entry): Entry {
  const { stream, art, spares, ...rest } = found.ref;
  const own = found.item.source === 'radio' || found.item.source === 'archive';
  return { item: found.item, ref: own ? { ...rest, stream, art, spares } : rest };
}

export function createDiscover(host: DiscoverHost) {
  const { net } = host;
  const radio = createRadio(net);
  const apple = createApple(net);
  const audius = createAudius(net);
  const archive = createArchive(net);

  const store = new JsonStore<ShelfFile>(path.join(host.dataDir, 'discover.json'), { version: 1, saved: [], recent: [] }, 300);
  store.data = { version: 1, saved: cleanKept(store.data?.saved).slice(0, SAVED_LIMIT), recent: cleanKept(store.data?.recent).slice(0, RECENT_LIMIT) };

  const registry = new Map<string, Entry>();
  const trouble = new Map<string, Trouble>();
  const titles = new Map<string, string>();

  function register(found: Entry): Entry {
    const known = registry.get(found.item.key);
    const merged = known ? { item: found.item, ref: { ...known.ref, ...found.ref } } : found;
    if (!merged.ref.art && known?.item.art) merged.item = { ...merged.item, art: true };
    registry.delete(found.item.key);
    registry.set(found.item.key, merged);
    if (registry.size > REGISTRY_LIMIT) registry.delete(registry.keys().next().value!);
    return merged;
  }
  for (const kept of [...store.data.recent, ...store.data.saved]) register({ item: kept.item, ref: { ...kept.ref } });

  const items = (found: Entry[]): DiscoverItem[] => found.map((e) => register(e).item);

  const cache = new Map<string, { at: number; value: Promise<Entry[]> }>();

  function cached(key: string, ttl: number, make: () => Promise<Entry[]>): Promise<Entry[]> {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = make();
    cache.set(key, { at: Date.now(), value });
    value.then((found) => { if (!found.length) cache.delete(key); }, () => cache.delete(key));
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    return value;
  }

  async function listing(key: string, ttl: number, make: () => Promise<Entry[]>): Promise<Listing> {
    try {
      return { items: items(await cached(key, ttl, make)), trouble: null };
    } catch (error) {
      console.error('Discover listing failed:', key.split('|')[0], (error as Error).message);
      return { items: [], trouble: troubleOf(error) };
    }
  }

  const genre = (value: unknown) => (GENRES.some((g) => g.id === value) ? (value as string) : 'all');
  const country = (value: unknown) => (COUNTRIES.includes(value as string) ? (value as string) : '');
  const period = (value: unknown) => (value === 'month' || value === 'allTime' ? value : 'week');
  const words = (value: unknown) => tidy(value, 80);

  async function search(query: string, place: string): Promise<SearchListing> {
    const asked = [
      cached(`search-radio|${query}`, 5 * MINUTE, () => radio.search(query)),
      cached(`search-apple|${query}|${place}`, 5 * MINUTE, () => apple.search(query, place || 'US')),
      cached(`search-audius|${query}`, 5 * MINUTE, () => audius.searchTracks(query)),
      cached(`search-lists|${query}`, 5 * MINUTE, () => audius.searchPlaylists(query)),
      cached(`search-archive|${query}`, 5 * MINUTE, () => archive.search(query)),
    ];
    const settled = await Promise.allSettled(asked);
    const got = settled.map((s) => (s.status === 'fulfilled' ? items(s.value) : []));
    const failed = settled.filter((s) => s.status === 'rejected') as PromiseRejectedResult[];
    return {
      stations: got[0],
      songs: [...got[1].slice(0, 12), ...got[2].slice(0, 12)],
      playlists: got[3],
      concerts: got[4],
      trouble: failed.length === settled.length ? troubleOf(failed[0].reason) : null,
      partial: failed.length > 0,
    };
  }

  async function hydrate(found: Entry): Promise<Entry> {
    const { item, ref } = found;
    const needsArt = item.art && !ref.art;
    const needsStream = item.play !== 'list' && !ref.stream;
    if (!needsArt && !needsStream) return found;
    let fresh: Entry | null = null;
    if (item.source === 'apple') fresh = await apple.one(ref.id, ref.store);
    else if (item.source === 'audius') fresh = item.kind === 'playlist' ? await audius.playlist(ref.id) : await audius.track(ref.id);
    else if (item.source === 'radio') fresh = await radio.one(ref.id);
    else {
      const [show, ...file] = ref.id.split('/');
      found.ref = { ...ref, art: `https://archive.org/services/img/${show}`, stream: file.length ? fileAddress(show, file.join('/')) : undefined };
      return found;
    }
    if (fresh) found.ref = { ...ref, ...fresh.ref };
    return found;
  }

  async function collection(key: string): Promise<CollectionListing> {
    const found = registry.get(key);
    if (!found || found.item.play !== 'list') return { item: null, items: [], trouble: 'gone' };
    try {
      let tracks: Entry[];
      if (found.item.source === 'audius') {
        tracks = await cached(`tracks|${key}`, 30 * MINUTE, () => audius.playlistTracks(found.ref.id));
      } else {
        tracks = await cached(`tracks|${key}`, 30 * MINUTE, async () => (await archive.show(found.ref.id))?.tracks ?? []);
      }
      return { item: found.item, items: items(tracks), trouble: null };
    } catch (error) {
      return { item: found.item, items: [], trouble: troubleOf(error) };
    }
  }

  const shelf = (): Shelf => ({
    saved: store.data.saved.map((e) => registry.get(e.item.key)?.item ?? e.item),
    recent: store.data.recent.map((e) => registry.get(e.item.key)?.item ?? e.item),
  });

  function setSaved(key: string, saved: boolean): Shelf {
    const rest = store.data.saved.filter((e) => e.item.key !== key);
    const found = registry.get(key);
    if (saved && found) {
      store.data.saved = [keepable({ item: { ...found.item, rank: undefined }, ref: found.ref }), ...rest].slice(0, SAVED_LIMIT);
    } else if (!saved) store.data.saved = rest;
    store.save();
    return shelf();
  }

  function played(key: string): Shelf {
    const found = registry.get(key);
    if (found) {
      const rest = store.data.recent.filter((e) => e.item.key !== key);
      store.data.recent = [keepable({ item: { ...found.item, rank: undefined }, ref: found.ref }), ...rest].slice(0, RECENT_LIMIT);
      store.save();
    }
    return shelf();
  }

  function forget(key: string | null): Shelf {
    store.data.recent = key ? store.data.recent.filter((e) => e.item.key !== key) : [];
    store.save();
    return shelf();
  }

  const event = (payload: StreamEvent) => host.send('discover:stream', payload);
  let liveNow: { key: string; relay: Relay } | null = null;
  let liveTurn = 0;

  function release(key?: string): void {
    if (!liveNow || (key && liveNow.key !== key)) return;
    const gone = liveNow;
    liveNow = null;
    gone.relay.stop();
  }

  async function liveUpstream(key: string, found: Entry): Promise<Upstream & { mime: string }> {
    const { opened, mime } = await openAudio(net, found.ref.stream!, { 'Icy-MetaData': '1' }, found.item.codec);
    const interval = Number(opened.headers['icy-metaint']);
    const decode = interval > 0 && interval < 1_000_000
      ? icyDemux(interval, (title) => {
        if (titles.get(key) === title) return;
        titles.set(key, title);
        event({ key, type: 'title', title });
      })
      : undefined;
    return { body: opened.body, close: opened.close, decode, mime };
  }

  async function live(key: string, found: Entry): Promise<Response> {
    const turn = ++liveTurn;
    release();
    let upstream: Upstream & { mime: string };
    try {
      upstream = await liveUpstream(key, found);
    } catch (error) {
      const fresh = troubleOf(error) === 'gone' ? await radio.one(found.ref.id).catch(() => null) : null;
      if (!fresh?.ref.stream || fresh.ref.stream === found.ref.stream) throw error;
      found = register(fresh);
      upstream = await liveUpstream(key, found);
    }
    if (turn !== liveTurn) {
      upstream.close();
      return refusal(409);
    }
    titles.delete(key);
    const mine = relay(upstream, {
      live: true,
      expected: null,
      reopen: () => liveUpstream(key, found),
      onState: (state) => event({ key, type: state }),
      onClose: () => { if (liveNow?.relay === mine) liveNow = null; },
    });
    liveNow = { key, relay: mine };
    return new Response(mine.stream, { status: 200, headers: { ...CORS, 'Content-Type': upstream.mime } });
  }

  async function file(found: Entry, request: Request): Promise<Response> {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '');
    const ask = (from?: number, to?: string) => openAudio(net, found.ref.stream!, from === undefined ? {} : { Range: `bytes=${from}-${to ?? ''}` });
    const { opened, mime } = await ask(range ? Number(range[1]) : undefined, range?.[2]);
    const headers: Record<string, string> = { ...CORS, 'Content-Type': mime };
    const length = Number(opened.headers['content-length']) || null;
    const contentRange = opened.headers['content-range'];
    if (length) headers['Content-Length'] = String(length);
    if (contentRange) headers['Content-Range'] = contentRange;
    const seekable = opened.status === 206 || /bytes/i.test(opened.headers['accept-ranges'] ?? '');
    if (seekable) headers['Accept-Ranges'] = 'bytes';
    const start = Number(/^bytes (\d+)-/.exec(contentRange ?? '')?.[1] ?? 0);
    const end = /^bytes \d+-(\d+)/.exec(contentRange ?? '')?.[1];
    const { stream } = relay(opened, {
      live: false,
      expected: length,
      async reopen(delivered) {
        if (!seekable) throw new NetError('gone', 'Cannot resume');
        const again = await ask(start + delivered, end);
        if (again.opened.status !== 206) {
          again.opened.close();
          throw new NetError('gone', 'Cannot resume');
        }
        return again.opened;
      },
    });
    return new Response(stream, { status: opened.status, headers });
  }

  async function media(id: string, request: Request): Promise<Response> {
    const key = remoteKey(id);
    const known = registry.get(key);
    if (!known || known.item.play === 'list') return refusal(404);
    if (known.item.play === 'live' && !request.headers.has('range')) return refusal(403);
    try {
      const found = await hydrate(known);
      if (!found.ref.stream) throw new NetError('gone', 'Nothing to play');
      const answer = found.item.play === 'live' ? await live(key, found) : await file(found, request);
      trouble.delete(key);
      return answer;
    } catch (error) {
      console.error('Discover could not play', registry.get(key)?.item.title, (error as Error).message);
      trouble.set(key, troubleOf(error));
      return refusal(502);
    }
  }

  const art = new Map<string, { data: Buffer; type: string }>();
  const artWanted = new Map<string, Promise<{ data: Buffer; type: string } | null>>();
  const artFailed = new Map<string, number>();
  let artSize = 0;

  async function fetchArt(key: string): Promise<{ data: Buffer; type: string } | null> {
    const known = registry.get(key);
    if (!known?.item.art) return null;
    const { ref } = await hydrate(known);
    if (!ref.art) return null;
    for (const address of [ref.art, ...(ref.spares ?? [])]) {
      try {
        const { data } = await net.bytes(address, { limit: 4 * 1024 * 1024, timeout: 6000, headers: { 'Accept-Encoding': 'identity' } });
        const type = imageType(data);
        if (type) return { data, type };
      } catch {
      }
    }
    return null;
  }

  async function picture(id: string): Promise<Response> {
    const key = remoteKey(id);
    let hit = art.get(key) ?? null;
    if (!hit && Date.now() - (artFailed.get(key) ?? 0) > 5 * MINUTE) {
      let job = artWanted.get(key);
      if (!job) {
        job = fetchArt(key).catch(() => null).finally(() => artWanted.delete(key));
        artWanted.set(key, job);
      }
      hit = await job;
      if (!hit) artFailed.set(key, Date.now());
      else if (!art.has(key)) {
        art.set(key, hit);
        artSize += hit.data.length;
        for (const [old, value] of art) {
          if (artSize <= ART_BUDGET) break;
          art.delete(old);
          artSize -= value.data.length;
        }
      }
    }
    if (!hit) return refusal(404);
    return new Response(new Uint8Array(hit.data), { headers: { ...CORS, 'Content-Type': hit.type, 'X-Content-Type-Options': 'nosniff' } });
  }

  function open(key: string, where: OpenTarget): void {
    const known = registry.get(key);
    if (!known) return;
    const { item, ref } = known;
    const song = item.kind === 'station' ? titles.get(key) ?? item.title : item.kind === 'song' ? `${item.subtitle} ${item.title}` : item.title;
    const query = encodeURIComponent(song.slice(0, 200));
    let url: string | undefined;
    if (where === 'spotify') url = `https://open.spotify.com/search/${query}`;
    else if (where === 'youtube') url = `https://www.youtube.com/results?search_query=${query}`;
    else if (where === 'apple') {
      const own = item.source === 'apple' && /^https:\/\/(music|itunes)\.apple\.com\//.test(ref.page ?? '') ? ref.page : undefined;
      url = own ?? `https://music.apple.com/${ref.store ?? 'us'}/search?term=${query}`;
    } else if (where === 'source') url = ref.page;
    if (!url) return;
    try {
      host.openExternal(net.check(url).href);
    } catch (error) {
      console.error('Discover will not open that address', (error as Error).message);
    }
  }

  const { handle, listen } = host;
  const key = (value: unknown) => (typeof value === 'string' && /^[a-f0-9]{24}$/.test(value) ? value : '');

  handle('discover:charts', (place: unknown, kind: unknown) => {
    const at = country(place) || 'US';
    const g = genre(kind);
    return listing(`charts|${at}|${g}`, 45 * MINUTE, () => apple.chart(at, g));
  });
  handle('discover:stations', (kind: unknown, place: unknown, order: unknown) => {
    const g = genre(kind);
    const at = country(place);
    const by = order === 'rising' || order === 'loved' ? order : 'popular';
    return listing(`stations|${g}|${at}|${by}`, 10 * MINUTE, () => radio.list(g, at, by));
  });
  handle('discover:trending', (kind: unknown, time: unknown) => {
    const g = genre(kind);
    const span = period(time);
    return listing(`trending|${g}|${span}`, 15 * MINUTE, () => audius.trending(g, span));
  });
  handle('discover:playlists', (kind: unknown, time: unknown) => {
    const g = genre(kind);
    const span = period(time);
    return listing(`playlists|${g}|${span}`, 15 * MINUTE, () => audius.playlists(g, span));
  });
  handle('discover:concerts', (order: unknown) => {
    const by = order === 'new' || order === 'classic' ? order : 'popular';
    return listing(`concerts|${by}`, 30 * MINUTE, () => archive.concerts(by));
  });
  handle('discover:search', (query: unknown, place: unknown) => {
    const typed = words(query);
    if (typed.length < 2) return { stations: [], songs: [], playlists: [], concerts: [], trouble: null, partial: false } satisfies SearchListing;
    return search(typed, country(place));
  });
  handle('discover:collection', (item: unknown) => collection(key(item)));
  handle('discover:shelf', () => shelf());
  handle('discover:setSaved', (item: unknown, saved: unknown) => setSaved(key(item), saved === true));
  handle('discover:played', (item: unknown) => played(key(item)));
  handle('discover:forget', (item: unknown) => forget(item === null ? null : key(item) || 'none'));
  handle('discover:why', (item: unknown) => trouble.get(key(item)) ?? null);
  listen('discover:release', (item: unknown) => { const k = key(item); if (k) release(k); });
  listen('discover:open', (item: unknown, where: unknown) => open(key(item), where as OpenTarget));
  listen('discover:about', (link: unknown) => {
    if (typeof link === 'string' && Object.hasOwn(ABOUT, link)) host.openExternal(ABOUT[link as AboutLink]);
  });

  return {
    media,
    picture,
    exportData: () => ({ saved: structuredClone(store.data.saved) }),
    importData(data: unknown): void {
      const saved = (data as { saved?: unknown } | undefined)?.saved;
      if (!Array.isArray(saved)) return;
      store.data.saved = cleanKept(saved).slice(0, SAVED_LIMIT);
      for (const kept of store.data.saved) register({ item: kept.item, ref: { ...kept.ref } });
      store.save();
    },
    flush: () => store.flush(),
    dispose: () => release(),
  };
}

export type Discover = ReturnType<typeof createDiscover>;
