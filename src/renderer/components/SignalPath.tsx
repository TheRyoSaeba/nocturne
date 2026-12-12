import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeftRight, AudioWaveform, Blend, FileAudio, Gauge, Headphones, Layers, MicVocal, Music2, RefreshCw,
  SlidersHorizontal, SlidersVertical, Speaker, Timer, Volume2, Waypoints,
} from 'lucide-react';
import type { Track } from '../../shared/types';
import '../styles/audio.css';
import { cachedLoudness } from '../audio/dsp/analyse';
import { balanceGains } from '../audio/dsp/chain';
import { editDsp, useDsp } from '../audio/dsp/settings';
import type { EngineInfo, StageId } from '../audio/engine';
import { useLibrary } from '../state/library';
import { engine, useCurrentTrack } from '../state/player';
import { isRemoteId } from '../lib/remote';
import { Switch } from './common';

const db = (gain: number) => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);
const signed = (value: number) => `${value > 0.05 ? '+' : value < -0.05 ? '−' : ''}${Math.abs(value).toFixed(1)} dB`;
const khz = (rate: number) => `${Number((rate / 1000).toFixed(1))} kHz`;

function useEngineInfo(): EngineInfo {
  const [info, setInfo] = useState(() => engine.info);
  useEffect(() => {
    const timer = setInterval(() => {
      setInfo((previous) => {
        const next = engine.info;
        return JSON.stringify(next) === JSON.stringify(previous) ? previous : next;
      });
    }, 250);
    return () => clearInterval(timer);
  }, []);
  return info;
}

function useDevice(sinkId: string): { name: string; rate: number | null } {
  const [device, setDevice] = useState<{ name: string; rate: number | null }>({ name: '', rate: null });
  useEffect(() => {
    let current = true;
    const read = async () => {
      const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
      const outputs = (all ?? []).filter((d) => d.kind === 'audiooutput');
      const found = outputs.find((d) => d.deviceId === (sinkId || 'default')) ?? (sinkId ? undefined : outputs[0]);
      const name = found?.label.replace(/^(Default|Communications) - /, '') || (sinkId ? 'Selected device' : 'System default');
      const rate = await engine.deviceSampleRate();
      if (current) setDevice({ name, rate });
    };
    void read();
    navigator.mediaDevices?.addEventListener('devicechange', read);
    return () => {
      current = false;
      navigator.mediaDevices?.removeEventListener('devicechange', read);
    };
  }, [sinkId]);
  return device;
}

export function PeakMeter() {
  const bars = useRef<(HTMLDivElement | null)[]>([null, null]);
  const holds = useRef<(HTMLDivElement | null)[]>([null, null]);
  const readout = useRef<HTMLOutputElement>(null);
  const [clips, setClips] = useState(() => engine.clips);

  useEffect(() => {
    const FLOOR = -48;
    const level = [FLOOR, FLOOR];
    const hold = [FLOOR, FLOOR];
    const since = [0, 0];
    let shown = 0;
    return engine.watchMeters((frame) => {
      const now = performance.now();
      for (const c of [0, 1]) {
        const value = Math.max(FLOOR, db(frame.outPeak[c]));
        level[c] = Math.max(value, level[c] - 0.9);
        if (value >= hold[c] || now - since[c] > 1500) {
          hold[c] = value;
          since[c] = now;
        }
        const fill = (v: number) => Math.min(100, (1 - v / FLOOR) * 100);
        if (bars.current[c]) bars.current[c]!.style.clipPath = `inset(${100 - fill(level[c])}% 0 0 0)`;
        if (holds.current[c]) holds.current[c]!.style.bottom = `${fill(hold[c])}%`;
      }
      if (readout.current && now - shown > 150) {
        shown = now;
        const top = Math.max(hold[0], hold[1]);
        readout.current.textContent = top > FLOOR ? top.toFixed(1) : '−∞';
      }
      setClips(frame.clips);
    });
  }, []);

  return (
    <div className="peak-meter">
      <button
        type="button"
        className={`clip-lamp ${clips ? 'is-lit' : ''}`}
        title={clips ? `${clips} samples went past full scale. Click to reset.` : 'No clipping'}
        aria-label={clips ? 'Reset clip indicator' : 'No clipping'}
        onClick={() => { engine.resetClips(); setClips(0); }}
      >
        CLIP
      </button>
      <div className="peak-bars" title="Peak level sent to the output, dBFS">
        {[0, 1].map((c) => (
          <div key={c} className="peak-bar">
            <div ref={(node) => { bars.current[c] = node; }} className="peak-fill" />
            <div ref={(node) => { holds.current[c] = node; }} className="peak-hold" />
          </div>
        ))}
      </div>
      <output ref={readout}>−∞</output>
      <span>dBFS</span>
    </div>
  );
}

const HELP = {
  replayGain: 'Turns loud and quiet songs to a similar level',
  resampled: "The file's sample rate is converted to the one your output runs at",
  mixer: "Windows blends the sound of every app, so the file's exact bytes are not what reaches the device",
  untagged: 'Measure the loudness of files that carry no ReplayGain tags (-18 LUFS)',
};

interface NodeProps {
  icon: ReactNode;
  title: string;
  help?: string;
  value?: ReactNode;
  tone?: 'active' | 'warn' | 'quiet';
  children?: ReactNode;
}

function Node({ icon, title, help, value, tone = 'active', children }: NodeProps) {
  return (
    <li className={`path-node is-${tone}`} title={help}>
      <span className="path-icon">{icon}</span>
      <strong className={help ? 'term' : ''}>{title}</strong>
      {value !== undefined && <span className="path-value">{value}</span>}
      {children}
    </li>
  );
}

function useStageNodes(): Record<StageId, { icon: ReactNode; title: string; value: string }> {
  const dsp = useDsp();
  const preset = useLibrary((s) => s.settings.eqPresetName);
  const bands = dsp.peq.bands.filter((b) => b.enabled).length;
  const [left, right] = balanceGains(dsp.stereo.balance);
  const { semitones } = dsp.karaoke;
  return {
    eq: { icon: <SlidersVertical size={17} />, title: 'Graphic EQ', value: preset },
    peq: { icon: <SlidersHorizontal size={17} />, title: 'Parametric EQ', value: `${bands} band${bands === 1 ? '' : 's'} · preamp ${signed(dsp.peq.preamp)}` },
    vocal: { icon: <MicVocal size={17} />, title: 'Vocal reduction', value: `${Math.round(dsp.karaoke.amount * 100)}% · bass kept below ${Math.round(dsp.karaoke.keepBass)} Hz` },
    pitch: { icon: <Music2 size={17} />, title: 'Key change', value: `${semitones > 0 ? '+' : ''}${semitones} semitones · adds ${Math.round(engine.info.dspLatency * 1000)} ms` },
    width: { icon: <ArrowLeftRight size={17} />, title: 'Stereo image', value: dsp.stereo.mono ? 'Mono' : `${Math.round(dsp.stereo.width * 100)}% width` },
    crossfeed: { icon: <Blend size={17} />, title: 'Crossfeed', value: `${dsp.crossfeed.feed.toFixed(1)} dB · ${Math.round(dsp.crossfeed.cutoff)} Hz` },
    balance: { icon: <Waypoints size={17} />, title: 'Balance', value: left < 1 ? `Left ${signed(db(left))}` : `Right ${signed(db(right))}` },
  };
}

function sourceLine(track: Track): string {
  return [
    track.codec,
    track.sampleRate ? khz(track.sampleRate) : null,
    track.bitDepth ? `${track.bitDepth}-bit` : null,
    track.channels ? (track.channels === 1 ? 'mono' : track.channels === 2 ? 'stereo' : `${track.channels} channels`) : null,
    track.bitrate ? `${Math.round(track.bitrate / 1000)} kbps` : null,
  ].filter(Boolean).join(' · ');
}

export function SignalPath() {
  const track = useCurrentTrack();
  const info = useEngineInfo();
  const device = useDevice(info.sinkId);
  const stages = useStageNodes();
  const dsp = useDsp();
  const mode = useLibrary((s) => s.settings.replayGain);

  const gain = db(info.replayGain);
  const tagged = track && (track.rgTrackGain !== null || track.rgAlbumGain !== null);
  const measured = Math.abs(gain) > 0.005 || Boolean(dsp.normalise && track && cachedLoudness(track));
  const source = tagged ? 'from tags' : measured ? 'measured' : 'no tags';
  const volume = db(info.volume);
  const resampled = Boolean(track?.sampleRate && track.sampleRate !== info.sampleRate);
  const reResampled = device.rate !== null && device.rate !== info.sampleRate;
  const untouched = !info.stages.length && Math.abs(gain) < 0.005 && info.volume === 1 && info.rate === 1 && !resampled && !reResampled;

  return (
    <div className="path">
      <ol className="path-chain">
        <Node
          icon={<FileAudio size={17} />}
          title={track ? (isRemoteId(track.id) ? 'Online stream' : track.lossless ? 'Lossless file' : 'Lossy file') : 'Nothing playing'}
          value={track ? sourceLine(track) : undefined}
        />
        {track?.playable === 'transcode' && <Node icon={<RefreshCw size={17} />} title="Converted" value="to FLAC by FFmpeg" />}
        <Node
          icon={<Gauge size={17} />}
          title="ReplayGain"
          help={HELP.replayGain}
          value={mode === 'off' ? 'Off' : `${signed(gain)} · ${source}`}
          tone={Math.abs(gain) < 0.005 ? 'quiet' : 'active'}
        >
          <label className="path-option" title={HELP.untagged}>
            <AudioWaveform size={13} />
            <Switch label="Measure files without ReplayGain tags" checked={dsp.normalise} onChange={(normalise) => editDsp(() => ({ normalise }))} />
          </label>
        </Node>
        {info.rate !== 1 && <Node icon={<Timer size={17} />} title="Speed" value={`×${info.rate} · time-stretched`} />}
        {info.stages.map((id) => <Node key={id} icon={stages[id].icon} title={stages[id].title} value={stages[id].value} />)}
        <Node icon={<Volume2 size={17} />} title="Volume" value={info.volume ? signed(volume) : 'Muted'} tone={info.volume === 1 ? 'quiet' : 'active'} />
        {resampled && <Node icon={<RefreshCw size={17} />} help={HELP.resampled} title="Resampled" value={`${khz(track!.sampleRate!)} → ${khz(info.sampleRate)}`} tone="warn" />}
        <Node
          icon={<Layers size={17} />}
          title="Windows shared mixer"
          help={HELP.mixer}
          value={reResampled ? `resampled again, ${khz(info.sampleRate)} → ${khz(device.rate!)}` : 'mixes with other apps; not bit-perfect'}
          tone="quiet"
        />
        <Node
          icon={/head|buds|ear/i.test(device.name) ? <Headphones size={17} /> : <Speaker size={17} />}
          title={device.name || 'Output'}
          value={device.rate ? khz(device.rate) : undefined}
        />
      </ol>
      <PeakMeter />
      <p className="path-note">
        {info.workletError
          ? 'Parametric EQ, key change and meters could not start on this system.'
          : info.bypassed
            ? 'Comparing: every change is held out for the moment.'
            : untouched
            ? 'Nocturne is changing nothing. Windows may still process the sound.'
            : `Output through Web Audio and the shared Windows mixer, ${Math.round(info.outputLatency * 1000)} ms buffer.`}
      </p>
    </div>
  );
}
