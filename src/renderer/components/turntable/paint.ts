import type { Palette, Rgb } from '../../lib/color';
import { armAngle, parkedSwing, stylusAt, TURN, type Deck } from './geometry';

const FONT = "'Outfit Variable', 'Segoe UI', sans-serif";

function layer(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return [canvas, canvas.getContext('2d')!];
}

const rgba = ([r, g, b]: Rgb, a: number) => `rgba(${r},${g},${b},${a})`;

function random(seed: number): () => number {
  let s = (seed % 2147483646) + 1;
  return () => ((s = (s * 48271) % 2147483647) - 1) / 2147483646;
}

function disc(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string | CanvasGradient): void {
  c.beginPath();
  c.arc(x, y, r, 0, TURN);
  c.fillStyle = fill;
  c.fill();
}

function ring(c: CanvasRenderingContext2D, x: number, y: number, r: number, width: number, stroke: string | CanvasGradient): void {
  c.beginPath();
  c.arc(x, y, Math.max(0, r), 0, TURN);
  c.lineWidth = width;
  c.strokeStyle = stroke;
  c.stroke();
}

function metal(c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): CanvasGradient {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, '#f4f2fb');
  g.addColorStop(0.3, '#9b97ad');
  g.addColorStop(0.55, '#dedbe8');
  g.addColorStop(0.8, '#6d6980');
  g.addColorStop(1, '#b9b5c8');
  return g;
}

export interface Plinth {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function paintPlinth(deck: Deck, dpr: number, light: boolean): Plinth {
  const { plinth, platter: P, centre, pivot } = deck;
  const margin = P * 0.5;
  const width = plinth.width + margin * 2;
  const height = plinth.height + margin * 2;
  const [canvas, c] = layer(width * dpr, height * dpr);
  c.scale(dpr, dpr);
  c.translate(margin - plinth.x, margin - plinth.y);
  const { x, y } = plinth;
  const w = plinth.width;
  const h = plinth.height;
  const radius = P * 0.16;
  const body = () => {
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
  };

  c.save();
  c.shadowColor = light ? 'rgba(60,40,120,0.3)' : 'rgba(0,0,0,0.6)';
  c.shadowBlur = P * 0.32 * dpr;
  c.shadowOffsetY = P * 0.13 * dpr;
  body();
  c.fillStyle = light ? '#e9e6f4' : '#14101f';
  c.fill();
  c.restore();

  const face = c.createLinearGradient(x, y, x + w * 0.4, y + h);
  face.addColorStop(0, light ? '#ffffff' : '#2b2542');
  face.addColorStop(0.45, light ? '#efedf8' : '#1a1629');
  face.addColorStop(1, light ? '#dedaee' : '#0f0c1a');
  body();
  c.fillStyle = face;
  c.fill();

  c.save();
  body();
  c.clip();
  const next = random(11);
  for (let i = 0; i < 260; i++) {
    c.fillStyle = `rgba(${light ? '90,80,130' : '255,255,255'},${0.008 + next() * 0.018})`;
    c.fillRect(x + next() * w - w * 0.2, y + next() * h, w * (0.1 + next() * 0.45), 1);
  }
  c.restore();

  const edge = c.createLinearGradient(x, y, x, y + h);
  edge.addColorStop(0, light ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.34)');
  edge.addColorStop(0.35, 'rgba(255,255,255,0.06)');
  edge.addColorStop(1, light ? 'rgba(80,60,130,0.2)' : 'rgba(255,255,255,0.1)');
  body();
  c.strokeStyle = edge;
  c.lineWidth = 1.4;
  c.stroke();

  const well = c.createRadialGradient(centre.x, centre.y, P * 0.95, centre.x, centre.y, P * 1.075);
  well.addColorStop(0, 'rgba(0,0,0,0.75)');
  well.addColorStop(1, light ? 'rgba(60,45,100,0.12)' : 'rgba(0,0,0,0.25)');
  disc(c, centre.x, centre.y, P * 1.065, well);
  ring(c, centre.x, centre.y, P * 1.066, 1.2, light ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.09)');

  disc(c, centre.x, centre.y, P, metal(c, centre.x - P, centre.y - P, centre.x + P, centre.y + P));
  ring(c, centre.x, centre.y, P * 0.9985, P * 0.004, 'rgba(0,0,0,0.5)');
  disc(c, centre.x, centre.y, P * 0.975, '#1b1826');

  c.save();
  c.shadowColor = 'rgba(0,0,0,0.45)';
  c.shadowBlur = P * 0.08 * dpr;
  c.shadowOffsetY = P * 0.03 * dpr;
  disc(c, pivot.x, pivot.y, P * 0.215, light ? '#d8d4e8' : '#221d33');
  c.restore();
  ring(c, pivot.x, pivot.y, P * 0.195, P * 0.02, metal(c, pivot.x - P * 0.2, pivot.y - P * 0.2, pivot.x + P * 0.2, pivot.y + P * 0.2));

  const angle = armAngle(deck, parkedSwing());
  const rest = { x: pivot.x + Math.cos(angle) * deck.arm * 0.62, y: pivot.y + Math.sin(angle) * deck.arm * 0.62 };
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.5)';
  c.shadowBlur = P * 0.06 * dpr;
  c.shadowOffsetY = P * 0.025 * dpr;
  disc(c, rest.x, rest.y, P * 0.062, metal(c, rest.x - P * 0.06, rest.y - P * 0.06, rest.x + P * 0.06, rest.y + P * 0.06));
  c.restore();
  disc(c, rest.x, rest.y, P * 0.042, light ? '#cfcbe0' : '#231e35');
  c.save();
  c.translate(rest.x, rest.y);
  c.rotate(angle);
  c.lineWidth = P * 0.018;
  c.lineCap = 'round';
  c.strokeStyle = '#b9b5c8';
  c.beginPath();
  c.moveTo(P * 0.045, -P * 0.038);
  c.lineTo(-P * 0.01, -P * 0.038);
  c.arc(-P * 0.01, 0, P * 0.038, -Math.PI / 2, Math.PI / 2, true);
  c.lineTo(P * 0.045, P * 0.038);
  c.stroke();
  c.restore();

  c.fillStyle = light ? 'rgba(40,30,70,0.4)' : 'rgba(255,255,255,0.3)';
  c.font = `600 ${P * 0.062}px ${FONT}`;
  c.letterSpacing = `${P * 0.022}px`;
  c.textAlign = 'left';
  c.fillText('nocturne', x + P * 0.11, y + P * 0.14);

  return { canvas, x: x - margin, y: y - margin, width, height };
}

export interface Pressing {
  face: HTMLCanvasElement;
  sheen: HTMLCanvasElement;
}

export function paintRecord(deck: Deck, dpr: number, peaks: number[] | null, seed: number): Pressing {
  const R = deck.record * dpr;
  const size = Math.ceil(R * 2);
  const [face, c] = layer(size, size);
  const next = random(seed || 1);
  const outer = deck.outer * dpr;
  const inner = deck.inner * dpr;

  const base = c.createRadialGradient(R, R, R * 0.3, R, R, R);
  base.addColorStop(0, '#0d0b12');
  base.addColorStop(0.75, '#08070c');
  base.addColorStop(1, '#17141f');
  disc(c, R, R, R, base);

  const count = Math.max(60, Math.floor((outer - inner) / Math.max(1.7, 1.1 * dpr)));
  const gap = (outer - inner) / count;
  const loudness = (f: number) => {
    if (!peaks?.length) return 0.4 + next() * 0.2;
    const at = Math.min(peaks.length - 1, Math.floor(f * peaks.length));
    return peaks[at] / 255;
  };
  const amps = Array.from({ length: count }, (_, i) => loudness((i + 0.5) / count));
  amps.forEach((amp, i) => {
    ring(c, R, R, outer - (i + 0.5) * gap, gap * 0.62, `rgba(168,158,205,${0.025 + amp ** 2 * 0.17 + next() * 0.035})`);
  });

  for (let i = 1; i <= 3; i++) ring(c, R, R, outer + ((R - outer) * i) / 4, dpr * 0.8, 'rgba(180,170,215,0.13)');
  ring(c, R, R, inner - dpr * 3, dpr, 'rgba(180,170,215,0.2)');
  ring(c, R, R, deck.label * dpr * 1.1, dpr, 'rgba(180,170,215,0.14)');
  ring(c, R, R, R - dpr, dpr * 1.6, 'rgba(225,218,255,0.28)');

  for (let i = 0; i < 90; i++) {
    const a = next() * TURN;
    const r = inner + next() * (R - inner - 2 * dpr);
    disc(c, R + Math.cos(a) * r, R + Math.sin(a) * r, (0.4 + next() * 0.8) * dpr, `rgba(235,230,255,${0.08 + next() * 0.25})`);
  }
  c.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    const r = inner + next() * (outer - inner);
    const a = next() * TURN;
    c.beginPath();
    c.arc(R, R, r, a, a + 0.08 + next() * 0.3);
    c.lineWidth = dpr * 0.7;
    c.strokeStyle = `rgba(235,230,255,${0.08 + next() * 0.1})`;
    c.stroke();
  }

  const [sheen, s] = layer(size, size);
  const cone = s.createConicGradient(-Math.PI * 0.78, R, R);
  const stops: [number, number][] = [
    [0, 0], [0.05, 0.06], [0.1, 0.5], [0.125, 0.3], [0.15, 0.55], [0.2, 0.07], [0.27, 0],
    [0.5, 0], [0.55, 0.05], [0.6, 0.38], [0.625, 0.22], [0.65, 0.4], [0.7, 0.05], [0.77, 0], [1, 0],
  ];
  for (const [at, alpha] of stops) cone.addColorStop(at, `rgba(206,196,255,${alpha})`);
  disc(s, R, R, R - 2 * dpr, cone);
  const [mask, m] = layer(size, size);
  disc(m, R, R, R, 'rgba(0,0,0,0.3)');
  disc(m, R, R, inner, 'rgba(0,0,0,0.35)');
  amps.forEach((amp, i) => ring(m, R, R, outer - (i + 0.5) * gap, gap * 0.62, `rgba(0,0,0,${0.18 + amp * 0.65 + next() * 0.12})`));
  s.globalCompositeOperation = 'destination-in';
  s.drawImage(mask, 0, 0);
  s.globalCompositeOperation = 'destination-out';
  disc(s, R, R, deck.label * dpr, '#000');
  return { face, sheen };
}

export function paintLabel(deck: Deck, dpr: number, image: HTMLImageElement | null, palette: Palette, title: string, artist: string): HTMLCanvasElement {
  const r = deck.label * dpr;
  const [canvas, c] = layer(r * 2, r * 2);
  c.save();
  c.beginPath();
  c.arc(r, r, r, 0, TURN);
  c.clip();
  if (image) {
    const side = Math.min(image.width, image.height);
    c.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, r * 2, r * 2);
  } else {
    const wash = c.createLinearGradient(0, 0, r * 2, r * 2);
    wash.addColorStop(0, rgba(palette[0], 1));
    wash.addColorStop(0.55, rgba(palette[1], 1));
    wash.addColorStop(1, rgba(palette[2], 1));
    c.fillStyle = wash;
    c.fillRect(0, 0, r * 2, r * 2);
    c.textAlign = 'center';
    c.fillStyle = 'rgba(255,255,255,0.92)';
    const fit = (text: string, y: number, size: number, weight: number) => {
      c.font = `${weight} ${size}px ${FONT}`;
      let shown = text;
      while (shown.length > 3 && c.measureText(shown).width > r * 1.5) shown = `${shown.slice(0, -2)}…`;
      c.fillText(shown, r, y);
    };
    fit(title, r * 0.55, r * 0.17, 700);
    c.fillStyle = 'rgba(255,255,255,0.7)';
    fit(artist, r * 1.55, r * 0.12, 500);
  }
  const shade = c.createRadialGradient(r, r, r * 0.7, r, r, r);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.28)');
  disc(c, r, r, r, shade);
  c.restore();
  ring(c, r, r, r - dpr, dpr * 1.5, 'rgba(255,255,255,0.25)');
  ring(c, r, r, r * 0.13, dpr, 'rgba(0,0,0,0.35)');
  return canvas;
}

export interface Frame {
  deck: Deck;
  dpr: number;
  plinth: Plinth;
  record: Pressing | null;
  label: HTMLCanvasElement | null;
  angle: number;
  slip: number;
  swing: number;
  lift: number;
  arrive: number;
  accent: string;
  light: boolean;
  bass: number;
  level: number;
  played: number;
  target: number | null;
}

function faded(c: CanvasRenderingContext2D, colour: string, alpha: number, draw: () => void): void {
  c.save();
  c.globalAlpha = alpha;
  c.fillStyle = colour;
  c.strokeStyle = colour;
  draw();
  c.restore();
}

export function drawFrame(c: CanvasRenderingContext2D, f: Frame): void {
  const { deck, dpr } = f;
  const { centre, platter: P, record: R } = deck;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.drawImage(f.plinth.canvas, f.plinth.x, f.plinth.y, f.plinth.width, f.plinth.height);

  const strength = (f.light ? 0.55 : 0.4) + f.bass * 0.6;
  for (const [width, alpha] of [[0.05, 0.16], [0.028, 0.34], [0.01, 0.9]]) {
    faded(c, f.accent, alpha * strength, () => {
      c.beginPath();
      c.arc(centre.x, centre.y, P * 1.038, 0, TURN);
      c.lineWidth = P * width;
      c.stroke();
    });
  }

  const dots = 96;
  c.fillStyle = 'rgba(20,16,34,0.62)';
  for (let i = 0; i < dots; i++) {
    const a = (i / dots) * TURN + f.slip;
    c.beginPath();
    c.arc(centre.x + Math.cos(a) * P * 0.9875, centre.y + Math.sin(a) * P * 0.9875, P * 0.0068, 0, TURN);
    c.fill();
  }

  if (f.record) {
    const offset = (1 - f.arrive) * -P * 0.9;
    c.save();
    c.globalAlpha = Math.min(1, f.arrive * 1.6);
    c.translate(centre.x + offset, centre.y);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.55)';
    c.shadowBlur = P * 0.05 * dpr;
    c.shadowOffsetY = (P * 0.012 + (1 - f.arrive) * P * 0.1) * dpr;
    disc(c, 0, 0, R * 0.996, '#08070c');
    c.restore();
    c.save();
    c.rotate(f.angle);
    c.drawImage(f.record.face, -R, -R, R * 2, R * 2);
    c.restore();
    c.globalCompositeOperation = 'screen';
    c.drawImage(f.record.sheen, -R, -R, R * 2, R * 2);
    c.globalCompositeOperation = 'source-over';

    if (f.played > 0.002) {
      const at = deck.outer - f.played * (deck.outer - deck.inner);
      faded(c, f.accent, 0.11, () => {
        c.beginPath();
        c.arc(0, 0, deck.outer, 0, TURN);
        c.arc(0, 0, at, 0, TURN, true);
        c.fill();
      });
      faded(c, f.accent, 0.5, () => {
        c.beginPath();
        c.arc(0, 0, at, 0, TURN);
        c.lineWidth = 1;
        c.stroke();
      });
    }
    if (f.target !== null) {
      const at = deck.outer - f.target * (deck.outer - deck.inner);
      faded(c, f.accent, 0.95, () => {
        c.beginPath();
        c.arc(0, 0, at, 0, TURN);
        c.lineWidth = 2;
        c.setLineDash([2, 7]);
        c.stroke();
      });
    }
    if (f.label) {
      c.rotate(f.angle);
      c.drawImage(f.label, -deck.label, -deck.label, deck.label * 2, deck.label * 2);
    }
    c.restore();
  }

  disc(c, centre.x, centre.y, P * 0.028, metal(c, centre.x - P * 0.03, centre.y - P * 0.03, centre.x + P * 0.03, centre.y + P * 0.03));
  disc(c, centre.x - P * 0.006, centre.y - P * 0.007, P * 0.009, 'rgba(255,255,255,0.85)');

  drawArm(c, f);
}

function drawArm(c: CanvasRenderingContext2D, f: Frame): void {
  const { deck } = f;
  const { pivot, platter: P, arm } = deck;
  const angle = armAngle(deck, f.swing);
  const lift = f.lift;

  const shape = (shadow: boolean) => {
    const tube = () => {
      c.beginPath();
      c.moveTo(-P * 0.05, 0);
      c.bezierCurveTo(arm * 0.32, 0, arm * 0.45, P * 0.075, arm * 0.66, P * 0.035);
      c.bezierCurveTo(arm * 0.74, P * 0.018, arm * 0.79, 0, arm - P * 0.17, 0);
    };
    c.lineCap = 'round';
    tube();
    c.lineWidth = P * (shadow ? 0.04 : 0.042);
    c.strokeStyle = shadow ? '#000' : 'rgba(20,16,30,0.85)';
    c.stroke();
    if (!shadow) {
      tube();
      c.lineWidth = P * 0.031;
      c.strokeStyle = metal(c, 0, -P * 0.03, 0, P * 0.06);
      c.stroke();
      tube();
      c.lineWidth = P * 0.007;
      c.strokeStyle = 'rgba(255,255,255,0.75)';
      c.stroke();
    }

    c.beginPath();
    c.roundRect(-P * 0.31, -P * 0.085, P * 0.17, P * 0.17, P * 0.035);
    c.fillStyle = shadow ? '#000' : metal(c, 0, -P * 0.085, 0, P * 0.085);
    c.fill();
    if (!shadow) {
      for (const at of [-0.27, -0.235, -0.2]) {
        c.fillStyle = 'rgba(20,16,30,0.3)';
        c.fillRect(P * at, -P * 0.082, P * 0.006, P * 0.164);
      }
    }
    c.beginPath();
    c.rect(-P * 0.15, -P * 0.022, P * 0.15, P * 0.044);
    c.fillStyle = shadow ? '#000' : '#8b879c';
    c.fill();

    c.save();
    c.translate(arm, 0);
    c.rotate(0.36);
    c.beginPath();
    c.moveTo(-P * 0.2, -P * 0.032);
    c.lineTo(-P * 0.11, -P * 0.055);
    c.lineTo(P * 0.012, -P * 0.042);
    c.quadraticCurveTo(P * 0.035, 0, P * 0.012, P * 0.042);
    c.lineTo(-P * 0.11, P * 0.055);
    c.lineTo(-P * 0.2, P * 0.032);
    c.closePath();
    if (shadow) c.fillStyle = '#000';
    else {
      const body = c.createLinearGradient(0, -P * 0.055, 0, P * 0.055);
      body.addColorStop(0, '#8d88a6');
      body.addColorStop(0.35, '#4b4664');
      body.addColorStop(1, '#2b2740');
      c.fillStyle = body;
    }
    c.fill();
    if (!shadow) {
      c.lineWidth = 1.2;
      c.strokeStyle = 'rgba(235,232,250,0.7)';
      c.stroke();
    }
    c.beginPath();
    c.moveTo(-P * 0.055, P * 0.05);
    c.quadraticCurveTo(-P * 0.035, P * 0.125, P * 0.02, P * 0.115);
    c.lineWidth = P * 0.013;
    c.strokeStyle = shadow ? '#000' : '#d8d5e4';
    c.stroke();
    if (!shadow) {
      c.fillStyle = f.accent;
      c.fillRect(-P * 0.075, -P * 0.038, P * 0.022, P * 0.076);
    }
    c.restore();
  };

  c.save();
  c.translate(pivot.x + P * (0.015 + lift * 0.055), pivot.y + P * (0.03 + lift * 0.11));
  c.rotate(angle);
  c.globalAlpha = 0.34 - lift * 0.12;
  shape(true);
  c.restore();

  c.save();
  c.translate(pivot.x, pivot.y - P * lift * 0.012);
  c.rotate(angle);
  shape(false);
  c.restore();

  if (lift < 0.2 && f.level > 0.02) {
    const at = stylusAt(deck, f.swing);
    const glow = c.createRadialGradient(at.x, at.y, 0, at.x, at.y, P * (0.05 + f.level * 0.09));
    glow.addColorStop(0, 'rgba(255,255,255,0.85)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    c.globalAlpha = Math.min(1, f.level * 1.4) * (1 - lift * 5);
    disc(c, at.x, at.y, P * 0.14, glow);
    c.globalAlpha = 1;
    faded(c, f.accent, Math.min(1, 0.35 + f.level), () => {
      c.beginPath();
      c.arc(at.x, at.y, P * 0.016, 0, TURN);
      c.fill();
    });
  }

  c.save();
  c.shadowColor = 'rgba(0,0,0,0.5)';
  c.shadowBlur = P * 0.04 * f.dpr;
  disc(c, pivot.x, pivot.y, P * 0.105, metal(c, pivot.x - P * 0.1, pivot.y - P * 0.1, pivot.x + P * 0.1, pivot.y + P * 0.1));
  c.restore();
  disc(c, pivot.x, pivot.y, P * 0.062, '#1d1929');
  disc(c, pivot.x, pivot.y, P * 0.024, metal(c, pivot.x - P * 0.02, pivot.y - P * 0.02, pivot.x + P * 0.02, pivot.y + P * 0.02));
}
