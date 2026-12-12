import { ipcRenderer } from 'electron';
import type { CastApi } from '../shared/cast';

function subscribe<T>(channel: string) {
  return (callback: (payload: T) => void) => {
    const listener = (_event: unknown, payload: T) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

export const castApi: CastApi = {
  getSnapshot: () => ipcRenderer.invoke('cast:snapshot'),
  scan: (on) => ipcRenderer.send('cast:scan', on),
  connect: (deviceId) => ipcRenderer.invoke('cast:connect', deviceId),
  disconnect: () => ipcRenderer.invoke('cast:disconnect'),

  load: (trackId, startAt, autoplay, token) => ipcRenderer.send('cast:load', trackId, startAt, autoplay, token),
  play: () => ipcRenderer.send('cast:play'),
  pause: () => ipcRenderer.send('cast:pause'),
  seek: (position) => ipcRenderer.send('cast:seek', position),
  setVolume: (volume) => ipcRenderer.send('cast:volume', volume),
  setMuted: (muted) => ipcRenderer.send('cast:mute', muted),
  stop: () => ipcRenderer.send('cast:stop'),

  onDevices: subscribe('cast:devices'),
  onStatus: subscribe('cast:status'),
  onEnded: subscribe('cast:ended'),
  onFailure: subscribe('cast:failure'),

  setRemote: (enabled) => ipcRenderer.invoke('cast:setRemote', enabled),
  publishRemoteState: (state) => ipcRenderer.send('cast:remoteState', state),
  onRemoteInfo: subscribe('cast:remoteInfo'),
  onRemoteCommand: subscribe('cast:remoteCommand'),
};
