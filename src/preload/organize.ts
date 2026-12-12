import { ipcRenderer } from 'electron';
import type { OrganizeApi } from '../shared/organize';

function subscribe<T>(channel: string) {
  return (callback: (payload: T) => void) => {
    const listener = (_event: unknown, payload: T) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

export const organizeApi: OrganizeApi = {
  getData: () => ipcRenderer.invoke('organize:getData'),
  onData: subscribe('organize:data'),

  getEditInfo: (ids) => ipcRenderer.invoke('organize:getEditInfo', ids),
  setEdits: (changes) => ipcRenderer.invoke('organize:setEdits', changes),

  saveCollections: (list) => ipcRenderer.send('organize:saveCollections', list),
  saveLikedAlbums: (list) => ipcRenderer.send('organize:saveLikedAlbums', list),

  hideTracks: (ids) => ipcRenderer.invoke('organize:hide', ids),
  restoreTracks: (ids) => ipcRenderer.invoke('organize:restore', ids),

  logPlay: (id, startedAt, seconds) => ipcRenderer.send('organize:logPlay', id, startedAt, seconds),
  getHistory: () => ipcRenderer.invoke('organize:getHistory'),
  clearHistory: () => ipcRenderer.invoke('organize:clearHistory'),
  undoClearHistory: () => ipcRenderer.invoke('organize:undoClearHistory'),

  exportTracks: (request) => ipcRenderer.invoke('organize:export', request),
  cancelExport: () => ipcRenderer.send('organize:cancelExport'),
  openExportFolder: () => ipcRenderer.send('organize:openExportFolder'),
  onExport: subscribe('organize:export-progress'),

  saveBackup: () => ipcRenderer.invoke('organize:saveBackup'),
  openBackup: () => ipcRenderer.invoke('organize:openBackup'),
  restoreBackup: (token) => ipcRenderer.invoke('organize:restoreBackup', token),
  undoRestore: () => ipcRenderer.invoke('organize:undoRestore'),
};
