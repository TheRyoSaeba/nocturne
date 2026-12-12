import { useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowDownUp, AudioLines, ChartColumn, ChevronRight, CircleDashed, Clock, Disc3, FileAudio, Folder, FolderPlus,
  FolderTree, FunnelX, Gem, Grid2x2, Grid3x3, Heart, History, Import, Layers, Music2, Pencil, Plus, Sparkles, Tags,
  TrendingUp, Undo2, UsersRound, WandSparkles, Zap,
} from 'lucide-react';
import { qualityOf } from '../../shared/organize';
import type { SortKey, Track, TrackStats } from '../../shared/types';
import { Card, PlayButtons, Round, Section, Tile } from '../components/Cards';
import { openFiles } from '../components/CommandPalette';
import { MissingCovers } from '../components/ArtworkPicker';
import { Art, Empty, Slider } from '../components/common';
import { TrackList, type ListSort } from '../components/TrackList';
import {
  BUILT_IN_SMART, compareAlbumOrder, compareNames, compareText, fold, sortName, sortTracks, type Album,
} from '../lib/catalog';
import { plural } from '../lib/format';
import { useLibrary } from '../state/library';
import { isRemoteId } from '../lib/remote';
import { addToPlaylist, importPlaylist, playlistMenu, promptNewPlaylist } from '../state/menus';
import { goOrganize, openTidy, resolveAlbums, useOrganize } from '../state/organize';
import { go, openDialog, openMenu, type MenuItem } from '../state/ui';
import { CollectionShelf } from './Collections';
import '../styles/organize.css';

const AddFolder = ({ quiet = false }: { quiet?: boolean }) => (
  <button type="button" className={`btn ${quiet ? 'is-glass' : 'is-primary'}`} onClick={() => void window.nocturne.pickFolders()}>
    <FolderPlus size={16} /> Add folder
  </button>
);

export function NoMusic() {
  const scanning = useLibrary((s) => s.scan.scanning);
  const removed = useOrganize((s) => s.hidden.length);
  if (scanning) return <Empty icon={<Disc3 size={44} strokeWidth={1.2} className="spin" />} title="Reading your music…" />;
  return (
    <Empty icon={<Disc3 size={44} strokeWidth={1.2} />} title={removed ? 'Every song has been removed' : 'No music yet'}>
      <p className="org-say">{removed ? 'The files are still on your disk.' : 'Add a folder of music, or drag one onto this window.'}</p>
      <div className="org-choices">
        {removed > 0 && (
          <button type="button" className="btn is-primary" onClick={() => openTidy('hidden')}><Undo2 size={16} /> See removed songs</button>
        )}
        <AddFolder quiet={removed > 0} />
        <button type="button" className="btn is-glass" onClick={() => void openFiles()}><FileAudio size={16} /> Open files</button>
      </div>
    </Empty>
  );
}

export function Tool({ icon, active, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode; active?: boolean }) {
  return (
    <button type="button" className={`org-tool ${active ? 'is-active' : ''}`} {...rest}>
      {icon}
      <span>{children}</span>
    </button>
  );
}

const StatsTool = () => <Tool icon={<ChartColumn size={16} />} title="What you listen to" onClick={() => goOrganize({ name: 'stats' })}>Stats</Tool>;
const TidyTool = () => (
  <Tool icon={<WandSparkles size={16} />} title="Duplicates, missing info, removed songs and backups" onClick={() => openTidy(useOrganize.getState().tidy.tab)}>
    Tidy
  </Tool>
);

type Browse = 'albums' | 'collections' | 'genres' | 'folders';
const BROWSE: [Browse, string][] = [['albums', 'Albums'], ['collections', 'Collections'], ['genres', 'Genres'], ['folders', 'Folders']];

export function BrowseHeading({ active, count, children }: { active: Browse; count?: number; children?: ReactNode }) {
  return (
    <header className="heading org-browse">
      <nav aria-label="Browse by">
        {BROWSE.map(([id, label]) => (id === active ? (
          <h1 key={id} aria-current="page">
            {label}
            {count !== undefined && <em>{count.toLocaleString()}</em>}
          </h1>
        ) : (
          <button type="button" key={id} onClick={() => (id === 'collections' ? goOrganize({ name: 'collections' }) : go({ name: id }))}>
            {label}
          </button>
        )))}
      </nav>
      <div className="heading-tools">{children}</div>
    </header>
  );
}

function useRemembered<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '') as T;
    } catch {
      return initial;
    }
  });
  return [value, (next: T) => { setValue(next); localStorage.setItem(key, JSON.stringify(next)); }];
}

export function Heading({ title, count, children }: { title: string; count?: number; children?: ReactNode }) {
  return (
    <header className="heading">
      <h1>{title}</h1>
      {count !== undefined && <em>{count.toLocaleString()}</em>}
      <div className="heading-tools">{children}</div>
    </header>
  );
}

type AlbumSort = 'artist' | 'title' | 'year' | 'added';
const ALBUM_SORTS: [AlbumSort, string][] = [['artist', 'Artist'], ['title', 'Title'], ['year', 'Year'], ['added', 'Recently added']];

type Group = 'none' | 'artist' | 'year' | 'decade' | 'genre';
const GROUPS: [Group, string][] = [['none', 'No groups'], ['artist', 'Artist initial'], ['year', 'Year'], ['decade', 'Decade'], ['genre', 'Genre']];

type Filter = 'hires' | 'lossless' | 'liked' | 'unplayed';
const FILTERS: { id: Filter; label: string; hint: string; icon: typeof Gem }[] = [
  { id: 'hires', label: 'Hi-Res', hint: 'Lossless above CD quality', icon: Gem },
  { id: 'lossless', label: 'Lossless', hint: 'Albums with every song lossless', icon: AudioLines },
  { id: 'liked', label: 'Liked', hint: 'Albums you like', icon: Heart },
  { id: 'unplayed', label: 'Unplayed', hint: 'Albums you haven’t played', icon: CircleDashed },
];
let keptFilters: Filter[] = [];

function passes(album: Album, filter: Filter, stats: Record<string, TrackStats>, liked: Set<string>): boolean {
  switch (filter) {
    case 'hires': return album.lossless && album.tracks.some((t) => qualityOf(t) === 'hires');
    case 'lossless': return album.lossless;
    case 'liked': return liked.has(album.key) || album.tracks.every((t) => stats[t.id]?.favorite);
    case 'unplayed': return album.tracks.every((t) => !stats[t.id]?.playCount);
  }
}

function genreOf(album: Album): string {
  const counts = new Map<string, number>();
  for (const track of album.tracks) {
    for (const genre of track.genres) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

function groupAlbums(albums: Album[], group: Exclude<Group, 'none'>): [string, Album[]][] {
  const shelves = new Map<string, { label: string; albums: Album[] }>();
  for (const album of albums) {
    let label = '';
    if (group === 'artist') label = initial(album.artist);
    else if (group === 'genre') label = genreOf(album);
    else if (album.year) label = group === 'year' ? String(album.year) : `${Math.floor(album.year / 10) * 10}s`;
    const key = label.toLowerCase();
    const shelf = shelves.get(key);
    if (shelf) shelf.albums.push(album);
    else shelves.set(key, { label, albums: [album] });
  }
  const unknown = (label: string) => label === '' || label === '#';
  const newestFirst = group === 'year' || group === 'decade';
  return [...shelves.values()]
    .sort((a, b) => Number(unknown(a.label)) - Number(unknown(b.label))
      || (newestFirst ? compareText(b.label, a.label) : compareText(a.label, b.label)))
    .map((s) => [s.label || (group === 'genre' ? 'No genre' : 'Unknown year'), s.albums]);
}

export function Albums() {
  const albums = useLibrary((s) => s.catalog.albums);
  const catalog = useLibrary((s) => s.catalog);
  const likedRefs = useOrganize((s) => s.likedAlbums);
  const [sort, setSort] = useRemembered<AlbumSort>('sort.albums', 'added');
  const [group, setGroup] = useRemembered<Group>('albums.group', 'none');
  const [size, setSize] = useRemembered('albums.size', 166);
  const [filters, setFiltersState] = useState<Filter[]>(keptFilters);
  const setFilters = (next: Filter[]) => { keptFilters = next; setFiltersState(next); };
  const stats = useLibrary((s) => (filters.includes('liked') || filters.includes('unplayed') ? s.stats : null));
  const shelves = useRef(new Map<string, HTMLElement>());

  const sorted = useMemo(() => {
    const by: Record<AlbumSort, (a: Album, b: Album) => number> = {
      title: (a, b) => compareText(a.title, b.title),
      artist: (a, b) => compareNames(a.artist, b.artist) || (a.year ?? 0) - (b.year ?? 0),
      year: (a, b) => (b.year ?? 0) - (a.year ?? 0) || compareText(a.title, b.title),
      added: (a, b) => b.addedAt - a.addedAt || compareNames(a.artist, b.artist),
    };
    return [...albums].sort(by[sort]);
  }, [albums, sort]);
  const shown = useMemo(() => {
    if (!filters.length) return sorted;
    const liked = new Set(resolveAlbums(likedRefs, catalog).map((a) => a.key));
    return sorted.filter((a) => filters.every((f) => passes(a, f, stats ?? {}, liked)));
  }, [sorted, filters, stats, likedRefs, catalog]);
  const grouped = useMemo(() => (group === 'none' ? null : groupAlbums(shown, group)), [shown, group]);
  const featured = useMemo(() => {
    const withArt = shown.filter((a) => a.artId);
    return new Set(shown.length > 5 && !filters.length ? withArt.filter((_, i) => i % 11 === 0).map((a) => a.key) : []);
  }, [shown, filters]);
  if (!albums.length) return <NoMusic />;
  const jump = (label: string) => shelves.current.get(label)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const why = filters.includes('liked') ? 'Right-click an album and choose Like album.'
    : filters.includes('hires') ? 'Hi-Res means lossless above 16-bit or 48 kHz.'
      : filters.includes('unplayed') ? 'You have heard something from each of them.'
        : 'Try another filter.';

  return (
    <div className="page org-albums" style={{ '--tile': `${size}px` } as CSSProperties}>
      <BrowseHeading active="albums" count={shown.length}>
        <MissingCovers />
        <StatsTool />
        <TidyTool />
      </BrowseHeading>
      <div className="org-bar">
        <div className="org-pills" role="group" aria-label="Show only">
          {FILTERS.map(({ id, label, hint, icon: Icon }) => {
            const on = filters.includes(id);
            return (
              <button type="button" key={id} className={on ? 'is-on' : ''} aria-pressed={on} aria-label={label} title={`${label}: ${hint}`} onClick={() => setFilters(on ? filters.filter((f) => f !== id) : [...filters, id])}>
                <Icon size={15} />
                <em>{label}</em>
              </button>
            );
          })}
        </div>
        {filters.length > 0 && <Tool icon={<FunnelX size={15} />} title="Show all albums" onClick={() => setFilters([])}>Clear</Tool>}
        <span className="org-spacer" />
        <Tool
          icon={<ArrowDownUp size={16} />}
          title="Sort albums"
          onClick={(e) => openMenu(e, ALBUM_SORTS.map(([id, label]) => ({ label, checked: id === sort, run: () => setSort(id) })))}
        >
          {ALBUM_SORTS.find(([id]) => id === sort)?.[1] ?? 'Sort'}
        </Tool>
        <Tool
          icon={<Layers size={16} />}
          active={group !== 'none'}
          title="Group albums into shelves"
          onClick={(e) => openMenu(e, GROUPS.map(([id, label]) => ({ label, checked: id === group, run: () => setGroup(id) })))}
        >
          {group === 'none' ? 'Group' : GROUPS.find(([id]) => id === group)?.[1]}
        </Tool>
        <div className="org-size" title="Cover size">
          <Grid3x3 size={14} aria-hidden />
          <Slider value={size} min={110} max={280} step={2} label="Cover size" onChange={setSize} onDoubleClick={() => setSize(166)} />
          <Grid2x2 size={16} aria-hidden />
        </div>
      </div>
      {!shown.length && (
        <Empty icon={<FunnelX size={44} strokeWidth={1.2} />} title="No albums match">
          <p className="org-say">{why}</p>
          <button type="button" className="btn is-primary" onClick={() => setFilters([])}>Show all albums</button>
        </Empty>
      )}
      {grouped ? (
        <>
          {grouped.length > 2 && (
            <nav className={group === 'artist' ? 'letters' : 'org-jump'} aria-label="Jump to group">
              {grouped.map(([label]) => <button type="button" key={label} onClick={() => jump(label)}>{label}</button>)}
            </nav>
          )}
          <div className="org-groups">
            {grouped.map(([label, list]) => (
              <section key={label} className="org-group" style={{ '--count': list.length } as CSSProperties} ref={(el) => { if (el) shelves.current.set(label, el); else shelves.current.delete(label); }}>
                <h2>{label}<em>{list.length}</em></h2>
                <div className="wall">{list.map((a) => <Tile key={a.key} album={a} />)}</div>
              </section>
            ))}
          </div>
        </>
      ) : (
        <div className="wall">{shown.map((a) => <Tile key={a.key} album={a} feature={featured.has(a.key)} />)}</div>
      )}
    </div>
  );
}

export function Artists() {
  const artists = useLibrary((s) => s.catalog.artists);
  if (!artists.length) return <NoMusic />;
  return (
    <div className="page">
      <Heading title="Artists" count={artists.length}><StatsTool /></Heading>
      <div className="circles">{artists.map((a) => <Round key={a.name} artist={a} />)}</div>
    </div>
  );
}

const SONG_SORTS: [SortKey, string][] = [
  ['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['addedAt', 'Recently added'],
  ['playCount', 'Most played'], ['duration', 'Length'], ['year', 'Year'],
];

const initial = (name: string) => {
  const c = fold(sortName(name)).charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
};

export function Songs() {
  const all = useLibrary((s) => s.catalog.all);
  const stats = useLibrary((s) => s.stats);
  const [sort, setSort] = useRemembered<ListSort>('sort.songs', { key: 'title', dir: 'asc' });
  const [focus, setFocus] = useState<{ row: number; nonce: number }>();
  const sortStats = sort.key === 'playCount' ? stats : null;
  const tracks = useMemo(
    () => sortTracks(all, sort.key as SortKey, sort.dir, sortStats ?? {}),
    [all, sort, sortStats],
  );
  const letters = useMemo(() => {
    const field = sort.key === 'title' ? 'title' : sort.key === 'artist' ? 'artist' : sort.key === 'album' ? 'album' : null;
    const first = new Map<string, number>();
    if (field) {
      tracks.forEach((t, i) => {
        const letter = initial(t[field]);
        if (!first.has(letter)) first.set(letter, i);
      });
    }
    return [...first];
  }, [tracks, sort.key]);

  if (!all.length) return <NoMusic />;
  const sortItems = (): MenuItem[] => SONG_SORTS.map(([key, label]) => ({
    label,
    checked: sort.key === key,
    run: () => setSort({ key, dir: key === 'addedAt' || key === 'playCount' || key === 'duration' ? 'desc' : 'asc' }),
  }));
  return (
    <div className="page">
      <Heading title="Songs" count={all.length}>
        <Tool icon={<ArrowDownUp size={16} />} title="Sort songs" onClick={(e) => openMenu(e, sortItems())}>
          {SONG_SORTS.find(([key]) => key === sort.key)?.[1] ?? 'Sort'}
        </Tool>
        <StatsTool />
        <TidyTool />
        <PlayButtons ids={tracks.map((t) => t.id)} />
      </Heading>
      {letters.length > 1 && (
        <div className="letters" aria-label="Jump to letter">
          {letters.map(([letter, row]) => (
            <button key={letter} type="button" onClick={() => setFocus({ row, nonce: Date.now() })}>{letter}</button>
          ))}
        </div>
      )}
      <TrackList tracks={tracks} focusRow={focus} />
    </div>
  );
}

export function Genres() {
  const genres = useLibrary((s) => s.catalog.genres);
  const songs = useLibrary((s) => s.catalog.all.length);
  if (!songs) return <NoMusic />;
  return (
    <div className="page">
      <BrowseHeading active="genres" count={genres.length} />
      {genres.length ? (
        <div className="cards">
          {genres.map((g) => (
            <Card key={g.name} name={g.name} artIds={g.artIds} onClick={() => go({ name: 'genre', genre: g.name.toLowerCase() })} />
          ))}
        </div>
      ) : (
        <Empty icon={<Tags size={44} strokeWidth={1.2} />} title="No genre tags yet">
          <p className="org-say">Give your songs a genre to browse by it. Your files stay as they are.</p>
          <button type="button" className="btn is-primary" onClick={() => openTidy('gaps', 'genre')}><Pencil size={15} /> Add genres</button>
        </Empty>
      )}
    </div>
  );
}

const parentOf = (file: string) => file.slice(0, Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/')));
const nameOf = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
const under = (file: string, folder: string) => {
  const f = folder.replace(/[\\/]+$/, '').toLowerCase();
  const p = file.toLowerCase();
  return p.startsWith(`${f}\\`) || p.startsWith(`${f}/`);
};

export function Folders({ path }: { path?: string }) {
  const all = useLibrary((s) => s.catalog.all);
  const roots = useLibrary((s) => s.folders);

  const view = useMemo(() => {
    if (!path) {
      return { folders: roots.map((r) => ({ path: r.path, tracks: all.filter((t) => under(t.path, r.path)), available: r.available })), files: [], inside: all };
    }
    const inside = all.filter((t) => under(t.path, path));
    const groups = new Map<string, Track[]>();
    const files: Track[] = [];
    const base = path.replace(/[\\/]+$/, '');
    for (const track of inside) {
      const parent = parentOf(track.path);
      if (parent.toLowerCase() === base.toLowerCase()) {
        files.push(track);
        continue;
      }
      const child = parent.slice(base.length + 1).split(/[\\/]/)[0];
      const full = `${base}\\${child}`;
      const list = groups.get(full);
      if (list) list.push(track);
      else groups.set(full, [track]);
    }
    return {
      folders: [...groups].map(([p, tracks]) => ({ path: p, tracks, available: true })).sort((a, b) => compareText(nameOf(a.path), nameOf(b.path))),
      files: files.sort(compareAlbumOrder),
      inside,
    };
  }, [all, roots, path]);

  const root = path ? roots.find((r) => r.path === path || under(path, r.path)) : undefined;
  const crumbs: string[] = [];
  if (path && root) {
    let at = path;
    while (at.length > root.path.length) {
      crumbs.unshift(at);
      at = parentOf(at);
    }
    crumbs.unshift(root.path);
  }
  const playOrder = [...view.inside].sort((a, b) => compareText(parentOf(a.path), parentOf(b.path)) || compareAlbumOrder(a, b)).map((t) => t.id);

  if (!roots.length && !all.length) return <NoMusic />;
  return (
    <div className="page">
      {path ? (
        <Heading title={nameOf(path)} count={view.inside.length}>
          <PlayButtons ids={playOrder} />
        </Heading>
      ) : (
        <BrowseHeading active="folders" count={view.inside.length}>
          <PlayButtons ids={playOrder} />
        </BrowseHeading>
      )}
      {!roots.length && (
        <Empty icon={<Folder size={44} strokeWidth={1.2} />} title="No folders added">
          <p className="org-say">Your songs were opened one at a time. Add a folder and new music in it appears by itself.</p>
          <AddFolder />
        </Empty>
      )}
      {path && !view.folders.length && !view.files.length && (
        <Empty icon={<Folder size={44} strokeWidth={1.2} />} title="Nothing in this folder">
          <button type="button" className="btn is-primary" onClick={() => go({ name: 'folders' })}>All folders</button>
        </Empty>
      )}
      {path && (
        <div className="crumbs">
          <button type="button" className="link" onClick={() => go({ name: 'folders' })}><FolderTree size={15} /> All folders</button>
          {crumbs.map((c) => (
            <span key={c}>
              <ChevronRight size={14} />
              <button type="button" className="link" title={c} onClick={() => go({ name: 'folders', path: c })}>{nameOf(c)}</button>
            </span>
          ))}
        </div>
      )}
      {view.folders.length > 0 && (
        <div className="folder-grid">
          {view.folders.map((f) => (
            <button type="button" key={f.path} className={`folder ${f.available ? '' : 'is-missing'}`} title={f.available ? f.path : `${f.path} (unavailable)`} onClick={() => go({ name: 'folders', path: f.path })}>
              <span className="folder-art">
                {f.tracks.find((t) => t.artId) ? <Art artId={f.tracks.find((t) => t.artId)!.artId} label={f.path} size={160} /> : <Folder size={24} />}
              </span>
              <span className="folder-name">{nameOf(f.path)}</span>
              <em>{f.tracks.length}</em>
            </button>
          ))}
        </div>
      )}
      {view.files.length > 0 && <TrackList key={path} tracks={view.files} queue={{ ids: view.files.map((t) => t.id), offset: 0 }} />}
    </div>
  );
}

const SMART_ICONS: Record<string, ReactNode> = {
  'builtin:recent': <Clock size={38} strokeWidth={1.4} />,
  'builtin:played': <History size={38} strokeWidth={1.4} />,
  'builtin:top': <TrendingUp size={38} strokeWidth={1.4} />,
  'builtin:unheard': <Sparkles size={38} strokeWidth={1.4} />,
};

export function Playlists() {
  const playlists = useLibrary((s) => s.playlists);
  const custom = useLibrary((s) => s.smartPlaylists);
  const tracks = useLibrary((s) => s.tracks);

  return (
    <div className="page">
      <Heading title="Playlists">
        <Tool icon={<Import size={16} />} title="Bring in an M3U playlist file" onClick={() => void importPlaylist()}>Import</Tool>
        <StatsTool />
      </Heading>
      <div className="cards">
        <Card name="Liked" tone="gradient" icon={<Heart size={46} fill="currentColor" />} onClick={() => go({ name: 'favorites' })} />
        {playlists.map((p) => (
          <Card
            key={p.id}
            name={p.name}
            artIds={[...new Set(p.trackIds.map((id) => tracks.get(id)?.artId).filter((a) => typeof a === 'string'))]}
            onClick={() => go({ name: 'playlist', id: p.id })}
            onContextMenu={(e) => openMenu(e, playlistMenu(p))}
            onDropIds={(ids) => addToPlaylist(p.id, ids)}
          />
        ))}
        <Card name="New" tone="add" icon={<Plus size={42} strokeWidth={1.4} />} onClick={() => promptNewPlaylist()} onDropIds={(ids) => promptNewPlaylist(ids)} />
      </div>
      {!playlists.length && (
        <p className="org-say is-under">
          {tracks.size ? 'Click New, or drag songs and albums onto it, to start a playlist.' : 'Import an M3U playlist, or add some music first.'}
        </p>
      )}
      <Section title="Collections">
        <CollectionShelf />
      </Section>
      <Section title="Smart">
        <div className="cards">
          {BUILT_IN_SMART.map((p) => (
            <Card key={p.id} name={p.name} tone="gradient" icon={SMART_ICONS[p.id]} onClick={() => go({ name: 'smart', id: p.id })} />
          ))}
          {custom.map((p) => (
            <Card key={p.id} name={p.name} tone="gradient" icon={<Zap size={38} strokeWidth={1.4} />} onClick={() => go({ name: 'smart', id: p.id })} />
          ))}
          <Card name="New rule" tone="add" icon={<Plus size={42} strokeWidth={1.4} />} onClick={() => openDialog({ type: 'smart', playlist: null })} />
        </div>
      </Section>
    </div>
  );
}

export function Favorites() {
  const tracks = useLibrary((s) => s.tracks);
  const stats = useLibrary((s) => s.stats);
  const catalog = useLibrary((s) => s.catalog);
  const likedRefs = useOrganize((s) => s.likedAlbums);
  const albums = useMemo(() => resolveAlbums(likedRefs, catalog), [likedRefs, catalog]);
  const songs = catalog.all.length;
  const liked = useMemo(
    () => Object.entries(stats)
      .filter(([id, s]) => s.favorite && tracks.has(id) && !isRemoteId(id))
      .sort((a, b) => (b[1].favoritedAt ?? 0) - (a[1].favoritedAt ?? 0))
      .map(([id]) => tracks.get(id)!),
    [stats, tracks],
  );
  if (!songs) return <NoMusic />;
  return (
    <div className="page">
      <Heading title="Liked" count={liked.length}>
        <PlayButtons ids={liked.map((t) => t.id)} />
      </Heading>
      {albums.length > 0 && (
        <div className="wall is-row org-liked">{albums.map((a) => <Tile key={a.key} album={a} />)}</div>
      )}
      {liked.length > 0 && <TrackList tracks={liked} />}
      {!liked.length && !albums.length && (
        <Empty icon={<Heart size={44} strokeWidth={1.2} />} title="Nothing liked yet">
          <p className="org-say">Press the heart on a song, or right-click an album and choose Like album.</p>
          <div className="org-choices">
            <button type="button" className="btn is-primary" onClick={() => go({ name: 'songs' })}><Music2 size={16} /> Browse songs</button>
            <button type="button" className="btn is-glass" onClick={() => go({ name: 'albums' })}><Disc3 size={16} /> Browse albums</button>
          </div>
        </Empty>
      )}
    </div>
  );
}

export function Missing() {
  const removed = useOrganize((s) => s.hidden.length);
  return (
    <Empty icon={<UsersRound size={44} strokeWidth={1.2} />} title="No longer in your library">
      <div className="org-choices">
        <button type="button" className="btn is-primary" onClick={() => go({ name: 'albums' })}>Browse albums</button>
        {removed > 0 && <button type="button" className="btn is-glass" onClick={() => openTidy('hidden')}>See removed songs</button>}
      </div>
    </Empty>
  );
}

export const albumsLabel = (n: number) => plural(n, 'album');
