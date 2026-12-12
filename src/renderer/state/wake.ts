import type { Alarm, AlarmSource } from '../../shared/alarm';
import type { Session } from '../../shared/types';
import { evaluateSmart, BUILT_IN_SMART, shuffled } from '../lib/catalog';
import { radio } from '../lib/mix';
import { casting, disconnectCast } from './cast';
import { useLibrary } from './library';
import { clearQueue, clearSleep, engine, pause, play, playTracks, restoreSession, setVolume, usePlayer } from './player';

const FLOOR = 0.04;

export function songsFor(source: AlarmSource): { ids: string[]; fallback: boolean } {
  const { catalog, tracks, stats, playlists, smartPlaylists } = useLibrary.getState();
  const here = (id: string) => {
    const track = tracks.get(id);
    return Boolean(track && !track.missing);
  };
  const all = catalog.all.filter((t) => !t.missing).map((t) => t.id);
  let ids: string[] = [];
  if (source.kind === 'shuffle') ids = shuffled(all);
  else if (source.kind === 'liked') ids = shuffled(all.filter((id) => stats[id]?.favorite));
  else if (source.kind === 'playlist') ids = (playlists.find((p) => p.id === source.id)?.trackIds ?? []).filter(here);
  else if (source.kind === 'smart') {
    const list = [...BUILT_IN_SMART, ...smartPlaylists].find((p) => p.id === source.id);
    if (list) ids = evaluateSmart(list, catalog, stats).map((t) => t.id).filter(here);
  } else if (source.kind === 'album') ids = (catalog.albumByKey.get(source.key)?.tracks ?? []).map((t) => t.id).filter(here);
  else if (source.kind === 'artist') ids = shuffled((catalog.artistByName.get(source.name)?.tracks ?? []).map((t) => t.id).filter(here));
  else {
    const seed = tracks.get(source.id);
    if (seed && !seed.missing) ids = [seed.id, ...radio(seed, catalog.all, stats).map((t) => t.id)];
  }
  return ids.length ? { ids, fallback: false } : { ids: shuffled(all), fallback: true };
}

interface Chime {
  level(volume: number): void;
  stop(): void;
}

function chime(): Chime {
  const context = new AudioContext();
  const device = useLibrary.getState().settings.outputDeviceId;
  const sink = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  if (device) void sink.setSinkId?.(device).catch(() => {});
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.destination);
  const strike = (frequency: number, when: number) => {
    for (const [ratio, gain] of [[1, 0.5], [2.76, 0.14], [5.4, 0.05]]) {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      tone.frequency.value = frequency * ratio;
      envelope.gain.setValueAtTime(0, when);
      envelope.gain.linearRampToValueAtTime(gain, when + 0.02);
      envelope.gain.exponentialRampToValueAtTime(0.0005, when + 2.4 / ratio ** 0.5);
      tone.connect(envelope).connect(master);
      tone.start(when);
      tone.stop(when + 2.6);
    }
  };
  const ring = () => [523.25, 659.25, 783.99].forEach((f, i) => strike(f, context.currentTime + 0.05 + i * 0.32));
  void context.resume();
  ring();
  const timer = setInterval(ring, 3600);
  return {
    level: (volume) => master.gain.setTargetAtTime(volume * volume, context.currentTime, 0.05),
    stop: () => {
      clearInterval(timer);
      void context.close().catch(() => {});
    },
  };
}

interface Sounding {
  alarmId: string;
  ids: string[];
  level: number;
  timer: ReturnType<typeof setInterval> | null;
  watchdog: ReturnType<typeof setTimeout> | null;
  chime: Chime | null;
  unwatch: () => void;
}

let session: Sounding | null = null;
let last: { alarmId: string; ids: string[] } | null = null;

export interface Waking {
  onChime(): void;
  onRise(progress: number): void;
}

function release(): Sounding | null {
  const s = session;
  if (!s) return null;
  if (s.timer) clearInterval(s.timer);
  if (s.watchdog) clearTimeout(s.watchdog);
  s.chime?.stop();
  s.unwatch();
  session = null;
  return s;
}

let place: { session: Session; playing: boolean } | null = null;

function keepPlace(): void {
  const s = usePlayer.getState();
  place = {
    playing: s.playing,
    session: {
      queue: s.queue.map(({ id, order }) => ({ id, order })),
      index: s.index, position: engine.trackId ? engine.position : s.position,
      shuffle: s.shuffle, repeat: s.repeat, volume: s.volume, muted: s.muted, rate: s.rate,
    },
  };
}

export function restorePlace(): void {
  const before = place;
  place = null;
  if (!before) return;
  if (!before.session.queue.length) return clearQueue();
  restoreSession(before.session, true);
  if (before.playing) play();
}

function ownVolume(): void {
  const { volume, muted } = usePlayer.getState();
  if (!casting()) engine.setVolume(volume, muted);
}

export async function startWaking(alarm: Alarm, seconds: number, hooks: Waking, preview = false): Promise<void> {
  release();
  if (preview && !place) keepPlace();
  if (!preview) place = null;
  clearSleep();
  if (casting()) {
    pause();
    await disconnectCast();
  }
  engine.setVolume(FLOOR, false);

  const s: Sounding = { alarmId: alarm.id, ids: [], level: FLOOR, timer: null, watchdog: null, chime: null, unwatch: () => {} };
  session = s;

  const carryOn = last?.alarmId === alarm.id && usePlayer.getState().queue[usePlayer.getState().index]?.id !== undefined
    && last.ids.includes(usePlayer.getState().queue[usePlayer.getState().index].id);
  if (carryOn) {
    s.ids = last!.ids;
    play();
  } else {
    s.ids = songsFor(alarm.source).ids;
    if (s.ids.length) playTracks(s.ids, 0, { shuffle: false });
  }
  last = { alarmId: alarm.id, ids: s.ids };

  const ringChime = () => {
    if (session !== s || s.chime) return;
    pause();
    s.chime = chime();
    s.chime.level(s.level);
    hooks.onChime();
  };

  const started = performance.now();
  const rise = () => {
    const progress = Math.min(1, (performance.now() - started) / (seconds * 1000));
    s.level = FLOOR + (Math.max(FLOOR, alarm.volume) - FLOOR) * progress;
    if (s.chime) s.chime.level(s.level);
    else engine.setVolume(s.level, false);
    hooks.onRise(progress);
    if (progress >= 1 && s.timer) {
      clearInterval(s.timer);
      s.timer = null;
    }
  };
  s.timer = setInterval(rise, 100);
  rise();

  const volume = usePlayer.subscribe((state, before) => {
    if (state.volume === before.volume && state.muted === before.muted) return;
    if (s.timer) clearInterval(s.timer);
    s.timer = null;
    s.level = state.muted ? 0 : state.volume;
    s.chime?.level(s.level);
  });
  s.unwatch = volume;

  if (!s.ids.length) ringChime();
  else {
    s.watchdog = setTimeout(() => {
      if (session === s && (!engine.playing || engine.position < 0.4)) ringChime();
    }, 7000);
  }
}

export function quieten(): void {
  if (!release()) return;
  pause();
  setTimeout(() => {
    ownVolume();
    restorePlace();
  }, 160);
}

export function keepListening(alarm: Alarm): void {
  const s = release();
  if (!s) return;
  const { volume, muted } = usePlayer.getState();
  setVolume(Math.max(s.level, alarm.volume, muted ? 0 : volume));
  if (s.chime || !engine.playing) play();
  last = null;
}

export function forgetAlarmQueue(): void {
  last = null;
}

export const wakeLevel = () => session?.level ?? 0;
