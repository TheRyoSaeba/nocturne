import { useEffect, useRef, type CSSProperties } from 'react';
import { Film, ImageOff } from 'lucide-react';
import { mediaUrl, type BackdropTheme } from '../../shared/backdrop';
import { SceneGL } from '../backdrop/gl';
import { advance, coloursOf, toUniform, type Motion } from '../backdrop/looks';
import { hexToRgb, type Palette } from '../lib/color';
import { backdropApi } from '../state/backdrops';
import { usePalette } from '../state/palette';

interface Item {
  canvas: HTMLCanvasElement;
  theme: BackdropTheme;
  artwork: Palette;
  light: boolean;
  animate: boolean;
  motion: Motion;
  dirty: boolean;
  seen: boolean;
}

const items = new Set<Item>();
const watcher = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    for (const item of items) if (item.canvas === entry.target) item.seen = entry.isIntersecting;
  }
});
let gl: SceneGL | null | undefined;
let request = 0;
let last = 0;
const bands = new Float32Array(16);
const colors = new Float32Array(12);
const WIDTH = 640;
const HEIGHT = 400;

let windowShown = true;
backdropApi()?.onShown((shown) => { windowShown = shown; });

function paint(item: Item): void {
  const { theme, canvas } = item;
  if (theme.style === 'media') return;
  if (gl === undefined) {
    const surface = document.createElement('canvas');
    surface.width = WIDTH;
    surface.height = HEIGHT;
    gl = SceneGL.create(surface);
  }
  if (!gl) return;
  const ok = gl.draw(theme.style, {
    time: item.motion.time, scroll: item.motion.scroll, bass: 0, mid: 0, high: 0, pulse: 0, glitch: 0, seed: 5, bands,
    intensity: theme.intensity, light: item.light ? 1 : 0, veil: 0, colors: toUniform(coloursOf(theme, item.artwork), colors),
  });
  if (!ok) return;
  const context = canvas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(gl.canvas, 0, 0, canvas.width, canvas.height);
  canvas.classList.add('is-painted');
  item.dirty = false;
}

function tick(now: number): void {
  request = items.size ? requestAnimationFrame(tick) : 0;
  if (now - last < 50 || document.hidden || !windowShown) return;
  const step = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const item of items) {
    if (!item.seen) continue;
    if (item.animate && !gl?.software && item.theme.speed > 0) advance(item.motion, item.theme, step, false, 0);
    else if (!item.dirty) continue;
    paint(item);
  }
}

function FirstFrame({ id }: { id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const target = canvas.current;
      if (!target) return;
      target.width = image.naturalWidth;
      target.height = image.naturalHeight;
      target.getContext('2d')!.drawImage(image, 0, 0);
      target.classList.add('is-painted');
    };
    image.src = mediaUrl(id);
  }, [id]);
  return <canvas ref={canvas} />;
}

interface Props {
  theme: BackdropTheme;
  light: boolean;
  animate?: boolean;
  missing?: boolean;
}

export function ThemePreview({ theme, light, animate = false, missing = false }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const item = useRef<Item | null>(null);
  const artwork = usePalette((s) => s.palette);
  const scene = theme.style !== 'media';

  useEffect(() => {
    if (!scene) return;
    const entry: Item = { canvas: canvas.current!, theme, artwork, light, animate, motion: { time: 14, scroll: 14 }, dirty: true, seen: false };
    item.current = entry;
    items.add(entry);
    watcher.observe(entry.canvas);
    request ||= requestAnimationFrame(tick);
    return () => {
      watcher.unobserve(entry.canvas);
      items.delete(entry);
      item.current = null;
    };
  }, [scene]);

  useEffect(() => {
    if (item.current) Object.assign(item.current, { theme, artwork, light, animate, dirty: true });
  }, [theme, artwork, light, animate]);

  const swatches = coloursOf(theme, artwork).map((c) => `rgb(${typeof c === 'string' ? hexToRgb(c) : c})`);
  const style = Object.fromEntries(swatches.map((c, i) => [`--b${i}`, c])) as CSSProperties;
  const { media } = theme;

  return (
    <span className={`bd-preview backdrop-${theme.style}`} style={style} aria-hidden>
      {scene && <canvas ref={canvas} width={320} height={200} />}
      {!scene && media && !missing && (media.kind === 'video' ? (
        <video src={mediaUrl(media.id)} crossOrigin="anonymous" muted loop playsInline preload="auto" ref={(v) => { if (v) { if (animate) void v.play().catch(() => {}); else v.pause(); } }} />
      ) : !animate && /\.(gif|webp|avif)$/.test(media.id) ? (
        <FirstFrame id={media.id} />
      ) : (
        <img src={mediaUrl(media.id)} crossOrigin="anonymous" alt="" draggable={false} />
      ))}
      {!scene && theme.colors && theme.tint > 0 && !missing && (
        <i className="backdrop-wash" style={{ background: `linear-gradient(135deg, ${theme.colors.join(', ')})`, opacity: theme.tint }} />
      )}
      {!scene && missing && <ImageOff size={22} />}
      {!scene && media?.kind === 'video' && !missing && <Film className="bd-film" size={13} />}
    </span>
  );
}
