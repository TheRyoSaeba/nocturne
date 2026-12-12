import workletUrl from './worklet?worker&url';
import { DEFAULT_DSP, PEQ_MAX_BANDS, type CrossfeedSettings, type DspSettings } from '../../../shared/dsp';
import { design, IDENTITY } from './biquad';
import { pitchLatency, pitchRatio } from './pitch';
import type { CascadeState } from './worklet';

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_Q = 1.15;
export const eqType = (i: number): BiquadFilterType =>
  i === 0 ? 'lowshelf' : i === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';

export type StageId = 'eq' | 'peq' | 'vocal' | 'pitch' | 'width' | 'crossfeed' | 'balance';
const ORDER: StageId[] = ['eq', 'peq', 'vocal', 'pitch', 'width', 'crossfeed', 'balance'];

const FADE = 0.03;
const modules = new WeakMap<BaseAudioContext, Promise<void>>();

export function loadWorklets(ctx: BaseAudioContext): Promise<void> {
  let loading = modules.get(ctx);
  if (!loading) {
    loading = ctx.audioWorklet.addModule(workletUrl);
    modules.set(ctx, loading);
  }
  return loading;
}

function glide(ctx: BaseAudioContext, param: AudioParam, value: number): void {
  if (ctx.state === 'running') param.setTargetAtTime(value, ctx.currentTime, 0.02);
  else {
    param.cancelScheduledValues(0);
    param.value = value;
  }
}

interface Unit {
  readonly input: AudioNode;
  readonly output: AudioNode;
  readonly latency: number;
  dispose(): void;
}

function gainNode(ctx: BaseAudioContext, value = 1): GainNode {
  const node = ctx.createGain();
  node.gain.value = value;
  return node;
}

function stereoInput(ctx: BaseAudioContext): GainNode {
  const node = ctx.createGain();
  node.channelCount = 2;
  node.channelCountMode = 'explicit';
  node.channelInterpretation = 'speakers';
  return node;
}

function unit(input: AudioNode, output: AudioNode, nodes: AudioNode[]): Unit {
  return { input, output, latency: 0, dispose: () => { for (const node of nodes) node.disconnect(); } };
}

type EqUnit = Unit & { set(preamp: number, gains: number[]): void };

function graphicEq(ctx: BaseAudioContext, preamp: number, gains: number[]): EqUnit {
  const input = gainNode(ctx, 10 ** (preamp / 20));
  const filters = EQ_FREQUENCIES.map((frequency, i) => {
    const filter = ctx.createBiquadFilter();
    filter.type = eqType(i);
    filter.frequency.value = frequency;
    filter.Q.value = EQ_Q;
    filter.gain.value = gains[i] ?? 0;
    return filter;
  });
  let node: AudioNode = input;
  for (const filter of filters) node = node.connect(filter);
  return {
    ...unit(input, node, [input, ...filters]),
    set(nextPreamp, nextGains) {
      glide(ctx, input.gain, 10 ** (nextPreamp / 20));
      filters.forEach((filter, i) => glide(ctx, filter.gain, nextGains[i] ?? 0));
    },
  };
}

type PortUnit<T> = Unit & { set(state: T): void };

function workletUnit<T>(ctx: BaseAudioContext, name: string, state: T, latency = 0): PortUnit<T> {
  const node = new AudioWorkletNode(ctx, name, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    processorOptions: state,
  });
  return {
    input: node,
    output: node,
    latency,
    set: (next) => node.port.postMessage(next),
    dispose() {
      node.port.postMessage('dispose');
      node.disconnect();
    },
  };
}

export function cascadeState(dsp: DspSettings, sampleRate: number): CascadeState {
  const coefficients: number[] = [];
  for (let i = 0; i < PEQ_MAX_BANDS; i++) {
    const band = dsp.peq.bands[i];
    coefficients.push(...(band ? design(band, sampleRate) : IDENTITY));
  }
  return { coefficients, gain: 10 ** (dsp.peq.preamp / 20) };
}

const isWire = ({ coefficients, gain }: CascadeState) =>
  gain === 1 && coefficients.every((value, i) => value === IDENTITY[i % 5]);

type VocalUnit = Unit & { set(amount: number, keepBass: number): void };

function vocalRemover(ctx: BaseAudioContext, amount: number, keepBass: number): VocalUnit {
  const input = stereoInput(ctx);
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  const mid = gainNode(ctx);
  const halfLeft = gainNode(ctx, 0.5);
  const halfRight = gainNode(ctx, 0.5);
  const low = [0, 1].map(() => {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = keepBass;
    filter.Q.value = 20 * Math.log10(Math.SQRT1_2);
    return filter;
  });
  const invert = gainNode(ctx, -1);
  const centre = gainNode(ctx);
  const subtract = gainNode(ctx, -amount);

  input.connect(split);
  split.connect(merge, 0, 0);
  split.connect(merge, 1, 1);
  split.connect(halfLeft, 0);
  split.connect(halfRight, 1);
  halfLeft.connect(mid);
  halfRight.connect(mid);
  mid.connect(low[0]).connect(low[1]).connect(invert).connect(centre);
  mid.connect(centre);
  centre.connect(subtract);
  subtract.connect(merge, 0, 0);
  subtract.connect(merge, 0, 1);

  return {
    ...unit(input, merge, [input, split, merge, mid, halfLeft, halfRight, ...low, invert, centre, subtract]),
    set(nextAmount, nextBass) {
      glide(ctx, subtract.gain, -nextAmount);
      for (const filter of low) glide(ctx, filter.frequency, nextBass);
    },
  };
}

type WidthUnit = Unit & { set(width: number): void };

function widener(ctx: BaseAudioContext, width: number): WidthUnit {
  const input = stereoInput(ctx);
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  const same = [gainNode(ctx, (1 + width) / 2), gainNode(ctx, (1 + width) / 2)];
  const cross = [gainNode(ctx, (1 - width) / 2), gainNode(ctx, (1 - width) / 2)];
  input.connect(split);
  for (const c of [0, 1]) {
    split.connect(same[c], c);
    same[c].connect(merge, 0, c);
    split.connect(cross[c], c);
    cross[c].connect(merge, 0, 1 - c);
  }
  return {
    ...unit(input, merge, [input, split, merge, ...same, ...cross]),
    set(next) {
      for (const node of same) glide(ctx, node.gain, (1 + next) / 2);
      for (const node of cross) glide(ctx, node.gain, (1 - next) / 2);
    },
  };
}

export const balanceGains = (balance: number): [number, number] => [
  balance > 0 ? 1 - balance : 1,
  balance < 0 ? 1 + balance : 1,
];

type BalanceUnit = Unit & { set(balance: number): void };

function balancer(ctx: BaseAudioContext, balance: number): BalanceUnit {
  const input = stereoInput(ctx);
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  const sides = balanceGains(balance).map((value) => gainNode(ctx, value));
  input.connect(split);
  sides.forEach((side, c) => {
    split.connect(side, c);
    side.connect(merge, 0, c);
  });
  return {
    ...unit(input, merge, [input, split, merge, ...sides]),
    set(next) {
      balanceGains(next).forEach((value, c) => glide(ctx, sides[c].gain, value));
    },
  };
}

export const crossfeedShare = (feed: number): number => 1 / (1 + 10 ** (feed / 20));

type CrossfeedUnit = Unit & { cutoff: number; set(feed: number): void };

function crossfeeder(ctx: BaseAudioContext, settings: CrossfeedSettings): CrossfeedUnit {
  const input = stereoInput(ctx);
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  const invert = gainNode(ctx, -1);
  const difference = gainNode(ctx);
  const k = Math.tan((Math.PI * settings.cutoff) / ctx.sampleRate);
  const lowpass = ctx.createIIRFilter([k / (1 + k), k / (1 + k)], [1, (k - 1) / (k + 1)]);
  const share = crossfeedShare(settings.feed);
  const toLeft = gainNode(ctx, share);
  const toRight = gainNode(ctx, -share);

  input.connect(split);
  split.connect(merge, 0, 0);
  split.connect(merge, 1, 1);
  split.connect(difference, 1);
  split.connect(invert, 0);
  invert.connect(difference);
  difference.connect(lowpass);
  lowpass.connect(toLeft).connect(merge, 0, 0);
  lowpass.connect(toRight).connect(merge, 0, 1);

  return {
    ...unit(input, merge, [input, split, merge, invert, difference, lowpass, toLeft, toRight]),
    cutoff: settings.cutoff,
    set(feed) {
      glide(ctx, toLeft.gain, crossfeedShare(feed));
      glide(ctx, toRight.gain, -crossfeedShare(feed));
    },
  };
}

interface Path {
  unit: Unit | null;
  fader: GainNode;
}

class Slot {
  readonly input: GainNode;
  readonly output: GainNode;
  private path: Path;
  private readonly retiring = new Set<Path>();

  constructor(private readonly ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.path = this.build(null, 1);
  }

  get unit(): Unit | null {
    return this.path.unit;
  }

  private build(next: Unit | null, level: number): Path {
    const fader = gainNode(this.ctx, level);
    if (next) {
      this.input.connect(next.input);
      next.output.connect(fader);
    } else this.input.connect(fader);
    fader.connect(this.output);
    return { unit: next, fader };
  }

  private drop(path: Path): void {
    if (path.unit) {
      this.input.disconnect(path.unit.input);
      path.unit.dispose();
    } else this.input.disconnect(path.fader);
    path.fader.disconnect();
  }

  set(next: Unit | null): void {
    if (next === this.path.unit) return;
    const old = this.path;
    const live = this.ctx.state === 'running';
    this.path = this.build(next, live ? 0 : 1);
    if (!live) {
      for (const path of [old, ...this.retiring]) this.drop(path);
      this.retiring.clear();
      return;
    }
    const now = this.ctx.currentTime;
    const start = now + (next?.latency ?? 0);
    this.path.fader.gain.setValueAtTime(0, start);
    this.path.fader.gain.linearRampToValueAtTime(1, start + FADE);
    old.fader.gain.cancelAndHoldAtTime(now);
    old.fader.gain.setValueAtTime(old.fader.gain.value, start);
    old.fader.gain.linearRampToValueAtTime(0, start + FADE);
    this.retiring.add(old);
    setTimeout(() => {
      if (this.retiring.delete(old)) this.drop(old);
    }, (start - now + FADE + 0.08) * 1000);
  }
}

export class DspChain {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly ready: Promise<void>;
  workletError: string | null = null;
  private loaded = false;
  private readonly slots: Record<StageId, Slot>;
  private graphic = { enabled: false, preamp: 0, gains: [] as number[] };
  private settings: DspSettings = DEFAULT_DSP;
  private bypassed = false;

  constructor(private readonly ctx: BaseAudioContext, private readonly onChange: () => void = () => {}) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.slots = Object.fromEntries(ORDER.map((id) => [id, new Slot(ctx)])) as Record<StageId, Slot>;
    let node: AudioNode = this.input;
    for (const id of ORDER) {
      node.connect(this.slots[id].input);
      node = this.slots[id].output;
    }
    node.connect(this.output);
    this.ready = loadWorklets(ctx).then(
      () => {
        this.loaded = true;
        this.apply();
      },
      (error: unknown) => {
        this.workletError = error instanceof Error ? error.message : String(error);
        console.error('Audio worklet failed to load', error);
        this.onChange();
      },
    );
  }

  setEq(enabled: boolean, preamp: number, gains: number[]): void {
    this.graphic = { enabled, preamp, gains: [...gains] };
    this.apply();
  }

  setDsp(settings: DspSettings): void {
    this.settings = settings;
    this.apply();
  }

  setBypass(bypassed: boolean): void {
    this.bypassed = bypassed;
    this.apply();
  }

  get isBypassed(): boolean {
    return this.bypassed;
  }

  get stages(): StageId[] {
    return ORDER.filter((id) => this.slots[id].unit);
  }

  get latency(): number {
    return ORDER.reduce((sum, id) => sum + (this.slots[id].unit?.latency ?? 0), 0);
  }

  private stage<U extends Unit>(id: StageId, on: boolean, create: () => U, update: (unit: U) => void): void {
    const slot = this.slots[id];
    if (!on || this.bypassed) return slot.set(null);
    const current = slot.unit as U | null;
    if (current) update(current);
    else slot.set(create());
  }

  private apply(): void {
    const { ctx, graphic } = this;
    const { karaoke, stereo, crossfeed, peq } = this.settings;

    this.stage(
      'eq',
      graphic.enabled && (graphic.preamp !== 0 || graphic.gains.some((g) => g !== 0)),
      () => graphicEq(ctx, graphic.preamp, graphic.gains),
      (u) => u.set(graphic.preamp, graphic.gains),
    );

    const cascade = cascadeState(this.settings, ctx.sampleRate);
    this.stage<PortUnit<CascadeState>>(
      'peq',
      this.loaded && peq.enabled && !isWire(cascade),
      () => workletUnit(ctx, 'nocturne-biquads', cascade),
      (u) => u.set(cascade),
    );

    this.stage(
      'vocal',
      karaoke.vocalRemoval && karaoke.amount > 0,
      () => vocalRemover(ctx, karaoke.amount, karaoke.keepBass),
      (u) => u.set(karaoke.amount, karaoke.keepBass),
    );

    const pitch = { ratio: pitchRatio(karaoke.semitones) };
    this.stage<PortUnit<{ ratio: number }>>(
      'pitch',
      this.loaded && karaoke.semitones !== 0,
      () => workletUnit(ctx, 'nocturne-pitch', pitch, pitchLatency(ctx.sampleRate) / ctx.sampleRate),
      (u) => u.set(pitch),
    );

    const width = stereo.mono ? 0 : stereo.width;
    this.stage('width', width !== 1, () => widener(ctx, width), (u) => u.set(width));

    const feeder = this.slots.crossfeed.unit as CrossfeedUnit | null;
    if (feeder && crossfeed.enabled && !this.bypassed && feeder.cutoff !== crossfeed.cutoff) {
      this.slots.crossfeed.set(crossfeeder(ctx, crossfeed));
    } else {
      this.stage('crossfeed', crossfeed.enabled, () => crossfeeder(ctx, crossfeed), (u) => u.set(crossfeed.feed));
    }

    this.stage('balance', stereo.balance !== 0, () => balancer(ctx, stereo.balance), (u) => u.set(stereo.balance));
    this.onChange();
  }
}
