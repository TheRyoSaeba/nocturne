import type { Ranked } from '../../../shared/organize';
import type { Recap, SlideKind } from '../../../shared/recap';
import { DEFAULT_PALETTE, type Palette, type Rgb } from '../../lib/color';
import { plural } from '../../lib/format';
import { skyColour } from '../alarm/Dial';

export const WIDTH = 1080;
export const HEIGHT = 1350;
export const FONT = "'Outfit Variable', 'Segoe UI', sans-serif";
export const SETTLED = 60;

export interface Assets {
  image(artId: string | null | undefined): HTMLImageElement | null;
  palette(artId: string | null | undefined): Palette | null;
}

export interface SlideData {
  recap: Recap;
  title: string;
  year: string;
}

type Ctx = CanvasRenderingContext2D;

const TAU = Math.PI * 2;
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const appear = (t: number, delay: number, length = 0.7) => 1 - (1 - clamp((t - delay) / length)) ** 3;
const spring = (t: number, delay: number, length = 0.8) => {
  const p = clamp((t - delay) / length);
  return 1 + 2.4 * (p - 1) ** 3 + 1.4 * (p - 1) ** 2;
};
const rgb = ([r, g, b]: Rgb, a = 1) => `rgba(${r},${g},${b},${a})`;
const white = (a: number) => `rgba(255,255,255,${a})`;

export function span(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

interface TextOptions {
  size: number;
  weight?: number;
  alpha?: number;
  align?: CanvasTextAlign;
  max?: number;
  spacing?: number;
  colour?: string;
}

function text(c: Ctx, value: string, x: number, y: number, { size, weight = 600, alpha = 1, align = 'center', max = WIDTH - 120, spacing = 0, colour }: TextOptions): number {
  c.save();
  c.letterSpacing = `${spacing}px`;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  let px = size;
  c.font = `${weight} ${px}px ${FONT}`;
  while (c.measureText(value).width > max && px > size * 0.62) {
    px -= 2;
    c.font = `${weight} ${px}px ${FONT}`;
  }
  let shown = value;
  while (c.measureText(shown).width > max && shown.length > 3) shown = `${shown.slice(0, -2).trimEnd()}…`;
  c.fillStyle = colour ?? white(1);
  c.globalAlpha *= alpha;
  c.fillText(shown, x, y);
  const width = c.measureText(shown).width;
  c.restore();
  return width;
}

function backdrop(c: Ctx, palette: Palette, t: number): void {
  const [a, b, d, e] = palette;
  const base = c.createLinearGradient(0, 0, WIDTH * 0.4, HEIGHT);
  base.addColorStop(0, rgb(a.map((v) => v * 0.42) as Rgb));
  base.addColorStop(1, rgb(b.map((v) => v * 0.2) as Rgb));
  c.fillStyle = base;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  const pool = (x: number, y: number, r: number, colour: Rgb, alpha: number) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgb(colour, alpha));
    g.addColorStop(1, rgb(colour, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, WIDTH, HEIGHT);
  };
  const drift = Math.min(t, 40) * 0.22;
  pool(180 + Math.sin(drift) * 90, 230 + Math.cos(drift * 0.8) * 70, 760, a, 0.75);
  pool(960 + Math.cos(drift * 0.7) * 90, 720 + Math.sin(drift) * 110, 700, d, 0.5);
  pool(320 + Math.sin(drift * 1.3) * 100, 1280 + Math.cos(drift) * 60, 780, e, 0.55);
  c.fillStyle = 'rgba(8,4,20,0.3)';
  c.fillRect(0, 0, WIDTH, HEIGHT);
}

function mark(c: Ctx): void {
  text(c, 'nocturne', WIDTH / 2 + 5, HEIGHT - 46, { size: 28, weight: 500, alpha: 0.55, spacing: 10 });
}

function placeholder(c: Ctx, x: number, y: number, w: number, h: number, palette: Palette): void {
  const g = c.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, rgb(palette[0]));
  g.addColorStop(0.6, rgb(palette[1]));
  g.addColorStop(1, rgb(palette[2]));
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
}

function picture(c: Ctx, image: HTMLImageElement | null, x: number, y: number, size: number, radius: number, shadow = 0): void {
  c.save();
  if (shadow) {
    c.shadowColor = 'rgba(4,2,14,0.55)';
    c.shadowBlur = shadow;
    c.shadowOffsetY = shadow * 0.4;
    c.fillStyle = '#120d24';
    c.beginPath();
    c.roundRect(x, y, size, size, radius);
    c.fill();
    c.shadowColor = 'transparent';
  }
  c.beginPath();
  c.roundRect(x, y, size, size, radius);
  c.clip();
  if (image) {
    const side = Math.min(image.width, image.height);
    c.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, x, y, size, size);
  } else {
    placeholder(c, x, y, size, size, DEFAULT_PALETTE);
    c.strokeStyle = white(0.35);
    c.lineWidth = size * 0.012;
    for (const r of [0.3, 0.16, 0.035]) {
      c.beginPath();
      c.arc(x + size / 2, y + size / 2, size * r, 0, TAU);
      c.stroke();
    }
  }
  c.restore();
}

function record(c: Ctx, image: HTMLImageElement | null, x: number, y: number, r: number, angle: number): void {
  c.save();
  c.translate(x, y);
  c.shadowColor = 'rgba(4,2,14,0.6)';
  c.shadowBlur = r * 0.22;
  c.shadowOffsetY = r * 0.08;
  c.fillStyle = '#0b0912';
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.fill();
  c.shadowColor = 'transparent';
  c.lineWidth = Math.max(1, r * 0.008);
  for (let i = 0.56; i < 0.96; i += 0.055) {
    c.strokeStyle = white(0.07);
    c.beginPath();
    c.arc(0, 0, r * i, 0, TAU);
    c.stroke();
  }
  const sheen = c.createConicGradient(-Math.PI * 0.75, 0, 0);
  for (const [at, alpha] of [[0, 0], [0.1, 0.17], [0.2, 0], [0.5, 0], [0.6, 0.13], [0.7, 0], [1, 0]]) sheen.addColorStop(at, white(alpha));
  c.fillStyle = sheen;
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.arc(0, 0, r * 0.52, 0, TAU, true);
  c.fill();
  c.rotate(angle);
  picture(c, image, -r * 0.5, -r * 0.5, r, r * 0.5);
  c.fillStyle = '#d9d6e6';
  c.beginPath();
  c.arc(0, 0, r * 0.045, 0, TAU);
  c.fill();
  c.restore();
}

function eyebrow(c: Ctx, value: string, y: number, t: number): void {
  c.save();
  c.globalAlpha = appear(t, 0.05, 0.5);
  text(c, value.toUpperCase(), WIDTH / 2 + 4, y, { size: 34, weight: 650, alpha: 0.72, spacing: 8 });
  c.restore();
}

type Painter = (c: Ctx, data: SlideData, assets: Assets, t: number, palette: Palette) => void;

const cover: Painter = (c, { recap, title, year }, assets, t) => {
  const arts = [...new Set(recap.albums.map((a) => a.artId))].slice(0, 7);
  const count = Math.max(1, arts.length);
  arts.forEach((artId, i) => {
    const turn = (i / count) * TAU - Math.PI / 2 + Math.min(t, 90) * 0.035;
    const size = (count <= 2 ? 200 : count <= 4 ? 168 : 138) * (i === 0 ? 1.18 : 1);
    const grow = spring(t, 0.15 + i * 0.09);
    record(c, assets.image(artId), 540 + Math.cos(turn) * 392, 640 + Math.sin(turn) * 448, size * grow, t * 0.9 + i);
  });
  const rise = appear(t, 0.35, 0.9);
  c.save();
  c.globalAlpha = rise;
  c.translate(0, (1 - rise) * 40);
  c.shadowColor = 'rgba(8,4,20,0.8)';
  c.shadowBlur = 50;
  if (year) {
    text(c, title, 540, 645, { size: 168, weight: 760, max: 760, spacing: -5 });
    text(c, year, 540, 725, { size: 66, weight: 300, alpha: 0.85 });
    text(c, 'in sound', 540, 815, { size: 52, weight: 500, alpha: 0.9, spacing: 12 });
  } else {
    text(c, title, 540, 710, { size: 300, weight: 200, spacing: -10, max: 700 });
    text(c, 'in sound', 546, 805, { size: 62, weight: 600, alpha: 0.92, spacing: 14 });
  }
  c.restore();
  if (recap.ongoing) text(c, 'so far', 540, 885, { size: 34, weight: 450, alpha: 0.6 * appear(t, 1) });
  mark(c);
};

const minutes: Painter = (c, { recap }, _assets, t, palette) => {
  eyebrow(c, 'Time with music', 110, t);
  const days = recap.days;
  const n = days.length;
  const max = Math.max(1, ...days);
  const cx = 540;
  const cy = 620;
  const inner = 300;
  const year = n > 60;
  c.save();
  c.lineCap = 'round';
  days.forEach((seconds, i) => {
    const shown = appear(t, 0.25 + (i / n) * 1.7, 0.5);
    if (!shown) return;
    const a = (i / n) * TAU - Math.PI / 2;
    const length = seconds ? (14 + Math.sqrt(seconds / max) * 150) * shown : (year ? 9 : 2) * shown;
    c.lineWidth = year ? 3.6 : 30;
    c.strokeStyle = seconds ? rgb(mix(palette[2], [255, 236, 214], Math.sqrt(seconds / max) * 0.75)) : white(0.2 * shown);
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    c.lineTo(cx + Math.cos(a) * (inner + Math.max(0.1, length)), cy + Math.sin(a) * (inner + Math.max(0.1, length)));
    c.stroke();
  });
  c.restore();
  const labels = year
    ? Array.from({ length: 12 }, (_, m) => ({ at: (m + 0.5) / 12, name: new Date(2026, m, 1).toLocaleDateString(undefined, { month: 'narrow' }) }))
    : [1, 8, 15, 22].map((d) => ({ at: (d - 1) / n, name: String(d) }));
  for (const l of labels) {
    const a = l.at * TAU - Math.PI / 2;
    text(c, l.name, cx + Math.cos(a) * (inner - 34), cy + Math.sin(a) * (inner - 34) + 9, { size: 26, weight: 600, alpha: 0.5 });
  }
  const total = Math.round(recap.seconds / 60);
  const counted = Math.round(total * appear(t, 0.3, 1.8));
  if (total < 1) {
    text(c, String(Math.round(recap.seconds * appear(t, 0.3, 1.4))), cx, cy + 40, { size: 190, weight: 250, spacing: -6 });
    text(c, 'seconds', cx, cy + 112, { size: 46, weight: 550, alpha: 0.8 });
  } else {
    text(c, counted.toLocaleString(), cx, cy + 42, { size: 184, weight: 250, spacing: -6, max: 500 });
    text(c, total === 1 ? 'minute' : 'minutes', cx, cy + 114, { size: 46, weight: 550, alpha: 0.8 });
  }
  const figures: [number, string][] = [
    [recap.plays, recap.plays === 1 ? 'play' : 'plays'],
    [recap.songs, recap.songs === 1 ? 'song' : 'songs'],
    [recap.artists.length, recap.artists.length === 1 ? 'artist' : 'artists'],
  ];
  figures.forEach(([value, label], i) => {
    const x = 240 + i * 300;
    const p = appear(t, 1.4 + i * 0.15);
    c.save();
    c.globalAlpha = p;
    c.translate(0, (1 - p) * 30);
    text(c, value.toLocaleString(), x, 1190, { size: 74, weight: 720, max: 260 });
    text(c, label, x, 1232, { size: 30, weight: 500, alpha: 0.65 });
    c.restore();
  });
  mark(c);
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;

const artist: Painter = (c, { recap }, assets, t) => {
  const top = recap.artists[0];
  if (!top) return;
  eyebrow(c, 'Your artist', 110, t);
  const cx = 540;
  const cy = 540;
  for (let i = 0; i < 4; i++) {
    const wave = (t * 0.22 + i / 4) % 1;
    c.strokeStyle = white((1 - wave) * 0.3 * appear(t, 0.4));
    c.lineWidth = 3;
    c.beginPath();
    c.arc(cx, cy, 310 + wave * 210, 0, TAU);
    c.stroke();
  }
  const size = 620 * spring(t, 0.1, 0.9);
  picture(c, assets.image(top.artId), cx - size / 2, cy - size / 2, Math.max(1, size), size / 2, 80);
  const p = appear(t, 0.45);
  c.save();
  c.globalAlpha = p;
  c.translate(0, (1 - p) * 40);
  text(c, top.name, 540, 1010, { size: 116, weight: 780, spacing: -3 });
  text(c, `${span(top.seconds)}  ·  ${plural(top.plays, 'play')}`, 540, 1080, { size: 42, weight: 500, alpha: 0.82 });
  const share = recap.seconds ? top.seconds / recap.seconds : 0;
  c.fillStyle = white(0.18);
  c.beginPath();
  c.roundRect(250, 1136, 580, 14, 7);
  c.fill();
  c.fillStyle = white(0.95);
  c.beginPath();
  c.roundRect(250, 1136, Math.max(14, 580 * share * appear(t, 0.8, 1.2)), 14, 7);
  c.fill();
  text(c, `${Math.max(1, Math.round(share * 100))}% of your listening`, 540, 1204, { size: 32, weight: 500, alpha: 0.7 });
  c.restore();
  mark(c);
};

const BUBBLES: [number, number, number][] = [[540, 505, 228], [858, 884, 166], [222, 892, 154], [906, 292, 104], [176, 292, 96]];

const artists: Painter = (c, { recap }, assets, t) => {
  eyebrow(c, 'On repeat', 110, t);
  const top = recap.artists.slice(0, 5);
  const most = top[0]?.seconds || 1;
  top.forEach((a, i) => {
    const [x, y, r] = BUBBLES[i];
    const radius = r * (0.78 + 0.22 * Math.sqrt(a.seconds / most)) * spring(t, 0.15 + i * 0.16);
    if (radius <= 0) return;
    const bob = Math.sin(t * 0.9 + i * 1.7) * 9;
    picture(c, assets.image(a.artId), x - radius, y + bob - radius, radius * 2, radius, 50);
    c.strokeStyle = white(i === 0 ? 0.9 : 0.4);
    c.lineWidth = i === 0 ? 7 : 3;
    c.beginPath();
    c.arc(x, y + bob, radius + 9, 0, TAU);
    c.stroke();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(x - radius * 0.72, y + bob - radius * 0.72, 30, 0, TAU);
    c.fill();
    text(c, String(i + 1), x - radius * 0.72, y + bob - radius * 0.72 + 13, { size: 36, weight: 800, colour: '#160f2e' });
    c.save();
    c.globalAlpha = appear(t, 0.5 + i * 0.16);
    const wide = i === 0 ? 360 : Math.max(216, radius * 1.9);
    text(c, a.name, x, y + bob + radius + 56, { size: i === 0 ? 52 : 36, weight: 720, max: wide });
    text(c, span(a.seconds), x, y + bob + radius + (i === 0 ? 100 : 92), { size: 28, weight: 500, alpha: 0.65, max: wide });
    c.restore();
  });
  mark(c);
};

const songs: Painter = (c, { recap }, assets, t) => {
  const top = recap.tracks.slice(0, 5);
  eyebrow(c, top.length === 1 ? 'Your song' : 'Your songs', 110, t);
  if (top.length === 1) {
    const [song] = top;
    record(c, assets.image(song.artId), 540, 570, 350 * spring(t, 0.1), t * 1.4);
    c.save();
    c.globalAlpha = appear(t, 0.45);
    text(c, song.name, 540, 1060, { size: 92, weight: 780, spacing: -2 });
    text(c, song.sub, 540, 1124, { size: 44, weight: 450, alpha: 0.8 });
    text(c, span(song.seconds), 540, 1192, { size: 32, weight: 550, alpha: 0.6 });
    c.restore();
    mark(c);
    return;
  }
  const most = top[0]?.seconds || 1;
  const gap = top.length > 3 ? 210 : 260;
  const start = 690 - ((top.length - 1) * gap) / 2;
  top.forEach((song, i) => {
    const p = appear(t, 0.15 + i * 0.17);
    const y = start + i * gap;
    c.save();
    c.globalAlpha = p;
    c.translate((1 - p) * 160, 0);
    c.save();
    c.font = `800 ${top.length > 3 ? 120 : 150}px ${FONT}`;
    c.textAlign = 'center';
    c.lineWidth = 3;
    c.strokeStyle = white(0.75);
    c.strokeText(String(i + 1), 112, y + 42);
    c.restore();
    const r = top.length > 3 ? 86 : 104;
    record(c, assets.image(song.artId), 282, y, r, t * (i === 0 ? 1.6 : 0.9));
    text(c, song.name, 398, y - 12, { size: 50, weight: 720, align: 'left', max: 620 });
    text(c, song.sub, 398, y + 34, { size: 32, weight: 450, align: 'left', alpha: 0.72, max: 440 });
    text(c, span(song.seconds), 1016, y + 34, { size: 28, weight: 550, align: 'right', alpha: 0.6, max: 180 });
    c.fillStyle = white(0.16);
    c.beginPath();
    c.roundRect(398, y + 58, 618, 9, 5);
    c.fill();
    c.fillStyle = white(0.92);
    c.beginPath();
    c.roundRect(398, y + 58, Math.max(9, 618 * (song.seconds / most) * appear(t, 0.5 + i * 0.17, 1)), 9, 5);
    c.fill();
    c.restore();
  });
  mark(c);
};

const albums: Painter = (c, { recap }, assets, t) => {
  const [first, ...rest] = recap.albums.slice(0, 5);
  if (!first) return;
  eyebrow(c, 'Your record', 110, t);
  const out = appear(t, 0.5, 1.2);
  record(c, assets.image(first.artId), 450 + out * 250, 470, 272, t * 1.1);
  const size = 580 * (0.92 + 0.08 * appear(t, 0.1));
  c.save();
  c.globalAlpha = appear(t, 0.05, 0.4);
  picture(c, assets.image(first.artId), 110, 470 - size / 2, size, 24, 90);
  c.restore();
  c.save();
  c.globalAlpha = appear(t, 0.6);
  text(c, first.name, 540, 850, { size: 62, weight: 760 });
  text(c, `${first.sub}  ·  ${span(first.seconds)}`, 540, 902, { size: 34, weight: 450, alpha: 0.72 });
  c.restore();
  const step = 250;
  const start = 540 - ((rest.length - 1) * step) / 2;
  rest.forEach((album, i) => {
    const p = appear(t, 0.9 + i * 0.12);
    const x = start + i * step;
    c.save();
    c.globalAlpha = p;
    c.translate(0, (1 - p) * 50);
    picture(c, assets.image(album.artId), x - 105, 970, 210, 18, 30);
    text(c, album.name, x, 1224, { size: 28, weight: 600, max: 220 });
    text(c, String(i + 2), x - 80, 1006, { size: 34, weight: 800 });
    c.restore();
  });
  mark(c);
};

export const PERSONAS = {
  night: { name: 'Night owl', line: 'Your music comes out after dark' },
  morning: { name: 'Early riser', line: 'You start the day with a song' },
  day: { name: 'Daylight listener', line: 'Your music keeps the day company' },
  evening: { name: 'Golden hour', line: 'Evenings are for listening' },
} as const;

const clock: Painter = (c, { recap }, _assets, t) => {
  eyebrow(c, 'Your hours', 110, t);
  const cx = 540;
  const cy = 590;
  const max = Math.max(1, ...recap.hours);
  recap.hours.forEach((seconds, hour) => {
    const a = (hour / 24) * TAU - Math.PI / 2 + 0.016;
    const b = ((hour + 1) / 24) * TAU - Math.PI / 2 - 0.016;
    const wedge = (from: number, to: number, fill: string) => {
      c.fillStyle = fill;
      c.beginPath();
      c.arc(cx, cy, to, a, b);
      c.arc(cx, cy, from, b, a, true);
      c.closePath();
      c.fill();
    };
    wedge(160, 400, white(0.07));
    const p = appear(t, 0.2 + hour * 0.045, 0.8);
    if (seconds && p) wedge(160, 160 + Math.max(16, Math.sqrt(seconds / max) * 240) * p, skyColour(hour + 0.5));
    else wedge(160, 168, skyColour(hour + 0.5));
  });
  for (const hour of [0, 6, 12, 18]) {
    const a = (hour / 24) * TAU - Math.PI / 2;
    text(c, String(hour).padStart(2, '0'), cx + Math.cos(a) * 436, cy + Math.sin(a) * 436 + 11, { size: 32, weight: 650, alpha: 0.6 });
  }
  c.save();
  c.translate(cx, cy);
  const s = spring(t, 0.5);
  c.scale(Math.max(0.01, s), Math.max(0.01, s));
  c.fillStyle = '#ffe6bd';
  c.strokeStyle = '#ffe6bd';
  if (recap.persona === 'night') {
    c.beginPath();
    c.arc(0, 0, 82, 0.35 * Math.PI, 1.65 * Math.PI);
    c.bezierCurveTo(-20, -40, -20, 40, Math.cos(0.35 * Math.PI) * 82, Math.sin(0.35 * Math.PI) * 82);
    c.fill();
  } else {
    c.beginPath();
    c.arc(0, 0, 50, 0, TAU);
    c.fill();
    c.lineWidth = 11;
    c.lineCap = 'round';
    c.rotate(t * 0.15);
    for (let i = 0; i < 8; i++) {
      c.rotate(TAU / 8);
      c.beginPath();
      c.moveTo(70, 0);
      c.lineTo(92, 0);
      c.stroke();
    }
  }
  c.restore();
  const persona = PERSONAS[recap.persona];
  const p = appear(t, 1);
  c.save();
  c.globalAlpha = p;
  c.translate(0, (1 - p) * 30);
  text(c, persona.name, 540, 1128, { size: 100, weight: 780, spacing: -2 });
  text(c, persona.line, 540, 1188, { size: 36, weight: 450, alpha: 0.75 });
  text(c, `Most around ${String(recap.peakHour).padStart(2, '0')}:00`, 540, 1242, { size: 30, weight: 500, alpha: 0.55 });
  c.restore();
  mark(c);
};

function flame(c: Ctx, x: number, y: number, h: number, t: number): void {
  const lick = Math.sin(t * 6) * h * 0.02;
  const shape = (scale: number, fill: string | CanvasGradient) => {
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.fillStyle = fill;
    c.beginPath();
    c.moveTo(lick, -h / 2);
    c.bezierCurveTo(h * 0.06, -h * 0.2, h * 0.38, -h * 0.08, h * 0.34, h * 0.2);
    c.bezierCurveTo(h * 0.31, h * 0.42, h * 0.16, h * 0.5, 0, h * 0.5);
    c.bezierCurveTo(-h * 0.2, h * 0.5, -h * 0.36, h * 0.38, -h * 0.34, h * 0.14);
    c.bezierCurveTo(-h * 0.33, -h * 0.04, -h * 0.2, -h * 0.1, -h * 0.17, -h * 0.22);
    c.bezierCurveTo(-h * 0.08, -h * 0.12, -h * 0.08, -h * 0.04, -h * 0.02, -h * 0.02);
    c.bezierCurveTo(h * 0.04, -h * 0.16, -h * 0.06, -h * 0.3, lick, -h / 2);
    c.fill();
    c.restore();
  };
  const g = c.createLinearGradient(0, -h / 2, 0, h / 2);
  g.addColorStop(0, '#ff5d6c');
  g.addColorStop(1, '#ffb340');
  shape(1, g);
  c.save();
  c.translate(0, h * 0.2);
  shape(0.52, '#ffe9a8');
  c.restore();
}

const streak: Painter = (c, { recap }, _assets, t, palette) => {
  eyebrow(c, 'Keeping it going', 110, t);
  const { streak: run, days, period, bestDay } = recap;
  const shown = Math.max(1, Math.round(run.length * appear(t, 0.2, 1.2)));
  c.save();
  c.font = `250 290px ${FONT}`;
  const width = c.measureText(String(shown)).width;
  c.restore();
  flame(c, 540 - width / 2 - 70, 330, 230 * spring(t, 0.3), t);
  text(c, String(shown), 540 + 80, 430, { size: 290, weight: 250, spacing: -10, max: 520 });
  text(c, run.length === 1 ? 'day with music' : 'days in a row', 540, 520, { size: 50, weight: 600, alpha: 0.85 });

  const max = Math.max(1, ...days);
  const lit = (seconds: number) => (seconds ? rgb(mix(palette[2], [255, 214, 150], Math.sqrt(seconds / max)), 0.55 + 0.45 * Math.sqrt(seconds / max)) : white(0.09));
  const inRun = (i: number) => i >= run.from && i < run.from + run.length;
  const cell = (x: number, y: number, size: number, i: number, delay: number) => {
    const p = appear(t, delay, 0.4);
    c.fillStyle = white(0.07);
    c.beginPath();
    c.roundRect(x, y, size, size, size * 0.26);
    c.fill();
    if (!p) return;
    c.globalAlpha = p;
    c.fillStyle = lit(days[i]);
    c.fill();
    if (inRun(i) && run.length > 1) {
      c.strokeStyle = white(0.95);
      c.lineWidth = Math.max(1.6, size * 0.05);
      c.stroke();
    }
    c.globalAlpha = 1;
  };
  const first = new Date(period.year, period.month ?? 0, 1);
  const lead = (first.getDay() + 6) % 7;
  if (period.month !== null) {
    const size = 100;
    const gap = 16;
    const tall = Math.ceil((days.length + lead) / 7) > 5 ? 74 : size * 0.86;
    const left = 540 - (7 * size + 6 * gap) / 2;
    for (let d = 0; d < 7; d++) {
      text(c, new Date(2026, 5, 1 + d).toLocaleDateString(undefined, { weekday: 'narrow' }), left + d * (size + gap) + size / 2, 610, { size: 28, weight: 650, alpha: 0.5 });
    }
    days.forEach((_, i) => {
      const at = i + lead;
      const x = left + (at % 7) * (size + gap) + (size - tall) / 2;
      const y = 632 + Math.floor(at / 7) * (tall + gap * 0.6);
      cell(x, y, tall, i, 0.6 + i * 0.035);
      text(c, String(i + 1), x + tall / 2, y + tall * 0.62, { size: 24, weight: 700, alpha: days[i] ? 0.9 : 0.4, colour: days[i] ? '#241233' : white(1) });
    });
  } else {
    const size = 30;
    const gap = 7;
    const weeks = Math.ceil((days.length + lead) / 7);
    const half = Math.ceil(weeks / 2);
    days.forEach((_, i) => {
      const at = i + lead;
      const week = Math.floor(at / 7);
      const row = week < half ? 0 : 1;
      const column = week - row * half;
      const left = 540 - (half * (size + gap) - gap) / 2;
      cell(left + column * (size + gap), 584 + row * (7 * (size + gap) + 30) + (at % 7) * (size + gap), size, i, 0.6 + week * 0.03);
    });
  }
  const best = new Date(period.year, period.month ?? 0, 1 + bestDay.index);
  c.save();
  c.globalAlpha = appear(t, 1.6);
  text(c, 'Biggest day', 540, 1190, { size: 30, weight: 500, alpha: 0.6 });
  text(c, `${best.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long' })}  ·  ${span(bestDay.seconds)}`, 540, 1242, { size: 42, weight: 700 });
  c.restore();
  mark(c);
};

const fresh: Painter = (c, { recap }, assets, t) => {
  const found = recap.discoveries;
  if (!found) return;
  eyebrow(c, 'New to you', 110, t);
  text(c, String(Math.round(found.count * appear(t, 0.2, 1.2))), 540, 390, { size: 260, weight: 250, spacing: -8 });
  text(c, found.count === 1 ? 'song you’d never played' : 'songs you’d never played', 540, 468, { size: 44, weight: 600, alpha: 0.85 });
  const top = found.top;
  const count = top.length;
  [...top.keys()].reverse().forEach((i) => {
    const spread = count > 1 ? i / (count - 1) - 0.5 : 0;
    const p = spring(t, 0.5 + i * 0.1);
    c.save();
    c.translate(540 + spread * 640 * p, 800 + Math.abs(spread) ** 2 * 170);
    c.rotate(spread * 0.55 * p);
    c.globalAlpha = clamp(p);
    picture(c, assets.image(top[i].artId), -150, -150, 300, 22, 40);
    c.restore();
  });
  top.slice(0, 3).forEach((song, i) => {
    c.save();
    c.globalAlpha = appear(t, 1.2 + i * 0.15);
    text(c, `${song.name}  —  ${song.sub}`, 540, 1096 + i * 62, { size: i === 0 ? 40 : 34, weight: i === 0 ? 720 : 500, alpha: i === 0 ? 1 : 0.7 });
    c.restore();
  });
  mark(c);
};

const summary: Painter = (c, { recap, title, year }, assets, t) => {
  const album = recap.albums[0];
  const p = appear(t, 0.05, 0.6);
  c.save();
  c.globalAlpha = p;
  text(c, year ? `${title} ${year}` : title, 540, 130, { size: year ? 80 : 108, weight: 800, spacing: -2 });
  text(c, recap.ongoing ? 'IN SOUND, SO FAR' : 'IN SOUND', 545, 178, { size: 28, weight: 650, alpha: 0.7, spacing: 9 });
  c.restore();
  const art = spring(t, 0.15);
  c.save();
  c.translate(540, 455);
  c.scale(Math.max(0.01, art), Math.max(0.01, art));
  picture(c, assets.image(album?.artId), -230, -230, 460, 34, 80);
  c.restore();

  const column = (heading: string, list: Ranked[], x: number, delay: number) => {
    c.save();
    c.globalAlpha = appear(t, delay);
    text(c, heading, x, 775, { size: 26, weight: 650, align: 'left', alpha: 0.62, spacing: 5 });
    list.slice(0, 3).forEach((item, i) => {
      text(c, String(i + 1), x, 836 + i * 66, { size: 40, weight: 800, align: 'left', alpha: 0.6 });
      text(c, item.name, x + 44, 836 + i * 66, { size: 40, weight: 650, align: 'left', max: 414 });
    });
    c.restore();
  };
  column(recap.artists.length === 1 ? 'ARTIST' : 'ARTISTS', recap.artists, 70, 0.4);
  column(recap.tracks.length === 1 ? 'SONG' : 'SONGS', recap.tracks, 562, 0.55);

  c.save();
  c.globalAlpha = appear(t, 0.8);
  c.fillStyle = white(0.22);
  c.fillRect(70, 1046, 940, 2);
  const total = Math.max(1, Math.round(recap.seconds / 60));
  text(c, total.toLocaleString(), 70, 1168, { size: 118, weight: 280, align: 'left', spacing: -4, max: 440 });
  text(c, total === 1 ? 'minute' : 'minutes', 74, 1216, { size: 32, weight: 550, align: 'left', alpha: 0.7 });
  text(c, PERSONAS[recap.persona].name, 1010, 1140, { size: 54, weight: 760, align: 'right', max: 460 });
  const extra = recap.streak.length > 1 ? `${recap.streak.length} days in a row` : plural(recap.songs, 'song');
  text(c, extra, 1010, 1198, { size: 32, weight: 500, align: 'right', alpha: 0.72 });
  c.restore();
  mark(c);
};

const quiet: Painter = (c, _data, _assets, t) => {
  record(c, null, 540, 560, 330 * spring(t, 0.1), t * 0.5);
  c.save();
  c.strokeStyle = '#d9d6e6';
  c.lineCap = 'round';
  c.lineWidth = 16;
  c.beginPath();
  c.moveTo(930, 230);
  c.quadraticCurveTo(948, 520, 880, 728);
  c.stroke();
  c.fillStyle = '#d9d6e6';
  c.beginPath();
  c.arc(930, 230, 44, 0, TAU);
  c.fill();
  c.translate(878, 732);
  c.rotate(0.45);
  c.beginPath();
  c.roundRect(-26, -8, 52, 84, 12);
  c.fill();
  c.restore();
  text(c, 'Nothing yet', 540, 1070, { size: 96, weight: 760 });
  text(c, 'Play something and your story starts here', 540, 1140, { size: 36, weight: 450, alpha: 0.75 });
  mark(c);
};

const PAINTERS: Record<SlideKind, Painter> = {
  cover, minutes, artist, artists, songs, albums, clock, streak, new: fresh, summary, quiet,
};

export function featured(kind: SlideKind, recap: Recap): string | null {
  const { artists: a, albums: b, tracks: s } = recap;
  if (kind === 'artist') return a[0]?.artId ?? null;
  if (kind === 'artists') return a[1]?.artId ?? a[0]?.artId ?? null;
  if (kind === 'songs') return s[0]?.artId ?? null;
  if (kind === 'albums' || kind === 'summary') return b[0]?.artId ?? null;
  if (kind === 'new') return recap.discoveries?.top[0]?.artId ?? null;
  if (kind === 'minutes') return b[1]?.artId ?? b[0]?.artId ?? null;
  if (kind === 'streak') return s[1]?.artId ?? null;
  if (kind === 'clock') return s[2]?.artId ?? b[0]?.artId ?? null;
  return b[0]?.artId ?? null;
}

export function drawSlide(c: Ctx, kind: SlideKind, data: SlideData, assets: Assets, t: number): void {
  const palette = assets.palette(featured(kind, data.recap)) ?? DEFAULT_PALETTE;
  c.save();
  backdrop(c, palette, t);
  PAINTERS[kind](c, data, assets, t, palette);
  c.restore();
}

export function describeSlide(kind: SlideKind, { recap, title, year }: SlideData): string {
  const when = year ? `${title} ${year}` : title;
  const list = (items: Ranked[]) => items.slice(0, 5).map((r, i) => `${i + 1}. ${r.name}${r.sub ? ` by ${r.sub}` : ''}`).join(', ');
  if (kind === 'cover') return `${when} in sound`;
  if (kind === 'minutes') return `${Math.round(recap.seconds / 60)} minutes of music: ${plural(recap.plays, 'play')}, ${plural(recap.songs, 'song')}, ${plural(recap.artists.length, 'artist')}`;
  if (kind === 'artist') return `Your artist: ${recap.artists[0]?.name}`;
  if (kind === 'artists') return `Your artists: ${list(recap.artists)}`;
  if (kind === 'songs') return `Your songs: ${list(recap.tracks)}`;
  if (kind === 'albums') return `Your records: ${list(recap.albums)}`;
  if (kind === 'clock') return `${PERSONAS[recap.persona].name}: most around ${recap.peakHour}:00`;
  if (kind === 'streak') return `Longest run: ${plural(recap.streak.length, 'day')}`;
  if (kind === 'new') return `${plural(recap.discoveries?.count ?? 0, 'song')} you had never played before`;
  if (kind === 'summary') return `${when} summed up: ${list(recap.tracks.slice(0, 3))}`;
  return 'Nothing played yet';
}
