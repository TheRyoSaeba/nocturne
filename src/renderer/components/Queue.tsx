import { useRef, useState, type DragEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { GripVertical, ListPlus, Trash2, X } from 'lucide-react';
import { formatDuration, formatTime, plural } from '../lib/format';
import { isLiveId } from '../lib/remote';
import { useLibrary } from '../state/library';
import { promptNewPlaylist, trackMenu, removeItem } from '../state/menus';
import { addToQueue, clearUpcoming, jumpTo, moveInQueue, removeFromQueue, usePlayer, type QueueItem } from '../state/player';
import { openMenu, toast, useUi } from '../state/ui';
import { Art, Empty, Equalizing, IconButton } from './common';
import { DRAG_TYPE } from './TrackList';

const ROW = 52;
const MOVE_TYPE = 'application/x-nocturne-queue';

function QueueRow({ item, index, current }: { item: QueueItem; index: number; current: boolean }) {
  const track = useLibrary((s) => s.tracks.get(item.id));
  const playing = usePlayer((s) => s.playing);
  if (!track) return null;
  return (
    <div
      className={`q-row ${current ? 'is-current' : ''}`}
      onDoubleClick={() => jumpTo(index)}
      onContextMenu={(e) => openMenu(e, trackMenu(
        [track.id],
        current ? [] : [removeItem('Remove from queue', () => removeFromQueue(item.uid))],
        () => jumpTo(index),
      ))}
    >
      <button type="button" className="q-art" aria-label={`Play ${track.title}`} onClick={() => jumpTo(index)}>
        <Art artId={track.artId} label={track.album} size={96} kind="track" />
        {current && <Equalizing playing={playing} />}
      </button>
      <span className="title-stack">
        <span className="t-title">{track.title}</span>
        <span className="t-artist">{track.artist}</span>
      </span>
      <span className="q-time">{isLiveId(track.id) ? 'Live' : formatTime(track.duration)}</span>
      {!current && (
        <IconButton label="Remove from queue" size="sm" className="q-remove" onClick={(e) => { e.stopPropagation(); removeFromQueue(item.uid); }}>
          <X size={14} />
        </IconButton>
      )}
    </div>
  );
}

export function QueueList() {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const tracks = useLibrary((s) => s.tracks);
  const dragging = useUi((s) => s.dragging);
  const scroller = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const start = index + 1;
  const upcoming = Math.max(0, queue.length - start);

  const virtual = useVirtualizer({
    count: upcoming,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 8,
    scrollMargin: 130,
  });

  if (!queue.length) {
    return (
      <div
        className="queue-empty"
        onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(DRAG_TYPE);
          if (raw) addToQueue((JSON.parse(raw) as { ids: string[] }).ids);
        }}
      >
        <Empty icon={<ListPlus size={44} strokeWidth={1.2} />} title="Empty" />
      </div>
    );
  }

  const remaining = queue.slice(start).reduce((sum, q) => sum + (tracks.get(q.id)?.duration ?? 0), 0);

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(MOVE_TYPE) || e.dataTransfer.types.includes(DRAG_TYPE);
  const onDrop = (e: DragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    const moved = e.dataTransfer.getData(MOVE_TYPE);
    const added = e.dataTransfer.getData(DRAG_TYPE);
    const target = drop ?? queue.length;
    if (moved) {
      const from = Number(moved);
      moveInQueue(from, target > from ? target - 1 : target);
    } else if (added) addToQueue((JSON.parse(added) as { ids: string[] }).ids);
    setDrop(null);
  };

  return (
    <div
      ref={scroller}
      className={`queue ${dragging ? 'is-target' : ''}`}
      onDragOver={(e) => accepts(e) && e.preventDefault()}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
      onDrop={onDrop}
    >
      <div className="q-head">
        <div className="q-label">Now playing</div>
        {queue[index] && <QueueRow item={queue[index]} index={index} current />}
        <div className="q-label q-label-next">
          <span>Next up{upcoming ? ` · ${remaining ? `${plural(upcoming, 'song')}, ${formatDuration(remaining)}` : plural(upcoming, 'station')}` : ''}</span>
        </div>
      </div>
      {!upcoming && <p className="q-note">Nothing else is queued.</p>}
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((v) => {
          const at = start + v.index;
          const item = queue[at];
          if (!item) return null;
          return (
            <div
              key={item.uid}
              className={`q-slot ${drop === at ? 'drop-before' : ''} ${drop === queue.length && at === queue.length - 1 ? 'drop-after' : ''}`}
              style={{ transform: `translateY(${v.start - 130}px)`, height: ROW }}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(MOVE_TYPE, String(at));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!accepts(e)) return;
                const box = e.currentTarget.getBoundingClientRect();
                setDrop(e.clientY > box.top + box.height / 2 ? at + 1 : at);
              }}
              onDragEnd={() => setDrop(null)}
            >
              <GripVertical size={14} className="q-grip" />
              <QueueRow item={item} index={at} current={false} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function QueueActions() {
  const count = usePlayer((s) => s.queue.length);
  const index = usePlayer((s) => s.index);
  return (
    <>
      <IconButton label="Save queue as playlist" size="sm" disabled={!count} onClick={() => promptNewPlaylist([...new Set(usePlayer.getState().queue.map((q) => q.id))])}>
        <ListPlus size={15} />
      </IconButton>
      <IconButton label="Clear upcoming songs" size="sm" disabled={count <= index + 1} onClick={() => { const undo = clearUpcoming(); toast('Queue cleared', { action: { label: 'Undo', run: undo } }); }}>
        <Trash2 size={15} />
      </IconButton>
    </>
  );
}
