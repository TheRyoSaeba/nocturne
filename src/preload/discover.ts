import { ipcRenderer } from 'electron';
import type { DiscoverApi, StreamEvent } from '../shared/discover';

export const discoverApi: DiscoverApi = {
  charts: (country, genre) => ipcRenderer.invoke('discover:charts', country, genre),
  stations: (genre, country, order) => ipcRenderer.invoke('discover:stations', genre, country, order),
  trending: (genre, period) => ipcRenderer.invoke('discover:trending', genre, period),
  playlists: (genre, period) => ipcRenderer.invoke('discover:playlists', genre, period),
  concerts: (order) => ipcRenderer.invoke('discover:concerts', order),
  search: (words, country) => ipcRenderer.invoke('discover:search', words, country),
  collection: (key) => ipcRenderer.invoke('discover:collection', key),
  shelf: () => ipcRenderer.invoke('discover:shelf'),
  setSaved: (key, saved) => ipcRenderer.invoke('discover:setSaved', key, saved),
  played: (key) => ipcRenderer.invoke('discover:played', key),
  forget: (key) => ipcRenderer.invoke('discover:forget', key),
  why: (key) => ipcRenderer.invoke('discover:why', key),
  release: (key) => ipcRenderer.send('discover:release', key),
  open: (key, where) => ipcRenderer.send('discover:open', key, where),
  about: (link) => ipcRenderer.send('discover:about', link),
  onStream: (callback) => {
    const listener = (_event: unknown, payload: StreamEvent) => callback(payload);
    ipcRenderer.on('discover:stream', listener);
    return () => {
      ipcRenderer.removeListener('discover:stream', listener);
    };
  },
};
