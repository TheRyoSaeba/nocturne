import { create } from 'zustand';
import type { RepeatMode, Session, Track } from '../../shared/types';
import { normalizeDsp } from '../../shared/dsp';
import { ensureLoudness, measuredGain } from '../audio/dsp/analyse';
import { AudioEngine, type Cue, type EngineHandlers } from '../audio/engine';
import { shuffled } from '../lib/catalog';
import { formatTime } from '../lib/format';
import { radio, spreadBy } from '../lib/mix';
import { isLiveId, isRemoteId, remoteHooks } from '../lib/remote';
import { artUrl } from '../lib/color';
import { attachCast, castDeck, casting, localVolume, whenLocal } from './cast';
import { patchStats, statsOf, useLibrary } from './library';
import { recordListening } from './organize';
import { toast } from './ui';

export interface QueueItem {
  uid: number;
  id: string;
  order: number;
}

interface PlayerState {
  queue: QueueItem[];
  index: number;
  playing: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted: boolean;
  rate: number;
  sleepAt: number | null;
  sleepAfterTrack: boolean;
  loopA: number | null;
  loopB: number | null;
}

export const usePlayer = create<PlayerState>(() => ({
  queue: [],
  index: -1,
  playing: false,
  position: 0,
  duration: 0,
  shuffle: false,
  repeat: 'off',
  volume: 0.8,
  muted: false,
  rate: 1,
  sleepAt: null,
  sleepAfterTrack: false,
  loopA: null,
  loopB: null,
}));

const get = usePlayer.getState;
const set = usePlayer.setState;

let uid = 0;
let listen = { id: '', seconds: 0, last: 0, counted: false, at: 0 };
let failures = 0;
const logListening = (final = false) => recordListening(listen.id, listen.at, listen.seconds, final);
window.nocturne.onFlush(() => logListening(true));
window.addEventListener('beforeunload', () => logListening(true));
let sleepTimer: ReturnType<typeof setTimeout> | null = null;
let lastSave = 0;

export const currentTrack = (): Track | undefined => {
  const { queue, index } = get();
  return useLibrary.getState().tracks.get(queue[index]?.id);
};

export function useCurrentTrack(): Track | undefined {
  const id = usePlayer((s) => s.queue[s.index]?.id);
  return useLibrary((s) => (id ? s.tracks.get(id) : undefined));
}

const handlers: EngineHandlers = {
  onTime(position, duration) {
    const step = position - listen.last;
    if (out().playing && step > 0 && step < 1.5) listen.seconds += step;
    listen.last = position;
    if (!listen.at && listen.seconds > 0) listen.at = Date.now();
    logListening();
    set({ position, duration: duration || currentTrack()?.duration || 0 });
    countIfListened(duration);
    if (position > 0.5) failures = 0;
    if (Date.now() - lastSave > 5000) {
      saveSession();
      rememberResume();
    }
    updatePositionState();
  },
  onPlaying(playing) {
    set({ playing });
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    announce();
    saveSession();
  },
  onAdvance() {
    finishListen(true);
    clearLoop();
    forgetResume(listen.id);
    let index = nextIndex(true);
    const { queue } = get();
    if (queue[index]?.id !== engine.trackId) index = queue.findIndex((q) => q.id === engine.trackId);
    if (index < 0) return;
    set({ index, position: 0, duration: currentTrack()?.duration ?? 0 });
    set({ duration: currentTrack()?.duration ?? 0, playing: true });
    began(queue[index].id);
    refreshNext();
    saveSession();
  },
  onEnded() {
    if (remoteHooks.ended(engine.trackId)) return;
    logListening(true);
    finishListen(true);
    forgetResume(listen.id);
    if (get().sleepAfterTrack) {
      clearSleep();
      const next = nextIndex(true);
      if (next >= 0) start(next, { autoplay: false });
      return;
    }
    const next = nextIndex(true);
    if (next >= 0) start(next);
    else {
      set({ position: 0 });
      if (get().queue.length) start(0, { autoplay: false });
    }
  },
  onError(id) {
    if (isRemoteId(id)) {
      out().pause();
      return remoteHooks.failed(id, skipBroken);
    }
    const track = useLibrary.getState().tracks.get(id);
    const needsFfmpeg = track?.playable === 'transcode' && !useLibrary.getState().ffmpeg;
    toast(
      needsFfmpeg
        ? `“${track.title}” needs FFmpeg installed to play ${track.codec} files`
        : `Couldn’t play “${track?.title ?? 'that file'}” — it may have been moved or damaged`,
      { kind: 'error' },
    );
    skipBroken();
  },
};

export const engine = new AudioEngine(whenLocal(handlers));

const out = () => (casting() ? castDeck : engine);
export const isPlaying = () => out().playing;
export const positionNow = () => (out().trackId ? out().position : usePlayer.getState().position);

function replayGain(track: Track): number {
  const { replayGain: mode, dsp } = useLibrary.getState().settings;
  if (mode === 'off') return 1;
  const album = mode === 'album' || (mode === 'auto' && !get().shuffle);
  const db = album ? track.rgAlbumGain ?? track.rgTrackGain : track.rgTrackGain ?? track.rgAlbumGain;
  const peak = album ? track.rgAlbumPeak ?? track.rgTrackPeak : track.rgTrackPeak ?? track.rgAlbumPeak;
  if (db === null) return (normalizeDsp(dsp).normalise && measuredGain(track)) || 1;
  let gain = 10 ** (db / 20);
  if (peak && gain * peak > 1) gain = 1 / peak;
  return Math.min(gain, 4);
}

function cueFor(id: string): Cue {
  const track = useLibrary.getState().tracks.get(id);
  return { id, gain: track ? replayGain(track) : 1 };
}

const available = (id: string) => {
  const track = useLibrary.getState().tracks.get(id);
  return Boolean(track && !track.missing && !(casting() && isRemoteId(id)));
};

function nextIndex(auto: boolean): number {
  const { queue, index, repeat } = get();
  if (!queue.length) return -1;
  if (auto && repeat === 'one' && queue[index] && available(queue[index].id)) return index;
  for (let step = 1; step <= queue.length; step++) {
    let i = index + step;
    if (i >= queue.length) {
      if (repeat === 'off') return -1;
      i %= queue.length;
    }
    if (available(queue[i].id)) return i;
  }
  return -1;
}

export function refreshNext(): void {
  if (!engine.trackId) return;
  const next = get().sleepAfterTrack ? -1 : nextIndex(true);
  engine.prepare(next >= 0 && !isLiveId(get().queue[next].id) ? cueFor(get().queue[next].id) : null);
  if (next >= 0) levelAhead(get().queue[next].id);
}

export function refreshGain(): void {
  if (engine.trackId) engine.setGain(engine.trackId, cueFor(engine.trackId).gain);
  refreshNext();
}

function countIfListened(duration: number): void {
  if (listen.counted || !duration) return;
  if (listen.seconds >= Math.min(duration * 0.5, 240)) {
    listen.counted = true;
    patchStats(listen.id, { playCount: statsOf(listen.id).playCount + 1, lastPlayedAt: Date.now() });
  }
}

function finishListen(completed: boolean): void {
  if (!listen.id || listen.counted || completed) return;
  const duration = useLibrary.getState().tracks.get(listen.id)?.duration ?? 0;
  if (listen.seconds > 1 && listen.seconds < Math.min(30, duration * 0.3)) {
    patchStats(listen.id, { skipCount: statsOf(listen.id).skipCount + 1 });
  }
}

function began(id: string): void {
  logListening(true);
  listen = { id, seconds: 0, last: 0, counted: false, at: 0 };
  announce();
  levelAhead(id);
}

function levelAhead(id: string): void {
  const { settings, tracks } = useLibrary.getState();
  const track = tracks.get(id);
  if (!track || isRemoteId(id) || settings.replayGain === 'off' || !normalizeDsp(settings.dsp).normalise) return;
  if (track.rgTrackGain !== null || track.rgAlbumGain !== null) return;
  void ensureLoudness(track).then((fresh) => {
    if (!fresh) return;
    if (engine.trackId !== id) {
      if (get().loopB === null) refreshNext();
    } else if (engine.position < 3) engine.setGain(id, cueFor(id).gain);
  });
}

function start(index: number, options: { autoplay?: boolean; at?: number } = {}): void {
  const item = get().queue[index];
  if (!item) return;
  if (casting() && isRemoteId(item.id)) return remoteHooks.castBlocked(() => start(index, options));
  const { autoplay = true } = options;
  let { at = 0 } = options;
  clearLoop();
  if (!at && autoplay) at = resumePoint(item.id);
  if (at && autoplay && !options.at) toast(`Carrying on from ${formatTime(at)}`);
  set({ index, position: at, duration: useLibrary.getState().tracks.get(item.id)?.duration ?? 0 });
  if (!available(item.id)) {
    toast('That file is no longer available', { kind: 'error' });
    if (autoplay) skipBroken();
    return;
  }
  out().load(cueFor(item.id), at, autoplay);
  began(item.id);
  listen.last = at;
  refreshNext();
  saveSession();
}

function skipBroken(): void {
  failures++;
  const next = nextIndex(false);
  if (next < 0 || failures > 4 || next === get().index) {
    out().stop();
    failures = 0;
    return;
  }
  setTimeout(() => start(next), 250);
}

const toItems = (ids: string[], from = 0): QueueItem[] => ids.map((id, i) => ({ uid: ++uid, id, order: from + i }));

function shuffleAround(queue: QueueItem[], index: number): QueueItem[] {
  const current = queue[index];
  const rest = shuffled(queue.filter((_, i) => i !== index));
  const { tracks } = useLibrary.getState();
  return spreadBy(current ? [current, ...rest] : rest, (q) => tracks.get(q.id)?.artist ?? '');
}

const LONG = 15 * 60;

function resumePoint(id: string): number {
  const track = useLibrary.getState().tracks.get(id);
  const at = statsOf(id).resumeAt ?? 0;
  if (!useLibrary.getState().settings.resumeLong || !track || track.duration < LONG) return 0;
  return at > 30 && at < track.duration - 60 ? at : 0;
}

function rememberResume(): void {
  const track = currentTrack();
  if (track && track.duration >= LONG && out().playing) patchStats(track.id, { resumeAt: Math.round(out().position) });
}

function forgetResume(id: string): void {
  if (statsOf(id).resumeAt) patchStats(id, { resumeAt: 0 });
}

let loopTimer: ReturnType<typeof setInterval> | null = null;

export function clearLoop(): void {
  if (loopTimer) clearInterval(loopTimer);
  loopTimer = null;
  if (get().loopA !== null || get().loopB !== null) {
    set({ loopA: null, loopB: null });
    refreshNext();
  }
}

export function markLoop(): void {
  const { loopA, loopB } = get();
  if (!out().trackId || isLiveId(out().trackId)) return;
  const at = out().position;
  if (loopA === null) {
    set({ loopA: at });
    toast('Loop start set');
  } else if (loopB === null) {
    if (at - loopA < 0.5) {
      clearLoop();
      return;
    }
    set({ loopB: at });
    out().seek(loopA);
    engine.prepare(null);
    loopTimer = setInterval(() => {
      const { loopA: a, loopB: b } = get();
      if (a !== null && b !== null && out().playing && out().position >= b) out().seek(a);
    }, 30);
    toast('Looping');
  } else {
    clearLoop();
    toast('Loop cleared');
  }
}

export function startRadio(seedId: string): void {
  const { catalog, tracks, stats } = useLibrary.getState();
  const seed = tracks.get(seedId);
  if (!seed) return;
  playTracks(radio(seed, catalog.all, stats).map((t) => t.id), 0, { shuffle: false });
  toast(`Radio from “${seed.title}”`);
}

export function playTracks(ids: string[], startAt = 0, options: { shuffle?: boolean } = {}): void {
  if (!ids.length) return;
  if (casting() && isRemoteId(ids[Math.min(Math.max(0, startAt), ids.length - 1)])) {
    return remoteHooks.castBlocked(() => playTracks(ids, startAt, options));
  }
  finishListen(false);
  const shuffle = options.shuffle ?? get().shuffle;
  let queue = toItems(ids);
  let index = Math.min(Math.max(0, startAt), queue.length - 1);
  if (shuffle) {
    const first = options.shuffle ? Math.floor(Math.random() * queue.length) : index;
    queue = shuffleAround(queue, first);
    index = 0;
  }
  failures = 0;
  set({ queue, shuffle });
  start(index);
}

export function toggle(): void {
  if (out().playing) out().pause();
  else play();
}

export function play(): void {
  const { queue, index } = get();
  const live = isLiveId(out().trackId);
  if (live && out().playing) return;
  if (out().trackId && !live) out().play();
  else if (queue.length) start(Math.max(0, index), { at: live ? 0 : get().position });
  else {
    const all = useLibrary.getState().catalog.all;
    if (all.length) playTracks(all.map((t) => t.id), 0, { shuffle: true });
  }
}

export const pause = () => out().pause();

export function next(): void {
  finishListen(false);
  const i = nextIndex(false);
  if (i >= 0) start(i);
  else if (get().queue.length) start(0, { autoplay: false });
}

export function prev(): void {
  const { index, queue, repeat, position } = get();
  if (position > 3 && !isLiveId(out().trackId)) return out().seek(0);
  finishListen(false);
  for (let i = index - 1; i >= 0; i--) if (available(queue[i].id)) return start(i);
  if (repeat === 'all' && queue.length > 1) return start(queue.length - 1);
  if (!isLiveId(out().trackId)) out().seek(0);
}

export const jumpTo = (index: number) => {
  finishListen(false);
  start(index);
};

export const seek = (time: number) => {
  if (isLiveId(out().trackId)) return;
  if (out().trackId) {
    out().seek(time);
    listen.last = time;
    saveSession();
    void announce();
  } else set({ position: time });
};

export const seekBy = (delta: number) => seek(out().position + delta);

export function setVolume(volume: number): void {
  const v = Math.min(1, Math.max(0, volume));
  set({ volume: v, muted: false });
  out().setVolume(v, false);
  saveSession();
}

export function toggleMute(): void {
  const muted = !get().muted;
  set({ muted });
  out().setVolume(get().volume, muted);
  saveSession();
}

export function setRate(rate: number): void {
  set({ rate });
  engine.setRate(rate);
  if (casting() && rate !== 1) toast('Speed only applies when playing on this computer');
  saveSession();
  void announce();
}

export function toggleShuffle(): void {
  const { shuffle, queue, index } = get();
  const current = queue[index];
  let nextQueue: QueueItem[];
  let nextPosition = 0;
  if (!shuffle) {
    nextQueue = shuffleAround(queue, index);
  } else {
    nextQueue = [...queue].sort((a, b) => a.order - b.order);
    nextPosition = Math.max(0, nextQueue.indexOf(current));
  }
  set({ shuffle: !shuffle, queue: nextQueue, index: queue.length ? nextPosition : -1 });
  refreshGain();
  saveSession();
}

export function cycleRepeat(): void {
  const order: RepeatMode[] = ['off', 'all', 'one'];
  set({ repeat: order[(order.indexOf(get().repeat) + 1) % order.length] });
  refreshNext();
  saveSession();
}

function insert(ids: string[], position: number): void {
  const { queue, index } = get();
  const anchor = queue[position - 1]?.order ?? -1;
  const items = ids.map((id, i) => ({ uid: ++uid, id, order: anchor + (i + 1) / (ids.length + 1) }));
  const merged = [...queue.slice(0, position), ...items, ...queue.slice(position)];
  set({ queue: merged, index: index < 0 ? -1 : position <= index ? index + items.length : index });
  if (index < 0) start(0, { autoplay: false });
  else refreshNext();
  saveSession();
}

export function playNext(ids: string[]): void {
  insert(ids, get().index + 1);
}

export function addToQueue(ids: string[]): void {
  insert(ids, get().queue.length);
}

export function removeFromQueue(itemUid: number): void {
  const { queue, index, playing } = get();
  const at = queue.findIndex((q) => q.uid === itemUid);
  if (at < 0) return;
  const rest = queue.filter((q) => q.uid !== itemUid);
  if (at !== index) {
    set({ queue: rest, index: at < index ? index - 1 : index });
    refreshNext();
  } else if (rest.length) {
    set({ queue: rest });
    start(Math.min(at, rest.length - 1), { autoplay: playing });
  } else {
    clearQueue();
  }
  saveSession();
}

export function moveInQueue(from: number, to: number): void {
  const { queue, index } = get();
  if (from === to || !queue[from]) return;
  const current = queue[index];
  const list = [...queue];
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  const reordered = get().shuffle ? list : list.map((q, i) => ({ ...q, order: i }));
  set({ queue: reordered, index: reordered.findIndex((q) => q.uid === current?.uid) });
  refreshNext();
  saveSession();
}

export function clearUpcoming(): () => void {
  const removed = get().queue.slice(get().index + 1);
  set({ queue: get().queue.slice(0, get().index + 1) });
  refreshNext();
  saveSession();
  return () => {
    const { queue, index } = get();
    set({ queue: [...queue.slice(0, index + 1), ...removed, ...queue.slice(index + 1)] });
    refreshNext();
    saveSession();
  };
}

export function clearQueue(): void {
  out().stop();
  logListening(true);
  listen = { id: '', seconds: 0, last: 0, counted: false, at: 0 };
  set({ queue: [], index: -1, position: 0, duration: 0 });
  announce();
  saveSession();
}

export function pruneQueue(): void {
  const { tracks } = useLibrary.getState();
  const { queue, index } = get();
  if (queue.every((q) => tracks.has(q.id))) return;
  const current = queue[index];
  const rest = queue.filter((q) => tracks.has(q.id));
  if (current && tracks.has(current.id)) {
    set({ queue: rest, index: rest.indexOf(current) });
    refreshNext();
  } else {
    out().stop();
    set({ queue: rest, index: rest.length ? Math.min(Math.max(index, 0), rest.length - 1) : -1, position: 0 });
  }
  saveSession();
}

export function clearSleep(): void {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  set({ sleepAt: null, sleepAfterTrack: false });
  out().setVolume(get().volume, get().muted);
  refreshNext();
}

export function setSleep(value: number | 'track'): void {
  clearSleep();
  if (value === 'track') {
    set({ sleepAfterTrack: true });
    refreshNext();
    toast('Playback will stop after this track');
    return;
  }
  const at = Date.now() + value * 60_000;
  set({ sleepAt: at });
  const fadeSeconds = 8;
  sleepTimer = setTimeout(() => {
    let step = 0;
    const tick = () => {
      step++;
      if (get().sleepAt !== at) return;
      out().setVolume(get().volume * (1 - step / (fadeSeconds * 4)), get().muted);
      if (step < fadeSeconds * 4) sleepTimer = setTimeout(tick, 250);
      else {
        out().pause();
        setTimeout(clearSleep, 300);
      }
    };
    tick();
  }, value * 60_000 - fadeSeconds * 1000);
  toast(`Sleep timer set for ${value} minutes`);
}

export function saveSession(): void {
  const s = get();
  lastSave = Date.now();
  if (!useLibrary.getState().ready) return;
  const session: Session = {
    queue: s.queue.map(({ id, order }) => ({ id, order })),
    index: s.index,
    position: s.position,
    shuffle: s.shuffle,
    repeat: s.repeat,
    volume: localVolume()?.volume ?? s.volume,
    muted: localVolume()?.muted ?? s.muted,
    rate: s.rate,
  };
  window.nocturne.saveSession(session);
}

export function restoreSession(session: Session | null, resume: boolean): void {
  if (!session) {
    engine.setVolume(get().volume, false);
    return;
  }
  const { tracks } = useLibrary.getState();
  const current = session.queue[session.index]?.id;
  const items = session.queue.filter((q) => tracks.has(q.id)).map((q) => ({ uid: ++uid, id: q.id, order: q.order }));
  const index = items.findIndex((q) => q.id === current);
  set({
    volume: session.volume,
    muted: session.muted,
    shuffle: session.shuffle,
    repeat: session.repeat,
    rate: session.rate || 1,
    queue: resume ? items : [],
    index: resume ? (index >= 0 ? index : items.length ? 0 : -1) : -1,
  });
  engine.setVolume(session.volume, session.muted);
  engine.setRate(session.rate || 1);
  if (resume && get().index >= 0 && available(items[get().index].id)) {
    const at = index >= 0 ? session.position : 0;
    start(get().index, { autoplay: false, at });
  }
}

let artworkUrl = '';
let artworkFor = '';

async function announce(): Promise<void> {
  const track = currentTrack();
  const playing = out().playing;
  window.nocturne.setNowPlaying({
    title: track?.title ?? '',
    artist: track?.artist ?? '',
    playing,
    hasTrack: Boolean(track),
    trackId: track?.id ?? '',
    artId: track?.artId ?? null,
    position: out().trackId === track?.id && out().position > 0 ? out().position : get().position,
    duration: get().duration || track?.duration || 0,
    rate: get().rate,
  });
  document.title = track ? `${track.title} — ${track.artist}` : 'Nocturne';
  if (!('mediaSession' in navigator)) return;
  if (!track) {
    navigator.mediaSession.metadata = null;
    artworkFor = '';
    return;
  }
  const key = `${track.id}:${track.title}:${track.artId}`;
  if (artworkFor === key) return;
  artworkFor = key;
  let url = '';
  if (track.artId) {
    url = await fetch(artUrl(track.artId, 512))
      .then((r) => r.blob())
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => '');
  }
  if (artworkFor !== key) {
    if (url) URL.revokeObjectURL(url);
    return;
  }
  if (artworkUrl) URL.revokeObjectURL(artworkUrl);
  artworkUrl = url;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: url ? [{ src: url, sizes: '512x512' }] : [],
  });
}

let lastPositionState = 0;

function updatePositionState(): void {
  if (!('mediaSession' in navigator) || Date.now() - lastPositionState < 1000) return;
  lastPositionState = Date.now();
  const { duration, position, rate } = get();
  if (duration > 0 && position <= duration) {
    navigator.mediaSession.setPositionState({ duration, position, playbackRate: rate });
  }
}

if ('mediaSession' in navigator) {
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => play()],
    ['pause', () => pause()],
    ['stop', () => pause()],
    ['previoustrack', () => prev()],
    ['nexttrack', () => next()],
    ['seekto', (d) => d.seekTime !== undefined && seek(d.seekTime)],
    ['seekbackward', (d) => seekBy(-(d.seekOffset ?? 10))],
    ['seekforward', (d) => seekBy(d.seekOffset ?? 10)],
  ];
  for (const [action, handler] of handlers) navigator.mediaSession.setActionHandler(action, handler);
}

remoteHooks.announce = () => void announce();

attachCast({
  engine,
  handlers,
  skip: skipBroken,
  cue: cueFor,
  refreshNext,
  store: usePlayer,
  actions: {
    toggle, next, prev, seek, setVolume, toggleMute, toggleShuffle, cycleRepeat, jumpTo, playTracks, playNext, addToQueue,
  },
});
