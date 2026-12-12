import type { Track } from './types';

export const EDIT_FIELDS = [
  'title', 'artist', 'albumArtist', 'album', 'genre', 'composer', 'year', 'trackNo', 'discNo',
] as const;
export type EditField = (typeof EDIT_FIELDS)[number];

export interface Tags {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  genre: string;
  composer: string;
  year: number | null;
  trackNo: number | null;
  discNo: number | null;
}

export type TrackEdit = Partial<Tags>;

export interface EditInfo {
  id: string;
  file: Tags;
  edit: TrackEdit;
}

export interface EditChange {
  id: string;
  edit: TrackEdit;
}

export interface AlbumRef {
  key: string;
  title: string;
  artist: string;
}

export interface LikedAlbum extends AlbumRef {
  likedAt: number;
}

export interface Collection {
  id: string;
  name: string;
  albums: AlbumRef[];
  createdAt: number;
  updatedAt: number;
}

export interface HiddenTrack {
  id: string;
  hiddenAt: number;
  title: string;
  artist: string;
  path: string;
}

export interface OrganizeData {
  collections: Collection[];
  likedAlbums: LikedAlbum[];
  hidden: (HiddenTrack & { track: Track | null })[];
  editedIds: string[];
}

export interface PlayRecord {
  id: string;
  at: number;
  seconds: number;
}

export interface HistoryTrack {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  albumKey: string;
  artId: string | null;
  duration: number;
}

export interface HistoryData {
  plays: PlayRecord[];
  gone: Record<string, HistoryTrack>;
  canUndoClear?: boolean;
}

export interface ExportRequest {
  ids: string[];
  name: string;
}

export interface ExportStart {
  started: boolean;
  reason?: 'busy' | 'cancelled' | 'empty';
}

export interface ExportProgress {
  state: 'running' | 'done' | 'cancelled' | 'failed';
  done: number;
  total: number;
  bytes: number;
  totalBytes: number;
  copied: number;
  skipped: number;
  failed: number;
  current: string;
  folder: string;
  error?: string;
}

export interface BackupCounts {
  playlists: number;
  smartPlaylists: number;
  stats: number;
  edits: number;
  collections: number;
  likedAlbums: number;
  plays: number;
  hidden: number;
}

export interface BackupSummary {
  token: string;
  createdAt: number;
  appVersion: string;
  counts: BackupCounts;
  dropped: number;
}

export type OpenBackupResult = BackupSummary | { error: string } | null;

export type RestoreResult =
  | { counts: BackupCounts; missingFolders: string[]; safetyFile: string }
  | { error: string };

export type SaveBackupResult = { path: string } | { error: string } | null;

export interface OrganizeApi {
  getData(): Promise<OrganizeData>;
  onData(cb: (data: OrganizeData) => void): () => void;

  getEditInfo(ids: string[]): Promise<EditInfo[]>;
  setEdits(changes: EditChange[]): Promise<number>;

  saveCollections(collections: Collection[]): void;
  saveLikedAlbums(albums: LikedAlbum[]): void;

  hideTracks(ids: string[]): Promise<void>;
  restoreTracks(ids: string[]): Promise<void>;

  logPlay(id: string, startedAt: number, seconds: number): void;
  getHistory(): Promise<HistoryData>;
  clearHistory(): Promise<void>;
  undoClearHistory(): Promise<void>;

  exportTracks(request: ExportRequest): Promise<ExportStart>;
  cancelExport(): void;
  openExportFolder(): void;
  onExport(cb: (progress: ExportProgress) => void): () => void;

  saveBackup(): Promise<SaveBackupResult>;
  openBackup(): Promise<OpenBackupResult>;
  restoreBackup(token: string): Promise<RestoreResult>;
  undoRestore(): Promise<RestoreResult>;
}

export type Quality = 'hires' | 'lossless' | 'lossy';

export function qualityOf(t: Pick<Track, 'lossless' | 'sampleRate' | 'bitDepth'>): Quality {
  if (!t.lossless) return 'lossy';
  return (t.sampleRate ?? 0) > 48_000 || (t.bitDepth ?? 0) > 16 ? 'hires' : 'lossless';
}

export type QualityBreakdown = Record<Quality, { count: number; bytes: number }>;

export function qualityBreakdown(tracks: readonly Track[]): QualityBreakdown {
  const out: QualityBreakdown = {
    hires: { count: 0, bytes: 0 }, lossless: { count: 0, bytes: 0 }, lossy: { count: 0, bytes: 0 },
  };
  for (const t of tracks) {
    const slot = out[qualityOf(t)];
    slot.count++;
    slot.bytes += t.size;
  }
  return out;
}

const plain = (text: string) => {
  const folded = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return folded.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || folded.trim();
};

export function compareQuality(a: Track, b: Track): number {
  return Number(Boolean(a.missing)) - Number(Boolean(b.missing))
    || Number(b.lossless) - Number(a.lossless)
    || (b.bitDepth ?? 0) - (a.bitDepth ?? 0)
    || (b.sampleRate ?? 0) - (a.sampleRate ?? 0)
    || (b.bitrate ?? 0) - (a.bitrate ?? 0)
    || Number(b.artId !== null) - Number(a.artId !== null)
    || b.size - a.size
    || a.addedAt - b.addedAt;
}

export function findDuplicates(tracks: readonly Track[]): Track[][] {
  const parent = tracks.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a: number, b: number) => { parent[root(a)] = root(b); };

  const named = new Map<string, number[]>();
  const sized = new Map<string, number>();
  tracks.forEach((t, i) => {
    const key = `${plain(t.title)}\n${plain(t.artist)}`;
    const list = named.get(key);
    if (list) list.push(i);
    else named.set(key, [i]);
    if (t.size > 0 && t.duration > 0) {
      const same = `${t.size}:${t.duration.toFixed(2)}`;
      const first = sized.get(same);
      if (first === undefined) sized.set(same, i);
      else join(i, first);
    }
  });
  for (const list of named.values()) {
    list.sort((a, b) => tracks[a].duration - tracks[b].duration);
    let start = 0;
    for (let i = 1; i < list.length; i++) {
      if (tracks[list[i]].duration - tracks[list[start]].duration <= 2) join(list[i], list[start]);
      else start = i;
    }
  }

  const groups = new Map<number, Track[]>();
  tracks.forEach((t, i) => {
    const group = groups.get(root(i));
    if (group) group.push(t);
    else groups.set(root(i), [t]);
  });
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort(compareQuality))
    .sort((a, b) => a[0].title.localeCompare(b[0].title));
}

export type Gap = 'art' | 'artist' | 'album' | 'genre' | 'year' | 'trackNo';
export const GAPS: Gap[] = ['art', 'artist', 'album', 'genre', 'year', 'trackNo'];

export function gapsOf(t: Track): Gap[] {
  const out: Gap[] = [];
  if (!t.artId) out.push('art');
  if (t.artist === 'Unknown Artist') out.push('artist');
  if (t.album === 'Unknown Album') out.push('album');
  if (!t.genres.length) out.push('genre');
  if (t.year === null) out.push('year');
  if (t.trackNo === null) out.push('trackNo');
  return out;
}

export interface Ranked {
  key: string;
  name: string;
  sub: string;
  artId: string | null;
  seconds: number;
  plays: number;
}

export interface ListeningSummary {
  seconds: number;
  plays: number;
  songs: number;
  artists: Ranked[];
  albums: Ranked[];
  tracks: Ranked[];
  hours: number[];
}

export const countsAsPlay = (seconds: number, duration: number) =>
  seconds >= Math.min(30, (duration || 60) / 2);

export function periodStart(days: number | null, now = Date.now()): number {
  if (days === null) return 0;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d.getTime();
}

export function dayKey(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dailySeconds(plays: readonly PlayRecord[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of plays) {
    const key = dayKey(p.at);
    out.set(key, (out.get(key) ?? 0) + p.seconds);
  }
  return out;
}

export function streakDays(daily: Map<string, number>, now = Date.now()): number {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  if (!daily.has(dayKey(d.getTime()))) d.setDate(d.getDate() - 1);
  let count = 0;
  while (daily.has(dayKey(d.getTime()))) {
    count++;
    d.setDate(d.getDate() - 1);
  }
  return count;
}

export function summarizeListening(
  plays: readonly PlayRecord[],
  lookup: (id: string) => HistoryTrack | undefined,
  since = 0,
): ListeningSummary {
  const artists = new Map<string, Ranked>();
  const albums = new Map<string, Ranked>();
  const tracks = new Map<string, Ranked>();
  const hours = Array<number>(24).fill(0);
  let seconds = 0;
  let count = 0;

  const add = (map: Map<string, Ranked>, key: string, name: string, sub: string, artId: string | null, s: number, n: number) => {
    let row = map.get(key);
    if (!row) map.set(key, row = { key, name, sub, artId, seconds: 0, plays: 0 });
    row.artId ??= artId;
    row.seconds += s;
    row.plays += n;
  };

  for (const play of plays) {
    if (play.at < since) continue;
    seconds += play.seconds;
    hours[new Date(play.at).getHours()] += play.seconds;
    const t = lookup(play.id);
    const n = countsAsPlay(play.seconds, t?.duration ?? 0) ? 1 : 0;
    count += n;
    if (!t) continue;
    const artist = t.albumArtist === 'Various Artists' ? t.artist : t.albumArtist;
    add(artists, artist, artist, '', t.artId, play.seconds, n);
    add(albums, t.albumKey, t.album, t.albumArtist, t.artId, play.seconds, n);
    add(tracks, play.id, t.title, t.artist, t.artId, play.seconds, n);
  }

  const rank = (map: Map<string, Ranked>) =>
    [...map.values()].sort((a, b) => b.seconds - a.seconds || b.plays - a.plays || a.name.localeCompare(b.name));
  return {
    seconds, plays: count, songs: tracks.size,
    artists: rank(artists), albums: rank(albums), tracks: rank(tracks), hours,
  };
}
