declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor): void;

export interface TapeData {
  start: number;
  rate: number;
  left: Int16Array<ArrayBuffer>;
  right: Int16Array<ArrayBuffer>;
  gain: number;
}

export type ScratchMessage =
  | { type: 'tape'; slot: 'file' | 'live'; tape: TapeData | null }
  | { type: 'grab'; time: number }
  | { type: 'move'; time: number; speed: number }
  | { type: 'drop' };

export type ScratchReport = { type: 'at'; time: number; level: number; heard: boolean };

export type TapeMessage =
  | { type: 'run'; time: number; speed: number }
  | { type: 'hold' }
  | { type: 'cut' }
  | { type: 'copy'; ticket: number };

export type TapeCopy = { type: 'copy'; ticket: number; tape: TapeData | null };

const KEEP_SECONDS = 60;
const JUMP = 0.35;

class Tape extends AudioWorkletProcessor {
  private readonly size = Math.round(sampleRate * KEEP_SECONDS);
  private readonly left = new Int16Array(this.size);
  private readonly right = new Int16Array(this.size);
  private write = 0;
  private filled = 0;
  private running = false;
  private head = 0;
  private speed = 1;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<TapeMessage>) => {
      if (data.type === 'run') {
        if (Math.abs(data.time - this.head) > JUMP || data.speed !== this.speed) {
          this.filled = 0;
          this.head = data.time;
          this.speed = data.speed;
        } else this.head += (data.time - this.head) * 0.15;
        this.running = true;
      } else if (data.type === 'hold') this.running = false;
      else if (data.type === 'cut') {
        this.running = false;
        this.filled = 0;
      } else this.copy(data.ticket);
    };
  }

  private copy(ticket: number): void {
    if (!this.filled) {
      this.port.postMessage({ type: 'copy', ticket, tape: null } satisfies TapeCopy);
      return;
    }
    const from = (this.write - this.filled + this.size) % this.size;
    const ordered = (ring: Int16Array) => {
      const out = new Int16Array(this.filled);
      const first = Math.min(this.filled, this.size - from);
      out.set(ring.subarray(from, from + first));
      out.set(ring.subarray(0, this.filled - first), first);
      return out;
    };
    const rate = sampleRate / this.speed;
    const tape: TapeData = {
      start: this.head - this.filled / rate, rate, gain: 1, left: ordered(this.left), right: ordered(this.right),
    };
    this.port.postMessage({ type: 'copy', ticket, tape } satisfies TapeCopy, [tape.left.buffer, tape.right.buffer]);
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    if (!this.running || !input?.length) return true;
    const left = input[0];
    const right = input[1] ?? left;
    for (let i = 0; i < left.length; i++) {
      this.left[this.write] = Math.max(-1, Math.min(1, left[i])) * 32767;
      this.right[this.write] = Math.max(-1, Math.min(1, right[i])) * 32767;
      this.write = (this.write + 1) % this.size;
    }
    this.filled = Math.min(this.size, this.filled + left.length);
    this.head += (left.length / sampleRate) * this.speed;
    return true;
  }
}

function sampleAt(data: Int16Array, at: number): number {
  const i = Math.floor(at);
  const t = at - i;
  const a = data[i - 1] ?? data[i];
  const b = data[i];
  const c = data[i + 1] ?? b;
  const d = data[i + 2] ?? c;
  return (b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))) / 32768;
}

class Scratch extends AudioWorkletProcessor {
  private file: TapeData | null = null;
  private live: TapeData | null = null;
  private position = 0;
  private velocity = 0;
  private target = 0;
  private targetSpeed = 0;
  private speed = 0;
  private since = 0;
  private level = 0;
  private wanted = 0;
  private quanta = 0;
  private heard = false;
  private inL = 0;
  private inR = 0;
  private outL = 0;
  private outR = 0;
  private readonly keep = Math.exp((-2 * Math.PI * 22) / sampleRate);
  private readonly follow = 1 - Math.exp(-1 / (sampleRate * 0.008));
  private readonly ease = 1 - Math.exp(-1 / (sampleRate * 0.02));
  private readonly fade = 1 - Math.exp(-1 / (sampleRate * 0.012));

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ScratchMessage>) => {
      if (data.type === 'tape') {
        if (data.slot === 'file') this.file = data.tape;
        else this.live = data.tape;
      } else if (data.type === 'grab') {
        this.position = this.target = data.time;
        this.velocity = this.targetSpeed = this.speed = this.since = 0;
        this.wanted = 1;
      } else if (data.type === 'move') {
        this.target = data.time;
        this.targetSpeed = data.speed;
        this.since = 0;
      } else this.wanted = 0;
    };
  }

  private tapeFor(time: number): TapeData | null {
    for (const tape of [this.file, this.live]) {
      if (tape && time >= tape.start && time < tape.start + tape.left.length / tape.rate) return tape;
    }
    return null;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const left = outputs[0][0];
    const right = outputs[0][1] ?? left;
    if (!this.wanted && this.level < 1e-4) {
      this.level = 0;
      return true;
    }
    let peak = 0;
    const limit = sampleRate * 0.07;
    for (let i = 0; i < left.length; i++) {
      const fresh = this.since < limit;
      const goal = this.target + (this.targetSpeed * Math.min(this.since, limit)) / sampleRate;
      this.since++;
      this.speed += ((fresh ? this.targetSpeed : 0) - this.speed) * this.ease;
      const settle = fresh && Math.abs(this.targetSpeed) > 0.15 ? 0.07 : 0.03;
      const want = (this.speed + (goal - this.position) / settle) / sampleRate;
      this.velocity += (want - this.velocity) * this.follow;
      this.position += this.velocity;
      this.level += (this.wanted - this.level) * this.fade;

      let l = 0;
      let r = 0;
      const tape = this.tapeFor(this.position);
      if (tape) {
        const at = (this.position - tape.start) * tape.rate;
        const step = this.velocity * tape.rate;
        const taps = Math.min(6, Math.max(1, Math.round(Math.abs(step))));
        for (let k = 0; k < taps; k++) {
          const offset = at - (step * k) / taps;
          l += sampleAt(tape.left, offset) || 0;
          r += sampleAt(tape.right, offset) || 0;
        }
        l = (l / taps) * tape.gain;
        r = (r / taps) * tape.gain;
        this.heard = true;
      }
      this.outL = l - this.inL + this.keep * this.outL;
      this.outR = r - this.inR + this.keep * this.outR;
      this.inL = l;
      this.inR = r;
      left[i] = this.outL * this.level;
      right[i] = this.outR * this.level;
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    if (++this.quanta >= 6) {
      this.quanta = 0;
      this.port.postMessage({ type: 'at', time: this.position, level: peak, heard: this.heard } satisfies ScratchReport);
      this.heard = false;
    }
    return true;
  }
}

registerProcessor('nocturne-tape', Tape);
registerProcessor('nocturne-scratch', Scratch);
