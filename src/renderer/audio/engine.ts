import { normalizeDsp, type DspSettings } from '../../shared/dsp';
import { DspChain, EQ_FREQUENCIES, EQ_Q, eqType, type StageId } from './dsp/chain';
import type { MeterFrame } from './dsp/worklet';

export { EQ_FREQUENCIES };
export type { MeterFrame, StageId };

export interface EngineInfo {
  sampleRate: number;
  state: AudioContextState;
  sinkId: string;
  stages: StageId[];
  replayGain: number;
  volume: number;
  rate: number;
  dspLatency: number;
  outputLatency: number;
  bypassed: boolean;
  workletError: string | null;
}

export interface EngineHandlers {
  onTime(position: number, duration: number): void;
  onPlaying(playing: boolean): void;
  onAdvance(): void;
  onEnded(): void;
  onError(id: string): void;
}

export interface Cue {
  id: string;
  gain: number;
}

export interface MixPlan {
  kind: 'beat' | 'blend' | 'join' | 'album';
  at: number;
  end: number;
  from: number;
  overlap: number;
  nudge: number;
  beat: number | null;
}

export type MixPlanner = (fromId: string, toId: string, duration: number, rate: number) => MixPlan | null;

export interface Mixing {
  plan: MixPlan;
  fromId: string;
  toId: string;
  started: number;
}

interface Deck {
  audio: HTMLAudioElement;
  gain: GainNode;
  fade: GainNode;
  id: string | null;
  release: ReturnType<typeof setTimeout> | null;
  level: number;
  cued: number;
  shelf: BiquadFilterNode | null;
}

const FADE = 0.09;
const STRETCH_LEAD = 0.009;
const source = (id: string) => `media://track/${id}`;

export class AudioEngine {
  readonly analyser: AnalyserNode;
  private readonly ctx: AudioContext;
  private readonly chain: DspChain;
  private readonly master: GainNode;
  private meter: AudioWorkletNode | null = null;
  private readonly meterListeners = new Set<(frame: MeterFrame) => void>();
  private clipCount = 0;
  private sinkId = '';
  private volumeGain = 1;
  private readonly decks: [Deck, Deck];
  private current = 0;
  private prepared: Cue | null = null;
  private gaplessTimer: ReturnType<typeof setTimeout> | null = null;
  private pauseTimer: ReturnType<typeof setTimeout> | null = null;
  private wantPlaying = false;
  private rate = 1;
  crossfade = 0;
  gapless = true;
  planner: MixPlanner | null = null;
  private autoMix = false;
  private mixTimer: ReturnType<typeof setTimeout> | null = null;
  private mixWatch: ReturnType<typeof setInterval> | null = null;
  private primed: { deck: Deck; plan: MixPlan; watch: ReturnType<typeof setInterval> } | null = null;
  private ongoing: Mixing | null = null;
  private readonly mixListeners = new Set<(mix: Mixing | null) => void>();

  constructor(private readonly handlers: EngineHandlers) {
    this.ctx = new AudioContext({ latencyHint: 'playback' });
    this.chain = new DspChain(this.ctx);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.78;
    this.analyser.minDecibels = -85;
    this.master = this.ctx.createGain();

    this.chain.output.connect(this.analyser);
    this.analyser.connect(this.master).connect(this.ctx.destination);
    void this.chain.ready.then(() => this.createMeter());

    this.decks = [this.createDeck(), this.createDeck()];
  }

  private createDeck(): Deck {
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    const gain = this.ctx.createGain();
    const fade = this.ctx.createGain();
    this.ctx.createMediaElementSource(audio).connect(gain).connect(fade).connect(this.chain.input);
    const deck: Deck = { audio, gain, fade, id: null, release: null, level: 1, cued: 0, shelf: null };

    const isActive = () => this.decks?.[this.current] === deck;
    audio.addEventListener('timeupdate', () => isActive() && this.tick(deck));
    audio.addEventListener('durationchange', () => isActive() && this.tick(deck));
    audio.addEventListener('playing', () => isActive() && this.wantPlaying && this.handlers.onPlaying(true));
    audio.addEventListener('pause', () => {
      if (isActive() && !audio.ended && this.wantPlaying && !this.pauseTimer) {
        this.wantPlaying = false;
        this.handlers.onPlaying(false);
      }
    });
    audio.addEventListener('ended', () => {
      if (!isActive()) return;
      this.clearTimers();
      this.endCrossfade();
      if (this.prepared && this.idle.id === this.prepared.id) this.transition(0);
      else {
        this.wantPlaying = false;
        this.handlers.onPlaying(false);
        this.handlers.onEnded();
      }
    });
    audio.addEventListener('error', () => {
      if (!deck.id) return;
      if (isActive()) this.handlers.onError(deck.id);
      else {
        this.prepared = null;
        this.unload(deck);
      }
    });
    return deck;
  }

  private get active(): Deck {
    return this.decks[this.current];
  }

  private get idle(): Deck {
    return this.decks[1 - this.current];
  }

  get trackId(): string | null {
    return this.active.id;
  }

  get position(): number {
    return this.active.audio.currentTime || 0;
  }

  get duration(): number {
    const d = this.active.audio.duration;
    return Number.isFinite(d) ? d : 0;
  }

  get playing(): boolean {
    return this.wantPlaying;
  }

  private tick(deck: Deck): void {
    const { currentTime, duration } = deck.audio;
    this.handlers.onTime(currentTime, Number.isFinite(duration) ? duration : 0);
    if (!this.prepared || !this.wantPlaying || !Number.isFinite(duration)) return;
    const plan = this.autoMix ? this.planFor(deck, duration) : null;
    if (plan && plan.kind !== 'album') return this.follow(plan, currentTime);
    this.uncue();
    const remaining = (duration - currentTime) / this.rate;
    if (this.crossfade > 0 && !plan && duration > this.crossfade * 2.5) {
      if (remaining <= this.crossfade && remaining > 0.05) this.transition(remaining);
    } else if (this.gapless && remaining < 0.6 && remaining > 0 && !this.gaplessTimer) {
      this.gaplessTimer = setTimeout(() => {
        this.gaplessTimer = null;
        if (this.wantPlaying && this.prepared) this.transition(0);
      }, Math.max(0, remaining * 1000 - 30));
    }
  }

  private clearTimers(): void {
    if (this.gaplessTimer) clearTimeout(this.gaplessTimer);
    this.gaplessTimer = null;
    if (this.mixTimer) clearTimeout(this.mixTimer);
    this.mixTimer = null;
    this.unprime();
  }

  setAutoMix(on: boolean): void {
    if (on === this.autoMix) return;
    this.autoMix = on;
    if (on) return;
    this.clearTimers();
    this.settleMix();
    this.uncue();
  }

  get upNext(): string | null {
    return this.prepared?.id ?? null;
  }

  get mixing(): Mixing | null {
    return this.ongoing;
  }

  watchMix(listener: (mix: Mixing | null) => void): () => void {
    this.mixListeners.add(listener);
    return () => { this.mixListeners.delete(listener); };
  }

  private publishMix(mix: Mixing | null): void {
    if (mix === this.ongoing) return;
    this.ongoing = mix;
    for (const listener of this.mixListeners) listener(mix);
  }

  private planFor(deck: Deck, duration: number): MixPlan | null {
    const next = this.prepared;
    if (!this.planner || !next || !deck.id || this.idle.id !== next.id || this.idle.release) return null;
    return this.planner(deck.id, next.id, duration, this.rate);
  }

  private follow(plan: MixPlan, time: number): void {
    const primed = this.primed;
    if (primed && (Math.abs(primed.plan.at - plan.at) > 0.05 || Math.abs(primed.plan.from - plan.from) > 0.05)) this.clearTimers();
    if (this.mixTimer) return;
    const late = time > plan.at + 0.35 * this.rate;
    if (plan.beat && !late && !this.primed) {
      const starts = plan.at - plan.from / plan.nudge;
      if (plan.from > 0.05 && time <= starts + 0.25 * this.rate) {
        if ((starts - time) / this.rate <= 1.2) this.arm(starts, () => this.prime(plan));
        return;
      }
    }
    if (!this.primed) this.cueAt(plan.from);
    const chosen: MixPlan = late ? { ...plan, kind: 'join', overlap: 0, nudge: 1, beat: null, at: plan.end } : plan;
    if ((chosen.at - time) / this.rate > 1.2) return;
    const early = this.primed ? 0 : chosen.overlap ? (chosen.beat ? 0.04 : 0) : 0.025;
    this.arm(chosen.at - early * this.rate, () => this.mix(chosen));
  }

  private arm(target: number, then: () => void): void {
    const wait = (target - this.active.audio.currentTime) / this.rate;
    this.mixTimer = setTimeout(() => {
      this.mixTimer = null;
      if (!this.wantPlaying || !this.prepared) return;
      if ((target - this.active.audio.currentTime) / this.rate > 0.012) this.arm(target, then);
      else then();
    }, Math.max(2, wait * 1000 - 4));
  }

  private prime(plan: MixPlan): void {
    const outgoing = this.active;
    const incoming = this.idle;
    if (!this.prepared || incoming.id !== this.prepared.id || incoming.release) return;
    if (incoming.cued) this.assign(incoming, this.prepared);
    const now = this.ctx.currentTime;
    incoming.fade.gain.cancelScheduledValues(now);
    incoming.fade.gain.setValueAtTime(0, now);
    incoming.audio.playbackRate = this.rate * plan.nudge;
    void incoming.audio.play().catch(() => {});
    this.primed = { deck: incoming, plan, watch: setInterval(() => this.keepBeat(outgoing, incoming, plan), 100) };
  }

  private unprime(): void {
    const primed = this.primed;
    if (!primed) return;
    this.primed = null;
    clearInterval(primed.watch);
    const { deck } = primed;
    if (!deck.id) return;
    deck.audio.pause();
    deck.audio.src = source(deck.id);
    deck.audio.playbackRate = this.rate;
    deck.cued = 0;
  }

  private keepBeat(outgoing: Deck, incoming: Deck, plan: MixPlan): void {
    const a = outgoing.audio;
    const b = incoming.audio;
    if (a.paused || a.ended || b.paused || b.seeking || !b.currentTime) return;
    const stretched = Math.abs(plan.nudge - 1) > 0.001 ? STRETCH_LEAD : 0;
    const behind = plan.from + (a.currentTime - plan.at) * plan.nudge - stretched - b.currentTime;
    const correction = Math.abs(behind) < 0.006 ? 0 : Math.max(-0.06, Math.min(0.06, behind / 0.5));
    const value = a.playbackRate * plan.nudge * (1 + correction);
    if (Math.abs(b.playbackRate - value) > 0.0004) b.playbackRate = value;
  }

  private cueAt(seconds: number): void {
    const deck = this.idle;
    const from = seconds < 0.08 ? 0 : seconds;
    if (deck.release || !deck.audio.paused || Math.abs(deck.cued - from) < 0.005) return;
    deck.cued = from;
    deck.audio.currentTime = from;
  }

  private uncue(): void {
    if (this.primed) this.clearTimers();
    const deck = this.idle;
    if (!deck.cued || deck.release) return;
    deck.cued = 0;
    if (deck.id) deck.audio.currentTime = 0;
  }

  private mix(plan: MixPlan): void {
    const outgoing = this.active;
    const incoming = this.idle;
    if (!this.prepared || incoming.id !== this.prepared.id || !outgoing.id || !incoming.id) return;
    this.stopMixWatch();
    const running = this.primed?.deck === incoming;
    if (this.primed) clearInterval(this.primed.watch);
    this.primed = null;
    const mix: Mixing = { plan, fromId: outgoing.id, toId: incoming.id, started: performance.now() };
    const overlapping = plan.overlap > 0.05;
    if (overlapping) {
      if (plan.nudge !== 1 && !running) incoming.audio.playbackRate = this.rate * plan.nudge;
      if (plan.beat) {
        this.swapBass(outgoing, plan.overlap, false);
        this.swapBass(incoming, plan.overlap, true);
      }
    }
    this.transition(overlapping ? plan.overlap : 0);
    this.publishMix(mix);
    this.startMixWatch(mix, outgoing, incoming);
  }

  private swapBass(deck: Deck, seconds: number, incoming: boolean): void {
    const shelf = deck.shelf ?? this.ctx.createBiquadFilter();
    if (!deck.shelf) {
      shelf.type = 'lowshelf';
      shelf.frequency.value = 180;
      shelf.gain.value = 0;
      deck.fade.connect(shelf).connect(this.chain.input);
      deck.fade.disconnect(this.chain.input);
      deck.shelf = shelf;
    }
    const now = this.ctx.currentTime;
    const [before, after] = incoming ? [-18, 0] : [0, -18];
    shelf.gain.cancelScheduledValues(now);
    shelf.gain.setValueAtTime(before, now);
    shelf.gain.setValueAtTime(before, now + seconds * 0.38);
    shelf.gain.linearRampToValueAtTime(after, now + seconds * 0.62);
  }

  private unshelve(deck: Deck): void {
    if (!deck.shelf) return;
    deck.fade.connect(this.chain.input);
    deck.fade.disconnect(deck.shelf);
    deck.shelf.disconnect();
    deck.shelf = null;
  }

  private startMixWatch(mix: Mixing, outgoing: Deck, incoming: Deck): void {
    const { plan } = mix;
    const glide = Math.max(4, Math.abs(plan.nudge - 1) * 200);
    const speed = (value: number) => {
      if (Math.abs(incoming.audio.playbackRate - value) > 0.0004) incoming.audio.playbackRate = value;
    };
    this.mixWatch = setInterval(() => {
      const elapsed = (performance.now() - mix.started) / 1000;
      if (elapsed < plan.overlap) {
        if (plan.beat && elapsed > 0.05) this.keepBeat(outgoing, incoming, plan);
        return;
      }
      if (this.ongoing === mix) this.publishMix(null);
      const k = plan.nudge === 1 ? 1 : Math.min(1, (elapsed - plan.overlap) / glide);
      speed(this.rate * (plan.nudge + (1 - plan.nudge) * k));
      if (k === 1) this.stopMixWatch();
    }, 100);
  }

  private stopMixWatch(): void {
    if (this.mixWatch) clearInterval(this.mixWatch);
    this.mixWatch = null;
  }

  private settleMix(): void {
    this.stopMixWatch();
    for (const deck of this.decks) {
      this.unshelve(deck);
      if (deck.audio.playbackRate !== this.rate) deck.audio.playbackRate = this.rate;
    }
    this.publishMix(null);
  }

  private unload(deck: Deck): void {
    if (deck.release) clearTimeout(deck.release);
    deck.release = null;
    deck.id = null;
    deck.cued = 0;
    this.unshelve(deck);
    deck.audio.pause();
    deck.audio.removeAttribute('src');
    deck.audio.load();
  }

  private assign(deck: Deck, cue: Cue): void {
    if (deck.release) clearTimeout(deck.release);
    deck.release = null;
    deck.id = cue.id;
    deck.level = cue.gain;
    deck.cued = 0;
    deck.gain.gain.cancelScheduledValues(0);
    deck.gain.gain.value = cue.gain;
    deck.audio.src = source(cue.id);
    deck.audio.playbackRate = this.rate;
    deck.audio.defaultPlaybackRate = this.rate;
  }

  private transition(seconds: number): void {
    const cue = this.prepared;
    const outgoing = this.active;
    const incoming = this.idle;
    if (!cue || incoming.id !== cue.id) return;
    this.clearTimers();
    this.prepared = null;
    this.current = 1 - this.current;
    incoming.cued = 0;

    const now = this.ctx.currentTime;
    incoming.fade.gain.cancelScheduledValues(now);
    outgoing.fade.gain.cancelScheduledValues(now);
    if (seconds > 0) {
      const steps = 64;
      const up = Float32Array.from({ length: steps }, (_, i) => Math.sin((i / (steps - 1)) * Math.PI / 2));
      const down = Float32Array.from({ length: steps }, (_, i) => Math.cos((i / (steps - 1)) * Math.PI / 2));
      incoming.fade.gain.setValueCurveAtTime(up, now, seconds);
      outgoing.fade.gain.setValueCurveAtTime(down, now, seconds);
    } else {
      incoming.fade.gain.setValueAtTime(1, now);
    }
    void incoming.audio.play().catch(() => {});
    outgoing.release = setTimeout(() => this.endCrossfade(), seconds * 1000 + 250);
    this.handlers.onAdvance();
  }

  private endCrossfade(): void {
    const deck = this.idle;
    if (!deck.release) return;
    this.unshelve(this.active);
    this.unload(deck);
    if (this.prepared) this.assign(deck, this.prepared);
  }

  load(cue: Cue, startAt: number, autoplay: boolean): void {
    this.clearTimers();
    this.settleMix();
    this.cancelPendingPause();
    this.prepared = null;
    this.unload(this.idle);
    const deck = this.active;
    this.wantPlaying = false;
    this.assign(deck, cue);
    const now = this.ctx.currentTime;
    deck.fade.gain.cancelScheduledValues(now);
    deck.fade.gain.setValueAtTime(1, now);
    if (startAt > 0) {
      deck.audio.addEventListener('loadedmetadata', () => {
        if (deck.id === cue.id && startAt < deck.audio.duration - 2) deck.audio.currentTime = startAt;
      }, { once: true });
    }
    if (autoplay) this.play();
    else this.handlers.onPlaying(false);
  }

  prepare(cue: Cue | null): void {
    if (cue && this.prepared?.id === cue.id && this.idle.id === cue.id) {
      this.prepared = cue;
      this.idle.level = cue.gain;
      this.idle.gain.gain.cancelScheduledValues(0);
      this.idle.gain.gain.value = cue.gain;
      return;
    }
    this.clearTimers();
    this.prepared = cue;
    if (this.idle.release) return;
    if (cue) this.assign(this.idle, cue);
    else this.unload(this.idle);
  }

  private cancelPendingPause(): void {
    if (this.pauseTimer) clearTimeout(this.pauseTimer);
    this.pauseTimer = null;
  }

  play(): void {
    const deck = this.active;
    if (!deck.id) return;
    this.cancelPendingPause();
    this.wantPlaying = true;
    void this.ctx.resume();
    const now = this.ctx.currentTime;
    deck.fade.gain.cancelScheduledValues(now);
    deck.fade.gain.setValueAtTime(deck.audio.paused ? 0 : deck.fade.gain.value, now);
    deck.fade.gain.linearRampToValueAtTime(1, now + FADE);
    this.handlers.onPlaying(true);
    deck.audio.play().catch((error: Error) => {
      if (error.name !== 'AbortError' && this.active === deck && !deck.audio.error) {
        this.wantPlaying = false;
        this.handlers.onPlaying(false);
      }
    });
  }

  pause(): void {
    if (!this.wantPlaying) return;
    this.wantPlaying = false;
    this.clearTimers();
    this.cancelPendingPause();
    this.endCrossfade();
    this.settleMix();
    const deck = this.active;
    const now = this.ctx.currentTime;
    deck.fade.gain.cancelScheduledValues(now);
    deck.fade.gain.setValueAtTime(deck.fade.gain.value, now);
    deck.fade.gain.linearRampToValueAtTime(0, now + FADE);
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = null;
      deck.audio.pause();
    }, FADE * 1000 + 15);
    this.handlers.onPlaying(false);
  }

  stop(): void {
    this.clearTimers();
    this.settleMix();
    this.cancelPendingPause();
    this.prepared = null;
    this.wantPlaying = false;
    this.unload(this.decks[0]);
    this.unload(this.decks[1]);
    this.handlers.onPlaying(false);
    this.handlers.onTime(0, 0);
  }

  seek(time: number): void {
    const deck = this.active;
    if (!deck.id) return;
    this.clearTimers();
    this.endCrossfade();
    this.settleMix();
    const max = this.duration || time;
    deck.audio.currentTime = Math.min(Math.max(0, time), Math.max(0, max - 0.25));
    this.handlers.onTime(deck.audio.currentTime, this.duration);
  }

  setVolume(volume: number, muted: boolean): void {
    this.volumeGain = muted ? 0 : volume * volume;
    this.master.gain.setTargetAtTime(this.volumeGain, this.ctx.currentTime, 0.015);
  }

  setRate(rate: number): void {
    this.rate = rate;
    if (this.autoMix) {
      this.clearTimers();
      this.settleMix();
    }
    for (const deck of this.decks) {
      deck.audio.defaultPlaybackRate = rate;
      deck.audio.playbackRate = rate;
    }
  }

  setGain(id: string, gain: number): void {
    for (const deck of this.decks) {
      if (deck.id !== id) continue;
      deck.level = gain;
      deck.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
    }
  }

  setEq(enabled: boolean, preamp: number, gains: number[]): void {
    this.chain.setEq(enabled, preamp, gains);
  }

  setDsp(settings: DspSettings): void {
    this.chain.setDsp(normalizeDsp(settings));
  }

  setBypass(bypassed: boolean): void {
    this.chain.setBypass(bypassed);
  }

  async setOutput(deviceId: string): Promise<void> {
    const ctx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    await ctx.setSinkId?.(deviceId);
    this.sinkId = deviceId;
  }

  get info(): EngineInfo {
    return {
      sampleRate: this.ctx.sampleRate,
      state: this.ctx.state,
      sinkId: this.sinkId,
      stages: this.chain.stages,
      replayGain: this.active.level,
      volume: this.volumeGain,
      rate: this.rate,
      dspLatency: this.chain.latency,
      outputLatency: this.ctx.outputLatency || this.ctx.baseLatency || 0,
      bypassed: this.chain.isBypassed,
      workletError: this.chain.workletError,
    };
  }

  async deviceSampleRate(): Promise<number | null> {
    try {
      const probe = new AudioContext(this.sinkId ? ({ sinkId: this.sinkId } as AudioContextOptions) : {});
      const rate = probe.sampleRate;
      await probe.close();
      return rate;
    } catch {
      return null;
    }
  }

  createAnalyser(fftSize = 4096, smoothing = 0): { analyser: AnalyserNode; release(): void } {
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = fftSize;
    analyser.smoothingTimeConstant = smoothing;
    this.analyser.connect(analyser);
    return { analyser, release: () => this.analyser.disconnect(analyser) };
  }

  private createMeter(): void {
    if (this.chain.workletError) return;
    const meter = new AudioWorkletNode(this.ctx, 'nocturne-meter', {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    this.analyser.connect(meter, 0, 0);
    this.master.connect(meter, 0, 1);
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    meter.connect(mute).connect(this.ctx.destination);
    meter.port.onmessage = (event: MessageEvent<MeterFrame>) => {
      this.clipCount = event.data.clips;
      for (const listener of this.meterListeners) listener(event.data);
    };
    this.meter = meter;
    if (this.meterListeners.size) meter.port.postMessage('watch');
  }

  watchMeters(listener: (frame: MeterFrame) => void): () => void {
    this.meterListeners.add(listener);
    this.meter?.port.postMessage('watch');
    return () => {
      this.meterListeners.delete(listener);
      if (!this.meterListeners.size) this.meter?.port.postMessage('ignore');
    };
  }

  get clips(): number {
    return this.clipCount;
  }

  resetClips(): void {
    this.clipCount = 0;
    this.meter?.port.postMessage('reset');
  }
}

export function eqResponse(preamp: number, gains: number[], frequencies: Float32Array<ArrayBuffer>): number[] {
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const total = new Array<number>(frequencies.length).fill(preamp);
  const magnitude = new Float32Array(frequencies.length);
  const phase = new Float32Array(frequencies.length);
  EQ_FREQUENCIES.forEach((frequency, i) => {
    const filter = ctx.createBiquadFilter();
    filter.type = eqType(i);
    filter.frequency.value = frequency;
    filter.Q.value = EQ_Q;
    filter.gain.value = gains[i] ?? 0;
    filter.getFrequencyResponse(frequencies, magnitude, phase);
    magnitude.forEach((m, j) => { total[j] += 20 * Math.log10(m || 1e-6); });
  });
  return total;
}
