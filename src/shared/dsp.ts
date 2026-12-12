export type PeqType = 'peak' | 'lowshelf' | 'highshelf' | 'lowpass' | 'highpass' | 'notch';

export interface PeqBand {
  type: PeqType;
  frequency: number;
  gain: number;
  q: number;
  enabled: boolean;
}

export interface PeqPreset {
  name: string;
  preamp: number;
  bands: PeqBand[];
}

export interface PeqSettings {
  enabled: boolean;
  preamp: number;
  bands: PeqBand[];
  presetName: string;
  presets: PeqPreset[];
}

export interface CrossfeedSettings {
  enabled: boolean;
  feed: number;
  cutoff: number;
}

export interface StereoSettings {
  width: number;
  mono: boolean;
  balance: number;
}

export interface KaraokeSettings {
  vocalRemoval: boolean;
  amount: number;
  keepBass: number;
  semitones: number;
}

export interface DspSettings {
  version: 1;
  peq: PeqSettings;
  crossfeed: CrossfeedSettings;
  stereo: StereoSettings;
  karaoke: KaraokeSettings;
  normalise: boolean;
}

export const PEQ_MAX_BANDS = 12;

export const DSP_LIMITS = {
  frequency: [20, 20000],
  gain: [-24, 24],
  q: [0.1, 30],
  preamp: [-24, 24],
  feed: [1, 15],
  cutoff: [300, 2000],
  width: [0, 2],
  keepBass: [40, 300],
  semitones: [-6, 6],
} as const;

export const DEFAULT_DSP: DspSettings = {
  version: 1,
  peq: { enabled: false, preamp: 0, bands: [], presetName: 'Flat', presets: [] },
  crossfeed: { enabled: false, feed: 4.5, cutoff: 700 },
  stereo: { width: 1, mono: false, balance: 0 },
  karaoke: { vocalRemoval: false, amount: 1, keepBass: 140, semitones: 0 },
  normalise: true,
};

const TYPES: PeqType[] = ['peak', 'lowshelf', 'highshelf', 'lowpass', 'highpass', 'notch'];

const num = (value: unknown, fallback: number, [min, max]: readonly [number, number]): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

export function normalizeBand(raw: unknown): PeqBand {
  const band = (raw ?? {}) as Partial<PeqBand>;
  return {
    type: TYPES.includes(band.type as PeqType) ? (band.type as PeqType) : 'peak',
    frequency: num(band.frequency, 1000, DSP_LIMITS.frequency),
    gain: num(band.gain, 0, DSP_LIMITS.gain),
    q: num(band.q, 1, DSP_LIMITS.q),
    enabled: bool(band.enabled, true),
  };
}

const bandList = (raw: unknown): PeqBand[] => (Array.isArray(raw) ? raw.slice(0, PEQ_MAX_BANDS).map(normalizeBand) : []);

export function normalizeDsp(raw: unknown): DspSettings {
  const source = (raw ?? {}) as Partial<DspSettings>;
  const d = DEFAULT_DSP;
  const peq = (source.peq ?? {}) as Partial<PeqSettings>;
  const crossfeed = (source.crossfeed ?? {}) as Partial<CrossfeedSettings>;
  const stereo = (source.stereo ?? {}) as Partial<StereoSettings>;
  const karaoke = (source.karaoke ?? {}) as Partial<KaraokeSettings>;
  return {
    version: 1,
    peq: {
      enabled: bool(peq.enabled, d.peq.enabled),
      preamp: num(peq.preamp, d.peq.preamp, DSP_LIMITS.preamp),
      bands: bandList(peq.bands),
      presetName: typeof peq.presetName === 'string' ? peq.presetName : d.peq.presetName,
      presets: Array.isArray(peq.presets)
        ? peq.presets
          .filter((p) => p && typeof p.name === 'string')
          .map((p) => ({ name: p.name, preamp: num(p.preamp, 0, DSP_LIMITS.preamp), bands: bandList(p.bands) }))
        : [],
    },
    crossfeed: {
      enabled: bool(crossfeed.enabled, d.crossfeed.enabled),
      feed: num(crossfeed.feed, d.crossfeed.feed, DSP_LIMITS.feed),
      cutoff: num(crossfeed.cutoff, d.crossfeed.cutoff, DSP_LIMITS.cutoff),
    },
    stereo: {
      width: num(stereo.width, d.stereo.width, DSP_LIMITS.width),
      mono: bool(stereo.mono, d.stereo.mono),
      balance: num(stereo.balance, d.stereo.balance, [-1, 1]),
    },
    karaoke: {
      vocalRemoval: bool(karaoke.vocalRemoval, d.karaoke.vocalRemoval),
      amount: num(karaoke.amount, d.karaoke.amount, [0, 1]),
      keepBass: num(karaoke.keepBass, d.karaoke.keepBass, DSP_LIMITS.keepBass),
      semitones: Math.round(num(karaoke.semitones, 0, DSP_LIMITS.semitones)),
    },
    normalise: bool(source.normalise, d.normalise),
  };
}
