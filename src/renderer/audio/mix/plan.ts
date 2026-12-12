import type { TrackFeatures } from '../../../shared/analysis';
import type { MixPlan } from '../engine';

export const CONFIDENT = 0.65;
export const MAX_NUDGE = 0.06;
const LONGEST = 12;

export interface MixSong {
  features: TrackFeatures;
  duration: number;
}

function tempoRatio(a: number, b: number): number {
  let ratio = a / b;
  while (ratio > Math.SQRT2) ratio /= 2;
  while (ratio < Math.SQRT1_2) ratio *= 2;
  return ratio;
}

export function planMix(out: MixSong, into: MixSong, rate = 1): MixPlan {
  const a = out.features;
  const b = into.features;
  const end = Math.min(out.duration, a.end + 0.08);
  const from = Math.max(0, b.start - 0.03);
  const join: MixPlan = { kind: 'join', at: end, end, from, overlap: 0, nudge: 1, beat: null };
  const room = Math.min(LONGEST, ((end - a.start) * 0.35) / rate, ((b.end - b.start) * 0.35) / rate);

  const leaving = a.outro;
  const arriving = b.intro;
  if (leaving && arriving && leaving.confidence >= CONFIDENT && arriving.confidence >= CONFIDENT) {
    const nudge = tempoRatio(leaving.bpm, arriving.bpm);
    if (Math.abs(nudge - 1) <= MAX_NUDGE) {
      const period = 60 / leaving.bpm;
      const beats = [16, 8, 4].find((n) => (n * period) / rate <= room);
      if (beats) {
        const latest = end - beats * period;
        const at = leaving.time + Math.floor((latest - leaving.time) / period) * period;
        const theirs = 60 / arriving.bpm;
        let start = arriving.time + Math.ceil((from - arriving.time) / theirs) * theirs;
        if (start < 0) start += theirs;
        if (at > a.start + 4) {
          return { kind: 'beat', at, end, from: start, overlap: (beats * period) / rate, nudge, beat: period / rate };
        }
      }
    }
  }

  let overlap: number;
  if (a.tail >= 2) overlap = Math.min(a.tail, 8);
  else if (b.head >= 2) overlap = Math.min(b.head, 6);
  else if (a.tail < 0.7 && b.head < 0.5) overlap = 0;
  else overlap = 2;
  overlap = Math.min(overlap, room * rate) / rate;
  if (overlap < 0.4) return join;
  return { kind: 'blend', at: end - overlap * rate, end, from, overlap, nudge: 1, beat: null };
}
