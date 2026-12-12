import type { SmartPlaylist, SmartRule, SortKey, Track, TrackStats } from '../../shared/types';

export interface Album {
  key: string;
  title: string;
  artist: string;
  year: number | null;
  artId: string | null;
  duration: number;
  addedAt: number;
  lossless: boolean;
  tracks: Track[];
}

export interface Artist {
  name: string;
  artId: string | null;
  tracks: Track[];
  albums: Album[];
}

export interface Genre {
  name: string;
  tracks: Track[];
  artIds: string[];
}

export interface Catalog {
  all: Track[];
  albums: Album[];
  albumByKey: Map<string, Album>;
  artists: Artist[];
  artistByName: Map<string, Artist>;
  genres: Genre[];
  genreByName: Map<string, Genre>;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const sortName = (name: string) => name.replace(/^(the|a|an)\s+/i, '');
export const compareText = (a: string, b: string) => collator.compare(a, b);
export const compareNames = (a: string, b: string) => collator.compare(sortName(a), sortName(b));

export const VARIOUS = 'Various Artists';

export function compareAlbumOrder(a: Track, b: Track): number {
  return (a.discNo ?? 1) - (b.discNo ?? 1)
    || (a.trackNo ?? 9999) - (b.trackNo ?? 9999)
    || collator.compare(a.path, b.path);
}

export const filingArtist = (t: Track) => (t.albumArtist === VARIOUS ? t.artist : t.albumArtist);

export function buildCatalog(tracks: Track[]): Catalog {
  const all = [...tracks].sort((a, b) => collator.compare(a.title, b.title) || compareNames(a.artist, b.artist));
  const albumByKey = new Map<string, Album>();
  const artistByName = new Map<string, Artist>();
  const genreByName = new Map<string, Genre>();

  for (const track of all) {
    let album = albumByKey.get(track.albumKey);
    if (!album) {
      album = {
        key: track.albumKey, title: track.album, artist: track.albumArtist, year: null,
        artId: null, duration: 0, addedAt: 0, lossless: true, tracks: [],
      };
      albumByKey.set(track.albumKey, album);
    }
    album.tracks.push(track);
    album.duration += track.duration;
    album.addedAt = Math.max(album.addedAt, track.addedAt);
    album.lossless &&= track.lossless;
    album.year ??= track.year;
    if (album.artist !== track.albumArtist) album.artist = VARIOUS;

    const name = filingArtist(track);
    let artist = artistByName.get(name);
    if (!artist) {
      artist = { name, artId: null, tracks: [], albums: [] };
      artistByName.set(name, artist);
    }
    artist.tracks.push(track);
    artist.artId ??= track.artId;

    for (const g of track.genres) {
      const key = g.toLowerCase();
      let genre = genreByName.get(key);
      if (!genre) {
        genre = { name: g, tracks: [], artIds: [] };
        genreByName.set(key, genre);
      }
      genre.tracks.push(track);
      if (track.artId && genre.artIds.length < 4 && !genre.artIds.includes(track.artId)) genre.artIds.push(track.artId);
    }
  }

  for (const album of albumByKey.values()) {
    album.tracks.sort(compareAlbumOrder);
    album.artId = album.tracks.find((t) => t.artId)?.artId ?? null;
  }
  const albums = [...albumByKey.values()].sort((a, b) => compareText(a.title, b.title));

  for (const artist of artistByName.values()) {
    const keys = new Set(artist.tracks.map((t) => t.albumKey));
    artist.albums = [...keys]
      .map((k) => albumByKey.get(k)!)
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || compareText(a.title, b.title));
  }

  return {
    all,
    albums,
    albumByKey,
    artists: [...artistByName.values()].sort((a, b) => compareNames(a.name, b.name)),
    artistByName,
    genres: [...genreByName.values()].sort((a, b) => compareText(a.name, b.name)),
    genreByName,
  };
}

export const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function score(tokens: string[], primary: string, rest: string): number {
  let total = 0;
  for (const token of tokens) {
    const at = primary.indexOf(token);
    if (at === 0) total += 12;
    else if (at > 0 && /[\s\-([]/.test(primary[at - 1])) total += 8;
    else if (at > 0) total += 4;
    else if (rest.includes(token)) total += 2;
    else return 0;
  }
  return total + Math.max(0, 4 - Math.floor(primary.length / 12));
}

export interface SearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
}

export function search(catalog: Catalog, query: string, limit = 200): SearchResults {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return { tracks: [], albums: [], artists: [] };
  const rank = <T>(items: T[], primary: (t: T) => string, rest: (t: T) => string, max: number) =>
    items
      .map((item) => ({ item, s: score(tokens, fold(primary(item)), fold(rest(item))) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, max)
      .map((r) => r.item);
  return {
    tracks: rank(catalog.all, (t) => t.title, (t) => `${t.artist} ${t.album} ${t.genres.join(' ')} ${t.year ?? ''}`, limit),
    albums: rank(catalog.albums, (a) => a.title, (a) => `${a.artist} ${a.year ?? ''}`, 24),
    artists: rank(catalog.artists, (a) => a.name, () => '', 24),
  };
}

export function sortTracks(
  tracks: Track[],
  key: SortKey | 'trackNo',
  dir: 'asc' | 'desc',
  stats: Record<string, TrackStats>,
): Track[] {
  if (key === 'random') return shuffled(tracks);
  const value: Record<Exclude<SortKey, 'random'> | 'trackNo', (a: Track, b: Track) => number> = {
    title: (a, b) => compareText(a.title, b.title),
    artist: (a, b) => compareNames(a.artist, b.artist) || compareText(a.album, b.album) || compareAlbumOrder(a, b),
    album: (a, b) => compareText(a.album, b.album) || compareAlbumOrder(a, b),
    year: (a, b) => (a.year ?? 0) - (b.year ?? 0) || compareText(a.album, b.album) || compareAlbumOrder(a, b),
    duration: (a, b) => a.duration - b.duration,
    addedAt: (a, b) => a.addedAt - b.addedAt,
    lastPlayedAt: (a, b) => (stats[a.id]?.lastPlayedAt ?? 0) - (stats[b.id]?.lastPlayedAt ?? 0),
    playCount: (a, b) => (stats[a.id]?.playCount ?? 0) - (stats[b.id]?.playCount ?? 0),
    rating: (a, b) => (stats[a.id]?.rating ?? 0) - (stats[b.id]?.rating ?? 0),
    trackNo: compareAlbumOrder,
  };
  const sign = dir === 'asc' ? 1 : -1;
  return [...tracks].sort((a, b) => sign * value[key](a, b) || compareText(a.title, b.title));
}

export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function matches(track: Track, stats: TrackStats | undefined, rule: SmartRule, now: number): boolean {
  const { field, op, value } = rule;
  if (field === 'favorite' || field === 'lossless') {
    const actual = field === 'favorite' ? Boolean(stats?.favorite) : track.lossless;
    const wanted = value !== 'no';
    return op === 'isNot' ? actual !== wanted : actual === wanted;
  }
  if (field === 'addedAt' || field === 'lastPlayedAt') {
    const time = field === 'addedAt' ? track.addedAt : stats?.lastPlayedAt ?? 0;
    const within = time > 0 && now - time <= Number(value || 0) * 86_400_000;
    return op === 'notInLast' ? !within : within;
  }
  if (field === 'year' || field === 'playCount' || field === 'rating' || field === 'duration') {
    const actual = field === 'year' ? track.year ?? 0
      : field === 'playCount' ? stats?.playCount ?? 0
        : field === 'rating' ? stats?.rating ?? 0
          : track.duration / 60;
    const wanted = Number(value);
    if (!Number.isFinite(wanted) || value.trim() === '') return true;
    if (op === 'gt') return actual > wanted;
    if (op === 'lt') return actual < wanted;
    if (op === 'isNot') return Math.round(actual) !== wanted;
    return Math.round(actual) === wanted;
  }
  const text: Record<string, string[]> = {
    title: [track.title], artist: [track.artist, track.albumArtist], album: [track.album],
    genre: track.genres, composer: [track.composer ?? ''], format: [track.ext, track.codec], path: [track.path],
  };
  const haystack = (text[field] ?? []).map(fold);
  const needle = fold(value.trim());
  if (!needle) return true;
  if (op === 'contains') return haystack.some((h) => h.includes(needle));
  if (op === 'notContains') return !haystack.some((h) => h.includes(needle));
  if (op === 'isNot') return !haystack.includes(needle);
  return haystack.includes(needle);
}

export function evaluateSmart(
  playlist: SmartPlaylist,
  catalog: Catalog,
  stats: Record<string, TrackStats>,
  now = Date.now(),
): Track[] {
  const test = (t: Track) => {
    if (!playlist.rules.length) return true;
    const check = (rule: SmartRule) => matches(t, stats[t.id], rule, now);
    return playlist.match === 'all' ? playlist.rules.every(check) : playlist.rules.some(check);
  };
  const found = sortTracks(catalog.all.filter(test), playlist.sort, playlist.sortDir, stats);
  return playlist.limit ? found.slice(0, playlist.limit) : found;
}

const builtIn = (
  id: string, name: string, rules: SmartRule[], sort: SortKey, limit: number | null,
): SmartPlaylist => ({ id, name, match: 'all', rules, sort, sortDir: 'desc', limit, createdAt: 0 });

export const BUILT_IN_SMART: SmartPlaylist[] = [
  builtIn('builtin:recent', 'Recently Added', [{ field: 'addedAt', op: 'inLast', value: '30' }], 'addedAt', 200),
  builtIn('builtin:played', 'Recently Played', [{ field: 'lastPlayedAt', op: 'inLast', value: '30' }], 'lastPlayedAt', 100),
  builtIn('builtin:top', 'Most Played', [{ field: 'playCount', op: 'gt', value: '0' }], 'playCount', 50),
  builtIn('builtin:unheard', 'Never Played', [{ field: 'playCount', op: 'lt', value: '1' }], 'random', 100),
];
