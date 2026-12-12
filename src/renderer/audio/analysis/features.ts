import type { BeatGrid, TrackFeatures } from '../../../shared/analysis';

const FRAME = 1024;
const HOP = 256;
const BINS = FRAME / 2;
const BLOCK = 0.02;
const EDGE = 40;
const BEATS = 24;
const MIN_BPM = 55;
const MAX_BPM = 215;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const REVERSE = new Uint16Array(FRAME);
const COS = new Float64Array(FRAME / 2);
const SIN = new Float64Array(FRAME / 2);
const HANN = new Float64Array(FRAME);
for (let i = 0; i < FRAME; i++) {
  let r = 0;
  for (let bit = 1, mirror = FRAME >> 1; bit < FRAME; bit <<= 1, mirror >>= 1) if (i & bit) r |= mirror;
  REVERSE[i] = r;
  HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
}
for (let i = 0; i < FRAME / 2; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / FRAME);
  SIN[i] = -Math.sin((2 * Math.PI * i) / FRAME);
}

function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < FRAME; i++) {
    const j = REVERSE[i];
    if (j > i) {
      const a = re[i]; re[i] = re[j]; re[j] = a;
      const b = im[i]; im[i] = im[j]; im[j] = b;
    }
  }
  for (let size = 2; size <= FRAME; size <<= 1) {
    const half = size >> 1;
    const step = FRAME / size;
    for (let from = 0; from < FRAME; from += size) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step];
        const s = SIN[k * step];
        const i = from + k;
        const j = i + half;
        const tr = re[j] * c - im[j] * s;
        const ti = re[j] * s + im[j] * c;
        re[j] = re[i] - tr;
        im[j] = im[i] - ti;
        re[i] += tr;
        im[i] += ti;
      }
    }
  }
}

interface Level {
  start: number;
  end: number;
  head: number;
  tail: number;
  loudness: number;
  reference: number;
}

function level(samples: Float32Array, rate: number): Level | null {
  const size = Math.round(rate * BLOCK);
  const count = Math.floor(samples.length / size);
  if (count < 5) return null;
  const env = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    let sum = 0;
    for (let i = b * size, to = i + size; i < to; i++) sum += samples[i] * samples[i];
    env[b] = Math.sqrt(sum / size);
  }
  const sorted = Float32Array.from(env).sort();
  const reference = sorted[Math.floor(count * 0.98)] || sorted[count - 1] * 0.5;
  if (reference < 1e-4) return null;
  const floor = Math.max(0.001, reference * 10 ** (-48 / 20));
  let first = 0;
  while (first < count && env[first] <= floor) first++;
  let last = count - 1;
  while (last > first && env[last] <= floor) last--;

  const smooth = new Float32Array(count);
  const span = Math.round(0.25 / BLOCK);
  let sum = 0;
  for (let i = 0; i < span && i < count; i++) sum += env[i] * env[i];
  for (let i = 0; i < count; i++) {
    if (i + span < count) sum += env[i + span] * env[i + span];
    if (i - span - 1 >= 0) sum -= env[i - span - 1] * env[i - span - 1];
    smooth[i] = Math.sqrt(Math.max(0, sum) / (Math.min(count - 1, i + span) - Math.max(0, i - span) + 1));
  }
  const full = reference * 10 ** (-12 / 20);
  let rise = first;
  while (rise < last && smooth[rise] < full) rise++;
  let fall = last;
  while (fall > first && smooth[fall] < full) fall--;

  let power = 0;
  let blocks = 0;
  for (let i = first; i <= last; i++) {
    if (env[i] < reference * 0.1) continue;
    power += env[i] * env[i];
    blocks++;
  }
  const start = first * BLOCK;
  const end = Math.min(samples.length / rate, (last + 1) * BLOCK);
  return {
    start,
    end,
    head: rise * BLOCK - start,
    tail: Math.max(0, end - (fall + 1) * BLOCK),
    loudness: 10 * Math.log10(power / Math.max(1, blocks) + 1e-12),
    reference,
  };
}

interface Segment {
  from: number;
  onset: Float32Array;
  low: Float32Array;
  centroid: Float32Array;
  weight: Float32Array;
}

function bandEdges(rate: number): number[] {
  const edges = [1];
  const top = Math.min(rate / 2, 11000);
  for (let f = 60; f < top; f *= 2 ** (1 / 4)) {
    const bin = Math.round((f * FRAME) / rate);
    if (bin > edges[edges.length - 1]) edges.push(bin);
  }
  edges.push(Math.min(BINS, Math.round((top * FRAME) / rate)));
  return edges;
}

function peaksOnly(raw: Float32Array, span: number): Float32Array {
  const frames = raw.length;
  const out = new Float32Array(frames);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < Math.min(frames, span); i++) { sum += raw[i]; count++; }
  for (let i = 0; i < frames; i++) {
    if (i + span < frames) { sum += raw[i + span]; count++; }
    if (i - span - 1 >= 0) { sum -= raw[i - span - 1]; count--; }
    out[i] = Math.max(0, raw[i] - sum / count);
  }
  return out;
}

function spectrum(samples: Float32Array, rate: number, from: number, to: number, reference: number): Segment {
  const first = Math.max(0, Math.floor(from * rate));
  const last = Math.min(samples.length, Math.ceil(to * rate));
  const frames = Math.max(0, Math.floor((last - first - FRAME) / HOP) + 1);
  const edges = bandEdges(rate);
  const bands = edges.length - 1;
  const lowBins = Math.ceil((150 * FRAME) / rate);
  const all = new Float32Array(frames);
  const low = new Float32Array(frames);
  const centroid = new Float32Array(frames);
  const weight = new Float32Array(frames);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const magnitudes = [new Float64Array(BINS), new Float64Array(BINS)];
  let previous = new Float32Array(bands);
  let current = new Float32Array(bands);
  const gain = 1 / (reference * FRAME * 0.25);
  const hzPerBin = rate / FRAME;
  let previousLow = 0;

  for (let pair = 0; pair < frames; pair += 2) {
    const second = pair + 1 < frames;
    const at = first + pair * HOP;
    for (let i = 0; i < FRAME; i++) {
      re[i] = samples[at + i] * HANN[i];
      im[i] = second ? samples[at + HOP + i] * HANN[i] : 0;
    }
    fft(re, im);
    for (let k = 1; k < BINS; k++) {
      const m = FRAME - k;
      const ar = re[k] + re[m];
      const ai = im[k] - im[m];
      const br = im[k] + im[m];
      const bi = re[m] - re[k];
      magnitudes[0][k] = 0.5 * Math.sqrt(ar * ar + ai * ai);
      magnitudes[1][k] = 0.5 * Math.sqrt(br * br + bi * bi);
    }
    for (let half = 0; half < (second ? 2 : 1); half++) {
      const n = pair + half;
      const magnitude = magnitudes[half];
      let total = 0;
      let moment = 0;
      let flux = 0;
      for (let b = 0; b < bands; b++) {
        let sum = 0;
        for (let k = edges[b]; k < edges[b + 1]; k++) {
          sum += magnitude[k];
          moment += magnitude[k] * k;
        }
        total += sum;
        current[b] = Math.log1p(60 * sum * gain);
      }
      for (let b = 0; b < bands; b++) {
        const before = Math.max(previous[b], previous[b - 1] ?? 0, previous[b + 1] ?? 0);
        const rise = current[b] - before;
        if (rise > 0) flux += rise;
      }
      let bass = 0;
      for (let k = 1; k <= lowBins; k++) bass += magnitude[k];
      bass = Math.sqrt(bass * gain);
      if (n) {
        all[n] = flux / bands;
        low[n] = Math.max(0, bass - previousLow);
      }
      previousLow = bass;
      const power = total * gain;
      if (power > 0.05) {
        centroid[n] = (moment / total) * hzPerBin;
        weight[n] = power;
      }
      const swap = previous;
      previous = current;
      current = swap;
    }
  }

  const span = Math.round((0.4 * rate) / HOP);
  return { from: first / rate, onset: peaksOnly(all, span), low: peaksOnly(low, span), centroid, weight };
}

function slice(segment: Segment, fps: number, from: number, to: number): Segment {
  const a = Math.max(0, Math.round((from - segment.from) * fps));
  const b = Math.min(segment.onset.length, Math.max(a, Math.round((to - segment.from) * fps)));
  return {
    from: segment.from + a / fps,
    onset: segment.onset.subarray(a, b),
    low: segment.low.subarray(a, b),
    centroid: segment.centroid.subarray(a, b),
    weight: segment.weight.subarray(a, b),
  };
}

function brightnessOf(segments: Segment[]): number {
  const STEP = 1.03;
  const histogram = new Float64Array(220);
  let total = 0;
  for (const s of segments) {
    for (let i = 0; i < s.centroid.length; i++) {
      if (!s.centroid[i]) continue;
      const bucket = Math.min(histogram.length - 1, Math.max(0, Math.floor(Math.log(s.centroid[i] / 30) / Math.log(STEP))));
      histogram[bucket] += s.weight[i];
      total += s.weight[i];
    }
  }
  let sum = 0;
  for (let i = 0; total && i < histogram.length; i++) {
    sum += histogram[i];
    if (sum >= total / 2) return 30 * STEP ** (i + 0.5);
  }
  return 0;
}

function attacks(onset: Float32Array, fps: number): { count: number; seconds: number } {
  if (onset.length < 3) return { count: 0, seconds: onset.length / fps };
  let mean = 0;
  for (const v of onset) mean += v;
  mean /= onset.length;
  const threshold = Math.max(0.02, mean * 2);
  const gap = Math.round(fps * 0.07);
  let count = 0;
  let previous = -gap;
  for (let i = 1; i < onset.length - 1; i++) {
    if (onset[i] > threshold && onset[i] >= onset[i - 1] && onset[i] > onset[i + 1] && i - previous >= gap) {
      count++;
      previous = i;
    }
  }
  return { count, seconds: onset.length / fps };
}

function blur(values: Float32Array): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = 0.25 * (values[i - 2] ?? 0) + 0.6 * (values[i - 1] ?? 0) + values[i] + 0.6 * (values[i + 1] ?? 0) + 0.25 * (values[i + 2] ?? 0);
  }
  return out;
}

function correlate(segments: Float32Array[], maxLag: number): Float64Array {
  const r = new Float64Array(maxLag + 1);
  let zero = 0;
  for (const onset of segments) {
    const n = onset.length;
    if (n < 2) continue;
    const z = blur(onset);
    let mean = 0;
    for (let i = 0; i < n; i++) mean += z[i];
    mean /= n;
    for (let i = 0; i < n; i++) z[i] -= mean;
    let power = 0;
    for (let i = 0; i < n; i++) power += z[i] * z[i];
    zero += power;
    for (let lag = 1; lag <= maxLag && lag < n; lag++) {
      let sum = 0;
      for (let i = lag; i < n; i++) sum += z[i] * z[i - lag];
      r[lag] += sum * (n / (n - lag));
    }
  }
  if (zero > 0) for (let lag = 1; lag <= maxLag; lag++) r[lag] /= zero;
  r[0] = zero > 0 ? 1 : 0;
  return r;
}

function near(r: Float64Array, lag: number): number {
  const from = Math.max(1, Math.floor(lag - 1));
  const to = Math.min(r.length - 1, Math.ceil(lag + 1));
  let best = -1;
  for (let i = from; i <= to; i++) if (r[i] > best) best = r[i];
  return best;
}

const prior = (bpm: number) => Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.85) ** 2);
const support = (r: Float64Array, period: number) => near(r, period) + 0.5 * near(r, period * 2) + 0.3 * near(r, period * 4);

function candidates(r: Float64Array, fps: number): number[] {
  const scored: { period: number; score: number }[] = [];
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm *= 1.004) {
    const period = (60 * fps) / bpm;
    const at = Math.floor(period);
    const frac = period - at;
    const here = r[at] * (1 - frac) + r[at + 1] * frac;
    scored.push({ period, score: Math.max(0, here + support(r, period) - near(r, period)) * prior(bpm) });
  }
  const peaks = scored
    .filter((s, i) => s.score > 0 && s.score >= (scored[i - 1]?.score ?? 0) && s.score > (scored[i + 1]?.score ?? 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const out: number[] = [];
  for (const { period } of peaks) {
    for (const ratio of [1, 2 / 3, 1.5]) {
      const p = period * ratio;
      const bpm = (60 * fps) / p;
      if (bpm >= MIN_BPM && bpm <= MAX_BPM && near(r, p) > 0.04 && !out.some((q) => Math.abs(q / p - 1) < 0.03)) out.push(p);
    }
  }
  return out;
}

interface Fit {
  period: number;
  phase: number;
  contrast: number;
}

function comb(curve: Float32Array, period: number, fine: boolean): Fit {
  const n = curve.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += curve[i];
  mean /= n || 1;

  const score = (p: number, phase: number) => {
    let sum = 0;
    let count = 0;
    for (let t = phase; t < n - 1; t += p) {
      const i = t | 0;
      const f = t - i;
      sum += curve[i] * (1 - f) + curve[i + 1] * f;
      count++;
    }
    return count ? sum / count : 0;
  };

  let bestPeriod = period;
  let bestPhase = 0;
  let bestScore = -1;
  const search = (centre: number, spread: number, step: number, phaseFrom: number, phaseTo: number, phaseStep: number) => {
    for (let p = centre - spread; p <= centre + spread; p += step) {
      for (let phase = phaseFrom; phase < phaseTo; phase += phaseStep) {
        const at = phase < 0 ? phase + p : phase;
        const value = score(p, at);
        if (value > bestScore) {
          bestScore = value;
          bestPeriod = p;
          bestPhase = at;
        }
      }
    }
  };
  const beats = Math.max(4, n / period);
  search(period, period * 0.022, Math.max(0.01, 0.9 / beats), 0, period, fine ? 1 : 1.5);
  if (fine) search(bestPeriod, 0.9 / beats, Math.max(0.002, 0.09 / beats), bestPhase - 1, bestPhase + 1.01, 0.125);
  return { period: bestPeriod, phase: bestPhase % bestPeriod, contrast: mean > 0 ? bestScore / mean : 0 };
}

function choose(r: Float64Array, fps: number, curve: Float32Array): number | null {
  let best: number | null = null;
  let score = 0;
  for (const period of candidates(r, fps)) {
    const fit = comb(curve, period, false);
    const value = support(r, fit.period) * prior((60 * fps) / fit.period) * fit.contrast;
    if (value > score) {
      score = value;
      best = fit.period;
    }
  }
  return best;
}

function phaseOf(segment: Segment, period: number): number {
  const full = blur(segment.onset);
  const low = blur(segment.low);
  let fullSum = 0;
  let lowSum = 0;
  for (let i = 0; i < full.length; i++) { fullSum += full[i]; lowSum += low[i]; }
  if (fullSum <= 0) return 0;
  const lowShare = lowSum > fullSum * 0.05 ? 1.6 : 0;
  const mix = new Float32Array(full.length);
  for (let i = 0; i < full.length; i++) mix[i] = full[i] / fullSum + (lowShare ? (lowShare * low[i]) / lowSum : 0);
  let best = 0;
  let bestScore = -1;
  for (let phase = 0; phase < period; phase += 0.25) {
    let sum = 0;
    let count = 0;
    for (let t = phase; t < mix.length - 1; t += period) {
      const i = t | 0;
      sum += mix[i] * (1 - (t - i)) + mix[i + 1] * (t - i);
      count++;
    }
    if (count && sum / count > bestScore) {
      bestScore = sum / count;
      best = phase;
    }
  }
  return best;
}

function steadiness(curve: Float32Array, period: number, phase: number): number {
  const quarter = Math.floor(curve.length / 4);
  let total = 0;
  for (const v of curve) total += v;
  let judged = 0;
  let steady = 0;
  for (let q = 0; q < 4; q++) {
    const from = q * quarter;
    const to = from + quarter;
    let energy = 0;
    for (let i = from; i < to; i++) energy += curve[i];
    if (energy < total * 0.08) continue;
    let best = 0;
    let bestScore = -1;
    for (let shift = -period / 2; shift < period / 2; shift += 0.5) {
      let sum = 0;
      let t = phase + shift + Math.ceil((from - phase - shift) / period) * period;
      for (; t < to - 1; t += period) {
        const i = t | 0;
        if (i >= 0) sum += curve[i] * (1 - (t - i)) + curve[i + 1] * (t - i);
      }
      if (sum > bestScore) {
        bestScore = sum;
        best = shift;
      }
    }
    judged++;
    const slip = Math.min(Math.abs(best), period / 2 - Math.abs(best));
    if (slip <= Math.max(2, period * 0.07)) steady++;
  }
  let value = judged ? (steady / judged) ** 2 : 0;
  const half = curve.length >> 1;
  const halves = [curve.subarray(0, half), curve.subarray(half)];
  if (halves.every((part) => part.reduce((a, b) => a + b, 0) > total * 0.25)) {
    const [first, second] = halves.map((part) => comb(part, period, true).period);
    if (Math.abs(first / second - 1) > 0.012) value *= 0.4;
  }
  return value;
}

const onsetDelay = (rate: number) => (FRAME - HOP * 1.4) / rate;

function folded(a: number, b: number): number {
  let ratio = a / b;
  while (ratio > Math.SQRT2) ratio /= 2;
  while (ratio < Math.SQRT1_2) ratio *= 2;
  return Math.abs(ratio - 1);
}

function sureness(periodicity: number, contrast: number, seconds: number): number {
  const repeats = clamp01((periodicity - 0.08) / 0.34);
  const focused = clamp01((contrast - 1.4) / 1.6);
  return Math.sqrt(repeats * focused) * clamp01((seconds - 6) / 10);
}

function beatGrid(segment: Segment, fps: number, rate: number, known: number, late: boolean): BeatGrid | null {
  const { onset } = segment;
  if (onset.length < fps * 8) return null;
  const maxLag = Math.ceil((60 * fps) / MIN_BPM) * 4 + 2;
  const r = correlate([onset], Math.min(maxLag, onset.length - 1));
  const curve = blur(onset);
  let period = choose(r, fps, curve);
  if (known) {
    const expected = (60 * fps) / known;
    if (near(r, expected) > 0.15) period = expected;
  }
  if (!period) return null;
  const fit = comb(curve, period, true);
  let bpm = (60 * fps) / fit.period;
  if (known) {
    while (bpm > known * Math.SQRT2) bpm /= 2;
    while (bpm < known * Math.SQRT1_2) bpm *= 2;
  }
  const frames = (60 * fps) / bpm;
  const seconds = frames / fps;
  const phase = phaseOf(segment, frames);
  let time = segment.from + phase / fps + onsetDelay(rate);
  const anchor = late ? segment.from + onset.length / fps : segment.from;
  time += Math.floor((anchor - time) / seconds) * seconds;
  if (!late && time < segment.from) time += seconds;
  let confidence = sureness(near(r, fit.period), fit.contrast, onset.length / fps)
    * steadiness(curve, fit.period, fit.phase);
  if (known && folded(bpm, known) > 0.02) confidence *= 0.5;
  return { bpm: Math.round(bpm * 1000) / 1000, time: Math.round(time * 10000) / 10000, confidence: Math.round(confidence * 100) / 100 };
}

export function analyse(samples: Float32Array, rate: number): TrackFeatures {
  const duration = samples.length / rate;
  const found = level(samples, rate);
  if (!found) {
    return {
      duration, start: 0, end: duration, head: 0, tail: 0, loudness: -120, bpm: 0, confidence: 0,
      intro: null, outro: null, brightness: 0, onsetRate: 0, energy: 0,
    };
  }
  const { start, end, reference } = found;
  const fps = rate / HOP;
  const length = end - start;
  const window = (from: number, to: number) => spectrum(samples, rate, from, to, reference);

  let intro: Segment;
  let outro: Segment;
  let stretches: Segment[];
  if (length <= EDGE * 2 + 80) {
    const all = window(start, end);
    intro = slice(all, fps, start, start + EDGE);
    outro = slice(all, fps, end - EDGE, end);
    stretches = [all];
  } else {
    intro = window(start, start + EDGE);
    outro = window(end - EDGE, end);
    const room = length - EDGE * 2 - 24;
    stretches = [intro, ...[0.2, 0.5, 0.8].map((at) => window(start + EDGE + room * at, start + EDGE + room * at + 24)), outro];
  }

  const maxLag = Math.ceil((60 * fps) / MIN_BPM) * 4 + 2;
  const r = correlate(stretches.map((s) => s.onset), maxLag);
  const longest = stretches.reduce((a, b) => (b.onset.length > a.onset.length ? b : a));
  const period = choose(r, fps, blur(longest.onset));
  let bpm = 0;
  let confidence = 0;
  if (period) {
    const fits = stretches
      .filter((s) => s.onset.length > fps * 8)
      .map((s) => ({ fit: comb(blur(s.onset), period, true), seconds: s.onset.length / fps }));
    if (fits.length) {
      const ordered = [...fits].sort((a, b) => a.fit.period - b.fit.period);
      const middle = ordered[Math.floor(ordered.length / 2)].fit;
      const agreeing = fits.filter((f) => Math.abs(f.fit.period / middle.period - 1) < 0.012);
      const seconds = agreeing.reduce((a, f) => a + f.seconds, 0);
      const exact = agreeing.reduce((a, f) => a + f.fit.period * f.seconds, 0) / seconds;
      const contrast = agreeing.reduce((a, f) => a + f.fit.contrast * f.seconds, 0) / seconds;
      bpm = (60 * fps) / exact;
      const share = seconds / fits.reduce((a, f) => a + f.seconds, 0);
      const curve = blur(longest.onset);
      const steady = steadiness(curve, exact, comb(curve, exact, true).phase);
      confidence = sureness(near(r, exact), contrast, length) * (0.4 + 0.6 * share) * (0.45 + 0.55 * steady);
    }
  }
  if (confidence < 0.08) bpm = 0;

  const introGrid = beatGrid(slice(intro, fps, start, start + BEATS), fps, rate, bpm, false);
  const outroGrid = beatGrid(slice(outro, fps, end - BEATS, end), fps, rate, bpm, true);

  const attackSum = stretches.reduce(
    (sum, s) => {
      const a = attacks(s.onset, fps);
      return { count: sum.count + a.count, seconds: sum.seconds + a.seconds };
    },
    { count: 0, seconds: 0 },
  );
  const onsetRate = attackSum.seconds ? attackSum.count / attackSum.seconds : 0;
  const brightness = brightnessOf(stretches);

  const loud = clamp01((found.loudness + 30) / 22);
  const busy = clamp01((onsetRate - 0.6) / 5.4);
  const pace = bpm && confidence > 0.3 ? clamp01((bpm - 70) / 100) : 0.35;
  const energy = clamp01(0.45 * loud + 0.4 * busy + 0.15 * pace);

  return {
    duration, start, end, head: found.head, tail: found.tail, loudness: found.loudness,
    bpm: Math.round(bpm * 100) / 100, confidence: Math.round(confidence * 100) / 100,
    intro: introGrid, outro: outroGrid,
    brightness: Math.round(brightness), onsetRate: Math.round(onsetRate * 100) / 100,
    energy: Math.round(energy * 1000) / 1000,
  };
}
