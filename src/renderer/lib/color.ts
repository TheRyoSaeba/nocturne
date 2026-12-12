export const artUrl = (artId: string, size = 0) => `art://cover/${artId}${size ? `?s=${size}` : ''}`;

export type Rgb = [number, number, number];
export type Palette = [Rgb, Rgb, Rgb, Rgb];
type Hsl = [number, number, number];

export const DEFAULT_PALETTE: Palette = [
  [70, 46, 190],
  [178, 52, 160],
  [240, 106, 108],
  [34, 132, 176],
];

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHsl([r, g, b]: Rgb): Hsl {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

export function hslToRgb([h, s, l]: Hsl): Rgb {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

function extract(data: Uint8ClampedArray): Palette {
  const buckets = new Map<number, { weight: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const rgb: Rgb = [data[i], data[i + 1], data[i + 2]];
    const [h, s, l] = rgbToHsl(rgb);
    const key = s < 0.14 ? 1000 + Math.floor(l * 3) : Math.floor(h / 24) * 4 + Math.floor(l * 3);
    const weight = 0.12 + s * s * (1 - Math.abs(l - 0.52) * 1.5);
    const bucket = buckets.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    bucket.weight += Math.max(0.02, weight);
    bucket.r += rgb[0] * Math.max(0.02, weight);
    bucket.g += rgb[1] * Math.max(0.02, weight);
    bucket.b += rgb[2] * Math.max(0.02, weight);
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()]
    .sort((a, b) => b.weight - a.weight)
    .map((b) => rgbToHsl([b.r / b.weight, b.g / b.weight, b.b / b.weight]));

  const chosen: Hsl[] = [];
  for (const candidate of ranked) {
    if (chosen.length === 4) break;
    if (candidate[1] < 0.14) continue;
    const distinct = chosen.every((c) => hueGap(c[0], candidate[0]) > 28 || Math.abs(c[2] - candidate[2]) > 0.26);
    if (distinct) chosen.push(candidate);
  }
  const seed: Hsl = chosen[0] ?? [232, 0.28, clamp(ranked[0]?.[2] ?? 0.4, 0.3, 0.6)];
  const shifts = [0, 38, -46, 160];
  while (chosen.length < 4) {
    const i = chosen.length;
    chosen.push([(seed[0] + shifts[i] + 360) % 360, clamp(seed[1], 0.28, 0.8), clamp(seed[2] + (i % 2 ? 0.14 : -0.08), 0.24, 0.66)]);
  }
  return chosen.map(([h, s, l]) => hslToRgb([h, clamp(s * 1.12, 0.3, 0.9), clamp(l, 0.3, 0.62)])) as Palette;
}

const cache = new Map<string, Promise<Palette | null>>();

export function paletteOf(artId: string): Promise<Palette | null> {
  let pending = cache.get(artId);
  if (!pending) {
    pending = new Promise<Palette | null>((resolve) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onerror = () => resolve(null);
      image.onload = () => {
        const size = 40;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, size, size);
        resolve(extract(context.getImageData(0, 0, size, size).data));
      };
      image.src = artUrl(artId, 96);
    });
    cache.set(artId, pending);
  }
  return pending;
}

export function applyAccent(palette: Palette, light: boolean): void {
  const vivid = palette
    .map(rgbToHsl)
    .reduce((best, c) => (c[1] * (1 - Math.abs(c[2] - 0.55)) > best[1] * (1 - Math.abs(best[2] - 0.55)) ? c : best));
  const [h, s] = vivid;
  const accent = hslToRgb([h, clamp(s, 0.6, 0.95), light ? 0.46 : 0.7]);
  const root = document.documentElement.style;
  root.setProperty('--accent', `rgb(${accent.join(' ')})`);
  const luminance = (0.2126 * accent[0] + 0.7152 * accent[1] + 0.0722 * accent[2]) / 255;
  root.setProperty('--accent-ink', luminance > 0.52 ? '#0d0a16' : '#ffffff');
}

export function paletteFromHex(hex: string): Palette {
  const [h, s] = rgbToHsl(hexToRgb(hex));
  const at = (shift: number, lightness: number) =>
    hslToRgb([(h + shift + 360) % 360, clamp(s, 0.5, 0.85), lightness]);
  return [at(0, 0.5), at(44, 0.46), at(-38, 0.56), at(175, 0.38)];
}
