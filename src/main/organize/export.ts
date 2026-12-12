import { constants, createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Track } from '../../shared/types';

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\s*\..*)?$/i;

export function safeName(name: string, fallback: string, max = 80): string {
  let out = name
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  out = Array.from(out).slice(0, max).join('');
  out = out.replace(/[. ]+$/, '').replace(/^\.+/, '_');
  if (RESERVED.test(out)) out = `_${out}`;
  return out || fallback;
}

export interface ExportItem {
  id: string;
  source: string;
  folders: [string, string];
  name: string;
  ext: string;
  size: number;
  artId: string | null;
  title: string;
  artist: string;
  duration: number;
}

export function planExport(
  ids: string[],
  library: { get(id: string): Track | undefined; allTracks(): Track[] },
): ExportItem[] {
  const artists = new Map<string, Set<string>>();
  const discs = new Map<string, number>();
  for (const t of library.allTracks()) {
    let set = artists.get(t.albumKey);
    if (!set) artists.set(t.albumKey, set = new Set());
    set.add(t.albumArtist);
    discs.set(t.albumKey, Math.max(discs.get(t.albumKey) ?? 1, t.discNo ?? 1));
  }

  return [...new Set(ids)].flatMap((id) => {
    const t = library.get(id);
    if (!t) return [];
    const artist = (artists.get(t.albumKey)?.size ?? 1) > 1 ? 'Various Artists' : t.albumArtist;
    const disc = (discs.get(t.albumKey) ?? 1) > 1 ? `${t.discNo ?? 1}-` : '';
    const number = t.trackNo ? `${disc}${String(t.trackNo).padStart(2, '0')} ` : '';
    return [{
      id,
      source: t.path,
      folders: [safeName(artist, 'Unknown Artist'), safeName(t.album, 'Unknown Album')] as [string, string],
      name: safeName(`${number}${t.title}`, 'Track', 110),
      ext: path.extname(t.path),
      size: t.size,
      artId: t.artId,
      title: t.title,
      artist: t.artist,
      duration: t.duration,
    }];
  });
}

async function sameContent(a: string, b: string): Promise<boolean> {
  const [first, second] = await Promise.all([fs.open(a, 'r'), fs.open(b, 'r')]);
  try {
    if ((await first.stat()).size !== (await second.stat()).size) return false;
    const x = Buffer.alloc(1 << 18);
    const y = Buffer.alloc(1 << 18);
    for (let at = 0; ; at += x.length) {
      const [left, right] = await Promise.all([first.read(x, 0, x.length, at), second.read(y, 0, y.length, at)]);
      if (left.bytesRead !== right.bytesRead || !x.subarray(0, left.bytesRead).equals(y.subarray(0, right.bytesRead))) return false;
      if (left.bytesRead < x.length) return true;
    }
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
}

async function copyNew(source: string, file: string, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
  const stat = await fs.stat(source);
  const handle = await fs.open(file, 'wx');
  try {
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        onBytes(chunk.length);
        done(null, chunk);
      },
    });
    await pipeline(createReadStream(source, { highWaterMark: 1 << 18 }), meter, handle.createWriteStream(), { signal });
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.rm(file, { force: true });
    throw error;
  }
  await fs.utimes(file, stat.atime, stat.mtime).catch(() => {});
}

async function copyUnique(
  source: string, folder: string, name: string, ext: string, signal: AbortSignal, onBytes: (n: number) => void,
): Promise<{ file: string; skipped: boolean }> {
  for (let n = 1; n < 1000; n++) {
    const file = path.join(folder, `${name}${n > 1 ? ` (${n})` : ''}${ext}`);
    const there = await fs.stat(file).catch(() => null);
    if (there) {
      if (there.isFile() && await sameContent(source, file)) return { file, skipped: true };
      continue;
    }
    try {
      await copyNew(source, file, signal, onBytes);
      return { file, skipped: false };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Too many files with this name');
}

async function copyExtras(item: ExportItem, file: string, artDir: string): Promise<void> {
  const stem = (p: string) => p.slice(0, p.length - path.extname(p).length);
  await fs.copyFile(`${stem(item.source)}.lrc`, `${stem(file)}.lrc`, constants.COPYFILE_EXCL).catch(() => {});
  if (item.artId) {
    const cover = path.join(path.dirname(file), `cover${path.extname(item.artId)}`);
    await fs.copyFile(path.join(artDir, item.artId), cover, constants.COPYFILE_EXCL).catch(() => {});
  }
}

async function writePlaylist(destination: string, name: string, lines: string[]): Promise<string | null> {
  const text = `${['#EXTM3U', ...lines].join('\r\n')}\r\n`;
  const base = safeName(name, 'Playlist');
  for (let n = 1; n < 1000; n++) {
    const file = path.join(destination, `${base}${n > 1 ? ` (${n})` : ''}.m3u8`);
    try {
      await fs.writeFile(file, text, { encoding: 'utf8', flag: 'wx' });
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (await fs.readFile(file, 'utf8').then((old) => old === text, () => false)) return file;
    }
  }
  return null;
}

export interface ExportCounts {
  done: number;
  total: number;
  bytes: number;
  totalBytes: number;
  copied: number;
  skipped: number;
  failed: number;
  current: string;
}

export interface ExportResult extends ExportCounts {
  cancelled: boolean;
  playlist: string | null;
  error?: string;
}

export async function runExport(options: {
  items: ExportItem[];
  destination: string;
  playlistName: string;
  artDir: string;
  signal: AbortSignal;
  onProgress?: (counts: ExportCounts) => void;
}): Promise<ExportResult> {
  const { items, destination, signal } = options;
  const counts: ExportCounts = {
    done: 0, total: items.length, bytes: 0, totalBytes: items.reduce((sum, i) => sum + i.size, 0),
    copied: 0, skipped: 0, failed: 0, current: '',
  };
  const report = () => options.onProgress?.({ ...counts });
  const lines: string[] = [];
  let firstError: string | undefined;

  for (const item of items) {
    if (signal.aborted) break;
    counts.current = item.title;
    report();
    const before = counts.bytes;
    try {
      const folder = path.join(destination, ...item.folders);
      await fs.mkdir(folder, { recursive: true });
      const { file, skipped } = await copyUnique(item.source, folder, item.name, item.ext, signal, (n) => {
        counts.bytes += n;
        report();
      });
      if (skipped) counts.skipped++;
      else counts.copied++;
      await copyExtras(item, file, options.artDir);
      const relative = path.relative(destination, file).split(path.sep).join('/');
      lines.push(`#EXTINF:${Math.round(item.duration)},${item.artist} - ${item.title}`, relative);
    } catch (error) {
      if (signal.aborted) {
        counts.bytes = before;
        break;
      }
      counts.failed++;
      firstError ??= (error as NodeJS.ErrnoException).code === 'ENOSPC'
        ? 'The disk is full. Free some space, then try again'
        : `Couldn’t copy “${item.title}”. Check the drive, then try again`;
    }
    counts.bytes = before + item.size;
    counts.done++;
    report();
  }

  const cancelled = signal.aborted;
  let playlist: string | null = null;
  if (!cancelled && lines.length) {
    playlist = await writePlaylist(destination, options.playlistName, lines).catch(() => {
      firstError ??= 'Couldn’t write the playlist file';
      return null;
    });
  }
  counts.current = '';
  return { ...counts, cancelled, playlist, error: firstError };
}
