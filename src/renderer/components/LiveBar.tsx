import { useEffect, useRef } from 'react';
import { remoteKey } from '../../shared/discover';
import { formatTime } from '../lib/format';
import { isLiveId, isRemoteId } from '../lib/remote';
import { knownItem, useDiscover } from '../state/discover';
import { engine, usePlayer } from '../state/player';
import '../styles/discover.css';

export const useLiveId = (): string | null => {
  const id = usePlayer((s) => s.queue[s.index]?.id);
  return isLiveId(id) ? id! : null;
};

function Air({ playing }: { playing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current!;
    const context = node.getContext('2d')!;
    const data = new Uint8Array(engine.analyser.frequencyBinCount);
    let frame = 0;
    const draw = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (node.width !== width || node.height !== height) {
        node.width = width;
        node.height = height;
      }
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(node).color;
      if (playing) engine.analyser.getByteFrequencyData(data);
      else data.fill(0);
      const bars = Math.max(8, Math.floor(width / 5));
      for (let i = 0; i < bars; i++) {
        const from = Math.floor(2 + (i / bars) ** 1.8 * (data.length * 0.55));
        const level = (data[from] ?? 0) / 255;
        const tall = Math.max(2, level * level * height);
        context.fillRect(i * 5, (height - tall) / 2, 3, tall);
      }
      if (playing) frame = requestAnimationFrame(draw);
    };
    draw();
    const resize = new ResizeObserver(() => { if (!playing) draw(); });
    resize.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [playing]);
  return <canvas ref={canvas} className="live-air" aria-hidden />;
}

export function LiveBar({ compact = false }: { compact?: boolean }) {
  const id = useLiveId();
  const playing = usePlayer((s) => s.playing);
  const position = usePlayer((s) => s.position);
  const reconnecting = useDiscover((s) => Boolean(id) && s.reconnecting === remoteKey(id!));
  const waiting = playing && position < 0.2;
  const status = reconnecting ? 'Reconnecting…' : waiting ? 'Tuning in…' : null;
  return (
    <div className={`livebar ${compact ? 'is-compact' : ''} ${playing && !status ? 'is-on' : ''}`} role="status" aria-label={status ?? (playing ? 'Live' : 'Live, stopped')}>
      <span className="live-pill"><i />LIVE</span>
      {status ? <span className="live-status">{status}</span> : <Air playing={playing} />}
      {!compact && <span className="live-time" title="Time listening">{formatTime(position)}</span>}
    </div>
  );
}

export function RemoteBadge({ id }: { id: string }) {
  if (!isRemoteId(id)) return null;
  const mode = knownItem(remoteKey(id))?.play;
  if (mode !== 'live' && mode !== 'preview') return null;
  return <span className={`remote-badge is-${mode}`}>{mode === 'live' ? 'LIVE' : '30s'}</span>;
}
