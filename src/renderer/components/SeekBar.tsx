import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { loadWaveform } from '../audio/waveform';
import { formatTime } from '../lib/format';
import { LiveBar, useLiveId } from './LiveBar';
import { useLibrary } from '../state/library';
import { engine, seek, seekBy, useCurrentTrack, usePlayer } from '../state/player';
import { MixZone } from './AutoMix';

const HEIGHT = 30;

function barsPath(peaks: number[], count: number, width: number): string {
  const step = width / count;
  const barWidth = Math.max(1.4, step - 1.4);
  let path = '';
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * peaks.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / count));
    let sum = 0;
    for (let j = from; j < to; j++) sum += peaks[j];
    const h = Math.max(2, (sum / (to - from) / 255) * HEIGHT);
    const x = i * step;
    path += `M${x.toFixed(2)} ${((HEIGHT - h) / 2).toFixed(2)}h${barWidth.toFixed(2)}v${h.toFixed(2)}h-${barWidth.toFixed(2)}z`;
  }
  return path;
}

export function SeekBar(props: { compact?: boolean }) {
  return useLiveId() ? <LiveBar compact={props.compact} /> : <TrackSeekBar {...props} />;
}

function TrackSeekBar({ compact = false }: { compact?: boolean }) {
  const track = useCurrentTrack();
  const duration = usePlayer((s) => s.duration);
  const position = usePlayer((s) => s.position);
  const playing = usePlayer((s) => s.playing);
  const showWaveform = useLibrary((s) => s.settings.showWaveform);
  const loopA = usePlayer((s) => s.loopA);
  const loopB = usePlayer((s) => s.loopB);
  const [peaks, setPeaks] = useState<{ id: string; data: number[] } | null>(null);
  const [width, setWidth] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const played = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);

  const trackId = track?.id;
  useEffect(() => {
    if (!track || !showWaveform || compact) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void loadWaveform(track, () => !cancelled).then((data) => {
        if (data && !cancelled) setPeaks({ id: track.id, data });
      });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [trackId, track?.mtime, showWaveform, compact]);

  useEffect(() => {
    const element = rail.current!;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const time = scrub ?? (engine.trackId ? engine.position : position);
      const ratio = duration ? Math.min(1, time / duration) : 0;
      if (played.current) played.current.style.clipPath = `inset(0 ${(1 - ratio) * 100}% 0 0)`;
      if (knob.current) knob.current.style.transform = `translateX(${ratio * width}px)`;
      if (clock.current) clock.current.textContent = formatTime(time);
      if (playing && scrub === null) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing, position, duration, width, scrub]);

  const timeAt = (clientX: number) => {
    const box = rail.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * duration;
  };

  const down = (event: PointerEvent) => {
    if (!duration || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setScrub(timeAt(event.clientX));
  };
  const move = (event: PointerEvent) => {
    if (!duration) return;
    const time = timeAt(event.clientX);
    setHover(time);
    if (scrub !== null) setScrub(time);
  };
  const up = () => {
    if (scrub === null) return;
    seek(scrub);
    setScrub(null);
  };
  const keys = (event: KeyboardEvent) => {
    const delta = event.key === 'ArrowRight' ? 5 : event.key === 'ArrowLeft' ? -5 : 0;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    seekBy(delta);
  };

  const wave = !compact && showWaveform && peaks && peaks.id === trackId && width > 0;
  const count = Math.max(20, Math.floor(width / 3.6));
  const path = wave ? barsPath(peaks.data, count, width) : '';
  const layer = wave
    ? <svg width={width} height={HEIGHT}><path d={path} /></svg>
    : <div className="rail-line" />;

  return (
    <div className={`seek ${compact ? 'is-compact' : ''} ${wave ? 'has-wave' : ''}`}>
      <span ref={clock} className="seek-time">0:00</span>
      <div
        ref={rail}
        className={`seek-rail ${scrub !== null ? 'is-scrubbing' : ''}`}
        role="slider"
        tabIndex={0}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(position)}
        aria-valuetext={`${formatTime(position)} of ${formatTime(duration)}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setScrub(null)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={keys}
      >
        <div className="seek-layer">{layer}</div>
        <div ref={played} className="seek-layer is-played">{layer}</div>
        {loopA !== null && duration > 0 && (
          <div className="seek-loop" style={{ left: `${(loopA / duration) * 100}%`, width: `${(((loopB ?? loopA) - loopA) / duration) * 100}%` }} />
        )}
        {!compact && <MixZone />}
        <div ref={knob} className="seek-knob" />
        {hover !== null && duration > 0 && (
          <div className="seek-tip" style={{ left: `${(hover / duration) * 100}%` }}>{formatTime(hover)}</div>
        )}
      </div>
      <span className="seek-time">{formatTime(duration)}</span>
    </div>
  );
}
