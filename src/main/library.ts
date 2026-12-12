import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { utilityProcess, type UtilityProcess } from 'electron';
import {
  DEFAULT_SETTINGS,
  type FolderInfo, type LibraryDelta, type Playlist, type ScanStatus, type Session,
  type Settings, type SmartPlaylist, type Track, type TrackStats,
} from '../shared/types';
import type {
  AlbumRef, EditChange, EditInfo, HiddenTrack, HistoryData, HistoryTrack, OrganizeData,
} from '../shared/organize';
import { JsonStore } from './jsonStore';
import { createArtResolver, isAudioFile, parseTrack, trackId } from './metadata';
import { applyEdit, buildAnchors, fileTags, normalizeEdit, type Anchors } from './organize/edits';
import { HistoryLog } from './organize/history';
import { OrganizeStore } from './organize/store';
import type { ScanMessage, ScanRequest } from './scanProtocol';

interface IndexFile {
  folders: string[];
  tracks: Track[];
}

export interface UserFile {
  stats: Record<string, TrackStats>;
  playlists: Playlist[];
  smartPlaylists: SmartPlaylist[];
}

const EMPTY_STATS: TrackStats = {
  playCount: 0, skipCount: 0, lastPlayedAt: null, favorite: false, favoritedAt: null, rating: 0,
};

const historyTrack = (t: Track): HistoryTrack => ({
  title: t.title, artist: t.artist, albumArtist: t.albumArtist, album: t.album,
  albumKey: t.albumKey, artId: t.artId, duration: t.duration,
});

const idleStatus = (): ScanStatus => ({
  scanning: false, found: 0, processed: 0, added: 0, updated: 0, removed: 0, errors: 0, current: '',
});

export function isInside(file: string, folder: string): boolean {
  const rel = path.relative(folder, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export class Library extends EventEmitter {
  readonly artDir: string;
  readonly waveDir: string;
  readonly transcodeDir: string;
  keepArt: () => Iterable<string> = () => [];
  readonly organize: OrganizeStore;
  readonly history: HistoryLog;

  private readonly index: JsonStore<IndexFile>;
  private readonly user: JsonStore<UserFile>;
  private readonly settingsStore: JsonStore<Settings>;
  private readonly sessionStore: JsonStore<Session | null>;
  private readonly tracks = new Map<string, Track>();
  private anchorCache: Anchors | null = null;
  private readonly sentKeys = new Map<string, string>();

  private status = idleStatus();
  private worker: UtilityProcess | null = null;
  private queuedScan: { full: boolean } | null = null;
  private readonly fresh = new Set<string>();
  private watchers: fs.FSWatcher[] = [];
  private watchTimer: NodeJS.Timeout | null = null;

  constructor(readonly dataDir: string) {
    super();
    this.artDir = path.join(dataDir, 'artwork');
    this.waveDir = path.join(dataDir, 'waveforms');
    this.transcodeDir = path.join(dataDir, 'transcodes');
    for (const dir of [this.artDir, path.join(this.artDir, 'thumbs'), this.waveDir, this.transcodeDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.index = new JsonStore<IndexFile>(path.join(dataDir, 'library.json'), { folders: [], tracks: [] }, 2000);
    this.user = new JsonStore<UserFile>(path.join(dataDir, 'user.json'), {
      stats: {}, playlists: [], smartPlaylists: [],
    });
    this.settingsStore = new JsonStore<Settings>(path.join(dataDir, 'settings.json'), DEFAULT_SETTINGS, 300);
    this.sessionStore = new JsonStore<Session | null>(path.join(dataDir, 'session.json'), null, 300);
    for (const track of this.index.data.tracks) this.tracks.set(track.id, track);
    this.organize = new OrganizeStore(dataDir);
    this.history = new HistoryLog(path.join(dataDir, 'history.jsonl'));
  }

  get(id: string): Track | undefined {
    const file = this.tracks.get(id);
    return file && this.view(file);
  }

  allTracks(): Track[] {
    const out = this.visible();
    for (const track of out) if (this.organize.movedIds().has(track.id)) this.sentKeys.set(track.id, track.albumKey);
    return out;
  }

  fileTracks(): Track[] {
    return [...this.tracks.values()];
  }

  private visible(): Track[] {
    const out: Track[] = [];
    for (const file of this.tracks.values()) {
      if (!this.organize.isHidden(file.id)) out.push(this.view(file));
    }
    return out;
  }

  private view(file: Track): Track {
    const edit = this.organize.edit(file.id);
    return edit ? applyEdit(file, edit, () => this.anchors()) : file;
  }

  private anchors(): Anchors {
    const moved = this.organize.movedIds();
    return this.anchorCache ??= buildAnchors(
      this.fileTracks().filter((t) => !moved.has(t.id) && !this.organize.isHidden(t.id)),
    );
  }

  get stats() {
    return this.user.data.stats;
  }

  get playlists() {
    return this.user.data.playlists;
  }

  get smartPlaylists() {
    return this.user.data.smartPlaylists;
  }

  get settings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.settingsStore.data };
  }

  get session() {
    return this.sessionStore.data;
  }

  get scanStatus() {
    return this.status;
  }

  folders(): FolderInfo[] {
    return this.index.data.folders.map((p) => ({ path: p, available: fs.existsSync(p) }));
  }

  setStats(id: string, patch: Partial<TrackStats>): void {
    this.user.data.stats[id] = { ...EMPTY_STATS, ...this.user.data.stats[id], ...patch };
    this.user.save();
  }

  setPlaylists(playlists: Playlist[]): void {
    this.user.data.playlists = playlists;
    this.user.save();
  }

  setSmartPlaylists(playlists: SmartPlaylist[]): void {
    this.user.data.smartPlaylists = playlists;
    this.user.save();
  }

  setSettings(settings: Settings): void {
    const watchChanged = settings.watchFolders !== this.settings.watchFolders;
    this.settingsStore.set(settings);
    if (watchChanged) this.watch();
  }

  setSession(session: Session): void {
    this.sessionStore.set(session);
  }

  flush(): void {
    this.persistIndex();
    this.index.flush();
    this.organize.flush();
    this.user.flush();
    this.settingsStore.flush();
    this.sessionStore.flush();
  }

  private persistIndex(): void {
    this.index.data.tracks = this.fileTracks();
    this.index.save();
  }

  private emitDelta(delta: LibraryDelta): void {
    this.anchorCache = null;
    const upsert = new Map<string, Track>();
    for (const file of delta.upsert) {
      if (!this.organize.isHidden(file.id)) upsert.set(file.id, this.view(file));
    }
    for (const id of this.organize.movedIds()) {
      const file = this.tracks.get(id);
      if (!file || this.organize.isHidden(id)) continue;
      const track = upsert.get(id) ?? this.view(file);
      if (upsert.has(id) || this.sentKeys.get(id) !== track.albumKey) upsert.set(id, track);
      this.sentKeys.set(id, track.albumKey);
    }
    if (upsert.size || delta.remove.length) this.emit('delta', { upsert: [...upsert.values()], remove: delta.remove });
  }

  organizeData(): OrganizeData {
    return {
      collections: this.organize.data.collections,
      likedAlbums: this.organize.data.likedAlbums,
      hidden: this.organize.hidden().map((h) => ({ ...h, track: this.get(h.id) ?? null })),
      editedIds: this.organize.editedIds(),
    };
  }

  private emitOrganize(): void {
    this.emit('organize', this.organizeData());
  }

  editInfo(ids: string[]): EditInfo[] {
    return ids.flatMap((id) => {
      const file = this.tracks.get(id);
      return file ? [{ id, file: fileTags(file), edit: { ...this.organize.edit(id) } }] : [];
    });
  }

  setEdits(changes: EditChange[]): number {
    const before = new Map(this.visible().map((t) => [t.id, t]));
    const touched = new Set<string>();
    for (const change of changes) {
      const file = this.tracks.get(change?.id);
      if (!file) continue;
      this.organize.setEdit(file.id, normalizeEdit(change.edit, file));
      touched.add(file.id);
    }
    if (!touched.size) return 0;
    this.anchorCache = null;
    const after = this.allTracks();
    this.followAlbums(before, after);
    const upsert = after.filter((t) => touched.has(t.id) || before.get(t.id)?.albumKey !== t.albumKey);
    if (upsert.length) this.emit('delta', { upsert, remove: [] });
    this.emitOrganize();
    return touched.size;
  }

  private followAlbums(before: Map<string, Track>, after: Track[]): void {
    const remaining = new Set(after.map((t) => t.albumKey));
    const targets = new Map<string, Map<string, { count: number; track: Track }>>();
    for (const track of after) {
      const old = before.get(track.id)?.albumKey;
      if (old === undefined || old === track.albumKey || remaining.has(old)) continue;
      let options = targets.get(old);
      if (!options) targets.set(old, options = new Map());
      const option = options.get(track.albumKey) ?? { count: 0, track };
      option.count++;
      options.set(track.albumKey, option);
    }
    const moves = new Map<string, AlbumRef>();
    for (const [from, options] of targets) {
      const [{ track }] = [...options.values()].sort((a, b) => b.count - a.count);
      moves.set(from, { key: track.albumKey, title: track.album, artist: track.albumArtist });
    }
    this.organize.remapAlbums(moves);
    this.onAlbumMoves?.([...moves].map(([from, to]) => [from, to.key] as const));
    if (moves.size) this.emit('albums-moved', [...moves].map(([from, to]) => [from, to.key]));
  }

  hideTracks(ids: string[]): void {
    const hiddenAt = Date.now();
    const entries: HiddenTrack[] = [];
    for (const id of ids) {
      const track = this.get(id);
      if (track && !this.organize.isHidden(id)) {
        entries.push({ id, hiddenAt, title: track.title, artist: track.artist, path: track.path });
      }
    }
    if (!entries.length) return;
    this.organize.hide(entries);
    this.emitDelta({ upsert: [], remove: entries.map((e) => e.id) });
    this.emitOrganize();
  }

  restoreTracks(ids: string[]): void {
    const back = ids.filter((id) => this.organize.isHidden(id));
    if (!back.length) return;
    this.organize.unhide(back);
    this.emitDelta({ upsert: back.map((id) => this.tracks.get(id)).filter((t) => t !== undefined), remove: [] });
    this.emitOrganize();
  }

  logPlay(id: string, startedAt: number, seconds: number): void {
    const track = this.get(id);
    if (track) this.history.log({ id, at: startedAt, seconds }, historyTrack(track));
  }

  historyData(): HistoryData {
    const plays = this.history.plays();
    const gone: HistoryData['gone'] = {};
    for (const { id } of plays) {
      if (id in gone || (this.tracks.has(id) && !this.organize.isHidden(id))) continue;
      const track = this.get(id);
      const song = track ? historyTrack(track) : this.history.song(id);
      if (song) gone[id] = song;
    }
    return { plays, gone };
  }

  userData(): UserFile {
    return this.user.data;
  }

  replaceUserData(data: UserFile): void {
    this.user.set(data);
  }

  refresh(): void {
    this.anchorCache = null;
    this.sentKeys.clear();
    this.emit('delta', { upsert: this.allTracks(), remove: this.organize.hidden().map((h) => h.id) });
    this.emitOrganize();
  }

  addFolders(folders: string[]): void {
    let list = this.index.data.folders;
    let changed = false;
    for (const raw of folders) {
      const folder = path.resolve(raw);
      const covered = list.some((f) => f.toLowerCase() === folder.toLowerCase() || isInside(folder, f));
      if (covered) continue;
      list = [...list.filter((f) => !isInside(f, folder)), folder];
      this.fresh.add(folder);
      changed = true;
    }
    this.index.data.folders = list;
    if (changed) {
      this.index.save();
      this.emit('folders', this.folders());
      this.watch();
    }
    void this.scan(false);
  }

  removeFolder(folder: string): void {
    this.index.data.folders = this.index.data.folders.filter((f) => f !== folder);
    this.fresh.delete(folder);
    const remove: string[] = [];
    for (const track of this.tracks.values()) {
      if (track.loose || !isInside(track.path, folder)) continue;
      if (this.index.data.folders.some((f) => isInside(track.path, f))) continue;
      this.tracks.delete(track.id);
      remove.push(track.id);
    }
    this.persistIndex();
    this.emit('folders', this.folders());
    this.emitDelta({ upsert: [], remove });
    this.watch();
  }

  async addFiles(files: string[]): Promise<string[]> {
    const resolveArt = createArtResolver(this.artDir);
    const ids: string[] = [];
    const upsert: Track[] = [];
    for (const raw of files) {
      const file = path.resolve(raw);
      if (!isAudioFile(file)) continue;
      const id = trackId(file);
      const existing = this.tracks.get(id);
      const revived = this.organize.isHidden(id);
      if (revived) this.organize.unhide([id]);
      if (existing && !existing.missing) {
        if (revived) upsert.push(existing);
        ids.push(id);
        continue;
      }
      try {
        const stat = await fsp.stat(file);
        const { track, picture } = await parseTrack(file, stat);
        track.artId = await resolveArt(file, picture);
        const inFolder = this.index.data.folders.some((f) => isInside(file, f));
        const full: Track = { ...track, addedAt: existing?.addedAt ?? Date.now(), loose: !inFolder || undefined };
        this.tracks.set(id, full);
        upsert.push(full);
        ids.push(id);
      } catch {
      }
    }
    if (upsert.length) {
      this.persistIndex();
      this.emitDelta({ upsert, remove: [] });
      this.emitOrganize();
    }
    return ids;
  }

  private setStatus(patch: Partial<ScanStatus>): void {
    this.status = { ...this.status, ...patch };
    this.emit('scan', this.status);
  }

  async scan(full: boolean): Promise<void> {
    if (this.worker) {
      this.queuedScan = { full: full || Boolean(this.queuedScan?.full) };
      return;
    }
    const roots = [...this.index.data.folders];
    this.status = idleStatus();
    this.setStatus({ scanning: true });

    const worker = utilityProcess.fork(path.join(__dirname, 'scanWorker.js'), [], {
      serviceName: 'Nocturne Scanner',
    });
    this.worker = worker;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      this.worker = null;
      worker.kill();
      this.persistIndex();
      this.setStatus({ scanning: false, current: '' });
      this.emit('folders', this.folders());
      const next = this.queuedScan;
      this.queuedScan = null;
      if (next) void this.scan(next.full);
    };

    worker.on('message', (message: ScanMessage) => {
      if (message.type === 'progress') {
        this.setStatus({ found: message.found, processed: message.processed, current: message.current });
      } else if (message.type === 'batch') {
        this.applyBatch(message.tracks);
      } else if (message.type === 'done') {
        this.reconcile(roots, message.seen, message.unavailable);
        this.setStatus({ errors: message.errors, found: message.seen.length, processed: message.seen.length });
        for (const root of roots) this.fresh.delete(root);
        if (full) void this.pruneArtwork();
        finish();
      } else {
        console.error('Scan failed:', message.message);
        finish();
      }
    });
    worker.on('exit', finish);
    worker.once('spawn', () => {
      const request: ScanRequest = {
        folders: roots,
        known: this.fileTracks().filter((t) => !t.missing).map(({ path: p, size, mtime }) => ({ path: p, size, mtime })),
        artDir: this.artDir,
        full,
      };
      worker.postMessage(request);
    });
  }

  private applyBatch(parsed: Extract<ScanMessage, { type: 'batch' }>['tracks']): void {
    const upsert: Track[] = [];
    let added = 0;
    let updated = 0;
    const now = Date.now();
    for (const item of parsed) {
      if (!this.index.data.folders.some((f) => isInside(item.path, f))) continue;
      const existing = this.tracks.get(item.id);
      const importing = [...this.fresh].some((f) => isInside(item.path, f));
      const track: Track = {
        ...item,
        addedAt: existing?.addedAt ?? (importing ? Math.min(item.mtime, now) : now),
      };
      this.tracks.set(track.id, track);
      upsert.push(track);
      if (existing) updated++;
      else added++;
    }
    this.setStatus({ added: this.status.added + added, updated: this.status.updated + updated });
    this.emitDelta({ upsert, remove: [] });
    this.persistIndex();
  }

  private reconcile(roots: string[], seen: string[], unavailable: string[]): void {
    const present = new Set(seen.map((p) => p.toLowerCase()));
    const upsert: Track[] = [];
    const remove: string[] = [];
    const folders = this.index.data.folders;

    for (const track of this.tracks.values()) {
      let missing = Boolean(track.missing);
      if (present.has(track.path.toLowerCase())) {
        missing = false;
        if (track.loose) track.loose = undefined;
      } else if (track.loose) {
        missing = !fs.existsSync(track.path);
      } else if (!folders.some((f) => isInside(track.path, f))) {
        remove.push(track.id);
        continue;
      } else if (unavailable.some((dir) => isInside(track.path, dir))) {
        missing = true;
      } else if (roots.some((f) => isInside(track.path, f))) {
        remove.push(track.id);
        continue;
      }
      if (missing !== Boolean(track.missing)) {
        track.missing = missing || undefined;
        upsert.push({ ...track });
      }
    }
    for (const id of remove) this.tracks.delete(id);
    this.setStatus({ removed: remove.length });
    this.emitDelta({ upsert, remove });
  }

  onAlbumMoves: ((moves: (readonly [string, string])[]) => void) | null = null;

  private async pruneArtwork(): Promise<void> {
    const used = new Set([...this.fileTracks().map((t) => t.artId).filter(Boolean), ...this.keepArt()]);
    const names = await fsp.readdir(this.artDir).catch(() => [] as string[]);
    for (const name of names) {
      if (name !== 'thumbs' && !used.has(name)) await fsp.rm(path.join(this.artDir, name), { force: true });
    }
  }

  watch(): void {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    if (!this.settings.watchFolders) return;
    for (const folder of this.index.data.folders) {
      try {
        const watcher = fs.watch(folder, { recursive: true }, (_event, name) => {
          const file = String(name ?? '');
          const relevant = !path.extname(file) || isAudioFile(file) || /\.(jpe?g|png|webp)$/i.test(file);
          if (!relevant) return;
          if (this.watchTimer) clearTimeout(this.watchTimer);
          this.watchTimer = setTimeout(() => void this.scan(false), 3000);
        });
        watcher.on('error', () => watcher.close());
        this.watchers.push(watcher);
      } catch {
      }
    }
  }

  dispose(): void {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.worker?.kill();
  }
}
