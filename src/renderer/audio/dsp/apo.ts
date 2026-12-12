import { DSP_LIMITS, PEQ_MAX_BANDS, normalizeBand, type PeqBand, type PeqType } from '../../../shared/dsp';

export interface ApoImport {
  preamp: number;
  bands: PeqBand[];
  skipped: string[];
  overflow: number;
}

const TYPES: Record<string, PeqType> = {
  PK: 'peak', PEQ: 'peak', MODAL: 'peak',
  LP: 'lowpass', LPQ: 'lowpass',
  HP: 'highpass', HPQ: 'highpass',
  NO: 'notch',
  LS: 'lowshelf', LSC: 'lowshelf', LSQ: 'lowshelf',
  HS: 'highshelf', HSC: 'highshelf', HSQ: 'highshelf',
};

const NUMBER = '([-+]?\\d+(?:[.,]\\d+)?)';
const value = (text: string, pattern: string): number | null => {
  const found = new RegExp(pattern.replace('#', NUMBER), 'i').exec(text);
  return found ? Number(found[1].replace(',', '.')) : null;
};

const clamp = (v: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, v));

function parseFilter(rest: string): PeqBand | null {
  const match = /^(ON|OFF)\s+([A-Za-z]+)(.*)$/i.exec(rest.trim());
  if (!match) return null;
  const [, state, name, tail] = match;
  const token = name.toUpperCase();
  const type = TYPES[token];
  if (!type) return null;

  let frequency = value(tail, '\\bFc\\s+#\\s*Hz');
  if (frequency === null || frequency <= 0) return null;
  const gain = value(tail, '\\bGain\\s+#\\s*dB') ?? 0;
  const shelf = type === 'lowshelf' || type === 'highshelf';
  if ((type === 'peak' || shelf) && value(tail, '\\bGain\\s+#\\s*dB') === null) return null;

  let q = value(tail, '\\bQ\\s+#');
  const octaves = value(tail, '\\bBW\\s+Oct\\s+#');
  const hertz = value(tail, '\\bBW\\s+#\\s*Hz');
  if (q === null && octaves !== null && octaves > 0) q = Math.sqrt(2 ** octaves) / (2 ** octaves - 1);
  if (q === null && hertz !== null && hertz > 0) q = frequency / hertz;

  if (shelf && q === null) {
    const slopeDb = value(tail, '^\\s*#\\s*dB\\b');
    const corner = token === 'LS' || token === 'HS';
    if (slopeDb !== null || corner) {
      const slope = slopeDb !== null && slopeDb > 0 ? Math.min(1, slopeDb / 12) : 0.9;
      const A = 10 ** (gain / 40);
      q = 1 / Math.sqrt(Math.max(0.01, (A + 1 / A) * (1 / slope - 1) + 2));
      if (corner) {
        const factor = 10 ** (Math.abs(gain) / 80 / slope);
        frequency = type === 'lowshelf' ? frequency * factor : frequency / factor;
      }
    }
  }
  if (q === null) {
    if (type === 'peak') return null;
    q = type === 'notch' ? 30 : Math.SQRT1_2;
  }
  return normalizeBand({ type, frequency, gain: shelf || type === 'peak' ? gain : 0, q, enabled: state.toUpperCase() === 'ON' });
}

export function parseApo(text: string): ApoImport {
  let preamp = 0;
  let recognised = false;
  const found: PeqBand[] = [];
  const skipped: string[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const pre = /^Preamp\s*:\s*([-+]?\d+(?:[.,]\d+)?)\s*dB/i.exec(line);
    if (pre) {
      preamp = clamp(Number(pre[1].replace(',', '.')), DSP_LIMITS.preamp);
      recognised = true;
      continue;
    }
    const filter = /^Filter(?:\s+\d+)?\s*:\s*(.*)$/i.exec(line);
    if (filter) {
      if (/^(ON|OFF)\s+None\b/i.test(filter[1])) continue;
      const band = parseFilter(filter[1]);
      if (band) {
        found.push(band);
        recognised = true;
      } else skipped.push(line);
      continue;
    }
    skipped.push(line.length > 80 ? `${line.slice(0, 77)}...` : line);
  }
  if (!recognised) {
    throw new Error(/GraphicEQ\s*:/i.test(text)
      ? 'That is a GraphicEQ file. Use the ParametricEQ one instead.'
      : 'No EqualizerAPO filters found');
  }
  let bands = found;
  if (found.length > PEQ_MAX_BANDS) {
    const active = found.filter((b) => b.enabled);
    bands = (active.length >= PEQ_MAX_BANDS ? active : found).slice(0, PEQ_MAX_BANDS);
  }
  return { preamp, bands, skipped, overflow: found.length - bands.length };
}

const tidy = (v: number, digits: number) => String(Number(v.toFixed(digits)));

export function formatApo(preamp: number, bands: PeqBand[]): string {
  const lines = [`Preamp: ${tidy(preamp, 2)} dB`];
  bands.forEach((band, i) => {
    const code = { peak: 'PK', lowshelf: 'LSC', highshelf: 'HSC', lowpass: 'LPQ', highpass: 'HPQ', notch: 'NO' }[band.type];
    const gain = band.type === 'peak' || band.type === 'lowshelf' || band.type === 'highshelf' ? ` Gain ${tidy(band.gain, 2)} dB` : '';
    lines.push(`Filter ${i + 1}: ${band.enabled ? 'ON' : 'OFF'} ${code} Fc ${tidy(band.frequency, 2)} Hz${gain} Q ${tidy(band.q, 3)}`);
  });
  return `${lines.join('\r\n')}\r\n`;
}
