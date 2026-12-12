const HALF = 16;
const PHASES = 512;
const SIZE = 1 << 16;
const MASK = SIZE - 1;

const frameSize = (sampleRate: number) => (sampleRate <= 50000 ? 4096 : sampleRate <= 100000 ? 8192 : 16384);

export const pitchLatency = (sampleRate: number): number => frameSize(sampleRate) + 256;

export const pitchRatio = (semitones: number): number => 2 ** (semitones / 12);

class Fft {
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly reversed: Uint32Array;

  constructor(private readonly n: number) {
    this.cos = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n));
    this.sin = Float64Array.from({ length: n / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / n));
    const bits = Math.log2(n);
    this.reversed = Uint32Array.from({ length: n }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      return r;
    });
  }

  run(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
    const { n, cos, sin, reversed } = this;
    for (let i = 0; i < n; i++) {
      const j = reversed[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const stride = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * stride];
          const wi = sign * sin[k * stride];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}

interface Spectrum {
  re: Float64Array;
  im: Float64Array;
}

export class PitchShifter {
  private readonly n: number;
  private readonly hop: number;
  private readonly delay: number;
  private readonly fft: Fft;
  private readonly window: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly now: Spectrum[];
  private readonly before: Spectrum[];
  private readonly shifted: Spectrum[];
  private readonly power: Float64Array;
  private readonly lastPower: Float64Array;
  private readonly peaks: Int32Array;
  private readonly regionFrom: Int32Array;
  private readonly regionTo: Int32Array;
  private readonly angles: Float64Array;
  private readonly input = [new Float32Array(SIZE), new Float32Array(SIZE)];
  private readonly stretched = [new Float32Array(SIZE), new Float32Array(SIZE)];
  private readonly table = new Float32Array((PHASES + 1) * HALF * 2);
  private received = 0;
  private analysis = 0;
  private lastStart = -1;
  private produced = 0;
  private read = 0;
  private ratio = 1;

  constructor(sampleRate: number, ratio: number) {
    const n = (this.n = frameSize(sampleRate));
    const bins = n / 2 + 1;
    this.hop = n / 4;
    this.delay = pitchLatency(sampleRate);
    this.fft = new Fft(n);
    this.window = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    const spectrum = (): Spectrum => ({ re: new Float64Array(bins), im: new Float64Array(bins) });
    this.now = [spectrum(), spectrum()];
    this.before = [spectrum(), spectrum()];
    this.shifted = [spectrum(), spectrum()];
    this.power = new Float64Array(bins);
    this.lastPower = new Float64Array(bins);
    this.peaks = new Int32Array(bins);
    this.regionFrom = new Int32Array(bins);
    this.regionTo = new Int32Array(bins);
    this.angles = new Float64Array(bins);
    this.setRatio(ratio);
  }

  setRatio(ratio: number): void {
    this.ratio = Math.min(2, Math.max(0.5, ratio));
    const cutoff = Math.min(1, 1 / this.ratio) * 0.92;
    for (let p = 0; p <= PHASES; p++) {
      const fraction = p / PHASES;
      const row = p * HALF * 2;
      let sum = 0;
      for (let j = 0; j < HALF * 2; j++) {
        const x = j - HALF + 1 - fraction;
        const sinc = x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x);
        const w = (x + HALF) / (HALF * 2);
        const window = 0.42 - 0.5 * Math.cos(2 * Math.PI * w) + 0.08 * Math.cos(4 * Math.PI * w);
        this.table[row + j] = sinc * window;
        sum += sinc * window;
      }
      for (let j = 0; j < HALF * 2; j++) this.table[row + j] /= sum;
    }
  }

  private analyse(start: number): void {
    const { n, re, im, window } = this;
    const [left, right] = this.input;
    for (let i = 0; i < n; i++) {
      re[i] = left[(start + i) & MASK] * window[i];
      im[i] = right[(start + i) & MASK] * window[i];
    }
    this.fft.run(re, im, -1);
    const [l, r] = this.now;
    for (let k = 0; k <= n / 2; k++) {
      const m = (n - k) & (n - 1);
      l.re[k] = (re[k] + re[m]) / 2;
      l.im[k] = (im[k] - im[m]) / 2;
      r.re[k] = (im[k] + im[m]) / 2;
      r.im[k] = (re[m] - re[k]) / 2;
      this.power[k] = l.re[k] * l.re[k] + l.im[k] * l.im[k] + r.re[k] * r.re[k] + r.im[k] * r.im[k];
    }
  }

  private rotate(advance: number): void {
    const { n, hop, power, lastPower, peaks, now, before, shifted } = this;
    const last = n / 2;
    let count = 0;
    for (let k = 2; k < last - 1; k++) {
      const p = power[k];
      if (p > 1e-12 && p > power[k - 1] && p >= power[k + 1] && p > power[k - 2] && p >= power[k + 2]) peaks[count++] = k;
    }
    const { regionFrom, regionTo, angles } = this;
    let from = 1;
    for (let i = 0; i < count; i++) {
      const peak = peaks[i];
      let to = last - 1;
      if (i + 1 < count) {
        let quietest = peak + 1;
        for (let k = peak + 2; k < peaks[i + 1]; k++) if (power[k] < power[quietest]) quietest = k;
        to = quietest;
      }
      const c = now[0].re[peak] ** 2 + now[0].im[peak] ** 2 >= now[1].re[peak] ** 2 + now[1].im[peak] ** 2 ? 0 : 1;
      let angle = 0;
      if (advance > 0 && power[peak] < 9 * lastPower[peak]) {
        const phase = Math.atan2(now[c].im[peak], now[c].re[peak]);
        const omega = (2 * Math.PI * peak) / n;
        let drift = phase - Math.atan2(before[c].im[peak], before[c].re[peak]) - omega * advance;
        drift -= 2 * Math.PI * Math.round(drift / (2 * Math.PI));
        const target = Math.atan2(shifted[c].im[peak], shifted[c].re[peak]) + (omega + drift / advance) * hop;
        angle = target - phase;
      }
      regionFrom[i] = from;
      regionTo[i] = to;
      angles[i] = angle;
      from = to + 1;
    }
    if (from < last) {
      regionFrom[count] = from;
      regionTo[count] = last - 1;
      angles[count] = 0;
      count++;
    }
    this.apply(count);
    for (const c of [0, 1]) {
      shifted[c].re[0] = now[c].re[0];
      shifted[c].im[0] = 0;
      shifted[c].re[last] = now[c].re[last];
      shifted[c].im[last] = 0;
      before[c].re.set(now[c].re);
      before[c].im.set(now[c].im);
    }
    lastPower.set(power);
  }

  private apply(count: number): void {
    const { regionFrom, regionTo, angles } = this;
    for (let i = 0; i < count; i++) {
      const cos = Math.cos(angles[i]);
      const sin = Math.sin(angles[i]);
      for (let c = 0; c < 2; c++) {
        const { re, im } = this.now[c];
        const out = this.shifted[c];
        for (let k = regionFrom[i]; k <= regionTo[i]; k++) {
          out.re[k] = re[k] * cos - im[k] * sin;
          out.im[k] = re[k] * sin + im[k] * cos;
        }
      }
    }
  }

  private synthesise(): void {
    const { n, hop, re, im, window } = this;
    const [l, r] = this.shifted;
    for (let k = 0; k <= n / 2; k++) {
      re[k] = l.re[k] - r.im[k];
      im[k] = l.im[k] + r.re[k];
      if (k > 0 && k < n / 2) {
        re[n - k] = l.re[k] + r.im[k];
        im[n - k] = r.re[k] - l.im[k];
      }
    }
    this.fft.run(re, im, 1);
    const scale = 1 / (n * 1.5);
    const [left, right] = this.stretched;
    for (let i = n - hop; i < n; i++) {
      left[(this.produced + i) & MASK] = 0;
      right[(this.produced + i) & MASK] = 0;
    }
    for (let i = 0; i < n; i++) {
      const at = (this.produced + i) & MASK;
      left[at] += re[i] * window[i] * scale;
      right[at] += im[i] * window[i] * scale;
    }
    this.produced += hop;
  }

  private frame(): void {
    const start = Math.floor(this.analysis);
    this.analyse(start);
    this.rotate(this.lastStart < 0 ? 0 : start - this.lastStart);
    this.synthesise();
    this.lastStart = start;
    this.analysis += this.hop / this.ratio;
  }

  process(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array): void {
    const frames = outLeft.length;
    for (let i = 0; i < frames; i++) {
      this.input[0][(this.received + i) & MASK] = inLeft[i];
      this.input[1][(this.received + i) & MASK] = inRight[i];
    }
    this.received += frames;
    while (this.received >= Math.floor(this.analysis) + this.n) this.frame();

    const primed = this.received >= this.delay;
    const [left, right] = this.stretched;
    const table = this.table;
    for (let n = 0; n < frames; n++) {
      const index = Math.floor(this.read);
      if (!primed || index + HALF >= this.produced) {
        outLeft[n] = 0;
        outRight[n] = 0;
        continue;
      }
      const exact = (this.read - index) * PHASES;
      const phase = Math.floor(exact);
      const mix = exact - phase;
      const a = phase * HALF * 2;
      const b = a + HALF * 2;
      let l = 0;
      let r = 0;
      for (let j = 0; j < HALF * 2; j++) {
        const h = table[a + j] + (table[b + j] - table[a + j]) * mix;
        const at = (index + j - HALF + 1) & MASK;
        l += left[at] * h;
        r += right[at] * h;
      }
      outLeft[n] = l;
      outRight[n] = r;
      this.read += this.ratio;
    }
  }
}
