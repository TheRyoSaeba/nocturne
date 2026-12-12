import { create } from 'zustand';
import type { Alarm, AlarmApi, AlarmState } from '../../shared/alarm';
import type { Api } from '../../shared/types';
import { newId, useLibrary } from './library';
import { closeRecap } from './recap';
import { setMini, toast, useUi } from './ui';
import { forgetAlarmQueue, keepListening, quieten, startWaking } from './wake';

const api = (): AlarmApi | undefined => (window.nocturne as Api & { alarm?: AlarmApi }).alarm;

export interface Ringing {
  alarm: Alarm;
  since: number;
  preview: boolean;
  chime: boolean;
  rise: number;
}

interface AlarmUi {
  state: AlarmState | null;
  offset: number;
  open: boolean;
  ringing: Ringing | null;
}

export const useAlarm = create<AlarmUi>(() => ({ state: null, offset: 0, open: false, ringing: null }));

export const alarmNow = () => Date.now() + useAlarm.getState().offset;

export const openAlarm = () => {
  useUi.setState({ menu: null, paletteOpen: false });
  useAlarm.setState({ open: true });
};
export const closeAlarm = () => useAlarm.setState({ open: false });

export const draftAlarm = (): Alarm => ({
  id: newId(), enabled: true, hour: 7, minute: 0, days: [], source: { kind: 'shuffle' }, volume: 0.65, fade: 60, snooze: 9,
});

export function saveAlarms(alarms: Alarm[], keepAwake: boolean): void {
  const before = useAlarm.getState().state;
  if (before) useAlarm.setState({ state: { ...before, alarms, keepAwake } });
  void api()?.save(alarms, keepAwake).then(apply).catch(() => toast('Couldn’t save the alarm', { kind: 'error' }));
}

function begin(alarm: Alarm, since: number, preview: boolean): void {
  if (useUi.getState().mini) setMini(false);
  useUi.setState({ menu: null, dialog: null, paletteOpen: false, eqOpen: false });
  if (!preview) closeRecap();
  useAlarm.setState({ ringing: { alarm, since, preview, chime: false, rise: 0 }, ...(preview ? {} : { open: false }) });
  const mine = () => useAlarm.getState().ringing?.since === since;
  const update = (patch: Partial<Ringing>) => {
    const current = useAlarm.getState().ringing;
    if (current && mine()) useAlarm.setState({ ringing: { ...current, ...patch } });
  };
  const go = () => {
    if (!mine()) return;
    void startWaking(alarm, preview ? Math.min(8, alarm.fade) : alarm.fade, {
      onChime: () => update({ chime: true }),
      onRise: (rise) => update({ rise }),
    }, preview);
  };
  if (useLibrary.getState().ready) return go();
  const stop = useLibrary.subscribe((library) => {
    if (!library.ready) return;
    stop();
    setTimeout(go, 400);
  });
}

let toldMissed = 0;

function apply(state: AlarmState): void {
  const { ringing } = useAlarm.getState();
  useAlarm.setState({ state, offset: state.now - Date.now() });

  if (state.ringing) {
    const alarm = state.alarms.find((a) => a.id === state.ringing!.id);
    if (alarm && ringing?.since !== state.ringing.since) begin(alarm, state.ringing.since, false);
  } else if (ringing && !ringing.preview) {
    quieten();
    useAlarm.setState({ ringing: null });
    if (!state.next?.snoozed) forgetAlarmQueue();
  }

  const missed = state.missed;
  if (missed && toldMissed !== missed.at) {
    toldMissed = missed.at;
    const when = new Date(missed.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    toast(`The ${when} alarm was missed`, { kind: 'error', action: { label: 'See why', run: openAlarm } });
  }
}

export function snooze(): void {
  const { ringing } = useAlarm.getState();
  if (!ringing || ringing.preview) return;
  api()?.snooze();
}

export function stopAlarm(): void {
  const { ringing } = useAlarm.getState();
  if (ringing?.preview) {
    quieten();
    forgetAlarmQueue();
    useAlarm.setState({ ringing: null });
    return;
  }
  api()?.stop();
}

export function imUp(): void {
  const { ringing, state } = useAlarm.getState();
  const alarm = ringing?.alarm ?? state?.alarms.find((a) => a.id === state.next?.id);
  if (!alarm) return;
  if (ringing) keepListening(alarm);
  forgetAlarmQueue();
  useAlarm.setState({ ringing: null });
  api()?.stop();
}

export function previewAlarm(alarm: Alarm): void {
  begin(alarm, Date.now(), true);
}

export function dismissMissed(): void {
  api()?.seen();
}

void api()?.get().then(apply);
api()?.onState(apply);
