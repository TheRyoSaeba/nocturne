import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import { hasLyrics, parseLyricsText, type LyricsDoc } from '../../shared/online';

export interface LocalLyrics {
  doc: LyricsDoc;
  source: 'file' | 'embedded';
}

export function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data.subarray(2));
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

export const lrcPath = (song: string) => `${song.slice(0, song.length - path.extname(song).length)}.lrc`;

export async function readLocalLyrics(song: string): Promise<LocalLyrics | null> {
  try {
    const doc = parseLyricsText(decodeText(await fs.readFile(lrcPath(song))));
    if (hasLyrics(doc)) return { doc, source: 'file' };
  } catch {
  }
  try {
    const meta = await parseFile(song, { skipCovers: true });
    for (const tag of meta.common.lyrics ?? []) {
      const timed = (tag.syncText ?? []).filter((l) => typeof l.timestamp === 'number');
      if (timed.length > 1) {
        return {
          source: 'embedded',
          doc: {
            synced: timed.map((l) => ({ time: (l.timestamp as number) / 1000, end: null, text: l.text.trim(), words: null })),
            plain: null,
            instrumental: false,
          },
        };
      }
      if (tag.text?.trim()) return { doc: parseLyricsText(tag.text), source: 'embedded' };
    }
  } catch {
  }
  return null;
}
