import { create } from 'zustand';
import { paletteOf, rgbToHsl, hslToRgb, type Rgb } from '../lib/color';
import { hueOf } from '../lib/format';
import { readAll, write } from '../lib/analysisDb';
import { go, type Route } from './ui';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

interface MapState {
  tool: 'move' | 'lasso';
  selection: Set<string>;
  focus: string | null;
}

export const useSoundMap = create<MapState>(() => ({ tool: 'move', selection: new Set(), focus: null }));

export const savedCamera: Camera = { x: 0, y: 0, zoom: 0 };

export function showOnMap(id: string): void {
  useSoundMap.setState({ focus: id });
  go({ name: 'map' } as unknown as Route);
}

export const openSoundMap = (): void => go({ name: 'map' } as unknown as Route);

function vivid(colours: Rgb[]): Rgb {
  const [h, s, l] = colours
    .map(rgbToHsl)
    .reduce((best, c) => (c[1] * (1 - Math.abs(c[2] - 0.55)) > best[1] * (1 - Math.abs(best[2] - 0.55)) ? c : best));
  return hslToRgb([h, Math.min(0.95, Math.max(0.55, s * 1.15)), Math.min(0.72, Math.max(0.58, l))]);
}

export const placeholderColour = (label: string): Rgb => hslToRgb([hueOf(label), 0.62, 0.64]);

const colours = new Map<string, Rgb>();
let cacheRead: Promise<void> | null = null;
const queue: string[] = [];
let workers = 0;
const listeners = new Set<() => void>();

export const colourOf = (artId: string): Rgb | undefined => colours.get(artId);

async function drain(): Promise<void> {
  workers++;
  for (let artId = queue.shift(); artId; artId = queue.shift()) {
    const palette = await paletteOf(artId);
    if (!palette) continue;
    const colour = vivid(palette);
    colours.set(artId, colour);
    write('colours', { id: artId, rgb: colour } as { id: string });
    for (const listener of listeners) listener();
  }
  workers--;
}

export function wantColours(artIds: string[], changed: () => void): () => void {
  listeners.add(changed);
  cacheRead ??= readAll<{ id: string; rgb: Rgb }>('colours').then((all) => {
    for (const entry of all) colours.set(entry.id, entry.rgb);
  });
  void cacheRead.then(() => {
    const queued = new Set(queue);
    for (const artId of artIds) if (!colours.has(artId) && !queued.has(artId)) queue.push(artId);
    changed();
    while (workers < 3 && queue.length) void drain();
  });
  return () => { listeners.delete(changed); };
}
