import {
  createElement, useMemo, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode,
} from 'react';
import { Disc3, HardDriveDownload, Heart, LibraryBig, ListEnd, Pencil, Play, Plus, Shuffle, Trash2, X } from 'lucide-react';
import { PlayButtons, Tile } from '../components/Cards';
import { Art, Empty } from '../components/common';
import { DRAG_TYPE } from '../components/TrackList';
import type { Album, Catalog } from '../lib/catalog';
import { formatDuration, hueOf, plural } from '../lib/format';
import { useLibrary } from '../state/library';
import {
  addToCollection, deleteCollection, exportItem, exportSongs, goOrganize, LIKED_ALBUMS, moveInCollection,
  openPicker, promptNewCollection, promptRenameCollection, removeFromCollection, resolveAlbums, useOrganize,
} from '../state/organize';
import { addToQueue, playTracks } from '../state/player';
import { openMenu, type MenuItem } from '../state/ui';
import { BrowseHeading, Tool } from './Library';
import '../styles/organize.css';

function draggedAlbums(event: DragEvent, catalog: Catalog): Album[] {
  const raw = event.dataTransfer.getData(DRAG_TYPE);
  if (!raw) return [];
  const { ids } = JSON.parse(raw) as { ids: string[] };
  const tracks = useLibrary.getState().tracks;
  const keys = new Set(ids.map((id) => tracks.get(id)?.albumKey));
  return catalog.albums.filter((a) => keys.has(a.key));
}

const songIds = (albums: Album[]) => albums.flatMap((a) => a.tracks.map((t) => t.id));
const menuIcon = (icon: typeof Play) => createElement(icon, { size: 15 });

function collectionMenuItems(id: string, name: string, albums: Album[]): MenuItem[] {
  const ids = songIds(albums);
  const collection = useOrganize.getState().collections.find((c) => c.id === id);
  return [
    { label: 'Play', icon: menuIcon(Play), disabled: !ids.length, run: () => playTracks(ids, 0, { shuffle: false }) },
    { label: 'Shuffle', icon: menuIcon(Shuffle), disabled: !ids.length, run: () => playTracks(ids, 0, { shuffle: true }) },
    { label: 'Add to queue', icon: menuIcon(ListEnd), disabled: !ids.length, run: () => addToQueue(ids) },
    { separator: true },
    { label: 'Add albums…', icon: menuIcon(Plus), run: () => openPicker(id) },
    exportItem(ids, name),
    ...(collection ? [
      { label: 'Rename…', icon: menuIcon(Pencil), run: () => promptRenameCollection(collection) },
      { separator: true },
      { label: 'Delete collection', icon: menuIcon(Trash2), danger: true, run: () => deleteCollection(id) },
    ] : []),
  ];
}

function Fan({ albums, icon }: { albums: Album[]; icon: ReactNode }) {
  const front = albums.slice(0, 4);
  if (!front.length) return <span className="org-crate-empty">{icon}</span>;
  return (
    <span className={`org-crate-fan n${front.length}`}>
      {front.map((a) => <Art key={a.key} artId={a.artId} label={a.title} size={360} />)}
    </span>
  );
}

function Crate({ name, albums, icon, hue, onClick, onContextMenu, onAlbums }: {
  name: string;
  albums: Album[];
  icon: ReactNode;
  hue?: number;
  onClick: () => void;
  onContextMenu?: (e: MouseEvent) => void;
  onAlbums?: (albums: Album[]) => void;
}) {
  const catalog = useLibrary((s) => s.catalog);
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className={`org-crate ${over ? 'is-drop' : ''}`}
      style={{ '--hue': hue ?? hueOf(name) } as CSSProperties}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDragOver={(e) => {
        if (!onAlbums || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!onAlbums) return;
        e.preventDefault();
        onAlbums(draggedAlbums(e, catalog));
      }}
    >
      <span className="org-crate-stage">
        <Fan albums={albums} icon={icon} />
      </span>
      <span className="org-crate-name">{name}</span>
      <em>{albums.length || ''}</em>
    </button>
  );
}

export function CollectionShelf() {
  const catalog = useLibrary((s) => s.catalog);
  const collections = useOrganize((s) => s.collections);
  const liked = useOrganize((s) => s.likedAlbums);
  const likedAlbums = useMemo(() => resolveAlbums(liked, catalog), [liked, catalog]);
  return (
    <div className="org-shelf">
      <Crate
        name="Liked albums"
        hue={340}
        albums={likedAlbums}
        icon={<Heart size={44} fill="currentColor" />}
        onClick={() => goOrganize({ name: 'collection', id: LIKED_ALBUMS })}
        onContextMenu={(e) => openMenu(e, collectionMenuItems(LIKED_ALBUMS, 'Liked albums', likedAlbums))}
        onAlbums={(albums) => addToCollection(LIKED_ALBUMS, albums)}
      />
      {collections.map((c) => {
        const albums = resolveAlbums(c.albums, catalog);
        return (
          <Crate
            key={c.id}
            name={c.name}
            albums={albums}
            icon={<LibraryBig size={44} strokeWidth={1.4} />}
            onClick={() => goOrganize({ name: 'collection', id: c.id })}
            onContextMenu={(e) => openMenu(e, collectionMenuItems(c.id, c.name, albums))}
            onAlbums={(dropped) => addToCollection(c.id, dropped)}
          />
        );
      })}
      <Crate
        name="New collection"
        hue={260}
        albums={[]}
        icon={<Plus size={46} strokeWidth={1.3} />}
        onClick={() => promptNewCollection()}
        onAlbums={(albums) => promptNewCollection(albums)}
      />
    </div>
  );
}

export function Collections() {
  const none = useOrganize((s) => s.loaded && !s.collections.length);
  return (
    <div className="page">
      <BrowseHeading active="collections" />
      <CollectionShelf />
      {none && (
        <p className="org-say is-under">
          A collection is a shelf of albums. Right-click any album and choose Add to collection, or drag covers onto one.
        </p>
      )}
    </div>
  );
}

export function CollectionView({ id }: { id: string }) {
  const catalog = useLibrary((s) => s.catalog);
  const loaded = useOrganize((s) => s.loaded);
  const collection = useOrganize((s) => s.collections.find((c) => c.id === id));
  const liked = useOrganize((s) => s.likedAlbums);
  const isLiked = id === LIKED_ALBUMS;
  const refs = isLiked ? liked : collection?.albums;
  const albums = useMemo(() => resolveAlbums(refs ?? [], catalog), [refs, catalog]);
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);

  if (!isLiked && !collection) {
    return loaded ? (
      <Empty icon={<LibraryBig size={44} strokeWidth={1.2} />} title="Collection not found">
        <button type="button" className="btn is-glass" onClick={() => goOrganize({ name: 'collections' })}>Collections</button>
      </Empty>
    ) : null;
  }

  const name = isLiked ? 'Liked albums' : collection!.name;
  const ids = songIds(albums);
  const duration = albums.reduce((sum, a) => sum + a.duration, 0);
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);
  const drop = (event: DragEvent, onto?: Album) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setTarget(null);
    if (dragged && onto && !isLiked) moveInCollection(id, dragged, onto.key);
    else if (!dragged) addToCollection(id, draggedAlbums(event, catalog));
    setDragged(null);
  };
  const stored = (album: Album) => refs!.find((r) => r.key === album.key || (r.title === album.title && r.artist === album.artist))?.key ?? album.key;
  const nudge = (event: KeyboardEvent<HTMLDivElement>, at: number) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!event.shiftKey || !step || isLiked) return;
    event.preventDefault();
    event.stopPropagation();
    const other = albums[at + step];
    if (other) moveInCollection(id, stored(albums[at]), stored(other));
  };

  return (
    <div
      className="page org-collection"
      onDragOver={(e) => { if (accepts(e)) e.preventDefault(); }}
      onDrop={(e) => drop(e)}
      onDragEnd={() => { setDragged(null); setTarget(null); }}
    >
      <header className="org-hero">
        <span className="org-crate-stage" style={{ '--hue': isLiked ? 340 : hueOf(name) } as CSSProperties}>
          <Fan albums={albums} icon={isLiked ? <Heart size={60} fill="currentColor" /> : <LibraryBig size={60} strokeWidth={1.3} />} />
        </span>
        <div>
          <h1 className={name.length > 18 ? 'is-long' : ''}>{name}</h1>
          <p>
            {albums.length ? `${plural(albums.length, 'album')} · ${formatDuration(duration)}` : ''}
            {albums.length > 1 && !isLiked && <em>Drag covers to reorder, or Shift and arrow keys</em>}
          </p>
          <PlayButtons ids={ids}>
            <Tool icon={<Plus size={16} />} onClick={() => openPicker(id)}>Add albums</Tool>
            <Tool icon={<HardDriveDownload size={16} />} disabled={!ids.length} title="Copy the songs into a folder" onClick={() => void exportSongs(ids, name)}>Export</Tool>
            {!isLiked && (
              <>
                <Tool icon={<Pencil size={16} />} onClick={() => promptRenameCollection(collection!)}>Rename</Tool>
                <Tool icon={<Trash2 size={16} />} title="Delete the collection; the albums stay" onClick={() => { deleteCollection(id); goOrganize({ name: 'collections' }); }}>
                  Delete
                </Tool>
              </>
            )}
          </PlayButtons>
        </div>
      </header>
      {albums.length ? (
        <div className="wall">
          {albums.map((album, at) => (
            <div
              key={album.key}
              className={`org-slot ${target === album.key && dragged && dragged !== stored(album) ? 'is-target' : ''}`}
              onKeyDown={(e) => nudge(e, at)}
              onDragStart={() => setDragged(stored(album))}
              onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); e.stopPropagation(); setTarget(album.key); } }}
              onDrop={(e) => drop(e, { ...album, key: stored(album) })}
            >
              <Tile album={album} />
              <button
                type="button"
                className="org-slot-remove"
                title={isLiked ? 'Unlike' : 'Remove from collection'}
                aria-label={`Remove ${album.title}`}
                onClick={() => removeFromCollection(id, album)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <Empty icon={<Disc3 size={44} strokeWidth={1.2} />} title={isLiked ? 'No liked albums yet' : 'No albums yet'}>
          <p className="org-say">
            {isLiked
              ? 'Add some here, or right-click any album and choose Like album.'
              : 'Add some here, or right-click any album and choose Add to collection.'}
          </p>
          <button type="button" className="btn is-primary" onClick={() => openPicker(id)}><Plus size={16} /> Add albums</button>
        </Empty>
      )}
    </div>
  );
}
