import {
  useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import {
  AudioWaveform, ChevronLeft, ChevronRight, Cloud, CloudOff, Coffee, Disc3, ExternalLink, Feather, Flame, Globe, Guitar,
  Heart, History, Infinity as InfinityIcon, Info, LibraryBig, MicVocal, Music2, Music4, Newspaper, Piano, Play, Radio, RadioTower,
  RotateCw, Search, Shuffle, Skull, Sparkles, Star, Ticket as TicketIcon, TreePalm, TrendingUp, Wheat, WifiOff, X,
} from 'lucide-react';
import {
  COUNTRIES, GENRES, genreById, remoteId,
  type DiscoverItem, type Listing, type SearchListing, type Source,
} from '../../shared/discover';
import { IconButton } from '../components/common';
import { Art } from '../components/common';
import { Credit, Dial, Poster, Row, SaveButton, Sleeve, Ticket } from '../components/discover/Tiles';
import { hueOf, plural } from '../lib/format';
import {
  choose, countryName, forgetRecent, goDiscover, knownItem, openAbout, openLink, playCollection, playItem, playOwned, setWords,
  SOURCE_NAMES, useCharts, useCollection, useConcerts, useDiscover, useOwned, usePlaylists, useSearch, useStations,
  useTrending, type DiscoverRoute, type Fetched, type Mode,
} from '../state/discover';
import { useCast } from '../state/cast';
import { go, goBack, useUi } from '../state/ui';
import '../styles/discover.css';

const MODES: { id: Mode; label: string; icon: typeof Play }[] = [
  { id: 'now', label: 'Now', icon: Sparkles },
  { id: 'charts', label: 'Charts', icon: TrendingUp },
  { id: 'radio', label: 'Radio', icon: RadioTower },
  { id: 'sets', label: 'Playlists', icon: Disc3 },
  { id: 'live', label: 'Concerts', icon: TicketIcon },
  { id: 'saved', label: 'Saved', icon: Heart },
];

const GENRE_ICONS: Record<string, typeof Play> = {
  all: InfinityIcon, pop: Sparkles, rock: Guitar, hiphop: MicVocal, rnb: Heart, dance: Disc3, electronic: AudioWaveform,
  indie: Feather, latin: Flame, country: Wheat, jazz: Music2, classical: Piano, metal: Skull, reggae: TreePalm, kpop: Star,
  blues: Music4, ambient: Cloud, lofi: Coffee, oldies: Radio, news: Newspaper,
};

function genresFor(mode: Mode) {
  if (mode === 'charts') return GENRES.filter((g) => g.id === 'all' || g.apple);
  if (mode === 'radio') return GENRES.filter((g) => g.id === 'all' || g.radio);
  if (mode === 'sets') return GENRES.filter((g) => g.id === 'all' || g.audius);
  return GENRES;
}

function pickMode(mode: Mode): void {
  const { genre } = useDiscover.getState();
  setWords('');
  choose({ mode, genre: genresFor(mode).some((g) => g.id === genre) ? genre : 'all' });
}

function gridKeys(event: ReactKeyboardEvent<HTMLDivElement>): void {
  const from = event.target as HTMLElement;
  if (!event.key.startsWith('Arrow') || event.ctrlKey || event.altKey || event.metaKey || !from.hasAttribute('data-nav')) return;
  const here = from.getBoundingClientRect();
  const x = here.left + here.width / 2;
  const y = here.top + here.height / 2;
  const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
  const sign = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const other of event.currentTarget.querySelectorAll<HTMLElement>('[data-nav]')) {
    if (other === from) continue;
    const box = other.getBoundingClientRect();
    const dx = box.left + box.width / 2 - x;
    const dy = box.top + box.height / 2 - y;
    const along = (horizontal ? dx : dy) * sign;
    const across = Math.abs(horizontal ? dy : dx);
    if (along < 4 || (horizontal && across > Math.max(here.height, box.height) * 0.75)) continue;
    const cost = along + across * (horizontal ? 4 : 2);
    if (cost < score) {
      score = cost;
      best = other;
    }
  }
  event.preventDefault();
  event.stopPropagation();
  best?.focus();
  best?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function useEscape(popover: boolean, closePopover: () => void, open: boolean): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target as HTMLElement).matches('input, textarea')) {
        const field = document.querySelector<HTMLInputElement>('#disco-search');
        if (field && !useUi.getState().dialog) {
          event.preventDefault();
          field.focus();
        }
        return;
      }
      if (event.key !== 'Escape') return;
      const ui = useUi.getState();
      if (ui.menu || ui.dialog || ui.paletteOpen || ui.eqOpen || ui.nowPlaying || ui.queueOpen || useCast.getState().open) return;
      const words = useDiscover.getState().words;
      if (popover) closePopover();
      else if (words) setWords('');
      else if (open) goBack();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [popover, closePopover, open]);
}

type Shape = 'dial' | 'poster' | 'row' | 'ticket';

function Skeletons({ shape, count }: { shape: Shape; count: number }) {
  return (
    <div className={`disco-grid ${shape}s is-skeleton`} role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => <i key={i} className={`ghost ghost-${shape}`} style={{ animationDelay: `${(i % 8) * 0.08}s` }} />)}
    </div>
  );
}

function Trouble({ offline, source, retry }: { offline: boolean; source: string; retry: () => void }) {
  return (
    <div className="disco-state" role="alert">
      {offline ? <WifiOff size={34} strokeWidth={1.4} /> : <CloudOff size={34} strokeWidth={1.4} />}
      <h2>{offline ? 'You’re offline' : `Can’t reach ${source}`}</h2>
      <p>{offline ? 'Your own library still plays.' : 'It may be busy. Try again in a moment.'}</p>
      <div className="disco-state-actions">
        <button type="button" className="btn is-primary" onClick={retry}><RotateCw size={15} /> Try again</button>
        <button type="button" className="btn is-glass" onClick={() => go({ name: 'home' })}>My music</button>
      </div>
    </div>
  );
}

function Nothing({ what }: { what: string }) {
  const filtered = useDiscover((s) => s.genre !== 'all' || Boolean(s.radioCountry));
  return (
    <div className="disco-state">
      <Disc3 size={34} strokeWidth={1.4} />
      <h2>No {what} here</h2>
      {filtered && (
        <button type="button" className="btn is-glass" onClick={() => choose({ genre: 'all', radioCountry: '' })}>
          <Globe size={15} /> Everything, everywhere
        </button>
      )}
    </div>
  );
}

function Body({
  from, shape, count, source, what, children,
}: {
  from: Fetched<Listing>;
  shape: Shape;
  count: number;
  source: Source;
  what: string;
  children: (items: DiscoverItem[]) => ReactNode;
}) {
  const { data, retry } = from;
  if (!data) return <Skeletons shape={shape} count={count} />;
  if (data.trouble && !data.items.length) return <Trouble offline={data.trouble === 'offline'} source={SOURCE_NAMES[source]} retry={retry} />;
  if (!data.items.length) return <Nothing what={what} />;
  return <>{children(data.items)}</>;
}

function Rail({ icon, title, more, children, className = '' }: { icon: ReactNode; title: string; more?: () => void; children: ReactNode; className?: string }) {
  const track = useRef<HTMLDivElement>(null);
  const slide = (sign: number) => track.current?.scrollBy({ left: sign * track.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <section className={`rail ${className}`}>
      <header>
        {more ? (
          <button type="button" className="rail-title" onClick={more}>{icon}<h2>{title}</h2><ChevronRight size={16} /></button>
        ) : <span className="rail-title">{icon}<h2>{title}</h2></span>}
        <span className="drag-space" />
        <IconButton label="Scroll back" size="sm" onClick={() => slide(-1)}><ChevronLeft size={17} /></IconButton>
        <IconButton label="Scroll on" size="sm" onClick={() => slide(1)}><ChevronRight size={17} /></IconButton>
      </header>
      <div className="rail-track" ref={track}>{children}</div>
    </section>
  );
}

function useWheelSideways() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const wheel = (e: WheelEvent) => {
      const room = row.scrollWidth - row.clientWidth;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || (e.deltaY < 0 ? row.scrollLeft <= 0 : row.scrollLeft >= room - 1)) return;
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    };
    row.addEventListener('wheel', wheel, { passive: false });
    return () => row.removeEventListener('wheel', wheel);
  }, []);
  return ref;
}

function Genres() {
  const genre = useDiscover((s) => s.genre);
  const mode = useDiscover((s) => s.mode);
  const row = useWheelSideways();
  useEffect(() => {
    row.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [genre, mode, row]);
  return (
    <div ref={row} className="genre-strip" role="radiogroup" aria-label="Genre">
      {genresFor(mode).map((g) => {
        const Icon = GENRE_ICONS[g.id] ?? Music2;
        return (
          <button
            key={g.id}
            type="button"
            role="radio"
            aria-checked={genre === g.id}
            className={`genre-orb ${genre === g.id ? 'is-on' : ''}`}
            style={{ '--hue': g.hue } as CSSProperties}
            data-nav
            onClick={() => choose({ genre: g.id })}
          >
            <i><Icon size={19} /></i>
            <span>{g.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} className={value === id ? 'is-on' : ''} onClick={() => onPick(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

type Popover = 'country' | 'sources' | null;

function CountryPicker({ close }: { close: () => void }) {
  const mode = useDiscover((s) => s.mode);
  const country = useDiscover((s) => s.country);
  const radioCountry = useDiscover((s) => s.radioCountry);
  const [filter, setFilter] = useState('');
  const radio = mode === 'radio' || mode === 'now';
  const current = mode === 'radio' ? radioCountry : country;
  const wanted = filter.trim().toLowerCase();
  const list = COUNTRIES.map((code) => ({ code, name: countryName(code) }))
    .filter((c) => !wanted || c.name.toLowerCase().includes(wanted) || c.code.toLowerCase() === wanted);
  const pick = (code: string) => {
    choose(code ? { country: code, radioCountry: code } : { radioCountry: '' });
    close();
  };
  return (
    <div className="disco-pop glass country-pop" role="dialog" aria-label="Country">
      <input
        type="text"
        autoFocus
        aria-label="Find a country"
        placeholder="Country"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) pick(list[0].code); }}
      />
      <div className="country-list">
        {radio && !wanted && (
          <button type="button" className={!radioCountry ? 'is-on' : ''} onClick={() => pick('')}>
            <b><Globe size={13} /></b><span>Radio from everywhere</span>
          </button>
        )}
        {list.map((c) => (
          <button type="button" key={c.code} className={current === c.code ? 'is-on' : ''} onClick={() => pick(c.code)}>
            <b>{c.code}</b><span>{c.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Sources() {
  const rows: [Parameters<typeof openAbout>[0], string, string][] = [
    ['radio', 'Radio Browser', 'Community list of the world’s radio stations'],
    ['apple', 'Apple iTunes', 'Charts and 30 second previews, courtesy of iTunes'],
    ['audius', 'Audius', 'Whole songs and playlists from independent artists'],
    ['archive', 'Live Music Archive', 'Concert recordings shared with the bands’ permission'],
  ];
  return (
    <div className="disco-pop glass sources-pop" role="dialog" aria-label="Where this comes from">
      {rows.map(([id, name, text]) => (
        <button type="button" key={id} onClick={() => openAbout(id)}>
          <strong>{name} <ExternalLink size={11} /></strong>
          <span>{text}</span>
        </button>
      ))}
      <p>Only the genre, country and words you choose are sent. Your library stays here.</p>
      <p>Spotify and iHeart have no open way in, so songs offer “Open in” links instead.</p>
      <div className="sources-terms">
        <button type="button" onClick={() => openAbout('audius-terms')}>Audius API terms</button>
        <button type="button" onClick={() => openAbout('audius-privacy')}>Audius privacy</button>
      </div>
    </div>
  );
}

function Head({ popover, setPopover }: { popover: Popover; setPopover: (p: Popover) => void }) {
  const mode = useDiscover((s) => s.mode);
  const words = useDiscover((s) => s.words);
  const country = useDiscover((s) => s.country);
  const radioCountry = useDiscover((s) => s.radioCountry);
  const shown = mode === 'radio' ? radioCountry : country;
  const tools = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popover) return;
    const outside = (e: PointerEvent) => {
      if (!tools.current?.contains(e.target as Node)) setPopover(null);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [popover, setPopover]);

  const placed = mode === 'now' || mode === 'charts' || mode === 'radio';
  return (
    <header className="disco-head">
      <h1 className="sr-only">Discover</h1>
      <nav className="disco-modes glass" aria-label="Ways to discover">
        {MODES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={mode === id && !words ? 'is-on' : ''}
            aria-label={label}
            title={label}
            aria-current={mode === id && !words ? 'page' : undefined}
            onClick={() => pickMode(id)}
          >
            <Icon size={17} />
            <span aria-hidden>{label}</span>
          </button>
        ))}
      </nav>
      <div className="disco-tools" ref={tools}>
        {placed && !words && (
          <button
            type="button"
            className="country-chip glass"
            aria-haspopup="dialog"
            aria-expanded={popover === 'country'}
            title={shown ? countryName(shown) : 'Everywhere'}
            aria-label={`Country: ${shown ? countryName(shown) : 'Everywhere'}`}
            onClick={() => setPopover(popover === 'country' ? null : 'country')}
          >
            <Globe size={15} /> {shown || 'World'}
          </button>
        )}
        <label className="disco-search glass">
          <Search size={15} />
          <input
            id="disco-search"
            type="text"
            aria-label="Search stations, songs, playlists and concerts"
            placeholder="Search the world"
            spellCheck={false}
            autoComplete="off"
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
          {words && (
            <button type="button" aria-label="Clear search" onClick={() => setWords('')}><X size={14} /></button>
          )}
        </label>
        <IconButton label="Where this comes from" aria-haspopup="dialog" aria-expanded={popover === 'sources'} onClick={() => setPopover(popover === 'sources' ? null : 'sources')}>
          <Info size={17} />
        </IconButton>
        {popover === 'country' && <CountryPicker close={() => setPopover(null)} />}
        {popover === 'sources' && <Sources />}
      </div>
    </header>
  );
}

function Hero({ item, owned }: { item: DiscoverItem; owned: boolean }) {
  const country = useDiscover((s) => s.country);
  return (
    <div className="hero" style={{ '--hue': hueOf(item.title) } as CSSProperties}>
      <Art artId={item.art ? remoteId(item.key) : null} label={item.title} size={600} kind="track" className="hero-back" />
      <div className="hero-cover">
        <Art artId={item.art ? remoteId(item.key) : null} label={item.title} size={600} kind="track" />
        <span className="hero-rank" aria-hidden>1</span>
      </div>
      <div className="hero-text">
        <span className="hero-eyebrow">Top song · {countryName(country)}</span>
        <strong title={item.title}>{item.title}</strong>
        <span title={item.subtitle}>{item.subtitle}</span>
        <div className="hero-actions">
          <button type="button" className="orb is-hero disco-play" data-nav aria-label={owned ? `Play ${item.title} from your library` : `Play a preview of ${item.title}`} onClick={() => playItem(item)}>
            <Play size={23} fill="currentColor" className="nudge" />
          </button>
          <button type="button" className="store-link is-solid" onClick={() => openLink(item.key, 'apple')}>
            Apple Music <ExternalLink size={11} />
          </button>
          <SaveButton item={item} size="md" />
          {owned && <span className="hero-owned"><LibraryBig size={13} /> In your library</span>}
        </div>
        <span className="hero-credit">{owned ? 'Plays your own file' : 'Preview courtesy of iTunes'}</span>
      </div>
    </div>
  );
}

function NowView() {
  const genreId = useDiscover((s) => s.genre);
  const genre = genreById(genreId);
  const all = genre.id === 'all';
  const charts = useCharts(all || Boolean(genre.apple));
  const stations = useStations(all || Boolean(genre.radio));
  const playlists = usePlaylists(all || Boolean(genre.audius));
  const tracks = useTrending(all || Boolean(genre.audius));
  const concerts = useConcerts(all);
  const recent = useDiscover((s) => s.shelf.recent);
  const owned = useOwned();

  const chart = all || genre.apple ? charts.data?.items : [];
  const air = all || genre.radio ? stations.data?.items : [];
  const sets = all || genre.audius ? playlists.data?.items : [];
  const songs = all || genre.audius ? tracks.data?.items : [];
  const shows = all ? concerts.data?.items : [];

  const asked = [all || genre.apple ? charts : null, all || genre.radio ? stations : null, all || genre.audius ? playlists : null]
    .filter((f) => f !== null);
  if (asked.length && asked.every((f) => f.data?.trouble && !f.data.items.length)) {
    return (
      <Trouble
        offline={asked.some((f) => f.data?.trouble === 'offline')}
        source="the music services"
        retry={() => { for (const f of [charts, stations, playlists, tracks, concerts]) if (f.data?.trouble) f.retry(); }}
      />
    );
  }

  const single = !(all || genre.apple) || !(all || genre.radio) || (chart !== undefined && !chart.length);
  const dials = single && air?.length ? 18 : 6;

  return (
    <>
      {recent.length > 0 && all && (
        <div className="jump-back" aria-label="Recently played">
          <History size={15} aria-hidden />
          {recent.slice(0, 8).map((item) => (
            <button
              type="button"
              key={item.key}
              data-nav
              className="jump-chip"
              title={`${item.title} · ${item.subtitle}`}
              style={{ '--hue': hueOf(item.title) } as CSSProperties}
              onClick={() => (item.play === 'list' ? goDiscover(item.key) : playItem(item))}
            >
              <Art artId={item.art ? remoteId(item.key) : null} label={item.title} size={64} kind="track" />
              <span>{item.title}</span>
            </button>
          ))}
        </div>
      )}

      <div className={`disco-top ${single ? 'is-single' : ''}`}>
        {(all || genre.apple) && (
          chart === undefined ? <i className="ghost ghost-hero" role="status" aria-label="Loading" />
            : chart[0] ? <Hero item={chart[0]} owned={Boolean(owned(chart[0]))} />
              : <div className="hero is-empty"><Body from={charts} shape="poster" count={1} source="apple" what="chart">{() => null}</Body></div>
        )}
        {(all || genre.radio) && (
          <section className="on-air">
            <button type="button" className="rail-title" onClick={() => pickMode('radio')}>
              <RadioTower size={16} /><h2>On air</h2><ChevronRight size={16} />
            </button>
            {air === undefined ? <Skeletons shape="dial" count={6} />
              : air.length ? <div className="on-air-grid">{air.slice(0, dials).map((s) => <Dial key={s.key} item={s} list={air} />)}</div>
                : <Body from={stations} shape="dial" count={6} source="radio" what="stations">{() => null}</Body>}
          </section>
        )}
      </div>

      {chart && chart.length > 1 && (
        <Rail icon={<TrendingUp size={16} />} title="Climbing the chart" more={() => pickMode('charts')} className="rail-posters">
          {chart.slice(1, 13).map((item) => <Poster key={item.key} item={item} owned={Boolean(owned(item))} />)}
        </Rail>
      )}
      {sets && sets.length > 0 && (
        <Rail icon={<Disc3 size={16} />} title="Playlists" more={() => pickMode('sets')} className="rail-sleeves">
          {sets.slice(0, 14).map((item) => <Sleeve key={item.key} item={item} onOpen={goDiscover} />)}
        </Rail>
      )}
      {songs && songs.length > 0 && (
        <section className="disco-section">
          <button type="button" className="rail-title" onClick={() => pickMode('sets')}><Flame size={16} /><h2>Hot tracks</h2><ChevronRight size={16} /></button>
          <div className="drows is-columns">
            {songs.slice(0, 8).map((item) => <Row key={item.key} item={item} list={songs} owned={Boolean(owned(item))} />)}
          </div>
        </section>
      )}
      {shows && shows.length > 0 && (
        <Rail icon={<TicketIcon size={16} />} title="Concerts" more={() => pickMode('live')} className="rail-tickets">
          {shows.slice(0, 10).map((item) => <Ticket key={item.key} item={item} onOpen={goDiscover} />)}
        </Rail>
      )}
      {(sets === undefined && (all || genre.audius)) && <Skeletons shape="poster" count={6} />}
    </>
  );
}

function ChartsView() {
  const charts = useCharts();
  const country = useDiscover((s) => s.country);
  const owned = useOwned();
  const items = charts.data?.items ?? [];
  const mine = items.filter((i) => owned(i));
  return (
    <>
      <div className="disco-bar">
        <h2><TrendingUp size={17} /> Top songs <em>{countryName(country)}</em></h2>
        <span className="drag-space" />
        {mine.length > 0 && (
          <button type="button" className="btn is-glass" onClick={() => playOwned(mine)}>
            <LibraryBig size={15} /> Play the {plural(mine.length, 'song')} you own
          </button>
        )}
      </div>
      <Body from={charts} shape="poster" count={12} source="apple" what="chart">
        {(songs) => (
          <>
            <div className="disco-grid posters">
              {songs.map((item, i) => <Poster key={item.key} item={item} owned={Boolean(owned(item))} feature={i === 0} />)}
            </div>
            <Credit source="apple" />
          </>
        )}
      </Body>
    </>
  );
}

function RadioView() {
  const stations = useStations();
  const order = useDiscover((s) => s.order);
  const country = useDiscover((s) => s.radioCountry);
  return (
    <>
      <div className="disco-bar">
        <h2><RadioTower size={17} /> Live radio <em>{country ? countryName(country) : 'Everywhere'}</em></h2>
        <span className="drag-space" />
        <Seg label="Order" value={order} options={[['popular', 'Popular'], ['rising', 'Rising'], ['loved', 'Loved']]} onPick={(v) => choose({ order: v })} />
      </div>
      <Body from={stations} shape="dial" count={18} source="radio" what="stations">
        {(items) => (
          <>
            <div className="disco-grid dials">{items.map((item) => <Dial key={item.key} item={item} list={items} />)}</div>
            <Credit source="radio" />
          </>
        )}
      </Body>
    </>
  );
}

function SetsView() {
  const playlists = usePlaylists();
  const tracks = useTrending();
  const period = useDiscover((s) => s.period);
  const owned = useOwned();
  return (
    <>
      <div className="disco-bar">
        <h2><Disc3 size={17} /> Playlists <em>Audius</em></h2>
        <span className="drag-space" />
        <Seg label="Period" value={period} options={[['week', 'Week'], ['month', 'Month'], ['allTime', 'All time']]} onPick={(v) => choose({ period: v })} />
      </div>
      <Body from={playlists} shape="poster" count={8} source="audius" what="playlists">
        {(items) => <div className="disco-grid sleeves">{items.map((item) => <Sleeve key={item.key} item={item} onOpen={goDiscover} />)}</div>}
      </Body>
      <div className="disco-bar"><h2><Flame size={17} /> Hot tracks</h2></div>
      <Body from={tracks} shape="row" count={8} source="audius" what="tracks">
        {(items) => (
          <>
            <div className="drows is-columns">{items.map((item) => <Row key={item.key} item={item} list={items} owned={Boolean(owned(item))} />)}</div>
            <Credit source="audius" />
          </>
        )}
      </Body>
    </>
  );
}

function ConcertsView() {
  const concerts = useConcerts();
  const order = useDiscover((s) => s.concerts);
  return (
    <>
      <div className="disco-bar">
        <h2><TicketIcon size={17} /> Concerts <em>whole shows</em></h2>
        <span className="drag-space" />
        <Seg label="Order" value={order} options={[['popular', 'This week'], ['new', 'Just added'], ['classic', 'Classics']]} onPick={(v) => choose({ concerts: v })} />
      </div>
      <Body from={concerts} shape="ticket" count={9} source="archive" what="concerts">
        {(items) => (
          <>
            <div className="disco-grid tickets">{items.map((item) => <Ticket key={item.key} item={item} onOpen={goDiscover} />)}</div>
            <Credit source="archive" />
          </>
        )}
      </Body>
    </>
  );
}

function SavedView() {
  const { saved, recent } = useDiscover((s) => s.shelf);
  const owned = useOwned();
  const stations = saved.filter((i) => i.kind === 'station');
  const lists = saved.filter((i) => i.kind === 'playlist');
  const shows = saved.filter((i) => i.kind === 'concert');
  const songs = saved.filter((i) => i.kind === 'song');
  if (!saved.length && !recent.length) {
    return (
      <div className="disco-state">
        <Heart size={34} strokeWidth={1.4} />
        <h2>Nothing saved yet</h2>
        <p>Tap a heart on a station, playlist or song.</p>
        <button type="button" className="btn is-primary" onClick={() => pickMode('radio')}><RadioTower size={15} /> Find a station</button>
      </div>
    );
  }
  return (
    <>
      {stations.length > 0 && (
        <>
          <div className="disco-bar"><h2><RadioTower size={17} /> Stations</h2></div>
          <div className="disco-grid dials">{stations.map((item) => <Dial key={item.key} item={item} list={stations} />)}</div>
        </>
      )}
      {lists.length > 0 && (
        <>
          <div className="disco-bar"><h2><Disc3 size={17} /> Playlists</h2></div>
          <div className="disco-grid sleeves">{lists.map((item) => <Sleeve key={item.key} item={item} onOpen={goDiscover} />)}</div>
        </>
      )}
      {shows.length > 0 && (
        <>
          <div className="disco-bar"><h2><TicketIcon size={17} /> Concerts</h2></div>
          <div className="disco-grid tickets">{shows.map((item) => <Ticket key={item.key} item={item} onOpen={goDiscover} />)}</div>
        </>
      )}
      {songs.length > 0 && (
        <>
          <div className="disco-bar"><h2><Music2 size={17} /> Songs</h2></div>
          <div className="drows is-columns">{songs.map((item) => <Row key={item.key} item={item} list={songs} owned={Boolean(owned(item))} />)}</div>
        </>
      )}
      {recent.length > 0 && (
        <>
          <div className="disco-bar">
            <h2><History size={17} /> Recently played</h2>
            <span className="drag-space" />
            <button type="button" className="btn is-ghost" onClick={() => forgetRecent(null)}>Clear</button>
          </div>
          <div className="drows is-columns">
            {recent.map((item) => (item.play === 'list'
              ? <RecentList key={item.key} item={item} />
              : <Row key={item.key} item={item} list={[item]} owned={Boolean(owned(item))} onForget={() => forgetRecent(item.key)} />))}
          </div>
        </>
      )}
    </>
  );
}

function RecentList({ item }: { item: DiscoverItem }) {
  return (
    <div className="drow">
      <button type="button" className="drow-hit" data-nav onClick={() => goDiscover(item.key)}>
        <span className="drow-art"><Art artId={item.art ? remoteId(item.key) : null} label={item.title} size={96} /></span>
        <span className="drow-names"><strong>{item.title}</strong><span>{item.subtitle}</span></span>
      </button>
      <span className="drow-tag">{item.kind === 'concert' ? 'Concert' : 'Playlist'}</span>
      <IconButton label={`Play ${item.title}`} size="sm" onClick={() => void playCollection(item)}><Play size={15} fill="currentColor" /></IconButton>
      <IconButton label="Remove from history" size="sm" onClick={() => forgetRecent(item.key)}><X size={15} /></IconButton>
    </div>
  );
}

function Results({ words }: { words: string }) {
  const [settled, setSettled] = useState(words);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(words), 450);
    return () => clearTimeout(timer);
  }, [words]);
  const search = useSearch(settled);
  const owned = useOwned();
  const data: SearchListing | undefined = search.data;

  if (settled.trim().length < 2) return <div className="disco-state"><Search size={34} strokeWidth={1.4} /><h2>Keep typing</h2></div>;
  if (!data || settled !== words) {
    return <><Skeletons shape="dial" count={6} /><Skeletons shape="row" count={6} /></>;
  }
  const empty = !data.stations.length && !data.songs.length && !data.playlists.length && !data.concerts.length;
  if (data.trouble) return <Trouble offline={data.trouble === 'offline'} source="the music services" retry={search.retry} />;
  if (empty) {
    return (
      <div className="disco-state">
        <Search size={34} strokeWidth={1.4} />
        <h2>Nothing for “{settled.trim()}”</h2>
        <p>{data.partial ? 'Some services didn’t answer.' : 'Try fewer or different words.'}</p>
        {data.partial && <button type="button" className="btn is-glass" onClick={search.retry}><RotateCw size={15} /> Try again</button>}
      </div>
    );
  }
  return (
    <>
      {data.partial && (
        <button type="button" className="disco-credit" onClick={search.retry}><RotateCw size={11} /> Some services didn’t answer. Try again</button>
      )}
      {data.songs.length > 0 && (
        <>
          <div className="disco-bar"><h2><Music2 size={17} /> Songs</h2></div>
          <div className="drows is-columns">{data.songs.map((item) => <Row key={item.key} item={item} list={data.songs} owned={Boolean(owned(item))} />)}</div>
        </>
      )}
      {data.stations.length > 0 && (
        <>
          <div className="disco-bar"><h2><RadioTower size={17} /> Stations</h2></div>
          <div className="disco-grid dials">{data.stations.map((item) => <Dial key={item.key} item={item} list={data.stations} />)}</div>
        </>
      )}
      {data.playlists.length > 0 && (
        <>
          <div className="disco-bar"><h2><Disc3 size={17} /> Playlists</h2></div>
          <div className="disco-grid sleeves">{data.playlists.map((item) => <Sleeve key={item.key} item={item} onOpen={(key) => { setWords(''); goDiscover(key); }} />)}</div>
        </>
      )}
      {data.concerts.length > 0 && (
        <>
          <div className="disco-bar"><h2><TicketIcon size={17} /> Concerts</h2></div>
          <div className="disco-grid tickets">{data.concerts.map((item) => <Ticket key={item.key} item={item} onOpen={(key) => { setWords(''); goDiscover(key); }} />)}</div>
        </>
      )}
      {data.songs.some((s) => s.source === 'apple') && <Credit source="apple" />}
    </>
  );
}

function Collection({ openKey }: { openKey: string }) {
  const listing = useCollection(openKey);
  const owned = useOwned();
  const item = listing.data && 'item' in listing.data && listing.data.item ? listing.data.item : knownItem(openKey);
  const tracks = listing.data?.items;
  if (!item) {
    return listing.data ? <Trouble offline={listing.data.trouble === 'offline'} source="that list" retry={listing.retry} /> : <Skeletons shape="row" count={8} />;
  }
  const art = item.art ? remoteId(item.key) : null;
  const concert = item.kind === 'concert';
  return (
    <>
      <header className="collection" style={{ '--hue': hueOf(item.title) } as CSSProperties}>
        <div className="collection-art"><Art artId={art} label={item.title} size={600} /></div>
        <div className="collection-text">
          <span className="hero-eyebrow">{concert ? 'Concert' : 'Playlist'} · {SOURCE_NAMES[item.source]}</span>
          <h1 className={item.title.length > 24 ? 'is-long' : ''} title={item.title}>{item.title}</h1>
          <p>{[item.subtitle, item.date, tracks?.length ? plural(tracks.length, 'song') : ''].filter(Boolean).join(' · ')}</p>
          <div className="hero-actions">
            <button type="button" className="orb is-hero disco-play" data-nav aria-label="Play" title="Play" disabled={!tracks?.length} onClick={() => void playCollection(item)}>
              <Play size={23} fill="currentColor" className="nudge" />
            </button>
            <button type="button" className="orb is-glass" aria-label="Shuffle" title="Shuffle" disabled={!tracks?.length} onClick={() => void playCollection(item, true)}>
              <Shuffle size={18} />
            </button>
            <SaveButton item={item} size="md" />
            <IconButton label={concert ? 'View on Internet Archive' : 'View on Audius'} onClick={() => openLink(item.key, 'source')}><ExternalLink size={17} /></IconButton>
          </div>
        </div>
      </header>
      {!listing.data ? <Skeletons shape="row" count={8} />
        : !tracks?.length ? (
          listing.data.trouble
            ? <Trouble offline={listing.data.trouble === 'offline'} source={SOURCE_NAMES[item.source]} retry={listing.retry} />
            : <div className="disco-state"><Disc3 size={34} strokeWidth={1.4} /><h2>Nothing here can be played</h2></div>
        ) : (
          <div className="drows">
            {tracks.map((t, i) => <Row key={`${t.key}-${i}`} item={t} list={tracks} owned={Boolean(owned(t))} parent={item.key} number={i + 1} />)}
          </div>
        )}
    </>
  );
}

export function Discover() {
  const route = useUi((s) => s.route as unknown as DiscoverRoute);
  const open = route.open;
  const mode = useDiscover((s) => s.mode);
  const words = useDiscover((s) => s.words);
  const [popover, setPopover] = useState<Popover>(null);
  const closePopover = useRef(() => setPopover(null)).current;
  useEscape(popover !== null, closePopover, Boolean(open));
  useEffect(() => () => setWords(''), []);

  if (open) return <div className="disco is-collection" onKeyDown={gridKeys}><Collection openKey={open} /></div>;
  const searching = words.trim().length > 0;
  return (
    <div className="disco" onKeyDown={gridKeys}>
      <Head popover={popover} setPopover={setPopover} />
      {searching ? <Results words={words} /> : (
        <>
          {(mode === 'now' || mode === 'charts' || mode === 'radio' || mode === 'sets') && <Genres />}
          {mode === 'now' && <NowView />}
          {mode === 'charts' && <ChartsView />}
          {mode === 'radio' && <RadioView />}
          {mode === 'sets' && <SetsView />}
          {mode === 'live' && <ConcertsView />}
          {mode === 'saved' && <SavedView />}
        </>
      )}
    </div>
  );
}
