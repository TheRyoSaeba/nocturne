import { memo, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { Play, Shuffle } from 'lucide-react';
import type { Album, Artist } from '../lib/catalog';
import { artUrl } from '../lib/color';
import { hueOf } from '../lib/format';
import { useLibrary } from '../state/library';
import { albumMenu, artistMenu } from '../state/menus';
import { playTracks, usePlayer } from '../state/player';
import { go, openMenu, useUi } from '../state/ui';
import { Art } from './common';
import { DRAG_TYPE } from './TrackList';

export const playAlbum = (album: Album) => playTracks(album.tracks.map((t) => t.id), 0, { shuffle: false });

export function dragAlbum(event: DragEvent, album: Album): void {
  const ids = album.tracks.map((t) => t.id);
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ ids, rows: [] }));
  event.dataTransfer.effectAllowed = 'copy';
  setTimeout(() => useUi.setState({ dragging: ids }));
}

export const Tile = memo(function Tile({ album, feature = false }: { album: Album; feature?: boolean }) {
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const current = useLibrary((s) => (currentId ? s.tracks.get(currentId)?.albumKey === album.key : false));
  return (
    <div
      className={`tile ${feature ? 'is-feature' : ''} ${current ? 'is-current' : ''} ${album.artId ? '' : 'no-art'}`}
      onContextMenu={(e) => openMenu(e, albumMenu(album))}
      draggable
      onDragStart={(e) => dragAlbum(e, album)}
    >
      {album.artId && <i className="tile-glow" style={{ '--art': `url("${artUrl(album.artId, 96)}")` } as CSSProperties} />}
      <Art artId={album.artId} label={album.title} size={feature ? 640 : 360} />
      <button type="button" className="tile-hit" aria-label={`Open ${album.title} by ${album.artist}`} onClick={() => go({ name: 'album', key: album.key })} />
      <div className="tile-over">
        <span className="tile-names">
          <strong>{album.title}</strong>
          <span>{album.artist}</span>
        </span>
        <button type="button" className="orb tile-play" aria-label={`Play ${album.title}`} onClick={() => playAlbum(album)}>
          <Play size={17} fill="currentColor" className="nudge" />
        </button>
      </div>
    </div>
  );
});

export const Round = memo(function Round({ artist }: { artist: Artist }) {
  return (
    <button type="button" className="round" onClick={() => go({ name: 'artist', artist: artist.name })} onContextMenu={(e) => openMenu(e, artistMenu(artist))}>
      <Art artId={artist.artId} label={artist.name} size={320} kind="artist" />
      <span>{artist.name}</span>
    </button>
  );
});

export function PlayButtons({ ids, children }: { ids: string[]; children?: ReactNode }) {
  return (
    <div className="actions">
      <button type="button" className="orb is-hero" title="Play" aria-label="Play" disabled={!ids.length} onClick={() => playTracks(ids, 0, { shuffle: false })}>
        <Play size={24} fill="currentColor" className="nudge" />
      </button>
      <button type="button" className="orb is-glass" title="Shuffle" aria-label="Shuffle" disabled={!ids.length} onClick={() => playTracks(ids, 0, { shuffle: true })}>
        <Shuffle size={18} />
      </button>
      {children}
    </div>
  );
}

interface CardProps {
  name: string;
  artIds?: string[];
  icon?: ReactNode;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onDropIds?: (ids: string[]) => void;
  tone?: 'gradient' | 'add';
}

export function Card({ name, artIds = [], icon, onClick, onContextMenu, onDropIds, tone }: CardProps) {
  const covers = artIds.slice(0, 4);
  const collage = covers.length === 4 ? covers : covers.slice(0, 1);
  return (
    <button
      type="button"
      className={`card ${tone ? `is-${tone}` : ''} ${covers.length ? 'has-art' : ''}`}
      style={{ '--hue': hueOf(name) } as CSSProperties}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDragOver={(e) => {
        if (!onDropIds || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.currentTarget.classList.add('is-drop');
      }}
      onDragLeave={(e) => e.currentTarget.classList.remove('is-drop')}
      onDrop={(e) => {
        e.currentTarget.classList.remove('is-drop');
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (raw && onDropIds) onDropIds((JSON.parse(raw) as { ids: string[] }).ids);
      }}
    >
      {covers.length > 0 && (
        <span className={`card-art ${collage.length === 4 ? 'is-four' : ''}`}>
          {collage.map((id) => <Art key={id} artId={id} label={name} size={320} />)}
        </span>
      )}
      {icon && <span className="card-icon">{icon}</span>}
      <span className="card-name">{name}</span>
    </button>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
