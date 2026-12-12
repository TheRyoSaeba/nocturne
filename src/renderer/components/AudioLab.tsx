import {
  useEffect, useRef,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import {
  Activity, AudioLines, AudioWaveform, Check, ChevronDown, ChevronRight, ChevronUp, Ear, Gauge, Headphones, MicOff,
  MicVocal, Minus, Music2, Plus, PowerOff, RotateCcw, Route, Save, SlidersVertical, Sparkles, Trash2, Volume2, X,
} from 'lucide-react';
import { DSP_LIMITS, type DspSettings } from '../../shared/dsp';
import type { EqPreset } from '../../shared/types';
import '../styles/audio.css';
import { closeAudioLab, openAudioLab, useAudioLab, type LabTab } from '../audio/dsp/lab';
import { editDsp, silenceEffects, useActiveEffects, useDsp } from '../audio/dsp/settings';
import { EQ_FREQUENCIES, eqResponse } from '../audio/engine';
import { updateSettings, useLibrary } from '../state/library';
import { engine, useCurrentTrack } from '../state/player';
import { openDialog, toast, useUi } from '../state/ui';
import { IconButton, Slider, Switch } from './common';
import { EQ_PRESETS } from './Equalizer';
import { PeqEditor } from './PeqEditor';
import { SignalPath } from './SignalPath';
import { Spectrogram } from './Spectrogram';
import { VuMeters } from './VuMeter';

export { closeAudioLab, openAudioLab, useAudioLab, type LabTab };

const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}`;
const clamp = (v: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, v));

const setCrossfeed = (patch: Partial<DspSettings['crossfeed']>) => editDsp((d) => ({ crossfeed: { ...d.crossfeed, enabled: true, ...patch } }));
const setStereo = (patch: Partial<DspSettings['stereo']>) => editDsp((d) => ({ stereo: { ...d.stereo, ...patch } }));
const setKaraoke = (patch: Partial<DspSettings['karaoke']>) => editDsp((d) => ({ karaoke: { ...d.karaoke, ...patch } }));

const BLENDS = [
  { name: 'Light', hint: 'A touch (Jan Meier: 9.5 dB, 650 Hz)', feed: 9.5, cutoff: 650 },
  { name: 'Medium', hint: 'Balanced (Chu Moy: 6 dB, 700 Hz)', feed: 6, cutoff: 700 },
  { name: 'Strong', hint: 'Closest to speakers (bs2b default: 4.5 dB, 700 Hz)', feed: 4.5, cutoff: 700 },
];

const HELP = {
  blend: 'Lets each ear hear a little of the other side, as with speakers. Less tiring on headphones.',
  sing: 'Turns the singer down and changes the key, for singing along.',
  even: 'Plays quiet and loud songs at a similar volume.',
  stereo: 'Mono sends the same sound to both ears, good with one earbud.',
};

const FLAT: EqPreset = { name: 'Flat', preamp: 0, gains: new Array<number>(10).fill(0) };

function Sparkline({ gains }: { gains: number[] }) {
  const path = gains.map((g, i) => `${i ? 'L' : 'M'}${(i / (gains.length - 1)) * 52 + 2} ${13 - (Math.max(-8, Math.min(8, g)) / 8) * 11}`).join('');
  return <svg viewBox="0 0 56 26" width="56" height="26" aria-hidden><path d={path} /></svg>;
}

function applyTone(preset: EqPreset): void {
  const off = preset.name === FLAT.name;
  updateSettings({ eqEnabled: !off, eqPresetName: preset.name, eqPreamp: preset.preamp, eqGains: [...preset.gains] });
}

function ToneTiles() {
  const enabled = useLibrary((s) => s.settings.eqEnabled);
  const name = useLibrary((s) => s.settings.eqPresetName);
  const gains = useLibrary((s) => s.settings.eqGains);
  const custom = useLibrary((s) => s.settings.eqCustomPresets);
  const presets = [FLAT, ...EQ_PRESETS.slice(1), ...custom];
  const current = !enabled || gains.every((g) => g === 0) ? FLAT.name : name;
  if (!presets.some((p) => p.name === current)) presets.push({ name: current, preamp: 0, gains });
  return (
    <div className="tone-grid" role="radiogroup" aria-label="Tone">
      {presets.map((p) => (
        <button key={p.name} type="button" role="radio" aria-checked={p.name === current} className={`tone-tile ${p.name === current ? 'is-on' : ''}`} onClick={() => p.name !== current && applyTone(p)}>
          <Sparkline gains={p.gains} />
          <span>{p.name === FLAT.name ? 'Off' : p.name === 'Custom' ? 'Your own' : p.name}</span>
        </button>
      ))}
    </div>
  );
}

function Card({ icon, title, help, tab, children }: { icon: ReactNode; title: string; help: string; tab?: LabTab; children: ReactNode }) {
  return (
    <section className="lab-card sound-card">
      <header>
        {icon}
        <h3 title={help}>{title}</h3>
        {tab && <IconButton label={`More ${title.toLowerCase()} options`} size="sm" onClick={() => useAudioLab.setState({ tab })}><ChevronRight size={16} /></IconButton>}
      </header>
      {children}
    </section>
  );
}

function Choice({ label, options }: { label: string; options: { name: string; hint: string; on: boolean; pick: () => void }[] }) {
  return (
    <div className="seg lab-choice" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.name} type="button" role="radio" aria-checked={o.on} title={o.hint} className={o.on ? 'is-on' : ''} onClick={o.pick}>{o.name}</button>
      ))}
    </div>
  );
}

const blendChoices = (crossfeed: DspSettings['crossfeed']) => BLENDS.map((b) => ({
  name: b.name,
  hint: b.hint,
  on: crossfeed.enabled && crossfeed.feed === b.feed && crossfeed.cutoff === b.cutoff,
  pick: () => setCrossfeed({ feed: b.feed, cutoff: b.cutoff }),
}));

function KeyStepper({ semitones }: { semitones: number }) {
  const set = (value: number) => setKaraoke({ semitones: clamp(value, DSP_LIMITS.semitones) });
  return (
    <span className="key-mini" title="Key: higher or lower, same speed">
      <IconButton label="Key down a semitone" size="sm" disabled={semitones <= -6} onClick={() => set(semitones - 1)}><ChevronDown size={16} /></IconButton>
      <button type="button" className="kara-dsp-key" title="Back to the original key" aria-label={`Key ${signed(semitones)}, reset`} onClick={() => set(0)}>{signed(semitones)}</button>
      <IconButton label="Key up a semitone" size="sm" disabled={semitones >= 6} onClick={() => set(semitones + 1)}><ChevronUp size={16} /></IconButton>
    </span>
  );
}

function SoundTab() {
  const { crossfeed, stereo, karaoke } = useDsp();
  const levelling = useLibrary((s) => s.settings.replayGain);
  const track = useCurrentTrack();
  const reducing = karaoke.vocalRemoval && karaoke.amount > 0;
  return (
    <div className="lab-sound">
      <section>
        <header className="sound-title">
          <h3 title="Change the flavour of the sound: more bass, clearer voices and so on">Tone</h3>
          <IconButton label="Fine-tune the equalizer" size="sm" onClick={() => useAudioLab.setState({ tab: 'eq' })}><ChevronRight size={16} /></IconButton>
        </header>
        <ToneTiles />
      </section>
      <div className="sound-cards">
        <Card icon={<Headphones size={17} />} title="Headphones" help={HELP.blend} tab="space">
          <Choice label="Headphone blend" options={[{ name: 'Off', hint: 'As recorded', on: !crossfeed.enabled, pick: () => setCrossfeed({ enabled: false }) }, ...blendChoices(crossfeed)]} />
        </Card>
        <Card icon={<MicVocal size={17} />} title="Sing along" help={HELP.sing} tab="karaoke">
          <div className="sound-row">
            <span className="term" title={track?.channels === 1 ? 'This song is mono, so the voice cannot be separated' : 'Turns down what sits in the middle, usually the voice'}>Voice down</span>
            <Switch label="Turn the voice down" checked={reducing} onChange={(on) => setKaraoke({ vocalRemoval: on, amount: karaoke.amount || 1 })} />
            <i className="lab-gap" />
            <span className="term" title="Higher or lower, at the same speed">Key</span>
            <KeyStepper semitones={karaoke.semitones} />
          </div>
        </Card>
        <Card icon={<Volume2 size={17} />} title="Even volume" help={HELP.even}>
          <div className="sound-row">
            <span className="quiet">Songs at a similar level</span>
            <i className="lab-gap" />
            <Switch label="Even volume" checked={levelling !== 'off'} onChange={(on) => updateSettings({ replayGain: on ? 'auto' : 'off' })} />
          </div>
        </Card>
        <Card icon={<Ear size={17} />} title="Stereo" help={HELP.stereo} tab="space">
          <Choice
            label="Stereo"
            options={[
              { name: 'Normal', hint: 'As recorded', on: !stereo.mono && stereo.width === 1, pick: () => setStereo({ mono: false, width: 1 }) },
              { name: 'Wider', hint: 'Spreads left and right further apart', on: !stereo.mono && stereo.width === 1.4, pick: () => setStereo({ mono: false, width: 1.4 }) },
              { name: 'Mono', hint: HELP.stereo, on: stereo.mono, pick: () => setStereo({ mono: true }) },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

const WIDTH = 600;
const HEIGHT = 110;

const bandName = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));

function SimpleEq() {
  const enabled = useLibrary((s) => s.settings.eqEnabled);
  const preamp = useLibrary((s) => s.settings.eqPreamp);
  const gains = useLibrary((s) => s.settings.eqGains);
  const name = useLibrary((s) => s.settings.eqPresetName);
  const custom = useLibrary((s) => s.settings.eqCustomPresets);
  const all = [...EQ_PRESETS, ...custom];
  const mine = custom.find((p) => p.name === name);

  const frequencies = new Float32Array(120);
  for (let i = 0; i < 120; i++) frequencies[i] = 20 * 1000 ** (i / 119);
  const path = eqResponse(enabled ? preamp : 0, enabled ? gains : [], frequencies)
    .map((db, i) => `${i ? 'L' : 'M'}${((i / 119) * WIDTH).toFixed(1)} ${(HEIGHT / 2 - (Math.max(-15, Math.min(15, db)) / 15) * (HEIGHT / 2 - 5)).toFixed(1)}`)
    .join('');

  const setBand = (i: number, value: number) =>
    updateSettings({ eqEnabled: true, eqPresetName: 'Custom', eqGains: gains.map((g, j) => (j === i ? value : g)) });

  const save = () =>
    openDialog({
      type: 'prompt',
      title: 'Save preset',
      label: 'Preset name',
      value: mine?.name ?? '',
      confirm: 'Save',
      onSubmit: (raw) => {
        const title = raw.trim();
        if (!title || title === 'Custom' || EQ_PRESETS.some((p) => p.name.toLowerCase() === title.toLowerCase())) {
          if (title) toast('That name is taken', { kind: 'error' });
          return;
        }
        updateSettings({ eqPresetName: title, eqCustomPresets: [...custom.filter((p) => p.name !== title), { name: title, preamp, gains: [...gains] }] });
      },
    });

  return (
    <>
      <div className="lab-tools">
        <Switch label="Equalizer on or off" checked={enabled} onChange={(v) => updateSettings({ eqEnabled: v })} />
        <select aria-label="Preset" value={all.some((p) => p.name === name) ? name : 'Custom'} onChange={(e) => { const found = all.find((p) => p.name === e.target.value); if (found) applyTone(found); }}>
          <optgroup label="Presets">{EQ_PRESETS.map((p) => <option key={p.name}>{p.name}</option>)}</optgroup>
          {custom.length > 0 && <optgroup label="Yours">{custom.map((p) => <option key={p.name}>{p.name}</option>)}</optgroup>}
          {!all.some((p) => p.name === name) && <option value="Custom">Your own</option>}
        </select>
        <IconButton label="Save as my preset" size="sm" onClick={save}><Save size={15} /></IconButton>
        {mine && (
          <IconButton label="Delete preset" size="sm" onClick={() => updateSettings({ eqCustomPresets: custom.filter((p) => p.name !== name), eqPresetName: 'Custom' })}>
            <Trash2 size={15} />
          </IconButton>
        )}
        <IconButton label="Start again (flat)" size="sm" onClick={() => applyTone(FLAT)}><RotateCcw size={15} /></IconButton>
      </div>
      <div className={`simple-eq ${enabled ? '' : 'is-off'}`}>
        <svg className="eq-curve" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
          <line x1="0" x2={WIDTH} y1={HEIGHT / 2} y2={HEIGHT / 2} />
          <path d={`${path}L${WIDTH} ${HEIGHT}L0 ${HEIGHT}Z`} className="eq-area" />
          <path d={path} className="eq-line" />
        </svg>
        <div className="eq-bands">
          <div className="eq-band eq-preamp" title="Preamp: turns everything down first, so boosts don't distort">
            <output>{preamp > 0 ? '+' : ''}{preamp}</output>
            <Slider className="vertical" label="Preamp" min={-12} max={12} step={0.5} value={preamp} onChange={(v) => updateSettings({ eqEnabled: true, eqPreamp: v })} onDoubleClick={() => updateSettings({ eqPreamp: 0 })} />
            <span className="term">Pre</span>
          </div>
          {EQ_FREQUENCIES.map((f, i) => (
            <div key={f} className="eq-band">
              <output>{gains[i] > 0 ? '+' : ''}{gains[i]}</output>
              <Slider className="vertical" label={`${bandName(f)} hertz`} min={-12} max={12} step={0.5} value={gains[i]} onChange={(v) => setBand(i, v)} onDoubleClick={() => setBand(i, 0)} />
              <span>{bandName(f)}</span>
            </div>
          ))}
        </div>
        <div className="eq-regions" aria-hidden><span>Bass</span><span>Voices</span><span>Treble</span></div>
      </div>
    </>
  );
}

function EqTab() {
  const { peq } = useDsp();
  const simpleOn = useLibrary((s) => s.settings.eqEnabled);
  const chosen = useAudioLab((s) => s.advanced);
  const advanced = chosen ?? (peq.enabled && !simpleOn);
  return (
    <div className="lab-eq">
      <div className="seg lab-eq-mode" role="radiogroup" aria-label="Equalizer type">
        <button type="button" role="radio" aria-checked={!advanced} className={advanced ? '' : 'is-on'} title="Ten sliders" onClick={() => useAudioLab.setState({ advanced: false, paste: null })}>Simple</button>
        <button type="button" role="radio" aria-checked={advanced} className={advanced ? 'is-on' : ''} title="Parametric: put points anywhere, or load a correction for your headphones" onClick={() => useAudioLab.setState({ advanced: true })}>Advanced</button>
      </div>
      {advanced ? <PeqEditor /> : <SimpleEq />}
    </div>
  );
}

function Stage({ dsp }: { dsp: DspSettings }) {
  const { width, mono, balance } = dsp.stereo;
  const spread = mono ? 0 : width;
  const angle = (8 + spread * 34) * (Math.PI / 180);
  const sides = [-1, 1].map((side) => ({
    side,
    x: 180 + side * Math.sin(angle) * 130,
    y: 172 - Math.cos(angle) * 130,
    level: side < 0 ? 1 - Math.max(0, balance) : 1 + Math.min(0, balance),
  }));
  return (
    <svg className="space-stage" viewBox="0 0 360 220" aria-hidden>
      <path className="space-orbit" d="M50 172A130 130 0 0 1 310 172" />
      {sides.map(({ side, x, y, level }) => (
        <g key={side}>
          <path className="space-ray" style={{ opacity: 0.15 + level * 0.55 }} d={`M${x} ${y}L${180 + side * 26} 170`} />
          {dsp.crossfeed.enabled && (
            <path
              className="space-cross"
              style={{ strokeWidth: 1 + (15 - dsp.crossfeed.feed) * 0.22 }}
              d={`M${x} ${y}C${180 + side * 20} ${y + 30} ${180 - side * 10} 130 ${180 - side * 26} 170`}
            />
          )}
          <circle className="space-halo" cx={x} cy={y} r={14 + level * 14} style={{ opacity: level * 0.35 }} />
          <circle className="space-speaker" cx={x} cy={y} r={7 + level * 8} style={{ opacity: 0.25 + level * 0.75 }} />
          <text x={x} y={y + 0.5}>{side < 0 ? 'L' : 'R'}</text>
        </g>
      ))}
      <circle className="space-head" cx="180" cy="178" r="24" />
      <path className="space-band" d="M152 178a28 28 0 0 1 56 0" />
      <rect className="space-cup" x="146" y="168" width="11" height="24" rx="5" />
      <rect className="space-cup" x="203" y="168" width="11" height="24" rx="5" />
    </svg>
  );
}

function Control({ label, help, value, children }: { label: string; help: string; value: string; children: ReactNode }) {
  return (
    <div className="lab-control" title={help}>
      <span className="lab-control-name term">{label}</span>
      {children}
      <output>{value}</output>
    </div>
  );
}

function SpaceTab() {
  const dsp = useDsp();
  const { crossfeed, stereo } = dsp;
  const lean = Math.round(Math.abs(stereo.balance) * 100);

  return (
    <div className="lab-space">
      <Stage dsp={dsp} />
      <section className="lab-card">
        <header>
          <Headphones size={17} />
          <h3 className="term" title={HELP.blend}>Crossfeed</h3>
          <Switch label="Headphone crossfeed" checked={crossfeed.enabled} onChange={(enabled) => setCrossfeed({ enabled })} />
        </header>
        <Choice label="Crossfeed strength" options={blendChoices(crossfeed)} />
        <Control label="Amount" help="How much of the other side each ear hears (fewer dB means more)" value={`${crossfeed.feed.toFixed(1)} dB`}>
          <Slider label="Crossfeed amount" min={1} max={15} step={0.5} value={16 - crossfeed.feed} onChange={(v) => setCrossfeed({ feed: 16 - v })} onDoubleClick={() => setCrossfeed({ feed: 4.5 })} />
        </Control>
        <Control label="Up to" help="Only sounds below this pitch are blended" value={`${Math.round(crossfeed.cutoff)} Hz`}>
          <Slider label="Crossfeed up to this frequency" min={300} max={2000} step={10} value={crossfeed.cutoff} onChange={(cutoff) => setCrossfeed({ cutoff })} onDoubleClick={() => setCrossfeed({ cutoff: 700 })} />
        </Control>
      </section>
      <section className="lab-card">
        <header>
          <Ear size={17} />
          <h3>Stereo</h3>
          <button type="button" className={`lab-pill ${stereo.mono ? 'is-on' : ''}`} aria-pressed={stereo.mono} title={HELP.stereo} onClick={() => setStereo({ mono: !stereo.mono })}>Mono</button>
          <IconButton label="Back to normal stereo" size="sm" onClick={() => setStereo({ width: 1, balance: 0, mono: false })}><RotateCcw size={15} /></IconButton>
        </header>
        <Control label="Width" help="How far apart left and right sound" value={stereo.mono ? '0%' : `${Math.round(stereo.width * 100)}%`}>
          <Slider label="Stereo width" min={0} max={2} step={0.05} value={stereo.mono ? 0 : stereo.width} onChange={(width) => setStereo({ width, mono: false })} onDoubleClick={() => setStereo({ width: 1 })} />
        </Control>
        <Control label="Balance" help="Louder on one side. Double-click to centre" value={lean ? `${stereo.balance < 0 ? 'L' : 'R'} ${lean}` : 'Centre'}>
          <Slider className="is-centred" label="Balance" min={-1} max={1} step={0.02} value={stereo.balance} onChange={(balance) => setStereo({ balance: Math.abs(balance) < 0.03 ? 0 : balance })} onDoubleClick={() => setStereo({ balance: 0 })} />
        </Control>
      </section>
    </div>
  );
}

function KaraokeTab() {
  const { karaoke } = useDsp();
  const track = useCurrentTrack();
  const key = (semitones: number) => setKaraoke({ semitones: clamp(semitones, DSP_LIMITS.semitones) });
  const reducing = karaoke.vocalRemoval && karaoke.amount > 0;

  return (
    <div className="lab-karaoke">
      <section className="lab-card karaoke-voice">
        <button
          type="button"
          className={`karaoke-mic ${reducing ? 'is-on' : ''}`}
          style={{ '--amount': karaoke.vocalRemoval ? karaoke.amount : 0 } as CSSProperties}
          aria-pressed={karaoke.vocalRemoval}
          aria-label="Turn the voice down"
          title={karaoke.vocalRemoval ? 'Bring the voice back' : 'Turn the voice down'}
          onClick={() => setKaraoke({ vocalRemoval: !karaoke.vocalRemoval, amount: karaoke.amount || 1 })}
        >
          <MicVocal size={44} strokeWidth={1.6} />
        </button>
        <Control label="Voice off" help="How much of the voice is removed" value={karaoke.vocalRemoval ? `${Math.round(karaoke.amount * 100)}%` : 'Off'}>
          <Slider label="Vocal reduction amount" min={0} max={1} step={0.05} value={karaoke.vocalRemoval ? karaoke.amount : 0} onChange={(amount) => setKaraoke({ amount, vocalRemoval: amount > 0 })} />
        </Control>
        <Control label="Keep bass" help="Below this pitch the middle is left alone, so bass and kick drum stay" value={`${Math.round(karaoke.keepBass)} Hz`}>
          <Slider label="Keep the bass below this frequency" min={40} max={300} step={5} value={karaoke.keepBass} onChange={(keepBass) => setKaraoke({ keepBass })} onDoubleClick={() => setKaraoke({ keepBass: 140 })} />
        </Control>
        {track?.channels === 1
          ? <p className="lab-warn">This song is mono, so the voice cannot be separated.</p>
          : <p className="lab-fine">Removes what sits in the middle: some drums go too, and echoes of the voice may stay.</p>}
      </section>

      <section className="lab-card karaoke-key">
        <header>
          <Activity size={17} />
          <h3>Key</h3>
          <IconButton label="Original key" size="sm" disabled={!karaoke.semitones} onClick={() => key(0)}><RotateCcw size={15} /></IconButton>
        </header>
        <div className="key-stepper">
          <button type="button" className="orb is-glass" aria-label="Down a semitone" title="Down a semitone" disabled={karaoke.semitones <= -6} onClick={() => key(karaoke.semitones - 1)}><Minus size={20} /></button>
          <output aria-live="polite">{signed(karaoke.semitones)}</output>
          <button type="button" className="orb is-glass" aria-label="Up a semitone" title="Up a semitone" disabled={karaoke.semitones >= 6} onClick={() => key(karaoke.semitones + 1)}><Plus size={20} /></button>
        </div>
        <div className="key-dots" role="radiogroup" aria-label="Semitones">
          {Array.from({ length: 13 }, (_, i) => i - 6).map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={karaoke.semitones === n}
              aria-label={`${signed(n)} semitones`}
              title={signed(n)}
              className={`${n === 0 ? 'is-home' : ''} ${karaoke.semitones === n ? 'is-on' : (n > 0 ? n <= karaoke.semitones : n < 0 && n >= karaoke.semitones) ? 'is-passed' : ''}`}
              onClick={() => key(n)}
            />
          ))}
        </div>
        <p className="lab-fine">Speed stays the same{karaoke.semitones ? '; sound arrives a tenth of a second later' : ''}.</p>
      </section>
    </div>
  );
}

export function KaraokeControls() {
  const { karaoke } = useDsp();
  const reducing = karaoke.vocalRemoval && karaoke.amount > 0;
  return (
    <div className="kara-dsp">
      <div className="kara-dsp-group">
        <IconButton label={reducing ? 'Bring the voice back' : 'Turn the voice down'} size="sm" active={reducing} onClick={() => setKaraoke({ vocalRemoval: !reducing, amount: karaoke.amount || 1 })}>
          <MicOff size={16} />
        </IconButton>
        {reducing && <Slider label="Vocal reduction amount" min={0.05} max={1} step={0.05} value={karaoke.amount} onChange={(amount) => setKaraoke({ amount })} />}
      </div>
      <div className="kara-dsp-group" title="Change the key">
        <Music2 size={15} aria-hidden />
        <KeyStepper semitones={karaoke.semitones} />
      </div>
    </div>
  );
}

export function AudioButton({ size = 19 }: { size?: number }) {
  const effects = useActiveEffects();
  const label = effects.length
    ? `Sound changed: ${effects.map((e) => e.label).join(', ')} (A)`
    : 'Sound: tone, headphones, sing along (A)';
  return (
    <IconButton label={label} className={`audio-button ${effects.length ? 'is-live' : ''}`} aria-haspopup="dialog" onClick={() => openAudioLab('sound')}>
      <AudioWaveform size={size} />
      {effects.length > 0 && <i aria-hidden>{effects.length}</i>}
    </IconButton>
  );
}

const TABS: { id: LabTab; short: string; title: string; label: string; icon: typeof Route }[] = [
  { id: 'sound', short: 'Sound', title: 'Sound', label: 'Sound: the simple choices', icon: Sparkles },
  { id: 'eq', short: 'EQ', title: 'Equalizer', label: 'Equalizer', icon: SlidersVertical },
  { id: 'space', short: 'Stereo', title: 'Headphones and stereo', label: 'Headphones and stereo', icon: Headphones },
  { id: 'karaoke', short: 'Sing', title: 'Sing along', label: 'Sing along', icon: MicVocal },
  { id: 'path', short: 'Path', title: 'Signal path', label: 'Signal path: what happens to your music', icon: Route },
  { id: 'meters', short: 'Meters', title: 'Meters', label: 'Level meters and spectrogram', icon: Gauge },
];

function toggleCompare(): void {
  useAudioLab.setState((s) => ({ compare: !s.compare }));
}

function Status() {
  const effects = useActiveEffects();
  const compare = useAudioLab((s) => s.compare);
  return (
    <div className="lab-status" aria-live="polite">
      {compare ? (
        <button type="button" className="lab-chip is-compare" onClick={toggleCompare}><Ear size={13} /> Playing without changes. Click to go back</button>
      ) : effects.length ? (
        effects.map((effect) => (
          <span key={effect.id} className="lab-chip">
            <button type="button" title="Show this setting" onClick={() => useAudioLab.setState({ tab: effect.tab, paste: null, advanced: effect.id === 'eq' ? true : effect.id === 'tone' ? false : null })}>{effect.label}</button>
            <button type="button" aria-label={`Turn off ${effect.label}`} title="Turn off" onClick={effect.off}><X size={12} /></button>
          </span>
        ))
      ) : (
        <span className="lab-quiet"><Check size={14} /> Nothing is changing your sound</span>
      )}
    </div>
  );
}

export function AudioLab() {
  const tab = useAudioLab((s) => s.tab);
  const compare = useAudioLab((s) => s.compare);
  const effects = useActiveEffects();
  const panel = useRef<HTMLElement>(null);
  const live: Partial<Record<LabTab, boolean>> = Object.fromEntries(effects.map((e) => [e.tab, true]));

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const escape = (event: KeyboardEvent) => {
      const ui = useUi.getState();
      if (event.key !== 'Escape' || ui.dialog || ui.menu || ui.paletteOpen) return;
      event.stopPropagation();
      if (useAudioLab.getState().paste !== null) useAudioLab.setState({ paste: null });
      else closeAudioLab();
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      previous?.focus?.();
    };
  }, []);

  const keys = (event: ReactKeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (event.key === 'Tab') {
      const items = [...panel.current!.querySelectorAll<HTMLElement>('button, select, input, textarea, [tabindex="0"]')]
        .filter((el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length);
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (target === edge || target === panel.current) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0])?.focus();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || target.matches('input:not([type="range"]), textarea, select')) return;
    const key = event.key.toLowerCase();
    if (key === ' ' && target.closest('button')) return event.stopPropagation();
    if (key === 'a') closeAudioLab();
    else if (key === 'c') toggleCompare();
    else if (!['e', 'n', 'q', 'y'].includes(key)) return;
    event.stopPropagation();
  };

  const arrows = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (index + step + TABS.length) % TABS.length;
    useAudioLab.setState({ tab: TABS[next].id, paste: null });
    (event.currentTarget.parentElement!.children[next] as HTMLElement).focus();
  };

  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="lab-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) closeAudioLab(); }}>
      <section ref={panel} className="lab" role="dialog" aria-label="Sound" tabIndex={-1} onKeyDown={keys}>
        <div className="lab-rail" role="tablist" aria-label="Sound tools" aria-orientation="vertical">
          {TABS.map(({ id, short, label, icon: Icon }, i) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              className={`${tab === id ? 'is-on' : ''} ${live[id] ? 'is-live' : ''}`}
              aria-label={label}
              title={label}
              onClick={() => useAudioLab.setState({ tab: id, paste: null })}
              onKeyDown={(e) => arrows(e, i)}
            >
              <Icon size={19} />
              <span>{short}</span>
            </button>
          ))}
        </div>
        <div className="lab-main">
          <header className="lab-head">
            <h2>{current.title}</h2>
            <button
              type="button"
              className={`lab-compare ${compare ? 'is-on' : ''}`}
              aria-pressed={compare}
              disabled={!effects.length && !compare}
              title={compare ? 'Back to your settings (C)' : 'Hear the song without any changes (C)'}
              onClick={toggleCompare}
            >
              <AudioLines size={15} /> Compare
            </button>
            <IconButton
              label="Turn all sound changes off"
              disabled={!effects.length}
              onClick={() => {
                const undo = silenceEffects();
                toast('Sound changes turned off', { action: { label: 'Undo', run: undo } });
              }}
            >
              <PowerOff size={17} />
            </IconButton>
            <IconButton label="Close (Esc)" onClick={closeAudioLab}><X size={19} /></IconButton>
          </header>
          <Status />
          <div className="lab-content" key={tab} role="tabpanel">
            {tab === 'sound' && <SoundTab />}
            {tab === 'eq' && <EqTab />}
            {tab === 'space' && <SpaceTab />}
            {tab === 'karaoke' && <KaraokeTab />}
            {tab === 'path' && <SignalPath />}
            {tab === 'meters' && (
              <div className="lab-meters">
                <VuMeters />
                <Spectrogram />
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

export function AudioLabHost({ replaceEqualizer = false }: { replaceEqualizer?: boolean }) {
  const wanted = useUi((s) => s.eqOpen);
  useEffect(() => {
    if (!replaceEqualizer || !wanted) return;
    useUi.setState({ eqOpen: false });
    openAudioLab('eq');
  }, [replaceEqualizer, wanted]);
  const open = useAudioLab((s) => s.open);
  const compare = useAudioLab((s) => s.compare);
  const dsp = useDsp();
  const tone = useLibrary((s) => `${s.settings.eqEnabled}|${s.settings.eqPreamp}|${s.settings.eqGains}`);
  useEffect(() => engine.setDsp(dsp), [dsp]);
  useEffect(() => engine.setBypass(compare), [compare]);
  useEffect(() => { useAudioLab.setState({ compare: false }); }, [dsp, tone]);
  return open ? <AudioLab /> : null;
}
