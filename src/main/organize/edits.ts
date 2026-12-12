import { EDIT_FIELDS, type Tags, type TrackEdit } from '../../shared/organize';
import type { Track } from '../../shared/types';
import { albumKeyFor, hash, hasTaggedAlbumArtist, splitGenres } from '../metadata';
import { cleanEdit } from './validate';

export function fileTags(file: Track): Tags {
  return {
    title: file.title,
    artist: file.artist,
    albumArtist: hasTaggedAlbumArtist(file) ? file.albumArtist : '',
    album: file.album,
    genre: file.genres.join('; '),
    composer: file.composer ?? '',
    year: file.year,
    trackNo: file.trackNo,
    discNo: file.discNo,
  };
}

export function normalizeEdit(input: unknown, file: Track): TrackEdit {
  const edit = cleanEdit(input) ?? {};
  const tags = fileTags(file);
  for (const field of EDIT_FIELDS) {
    if (edit[field] === tags[field]) delete edit[field];
  }
  return edit;
}

export const movesAlbum = (edit: TrackEdit) => edit.album !== undefined || edit.albumArtist !== undefined;

export type Anchors = Map<string, Map<string, Set<string>>>;

export function buildAnchors(files: Iterable<Track>): Anchors {
  const anchors: Anchors = new Map();
  for (const track of files) {
    const name = track.album.toLowerCase();
    let albums = anchors.get(name);
    if (!albums) anchors.set(name, albums = new Map());
    let artists = albums.get(track.albumKey);
    if (!artists) albums.set(track.albumKey, artists = new Set());
    artists.add(track.albumArtist.toLowerCase());
  }
  return anchors;
}

function groupKey(track: Track, tagged: string, albumEdited: boolean, anchors: Anchors): string {
  const name = track.album.toLowerCase();
  const albums = anchors.get(name) ?? new Map<string, Set<string>>();
  const fromFolder = albumKeyFor('', track.album, track.path);
  if (tagged) {
    const artist = tagged.toLowerCase();
    const fromTag = albumKeyFor(tagged, track.album, track.path);
    if (albums.has(fromTag)) return fromTag;
    for (const [key, artists] of albums) {
      const compilation = artist === 'various artists' && artists.size > 1;
      if (compilation || (artists.size === 1 && artists.has(artist))) return key;
    }
    return fromTag;
  }
  if (!albumEdited || albums.has(fromFolder)) return fromFolder;
  const artist = track.artist.toLowerCase();
  for (const [key, artists] of albums) if (artists.has(artist)) return key;
  for (const [key, artists] of albums) if (artists.size > 1) return key;
  return hash(`u\0${name}`).slice(0, 16);
}

export function applyEdit(file: Track, edit: TrackEdit, anchors: () => Anchors): Track {
  const track: Track = { ...file };
  const tagged = edit.albumArtist ?? (hasTaggedAlbumArtist(file) ? file.albumArtist : '');
  if (edit.title !== undefined) track.title = edit.title;
  if (edit.artist !== undefined) track.artist = edit.artist;
  if (edit.album !== undefined) track.album = edit.album;
  track.albumArtist = tagged || track.artist;
  if (edit.genre !== undefined) track.genres = splitGenres(edit.genre);
  if (edit.composer !== undefined) track.composer = edit.composer || null;
  if (edit.year !== undefined) track.year = edit.year;
  if (edit.trackNo !== undefined) track.trackNo = edit.trackNo;
  if (edit.discNo !== undefined) track.discNo = edit.discNo;
  if (movesAlbum(edit)) track.albumKey = groupKey(track, tagged, edit.album !== undefined, anchors());
  return track;
}
