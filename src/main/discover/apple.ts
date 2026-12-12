import { genreById } from '../../shared/discover';
import { entry, tidy, webAddress, type Entry } from './entry';
import type { Net } from './net';

interface Label {
  label?: string;
}

interface FeedSong {
  'im:name'?: Label;
  'im:artist'?: Label;
  'im:image'?: Label[];
  'im:collection'?: { 'im:name'?: Label };
  id?: { attributes?: { 'im:id'?: string } };
  link?: { attributes?: { rel?: string; href?: string; title?: string; type?: string } } | { attributes?: { rel?: string; href?: string; title?: string; type?: string } }[];
}

export interface FoundSong {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackViewUrl?: string;
  trackTimeMillis?: number;
  releaseDate?: string;
}

const larger = (url: string | undefined) => url?.replace(/\/\d+x\d+bb(-\d+)?\.(png|jpg)$/, '/600x600bb.jpg');

const listOf = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

export function feedSong(raw: FeedSong, rank: number, store: string): Entry | null {
  const id = raw.id?.attributes?.['im:id'] ?? '';
  const title = tidy(raw['im:name']?.label);
  const artist = tidy(raw['im:artist']?.label);
  if (!/^\d+$/.test(id) || !title) return null;
  const links = listOf(raw.link).map((l) => l.attributes ?? {});
  const preview = webAddress(links.find((l) => l.rel === 'enclosure')?.href);
  const images = raw['im:image'] ?? [];
  return entry('apple', 'song', {
    id,
    store,
    stream: preview,
    art: larger(webAddress(images[images.length - 1]?.label)),
    page: webAddress(links.find((l) => l.rel === 'alternate')?.href),
  }, {
    play: 'preview',
    title,
    subtitle: artist,
    album: tidy(raw['im:collection']?.['im:name']?.label) || undefined,
    country: store.toUpperCase(),
    duration: 30,
    rank,
  });
}

export function foundSong(raw: FoundSong, store: string): Entry | null {
  const title = tidy(raw.trackName);
  if (!raw.trackId || !title) return null;
  return entry('apple', 'song', {
    id: String(raw.trackId),
    store,
    stream: webAddress(raw.previewUrl),
    art: larger(webAddress(raw.artworkUrl100)),
    page: webAddress(raw.trackViewUrl),
  }, {
    play: 'preview',
    title,
    subtitle: tidy(raw.artistName),
    album: tidy(raw.collectionName) || undefined,
    duration: 30,
  });
}

export function createApple(net: Net) {
  const storeOf = (country: string) => (/^[A-Za-z]{2}$/.test(country) ? country.toLowerCase() : 'us');

  return {
    async chart(country: string, genre: string): Promise<Entry[]> {
      const store = storeOf(country);
      const number = genreById(genre).apple;
      const path = number ? `limit=100/genre=${number}` : 'limit=100';
      const data = await net.json<{ feed?: { entry?: FeedSong | FeedSong[] } }>(`https://itunes.apple.com/${store}/rss/topsongs/${path}/json`);
      return listOf(data.feed?.entry).map((song, i) => feedSong(song, i + 1, store)).filter((e) => e !== null);
    },

    async search(words: string, country: string): Promise<Entry[]> {
      const store = storeOf(country);
      const query = new URLSearchParams({ term: words, media: 'music', entity: 'song', limit: '24', country: store });
      const data = await net.json<{ results?: FoundSong[] }>(`https://itunes.apple.com/search?${query}`);
      return (data.results ?? []).map((song) => foundSong(song, store)).filter((e) => e !== null);
    },

    async one(id: string, country = 'us'): Promise<Entry | null> {
      if (!/^\d+$/.test(id)) return null;
      const data = await net.json<{ results?: FoundSong[] }>(`https://itunes.apple.com/lookup?id=${id}&country=${storeOf(country)}`);
      return data.results?.[0] ? foundSong(data.results[0], storeOf(country)) : null;
    },
  };
}
