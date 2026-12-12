import { useEffect } from 'react';
import { create } from 'zustand';
import {
  IDLE_ART_PROGRESS, onlineSettings,
  type ArtOverrides, type ArtProgress, type ArtTarget, type OnlineSettings, type SaveResult, type SongLyrics,
} from '../../shared/online';
import type { Catalog } from '../lib/catalog';
import { plural } from '../lib/format';
import { updateSettings, useLibrary } from './library';
import { currentTrack, playTracks } from './player';
import { go, openDialog, toast, useUi } from './ui';
import { isRemoteId } from '../lib/remote';

export type LyricsTool = 'search' | 'edit' | 'sync';

export interface Draft {
  text?: string;
  sync?: { lines: string[]; stamps: number[] };
}

interface OnlineState {
  lyrics: SongLyrics | null;
  loading: string | null;
  tool: LyricsTool | null;
  karaoke: boolean;
  picker: ArtTarget | null;
  overrides: ArtOverrides;
  progress: ArtProgress;
  drafts: Record<string, Draft>;
}

export const useOnline = create<OnlineState>(() => ({
  lyrics: null,
  loading: null,
  tool: null,
  karaoke: false,
  picker: null,
  overrides: { albums: {}, artists: {} },
  progress: IDLE_ART_PROGRESS,
  drafts: {},
}));

const api = () => window.nocturne.online;
const set = useOnline.setState;

export const undoable = (message: string, undo: () => void) => toast(message, { action: { label: 'Undo', run: undo } });

export function setDraft(trackId: string, patch: Partial<Draft>): void {
  const drafts = { ...useOnline.getState().drafts };
  const draft = { ...drafts[trackId], ...patch };
  if (draft.text === undefined && !draft.sync) delete drafts[trackId];
  else drafts[trackId] = draft;
  set({ drafts });
}

export function useOnlineSettings(): OnlineSettings {
  const saved = useLibrary((s) => s.settings.online);
  return onlineSettings(saved);
}

export function updateOnline(patch: Partial<OnlineSettings>): void {
  updateSettings({ online: { ...onlineSettings(useLibrary.getState().settings.online), ...patch } });
}

let current = '';
let request = 0;

export async function loadLyrics(trackId: string, options: { fetch?: boolean } = {}): Promise<void> {
  current = trackId;
  const ticket = ++request;
  set({ loading: trackId });
  try {
    const lyrics = await api().lyrics(trackId, options);
    if (ticket === request) set({ lyrics, loading: null });
  } catch (error) {
    console.error(error);
    if (ticket === request) set({ loading: null });
    toast('Couldn’t load the lyrics. Try again.', { kind: 'error' });
  }
}

export function setLyrics(lyrics: SongLyrics): void {
  if (lyrics.trackId !== current) return;
  request++;
  set({ lyrics, loading: null });
}

export function useSongLyrics(trackId: string | undefined): { lyrics: SongLyrics | null; loading: boolean } {
  const { autoLyrics, lyricsProviders } = useOnlineSettings();
  const sources = lyricsProviders.filter((p) => p.enabled).map((p) => p.id).join();
  const lyrics = useOnline((s) => (s.lyrics && s.lyrics.trackId === trackId ? s.lyrics : null));
  const loading = useOnline((s) => Boolean(trackId) && s.loading === trackId);

  useEffect(() => {
    if (!trackId) return;
    const s = useOnline.getState();
    if (s.lyrics?.trackId === trackId) current = trackId;
    else if (s.loading !== trackId) {
      set({ tool: null });
      void loadLyrics(trackId);
    }
  }, [trackId]);

  useEffect(() => {
    const s = useOnline.getState();
    if (trackId && s.lyrics?.trackId === trackId && s.lyrics.state !== 'found') void loadLyrics(trackId);
  }, [autoLyrics, sources]);

  return { lyrics, loading };
}

export function setOffset(seconds: number): void {
  const { lyrics } = useOnline.getState();
  if (!lyrics) return;
  const offset = Math.round(seconds * 100) / 100;
  set({ lyrics: { ...lyrics, offset } });
  api().setLyricsOffset(lyrics.trackId, offset);
}

export function changedLyrics(lyrics: SongLyrics, message: string): void {
  setLyrics(lyrics);
  undoable(message, () => void api().undoLyrics(lyrics.trackId).then(setLyrics));
}

export async function resetLyrics(trackId: string): Promise<void> {
  current = trackId;
  const ticket = ++request;
  set({ lyrics: null, loading: trackId, tool: null });
  try {
    const lyrics = await api().resetLyrics(trackId);
    if (ticket === request) set({ lyrics, loading: null });
    undoable('Back to automatic', () => void api().undoLyrics(trackId).then(setLyrics));
  } catch (error) {
    console.error(error);
    if (ticket === request) void loadLyrics(trackId);
  }
}

async function save(
  run: (confirmed: boolean) => Promise<SaveResult>,
  what: string,
  saved: (file: string) => void,
  confirmed = false,
): Promise<void> {
  let result: SaveResult;
  try {
    result = await run(confirmed);
  } catch {
    result = { status: 'failed' };
  }
  if (result.status === 'saved') saved(result.file ?? what);
  else if (result.status === 'exists' || result.status === 'shared') {
    openDialog({
      type: 'confirm',
      title: result.status === 'exists' ? `Replace ${result.file}?` : 'Save into a shared folder?',
      message: result.status === 'exists'
        ? 'A file with that name is already there.'
        : 'This folder also holds other albums, and they may pick up the same cover.',
      confirm: result.status === 'exists' ? 'Replace' : 'Save anyway',
      onConfirm: () => void save(run, what, saved, true),
    });
  } else if (result.status === 'scattered') {
    toast('These songs are in different folders, so there is no one place for a cover', { kind: 'error' });
  } else if (result.status === 'nothing') {
    toast(`There is no ${what} to save yet`, { kind: 'error' });
  } else toast(`Couldn’t save the ${what}. The folder may be read-only.`, { kind: 'error' });
}

export const saveLrc = (trackId: string) => save((c) => api().saveLrc(trackId, c), 'lyrics', (file) => {
  if (current === trackId) void loadLyrics(trackId);
  undoable(`Saved ${file}`, () => void api().undoSaveLrc(trackId).then(setLyrics));
});

export const saveCover = (albumKey: string) => save((c) => api().saveCover(albumKey, c), 'cover', (file) => {
  undoable(`Saved ${file} to the album folder`, () => void api().undoSaveCover(albumKey));
});

export function startKaraoke(): void {
  const online = currentTrack();
  if (online && isRemoteId(online.id)) return void toast('Karaoke works with songs from your library');
  if (!currentTrack()) {
    toast('Play a song first, then sing along');
    return;
  }
  useUi.setState({ nowPlaying: true, menu: null, queueOpen: false, paletteOpen: false, eqOpen: false });
  set({ karaoke: true, tool: null });
}

export function singTrack(ids: string[], startAt = 0): void {
  playTracks(ids, startAt);
  startKaraoke();
}

export const closeKaraoke = () => set({ karaoke: false });
export const openTool = (tool: LyricsTool | null) => set({ tool });

export function showTool(tool: LyricsTool | null): void {
  useUi.setState({ nowPlaying: true, lyricsOpen: true });
  set({ karaoke: false, tool });
}

export function openOnlineSettings(): void {
  set({ karaoke: false });
  go({ name: 'settings' });
  requestAnimationFrame(() => document.querySelector('.online-group')?.scrollIntoView({ block: 'center' }));
}

export const openArtworkPicker = (picker: ArtTarget) => set({ picker });
export const closeArtworkPicker = () => set({ picker: null });

export function withArtistArt(catalog: Catalog, chosen: Record<string, string>): Catalog {
  let changed = false;
  const artists = catalog.artists.map((artist) => {
    const artId = chosen[artist.name] ?? artist.tracks.find((t) => t.artId)?.artId ?? null;
    if (artId === artist.artId) return artist;
    changed = true;
    return { ...artist, artId };
  });
  if (!changed) return catalog;
  return { ...catalog, artists, artistByName: new Map(artists.map((a) => [a.name, a])) };
}

let askedForCovers = false;

export function findCovers(): void {
  const { catalog } = useLibrary.getState();
  if (!catalog.albums.some((a) => !a.artId && a.title !== 'Unknown Album')) {
    toast('Every album already has a cover');
    return;
  }
  askedForCovers = true;
  api().fetchMissingArt();
}

function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
  const target = event.target as HTMLElement;
  if (target.matches?.('input:not([type="range"]), textarea, select, [contenteditable="true"]')) return;
  const ui = useUi.getState();
  const state = useOnline.getState();
  if (ui.dialog || ui.paletteOpen || ui.menu || ui.mini || state.picker) return;

  if (event.key.toLowerCase() === 'k') {
    event.preventDefault();
    if (event.repeat) return;
    if (state.karaoke && ui.nowPlaying) closeKaraoke();
    else startKaraoke();
  } else if (event.key === '[' || event.key === ']') {
    const showing = ui.nowPlaying && (ui.lyricsOpen || state.karaoke);
    if (!showing || !state.lyrics?.synced || state.tool === 'sync') return;
    event.preventDefault();
    setOffset(state.lyrics.offset + (event.key === ']' ? 0.1 : -0.1));
  }
}

export function startOnlineSync(): () => void {
  const applyArtists = () => {
    const { catalog } = useLibrary.getState();
    const next = withArtistArt(catalog, useOnline.getState().overrides.artists);
    if (next !== catalog) useLibrary.setState({ catalog: next });
  };
  const receive = (overrides: ArtOverrides) => {
    set({ overrides });
    applyArtists();
  };
  const autoFill = () => {
    const { ready, scan, settings } = useLibrary.getState();
    if (ready && !scan.scanning && onlineSettings(settings.online).autoArtwork) api().fetchMissingArt(true);
  };
  const report = (progress: ArtProgress) => {
    const before = useOnline.getState().progress;
    set({ progress });
    if (before.running && !progress.running) {
      if (progress.offline) toast('Couldn’t reach the cover services. Check your connection and try again.', { kind: 'error' });
      else if (progress.found) {
        undoable(`Found ${plural(progress.found, 'cover')}`, () => void api().undoArtFetch());
      } else if (askedForCovers) toast('No new covers found. You can choose one from an album’s page.');
      askedForCovers = false;
    }
  };
  const retry = () => {
    const { lyrics } = useOnline.getState();
    if (lyrics?.state === 'unreachable') void loadLyrics(lyrics.trackId);
  };

  const stop = [
    api().onArtOverrides(receive),
    api().onArtProgress(report),
    useLibrary.subscribe((state, before) => {
      if (state.catalog !== before.catalog) applyArtists();
      const scanned = before.scan.scanning && !state.scan.scanning;
      const wanted = onlineSettings(state.settings.online).autoArtwork;
      const switchedOn = wanted && state.ready && before.ready && !onlineSettings(before.settings.online).autoArtwork;
      if (scanned || switchedOn || (state.ready && !before.ready && !state.scan.scanning)) queueMicrotask(autoFill);
    }),
  ];
  window.addEventListener('keydown', onKey);
  window.addEventListener('online', retry);
  void api().artOverrides().then(receive);
  void api().artProgress().then((progress) => set({ progress }));
  return () => {
    for (const off of stop) off();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('online', retry);
  };
}
