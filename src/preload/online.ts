import { ipcRenderer } from 'electron';
import type { OnlineApi } from '../shared/online';

function subscribe<T>(channel: string) {
  return (callback: (payload: T) => void) => {
    const listener = (_event: unknown, payload: T) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

export const onlineApi: OnlineApi = {
  lyrics: (id, options) => ipcRenderer.invoke('online:lyrics', id, options),
  searchLyrics: (id, query) => ipcRenderer.invoke('online:searchLyrics', id, query),
  previewLyrics: (candidate) => ipcRenderer.invoke('online:previewLyrics', candidate),
  chooseLyrics: (id, candidate) => ipcRenderer.invoke('online:chooseLyrics', id, candidate),
  editLyrics: (id, text) => ipcRenderer.invoke('online:editLyrics', id, text),
  setLyricsOffset: (id, seconds) => ipcRenderer.send('online:setLyricsOffset', id, seconds),
  resetLyrics: (id) => ipcRenderer.invoke('online:resetLyrics', id),
  saveLrc: (id, confirmed) => ipcRenderer.invoke('online:saveLrc', id, confirmed),
  undoLyrics: (id) => ipcRenderer.invoke('online:undoLyrics', id),
  undoSaveLrc: (id) => ipcRenderer.invoke('online:undoSaveLrc', id),

  searchArt: (target, query) => ipcRenderer.invoke('online:searchArt', target, query),
  artPreview: (candidate) => ipcRenderer.invoke('online:artPreview', candidate),
  useArt: (target, candidate) => ipcRenderer.invoke('online:useArt', target, candidate),
  useArtFile: (target) => ipcRenderer.invoke('online:useArtFile', target),
  clearArt: (target) => ipcRenderer.invoke('online:clearArt', target),
  undoArt: (target) => ipcRenderer.invoke('online:undoArt', target),
  undoArtFetch: () => ipcRenderer.invoke('online:undoArtFetch'),
  undoSaveCover: (key) => ipcRenderer.invoke('online:undoSaveCover', key),
  artOverrides: () => ipcRenderer.invoke('online:artOverrides'),
  saveCover: (key, confirmed) => ipcRenderer.invoke('online:saveCover', key, confirmed),
  fetchMissingArt: (auto) => ipcRenderer.send('online:fetchMissingArt', auto),
  cancelArtFetch: () => ipcRenderer.send('online:cancelArtFetch'),
  artProgress: () => ipcRenderer.invoke('online:artProgress'),
  onArtOverrides: subscribe('online:artOverrides'),
  onArtProgress: subscribe('online:artProgress'),
};
