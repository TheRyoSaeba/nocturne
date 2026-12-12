import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Track } from '../shared/types';

const CACHE_LIMIT = 1.5 * 1024 ** 3;

let ffmpeg: Promise<string | null> | null = null;

export function findFfmpeg(): Promise<string | null> {
  ffmpeg ??= new Promise((resolve) => {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    execFile(finder, ['ffmpeg'], { windowsHide: true }, (error, stdout) => {
      resolve(error ? null : stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? null);
    });
  });
  return ffmpeg;
}

const pending = new Map<string, Promise<string>>();

export function transcode(track: Track, cacheDir: string): Promise<string> {
  const target = path.join(cacheDir, `${track.id}-${track.mtime}.flac`);
  let job = pending.get(target);
  if (!job) {
    job = convert(track, target).finally(() => pending.delete(target));
    pending.set(target, job);
  }
  return job;
}

async function convert(track: Track, target: string): Promise<string> {
  if (await fs.stat(target).then(() => true, () => false)) return target;
  const binary = await findFfmpeg();
  if (!binary) throw new Error('FFmpeg is not installed');
  const temp = `${target}.part`;
  await new Promise<void>((resolve, reject) => {
    execFile(
      binary,
      ['-v', 'error', '-y', '-i', track.path, '-vn', '-map_metadata', '-1', '-c:a', 'flac', '-f', 'flac', temp],
      { windowsHide: true, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 },
      (error) => (error ? reject(error) : resolve()),
    );
  });
  await fs.rename(temp, target);
  return target;
}

export async function trimTranscodeCache(cacheDir: string): Promise<void> {
  const names = await fs.readdir(cacheDir).catch(() => [] as string[]);
  const files = await Promise.all(names.map(async (name) => {
    const file = path.join(cacheDir, name);
    const stat = await fs.stat(file).catch(() => null);
    return stat ? { file, size: stat.size, time: stat.mtimeMs, partial: name.endsWith('.part') } : null;
  }));
  let total = 0;
  const sorted = files.filter((f) => f !== null).sort((a, b) => b.time - a.time);
  for (const entry of sorted) {
    total += entry.size;
    if (entry.partial || total > CACHE_LIMIT) await fs.rm(entry.file, { force: true }).catch(() => {});
  }
}
