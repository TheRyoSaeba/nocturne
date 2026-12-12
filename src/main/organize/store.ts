import path from 'node:path';
import type { AlbumRef, Collection, HiddenTrack, LikedAlbum, TrackEdit } from '../../shared/organize';
import { JsonStore } from '../jsonStore';
import { movesAlbum } from './edits';
import { cleanCollection, cleanEdit, cleanHidden, cleanId, cleanLikedList, isRecord } from './validate';

export interface OrganizeFile {
  version: 1;
  edits: Record<string, TrackEdit>;
  hidden: Record<string, Omit<HiddenTrack, 'id'>>;
  collections: Collection[];
  likedAlbums: LikedAlbum[];
}

export function cleanOrganize(value: unknown): { data: OrganizeFile; dropped: number } {
  const source = isRecord(value) ? value : {};
  let dropped = 0;
  const data: OrganizeFile = { version: 1, edits: {}, hidden: {}, collections: [], likedAlbums: [] };

  for (const [id, raw] of Object.entries(isRecord(source.edits) ? source.edits : {})) {
    const edit = cleanEdit(raw);
    if (cleanId(id) && edit && Object.keys(edit).length) data.edits[id] = edit;
    else dropped++;
  }
  for (const [id, raw] of Object.entries(isRecord(source.hidden) ? source.hidden : {})) {
    const entry = cleanHidden(id, raw);
    if (entry) {
      const { id: _id, ...rest } = entry;
      data.hidden[id] = rest;
    } else dropped++;
  }
  const collections = Array.isArray(source.collections) ? source.collections : [];
  data.collections = collections.map(cleanCollection).filter((c) => c !== null);
  const liked = Array.isArray(source.likedAlbums) ? source.likedAlbums : [];
  data.likedAlbums = cleanLikedList(liked);
  dropped += collections.length - data.collections.length + liked.length - data.likedAlbums.length;
  return { data, dropped };
}

export class OrganizeStore {
  private readonly file: JsonStore<OrganizeFile>;
  private readonly movers = new Set<string>();

  constructor(dataDir: string) {
    this.file = new JsonStore<OrganizeFile>(
      path.join(dataDir, 'organize.json'),
      { version: 1, edits: {}, hidden: {}, collections: [], likedAlbums: [] },
      400,
    );
    this.file.data = cleanOrganize(this.file.data).data;
    this.indexMovers();
  }

  private indexMovers(): void {
    this.movers.clear();
    for (const [id, edit] of Object.entries(this.file.data.edits)) if (movesAlbum(edit)) this.movers.add(id);
  }

  get data(): OrganizeFile {
    return this.file.data;
  }

  edit(id: string): TrackEdit | undefined {
    return Object.hasOwn(this.data.edits, id) ? this.data.edits[id] : undefined;
  }

  setEdit(id: string, edit: TrackEdit): void {
    if (Object.keys(edit).length) this.data.edits[id] = edit;
    else delete this.data.edits[id];
    if (movesAlbum(edit)) this.movers.add(id);
    else this.movers.delete(id);
    this.file.save();
  }

  editedIds(): string[] {
    return Object.keys(this.data.edits);
  }

  movedIds(): ReadonlySet<string> {
    return this.movers;
  }

  isHidden(id: string): boolean {
    return Object.hasOwn(this.data.hidden, id);
  }

  hidden(): HiddenTrack[] {
    return Object.entries(this.data.hidden)
      .map(([id, entry]) => ({ id, ...entry }))
      .sort((a, b) => b.hiddenAt - a.hiddenAt);
  }

  hide(entries: HiddenTrack[]): void {
    for (const { id, ...rest } of entries) this.data.hidden[id] = rest;
    this.file.save();
  }

  unhide(ids: string[]): void {
    for (const id of ids) delete this.data.hidden[id];
    this.file.save();
  }

  setCollections(list: unknown): void {
    if (!Array.isArray(list)) return;
    this.data.collections = list.map(cleanCollection).filter((c) => c !== null);
    this.file.save();
  }

  setLikedAlbums(list: unknown): void {
    if (!Array.isArray(list)) return;
    this.data.likedAlbums = cleanLikedList(list);
    this.file.save();
  }

  remapAlbums(moves: Map<string, AlbumRef>): boolean {
    if (!moves.size) return false;
    let changed = false;
    const move = <T extends AlbumRef>(list: T[]): T[] => {
      const out = new Map<string, T>();
      for (const ref of list) {
        const to = moves.get(ref.key);
        if (to) changed = true;
        const next = to ? { ...ref, ...to } : ref;
        if (!out.has(next.key)) out.set(next.key, next);
      }
      return [...out.values()];
    };
    this.data.collections = this.data.collections.map((c) => ({ ...c, albums: move(c.albums) }));
    this.data.likedAlbums = move(this.data.likedAlbums);
    if (changed) this.file.save();
    return changed;
  }

  replace(data: OrganizeFile): void {
    this.file.set(data);
    this.indexMovers();
  }

  flush(): void {
    this.file.flush();
  }
}
