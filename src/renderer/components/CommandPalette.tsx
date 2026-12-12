import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ImagePlus, MicVocal, Projector, Disc3, FolderPlus, House, Keyboard, ListMusic, ListPlus, Moon, Music2, Pause, PictureInPicture2, Play,
  Maximize, Radio, RefreshCw, Repeat2, Search, Settings, Share2, Shuffle, SkipForward, SlidersHorizontal, Sun, User, Heart, FileAudio,
} from 'lucide-react';
import { ArchiveRestore, ChartColumn, LibraryBig, Pencil, Save, WandSparkles } from 'lucide-react';
import { Cast, Compass, Smartphone } from 'lucide-react';
import { isRemoteId } from '../lib/remote';
import { fold, search } from '../lib/catalog';
import { openCast } from '../state/cast';
import { Orbit } from 'lucide-react';
import { MixIcon } from './MixIcon';
import { autoMixOn, setAutoMix } from '../state/automix';
import { openSoundMap } from '../state/soundmap';
import { backupNow, goOrganize, openEditor, restoreFromFile } from '../state/organize';
import { openAudioLab } from './AudioLab';
import { backdropCommands } from './BackdropStudio';
import { updateSettings, useLibrary } from '../state/library';
import { promptNewPlaylist } from '../state/menus';
import { currentTrack, markLoop, next, playTracks, startRadio, toggle, toggleShuffle, usePlayer } from '../state/player';
import { go, openDialog, setMini, toggleNowPlaying, toggleLyrics, useUi } from '../state/ui';
import { Art } from './common';
import { findCovers, openArtworkPicker, startKaraoke } from '../state/online';
import { AlarmClock as AlarmIcon, Disc3 as TurntableIcon, Sparkles as RecapIcon } from 'lucide-react';
import { openAlarm } from '../state/alarm';
import { openRecap } from '../state/recap';

interface Command {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: ReactNode;
  run: () => void;
}

export async function openFiles(): Promise<void> {
  const ids = await window.nocturne.pickFiles();
  if (ids.length) playTracks(ids, 0, { shuffle: false });
}

function actions(): Command[] {
  const { settings, catalog } = useLibrary.getState();
  const { playing } = usePlayer.getState();
  const light = document.documentElement.dataset.theme === 'light';
  const a = (id: string, title: string, icon: ReactNode, run: () => void): Command => ({ id, group: 'Actions', title, icon, run });
  const track = currentTrack();
  const forTrack = track && !isRemoteId(track.id)
    ? [
      a('karaoke', 'Karaoke', <Projector size={16} />, startKaraoke),
      a('lyrics', 'Lyrics', <MicVocal size={16} />, toggleLyrics),
      a('cover', 'Change this album’s cover', <ImagePlus size={16} />, () => openArtworkPicker({ type: 'album', key: track.albumKey })),
      a('radio', 'Start radio from this song', <Radio size={16} />, () => startRadio(track.id)),
      a('edit', 'Edit this song’s info…', <Pencil size={16} />, () => openEditor([track.id])),
      a('loop', 'Loop a section of this song', <Repeat2 size={16} />, markLoop),
      a('share', 'Share an image of this song', <Share2 size={16} />, () => openDialog({ type: 'share', trackId: track.id })),
      a('screen', 'Fill the screen', <Maximize size={16} />, () => {
        if (!useUi.getState().nowPlaying) toggleNowPlaying();
        window.nocturne.windowControl('fullscreen');
      }),
    ]
    : [];
  return [
    ...forTrack,
    a('toggle', playing ? 'Pause' : 'Play', playing ? <Pause size={16} /> : <Play size={16} />, toggle),
    a('next', 'Next song', <SkipForward size={16} />, next),
    a('shuffle-all', 'Shuffle everything', <Shuffle size={16} />, () => playTracks(catalog.all.map((t) => t.id), 0, { shuffle: true })),
    a('shuffle', 'Toggle shuffle', <Shuffle size={16} />, toggleShuffle),
    a('folder', 'Add music folder…', <FolderPlus size={16} />, () => void window.nocturne.pickFolders()),
    a('files', 'Open files…', <FileAudio size={16} />, () => void openFiles()),
    a('covers', 'Find missing covers', <ImagePlus size={16} />, findCovers),
    a('rescan', 'Rescan library', <RefreshCw size={16} />, () => void window.nocturne.rescan()),
    a('playlist', 'New playlist…', <ListPlus size={16} />, () => promptNewPlaylist()),
    a('home', 'Go to Listen', <House size={16} />, () => go({ name: 'home' })),
    a('discover', 'Discover radio, charts and concerts', <Compass size={16} />, () => go({ name: 'discover' })),
    a('songs', 'Go to Songs', <Music2 size={16} />, () => go({ name: 'songs' })),
    a('albums', 'Go to Albums', <Disc3 size={16} />, () => go({ name: 'albums' })),
    a('liked', 'Go to Liked', <Heart size={16} />, () => go({ name: 'favorites' })),
    a('map', 'Sound Map: your library as a sky', <Orbit size={16} />, openSoundMap),
    a('automix', autoMixOn() ? 'Turn Auto Mix off' : 'Turn Auto Mix on', <MixIcon size={16} />, () => setAutoMix(!autoMixOn())),
    a('eq', 'Open equalizer', <SlidersHorizontal size={16} />, () => useUi.setState({ eqOpen: true })),
    a('room', 'Full screen player', <Disc3 size={16} />, toggleNowPlaying),
    a('mini', 'Switch to mini player', <PictureInPicture2 size={16} />, () => setMini(true)),
    a('theme', light ? 'Use dark theme' : 'Use light theme', light ? <Moon size={16} /> : <Sun size={16} />, () => updateSettings({ theme: light ? 'dark' : 'light' })),
    a('sound', 'Sound: tone, headphones, sing along', <SlidersHorizontal size={16} />, () => openAudioLab('sound')),
    a('turntable', 'Turntable', <TurntableIcon size={16} />, () => { updateSettings({ visualizer: 'vinyl' }); useUi.setState({ nowPlaying: true }); }),
    a('alarm', 'Sleep timer and wake-up alarm', <AlarmIcon size={16} />, openAlarm),
    a('recap', 'Your year in sound', <RecapIcon size={16} />, () => openRecap()),
    a('stats', 'Listening stats', <ChartColumn size={16} />, () => goOrganize({ name: 'stats' })),
    a('collections', 'Go to Collections', <LibraryBig size={16} />, () => goOrganize({ name: 'collections' })),
    a('tidy', 'Tidy up: duplicates, missing info, removed songs', <WandSparkles size={16} />, () => goOrganize({ name: 'tidy' })),
    a('backup', 'Back up playlists, edits and history…', <Save size={16} />, () => void backupNow()),
    a('restore', 'Restore a backup…', <ArchiveRestore size={16} />, () => void restoreFromFile()),
    a('cast', 'Cast to a speaker or TV', <Cast size={16} />, () => openCast('devices')),
    a('remote', 'Phone remote', <Smartphone size={16} />, () => openCast('remote')),
    ...backdropCommands().map((c) => a(c.id, c.title, c.icon, c.run)),
    a('settings', 'Settings', <Settings size={16} />, () => go({ name: 'settings' })),
    a('keys', 'Keyboard shortcuts', <Keyboard size={16} />, () => openDialog({ type: 'shortcuts' })),
    ...(settings.eqEnabled ? [a('eq-off', 'Turn equalizer off', <SlidersHorizontal size={16} />, () => updateSettings({ eqEnabled: false }))] : []),
  ];
}

export function CommandPalette() {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const catalog = useLibrary((s) => s.catalog);
  const playlists = useLibrary((s) => s.playlists);
  const close = () => useUi.setState({ paletteOpen: false });

  const commands = useMemo<Command[]>(() => {
    const all = actions();
    if (!query.trim()) return all;
    const needle = fold(query.trim());
    const results = search(catalog, query, 7);
    return [
      ...results.tracks.map((t) => ({
        id: `t:${t.id}`, group: 'Songs', title: t.title, subtitle: t.artist,
        icon: <Art artId={t.artId} label={t.album} size={64} kind="track" />,
        run: () => playTracks([t.id], 0, { shuffle: false }),
      })),
      ...results.albums.slice(0, 4).map((al) => ({
        id: `a:${al.key}`, group: 'Albums', title: al.title, subtitle: al.artist,
        icon: <Art artId={al.artId} label={al.title} size={64} />,
        run: () => go({ name: 'album', key: al.key }),
      })),
      ...results.artists.slice(0, 4).map((ar) => ({
        id: `r:${ar.name}`, group: 'Artists', title: ar.name,
        icon: <User size={16} />,
        run: () => go({ name: 'artist', artist: ar.name }),
      })),
      ...playlists.filter((p) => fold(p.name).includes(needle)).slice(0, 4).map((p) => ({
        id: `p:${p.id}`, group: 'Playlists', title: p.name,
        icon: <ListMusic size={16} />,
        run: () => go({ name: 'playlist', id: p.id }),
      })),
      ...all.filter((c) => fold(c.title).includes(needle)),
    ];
  }, [query, catalog, playlists]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (command: Command | undefined) => {
    if (!command) return;
    close();
    command.run();
  };

  return (
    <div className="overlay overlay-top" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Command palette">
        <label className="palette-input">
          <Search size={18} />
          <input
            autoFocus
            type="text"
            placeholder="Search songs, albums, artists or commands"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(commands.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); run(commands[active]); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
            }}
          />
          <span className="kbd">Esc</span>
        </label>
        <div className="palette-list" ref={list}>
          {commands.map((command, i) => (
            <div key={command.id}>
              {command.group !== commands[i - 1]?.group && <div className="palette-group">{command.group}</div>}
              <button
                type="button"
                data-index={i}
                className={`palette-item ${i === active ? 'is-active' : ''}`}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => run(command)}
              >
                <span className="palette-icon">{command.icon}</span>
                <span className="palette-title">{command.title}</span>
                {command.subtitle && <span className="palette-sub">{command.subtitle}</span>}
              </button>
            </div>
          ))}
          {!commands.length && <div className="palette-none">Nothing matches “{query}”.</div>}
        </div>
      </div>
    </div>
  );
}
