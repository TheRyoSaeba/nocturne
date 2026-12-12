import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import type {
  EditChange, ExportProgress, ExportRequest, ExportStart, HistoryTrack, OpenBackupResult, PlayRecord, RestoreResult,
  SaveBackupResult,
} from '../../shared/organize';
import type { Track } from '../../shared/types';
import type { Library } from '../library';
import { applyBackup, countBackup, createBackup, parseBackup, type BackupFile } from './backup';
import { planExport, runExport, type ExportCounts } from './export';

export interface OrganizeDialogs {
  pickExportFolder(): Promise<string | null>;
  saveBackupPath(suggestedName: string): Promise<string | null>;
  openBackupPath(): Promise<string | null>;
  openFolder(folder: string): void;
}

export interface OrganizeHost {
  library: Library;
  handle: <A extends unknown[], R>(channel: string, fn: (...args: A) => R) => void;
  listen: <A extends unknown[]>(channel: string, fn: (...args: A) => void) => void;
  send: (channel: string, payload?: unknown) => void;
  window: () => BrowserWindow | null;
  dialogs?: OrganizeDialogs;
  coverFor?: (track: Track) => string | null;
  extras?: { save(): Promise<unknown>; restore(data: unknown): Promise<void> };
}

function electronDialogs(window: () => BrowserWindow | null): OrganizeDialogs {
  const filters = [{ name: 'Nocturne backup', extensions: ['json'] }];
  return {
    async pickExportFolder() {
      const result = await dialog.showOpenDialog(window()!, {
        title: 'Export copies to a folder',
        buttonLabel: 'Export here',
        properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
      });
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
    async saveBackupPath(name) {
      const result = await dialog.showSaveDialog(window()!, {
        title: 'Back up your library data',
        defaultPath: path.join(app.getPath('documents'), name),
        filters,
      });
      return result.canceled ? null : result.filePath || null;
    },
    async openBackupPath() {
      const result = await dialog.showOpenDialog(window()!, {
        title: 'Restore from a backup', properties: ['openFile'], filters,
      });
      return result.canceled ? null : result.filePaths[0] ?? null;
    },
    openFolder: (folder) => void shell.openPath(folder),
  };
}

const idList = (value: unknown): string[] =>
  (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

const MAX_BACKUP_BYTES = 256 * 1024 * 1024;

async function safetyCopy(library: Library, build: () => Promise<unknown>): Promise<string> {
  const folder = path.join(library.dataDir, 'backups');
  await fs.mkdir(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(folder, `before-restore-${stamp}.json`);
  await fs.writeFile(file, JSON.stringify(await build()));
  const old = (await fs.readdir(folder)).filter((n) => n.startsWith('before-restore-')).sort().slice(0, -5);
  await Promise.all(old.map((n) => fs.rm(path.join(folder, n), { force: true })));
  return file;
}

export function registerOrganize(host: OrganizeHost): void {
  const { library, handle, listen, send } = host;
  const dialogs = host.dialogs ?? electronDialogs(host.window);

  library.on('organize', (data) => send('organize:data', data));

  handle('organize:getData', () => library.organizeData());
  handle('organize:getEditInfo', (ids: unknown) => library.editInfo(idList(ids)));
  handle('organize:setEdits', (changes: EditChange[]) => (Array.isArray(changes) ? library.setEdits(changes) : 0));
  listen('organize:saveCollections', (list: unknown) => library.organize.setCollections(list));
  listen('organize:saveLikedAlbums', (list: unknown) => library.organize.setLikedAlbums(list));
  handle('organize:hide', (ids: unknown) => library.hideTracks(idList(ids)));
  handle('organize:restore', (ids: unknown) => library.restoreTracks(idList(ids)));

  let cleared: { plays: PlayRecord[]; songs: Record<string, HistoryTrack> } | null = null;

  listen('organize:logPlay', (id: string, at: number, seconds: number) => library.logPlay(id, at, seconds));
  handle('organize:getHistory', () => ({ ...library.historyData(), canUndoClear: cleared !== null }));
  handle('organize:clearHistory', () => {
    const plays = library.history.plays();
    if (!plays.length) return;
    cleared = {
      plays: [...(cleared?.plays ?? []), ...plays],
      songs: { ...cleared?.songs, ...library.history.allSongs() },
    };
    library.history.clear();
  });
  handle('organize:undoClearHistory', () => {
    if (!cleared) return;
    library.history.replace(
      [...cleared.plays, ...library.history.plays()],
      { ...cleared.songs, ...library.history.allSongs() },
    );
    cleared = null;
  });

  let job: AbortController | null = null;
  let busy = false;
  let exportFolder: string | null = null;

  handle('organize:export', async (request: ExportRequest): Promise<ExportStart> => {
    if (busy) return { started: false, reason: 'busy' };
    const items = planExport(idList(request?.ids), library);
    if (host.coverFor) {
      for (const item of items) item.artId = host.coverFor(library.get(item.id)!);
    }
    if (!items.length) return { started: false, reason: 'empty' };
    busy = true;
    const folder = await dialogs.pickExportFolder().catch(() => null);
    if (!folder) {
      busy = false;
      return { started: false, reason: 'cancelled' };
    }
    exportFolder = folder;
    const controller = new AbortController();
    job = controller;

    let sent = 0;
    let last: ExportCounts = {
      done: 0, total: items.length, bytes: 0, totalBytes: 0, copied: 0, skipped: 0, failed: 0, current: '',
    };
    const progress = (state: ExportProgress['state'], counts: ExportCounts, error?: string) => {
      const message: ExportProgress = { ...counts, state, folder, error };
      send('organize:export-progress', message);
    };
    progress('running', last);
    void runExport({
      items,
      destination: folder,
      playlistName: String(request.name ?? 'Playlist').slice(0, 120),
      artDir: library.artDir,
      signal: controller.signal,
      onProgress: (counts) => {
        last = counts;
        const now = Date.now();
        if (now - sent < 80) return;
        sent = now;
        progress('running', counts);
      },
    }).then(
      (result) => {
        const { cancelled, playlist: _playlist, error, ...counts } = result;
        const state = cancelled ? 'cancelled' : counts.failed && !counts.copied && !counts.skipped ? 'failed' : 'done';
        progress(state, counts, error);
      },
      (error: Error) => progress('failed', last, error.message),
    ).finally(() => {
      busy = false;
      job = null;
    });
    return { started: true };
  });

  listen('organize:cancelExport', () => job?.abort());
  listen('organize:openExportFolder', () => { if (exportFolder) dialogs.openFolder(exportFolder); });

  let pending: { token: string; backup: BackupFile } | null = null;
  let before: string | null = null;

  const restore = async (backup: BackupFile, safetyFile: string): Promise<RestoreResult> => {
    const { missingFolders } = await applyBackup(library, backup);
    await host.extras?.restore(backup.data.online);
    cleared = null;
    return { counts: countBackup(backup.data), missingFolders, safetyFile };
  };

  const fullBackup = async () => {
    const file = createBackup(library, app.getVersion());
    file.data.online = await host.extras?.save();
    return file;
  };

  handle('organize:saveBackup', async (): Promise<SaveBackupResult> => {
    const today = new Date();
    const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const file = await dialogs.saveBackupPath(`Nocturne backup ${stamp}.json`);
    if (!file) return null;
    try {
      const temp = `${file}.tmp`;
      await fs.writeFile(temp, JSON.stringify(await fullBackup(), null, 1));
      await fs.rename(temp, file);
      return { path: file };
    } catch {
      return { error: 'Couldn’t write the backup there. Try another folder' };
    }
  });

  handle('organize:openBackup', async (): Promise<OpenBackupResult> => {
    pending = null;
    const file = await dialogs.openBackupPath();
    if (!file) return null;
    let text: string;
    try {
      if ((await fs.stat(file)).size > MAX_BACKUP_BYTES) return { error: 'That file is too large to be a backup' };
      text = await fs.readFile(file, 'utf8');
    } catch {
      return { error: 'Couldn’t read that file. Check it is still there and try again' };
    }
    const parsed = parseBackup(text);
    if ('error' in parsed) return parsed;
    pending = { token: randomUUID(), backup: parsed.backup };
    return {
      token: pending.token,
      createdAt: parsed.backup.createdAt,
      appVersion: parsed.backup.appVersion,
      counts: countBackup(parsed.backup.data),
      dropped: parsed.dropped,
    };
  });

  handle('organize:restoreBackup', async (token: string): Promise<RestoreResult> => {
    if (!pending || pending.token !== token) return { error: 'Choose the backup file again' };
    const { backup } = pending;
    pending = null;
    try {
      const safetyFile = await safetyCopy(library, fullBackup);
      before = safetyFile;
      return await restore(backup, safetyFile);
    } catch (error) {
      console.error('Restore failed', error);
      return { error: 'The restore did not finish. Try it again' };
    }
  });

  handle('organize:undoRestore', async (): Promise<RestoreResult> => {
    if (!before) return { error: 'There is no restore to undo' };
    try {
      const parsed = parseBackup(await fs.readFile(before, 'utf8'));
      if ('error' in parsed) return parsed;
      const result = await restore(parsed.backup, before);
      before = null;
      return result;
    } catch (error) {
      console.error('Undo of restore failed', error);
      return { error: 'Couldn’t undo the restore' };
    }
  });
}
