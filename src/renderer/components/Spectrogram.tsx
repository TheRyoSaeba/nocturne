import { useEffect, useRef } from 'react';
import '../styles/audio.css';
import { engine, usePlayer } from '../state/player';

const LOW = 30;
const HIGH = 20000;
const SPEED = 90;

type Rgb = [number, number, number];

function colourMap(accent: Rgb): Uint8ClampedArray {
  const map = new Uint8ClampedArray(256 * 4);
  const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const deep = mix([24, 10, 70], accent, 0.3);
  const warm = mix(accent, [255, 170, 120], 0.6);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    const colour = t < 0.4 ? mix(deep, accent, t / 0.4) : t < 0.75 ? mix(accent, warm, (t - 0.4) / 0.35) : mix(warm, [255, 255, 250], (t - 0.75) / 0.25);
    map.set([...colour, 255 * Math.min(1, Math.max(0, (t - 0.04) * 2.2))], i * 4);
  }
  return map;
}

function rgbOf(colour: string): Rgb {
  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  pixel.fillStyle = colour;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

export function Spectrogram({ className = '' }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = usePlayer((s) => s.playing);
  const live = useRef(playing);
  live.current = playing;

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext('2d')!;
    const { analyser, release } = engine.createAnalyser(4096, 0);
    analyser.minDecibels = -92;
    analyser.maxDecibels = -18;
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const perBin = analyser.context.sampleRate / analyser.fftSize;
    let map = colourMap([165, 141, 255]);
    let accent = '';
    let rows: { from: number; to: number }[] = [];
    let owed = 0;
    let last = performance.now();
    let checked = 0;
    let frame = 0;

    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      const elapsed = Math.min(0.1, (time - last) / 1000);
      last = time;
      const ratio = window.devicePixelRatio || 1;
      const width = Math.round(element.clientWidth * ratio);
      const height = Math.round(element.clientHeight * ratio);
      if (!width || !height) return;
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
        rows = Array.from({ length: height }, (_, y) => {
          const at = (row: number) => (LOW * (HIGH / LOW) ** (1 - row / height)) / perBin;
          return { from: at(y + 1), to: at(y) };
        });
      }
      if (time - checked > 500) {
        checked = time;
        const colour = getComputedStyle(element).color;
        if (colour !== accent) {
          accent = colour;
          map = colourMap(rgbOf(colour));
        }
      }
      if (!live.current) return;
      owed += elapsed * SPEED * ratio;
      const step = Math.min(width, Math.floor(owed));
      if (step < 1) return;
      owed -= step;

      analyser.getByteFrequencyData(bins);
      context.globalCompositeOperation = 'copy';
      context.drawImage(element, -step, 0);
      context.globalCompositeOperation = 'source-over';
      const column = context.createImageData(step, height);
      for (let y = 0; y < height; y++) {
        const { from, to } = rows[y];
        let value: number;
        if (to - from < 1) {
          const i = Math.floor(from);
          value = bins[i] + ((bins[i + 1] ?? 0) - bins[i]) * (from - i);
        } else {
          value = 0;
          for (let i = Math.floor(from); i < to && i < bins.length; i++) value = Math.max(value, bins[i]);
        }
        const at = Math.round(value) * 4;
        for (let x = 0; x < step; x++) column.data.set(map.subarray(at, at + 4), (y * step + x) * 4);
      }
      context.putImageData(column, width - step, 0);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, []);

  return (
    <div className={`spectrogram ${className}`}>
      <canvas ref={canvas} aria-label="Spectrogram" role="img" />
      {[100, 1000, 10000].map((f) => (
        <span key={f} style={{ bottom: `${(Math.log(f / LOW) / Math.log(HIGH / LOW)) * 100}%` }}>{f >= 1000 ? `${f / 1000}k` : f}</span>
      ))}
    </div>
  );
}

export function SpectrogramLook() {
  return (
    <div className="look-stage look-spectrogram">
      <Spectrogram />
    </div>
  );
}
