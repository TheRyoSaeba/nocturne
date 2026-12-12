import { useMemo } from 'react';
import { RotateCcw, Save, Trash2, X } from 'lucide-react';
import type { EqPreset } from '../../shared/types';
import { EQ_FREQUENCIES, eqResponse } from '../audio/engine';
import { updateSettings, useLibrary } from '../state/library';
import { openDialog, useUi } from '../state/ui';
import { IconButton, Slider, Switch } from './common';

const preset = (name: string, preamp: number, gains: number[]): EqPreset => ({ name, preamp, gains });

export const EQ_PRESETS: EqPreset[] = [
  preset('Flat', 0, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  preset('Bass boost', -4, [6, 5, 4, 2, 0, 0, 0, 0, 0, 0]),
  preset('Treble boost', -4, [0, 0, 0, 0, 0, 1, 2, 4, 5, 6]),
  preset('Loudness', -4, [5, 4, 2, 0, -1, -1, 0, 2, 4, 4]),
  preset('Vocal', -2, [-2, -2, -1, 1, 3, 4, 3, 2, 0, -1]),
  preset('Acoustic', -3, [4, 3, 2, 1, 1, 1, 3, 3, 3, 2]),
  preset('Electronic', -4, [5, 4, 1, 0, -2, 1, 0, 1, 4, 5]),
  preset('Rock', -4, [5, 4, 3, 1, -1, -1, 1, 3, 4, 4]),
  preset('Hip-hop', -4, [5, 5, 2, 3, -1, -1, 2, -1, 2, 3]),
  preset('Jazz', -3, [3, 2, 1, 2, -2, -2, 0, 1, 2, 3]),
  preset('Classical', -3, [4, 3, 2, 2, -1, -1, 0, 2, 3, 3]),
  preset('Late night', -2, [-4, -3, -1, 1, 2, 2, 1, -1, -3, -4]),
];

const WIDTH = 520;
const HEIGHT = 96;
const RANGE = 15;

function ResponseCurve({ preamp, gains, enabled }: { preamp: number; gains: number[]; enabled: boolean }) {
  const path = useMemo(() => {
    const points = 120;
    const frequencies = new Float32Array(points);
    for (let i = 0; i < points; i++) frequencies[i] = 20 * (20000 / 20) ** (i / (points - 1));
    const response = eqResponse(enabled ? preamp : 0, enabled ? gains : [], frequencies);
    return response
      .map((db, i) => {
        const x = (i / (points - 1)) * WIDTH;
        const y = HEIGHT / 2 - (Math.max(-RANGE, Math.min(RANGE, db)) / RANGE) * (HEIGHT / 2 - 4);
        return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join('');
  }, [preamp, gains, enabled]);
  return (
    <svg className="eq-curve" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
      <line x1="0" x2={WIDTH} y1={HEIGHT / 2} y2={HEIGHT / 2} />
      <path d={`${path}L${WIDTH} ${HEIGHT}L0 ${HEIGHT}Z`} className="eq-area" />
      <path d={path} className="eq-line" />
    </svg>
  );
}

const label = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));

export function Equalizer() {
  const enabled = useLibrary((s) => s.settings.eqEnabled);
  const preamp = useLibrary((s) => s.settings.eqPreamp);
  const gains = useLibrary((s) => s.settings.eqGains);
  const name = useLibrary((s) => s.settings.eqPresetName);
  const custom = useLibrary((s) => s.settings.eqCustomPresets);
  const all = [...EQ_PRESETS, ...custom];
  const isCustom = custom.some((p) => p.name === name);

  const apply = (p: EqPreset) =>
    updateSettings({ eqEnabled: true, eqPresetName: p.name, eqPreamp: p.preamp, eqGains: [...p.gains] });

  const setBand = (i: number, value: number) =>
    updateSettings({ eqEnabled: true, eqPresetName: 'Custom', eqGains: gains.map((g, j) => (j === i ? value : g)) });

  const save = () =>
    openDialog({
      type: 'prompt',
      title: 'Save preset',
      label: 'Preset name',
      value: isCustom ? name : '',
      confirm: 'Save',
      onSubmit: (raw) => {
        const title = raw.trim();
        if (!title || EQ_PRESETS.some((p) => p.name.toLowerCase() === title.toLowerCase()) || title === 'Custom') return;
        updateSettings({
          eqPresetName: title,
          eqCustomPresets: [...custom.filter((p) => p.name !== title), preset(title, preamp, [...gains])],
        });
      },
    });

  return (
    <div className="eq-panel" role="dialog" aria-label="Equalizer">
      <div className="eq-head">
        <Switch label="Enable equalizer" checked={enabled} onChange={(v) => updateSettings({ eqEnabled: v })} />
        <h3>Equalizer</h3>
        <select
          aria-label="Preset"
          value={all.some((p) => p.name === name) ? name : 'Custom'}
          onChange={(e) => {
            const found = all.find((p) => p.name === e.target.value);
            if (found) apply(found);
          }}
        >
          <optgroup label="Presets">
            {EQ_PRESETS.map((p) => <option key={p.name}>{p.name}</option>)}
          </optgroup>
          {custom.length > 0 && (
            <optgroup label="Yours">
              {custom.map((p) => <option key={p.name}>{p.name}</option>)}
            </optgroup>
          )}
          {!all.some((p) => p.name === name) && <option>Custom</option>}
        </select>
        <IconButton label="Save as preset" size="sm" onClick={save}><Save size={15} /></IconButton>
        {isCustom && (
          <IconButton label="Delete preset" size="sm" onClick={() => updateSettings({ eqCustomPresets: custom.filter((p) => p.name !== name), eqPresetName: 'Custom' })}>
            <Trash2 size={15} />
          </IconButton>
        )}
        <IconButton label="Reset to flat" size="sm" onClick={() => apply(EQ_PRESETS[0])}><RotateCcw size={15} /></IconButton>
        <IconButton label="Close" size="sm" onClick={() => useUi.setState({ eqOpen: false })}><X size={16} /></IconButton>
      </div>

      <div className={enabled ? '' : 'eq-off'}>
        <ResponseCurve preamp={preamp} gains={gains} enabled={enabled} />
        <div className="eq-bands">
          <div className="eq-band eq-preamp">
            <output>{preamp > 0 ? '+' : ''}{preamp}</output>
            <Slider className="vertical" label="Preamp" min={-12} max={12} step={0.5} value={preamp} onChange={(v) => updateSettings({ eqEnabled: true, eqPreamp: v })} onDoubleClick={() => updateSettings({ eqPreamp: 0 })} />
            <span>Pre</span>
          </div>
          {EQ_FREQUENCIES.map((f, i) => (
            <div key={f} className="eq-band">
              <output>{gains[i] > 0 ? '+' : ''}{gains[i]}</output>
              <Slider className="vertical" label={`${label(f)} hertz`} min={-12} max={12} step={0.5} value={gains[i]} onChange={(v) => setBand(i, v)} onDoubleClick={() => setBand(i, 0)} />
              <span>{label(f)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
