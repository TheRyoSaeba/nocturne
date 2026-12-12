import { contextBridge, ipcRenderer } from 'electron';
import type { CardApi, CardState } from '../shared/types';

const api: CardApi = {
  onState: (callback) => {
    ipcRenderer.on('card', (_event, state: CardState) => callback(state));
  },
  command: (command) => ipcRenderer.send('card:command', command),
  open: () => ipcRenderer.send('card:open'),
  dismiss: () => ipcRenderer.send('card:dismiss'),
  hover: (hovered) => ipcRenderer.send('card:hover', hovered),
};

contextBridge.exposeInMainWorld('card', api);
