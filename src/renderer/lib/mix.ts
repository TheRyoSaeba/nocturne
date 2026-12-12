import type { Track, TrackStats } from '../../shared/types';

export function spreadBy<T>(items: T[], key: (item: T) => string): T[] {
  const out = [...items];
  for (let i = 1; i < out.length; i++) {
    const previous = key(out[i - 1]);
    if (key(out[i]) !== previous) continue;
    for (let j = i + 1; j < Math.min(out.length, i + 40); j++) {
      if (key(out[j]) !== previous) {
        [out[i], out[j]] = [out[j], out[i]];
        break;
      }
    }
  }
  return out;
}

export function radio(
  seed: Track,
  tracks: Track[],
  stats: Record<string, TrackStats>,
  length = 50,
  random: () => number = Math.random,
  now = Date.now(),
): Track[] {
  const genres = new Set(seed.genres.map((g) => g.toLowerCase()));
  const score = (t: Track): number => {
    let value = random() * 3;
    if (t.genres.some((g) => genres.has(g.toLowerCase()))) value += 4;
    if (t.artist === seed.artist) value += 2.5;
    if (t.albumKey === seed.albumKey) value += 0.5;
    if (seed.year && t.year) value += 2 / (1 + Math.abs(seed.year - t.year) / 4);
    const s = stats[t.id];
    if (s?.favorite) value += 1;
    value += (s?.rating ?? 0) * 0.2;
    if (s?.skipCount && s.skipCount > s.playCount) value -= 1.5;
    if (s?.lastPlayedAt && now - s.lastPlayedAt < 3_600_000) value -= 3;
    return value;
  };
  const picked = tracks
    .filter((t) => t.id !== seed.id && !t.missing)
    .map((t) => ({ t, s: score(t) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, length - 1)
    .map((x) => x.t);
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.max(0, i - Math.floor(random() * 6));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  return spreadBy([seed, ...picked], (t) => t.artist);
}
