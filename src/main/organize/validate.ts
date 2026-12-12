import type {
  AlbumRef, Collection, HiddenTrack, HistoryTrack, LikedAlbum, PlayRecord, TrackEdit,
} from '../../shared/organize';
import {
  DEFAULT_SETTINGS,
  type EqPreset, type Playlist, type RuleField, type RuleOp, type Settings, type SmartPlaylist,
  type SmartRule, type SortKey, type TrackStats,
} from '../../shared/types';
import { splitGenres } from '../metadata';

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const count = (v: unknown) => (isNumber(v) && v > 0 ? Math.floor(v) : 0);
const time = (v: unknown) => (isNumber(v) && v > 0 ? v : 0);
const stringList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function cleanText(v: unknown, max = 500): string | null {
  return typeof v === 'string' ? v.replace(/\0/g, '').trim().slice(0, max) : null;
}

export function cleanId(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= 100 && v !== '__proto__' ? v : null;
}

export function cleanEdit(value: unknown): TrackEdit | null {
  if (!isRecord(value)) return null;
  const out: TrackEdit = {};
  for (const field of ['title', 'artist', 'album'] as const) {
    const text = cleanText(value[field]);
    if (text) out[field] = text;
  }
  for (const field of ['albumArtist', 'composer'] as const) {
    const text = cleanText(value[field]);
    if (text !== null) out[field] = text;
  }
  const genre = cleanText(value.genre);
  if (genre !== null) out.genre = [...new Set(splitGenres(genre))].join('; ');
  for (const field of ['year', 'trackNo', 'discNo'] as const) {
    const n = value[field];
    if (n === null || n === 0) out[field] = null;
    else if (isNumber(n) && Number.isInteger(n) && n > 0 && n <= 9999) out[field] = n;
  }
  return out;
}

export function cleanAlbumRef(v: unknown): AlbumRef | null {
  if (!isRecord(v)) return null;
  const key = cleanId(v.key);
  return key ? { key, title: cleanText(v.title) ?? '', artist: cleanText(v.artist) ?? '' } : null;
}

const uniqueByKey = <T extends AlbumRef>(list: (T | null)[]): T[] =>
  [...new Map(list.filter((a) => a !== null).map((a) => [a.key, a])).values()];

export function cleanCollection(v: unknown): Collection | null {
  if (!isRecord(v)) return null;
  const id = cleanId(v.id);
  const name = cleanText(v.name, 120);
  if (!id || name === null || !Array.isArray(v.albums)) return null;
  return {
    id,
    name: name || 'Collection',
    albums: uniqueByKey(v.albums.map(cleanAlbumRef)),
    createdAt: time(v.createdAt),
    updatedAt: time(v.updatedAt),
  };
}

export function cleanLiked(v: unknown): LikedAlbum | null {
  const ref = cleanAlbumRef(v);
  return ref ? { ...ref, likedAt: time((v as { likedAt?: unknown }).likedAt) } : null;
}

export const cleanLikedList = (list: unknown[]): LikedAlbum[] => uniqueByKey(list.map(cleanLiked));

export function cleanHidden(id: string, v: unknown): HiddenTrack | null {
  if (!cleanId(id) || !isRecord(v)) return null;
  return {
    id,
    hiddenAt: time(v.hiddenAt),
    title: cleanText(v.title) ?? '',
    artist: cleanText(v.artist) ?? '',
    path: cleanText(v.path, 4000) ?? '',
  };
}

export function cleanPlay(v: unknown): PlayRecord | null {
  if (!isRecord(v)) return null;
  const id = cleanId(v.id);
  if (!id || !isNumber(v.at) || v.at <= 0 || !isNumber(v.seconds) || v.seconds <= 0) return null;
  return { id, at: Math.round(v.at), seconds: Math.min(Math.round(v.seconds), 86_400) };
}

export function cleanHistoryTrack(v: unknown): HistoryTrack | null {
  if (!isRecord(v)) return null;
  const title = cleanText(v.title);
  if (title === null) return null;
  return {
    title,
    artist: cleanText(v.artist) ?? '',
    albumArtist: cleanText(v.albumArtist) ?? '',
    album: cleanText(v.album) ?? '',
    albumKey: cleanText(v.albumKey, 100) ?? '',
    artId: typeof v.artId === 'string' && /^[a-f0-9]{40}\.(jpg|png|webp|gif|bmp)$/.test(v.artId) ? v.artId : null,
    duration: time(v.duration),
  };
}

export function cleanStats(v: unknown): TrackStats | null {
  if (!isRecord(v)) return null;
  return {
    playCount: count(v.playCount),
    skipCount: count(v.skipCount),
    lastPlayedAt: time(v.lastPlayedAt) || null,
    favorite: v.favorite === true,
    favoritedAt: time(v.favoritedAt) || null,
    rating: Math.min(5, count(v.rating)),
  };
}

export function cleanPlaylist(v: unknown): Playlist | null {
  if (!isRecord(v)) return null;
  const id = cleanId(v.id);
  const name = cleanText(v.name, 200);
  if (!id || name === null || !Array.isArray(v.trackIds)) return null;
  return {
    id, name: name || 'Playlist', trackIds: stringList(v.trackIds),
    createdAt: time(v.createdAt), updatedAt: time(v.updatedAt),
  };
}

const RULE_FIELDS: RuleField[] = [
  'title', 'artist', 'album', 'genre', 'composer', 'year', 'playCount', 'rating', 'duration', 'favorite',
  'lossless', 'format', 'addedAt', 'lastPlayedAt', 'path',
];
const RULE_OPS: RuleOp[] = ['contains', 'notContains', 'is', 'isNot', 'gt', 'lt', 'inLast', 'notInLast'];
const SORT_KEYS: SortKey[] = [
  'title', 'artist', 'album', 'year', 'duration', 'addedAt', 'lastPlayedAt', 'playCount', 'rating', 'random',
];

function cleanRule(v: unknown): SmartRule | null {
  if (!isRecord(v) || !RULE_FIELDS.includes(v.field as RuleField) || !RULE_OPS.includes(v.op as RuleOp)) return null;
  return { field: v.field as RuleField, op: v.op as RuleOp, value: cleanText(v.value) ?? '' };
}

export function cleanSmart(v: unknown): SmartPlaylist | null {
  if (!isRecord(v)) return null;
  const id = cleanId(v.id);
  const name = cleanText(v.name, 200);
  if (!id || name === null || !Array.isArray(v.rules)) return null;
  return {
    id,
    name: name || 'Smart playlist',
    match: v.match === 'any' ? 'any' : 'all',
    rules: v.rules.map(cleanRule).filter((r) => r !== null),
    sort: SORT_KEYS.includes(v.sort as SortKey) ? (v.sort as SortKey) : 'title',
    sortDir: v.sortDir === 'desc' ? 'desc' : 'asc',
    limit: count(v.limit) || null,
    createdAt: time(v.createdAt),
  };
}

function matching(value: unknown, fallback: unknown): unknown {
  if (fallback === null || fallback === undefined) return value;
  if (Array.isArray(fallback)) return Array.isArray(value) ? value : fallback;
  if (isRecord(fallback)) {
    if (!isRecord(value)) return fallback;
    const out: Record<string, unknown> = { ...value };
    for (const [key, inner] of Object.entries(fallback)) out[key] = matching(value[key], inner);
    return out;
  }
  if (typeof value !== typeof fallback) return fallback;
  return typeof value === 'number' && !Number.isFinite(value) ? fallback : value;
}

const ENUMS: Partial<Record<keyof Settings, readonly string[]>> = {
  theme: ['dark', 'light', 'system'],
  replayGain: ['off', 'track', 'album', 'auto'],
  visualizer: ['vinyl', 'dust', 'bars', 'wave', 'ring', 'vu', 'spectrogram'],
  toast: ['off', 'change', 'always'],
};

function cleanPreset(v: unknown): EqPreset | null {
  if (!isRecord(v) || typeof v.name !== 'string' || !isNumber(v.preamp) || !Array.isArray(v.gains)) return null;
  return v.gains.length === 10 && v.gains.every(isNumber) ? { name: v.name, preamp: v.preamp, gains: v.gains as number[] } : null;
}

export function cleanSettings(v: unknown): Settings | null {
  if (!isRecord(v)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const allowed = ENUMS[key as keyof Settings];
    const value = matching(v[key], fallback);
    out[key] = allowed && !allowed.includes(value as string) ? fallback : value;
  }
  const settings = out as unknown as Settings;
  if (settings.eqGains.length !== 10 || !settings.eqGains.every(isNumber)) settings.eqGains = DEFAULT_SETTINGS.eqGains;
  settings.eqCustomPresets = settings.eqCustomPresets.map(cleanPreset).filter((p) => p !== null);
  return settings;
}
