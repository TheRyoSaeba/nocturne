import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlarmClock, AppWindow, Coffee, Moon, Play, Plus, Speaker, Sunrise, Trash2, TriangleAlert, Undo2, X,
} from 'lucide-react';
import { FADES, nextFire, SNOOZES, type Alarm } from '../../../shared/alarm';
import { formatTime } from '../../lib/format';
import { alarmNow, closeAlarm, dismissMissed, draftAlarm, previewAlarm, saveAlarms, useAlarm } from '../../state/alarm';
import { useCast } from '../../state/cast';
import { updateSettings, useLibrary } from '../../state/library';
import { clearSleep, setSleep, useCurrentTrack, usePlayer } from '../../state/player';
import { Slider, Switch } from '../common';
import { WindowButtons } from '../Nav';
import { Dial } from './Dial';
import { clockText, Stars } from './Ringing';
import { SourcePicker, Tile, useChoices } from './SourcePicker';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function weekOrder(): number[] {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
  const first = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
  return Array.from({ length: 7 }, (_, i) => (first + i) % 7);
}

export function repeatText(days: number[]): string {
  if (!days.length) return 'Once';
  if (days.length === 7) return 'Every day';
  const is = (set: number[]) => days.length === set.length && set.every((d) => days.includes(d));
  if (is([1, 2, 3, 4, 5])) return 'Weekdays';
  if (is([0, 6])) return 'Weekends';
  return weekOrder().filter((d) => days.includes(d)).map((d) => DAY_NAMES[d].slice(0, 3)).join(' ');
}

export function untilText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  if (days) return `in ${days} d ${Math.floor((minutes % 1440) / 60)} h`;
  const hours = Math.floor(minutes / 60);
  return hours ? `in ${hours} h ${minutes % 60} min` : `in ${minutes} min`;
}

const clock = (a: Alarm) => `${String(a.hour).padStart(2, '0')}:${String(a.minute).padStart(2, '0')}`;

function useTicking(every: number): number {
  const [now, setNow] = useState(() => alarmNow());
  useEffect(() => {
    const timer = setInterval(() => setNow(alarmNow()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

function SleepCard() {
  const sleepAt = usePlayer((s) => s.sleepAt);
  const afterTrack = usePlayer((s) => s.sleepAfterTrack);
  const playing = usePlayer((s) => s.playing);
  const track = useCurrentTrack();
  const [, tick] = useState(0);
  const [length, setLength] = useState(0);
  useEffect(() => {
    if (!sleepAt) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [sleepAt]);
  const left = sleepAt ? Math.max(0, (sleepAt - Date.now()) / 1000) : 0;
  const on = Boolean(sleepAt || afterTrack);
  return (
    <section className={`sleep-card ${on ? 'is-on' : ''}`} aria-label="Sleep timer">
      <header title="Sleep timer: the music fades out and stops">
        <span className="sleep-moon">
          <Moon size={17} fill={on ? 'currentColor' : 'none'} />
          {sleepAt && length > 0 && (
            <svg viewBox="0 0 36 36" aria-hidden><circle cx="18" cy="18" r="16.5" pathLength="100" style={{ strokeDashoffset: 100 - Math.min(100, (left / length) * 100) }} /></svg>
          )}
        </span>
        <strong>{sleepAt ? formatTime(left) : afterTrack ? 'After this song' : 'Sleep'}</strong>
        {on && <button type="button" className="icon-btn icon-btn-sm" title="Turn the sleep timer off" aria-label="Turn the sleep timer off" onClick={clearSleep}><X size={15} /></button>}
      </header>
      <div>
        {[15, 30, 45, 60].map((m) => (
          <button key={m} type="button" title={playing ? `Stop in ${m} minutes` : 'Play something first'} onClick={() => { setSleep(m); setLength(m * 60); }} disabled={!playing}>{m}</button>
        ))}
        <button type="button" title="Stop at the end of this song" aria-label="Stop at the end of this song" aria-pressed={afterTrack} onClick={() => setSleep('track')} disabled={!track}>♪</button>
      </div>
    </section>
  );
}

function Need({ icon, state, title, detail, children }: { icon: ReactNode; state: 'good' | 'warn' | 'plain'; title: string; detail: string; children?: ReactNode }) {
  return (
    <div className={`need is-${state}`}>
      <span className="need-icon">{icon}</span>
      <div>
        <strong>{title}</strong>
        <em>{detail}</em>
      </div>
      {children}
    </div>
  );
}

function Needs() {
  const toTray = useLibrary((s) => s.settings.closeToTray);
  const output = useLibrary((s) => s.settings.outputDeviceId);
  const casting = useCast((s) => (s.status.phase === 'connected' ? s.status.device?.name ?? 'the speaker' : null));
  const keepAwake = useAlarm((s) => s.state?.keepAwake ?? true);
  const holding = useAlarm((s) => s.state?.holding ?? false);
  const [device, setDevice] = useState('');
  useEffect(() => {
    void navigator.mediaDevices.enumerateDevices().then((all) => {
      const found = all.find((d) => d.kind === 'audiooutput' && d.deviceId === (output || 'default'));
      setDevice(found?.label.replace(/^Default - /, '') ?? '');
    });
  }, [output]);
  return (
    <footer className="needs" aria-label="What an alarm needs">
      <Need
        icon={<AppWindow size={19} />}
        state={toTray ? 'good' : 'warn'}
        title="Nocturne running"
        detail={toTray ? 'Closing the window keeps it in the tray' : 'Closing the window would quit it'}
      >
        <Switch label="Keep running in the tray when closed" checked={toTray} onChange={(v) => updateSettings({ closeToTray: v })} />
      </Need>
      <Need
        icon={<Coffee size={19} />}
        state={keepAwake ? 'good' : 'warn'}
        title="Computer awake"
        detail={holding ? 'Holding off sleep now. The screen may turn off' : keepAwake ? 'No idle sleep from 12 hours before' : 'It may doze off before the alarm'}
      >
        <Switch label="Keep the computer awake before an alarm" checked={keepAwake} onChange={(v) => saveAlarms(useAlarm.getState().state?.alarms ?? [], v)} />
      </Need>
      <Need icon={<Speaker size={19} />} state="plain" title={device || 'This computer’s speakers'} detail={casting ? `Rings here, not on ${casting}` : 'Check the Windows volume too'} />
      <p><TriangleAlert size={14} /> Nocturne can’t wake a computer that is asleep, shut down, or closed (laptop lid).</p>
    </footer>
  );
}

function Editor({ alarm, onChange, onDelete }: { alarm: Alarm; onChange: (patch: Partial<Alarm>) => void; onDelete: () => void }) {
  const now = useTicking(1000);
  const elsewhere = useCast((s) => s.status.phase === 'connected');
  const order = useMemo(weekOrder, []);
  const next = nextFire(alarm, now);
  const today = new Date(now);
  return (
    <>
      <div className="alarm-clock">
        <Dial
          hour={alarm.hour}
          minute={alarm.minute}
          now={today.getHours() * 60 + today.getMinutes()}
          caption={alarm.enabled ? untilText(next - now) : 'Off'}
          off={!alarm.enabled}
          onChange={(hour, minute) => onChange({ hour, minute, enabled: true })}
        />
        <div className="days" role="group" aria-label="Days">
          {order.map((d) => (
            <button
              key={d}
              type="button"
              aria-label={DAY_NAMES[d]}
              title={DAY_NAMES[d]}
              aria-pressed={alarm.days.includes(d)}
              onClick={() => onChange({ days: alarm.days.includes(d) ? alarm.days.filter((x) => x !== d) : [...alarm.days, d].sort(), enabled: true })}
            >
              {DAY_NAMES[d][0]}
            </button>
          ))}
        </div>
        <p className="days-caption">{repeatText(alarm.days)}</p>
      </div>

      <div className="alarm-options">
        <SourcePicker value={alarm.source} onPick={(source) => onChange({ source })} />
        <div className="alarm-row" title="How long the music takes to reach full volume">
          <span><Sunrise size={18} /> Fade in</span>
          <div className="fades" role="radiogroup" aria-label="Fade in">
            {FADES.map((seconds, i) => (
              <button key={seconds} type="button" role="radio" aria-checked={alarm.fade === seconds} onClick={() => onChange({ fade: seconds })}>
                <svg viewBox="0 0 40 20" aria-hidden><path d={`M2 18C${10 + i * 7} 18 ${16 + i * 6} ${4 + i} 38 2`} /></svg>
                {seconds < 60 ? `${seconds}s` : `${seconds / 60}m`}
              </button>
            ))}
          </div>
        </div>
        <div className="alarm-row">
          <span><Speaker size={18} /> Volume</span>
          <Slider label={`Alarm volume ${Math.round(alarm.volume * 100)}%`} min={0.05} max={1} step={0.01} value={alarm.volume} onChange={(volume) => onChange({ volume })} />
          <b>{Math.round(alarm.volume * 100)}</b>
        </div>
        <div className="alarm-row">
          <span><AlarmClock size={18} /> Snooze</span>
          <div className="seg" role="radiogroup" aria-label="Snooze minutes">
            {SNOOZES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={alarm.snooze === m} className={alarm.snooze === m ? 'is-on' : ''} title={`${m} minutes`} onClick={() => onChange({ snooze: m })}>{m}</button>
            ))}
          </div>
        </div>
        <div className="alarm-actions">
          <button type="button" className="btn is-glass" disabled={elsewhere} title={elsewhere ? 'Stop casting to try it here' : 'See and hear how it will wake you'} onClick={() => previewAlarm(alarm)}>
            <Play size={15} fill="currentColor" /> Try it
          </button>
          <button type="button" className="icon-btn" title="Delete this alarm" aria-label="Delete this alarm" onClick={onDelete}><Trash2 size={17} /></button>
        </div>
      </div>
    </>
  );
}

export function AlarmSheet() {
  const state = useAlarm((s) => s.state);
  const [selected, setSelected] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<Alarm | null>(null);
  const describe = useChoices();
  const now = useTicking(10_000);
  const alarms = state?.alarms ?? [];
  const keepAwake = state?.keepAwake ?? true;
  const sorted = [...alarms].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  const current = alarms.find((a) => a.id === selected) ?? alarms.find((a) => a.id === state?.next?.id) ?? sorted[0];
  const missed = state?.missed;

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const ui = useAlarm.getState();
      if (ui.ringing || event.ctrlKey || event.metaKey || event.altKey) return;
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAlarm();
      }
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);

  const save = (list: Alarm[]) => saveAlarms(list, keepAwake);
  const add = () => {
    const alarm = draftAlarm();
    setSelected(alarm.id);
    setDeleted(null);
    save([...alarms, alarm]);
  };
  const change = (patch: Partial<Alarm>) => {
    if (!current) return;
    setSelected(current.id);
    save(alarms.map((a) => (a.id === current.id ? { ...a, ...patch } : a)));
  };
  const remove = () => {
    if (!current) return;
    setDeleted(current);
    setSelected(null);
    save(alarms.filter((a) => a.id !== current.id));
  };
  const restore = () => {
    if (!deleted) return;
    setSelected(deleted.id);
    save([...alarms, deleted]);
    setDeleted(null);
  };

  return (
    <div className="nite" role="dialog" aria-modal="true" aria-label="Sleep and wake">
      <Stars />
      <div className="nite-top">
        <button type="button" className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={closeAlarm}><X size={22} /></button>
        <div />
        <WindowButtons />
      </div>

      {missed && (
        <div className="nite-missed" role="alert">
          <TriangleAlert size={17} />
          <span>The {clockText(missed.at)} alarm didn’t sound: the computer was asleep, Nocturne was closed, or nobody stopped it.</span>
          <button type="button" className="icon-btn icon-btn-sm" title="Got it" aria-label="Dismiss" onClick={dismissMissed}><X size={15} /></button>
        </div>
      )}

      <div className={`nite-body ${current ? '' : 'is-empty'}`}>
        <aside className="alarm-rail">
          <ul>
            {sorted.map((a) => {
              const choice = describe(a.source);
              return (
                <li key={a.id} className={`alarm-card ${a.id === current?.id ? 'is-on' : ''} ${a.enabled ? '' : 'is-off'}`}>
                  <button type="button" onClick={() => setSelected(a.id)} aria-label={`Edit the ${clock(a)} alarm`} aria-pressed={a.id === current?.id}>
                    <Tile choice={choice} />
                    <span>
                      <strong>{clock(a)}</strong>
                      <em title={a.enabled ? untilText(nextFire(a, now) - now) : undefined}>{repeatText(a.days)}</em>
                    </span>
                  </button>
                  <Switch label={`${clock(a)} alarm`} checked={a.enabled} onChange={(enabled) => save(alarms.map((x) => (x.id === a.id ? { ...x, enabled } : x)))} />
                </li>
              );
            })}
          </ul>
          <div className="alarm-rail-foot">
            {current && <button type="button" className="alarm-add" title="New alarm" aria-label="New alarm" onClick={add}><Plus size={20} /></button>}
            {deleted && <button type="button" className="btn is-glass" onClick={restore}><Undo2 size={15} /> Bring back {clock(deleted)}</button>}
          </div>
          <SleepCard />
        </aside>

        {current ? (
          <Editor key={current.id} alarm={current} onChange={change} onDelete={remove} />
        ) : (
          <div className="alarm-none">
            <div className="alarm-none-sun"><i /></div>
            <button type="button" className="orb is-giant" onClick={add} aria-label="Add a wake-up alarm" title="Add a wake-up alarm"><Plus size={46} strokeWidth={1.6} /></button>
            <h2>Wake up to your music</h2>
          </div>
        )}
      </div>
      <Needs />
    </div>
  );
}
