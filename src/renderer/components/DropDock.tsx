import { useEffect, useState, type DragEvent, type ReactNode } from 'react';
import { ListEnd, ListStart, Plus } from 'lucide-react';
import { plural } from '../lib/format';
import { useLibrary } from '../state/library';
import { addToPlaylist, promptNewPlaylist } from '../state/menus';
import { addToQueue, playNext } from '../state/player';
import { toast, useUi } from '../state/ui';
import { Art } from './common';
import { DRAG_TYPE } from './TrackList';

export function DropDock() {
  const dragging = useUi((s) => s.dragging);
  const playlists = useLibrary((s) => s.playlists);
  const tracks = useLibrary((s) => s.tracks);
  const [over, setOver] = useState<string | null>(null);

  useEffect(() => {
    const end = () => setTimeout(() => useUi.setState({ dragging: null }));
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    return () => {
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
    };
  }, []);

  if (!dragging) return null;

  const slot = (key: string, label: string, content: ReactNode, use: (ids: string[]) => void) => (
    <div
      key={key}
      className={`drop-slot ${over === key ? 'is-over' : ''}`}
      onDragOver={(e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        setOver(key);
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(e: DragEvent) => {
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        setOver(null);
        if (!raw) return;
        e.preventDefault();
        use((JSON.parse(raw) as { ids: string[] }).ids);
      }}
    >
      <span className="drop-face">{content}</span>
      <span className="drop-label">{label}</span>
    </div>
  );

  return (
    <div className="drop-dock glass" aria-label="Drop targets">
      {slot('next', 'Play next', <ListStart size={22} />, (ids) => { playNext(ids); toast('Playing next'); })}
      {slot('queue', 'Queue', <ListEnd size={22} />, (ids) => { addToQueue(ids); toast(`Added ${plural(ids.length, 'song')}`); })}
      {playlists.slice(-6).map((p) => {
        const art = p.trackIds.map((id) => tracks.get(id)?.artId).find(Boolean);
        return slot(p.id, p.name, <Art artId={art} label={p.name} size={160} />, (ids) => addToPlaylist(p.id, ids));
      })}
      {slot('new', 'New', <Plus size={22} />, (ids) => promptNewPlaylist(ids))}
    </div>
  );
}
