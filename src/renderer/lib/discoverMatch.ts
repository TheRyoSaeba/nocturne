import type { Track } from '../../shared/types';
import { fold, matchSong, stripExtras } from '../../main/online/match';

export type Finder = (title: string, artist: string) => Track | undefined;

const nameOf = (title: string) => fold(stripExtras(title));

export function libraryFinder(tracks: Track[]): Finder {
  const byTitle = new Map<string, Track[]>();
  for (const track of tracks) {
    if (track.missing) continue;
    const name = nameOf(track.title);
    if (!name) continue;
    const list = byTitle.get(name);
    if (list) list.push(track);
    else byTitle.set(name, [track]);
  }
  const found = new Map<string, Track | undefined>();
  return (title, artist) => {
    const asked = `${title}\n${artist}`;
    if (found.has(asked)) return found.get(asked);
    let best: Track | undefined;
    let score = 0.8;
    for (const track of byTitle.get(nameOf(title)) ?? []) {
      const match = matchSong({ title, artist }, { title: track.title, artist: track.artist });
      if (match.accept && match.score >= score) {
        best = track;
        score = match.score;
      }
    }
    found.set(asked, best);
    return best;
  };
}
