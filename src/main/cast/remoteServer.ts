import { randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream';
import type { RemoteCommand, RemoteState, RemoteTrack } from '../../shared/cast';
import { bestAddress, isPrivate } from './net';
import { remotePage } from './remotePage';

export interface RemoteHost {
  state(): RemoteState | null;
  command(command: RemoteCommand): void;
  search(query: string): RemoteTrack[];
  artFile(artId: string): string | null;
}

export interface RemoteServerOptions {
  listen?: string;
  advertise?: string;
  port?: number;
}

const ART = /^[a-f0-9]{40}\.(jpg|png|webp|gif|bmp)$/;
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
};
const PREFERRED_PORT = 47800;
const MAX_STREAMS = 8;

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function parseCommand(input: unknown): RemoteCommand | null {
  if (!input || typeof input !== 'object') return null;
  const c = input as Record<string, unknown>;
  switch (c.type) {
    case 'toggle': case 'next': case 'prev': case 'shuffle': case 'repeat': case 'like': case 'mute':
      return { type: c.type };
    case 'seek':
      return isNumber(c.position) && c.position >= 0 ? { type: 'seek', position: c.position } : null;
    case 'volume':
      return isNumber(c.volume) ? { type: 'volume', volume: Math.min(1, Math.max(0, c.volume)) } : null;
    case 'jump':
      return isNumber(c.uid) ? { type: 'jump', uid: c.uid } : null;
    case 'play':
      return Array.isArray(c.ids) && c.ids.length > 0 && c.ids.length <= 200 && c.ids.every(isId)
        && isNumber(c.index) && Number.isInteger(c.index) && c.index >= 0 && c.index < c.ids.length
        ? { type: 'play', ids: c.ids as string[], index: c.index }
        : null;
    case 'queue':
      return isId(c.id) ? { type: 'queue', id: c.id, next: c.next === true } : null;
    default:
      return null;
  }
}

export class RemoteServer extends EventEmitter<{ clients: [number] }> {
  private server: http.Server | null = null;
  private token = '';
  private address = '';
  private readonly streams = new Set<http.ServerResponse>();
  private keepAlive: NodeJS.Timeout | null = null;

  constructor(private readonly host: RemoteHost, private readonly options: RemoteServerOptions = {}) {
    super();
  }

  get url(): string | null {
    if (!this.server) return null;
    return `http://${this.address}:${(this.server.address() as { port: number }).port}/${this.token}/`;
  }

  get clients(): number {
    return this.streams.size;
  }

  async start(): Promise<string> {
    if (this.server) return this.url!;
    const advertise = this.options.advertise ?? (await bestAddress());
    if (!advertise) throw new Error('This computer is not connected to a network');
    const listen = this.options.listen ?? '0.0.0.0';
    const server = http.createServer((request, response) => {
      this.serve(request, response).catch(() => response.destroy());
    });
    const attempt = (port: number) => new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, listen, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    try {
      await attempt(this.options.port ?? PREFERRED_PORT);
    } catch {
      await attempt(0);
    }
    server.on('error', (error) => console.error('Remote server:', error.message));
    this.server = server;
    this.address = advertise;
    this.token = randomBytes(16).toString('base64url');
    this.keepAlive = setInterval(() => {
      for (const stream of this.streams) stream.write(': ping\n\n');
    }, 20_000);
    return this.url!;
  }

  async refresh(): Promise<void> {
    if (!this.server || this.options.advertise) return;
    this.address = (await bestAddress()) ?? this.address;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    this.token = '';
    if (this.keepAlive) clearInterval(this.keepAlive);
    for (const stream of this.streams) stream.end('event: bye\ndata: {}\n\n');
    this.streams.clear();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      setTimeout(() => server.closeAllConnections(), 50);
    });
  }

  push(state: RemoteState): void {
    const message = `data: ${JSON.stringify(state)}\n\n`;
    for (const stream of this.streams) {
      if (stream.writableLength < 512 * 1024) stream.write(message);
    }
  }

  private async serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const reply = (status: number, body: string | object = '', type = 'text/plain; charset=utf-8', extra: http.OutgoingHttpHeaders = {}) => {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      response.writeHead(status, {
        'Content-Type': typeof body === 'string' ? type : 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(text),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        ...extra,
      });
      response.end(request.method === 'HEAD' ? undefined : text);
    };

    if (!isPrivate(request.socket.remoteAddress ?? '')) return reply(403, 'Forbidden');
    const url = new URL(request.url ?? '/', 'http://remote.invalid');
    const match = /^\/([\w-]+)(\/.*)?$/.exec(url.pathname);
    const given = Buffer.from(match?.[1] ?? '');
    const expected = Buffer.from(this.token);
    if (!this.token || given.length !== expected.length || !timingSafeEqual(given, expected)) return reply(404, 'Not found');
    const route = match![2] ?? '';
    const get = request.method === 'GET' || request.method === 'HEAD';

    if (get && route === '') return reply(301, '', undefined, { Location: `/${this.token}/` });
    if (get && route === '/') {
      const nonce = randomBytes(12).toString('base64');
      return reply(200, remotePage(nonce), 'text/html; charset=utf-8', {
        'Content-Security-Policy': `default-src 'none'; img-src 'self' data:; connect-src 'self'; style-src 'nonce-${nonce}'; `
          + `script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        'X-Frame-Options': 'DENY',
      });
    }
    if (get && route === '/state') return reply(200, this.host.state() ?? {});
    if (get && route === '/search') return reply(200, { results: this.host.search((url.searchParams.get('q') ?? '').slice(0, 100)) });
    if (get && route === '/events') return this.watch(response);
    if (get && route.startsWith('/art/')) return this.art(route.slice(5), response, reply);
    if (request.method === 'POST' && route === '/command') {
      if (!request.headers['content-type']?.startsWith('application/json')) return reply(415, 'Expected JSON');
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 32 * 1024) return reply(413, 'Too large');
      }
      let command: RemoteCommand | null = null;
      try {
        command = parseCommand(JSON.parse(body));
      } catch { }
      if (!command) return reply(400, 'Unknown command');
      this.host.command(command);
      return reply(204);
    }
    return reply(404, 'Not found');
  }

  private watch(response: http.ServerResponse): void {
    if (this.streams.size >= MAX_STREAMS) {
      const [oldest] = this.streams;
      this.streams.delete(oldest);
      oldest.end();
    }
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    const state = this.host.state();
    response.write(`retry: 2000\n\n${state ? `data: ${JSON.stringify(state)}\n\n` : ''}`);
    this.streams.add(response);
    this.emit('clients', this.streams.size);
    response.on('close', () => {
      if (this.streams.delete(response)) this.emit('clients', this.streams.size);
    });
  }

  private async art(
    artId: string, response: http.ServerResponse, reply: (status: number, body?: string) => void,
  ): Promise<void> {
    const file = ART.test(artId) ? this.host.artFile(artId) : null;
    const info = file ? await fs.stat(file).catch(() => null) : null;
    if (!file || !info?.isFile()) return reply(404, 'Not found');
    response.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    pipeline(createReadStream(file), response, () => {});
  }
}
