export type AlarmSource =
  | { kind: 'shuffle' }
  | { kind: 'liked' }
  | { kind: 'playlist'; id: string }
  | { kind: 'smart'; id: string }
  | { kind: 'album'; key: string }
  | { kind: 'artist'; name: string }
  | { kind: 'track'; id: string };

export interface Alarm {
  id: string;
  enabled: boolean;
  hour: number;
  minute: number;
  days: number[];
  source: AlarmSource;
  volume: number;
  fade: number;
  snooze: number;
}

export interface AlarmData {
  alarms: Alarm[];
  keepAwake: boolean;
  due: Record<string, number>;
  snoozed: { id: string; until: number } | null;
}

export interface AlarmState {
  alarms: Alarm[];
  keepAwake: boolean;
  next: { id: string; at: number; snoozed: boolean } | null;
  ringing: { id: string; since: number } | null;
  missed: { id: string; at: number } | null;
  holding: boolean;
  now: number;
}

export interface AlarmApi {
  get(): Promise<AlarmState>;
  onState(callback: (state: AlarmState) => void): () => void;
  save(alarms: Alarm[], keepAwake: boolean): Promise<AlarmState>;
  snooze(): void;
  stop(): void;
  seen(): void;
}

export const GRACE = 10 * 60_000;
export const RING_LIMIT = 30 * 60_000;
export const AWAKE_BEFORE = 12 * 3_600_000;

export const FADES = [30, 60, 180, 300];
export const SNOOZES = [5, 9, 15];

export type AlarmEvent =
  | { type: 'ring'; id: string }
  | { type: 'missed'; id: string; at: number }
  | { type: 'gaveUp'; id: string };

export function nextFire(alarm: Pick<Alarm, 'hour' | 'minute' | 'days'>, after: number): number {
  for (let ahead = 0; ahead <= 8; ahead++) {
    const date = new Date(after);
    date.setDate(date.getDate() + ahead);
    date.setHours(alarm.hour, alarm.minute, 0, 0);
    if (date.getTime() <= after) continue;
    if (!alarm.days.length || alarm.days.includes(date.getDay())) return date.getTime();
  }
  return after + 86_400_000;
}

const whole = (v: unknown, lo: number, hi: number, fallback: number) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback);
const text = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 500 ? v : null);

function cleanSource(v: unknown): AlarmSource {
  const s = (typeof v === 'object' && v ? v : {}) as Record<string, unknown>;
  if (s.kind === 'liked') return { kind: 'liked' };
  if ((s.kind === 'playlist' || s.kind === 'smart' || s.kind === 'track') && text(s.id)) return { kind: s.kind, id: text(s.id)! };
  if (s.kind === 'album' && text(s.key)) return { kind: 'album', key: text(s.key)! };
  if (s.kind === 'artist' && text(s.name)) return { kind: 'artist', name: text(s.name)! };
  return { kind: 'shuffle' };
}

export function cleanAlarm(v: unknown): Alarm | null {
  if (typeof v !== 'object' || !v) return null;
  const a = v as Record<string, unknown>;
  const id = text(a.id);
  if (!id || id === '__proto__' || typeof a.hour !== 'number' || typeof a.minute !== 'number') return null;
  const days = Array.isArray(a.days) ? [...new Set(a.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  return {
    id,
    enabled: a.enabled === true,
    hour: whole(a.hour, 0, 23, 7),
    minute: whole(a.minute, 0, 59, 0),
    days,
    source: cleanSource(a.source),
    volume: typeof a.volume === 'number' && Number.isFinite(a.volume) ? Math.min(1, Math.max(0.05, a.volume)) : 0.7,
    fade: whole(a.fade, 5, 900, 60),
    snooze: whole(a.snooze, 1, 60, 9),
  };
}

const timing = (a: Alarm) => `${a.enabled}/${a.hour}:${a.minute}/${a.days.join('')}`;

export function emptyData(): AlarmData {
  return { alarms: [], keepAwake: true, due: {}, snoozed: null };
}

export class Schedule {
  ringing: { id: string; since: number } | null = null;
  missed: { id: string; at: number } | null = null;
  readonly data: AlarmData;

  constructor(stored: Partial<AlarmData> | null | undefined) {
    const alarms = (Array.isArray(stored?.alarms) ? stored.alarms : []).map(cleanAlarm).filter((a) => a !== null);
    const due: Record<string, number> = {};
    for (const a of alarms) {
      const at = stored?.due?.[a.id];
      if (a.enabled && typeof at === 'number' && Number.isFinite(at)) due[a.id] = at;
    }
    const snoozed = stored?.snoozed;
    this.data = {
      alarms,
      keepAwake: stored?.keepAwake !== false,
      due,
      snoozed: snoozed && typeof snoozed.until === 'number' && alarms.some((a) => a.id === snoozed.id) ? snoozed : null,
    };
  }

  alarm(id: string): Alarm | undefined {
    return this.data.alarms.find((a) => a.id === id);
  }

  set(list: unknown, keepAwake: unknown, now: number): void {
    const before = new Map(this.data.alarms.map((a) => [a.id, timing(a)]));
    const alarms = (Array.isArray(list) ? list.slice(0, 50) : []).map(cleanAlarm).filter((a) => a !== null);
    const due: Record<string, number> = {};
    for (const a of alarms) {
      if (!a.enabled) continue;
      due[a.id] = before.get(a.id) === timing(a) && this.data.due[a.id] ? this.data.due[a.id] : nextFire(a, now);
    }
    const changed = (id: string) => {
      const now_ = alarms.find((a) => a.id === id);
      const then = before.get(id);
      return !now_ || (then !== undefined && then !== timing(now_) && !(then.startsWith('false') && !now_.enabled));
    };
    if (this.ringing && changed(this.ringing.id)) this.ringing = null;
    if (this.data.snoozed && changed(this.data.snoozed.id)) this.data.snoozed = null;
    if (this.missed && !alarms.some((a) => a.id === this.missed!.id)) this.missed = null;
    this.data.alarms = alarms;
    this.data.due = due;
    this.data.keepAwake = keepAwake !== false;
  }

  tick(now: number): AlarmEvent[] {
    const events: AlarmEvent[] = [];
    const ring = (id: string, at: number) => {
      if (now - at > GRACE) {
        this.missed = { id, at };
        events.push({ type: 'missed', id, at });
      } else {
        this.ringing = { id, since: now };
        this.data.snoozed = null;
        events.push({ type: 'ring', id });
      }
    };

    if (this.ringing && now - this.ringing.since > RING_LIMIT) {
      events.push({ type: 'gaveUp', id: this.ringing.id });
      this.missed = { id: this.ringing.id, at: this.ringing.since };
      this.ringing = null;
    }

    for (const alarm of this.data.alarms) {
      if (!alarm.enabled) continue;
      const due = this.data.due[alarm.id];
      if (due === undefined) {
        this.data.due[alarm.id] = nextFire(alarm, now);
        continue;
      }
      if (due > now) {
        const expected = nextFire(alarm, now);
        if (Math.abs(due - expected) > 60_000) this.data.due[alarm.id] = expected;
        continue;
      }
      if (alarm.days.length) this.data.due[alarm.id] = nextFire(alarm, now);
      else {
        alarm.enabled = false;
        delete this.data.due[alarm.id];
      }
      ring(alarm.id, due);
    }

    const snoozed = this.data.snoozed;
    if (snoozed && now >= snoozed.until) {
      this.data.snoozed = null;
      ring(snoozed.id, snoozed.until);
    }
    return events;
  }

  snooze(now: number): boolean {
    if (!this.ringing) return false;
    const alarm = this.alarm(this.ringing.id);
    this.data.snoozed = { id: this.ringing.id, until: now + (alarm?.snooze ?? 9) * 60_000 };
    this.ringing = null;
    return true;
  }

  stop(): void {
    this.ringing = null;
    this.data.snoozed = null;
  }

  next(): AlarmState['next'] {
    let next: AlarmState['next'] = this.data.snoozed
      ? { id: this.data.snoozed.id, at: this.data.snoozed.until, snoozed: true }
      : null;
    for (const [id, at] of Object.entries(this.data.due)) {
      if (!next || at < next.at) next = { id, at, snoozed: false };
    }
    return next;
  }

  wantsAwake(now: number): boolean {
    if (this.ringing || this.data.snoozed) return true;
    const next = this.next();
    return this.data.keepAwake && next !== null && next.at - now <= AWAKE_BEFORE;
  }
}
