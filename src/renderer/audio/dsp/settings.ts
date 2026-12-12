import { useMemo } from 'react';
import { DEFAULT_DSP, normalizeDsp, type DspSettings } from '../../../shared/dsp';
import { updateSettings, useLibrary } from '../../state/library';
import type { LabTab } from './lab';

export function useDsp(): DspSettings {
  const raw = useLibrary((s) => s.settings.dsp);
  return useMemo(() => normalizeDsp(raw), [raw]);
}

export function editDsp(change: (dsp: DspSettings) => Partial<DspSettings>): void {
  const dsp = normalizeDsp(useLibrary.getState().settings.dsp);
  updateSettings({ dsp: normalizeDsp({ ...dsp, ...change(dsp) }) });
}

export interface Effect {
  id: 'tone' | 'eq' | 'voice' | 'key' | 'headphones' | 'stereo' | 'balance';
  label: string;
  tab: LabTab;
  off(): void;
}

export function useActiveEffects(): Effect[] {
  const dsp = useDsp();
  const toneOn = useLibrary((s) => s.settings.eqEnabled && (s.settings.eqPreamp !== 0 || s.settings.eqGains.some((g) => g !== 0)));
  const tone = useLibrary((s) => s.settings.eqPresetName);
  const { peq, karaoke, stereo, crossfeed } = dsp;
  const shaping = peq.enabled
    && (peq.preamp !== 0 || peq.bands.some((b) => b.enabled && (b.gain !== 0 || b.type === 'lowpass' || b.type === 'highpass' || b.type === 'notch')));

  const effects: Effect[] = [];
  const add = (when: boolean, effect: Effect) => { if (when) effects.push(effect); };
  add(toneOn, { id: 'tone', label: tone === 'Custom' ? 'Your tone' : tone, tab: 'eq', off: () => updateSettings({ eqEnabled: false }) });
  add(shaping, {
    id: 'eq',
    label: peq.presetName === 'Custom' ? 'Fine EQ' : `EQ: ${peq.presetName}`,
    tab: 'eq',
    off: () => editDsp((d) => ({ peq: { ...d.peq, enabled: false } })),
  });
  add(karaoke.vocalRemoval && karaoke.amount > 0, {
    id: 'voice', label: 'Voice down', tab: 'karaoke', off: () => editDsp((d) => ({ karaoke: { ...d.karaoke, vocalRemoval: false } })),
  });
  add(karaoke.semitones !== 0, {
    id: 'key', label: `Key ${karaoke.semitones > 0 ? '+' : '−'}${Math.abs(karaoke.semitones)}`, tab: 'karaoke', off: () => editDsp((d) => ({ karaoke: { ...d.karaoke, semitones: 0 } })),
  });
  add(crossfeed.enabled, {
    id: 'headphones', label: 'Headphone blend', tab: 'space', off: () => editDsp((d) => ({ crossfeed: { ...d.crossfeed, enabled: false } })),
  });
  add(stereo.mono || stereo.width !== 1, {
    id: 'stereo',
    label: stereo.mono || stereo.width === 0 ? 'Mono' : stereo.width > 1 ? 'Wider' : 'Narrower',
    tab: 'space',
    off: () => editDsp((d) => ({ stereo: { ...d.stereo, mono: false, width: 1 } })),
  });
  add(stereo.balance !== 0, {
    id: 'balance', label: stereo.balance < 0 ? 'Leaning left' : 'Leaning right', tab: 'space', off: () => editDsp((d) => ({ stereo: { ...d.stereo, balance: 0 } })),
  });
  return effects;
}

export function silenceEffects(): () => void {
  const { dsp: raw, eqEnabled } = useLibrary.getState().settings;
  const dsp = normalizeDsp(raw);
  updateSettings({
    eqEnabled: false,
    dsp: {
      ...dsp,
      peq: { ...dsp.peq, enabled: false },
      crossfeed: { ...dsp.crossfeed, enabled: false },
      stereo: DEFAULT_DSP.stereo,
      karaoke: { ...dsp.karaoke, vocalRemoval: false, semitones: 0 },
    },
  });
  return () => updateSettings({ eqEnabled, dsp });
}
