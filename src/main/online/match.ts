export interface Wanted {
  title: string;
  artist: string;
  album?: string;
  duration?: number | null;
}

export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '');
}

export function stripExtras(text: string): string {
  const stripped = text
    .replace(/\s*[([{【（][^()[\]{}【】（）]*[)\]}】）]/g, ' ')
    .replace(/\s+[-–—]\s+[^-–—]*\b(remaster(ed)?|version|edit|mix|mono|stereo|live|single|deluxe|edition|bonus)\b.*$/i, '')
    .replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .trim();
  return stripped || text;
}

function pairs(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const seen = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const pair = a.slice(i, i + 2);
    seen.set(pair, (seen.get(pair) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const pair = b.slice(i, i + 2);
    const left = seen.get(pair) ?? 0;
    if (left) {
      seen.set(pair, left - 1);
      shared++;
    }
  }
  return (2 * shared) / (a.length + b.length - 2);
}

export function similarity(a: string, b: string): number {
  const x = fold(a);
  const y = fold(b);
  if (!x || !y) return 0;
  if (x === y || x.replace(/ /g, '') === y.replace(/ /g, '')) return 1;
  return Math.min(0.97, pairs(x, y));
}

export const titleSimilarity = (a: string, b: string) =>
  Math.max(similarity(a, b), similarity(stripExtras(a), stripExtras(b)) * 0.98);

const PARTS = /\s*(?:[,;/×、]|&|\+|\band\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b|\bvs\.?)\s*/i;

export function artistSimilarity(wanted: string, found: string): number {
  const whole = similarity(wanted, found);
  const mine = wanted.split(PARTS).filter(Boolean);
  const theirs = found.split(PARTS).filter(Boolean);
  let part = 0;
  for (const b of theirs) part = Math.max(part, similarity(mine[0] ?? wanted, b));
  return Math.max(whole, part * 0.95);
}

const VERSIONS = ['live', 'remix', 'acoustic', 'instrumental', 'karaoke', 'demo', 'sped up', 'slowed', 'unplugged', 'orchestral', 'cover', 'drumless', 'a cappella', 'acapella'];

function versions(title: string): Set<string> {
  const decorations = [...title.matchAll(/[([{【（]([^)\]}】）]*)[)\]}】）]|\s[-–—]\s+(.*)$/g)]
    .map((m) => ` ${fold(m[1] ?? m[2] ?? '')} `)
    .join(' ');
  return new Set(VERSIONS.filter((v) => decorations.includes(` ${v} `)));
}

const IMITATION = /\b(karaoke|tribute|lullaby|lullabies|cover band|made famous|in the style of|originally performed|performs|8 bit|ringtone)\b/i;

export const imitates = (wanted: string, found: string) => IMITATION.test(found) && !IMITATION.test(wanted);

export const UNKNOWN_ARTIST = 'Unknown Artist';
export const known = (artist: string) => Boolean(artist) && artist !== UNKNOWN_ARTIST;

export function durationGap(a: number | null | undefined, b: number | null | undefined): number | null {
  return a && b ? Math.abs(a - b) : null;
}

export interface Match {
  score: number;
  accept: boolean;
  timingFits: boolean;
}

export function matchSong(wanted: Wanted, found: Wanted): Match {
  const title = titleSimilarity(wanted.title, found.title);
  const artist = known(wanted.artist) ? artistSimilarity(wanted.artist, found.artist) : 0.5;
  const gap = durationGap(wanted.duration, found.duration);
  const length = gap === null ? 0.6 : gap <= 2.5 ? 1 : gap <= 5 ? 0.85 : gap <= 10 ? 0.5 : gap <= 30 ? 0.15 : 0;
  let score = 0.5 * title + 0.3 * artist + 0.2 * length;
  if (wanted.album && found.album) score += 0.03 * titleSimilarity(wanted.album, found.album);

  const mine = versions(wanted.title);
  const theirs = versions(found.title);
  const differing = [...VERSIONS].filter((v) => mine.has(v) !== theirs.has(v)).length;
  if (differing) score -= 0.2;
  if (imitates(`${wanted.artist} ${wanted.title}`, `${found.artist} ${found.title} ${found.album ?? ''}`)) score -= 0.35;

  score = Math.max(0, Math.min(1, score));
  return {
    score,
    accept: title >= 0.72 && artist >= (known(wanted.artist) ? 0.6 : 0.5) && score >= 0.72,
    timingFits: gap === null || gap <= 8,
  };
}

export function matchAlbum(wanted: { album: string; artist: string }, found: { album: string; artist: string }): { score: number; sure: boolean } {
  const album = titleSimilarity(wanted.album, found.album);
  const artist = wanted.artist ? artistSimilarity(wanted.artist, found.artist) : 0.6;
  let score = 0.6 * album + 0.4 * artist;
  if (imitates(`${wanted.artist} ${wanted.album}`, `${found.artist} ${found.album}`)) score -= 0.4;
  const sure = score >= 0.85 && album >= (wanted.artist ? 0.9 : 0.99) && (!wanted.artist || artist >= 0.85);
  return { score: Math.max(0, Math.min(1, score)), sure };
}
