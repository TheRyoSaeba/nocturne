export interface Loudness {
  integrated: number;
  peak: number;
}

export const TARGET_LUFS = -18;

function kWeighting(sampleRate: number): number[][] {
  let k = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  let q = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20);
  const vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const shelf = [
    (vh + (vb * k) / q + k * k) / a0,
    (2 * (k * k - vh)) / a0,
    (vh - (vb * k) / q + k * k) / a0,
    (2 * (k * k - 1)) / a0,
    (1 - k / q + k * k) / a0,
  ];
  k = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  q = 0.5003270373238773;
  a0 = 1 + k / q + k * k;
  const highpass = [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  return [shelf, highpass];
}

function channelWeights(count: number): number[] {
  if (count === 1) return [2];
  if (count === 4) return [1, 1, 1.41, 1.41];
  if (count === 5) return [1, 1, 1, 1.41, 1.41];
  if (count === 6) return [1, 1, 1, 0, 1.41, 1.41];
  return new Array<number>(count).fill(1);
}

const toLufs = (power: number) => -0.691 + 10 * Math.log10(power);
const toPower = (lufs: number) => 10 ** ((lufs + 0.691) / 10);
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function measureLoudness(channels: Float32Array[], sampleRate: number): Loudness {
  const length = channels[0]?.length ?? 0;
  const step = Math.round(sampleRate / 10);
  const energy = new Float64Array(Math.max(1, Math.ceil(length / step)));
  const [[b0, b1, b2, a1, a2], [c0, c1, c2, d1, d2]] = kWeighting(sampleRate);
  const weights = channelWeights(channels.length);
  let peak = 0;

  channels.forEach((samples, channel) => {
    const weight = weights[channel];
    let z1 = 0;
    let z2 = 0;
    let z3 = 0;
    let z4 = 0;
    for (let start = 0, slice = 0; start < length; start += step, slice++) {
      let sum = 0;
      const end = Math.min(length, start + step);
      for (let i = start; i < end; i++) {
        const x = samples[i];
        const magnitude = x < 0 ? -x : x;
        if (magnitude > peak) peak = magnitude;
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        const w = c0 * y + z3;
        z3 = c1 * y - d1 * w + z4;
        z4 = c2 * y - d2 * w;
        sum += w * w;
      }
      energy[slice] += weight * sum;
    }
  });

  const whole = Math.floor(length / step);
  const blocks: number[] = [];
  for (let i = 0; i + 4 <= whole; i++) blocks.push((energy[i] + energy[i + 1] + energy[i + 2] + energy[i + 3]) / (4 * step));
  if (!blocks.length && length) blocks.push(energy.reduce((a, b) => a + b, 0) / length);

  const audible = blocks.filter((p) => p > toPower(-70));
  if (!audible.length) return { integrated: -Infinity, peak };
  const gate = toPower(toLufs(mean(audible)) - 10);
  return { integrated: toLufs(mean(audible.filter((p) => p > gate))), peak };
}

export function loudnessGain({ integrated, peak }: Loudness, target = TARGET_LUFS): number {
  if (!Number.isFinite(integrated)) return 1;
  let gain = 10 ** ((target - integrated) / 20);
  if (peak > 0 && gain * peak > 1) gain = 1 / peak;
  return Math.min(gain, 4);
}
