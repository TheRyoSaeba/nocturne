import { PitchShifter } from './pitch';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor): void;

const QUANTUM = 128;
const SILENCE = new Float32Array(QUANTUM);

const SECTIONS = 12;

export interface CascadeState {
  coefficients: number[];
  gain: number;
}

class Cascade extends AudioWorkletProcessor {
  private readonly now = new Float64Array(SECTIONS * 5);
  private readonly goal = new Float64Array(SECTIONS * 5);
  private readonly memory = new Float64Array(SECTIONS * 2 * 2);
  private gain = 1;
  private gainGoal = 1;
  private alive = true;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const state = options.processorOptions as CascadeState;
    this.goal.set(state.coefficients);
    this.now.set(state.coefficients);
    this.gain = this.gainGoal = state.gain;
    this.port.onmessage = (event: MessageEvent<CascadeState | 'dispose'>) => {
      if (event.data === 'dispose') this.alive = false;
      else {
        this.goal.set(event.data.coefficients);
        this.gainGoal = event.data.gain;
      }
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0];
    const frames = output[0].length;
    const { now, goal, memory } = this;

    const gainFrom = this.gain;
    let gainTo = gainFrom + (this.gainGoal - gainFrom) * 0.3;
    if (Math.abs(this.gainGoal - gainTo) < 1e-7) gainTo = this.gainGoal;
    this.gain = gainTo;

    for (let c = 0; c < output.length; c++) {
      const source = input[c] ?? input[0] ?? SILENCE;
      const target = output[c];
      if (gainFrom === 1 && gainTo === 1) target.set(source);
      else for (let i = 0; i < frames; i++) target[i] = source[i] * (gainFrom + ((gainTo - gainFrom) * (i + 1)) / frames);
    }

    for (let s = 0; s < SECTIONS; s++) {
      const at = s * 5;
      const was0 = now[at];
      const was1 = now[at + 1];
      const was2 = now[at + 2];
      const was3 = now[at + 3];
      const was4 = now[at + 4];
      let moving = false;
      for (let k = at; k < at + 5; k++) {
        if (now[k] === goal[k]) continue;
        let next = now[k] + (goal[k] - now[k]) * 0.3;
        if (Math.abs(goal[k] - next) < 1e-10) next = goal[k];
        now[k] = next;
        moving = true;
      }
      if (!moving && was0 === 1 && was1 === 0 && was2 === 0 && was3 === 0 && was4 === 0) {
        memory.fill(0, s * 4, s * 4 + 4);
        continue;
      }
      const d0 = (now[at] - was0) / frames;
      const d1 = (now[at + 1] - was1) / frames;
      const d2 = (now[at + 2] - was2) / frames;
      const d3 = (now[at + 3] - was3) / frames;
      const d4 = (now[at + 4] - was4) / frames;
      for (let c = 0; c < output.length && c < 2; c++) {
        const data = output[c];
        const slot = s * 4 + c * 2;
        let z1 = memory[slot];
        let z2 = memory[slot + 1];
        let b0 = was0;
        let b1 = was1;
        let b2 = was2;
        let a1 = was3;
        let a2 = was4;
        for (let i = 0; i < frames; i++) {
          if (moving) {
            b0 += d0;
            b1 += d1;
            b2 += d2;
            a1 += d3;
            a2 += d4;
          }
          const x = data[i];
          const y = b0 * x + z1;
          z1 = b1 * x - a1 * y + z2;
          z2 = b2 * x - a2 * y;
          data[i] = y;
        }
        memory[slot] = Math.abs(z1) < 1e-25 ? 0 : z1;
        memory[slot + 1] = Math.abs(z2) < 1e-25 ? 0 : z2;
      }
    }
    return this.alive;
  }
}

class Pitch extends AudioWorkletProcessor {
  private readonly shifter: PitchShifter;
  private alive = true;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    this.shifter = new PitchShifter(sampleRate, (options.processorOptions as { ratio: number }).ratio);
    this.port.onmessage = (event: MessageEvent<{ ratio: number } | 'dispose'>) => {
      if (event.data === 'dispose') this.alive = false;
      else this.shifter.setRatio(event.data.ratio);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0];
    const left = input[0] ?? SILENCE;
    this.shifter.process(left, input[1] ?? left, output[0], output[1] ?? new Float32Array(output[0].length));
    return this.alive;
  }
}

export interface MeterFrame {
  rms: [number, number];
  peak: [number, number];
  outPeak: [number, number];
  clips: number;
}

class Meter extends AudioWorkletProcessor {
  private watching = false;
  private frames = 0;
  private sum = [0, 0];
  private peak = [0, 0];
  private out = [0, 0];
  private clips = 0;
  private reported = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<'watch' | 'ignore' | 'reset'>) => {
      if (event.data === 'reset') this.clips = 0;
      else this.watching = event.data === 'watch';
      this.reported = -1;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const program = inputs[0];
    const sent = inputs[1];
    for (let c = 0; c < 2; c++) {
      const a = program[c] ?? program[0];
      if (a) {
        for (let i = 0; i < a.length; i++) {
          const v = Math.abs(a[i]);
          this.sum[c] += v * v;
          if (v > this.peak[c]) this.peak[c] = v;
        }
      }
      const b = sent[c] ?? sent[0];
      if (b) {
        for (let i = 0; i < b.length; i++) {
          const v = Math.abs(b[i]);
          if (v > this.out[c]) this.out[c] = v;
          if (v > 1 && (c === 0 || sent[1])) this.clips++;
        }
      }
    }
    this.frames += QUANTUM;
    if (this.frames >= sampleRate / 40) {
      if (this.watching || this.clips !== this.reported) {
        const frame: MeterFrame = {
          rms: [Math.sqrt(this.sum[0] / this.frames), Math.sqrt(this.sum[1] / this.frames)],
          peak: [this.peak[0], this.peak[1]],
          outPeak: [this.out[0], this.out[1]],
          clips: this.clips,
        };
        this.port.postMessage(frame);
        this.reported = this.clips;
      }
      this.frames = 0;
      this.sum = [0, 0];
      this.peak = [0, 0];
      this.out = [0, 0];
    }
    return true;
  }
}

registerProcessor('nocturne-biquads', Cascade);
registerProcessor('nocturne-pitch', Pitch);
registerProcessor('nocturne-meter', Meter);
