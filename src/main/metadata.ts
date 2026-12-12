import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFile, type IAudioMetadata, type IPicture } from 'music-metadata';
import type { Playable, Track } from '../shared/types';

export const AUDIO_EXTENSIONS = new Set([
  'mp3', 'flac', 'm4a', 'm4b', 'mp4', 'aac', 'wav', 'ogg', 'oga', 'opus', 'weba', 'webm',
  'aif', 'aiff', 'wma', 'ape', 'wv', 'dsf', 'dff', 'mka',
]);

const NEEDS_TRANSCODE = new Set(['aif', 'aiff', 'wma', 'ape', 'wv', 'dsf', 'dff', 'mka']);

export function isAudioFile(file: string): boolean {
  return AUDIO_EXTENSIONS.has(path.extname(file).slice(1).toLowerCase());
}

export function hash(input: string | Uint8Array): string {
  return createHash('sha1').update(input).digest('hex');
}

export function trackId(file: string): string {
  return hash(path.resolve(file).toLowerCase()).slice(0, 20);
}

export type ParsedTrack = Omit<Track, 'addedAt' | 'missing' | 'loose'>;

function playability(ext: string, codec: string): Playable {
  if (NEEDS_TRANSCODE.has(ext)) return 'transcode';
  if (/alac/i.test(codec)) return 'transcode';
  if (/wma|ac-?3|dts/i.test(codec)) return 'transcode';
  return 'native';
}

function clean(value: string | undefined | null): string {
  return (value ?? '').replace(/\0/g, '').trim();
}

function num(value: number | undefined | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function fromFilename(file: string): { title: string; artist: string; trackNo: number | null } {
  let name = path.basename(file, path.extname(file)).replace(/_/g, ' ').trim();
  let trackNo: number | null = null;
  const lead = /^(\d{1,3})\s*[-.)]\s*|^(\d{2})\s+/.exec(name);
  if (lead) {
    trackNo = Number(lead[1] ?? lead[2]);
    name = name.slice(lead[0].length).trim() || name;
  }
  const split = name.split(/\s+[-–—]\s+/);
  if (split.length >= 2) return { artist: split[0].trim(), title: split.slice(1).join(' – ').trim(), trackNo };
  return { title: name, artist: '', trackNo };
}

function albumDirectory(file: string): string {
  const dir = path.dirname(file);
  return /^(cd|dis[ck])[\s._-]*\d+$/i.test(path.basename(dir)) ? path.dirname(dir) : dir;
}

export function albumKeyFor(taggedAlbumArtist: string, album: string, file: string): string {
  const source = taggedAlbumArtist
    ? `a\0${taggedAlbumArtist.toLowerCase()}\0${album.toLowerCase()}`
    : `d\0${albumDirectory(file).toLowerCase()}\0${album.toLowerCase()}`;
  return hash(source).slice(0, 16);
}

export function hasTaggedAlbumArtist(track: Pick<Track, 'albumKey' | 'albumArtist' | 'album' | 'path'>): boolean {
  return track.albumKey === albumKeyFor(track.albumArtist, track.album, track.path);
}

export function splitGenres(value: string): string[] {
  return value.split(/\s*[;/]\s*/).map((g) => g.trim()).filter(Boolean);
}

export async function parseTrack(
  file: string,
  stat: { size: number; mtimeMs: number },
): Promise<{ track: ParsedTrack; picture: IPicture | null }> {
  let meta: IAudioMetadata | null = null;
  try {
    meta = await parseFile(file, { duration: false });
    if (!meta.format.duration) meta = await parseFile(file, { duration: true });
  } catch {
  }
  const common = meta?.common;
  const format = meta?.format;
  const guess = fromFilename(file);
  const ext = path.extname(file).slice(1).toLowerCase();
  const codec = clean(format?.codec) || ext.toUpperCase();

  const title = clean(common?.title) || guess.title;
  const artist = clean(common?.artist) || clean(common?.artists?.join(', ')) || guess.artist || 'Unknown Artist';
  const taggedAlbumArtist = clean(common?.albumArtist) || (common?.compilation ? 'Various Artists' : '');
  const album = clean(common?.album) || 'Unknown Album';

  const genres = (common?.genres ?? []).flatMap((g) => splitGenres(clean(g)));

  const track: ParsedTrack = {
    id: trackId(file),
    path: file,
    title,
    artist,
    albumArtist: taggedAlbumArtist || artist,
    album,
    albumKey: albumKeyFor(taggedAlbumArtist, album, file),
    genres: [...new Set(genres)],
    composer: clean(common?.composers?.join(', ')) || null,
    year: num(common?.year),
    trackNo: num(common?.trackNumber) ?? guess.trackNo,
    discNo: num(common?.discNumber),
    duration: num(format?.duration) ?? 0,
    bitrate: num(format?.bitrate),
    sampleRate: num(format?.sampleRate),
    bitDepth: num(format?.bitsPerSample),
    channels: num(format?.numberOfChannels),
    codec,
    lossless: Boolean(format?.lossless),
    ext,
    size: stat.size,
    mtime: Math.round(stat.mtimeMs),
    artId: null,
    rgTrackGain: num(common?.replayGainTrackGain?.dB),
    rgTrackPeak: num(common?.replayGainTrackPeak?.ratio),
    rgAlbumGain: num(common?.replayGainAlbumGain?.dB),
    rgAlbumPeak: num(common?.replayGainAlbumPeak?.ratio),
    playable: playability(ext, codec),
  };

  const pictures = common?.picture ?? [];
  const front = pictures.find((p) => /front/i.test(p.type ?? '')) ?? pictures[0] ?? null;
  return { track, picture: front };
}

const ART_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

async function storeArt(data: Uint8Array, ext: string, artDir: string): Promise<string | null> {
  if (!data.length || data.length > 20 * 1024 * 1024) return null;
  const id = `${hash(data)}.${ext}`;
  const target = path.join(artDir, id);
  try {
    await fs.access(target);
  } catch {
    const temp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(temp, data);
    await fs.rename(temp, target).catch(() => fs.rm(temp, { force: true }));
  }
  return id;
}

async function findFolderArt(dir: string, artDir: string): Promise<string | null> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return null;
  }
  const images = names.filter((n) => /\.(jpe?g|png|webp)$/i.test(n));
  if (!images.length) return null;
  const preferred = images.find((n) => /^(cover|folder|front|album|albumart)\b/i.test(n))
    ?? images.find((n) => /cover|front|folder/i.test(n))
    ?? (images.length === 1 ? images[0] : undefined);
  if (!preferred) return null;
  try {
    const data = await fs.readFile(path.join(dir, preferred));
    const ext = path.extname(preferred).slice(1).toLowerCase().replace('jpeg', 'jpg');
    return await storeArt(data, ext, artDir);
  } catch {
    return null;
  }
}

export function createArtResolver(artDir: string) {
  const byFolder = new Map<string, Promise<string | null>>();
  return async function resolveArt(file: string, picture: IPicture | null): Promise<string | null> {
    if (picture) {
      const ext = ART_EXT[picture.format?.toLowerCase()] ?? 'jpg';
      const id = await storeArt(picture.data, ext, artDir).catch(() => null);
      if (id) return id;
    }
    const dir = path.dirname(file);
    let pending = byFolder.get(dir);
    if (!pending) {
      pending = findFolderArt(dir, artDir).then((found) => found
        ?? (albumDirectory(file) !== dir ? findFolderArt(albumDirectory(file), artDir) : null));
      byFolder.set(dir, pending);
    }
    return pending;
  };
}
