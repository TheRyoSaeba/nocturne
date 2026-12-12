import { ipcRenderer, webUtils } from 'electron';
import type { BackdropApi } from '../shared/backdrop';

export const backdropsApi: BackdropApi = {
  pick: () => ipcRenderer.invoke('backdrops:pick'),
  adopt: (file) => {
    const source = webUtils.getPathForFile(file);
    return source ? ipcRenderer.invoke('backdrops:add', source) : Promise.resolve(null);
  },
  has: (id) => ipcRenderer.invoke('backdrops:has', id),
  shown: () => ipcRenderer.invoke('backdrops:shown'),
  onShown: (callback) => {
    const listener = (_event: unknown, shown: boolean) => callback(shown);
    ipcRenderer.on('backdrops:shown', listener);
    return () => {
      ipcRenderer.removeListener('backdrops:shown', listener);
    };
  },
};
