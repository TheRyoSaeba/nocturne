import { dayKey, summarizeListening, type HistoryTrack, type PlayRecord, type Ranked } from './organize';

export interface Period {
  year: number;
  month: number | null;
}

export type Persona = 'night' | 'morning' | 'day' | 'evening';

export interface Recap {
  period: Period;
  ongoing: boolean;
  seconds: number;
  plays: number;
  songs: number;
  artists: Ranked[];
  albums: Ranked[];
  tracks: Ranked[];
  hours: number[];
  days: number[];
  daysListened: number;
  streak: { length: number; from: number };
  bestDay: { index: number; seconds: number };
  persona: Persona;
  peakHour: number;
  discoveries: { count: number; top: Ranked[] } | null;
}

export type SlideKind =
  | 'cover' | 'minutes' | 'artist' | 'artists' | 'songs' | 'albums' | 'clock' | 'streak' | 'new' | 'summary' | 'quiet';

export function periodRange({ year, month }: Period): [number, number] {
  const from = new Date(year, month ?? 0, 1);
  const to = month === null ? new Date(year + 1, 0, 1) : new Date(year, month + 1, 1);
  return [from.getTime(), to.getTime()];
}

export const samePeriod = (a: Period, b: Period) => a.year === b.year && a.month === b.month;

export function periodsWithData(plays: readonly PlayRecord[], monthly: boolean, now: number): Period[] {
  const found = new Map<number, Period>();
  const add = (time: number) => {
    const d = new Date(time);
    const period = { year: d.getFullYear(), month: monthly ? d.getMonth() : null };
    found.set(period.year * 12 + (period.month ?? 0), period);
  };
  for (const p of plays) add(p.at);
  add(now);
  return [...found].sort((a, b) => a[0] - b[0]).map(([, period]) => period);
}

function personaOf(hours: number[]): Persona {
  const sum = (from: number, to: number) => {
    let total = 0;
    for (let h = from; h < to; h++) total += hours[h % 24];
    return total;
  };
  const parts: [Persona, number][] = [
    ['morning', sum(5, 11) / 6], ['day', sum(11, 17) / 6], ['evening', sum(17, 22) / 5], ['night', sum(22, 29) / 7],
  ];
  return parts.sort((a, b) => b[1] - a[1])[0][0];
}

export function buildRecap(
  all: readonly PlayRecord[],
  lookup: (id: string) => HistoryTrack | undefined,
  period: Period,
  now: number,
): Recap {
  const [from, to] = periodRange(period);
  const plays = all.filter((p) => p.at >= from && p.at < to);
  const summary = summarizeListening(plays, lookup);

  const index = new Map<string, number>();
  const days: number[] = [];
  for (const d = new Date(from); d.getTime() < to; d.setDate(d.getDate() + 1)) {
    index.set(dayKey(d.getTime()), days.length);
    days.push(0);
  }
  for (const p of plays) {
    const i = index.get(dayKey(p.at));
    if (i !== undefined) days[i] += p.seconds;
  }

  let run = 0;
  let streak = { length: 0, from: 0 };
  let bestDay = { index: 0, seconds: 0 };
  days.forEach((seconds, i) => {
    run = seconds > 0 ? run + 1 : 0;
    if (run > streak.length) streak = { length: run, from: i - run + 1 };
    if (seconds > bestDay.seconds) bestDay = { index: i, seconds };
  });

  let discoveries: Recap['discoveries'] = null;
  if (all.some((p) => p.at < from)) {
    const before = new Set(all.filter((p) => p.at < from).map((p) => p.id));
    const fresh = summary.tracks.filter((t) => !before.has(t.key));
    discoveries = { count: fresh.length, top: fresh.slice(0, 7) };
  }

  return {
    period,
    ongoing: now >= from && now < to,
    seconds: summary.seconds,
    plays: summary.plays,
    songs: summary.songs,
    artists: summary.artists,
    albums: summary.albums,
    tracks: summary.tracks,
    hours: summary.hours,
    days,
    daysListened: days.filter((s) => s > 0).length,
    streak,
    bestDay,
    persona: personaOf(summary.hours),
    peakHour: summary.hours.indexOf(Math.max(...summary.hours)),
    discoveries,
  };
}

export const isThin = (r: Recap) => r.tracks.length < 3 || r.seconds < 600;

export function deckFor(r: Recap): SlideKind[] {
  if (!r.tracks.length) return ['quiet'];
  if (isThin(r)) return ['cover', 'minutes', 'songs', 'clock', 'summary'];
  const deck: (SlideKind | false)[] = [
    'cover',
    'minutes',
    r.artists.length >= 1 && 'artist',
    r.artists.length >= 3 && 'artists',
    'songs',
    r.albums.length >= 3 && 'albums',
    'clock',
    r.daysListened >= 2 && 'streak',
    Boolean(r.discoveries && r.discoveries.count >= 3) && 'new',
    'summary',
  ];
  return deck.filter((s): s is SlideKind => Boolean(s));
}
