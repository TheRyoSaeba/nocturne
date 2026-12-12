import {
  parseLrc, parseLyricsText,
  type LyricLine, type LyricsDoc, type LyricsProviderId, type LyricWord,
} from '../../shared/online';
import type { Http } from './http';
import { known, type Wanted } from './match';

export interface Hit extends Wanted {
  provider: LyricsProviderId;
  album: string;
  duration: number | null;
  synced: boolean | null;
  words: boolean;
  load(signal?: AbortSignal): Promise<LyricsDoc | null>;
}

export interface LyricsProvider {
  id: LyricsProviderId;
  exact?(wanted: Wanted, signal?: AbortSignal): Promise<Hit | null>;
  search(wanted: Wanted, signal?: AbortSignal): Promise<Hit[]>;
}

const enc = encodeURIComponent;
const query = (params: Record<string, string | number | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '' && v !== 0)
    .map(([k, v]) => `${k}=${enc(String(v))}`)
    .join('&');

const instrumentalDoc: LyricsDoc = { synced: null, plain: null, instrumental: true };

export interface LrclibRecord {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  hasWordSync?: boolean;
  lyricsfile?: string | null;
}

function scalar(value: string): string {
  const v = value.trim();
  if (v.startsWith("'") && v.endsWith("'") && v.length > 1) return v.slice(1, -1).replace(/''/g, "'");
  if (v.startsWith('"') && v.endsWith('"') && v.length > 1) {
    try { return JSON.parse(v) as string; } catch { return v.slice(1, -1); }
  }
  return v;
}

export function parseLyricsfile(source: string): LyricLine[] | null {
  const lines: LyricLine[] = [];
  let inside = false;
  let line: LyricLine | null = null;
  let word: LyricWord | null = null;
  let wordIndent = -1;
  let anyWords = false;

  for (const raw of source.split(/\r?\n/)) {
    if (/^[a-z_]+:/i.test(raw)) {
      inside = raw.startsWith('lines:');
      continue;
    }
    if (!inside) continue;
    const m = /^( *)(- )?([a-z_]+):(?: (.*))?$/i.exec(raw);
    if (!m) continue;
    const [, spaces, dash, key, value = ''] = m;

    if (key === 'words') {
      wordIndent = spaces.length;
      if (line) line.words = [];
      continue;
    }
    if (dash) {
      if (line?.words && spaces.length >= wordIndent && wordIndent >= 0) {
        word = { time: 0, end: null, text: '' };
        line.words.push(word);
        anyWords = true;
      } else {
        line = { time: 0, end: null, text: '', words: null };
        lines.push(line);
        word = null;
        wordIndent = -1;
      }
    }
    const target = word && (dash || spaces.length > wordIndent) ? word : line;
    if (!target) continue;
    if (key === 'text') target.text = scalar(value);
    else if (key === 'start_ms') target.time = Number(value) / 1000;
    else if (key === 'end_ms') target.end = Number(value) / 1000;
  }

  if (!anyWords) return null;
  for (const entry of lines) {
    if (entry.words && !entry.words.length) entry.words = null;
    entry.text = entry.text.replace(/\s+/g, ' ').trim();
  }
  return lines.sort((a, b) => a.time - b.time);
}

export function lrclibDoc(record: LrclibRecord): LyricsDoc | null {
  if (record.instrumental) return instrumentalDoc;
  const words = record.lyricsfile ? parseLyricsfile(record.lyricsfile) : null;
  const synced = words ?? (record.syncedLyrics ? parseLrc(record.syncedLyrics) : null);
  if (synced?.some((l) => l.text)) return { synced, plain: null, instrumental: false };
  return record.plainLyrics?.trim() ? { synced: null, plain: record.plainLyrics.trim(), instrumental: false } : null;
}

export function lrclibHit(record: LrclibRecord): Hit {
  return {
    provider: 'lrclib',
    title: record.trackName ?? '',
    artist: record.artistName ?? '',
    album: record.albumName ?? '',
    duration: record.duration ?? null,
    synced: Boolean(record.syncedLyrics),
    words: Boolean(record.hasWordSync),
    load: async () => lrclibDoc(record),
  };
}

export function lrclib(http: Http): LyricsProvider {
  const base = 'https://lrclib.net/api';
  return {
    id: 'lrclib',
    async exact(wanted, signal) {
      if (!known(wanted.artist) || !wanted.album || !wanted.duration) return null;
      const record = await http.json<LrclibRecord>(`${base}/get?${query({
        artist_name: wanted.artist, track_name: wanted.title, album_name: wanted.album, duration: Math.round(wanted.duration),
      })}`, { signal });
      return record ? lrclibHit(record) : null;
    },
    async search(wanted, signal) {
      const artist = known(wanted.artist) ? wanted.artist : undefined;
      let records = await http.json<LrclibRecord[]>(`${base}/search?${query({ track_name: wanted.title, artist_name: artist })}`, { signal });
      if (!records?.length) records = await http.json<LrclibRecord[]>(`${base}/search?${query({ q: `${artist ?? ''} ${wanted.title}`.trim() })}`, { signal });
      return (records ?? []).slice(0, 25).map(lrclibHit);
    },
  };
}

export interface NeteaseSearch {
  result?: { songs?: { id: number; name: string; artists?: { name: string }[]; album?: { name?: string }; duration?: number }[] };
  code?: number;
}

export interface NeteaseLyric {
  lrc?: { lyric?: string };
  yrc?: { lyric?: string };
  nolyric?: boolean;
  uncollected?: boolean;
  pureMusic?: boolean;
  code?: number;
}

const CREDIT = /^\s*(作\s*词|作\s*曲|词|曲|编\s*曲|制\s*作\s*人|制作|混音|母带|监制|和声|和音|吉他|贝斯|鼓|键盘|弦乐|录音|配唱|出品|发行|企划|统筹|OP|SP|lyrics?( by)?|lyricist|composed by|composer|written by|producer|produced by|arranged by|mixed by|mastered by)\s*[:：]/i;

export function parseYrc(source: string): LyricLine[] | null {
  const lines: LyricLine[] = [];
  for (const raw of source.split(/\r?\n/)) {
    const head = /^\[(\d+),(\d+)\]/.exec(raw);
    if (!head) continue;
    const words: LyricWord[] = [...raw.slice(head[0].length).matchAll(/\((\d+),(\d+),-?\d+\)((?:(?!\(\d+,\d+,-?\d+\)).)*)/g)]
      .map((m) => ({ time: Number(m[1]) / 1000, end: (Number(m[1]) + Number(m[2])) / 1000, text: m[3] }))
      .filter((w) => w.text);
    const text = words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim();
    if (!text || CREDIT.test(text)) continue;
    const start = Number(head[1]) / 1000;
    lines.push({ time: start, end: start + Number(head[2]) / 1000, text, words });
  }
  return lines.length ? lines.sort((a, b) => a.time - b.time) : null;
}

export function neteaseDoc(data: NeteaseLyric): LyricsDoc | null {
  if (data.pureMusic) return instrumentalDoc;
  if (data.nolyric || data.uncollected) return null;
  const lrc = data.lrc?.lyric ?? '';
  if (/纯音乐，请欣赏/.test(lrc)) return instrumentalDoc;
  const words = data.yrc?.lyric ? parseYrc(data.yrc.lyric) : null;
  const lines = words ?? parseLrc(lrc)?.filter((l) => !CREDIT.test(l.text)) ?? null;
  if (lines?.some((l) => l.text)) return { synced: lines, plain: null, instrumental: false };
  const plain = parseLyricsText(lrc.split('\n').filter((l) => !CREDIT.test(l) && !l.startsWith('{')).join('\n'));
  return plain.plain ? plain : null;
}

export function neteaseHits(http: Http, data: NeteaseSearch | null): Hit[] {
  return (data?.result?.songs ?? []).map((song) => ({
    provider: 'netease' as const,
    title: song.name,
    artist: (song.artists ?? []).map((a) => a.name).join(', '),
    album: song.album?.name ?? '',
    duration: song.duration ? song.duration / 1000 : null,
    synced: null,
    words: false,
    load: async (signal?: AbortSignal) => {
      const lyric = await http.json<NeteaseLyric>(
        `https://music.163.com/api/song/lyric/v1?${query({ id: song.id })}&cp=false&tv=0&lv=0&rv=0&kv=0&yv=0&ytv=0&yrv=0`,
        { signal },
      );
      return lyric ? neteaseDoc(lyric) : null;
    },
  }));
}

export function netease(http: Http): LyricsProvider {
  return {
    id: 'netease',
    async search(wanted, signal) {
      const terms = `${known(wanted.artist) ? wanted.artist : ''} ${wanted.title}`.trim();
      const data = await http.json<NeteaseSearch>(`https://music.163.com/api/search/get?${query({ s: terms, type: 1, limit: 10 })}`, { signal });
      if (data?.code && data.code !== 200) throw new Error(`NetEase code ${data.code}`);
      return neteaseHits(http, data);
    },
  };
}

export function ovhDoc(data: { lyrics?: string } | null): LyricsDoc | null {
  const text = (data?.lyrics ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*Paroles de la chanson [^\n]*\n/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text ? { synced: null, plain: text, instrumental: false } : null;
}

export function lyricsovh(http: Http): LyricsProvider {
  return {
    id: 'lyricsovh',
    async search(wanted, signal) {
      if (!known(wanted.artist)) return [];
      const doc = ovhDoc(await http.json<{ lyrics?: string }>(
        `https://api.lyrics.ovh/v1/${enc(wanted.artist)}/${enc(wanted.title)}`,
        { signal, timeout: 12000 },
      ));
      if (!doc) return [];
      return [{
        provider: 'lyricsovh', title: wanted.title, artist: wanted.artist, album: '',
        duration: null, synced: false, words: false, load: async () => doc,
      }];
    },
  };
}

export const createLyricsProviders = (http: Http): Record<LyricsProviderId, LyricsProvider> => ({
  lrclib: lrclib(http),
  netease: netease(http),
  lyricsovh: lyricsovh(http),
});
