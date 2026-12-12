import { create } from 'zustand';
import { ANALYSIS_MAX_SECONDS, ANALYSIS_RATE, type AnalysisApi, type TrackFeatures } from '../../shared/analysis';
import type { Track } from '../../shared/types';
import AnalysisWorker from '../audio/analysis/worker?worker';
import type { WorkerJob } from '../audio/analysis/worker';
import { readAll, write } from '../lib/analysisDb';
import { useLibrary } from './library';
import { isRemoteId } from '../lib/remote';
import { engine } from './player';

const VERSION = 1;
const PAUSED_KEY = 'nocturne.analysis.paused';
const MAX_BYTES = 400e6;

interface Entry {
  id: string;
  version: number;
  stamp: string;
  features: TrackFeatures | null;
}

interface AnalysisState {
  loaded: boolean;
  revision: number;
  total: number;
  done: number;
  skipped: number;
  working: boolean;
  paused: boolean;
}

const readPaused = () => {
  try {
    return localStorage.getItem(PAUSED_KEY) === '1';
  } catch {
    return false;
  }
};

export const useAnalysis = create<AnalysisState>(() => ({
  loaded: false,
  revision: 0,
  total: 0,
  done: 0,
  skipped: 0,
  working: false,
  paused: readPaused(),
}));

const entries = new Map<string, Entry>();
const unreadable = new Set<string>();
const wanted: string[] = [];
let worker: Worker | null = null;
let running = false;
let stopped = true;
let wake: (() => void) | null = null;
let publishing: ReturnType<typeof setTimeout> | null = null;

const stampOf = (track: Track) => `${track.mtime}:${track.size}`;

function entryFor(track: Track): Entry | undefined {
  const entry = entries.get(track.id);
  return entry && entry.version === VERSION && entry.stamp === stampOf(track) ? entry : undefined;
}

export function featuresOf(id: string | null | undefined): TrackFeatures | undefined {
  if (!id) return undefined;
  const track = useLibrary.getState().tracks.get(id);
  return (track && entryFor(track)?.features) || undefined;
}

const decoder = (): AnalysisApi | undefined => (window.nocturne as unknown as { analysis?: AnalysisApi }).analysis;

function tooBig(track: Track): boolean {
  return track.duration > ANALYSIS_MAX_SECONDS || track.size > MAX_BYTES;
}

function canDecode(track: Track): boolean {
  if (track.playable !== 'transcode') return true;
  return Boolean(useLibrary.getState().ffmpeg && decoder());
}

const measurable = (track: Track) => !track.missing && !isRemoteId(track.id) && !tooBig(track) && canDecode(track);

function publish(now = false): void {
  if (publishing && !now) return;
  const run = () => {
    publishing = null;
    let total = 0;
    let done = 0;
    let skipped = 0;
    for (const track of useLibrary.getState().tracks.values()) {
      if (track.missing || isRemoteId(track.id)) continue;
      const entry = entryFor(track);
      if (!measurable(track) || (entry && !entry.features) || unreadable.has(track.id)) {
        skipped++;
        continue;
      }
      total++;
      if (entry) done++;
    }
    useAnalysis.setState((s) => ({ total, done, skipped, revision: s.revision + 1, working: running }));
  };
  if (publishing) clearTimeout(publishing);
  if (now) run();
  else publishing = setTimeout(run, 500);
}

async function samplesOf(track: Track): Promise<Float32Array<ArrayBuffer>[]> {
  if (track.playable === 'transcode') {
    const bytes = await decoder()!.decode(track.id);
    if (!bytes) throw new Error('could not be decoded');
    return [new Float32Array(bytes.slice().buffer)];
  }
  const response = await fetch(`media://track/${track.id}`);
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { passing: true });
  const data = await response.arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, ANALYSIS_RATE).decodeAudioData(data);
  return Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => {
    const channel = new Float32Array(audio.length);
    audio.copyFromChannel(channel, i);
    return channel;
  });
}

function listen(job: WorkerJob): Promise<TrackFeatures> {
  worker ??= new AnalysisWorker();
  const active = worker;
  return new Promise((resolve, reject) => {
    const fail = (message: string) => {
      clearTimeout(watchdog);
      active.terminate();
      if (worker === active) worker = null;
      reject(new Error(message));
    };
    const watchdog = setTimeout(() => fail('analysis timed out'), 90_000);
    active.onmessage = (event: MessageEvent<TrackFeatures>) => {
      clearTimeout(watchdog);
      resolve(event.data);
    };
    active.onerror = (event) => fail(event.message || 'analysis failed');
    active.postMessage(job, job.channels.map((c) => c.buffer));
  });
}

async function measure(track: Track): Promise<void> {
  const stamp = stampOf(track);
  let features: TrackFeatures | null = null;
  try {
    const channels = await samplesOf(track);
    features = await listen({ channels, rate: ANALYSIS_RATE });
  } catch (error) {
    if ((error as { passing?: boolean }).passing) {
      unreadable.add(track.id);
      return;
    }
    console.warn('Could not analyse', track.id, error);
  }
  const entry: Entry = { id: track.id, version: VERSION, stamp, features };
  entries.set(track.id, entry);
  write('tracks', entry);
}

function needs(id: string): Track | undefined {
  const track = useLibrary.getState().tracks.get(id);
  return track && measurable(track) && !entryFor(track) && !unreadable.has(id) ? track : undefined;
}

let sweep: string[] = [];

function nextTrack(): { track: Track; urgent: boolean } | null {
  while (wanted.length) {
    const track = needs(wanted.shift()!);
    if (track) return { track, urgent: true };
  }
  const { scan, tracks } = useLibrary.getState();
  if (useAnalysis.getState().paused || scan.scanning) return null;
  for (let refilled = false; ;) {
    while (sweep.length) {
      const track = needs(sweep.pop()!);
      if (track) return { track, urgent: false };
    }
    if (refilled) return null;
    refilled = true;
    sweep = [...tracks.keys()].filter((id) => needs(id)).reverse();
  }
}

function rest(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      wake = null;
      resolve();
    }
    wake = done;
  });
}

async function run(): Promise<void> {
  if (running || stopped || !useAnalysis.getState().loaded) return;
  running = true;
  publish();
  try {
    for (let next = nextTrack(); next && !stopped; next = nextTrack()) {
      const started = performance.now();
      await measure(next.track);
      publish();
      if (wanted.length) continue;
      const spent = performance.now() - started;
      await rest(Math.min(4000, spent * (engine.playing ? 1.2 : 0.3) + (engine.playing ? 150 : 30)));
    }
  } finally {
    running = false;
    worker?.terminate();
    worker = null;
    publish(true);
  }
}

export function wantAnalysis(ids: string[]): void {
  const fresh = ids.filter((id) => needs(id) && !wanted.includes(id));
  if (!fresh.length) return;
  wanted.unshift(...fresh);
  wake?.();
  void run();
}

export function setAnalysisPaused(paused: boolean): void {
  try {
    localStorage.setItem(PAUSED_KEY, paused ? '1' : '0');
  } catch {
  }
  useAnalysis.setState({ paused });
  wake?.();
  if (!paused) void run();
}

let cacheRead: Promise<void> | null = null;

export function startAnalysis(): () => void {
  stopped = false;
  cacheRead ??= readAll<Entry>('tracks').then((all) => {
    for (const entry of all) if (entry.version === VERSION) entries.set(entry.id, entry);
    useAnalysis.setState({ loaded: true });
  });
  let later: ReturnType<typeof setTimeout> | null = null;
  const soon = (ms: number) => {
    if (later) clearTimeout(later);
    later = setTimeout(() => void cacheRead!.then(() => { publish(true); void run(); }), ms);
  };
  void cacheRead.then(() => publish(true));
  soon(3000);
  const unsubscribe = useLibrary.subscribe((state, before) => {
    if (state.tracks === before.tracks && state.scan.scanning === before.scan.scanning) return;
    publish();
    if (!state.scan.scanning) soon(1500);
  });
  return () => {
    stopped = true;
    unsubscribe();
    if (later) clearTimeout(later);
    wake?.();
  };
}
