import { engine } from '../state/player';

export interface Music {
  bass: number;
  mid: number;
  high: number;
  pulse: number;
  beats: number;
  bands: Float32Array;
}

const BEAT_GAP = 0.45;
const HOLD = 0.25;

function steady(rise = 0.08, fall = 0.3): (target: number, step: number) => number {
  let value = 0;
  let waited = 0;
  return (target, step) => {
    if (target > value + 0.004) {
      value += (target - value) * (1 - Math.exp(-step / rise));
      waited = 0;
    } else if ((waited += step) > HOLD) value += (Math.min(target, value) - value) * (1 - Math.exp(-step / fall));
    return value;
  };
}

export function listener(): (step: number, now: number, listening: boolean) => Music {
  const spectrum = new Uint8Array(engine.analyser.frequencyBinCount);
  const music: Music = { bass: 0, mid: 0, high: 0, pulse: 0, beats: 0, bands: new Float32Array(16) };
  let usual = 0;
  let lastBeat = -1;

  const level = (from: number, to: number) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += spectrum[i];
    return sum / (to - from) / 255;
  };
  const lows = steady();
  const mids = steady();
  const highs = steady();
  const spread = Array.from({ length: 16 }, () => steady(0.1, 0.4));

  return (step, now, listening) => {
    if (listening) engine.analyser.getByteFrequencyData(spectrum);
    else spectrum.fill(0);
    const low = level(1, 12);
    const bass = low ** 2;
    music.bass = lows(bass, step);
    music.mid = mids(level(12, 100) ** 2, step);
    music.high = highs(Math.min(1, level(100, 420) ** 1.6 * 2), step);
    for (let i = 0; i < 16; i++) {
      const from = Math.floor(2 * 1.42 ** i);
      const to = Math.max(from + 1, Math.floor(2 * 1.42 ** (i + 1)));
      music.bands[i] = spread[i](level(from, to) ** 2, step);
    }
    usual += (bass - usual) * (1 - Math.exp(-step / 0.7));
    music.pulse *= Math.exp(-step / 0.2);
    if (bass > usual * 1.22 + 0.035 && now - lastBeat > BEAT_GAP) {
      lastBeat = now;
      music.beats++;
      music.pulse = 1;
    }
    return music;
  };
}

export function glitcher(): (now: number, beats: number, eager: boolean) => { glitch: number; seed: number } {
  let seed = 1;
  let at = -10;
  let next = 1.5;
  let heard = 0;
  return (now, beats, eager) => {
    const beat = beats !== heard;
    heard = beats;
    if (now >= next || (eager && beat && beats % 3 === 0 && now - at > 1)) {
      at = now;
      seed = (seed + 1) % 977;
      next = now + 1.6 + ((seed * 7919) % 100) / 45;
    }
    return { glitch: now - at < 0.22 ? 1 : 0, seed };
  };
}
