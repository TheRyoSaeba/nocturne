import type { ConcertOrder } from '../../shared/discover';
import { entry, tidy, type Entry } from './entry';
import type { Net } from './net';

export interface RawShow {
  identifier?: string;
  title?: string | string[];
  creator?: string | string[];
  date?: string;
  venue?: string | string[];
  coverage?: string | string[];
}

export interface RawFile {
  name?: string;
  title?: string;
  track?: string;
  length?: string;
  format?: string;
  private?: string;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const ID = /^[A-Za-z0-9._-]{1,120}$/;

export function showEntry(raw: RawShow): Entry | null {
  const id = raw.identifier ?? '';
  if (!ID.test(id)) return null;
  const artist = tidy(first(raw.creator), 90);
  const venue = tidy(first(raw.venue), 80);
  const place = tidy(first(raw.coverage), 60);
  const date = /^\d{4}-\d{2}-\d{2}/.exec(raw.date ?? '')?.[0];
  return entry('archive', 'concert', {
    id,
    art: `https://archive.org/services/img/${id}`,
    page: `https://archive.org/details/${id}`,
  }, {
    play: 'list',
    title: artist || tidy(first(raw.title), 120) || id,
    subtitle: [venue, place].filter(Boolean).join(' · '),
    date,
  });
}

export function seconds(length: string | undefined): number | undefined {
  if (!length) return undefined;
  const total = length.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return Number.isFinite(total) && total > 0 ? Math.round(total) : undefined;
}

const FORMATS = ['VBR MP3', '320Kbps MP3', '256Kbps MP3', '192Kbps MP3', '160Kbps MP3', '128Kbps MP3', '96Kbps MP3', '64Kbps MP3', 'MP3', 'Ogg Vorbis'];

export const fileAddress = (identifier: string, name: string) =>
  `https://archive.org/download/${identifier}/${name.split('/').map(encodeURIComponent).join('/')}`;

export function setlist(identifier: string, files: RawFile[], artist: string): Entry[] {
  const open = files.filter((f) => f.name && f.private !== 'true');
  const format = FORMATS.find((wanted) => open.some((f) => f.format === wanted));
  if (!format || !ID.test(identifier)) return [];
  const number = (f: RawFile) => parseInt(f.track ?? '', 10) || Number.MAX_SAFE_INTEGER;
  return open
    .filter((f) => f.format === format)
    .sort((a, b) => number(a) - number(b) || a.name!.localeCompare(b.name!, undefined, { numeric: true }))
    .slice(0, 200)
    .map((f) => entry('archive', 'song', {
      id: `${identifier}/${f.name}`,
      stream: fileAddress(identifier, f.name!),
      art: `https://archive.org/services/img/${identifier}`,
      page: `https://archive.org/details/${identifier}`,
    }, {
      play: 'full',
      title: tidy(f.title) || tidy(f.name!.replace(/\.[a-z0-9]+$/i, '').split('/').pop()),
      subtitle: artist,
      duration: seconds(f.length),
    }));
}

export const searchWords = (words: string) => words.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(AND|OR|NOT|TO)\b/g, ' ').replace(/\s+/g, ' ').trim();

export function oneEach(shows: Entry[]): Entry[] {
  const seen = new Set<string>();
  return shows.filter(({ item }) => {
    const night = item.date ? `${item.title.toLowerCase()}|${item.date}` : item.key;
    return !seen.has(night) && Boolean(seen.add(night));
  });
}

export function createArchive(net: Net) {
  async function find(query: string, sort: string, rows: number): Promise<Entry[]> {
    const params = new URLSearchParams({ q: `collection:etree AND mediatype:etree${query}`, rows: String(rows), output: 'json' });
    for (const field of ['identifier', 'title', 'creator', 'date', 'venue', 'coverage']) params.append('fl[]', field);
    params.append('sort[]', sort);
    const data = await net.json<{ response?: { docs?: RawShow[] } }>(`https://archive.org/advancedsearch.php?${params}`, { timeout: 15_000 });
    return oneEach((data.response?.docs ?? []).map(showEntry).filter((e) => e !== null));
  }

  return {
    async concerts(order: ConcertOrder): Promise<Entry[]> {
      return (await find('', order === 'new' ? 'addeddate desc' : order === 'classic' ? 'downloads desc' : 'week desc', 100)).slice(0, 48);
    },

    async search(words: string): Promise<Entry[]> {
      const safe = searchWords(words);
      return safe ? find(` AND (creator:(${safe}) OR title:(${safe}))`, 'downloads desc', 18) : [];
    },

    async show(identifier: string): Promise<{ show: Entry; tracks: Entry[] } | null> {
      if (!ID.test(identifier)) return null;
      const data = await net.json<{ metadata?: RawShow & { 'access-restricted-item'?: string }; files?: RawFile[] }>(
        `https://archive.org/metadata/${identifier}`, { timeout: 15_000 },
      );
      if (!data.metadata || data.metadata['access-restricted-item'] === 'true') return null;
      const show = showEntry({ ...data.metadata, identifier });
      return show ? { show, tracks: setlist(identifier, data.files ?? [], show.item.title) } : null;
    },
  };
}
