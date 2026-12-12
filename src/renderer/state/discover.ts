import { createElement, useEffect, useMemo } from 'react';
import { ExternalLink, Heart, HeartOff, ListEnd, ListStart, Play, Radio } from 'lucide-react';
import { create } from 'zustand';
import {
  COUNTRIES, genreById, isRemoteId, remoteId, remoteKey,
  type ConcertOrder, type DiscoverApi, type DiscoverItem, type Listing, type OpenTarget, type Period, type SearchListing,
  type Shelf, type Source, type StationOrder, type StreamEvent, type Trouble,
} from '../../shared/discover';
import type { Track } from '../../shared/types';
import { libraryFinder, type Finder } from '../lib/discoverMatch';
import { remoteHooks, setRemoteMode } from '../lib/remote';
import { disconnectCast, useCast } from './cast';
import { statsOf, useLibrary } from './library';
import { addToQueue, next, playNext, playTracks, toggle, usePlayer } from './player';
import { go, toast, type MenuItem, type Route } from './ui';

export type Mode = 'now' | 'charts' | 'radio' | 'sets' | 'live' | 'saved';

export interface DiscoverRoute {
  name: 'discover';
  open?: string;
}

export const goDiscover = (open?: string) => go({ name: 'discover', ...(open ? { open } : {}) } as unknown as Route);

const api = () => (window.nocturne as unknown as { discover: DiscoverApi }).discover;

export const SOURCE_NAMES: Record<Source, string> = { radio: 'Radio Browser', apple: 'Apple', audius: 'Audius', archive: 'Internet Archive' };

interface Choices {
  mode: Mode;
  genre: string;
  country: string;
  radioCountry: string;
  order: StationOrder;
  period: Period;
  concerts: ConcertOrder;
}

interface Slot {
  at: number;
  data?: unknown;
  loading: boolean;
}

interface DiscoverState extends Choices {
  words: string;
  slots: Record<string, Slot>;
  shelf: Shelf;
  titles: Record<string, string>;
  reconnecting: string | null;
}

const STORE = 'nocturne.discover';

function homeCountry(): string {
  const region = new Intl.Locale(navigator.language).maximize().region ?? '';
  return COUNTRIES.includes(region) ? region : 'US';
}

function remembered(): Choices {
  const fresh: Choices = { mode: 'now', genre: 'all', country: homeCountry(), radioCountry: '', order: 'popular', period: 'week', concerts: 'popular' };
  try {
    return { ...fresh, ...(JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Choices>) };
  } catch {
    return fresh;
  }
}

export const useDiscover = create<DiscoverState>(() => ({
  ...remembered(),
  words: '',
  slots: {},
  shelf: { saved: [], recent: [] },
  titles: {},
  reconnecting: null,
}));

const set = useDiscover.setState;
const get = useDiscover.getState;

export function choose(patch: Partial<Choices>): void {
  set(patch);
  const { mode, genre, country, radioCountry, order, period, concerts } = get();
  localStorage.setItem(STORE, JSON.stringify({ mode, genre, country, radioCountry, order, period, concerts }));
}

export const setWords = (words: string) => set({ words });

const known = new Map<string, DiscoverItem>();

function remember(items: (DiscoverItem | null | undefined)[]): void {
  for (const item of items) if (item) known.set(item.key, { ...known.get(item.key), ...item });
}

export const knownItem = (key: string) => known.get(key);

const STALE = 10 * 60_000;

type AnyListing = Listing | SearchListing | (Listing & { item: DiscoverItem | null });

function itemsIn(data: AnyListing): DiscoverItem[] {
  if ('stations' in data) return [...data.stations, ...data.songs, ...data.playlists, ...data.concerts];
  return 'item' in data && data.item ? [...data.items, data.item] : data.items;
}

const asking = new Map<string, Promise<void>>();

function fetchSlot(slot: string, load: () => Promise<AnyListing>, force = false): Promise<void> {
  const running = asking.get(slot);
  if (running) return running;
  const held = get().slots[slot];
  if (!force && held?.data && Date.now() - held.at < STALE) return Promise.resolve();
  set((s) => ({ slots: { ...s.slots, [slot]: { at: held?.at ?? 0, data: force ? undefined : held?.data, loading: true } } }));
  const job = (async () => {
    let data: AnyListing;
    try {
      data = await load();
      remember(itemsIn(data));
    } catch (error) {
      console.error(error);
      data = { items: [], trouble: 'gone' };
    }
    set((s) => ({ slots: { ...s.slots, [slot]: { at: data.trouble ? 0 : Date.now(), data, loading: false } } }));
  })().finally(() => asking.delete(slot));
  asking.set(slot, job);
  return job;
}

export interface Fetched<T> {
  data: T | undefined;
  retry(): void;
}

function useSlot<T extends AnyListing>(slot: string | null, load: () => Promise<T>): Fetched<T> {
  const held = useDiscover((s) => (slot ? s.slots[slot] : undefined));
  const gone = held === undefined;
  useEffect(() => {
    if (slot) void fetchSlot(slot, load);
  }, [slot, gone]);
  return { data: held?.data as T | undefined, retry: () => { if (slot) void fetchSlot(slot, load, true); } };
}

export function useCharts(on = true) {
  const country = useDiscover((s) => s.country);
  const genre = useDiscover((s) => s.genre);
  const has = genre === 'all' || Boolean(genreById(genre).apple);
  return useSlot(on ? `charts|${country}|${genre}` : null, () => api().charts(country, has ? genre : 'all'));
}

export function useStations(on = true) {
  const country = useDiscover((s) => s.radioCountry);
  const genre = useDiscover((s) => s.genre);
  const order = useDiscover((s) => s.order);
  return useSlot(on ? `stations|${genre}|${country}|${order}` : null, () => api().stations(genre, country, order));
}

export function useTrending(on = true) {
  const genre = useDiscover((s) => s.genre);
  const period = useDiscover((s) => s.period);
  return useSlot(on ? `trending|${genre}|${period}` : null, () => api().trending(genre, period));
}

export function usePlaylists(on = true) {
  const genre = useDiscover((s) => s.genre);
  const period = useDiscover((s) => s.period);
  return useSlot(on ? `playlists|${genre}|${period}` : null, () => api().playlists(genre, period));
}

export function useConcerts(on = true) {
  const order = useDiscover((s) => s.concerts);
  return useSlot(on ? `concerts|${order}` : null, () => api().concerts(order));
}

export function useSearch(words: string) {
  const country = useDiscover((s) => s.country);
  const typed = words.trim();
  return useSlot<SearchListing>(typed.length >= 2 ? `search|${country}|${typed.toLowerCase()}` : null, () => api().search(typed, country));
}

export function useCollection(key: string | undefined) {
  return useSlot(key ? `collection|${key}` : null, () => api().collection(key!));
}

function retryFailed(): void {
  set((s) => ({
    slots: Object.fromEntries(Object.entries(s.slots).filter(([, slot]) => slot.loading || !(slot.data as AnyListing | undefined)?.trouble)),
  }));
}

export function useOwned(): (item: DiscoverItem) => Track | undefined {
  const all = useLibrary((s) => s.catalog.all);
  const find: Finder = useMemo(() => libraryFinder(all), [all]);
  return useMemo(() => (item: DiscoverItem) => (item.kind === 'song' ? find(item.title, item.subtitle) : undefined), [find]);
}

const ownedNow = (item: DiscoverItem) => (item.kind === 'song' ? libraryFinder(useLibrary.getState().catalog.all)(item.title, item.subtitle) : undefined);

const countries = new Intl.DisplayNames(undefined, { type: 'region' });
export const countryName = (code: string) => {
  try {
    return countries.of(code) ?? code;
  } catch {
    return code;
  }
};

export const placeOf = (item: DiscoverItem) => [item.subtitle, item.country ? countryName(item.country) : ''].filter(Boolean).join(', ');

function trackFor(item: DiscoverItem): Track {
  const id = remoteId(item.key);
  const live = item.play === 'live';
  const onAir = live ? get().titles[item.key] : undefined;
  const title = live ? onAir || item.title : item.title;
  const artist = live ? (onAir ? item.title : placeOf(item) || 'Live radio') : item.subtitle || SOURCE_NAMES[item.source];
  return {
    id,
    path: '',
    title,
    artist,
    albumArtist: artist,
    album: item.album ?? (live ? item.title : SOURCE_NAMES[item.source]),
    albumKey: id,
    genres: item.tags ?? [],
    composer: null,
    year: null,
    trackNo: null,
    discNo: null,
    duration: live ? 0 : item.duration ?? 0,
    bitrate: item.bitrate ? item.bitrate * 1000 : null,
    sampleRate: null,
    bitDepth: null,
    channels: null,
    codec: live ? item.codec ?? 'Stream' : item.source === 'apple' ? 'AAC preview' : 'MP3',
    lossless: false,
    ext: '',
    size: Number.MAX_SAFE_INTEGER,
    mtime: 0,
    addedAt: 0,
    artId: item.art ? id : null,
    rgTrackGain: null,
    rgTrackPeak: null,
    rgAlbumGain: null,
    rgAlbumPeak: null,
    playable: 'native',
  };
}

function enrol(items: DiscoverItem[]): string[] {
  remember(items);
  const { tracks, stats } = useLibrary.getState();
  const nextTracks = new Map(tracks);
  const nextStats = { ...stats };
  const saved = new Set(get().shelf.saved.map((i) => i.key));
  const ids = items.map((item) => {
    const id = remoteId(item.key);
    setRemoteMode(id, item.play);
    nextTracks.set(id, trackFor(item));
    nextStats[id] = { ...statsOf(id), favorite: saved.has(item.key) };
    return id;
  });
  useLibrary.setState({ tracks: nextTracks, stats: nextStats });
  return ids;
}

const partOf = new Map<string, string>();

export const currentRemoteKey = (): string | null => {
  const { queue, index } = usePlayer.getState();
  const id = queue[index]?.id;
  return isRemoteId(id) ? remoteKey(id) : null;
};

export function useOnNow(key: string): { on: boolean; playing: boolean } {
  const id = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  const on = isRemoteId(id) && (remoteKey(id) === key || partOf.get(id) === key);
  return { on, playing: on && playing };
}

export function playItem(item: DiscoverItem, list: DiscoverItem[] = [item], parent?: string): void {
  if (item.play === 'list') return void playCollection(item);
  if (currentRemoteKey() === item.key) return toggle();
  if (item.play === 'preview') {
    const file = ownedNow(item);
    if (file) return playTracks([file.id], 0, { shuffle: false });
    return playTracks(enrol([item]), 0, { shuffle: false });
  }
  const queue = list.filter((i) => i.play === item.play);
  const at = Math.max(0, queue.findIndex((i) => i.key === item.key));
  const ids = item.play === 'live'
    ? enrol(queue)
    : (() => {
      const files = queue.map((i) => ownedNow(i)?.id);
      const online = enrol(queue.filter((_, i) => !files[i]));
      let n = 0;
      return files.map((file) => file ?? online[n++]);
    })();
  if (parent) for (const id of ids) if (isRemoteId(id)) partOf.set(id, parent);
  playTracks(ids, at, { shuffle: false });
}

export async function playCollection(item: DiscoverItem, shuffle = false): Promise<void> {
  const slot = `collection|${item.key}`;
  await fetchSlot(slot, () => api().collection(item.key));
  const data = get().slots[slot]?.data as (Listing & { item: DiscoverItem | null }) | undefined;
  if (!data?.items.length) {
    toast(data?.trouble ? troubleText(data.trouble, item) : `Nothing to play in “${item.title}”`, { kind: 'error' });
    return;
  }
  const ids = enrol(data.items);
  for (const id of ids) partOf.set(id, item.key);
  playTracks(ids, 0, { shuffle });
}

export function playOwned(items: DiscoverItem[]): void {
  const ids = items.map((i) => ownedNow(i)?.id).filter((id): id is string => Boolean(id));
  if (ids.length) playTracks(ids, 0, { shuffle: false });
}

function applyShelf(shelf: Shelf): void {
  remember([...shelf.saved, ...shelf.recent]);
  set({ shelf });
  const saved = new Set(shelf.saved.map((i) => i.key));
  const { tracks, stats } = useLibrary.getState();
  const changed: typeof stats = {};
  for (const id of tracks.keys()) {
    if (!isRemoteId(id)) continue;
    const favorite = saved.has(remoteKey(id));
    if (Boolean(stats[id]?.favorite) !== favorite) changed[id] = { ...statsOf(id), favorite };
  }
  if (Object.keys(changed).length) useLibrary.setState({ stats: { ...stats, ...changed } });
}

export const useSaved = (key: string) => useDiscover((s) => s.shelf.saved.some((i) => i.key === key));

export async function setSaved(key: string, saved: boolean): Promise<void> {
  applyShelf(await api().setSaved(key, saved));
}

export const forgetRecent = (key: string | null) => void api().forget(key).then(applyShelf);
export const openLink = (key: string, where: OpenTarget) => api().open(key, where);
export const openAbout: DiscoverApi['about'] = (link) => api().about(link);

export const openInItems = (item: DiscoverItem): MenuItem[] => [
  { label: 'Spotify', icon: createElement(ExternalLink, { size: 15 }), run: () => openLink(item.key, 'spotify') },
  { label: 'Apple Music', icon: createElement(ExternalLink, { size: 15 }), run: () => openLink(item.key, 'apple') },
  { label: 'YouTube', icon: createElement(ExternalLink, { size: 15 }), run: () => openLink(item.key, 'youtube') },
];

const PAGE_NAMES: Record<Source, string> = {
  radio: 'Station website', apple: 'Apple Music page', audius: 'View on Audius', archive: 'View on Internet Archive',
};

export function itemMenu(item: DiscoverItem, list: DiscoverItem[] = [item], extra: MenuItem[] = []): MenuItem[] {
  const icon = (Icon: typeof Play) => createElement(Icon, { size: 15 });
  const saved = get().shelf.saved.some((i) => i.key === item.key);
  const file = ownedNow(item);
  const queue = (place: (ids: string[]) => void, message: string) => () => {
    place(file ? [file.id] : enrol([item]));
    toast(message);
  };
  return [
    { label: file ? 'Play from your library' : item.play === 'preview' ? 'Play preview' : 'Play', icon: icon(Play), run: () => playItem(item, list) },
    ...(item.play === 'list' ? [] : [
      { label: 'Play next', icon: icon(ListStart), run: queue(playNext, 'Playing next') },
      { label: 'Add to queue', icon: icon(ListEnd), run: queue(addToQueue, 'Added to the queue') },
    ]),
    { separator: true },
    { label: saved ? 'Remove from Saved' : 'Save', icon: icon(saved ? HeartOff : Heart), run: () => void setSaved(item.key, !saved) },
    { label: 'Open in', icon: icon(ExternalLink), submenu: openInItems(item) },
    ...(item.source !== 'apple' ? [{ label: PAGE_NAMES[item.source], icon: icon(item.source === 'radio' ? Radio : ExternalLink), run: () => openLink(item.key, 'source') }] : []),
    ...(extra.length ? [{ separator: true }, ...extra] : []),
  ];
}

export function remoteMore(id: string, items: MenuItem[]): MenuItem[] {
  const item = known.get(remoteKey(id));
  const fileOnly = (label: string) => label === 'Karaoke' || label === 'Show in Explorer' || label === 'Share image…'
    || (item?.play === 'live' && (label === 'Speed' || label.startsWith('Loop') || label === 'Stop looping'));
  const kept = items.filter((i) => !i.label || !fileOnly(i.label));
  while (kept.at(-1)?.separator) kept.pop();
  if (!item) return kept;
  const icon = (Icon: typeof Play) => createElement(Icon, { size: 15 });
  return [
    ...kept,
    { separator: true },
    { label: item.kind === 'station' ? 'Find this song in' : 'Open in', icon: icon(ExternalLink), submenu: openInItems(item) },
    ...(item.source === 'apple' ? [] : [{ label: PAGE_NAMES[item.source], icon: icon(ExternalLink), run: () => openLink(item.key, 'source') }]),
    { label: 'Go to Discover', icon: icon(Radio), run: () => goDiscover() },
  ];
}

export function troubleText(trouble: Trouble | null, item?: DiscoverItem): string {
  const name = item ? `“${item.title.length > 40 ? `${item.title.slice(0, 38)}…` : item.title}”` : 'That';
  if (trouble === 'offline') return 'You’re offline. Your library still plays.';
  if (trouble === 'timeout') return `${name} isn’t answering`;
  if (trouble === 'format') return `${name} is in a format that can’t be played here`;
  if (trouble === 'blocked') return `${name} points somewhere Nocturne won’t connect to`;
  return item?.play === 'live' ? `${name} is off air right now` : `${name} isn’t available any more`;
}

function nextStation(): { label: string; run: () => void } | undefined {
  const { queue, index } = usePlayer.getState();
  return isRemoteId(queue[index + 1]?.id) ? { label: 'Next station', run: next } : undefined;
}

let heard = '';
let live = '';

function onPlayer(state: ReturnType<typeof usePlayer.getState>): void {
  const id = state.queue[state.index]?.id ?? '';
  if (live && live !== id) {
    api().release(remoteKey(live));
    live = '';
    set({ reconnecting: null });
  }
  if (isRemoteId(id) && known.get(remoteKey(id))?.play === 'live') live = id;
  if (isRemoteId(id) && state.playing && state.position > 0.5 && heard !== id) {
    heard = id;
    void api().played(partOf.get(id) ?? remoteKey(id)).then(applyShelf);
  } else if (!isRemoteId(id)) heard = '';
}

function onStream(event: StreamEvent): void {
  if (event.type === 'reconnecting') return set({ reconnecting: event.key });
  if (event.type === 'live') return set({ reconnecting: null });
  set((s) => ({ titles: { ...s.titles, [event.key]: event.title }, reconnecting: null }));
  const item = known.get(event.key);
  const id = remoteId(event.key);
  const { tracks } = useLibrary.getState();
  if (!item || !tracks.has(id)) return;
  useLibrary.setState({ tracks: new Map(tracks).set(id, trackFor(item)) });
  if (currentRemoteKey() === event.key) remoteHooks.announce();
}

export function startDiscover(): () => void {
  remoteHooks.stats = (id, patch) => {
    if (patch.favorite !== undefined) void setSaved(remoteKey(id), patch.favorite);
  };
  remoteHooks.failed = (id, skip) => {
    const key = remoteKey(id);
    const item = known.get(key);
    void api().why(key).then((trouble) => {
      const station = item?.play === 'live';
      toast(troubleText(trouble, item), { kind: 'error', action: station ? nextStation() : undefined });
      if (!station) skip();
    });
  };
  remoteHooks.ended = (id) => {
    if (!id || known.get(remoteKey(id))?.play !== 'live') return false;
    toast(troubleText(null, known.get(remoteKey(id))), { kind: 'error', action: nextStation() });
    return true;
  };
  remoteHooks.castBlocked = (retry) => {
    const device = useCast.getState().status.device?.name ?? 'the device';
    toast(`Online music can’t be sent to ${device}`, { action: { label: 'Play here', run: () => void disconnectCast().then(retry) } });
  };
  remoteHooks.menu = (ids, extra, onPlay) => {
    const items = ids.filter(isRemoteId).map((id) => known.get(remoteKey(id)));
    const single = ids.length === 1 ? items[0] : undefined;
    const icon = (Icon: typeof Play) => createElement(Icon, { size: 15 });
    if (!single) {
      return [{ label: 'Play', icon: icon(Play), run: onPlay ?? (() => playTracks(ids, 0)) }, ...extra];
    }
    const saved = get().shelf.saved.some((i) => i.key === single.key);
    return [
      { label: 'Play', icon: icon(Play), run: onPlay ?? (() => playTracks(ids, 0)) },
      { label: 'Play next', icon: icon(ListStart), run: () => { playNext(ids); toast('Playing next'); } },
      { separator: true },
      { label: saved ? 'Remove from Saved' : 'Save', icon: icon(saved ? HeartOff : Heart), run: () => void setSaved(single.key, !saved) },
      { label: 'Open in', icon: icon(ExternalLink), submenu: openInItems(single) },
      ...(extra.length ? [{ separator: true }, ...extra] : []),
    ];
  };

  void api().shelf().then(applyShelf);
  const offStream = api().onStream(onStream);
  const offPlayer = usePlayer.subscribe(onPlayer);
  window.addEventListener('online', retryFailed);
  return () => {
    offStream();
    offPlayer();
    window.removeEventListener('online', retryFailed);
  };
}
