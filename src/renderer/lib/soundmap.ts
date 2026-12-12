import type { TrackFeatures } from '../../shared/analysis';

export const WIDE = 1.55;
export const TALL = 1;

export interface Placed {
  id: string;
  features: TrackFeatures | null;
}

export interface Places {
  ids: string[];
  x: Float32Array;
  y: Float32Array;
  known: Uint8Array;
  radius: number;
  gap: number;
}

export interface Layout extends Places {
  index: Map<string, number>;
  grid: Grid;
}

export function hash(id: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const toneOf = (features: TrackFeatures): number =>
  Math.min(1, Math.max(0, (Math.log2(Math.max(100, features.brightness)) - Math.log2(200)) / (Math.log2(4500) - Math.log2(200))));

function spread(values: number[], ids: string[]): number[] {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b] || (ids[a] < ids[b] ? -1 : 1));
  const out = new Array<number>(values.length);
  order.forEach((i, rank) => {
    const percentile = values.length > 1 ? rank / (values.length - 1) : 0.5;
    out[i] = 0.3 * values[i] + 0.7 * percentile;
  });
  const shift = out.length ? (0.5 - out.reduce((a, b) => a + b, 0) / out.length) * 0.75 : 0;
  return out.map((v) => Math.min(1, Math.max(0, v + shift)));
}

export class Grid {
  private readonly cells = new Map<number, number[]>();

  constructor(
    private readonly x: Float32Array,
    private readonly y: Float32Array,
    readonly size: number,
  ) {
    for (let i = 0; i < x.length; i++) {
      const key = this.key(Math.floor(x[i] / size), Math.floor(y[i] / size));
      const cell = this.cells.get(key);
      if (cell) cell.push(i);
      else this.cells.set(key, [i]);
    }
  }

  private key(cx: number, cy: number): number {
    return (cx + 4096) * 8192 + cy + 4096;
  }

  near(px: number, py: number, reach: number, visit: (i: number) => void): void {
    const s = this.size;
    for (let cx = Math.floor((px - reach) / s); cx <= Math.floor((px + reach) / s); cx++) {
      for (let cy = Math.floor((py - reach) / s); cy <= Math.floor((py + reach) / s); cy++) {
        for (const i of this.cells.get(this.key(cx, cy)) ?? []) visit(i);
      }
    }
  }

  nearest(px: number, py: number, reach: number): number {
    let best = -1;
    let distance = reach * reach;
    this.near(px, py, reach, (i) => {
      const d = (this.x[i] - px) ** 2 + (this.y[i] - py) ** 2;
      if (d <= distance) {
        distance = d;
        best = i;
      }
    });
    return best;
  }
}

function relax(x: Float32Array, y: Float32Array, gap: number, movable: number[]): void {
  const homeX = Float32Array.from(x);
  const homeY = Float32Array.from(y);
  const rounds = movable.length > 2500 ? 14 : 30;
  for (let round = 0; round < rounds; round++) {
    const grid = new Grid(x, y, gap);
    for (const i of movable) {
      grid.near(x[i], y[i], gap, (j) => {
        if (j <= i) return;
        let dx = x[j] - x[i];
        let dy = y[j] - y[i];
        const d = Math.hypot(dx, dy);
        if (d >= gap) return;
        if (d < 1e-6) { dx = 1e-3; dy = 7e-4; }
        const push = ((gap - d) / (d || 1e-3)) * 0.35;
        x[i] -= dx * push;
        y[i] -= dy * push;
        x[j] += dx * push;
        y[j] += dy * push;
      });
    }
    for (const i of movable) {
      x[i] += (homeX[i] - x[i]) * 0.03;
      y[i] += (homeY[i] - y[i]) * 0.03;
    }
  }
}

export const indexed = (places: Places): Layout => ({
  ...places,
  index: new Map(places.ids.map((id, i) => [id, i])),
  grid: new Grid(places.x, places.y, Math.max(places.gap, 0.02) * 1.5),
});

export function layout(songs: Placed[]): Places {
  const count = songs.length;
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const known = new Uint8Array(count);
  const ids = songs.map((s) => s.id);
  const gap = Math.min(0.3, Math.sqrt((4 * WIDE * TALL) / Math.max(1, count)) * 0.6);

  const heard = songs.map((_, i) => i).filter((i) => songs[i].features);
  const heardIds = heard.map((i) => ids[i]);
  const tone = spread(heard.map((i) => toneOf(songs[i].features!)), heardIds);
  const energy = spread(heard.map((i) => songs[i].features!.energy), heardIds);
  heard.forEach((i, n) => {
    const angle = hash(ids[i], 1) * Math.PI * 2;
    const out = Math.sqrt(hash(ids[i], 2)) * Math.max(gap, 0.05) * 0.9;
    known[i] = 1;
    x[i] = (tone[n] - 0.5) * 2 * WIDE * 0.92 + Math.cos(angle) * out;
    y[i] = (0.5 - energy[n]) * 2 * TALL * 0.9 + Math.sin(angle) * out;
  });
  relax(x, y, gap, heard);

  for (let i = 0; i < count; i++) {
    if (known[i]) continue;
    const angle = hash(ids[i], 3) * Math.PI * 2;
    const out = heard.length ? 1.08 + hash(ids[i], 4) * 0.16 : 0.15 + Math.sqrt(hash(ids[i], 4)) * 0.85;
    x[i] = Math.cos(angle) * out * WIDE;
    y[i] = Math.sin(angle) * out * TALL;
  }

  return { ids, x, y, known, radius: Math.min(0.095, gap * 0.38), gap };
}

export function inside(layout_: Layout, outline: [number, number][]): number[] {
  const found: number[] = [];
  if (outline.length < 3) return found;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [px, py] of outline) {
    minX = Math.min(minX, px);
    maxX = Math.max(maxX, px);
    minY = Math.min(minY, py);
    maxY = Math.max(maxY, py);
  }
  for (let i = 0; i < layout_.ids.length; i++) {
    const px = layout_.x[i];
    const py = layout_.y[i];
    if (px < minX || px > maxX || py < minY || py > maxY) continue;
    let within = false;
    for (let a = 0, b = outline.length - 1; a < outline.length; b = a++) {
      const [ax, ay] = outline[a];
      const [bx, by] = outline[b];
      if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) within = !within;
    }
    if (within) found.push(i);
  }
  return found;
}

export function walk(map: Layout, start: number, pool: number[], length: number, group: (i: number) => string): number[] {
  if (length > 600 && pool.length > 600) return sweep(map, start, pool).slice(0, length);
  const left = new Set(pool);
  left.delete(start);
  const path = [start];
  let at = start;
  while (left.size && path.length < length) {
    let best = -1;
    let score = Infinity;
    for (const i of left) {
      let d = (map.x[i] - map.x[at]) ** 2 + (map.y[i] - map.y[at]) ** 2;
      if (group(i) === group(at)) d = d * 2.5 + 0.004;
      if (d < score) {
        score = d;
        best = i;
      }
    }
    left.delete(best);
    path.push(best);
    at = best;
  }
  return path;
}

function sweep(map: Layout, start: number, pool: number[]): number[] {
  const columns = Math.max(1, Math.round(Math.sqrt(pool.length) / 3));
  let left = Infinity;
  let right = -Infinity;
  for (const i of pool) {
    left = Math.min(left, map.x[i]);
    right = Math.max(right, map.x[i]);
  }
  const width = (right - left) / columns || 1;
  const column = (i: number) => Math.min(columns - 1, Math.floor((map.x[i] - left) / width));
  const order = [...pool].sort((a, b) => {
    const c = column(a) - column(b);
    return c || (column(a) % 2 ? map.y[a] - map.y[b] : map.y[b] - map.y[a]);
  });
  const from = order.indexOf(start);
  return from > 0 ? [...order.slice(from), ...order.slice(0, from)] : order;
}

export function calmest(map: Layout, pool: number[]): number {
  let best = pool[0];
  let score = -Infinity;
  for (const i of pool) {
    const value = map.y[i] / TALL - map.x[i] / WIDE;
    if (value > score) {
      score = value;
      best = i;
    }
  }
  return best;
}

export function toward(map: Layout, from: number, dx: number, dy: number): number {
  let best = from;
  let score = Infinity;
  for (let i = 0; i < map.ids.length; i++) {
    if (i === from) continue;
    const vx = map.x[i] - map.x[from];
    const vy = map.y[i] - map.y[from];
    const along = vx * dx + vy * dy;
    if (along <= 0) continue;
    const across = Math.abs(vx * dy - vy * dx);
    if (across > along * 1.8) continue;
    const value = along + across * 2;
    if (value < score) {
      score = value;
      best = i;
    }
  }
  return best;
}
