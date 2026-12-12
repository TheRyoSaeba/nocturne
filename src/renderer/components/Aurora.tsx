import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { themeById, type BackdropTheme } from '../../shared/backdrop';
import { SceneGL, type Frame, type SceneStyle } from '../backdrop/gl';
import { advance, coloursOf, toUniform, type Motion } from '../backdrop/looks';
import { MediaLayer } from '../backdrop/MediaLayer';
import { glitcher, listener } from '../backdrop/music';
import '../styles/backdrop.css';
import { hexToRgb } from '../lib/color';
import { backdropApi, markBroken, useBackdrop, useStudio } from '../state/backdrops';
import { useLibrary } from '../state/library';
import { usePalette } from '../state/palette';
import { engine } from '../state/player';
import { toast, useUi } from '../state/ui';

const BUDGET = 1_500_000;

function useShown(): boolean {
  const [shown, setShown] = useState(!document.hidden);
  const [window_, setWindow] = useState(true);
  useEffect(() => {
    const change = () => setShown(!document.hidden);
    document.addEventListener('visibilitychange', change);
    const api = backdropApi();
    void api?.shown().then(setWindow, () => {});
    const stop = api?.onShown(setWindow);
    return () => {
      document.removeEventListener('visibilitychange', change);
      stop?.();
    };
  }, []);
  return shown && window_;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  return reduced;
}

export function Aurora({ light }: { light: boolean }) {
  const ready = useLibrary((s) => s.ready);
  const settings = useBackdrop();
  const draft = useStudio((s) => s.draft);
  const inStudio = useStudio((s) => s.open);
  const broken = useStudio((s) => s.broken);
  const artwork = usePalette((s) => s.palette);
  const immersed = useUi((s) => s.nowPlaying);
  const route = useUi((s) => s.route.name);
  const shown = useShown();
  const reduced = useReducedMotion();

  const chosen = draft ?? themeById(settings, settings.current);
  const media = chosen.style === 'media' ? chosen.media : null;
  const usable = media && !broken.includes(media.id) ? media : null;
  const theme: BackdropTheme = chosen.style === 'media' && !usable ? { ...chosen, style: 'artwork' } : chosen;
  const colors = coloursOf(theme, artwork);
  const still = reduced || settings.still;
  const veil = inStudio ? 0 : immersed ? 0.3 : route === 'home' ? 0.66 : 1;

  const lost = (id: string, why: string) => {
    if (useStudio.getState().broken.includes(id)) return;
    markBroken(id);
    toast(`“${chosen.name}” ${why}`, { kind: 'error' });
  };
  useEffect(() => {
    if (!media) return;
    let stale = false;
    void backdropApi()?.has(media.id).then((found) => { if (!stale && !found) lost(media.id, 'can’t find its file'); });
    return () => { stale = true; };
  }, [media?.id]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const [plain, setPlain] = useState(false);
  const live = useRef({ theme, colors, light, veil, still, shown, inStudio });
  live.current = { theme, colors, light, veil, still, shown, inStudio };

  useEffect(() => {
    const element = canvas.current!;
    const gl = SceneGL.create(element);
    if (!gl) {
      setPlain(true);
      return;
    }
    const hear = listener();
    const glitch = glitcher();
    const motion: Motion = { time: 14, scroll: 14 };
    const target = new Float32Array(12);
    const frame: Frame = {
      time: 14, scroll: 14, bass: 0, mid: 0, high: 0, pulse: 0, glitch: 0, seed: 5, bands: new Float32Array(16),
      intensity: 0.65, light: 0, veil: live.current.veil,
      colors: toUniform(live.current.colors, new Float32Array(12)),
    };
    const warmUp = gl.software ? 0 : window.setTimeout(() => (['acid', 'aero', 'vapor'] as const).forEach((s) => gl.prepare(s)), 2500);
    let request = 0;
    let last = 0;
    let due = 0;
    let drawn = '';
    let settled = '';
    let quality = 1;
    let since = 0;

    const tick = (now: number) => {
      request = requestAnimationFrame(tick);
      const l = live.current;
      if (!l.shown || l.theme.style === 'media') return;
      const style: SceneStyle = l.theme.style;
      const still = l.still || gl.software;
      const readiness = gl.prepare(style);
      if (readiness !== 'ready') {
        if (readiness === 'failed' || !drawn) setPlain(true);
        return;
      }
      const gap = 1000 / (engine.playing || l.inStudio ? 60 : 30);
      if (now < due - 1.5) return;
      due = Math.max(due + gap, now);
      const step = Math.min(0.1, (now - last) / 1000 || 0.016);

      toUniform(l.colors, target);
      let easing = Math.abs(l.veil - frame.veil) > 0.004;
      for (let i = 0; i < 12; i++) easing ||= Math.abs(target[i] - frame.colors[i]) > 0.004;
      const size = `${element.clientWidth}×${element.clientHeight}`;
      const key = `${style} ${l.theme.intensity} ${l.light} ${size}`;
      if (still && !easing && key === settled) return;
      settled = still ? key : '';
      last = now;

      if (drawn && drawn !== style && !still && ghost.current && gl.draw(drawn as SceneStyle, frame)) {
        ghost.current.width = element.width;
        ghost.current.height = element.height;
        ghost.current.getContext('2d')!.drawImage(element, 0, 0);
        ghost.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, easing: 'ease', fill: 'forwards' });
        since = now;
      }

      const music = hear(step, now / 1000, engine.playing && !still);
      const reach = still ? 0 : Math.min(1, l.theme.reaction * 1.4);
      frame.bass = music.bass * reach;
      frame.mid = music.mid * reach;
      frame.high = music.high * reach;
      frame.pulse = music.pulse * reach;
      for (let i = 0; i < 16; i++) frame.bands[i] = music.bands[i] * reach;
      if (!still) advance(motion, l.theme, step, engine.playing, music.bass);
      frame.time = motion.time;
      frame.scroll = motion.scroll;
      const jolt = glitch(now / 1000, music.beats, reach > 0.3);
      frame.glitch = still || l.theme.speed === 0 ? 0 : jolt.glitch * (1 - l.veil * 0.65);
      frame.seed = still ? 5 : jolt.seed;
      frame.intensity = l.theme.intensity;
      frame.light = l.light ? 1 : 0;
      const ease = still || !drawn ? 1 : 1 - Math.exp(-step / 0.3);
      frame.veil += (l.veil - frame.veil) * ease;
      const tint = still || !drawn ? 1 : 1 - Math.exp(-step / (l.inStudio ? 0.12 : 0.6));
      for (let i = 0; i < 12; i++) frame.colors[i] += (target[i] - frame.colors[i]) * tint;

      const w = element.clientWidth;
      const h = element.clientHeight;
      const scale = style === 'artwork' ? 0.22 : Math.min(1, Math.sqrt((gl.software ? BUDGET / 3 : BUDGET) / Math.max(1, w * h))) * quality;
      const width = Math.max(64, Math.round(w * scale));
      const height = Math.max(40, Math.round(h * scale));
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      if (!gl.draw(style, frame)) return;
      if (drawn !== style) {
        drawn = style;
        element.classList.add('has-picture');
        setPlain(false);
        since = now;
      }

      if (gl.cost > 7 && quality > 0.45 && now - since > 3000) {
        quality *= 0.8;
        since = now;
      }
    };
    request = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(request);
      clearTimeout(warmUp);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.dataset.backdrop = theme.style;
    return () => { delete document.documentElement.dataset.backdrop; };
  }, [theme.style, ready]);

  const vars = Object.fromEntries(colors.map((c, i) => [`--b${i}`, typeof c === 'string' ? `rgb(${hexToRgb(c)})` : `rgb(${c})`])) as CSSProperties;

  return (
    <div className={`aurora backdrop backdrop-${theme.style} ${plain ? 'is-plain' : ''}`} style={vars} aria-hidden>
      <canvas ref={canvas} className="backdrop-canvas" />
      <canvas ref={ghost} className="backdrop-ghost" />
      {theme.style === 'media' && usable && (
        <MediaLayer
          key={usable.id}
          theme={{ ...theme, media: usable }}
          light={light}
          veil={veil}
          still={still}
          visible={shown}
          onBroken={() => lost(usable.id, 'can’t play its file')}
        />
      )}
    </div>
  );
}
