import { genreById, type Period } from '../../shared/discover';
import { entry, tidy, type Entry } from './entry';
import type { Net } from './net';

const API = 'https://api.audius.co/v1';
const APP = 'app_name=Nocturne';

export interface RawTrack {
  id?: string;
  title?: string;
  duration?: number;
  genre?: string;
  permalink?: string;
  user?: { name?: string };
  artwork?: Record<string, unknown> | null;
  is_stream_gated?: boolean;
  is_delete?: boolean;
  is_available?: boolean;
  is_streamable?: boolean;
  is_unlisted?: boolean;
  access?: { stream?: boolean };
}

export interface RawPlaylist {
  id?: string;
  playlist_name?: string;
  permalink?: string;
  track_count?: number;
  is_album?: boolean;
  is_private?: boolean;
  is_delete?: boolean;
  is_stream_gated?: boolean;
  user?: { name?: string };
  artwork?: Record<string, unknown> | null;
}

const ID = /^[A-Za-z0-9]{3,20}$/;
export function cover(artwork: Record<string, unknown> | null | undefined): { art?: string; spares?: string[] } {
  const url = artwork?.['480x480'];
  if (typeof url !== 'string' || !url.startsWith('https://')) return {};
  const mirrors = Array.isArray(artwork?.mirrors) ? artwork.mirrors : [];
  const spares = mirrors
    .filter((m): m is string => typeof m === 'string' && /^https:\/\/[^/?#@]+$/.test(m))
    .slice(0, 3)
    .map((m) => `${m}${url.slice(url.indexOf('/', 8))}`);
  return { art: url, spares };
}
const page = (permalink: string | undefined) => (permalink?.startsWith('/') ? `https://audius.co${permalink}` : undefined);
export const audiusStream = (id: string) => `${API}/tracks/${id}/stream?${APP}`;

export function trackEntry(raw: RawTrack): Entry | null {
  const title = tidy(raw.title);
  if (!raw.id || !ID.test(raw.id) || !title) return null;
  if (raw.is_stream_gated || raw.is_delete || raw.is_unlisted || raw.is_available === false
    || raw.is_streamable === false || raw.access?.stream === false) return null;
  return entry('audius', 'song', { id: raw.id, stream: audiusStream(raw.id), ...cover(raw.artwork), page: page(raw.permalink) }, {
    play: 'full',
    title,
    subtitle: tidy(raw.user?.name, 80),
    duration: raw.duration && raw.duration > 0 ? Math.round(raw.duration) : undefined,
  });
}

export function playlistEntry(raw: RawPlaylist): Entry | null {
  const title = tidy(raw.playlist_name);
  if (!raw.id || !ID.test(raw.id) || !title || raw.is_private || raw.is_delete || raw.is_stream_gated || raw.track_count === 0) return null;
  return entry('audius', 'playlist', { id: raw.id, ...cover(raw.artwork), page: page(raw.permalink) }, {
    play: 'list',
    title,
    subtitle: tidy(raw.user?.name, 80),
    count: raw.track_count,
  });
}

export function createAudius(net: Net) {
  const get = async <T>(path: string): Promise<T[]> => {
    const data = await net.json<{ data?: T[] | T }>(`${API}/${path}${path.includes('?') ? '&' : '?'}${APP}`, { timeout: 12_000 });
    return Array.isArray(data.data) ? data.data : data.data ? [data.data] : [];
  };
  const made = <R>(raw: R[], make: (r: R) => Entry | null) => raw.map(make).filter((e) => e !== null);

  return {
    async trending(genre: string, period: Period): Promise<Entry[]> {
      const query = new URLSearchParams({ time: period, limit: '60' });
      const name = genreById(genre).audius;
      if (name) query.set('genre', name);
      return made(await get<RawTrack>(`tracks/trending?${query}`), trackEntry);
    },

    async playlists(genre: string, period: Period): Promise<Entry[]> {
      const chosen = genreById(genre);
      const path = chosen.id === 'all'
        ? `playlists/trending?${new URLSearchParams({ time: period, limit: '40' })}`
        : `playlists/search?${new URLSearchParams({ query: chosen.label, limit: '40', sort_method: 'popular' })}`;
      return made(await get<RawPlaylist>(path), playlistEntry);
    },

    async searchTracks(words: string): Promise<Entry[]> {
      return made(await get<RawTrack>(`tracks/search?${new URLSearchParams({ query: words, limit: '20' })}`), trackEntry);
    },

    async searchPlaylists(words: string): Promise<Entry[]> {
      return made(await get<RawPlaylist>(`playlists/search?${new URLSearchParams({ query: words, limit: '16' })}`), playlistEntry);
    },

    async playlistTracks(id: string): Promise<Entry[]> {
      if (!ID.test(id)) return [];
      return made(await get<RawTrack>(`playlists/${id}/tracks`), trackEntry);
    },

    async track(id: string): Promise<Entry | null> {
      if (!ID.test(id)) return null;
      return made(await get<RawTrack>(`tracks/${id}`), trackEntry)[0] ?? null;
    },

    async playlist(id: string): Promise<Entry | null> {
      if (!ID.test(id)) return null;
      return made(await get<RawPlaylist>(`playlists/${id}`), playlistEntry)[0] ?? null;
    },
  };
}
