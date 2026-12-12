import { create } from 'zustand';
import {
  DEFAULT_SETTINGS,
  type FolderInfo, type LibraryDelta, type Playlist, type ScanStatus, type Settings,
  type SmartPlaylist, type Snapshot, type Track, type TrackStats,
} from '../../shared/types';
import { buildCatalog, type Catalog } from '../lib/catalog';
import { isRemoteId, remoteHooks } from '../lib/remote';

interface LibraryState {
  ready: boolean;
  tracks: Map<string, Track>;
  catalog: Catalog;
  stats: Record<string, TrackStats>;
  playlists: Playlist[];
  smartPlaylists: SmartPlaylist[];
  settings: Settings;
  folders: FolderInfo[];
  scan: ScanStatus;
  ffmpeg: boolean;
  version: string;
}

export const useLibrary = create<LibraryState>(() => ({
  ready: false,
  tracks: new Map(),
  catalog: buildCatalog([]),
  stats: {},
  playlists: [],
  smartPlaylists: [],
  settings: DEFAULT_SETTINGS,
  folders: [],
  scan: { scanning: false, found: 0, processed: 0, added: 0, updated: 0, removed: 0, errors: 0, current: '' },
  ffmpeg: false,
  version: '',
}));

const get = useLibrary.getState;
const set = useLibrary.setState;

export function loadSnapshot(snapshot: Snapshot): void {
  const tracks = new Map(snapshot.tracks.map((t) => [t.id, t]));
  set({
    ready: true,
    tracks,
    catalog: buildCatalog(snapshot.tracks),
    stats: snapshot.stats,
    playlists: snapshot.playlists,
    smartPlaylists: snapshot.smartPlaylists,
    settings: snapshot.settings,
    folders: snapshot.folders,
    scan: snapshot.scan,
    ffmpeg: snapshot.ffmpeg,
    version: snapshot.version,
  });
}

let rebuild: ReturnType<typeof setTimeout> | null = null;

export function applyDelta(delta: LibraryDelta): void {
  const tracks = new Map(get().tracks);
  for (const track of delta.upsert) tracks.set(track.id, track);
  for (const id of delta.remove) tracks.delete(id);
  set({ tracks });
  rebuild ??= setTimeout(() => {
    rebuild = null;
    set({ catalog: buildCatalog([...get().tracks.values()].filter((t) => !isRemoteId(t.id))) });
  }, 200);
}

export function updateSettings(patch: Partial<Settings>): void {
  const settings = { ...get().settings, ...patch };
  set({ settings });
  window.nocturne.saveSettings(settings);
}

const BLANK: TrackStats = {
  playCount: 0, skipCount: 0, lastPlayedAt: null, favorite: false, favoritedAt: null, rating: 0,
};

export const statsOf = (id: string): TrackStats => get().stats[id] ?? BLANK;

export function patchStats(id: string, patch: Partial<TrackStats>): void {
  if (isRemoteId(id)) return remoteHooks.stats(id, patch);
  set({ stats: { ...get().stats, [id]: { ...statsOf(id), ...patch } } });
  window.nocturne.setStats(id, patch);
}

export function setFavorite(ids: string[], favorite: boolean): void {
  for (const id of ids) patchStats(id, { favorite, favoritedAt: favorite ? Date.now() : null });
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function savePlaylists(playlists: Playlist[]): void {
  set({ playlists });
  window.nocturne.savePlaylists(playlists);
}

export function createPlaylist(name: string, trackIds: string[] = []): Playlist {
  const now = Date.now();
  const playlist: Playlist = { id: newId(), name: name.trim() || 'New playlist', trackIds: trackIds.filter((id) => !isRemoteId(id)), createdAt: now, updatedAt: now };
  savePlaylists([...get().playlists, playlist]);
  return playlist;
}

export function editPlaylist(id: string, change: (p: Playlist) => Partial<Playlist>): void {
  savePlaylists(get().playlists.map((p) => (p.id === id ? { ...p, ...change(p), updatedAt: Date.now() } : p)));
}

export function deletePlaylist(id: string): Playlist | undefined {
  const found = get().playlists.find((p) => p.id === id);
  savePlaylists(get().playlists.filter((p) => p.id !== id));
  return found;
}

export function restorePlaylist(playlist: Playlist): void {
  savePlaylists([...get().playlists, playlist]);
}

export function saveSmartPlaylist(playlist: SmartPlaylist): void {
  const list = get().smartPlaylists;
  const next = list.some((p) => p.id === playlist.id)
    ? list.map((p) => (p.id === playlist.id ? playlist : p))
    : [...list, playlist];
  set({ smartPlaylists: next });
  window.nocturne.saveSmartPlaylists(next);
}

export function deleteSmartPlaylist(id: string): void {
  const next = get().smartPlaylists.filter((p) => p.id !== id);
  set({ smartPlaylists: next });
  window.nocturne.saveSmartPlaylists(next);
}
