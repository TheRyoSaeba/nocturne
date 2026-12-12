import { isRemoteId } from '../../shared/discover';
import type { Track } from '../../shared/types';

export const WAVE_BARS = 600;
const memory = new Map<string, number[]>();
let queue: Promise<unknown> = Promise.resolve();

export function loadWaveform(track: Track, stillWanted: () => boolean): Promise<number[] | null> {
  if (isRemoteId(track.id)) return Promise.resolve(null);
  const key = `${track.id}:${track.mtime}`;
  const hit = memory.get(key);
  if (hit) return Promise.resolve(hit);
  const job = queue.then(async () => {
    if (!stillWanted()) return null;
    const cached = await window.nocturne.getWaveform(track.id);
    if (cached?.length) {
      memory.set(key, cached);
      return cached;
    }
    if (track.duration > 1500 || track.size > 300e6 || !stillWanted()) return null;
    const response = await fetch(`media://track/${track.id}`);
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
    const buffer = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(data);
    const peaks = analyse(buffer);
    memory.set(key, peaks);
    window.nocturne.saveWaveform(track.id, peaks);
    return peaks;
  }).catch(() => null);
  queue = job;
  return job;
}

function analyse(buffer: AudioBuffer): number[] {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const size = buffer.length / WAVE_BARS;
  const values = new Array<number>(WAVE_BARS).fill(0);
  for (let bar = 0; bar < WAVE_BARS; bar++) {
    const from = Math.floor(bar * size);
    const to = Math.min(buffer.length, Math.floor((bar + 1) * size));
    let sum = 0;
    let count = 0;
    for (const data of channels) {
      for (let i = from; i < to; i++) sum += data[i] * data[i];
      count += to - from;
    }
    values[bar] = count ? Math.sqrt(sum / count) : 0;
  }
  const ceiling = [...values].sort((a, b) => a - b)[Math.floor(WAVE_BARS * 0.98)] || 1;
  return values.map((v) => Math.round(Math.min(1, v / ceiling) ** 1.35 * 255));
}
