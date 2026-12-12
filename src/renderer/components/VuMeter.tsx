import { useEffect, useRef } from 'react';
import '../styles/audio.css';
import { engine, useCurrentTrack, usePlayer } from '../state/player';
import { Art } from './common';

const SWEEP = 47;
const TOP = 10 ** (3 / 20);
const angleOf = (voltage: number) => -SWEEP + (Math.min(TOP * 1.04, voltage) / TOP) * SWEEP * 2;
const MARKS = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
const LABELLED = new Set([-20, -10, -7, -5, -3, 0, 3]);
const CX = 120;
const CY = 150;

const polar = (radius: number, degrees: number): [number, number] => {
  const a = (degrees * Math.PI) / 180;
  return [CX + radius * Math.sin(a), CY - radius * Math.cos(a)];
};

const arc = (radius: number, from: number, to: number) => {
  const [x1, y1] = polar(radius, from);
  const [x2, y2] = polar(radius, to);
  return `M${x1} ${y1}A${radius} ${radius} 0 0 1 ${x2} ${y2}`;
};

function Dial({ channel, needle, lamp }: {
  channel: string;
  needle: (node: SVGGElement | null) => void;
  lamp: (node: SVGCircleElement | null) => void;
}) {
  return (
    <svg className="vu-dial" viewBox="0 0 240 150" role="img" aria-label={`${channel === 'L' ? 'Left' : 'Right'} level meter`}>
      <defs>
        <radialGradient id="vu-lamplight" cx="50%" cy="92%" r="85%">
          <stop offset="0" stopColor="#fff6d8" />
          <stop offset="0.55" stopColor="#f4e2b4" />
          <stop offset="1" stopColor="#c9ac79" />
        </radialGradient>
      </defs>
      <rect className="vu-face" x="1" y="1" width="238" height="148" rx="20" fill="url(#vu-lamplight)" />
      <path className="vu-arc" d={arc(108, -SWEEP, angleOf(1))} />
      <path className="vu-arc is-hot" d={arc(108, angleOf(1), SWEEP)} />
      {MARKS.map((mark) => {
        const angle = angleOf(10 ** (mark / 20));
        const [x1, y1] = polar(108, angle);
        const [x2, y2] = polar(LABELLED.has(mark) ? 119 : 114, angle);
        const [tx, ty] = polar(128, angle);
        return (
          <g key={mark} className={mark > 0 ? 'is-hot' : ''}>
            <line className="vu-tick" x1={x1} y1={y1} x2={x2} y2={y2} />
            {LABELLED.has(mark) && <text className="vu-number" x={tx} y={ty}>{Math.abs(mark)}</text>}
          </g>
        );
      })}
      <text className="vu-name" x={CX} y="92">VU</text>
      <text className="vu-channel" x="22" y="134">{channel}</text>
      <circle ref={lamp} className="vu-lamp" cx="216" cy="130" r="5" />
      <g ref={needle} style={{ transform: `rotate(${-SWEEP}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
        <line className="vu-needle-shadow" x1={CX + 3} y1={CY} x2={CX + 3} y2="36" />
        <line className="vu-needle" x1={CX} y1={CY} x2={CX} y2="32" />
      </g>
      <path className="vu-hub" d={`M${CX - 26} 149a26 26 0 0 1 52 0Z`} />
    </svg>
  );
}

export function VuMeters({ className = '' }: { className?: string }) {
  const needles = useRef<(SVGGElement | null)[]>([null, null]);
  const lamps = useRef<(SVGCircleElement | null)[]>([null, null]);
  const playing = usePlayer((s) => s.playing);
  const live = useRef(playing);
  live.current = playing;

  useEffect(() => {
    const target = [0, 0];
    const position = [0, 0];
    const speed = [0, 0];
    const hot = [0, 0];
    let heard = 0;
    const stop = engine.watchMeters((frame) => {
      heard = performance.now();
      for (const c of [0, 1]) {
        const voltage = frame.rms[c] * Math.SQRT2 * 10 ** (18 / 20);
        target[c] = voltage;
        if (frame.peak[c] >= 10 ** (-1 / 20)) hot[c] = heard + 900;
      }
    });
    let frame = 0;
    let last = performance.now();
    const draw = (time: number) => {
      const elapsed = Math.min(0.05, Math.max(0, (time - last) / 1000));
      last = time;
      const silent = !live.current || time - heard > 250;
      for (const c of [0, 1]) {
        const goal = silent ? 0 : target[c];
        for (let i = 0; i < 4; i++) {
          const dt = elapsed / 4;
          speed[c] += (13 * 13 * (goal - position[c]) - 2 * 0.81 * 13 * speed[c]) * dt;
          position[c] += speed[c] * dt;
        }
        const needle = needles.current[c];
        if (needle) needle.style.transform = `rotate(${angleOf(Math.max(0, position[c]))}deg)`;
        lamps.current[c]?.classList.toggle('is-lit', time < hot[c]);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className={`vu-pair ${className}`}>
      {(['L', 'R'] as const).map((channel, c) => (
        <Dial key={channel} channel={channel} needle={(node) => { needles.current[c] = node; }} lamp={(node) => { lamps.current[c] = node; }} />
      ))}
    </div>
  );
}

export function VuLook() {
  const track = useCurrentTrack();
  return (
    <div className="look-stage look-vu">
      <div className="look-vu-art">
        <Art key={track?.albumKey ?? 'none'} artId={track?.artId} label={track?.album ?? 'nocturne'} size={640} kind="track" />
      </div>
      <VuMeters />
    </div>
  );
}
