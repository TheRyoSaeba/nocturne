import { useEffect, useRef } from 'react';
import type { VisualizerStyle } from '../../shared/types';
import { engine, usePlayer } from '../state/player';

const BANDS = 72;

function bands(data: Uint8Array, sampleRate: number, count: number): number[] {
  const binWidth = sampleRate / 2 / data.length;
  const low = 35;
  const high = Math.min(16000, sampleRate / 2);
  return Array.from({ length: count }, (_, i) => {
    const from = Math.floor((low * (high / low) ** (i / count)) / binWidth);
    const to = Math.max(from + 1, Math.floor((low * (high / low) ** ((i + 1) / count)) / binWidth));
    let peak = 0;
    for (let b = from; b < to && b < data.length; b++) peak = Math.max(peak, data[b]);
    return Math.min(1, (peak / 255) * (0.82 + (i / count) * 0.45));
  });
}

export function Visualizer({ style }: { style: VisualizerStyle }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playing = usePlayer((s) => s.playing);

  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext('2d')!;
    const analyser = engine.analyser;
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    const wave = new Uint8Array(analyser.fftSize);
    const smooth = new Array<number>(BANDS).fill(0);
    let frame = 0;
    let settle = 0;

    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio);
        element.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      const accent = getComputedStyle(element).color;
      context.fillStyle = accent;
      context.strokeStyle = accent;

      if (style === 'wave') {
        analyser.getByteTimeDomainData(wave);
        context.lineWidth = 2;
        context.lineJoin = 'round';
        context.beginPath();
        for (let i = 0; i < wave.length; i += 4) {
          const x = (i / (wave.length - 4)) * width;
          const y = height / 2 + ((wave[i] - 128) / 128) * height * 0.9;
          if (i) context.lineTo(x, y);
          else context.moveTo(x, y);
        }
        context.stroke();
      } else {
        analyser.getByteFrequencyData(spectrum);
        const values = bands(spectrum, analyser.context.sampleRate, BANDS);
        values.forEach((v, i) => { smooth[i] = v > smooth[i] ? v : smooth[i] * 0.88 + v * 0.12; });
        if (style === 'bars') {
          const step = width / (BANDS * 2);
          for (let i = 0; i < BANDS * 2; i++) {
            const v = smooth[i < BANDS ? BANDS - 1 - i : i - BANDS];
            const h = Math.max(3, v ** 1.6 * height);
            context.globalAlpha = 0.45 + v * 0.55;
            context.beginPath();
            context.roundRect(i * step + step * 0.2, height - h, step * 0.6, h, step * 0.3);
            context.fill();
          }
        } else {
          const cx = width / 2;
          const cy = height / 2;
          const radius = Math.min(width, height) * 0.36;
          context.lineCap = 'round';
          context.lineWidth = 3;
          for (let i = 0; i < BANDS * 2; i++) {
            const v = smooth[i < BANDS ? i : BANDS * 2 - 1 - i];
            const angle = (i / (BANDS * 2)) * Math.PI * 2 - Math.PI / 2;
            const length = 3 + v ** 1.8 * Math.min(width, height) * 0.13;
            context.globalAlpha = 0.4 + v * 0.6;
            context.beginPath();
            context.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
            context.lineTo(cx + Math.cos(angle) * (radius + length), cy + Math.sin(angle) * (radius + length));
            context.stroke();
          }
        }
        context.globalAlpha = 1;
      }
      if (playing || settle++ < 45) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [style, playing]);

  return <canvas ref={canvas} className={`visualizer visualizer-${style}`} aria-hidden />;
}
