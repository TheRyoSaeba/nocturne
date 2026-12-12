import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  app, dialog, powerMonitor, powerSaveBlocker, type BrowserWindow, type MenuItemConstructorOptions,
} from 'electron';
import { AWAKE_BEFORE, emptyData, Schedule, type AlarmData, type AlarmState } from '../shared/alarm';
import { JsonStore } from './jsonStore';

export interface AlarmHost {
  handle: <A extends unknown[], R>(channel: string, fn: (...args: A) => R) => void;
  listen: <A extends unknown[]>(channel: string, fn: (...args: A) => void) => void;
  send: (channel: string, payload?: unknown) => void;
  window: () => BrowserWindow | null;
  dataDir: string;
  changed: () => void;
}

export interface AlarmService {
  trayItems(): MenuItemConstructorOptions[];
  confirmKeep(window: BrowserWindow): boolean;
  exportData(): unknown;
  importData(data: unknown): void;
  dispose(): void;
}

function clock(): () => number {
  const file = !app.isPackaged && process.env.NOCTURNE_CLOCK_FILE;
  if (!file) return Date.now;
  return () => {
    try {
      return Date.now() + (Number(readFileSync(file, 'utf8')) || 0);
    } catch {
      return Date.now();
    }
  };
}

const at = (hour: number, minute: number) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

export function registerAlarm(host: AlarmHost): AlarmService {
  const now = clock();
  const store = new JsonStore<AlarmData>(path.join(host.dataDir, 'alarms.json'), emptyData(), 200);
  const schedule = new Schedule(store.data);
  store.data = schedule.data;
  const offscreen = () => !app.isPackaged && process.env.NOCTURNE_OFFSCREEN === '1';

  let awake: number | null = null;
  let screen: number | null = null;
  let raised = false;
  let sent = '';

  const hold = (current: number | null, type: 'prevent-app-suspension' | 'prevent-display-sleep', wanted: boolean) => {
    if (wanted && current === null) return powerSaveBlocker.start(type);
    if (!wanted && current !== null) {
      powerSaveBlocker.stop(current);
      return null;
    }
    return current;
  };

  const state = (): AlarmState => ({
    alarms: schedule.data.alarms,
    keepAwake: schedule.data.keepAwake,
    next: schedule.next(),
    ringing: schedule.ringing,
    missed: schedule.missed,
    holding: awake !== null,
    now: now(),
  });

  const raise = () => {
    const win = host.window();
    if (!win || win.isDestroyed()) return;
    raised = true;
    if (offscreen()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.setAlwaysOnTop(true, 'screen-saver');
    win.focus();
    win.flashFrame(true);
  };
  const lower = () => {
    if (!raised) return;
    raised = false;
    const win = host.window();
    if (!win || win.isDestroyed() || offscreen()) return;
    win.setAlwaysOnTop(false);
    win.flashFrame(false);
  };

  const publish = () => {
    awake = hold(awake, 'prevent-app-suspension', schedule.wantsAwake(now()));
    screen = hold(screen, 'prevent-display-sleep', schedule.ringing !== null);
    if (!schedule.ringing) lower();
    const current = state();
    const seen = JSON.stringify({ ...current, now: 0 });
    if (seen === sent) return;
    sent = seen;
    host.send('alarm:state', current);
    host.changed();
  };

  const tick = () => {
    const events = schedule.tick(now());
    if (events.length) {
      store.save();
      store.flush();
      if (events.some((e) => e.type === 'ring')) raise();
    } else if (JSON.stringify(schedule.data.due) !== due) store.save();
    due = JSON.stringify(schedule.data.due);
    publish();
  };
  let due = JSON.stringify(schedule.data.due);

  const changed = () => {
    store.save();
    due = JSON.stringify(schedule.data.due);
    publish();
  };

  host.handle('alarm:get', () => state());
  host.handle('alarm:save', (alarms: unknown, keepAwake: unknown) => {
    schedule.set(alarms, keepAwake, now());
    changed();
    return state();
  });
  host.listen('alarm:snooze', () => { if (schedule.snooze(now())) changed(); });
  host.listen('alarm:stop', () => { schedule.stop(); changed(); });
  host.listen('alarm:seen', () => { schedule.missed = null; publish(); });

  const timer = setInterval(tick, 1000);
  const woke = () => tick();
  powerMonitor.on('resume', woke);
  setTimeout(tick, 0);

  return {
    exportData: () => ({ alarms: structuredClone(store.data.alarms), keepAwake: store.data.keepAwake }),
    importData(data) {
      const backup = data as { alarms?: unknown; keepAwake?: unknown } | undefined;
      if (!Array.isArray(backup?.alarms)) return;
      const list = backup.alarms.map((a: { days?: unknown[] }) => (a?.days?.length ? a : { ...a, enabled: false }));
      schedule.set(list, backup.keepAwake, now());
      changed();
    },

    trayItems() {
      const next = schedule.next();
      if (schedule.ringing) {
        return [
          { label: 'Snooze the alarm', click: () => { if (schedule.snooze(now())) changed(); } },
          { label: 'Stop the alarm', click: () => { schedule.stop(); changed(); } },
          { type: 'separator' },
        ];
      }
      if (!next) return [];
      const when = new Date(next.at);
      const day = when.toLocaleDateString(undefined, { weekday: 'short' });
      return [{ label: `${next.snoozed ? 'Snoozing until' : 'Alarm'} ${day} ${at(when.getHours(), when.getMinutes())}`, enabled: false }, { type: 'separator' }];
    },

    confirmKeep(window) {
      const next = schedule.next();
      if (!next || next.at - now() > AWAKE_BEFORE) return false;
      const when = new Date(next.at);
      return dialog.showMessageBoxSync(window, {
        type: 'question',
        title: 'Nocturne',
        message: `Your ${at(when.getHours(), when.getMinutes())} alarm needs Nocturne running`,
        detail: 'Kept in the tray it still rings. If you quit, it won’t.',
        buttons: ['Keep in the tray', 'Quit anyway'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }) === 0;
    },

    dispose() {
      clearInterval(timer);
      powerMonitor.removeListener('resume', woke);
      awake = hold(awake, 'prevent-app-suspension', false);
      screen = hold(screen, 'prevent-display-sleep', false);
      store.flush();
    },
  };
}
