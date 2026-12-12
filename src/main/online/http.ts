export const USER_AGENT = 'Nocturne/1.1 (local music player)';

const JSON_LIMIT = 8 * 1024 * 1024;
export const IMAGE_LIMIT = 15 * 1024 * 1024;

export type ImageExt = 'jpg' | 'png' | 'webp' | 'gif';

export interface Image {
  data: Uint8Array;
  ext: ImageExt;
}

export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  headers?: Record<string, string>;
}

export interface Http {
  json<T>(url: string, options?: RequestOptions): Promise<T | null>;
  image(url: string, options?: RequestOptions & { allow?: (host: string) => boolean; maxBytes?: number }): Promise<Image | null>;
}

export interface HttpConfig {
  fetch?: typeof fetch;
  timeout?: number;
  pace?: Record<string, number>;
}

const PACE: Record<string, number> = { 'musicbrainz.org': 1100 };

export function sniffImage(data: Uint8Array): ImageExt | null {
  const at = (offset: number, ...bytes: number[]) => bytes.every((b, i) => data[offset + i] === b);
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  return null;
}

function secure(url: string, allow?: (host: string) => boolean): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error(`Refused insecure address (${parsed.protocol})`);
  if (allow && !allow(parsed.hostname)) throw new Error(`Refused unexpected host ${parsed.hostname}`);
  return parsed;
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const onAbort = () => { clearTimeout(timer); reject(signal!.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

async function readCapped(response: Response, limit: number): Promise<Uint8Array> {
  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    void response.body?.cancel();
    throw new Error('Response too large');
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel();
      throw new Error('Response too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function createHttp(config: HttpConfig = {}): Http {
  const doFetch: typeof fetch = (input, init) => (config.fetch ?? globalThis.fetch)(input, init);
  const pace = config.pace ?? PACE;
  const slots = new Map<string, number>();

  async function turn(host: string, signal?: AbortSignal): Promise<void> {
    const interval = pace[host];
    if (!interval) return;
    const now = Date.now();
    const slot = Math.max(now, slots.get(host) ?? 0);
    slots.set(host, slot + interval);
    if (slot > now) await sleep(slot - now, signal);
  }

  async function request<T>(
    url: string,
    options: RequestOptions & { allow?: (host: string) => boolean },
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    let target = secure(url, options.allow);
    await turn(target.hostname, options.signal);
    const timeout = AbortSignal.timeout(options.timeout ?? config.timeout ?? 9000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    for (let hop = 0; hop < 6; hop++) {
      const response = await doFetch(target.href, {
        headers: { 'User-Agent': USER_AGENT, ...options.headers },
        redirect: 'manual',
        credentials: 'omit',
        signal,
      });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!location) return read(response);
      void response.body?.cancel();
      target = secure(new URL(location, target).href, options.allow);
    }
    throw new Error('Too many redirects');
  }

  const missing = async (response: Response): Promise<null> => {
    void response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error(`HTTP ${response.status}`);
  };

  return {
    json: <T>(url: string, options: RequestOptions = {}) => request<T | null>(url, options, async (response) => {
      if (!response.ok) return missing(response);
      const text = new TextDecoder().decode(await readCapped(response, JSON_LIMIT));
      return JSON.parse(text) as T;
    }),

    image: (url, options = {}) => request<Image | null>(url, options, async (response) => {
      if (!response.ok) return missing(response);
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(jpe?g|png|webp|gif)$/.test(type)) {
        void response.body?.cancel();
        throw new Error(`Not an image (${type || 'no content type'})`);
      }
      const data = await readCapped(response, options.maxBytes ?? IMAGE_LIMIT);
      const ext = sniffImage(data);
      if (!ext) throw new Error('Not an image (unrecognised data)');
      return { data, ext };
    }),
  };
}
