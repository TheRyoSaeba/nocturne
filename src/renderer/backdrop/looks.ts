import type { BackdropStyle, BackdropTheme, FourColours } from '../../shared/backdrop';
import { hexToRgb, rgbToHsl, type Palette } from '../lib/color';

export const STYLE_NAMES: Record<BackdropStyle, string> = {
  artwork: 'Artwork', acid: 'Acid', aero: 'Aero', vapor: 'Vapor', media: 'Yours',
};

export const SWATCH_ROLES: Record<BackdropStyle, [string, string, string, string]> = {
  artwork: ['Top left', 'Top right', 'Bottom right', 'Bottom left'],
  acid: ['Acid', 'Hot', 'Electric', 'Deep'],
  aero: ['Sky', 'Air', 'Leaf', 'Water'],
  vapor: ['Pink', 'Cyan', 'Violet', 'Sun'],
  media: ['Wash one', 'Wash two', 'Wash three', 'Wash four'],
};

export const OWN_COLOURS: Record<BackdropStyle, FourColours> = {
  artwork: ['#462ebe', '#b234a0', '#f06a6c', '#2284b0'],
  acid: ['#b6ff14', '#ff1fa6', '#14e4ff', '#5b1cff'],
  aero: ['#0a63d8', '#58c8ff', '#4fbf1f', '#14d6c2'],
  vapor: ['#ff5fbf', '#25dff0', '#9a4dff', '#ffd25e'],
  media: ['#7b5cff', '#ff5d9e', '#ff9a5a', '#2fc6d6'],
};

export const PALETTES: { name: string; colors: FourColours }[] = [
  { name: 'Toxic', colors: ['#b6ff14', '#ff1fa6', '#14e4ff', '#5b1cff'] },
  { name: 'Lagoon', colors: ['#0a63d8', '#58c8ff', '#4fbf1f', '#14d6c2'] },
  { name: 'Sunset', colors: ['#ff5fbf', '#25dff0', '#9a4dff', '#ffd25e'] },
  { name: 'Ember', colors: ['#ff3d2e', '#ff9f1c', '#c2185b', '#ffd166'] },
  { name: 'Orchid', colors: ['#c77dff', '#ff99c8', '#7b2cbf', '#90e0ef'] },
  { name: 'Glacier', colors: ['#2b6cff', '#9ad8ff', '#5ee6c8', '#dbe7ff'] },
  { name: 'Mono', colors: ['#e8e8ee', '#9a9aa8', '#565664', '#c6c6d2'] },
];

export function toUniform(colors: FourColours | Palette, into = new Float32Array(12)): Float32Array {
  colors.forEach((colour, i) => {
    const rgb = typeof colour === 'string' ? hexToRgb(colour) : colour;
    for (let k = 0; k < 3; k++) into[i * 3 + k] = rgb[k] / 255;
  });
  return into;
}

export function coloursOf(theme: BackdropTheme, artwork: Palette): FourColours | Palette {
  if (theme.colors) return theme.colors;
  return theme.style === 'artwork' ? artwork : OWN_COLOURS[theme.style];
}

export function vivid(colors: FourColours): string {
  const score = (hex: string) => {
    const [, s, l] = rgbToHsl(hexToRgb(hex));
    return s * (1 - Math.abs(l - 0.55));
  };
  return colors.reduce((best, c) => (score(c) > score(best) ? c : best));
}

const TOP_SPEED = 2;

export interface Motion {
  time: number;
  scroll: number;
}

export function advance(motion: Motion, theme: BackdropTheme, step: number, playing: boolean, energy: number): void {
  const push = energy * theme.reaction;
  const rate = theme.style === 'artwork'
    ? (playing ? 1 + push * 3.6 : 0.35)
    : (playing ? 1 + push * 1.1 : 0.75);
  motion.time += step * Math.min(TOP_SPEED, theme.speed * rate);
  motion.scroll += step * Math.min(1.6, theme.speed * rate * 0.85);
}
