import {
  useEffect, useMemo, useRef, useState,
  type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import { ClipboardPaste, Copy, Download, Plus, Power, RotateCcw, Save, Trash2, Upload, Wand2 } from 'lucide-react';
import { DSP_LIMITS, PEQ_MAX_BANDS, type DspSettings, type PeqBand, type PeqPreset, type PeqType } from '../../shared/dsp';
import '../styles/audio.css';
import { formatApo, parseApo } from '../audio/dsp/apo';
import { design, magnitudeDb, peqResponse } from '../audio/dsp/biquad';
import { useAudioLab } from '../audio/dsp/lab';
import { editDsp, useDsp } from '../audio/dsp/settings';
import { engine, usePlayer } from '../state/player';
import { openDialog, toast } from '../state/ui';
import { IconButton, Slider, Switch } from './common';

const signed = (value: number) => {
  const rounded = Number(value.toFixed(1));
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)}`;
};
const hz = (f: number) => (f >= 1000 ? `${Number((f / 1000).toFixed(f >= 10000 ? 1 : 2))}k` : String(Math.round(f)));
const clamp = (v: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, v));

const band = (type: PeqType, frequency: number, gain: number, q = 0.707): PeqBand => ({ type, frequency, gain, q, enabled: true });

const PRESETS: PeqPreset[] = [
  { name: 'Flat', preamp: 0, bands: [] },
  { name: 'Warm', preamp: -3, bands: [band('lowshelf', 140, 3), band('peak', 2800, -1.5, 1), band('highshelf', 9000, -2)] },
  { name: 'Deep bass', preamp: -5.5, bands: [band('lowshelf', 80, 5.5), band('peak', 250, -1.5, 1)] },
  { name: 'Air', preamp: -4, bands: [band('highshelf', 10000, 4)] },
  { name: 'Voices forward', preamp: -3, bands: [band('peak', 300, -2, 1), band('peak', 2500, 3, 0.9)] },
  { name: 'Soften treble', preamp: 0, bands: [band('peak', 3500, -3, 1.5), band('peak', 7500, -3, 3)] },
  { name: 'Rumble cut', preamp: 0, bands: [band('highpass', 32, 0)] },
];

const TYPES: { type: PeqType; label: string; path: string }[] = [
  { type: 'peak', label: 'Bell: boost or cut around one pitch', path: 'M1 13C6 13 7 3 10 3s4 10 9 10' },
  { type: 'lowshelf', label: 'Low shelf: all of the bass', path: 'M1 4h5c4 0 4 8 8 8h5' },
  { type: 'highshelf', label: 'High shelf: all of the treble', path: 'M1 12h5c4 0 4-8 8-8h5' },
  { type: 'lowpass', label: 'Low pass: removes the highs', path: 'M1 5h8c4 0 6 3 8 10' },
  { type: 'highpass', label: 'High pass: removes the lows', path: 'M3 15C5 8 7 5 11 5h8' },
  { type: 'notch', label: 'Notch: removes one narrow tone', path: 'M1 5h5c3 0 3 10 4 10s1-10 4-10h5' },
];

const typeName = (type: PeqType) => TYPES.find((t) => t.type === type)!.label.split(':')[0];
const hasGain = (type: PeqType) => type === 'peak' || type === 'lowshelf' || type === 'highshelf';
const colourOf = (i: number) => `hsl(${(262 + i * 47) % 360} 90% 72%)`;

function editPeq(patch: Partial<DspSettings['peq']>, keepName = false): void {
  editDsp((dsp) => ({ peq: { ...dsp.peq, enabled: true, ...(keepName ? {} : { presetName: 'Custom' }), ...patch } }));
}

const RANGE = 18;
const F_LOW = 20;
const F_HIGH = 20000;
const PAD = 14;

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

function Backdrop({ width, height }: { width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = usePlayer((s) => s.playing);
  useEffect(() => {
    const context = canvas.current!.getContext('2d')!;
    const { analyser, release } = engine.createAnalyser(8192, 0.82);
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const perBin = analyser.context.sampleRate / analyser.fftSize;
    let frame = 0;
    let settle = 0;
    const draw = () => {
      analyser.getByteFrequencyData(bins);
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(canvas.current!).color;
      context.beginPath();
      context.moveTo(0, height);
      for (let x = 0; x <= width; x += 3) {
        const from = (F_LOW * (F_HIGH / F_LOW) ** (x / width)) / perBin;
        const to = (F_LOW * (F_HIGH / F_LOW) ** ((x + 3) / width)) / perBin;
        const low = Math.floor(from);
        let value = (bins[low] ?? 0) + ((bins[low + 1] ?? 0) - (bins[low] ?? 0)) * (from - low);
        for (let i = Math.ceil(from); i < to && i < bins.length; i++) value = Math.max(value, bins[i]);
        context.lineTo(x, height - (value / 255) * height * 0.92);
      }
      context.lineTo(width, height);
      context.fill();
      if (playing || settle++ < 90) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, [width, height, playing]);
  return <canvas ref={canvas} className="peq-spectrum" width={width} height={height} aria-hidden />;
}

function PeqGraph({ selected, onSelect }: { selected: number; onSelect: (i: number) => void }) {
  const { peq } = useDsp();
  const [box, { width, height }] = useSize();
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; x: number; y: number; frequency: number; gain: number } | null>(null);
  const rate = engine.info.sampleRate;

  const x = (f: number) => (Math.log(f / F_LOW) / Math.log(F_HIGH / F_LOW)) * width;
  const y = (dbValue: number) => height / 2 - (dbValue / RANGE) * (height / 2 - PAD);
  const frequencyAt = (px: number) => F_LOW * (F_HIGH / F_LOW) ** (px / width);
  const gainAt = (py: number) => ((height / 2 - py) / (height / 2 - PAD)) * RANGE;

  const setBand = (i: number, patch: Partial<PeqBand>) =>
    editPeq({ bands: peq.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const remove = (i: number) => {
    editPeq({ bands: peq.bands.filter((_, j) => j !== i) });
    onSelect(Math.max(0, i - 1));
  };

  const frequencies = useMemo(() => {
    const points = Math.max(2, Math.ceil(width / 3));
    return Array.from({ length: points }, (_, i) => F_LOW * (F_HIGH / F_LOW) ** (i / (points - 1)));
  }, [width]);
  const line = (values: number[]) =>
    values.map((v, i) => `${i ? 'L' : 'M'}${x(frequencies[i]).toFixed(1)} ${y(Math.max(-RANGE * 1.4, Math.min(RANGE * 1.4, v))).toFixed(1)}`).join('');
  const shape = width ? peqResponse(0, peq.bands, frequencies, rate) : [];
  const total = width ? line(shape) : '';
  const ceiling = -peq.preamp;
  const clips = shape.some((v) => v > ceiling + 0.05);
  const own = width && peq.bands[selected]?.enabled
    ? line(frequencies.map((f) => magnitudeDb(design(peq.bands[selected], rate), f, rate)))
    : '';

  const latest = useRef(peq);
  latest.current = peq;
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      const handle = (event.target as Element).closest<SVGGElement>('[data-band]');
      const i = handle ? Number(handle.dataset.band) : selected;
      const bands = latest.current.bands;
      if (!bands[i]) return;
      event.preventDefault();
      const q = clamp(bands[i].q * 1.12 ** (-event.deltaY / 100), DSP_LIMITS.q);
      editPeq({ bands: bands.map((b, j) => (j === i ? { ...b, q: Number(q.toFixed(3)) } : b)) });
      onSelect(i);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [selected, onSelect]);

  const down = (event: ReactPointerEvent<SVGGElement>, i: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(i);
    drag.current = { index: i, x: event.clientX, y: event.clientY, frequency: peq.bands[i].frequency, gain: peq.bands[i].gain };
  };
  const move = (event: ReactPointerEvent<SVGGElement>) => {
    const d = drag.current;
    if (!d) return;
    const fine = event.shiftKey ? 0.2 : 1;
    const frequency = clamp(frequencyAt(x(d.frequency) + (event.clientX - d.x) * fine), DSP_LIMITS.frequency);
    const patch: Partial<PeqBand> = { frequency: Math.round(frequency) };
    if (hasGain(peq.bands[d.index].type)) {
      patch.gain = Number(clamp(gainAt(y(d.gain) + (event.clientY - d.y) * fine), DSP_LIMITS.gain).toFixed(1));
    }
    setBand(d.index, patch);
  };
  const up = () => { drag.current = null; };

  const add = (frequency: number, gain: number) => {
    if (peq.bands.length >= PEQ_MAX_BANDS) return toast('Twelve points is the limit');
    editPeq({ bands: [...peq.bands, band('peak', Math.round(frequency), Number(gain.toFixed(1)), 1)] });
    onSelect(peq.bands.length);
  };

  const key = (event: ReactKeyboardEvent, i: number) => {
    const b = peq.bands[i];
    const octave = event.shiftKey ? 1 / 48 : 1 / 12;
    const step = event.shiftKey ? 0.1 : 0.5;
    const patch: Partial<PeqBand> | null =
      event.key === 'ArrowRight' ? { frequency: clamp(b.frequency * 2 ** octave, DSP_LIMITS.frequency) }
        : event.key === 'ArrowLeft' ? { frequency: clamp(b.frequency / 2 ** octave, DSP_LIMITS.frequency) }
          : event.key === 'ArrowUp' && hasGain(b.type) ? { gain: clamp(b.gain + step, DSP_LIMITS.gain) }
            : event.key === 'ArrowDown' && hasGain(b.type) ? { gain: clamp(b.gain - step, DSP_LIMITS.gain) }
              : event.key === '+' || event.key === '=' ? { q: clamp(b.q * 1.12, DSP_LIMITS.q) }
                : event.key === '-' ? { q: clamp(b.q / 1.12, DSP_LIMITS.q) }
                  : null;
    if (event.key === 'Delete' || event.key === 'Backspace') remove(i);
    else if (patch) setBand(i, patch);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={box} className={`peq-graph ${peq.enabled ? '' : 'is-off'}`}>
      {width > 0 && <Backdrop width={Math.round(width)} height={Math.round(height)} />}
      <svg
        ref={svg}
        width={width}
        height={height}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest('[data-band]')) return;
          const bounds = e.currentTarget.getBoundingClientRect();
          add(frequencyAt(e.clientX - bounds.left), clamp(gainAt(e.clientY - bounds.top), DSP_LIMITS.gain));
        }}
      >
        {[30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10000].map((f) => (
          <g key={f} className="peq-grid">
            <line x1={x(f)} x2={x(f)} y1="0" y2={height} />
            {[50, 100, 200, 500, 1000, 2000, 5000, 10000].includes(f) && <text x={x(f) + 4} y={height - 6}>{hz(f)}</text>}
          </g>
        ))}
        {[-12, -6, 0, 6, 12].map((value) => (
          <g key={value} className={`peq-grid ${value === 0 ? 'is-zero' : ''}`}>
            <line x1="0" x2={width} y1={y(value)} y2={y(value)} />
            <text x="6" y={y(value) - 4}>{signed(value)}</text>
          </g>
        ))}
        {total && <path className="peq-area" d={`${total}L${width} ${y(0)}L0 ${y(0)}Z`} />}
        {own && <path className="peq-own" style={{ stroke: colourOf(selected) }} d={own} />}
        {total && <path className="peq-total" d={total} />}
        {total && (peq.preamp !== 0 || clips) && Math.abs(ceiling) <= RANGE && (
          <g className={`peq-ceiling ${clips ? 'is-over' : ''}`}>
            <title>Above this line, loud songs can distort</title>
            <line x1="0" x2={width} y1={y(ceiling)} y2={y(ceiling)} />
            <text x={width - 8} y={y(ceiling) - 5}>{clips ? 'may distort' : 'safe below'}</text>
          </g>
        )}
        {width > 0 && peq.bands.map((b, i) => (
          <g
            key={i}
            data-band={i}
            tabIndex={0}
            role="slider"
            aria-label={`Point ${i + 1}: ${typeName(b.type)}`}
            aria-valuetext={`${Math.round(b.frequency)} hertz, ${signed(b.gain)} decibels, Q ${b.q.toFixed(2)}`}
            aria-valuenow={Math.round(b.frequency)}
            aria-valuemin={20}
            aria-valuemax={20000}
            className={`peq-handle ${i === selected ? 'is-on' : ''} ${b.enabled ? '' : 'is-muted'}`}
            style={{ color: colourOf(i) }}
            transform={`translate(${x(b.frequency)} ${y(hasGain(b.type) ? clamp(b.gain, [-RANGE, RANGE]) : 0)})`}
            onPointerDown={(e) => down(e, i)}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onFocus={() => onSelect(i)}
            onKeyDown={(e) => key(e, i)}
            onDoubleClick={(e) => { e.stopPropagation(); if (hasGain(b.type)) setBand(i, { gain: 0 }); }}
            onContextMenu={(e) => { e.preventDefault(); remove(i); }}
          >
            <title>Drag to move, scroll for width, right-click to remove</title>
            <circle r="17" className="peq-halo" />
            <circle r="11" />
            <text y="0.5">{i + 1}</text>
          </g>
        ))}
      </svg>
      {!peq.bands.length && <div className="peq-hint"><Plus size={16} /> Double-click anywhere to add a point</div>}
    </div>
  );
}

function NumberField({ label, value, limits, step, unit, digits, onChange, disabled }: {
  label: string; value: number; limits: readonly [number, number]; step: number; unit: string; digits: number;
  onChange: (v: number) => void; disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const parsed = Number(draft);
    if (draft !== null && draft.trim() !== '' && Number.isFinite(parsed)) onChange(clamp(parsed, limits));
    setDraft(null);
  };
  return (
    <label className="peq-field" title={label}>
      <input
        type="number"
        aria-label={label.split(':')[0]}
        step={step}
        min={limits[0]}
        max={limits[1]}
        disabled={disabled}
        value={draft ?? Number(value.toFixed(digits))}
        onChange={(e) => {
          const typed = (e.nativeEvent as InputEvent).inputType !== undefined;
          if (typed) setDraft(e.target.value);
          else onChange(clamp(Number(e.target.value), limits));
        }}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
      />
      <span>{unit}</span>
    </label>
  );
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function importText(text: string, name: string): boolean {
  try {
    const found = parseApo(text);
    editPeq({ preamp: found.preamp, bands: found.bands, presetName: name }, true);
    const notes = [
      found.overflow && `${found.overflow} over the limit of ${PEQ_MAX_BANDS}`,
      found.skipped.length && `${found.skipped.length} line${found.skipped.length === 1 ? '' : 's'} not understood`,
    ].filter(Boolean);
    toast(`Imported ${found.bands.length} filters${notes.length ? ` (${notes.join(', ')})` : ''}`);
    return true;
  } catch (error) {
    toast((error as Error).message, { kind: 'error' });
    return false;
  }
}

function EqTools() {
  const { peq } = useDsp();
  const file = useRef<HTMLInputElement>(null);
  const mine = peq.presets.find((p) => p.name === peq.presetName);
  const known = mine ?? PRESETS.find((p) => p.name === peq.presetName);

  const apply = (p: PeqPreset) => editPeq({ preamp: p.preamp, bands: p.bands.map((b) => ({ ...b })), presetName: p.name }, true);

  const save = () =>
    openDialog({
      type: 'prompt',
      title: 'Save EQ preset',
      label: 'Preset name',
      value: mine?.name ?? '',
      confirm: 'Save',
      onSubmit: (raw) => {
        const name = raw.trim();
        if (!name || name === 'Custom' || PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
          if (name) toast('That name is taken', { kind: 'error' });
          return;
        }
        editDsp((dsp) => ({
          peq: {
            ...dsp.peq,
            presetName: name,
            presets: [...dsp.peq.presets.filter((p) => p.name !== name), { name, preamp: dsp.peq.preamp, bands: dsp.peq.bands }],
          },
        }));
      },
    });

  const load = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (chosen) importText(await chosen.text(), chosen.name.replace(/\.[^.]+$/, ''));
  };

  const autoPreamp = () => {
    const sweep = Array.from({ length: 480 }, (_, i) => 20 * 1000 ** (i / 479));
    const top = Math.max(0, ...peqResponse(0, peq.bands, sweep, engine.info.sampleRate));
    editPeq({ preamp: -Math.ceil(top * 10) / 10 });
  };

  const empty = !peq.bands.length && !peq.preamp;
  return (
    <div className="lab-tools">
      <Switch label="Fine equalizer on or off" checked={peq.enabled} onChange={(enabled) => editPeq({ enabled }, true)} />
      <select
        aria-label="EQ preset"
        value={known ? peq.presetName : 'Custom'}
        onChange={(e) => {
          const found = [...PRESETS, ...peq.presets].find((p) => p.name === e.target.value);
          if (found) apply(found);
        }}
      >
        <optgroup label="Presets">{PRESETS.map((p) => <option key={p.name}>{p.name}</option>)}</optgroup>
        {peq.presets.length > 0 && <optgroup label="Yours">{peq.presets.map((p) => <option key={p.name}>{p.name}</option>)}</optgroup>}
        {!known && <option value="Custom">{peq.presetName}</option>}
      </select>
      <IconButton label="Save as my preset" size="sm" onClick={save}><Save size={15} /></IconButton>
      {mine && (
        <IconButton label="Delete preset" size="sm" onClick={() => editPeq({ presets: peq.presets.filter((p) => p.name !== mine.name) })}>
          <Trash2 size={15} />
        </IconButton>
      )}
      <i className="lab-gap" />
      <IconButton label="Open a headphone correction file (AutoEq or EqualizerAPO)" size="sm" onClick={() => file.current?.click()}><Upload size={15} /></IconButton>
      <IconButton label="Paste a headphone correction (AutoEq text)" size="sm" onClick={() => useAudioLab.setState({ paste: '' })}><ClipboardPaste size={15} /></IconButton>
      <IconButton label="Save to a file (EqualizerAPO format)" size="sm" disabled={empty} onClick={() => download(`${peq.presetName.replace(/[^\w -]+/g, '') || 'equalizer'} ParametricEQ.txt`, formatApo(peq.preamp, peq.bands))}>
        <Download size={15} />
      </IconButton>
      <IconButton label="Copy as text" size="sm" disabled={empty} onClick={() => void navigator.clipboard.writeText(formatApo(peq.preamp, peq.bands)).then(() => toast('Copied'), () => toast('Could not copy', { kind: 'error' }))}>
        <Copy size={15} />
      </IconButton>
      <IconButton label="Stop distortion: lower the preamp to fit the boosts" size="sm" onClick={autoPreamp}><Wand2 size={15} /></IconButton>
      <IconButton label="Start again (flat)" size="sm" onClick={() => apply(PRESETS[0])}><RotateCcw size={15} /></IconButton>
      <input ref={file} type="file" accept=".txt,text/plain" hidden onChange={(e) => void load(e)} />
    </div>
  );
}

export function PeqEditor() {
  const { peq } = useDsp();
  const [selected, setSelected] = useState(0);
  const paste = useAudioLab((s) => s.paste);
  const setPaste = (value: string | null) => useAudioLab.setState({ paste: value });
  const i = Math.min(selected, peq.bands.length - 1);
  const current = peq.bands[i];
  const set = (patch: Partial<PeqBand>) => editPeq({ bands: peq.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  return (
    <>
      <EqTools />
      <PeqGraph selected={i} onSelect={setSelected} />

      <div className="peq-bar">
        <div className="peq-preamp" title="Preamp: turns everything down first, so boosts don't distort">
          <span className="term">Pre</span>
          <Slider label="Preamp: turns everything down first, so boosts don't distort" min={-24} max={12} step={0.1} value={peq.preamp} onChange={(preamp) => editPeq({ preamp })} onDoubleClick={() => editPeq({ preamp: 0 })} />
          <output>{signed(peq.preamp)} dB</output>
        </div>
        <div className="peq-chips">
          {peq.bands.map((b, j) => (
            <button
              key={j}
              type="button"
              className={`peq-chip ${j === i ? 'is-on' : ''} ${b.enabled ? '' : 'is-muted'}`}
              style={{ color: colourOf(j) }}
              title={`${typeName(b.type)} at ${hz(b.frequency)} Hz`}
              aria-label={`Select point ${j + 1}`}
              aria-pressed={j === i}
              onClick={() => setSelected(j)}
            >
              <b>{j + 1}</b>
            </button>
          ))}
          <IconButton
            label="Add a point"
            size="sm"
            disabled={peq.bands.length >= PEQ_MAX_BANDS}
            onClick={() => {
              editPeq({ bands: [...peq.bands, band('peak', 1000, 0, 1)] });
              setSelected(peq.bands.length);
            }}
          >
            <Plus size={16} />
          </IconButton>
        </div>
      </div>

      {current ? (
        <div className="peq-editor" style={{ borderColor: colourOf(i) }}>
          <div className="peq-types" role="radiogroup" aria-label="Filter type">
            {TYPES.map(({ type, label, path }) => (
              <button key={type} type="button" role="radio" aria-checked={current.type === type} aria-label={label} title={label} className={current.type === type ? 'is-on' : ''} onClick={() => set({ type })}>
                <svg viewBox="0 0 20 18" width="20" height="18" aria-hidden><path d={path} /></svg>
              </button>
            ))}
          </div>
          <NumberField label="Frequency: the pitch being adjusted, low to high" unit="Hz" value={current.frequency} limits={DSP_LIMITS.frequency} step={1} digits={1} onChange={(frequency) => set({ frequency })} />
          <NumberField label="Gain: how much louder or quieter" unit="dB" value={current.gain} limits={DSP_LIMITS.gain} step={0.5} digits={2} disabled={!hasGain(current.type)} onChange={(gain) => set({ gain })} />
          <NumberField label="Q (width): higher is narrower" unit="Q" value={current.q} limits={DSP_LIMITS.q} step={0.1} digits={3} onChange={(q) => set({ q })} />
          <IconButton label={current.enabled ? 'Mute this point' : 'Use this point'} size="sm" active={current.enabled} onClick={() => set({ enabled: !current.enabled })}><Power size={15} /></IconButton>
          <IconButton label="Remove this point" size="sm" onClick={() => { editPeq({ bands: peq.bands.filter((_, j) => j !== i) }); setSelected(Math.max(0, i - 1)); }}><Trash2 size={15} /></IconButton>
        </div>
      ) : (
        <div className="peq-editor is-empty" />
      )}

      {paste !== null && (
        <form className="peq-paste" onSubmit={(e) => { e.preventDefault(); if (importText(paste, 'Imported')) setPaste(null); }}>
          <textarea
            autoFocus
            aria-label="EqualizerAPO text"
            spellCheck={false}
            placeholder={'Preamp: -6 dB\nFilter 1: ON PK Fc 105 Hz Gain -2.5 dB Q 0.70'}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div>
            <button type="button" className="btn is-ghost" onClick={() => setPaste(null)}>Cancel</button>
            <button type="submit" className="btn is-primary" disabled={!paste.trim()}>Import</button>
          </div>
        </form>
      )}
    </>
  );
}
