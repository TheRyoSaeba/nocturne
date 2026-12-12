import { ipcRenderer } from 'electron';
import type { AlarmApi, AlarmState } from '../shared/alarm';

export const alarmApi: AlarmApi = {
  get: () => ipcRenderer.invoke('alarm:get'),
  onState: (callback) => {
    const listener = (_event: unknown, state: AlarmState) => callback(state);
    ipcRenderer.on('alarm:state', listener);
    return () => {
      ipcRenderer.removeListener('alarm:state', listener);
    };
  },
  save: (alarms, keepAwake) => ipcRenderer.invoke('alarm:save', alarms, keepAwake),
  snooze: () => ipcRenderer.send('alarm:snooze'),
  stop: () => ipcRenderer.send('alarm:stop'),
  seen: () => ipcRenderer.send('alarm:seen'),
};
