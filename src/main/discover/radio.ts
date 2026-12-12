import { genreById, type StationOrder } from '../../shared/discover';
import { entry, tidy, webAddress, type Entry } from './entry';
import type { Net } from './net';

export interface RawStation {
  stationuuid?: string;
  name?: string;
  url?: string;
  url_resolved?: string;
  homepage?: string;
  favicon?: string;
  tags?: string;
  countrycode?: string;
  state?: string;
  codec?: string;
  bitrate?: number;
  hls?: number;
  lastcheckok?: number;
}

const NOT_ALLOWED = /(^|\.)(somafm\.com|ihrhls\.com|iheart\.com)$/i;

const CODECS = new Set(['MP3', 'AAC', 'AAC+', 'OGG', 'OPUS', 'FLAC', 'UNKNOWN', '']);

export function stationEntry(raw: RawStation): Entry | null {
  const id = typeof raw.stationuuid === 'string' && /^[0-9a-f-]{36}$/i.test(raw.stationuuid) ? raw.stationuuid : '';
  const stream = webAddress(raw.url_resolved) ?? webAddress(raw.url);
  const name = tidy(raw.name, 90).replace(/^[\s\-_.*#|:~=+]+|[\s\-_.*#|:~=+]+$/g, '');
  if (!id || !stream || !name || raw.lastcheckok === 0) return null;
  if (raw.hls === 1 || /\.m3u8($|\?)/i.test(stream)) return null;
  const codec = tidy(raw.codec, 12).toUpperCase();
  if (!CODECS.has(codec)) return null;
  let host = '';
  try {
    host = new URL(stream).hostname;
  } catch {
    return null;
  }
  if (NOT_ALLOWED.test(host) || /somafm|iheartradio/i.test(`${raw.homepage ?? ''} ${name}`)) return null;

  const country = /^[A-Z]{2}$/.test(raw.countrycode ?? '') ? raw.countrycode! : undefined;
  const tags = tidy(raw.tags, 300).split(',').map((t) => t.trim()).filter((t) => t && t.length <= 24).slice(0, 3);
  return entry('radio', 'station', { id, stream, art: webAddress(raw.favicon), page: webAddress(raw.homepage) }, {
    play: 'live',
    title: name,
    subtitle: tidy(raw.state, 40),
    country,
    tags,
    bitrate: raw.bitrate && raw.bitrate > 0 && raw.bitrate < 2000 ? raw.bitrate : undefined,
    codec: codec && codec !== 'UNKNOWN' ? codec : undefined,
  });
}

export function stations(raw: RawStation[], limit: number): Entry[] {
  const seen = new Set<string>();
  const out: Entry[] = [];
  for (const station of raw) {
    const made = stationEntry(station);
    if (!made) continue;
    const name = made.item.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    const address = made.ref.stream!.replace(/^https?:\/\//i, '').replace(/[/?;]+$/, '').toLowerCase();
    if (seen.has(name) || seen.has(address)) continue;
    seen.add(name).add(address);
    out.push(made);
    if (out.length === limit) break;
  }
  return out;
}

const MIRRORS = ['de1.api.radio-browser.info', 'nl1.api.radio-browser.info', 'at1.api.radio-browser.info'];

export function createRadio(net: Net) {
  let mirrors: string[] | null = null;

  async function servers(): Promise<string[]> {
    if (mirrors) return mirrors;
    const found = await net.json<{ name?: string }[]>('https://all.api.radio-browser.info/json/servers', { timeout: 6000 }).catch(() => []);
    const names = [...new Set(found.map((s) => s.name ?? '').filter((n) => /^[a-z0-9-]+\.api\.radio-browser\.info$/.test(n)))];
    const list = names.sort(() => Math.random() - 0.5);
    if (list.length) mirrors = [...list, ...MIRRORS.filter((m) => !list.includes(m))];
    return mirrors ?? MIRRORS;
  }

  async function ask(path: string): Promise<RawStation[]> {
    let last: unknown;
    for (const server of (await servers()).slice(0, 3)) {
      try {
        const answer = await net.json<RawStation[]>(`https://${server}/json/${path}`, { timeout: 9000 });
        return Array.isArray(answer) ? answer : [];
      } catch (error) {
        last = error;
        mirrors = null;
      }
    }
    throw last;
  }

  const query = (extra: Record<string, string>) =>
    `stations/search?${new URLSearchParams({ hidebroken: 'true', reverse: 'true', limit: '200', ...extra })}`;

  return {
    async list(genre: string, country: string, order: StationOrder): Promise<Entry[]> {
      const params: Record<string, string> = {
        order: order === 'rising' ? 'clicktrend' : order === 'loved' ? 'votes' : 'clickcount',
      };
      if (country) params.countrycode = country;
      const tag = genreById(genre).radio;
      if (tag) {
        params.tag = tag;
        params.tagExact = tag === 'hip' ? 'false' : 'true';
      }
      return stations(await ask(query(params)), 96);
    },

    async search(words: string): Promise<Entry[]> {
      return stations(await ask(query({ name: words, order: 'clickcount', limit: '80' })), 24);
    },

    async one(uuid: string): Promise<Entry | null> {
      if (!/^[0-9a-f-]{36}$/i.test(uuid)) return null;
      const found = await ask(`stations/byuuid?uuids=${uuid}`);
      return found[0] ? stationEntry(found[0]) : null;
    },
  };
}
