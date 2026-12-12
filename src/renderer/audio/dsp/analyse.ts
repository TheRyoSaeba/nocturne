import LoudnessWorker from './loudness.worker?worker';
import { loudnessGain, TARGET_LUFS, type Loudness } from './loudness';

export interface AnalysisTarget {
  id: string;
  mtime: number;
  duration: number;
  sampleRate: number | null;
}

type Entry = [number, number | null, number];

const STORE = 'nocturne.loudness.v1';
const MAX_SECONDS = 15 * 60;
const KEEP = 20000;

let cache: Map<string, Entry> | null = null;
let saving: ReturnType<typeof setTimeout> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Promise<boolean>>();
const failed = new Set<string>();
let worker: Worker | null = null;

function entries(): Map<string, Entry> {
  if (!cache) {
    try {
      cache = new Map(JSON.parse(localStorage.getItem(STORE) ?? '[]') as [string, Entry][]);
    } catch {
      cache = new Map();
    }
  }
  return cache;
}

function remember(id: string, entry: Entry): void {
  entries().set(id, entry);
  saving ??= setTimeout(() => {
    saving = null;
    try {
      localStorage.setItem(STORE, JSON.stringify([...entries()].slice(-KEEP)));
    } catch {
    }
  }, 500);
}

export function cachedLoudness(track: AnalysisTarget): Loudness | null {
  const entry = entries().get(track.id);
  if (!entry || entry[0] !== track.mtime) return null;
  return { integrated: entry[1] ?? -Infinity, peak: entry[2] };
}

export function measuredGain(track: AnalysisTarget, target = TARGET_LUFS): number | null {
  const loudness = cachedLoudness(track);
  return loudness ? loudnessGain(loudness, target) : null;
}

function inWorker(channels: Float32Array<ArrayBuffer>[], sampleRate: number): Promise<Loudness> {
  worker ??= new LoudnessWorker();
  const active = worker;
  return new Promise((resolve, reject) => {
    active.onmessage = (event: MessageEvent<Loudness>) => resolve(event.data);
    active.onerror = (event) => {
      active.terminate();
      worker = null;
      reject(new Error(event.message || 'Loudness worker failed'));
    };
    active.postMessage({ channels, sampleRate }, channels.map((c) => c.buffer));
  });
}

async function measure(track: AnalysisTarget): Promise<boolean> {
  try {
    const response = await fetch(`media://track/${track.id}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    const rate = Math.min(96000, Math.max(8000, track.sampleRate ?? 48000));
    const audio = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i).slice());
    const { integrated, peak } = await inWorker(channels, audio.sampleRate);
    remember(track.id, [track.mtime, Number.isFinite(integrated) ? integrated : null, peak]);
    return true;
  } catch (error) {
    failed.add(`${track.id}:${track.mtime}`);
    console.warn('Could not measure loudness', track.id, error);
    return false;
  }
}

export function ensureLoudness(track: AnalysisTarget): Promise<boolean> {
  if (cachedLoudness(track) || failed.has(`${track.id}:${track.mtime}`)) return Promise.resolve(false);
  if (track.duration > MAX_SECONDS) return Promise.resolve(false);
  let job = pending.get(track.id);
  if (!job) {
    job = queue.then(() => measure(track)).finally(() => pending.delete(track.id));
    queue = job;
    pending.set(track.id, job);
  }
  return job;
}
