import {
  ImagePlus, Projector, Disc3, MoreHorizontal, Download, FolderOpen, Heart, HeartOff, Info, ListEnd, ListMusic, ListPlus, ListStart, Pencil,
  Play, Plus, Radio, Share2, Shuffle, Star, Trash2, User, Copy, X,
} from 'lucide-react';
import type { Playlist } from '../../shared/types';
import { filingArtist, type Album, type Artist } from '../lib/catalog';
import { plural } from '../lib/format';
import {
  createPlaylist, deletePlaylist, editPlaylist, patchStats, restorePlaylist, setFavorite, useLibrary,
} from './library';
import { editItem, exportItem, hideItem, organizeAlbumItems } from './organize';
import { addToQueue, playNext, playTracks, startRadio } from './player';
import { go, openDialog, toast, useUi, type MenuItem } from './ui';
import { isRemoteId, remoteHooks } from '../lib/remote';
import { openArtworkPicker, startKaraoke } from './online';
import { Orbit } from 'lucide-react';
import { showOnMap } from './soundmap';

const icon = (Icon: typeof Play) => <Icon size={15} />;

export function addToPlaylist(playlistId: string, ids: string[]): void {
  if (ids.length && ids.every(isRemoteId)) return void toast('Playlists hold songs from your library. The heart saves this one.');
  ids = ids.filter((id) => !isRemoteId(id));
  const playlist = useLibrary.getState().playlists.find((p) => p.id === playlistId);
  if (!playlist || !ids.length) return;
  const present = new Set(playlist.trackIds);
  const fresh = ids.filter((id) => !present.has(id));
  if (!fresh.length) {
    toast(`Already in “${playlist.name}”`);
    return;
  }
  editPlaylist(playlistId, (p) => ({ trackIds: [...p.trackIds, ...fresh] }));
  toast(`Added ${plural(fresh.length, 'song')} to “${playlist.name}”`);
}

export function promptNewPlaylist(ids: string[] = []): void {
  if (ids.length && ids.every(isRemoteId)) return void toast('Playlists hold songs from your library. The heart saves online ones.');
  ids = ids.filter((id) => !isRemoteId(id));
  openDialog({
    type: 'prompt',
    title: 'New playlist',
    label: 'Name',
    value: '',
    confirm: 'Create',
    onSubmit: (name) => {
      const playlist = createPlaylist(name, ids);
      if (ids.length) toast(`Created “${playlist.name}”`, { action: { label: 'Open', run: () => go({ name: 'playlist', id: playlist.id }) } });
      else go({ name: 'playlist', id: playlist.id });
    },
  });
}

function playlistSubmenu(ids: string[]): MenuItem {
  const { playlists } = useLibrary.getState();
  return {
    label: 'Add to playlist',
    icon: icon(ListPlus),
    submenu: [
      { label: 'New playlist…', icon: icon(Plus), run: () => promptNewPlaylist(ids) },
      ...(playlists.length ? [{ separator: true }] : []),
      ...playlists.map((p) => ({ label: p.name, icon: icon(ListMusic), run: () => addToPlaylist(p.id, ids) })),
    ],
  };
}

function queueItems(ids: string[]): MenuItem[] {
  return [
    { label: 'Play next', icon: icon(ListStart), run: () => { playNext(ids); toast('Playing next'); } },
    { label: 'Add to queue', icon: icon(ListEnd), run: () => { addToQueue(ids); toast(`Added ${plural(ids.length, 'song')} to the queue`); } },
  ];
}

export function trackMenu(ids: string[], extra: MenuItem[] = [], onPlay?: () => void): MenuItem[] {
  if (ids.some(isRemoteId)) return remoteHooks.menu(ids, extra, onPlay);
  const { tracks, stats } = useLibrary.getState();
  const single = ids.length === 1 ? tracks.get(ids[0]) : undefined;
  const liked = ids.every((id) => stats[id]?.favorite);
  const play = onPlay ?? (() => playTracks(ids, 0));
  return [
    { label: ids.length > 1 ? `Play ${plural(ids.length, 'song')}` : 'Play', icon: icon(Play), run: play },
    ...queueItems(ids),
    ...(single ? [
      { label: 'Start radio', icon: icon(Radio), run: () => startRadio(single.id) },
      { label: 'Karaoke', icon: icon(Projector), run: () => { play(); startKaraoke(); } },
    ] : []),
    { separator: true },
    playlistSubmenu(ids),
    { label: liked ? 'Remove from Liked' : 'Add to Liked', icon: icon(liked ? HeartOff : Heart), run: () => setFavorite(ids, !liked) },
    {
      label: 'Rate',
      icon: icon(Star),
      submenu: [5, 4, 3, 2, 1, 0].map((n) => ({
        label: n ? '★'.repeat(n) : 'No rating',
        checked: single ? (stats[single.id]?.rating ?? 0) === n : false,
        run: () => ids.forEach((id) => patchStats(id, { rating: n })),
      })),
    },
    { separator: true },
    ...(single ? [
      { label: 'Go to album', icon: icon(Disc3), run: () => go({ name: 'album', key: single.albumKey }) },
      { label: 'Go to artist', icon: icon(User), run: () => go({ name: 'artist', artist: filingArtist(single) }) },
      editItem(ids),
      {
        label: 'More',
        icon: icon(MoreHorizontal),
        submenu: [
          { label: 'Show on the Sound Map', icon: icon(Orbit), run: () => showOnMap(single.id) },
          { label: 'Song info', icon: icon(Info), run: () => openDialog({ type: 'info', trackId: single.id }) },
          { label: 'Share image…', icon: icon(Share2), run: () => openDialog({ type: 'share', trackId: single.id }) },
          { label: 'Show in Explorer', icon: icon(FolderOpen), run: () => window.nocturne.showInFolder(single.id) },
          exportItem(ids, single.title),
        ],
      },
    ] : [editItem(ids), exportItem(ids, 'Selection')]),
    { separator: true },
    ...extra,
    hideItem(ids),
  ];
}

export function albumMenu(album: Album): MenuItem[] {
  const ids = album.tracks.map((t) => t.id);
  const [like, collect, editAll, exportAll, hide] = organizeAlbumItems(album);
  return [
    { label: 'Play', icon: icon(Play), run: () => playTracks(ids, 0, { shuffle: false }) },
    { label: 'Shuffle', icon: icon(Shuffle), run: () => playTracks(ids, 0, { shuffle: true }) },
    ...queueItems(ids),
    { label: 'Start radio', icon: icon(Radio), run: () => startRadio(ids[0]) },
    { separator: true },
    like,
    playlistSubmenu(ids),
    collect,
    { separator: true },
    { label: 'Go to artist', icon: icon(User), disabled: !useLibrary.getState().catalog.artistByName.has(album.artist), run: () => go({ name: 'artist', artist: album.artist }) },
    { label: 'Change cover…', icon: icon(ImagePlus), run: () => openArtworkPicker({ type: 'album', key: album.key }) },
    editAll,
    { label: 'More', icon: icon(MoreHorizontal), submenu: [{ label: 'Show in Explorer', icon: icon(FolderOpen), run: () => window.nocturne.showInFolder(ids[0]) }, exportAll] },
    { separator: true },
    hide,
  ];
}

export function artistMenu(artist: Artist): MenuItem[] {
  const ids = artist.albums.flatMap((a) => a.tracks).filter((t) => filingArtist(t) === artist.name).map((t) => t.id);
  return [
    { label: 'Play', icon: icon(Play), run: () => playTracks(ids, 0, { shuffle: false }) },
    { label: 'Shuffle', icon: icon(Shuffle), run: () => playTracks(ids, 0, { shuffle: true }) },
    { label: 'Start radio', icon: icon(Radio), disabled: !ids.length, run: () => startRadio(ids[Math.floor(Math.random() * ids.length)]) },
    ...queueItems(ids),
    { separator: true },
    playlistSubmenu(ids),
    { label: 'Change photo…', icon: icon(ImagePlus), run: () => openArtworkPicker({ type: 'artist', name: artist.name }) },
    editItem(ids),
    exportItem(ids, artist.name),
  ];
}

export async function exportPlaylist(name: string, ids: string[]): Promise<void> {
  if (await window.nocturne.exportPlaylist(name, ids)) toast(`Exported “${name}”`);
}

export async function importPlaylist(): Promise<void> {
  const result = await window.nocturne.importPlaylist();
  if (!result) return;
  if (!result.trackIds.length) {
    toast('No playable files were found in that playlist file', { kind: 'error' });
    return;
  }
  const playlist = createPlaylist(result.name, result.trackIds);
  go({ name: 'playlist', id: playlist.id });
  toast(result.missing
    ? `Imported ${plural(result.trackIds.length, 'song')}; ${result.missing} could not be found`
    : `Imported “${playlist.name}”`);
}

export function renamePlaylist(playlist: Playlist): void {
  openDialog({
    type: 'prompt',
    title: 'Rename playlist',
    label: 'Name',
    value: playlist.name,
    confirm: 'Rename',
    onSubmit: (name) => name.trim() && editPlaylist(playlist.id, () => ({ name: name.trim() })),
  });
}

export function removePlaylist(playlist: Playlist): void {
  const removed = deletePlaylist(playlist.id);
  if (!removed) return;
  const { route } = useUi.getState();
  if (route.name === 'playlist' && route.id === playlist.id) go({ name: 'playlists' });
  toast(`Deleted “${removed.name}”`, { action: { label: 'Undo', run: () => restorePlaylist(removed) } });
}

export function playlistMenu(playlist: Playlist): MenuItem[] {
  const { tracks } = useLibrary.getState();
  const ids = playlist.trackIds.filter((id) => tracks.has(id));
  return [
    { label: 'Play', icon: icon(Play), disabled: !ids.length, run: () => playTracks(ids, 0, { shuffle: false }) },
    { label: 'Shuffle', icon: icon(Shuffle), disabled: !ids.length, run: () => playTracks(ids, 0, { shuffle: true }) },
    { label: 'Add to queue', icon: icon(ListEnd), disabled: !ids.length, run: () => addToQueue(ids) },
    { separator: true },
    { label: 'Rename…', icon: icon(Pencil), run: () => renamePlaylist(playlist) },
    { label: 'Duplicate', icon: icon(Copy), run: () => { createPlaylist(`${playlist.name} copy`, [...playlist.trackIds]); } },
    { label: 'Export as M3U…', icon: icon(Download), disabled: !ids.length, run: () => void exportPlaylist(playlist.name, ids) },
    exportItem(ids, playlist.name),
    { separator: true },
    { label: 'Delete playlist', icon: icon(Trash2), danger: true, run: () => removePlaylist(playlist) },
  ];
}

export const removeItem = (label: string, run: () => void): MenuItem => ({ label, icon: icon(X), run });
