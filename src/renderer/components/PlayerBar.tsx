import { useEffect, useRef } from 'react';
import {
  Projector, BellRing, FolderOpen, Gauge, ListVideo, Maximize2, MicVocal, Moon, MoreHorizontal, Pause, PictureInPicture2, Play, Repeat,
  Repeat1, Repeat2, Share2, Shuffle, SkipBack, SkipForward, SlidersVertical, Volume, Volume1, Volume2, VolumeX,
} from 'lucide-react';
import { filingArtist } from '../lib/catalog';
import {
  clearSleep, cycleRepeat, engine, markLoop, next, prev, setRate, setSleep, setVolume, toggle, toggleMute,
  toggleShuffle, useCurrentTrack, usePlayer,
} from '../state/player';
import { go, openDialog, openMenu, setMini, toggleLyrics, toggleNowPlaying, toggleQueue, useUi, type MenuItem } from '../state/ui';
import { startKaraoke } from '../state/online';
import { updateSettings, useLibrary } from '../state/library';
import { TOAST_MODES } from '../lib/toast';
import { Art, Heartbeat, IconButton, Slider } from './common';
import { CastButton } from './CastPanel';
import { SeekBar } from './SeekBar';
import { RemoteBadge } from './LiveBar';
import { isRemoteId } from '../lib/remote';
import { remoteMore } from '../state/discover';
import { AudioButton } from './AudioLab';
import { AutoMixBadge } from './AutoMix';
import { MixIcon } from './MixIcon';
import { autoMixOn, setAutoMix } from '../state/automix';
import { AlarmClock as AlarmIcon } from 'lucide-react';
import { openAlarm } from '../state/alarm';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function Transport({ large = false }: { large?: boolean }) {
  const playing = usePlayer((s) => s.playing);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const icon = large ? 24 : 18;
  return (
    <div className={`transport ${large ? 'is-large' : ''}`}>
      <IconButton label={`Shuffle ${shuffle ? 'on' : 'off'} (S)`} active={shuffle} className="side-btn" onClick={toggleShuffle}>
        <Shuffle size={icon - 3} />
      </IconButton>
      <IconButton label="Previous (Ctrl+←)" onClick={prev}><SkipBack size={icon} fill="currentColor" /></IconButton>
      <button type="button" className="orb play-btn" onClick={toggle} title={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? <Pause size={icon + 2} fill="currentColor" /> : <Play size={icon + 2} fill="currentColor" className="nudge" />}
      </button>
      <IconButton label="Next (Ctrl+→)" onClick={next}><SkipForward size={icon} fill="currentColor" /></IconButton>
      <IconButton label={`Repeat ${repeat} (R)`} active={repeat !== 'off'} className="side-btn" onClick={cycleRepeat}>
        {repeat === 'one' ? <Repeat1 size={icon - 3} /> : <Repeat size={icon - 3} />}
      </IconButton>
    </div>
  );
}

export function VolumeControl() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const shown = muted ? 0 : volume;
  const Icon = shown === 0 ? VolumeX : shown < 0.3 ? Volume : shown < 0.7 ? Volume1 : Volume2;
  return (
    <div className="volume" onWheel={(e) => setVolume(volume - Math.sign(e.deltaY) * 0.05)}>
      <IconButton label={muted ? 'Unmute (M)' : 'Mute (M)'} onClick={toggleMute}><Icon size={18} /></IconButton>
      <div className="volume-pop">
        <Slider className="vertical" label={`Volume ${Math.round(shown * 100)}%`} value={shown} onChange={setVolume} />
      </div>
    </div>
  );
}

function moreMenu(): MenuItem[] {
  const { queue, index } = usePlayer.getState();
  const id = queue[index]?.id;
  return isRemoteId(id) ? remoteMore(id, libraryMenu()) : libraryMenu();
}

function libraryMenu(): MenuItem[] {
  const { rate, sleepAt, sleepAfterTrack, queue, index, loopA, loopB, shuffle, repeat } = usePlayer.getState();
  const tucked: MenuItem[] = window.matchMedia('(max-width: 1140px)').matches
    ? [
      { label: 'Shuffle', icon: <Shuffle size={15} />, hint: 'S', checked: shuffle, run: toggleShuffle },
      {
        label: repeat === 'one' ? 'Repeat this song' : 'Repeat', icon: <Repeat size={15} />,
        hint: 'R', checked: repeat !== 'off', run: cycleRepeat,
      },
      { separator: true },
    ]
    : [];
  return [
    ...tucked,
    { label: 'Equalizer', icon: <SlidersVertical size={15} />, hint: 'E', run: () => useUi.setState({ eqOpen: true }) },
    { label: 'Karaoke', icon: <Projector size={15} />, hint: 'K', run: startKaraoke },
    {
      label: 'Sleep timer',
      icon: <Moon size={15} />,
      submenu: [
        ...[10, 20, 30, 45, 60, 90].map((m) => ({ label: `${m} minutes`, run: () => setSleep(m) })),
        { label: 'End of this track', checked: sleepAfterTrack, run: () => setSleep('track') },
        ...(sleepAt || sleepAfterTrack ? [{ separator: true }, { label: 'Turn off', run: clearSleep }] : []),
      ],
    },
    {
      label: 'Wake-up alarm',
      icon: <AlarmIcon size={15} />,
      run: openAlarm,
    },
    {
      label: 'Speed',
      icon: <Gauge size={15} />,
      hint: rate === 1 ? undefined : `${rate}×`,
      submenu: RATES.map((r) => ({ label: r === 1 ? 'Normal' : `${r}×`, checked: r === rate, run: () => setRate(r) })),
    },
    { label: loopA === null ? 'Loop: mark start' : loopB === null ? 'Loop: mark end' : 'Stop looping', icon: <Repeat2 size={15} />, hint: 'B', run: markLoop },
    { label: 'Auto Mix', icon: <MixIcon size={15} />, checked: autoMixOn(), run: () => setAutoMix(!autoMixOn()) },
    { label: 'Share image…', icon: <Share2 size={15} />, run: () => queue[index] && openDialog({ type: 'share', trackId: queue[index].id }) },
    { label: 'Mini player', icon: <PictureInPicture2 size={15} />, hint: 'Ctrl M', run: () => setMini(true) },
    {
      label: 'Corner card',
      icon: <BellRing size={15} />,
      submenu: TOAST_MODES.map(([id, label]) => ({
        label, checked: useLibrary.getState().settings.toast === id, run: () => updateSettings({ toast: id }),
      })),
    },
    { separator: true },
    { label: 'Show in Explorer', icon: <FolderOpen size={15} />, run: () => queue[index] && window.nocturne.showInFolder(queue[index].id) },
  ];
}

function Ring() {
  const circle = useRef<SVGCircleElement>(null);
  const playing = usePlayer((s) => s.playing);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const time = engine.trackId ? engine.position : position;
      if (circle.current) circle.current.style.strokeDashoffset = String(100 - (duration ? (time / duration) * 100 : 0));
      if (playing) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing, position, duration]);
  return (
    <svg className="ring" viewBox="0 0 36 36" aria-hidden>
      <circle cx="18" cy="18" r="17" />
      <circle ref={circle} cx="18" cy="18" r="17" pathLength="100" className="ring-fill" />
    </svg>
  );
}

export function PlayerBar() {
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const queueOpen = useUi((s) => s.queueOpen);
  const sleeping = usePlayer((s) => Boolean(s.sleepAt || s.sleepAfterTrack));
  if (!track) return null;

  return (
    <footer className="capsule glass">
      <button type="button" className={`capsule-art ${playing ? 'is-playing' : ''}`} onClick={toggleNowPlaying} title="Full screen (N)" aria-label="Open full screen player">
        <Art key={track.albumKey} artId={track.artId} label={track.album} size={160} kind="track" className="art-round" />
        <Ring />
        <RemoteBadge id={track.id} />
        <span className="capsule-expand" aria-hidden><Maximize2 size={19} /></span>
      </button>
      <div className="capsule-names">
        <button type="button" className="link capsule-title" title={track.title} onClick={() => go(isRemoteId(track.id) ? { name: 'discover' } : { name: 'album', key: track.albumKey })}>{track.title}</button>
        <button type="button" className="link capsule-artist" title={track.artist} onClick={() => go(isRemoteId(track.id) ? { name: 'discover' } : { name: 'artist', artist: filingArtist(track) })}>{track.artist}</button>
      </div>
      <Heartbeat ids={[track.id]} />
      <Transport />
      <SeekBar />
      <div className="capsule-extra">
        <VolumeControl />
        <CastButton />
        <AudioButton />
        <AutoMixBadge />
        <IconButton label="Lyrics (Y)" onClick={toggleLyrics}><MicVocal size={18} /></IconButton>
        <IconButton label="Queue (Q)" active={queueOpen} onClick={toggleQueue}><ListVideo size={19} /></IconButton>
        <IconButton label="More" active={sleeping} onClick={(e) => openMenu(e, moreMenu())}><MoreHorizontal size={19} /></IconButton>
      </div>
    </footer>
  );
}
