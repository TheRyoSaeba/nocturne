import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { pipeline } from 'node:stream';
import { isPrivate } from './net';

const KEEP = 12;

export const DLNA_FEATURES = 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000';

interface Entry {
  key: string;
  file: string;
  mime: string;
  hits: number;
}

export const EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg',
  'audio/webm': 'webm', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/bmp': 'bmp',
};

export class MediaServer {
  private server: http.Server | null = null;
  private token = '';
  private host = '';
  private port = 0;
  private readonly entries = new Map<string, Entry>();

  get listening(): boolean {
    return Boolean(this.server?.listening);
  }

  get address(): string {
    return this.host;
  }

  async start(host: string): Promise<void> {
    if (this.server && this.host === host) return;
    await this.stop();
    const server = http.createServer((request, response) => void this.serve(request, response));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    server.on('error', (error) => console.error('Media server:', error.message));
    this.server = server;
    this.host = host;
    this.port = (server.address() as { port: number }).port;
    this.token = randomBytes(16).toString('base64url');
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.entries.clear();
    this.token = '';
    this.host = '';
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  add(file: string, mime: string): string {
    if (!this.server) throw new Error('The media server is not running');
    let entry = [...this.entries.values()].find((e) => e.file === file && e.mime === mime);
    if (entry) this.entries.delete(entry.key);
    else entry = { key: randomBytes(9).toString('base64url'), file, mime, hits: 0 };
    this.entries.set(entry.key, entry);
    for (const key of this.entries.keys()) {
      if (this.entries.size <= KEEP) break;
      this.entries.delete(key);
    }
    return `http://${this.host}:${this.port}/${this.token}/${entry.key}.${EXTENSIONS[mime] ?? 'bin'}`;
  }

  hits(url: string): number {
    return this.lookup(new URL(url).pathname)?.hits ?? 0;
  }

  private lookup(pathname: string): Entry | undefined {
    const match = /^\/([\w-]+)\/([\w-]+)\.\w+$/.exec(pathname);
    if (!match || !this.token) return undefined;
    const given = Buffer.from(match[1]);
    const expected = Buffer.from(this.token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    return this.entries.get(match[2]);
  }

  private async serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Range, Content-Type, Accept-Encoding',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    };
    const refuse = (status: number) => {
      response.writeHead(status, { ...cors, 'Content-Length': 0 });
      response.end();
    };
    if (!isPrivate(request.socket.remoteAddress ?? '')) return refuse(403);
    if (request.method === 'OPTIONS') return refuse(204);
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405);
    const entry = this.lookup((request.url ?? '').split('?')[0]);
    if (!entry) return refuse(404);
    const stat = await fs.stat(entry.file).catch(() => null);
    if (!stat?.isFile()) return refuse(404);
    entry.hits++;

    const headers: http.OutgoingHttpHeaders = {
      ...cors,
      'Content-Type': entry.mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'transferMode.dlna.org': entry.mime.startsWith('image/') ? 'Interactive' : 'Streaming',
      'contentFeatures.dlna.org': DLNA_FEATURES,
    };
    let start = 0;
    let end = stat.size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), end);
      } else {
        start = Math.max(0, stat.size - Number(range[2]));
      }
      if (start > end || start >= stat.size) {
        response.writeHead(416, { ...cors, 'Content-Range': `bytes */${stat.size}`, 'Content-Length': 0 });
        response.end();
        return;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    headers['Content-Length'] = stat.size ? end - start + 1 : 0;
    response.writeHead(status, headers);
    if (request.method === 'HEAD' || !stat.size) {
      response.end();
      return;
    }
    pipeline(createReadStream(entry.file, { start, end, highWaterMark: 256 * 1024 }), response, () => {});
  }
}
