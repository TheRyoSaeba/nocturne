import type { Readable } from 'node:stream';
import { tidy } from './entry';
import { NetError, type Net, type Opened } from './net';

const TYPES: Record<string, string> = {
  'audio/mpeg': 'audio/mpeg', 'audio/mp3': 'audio/mpeg', 'audio/mpeg3': 'audio/mpeg', 'audio/x-mpeg': 'audio/mpeg',
  'audio/aac': 'audio/aac', 'audio/aacp': 'audio/aac', 'audio/x-aac': 'audio/aac', 'audio/aac-adts': 'audio/aac',
  'audio/ogg': 'audio/ogg', 'application/ogg': 'audio/ogg', 'audio/x-ogg': 'audio/ogg', 'audio/opus': 'audio/ogg',
  'audio/mp4': 'audio/mp4', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/x-m4p': 'audio/mp4',
  'audio/flac': 'audio/flac', 'audio/x-flac': 'audio/flac', 'audio/wav': 'audio/wav', 'audio/x-wav': 'audio/wav',
  'audio/webm': 'audio/webm',
};
const BY_NAME: Record<string, string> = { mp3: 'audio/mpeg', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac' };
const BY_CODEC: Record<string, string> = { MP3: 'audio/mpeg', AAC: 'audio/aac', 'AAC+': 'audio/aac', OGG: 'audio/ogg', OPUS: 'audio/ogg', FLAC: 'audio/flac' };
const PLAYLIST_TYPE = /^(audio\/(x-)?mpegurl|audio\/x-scpls|application\/(pls\+xml|x-mpegurl|vnd\.apple\.mpegurl|x-scpls))$/;

export function audioType(header: string | undefined, url: URL, codec?: string): string | null {
  const type = (header ?? '').split(';')[0].trim().toLowerCase();
  if (TYPES[type]) return TYPES[type];
  if (type && type !== 'application/octet-stream' && type !== 'binary/octet-stream') return null;
  const ext = /\.([a-z0-9]{2,4})$/i.exec(url.pathname)?.[1]?.toLowerCase() ?? '';
  return BY_NAME[ext] ?? BY_CODEC[codec ?? ''] ?? 'audio/mpeg';
}

export function playlistTarget(text: string): string | null {
  if (/#EXT-X-/i.test(text)) return null;
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim().replace(/^File\d+=/i, '');
    if (/^https?:\/\//i.test(value)) return value;
  }
  return null;
}

async function readText(opened: Opened, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  const timer = setTimeout(() => opened.close(), 8000);
  try {
    for await (const chunk of opened.body) {
      chunks.push(chunk as Buffer);
      size += (chunk as Buffer).length;
      if (size > limit) break;
    }
  } finally {
    clearTimeout(timer);
    opened.close();
  }
  return Buffer.concat(chunks).toString('utf8').slice(0, limit);
}

export async function openAudio(net: Net, url: string, headers: Record<string, string> = {}, codec?: string): Promise<{ opened: Opened; mime: string }> {
  let target = url;
  for (let depth = 0; depth < 3; depth++) {
    const opened = await net.open(target, { headers });
    if (opened.status !== 200 && opened.status !== 206) {
      opened.close();
      throw new NetError('gone', `HTTP ${opened.status}`);
    }
    const type = (opened.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (PLAYLIST_TYPE.test(type) || /\.(m3u8?|pls)$/i.test(opened.url.pathname)) {
      const next = playlistTarget(await readText(opened, 65_536));
      if (!next) throw new NetError('format', 'A playlist with no playable stream');
      target = new URL(next, opened.url).href;
      continue;
    }
    const mime = audioType(type, opened.url, codec);
    if (!mime) {
      opened.close();
      throw new NetError('format', `Not audio (${type})`);
    }
    return { opened, mime };
  }
  throw new NetError('gone', 'Playlists all the way down');
}

export function streamTitle(block: Buffer): string | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(block);
  } catch {
    text = block.toString('latin1');
  }
  const match = /StreamTitle='([\s\S]*?)';/.exec(text);
  return match ? tidy(match[1], 200).replace(/^[-–\s]+|[-–\s]+$/g, '') : null;
}

export function icyDemux(interval: number, onTitle: (title: string) => void): (chunk: Buffer) => Buffer {
  let audioLeft = interval;
  let need = -1;
  let got = 0;
  let parts: Buffer[] = [];
  return (chunk) => {
    const audio: Buffer[] = [];
    let at = 0;
    while (at < chunk.length) {
      if (audioLeft > 0) {
        const take = Math.min(audioLeft, chunk.length - at);
        audio.push(chunk.subarray(at, at + take));
        at += take;
        audioLeft -= take;
      } else if (need < 0) {
        need = chunk[at++] * 16;
        got = 0;
        parts = [];
        if (!need) {
          need = -1;
          audioLeft = interval;
        }
      } else {
        const take = Math.min(need - got, chunk.length - at);
        parts.push(chunk.subarray(at, at + take));
        at += take;
        got += take;
        if (got === need) {
          const title = streamTitle(Buffer.concat(parts));
          if (title !== null) onTitle(title);
          need = -1;
          audioLeft = interval;
        }
      }
    }
    return audio.length === 1 ? audio[0] : Buffer.concat(audio);
  };
}

export interface Upstream {
  body: Readable;
  close(): void;
  decode?(chunk: Buffer): Buffer;
}

export interface RelayOptions {
  live: boolean;
  expected: number | null;
  reopen(delivered: number): Promise<Upstream>;
  stall?: number;
  backoff?: number[];
  onState?(state: 'reconnecting' | 'live'): void;
  onClose?(): void;
}

export interface Relay {
  stream: ReadableStream<Uint8Array>;
  stop(): void;
}

export function relay(first: Upstream, options: RelayOptions): Relay {
  const stall = options.stall ?? 20_000;
  const backoff = options.backoff ?? [400, 1500, 3500];
  let source = first;
  let iterator = source.body[Symbol.asyncIterator]();
  let delivered = 0;
  let attempt = 0;
  let since = Date.now();
  let over = false;
  let control: ReadableStreamDefaultController<Uint8Array> | null = null;

  const finish = () => {
    if (over) return;
    over = true;
    source.close();
    options.onClose?.();
  };

  async function read(): Promise<IteratorResult<Buffer> | 'lost'> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        iterator.next() as Promise<IteratorResult<Buffer>>,
        new Promise<'lost'>((done) => { timer = setTimeout(() => done('lost'), stall); }),
      ]);
    } catch {
      return 'lost';
    } finally {
      clearTimeout(timer);
    }
  }

  async function reconnect(): Promise<boolean> {
    if (Date.now() - since > 30_000) attempt = 0;
    options.onState?.('reconnecting');
    while (attempt < backoff.length && !over) {
      await new Promise((done) => setTimeout(done, backoff[attempt++]));
      if (over) return false;
      try {
        const next = await options.reopen(delivered);
        if (over) {
          next.close();
          return false;
        }
        source = next;
        iterator = source.body[Symbol.asyncIterator]();
        since = Date.now();
        options.onState?.('live');
        return true;
      } catch {
      }
    }
    return false;
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      control = controller;
    },
    async pull(controller) {
      while (!over) {
        const result = await read();
        if (over) return;
        if (result !== 'lost' && !result.done) {
          const chunk = source.decode ? source.decode(result.value) : result.value;
          if (!chunk.length) continue;
          delivered += chunk.length;
          controller.enqueue(new Uint8Array(chunk));
          return;
        }
        const complete = !options.live && result !== 'lost' && (options.expected === null || delivered >= options.expected);
        if (!complete) {
          source.close();
          if (await reconnect()) continue;
          if (over) return;
        }
        finish();
        if (complete || options.live) controller.close();
        else controller.error(new Error('The connection was lost'));
        return;
      }
    },
    cancel: finish,
  }, new ByteLengthQueuingStrategy({ highWaterMark: 192 * 1024 }));

  return {
    stream,
    stop() {
      if (over) return;
      finish();
      try {
        control?.close();
      } catch {
      }
    },
  };
}
