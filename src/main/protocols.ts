import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { nativeImage, protocol } from 'electron';
import { isRemoteId } from '../shared/discover';
import { remoteArt, remoteMedia } from './discover';
import type { Library } from './library';
import { transcode } from './transcode';

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4',
  aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  weba: 'audio/webm', webm: 'audio/webm',
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml', woff2: 'font/woff2', woff: 'font/woff', json: 'application/json', ico: 'image/x-icon',
};

const mimeFor = (file: string) => MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
const notFound = () => new Response('Not found', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });

export function registerSchemes(): void {
  const privileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true };
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges },
    { scheme: 'media', privileges: { ...privileges, stream: true } },
    { scheme: 'art', privileges },
    { scheme: 'backdrop', privileges: { ...privileges, stream: true } },
  ]);
}

function toWebStream(file: string, start: number, end: number): ReadableStream<Uint8Array> {
  const source = createReadStream(file, { start, end, highWaterMark: 256 * 1024 });
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      source.on('data', (chunk) => {
        if (done) return;
        controller.enqueue(new Uint8Array(chunk as Buffer));
        if ((controller.desiredSize ?? 1) <= 0) source.pause();
      });
      source.on('end', () => {
        if (done) return;
        done = true;
        controller.close();
      });
      source.on('error', (error) => {
        if (done) return;
        done = true;
        controller.error(error);
      });
    },
    pull() {
      source.resume();
    },
    cancel() {
      done = true;
      source.destroy();
    },
  }, { highWaterMark: 4 });
}

export async function serveFile(file: string, request: Request, type = mimeFor(file)): Promise<Response> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return notFound();
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  };
  if (!stat.size) return new Response(null, { status: 200, headers });

  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('Range') ?? '');
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else {
      start = Math.max(0, stat.size - Number(range[2]));
    }
    if (start > end) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${stat.size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  return new Response(toWebStream(file, start, end), { status, headers });
}

async function thumbnail(artDir: string, artId: string, size: number): Promise<string> {
  const source = path.join(artDir, artId);
  if (!/\.(jpg|png)$/.test(artId)) return source;
  const target = path.join(artDir, 'thumbs', `${artId.slice(0, 40)}-${size}.jpg`);
  if (await fs.stat(target).then(() => true, () => false)) return target;
  const image = nativeImage.createFromPath(source);
  if (image.isEmpty()) return source;
  const { width, height } = image.getSize();
  if (Math.min(width, height) <= size) return source;
  const resized = width < height
    ? image.resize({ width: size, quality: 'best' })
    : image.resize({ height: size, quality: 'best' });
  await fs.writeFile(target, resized.toJPEG(90));
  return target;
}

export function handleProtocols(library: Library, rendererDir: string): void {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(rendererDir, relative);
    if (path.relative(rendererDir, file).startsWith('..')) return notFound();
    return serveFile(file, request);
  });

  protocol.handle('media', async (request) => {
    const id = new URL(request.url).pathname.slice(1);
    if (isRemoteId(id)) return remoteMedia(id, request);
    const track = library.get(id);
    if (!track) return notFound();
    if (track.playable === 'transcode') {
      try {
        const converted = await transcode(track, library.transcodeDir);
        return serveFile(converted, request, 'audio/flac');
      } catch (error) {
        console.error('Transcode failed for', track.path, error);
        return new Response('Unsupported', { status: 415, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
    }
    return serveFile(track.path, request);
  });

  protocol.handle('art', async (request) => {
    const url = new URL(request.url);
    const artId = url.pathname.slice(1);
    if (isRemoteId(artId)) return remoteArt(artId);
    if (!/^[a-f0-9]{40}\.(jpg|png|webp|gif|bmp)$/.test(artId)) return notFound();
    const size = Math.min(1600, Math.max(0, Number(url.searchParams.get('s')) || 0));
    const file = size
      ? await thumbnail(library.artDir, artId, size).catch(() => path.join(library.artDir, artId))
      : path.join(library.artDir, artId);
    const response = await serveFile(file, request);
    response.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    return response;
  });
}
