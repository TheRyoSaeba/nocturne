import { memo, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import {
  Check, CheckCheck, CopyCheck, EyeOff, FolderOpen, ImageDown, Music2, Pencil, Play, Sparkles, Star, Undo2,
} from 'lucide-react';
import { findDuplicates, gapsOf, GAPS, type Gap } from '../../shared/organize';
import type { Track } from '../../shared/types';
import { Art, Empty, Equalizing, IconButton } from '../components/common';
import { BackupControls, QualityChip } from '../components/MetadataEditor';
import { formatBytes, formatTime, plural } from '../lib/format';
import { useLibrary } from '../state/library';
import { findArtwork, hideSongs, openEditor, restoreSongs, useOrganize, type TidyTab } from '../state/organize';
import { playTracks, toggle, usePlayer } from '../state/player';
import { go } from '../state/ui';
import { Heading, NoMusic, Tool } from './Library';
import '../styles/organize.css';

const tail = (file: string) => file.split(/[\\/]/).slice(-2).join(' / ');

function Duplicates({ groups, onGaps }: { groups: Track[][]; onGaps: () => void }) {
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  const [limit, setLimit] = useState(40);
  if (!groups.length) {
    return (
      <Empty icon={<Sparkles size={44} strokeWidth={1.2} />} title="No duplicates">
        <p className="org-say">Songs with the same title, artist and length would be listed here.</p>
        <button type="button" className="btn is-glass" onClick={onGaps}>Check for missing info</button>
      </Empty>
    );
  }
  const extras = groups.flatMap((g) => g.slice(1).map((t) => t.id));

  return (
    <>
      <div className="org-bar">
        <span className="org-hint"><Star size={13} fill="currentColor" /> marks the best copy. Removing keeps the file on your disk.</span>
        <span className="org-spacer" />
        <button type="button" className="btn is-glass" onClick={() => void hideSongs(extras)}>
          <CheckCheck size={16} /> Keep only the best of each
        </button>
      </div>
      {groups.slice(0, limit).map((group) => (
        <article className="org-dupe" key={group.map((t) => t.id).join()}>
          <Art artId={group.find((t) => t.artId)?.artId} label={group[0].album} size={240} />
          <div>
            <header>
              <h3 title={group[0].title}>{group[0].title}</h3>
              <span>{group[0].artist}</span>
              <Tool icon={<CheckCheck size={15} />} title="Remove the other copies from your library" onClick={() => void hideSongs(group.slice(1).map((t) => t.id))}>
                Keep best
              </Tool>
            </header>
            <ul>
              {group.map((t, i) => (
                <li key={t.id} className={t.id === current ? 'is-current' : ''}>
                  <button
                    type="button"
                    className="org-play"
                    title={t.id === current && playing ? 'Pause' : 'Play this copy'}
                    aria-label={`Play the copy in ${tail(t.path)}`}
                    disabled={t.missing}
                    onClick={() => (t.id === current ? toggle() : playTracks([t.id], 0, { shuffle: false }))}
                  >
                    {t.id === current ? <Equalizing playing={playing} /> : <Play size={14} fill="currentColor" />}
                  </button>
                  <span className="org-best" title={i === 0 ? 'Best copy' : undefined}>{i === 0 && <Star size={13} fill="currentColor" />}</span>
                  <QualityChip track={t} />
                  <span className="org-copy" title={t.path}>
                    <span>{tail(t.path)}</span>
                    <em>{[formatTime(t.duration), formatBytes(t.size), t.album, t.missing ? 'file missing' : null].filter(Boolean).join(' · ')}</em>
                  </span>
                  <IconButton label="Show in Explorer" size="sm" onClick={() => window.nocturne.showInFolder(t.id)}><FolderOpen size={15} /></IconButton>
                  <IconButton label="Remove from library" size="sm" onClick={() => void hideSongs([t.id])}><EyeOff size={15} /></IconButton>
                </li>
              ))}
            </ul>
          </div>
        </article>
      ))}
      {groups.length > limit && (
        <button type="button" className="btn is-glass org-more" onClick={() => setLimit(limit + 40)}>Show more</button>
      )}
    </>
  );
}

const GAP_NAMES: Record<Gap, [filter: string, card: string]> = {
  art: ['Artwork', 'artwork'],
  artist: ['Artist', 'artist'],
  album: ['Album', 'album'],
  genre: ['Genre', 'genre'],
  year: ['Year', 'year'],
  trackNo: ['Track number', 'track number'],
};

interface Incomplete { track: Track; gaps: Gap[] }

const GapCard = memo(function GapCard({ entry, chosen, onChoose }: {
  entry: Incomplete; chosen: boolean; onChoose: (id: string) => void;
}) {
  const { track, gaps } = entry;
  const missing = `No ${gaps.map((g) => GAP_NAMES[g][1]).join(', ')}`;
  return (
    <div className={`org-gap ${chosen ? 'is-on' : ''}`}>
      <button type="button" className="org-gap-art" aria-label={`Select ${track.title}`} aria-pressed={chosen} title="Select" onClick={() => onChoose(track.id)}>
        <Art artId={track.artId} label={track.album} size={120} kind="track" />
        <i><Check size={18} /></i>
      </button>
      <span className="org-gap-text">
        <strong title={track.path}>{track.title}</strong>
        <em>{track.artist} · {track.album}</em>
        <span title={missing}>{missing}</span>
      </span>
      {findArtwork && !track.artId && track.album !== 'Unknown Album' && (
        <IconButton label="Find artwork for this album" onClick={() => findArtwork!(track.albumKey)}><ImageDown size={16} /></IconButton>
      )}
      <IconButton label="Edit info" onClick={() => openEditor([track.id])}><Pencil size={16} /></IconButton>
    </div>
  );
});

function Gaps({ entries }: { entries: Incomplete[] }) {
  const asked = useOrganize((s) => s.tidy.gap);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(120);
  const counts = useMemo(() => {
    const out = new Map<Gap, number>();
    for (const e of entries) for (const g of e.gaps) out.set(g, (out.get(g) ?? 0) + 1);
    return out;
  }, [entries]);
  const wanted = asked && counts.has(asked) ? asked : null;
  const want = (gap: Gap | null) => useOrganize.setState({ tidy: { tab: 'gaps', gap } });
  const shown = wanted ? entries.filter((e) => e.gaps.includes(wanted)) : entries;
  const selected = shown.filter((e) => chosen.has(e.track.id)).map((e) => e.track.id);
  const choose = useMemo(() => (id: string) => setChosen((old) => {
    const next = new Set(old);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);

  if (!entries.length) {
    return (
      <Empty icon={<Sparkles size={44} strokeWidth={1.2} />} title="Every song is complete">
        <button type="button" className="btn is-glass" onClick={() => go({ name: 'albums' })}>Browse albums</button>
      </Empty>
    );
  }
  const every = selected.length === shown.length;
  return (
    <>
      <div className="org-bar">
        <div className="org-pills is-wrapping" role="group" aria-label="Show songs missing">
          <span>Missing</span>
          {GAPS.filter((g) => counts.has(g)).map((gap) => (
            <button type="button" key={gap} className={wanted === gap ? 'is-on' : ''} aria-pressed={wanted === gap} onClick={() => want(wanted === gap ? null : gap)}>
              <em>{GAP_NAMES[gap][0]}</em>
              <small>{counts.get(gap)}</small>
            </button>
          ))}
        </div>
        <span className="org-spacer" />
        <Tool icon={<CheckCheck size={16} />} active={every} onClick={() => setChosen(every ? new Set() : new Set(shown.map((e) => e.track.id)))}>
          {every ? 'Select none' : 'Select all'}
        </Tool>
        <button
          type="button"
          className="btn is-primary"
          disabled={!selected.length}
          title={selected.length ? undefined : 'Click covers to select songs, then edit them together'}
          onClick={() => openEditor(selected)}
        >
          <Pencil size={15} /> {selected.length ? `Edit ${selected.length}` : 'Edit selected'}
        </button>
      </div>
      <div className="org-gaps">
        {shown.slice(0, limit).map((entry) => (
          <GapCard key={entry.track.id} entry={entry} chosen={chosen.has(entry.track.id)} onChoose={choose} />
        ))}
      </div>
      {shown.length > limit && (
        <button type="button" className="btn is-glass org-more" onClick={() => setLimit(limit + 200)}>Show more</button>
      )}
    </>
  );
}

function Removed() {
  const hidden = useOrganize((s) => s.hidden);
  const [limit, setLimit] = useState(100);
  if (!hidden.length) {
    return (
      <Empty icon={<EyeOff size={44} strokeWidth={1.2} />} title="Nothing removed">
        <p className="org-say">Right-click a song or album and choose Remove from library. It stays on your disk and can be restored here.</p>
        <button type="button" className="btn is-glass" onClick={() => go({ name: 'songs' })}><Music2 size={16} /> Browse songs</button>
      </Empty>
    );
  }
  return (
    <>
      <div className="org-bar">
        <span className="org-hint">These files are still on your disk</span>
        <span className="org-spacer" />
        <button type="button" className="btn is-glass" onClick={() => void restoreSongs(hidden.map((h) => h.id))}>
          <Undo2 size={15} /> Restore all
        </button>
      </div>
      <ul className="org-removed">
        {hidden.slice(0, limit).map((h) => (
          <li key={h.id}>
            <Art artId={h.track?.artId} label={h.track?.album ?? h.title} size={96} kind="track" />
            <span>
              <strong>{h.title}</strong>
              <em>{h.artist}</em>
            </span>
            <span className="org-path" title={h.path}>{tail(h.path)}</span>
            {h.track && <IconButton label="Show in Explorer" size="sm" onClick={() => window.nocturne.showInFolder(h.id)}><FolderOpen size={15} /></IconButton>}
            <Tool icon={<Undo2 size={15} />} aria-label={`Restore ${h.title}`} onClick={() => void restoreSongs([h.id])}>Restore</Tool>
          </li>
        ))}
      </ul>
      {hidden.length > limit && (
        <button type="button" className="btn is-glass org-more" onClick={() => setLimit(limit + 200)}>Show more</button>
      )}
    </>
  );
}

const TAB_ORDER: TidyTab[] = ['duplicates', 'gaps', 'hidden'];

export function Tidy() {
  const all = useLibrary((s) => s.catalog.all);
  const hidden = useOrganize((s) => s.hidden.length);
  const tab = useOrganize((s) => s.tidy.tab);
  const groups = useMemo(() => findDuplicates(all), [all]);
  const entries = useMemo(
    () => all.map((track) => ({ track, gaps: gapsOf(track) })).filter((e) => e.gaps.length),
    [all],
  );
  const setTab = (next: TidyTab) => useOrganize.setState({ tidy: { tab: next, gap: null } });
  const complete = all.length ? Math.floor(((all.length - entries.length) / all.length) * 100) : 100;

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = TAB_ORDER[(TAB_ORDER.indexOf(tab) + step + TAB_ORDER.length) % TAB_ORDER.length];
    setTab(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };

  const tabs: { id: TidyTab; label: string; value: number; art: ReactNode }[] = [
    { id: 'duplicates', label: 'Duplicates', value: groups.length, art: <CopyCheck size={24} /> },
    {
      id: 'gaps', label: 'Missing info', value: entries.length,
      art: (
        <span className="org-dial" style={{ '--done': `${complete}%` } as CSSProperties} title={`${complete}% of songs are complete`}>
          <b>{complete}%</b>
        </span>
      ),
    },
    { id: 'hidden', label: 'Removed', value: hidden, art: <EyeOff size={24} /> },
  ];

  if (!all.length && !hidden) {
    return (
      <div className="page">
        <Heading title="Tidy"><BackupControls /></Heading>
        <NoMusic />
      </div>
    );
  }

  return (
    <div className="page">
      <Heading title="Tidy"><BackupControls /></Heading>
      <div className="org-tabs" role="tablist" onKeyDown={onKey}>
        {tabs.map((t) => (
          <button
            type="button"
            role="tab"
            key={t.id}
            data-tab={t.id}
            tabIndex={tab === t.id ? 0 : -1}
            aria-selected={tab === t.id}
            className={tab === t.id ? 'is-on' : ''}
            onClick={() => setTab(t.id)}
          >
            <span className="org-tab-art">{t.art}</span>
            <span>
              <strong>{t.value.toLocaleString()}</strong>
              <em>{t.label}</em>
            </span>
          </button>
        ))}
      </div>
      <div role="tabpanel" key={tab} className="org-tabpanel">
        {tab === 'duplicates' && <Duplicates groups={groups} onGaps={() => setTab('gaps')} />}
        {tab === 'gaps' && <Gaps entries={entries} />}
        {tab === 'hidden' && <Removed />}
      </div>
      {all.length > 0 && <p className="org-say is-under">{plural(all.length, 'song')} checked</p>}
    </div>
  );
}
