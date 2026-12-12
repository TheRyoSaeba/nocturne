export type LyricsProviderId = 'lrclib' | 'netease' | 'lyricsovh';
export type ArtProviderId = 'itunes' | 'deezer' | 'musicbrainz';

export interface Toggle<T extends string> {
  id: T;
  enabled: boolean;
}

export interface OnlineSettings {
  version: 1;
  autoLyrics: boolean;
  lyricsProviders: Toggle<LyricsProviderId>[];
  artProviders: Toggle<ArtProviderId>[];
  autoArtwork: boolean;
}

export const DEFAULT_ONLINE: OnlineSettings = {
  version: 1,
  autoLyrics: true,
  lyricsProviders: [
    { id: 'lrclib', enabled: true },
    { id: 'netease', enabled: true },
    { id: 'lyricsovh', enabled: true },
  ],
  artProviders: [
    { id: 'itunes', enabled: true },
    { id: 'deezer', enabled: true },
    { id: 'musicbrainz', enabled: true },
  ],
  autoArtwork: false,
};

export const LYRICS_PROVIDERS: Record<LyricsProviderId, { label: string; note: string }> = {
  lrclib: { label: 'LRCLIB', note: 'Timed lines, sometimes timed words' },
  netease: { label: 'NetEase', note: 'Timed lines and words' },
  lyricsovh: { label: 'lyrics.ovh', note: 'Plain text only' },
};

export const ART_PROVIDERS: Record<ArtProviderId, { label: string; note: string }> = {
  itunes: { label: 'iTunes', note: 'Album covers' },
  deezer: { label: 'Deezer', note: 'Album covers and artist photos' },
  musicbrainz: { label: 'MusicBrainz', note: 'Album covers from the Cover Art Archive' },
};

function toggles<T extends string>(saved: unknown, fallback: Toggle<T>[]): Toggle<T>[] {
  const known = new Set<string>(fallback.map((t) => t.id));
  const out: Toggle<T>[] = [];
  for (const item of Array.isArray(saved) ? (saved as Toggle<T>[]) : []) {
    if (item && known.delete(item.id)) out.push({ id: item.id, enabled: Boolean(item.enabled) });
  }
  return [...out, ...fallback.filter((t) => known.has(t.id))];
}

export function onlineSettings(saved: Partial<OnlineSettings> | null | undefined): OnlineSettings {
  return {
    version: 1,
    autoLyrics: saved?.autoLyrics ?? DEFAULT_ONLINE.autoLyrics,
    lyricsProviders: toggles(saved?.lyricsProviders, DEFAULT_ONLINE.lyricsProviders),
    artProviders: toggles(saved?.artProviders, DEFAULT_ONLINE.artProviders),
    autoArtwork: saved?.autoArtwork ?? DEFAULT_ONLINE.autoArtwork,
  };
}

export interface LyricWord {
  time: number;
  end: number | null;
  text: string;
}

export interface LyricLine {
  time: number;
  end: number | null;
  text: string;
  words: LyricWord[] | null;
}

export interface LyricsDoc {
  synced: LyricLine[] | null;
  plain: string | null;
  instrumental: boolean;
}

export type LyricsSource = 'file' | 'embedded' | 'edited' | LyricsProviderId;

export type LyricsState = 'found' | 'none' | 'off' | 'unreachable';

export interface SongLyrics extends LyricsDoc {
  trackId: string;
  state: LyricsState;
  source: LyricsSource | null;
  pinned: boolean;
  offset: number;
}

export interface LyricsSearchQuery {
  title?: string;
  artist?: string;
}

export interface LyricsCandidate {
  id: string;
  provider: LyricsProviderId;
  title: string;
  artist: string;
  album: string;
  duration: number | null;
  synced: boolean | null;
  words: boolean;
  score: number;
}

export interface LyricsSearch {
  candidates: LyricsCandidate[];
  failed: LyricsProviderId[];
}

export type ArtTarget = { type: 'album'; key: string } | { type: 'artist'; name: string };

export interface ArtCandidate {
  id: string;
  provider: ArtProviderId;
  title: string;
  artist: string;
  score: number;
}

export interface ArtSearch {
  candidates: ArtCandidate[];
  failed: ArtProviderId[];
}

export interface ArtOverrides {
  albums: Record<string, string>;
  artists: Record<string, string>;
}

export type ArtResult =
  | { ok: true; artId: string }
  | { ok: false; error?: string };

export interface SaveResult {
  status: 'saved' | 'exists' | 'shared' | 'scattered' | 'nothing' | 'failed';
  file?: string;
}

export interface ArtProgress {
  running: boolean;
  total: number;
  done: number;
  found: number;
  current: string;
  offline?: boolean;
}

export const IDLE_ART_PROGRESS: ArtProgress = { running: false, total: 0, done: 0, found: 0, current: '' };

export interface OnlineApi {
  lyrics(trackId: string, options?: { fetch?: boolean }): Promise<SongLyrics>;
  searchLyrics(trackId: string, query?: LyricsSearchQuery): Promise<LyricsSearch>;
  previewLyrics(candidateId: string): Promise<LyricsDoc | null>;
  chooseLyrics(trackId: string, candidateId: string): Promise<SongLyrics>;
  editLyrics(trackId: string, text: string): Promise<SongLyrics>;
  setLyricsOffset(trackId: string, seconds: number): void;
  resetLyrics(trackId: string): Promise<SongLyrics>;
  saveLrc(trackId: string, confirmed?: boolean): Promise<SaveResult>;
  undoLyrics(trackId: string): Promise<SongLyrics>;
  undoSaveLrc(trackId: string): Promise<SongLyrics>;

  searchArt(target: ArtTarget, query?: string): Promise<ArtSearch>;
  artPreview(candidateId: string): Promise<string | null>;
  useArt(target: ArtTarget, candidateId: string): Promise<ArtResult>;
  useArtFile(target: ArtTarget): Promise<ArtResult>;
  clearArt(target: ArtTarget): Promise<void>;
  undoArt(target: ArtTarget): Promise<void>;
  undoArtFetch(): Promise<void>;
  undoSaveCover(albumKey: string): Promise<boolean>;
  artOverrides(): Promise<ArtOverrides>;
  saveCover(albumKey: string, confirmed?: boolean): Promise<SaveResult>;
  fetchMissingArt(auto?: boolean): void;
  cancelArtFetch(): void;
  artProgress(): Promise<ArtProgress>;
  onArtOverrides(callback: (overrides: ArtOverrides) => void): () => void;
  onArtProgress(callback: (progress: ArtProgress) => void): () => void;
}

const LINE_STAMP = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
const WORD_STAMP = /[<[](\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?[>\]]/g;

const seconds = (m: string, s: string, f: string | undefined) => Number(m) * 60 + Number(s) + (f ? Number(`0.${f}`) : 0);

export function parseLrc(source: string): LyricLine[] | null {
  const offsetTag = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(source);
  const shift = offsetTag ? Number(offsetTag[1]) / 1000 : 0;
  const lines: LyricLine[] = [];

  for (const raw of source.split(/\r?\n/)) {
    let rest = raw;
    const stamps: number[] = [];
    for (let m = LINE_STAMP.exec(rest); m; m = LINE_STAMP.exec(rest)) {
      stamps.push(seconds(m[1], m[2], m[3]));
      rest = rest.slice(m[0].length);
    }
    if (!stamps.length) continue;

    const marks = [...rest.matchAll(WORD_STAMP)];
    let words: LyricWord[] | null = null;
    let end: number | null = null;
    if (marks.length) {
      words = [];
      const lead = rest.slice(0, marks[0].index).trimStart();
      if (lead.trim()) words.push({ time: stamps[0], end: null, text: lead });
      marks.forEach((mark, i) => {
        const time = seconds(mark[1], mark[2], mark[3]);
        const text = rest.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? rest.length);
        const previous = words![words!.length - 1];
        if (previous && previous.end === null) previous.end = time;
        if (text.trim()) words!.push({ time, end: null, text: words!.length ? text : text.trimStart() });
        else end = time;
      });
      if (!words.length) words = null;
    }
    const text = (words ? words.map((w) => w.text).join('') : rest.replace(WORD_STAMP, '')).replace(/\s+/g, ' ').trim();

    for (const stamp of stamps) {
      const move = stamp - stamps[0] - shift;
      const at = (t: number) => Math.max(0, t + move);
      lines.push({
        time: Math.max(0, stamp - shift),
        end: end === null ? null : at(end),
        text,
        words: words?.map((w) => ({ time: at(w.time), end: w.end === null ? null : at(w.end), text: w.text })) ?? null,
      });
    }
  }
  return lines.length ? lines.sort((a, b) => a.time - b.time) : null;
}

export function lrcTime(time: number): string {
  const total = Math.max(0, Math.round(time * 100));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 6000))}:${pad(Math.floor(total / 100) % 60)}.${pad(total % 100)}`;
}

export function serializeLrc(lines: LyricLine[], offset = 0): string {
  const at = (t: number) => lrcTime(t + offset);
  return lines.map((line) => {
    if (!line.words?.length) return `[${at(line.time)}]${line.text}`;
    const words = line.words.map((w) => `<${at(w.time)}>${w.text}`).join('');
    const end = line.words[line.words.length - 1].end ?? line.end;
    return `[${at(line.time)}]${words}${end === null ? '' : `<${at(end)}>`}`;
  }).join('\n');
}

export function parseLyricsText(text: string): LyricsDoc {
  const synced = parseLrc(text);
  if (synced?.some((l) => l.text)) return { synced, plain: null, instrumental: false };
  const plain = text
    .replace(/^\s*\[(ar|ti|al|by|au|length|offset|re|ve|tool):[^\]]*\]\s*$/gim, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  return { synced: null, plain: plain || null, instrumental: false };
}

export const hasLyrics = (doc: LyricsDoc | null | undefined): boolean =>
  Boolean(doc && (doc.instrumental || doc.plain || doc.synced?.some((l) => l.text)));

export function lineAt(lines: { time: number }[], time: number): number {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time <= time) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

export interface SungWord {
  text: string;
  start: number;
  end: number;
}

export interface SungLine {
  index: number;
  start: number;
  end: number;
  text: string;
  words: SungWord[];
  exact: boolean;
}

const CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;

function splitWords(text: string): string[] {
  return (text.match(/\S+\s*/g) ?? []).flatMap((word) => (CJK.test(word) ? word.match(/.\s*/gu)! : [word]));
}

function sungSeconds(words: string[]): number {
  const letters = words.join('').replace(/\s/g, '').length;
  return Math.max(1.4, letters * (CJK.test(words.join('')) ? 0.34 : 0.085) + words.length * 0.17 + 0.5);
}

export function sungLines(lines: LyricLine[]): SungLine[] {
  const out: SungLine[] = [];
  lines.forEach((line, index) => {
    if (!line.text) return;
    const next = lines[index + 1]?.time ?? Infinity;

    if (line.words?.length) {
      const words = line.words.map((w, i) => {
        const following = line.words![i + 1]?.time;
        const end = w.end ?? following ?? line.end ?? Math.min(next, w.time + sungSeconds([w.text]));
        return { text: w.text, start: w.time, end: Math.max(w.time + 0.05, end) };
      });
      out.push({ index, start: words[0].start, end: words[words.length - 1].end, text: line.text, words, exact: true });
      return;
    }

    const parts = splitWords(line.text);
    const estimate = sungSeconds(parts);
    const gap = next - line.time;
    const length = line.end !== null && line.end > line.time ? line.end - line.time
      : gap <= estimate * 1.35 ? Math.max(0.3, gap - 0.05) : estimate;
    const weights = parts.map((p) => p.trim().length + 1 + (/[,.;:!?…]\s*$/.test(p) ? 1 : 0));
    const total = weights.reduce((a, b) => a + b, 0);
    let at = line.time;
    const words = parts.map((text, i) => {
      const start = at;
      at += (length * weights[i]) / total;
      return { text, start, end: at };
    });
    out.push({ index, start: line.time, end: line.time + length, text: line.text, words, exact: false });
  });
  return out;
}

export interface KaraokeFrame {
  focus: number;
  waiting: boolean;
  until: number;
  gap: number;
}

export const BREAK_SECONDS = 5;

export function karaokeFrame(lines: SungLine[], time: number): KaraokeFrame {
  if (!lines.length) return { focus: -1, waiting: false, until: 0, gap: 0 };
  const at = lineAt(lines.map((l) => ({ time: l.start })), time);
  if (at < 0) return { focus: 0, waiting: true, until: lines[0].start - time, gap: lines[0].start };
  const line = lines[at];
  const next = lines[at + 1];
  if (next && time > line.end + 0.8 && next.start - line.end >= BREAK_SECONDS) {
    return { focus: at + 1, waiting: true, until: next.start - time, gap: next.start - line.end };
  }
  return { focus: at, waiting: false, until: 0, gap: 0 };
}
