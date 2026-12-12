import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Feather, FolderPlus, Hand, Lasso, ListPlus, LocateFixed, Maximize, Minus, Moon, MousePointerClick, Orbit, Pause, Play,
  Plus, Save, Shuffle, Sun, X, Zap,
} from 'lucide-react';
import type { Track } from '../../shared/types';
import { Art, Empty, IconButton } from '../components/common';
import { FLAG, StarField, wobble } from '../components/soundmap/starfield';
import { artUrl, type Rgb } from '../lib/color';
import { formatDuration, plural } from '../lib/format';
import { TALL, WIDE, calmest, hash, indexed, inside, toneOf, toward, walk, type Layout, type Placed, type Places } from '../lib/soundmap';
import LayoutWorker from '../lib/soundmap.worker?worker';
import { featuresOf, setAnalysisPaused, useAnalysis, wantAnalysis } from '../state/analysis';
import { createPlaylist, useLibrary } from '../state/library';
import { trackMenu } from '../state/menus';
import { addToQueue, engine, playTracks, usePlayer } from '../state/player';
import { colourOf, placeholderColour, savedCamera, useSoundMap, wantColours } from '../state/soundmap';
import { go, openDialog, openMenu, toast, useUi } from '../state/ui';
import { isRemoteId } from '../lib/remote';
import '../styles/soundmap.css';

const TOP = 86;
const BOTTOM = 122;
const COVER_FROM = 10;
const HINT_KEY = 'nocturne.map.hinted';

interface Sky {
  map: Layout;
  x: Float32Array;
  y: Float32Array;
  seed: Float32Array;
  colour: Float32Array;
}

type Point = [number, number];

const discs = new Map<string, HTMLCanvasElement | null>();
let loading = 0;

function disc(artId: string): HTMLCanvasElement | null {
  const ready = discs.get(artId);
  if (ready !== undefined || loading >= 6) return ready ?? null;
  discs.set(artId, null);
  loading++;
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => {
    loading--;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const c = canvas.getContext('2d')!;
    c.beginPath();
    c.arc(64, 64, 64, 0, Math.PI * 2);
    c.clip();
    const side = Math.min(image.width, image.height);
    c.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128);
    discs.set(artId, canvas);
  };
  image.onerror = () => { loading--; };
  image.src = artUrl(artId, 160);
  return null;
}

const rgb = (c: Rgb | Float32Array, alpha = 1) => `rgba(${c[0] | 0}, ${c[1] | 0}, ${c[2] | 0}, ${alpha})`;

function readHinted(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return true;
  }
}

export function SoundMap() {
  const tracks = useLibrary((s) => s.tracks);
  const songs = useMemo(() => [...tracks.values()].filter((t) => !t.missing && !isRemoteId(t.id)), [tracks]);
  const revision = useAnalysis((s) => s.revision);
  const listening = useAnalysis((s) => s);
  const selection = useSoundMap((s) => s.selection);
  const tool = useSoundMap((s) => s.tool);
  const focus = useSoundMap((s) => s.focus);
  const hasPlayer = usePlayer((s) => s.index >= 0);

  const root = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const field = useRef<StarField | null>(null);
  const sky = useRef<Sky | null>(null);
  const size = useRef({ width: 0, height: 0 });
  const camera = useRef({ ...savedCamera });
  const goal = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const velocity = useRef<Point>([0, 0]);
  const touched = useRef(savedCamera.zoom > 0);
  const drag = useRef<{ from: Point; last: Point; at: number; moved: boolean } | null>(null);
  const lasso = useRef<Point[] | null>(null);
  const hovered = useRef(-1);
  const keyed = useRef(-1);
  const dirty = useRef({ spots: true, colours: true, flags: true });
  const songsRef = useRef(songs);
  songsRef.current = songs;

  const [map, setMap] = useState<Layout | null>(null);
  const live = songs.length > 0 && map !== null;
  const [card, setCard] = useState<{ index: number; x: number; y: number; flip: boolean } | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [hint, setHint] = useState(() => !readHinted());

  const fitted = useCallback(() => {
    const { width, height } = size.current;
    const current = sky.current?.map;
    const ring = current && current.known.some((k) => !k) && current.known.some((k) => k) ? 1.22 : 1.02;
    const zoom = Math.max(20, Math.min((width - 150) / (2 * WIDE * ring), (height - TOP - BOTTOM) / (2 * TALL * ring)));
    return { x: 0, y: (BOTTOM - TOP) / (2 * zoom), zoom };
  }, []);

  const layoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const built = useRef({ at: 0, songs: null as Track[] | null, heard: -1 });
  const arranger = useRef<Worker | null>(null);

  useEffect(() => {
    const build = () => {
      layoutTimer.current = null;
      const placed = songsRef.current.map((t) => ({ id: t.id, features: featuresOf(t.id) ?? null }));
      const heard = placed.reduce((n, p) => n + (p.features ? 1 : 0), 0);
      if (built.current.songs === songsRef.current && built.current.heard === heard) return;
      built.current = { at: performance.now(), songs: songsRef.current, heard };
      arrange(placed);
    };
    const arrange = (placed: Placed[]) => {
      arranger.current?.terminate();
      const worker = (arranger.current = new LayoutWorker());
      worker.onmessage = (event: MessageEvent<Places>) => {
        setMap(indexed(event.data));
        worker.terminate();
        if (arranger.current === worker) arranger.current = null;
      };
      worker.postMessage(placed);
    };
    if (!built.current.at || built.current.songs !== songs) {
      if (layoutTimer.current) clearTimeout(layoutTimer.current);
      build();
    } else if (!layoutTimer.current) {
      const pace = Math.max(1600, songs.length * 1.5);
      layoutTimer.current = setTimeout(build, Math.max(0, built.current.at + pace - performance.now()));
    }
  }, [songs, revision]);
  useEffect(() => () => {
    if (layoutTimer.current) clearTimeout(layoutTimer.current);
    layoutTimer.current = null;
    arranger.current?.terminate();
    built.current = { at: 0, songs: null, heard: -1 };
  }, []);

  useEffect(() => {
    if (!map) return;
    const before = sky.current;
    const n = map.ids.length;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const old = before?.map.index.get(map.ids[i]);
      seed[i] = hash(map.ids[i], 7);
      x[i] = old !== undefined ? before!.x[old] : map.x[i] * (before ? 1.2 : 0.55);
      y[i] = old !== undefined ? before!.y[old] : map.y[i] * (before ? 1.2 : 0.55);
    }
    sky.current = { map, x, y, seed, colour: new Float32Array(n * 3) };
    hovered.current = -1;
    keyed.current = -1;
    setCard(null);
    dirty.current = { spots: true, colours: true, flags: true };
    field.current?.set('seed', seed);
    if (before && !touched.current) goal.current = fitted();
  }, [map]);

  useEffect(() => {
    const artIds = [...new Set(songs.map((t) => t.artId).filter((id): id is string => Boolean(id)))];
    return wantColours(artIds, () => { dirty.current.colours = true; });
  }, [songs]);

  useEffect(() => { dirty.current.flags = true; }, [selection]);

  const limits = useCallback((): [number, number] => {
    const radius = sky.current?.map.radius ?? 0.05;
    const fit = fitted().zoom;
    return [fit * 0.6, Math.max(fit * 2, 64 / radius)];
  }, [fitted]);

  const toScreen = (wx: number, wy: number): Point => [
    (wx - camera.current.x) * camera.current.zoom + size.current.width / 2,
    (wy - camera.current.y) * camera.current.zoom + size.current.height / 2,
  ];
  const toWorld = (sx: number, sy: number): Point => [
    (sx - size.current.width / 2) / camera.current.zoom + camera.current.x,
    (sy - size.current.height / 2) / camera.current.zoom + camera.current.y,
  ];

  const zoomAt = useCallback((factor: number, sx: number, sy: number, smooth: boolean) => {
    const base = (smooth && goal.current) || camera.current;
    const [min, max] = limits();
    const zoom = Math.min(max, Math.max(min, base.zoom * factor));
    const { width, height } = size.current;
    const wx = (sx - width / 2) / base.zoom + base.x;
    const wy = (sy - height / 2) / base.zoom + base.y;
    const next = { zoom, x: wx - (sx - width / 2) / zoom, y: wy - (sy - height / 2) / zoom };
    velocity.current = [0, 0];
    touched.current = true;
    if (smooth) goal.current = next;
    else {
      goal.current = null;
      camera.current = next;
    }
    hideCard();
  }, [limits]);

  const flyTo = useCallback((index: number) => {
    const current = sky.current;
    if (!current) return;
    const zoom = Math.min(limits()[1], Math.max(camera.current.zoom, 30 / current.map.radius));
    goal.current = { x: current.map.x[index], y: current.map.y[index] + (BOTTOM - TOP) / (2 * zoom), zoom };
    velocity.current = [0, 0];
    touched.current = true;
  }, [limits]);

  const hideCard = () => {
    hovered.current = -1;
    setCard(null);
  };

  const showCard = (index: number) => {
    const current = sky.current;
    if (!current) return;
    const [sx, sy] = toScreen(current.x[index], current.y[index]);
    const reach = current.map.radius * camera.current.zoom;
    const flip = sx > size.current.width - 300;
    setCard({ index, flip, x: sx + (flip ? -1 : 1) * (Math.max(8, reach) + 14), y: Math.min(size.current.height - 150, Math.max(150, sy)) });
  };

  const hitAt = (sx: number, sy: number): number => {
    const current = sky.current;
    if (!current) return -1;
    const [wx, wy] = toWorld(sx, sy);
    const reach = Math.max(current.map.radius * 1.25, 11 / camera.current.zoom);
    return current.map.grid.nearest(wx, wy, reach);
  };

  const artistAt = (i: number) => tracks.get(sky.current!.map.ids[i])?.artist ?? '';
  const playingIndex = () => {
    const { queue, index } = usePlayer.getState();
    return sky.current?.map.index.get(queue[index]?.id) ?? -1;
  };

  const dismissHint = () => {
    if (!hint) return;
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
    }
  };

  const drift = (index: number) => {
    const current = sky.current;
    if (!current) return;
    const { map: m } = current;
    const id = m.ids[index];
    const pool: number[] = [];
    for (let i = 0; i < m.ids.length; i++) if (m.known[i] === m.known[index]) pool.push(i);
    const path = walk(m, index, pool, 40, artistAt);
    playTracks(path.map((i) => m.ids[i]), 0, { shuffle: false });
    const title = tracks.get(id)?.title;
    if (title) toast(path.length > 1 ? `Drifting from “${title}”` : `Playing “${title}”`);
    wantAnalysis(path.slice(0, 3).map((i) => m.ids[i]));
    dismissHint();
  };

  const selected = useMemo(() => {
    const list = map ? map.ids.filter((id) => selection.has(id)) : [];
    return list.map((id) => tracks.get(id)).filter((t): t is Track => Boolean(t));
  }, [selection, map, tracks]);

  const journey = (): string[] => {
    const current = sky.current;
    if (!current) return [];
    const { map: m } = current;
    const pool = selected.map((t) => m.index.get(t.id)!).filter((i) => i !== undefined);
    if (!pool.length) return [];
    return walk(m, calmest(m, pool), pool, pool.length, artistAt).map((i) => m.ids[i]);
  };

  const clearSelection = () => useSoundMap.setState({ selection: new Set() });

  const keep = () => {
    const ids = journey();
    openDialog({
      type: 'prompt', title: 'Save as playlist', label: 'Name', value: 'From the sky', confirm: 'Save',
      onSubmit: (name) => {
        const playlist = createPlaylist(name, ids);
        clearSelection();
        toast(`Saved “${playlist.name}” · ${plural(ids.length, 'song')}`, { action: { label: 'Open', run: () => go({ name: 'playlist', id: playlist.id }) } });
      },
    });
  };

  const menuAt = (event: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, index: number) => {
    const current = sky.current!;
    const id = current.map.ids[index];
    const several = selection.has(id) && selection.size > 1;
    const ids = several ? journey() : [id];
    hideCard();
    openMenu(event, [
      ...(several ? [] : [{ label: 'Drift from here', icon: <Orbit size={15} />, run: () => drift(index) }]),
      ...trackMenu(ids),
    ]);
  };

  const point = (event: { clientX: number; clientY: number }): Point => {
    const box = root.current!.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  const down = (event: ReactPointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    root.current!.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = point(event);
    goal.current = null;
    velocity.current = [0, 0];
    hideCard();
    if (event.button === 0 && (tool === 'lasso' || event.shiftKey)) lasso.current = [at];
    else drag.current = { from: at, last: at, at: performance.now(), moved: false };
  };

  const move = (event: ReactPointerEvent) => {
    const at = point(event);
    if (lasso.current) {
      const last = lasso.current[lasso.current.length - 1];
      if (Math.hypot(at[0] - last[0], at[1] - last[1]) > 3) lasso.current.push(at);
      return;
    }
    const d = drag.current;
    if (d) {
      if (!d.moved && Math.hypot(at[0] - d.from[0], at[1] - d.from[1]) < 5) return;
      d.moved = true;
      touched.current = true;
      const zoom = camera.current.zoom;
      const dx = (at[0] - d.last[0]) / zoom;
      const dy = (at[1] - d.last[1]) / zoom;
      camera.current.x -= dx;
      camera.current.y -= dy;
      const now = performance.now();
      velocity.current = [-dx / Math.max(8, now - d.at), -dy / Math.max(8, now - d.at)];
      d.last = at;
      d.at = now;
      return;
    }
    const hit = hitAt(at[0], at[1]);
    if (hit === hovered.current) return;
    hovered.current = hit;
    keyed.current = -1;
    if (hit < 0) setCard(null);
    else showCard(hit);
  };

  const up = (event: ReactPointerEvent) => {
    const at = point(event);
    const outline = lasso.current;
    lasso.current = null;
    const d = drag.current;
    drag.current = null;
    if (outline && outline.length > 4 && sky.current) {
      const { map: m } = sky.current;
      const found = inside(m, outline.map(([sx, sy]) => toWorld(sx, sy))).map((i) => m.ids[i]);
      const adding = event.ctrlKey || event.metaKey;
      useSoundMap.setState({ selection: new Set(adding ? [...selection, ...found] : found) });
      if (found.length) dismissHint();
      return;
    }
    if (d && performance.now() - d.at > 60) velocity.current = [0, 0];
    if (d?.moved || event.button !== 0) return;
    const hit = hitAt(at[0], at[1]);
    if (hit >= 0) drift(hit);
    else if (selection.size) clearSelection();
  };

  const keys = (event: KeyboardEvent) => {
    const current = sky.current;
    if (!current || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target !== root.current) return;
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, Point>)[event.key];
    const centre = () => toScreen(camera.current.x, camera.current.y + (TOP - BOTTOM) / (2 * camera.current.zoom));
    if (arrow) {
      handled();
      if (event.shiftKey) {
        const step = 90 / camera.current.zoom;
        goal.current = { ...camera.current, x: camera.current.x + arrow[0] * step, y: camera.current.y + arrow[1] * step };
        touched.current = true;
        hideCard();
        return;
      }
      const from = keyed.current >= 0 ? keyed.current : hovered.current >= 0 ? hovered.current : playingIndex();
      const next = from >= 0 ? toward(current.map, from, arrow[0], arrow[1]) : current.map.grid.nearest(camera.current.x, camera.current.y, 9);
      if (next < 0) return;
      keyed.current = next;
      hovered.current = next;
      const [sx, sy] = toScreen(current.map.x[next], current.map.y[next]);
      if (sx < 80 || sx > size.current.width - 80 || sy < TOP + 30 || sy > size.current.height - BOTTOM - 30) flyTo(next);
      setTimeout(() => keyed.current === next && showCard(next), goal.current ? 260 : 0);
    } else if (event.key === 'Enter') {
      handled();
      if (keyed.current >= 0) drift(keyed.current);
      else if (selected.length) playTracks(journey(), 0, { shuffle: false });
    } else if (event.key === '+' || event.key === '=') {
      handled();
      zoomAt(1.5, ...centre(), true);
    } else if (event.key === '-') {
      handled();
      zoomAt(1 / 1.5, ...centre(), true);
    } else if (event.key === '0') {
      handled();
      goal.current = fitted();
      touched.current = false;
    } else if (event.key.toLowerCase() === 'f' && playingIndex() >= 0) {
      handled();
      flyTo(playingIndex());
    } else if (event.key === 'Escape' && selection.size && !useUi.getState().dialog && !useUi.getState().menu) {
      handled();
      clearSelection();
    }
  };

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    size.current = { width: 0, height: 0 };
    const observer = new ResizeObserver(([entry]) => {
      const first = !size.current.width;
      size.current = { width: entry.contentRect.width, height: entry.contentRect.height };
      if (first && !camera.current.zoom) camera.current = fitted();
    });
    observer.observe(element);
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('.map-bar, .map-tools')) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const speed = event.ctrlKey ? 0.012 : 0.0016;
      const delta = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
      zoomAt(Math.exp(-delta * speed), event.clientX - box.left, event.clientY - box.top, false);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    element.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('wheel', wheel);
      if (camera.current.zoom) Object.assign(savedCamera, goal.current ?? camera.current);
    };
  }, [fitted, zoomAt, live]);

  useEffect(() => {
    if (!live) return;
    const canvas = glCanvas.current!;
    const top = overlay.current!;
    const stars = StarField.create(canvas);
    field.current = stars;
    if (!stars) setUnsupported(true);
    const context = top.getContext('2d')!;
    const spectrum = new Uint8Array(engine.analyser.frequencyBinCount);
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last = performance.now();
    let clock = 0;
    let bass = 0;
    let skip = false;
    let busy = true;
    if (sky.current) stars?.set('seed', sky.current.seed);
    dirty.current = { spots: true, colours: true, flags: true };

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const current = sky.current;
      const { width, height } = size.current;
      if (document.hidden || !current || !width) return;
      const still = !busy && !drag.current && !lasso.current && !goal.current && !dirty.current.flags
        && !velocity.current[0] && !velocity.current[1] && hovered.current < 0;
      skip = still && !skip;
      if (skip) return;
      const step = Math.min(64, now - last);
      last = now;
      if (!calm.matches) clock += step / 1000;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const light = document.documentElement.dataset.theme === 'light';
      const { map: m, x, y, seed, colour } = current;
      const n = m.ids.length;

      const cam = camera.current;
      if (!cam.zoom) Object.assign(cam, fitted());
      if (goal.current) {
        const k = calm.matches ? 1 : 1 - Math.exp(-step / 90);
        cam.x += (goal.current.x - cam.x) * k;
        cam.y += (goal.current.y - cam.y) * k;
        cam.zoom *= (goal.current.zoom / cam.zoom) ** k;
        if (Math.abs(goal.current.zoom / cam.zoom - 1) < 0.002 && Math.hypot(goal.current.x - cam.x, goal.current.y - cam.y) * cam.zoom < 0.5) {
          Object.assign(cam, goal.current);
          goal.current = null;
        }
      } else if (!drag.current && (velocity.current[0] || velocity.current[1])) {
        cam.x += velocity.current[0] * step;
        cam.y += velocity.current[1] * step;
        const fade = Math.exp(-step / 160);
        velocity.current = [velocity.current[0] * fade, velocity.current[1] * fade];
        if (Math.hypot(...velocity.current) * cam.zoom < 0.02) velocity.current = [0, 0];
      }

      let moving = false;
      const glide = calm.matches ? 1 : 1 - Math.exp(-step / 260);
      for (let i = 0; i < n; i++) {
        const dx = m.x[i] - x[i];
        const dy = m.y[i] - y[i];
        if (dx === 0 && dy === 0) continue;
        if (Math.abs(dx) < 4e-4 && Math.abs(dy) < 4e-4) {
          x[i] = m.x[i];
          y[i] = m.y[i];
        } else {
          x[i] += dx * glide;
          y[i] += dy * glide;
        }
        moving = true;
      }

      busy = moving;
      if (stars) {
        if (moving || dirty.current.spots) {
          const spots = new Float32Array(n * 2);
          for (let i = 0; i < n; i++) { spots[i * 2] = x[i]; spots[i * 2 + 1] = y[i]; }
          stars.set('spot', spots);
          dirty.current.spots = false;
        }
      }
      if (dirty.current.colours) {
        const all = useLibrary.getState().tracks;
        for (let i = 0; i < n; i++) {
          const track = all.get(m.ids[i]);
          const c = (track?.artId && colourOf(track.artId)) || placeholderColour(track?.album ?? '');
          colour[i * 3] = c[0];
          colour[i * 3 + 1] = c[1];
          colour[i * 3 + 2] = c[2];
        }
        stars?.set('tint', colour.map((v) => v / 255));
        dirty.current.colours = false;
      }
      const chosen = useSoundMap.getState().selection;
      if (dirty.current.flags) {
        const flags = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          flags[i] = chosen.size ? (chosen.has(m.ids[i]) ? FLAG.lit : FLAG.dim) : m.known[i] ? FLAG.normal : FLAG.unheard;
        }
        stars?.set('flag', flags);
        dirty.current.flags = false;
      }
      stars?.draw({ width, height, dpr, x: cam.x, y: cam.y, zoom: cam.zoom, radius: m.radius, time: clock, light });

      const W = Math.round(width * dpr);
      const H = Math.round(height * dpr);
      if (top.width !== W || top.height !== H) {
        top.width = W;
        top.height = H;
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      const ink = light ? '24, 19, 43' : '255, 255, 255';
      const screen = (i: number): Point => {
        const [ox, oy] = wobble(seed[i], clock, m.radius);
        return [(x[i] + ox - cam.x) * cam.zoom + width / 2, (y[i] + oy - cam.y) * cam.zoom + height / 2];
      };
      const reach = m.radius * cam.zoom;
      const colourAt = (i: number, alpha = 1) => rgb(colour.subarray(i * 3, i * 3 + 3), alpha);
      const all = useLibrary.getState().tracks;

      const { queue, index, playing } = usePlayer.getState();
      const points: (Point | null)[] = [];
      const first = Math.max(0, index - 5);
      for (let k = first; index >= 0 && k <= index + 10; k++) {
        const at = queue[k] && m.index.get(queue[k].id);
        points.push(at === undefined ? null : screen(at));
      }
      context.lineCap = 'round';
      for (let k = 1; k < points.length; k++) {
        const from = points[k - 1];
        const to = points[k];
        if (!from || !to) continue;
        const step = first + k - index;
        const ahead = step > 0;
        const bend = 0.12;
        context.beginPath();
        context.moveTo(...from);
        context.quadraticCurveTo(
          (from[0] + to[0]) / 2 - (to[1] - from[1]) * bend, (from[1] + to[1]) / 2 + (to[0] - from[0]) * bend, to[0], to[1],
        );
        context.setLineDash(ahead ? [1, 9] : []);
        context.lineDashOffset = -clock * 18;
        context.strokeStyle = `rgba(${ink}, ${ahead ? 0.72 * (1 - (step - 1) / 11) : 0.26 * (1 + (step - 1) / 6)})`;
        context.lineWidth = ahead ? 2.5 : 1.5;
        context.stroke();
      }
      context.setLineDash([]);

      const over = hovered.current;
      if (over >= 0 && over < n) {
        const home = all.get(m.ids[over]);
        const [hx, hy] = screen(over);
        if (home) {
          for (const other of n > 6000 ? [] : m.ids.keys()) {
            if (other === over) continue;
            const track = all.get(m.ids[other]);
            const same = track?.albumKey === home.albumKey;
            if (!same && track?.artist !== home.artist) continue;
            const [ox, oy] = screen(other);
            context.beginPath();
            context.moveTo(hx, hy);
            context.lineTo(ox, oy);
            context.strokeStyle = colourAt(over, same ? 0.55 : 0.22);
            context.lineWidth = same ? 1.4 : 1;
            context.stroke();
          }
        }
      }

      if (reach >= COVER_FROM) {
        const [x0, y0] = [cam.x - width / 2 / cam.zoom, cam.y - height / 2 / cam.zoom];
        const visible: number[] = [];
        for (let i = 0; i < n && visible.length < 500; i++) {
          if (x[i] > x0 - m.radius && x[i] < x0 + width / cam.zoom + m.radius && y[i] > y0 - m.radius && y[i] < y0 + height / cam.zoom + m.radius) visible.push(i);
        }
        const appear = Math.min(1, (reach - COVER_FROM) / 3);
        for (const i of visible) {
          const track = all.get(m.ids[i]);
          const [sx, sy] = screen(i);
          const r = (m.known[i] ? reach : reach * 0.6) * (i === over ? 1.14 : 1);
          context.globalAlpha = appear * (chosen.size && !chosen.has(m.ids[i]) ? 0.22 : m.known[i] ? 1 : 0.5);
          const art = track?.artId ? disc(track.artId) : null;
          if (art) context.drawImage(art, sx - r, sy - r, r * 2, r * 2);
          else {
            const shade = context.createRadialGradient(sx - r * 0.3, sy - r * 0.3, r * 0.1, sx, sy, r);
            shade.addColorStop(0, colourAt(i));
            shade.addColorStop(1, colourAt(i, light ? 0.88 : 0.45));
            context.fillStyle = shade;
            context.beginPath();
            context.arc(sx, sy, r, 0, Math.PI * 2);
            context.fill();
          }
          context.strokeStyle = colourAt(i, 0.9);
          context.lineWidth = Math.max(1, r * 0.06);
          context.beginPath();
          context.arc(sx, sy, r + context.lineWidth / 2, 0, Math.PI * 2);
          context.stroke();
          if (r > 34 && track) {
            context.fillStyle = `rgba(${ink}, 0.85)`;
            context.font = "550 12px 'Outfit Variable', 'Segoe UI', sans-serif";
            context.textAlign = 'center';
            const title = track.title.length > 24 ? `${track.title.slice(0, 23)}…` : track.title;
            context.fillText(title, sx, sy + r + 17);
          }
        }
        context.globalAlpha = 1;
      }

      const here = index >= 0 ? m.index.get(queue[index]?.id) : undefined;
      if (here !== undefined) {
        let level = 0;
        if (playing) {
          engine.analyser.getByteFrequencyData(spectrum);
          for (let k = 1; k < 10; k++) level += spectrum[k];
          level = (level / 9 / 255) ** 3;
        }
        bass += (level - bass) * (level > bass ? 0.5 : 0.1);
        const [sx, sy] = screen(here);
        const r = Math.max(5, reach) * (1 + bass * 0.35);
        context.strokeStyle = `rgba(${ink}, 0.95)`;
        context.lineWidth = 2;
        context.beginPath();
        context.arc(sx, sy, r + 4, 0, Math.PI * 2);
        context.stroke();
        if (playing && !calm.matches) {
          for (let k = 0; k < 3; k++) {
            const phase = (clock * 0.55 + k / 3) % 1;
            context.strokeStyle = colourAt(here, (1 - phase) * 0.75);
            context.lineWidth = 2;
            context.beginPath();
            context.arc(sx, sy, r + 6 + phase * (26 + bass * 30), 0, Math.PI * 2);
            context.stroke();
          }
        }
      }

      if (over >= 0 && over < n) {
        const [sx, sy] = screen(over);
        context.strokeStyle = `rgba(${ink}, 0.9)`;
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(sx, sy, Math.max(6, reach * 1.14) + 5, 0, Math.PI * 2);
        context.stroke();
      }

      const outline = lasso.current;
      if (outline && outline.length > 1) {
        context.beginPath();
        context.moveTo(...outline[0]);
        for (const p of outline) context.lineTo(...p);
        context.closePath();
        context.fillStyle = `rgba(${ink}, 0.07)`;
        context.fill();
        context.setLineDash([7, 6]);
        context.lineDashOffset = -clock * 30;
        context.strokeStyle = `rgba(${ink}, 0.85)`;
        context.lineWidth = 1.6;
        context.stroke();
        context.setLineDash([]);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      stars?.destroy();
      field.current = null;
    };
  }, [live, fitted]);

  useEffect(() => {
    if (!focus || !map) return;
    const timer = setTimeout(() => {
      const index = sky.current?.map.index.get(focus);
      useSoundMap.setState({ focus: null });
      if (index === undefined) return;
      flyTo(index);
      hovered.current = index;
      keyed.current = index;
      setTimeout(() => showCard(index), 500);
    }, 250);
    return () => clearTimeout(timer);
  }, [focus, map, flyTo]);

  useEffect(() => {
    if (!hint || !map) return;
    const timer = setTimeout(dismissHint, 12000);
    return () => clearTimeout(timer);
  }, [hint, live]);

  if (!songs.length) {
    return (
      <Empty icon={<Orbit size={40} strokeWidth={1.4} />} title="An empty sky">
        <button type="button" className="btn is-primary" onClick={() => void window.nocturne.pickFolders()}><FolderPlus size={16} /> Add music</button>
      </Empty>
    );
  }

  const centre = (): Point => [size.current.width / 2, (TOP + size.current.height - BOTTOM) / 2];
  const pending = listening.total - listening.done;
  const cardId = card && map?.ids[card.index];
  const cardTrack = cardId ? tracks.get(cardId) : undefined;

  return (
    <div
      ref={root}
      className={`sky ${tool === 'lasso' ? 'is-gathering' : ''} ${hasPlayer ? 'has-player' : ''}`}
      tabIndex={0}
      role="application"
      aria-label={`Sound map of ${plural(songs.length, 'song')}. Arrow keys move between songs, Enter plays, plus and minus zoom.`}
      onKeyDown={keys}
    >
      <canvas ref={glCanvas} className="sky-stars" aria-hidden />
      <canvas
        ref={overlay}
        className="sky-top"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => { drag.current = null; lasso.current = null; }}
        onPointerLeave={() => { if (!drag.current && !lasso.current && keyed.current < 0) hideCard(); }}
        onDoubleClick={(e) => {
          const [sx, sy] = point(e);
          if (hitAt(sx, sy) < 0) zoomAt(2, sx, sy, true);
        }}
        onContextMenu={(e) => {
          const [sx, sy] = point(e);
          const hit = hitAt(sx, sy);
          if (hit >= 0) menuAt(e, hit);
          else e.preventDefault();
        }}
      />
      {unsupported && <p className="sky-note">This computer’s graphics can’t draw the stars.</p>}

      <span className="sky-axis is-top" title="Higher: more driving" aria-hidden><Zap size={17} /></span>
      <span className="sky-axis is-bottom" title="Lower: calmer" aria-hidden><Feather size={17} /></span>
      <span className="sky-axis is-left" title="Left: darker in tone" aria-hidden><Moon size={17} /></span>
      <span className="sky-axis is-right" title="Right: brighter in tone" aria-hidden><Sun size={17} /></span>

      <div className="map-tools glass">
        <IconButton label="Move around" active={tool === 'move'} onClick={() => useSoundMap.setState({ tool: 'move' })}><Hand size={18} /></IconButton>
        <IconButton label="Gather: draw around songs (or hold Shift and drag)" active={tool === 'lasso'} onClick={() => useSoundMap.setState({ tool: 'lasso' })}><Lasso size={18} /></IconButton>
        <i />
        <IconButton label="Closer (+)" onClick={() => zoomAt(1.6, ...centre(), true)}><Plus size={18} /></IconButton>
        <IconButton label="Farther (−)" onClick={() => zoomAt(1 / 1.6, ...centre(), true)}><Minus size={18} /></IconButton>
        <IconButton label="Whole sky (0)" onClick={() => { goal.current = fitted(); touched.current = false; hideCard(); }}><Maximize size={16} /></IconButton>
        <IconButton label="Find what’s playing (F)" disabled={!hasPlayer} onClick={() => { const i = playingIndex(); if (i >= 0) flyTo(i); }}><LocateFixed size={18} /></IconButton>
      </div>

      {listening.loaded && pending > 0 && (
        <button
          type="button"
          className={`map-listening glass ${listening.paused ? 'is-paused' : ''}`}
          title={listening.paused ? `Listening paused at ${listening.done} of ${listening.total}. Click to carry on` : `Listening to your music on this computer: ${listening.done} of ${listening.total}. Click to pause`}
          aria-label={listening.paused ? 'Carry on listening to your music' : 'Pause listening to your music'}
          onClick={() => setAnalysisPaused(!listening.paused)}
        >
          <svg viewBox="0 0 36 36" aria-hidden>
            <circle cx="18" cy="18" r="15" />
            <circle cx="18" cy="18" r="15" pathLength="100" className="done" style={{ strokeDashoffset: 100 - (listening.done / Math.max(1, listening.total)) * 100 }} />
          </svg>
          {listening.paused ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />}
          <span>{listening.done.toLocaleString()} <em>/ {listening.total.toLocaleString()}</em></span>
        </button>
      )}

      {card && cardTrack && <StarCard track={cardTrack} x={card.x} y={card.y} flip={card.flip} />}
      <span className="sky-said" aria-live="polite">{cardTrack ? `${cardTrack.title}, ${cardTrack.artist}` : ''}</span>

      {selected.length > 0 && (
        <div className="map-bar glass" role="toolbar" aria-label={`${plural(selected.length, 'song')} gathered`}>
          <div className="map-fan" aria-hidden>
            {[...new Map(selected.map((t) => [t.artId ?? t.albumKey, t])).values()].slice(0, 5).map((t) => (
              <Art key={t.id} artId={t.artId} label={t.album} size={96} kind="track" />
            ))}
          </div>
          <div className="map-count" title={formatDuration(selected.reduce((a, t) => a + t.duration, 0))}>
            <strong>{selected.length.toLocaleString()}</strong>
            <em>{formatDuration(selected.reduce((a, t) => a + t.duration, 0))}</em>
          </div>
          <button type="button" className="orb map-play" title="Play, calmest first (Enter)" aria-label="Play gathered songs" onClick={() => playTracks(journey(), 0, { shuffle: false })}>
            <Play size={20} fill="currentColor" className="nudge" />
          </button>
          <IconButton label="Shuffle these" onClick={() => playTracks(selected.map((t) => t.id), 0, { shuffle: true })}><Shuffle size={18} /></IconButton>
          <IconButton label="Add to queue" onClick={() => { addToQueue(journey()); toast(`Added ${plural(selected.length, 'song')} to the queue`); }}><ListPlus size={19} /></IconButton>
          <IconButton label="Save as playlist" onClick={keep}><Save size={18} /></IconButton>
          <IconButton label="Let go (Esc)" onClick={clearSelection}><X size={18} /></IconButton>
        </div>
      )}

      {hint && !selected.length && (
        <div className="map-hint glass" role="note">
          <span><MousePointerClick size={17} /> play</span>
          <span><Lasso size={17} /> Shift-drag to gather</span>
          <span><Orbit size={17} /> scroll to zoom</span>
        </div>
      )}
    </div>
  );
}

function StarCard({ track, x, y, flip }: { track: Track; x: number; y: number; flip: boolean }) {
  const features = featuresOf(track.id);
  const sure = features && features.bpm > 0 && features.confidence >= 0.5;
  return (
    <div className={`star-card glass ${flip ? 'is-flipped' : ''}`} style={{ left: x, top: y }} role="tooltip">
      <Art key={track.albumKey} artId={track.artId} label={track.album} size={320} kind="track" />
      <strong>{track.title}</strong>
      <span>{track.artist}</span>
      {features ? (
        <div className="star-meters">
          {sure && (
            <div className="star-tempo" title={`${features.bpm.toFixed(1)} beats a minute`}>
              <i style={{ animationDuration: `${60 / features.bpm}s` }} />
              <b>{Math.round(features.bpm)}</b>
            </div>
          )}
          <div className="star-meter" title={`Energy ${Math.round(features.energy * 100)} of 100`}>
            <Zap size={13} />
            <span><i style={{ width: `${Math.round(features.energy * 100)}%` }} /></span>
          </div>
          <div className="star-meter is-tone" title="Tone, dark to bright">
            <Moon size={12} />
            <span><i style={{ left: `${Math.round(toneOf(features) * 100)}%` }} /></span>
            <Sun size={13} />
          </div>
        </div>
      ) : (
        <em className="star-unheard">Not listened to yet</em>
      )}
    </div>
  );
}
