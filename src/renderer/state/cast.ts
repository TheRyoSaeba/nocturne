import { create } from 'zustand';
import type {
  CastDevice, CastEnded, CastFailure, CastPlayState, CastStatus, RemoteCommand, RemoteInfo,
  RemoteState, RemoteTrack,
} from '../../shared/cast';
import type { AudioEngine, Cue, EngineHandlers } from '../audio/engine';
import { isRemoteId } from '../lib/remote';
import { setFavorite, useLibrary } from './library';
import { toast } from './ui';

export type Output = Pick<AudioEngine, 'trackId' | 'position' | 'playing' | 'load' | 'play' | 'pause' | 'stop' | 'seek' | 'setVolume'>;

interface PlayerView {
  queue: { uid: number; id: string }[];
  index: number;
  playing: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
}

export interface CastPlayer {
  engine: AudioEngine;
  handlers: EngineHandlers;
  skip(): void;
  cue(id: string): Cue;
  refreshNext(): void;
  store: {
    getState(): PlayerView;
    setState(patch: Partial<Pick<PlayerView, 'playing' | 'position' | 'volume' | 'muted'>>): void;
    subscribe(listener: () => void): () => void;
  };
  actions: {
    toggle(): void;
    next(): void;
    prev(): void;
    seek(position: number): void;
    setVolume(volume: number): void;
    toggleMute(): void;
    toggleShuffle(): void;
    cycleRepeat(): void;
    jumpTo(index: number): void;
    playTracks(ids: string[], startAt: number): void;
    playNext(ids: string[]): void;
    addToQueue(ids: string[]): void;
  };
}

const OFF: CastStatus = {
  phase: 'off', device: null, state: 'idle', trackId: null, token: 0, position: 0, duration: 0,
  volume: 0, muted: false, canSetVolume: false,
};

export type CastTab = 'devices' | 'remote';

export interface CastProblem {
  kind: 'connection' | 'unreachable';
  message: string;
  deviceId: string | null;
}

interface CastState {
  open: boolean;
  tab: CastTab;
  scanning: boolean;
  network: boolean;
  devices: CastDevice[];
  status: CastStatus;
  connecting: string | null;
  problem: CastProblem | null;
  remote: RemoteInfo;
}

export const useCast = create<CastState>(() => ({
  open: false,
  tab: 'devices',
  scanning: false,
  network: true,
  devices: [],
  status: OFF,
  connecting: null,
  problem: null,
  remote: { enabled: false, url: null, qr: null, clients: 0, error: null },
}));

const api = () => window.nocturne?.cast;

let player: CastPlayer | null = null;
let local: { volume: number; muted: boolean } | null = null;
let switching = false;
let attempts = 0;
let moving: { id: string | undefined; at: number } | null = null;
let resumeHere = false;

export const casting = (): boolean => local !== null;

export const localVolume = () => local;

export function whenLocal(handlers: EngineHandlers): EngineHandlers {
  return {
    onTime: (position, duration) => { if (!local) handlers.onTime(position, duration); },
    onPlaying: (playing) => { if (!local) handlers.onPlaying(playing); },
    onAdvance: () => { if (!local) handlers.onAdvance(); },
    onEnded: () => { if (!local) handlers.onEnded(); },
    onError: (id) => { if (!local) handlers.onError(id); },
  };
}

const HOLD = 2000;

class CastDeck implements Output {
  private id: string | null = null;
  private token = 0;
  private wanted = false;
  private phase: CastPlayState = 'idle';
  private base = 0;
  private since = 0;
  private length = 0;
  private muted = false;
  private stateHold = 0;
  private positionHold = 0;
  private volumeHold = 0;
  private nextVolume: number | null = null;
  private volumeTimer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;

  get trackId(): string | null {
    return this.id;
  }

  get playing(): boolean {
    return this.wanted;
  }

  get position(): number {
    if (!this.wanted || this.phase !== 'playing') return this.base;
    const at = this.base + (Date.now() - this.since) / 1000;
    return this.length ? Math.min(at, this.length) : at;
  }

  private mark(position: number): void {
    this.base = Math.max(0, position);
    this.since = Date.now();
  }

  private report(): void {
    player?.handlers.onTime(this.position, this.length);
  }

  load(cue: Cue, startAt: number, autoplay: boolean): void {
    this.id = cue.id;
    this.token++;
    this.wanted = autoplay;
    this.phase = 'loading';
    this.length = useLibrary.getState().tracks.get(cue.id)?.duration ?? 0;
    this.mark(startAt);
    this.positionHold = 0;
    this.stateHold = Date.now() + HOLD;
    api().load(cue.id, startAt, autoplay, this.token);
    player?.handlers.onPlaying(autoplay);
    const token = this.token;
    queueMicrotask(() => { if (token === this.token) this.report(); });
  }

  play(): void {
    if (!this.id) return;
    if (this.phase === 'idle') {
      this.load({ id: this.id, gain: 1 }, this.length && this.base >= this.length - 1 ? 0 : this.base, true);
      return;
    }
    this.wanted = true;
    this.mark(this.base);
    this.stateHold = Date.now() + HOLD;
    api().play();
    player?.handlers.onPlaying(true);
  }

  pause(): void {
    if (!this.wanted) return;
    this.mark(this.position);
    this.wanted = false;
    this.stateHold = Date.now() + HOLD;
    api().pause();
    player?.handlers.onPlaying(false);
    this.report();
  }

  stop(): void {
    if (this.id) api().stop();
    this.clear();
    player?.handlers.onPlaying(false);
    player?.handlers.onTime(0, 0);
  }

  seek(time: number): void {
    if (!this.id) return;
    const target = Math.max(0, this.length ? Math.min(time, this.length - 0.5) : time);
    this.mark(target);
    if (this.phase !== 'idle') {
      this.positionHold = Date.now() + HOLD;
      api().seek(target);
    }
    this.report();
  }

  setVolume(volume: number, muted: boolean): void {
    this.volumeHold = Date.now() + 2500;
    if (muted !== this.muted) {
      this.muted = muted;
      api().setMuted(muted);
    }
    if (muted) return;
    this.nextVolume = Math.min(1, Math.max(0, volume));
    if (!this.volumeTimer) this.sendVolume();
  }

  private sendVolume(): void {
    this.volumeTimer = null;
    if (this.nextVolume === null) return;
    api().setVolume(this.nextVolume);
    this.nextVolume = null;
    this.volumeTimer = setTimeout(() => this.sendVolume(), 120);
  }

  adopt(status: CastStatus): void {
    this.muted = status.muted;
    this.volumeHold = 0;
    this.ticker ??= setInterval(() => {
      if (this.wanted && this.phase === 'playing') this.report();
    }, 250);
  }

  release(): void {
    if (this.ticker) clearInterval(this.ticker);
    if (this.volumeTimer) clearTimeout(this.volumeTimer);
    this.ticker = this.volumeTimer = null;
    this.nextVolume = null;
    this.clear();
  }

  private clear(): void {
    this.id = null;
    this.token++;
    this.wanted = false;
    this.phase = 'idle';
    this.length = 0;
    this.mark(0);
  }

  status(status: CastStatus): void {
    if (!player) return;
    const now = Date.now();
    if (now > this.volumeHold) {
      const { volume } = player.store.getState();
      if (Math.abs(status.volume - volume) > 0.01 || status.muted !== this.muted) {
        this.muted = status.muted;
        player.store.setState({ volume: status.volume, muted: status.muted });
      }
    }
    if (!this.id || status.token !== this.token) return;
    if (status.duration > 0) this.length = status.duration;
    if (status.state === 'loading') {
      this.phase = 'loading';
      return;
    }
    const before = this.phase;
    const mine = this.position;
    this.phase = status.state;

    if (status.state === 'idle') {
      if (this.wanted && (before === 'playing' || before === 'paused' || before === 'buffering')) {
        this.wanted = false;
        this.mark(status.position);
        player.handlers.onPlaying(false);
        this.report();
      }
      return;
    }
    if (now > this.positionHold) {
      if (status.state !== 'playing' || before !== 'playing' || Math.abs(status.position - mine) > 1.2) this.mark(status.position);
      else this.mark(mine);
    } else {
      this.mark(mine);
    }
    if (now > this.stateHold && status.state === 'playing' && !this.wanted) {
      this.wanted = true;
      player.handlers.onPlaying(true);
    } else if (now > this.stateHold && status.state === 'paused' && this.wanted) {
      this.wanted = false;
      player.handlers.onPlaying(false);
    }
    this.report();
  }

  ended(ended: CastEnded): void {
    if (!this.id || ended.token !== this.token) return;
    this.mark(this.length);
    this.report();
    this.wanted = false;
    this.phase = 'idle';
    player?.handlers.onPlaying(false);
    player?.handlers.onEnded();
  }

  failed(failure: CastFailure): boolean {
    if (!this.id || failure.token !== this.token) return false;
    this.wanted = false;
    this.phase = 'idle';
    player?.handlers.onPlaying(false);
    return true;
  }
}

export const castDeck = new CastDeck();

function currentId(): string | undefined {
  const s = player?.store.getState();
  return s?.queue[s.index]?.id;
}

function takeOver(status: CastStatus): void {
  if (!player) return;
  const { engine, store } = player;
  const state = store.getState();
  const id = currentId();
  let at: number;
  let playing: boolean;
  if (local) {
    at = moving && moving.id === id ? moving.at : 0;
    playing = castDeck.playing;
  } else {
    at = engine.trackId ? engine.position : state.position;
    playing = engine.playing;
    local = { volume: state.volume, muted: state.muted };
    engine.stop();
  }
  castDeck.adopt(status);
  store.setState({ volume: status.volume, muted: status.muted, playing: false, position: at });
  if (id && isRemoteId(id)) toast('Online music stays on this computer. Play a song of yours to send it.');
  else if (id && useLibrary.getState().tracks.has(id)) castDeck.load(player.cue(id), at, playing);
}

function handBack(): void {
  const resume = resumeHere;
  resumeHere = false;
  if (!player || !local) return;
  const { engine, store } = player;
  const at = castDeck.trackId ? castDeck.position : store.getState().position;
  const { volume, muted } = local;
  castDeck.release();
  local = null;
  store.setState({ volume, muted, playing: false, position: at });
  engine.setVolume(volume, muted);
  const id = currentId();
  if (!id || isRemoteId(id) || !useLibrary.getState().tracks.has(id)) return;
  engine.load(player.cue(id), at, resume);
  player.refreshNext();
}

function onStatus(status: CastStatus): void {
  useCast.setState({ status, connecting: status.phase === 'connecting' ? status.device?.id ?? null : useCast.getState().connecting });
  if (switching) return;
  if (status.phase === 'connected' && local) {
    castDeck.status(status);
    if (status.state === 'playing' && useCast.getState().problem) useCast.setState({ problem: null });
  } else if (status.phase === 'off') handBack();
}

function onFailure(failure: CastFailure): void {
  const { status, connecting, devices, open } = useCast.getState();
  const deviceId = failure.deviceId ?? connecting ?? status.device?.id ?? null;
  const name = devices.find((d) => d.id === deviceId)?.name ?? status.device?.name ?? 'The device';
  if (failure.kind === 'track') {
    if (!castDeck.failed(failure)) return;
    const title = failure.trackId ? useLibrary.getState().tracks.get(failure.trackId)?.title : undefined;
    toast(`${name} couldn’t play ${title ? `“${title}”` : 'that song'}`, { kind: 'error' });
    player?.skip();
    return;
  }
  if (failure.kind === 'command') {
    toast(failure.message, { kind: 'error' });
    return;
  }
  const unreachable = failure.kind === 'unreachable';
  if (unreachable && !castDeck.failed(failure)) return;
  useCast.setState({ problem: { kind: unreachable ? 'unreachable' : 'connection', message: failure.message, deviceId } });
  if (open) return;
  toast(unreachable ? `${name} can’t reach this computer` : failure.message, {
    kind: 'error',
    action: unreachable || !deviceId
      ? { label: 'Help', run: () => openCast('devices') }
      : { label: 'Reconnect', run: () => void connectTo(deviceId) },
  });
}

export async function connectTo(deviceId: string): Promise<void> {
  const { status, connecting } = useCast.getState();
  if (connecting === deviceId || (status.phase === 'connected' && status.device?.id === deviceId)) return;
  const attempt = ++attempts;
  moving ??= local ? { id: currentId(), at: castDeck.position } : null;
  switching = true;
  useCast.setState({ connecting: deviceId, problem: null });
  let result: CastStatus | null = null;
  try {
    result = await api().connect(deviceId);
  } finally {
    if (attempt === attempts) {
      switching = false;
      useCast.setState(result ? { status: result, connecting: null } : { connecting: null });
      if (result?.phase === 'connected') takeOver(result);
      else handBack();
      moving = null;
    }
  }
}

export async function disconnectCast(): Promise<void> {
  const stuck = useCast.getState().problem?.kind === 'unreachable';
  resumeHere = local !== null && (castDeck.playing || stuck);
  attempts++;
  switching = false;
  moving = null;
  useCast.setState({ connecting: null, problem: null });
  await api().disconnect();
  handBack();
}

export const openCast = (tab: CastTab = 'devices') => useCast.setState({ open: true, tab });
export const closeCast = () => useCast.setState({ open: false });
export const dismissProblem = () => useCast.setState({ problem: null });

export async function setRemoteEnabled(enabled: boolean): Promise<void> {
  const remote = await api().setRemote(enabled);
  useCast.setState({ remote });
  if (remote.error) toast(remote.error, { kind: 'error' });
}

function describe(id: string | undefined): RemoteTrack | null {
  const track = id ? useLibrary.getState().tracks.get(id) : undefined;
  return track
    ? { id: track.id, title: track.title, artist: track.artist, album: track.album, artId: track.artId, duration: track.duration }
    : null;
}

function remoteState(): RemoteState {
  const s = player!.store.getState();
  const current = s.queue[s.index];
  const track = describe(current?.id);
  const from = Math.max(0, s.index - 5);
  return {
    track,
    playing: s.playing,
    position: s.position,
    duration: s.duration || track?.duration || 0,
    volume: s.volume,
    muted: s.muted,
    shuffle: s.shuffle,
    repeat: s.repeat,
    liked: Boolean(current && useLibrary.getState().stats[current.id]?.favorite),
    queue: s.queue.slice(from, from + 60).flatMap((q) => {
      const found = describe(q.id);
      return found ? [{ ...found, uid: q.uid }] : [];
    }),
    current: current?.uid ?? null,
    output: local ? useCast.getState().status.device?.name ?? null : null,
  };
}

let publishTimer: ReturnType<typeof setTimeout> | null = null;
let sentKey = '';
let sentAt = 0;

function publish(): void {
  if (!player || !useCast.getState().remote.enabled || publishTimer) return;
  publishTimer = setTimeout(flush, 100);
}

function flush(): void {
  publishTimer = null;
  if (!useCast.getState().remote.enabled) return;
  const state = remoteState();
  const key = JSON.stringify({ ...state, position: 0 });
  const wait = 1000 - (Date.now() - sentAt);
  if (key === sentKey && wait > 0) {
    publishTimer = setTimeout(flush, wait);
    return;
  }
  sentKey = key;
  sentAt = Date.now();
  api().publishRemoteState(state);
}

function onRemoteCommand(command: RemoteCommand): void {
  if (!player) return;
  const { actions, store } = player;
  const { tracks, stats } = useLibrary.getState();
  switch (command.type) {
    case 'toggle': actions.toggle(); break;
    case 'next': actions.next(); break;
    case 'prev': actions.prev(); break;
    case 'shuffle': actions.toggleShuffle(); break;
    case 'repeat': actions.cycleRepeat(); break;
    case 'mute': actions.toggleMute(); break;
    case 'like': {
      const id = currentId();
      if (id) setFavorite([id], !stats[id]?.favorite);
      break;
    }
    case 'seek': actions.seek(command.position); break;
    case 'volume': actions.setVolume(command.volume); break;
    case 'jump': {
      const index = store.getState().queue.findIndex((q) => q.uid === command.uid);
      if (index >= 0) actions.jumpTo(index);
      break;
    }
    case 'play': {
      const ids = command.ids.filter((id) => tracks.has(id));
      if (ids.length) actions.playTracks(ids, Math.max(0, ids.indexOf(command.ids[command.index])));
      break;
    }
    case 'queue':
      if (!tracks.has(command.id)) break;
      if (command.next) actions.playNext([command.id]);
      else actions.addToQueue([command.id]);
      break;
  }
}

function onRemoteInfo(remote: RemoteInfo): void {
  useCast.setState({ remote });
  sentKey = '';
  publish();
}

export function attachCast(host: CastPlayer): void {
  player = host;
  const cast = api();
  if (!cast) return;
  cast.onDevices(({ devices, scanning, network }) => useCast.setState({ devices, scanning, network }));
  cast.onStatus(onStatus);
  cast.onEnded((ended) => castDeck.ended(ended));
  cast.onFailure(onFailure);
  cast.onRemoteInfo(onRemoteInfo);
  cast.onRemoteCommand(onRemoteCommand);
  host.store.subscribe(publish);
  useLibrary.subscribe(publish);
  useCast.subscribe((state, before) => {
    if (state.remote.enabled !== before.remote.enabled) sentKey = '';
    if (state.remote.enabled) publish();
  });
  void cast.getSnapshot().then(({ devices, scanning, network, remote, status }) => {
    useCast.setState({ devices, scanning, network, remote });
    if (status.phase !== 'off') void cast.disconnect();
  });
}
