export type CastKind = 'chromecast' | 'dlna';

export interface CastDevice {
  id: string;
  name: string;
  kind: CastKind;
  model: string;
  host: string;
}

export type CastPhase = 'off' | 'connecting' | 'connected';
export type CastPlayState = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering';

export interface CastStatus {
  phase: CastPhase;
  device: CastDevice | null;
  state: CastPlayState;
  trackId: string | null;
  token: number;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  canSetVolume: boolean;
}

export interface CastFailure {
  kind: 'track' | 'unreachable' | 'command' | 'connection';
  message: string;
  deviceId: string | null;
  trackId: string | null;
  token: number;
}

export interface CastEnded {
  trackId: string;
  token: number;
}

export interface CastDevices {
  devices: CastDevice[];
  scanning: boolean;
  network: boolean;
}

export interface CastSnapshot extends CastDevices {
  status: CastStatus;
  remote: RemoteInfo;
}

export interface RemoteTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  artId: string | null;
  duration: number;
}

export interface RemoteQueueEntry extends RemoteTrack {
  uid: number;
}

export interface RemoteState {
  track: RemoteTrack | null;
  playing: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  liked: boolean;
  queue: RemoteQueueEntry[];
  current: number | null;
  output: string | null;
}

export type RemoteCommand =
  | { type: 'toggle' | 'next' | 'prev' | 'shuffle' | 'repeat' | 'like' | 'mute' }
  | { type: 'seek'; position: number }
  | { type: 'volume'; volume: number }
  | { type: 'jump'; uid: number }
  | { type: 'play'; ids: string[]; index: number }
  | { type: 'queue'; id: string; next: boolean };

export interface RemoteInfo {
  enabled: boolean;
  url: string | null;
  qr: string | null;
  clients: number;
  error: string | null;
}

export interface CastApi {
  getSnapshot(): Promise<CastSnapshot>;
  scan(on: boolean): void;
  connect(deviceId: string): Promise<CastStatus>;
  disconnect(): Promise<void>;

  load(trackId: string, startAt: number, autoplay: boolean, token: number): void;
  play(): void;
  pause(): void;
  seek(position: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  stop(): void;

  onDevices(callback: (devices: CastDevices) => void): () => void;
  onStatus(callback: (status: CastStatus) => void): () => void;
  onEnded(callback: (ended: CastEnded) => void): () => void;
  onFailure(callback: (failure: CastFailure) => void): () => void;

  setRemote(enabled: boolean): Promise<RemoteInfo>;
  publishRemoteState(state: RemoteState): void;
  onRemoteInfo(callback: (info: RemoteInfo) => void): () => void;
  onRemoteCommand(callback: (command: RemoteCommand) => void): () => void;
}
