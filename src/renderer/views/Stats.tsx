import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Flame, Headphones, Music2, Play, Shuffle, Trash2, Undo2, UsersRound } from 'lucide-react';
import {
  dailySeconds, dayKey, periodStart, qualityBreakdown, streakDays, summarizeListening,
  type HistoryData, type Quality, type Ranked,
} from '../../shared/organize';
import type { Track } from '../../shared/types';
import { Art, Empty } from '../components/common';
import { formatBytes, formatDuration, plural } from '../lib/format';
import { useLibrary } from '../state/library';
import { playTracks, usePlayer } from '../state/player';
import { go, toast } from '../state/ui';
import { Heading, NoMusic, Tool } from './Library';
import '../styles/organize.css';
import { RecapBanner } from '../components/recap/RecapBanner';

type Period = 7 | 30 | null;
const PERIODS: [Period, string][] = [[7, '7 days'], [30, '30 days'], [null, 'All time']];
let keptPeriod: Period = 30;

function short(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function useHistory() {
  const [data, setData] = useState<HistoryData | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const playing = usePlayer((s) => s.queue[s.index]?.id);
  useEffect(() => {
    let live = true;
    window.nocturne.organize.getHistory().then(
      (found) => { if (live) { setData(found); setFailed(false); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [playing, nonce]);
  return { data, failed, reload: () => setNonce((n) => n + 1) };
}

function Panel({ title, children, className = '', action }: {
  title: string; children: ReactNode; className?: string; action?: ReactNode;
}) {
  return (
    <section className={`org-panel ${className}`}>
      <header><h2>{title}</h2>{action}</header>
      {children}
    </section>
  );
}

function Figure({ icon, value, label }: { icon: ReactNode; value: number; label: string }) {
  return (
    <div className="org-figure">
      <span>{icon}</span>
      <strong>{value.toLocaleString()}</strong>
      <em>{label}</em>
    </div>
  );
}

const describe = (r: Ranked) => `${r.name}${r.sub ? ` · ${r.sub}` : ''} · ${formatDuration(r.seconds)} · ${plural(r.plays, 'play')}`;
const meter = (value: number, max: number) => (
  <span className="org-meter"><i style={{ width: `${Math.max(3, (value / max) * 100)}%` }} /></span>
);

function TopArtists({ artists }: { artists: Ranked[] }) {
  const known = useLibrary((s) => s.catalog.artistByName);
  const max = artists[0]?.seconds || 1;
  return (
    <div className="org-artists">
      {artists.slice(0, 7).map((artist, i) => (
        <button
          type="button"
          key={artist.key}
          style={{ '--size': `${Math.round(70 + 80 * Math.sqrt(artist.seconds / max))}px`, '--i': i } as CSSProperties}
          title={describe(artist)}
          disabled={!known.has(artist.key)}
          onClick={() => go({ name: 'artist', artist: artist.key })}
        >
          <span className="org-medal">
            <Art artId={known.get(artist.key)?.artId ?? artist.artId} label={artist.name} size={320} kind="artist" />
            <b>{i + 1}</b>
          </span>
          <strong>{artist.name}</strong>
          <em>{short(artist.seconds)}</em>
        </button>
      ))}
    </div>
  );
}

function TopAlbums({ albums }: { albums: Ranked[] }) {
  const known = useLibrary((s) => s.catalog.albumByKey);
  const max = albums[0]?.seconds || 1;
  return (
    <div className="org-top-albums">
      {albums.slice(0, 5).map((album, i) => (
        <button
          type="button"
          key={album.key}
          className={i === 0 ? 'is-first' : ''}
          title={describe(album)}
          disabled={!known.has(album.key)}
          onClick={() => go({ name: 'album', key: album.key })}
        >
          <Art artId={known.get(album.key)?.artId ?? album.artId} label={album.name} size={i === 0 ? 640 : 280} />
          {meter(album.seconds, max)}
          <strong>{album.name}</strong>
          <em>{short(album.seconds)}</em>
        </button>
      ))}
    </div>
  );
}

function TopSongs({ songs }: { songs: Ranked[] }) {
  const tracks = useLibrary((s) => s.tracks);
  const top = songs.slice(0, 7);
  const ids = top.map((s) => s.key).filter((id) => tracks.has(id));
  const max = top[0]?.seconds || 1;
  return (
    <ol className="org-top-songs">
      {top.map((song, i) => (
        <li key={song.key}>
          <button
            type="button"
            title={describe(song)}
            disabled={!tracks.has(song.key)}
            onClick={() => playTracks(ids, ids.indexOf(song.key), { shuffle: false })}
          >
            <b>{i + 1}</b>
            <span className="org-thumb">
              <Art artId={tracks.get(song.key)?.artId ?? song.artId} label={song.name} size={96} kind="track" />
              <Play size={15} fill="currentColor" />
            </span>
            <span className="org-song">
              <span><strong>{song.name}</strong> <em>{song.sub}</em></span>
              {meter(song.seconds, max)}
            </span>
            <time>{short(song.seconds)}</time>
          </button>
        </li>
      ))}
    </ol>
  );
}

const WEEKS = 53;

function Heatmap({ daily, since }: { daily: Map<string, number>; since: number }) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 7 * (WEEKS - 1));

  const cells: { key: string; date: Date; seconds: number }[] = [];
  for (const d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) {
    const key = dayKey(d.getTime());
    cells.push({ key, date: new Date(d), seconds: daily.get(key) ?? 0 });
  }
  const max = Math.max(1, ...cells.map((c) => c.seconds));
  const level = (s: number) => (s ? Math.max(1, Math.ceil(4 * Math.sqrt(s / max))) : 0);
  const months: { column: number; label: string }[] = [];
  for (let week = 0; week < WEEKS; week++) {
    const monday = cells[week * 7]?.date;
    if (!monday) continue;
    const before = cells[(week - 1) * 7]?.date;
    if (!before || before.getMonth() !== monday.getMonth()) {
      months.push({ column: week + 1, label: monday.toLocaleDateString(undefined, { month: 'short' }) });
    }
  }
  const labels = months.filter((m, i) => !months[i + 1] || months[i + 1].column - m.column > 2);
  const active = cells.filter((c) => c.seconds > 0);

  return (
    <div className="org-heat" onMouseLeave={() => setTip(null)}>
      <div className="org-heat-months" aria-hidden>
        {labels.map((m) => <span key={m.column} style={{ gridColumn: `${m.column} / span 3` }}>{m.label}</span>)}
      </div>
      <div
        className="org-heat-grid"
        role="img"
        aria-label={`Listening on ${plural(active.length, 'day')} in the past year, ${formatDuration(active.reduce((s, c) => s + c.seconds, 0))} in all`}
      >
        {cells.map((cell) => (
          <i
            key={cell.key}
            className={`l${level(cell.seconds)} ${cell.date.getTime() < since ? 'is-outside' : ''}`}
            onMouseEnter={(e) => setTip({
              x: e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2,
              y: e.currentTarget.offsetTop,
              text: `${cell.date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · ${cell.seconds ? formatDuration(cell.seconds) : 'nothing'}`,
            })}
          />
        ))}
        {tip && <span className="org-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</span>}
      </div>
      <div className="org-heat-key" aria-hidden>
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => <i key={l} className={`l${l}`} />)}
        <span>More</span>
      </div>
    </div>
  );
}

function sector(hour: number, inner: number, outer: number): string {
  const gap = 0.025;
  const a = (hour / 24) * Math.PI * 2 - Math.PI / 2 + gap;
  const b = ((hour + 1) / 24) * Math.PI * 2 - Math.PI / 2 - gap;
  const point = (r: number, angle: number) => `${(Math.cos(angle) * r).toFixed(2)} ${(Math.sin(angle) * r).toFixed(2)}`;
  return `M${point(inner, a)}L${point(outer, a)}A${outer} ${outer} 0 0 1 ${point(outer, b)}L${point(inner, b)}A${inner} ${inner} 0 0 0 ${point(inner, a)}Z`;
}

const clockLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

function Clock({ hours }: { hours: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...hours, 1);
  const peak = hours.indexOf(Math.max(...hours));
  const any = hours.some((h) => h > 0);
  const shown = hover ?? (any ? peak : null);
  return (
    <div className="org-clock">
      <svg
        viewBox="-118 -118 236 236"
        role="img"
        aria-label={any ? `Most listening around ${clockLabel(peak)}` : 'No listening yet'}
        onMouseLeave={() => setHover(null)}
      >
        {hours.map((seconds, hour) => (
          <g key={hour} className={hour === shown ? 'is-on' : ''} onMouseEnter={() => setHover(hour)}>
            <path className="org-clock-slot" d={sector(hour, 46, 96)} />
            {seconds > 0 && <path className="org-clock-bar" d={sector(hour, 46, 49 + (seconds / max) * 47)} />}
          </g>
        ))}
        {[0, 6, 12, 18].map((hour) => {
          const angle = (hour / 24) * Math.PI * 2 - Math.PI / 2;
          return <text key={hour} x={Math.cos(angle) * 107} y={Math.sin(angle) * 107}>{String(hour).padStart(2, '0')}</text>;
        })}
      </svg>
      <div>
        {shown === null ? <Headphones size={26} /> : (
          <>
            <strong>{clockLabel(shown)}</strong>
            <em>{short(hours[shown])}</em>
          </>
        )}
      </div>
    </div>
  );
}

const TIERS: [Quality, string][] = [['hires', 'Hi-Res'], ['lossless', 'Lossless'], ['lossy', 'Lossy']];

function Composition({ tracks }: { tracks: Track[] }) {
  const tiers = useMemo(() => qualityBreakdown(tracks), [tracks]);
  const formats = useMemo(() => {
    const out = new Map<string, number>();
    for (const t of tracks) out.set(t.ext.toUpperCase(), (out.get(t.ext.toUpperCase()) ?? 0) + 1);
    return [...out].sort((a, b) => b[1] - a[1]);
  }, [tracks]);
  const total = tracks.reduce((sum, t) => sum + t.size, 0);
  const radius = 54;
  const circle = 2 * Math.PI * radius;
  const parts = TIERS.filter(([id]) => tiers[id].count > 0);
  let at = 0;
  return (
    <div className="org-quality">
      <div className="org-donut">
        <svg viewBox="0 0 136 136" role="img" aria-label={TIERS.map(([id, label]) => `${label}: ${plural(tiers[id].count, 'song')}`).join(', ')}>
          {parts.map(([id, label]) => {
            const length = (tiers[id].count / tracks.length) * circle;
            const offset = at;
            at += length;
            const gap = parts.length > 1 ? 2.5 : 0;
            return (
              <circle
                key={id}
                className={`q-${id}`}
                cx="68"
                cy="68"
                r={radius}
                strokeDasharray={`${Math.max(1, length - gap)} ${circle}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 68 68)"
              >
                <title>{`${label}: ${Math.round((tiers[id].count / tracks.length) * 100)}% of songs`}</title>
              </circle>
            );
          })}
        </svg>
        <div>
          <strong>{formatBytes(total)}</strong>
          <em>{plural(tracks.length, 'song')}</em>
        </div>
      </div>
      <dl>
        {TIERS.map(([id, label]) => (
          <div key={id} className={`q-${id}`}>
            <dt><i />{label}</dt>
            <dd>{tiers[id].count.toLocaleString()}</dd>
            <dd>{tiers[id].count ? formatBytes(tiers[id].bytes) : '—'}</dd>
          </div>
        ))}
      </dl>
      <div className="org-formats">
        {formats.map(([format, count]) => <span key={format}>{format} <em>{count.toLocaleString()}</em></span>)}
      </div>
    </div>
  );
}

export function Stats() {
  const tracks = useLibrary((s) => s.tracks);
  const all = useLibrary((s) => s.catalog.all);
  const { data, failed, reload } = useHistory();
  const [period, setPeriodState] = useState<Period>(keptPeriod);
  const setPeriod = (p: Period) => { keptPeriod = p; setPeriodState(p); };

  const since = periodStart(period);
  const plays = data?.plays;
  const summary = useMemo(
    () => summarizeListening(plays ?? [], (id) => tracks.get(id) ?? data?.gone[id], since),
    [plays, data, tracks, since],
  );
  const daily = useMemo(() => dailySeconds(plays ?? []), [plays]);
  const hours = Math.floor(summary.seconds / 3600);
  const minutes = Math.round((summary.seconds % 3600) / 60);

  const undoClear = () => void window.nocturne.organize.undoClearHistory().then(reload);
  const clear = () => void window.nocturne.organize.clearHistory().then(() => {
    reload();
    toast('Listening history cleared', { action: { label: 'Undo', run: undoClear } });
  });

  if (!all.length && data && !plays?.length) {
    return (
      <div className="page">
        <Heading title="Listening" />
        <NoMusic />
      </div>
    );
  }
  if (failed && !data) {
    return (
      <div className="page">
        <Heading title="Listening" />
        <Empty icon={<Headphones size={44} strokeWidth={1.2} />} title="Couldn’t read your listening history">
          <button type="button" className="btn is-primary" onClick={reload}>Try again</button>
        </Empty>
      </div>
    );
  }

  return (
    <div className="page org-stats">
      <Heading title="Listening">
        <div className="seg" role="group" aria-label="Period">
          {PERIODS.map(([id, label]) => (
            <button type="button" key={label} className={period === id ? 'is-on' : ''} aria-pressed={period === id} onClick={() => setPeriod(id)}>
              {label}
            </button>
          ))}
        </div>
      </Heading>

      <RecapBanner plays={plays} />

      {Boolean(plays?.length) && <div className="org-totals">
        <div className="org-total">
          <strong>
            {hours > 0 && <>{hours.toLocaleString()}<small>h</small> </>}
            {minutes}<small>m</small>
          </strong>
          <em>listened</em>
        </div>
        <Figure icon={<Play size={18} />} value={summary.plays} label={summary.plays === 1 ? 'play' : 'plays'} />
        <Figure icon={<Music2 size={18} />} value={summary.songs} label={summary.songs === 1 ? 'song' : 'songs'} />
        <Figure icon={<UsersRound size={18} />} value={summary.artists.length} label={summary.artists.length === 1 ? 'artist' : 'artists'} />
        <Figure icon={<Flame size={18} />} value={streakDays(daily)} label="day streak" />
      </div>}

      {summary.tracks.length ? (
        <>
          <Panel title="Artists" className="is-bare"><TopArtists artists={summary.artists} /></Panel>
          <div className="org-pair">
            <Panel title="Albums"><TopAlbums albums={summary.albums} /></Panel>
            <Panel
              title="Songs"
              action={(
                <Tool icon={<Play size={13} fill="currentColor" />} title="Play your top songs in order" onClick={() => playTracks(summary.tracks.slice(0, 50).map((t) => t.key).filter((id) => tracks.has(id)), 0, { shuffle: false })}>
                  Play
                </Tool>
              )}
            >
              <TopSongs songs={summary.tracks} />
            </Panel>
          </div>
        </>
      ) : data && (
        <div className="org-silence">
          <Headphones size={40} strokeWidth={1.2} />
          <p>{plays?.length ? 'Nothing in this period' : 'Play something and your favourites appear here'}</p>
          <div className="org-choices">
            {plays?.length ? (
              <button type="button" className="btn is-primary" onClick={() => setPeriod(null)}>Show all time</button>
            ) : (
              <button type="button" className="btn is-primary" onClick={() => playTracks(all.map((t) => t.id), 0, { shuffle: true })}>
                <Shuffle size={16} /> Shuffle my music
              </button>
            )}
            {!plays?.length && data.canUndoClear && (
              <button type="button" className="btn is-glass" onClick={undoClear}><Undo2 size={16} /> Bring back cleared history</button>
            )}
          </div>
        </div>
      )}

      <Panel title="Every day"><Heatmap daily={daily} since={since} /></Panel>
      <div className="org-pair">
        <Panel title="Hours"><Clock hours={summary.hours} /></Panel>
        {all.length > 0 && <Panel title="Library"><Composition tracks={all} /></Panel>}
      </div>
      {(Boolean(plays?.length) || data?.canUndoClear) && (
        <div className="org-footer">
          {data?.canUndoClear && <Tool icon={<Undo2 size={15} />} onClick={undoClear}>Bring back cleared history</Tool>}
          {Boolean(plays?.length) && (
            <Tool icon={<Trash2 size={15} />} title="Statistics start again. Play counts, ratings and playlists stay" onClick={clear}>
              Clear listening history
            </Tool>
          )}
        </div>
      )}
    </div>
  );
}
