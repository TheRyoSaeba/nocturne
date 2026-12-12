import fs from 'node:fs/promises';
import path from 'node:path';
import { createArtResolver, isAudioFile, parseTrack } from './metadata';
import type { ScanRequest, ScanMessage } from './scanProtocol';

const port = process.parentPort;
const send = (message: ScanMessage) => port.postMessage(message);

const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules']);
const CONCURRENCY = 6;

async function walk(root: string, files: string[], unreadable: string[]): Promise<void> {
  const visited = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      const real = (await fs.realpath(dir)).toLowerCase();
      if (visited.has(real)) continue;
      visited.add(real);
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      unreadable.push(dir);
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        const target = await fs.stat(full).catch(() => null);
        isDir = Boolean(target?.isDirectory());
        isFile = Boolean(target?.isFile());
      }
      if (isDir) {
        if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name.toLowerCase())) stack.push(full);
      } else if (isFile && !entry.name.startsWith('._') && isAudioFile(entry.name)) {
        files.push(full);
      }
    }
  }
}

async function scan(request: ScanRequest): Promise<void> {
  const known = new Map(request.known.map((k) => [k.path.toLowerCase(), k]));
  const files: string[] = [];
  const unavailable: string[] = [];

  for (const folder of request.folders) {
    const ok = await fs.stat(folder).then((s) => s.isDirectory(), () => false);
    if (!ok) {
      unavailable.push(folder);
      continue;
    }
    await walk(folder, files, unavailable);
    send({ type: 'progress', found: files.length, processed: 0, current: folder });
  }

  const unique = [...new Map(files.map((f) => [f.toLowerCase(), f])).values()];
  const resolveArt = createArtResolver(request.artDir);
  let next = 0;
  let processed = 0;
  let errors = 0;
  let batch: Extract<ScanMessage, { type: 'batch' }>['tracks'] = [];
  let lastFlush = Date.now();
  let lastProgress = 0;

  const flush = () => {
    if (batch.length) send({ type: 'batch', tracks: batch });
    batch = [];
    lastFlush = Date.now();
  };

  const work = async () => {
    while (next < unique.length) {
      const file = unique[next++];
      try {
        const stat = await fs.stat(file);
        const previous = known.get(file.toLowerCase());
        const unchanged = previous
          && !request.full
          && previous.size === stat.size
          && previous.mtime === Math.round(stat.mtimeMs);
        if (!unchanged) {
          const { track, picture } = await parseTrack(file, stat);
          track.artId = await resolveArt(file, picture);
          batch.push(track);
        }
      } catch {
        errors++;
      }
      processed++;
      const now = Date.now();
      if (batch.length >= 100 || (batch.length && now - lastFlush > 700)) flush();
      if (now - lastProgress > 120) {
        lastProgress = now;
        send({ type: 'progress', found: unique.length, processed, current: file });
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, work));
  flush();
  send({ type: 'done', seen: unique, unavailable, errors });
}

port.on('message', (event) => {
  scan(event.data as ScanRequest).catch((error) => {
    send({ type: 'failed', message: String(error?.message ?? error) });
  });
});
