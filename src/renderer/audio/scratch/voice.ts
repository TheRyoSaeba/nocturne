import type { Track } from '../../../shared/types';
import { engine } from '../../state/player';
import workletUrl from './platter.worklet?worker&url';
import type { ScratchMessage, ScratchReport, TapeCopy, TapeData, TapeMessage } from './platter.worklet';
import { cutSlice, planSlices, type ReadBytes, type SlicePlan } from './slices';

export type ScratchSource = 'full' | 'window' | 'live' | 'loading' | 'off';

export const WHOLE_SECONDS = 12 * 60;
export const WHOLE_BYTES = 220e6;
const BEFORE = 25;
const AFTER = 35;
const EDGE = 10;

async function toTape(audio: AudioBuffer, start: number, gain: number, stale: () => boolean): Promise<TapeData | null> {
  const convert = async (channel: number) => {
    const from = audio.getChannelData(Math.min(channel, audio.numberOfChannels - 1));
    const out = new Int16Array(from.length);
    for (let i = 0; i < from.length;) {
      const end = Math.min(from.length, i + 600_000);
      for (; i < end; i++) out[i] = Math.max(-1, Math.min(1, from[i])) * 32767;
      if (i < from.length) await new Promise((resolve) => setTimeout(resolve));
      if (stale()) break;
    }
    return out;
  };
  const left = await convert(0);
  const right = await convert(1);
  return stale() ? null : { start, rate: audio.sampleRate, left, right, gain };
}

const reader = (id: string, signal: AbortSignal): ReadBytes => async (from, to) => {
  const response = await fetch(`media://track/${id}`, { headers: { Range: `bytes=${from}-${Math.max(from, to - 1)}` }, signal });
  if (response.status !== 206) throw new Error(`No byte ranges (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
};

export class Voice {
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private volume: GainNode | null = null;
  private tape: AudioWorkletNode | null = null;
  private silent: GainNode | null = null;
  private track: Track | null = null;
  private load: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private plan: SlicePlan | null = null;
  private windowed: { from: number; to: number } | null = null;
  private windowBusy = false;
  private ticket = 0;
  private heardLive = false;
  private sinkId = '';
  private closed = false;
  private ready: Promise<boolean>;

  source: ScratchSource = 'live';
  level = 0;
  audible = true;
  onSource: (source: ScratchSource) => void = () => {};

  constructor() {
    this.ready = this.open().catch((error) => {
      console.warn('Scratching sound is unavailable', error);
      this.setSource('off');
      return false;
    });
  }

  private async open(): Promise<boolean> {
    const main = engine.analyser.context as AudioContext;
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    await Promise.all([context.audioWorklet.addModule(workletUrl), main.audioWorklet.addModule(workletUrl)]);
    if (this.closed) return false;
    this.node = new AudioWorkletNode(context, 'nocturne-scratch', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.volume = context.createGain();
    this.node.connect(this.volume).connect(context.destination);
    this.node.port.onmessage = ({ data }: MessageEvent<ScratchReport>) => {
      this.level = data.level;
      this.audible = data.heard;
    };

    this.tape = new AudioWorkletNode(main, 'nocturne-tape', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
    });
    engine.analyser.connect(this.tape);
    this.silent = main.createGain();
    this.silent.gain.value = 0;
    this.tape.connect(this.silent).connect(main.destination);
    return true;
  }

  private say(message: ScratchMessage, transfer: Transferable[] = []): void {
    this.node?.port.postMessage(message, transfer);
  }

  private tell(message: TapeMessage): void {
    this.tape?.port.postMessage(message);
  }

  private setSource(source: ScratchSource): void {
    if (this.source === source) return;
    this.source = source;
    this.onSource(source);
  }

  async setOutput(deviceId: string): Promise<void> {
    await this.ready;
    const context = this.context as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!context || deviceId === this.sinkId) return;
    this.sinkId = deviceId;
    await context.setSinkId?.(deviceId).catch(() => {});
  }

  setVolume(volume: number, muted: boolean): void {
    if (this.volume && this.context) this.volume.gain.setTargetAtTime(muted ? 0 : volume * volume, this.context.currentTime, 0.02);
  }

  follow(track: Track | null): void {
    if (track?.id === this.track?.id && track?.mtime === this.track?.mtime) return;
    this.track = track;
    this.load?.abort();
    this.load = null;
    if (this.timer) clearTimeout(this.timer);
    this.plan = null;
    this.windowed = null;
    this.windowBusy = false;
    this.heardLive = false;
    this.tell({ type: 'cut' });
    void this.ready.then(() => {
      this.say({ type: 'tape', slot: 'file', tape: null });
      this.say({ type: 'tape', slot: 'live', tape: null });
    });
    this.setSource(track ? 'loading' : 'live');
    if (!track) return;
    const controller = new AbortController();
    this.load = controller;
    this.timer = setTimeout(() => void this.prepare(track, controller.signal), 250);
  }

  private async decode(bytes: ArrayBuffer): Promise<AudioBuffer> {
    const rate = Math.min(44_100, this.context?.sampleRate ?? 44_100);
    const target = (this.track?.duration ?? 0) > 6 * 60 ? 32_000 : rate;
    return new OfflineAudioContext(2, 1, target).decodeAudioData(bytes);
  }

  private gain(): number {
    return engine.info.replayGain || 1;
  }

  private async prepare(track: Track, signal: AbortSignal): Promise<void> {
    const ready = await this.ready;
    if (signal.aborted) return;
    if (!ready) return this.setSource('off');
    const stale = () => signal.aborted;
    try {
      if (track.duration <= WHOLE_SECONDS && track.size <= WHOLE_BYTES) {
        const response = await fetch(`media://track/${track.id}`, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const tape = await toTape(await this.decode(await response.arrayBuffer()), 0, this.gain(), stale);
        if (!tape) return;
        this.say({ type: 'tape', slot: 'file', tape }, [tape.left.buffer, tape.right.buffer]);
        this.setSource('full');
        return;
      }
      if (track.playable === 'native') {
        this.plan = await planSlices(track.ext, reader(track.id, signal), track.size, track.duration);
      }
      if (stale()) return;
      if (!this.plan) this.setSource('live');
      else await this.fillWindow(engine.position);
    } catch (error) {
      if (stale()) return;
      console.warn('Scratching will use what has been heard', error);
      this.plan = null;
      this.setSource('live');
    }
  }

  async fillWindow(around: number): Promise<void> {
    const track = this.track;
    const signal = this.load?.signal;
    if (!track || !this.plan || !signal || this.windowBusy) return;
    const w = this.windowed;
    const end = track.duration || Infinity;
    if (w && around >= Math.max(0, w.from + (w.from > 0 ? EDGE : 0)) && around <= Math.min(end, w.to - EDGE)) return;
    this.windowBusy = true;
    try {
      const from = Math.max(0, around - BEFORE);
      const slice = await cutSlice(this.plan, reader(track.id, signal), from, around + AFTER);
      const audio = await this.decode(slice.bytes.buffer);
      const tape = await toTape(audio, slice.start, this.gain(), () => signal.aborted);
      if (!tape) return;
      this.windowed = { from: tape.start, to: tape.start + tape.left.length / tape.rate };
      this.say({ type: 'tape', slot: 'file', tape }, [tape.left.buffer, tape.right.buffer]);
      this.setSource('window');
    } catch (error) {
      if (signal.aborted) return;
      console.warn('Could not decode that stretch', error);
      this.plan = null;
      this.setSource('live');
    } finally {
      if (this.track === track) this.windowBusy = false;
    }
  }

  listen(time: number, speed: number, playing: boolean): void {
    if (!playing) return this.tell({ type: 'hold' });
    this.heardLive = true;
    this.tell({ type: 'run', time, speed });
  }

  canSound(time: number): boolean {
    if (this.source === 'full') return true;
    if (this.source === 'window' && this.windowed && time >= this.windowed.from && time < this.windowed.to) return true;
    return this.heardLive;
  }

  grab(time: number): void {
    void this.context?.resume();
    this.tell({ type: 'hold' });
    this.say({ type: 'grab', time });
    if (this.source === 'full' || !this.tape) return;
    const ticket = ++this.ticket;
    this.tape.port.onmessage = ({ data }: MessageEvent<TapeCopy>) => {
      if (data.ticket !== this.ticket || data.ticket !== ticket || !data.tape) return;
      this.say({ type: 'tape', slot: 'live', tape: data.tape }, [data.tape.left.buffer, data.tape.right.buffer]);
    };
    this.tell({ type: 'copy', ticket });
  }

  move(time: number, speed: number): void {
    this.say({ type: 'move', time, speed });
  }

  drop(): void {
    this.say({ type: 'drop' });
  }

  close(): void {
    this.closed = true;
    this.load?.abort();
    if (this.timer) clearTimeout(this.timer);
    this.tell({ type: 'cut' });
    if (this.tape) {
      try {
        engine.analyser.disconnect(this.tape);
      } catch {
      }
      this.tape.disconnect();
      this.silent?.disconnect();
      this.tape.port.onmessage = null;
    }
    void this.context?.close().catch(() => {});
  }
}
