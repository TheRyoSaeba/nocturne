import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft, Compass, Copy, Disc3, LayoutGrid, ListMusic, Minus, Music2, Search, Settings, Square, UsersRound, X,
} from 'lucide-react';
import { Orbit } from 'lucide-react';
import { search } from '../lib/catalog';
import { useLibrary } from '../state/library';
import { CastDockButton } from './CastPanel';
import { AlarmDockButton } from './alarm/AlarmHost';
import { playTracks } from '../state/player';
import { go, goBack, setQuery, useUi, type Route } from '../state/ui';

export function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => window.nocturne.onMaximized(setMaximized), []);
  return (
    <div className="window-buttons">
      <button type="button" aria-label="Minimize" onClick={() => window.nocturne.windowControl('minimize')}><Minus size={15} /></button>
      <button type="button" aria-label={maximized ? 'Restore' : 'Maximize'} onClick={() => window.nocturne.windowControl('maximize')}>
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button type="button" aria-label="Close" className="is-close" onClick={() => window.nocturne.windowControl('close')}><X size={16} /></button>
    </div>
  );
}

const SECTIONS: { label: string; icon: typeof Disc3; route: Route; covers: Route['name'][] }[] = [
  { label: 'Listen', icon: Disc3, route: { name: 'home' }, covers: ['home', 'stats'] },
  { label: 'Map', icon: Orbit, route: { name: 'map' }, covers: ['map'] },
  { label: 'Albums', icon: LayoutGrid, route: { name: 'albums' }, covers: ['albums', 'album', 'genres', 'genre', 'folders', 'collections', 'collection', 'tidy'] },
  { label: 'Artists', icon: UsersRound, route: { name: 'artists' }, covers: ['artists', 'artist'] },
  { label: 'Songs', icon: Music2, route: { name: 'songs' }, covers: ['songs'] },
  { label: 'Playlists', icon: ListMusic, route: { name: 'playlists' }, covers: ['playlists', 'playlist', 'smart', 'favorites'] },
  { label: 'Discover', icon: Compass, route: { name: 'discover' }, covers: ['discover'] },
];

function openBestMatch(query: string): void {
  const results = search(useLibrary.getState().catalog, query);
  if (results.tracks.length) void playTracks(results.tracks.map((t) => t.id), 0, { shuffle: false });
  else if (results.albums.length) go({ name: 'album', key: results.albums[0].key });
  else if (results.artists.length) go({ name: 'artist', artist: results.artists[0].name });
}

function SearchBox() {
  const query = useUi((s) => s.query);
  const open = useUi((s) => s.searchOpen);
  const input = useRef<HTMLInputElement>(null);
  const expanded = open || Boolean(query);

  useEffect(() => {
    if (open) input.current?.select();
  }, [open]);

  return (
    <div className={`dock-search ${expanded ? 'is-open' : ''}`}>
      <button
        type="button"
        className="dock-btn"
        aria-label="Search (Ctrl+F)"
        data-tip="Search · Ctrl F"
        onClick={() => { useUi.setState({ searchOpen: true }); input.current?.focus(); }}
      >
        <Search size={19} />
      </button>
      <input
        ref={input}
        id="search-input"
        type="text"
        aria-label="Search your music"
        placeholder="Search"
        spellCheck={false}
        autoComplete="off"
        tabIndex={expanded ? 0 : -1}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => useUi.setState({ searchOpen: true })}
        onBlur={() => useUi.setState({ searchOpen: false })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && query.trim()) openBestMatch(query);
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          setQuery('');
          input.current?.blur();
        }}
      />
      {query && (
        <button type="button" className="dock-clear" aria-label="Clear search" onPointerDown={(e) => e.preventDefault()} onClick={() => setQuery('')}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function Nav() {
  const route = useUi((s) => s.route.name);
  const canBack = useUi((s) => s.back.length > 0);
  const scanning = useLibrary((s) => s.scan.scanning);
  const progress = useLibrary((s) => (s.scan.found ? s.scan.processed / s.scan.found : 0));

  return (
    <>
      <div className="drag-strip" />
      {canBack && (
        <button type="button" className="back glass" aria-label="Back (Alt+←)" title="Back (Alt+←)" onClick={goBack}>
          <ChevronLeft size={20} />
        </button>
      )}
      <nav className="dock glass" aria-label="Sections">
        {SECTIONS.map(({ label, icon: Icon, route: to, covers }) => (
          <button key={label} type="button" className={`dock-btn ${covers.includes(route) ? 'is-on' : ''}`} aria-label={label} data-tip={label} onClick={() => go(to)}>
            <Icon size={19} />
            <span className="dock-label" aria-hidden>{label}</span>
          </button>
        ))}
        <i className="dock-rule" />
        <SearchBox />
        <CastDockButton />
        <AlarmDockButton />
        <button type="button" className={`dock-btn ${route === 'settings' ? 'is-on' : ''}`} aria-label="Settings (Ctrl+,)" data-tip="Settings · Ctrl ," onClick={() => go({ name: 'settings' })}>
          <Settings size={19} />
          <span className="dock-label" aria-hidden>Settings</span>
        </button>
        {scanning && <span className="dock-progress" role="progressbar" aria-label="Reading your music" style={{ width: `${Math.max(8, progress * 88)}%` }} />}
      </nav>
      <div className="window-corner"><WindowButtons /></div>
    </>
  );
}
