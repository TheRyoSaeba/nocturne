import { DEFAULT_BACKDROP, type BackdropApi, type BackdropSettings } from './backdrop';
import type { AnalysisApi } from './analysis';
import type { CastApi } from './cast';
import type { DiscoverApi } from './discover';
import { DEFAULT_DSP, type DspSettings } from './dsp';
import { DEFAULT_ONLINE, type OnlineApi, type OnlineSettings } from './online';
import type { OrganizeApi } from './organize';

export type Playable = 'native' | 'transcode';

export interface Track {
  id: string;
  path: string;
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  albumKey: string;
  genres: string[];
  composer: string | null;
  year: number | null;
  trackNo: number | null;
  discNo: number | null;
  duration: number;
  bitrate: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  channels: number | null;
  codec: string;
  lossless: boolean;
  ext: string;
  size: number;
  mtime: number;
  addedAt: number;
  artId: string | null;
  rgTrackGain: number | null;
  rgTrackPeak: number | null;
  rgAlbumGain: number | null;
  rgAlbumPeak: number | null;
  playable: Playable;
  missing?: boolean;
  loose?: boolean;
}

export interface TrackStats {
  playCount: number;
  skipCount: number;
  lastPlayedAt: number | null;
  favorite: boolean;
  favoritedAt: number | null;
  rating: number;
  resumeAt?: number;
}

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type RuleField =
  | 'title'
  | 'artist'
  | 'album'
  | 'genre'
  | 'composer'
  | 'year'
  | 'playCount'
  | 'rating'
  | 'duration'
  | 'favorite'
  | 'lossless'
  | 'format'
  | 'addedAt'
  | 'lastPlayedAt'
  | 'path';

export type RuleOp = 'contains' | 'notContains' | 'is' | 'isNot' | 'gt' | 'lt' | 'inLast' | 'notInLast';

export interface SmartRule {
  field: RuleField;
  op: RuleOp;
  value: string;
}

export type SortKey =
  | 'title'
  | 'artist'
  | 'album'
  | 'year'
  | 'duration'
  | 'addedAt'
  | 'lastPlayedAt'
  | 'playCount'
  | 'rating'
  | 'random';

export interface SmartPlaylist {
  id: string;
  name: string;
  match: 'all' | 'any';
  rules: SmartRule[];
  sort: SortKey;
  sortDir: 'asc' | 'desc';
  limit: number | null;
  createdAt: number;
}

export type RepeatMode = 'off' | 'all' | 'one';
export type ReplayGainMode = 'off' | 'track' | 'album' | 'auto';
export type ThemeMode = 'dark' | 'light' | 'system';
export type VisualizerStyle = 'vinyl' | 'dust' | 'bars' | 'wave' | 'ring' | 'vu' | 'spectrogram';
export type ToastMode = 'off' | 'change' | 'always';

export interface EqPreset {
  name: string;
  preamp: number;
  gains: number[];
}

export interface Settings {
  theme: ThemeMode;
  accentFromArtwork: boolean;
  accent: string;
  crossfade: number;
  gapless: boolean;
  autoMix: boolean;
  replayGain: ReplayGainMode;
  eqEnabled: boolean;
  eqPreamp: number;
  eqGains: number[];
  eqPresetName: string;
  eqCustomPresets: EqPreset[];
  outputDeviceId: string;
  closeToTray: boolean;
  resumeOnLaunch: boolean;
  visualizer: VisualizerStyle;
  toast: ToastMode;
  globalHotkeys: boolean;
  resumeLong: boolean;
  splash: boolean;
  dsp: DspSettings;
  online: OnlineSettings;
  showWaveform: boolean;
  watchFolders: boolean;
  compactRows: boolean;
  backdrop: BackdropSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accentFromArtwork: true,
  accent: '#8b6cff',
  crossfade: 0,
  gapless: true,
  autoMix: false,
  replayGain: 'auto',
  eqEnabled: false,
  eqPreamp: 0,
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  eqPresetName: 'Flat',
  eqCustomPresets: [],
  outputDeviceId: '',
  closeToTray: false,
  resumeOnLaunch: true,
  visualizer: 'dust',
  toast: 'off',
  globalHotkeys: false,
  resumeLong: true,
  splash: true,
  dsp: DEFAULT_DSP,
  online: DEFAULT_ONLINE,
  showWaveform: true,
  watchFolders: true,
  compactRows: false,
  backdrop: DEFAULT_BACKDROP,
};

export interface Session {
  queue: { id: string; order: number }[];
  index: number;
  position: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted: boolean;
  rate: number;
}

export interface FolderInfo {
  path: string;
  available: boolean;
}

export interface ScanStatus {
  scanning: boolean;
  found: number;
  processed: number;
  added: number;
  updated: number;
  removed: number;
  errors: number;
  current: string;
}

export interface Snapshot {
  tracks: Track[];
  stats: Record<string, TrackStats>;
  playlists: Playlist[];
  smartPlaylists: SmartPlaylist[];
  settings: Settings;
  session: Session | null;
  folders: FolderInfo[];
  scan: ScanStatus;
  ffmpeg: boolean;
  version: string;
  openIds: string[];
}

export interface LibraryDelta {
  upsert: Track[];
  remove: string[];
}

export interface Lyrics {
  synced: { time: number; text: string }[] | null;
  plain: string | null;
  source: 'lrc' | 'embedded' | null;
}

export type PlayerCommand = 'toggle' | 'next' | 'prev' | 'volumeUp' | 'volumeDown' | 'like';

export interface NowPlayingInfo {
  title: string;
  artist: string;
  playing: boolean;
  hasTrack: boolean;
  trackId: string;
  artId: string | null;
  position: number;
  duration: number;
  rate: number;
}

export type CardState = NowPlayingInfo & { visible: boolean };

export interface CardApi {
  onState(callback: (state: CardState) => void): void;
  command(command: PlayerCommand): void;
  open(): void;
  dismiss(): void;
  hover(hovered: boolean): void;
}

export interface Api {
  alarm: import('./alarm').AlarmApi;
  cast: CastApi;
  online: OnlineApi;
  organize: OrganizeApi;
  analysis: AnalysisApi;
  backdrops: BackdropApi;
  discover: DiscoverApi;

  getSnapshot(): Promise<Snapshot>;

  pickFolders(): Promise<void>;
  addMusicFolder(): Promise<void>;
  pickFiles(): Promise<string[]>;
  addPaths(paths: string[]): Promise<string[]>;
  removeFolder(path: string): Promise<void>;
  rescan(full?: boolean): Promise<void>;

  setStats(id: string, patch: Partial<TrackStats>): void;
  savePlaylists(playlists: Playlist[]): void;
  saveSmartPlaylists(playlists: SmartPlaylist[]): void;
  saveSettings(settings: Settings): void;
  saveSession(session: Session): void;

  importPlaylist(): Promise<{ name: string; trackIds: string[]; missing: number } | null>;
  exportPlaylist(name: string, trackIds: string[]): Promise<boolean>;
  setHotkeys(enabled: boolean): Promise<string[]>;
  saveImage(name: string, png: Uint8Array): Promise<boolean>;

  getLyrics(trackId: string): Promise<Lyrics>;
  getWaveform(trackId: string): Promise<number[] | null>;
  saveWaveform(trackId: string, peaks: number[]): void;

  showInFolder(trackId: string): void;
  openFolder(path: string): void;

  windowControl(action: 'minimize' | 'maximize' | 'close' | 'quit' | 'fullscreen' | 'windowed'): void;
  setMiniMode(mini: boolean): void;
  setThemeBackground(color: string): void;
  setNowPlaying(info: NowPlayingInfo): void;

  pathForFile(file: File): string;

  onLibraryDelta(cb: (delta: LibraryDelta) => void): () => void;
  onScanStatus(cb: (status: ScanStatus) => void): () => void;
  onFolders(cb: (folders: FolderInfo[]) => void): () => void;
  onCommand(cb: (cmd: PlayerCommand) => void): () => void;
  onOpenTracks(cb: (ids: string[]) => void): () => void;
  onMaximized(cb: (maximized: boolean) => void): () => void;
  onFlush(cb: () => void): () => void;
}
