import { useEffect, useState } from 'react';
import { AlarmClock, Moon } from 'lucide-react';
import { openAlarm, useAlarm } from '../../state/alarm';
import { usePlayer } from '../../state/player';
import '../../styles/alarm.css';
import { AlarmSheet } from './AlarmSheet';
import { clockText, RingingScreen, SnoozeScreen } from './Ringing';

export function AlarmHost() {
  const open = useAlarm((s) => s.open);
  const ringing = useAlarm((s) => s.ringing);
  const snoozed = useAlarm((s) => (s.state?.next?.snoozed && !s.ringing ? s.state.next.at : null));
  const [hidden, setHidden] = useState<number | null>(null);

  return (
    <>
      {open && <AlarmSheet />}
      {snoozed !== null && hidden !== snoozed && <SnoozeScreen until={snoozed} onHide={() => setHidden(snoozed)} />}
      {snoozed !== null && hidden === snoozed && (
        <button type="button" className="snooze-pill" onClick={() => setHidden(null)} title="Show the snooze countdown">
          <AlarmClock size={16} /> {clockText(snoozed)}
        </button>
      )}
      {ringing && <RingingScreen ringing={ringing} />}
    </>
  );
}

export function AlarmDockButton() {
  const next = useAlarm((s) => s.state?.next ?? null);
  const missed = useAlarm((s) => Boolean(s.state?.missed));
  const sleeping = usePlayer((s) => Boolean(s.sleepAt || s.sleepAfterTrack));
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  const tip = next
    ? `Alarm ${new Date(next.at).toLocaleDateString(undefined, { weekday: 'short' })} ${clockText(next.at)}`
    : 'Sleep & wake';
  return (
    <button type="button" className="dock-btn dock-alarm" aria-label="Sleep & wake" data-tip={tip} onClick={openAlarm}>
      {sleeping ? <Moon size={19} /> : <AlarmClock size={19} />}
      {(next || sleeping) && <i className="dock-lit" />}
      {missed && <i className="dock-lit is-missed" />}
    </button>
  );
}
