import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarPlus, Flame, Heart, ListMusic, Music2, Search, Shuffle, Sparkles } from 'lucide-react';
import type { AlarmSource } from '../../../shared/alarm';
import { BUILT_IN_SMART, fold } from '../../lib/catalog';
import { useLibrary } from '../../state/library';
import { useCurrentTrack } from '../../state/player';
import { Art } from '../common';

export interface Choice {
  source: AlarmSource;
  name: string;
  detail: string;
  art: string[];
  icon?: ReactNode;
  label: string;
}

export const sameSource = (a: AlarmSource, b: AlarmSource) => JSON.stringify(a) === JSON.stringify(b);

export function useChoices(): (source: AlarmSource) => Choice {
  const catalog = useLibrary((s) => s.catalog);
  const tracks = useLibrary((s) => s.tracks);
  const playlists = useLibrary((s) => s.playlists);
  const smart = useLibrary((s) => s.smartPlaylists);
  return useMemo(() => (source: AlarmSource): Choice => {
    const make = (name: string, detail: string, art: (string | null | undefined)[], icon?: ReactNode): Choice => ({
      source, name, detail, icon, label: name, art: [...new Set(art.filter((a): a is string => Boolean(a)))].slice(0, 4),
    });
    const gone = () => make('No longer there', 'Shuffles your music instead', [], <Shuffle />);
    if (source.kind === 'shuffle') return make('Shuffle everything', 'A different morning every time', [], <Shuffle />);
    if (source.kind === 'liked') return make('Liked songs', 'Shuffled', [], <Heart />);
    if (source.kind === 'playlist') {
      const list = playlists.find((p) => p.id === source.id);
      return list ? make(list.name, 'Playlist, in order', list.trackIds.slice(0, 40).map((id) => tracks.get(id)?.artId), <ListMusic />) : gone();
    }
    if (source.kind === 'smart') {
      const list = [...BUILT_IN_SMART, ...smart].find((p) => p.id === source.id);
      const icon = source.id === 'builtin:top' ? <Flame /> : source.id === 'builtin:recent' ? <CalendarPlus /> : <Sparkles />;
      return list ? make(list.name, 'Smart playlist', [], icon) : gone();
    }
    if (source.kind === 'album') {
      const album = catalog.albumByKey.get(source.key);
      return album ? make(album.title, album.artist, [album.artId], <Music2 />) : gone();
    }
    if (source.kind === 'artist') {
      const artist = catalog.artistByName.get(source.name);
      return artist ? make(artist.name, 'Artist, shuffled', [artist.artId], <Music2 />) : gone();
    }
    const track = tracks.get(source.id);
    return track ? make(track.title, `${track.artist}, then songs like it`, [track.artId], <Music2 />) : gone();
  }, [catalog, tracks, playlists, smart]);
}

export function Tile({ choice }: { choice: Choice }) {
  const [first] = choice.art;
  return (
    <span className={`source-face k-${choice.source.kind} ${first ? '' : 'is-plain'}`}>
      {choice.art.length >= 4 ? (
        <span className="source-quad">{choice.art.map((a) => <Art key={a} artId={a} size={160} />)}</span>
      ) : first ? (
        <Art artId={first} label={choice.name} size={200} kind={choice.source.kind === 'artist' ? 'artist' : 'album'} />
      ) : choice.icon}
    </span>
  );
}

export function SourcePicker({ value, onPick }: { value: AlarmSource; onPick: (source: AlarmSource) => void }) {
  const describe = useChoices();
  const catalog = useLibrary((s) => s.catalog);
  const playlists = useLibrary((s) => s.playlists);
  const current = useCurrentTrack();
  const [query, setQuery] = useState('');
  const row = useRef<HTMLDivElement>(null);

  const sources = useMemo(() => {
    const words = fold(query.trim());
    if (words) {
      const has = (...text: string[]) => fold(text.join(' ')).includes(words);
      return [
        ...playlists.filter((p) => has(p.name)).map((p): AlarmSource => ({ kind: 'playlist', id: p.id })),
        ...catalog.albums.filter((a) => has(a.title, a.artist)).slice(0, 12).map((a): AlarmSource => ({ kind: 'album', key: a.key })),
        ...catalog.artists.filter((a) => has(a.name)).slice(0, 8).map((a): AlarmSource => ({ kind: 'artist', name: a.name })),
        ...catalog.all.filter((t) => has(t.title, t.artist)).slice(0, 8).map((t): AlarmSource => ({ kind: 'track', id: t.id })),
      ];
    }
    const list: AlarmSource[] = [
      { kind: 'shuffle' },
      { kind: 'liked' },
      ...(current?.path ? [{ kind: 'track', id: current.id } as AlarmSource] : []),
      ...playlists.map((p): AlarmSource => ({ kind: 'playlist', id: p.id })),
      { kind: 'smart', id: 'builtin:top' },
      { kind: 'smart', id: 'builtin:recent' },
      ...[...catalog.albums].sort((a, b) => b.addedAt - a.addedAt).slice(0, 14).map((a): AlarmSource => ({ kind: 'album', key: a.key })),
    ];
    return list.some((s) => sameSource(s, value)) ? list : [value, ...list];
  }, [query, catalog, playlists, current?.id, value]);

  const chosen = describe(value);

  useEffect(() => {
    const box = row.current;
    const tile = box?.querySelector<HTMLElement>('.source-tile.is-on');
    if (box && tile) box.scrollTo({ left: tile.offsetLeft - box.offsetLeft - (box.clientWidth - tile.offsetWidth) / 2, behavior: 'smooth' });
  }, [value, sources.length]);

  return (
    <div className="source-picker">
      <div className="source-head">
        <div title={chosen.detail}>
          <strong>{chosen.name}</strong>
          <em>{chosen.detail}</em>
        </div>
        <label className="source-search">
          <Search size={15} />
          <input type="text" value={query} placeholder="Find" aria-label="Find music to wake up to" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div
        ref={row}
        className="source-row"
        role="radiogroup"
        aria-label="What to play"
        onWheel={(e) => { if (row.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) row.current.scrollLeft += e.deltaY; }}
      >
        {sources.map((source) => {
          const choice = describe(source);
          const on = sameSource(source, value);
          return (
            <button
              key={JSON.stringify(source)}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={choice.label}
              title={`${choice.name} · ${choice.detail}`}
              className={`source-tile ${on ? 'is-on' : ''}`}
              onClick={() => { onPick(source); setQuery(''); }}
            >
              <Tile choice={choice} />
            </button>
          );
        })}
        {!sources.length && <span className="source-none">Nothing by that name</span>}
      </div>
    </div>
  );
}
