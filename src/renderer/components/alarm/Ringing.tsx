import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { BellRing, ChevronDown, Play, Square, Volume2 } from 'lucide-react';
import { alarmNow, imUp, snooze, stopAlarm, useAlarm, type Ringing as RingingState } from '../../state/alarm';
import { useCurrentTrack } from '../../state/player';
import { Art } from '../common';
import { WindowButtons } from '../Nav';

export const clockText = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

function useNow(): number {
  const [now, setNow] = useState(() => alarmNow());
  useEffect(() => {
    const timer = setInterval(() => setNow(alarmNow()), 500);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const greeting = (time: number) => {
  const hour = new Date(time).getHours();
  return hour >= 4 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Wake up';
};

export function Stars() {
  return (
    <div className="wake-stars" aria-hidden>
      {Array.from({ length: 70 }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 61.8) % 100}%`, top: `${((i * 37.7) % 68) + 2}%`,
            '--s': `${1 + ((i * 7) % 3)}px`, '--d': `${(i % 9) * 0.45}s`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

function Hills() {
  return (
    <svg className="wake-hills" viewBox="0 0 1200 260" preserveAspectRatio="none" aria-hidden>
      <path className="far" d="M0 150 C160 90 300 140 450 112 C640 76 760 150 920 108 C1040 78 1130 118 1200 100 V260 H0Z" />
      <path className="mid" d="M0 190 C140 140 290 196 460 170 C650 138 790 206 960 168 C1070 144 1150 170 1200 160 V260 H0Z" />
      <path className="near" d="M0 232 C200 190 380 244 600 220 C820 196 1010 246 1200 206 V260 H0Z" />
    </svg>
  );
}

function useTakeKeys(onKey: (key: string) => void) {
  const handler = useRef(onKey);
  handler.current = onKey;
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.stopPropagation();
      if (event.key === 'Escape') event.preventDefault();
      if (!event.repeat) handler.current(event.key);
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);
}

export function RingingScreen({ ringing }: { ringing: RingingState }) {
  const now = useNow();
  const track = useCurrentTrack();
  const first = useRef<HTMLButtonElement>(null);
  const { alarm, preview, chime, rise } = ringing;
  useEffect(() => first.current?.focus(), []);
  useTakeKeys((key) => { if (key === 'Escape') stopAlarm(); });

  return (
    <div className="wake" style={{ '--rise': rise } as CSSProperties} role="alertdialog" aria-label={preview ? 'Alarm preview' : 'Alarm'}>
      <div className="wake-night" />
      <Stars />
      <div className="wake-day" />
      <div className="wake-sun">
        <span className="wake-rays" />
        {track && !chime ? <Art artId={track.artId} label={track.album} size={640} kind="artist" /> : <BellRing size={64} strokeWidth={1.4} />}
      </div>
      <Hills />
      <div className="wake-window"><WindowButtons /></div>
      <header>
        <time>{clockText(now)}</time>
        <p>{preview ? 'Preview' : greeting(now)}</p>
      </header>
      <footer>
        <div className="wake-song">
          {chime ? <span><BellRing size={15} /> Chime: the music couldn’t play</span> : track && (
            <span title={`${track.title} by ${track.artist}`}><strong>{track.title}</strong> {track.artist}</span>
          )}
          <span className="wake-level" title="Volume is rising"><Volume2 size={14} /><i><b style={{ width: `${rise * 100}%` }} /></i></span>
        </div>
        <div className="wake-actions">
          {preview ? (
            <button ref={first} type="button" className="wake-btn is-stop" onClick={stopAlarm} title="End the preview (Esc)" aria-label="End the preview">
              <Square size={30} fill="currentColor" />
            </button>
          ) : (
            <>
              <button ref={first} type="button" className="wake-btn is-snooze" onClick={snooze} title={`Snooze ${alarm.snooze} minutes`} aria-label={`Snooze ${alarm.snooze} minutes`}>
                <span className="wake-zz" aria-hidden>z<sup>z</sup></span>
                <small>{alarm.snooze} min</small>
              </button>
              <button type="button" className="wake-btn is-up" onClick={imUp} title="I’m up: keep the music playing" aria-label="I’m up: keep the music playing">
                <Play size={26} fill="currentColor" />
                <small>I’m up</small>
              </button>
              <button type="button" className="wake-btn is-stop" onClick={stopAlarm} title="Stop (Esc)" aria-label="Stop the alarm">
                <Square size={24} fill="currentColor" />
                <small>Stop</small>
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

export function SnoozeScreen({ until, onHide }: { until: number; onHide: () => void }) {
  const now = useNow();
  const alarm = useAlarm((s) => s.state?.alarms.find((a) => a.id === s.state?.next?.id));
  const total = (alarm?.snooze ?? 9) * 60_000;
  const left = Math.max(0, until - now);
  const seconds = Math.ceil(left / 1000);
  useTakeKeys((key) => { if (key === 'Escape') onHide(); });

  return (
    <div className="wake is-snoozing" role="dialog" aria-label="Snoozing">
      <div className="wake-night" />
      <Stars />
      <Hills />
      <div className="wake-window"><WindowButtons /></div>
      <div className="wake-count">
        <svg viewBox="0 0 120 120" aria-hidden>
          <circle cx="60" cy="60" r="56" />
          <circle cx="60" cy="60" r="56" className="left" pathLength="100" style={{ strokeDashoffset: 100 - (left / total) * 100 }} />
        </svg>
        <div>
          <strong role="timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong>
          <span title={`Rings again at ${clockText(until)}`}>{clockText(until)}</span>
        </div>
      </div>
      <footer>
        <div className="wake-actions">
          <button type="button" className="wake-btn is-up" onClick={imUp} title="I’m up: play the music now" aria-label="I’m up: play the music now">
            <Play size={24} fill="currentColor" />
            <small>I’m up</small>
          </button>
          <button type="button" className="wake-btn is-stop" onClick={stopAlarm} title="Turn this alarm off" aria-label="Stop the alarm">
            <Square size={22} fill="currentColor" />
            <small>Stop</small>
          </button>
        </div>
        <button type="button" className="wake-hide" onClick={onHide} title="Carry on using Nocturne (Esc)" aria-label="Hide the countdown"><ChevronDown size={22} /></button>
      </footer>
    </div>
  );
}
