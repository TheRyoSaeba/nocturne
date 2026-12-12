import { useEffect, useRef, useState } from 'react';
import { mediaUrl, type BackdropMedia, type BackdropTheme } from '../../shared/backdrop';
import { listener } from './music';
import { engine } from '../state/player';

interface Props {
  theme: BackdropTheme & { media: BackdropMedia };
  light: boolean;
  veil: number;
  still: boolean;
  visible: boolean;
  onBroken: () => void;
}

function extremes(source: CanvasImageSource): { high: number; low: number } | null {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 18;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  try {
    context.drawImage(source, 0, 0, 32, 18);
    const data = context.getImageData(0, 0, 32, 18).data;
    const values: number[] = [];
    for (let i = 0; i < data.length; i += 4) values.push((data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255);
    values.sort((a, b) => a - b);
    return { high: values[Math.floor(values.length * 0.95)], low: values[Math.floor(values.length * 0.05)] };
  } catch {
    return null;
  }
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function MediaLayer({ theme, light, veil, still, visible, onBroken }: Props) {
  const { media, colors } = theme;
  const video = useRef<HTMLVideoElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const frozen = useRef<HTMLCanvasElement>(null);
  const mover = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const [tones, setTones] = useState({ high: 0.6, low: 0.4 });
  const [ready, setReady] = useState(false);
  const freeze = still && media.kind === 'image' && /\.(gif|webp|avif)$/.test(media.id);
  const live = useRef({ theme, still });
  live.current = { theme, still };

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const speed = theme.speed;
    if (speed > 0) element.playbackRate = Math.min(2, Math.max(0.25, speed));
    if (still || !visible || speed === 0) element.pause();
    else void element.play().catch(() => {});
  }, [theme.speed, still, visible, ready]);

  useEffect(() => {
    if (media.kind !== 'video' || !ready || !visible) return;
    const timer = setInterval(() => {
      const found = video.current && extremes(video.current);
      if (found) setTones((now) => ({ high: mix(now.high, found.high, 0.35), low: mix(now.low, found.low, 0.35) }));
    }, 2000);
    return () => clearInterval(timer);
  }, [media.kind, ready, visible]);

  useEffect(() => {
    if (!visible) return;
    const hear = listener();
    let frame = 0;
    let last = 0;
    let clock = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < 32 || document.hidden) return;
      const step = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { theme: t, still: held } = live.current;
      const music = hear(step, now / 1000, engine.playing && !held);
      if (!held) clock += step * t.speed;
      const kick = held ? 0 : (music.bass * 0.7 + music.pulse * 0.3) * t.reaction;
      const drift = media.kind === 'image' ? 0.035 * (1 - Math.cos(clock * 0.09)) : 0;
      const room = 1.02 + drift + t.blur * 0.07;
      if (mover.current) {
        const x = media.kind === 'image' ? Math.sin(clock * 0.057) * drift * 34 : 0;
        const y = media.kind === 'image' ? Math.sin(clock * 0.043) * drift * 26 : 0;
        mover.current.style.transform = `translate(${x.toFixed(3)}%, ${y.toFixed(3)}%) scale(${(room + kick * 0.035).toFixed(4)})`;
      }
      if (glow.current) glow.current.style.opacity = (kick * 0.5 * (0.4 + t.intensity)).toFixed(3);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [media.id, media.kind, visible]);

  const ceiling = mix(0.82, 0.42, veil);
  const brightness = light ? 1 : Math.min(1, ceiling / Math.max(tones.high, 0.05)) * (1 - theme.dim * 0.8);
  const floor = mix(0.38, 0.7, veil);
  const veilWhite = light ? Math.min(0.92, Math.max(0, (floor - tones.low) / (1 - Math.min(tones.low, 0.99))) + theme.dim * 0.5) : 0;
  const filter = `brightness(${brightness.toFixed(3)}) saturate(${(0.55 + theme.intensity * 0.7).toFixed(2)})`
    + (theme.blur ? ` blur(${(theme.blur * 30).toFixed(1)}px)` : '');

  const loaded = (element: HTMLImageElement | HTMLVideoElement) => {
    const found = extremes(element);
    if (found) setTones(found);
    setReady(true);
  };
  useEffect(() => {
    if (!freeze || !ready || !frozen.current || !image.current) return;
    const canvas = frozen.current;
    canvas.width = image.current.naturalWidth;
    canvas.height = image.current.naturalHeight;
    canvas.getContext('2d')!.drawImage(image.current, 0, 0);
  }, [freeze, ready]);

  return (
    <div className={`backdrop-own ${ready ? 'is-ready' : ''}`}>
      <div ref={mover} className="backdrop-mover" style={{ filter }}>
        {media.kind === 'video' ? (
          <video
            ref={video}
            src={mediaUrl(media.id)}
            crossOrigin="anonymous"
            muted
            loop
            playsInline
            autoPlay={!still}
            preload="auto"
            disablePictureInPicture
            onLoadedData={(e) => loaded(e.currentTarget)}
            onError={onBroken}
          />
        ) : (
          <>
            <img ref={image} src={mediaUrl(media.id)} crossOrigin="anonymous" alt="" draggable={false} hidden={freeze} onLoad={(e) => loaded(e.currentTarget)} onError={onBroken} />
            {freeze && <canvas ref={frozen} />}
          </>
        )}
      </div>
      {colors && theme.tint > 0 && (
        <div className="backdrop-wash" style={{ background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]} 36%, ${colors[2]} 68%, ${colors[3]})`, opacity: theme.tint }} />
      )}
      <div ref={glow} className="backdrop-glow" />
      {veilWhite > 0 && <div className="backdrop-mist" style={{ opacity: veilWhite }} />}
    </div>
  );
}
