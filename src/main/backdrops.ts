import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { dialog, protocol, type BrowserWindow } from 'electron';
import { cleanBackdrop, MEDIA_ID, type PickedMedia } from '../shared/backdrop';

interface Deps {
  handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R): void;
  send(channel: string, payload?: unknown): void;
  window(): BrowserWindow | null;
  dataDir: string;
  saved(): unknown;
  serve(file: string, request: Request, type: string): Promise<Response>;
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm',
};
const EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'mp4', 'webm', 'mov', 'm4v'];
const LIMIT = 600 * 1024 * 1024;
const GRACE = 7 * 24 * 3600 * 1000;

function looksRight(ext: string, head: Buffer): boolean {
  const text = (from: number, to: number) => head.toString('latin1', from, to);
  switch (ext) {
    case 'jpg': return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'png': return head.readUInt32BE(0) === 0x89504e47;
    case 'gif': return text(0, 4) === 'GIF8';
    case 'webp': return text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP';
    case 'bmp': return text(0, 2) === 'BM';
    case 'webm': return head.readUInt32BE(0) === 0x1a45dfa3;
    default: return text(4, 8) === 'ftyp' || ['moov', 'mdat', 'wide', 'free'].includes(text(4, 8));
  }
}

async function adopt(source: string, dir: string): Promise<PickedMedia> {
  const given = path.extname(source).slice(1).toLowerCase();
  const ext = given === 'jpeg' ? 'jpg' : given;
  if (!EXTENSIONS.includes(given)) return { error: 'Pick a picture (JPG, PNG, GIF, WebP) or a video (MP4, WebM)' };
  try {
    const stat = await fs.stat(source);
    if (!stat.isFile()) return { error: 'That isn’t a file' };
    if (stat.size > LIMIT) return { error: 'That file is over 600 MB. Try a shorter or smaller one' };
    const file = await fs.open(source, 'r');
    const head = Buffer.alloc(16);
    try {
      await file.read(head, 0, 16, 0);
    } finally {
      await file.close();
    }
    if (!looksRight(ext, head)) return { error: `That doesn’t look like a ${ext.toUpperCase()} file` };
    const id = `${randomBytes(16).toString('hex')}.${ext}`;
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(source, path.join(dir, id));
    const kind = TYPES[ext].startsWith('video') ? 'video' : 'image';
    return { id, kind, name: path.basename(source).slice(0, 200) };
  } catch (error) {
    console.error('Could not copy a background file', error);
    return { error: 'That file couldn’t be copied' };
  }
}

async function tidy(dir: string, used: Set<string>): Promise<void> {
  const removed = path.join(dir, 'removed');
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  for (const name of names) {
    if (!MEDIA_ID.test(name) || used.has(name)) continue;
    await fs.mkdir(removed, { recursive: true });
    await fs.rename(path.join(dir, name), path.join(removed, `${Date.now()}~${name}`)).catch(() => {});
  }
  for (const name of await fs.readdir(removed).catch(() => [] as string[])) {
    const [since] = name.split('~');
    if (Date.now() - Number(since) > GRACE) await fs.rm(path.join(removed, name), { force: true });
  }
}

async function locate(dir: string, id: string): Promise<string | null> {
  if (!MEDIA_ID.test(id)) return null;
  const file = path.join(dir, id);
  if (await fs.stat(file).then((s) => s.isFile(), () => false)) return file;
  const removed = path.join(dir, 'removed');
  const match = (await fs.readdir(removed).catch(() => [] as string[])).find((n) => n.endsWith(`~${id}`));
  if (!match) return null;
  return fs.rename(path.join(removed, match), file).then(() => file, () => null);
}

export function registerBackdrops({ handle, send, window, dataDir, saved, serve }: Deps): void {
  const dir = path.join(dataDir, 'backdrops');
  void tidy(dir, new Set(cleanBackdrop(saved()).custom.flatMap((t) => (t.media ? [t.media.id] : []))));

  protocol.handle('backdrop', async (request) => {
    const url = new URL(request.url);
    const id = url.pathname.slice(1);
    const file = url.host === 'file' ? await locate(dir, id) : null;
    if (!file) return new Response('Not found', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
    return serve(file, request, TYPES[path.extname(file).slice(1)]);
  });

  handle('backdrops:pick', async (): Promise<PickedMedia> => {
    const result = await dialog.showOpenDialog(window()!, {
      title: 'Choose a picture or video',
      properties: ['openFile'],
      filters: [{ name: 'Pictures and videos', extensions: EXTENSIONS }],
    });
    return result.canceled || !result.filePaths[0] ? null : adopt(result.filePaths[0], dir);
  });

  handle('backdrops:add', (source: string): Promise<PickedMedia> => adopt(String(source), dir));

  handle('backdrops:has', async (id: string) => (await locate(dir, String(id))) !== null);

  const watched = new WeakSet<BrowserWindow>();
  const seen = (win: BrowserWindow) => !win.isDestroyed() && win.isVisible() && !win.isMinimized();
  handle('backdrops:shown', () => {
    const win = window();
    if (!win) return true;
    if (!watched.has(win)) {
      watched.add(win);
      const tell = () => { if (!win.isDestroyed()) send('backdrops:shown', seen(win)); };
      win.on('minimize', tell);
      win.on('restore', tell);
      win.on('hide', tell);
      win.on('show', tell);
    }
    return seen(win);
  });
}
