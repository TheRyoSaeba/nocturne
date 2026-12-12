import {
  createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState,
  type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject,
} from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, Clock3, MoreHorizontal, Play } from 'lucide-react';
import type { SortKey, Track } from '../../shared/types';
import { formatRelative, formatTime } from '../lib/format';
import { useLibrary } from '../state/library';
import { trackMenu, removeItem } from '../state/menus';
import { openEditor } from '../state/organize';
import { playTracks, toggle, usePlayer } from '../state/player';
import { go, openMenu, useUi } from '../state/ui';
import { filingArtist } from '../lib/catalog';
import { Art, Equalizing, Heartbeat } from './common';

export const ScrollContext = createContext<RefObject<HTMLDivElement | null> | null>(null);
export const DRAG_TYPE = 'application/x-nocturne-tracks';

export type ListSort = { key: SortKey | 'trackNo' | 'manual'; dir: 'asc' | 'desc' };

interface Props {
  tracks: Track[];
  variant?: 'library' | 'album' | 'recent';
  sort?: ListSort;
  onSort?: (key: SortKey) => void;
  onReorder?: (rows: number[], before: number) => void;
  onRemove?: (rows: number[]) => void;
  removeLabel?: string;
  queue?: { ids: string[]; offset: number };
  numbering?: (track: Track, row: number) => string;
  albumArtist?: string;
  focusRow?: { row: number; nonce: number };
}

export function TrackList({ tracks, variant = 'library', sort, onSort, onReorder, onRemove, removeLabel = 'Remove from playlist', queue, numbering, albumArtist, focusRow }: Props) {
  const scroller = useContext(ScrollContext)!;
  const listRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [drop, setDrop] = useState<number | null>(null);
  const anchor = useRef(0);
  const cursor = useRef(0);
  const compact = useLibrary((s) => s.settings.compactRows);
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  const rowHeight = compact ? 38 : 54;

  useLayoutEffect(() => {
    const list = listRef.current;
    const box = scroller.current;
    if (!list || !box) return;
    const measure = () => setMargin(list.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.firstElementChild ?? box);
    return () => observer.disconnect();
  }, [scroller]);

  const virtual = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    scrollMargin: margin,
  });
  useEffect(() => virtual.measure(), [rowHeight, virtual]);
  useEffect(() => {
    if (focusRow) virtual.scrollToIndex(focusRow.row, { align: 'start' });
  }, [focusRow?.nonce]);

  const signature = `${tracks.length}:${tracks[0]?.id}:${tracks[tracks.length - 1]?.id}`;
  useEffect(() => setSelection(new Set()), [signature]);

  const selectedRows = () => [...selection].filter((i) => i < tracks.length).sort((a, b) => a - b);
  const playFrom = (row: number) =>
    queue ? playTracks(queue.ids, queue.offset + row) : playTracks(tracks.map((t) => t.id), row);

  function select(row: number, event: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) {
    cursor.current = row;
    if (event.shiftKey) {
      const [a, b] = [anchor.current, row].sort((x, y) => x - y);
      setSelection(new Set(Array.from({ length: b - a + 1 }, (_, i) => a + i)));
      return;
    }
    anchor.current = row;
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selection);
      if (!next.delete(row)) next.add(row);
      setSelection(next);
    } else setSelection(new Set([row]));
  }

  function menu(event: MouseEvent, row: number) {
    let rows = selectedRows();
    if (!selection.has(row)) {
      rows = [row];
      setSelection(new Set(rows));
      anchor.current = cursor.current = row;
    }
    const ids = rows.map((i) => tracks[i].id);
    openMenu(event, trackMenu(
      ids,
      onRemove ? [removeItem(removeLabel, () => { onRemove(rows); setSelection(new Set()); })] : [],
      rows.length === 1 ? () => playFrom(row) : undefined,
    ));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!tracks.length) return;
    const move = (to: number) => {
      const row = Math.min(tracks.length - 1, Math.max(0, to));
      select(row, { shiftKey: event.shiftKey });
      virtual.scrollToIndex(row);
    };
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / rowHeight) - 2);
    const actions: Record<string, () => void> = {
      ArrowDown: () => move(selection.size ? cursor.current + 1 : 0),
      ArrowUp: () => move(selection.size ? cursor.current - 1 : 0),
      PageDown: () => move(cursor.current + page),
      PageUp: () => move(cursor.current - page),
      Home: () => move(0),
      End: () => move(tracks.length - 1),
      Enter: () => selection.size && playFrom(cursor.current),
      Escape: () => setSelection(new Set()),
      F2: () => openEditor(selectedRows().map((i) => tracks[i].id)),
    };
    let action = actions[event.key];
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      action = () => setSelection(new Set(tracks.map((_, i) => i)));
    }
    if (event.key === 'Delete' && onRemove && selection.size) {
      action = () => { onRemove(selectedRows()); setSelection(new Set()); };
    }
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  }

  function dragStart(event: DragEvent, row: number) {
    let rows = selectedRows();
    if (!selection.has(row)) {
      rows = [row];
      setSelection(new Set(rows));
    }
    const ids = rows.map((i) => tracks[i].id);
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ ids, rows }));
    event.dataTransfer.effectAllowed = 'copyMove';
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    ghost.textContent = rows.length > 1 ? `${rows.length} songs` : tracks[row].title;
    document.body.append(ghost);
    event.dataTransfer.setDragImage(ghost, -8, -8);
    setTimeout(() => ghost.remove());
    useUi.setState({ dragging: ids });
  }

  function dragOver(event: DragEvent, row: number) {
    if (!onReorder || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    setDrop(event.clientY > box.top + box.height / 2 ? row + 1 : row);
  }

  function dropRows(event: DragEvent) {
    const raw = event.dataTransfer.getData(DRAG_TYPE);
    if (!onReorder || !raw || drop === null) return;
    event.preventDefault();
    const { rows } = JSON.parse(raw) as { rows: number[] };
    onReorder(rows, drop);
    setDrop(null);
    setSelection(new Set());
  }

  const header = (key: SortKey, label: React.ReactNode, className: string) => (
    <button
      type="button"
      className={`th ${className} ${sort?.key === key ? 'is-sorted' : ''}`}
      onClick={() => onSort?.(key)}
      disabled={!onSort}
    >
      {label}
      {sort?.key === key && (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  );

  return (
    <div className={`tracks tracks-${variant} ${compact ? 'is-compact' : ''}`} role="grid" aria-rowcount={tracks.length}>
      <div className="tracks-head" role="row">
        <span className="th col-index">#</span>
        {header('title', 'Title', 'col-title')}
        {variant !== 'album' && header('album', 'Album', 'col-album')}
        {variant === 'recent'
          ? header('lastPlayedAt', 'Played', 'col-extra')
          : variant === 'library'
            ? header('addedAt', 'Added', 'col-extra')
            : null}
        {header('playCount', 'Plays', 'col-plays')}
        <span className="th col-like" />
        {header('duration', <Clock3 size={14} />, 'col-time')}
        <span className="th col-more" />
      </div>
      <div
        ref={listRef}
        className="tracks-body"
        style={{ height: virtual.getTotalSize() }}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onDrop={dropRows}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
        onDragEnd={() => { setDrop(null); useUi.setState({ dragging: null }); }}
      >
        {virtual.getVirtualItems().map((item) => {
          const track = tracks[item.index];
          if (!track) return null;
          return (
            <Row
              key={`${track.id}:${item.index}`}
              track={track}
              row={item.index}
              top={item.start - margin}
              height={rowHeight}
              variant={variant}
              selected={selection.has(item.index)}
              current={track.id === currentId}
              playing={track.id === currentId && playing}
              compact={compact}
              number={numbering?.(track, item.index)}
              hideArtist={albumArtist !== undefined && track.artist === albumArtist}
              dropBefore={drop === item.index}
              dropAfter={drop === tracks.length && item.index === tracks.length - 1}
              onClick={(e) => select(item.index, e)}
              onPlay={() => (track.id === currentId ? toggle() : playFrom(item.index))}
              onDoubleClick={() => playFrom(item.index)}
              onMenu={(e) => menu(e, item.index)}
              onDragStart={(e) => dragStart(e, item.index)}
              onDragOver={(e) => dragOver(e, item.index)}
            />
          );
        })}
      </div>
    </div>
  );
}

interface RowProps {
  track: Track;
  row: number;
  top: number;
  height: number;
  variant: 'library' | 'album' | 'recent';
  selected: boolean;
  current: boolean;
  playing: boolean;
  compact: boolean;
  number?: string;
  hideArtist: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onClick: (e: MouseEvent) => void;
  onPlay: () => void;
  onDoubleClick: () => void;
  onMenu: (e: MouseEvent) => void;
  onDragStart: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
}

const Row = memo(function Row(p: RowProps) {
  const { track, variant } = p;
  const stats = useLibrary((s) => s.stats[track.id]);
  const link = (run: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    run();
  };
  const classes = [
    'tr', p.selected && 'is-selected', p.current && 'is-current', track.missing && 'is-missing',
    p.dropBefore && 'drop-before', p.dropAfter && 'drop-after',
  ].filter(Boolean).join(' ');

  return (
    <div
      className={classes}
      role="row"
      aria-selected={p.selected}
      style={{ transform: `translateY(${p.top}px)`, height: p.height }}
      draggable
      onClick={p.onClick}
      onDoubleClick={p.onDoubleClick}
      onContextMenu={p.onMenu}
      onDragStart={p.onDragStart}
      onDragOver={p.onDragOver}
    >
      <span className="col-index">
        <span className="idx">
          {p.current ? <Equalizing playing={p.playing} /> : p.number ?? (variant === 'album' ? track.trackNo ?? '–' : p.row + 1)}
        </span>
        <button
          type="button"
          className="idx-play"
          aria-label={`Play ${track.title}`}
          onClick={(e) => { e.stopPropagation(); if (e.detail < 2) p.onPlay(); }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Play size={14} fill="currentColor" />
        </button>
      </span>
      <span className="col-title">
        {variant !== 'album' && !p.compact && <Art artId={track.artId} label={track.album} size={96} kind="track" />}
        <span className="title-stack">
          <span className="t-title">
            {track.title}
            {track.missing && <em className="tag">Missing</em>}
          </span>
          {!p.hideArtist && (
            <button type="button" className="link t-artist" onClick={link(() => go({ name: 'artist', artist: filingArtist(track) }))}>
              {track.artist}
            </button>
          )}
        </span>
        <span className="leader" aria-hidden />
      </span>
      {variant !== 'album' && (
        <span className="col-album">
          <button type="button" className="link" onClick={link(() => go({ name: 'album', key: track.albumKey }))}>{track.album}</button>
        </span>
      )}
      {variant === 'recent'
        ? <span className="col-extra">{formatRelative(stats?.lastPlayedAt)}</span>
        : variant === 'library'
          ? <span className="col-extra">{formatRelative(track.addedAt)}</span>
          : null}
      <span className="col-plays">{stats?.playCount || ''}</span>
      <span className="col-like"><Heartbeat ids={[track.id]} /></span>
      <span className="col-time">{formatTime(track.duration)}</span>
      <span className="col-more">
        <button type="button" className="more" aria-label="More options" onClick={p.onMenu} onDoubleClick={(e) => e.stopPropagation()}>
          <MoreHorizontal size={16} />
        </button>
      </span>
    </div>
  );
});
