import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, Blend, Disc3, Scissors, X } from 'lucide-react';
import type { MixPlan, Mixing } from '../audio/engine';
import { useAnalysis } from '../state/analysis';
import { setAutoMix, transitionFor, useAutoMixOn, useMix } from '../state/automix';
import { useCast } from '../state/cast';
import { useLibrary } from '../state/library';
import { engine, usePlayer } from '../state/player';
import { openMenu, useUi, type MenuItem } from '../state/ui';
import { Art } from './common';
import { MixIcon } from './MixIcon';
import '../styles/automix.css';

interface Upcoming {
  plan: MixPlan | null;
  toId: string;
  duration: number;
}

function useUpcoming(active: boolean): Upcoming | null {
  const [upcoming, setUpcoming] = useState<Upcoming | null>(null);
  const position = usePlayer((s) => s.position);
  const queue = usePlayer((s) => s.queue);
  const repeat = usePlayer((s) => s.repeat);
  const rate = usePlayer((s) => s.rate);
  const sleepAfter = usePlayer((s) => s.sleepAfterTrack);
  const looping = usePlayer((s) => s.loopB !== null);
  const revision = useAnalysis((s) => s.revision);
  const last = useRef('');

  useEffect(() => {
    const from = engine.trackId;
    const to = engine.upNext;
    const duration = engine.duration;
    let next: Upcoming | null = null;
    if (active && from && to && duration && !looping) {
      const plan = transitionFor(from, to, duration, rate);
      next = { plan, toId: to, duration };
    }
    const key = JSON.stringify(next);
    if (key === last.current) return;
    last.current = key;
    setUpcoming(next);
  }, [active, position, queue, repeat, rate, sleepAfter, looping, revision]);

  return upcoming;
}

const percent = (nudge: number) => `${nudge > 1 ? '+' : '−'}${Math.abs((nudge - 1) * 100).toFixed(1)}%`;

function describe(plan: MixPlan | null): string {
  if (!plan) return 'Next: a plain change';
  const seconds = `${Math.round(plan.overlap)} s`;
  if (plan.kind === 'beat') return `Next: beats lined up over ${seconds}${Math.abs(plan.nudge - 1) >= 0.001 ? ` · ${percent(plan.nudge)} speed` : ''}`;
  if (plan.kind === 'blend') return `Next: ${seconds} blend`;
  if (plan.kind === 'join') return 'Next: straight in, silence cut';
  return 'Next: same album, left gapless';
}

const ICONS = { beat: AudioLines, blend: Blend, join: Scissors, album: Disc3 };

export function AutoMixBadge() {
  const on = useAutoMixOn();
  const away = useCast((s) => s.status.phase !== 'off');
  const upcoming = useUpcoming(on && !away);
  const mixing = useMix((s) => s.mixing);
  if (!on) return null;
  const plan = upcoming?.plan ?? null;
  const what = away ? 'Waits while you cast' : upcoming ? describe(plan) : 'Waiting for a next song';
  const Next = plan ? ICONS[plan.kind] : null;
  const menu: MenuItem[] = [
    { label: what, icon: Next ? <Next size={15} /> : <MixIcon size={15} />, disabled: true },
    { separator: true },
    { label: 'Turn Auto Mix off', icon: <X size={15} />, run: () => setAutoMix(false) },
  ];
  return (
    <button
      type="button"
      className={`icon-btn icon-btn-md mix-badge ${mixing ? 'is-mixing' : ''} ${away ? 'is-away' : ''}`}
      title={`Auto Mix on · ${what}`}
      aria-label={`Auto Mix on. ${what}`}
      onClick={(e) => openMenu(e, menu)}
    >
      <MixIcon size={19} />
      {plan?.kind === 'beat' && !away && <i aria-hidden />}
    </button>
  );
}

export function MixZone() {
  const on = useAutoMixOn();
  const away = useCast((s) => s.status.phase !== 'off');
  const upcoming = useUpcoming(on && !away);
  const track = useLibrary((s) => (upcoming ? s.tracks.get(upcoming.toId) : undefined));
  const plan = upcoming?.plan;
  if (!plan || plan.kind === 'album' || !upcoming.duration) return null;
  const at = (seconds: number) => `${Math.min(100, Math.max(0, (seconds / upcoming.duration) * 100))}%`;
  const end = Math.min(upcoming.duration, plan.at + plan.overlap * usePlayer.getState().rate);
  return (
    <>
      <div className={`mix-zone is-${plan.kind}`} style={{ left: at(plan.at), width: `calc(${at(end)} - ${at(plan.at)})` }} aria-hidden />
      {upcoming.duration - plan.end > 0.6 && <div className="mix-skip" style={{ left: at(plan.end) }} aria-hidden />}
      {track && (
        <div className="mix-arrives" style={{ left: at(plan.at) }} aria-hidden>
          <Art artId={track.artId} label={track.album} size={64} kind="track" />
        </div>
      )}
    </>
  );
}

export function MixRibbon() {
  const mixing = useMix((s) => s.mixing);
  const immersed = useUi((s) => s.nowPlaying);
  const [shown, setShown] = useState<Mixing | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const tracks = useLibrary((s) => s.tracks);

  useEffect(() => {
    if (mixing) {
      setShown(mixing);
      return;
    }
    const timer = setTimeout(() => setShown(null), shown ? Math.max(0, 1800 - (performance.now() - shown.started)) : 0);
    return () => clearTimeout(timer);
  }, [mixing]);

  useEffect(() => {
    if (!shown) return;
    let frame = 0;
    const seconds = Math.max(1.2, shown.plan.overlap);
    const draw = () => {
      const k = Math.min(1, (performance.now() - shown.started) / 1000 / seconds);
      bar.current?.style.setProperty('--mix', k.toFixed(4));
      if (k < 1) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  if (!shown) return null;
  const from = tracks.get(shown.fromId);
  const to = tracks.get(shown.toId);
  if (!from || !to) return null;
  const { plan } = shown;
  const Icon = ICONS[plan.kind];
  return (
    <div
      ref={bar}
      className={`mix-ribbon glass is-${plan.kind} ${immersed ? 'is-immersed' : ''}`}
      style={{ '--beat': `${plan.beat ?? 1}s` } as CSSProperties}
      role="status"
      aria-label={`Mixing into ${to.title}`}
      title={describe(plan).replace('Next: ', '')}
    >
      <div className="mix-cover is-out"><Art artId={from.artId} label={from.album} size={96} kind="track" /></div>
      <div className="mix-bridge">
        <div className="mix-line"><i /></div>
        {plan.beat ? (
          <div className="mix-beats" aria-hidden><i /><i /><i /><i /></div>
        ) : (
          <Icon size={16} />
        )}
        {plan.beat && Math.abs(plan.nudge - 1) >= 0.001 && <em>{percent(plan.nudge)}</em>}
      </div>
      <div className="mix-cover is-in"><Art artId={to.artId} label={to.album} size={96} kind="track" /></div>
    </div>
  );
}
