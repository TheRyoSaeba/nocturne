import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Api } from '../shared/types';
import { backdropsApi } from './backdrops';
import { analysisApi } from './analysis';
import { castApi } from './cast';
import { discoverApi } from './discover';
import { onlineApi } from './online';
import { organizeApi } from './organize';
import { alarmApi } from './alarm';

function subscribe<T>(channel: string) {
  return (callback: (payload: T) => void) => {
    const listener = (_event: unknown, payload: T) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

const api: Api = {
  cast: castApi,
  online: onlineApi,
  organize: organizeApi,
  analysis: analysisApi,
  alarm: alarmApi,
  backdrops: backdropsApi,
  discover: discoverApi,
  getSnapshot: () => ipcRenderer.invoke('snapshot'),

  pickFolders: () => ipcRenderer.invoke('pickFolders'),
  addMusicFolder: () => ipcRenderer.invoke('addMusicFolder'),
  pickFiles: () => ipcRenderer.invoke('pickFiles'),
  addPaths: (paths) => ipcRenderer.invoke('addPaths', paths),
  removeFolder: (path) => ipcRenderer.invoke('removeFolder', path),
  rescan: (full) => ipcRenderer.invoke('rescan', full),

  setStats: (id, patch) => ipcRenderer.send('setStats', id, patch),
  savePlaylists: (list) => ipcRenderer.send('savePlaylists', list),
  saveSmartPlaylists: (list) => ipcRenderer.send('saveSmartPlaylists', list),
  saveSettings: (settings) => ipcRenderer.send('saveSettings', settings),
  saveSession: (session) => ipcRenderer.send('saveSession', session),

  importPlaylist: () => ipcRenderer.invoke('importPlaylist'),
  exportPlaylist: (name, ids) => ipcRenderer.invoke('exportPlaylist', name, ids),
  setHotkeys: (enabled) => ipcRenderer.invoke('setHotkeys', enabled),
  saveImage: (name, png) => ipcRenderer.invoke('saveImage', name, png),

  getLyrics: (id) => ipcRenderer.invoke('getLyrics', id),
  getWaveform: (id) => ipcRenderer.invoke('getWaveform', id),
  saveWaveform: (id, peaks) => ipcRenderer.send('saveWaveform', id, peaks),

  showInFolder: (id) => ipcRenderer.send('showInFolder', id),
  openFolder: (path) => ipcRenderer.send('openFolder', path),

  windowControl: (action) => ipcRenderer.send('windowControl', action),
  setMiniMode: (mini) => ipcRenderer.send('setMiniMode', mini),
  setThemeBackground: (color) => ipcRenderer.send('setThemeBackground', color),
  setNowPlaying: (info) => ipcRenderer.send('setNowPlaying', info),

  pathForFile: (file) => webUtils.getPathForFile(file),

  onLibraryDelta: subscribe('delta'),
  onScanStatus: subscribe('scan'),
  onFolders: subscribe('folders'),
  onCommand: subscribe('command'),
  onOpenTracks: subscribe('openTracks'),
  onMaximized: subscribe('maximized'),
  onFlush: subscribe('flush'),
};

contextBridge.exposeInMainWorld('nocturne', api);
