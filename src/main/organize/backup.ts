import fs from 'node:fs';
import path from 'node:path';
import type { BackupCounts, HistoryTrack, PlayRecord } from '../../shared/organize';
import type { Playlist, Settings, SmartPlaylist, TrackStats } from '../../shared/types';
import type { Library } from '../library';
import { cleanOrganize, type OrganizeFile } from './store';
import {
  cleanHistoryTrack, cleanId, cleanPlay, cleanPlaylist, cleanSettings, cleanSmart, cleanStats, cleanText, isRecord,
} from './validate';

export interface BackupData {
  stats: Record<string, TrackStats>;
  playlists: Playlist[];
  smartPlaylists: SmartPlaylist[];
  settings: Settings;
  organize: OrganizeFile;
  history: { plays: PlayRecord[]; songs: Record<string, HistoryTrack> };
  folders: string[];
  looseFiles: string[];
  online?: unknown;
}

export interface BackupFile {
  app: 'nocturne';
  kind: 'backup';
  version: 1;
  createdAt: number;
  appVersion: string;
  data: BackupData;
}

export function createBackup(library: Library, appVersion: string): BackupFile {
  const user = library.userData();
  const data: BackupData = {
    stats: user.stats,
    playlists: user.playlists,
    smartPlaylists: user.smartPlaylists,
    settings: library.settings,
    organize: library.organize.data,
    history: { plays: library.history.plays(), songs: library.history.allSongs() },
    folders: library.folders().map((f) => f.path),
    looseFiles: library.fileTracks().filter((t) => t.loose).map((t) => t.path),
  };
  return { app: 'nocturne', kind: 'backup', version: 1, createdAt: Date.now(), appVersion, data: structuredClone(data) };
}

export function countBackup(data: BackupData): BackupCounts {
  return {
    playlists: data.playlists.length,
    smartPlaylists: data.smartPlaylists.length,
    stats: Object.values(data.stats).filter((s) => s.favorite || s.rating || s.playCount).length,
    edits: Object.keys(data.organize.edits).length,
    collections: data.organize.collections.length,
    likedAlbums: data.organize.likedAlbums.length,
    plays: data.history.plays.length,
    hidden: Object.keys(data.organize.hidden).length,
  };
}

const isLocalPath = (p: string) => path.isAbsolute(p) && !/^[\\/]{2}/.test(p);

export function parseBackup(text: string): { backup: BackupFile; dropped: number } | { error: string } {
  let file: unknown;
  try {
    file = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { error: 'That file is damaged or is not a backup. Choose one saved with Back up' };
  }
  if (!isRecord(file) || file.app !== 'nocturne' || file.kind !== 'backup') {
    return { error: 'That file is not a Nocturne backup. Choose one saved with Back up' };
  }
  if (typeof file.version !== 'number' || file.version > 1) {
    return { error: 'That backup was made by a newer version of Nocturne. Update Nocturne, then restore' };
  }
  const data = file.data;
  const complete = isRecord(data)
    && isRecord(data.stats) && Array.isArray(data.playlists) && Array.isArray(data.smartPlaylists)
    && isRecord(data.settings) && isRecord(data.organize)
    && isRecord(data.history) && Array.isArray(data.history.plays);
  if (!complete) return { error: 'That backup is incomplete. Choose another one' };

  let dropped = 0;
  const list = <T>(source: unknown[], clean: (v: unknown) => T | null): T[] => source.flatMap((entry) => {
    const good = clean(entry);
    if (good === null) dropped++;
    return good === null ? [] : [good];
  });
  const record = <T>(source: unknown, clean: (v: unknown) => T | null): Record<string, T> => Object.fromEntries(
    Object.entries(isRecord(source) ? source : {}).flatMap(([id, entry]) => {
      const good = cleanId(id) ? clean(entry) : null;
      if (good === null) dropped++;
      return good === null ? [] : [[id, good] as const];
    }),
  );
  const paths = (source: unknown) => list(Array.isArray(source) ? source : [], (v) => cleanText(v, 4000) || null);

  const raw = data as Record<string, unknown> & { history: Record<string, unknown> };
  const organize = cleanOrganize(raw.organize);
  dropped += organize.dropped;
  return {
    backup: {
      app: 'nocturne',
      kind: 'backup',
      version: 1,
      createdAt: typeof file.createdAt === 'number' ? file.createdAt : 0,
      appVersion: cleanText(file.appVersion, 40) ?? '',
      data: {
        stats: record(raw.stats, cleanStats),
        playlists: list(raw.playlists as unknown[], cleanPlaylist),
        smartPlaylists: list(raw.smartPlaylists as unknown[], cleanSmart),
        settings: cleanSettings(raw.settings)!,
        organize: organize.data,
        history: {
          plays: list(raw.history.plays as unknown[], cleanPlay),
          songs: record(raw.history.songs, cleanHistoryTrack),
        },
        folders: paths(raw.folders),
        looseFiles: paths(raw.looseFiles),
        ...(isRecord(raw.online) ? { online: raw.online } : {}),
      },
    },
    dropped,
  };
}

export async function applyBackup(library: Library, backup: BackupFile): Promise<{ missingFolders: string[] }> {
  const { data } = backup;
  library.replaceUserData({ stats: data.stats, playlists: data.playlists, smartPlaylists: data.smartPlaylists });
  library.setSettings(data.settings);
  library.organize.replace(structuredClone(data.organize));
  library.history.replace(data.history.plays, data.history.songs);

  const usable = (p: string) => isLocalPath(p) && fs.existsSync(p);
  const missingFolders = data.folders.filter((f) => !usable(f));
  const folders = data.folders.filter(usable);
  const known = new Set(library.folders().map((f) => f.path.toLowerCase()));
  const fresh = folders.filter((f) => !known.has(f.toLowerCase()));
  if (fresh.length) library.addFolders(fresh);
  const hiddenPaths = new Set(Object.values(data.organize.hidden).map((h) => h.path.toLowerCase()));
  const loose = data.looseFiles.filter((f) => usable(f) && !hiddenPaths.has(f.toLowerCase()));
  if (loose.length) await library.addFiles(loose);
  library.refresh();
  library.flush();
  return { missingFolders };
}
