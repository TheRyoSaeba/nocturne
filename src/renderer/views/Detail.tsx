import { useMemo } from 'react';
import { Download, ListMusic, ListPlus, MoreHorizontal, Pencil, Search as SearchIcon, Trash2 } from 'lucide-react';
import { PlayButtons, Round, Section, Tile } from '../components/Cards';
import { ArtButton } from '../components/ArtworkPicker';
import { AlbumHeart } from '../components/MetadataEditor';
import { Art, Empty, IconButton } from '../components/common';
import { TrackList } from '../components/TrackList';
import {
  BUILT_IN_SMART, compareAlbumOrder, compareText, evaluateSmart, filingArtist, search, VARIOUS,
} from '../lib/catalog';
import { formatDuration } from '../lib/format';
import { createPlaylist, deleteSmartPlaylist, editPlaylist, useLibrary } from '../state/library';
import { albumMenu, artistMenu, exportPlaylist, playlistMenu, removePlaylist, renamePlaylist } from '../state/menus';
import { go, openDialog, openMenu, toast, useUi } from '../state/ui';
import { Heading, Missing } from './Library';
import type { Track } from '../../shared/types';

const total = (tracks: Track[]) => tracks.reduce((sum, t) => sum + t.duration, 0);

export function AlbumView({ albumKey }: { albumKey: string }) {
  const album = useLibrary((s) => s.catalog.albumByKey.get(albumKey));
  const catalog = useLibrary((s) => s.catalog);
  if (!album) return <Missing />;
  const ids = album.tracks.map((t) => t.id);
  const discs = [...new Set(album.tracks.map((t) => t.discNo ?? 1))];
  const others = (catalog.artistByName.get(album.artist)?.albums ?? []).filter((a) => a.key !== album.key);

  return (
    <div className="page">
      <div className="sheet">
        <div className="sheet-art art-change-host" onContextMenu={(e) => openMenu(e, albumMenu(album))}>
          <Art artId={album.artId} label={album.title} size={900} />
          <ArtButton target={{ type: 'album', key: album.key }} />
        </div>
        <div className="sheet-body">
          <h1 className={album.title.length > 22 ? 'is-long' : ''}>{album.title}</h1>
          <p className="byline">
            {album.artist === VARIOUS
              ? <span>{VARIOUS}</span>
              : <button type="button" className="link" onClick={() => go({ name: 'artist', artist: album.artist })}>{album.artist}</button>}
            <em>{[album.year, formatDuration(album.duration), album.lossless ? 'Lossless' : null].filter(Boolean).join(' · ')}</em>
          </p>
          <PlayButtons ids={ids}>
            <AlbumHeart album={album} />
            <IconButton label="More options" onClick={(e) => openMenu(e, albumMenu(album))}><MoreHorizontal size={20} /></IconButton>
          </PlayButtons>
          {discs.length > 1
            ? discs.map((disc) => {
              const tracks = album.tracks.filter((t) => (t.discNo ?? 1) === disc);
              return (
                <div key={disc}>
                  <h3 className="disc">Disc {disc}</h3>
                  <TrackList tracks={tracks} variant="album" albumArtist={album.artist} queue={{ ids, offset: ids.indexOf(tracks[0].id) }} />
                </div>
              );
            })
            : <TrackList tracks={album.tracks} variant="album" albumArtist={album.artist} />}
        </div>
      </div>
      {others.length > 0 && (
        <Section title="More">
          <div className="wall is-row">{others.map((a) => <Tile key={a.key} album={a} />)}</div>
        </Section>
      )}
    </div>
  );
}

export function ArtistView({ name }: { name: string }) {
  const artist = useLibrary((s) => s.catalog.artistByName.get(name));
  const all = useLibrary((s) => s.catalog.all);
  const albumByKey = useLibrary((s) => s.catalog.albumByKey);
  const data = useMemo(() => {
    const own = all
      .filter((t) => filingArtist(t) === name || t.artist === name)
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || compareText(a.album, b.album) || compareAlbumOrder(a, b));
    const keys = new Set(artist?.albums.map((a) => a.key));
    const appears = [...new Set(own.map((t) => t.albumKey))].filter((k) => !keys.has(k)).map((k) => albumByKey.get(k)!);
    return { own, appears };
  }, [all, albumByKey, artist, name]);

  if (!data.own.length) return <Missing />;
  const ids = data.own.map((t) => t.id);
  const albums = [...(artist?.albums ?? []), ...data.appears];
  return (
    <div className="page">
      <header className="banner">
        <Art artId={artist?.artId ?? data.own.find((t) => t.artId)?.artId} label={name} size={480} kind="artist" />
        <div>
          <h1 className={name.length > 18 ? 'is-long' : ''}>{name}</h1>
          <PlayButtons ids={ids}>
            {artist && <IconButton label="More options" onClick={(e) => openMenu(e, artistMenu(artist))}><MoreHorizontal size={20} /></IconButton>}
            {artist && <ArtButton inline target={{ type: 'artist', name }} />}
          </PlayButtons>
        </div>
      </header>
      <div className="wall is-row">{albums.map((a) => <Tile key={a.key} album={a} />)}</div>
      <Section title="Songs">
        <TrackList tracks={data.own} />
      </Section>
    </div>
  );
}

export function GenreView({ genreKey }: { genreKey: string }) {
  const genre = useLibrary((s) => s.catalog.genreByName.get(genreKey));
  const albumByKey = useLibrary((s) => s.catalog.albumByKey);
  if (!genre) return <Missing />;
  const albums = [...new Set(genre.tracks.map((t) => t.albumKey))].map((k) => albumByKey.get(k)!);
  return (
    <div className="page">
      <Heading title={genre.name} count={genre.tracks.length}>
        <PlayButtons ids={genre.tracks.map((t) => t.id)} />
      </Heading>
      <div className="wall">{albums.map((a) => <Tile key={a.key} album={a} />)}</div>
      <Section title="Songs">
        <TrackList tracks={genre.tracks} />
      </Section>
    </div>
  );
}

function Collage({ tracks, label }: { tracks: Track[]; label: string }) {
  const ids = [...new Set(tracks.map((t) => t.artId).filter((a) => a !== null))];
  if (ids.length >= 4) {
    return <div className="collage">{ids.slice(0, 4).map((id) => <Art key={id} artId={id} label={label} size={320} />)}</div>;
  }
  return <Art artId={ids[0]} label={label} size={640} kind="track" />;
}

export function PlaylistView({ id }: { id: string }) {
  const playlist = useLibrary((s) => s.playlists.find((p) => p.id === id));
  const library = useLibrary((s) => s.tracks);
  const tracks = useMemo(
    () => (playlist?.trackIds ?? []).map((t) => library.get(t)).filter((t) => t !== undefined),
    [playlist, library],
  );
  if (!playlist) return <Empty icon={<ListMusic size={44} strokeWidth={1.2} />} title="Playlist not found" />;
  const ids = tracks.map((t) => t.id);
  const absent = playlist.trackIds.filter((t) => !library.has(t));

  const reorder = (rows: number[], before: number) => {
    const moving = new Set(rows);
    const kept = ids.filter((_, i) => !moving.has(i));
    const at = before - rows.filter((r) => r < before).length;
    kept.splice(at, 0, ...rows.map((r) => ids[r]));
    editPlaylist(id, () => ({ trackIds: [...kept, ...absent] }));
  };
  const remove = (rows: number[]) => {
    const gone = new Set(rows);
    const previous = playlist.trackIds;
    editPlaylist(id, () => ({ trackIds: [...ids.filter((_, i) => !gone.has(i)), ...absent] }));
    toast('Removed', { action: { label: 'Undo', run: () => editPlaylist(id, () => ({ trackIds: previous })) } });
  };

  return (
    <div className="page">
      <header className="banner is-square">
        <Collage tracks={tracks} label={playlist.name} />
        <div>
          <h1 className={playlist.name.length > 18 ? 'is-long' : ''}>{playlist.name}</h1>
          <PlayButtons ids={ids}>
            <IconButton label="Rename" onClick={() => renamePlaylist(playlist)}><Pencil size={18} /></IconButton>
            <IconButton label="Export as M3U" disabled={!ids.length} onClick={() => void exportPlaylist(playlist.name, ids)}><Download size={18} /></IconButton>
            <IconButton label="Delete playlist" onClick={() => removePlaylist(playlist)}><Trash2 size={18} /></IconButton>
            <IconButton label="More options" onClick={(e) => openMenu(e, playlistMenu(playlist))}><MoreHorizontal size={20} /></IconButton>
          </PlayButtons>
        </div>
      </header>
      {tracks.length
        ? <TrackList tracks={tracks} onReorder={reorder} onRemove={remove} />
        : <Empty icon={<ListPlus size={44} strokeWidth={1.2} />} title="Drag songs here" />}
    </div>
  );
}

export function SmartView({ id }: { id: string }) {
  const custom = useLibrary((s) => s.smartPlaylists.find((p) => p.id === id));
  const catalog = useLibrary((s) => s.catalog);
  const stats = useLibrary((s) => s.stats);
  const playlist = custom ?? BUILT_IN_SMART.find((p) => p.id === id);
  const liveStats = playlist?.sort === 'random' ? null : stats;
  const tracks = useMemo(
    () => (playlist ? evaluateSmart(playlist, catalog, liveStats ?? useLibrary.getState().stats) : []),
    [playlist, catalog, liveStats],
  );
  if (!playlist) return <Empty icon={<ListMusic size={44} strokeWidth={1.2} />} title="Playlist not found" />;
  const ids = tracks.map((t) => t.id);
  return (
    <div className="page">
      <Heading title={playlist.name} count={tracks.length}>
        <IconButton label="Save as a playlist" disabled={!ids.length} onClick={() => go({ name: 'playlist', id: createPlaylist(playlist.name, ids).id })}>
          <ListPlus size={19} />
        </IconButton>
        {custom && (
          <>
            <IconButton label="Edit rules" onClick={() => openDialog({ type: 'smart', playlist: custom })}><Pencil size={18} /></IconButton>
            <IconButton
              label="Delete"
              onClick={() => openDialog({
                type: 'confirm', title: `Delete “${custom.name}”?`, danger: true, confirm: 'Delete',
                message: 'Your music isn’t affected.',
                onConfirm: () => { deleteSmartPlaylist(custom.id); go({ name: 'playlists' }); },
              })}
            >
              <Trash2 size={18} />
            </IconButton>
          </>
        )}
        <PlayButtons ids={ids} />
      </Heading>
      {tracks.length
        ? <TrackList tracks={tracks} />
        : <Empty icon={<ListMusic size={44} strokeWidth={1.2} />} title="Nothing matches yet" />}
      {tracks.length > 0 && <p className="quiet">{formatDuration(total(tracks))}</p>}
    </div>
  );
}

export function SearchView() {
  const query = useUi((s) => s.query);
  const catalog = useLibrary((s) => s.catalog);
  const results = useMemo(() => search(catalog, query), [catalog, query]);
  const nothing = !results.tracks.length && !results.albums.length && !results.artists.length;
  return (
    <div className="page">
      {nothing && <Empty icon={<SearchIcon size={44} strokeWidth={1.2} />} title="No matches" />}
      {(results.artists.length > 0 || results.albums.length > 0) && (
        <div className="found">
          {results.artists.slice(0, 8).map((a) => <Round key={a.name} artist={a} />)}
          {results.albums.map((a) => <Tile key={a.key} album={a} />)}
        </div>
      )}
      {results.tracks.length > 0 && <TrackList tracks={results.tracks} />}
    </div>
  );
}
