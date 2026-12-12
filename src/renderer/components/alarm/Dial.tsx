import { useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';

const SKY: [number, [number, number, number]][] = [
  [0, [30, 30, 82]], [4.5, [52, 42, 110]], [6, [214, 98, 120]], [7.5, [255, 184, 112]], [10, [134, 196, 246]],
  [14, [112, 182, 244]], [17, [255, 190, 118]], [19, [220, 100, 148]], [21, [84, 56, 140]], [24, [30, 30, 82]],
];

export function skyColour(hour: number): string {
  const i = Math.max(1, SKY.findIndex(([h]) => h >= hour));
  const [a, from] = SKY[i - 1];
  const [b, to] = SKY[i];
  const t = (hour - a) / (b - a || 1);
  return `rgb(${from.map((v, c) => Math.round(v + (to[c] - v) * t)).join(' ')})`;
}

const point = (radius: number, minutes: number) => {
  const angle = (minutes / 1440) * Math.PI * 2 - Math.PI / 2;
  return `${(Math.cos(angle) * radius).toFixed(2)} ${(Math.sin(angle) * radius).toFixed(2)}`;
};

function arc(radius: number, from: number, to: number): string {
  const span = (to - from + 1440) % 1440;
  return `M${point(radius, from)}A${radius} ${radius} 0 ${span > 720 ? 1 : 0} 1 ${point(radius, to)}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

interface Props {
  hour: number;
  minute: number;
  now: number;
  caption: string;
  off: boolean;
  onChange(hour: number, minute: number): void;
}

function Field({ label, value, max, step, onSet }: { label: string; value: number; max: number; step: number; onSet: (v: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const turn = (by: number) => onSet((((value + by) % max) + max) % max);
  const commit = () => {
    if (typed !== null && typed !== '') onSet(Math.min(max - 1, Number(typed)));
    setTyped(null);
  };
  return (
    <input
      aria-label={label}
      title={`${label}: type, scroll or use the arrows`}
      inputMode="numeric"
      value={typed ?? pad(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '').slice(-2);
        setTyped(digits);
        if (digits.length === 2) {
          onSet(Math.min(max - 1, Number(digits)));
          setTyped(null);
        }
      }}
      onBlur={commit}
      onWheel={(e: WheelEvent) => turn(e.deltaY < 0 ? step : -step)}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === 'ArrowUp') turn(step);
        else if (e.key === 'ArrowDown') turn(-step);
        else if (e.key === 'Enter') commit();
        else return;
        e.preventDefault();
      }}
    />
  );
}

export function Dial({ hour, minute, now, caption, off, onChange }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const value = drag ?? hour * 60 + minute;
  const shownHour = Math.floor(value / 60);
  const day = shownHour >= 6 && shownHour < 19;

  const at = (event: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const angle = Math.atan2(event.clientY - box.top - box.height / 2, event.clientX - box.left - box.width / 2) + Math.PI / 2;
    const minutes = ((angle / (Math.PI * 2)) * 1440 + 1440) % 1440;
    const step = event.shiftKey ? 1 : 5;
    return (Math.round(minutes / step) * step) % 1440;
  };
  const down = (event: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    const distance = Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2);
    if (event.button !== 0 || distance < box.width * 0.29) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag(at(event));
  };
  const up = () => {
    if (drag === null) return;
    onChange(Math.floor(drag / 60), drag % 60);
    setDrag(null);
  };

  const [x, y] = point(132, value).split(' ').map(Number);
  return (
    <div className={`alarm-dial ${off ? 'is-off' : ''}`}>
      <svg ref={svg} viewBox="-164 -164 328 328" onPointerDown={down} onPointerMove={(e) => drag !== null && setDrag(at(e))} onPointerUp={up} onPointerCancel={() => setDrag(null)} aria-hidden>
        {Array.from({ length: 96 }, (_, i) => (
          <path key={i} className="dial-sky" d={arc(132, i * 15, i * 15 + 16)} stroke={skyColour((i * 15 + 8) / 60)} />
        ))}
        {Array.from({ length: 24 }, (_, i) => <path key={i} className={`dial-tick ${i % 6 ? '' : 'is-major'}`} d={`M${point(112, i * 60)}L${point(i % 6 ? 108 : 105, i * 60)}`} />)}
        {[0, 6, 12, 18].map((h) => {
          const [tx, ty] = point(92, h * 60).split(' ').map(Number);
          return <text key={h} x={tx} y={ty}>{h}</text>;
        })}
        {!off && <path className="dial-sleep" d={arc(154, now, value)} />}
        {!off && <circle className="dial-now" cx={point(154, now).split(' ')[0]} cy={point(154, now).split(' ')[1]} r="3.5" />}
        <g className="dial-handle" transform={`translate(${x} ${y})`}>
          <circle r="21" />
          {day ? (
            <g className="sun">
              <circle r="6.5" />
              {Array.from({ length: 8 }, (_, i) => <path key={i} d="M0 -10V-13.5" transform={`rotate(${i * 45})`} />)}
            </g>
          ) : (
            <path className="moon" d="M3 -10A10.5 10.5 0 1 0 10 5A8.5 8.5 0 0 1 3 -10Z" />
          )}
        </g>
      </svg>
      <div className="dial-read">
        <div className="dial-time">
          <Field label="Hour" value={shownHour} max={24} step={1} onSet={(h) => onChange(h, value % 60)} />
          <span aria-hidden>:</span>
          <Field label="Minute" value={value % 60} max={60} step={1} onSet={(m) => onChange(shownHour, m)} />
        </div>
        <p role="status">{drag === null ? caption : ' '}</p>
      </div>
    </div>
  );
}
