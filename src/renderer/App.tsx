import { Component, useEffect, useLayoutEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { Download, X } from 'lucide-react';
import { Aurora } from './components/Aurora';
import { CastPanel } from './components/CastPanel';
import { CommandPalette } from './components/CommandPalette';
import { IconButton } from './components/common';
import { ArtworkPicker } from './components/ArtworkPicker';
import { BackdropStudio } from './components/BackdropStudio';
import { openStudio, useStudio } from './state/backdrops';
import { DropDock } from './components/DropDock';
import { AudioLabHost, openAudioLab } from './components/AudioLab';
import { MixRibbon } from './components/AutoMix';
import { SoundMap } from './views/SoundMap';
import { useAutoMix } from './state/automix';
import { openSoundMap } from './state/soundmap';
import { MiniPlayer } from './components/MiniPlayer';
import { Nav } from './components/Nav';
import { OrganizeOverlays } from './components/MetadataEditor';
import { useOrganize } from './state/organize';
import { CollectionView, Collections } from './views/Collections';
import { Stats } from './views/Stats';
import { Tidy } from './views/Tidy';
import { NowPlaying } from './components/NowPlaying';
import { ContextMenu, Dialogs, Toasts } from './components/Overlays';
import { AlarmHost } from './components/alarm/AlarmHost';
import { RecapHost } from './components/recap/Recap';
import { PlayerBar } from './components/PlayerBar';
import { QueueActions, QueueList } from './components/Queue';
import { ScrollContext } from './components/TrackList';
import { applyAccent, DEFAULT_PALETTE, paletteFromHex, paletteOf, type Palette } from './lib/color';
import { plural } from './lib/format';
import { openCast } from './state/cast';
import { openArtworkPicker } from './state/online';
import { setArtworkFinder } from './state/organize';
import { applyDelta, loadSnapshot, setFavorite, useLibrary } from './state/library';
import { promptNewPlaylist } from './state/menus';
import { usePalette } from './state/palette';
import {
  currentTrack, cycleRepeat, engine, isPlaying, markLoop, next, playTracks, prev, pruneQueue, refreshGain, restoreSession,
  saveSession, seekBy, setVolume, toggle, toggleMute, toggleShuffle, useCurrentTrack, usePlayer,
} from './state/player';
import {
  closeDialog, closeMenu, go, goBack, goForward, openDialog, routeKey, setMini, toast, toggleLyrics,
  toggleNowPlaying, toggleQueue, useUi, type Route,
} from './state/ui';
import { startOnlineSync } from './state/online';
import { AlbumView, ArtistView, GenreView, PlaylistView, SearchView, SmartView } from './views/Detail';
import { Home } from './views/Home';
import { Albums, Artists, Favorites, Folders, Genres, Playlists, Songs } from './views/Library';
import { Settings } from './views/Settings';
import { Discover } from './views/Discover';
import { startDiscover } from './state/discover';
import { isRemoteId } from './lib/remote';

setArtworkFinder((key) => openArtworkPicker({ type: 'album', key }));

function View({ route }: { route: Route }) {
  switch (route.name) {
    case 'home': return <Home />;
    case 'songs': return <Songs />;
    case 'albums': return <Albums />;
    case 'album': return <AlbumView albumKey={route.key} />;
    case 'artists': return <Artists />;
    case 'artist': return <ArtistView name={route.artist} />;
    case 'genres': return <Genres />;
    case 'genre': return <GenreView genreKey={route.genre} />;
    case 'folders': return <Folders path={route.path} />;
    case 'favorites': return <Favorites />;
    case 'playlists': return <Playlists />;
    case 'playlist': return <PlaylistView id={route.id} />;
    case 'smart': return <SmartView id={route.id} />;
    case 'search': return <SearchView />;
    case 'map': return <SoundMap />;
    case 'settings': return <Settings />;
    case 'stats': return <Stats />;
    case 'tidy': return <Tidy />;
    case 'collections': return <Collections />;
    case 'collection': return <CollectionView id={route.id} />;
    case 'discover': return <Discover />;
  }
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty">
        <h2>This screen ran into a problem</h2>
        <p>{this.state.error.message}</p>
        <button type="button" className="btn is-glass" onClick={() => { this.setState({ error: null }); go({ name: 'home' }); }}>Home</button>
      </div>
    );
  }
}

function Content() {
  const route = useUi((s) => s.route);
  const depth = useUi((s) => s.back.length);
  const scroller = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const key = routeKey(route);
  const slot = `${depth}:${key}`;

  useLayoutEffect(() => {
    scroller.current!.scrollTop = positions.current.get(slot) ?? 0;
  }, [slot]);

  return (
    <ScrollContext.Provider value={scroller}>
      <main ref={scroller} className={`content content-${route.name}`} onScroll={(e) => positions.current.set(slot, e.currentTarget.scrollTop)}>
        <div className="content-inner">
          <Boundary key={key}>
            <View route={route} />
          </Boundary>
        </div>
      </main>
    </ScrollContext.Provider>
  );
}

function Drawer() {
  return (
    <aside className="drawer glass" aria-label="Queue">
      <div className="drawer-head">
        <h2>Queue</h2>
        <QueueActions />
        <IconButton label="Close" size="sm" onClick={toggleQueue}><X size={17} /></IconButton>
      </div>
      <div className="drawer-body"><QueueList /></div>
    </aside>
  );
}

function useBoot() {
  const started = useRef(false);
  useEffect(() => {
    const api = window.nocturne;
    const unsubscribe = [
      api.onLibraryDelta(applyDelta),
      api.onScanStatus((scan) => {
        const was = useLibrary.getState().scan.scanning;
        useLibrary.setState({ scan });
        if (was && !scan.scanning && (scan.added || scan.removed)) {
          const parts = [scan.added && `${plural(scan.added, 'song')} added`, scan.removed && `${scan.removed} removed`].filter(Boolean);
          toast(parts.join(', '));
        }
      }),
      api.onFolders((folders) => useLibrary.setState({ folders })),
      api.onCommand((cmd) => {
        if (cmd === 'toggle') toggle();
        else if (cmd === 'next') next();
        else if (cmd === 'prev') prev();
        else if (cmd === 'volumeUp') setVolume(usePlayer.getState().volume + 0.05);
        else if (cmd === 'volumeDown') setVolume(usePlayer.getState().volume - 0.05);
        else likeCurrent();
      }),
      api.onOpenTracks((ids) => playTracks(ids, 0, { shuffle: false })),
      api.onFlush(saveSession),
      startOnlineSync(),
      startDiscover(),
    ];
    if (!started.current) {
      started.current = true;
      void api.getSnapshot().then((snapshot) => {
        loadSnapshot(snapshot);
        restoreSession(snapshot.session, snapshot.settings.resumeOnLaunch);
        if (snapshot.openIds.length) playTracks(snapshot.openIds, 0, { shuffle: false });
      });
    }
    window.addEventListener('beforeunload', saveSession);
    const unwatch = useLibrary.subscribe((state, before) => {
      if (state.tracks !== before.tracks && state.ready && before.ready) pruneQueue();
    });
    return () => {
      for (const stop of unsubscribe) stop();
      window.removeEventListener('beforeunload', saveSession);
      unwatch();
    };
  }, []);
}

function useAudioSettings() {
  const ready = useLibrary((s) => s.ready);
  const { crossfade, gapless, eqEnabled, eqPreamp, eqGains, outputDeviceId, replayGain } = useLibrary((s) => s.settings);
  useEffect(() => { engine.crossfade = crossfade; engine.gapless = gapless; }, [crossfade, gapless]);
  useEffect(() => engine.setEq(eqEnabled, eqPreamp, eqGains), [eqEnabled, eqPreamp, eqGains]);
  useEffect(() => refreshGain(), [replayGain]);
  useEffect(() => {
    if (!ready) return;
    engine.setOutput(outputDeviceId).catch(() => {
      if (outputDeviceId) toast('Saved audio device unavailable', { kind: 'error' });
    });
  }, [outputDeviceId, ready]);
}

function useAppearance(): boolean {
  const theme = useLibrary((s) => s.settings.theme);
  const accent = useLibrary((s) => s.settings.accent);
  const follow = useLibrary((s) => s.settings.accentFromArtwork);
  const route = useUi((s) => s.route);
  const immersed = useUi((s) => s.nowPlaying);
  const playingArt = useCurrentTrack()?.artId;
  const viewedArt = useLibrary((s) => {
    if (route.name === 'album') return s.catalog.albumByKey.get(route.key)?.artId;
    if (route.name === 'artist') return s.catalog.artistByName.get(route.artist)?.artId;
    return undefined;
  });
  const artId = (immersed ? null : viewedArt) ?? playingArt;
  const [systemLight, setSystemLight] = useState(() => matchMedia('(prefers-color-scheme: light)').matches);

  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: light)');
    const change = () => setSystemLight(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);

  const light = theme === 'light' || (theme === 'system' && systemLight);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    window.nocturne.setThemeBackground(light ? '#f2f0f8' : '#0a0813');
  }, [light]);

  useEffect(() => {
    let cancelled = false;
    const wear = (palette: Palette, highlight = palette) => {
      if (cancelled) return;
      usePalette.setState({ palette });
      applyAccent(highlight, light);
    };
    const idle = () => wear(follow ? DEFAULT_PALETTE : paletteFromHex(accent), paletteFromHex(accent));
    if (!follow || !artId) idle();
    else void paletteOf(artId).then((palette) => (palette ? wear(palette) : idle()));
    return () => { cancelled = true; };
  }, [artId, accent, follow, light]);

  return light;
}

function likeCurrent(): void {
  const track = currentTrack();
  if (!track) return;
  const liked = Boolean(useLibrary.getState().stats[track.id]?.favorite);
  setFavorite([track.id], !liked);
  const [added, removed] = isRemoteId(track.id) ? ['Saved', 'Removed from Saved'] : ['Liked', 'Removed from Liked'];
  toast(liked ? removed : added);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const ui = useUi.getState();
      const target = event.target as HTMLElement;
      const typing = target.matches('input:not([type="range"]), textarea, select, [contenteditable="true"]');
      const ctrl = event.ctrlKey || event.metaKey;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const handled = () => event.preventDefault();

      if (key === 'Escape') {
        if (ui.menu) closeMenu();
        else if (ui.paletteOpen) useUi.setState({ paletteOpen: false });
        else if (ui.dialog) closeDialog();
        else if (ui.eqOpen) useUi.setState({ eqOpen: false });
        else if (ui.nowPlaying) toggleNowPlaying();
        else if (ui.queueOpen) toggleQueue();
        return;
      }
      if (key === 'F11') {
        handled();
        if (!ui.nowPlaying) toggleNowPlaying();
        window.nocturne.windowControl('fullscreen');
        return;
      }
      if (ctrl && key === 'k') { handled(); useUi.setState({ paletteOpen: !ui.paletteOpen }); return; }
      if (ui.dialog || ui.paletteOpen || useOrganize.getState().editor || useOrganize.getState().picker || useStudio.getState().open) return;
      if (ctrl && key === 'm') { handled(); setMini(!ui.mini); return; }
      if (ctrl && key === 'f') {
        handled();
        useUi.setState({ nowPlaying: false, searchOpen: true });
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#search-input')?.select());
        return;
      }
      if (ctrl && key === 'o') { handled(); void window.nocturne.pickFolders(); return; }
      if (ctrl && key === 'n') { handled(); promptNewPlaylist(); return; }
      if (ctrl && key === ',') { handled(); go({ name: 'settings' }); return; }
      if (event.altKey && key === 'ArrowLeft') { handled(); goBack(); return; }
      if (event.altKey && key === 'ArrowRight') { handled(); goForward(); return; }
      if (typing) return;

      const slider = target.matches('input[type="range"]');
      if (ctrl) {
        if (key === 'ArrowRight') { handled(); next(); }
        else if (key === 'ArrowLeft') { handled(); prev(); }
        else if (key === 'ArrowUp') { handled(); setVolume(usePlayer.getState().volume + 0.05); }
        else if (key === 'ArrowDown') { handled(); setVolume(usePlayer.getState().volume - 0.05); }
        return;
      }
      if (event.altKey) return;
      if (key === ' ') { handled(); if (!event.repeat) toggle(); return; }
      if (!slider && key === 'ArrowRight') { handled(); seekBy(5); return; }
      if (!slider && key === 'ArrowLeft') { handled(); seekBy(-5); return; }
      if (event.repeat) return;

      const actions: Record<string, () => void> = {
        m: toggleMute,
        s: toggleShuffle,
        r: cycleRepeat,
        l: likeCurrent,
        b: markLoop,
        q: toggleQueue,
        y: toggleLyrics,
        g: openSoundMap,
        c: () => openCast(),
        w: openStudio,
        n: toggleNowPlaying,
        d: () => go({ name: 'discover' }),
        e: () => openAudioLab('eq'),
        a: () => openAudioLab('sound'),
        '?': () => openDialog({ type: 'shortcuts' }),
      };
      if (actions[key]) { handled(); actions[key](); }
    };
    window.addEventListener('keydown', onKey);
    const onMouse = (event: MouseEvent) => {
      if (event.button === 3) goBack();
      if (event.button === 4) goForward();
    };
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }, []);
}

function useFileDrop(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'));
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const move = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!files(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (!files(e)) return;
      e.preventDefault();
      const paths = [...e.dataTransfer!.files].map((f) => window.nocturne.pathForFile(f)).filter(Boolean);
      if (!paths.length) return;
      void window.nocturne.addPaths(paths).then((ids) => {
        if (ids.length && !isPlaying()) playTracks(ids, 0, { shuffle: false });
        else if (ids.length) toast(`Added ${plural(ids.length, 'song')}`);
      });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', move);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', move);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return over;
}

export function App() {
  useBoot();
  useAudioSettings();
  useAutoMix();
  const light = useAppearance();
  useShortcuts();
  const dropping = useFileDrop();
  const ready = useLibrary((s) => s.ready);
  const mini = useUi((s) => s.mini);
  const queueOpen = useUi((s) => s.queueOpen);
  const nowPlaying = useUi((s) => s.nowPlaying);
  const palette = useUi((s) => s.paletteOpen);

  if (!ready) return <div className="boot" />;
  if (mini) return <><MiniPlayer /><CastPanel /><ContextMenu /></>;

  return (
    <>
      <div className={`stage ${nowPlaying ? 'is-immersed' : ''}`}>
        <Aurora light={light} />
        <Nav />
        <Content />
        <PlayerBar />
        {queueOpen && !nowPlaying && <Drawer />}
        {nowPlaying && <NowPlaying />}
        <DropDock />
        <MixRibbon />
      </div>
      <AudioLabHost replaceEqualizer />
      {palette && <CommandPalette />}
      {dropping && (
        <div className="dropzone">
          <Download size={56} strokeWidth={1.2} />
          <strong>Drop to add</strong>
        </div>
      )}
      <ContextMenu />
      <OrganizeOverlays />
      <ArtworkPicker />
      <BackdropStudio />
      <Dialogs />
      <CastPanel />
      <AlarmHost />
      <RecapHost />
      <Toasts />
    </>
  );
}
