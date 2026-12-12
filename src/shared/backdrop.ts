export type BackdropStyle = 'artwork' | 'acid' | 'aero' | 'vapor' | 'media';

export type FourColours = [string, string, string, string];

export interface BackdropMedia {
  id: string;
  kind: 'image' | 'video';
  name: string;
}

export interface BackdropTheme {
  id: string;
  name: string;
  style: BackdropStyle;
  colors: FourColours | null;
  speed: number;
  intensity: number;
  reaction: number;
  media: BackdropMedia | null;
  tint: number;
  dim: number;
  blur: number;
}

export interface BackdropSettings {
  current: string;
  custom: BackdropTheme[];
  still: boolean;
}

export const DEFAULT_BACKDROP: BackdropSettings = { current: 'artwork', custom: [], still: false };

const base = { colors: null, speed: 1, intensity: 0.65, reaction: 0.6, media: null, tint: 0, dim: 0.25, blur: 0 };

export const BUILT_IN: readonly BackdropTheme[] = [
  { ...base, id: 'artwork', name: 'Artwork colours', style: 'artwork' },
  { ...base, id: 'acid', name: 'Acid Glitch', style: 'acid' },
  { ...base, id: 'aero', name: 'Frutiger Aero', style: 'aero' },
  { ...base, id: 'vapor', name: 'Vaporwave', style: 'vapor' },
];

export const isBuiltIn = (id: string) => BUILT_IN.some((t) => t.id === id);

export const MEDIA_ID = /^[a-f0-9]{32}\.(jpg|png|gif|webp|bmp|avif|mp4|webm|mov|m4v)$/;

export const mediaUrl = (id: string) => `backdrop://file/${id}`;

const STYLES: BackdropStyle[] = ['artwork', 'acid', 'aero', 'vapor', 'media'];
const HEX = /^#[0-9a-f]{6}$/i;

const unit = (v: unknown, fallback: number, max = 1) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : fallback;

function cleanMedia(v: unknown): BackdropMedia | null {
  const m = v as Partial<BackdropMedia> | null | undefined;
  if (!m || typeof m.id !== 'string' || !MEDIA_ID.test(m.id)) return null;
  const video = /\.(mp4|webm|mov|m4v)$/.test(m.id);
  return { id: m.id, kind: video ? 'video' : 'image', name: typeof m.name === 'string' ? m.name.slice(0, 200) : 'File' };
}

export function cleanTheme(v: unknown): BackdropTheme | null {
  const t = v as Partial<BackdropTheme> | null | undefined;
  if (!t || typeof t.id !== 'string' || !t.id || isBuiltIn(t.id) || !STYLES.includes(t.style as BackdropStyle)) return null;
  const colors = Array.isArray(t.colors) && t.colors.length === 4 && t.colors.every((c) => typeof c === 'string' && HEX.test(c))
    ? ([...t.colors] as FourColours)
    : null;
  return {
    id: t.id,
    name: (typeof t.name === 'string' && t.name.trim().slice(0, 60)) || 'My theme',
    style: t.style as BackdropStyle,
    colors,
    speed: unit(t.speed, 1, 2),
    intensity: unit(t.intensity, 0.65),
    reaction: unit(t.reaction, 0.6),
    media: cleanMedia(t.media),
    tint: unit(t.tint, 0),
    dim: unit(t.dim, 0.25),
    blur: unit(t.blur, 0),
  };
}

export function cleanBackdrop(v: unknown): BackdropSettings {
  const s = v as Partial<BackdropSettings> | null | undefined;
  const seen = new Set<string>();
  const custom = (Array.isArray(s?.custom) ? s.custom : [])
    .map(cleanTheme)
    .filter((t): t is BackdropTheme => t !== null && !seen.has(t.id) && Boolean(seen.add(t.id)));
  const current = typeof s?.current === 'string' && (isBuiltIn(s.current) || seen.has(s.current)) ? s.current : 'artwork';
  return { current, custom, still: s?.still === true };
}

export const themeById = (settings: BackdropSettings, id: string): BackdropTheme =>
  settings.custom.find((t) => t.id === id) ?? BUILT_IN.find((t) => t.id === id) ?? BUILT_IN[0];

export type PickedMedia = BackdropMedia | { error: string } | null;

export interface BackdropApi {
  pick(): Promise<PickedMedia>;
  adopt(file: File): Promise<PickedMedia>;
  has(id: string): Promise<boolean>;
  shown(): Promise<boolean>;
  onShown(cb: (shown: boolean) => void): () => void;
}
