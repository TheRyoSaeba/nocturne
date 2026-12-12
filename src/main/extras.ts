import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import type { Lyrics, Track } from '../shared/types';

async function readText(file: string): Promise<string> {
  const data = await fs.readFile(file);
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2));
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

export function parseLrc(source: string): Lyrics['synced'] {
  const lines: { time: number; text: string }[] = [];
  const offsetTag = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(source);
  const offset = offsetTag ? Number(offsetTag[1]) / 1000 : 0;
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    for (const m of stamps) {
      const fraction = m[3] ? Number(`0.${m[3]}`) : 0;
      lines.push({ time: Math.max(0, Number(m[1]) * 60 + Number(m[2]) + fraction - offset), text });
    }
  }
  return lines.length ? lines.sort((a, b) => a.time - b.time) : null;
}

export async function readLyrics(track: Track): Promise<Lyrics> {
  const base = track.path.slice(0, -path.extname(track.path).length);
  for (const candidate of [`${base}.lrc`, `${base}.LRC`]) {
    try {
      const text = await readText(candidate);
      const synced = parseLrc(text);
      if (synced) return { synced, plain: null, source: 'lrc' };
      if (text.trim()) return { synced: null, plain: text.trim(), source: 'lrc' };
    } catch {
    }
  }
  try {
    const meta = await parseFile(track.path, { skipCovers: true });
    for (const tag of meta.common.lyrics ?? []) {
      const timed = (tag.syncText ?? []).filter((l) => typeof l.timestamp === 'number');
      if (timed.length > 1) {
        return {
          synced: timed.map((l) => ({ time: (l.timestamp as number) / 1000, text: l.text.trim() })),
          plain: null,
          source: 'embedded',
        };
      }
      if (tag.text?.trim()) {
        const synced = parseLrc(tag.text);
        return synced
          ? { synced, plain: null, source: 'embedded' }
          : { synced: null, plain: tag.text.trim(), source: 'embedded' };
      }
    }
  } catch {
  }
  return { synced: null, plain: null, source: null };
}

export async function readM3u(file: string): Promise<string[]> {
  const text = await readText(file);
  const dir = path.dirname(file);
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^https?:\/\//i.test(line)) continue;
    if (/^file:\/\//i.test(line)) {
      line = decodeURIComponent(line.replace(/^file:\/\/\/?/i, ''));
    }
    out.push(path.resolve(dir, line));
  }
  return out;
}

export async function writeM3u(file: string, tracks: Track[]): Promise<void> {
  const lines = ['#EXTM3U'];
  for (const t of tracks) {
    lines.push(`#EXTINF:${Math.round(t.duration)},${t.artist} - ${t.title}`, t.path);
  }
  await fs.writeFile(file, `${lines.join('\r\n')}\r\n`, 'utf8');
}
