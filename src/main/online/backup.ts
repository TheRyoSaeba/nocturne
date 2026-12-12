import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ArtOverrides, LyricLine, LyricsDoc, LyricsSource, LyricWord } from '../../shared/online';
import { sniffImage } from './http';

export interface UserLyrics {
  offset?: number;
  doc?: LyricsDoc;
  source?: LyricsSource;
}

export interface OnlineBackup {
  lyrics: Record<string, UserLyrics>;
  art: ArtOverrides;
  images: Record<string, string>;
}

const IMAGE_ID = /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/;
const MAX_IMAGE_BYTES = 120 * 1024 * 1024;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const safeKey = (key: string) => key.length <= 600 && !['__proto__', 'constructor', 'prototype'].includes(key);

export async function packImages(artDir: string, art: ArtOverrides): Promise<Record<string, string>> {
  const images: Record<string, string> = {};
  let total = 0;
  for (const id of new Set([...Object.values(art.albums), ...Object.values(art.artists)])) {
    if (!IMAGE_ID.test(id)) continue;
    const data = await fs.readFile(path.join(artDir, id)).catch(() => null);
    if (!data || total + data.length > MAX_IMAGE_BYTES) continue;
    total += data.length;
    images[id] = data.toString('base64');
  }
  return images;
}

export async function unpackImages(artDir: string, images: unknown): Promise<Set<string>> {
  await fs.mkdir(artDir, { recursive: true });
  const present = new Set((await fs.readdir(artDir).catch(() => [] as string[])).filter((n) => IMAGE_ID.test(n)));
  for (const [id, text] of Object.entries(isRecord(images) ? images : {})) {
    if (!IMAGE_ID.test(id) || present.has(id) || typeof text !== 'string') continue;
    const data = Buffer.from(text, 'base64');
    if (!sniffImage(data) || createHash('sha1').update(data).digest('hex') !== id.slice(0, 40)) continue;
    await fs.writeFile(path.join(artDir, id), data, { flag: 'wx' }).catch(() => {});
    present.add(id);
  }
  return present;
}

function cleanWord(v: unknown): LyricWord | null {
  if (!isRecord(v) || !num(v.time) || typeof v.text !== 'string') return null;
  return { time: v.time, end: num(v.end) ? v.end : null, text: v.text.slice(0, 400) };
}

function cleanLine(v: unknown): LyricLine | null {
  if (!isRecord(v) || !num(v.time) || typeof v.text !== 'string') return null;
  const words = Array.isArray(v.words) ? v.words.slice(0, 400).map(cleanWord).filter((w) => w !== null) : null;
  return { time: v.time, end: num(v.end) ? v.end : null, text: v.text.slice(0, 2000), words };
}

export function cleanLyrics(value: unknown): Record<string, UserLyrics> {
  const out: Record<string, UserLyrics> = {};
  for (const [id, entry] of Object.entries(isRecord(value) ? value : {})) {
    if (!safeKey(id) || !isRecord(entry)) continue;
    const clean: UserLyrics = {};
    if (num(entry.offset)) clean.offset = entry.offset;
    if (typeof entry.source === 'string') clean.source = entry.source.slice(0, 40) as LyricsSource;
    const doc = entry.doc;
    if (isRecord(doc)) {
      clean.doc = {
        synced: Array.isArray(doc.synced) ? doc.synced.slice(0, 4000).map(cleanLine).filter((l) => l !== null) : null,
        plain: typeof doc.plain === 'string' ? doc.plain.slice(0, 100_000) : null,
        instrumental: doc.instrumental === true,
      };
    }
    out[id] = clean;
  }
  return out;
}

export function cleanArt(value: unknown, present: Set<string>): ArtOverrides {
  const pick = (map: unknown) => Object.fromEntries(
    Object.entries(isRecord(map) ? map : {}).filter((e): e is [string, string] => safeKey(e[0]) && typeof e[1] === 'string' && present.has(e[1])),
  );
  const art = isRecord(value) ? value : {};
  return { albums: pick(art.albums), artists: pick(art.artists) };
}
