import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { PassThrough, type Readable } from 'node:stream';
import tls from 'node:tls';
import zlib from 'node:zlib';
import type { Trouble } from '../../shared/discover';

export const USER_AGENT = 'Nocturne/1.4 (music player)';

export class NetError extends Error {
  constructor(readonly trouble: Trouble, message: string) {
    super(message);
  }
}

export const troubleOf = (error: unknown): Trouble => (error instanceof NetError ? error.trouble : 'gone');

const private4 = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) private4.addSubnet(address, prefix, 'ipv4');

const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const special6 = new net.BlockList();
special6.addSubnet('2001::', 32, 'ipv6');
special6.addSubnet('2001:db8::', 32, 'ipv6');
special6.addSubnet('2002::', 16, 'ipv6');
const nat64 = new net.BlockList();
nat64.addSubnet('64:ff9b::', 96, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !private4.check(address, 'ipv4');
  if (family !== 6 || address.includes('%')) return false;
  if (nat64.check(address, 'ipv6')) {
    const parts = new URL(`http://[${address}]`).hostname.slice(1, -1).split(':');
    const low = parseInt(parts[parts.length - 1] || '0', 16);
    const high = parseInt(parts[parts.length - 2] || '0', 16);
    return isPublicAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  return global6.check(address, 'ipv6') && !special6.check(address, 'ipv6');
}

const BAD_PORTS = new Set([21, 22, 23, 25, 53, 110, 111, 135, 139, 143, 445, 465, 587, 993, 995, 1433, 3306, 3389, 5432, 5900, 6379, 11211]);

export interface Opened {
  status: number;
  headers: Record<string, string>;
  body: Readable;
  url: URL;
  close(): void;
}

export interface OpenOptions {
  headers?: Record<string, string>;
  timeout?: number;
  signal?: AbortSignal;
  secure?: boolean;
}

export interface NetConfig {
  isPublic?: (address: string) => boolean;
  isOnline?: () => boolean;
  resolve?: typeof dns.lookup;
}

export interface Net {
  check(url: string | URL, secure?: boolean): URL;
  open(url: string, options?: OpenOptions): Promise<Opened>;
  bytes(url: string, options?: OpenOptions & { limit?: number }): Promise<{ data: Buffer; type: string; url: URL }>;
  json<T>(url: string, options?: OpenOptions & { limit?: number }): Promise<T>;
}

function flat(headers: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) if (value !== undefined) out[name] = Array.isArray(value) ? value.join(', ') : value;
  return out;
}

export function createNet(config: NetConfig = {}): Net {
  const isPublic = config.isPublic ?? isPublicAddress;
  const isOnline = config.isOnline ?? (() => true);
  const resolve = config.resolve ?? dns.lookup;

  function fail(error: unknown): NetError {
    if (error instanceof NetError) return error;
    const code = (error as NodeJS.ErrnoException)?.code ?? '';
    const message = (error as Error)?.message ?? String(error);
    if (code === 'EBLOCKED') return new NetError('blocked', message);
    if (!isOnline() || ['ENETUNREACH', 'ENETDOWN', 'EAI_AGAIN'].includes(code)) return new NetError('offline', message);
    if (code === 'ETIMEDOUT') return new NetError('timeout', message);
    return new NetError('gone', message);
  }

  const lookup = ((hostname: string, options: dns.LookupOptions, callback: (error: NodeJS.ErrnoException | null, address: unknown, family?: number) => void) => {
    resolve(hostname, { all: true, family: options.family ?? 0, hints: options.hints }, (error, addresses) => {
      if (error) return callback(error, '', 0);
      const safe = (addresses as dns.LookupAddress[]).filter((a) => isPublic(a.address));
      if (!safe.length) return callback(Object.assign(new Error('Refused a private address'), { code: 'EBLOCKED' }), '', 0);
      if (options.all) callback(null, safe);
      else callback(null, safe[0].address, safe[0].family);
    });
  }) as unknown as net.LookupFunction;

  function check(address: string | URL, secure = false): URL {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new NetError('gone', 'Not an address');
    }
    if (url.protocol !== 'https:' && (secure || url.protocol !== 'http:')) throw new NetError('blocked', `Refused ${url.protocol}`);
    if (url.username || url.password) throw new NetError('blocked', 'Refused an address with a user name');
    if (url.port && BAD_PORTS.has(Number(url.port))) throw new NetError('blocked', `Refused port ${url.port}`);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) {
      if (!isPublic(host)) throw new NetError('blocked', 'Refused a private address');
    } else if (!host.replace(/\.$/, '').includes('.') || /(^|\.)(localhost|local|internal|lan|home\.arpa)\.?$/i.test(host)) {
      throw new NetError('blocked', `Refused the local name ${host}`);
    }
    return url;
  }

  const requestHeaders = (extra: Record<string, string> = {}) => ({ 'User-Agent': USER_AGENT, Accept: '*/*', ...extra });

  function raw(url: URL, options: OpenOptions): Promise<Opened> {
    return new Promise((done, reject) => {
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
      const socket: net.Socket = url.protocol === 'https:'
        ? tls.connect({ host, port, lookup, servername: net.isIP(host) ? undefined : host })
        : net.connect({ host, port, lookup });
      const timer = setTimeout(() => socket.destroy(new NetError('timeout', 'No answer')), options.timeout ?? 10_000);
      const abort = () => socket.destroy(new NetError('gone', 'Cancelled'));
      options.signal?.addEventListener('abort', abort, { once: true });
      let head = Buffer.alloc(0);
      let answered = false;
      const onError = (error: Error) => {
        clearTimeout(timer);
        if (!answered) reject(fail(error));
      };
      const onData = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf('\r\n\r\n');
        if (end < 0) {
          if (head.length > 32_768) socket.destroy(new NetError('format', 'Not a stream'));
          return;
        }
        const lines = head.subarray(0, end).toString('latin1').split('\r\n');
        const status = Number(/^(?:ICY|HTTP\/1\.\d) (\d{3})/.exec(lines[0])?.[1]);
        if (!status) return void socket.destroy(new NetError('format', 'Not a stream'));
        const headers: Record<string, string> = {};
        for (const line of lines.slice(1)) {
          const colon = line.indexOf(':');
          if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
        }
        answered = true;
        clearTimeout(timer);
        socket.removeListener('data', onData);
        socket.pause();
        const body = new PassThrough();
        body.write(head.subarray(end + 4));
        socket.on('error', (error) => body.destroy(error));
        socket.on('close', () => { if (!body.writableEnded) body.end(); });
        socket.pipe(body);
        done({ status, headers, body, url, close: () => { socket.destroy(); body.destroy(); } });
      };
      socket.on('error', onError);
      socket.on('close', () => onError(new Error('Closed before answering')));
      socket.on('data', onData);
      const lines = Object.entries({ Host: url.host, ...requestHeaders(options.headers), Connection: 'close' });
      socket.write(`GET ${url.pathname}${url.search} HTTP/1.0\r\n${lines.map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
    });
  }

  function once(url: URL, options: OpenOptions): Promise<Opened> {
    return new Promise((done, reject) => {
      const client = url.protocol === 'https:' ? https : http;
      let settled = false;
      const request = client.request(url, {
        method: 'GET',
        headers: requestHeaders(options.headers),
        agent: false,
        lookup,
        signal: options.signal,
      });
      const timer = setTimeout(() => request.destroy(new NetError('timeout', 'No answer')), options.timeout ?? 10_000);
      request.on('response', (response) => {
        settled = true;
        clearTimeout(timer);
        response.on('error', () => {});
        done({ status: response.statusCode ?? 0, headers: flat(response.headers), body: response, url, close: () => request.destroy() });
      });
      request.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (error.code?.startsWith('HPE_')) raw(url, options).then(done, reject);
        else reject(fail(error));
      });
      request.end();
    });
  }

  async function open(address: string, options: OpenOptions = {}): Promise<Opened> {
    let url = check(address, options.secure);
    for (let hop = 0; hop < 7; hop++) {
      const answer = await once(url, options);
      const location = answer.status >= 300 && answer.status < 400 ? answer.headers.location : undefined;
      if (!location) return answer;
      answer.close();
      url = check(new URL(location, url), options.secure);
    }
    throw new NetError('gone', 'Too many redirects');
  }

  async function bytes(address: string, options: OpenOptions & { limit?: number } = {}) {
    const limit = options.limit ?? 8 * 1024 * 1024;
    const deadline = AbortSignal.timeout((options.timeout ?? 10_000) * 2);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    const answer = await open(address, { ...options, signal, headers: { 'Accept-Encoding': 'gzip', ...options.headers } });
    if (answer.status !== 200) {
      answer.close();
      throw new NetError('gone', `HTTP ${answer.status}`);
    }
    const encoding = answer.headers['content-encoding'];
    const source: Readable = encoding === 'gzip' ? answer.body.pipe(zlib.createGunzip())
      : encoding === 'br' ? answer.body.pipe(zlib.createBrotliDecompress())
        : answer.body;
    if (source !== answer.body) answer.body.on('error', (error) => source.destroy(error));
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of source) {
        size += (chunk as Buffer).length;
        if (size > limit) throw new NetError('format', 'Response too large');
        chunks.push(chunk as Buffer);
      }
    } catch (error) {
      answer.close();
      throw deadline.aborted ? new NetError('timeout', 'Too slow') : fail(error);
    }
    return { data: Buffer.concat(chunks), type: (answer.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(), url: answer.url };
  }

  async function json<T>(address: string, options: OpenOptions & { limit?: number } = {}): Promise<T> {
    const { data } = await bytes(address, { secure: true, ...options });
    try {
      return JSON.parse(data.toString('utf8')) as T;
    } catch {
      throw new NetError('format', 'Unreadable answer');
    }
  }

  return { check, open, bytes, json };
}
