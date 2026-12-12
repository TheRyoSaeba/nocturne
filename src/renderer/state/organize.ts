import { createElement } from 'react';
import { EyeOff, HardDriveDownload, Heart, HeartOff, LibraryBig, Pencil, Plus, type LucideIcon } from 'lucide-react';
import { create } from 'zustand';
import type {
  AlbumRef, BackupCounts, Collection, EditChange, ExportProgress, ExportRequest, Gap, LikedAlbum, OrganizeData,
} from '../../shared/organize';
import type { Album, Catalog } from '../lib/catalog';
import { plural } from '../lib/format';
import { loadSnapshot, newId, useLibrary } from './library';
import { go, openDialog, toast, type MenuItem } from './ui';

export type OrganizeRoute =
  | { name: 'stats' }
  | { name: 'tidy' }
  | { name: 'collections' }
  | { name: 'collection'; id: string };

export const LIKED_ALBUMS = 'liked';

export const goOrganize = (route: OrganizeRoute) => go(route as unknown as Parameters<typeof go>[0]);

export type TidyTab = 'duplicates' | 'gaps' | 'hidden';

export function openTidy(tab: TidyTab, gap: Gap | null = null): void {
  set({ tidy: { tab, gap } });
  goOrganize({ name: 'tidy' });
}

interface OrganizeState {
  loaded: boolean;
  collections: Collection[];
  likedAlbums: LikedAlbum[];
  hidden: OrganizeData['hidden'];
  edited: Set<string>;
  editor: string[] | null;
  picker: string | null;
  job: ExportProgress | null;
  lastExport: ExportRequest | null;
  tidy: { tab: TidyTab; gap: Gap | null };
}

export const useOrganize = create<OrganizeState>(() => ({
  loaded: false,
  collections: [],
  likedAlbums: [],
  hidden: [],
  edited: new Set(),
  editor: null,
  picker: null,
  job: null,
  lastExport: null,
  tidy: { tab: 'duplicates', gap: null },
}));

const get = useOrganize.getState;
const set = useOrganize.setState;
const api = () => window.nocturne.organize;

function receive(data: OrganizeData): void {
  set({
    loaded: true,
    collections: data.collections,
    likedAlbums: data.likedAlbums,
    hidden: data.hidden,
    edited: new Set(data.editedIds),
  });
}

function load(): void {
  api().getData().then(receive, () => {
    toast('Couldn’t load your collections', { kind: 'error', action: { label: 'Try again', run: load } });
  });
}

if (typeof window !== 'undefined' && window.nocturne?.organize) {
  api().onData(receive);
  api().onExport((job) => set({ job }));
  load();
}

export const albumRef = (album: Album): AlbumRef => ({ key: album.key, title: album.title, artist: album.artist });

export function resolveAlbums(refs: readonly AlbumRef[], catalog: Catalog): Album[] {
  const named = () => new Map(catalog.albums.map((a) => [`${a.title}\n${a.artist}`.toLowerCase(), a]));
  let byName: Map<string, Album> | null = null;
  const found = refs.map((ref) => catalog.albumByKey.get(ref.key)
    ?? (byName ??= named()).get(`${ref.title}\n${ref.artist}`.toLowerCase()));
  return [...new Set(found.filter((a) => a !== undefined))];
}

function saveCollections(collections: Collection[]): void {
  set({ collections });
  api().saveCollections(collections);
}

function editCollection(id: string, change: (c: Collection) => Partial<Collection>): void {
  saveCollections(get().collections.map((c) => (c.id === id ? { ...c, ...change(c), updatedAt: Date.now() } : c)));
}

export function createCollection(name: string, albums: Album[] = []): Collection {
  const now = Date.now();
  const collection: Collection = {
    id: newId(), name: name.trim() || 'Collection', albums: albums.map(albumRef), createdAt: now, updatedAt: now,
  };
  saveCollections([...get().collections, collection]);
  return collection;
}

export function promptNewCollection(albums: Album[] = []): void {
  openDialog({
    type: 'prompt', title: 'New collection', label: 'Name', value: '', confirm: 'Create',
    onSubmit: (name) => {
      const collection = createCollection(name, albums);
      const open = () => goOrganize({ name: 'collection', id: collection.id });
      if (albums.length) toast(`Created “${collection.name}”`, { action: { label: 'Open', run: open } });
      else open();
    },
  });
}

export function promptRenameCollection(collection: Collection): void {
  openDialog({
    type: 'prompt', title: 'Rename collection', label: 'Name', value: collection.name, confirm: 'Rename',
    onSubmit: (name) => name.trim() && editCollection(collection.id, () => ({ name: name.trim() })),
  });
}

export function deleteCollection(id: string): void {
  const removed = get().collections.find((c) => c.id === id);
  if (!removed) return;
  saveCollections(get().collections.filter((c) => c.id !== id));
  toast(`Deleted “${removed.name}”`, {
    action: { label: 'Undo', run: () => saveCollections([...get().collections, removed]) },
  });
}

export function addToCollection(id: string, albums: Album[]): void {
  if (id === LIKED_ALBUMS) {
    for (const album of albums) if (!isLikedAlbum(album.key)) toggleLikedAlbum(album);
    return;
  }
  const collection = get().collections.find((c) => c.id === id);
  if (!collection || !albums.length) return;
  const present = new Set(collection.albums.map((a) => a.key));
  const fresh = albums.filter((a) => !present.has(a.key));
  if (!fresh.length) {
    toast(`Already in “${collection.name}”`);
    return;
  }
  editCollection(id, (c) => ({ albums: [...c.albums, ...fresh.map(albumRef)] }));
  toast(`Added ${plural(fresh.length, 'album')} to “${collection.name}”`);
}

export function removeFromCollection(id: string, album: Album): void {
  if (id === LIKED_ALBUMS) {
    if (isLikedAlbum(album.key)) toggleLikedAlbum(album);
    return;
  }
  const collection = get().collections.find((c) => c.id === id);
  if (!collection) return;
  const previous = collection.albums;
  const same = (ref: AlbumRef) => ref.key === album.key || (ref.title === album.title && ref.artist === album.artist);
  editCollection(id, (c) => ({ albums: c.albums.filter((ref) => !same(ref)) }));
  toast(`Removed “${album.title}”`, { action: { label: 'Undo', run: () => editCollection(id, () => ({ albums: previous })) } });
}

export function moveInCollection(id: string, fromKey: string, toKey: string): void {
  editCollection(id, (c) => {
    const from = c.albums.findIndex((a) => a.key === fromKey);
    const to = c.albums.findIndex((a) => a.key === toKey);
    if (from < 0 || to < 0 || from === to) return {};
    const albums = [...c.albums];
    albums.splice(to, 0, ...albums.splice(from, 1));
    return { albums };
  });
}

export const isLikedAlbum = (key: string) => get().likedAlbums.some((a) => a.key === key);

export function toggleLikedAlbum(album: Album): void {
  const list = get().likedAlbums;
  const likedAlbums = isLikedAlbum(album.key)
    ? list.filter((a) => a.key !== album.key)
    : [{ ...albumRef(album), likedAt: Date.now() }, ...list];
  set({ likedAlbums });
  api().saveLikedAlbums(likedAlbums);
}

export const openEditor = (ids: string[]) => { if (ids.length) set({ editor: [...new Set(ids)] }); };
export const closeEditor = () => set({ editor: null });
export const openPicker = (collectionId: string) => set({ picker: collectionId });
export const closePicker = () => set({ picker: null });

export async function saveEdits(changes: EditChange[], previous: EditChange[]): Promise<void> {
  const count = await api().setEdits(changes);
  if (count) {
    toast(`Updated ${plural(count, 'song')}`, { action: { label: 'Undo', run: () => void api().setEdits(previous) } });
  }
}

export async function hideSongs(ids: string[]): Promise<void> {
  const present = [...new Set(ids)].filter((id) => useLibrary.getState().tracks.has(id));
  if (!present.length) return;
  await api().hideTracks(present);
  toast(`Removed ${plural(present.length, 'song')} from your library`, {
    action: { label: 'Undo', run: () => void api().restoreTracks(present) },
  });
}

export const restoreSongs = (ids: string[]) => api().restoreTracks(ids);

export async function exportSongs(ids: string[], name: string): Promise<void> {
  const request = { ids, name };
  try {
    const result = await api().exportTracks(request);
    if (result.started) set({ lastExport: request });
    if (result.reason === 'busy') toast('An export is already running. Stop it first, or wait', { kind: 'error' });
    if (result.reason === 'empty') toast('None of those songs are in your library any more', { kind: 'error' });
  } catch {
    toast('Couldn’t start the export', { kind: 'error', action: { label: 'Try again', run: () => void exportSongs(ids, name) } });
  }
}

export function retryExport(): void {
  const last = get().lastExport;
  if (last) void exportSongs(last.ids, last.name);
}

export const cancelExport = () => api().cancelExport();
export const openExportFolder = () => api().openExportFolder();
export const dismissExport = () => set({ job: null });

export async function backupNow(): Promise<void> {
  const result = await api().saveBackup();
  if (!result) return;
  if ('error' in result) toast(result.error, { kind: 'error' });
  else toast('Backup saved');
}

function describe(c: BackupCounts): string {
  const parts = [
    c.playlists + c.smartPlaylists && plural(c.playlists + c.smartPlaylists, 'playlist'),
    c.collections && plural(c.collections, 'collection'),
    c.edits && plural(c.edits, 'edited song'),
    c.plays && plural(c.plays, 'play'),
    c.hidden && `${c.hidden} removed ${c.hidden === 1 ? 'song' : 'songs'}`,
  ].filter(Boolean);
  return parts.join(', ') || 'settings only';
}

async function reload(): Promise<void> {
  const snapshot = await window.nocturne.getSnapshot();
  loadSnapshot(snapshot);
  window.nocturne.saveSettings(snapshot.settings);
  receive(await api().getData());
}

async function restore(token: string): Promise<void> {
  const result = await api().restoreBackup(token);
  if ('error' in result) {
    toast(result.error, { kind: 'error' });
    return;
  }
  await reload();
  const missing = result.missingFolders.length;
  toast(missing ? `Restored. ${plural(missing, 'folder')} not found: add it again in Settings` : 'Restored', {
    action: { label: 'Undo', run: () => void undoRestore() },
  });
}

async function undoRestore(): Promise<void> {
  const result = await api().undoRestore();
  if ('error' in result) {
    toast(result.error, { kind: 'error' });
    return;
  }
  await reload();
  toast('Back to how it was');
}

export async function restoreFromFile(): Promise<void> {
  const found = await api().openBackup();
  if (!found) return;
  if ('error' in found) {
    toast(found.error, { kind: 'error' });
    return;
  }
  const date = found.createdAt ? new Date(found.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'Backup';
  const skipped = found.dropped ? ` ${plural(found.dropped, 'damaged entry', 'damaged entries')} will be skipped.` : '';
  openDialog({
    type: 'confirm',
    title: 'Restore this backup?',
    confirm: 'Restore',
    danger: true,
    message: `${date}: ${describe(found.counts)}. It replaces your playlists, ratings, edits, history and settings. A copy of what you have now is kept.${skipped}`,
    onConfirm: () => void restore(found.token),
  });
}

let reported = { id: '', at: 0, seconds: 0 };

export function recordListening(id: string, startedAt: number, seconds: number, final = false): void {
  const whole = Math.floor(seconds);
  if (!id || !startedAt || whole < 5) return;
  const same = reported.id === id && reported.at === startedAt;
  if (same && whole - reported.seconds < (final ? 1 : 30)) return;
  reported = { id, at: startedAt, seconds: whole };
  window.nocturne.organize?.logPlay(id, startedAt, whole);
}

export let findArtwork: ((albumKey: string) => void) | null = null;
export const setArtworkFinder = (finder: (albumKey: string) => void) => { findArtwork = finder; };

const icon = (Icon: LucideIcon) => createElement(Icon, { size: 15 });

export function exportItem(ids: string[], name: string): MenuItem {
  return { label: 'Export copies…', icon: icon(HardDriveDownload), disabled: !ids.length, run: () => void exportSongs(ids, name) };
}

export function editItem(ids: string[]): MenuItem {
  return {
    label: ids.length > 1 ? `Edit ${plural(ids.length, 'song')}…` : 'Edit info…',
    icon: icon(Pencil),
    disabled: !ids.length,
    run: () => openEditor(ids),
  };
}

export function hideItem(ids: string[]): MenuItem {
  return { label: 'Remove from library', icon: icon(EyeOff), disabled: !ids.length, run: () => void hideSongs(ids) };
}

export function organizeTrackItems(ids: string[]): MenuItem[] {
  const single = ids.length === 1 ? useLibrary.getState().tracks.get(ids[0]) : undefined;
  return [editItem(ids), exportItem(ids, single?.title ?? 'Selection'), hideItem(ids)];
}

export function collectionMenu(albums: Album[]): MenuItem {
  const { collections } = get();
  return {
    label: 'Add to collection',
    icon: icon(LibraryBig),
    submenu: [
      { label: 'New collection…', icon: icon(Plus), run: () => promptNewCollection(albums) },
      ...(collections.length ? [{ separator: true }] : []),
      ...collections.map((c) => ({ label: c.name, icon: icon(LibraryBig), run: () => addToCollection(c.id, albums) })),
    ],
  };
}

export function organizeAlbumItems(album: Album): MenuItem[] {
  const ids = album.tracks.map((t) => t.id);
  const liked = isLikedAlbum(album.key);
  return [
    { label: liked ? 'Unlike album' : 'Like album', icon: icon(liked ? HeartOff : Heart), run: () => toggleLikedAlbum(album) },
    collectionMenu([album]),
    editItem(ids),
    exportItem(ids, album.title),
    hideItem(ids),
  ];
}
