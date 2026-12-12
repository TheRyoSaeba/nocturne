import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, AudioWaveform, ChevronDown, Circle, Gauge, Maximize, MicVocal, Sparkles, Waves, Image as ImageIcon } from 'lucide-react';
import type { VisualizerStyle } from '../../shared/types';
import { filingArtist } from '../lib/catalog';
import { updateSettings, useLibrary } from '../state/library';
import { engine, useCurrentTrack, usePlayer } from '../state/player';
import { go, openMenu, toggleNowPlaying, useUi } from '../state/ui';
import { CastButton } from './CastPanel';
import { Art, Heartbeat, IconButton } from './common';
import { LyricsView } from './Lyrics';
import { Karaoke, KaraokeButton } from './Karaoke';
import { KaraokeControls } from './AudioLab';
import { useOnline } from '../state/online';
import { WindowButtons } from './Nav';
import { Transport, VolumeControl } from './PlayerBar';
import { Disc3 as VinylIcon } from 'lucide-react';
import { Turntable } from './turntable/Turntable';
import { SeekBar } from './SeekBar';
import { isRemoteId } from '../lib/remote';
import { Stardust } from './Stardust';
import { Visualizer } from './Visualizer';
import { AudioButton } from './AudioLab';
import { SpectrogramLook } from './Spectrogram';
import { VuLook } from './VuMeter';
import { openStudio } from '../state/backdrops';

const LOOKS: { id: VisualizerStyle; label: string; icon: typeof Waves }[] = [
  { id: 'dust', label: 'Stardust', icon: Sparkles },
  { id: 'vinyl', label: 'Turntable', icon: VinylIcon },
  { id: 'ring', label: 'Halo', icon: Circle },
  { id: 'bars', label: 'Spectrum', icon: AudioLines },
  { id: 'wave', label: 'Oscilloscope', icon: Waves },
  { id: 'vu', label: 'VU meters', icon: Gauge },
  { id: 'spectrogram', label: 'Spectrogram', icon: AudioWaveform },
];

function usePulse() {
  const element = useRef<HTMLDivElement>(null);
  const playing = usePlayer((s) => s.playing);
  useEffect(() => {
    const data = new Uint8Array(engine.analyser.frequencyBinCount);
    let level = 0;
    let frame = 0;
    const draw = () => {
      let bass = 0;
      if (playing) {
        engine.analyser.getByteFrequencyData(data);
        for (let i = 1; i < 10; i++) bass += data[i];
        bass = (bass / 9 / 255) ** 3;
      }
      level += (bass - level) * (bass > level ? 0.45 : 0.1);
      if (element.current) element.current.style.transform = `scale(${(playing ? 1 : 0.94) + level * 0.045})`;
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  return element;
}

function useIdle(active: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!active) return setIdle(false);
    let timer: ReturnType<typeof setTimeout>;
    const stir = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), 3200);
    };
    stir();
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const name of events) window.addEventListener(name, stir, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const name of events) window.removeEventListener(name, stir);
    };
  }, [active]);
  return idle;
}

export function NowPlaying() {
  const track = useCurrentTrack();
  const style = useLibrary((s) => s.settings.visualizer);
  const words = useUi((s) => s.lyricsOpen);
  const karaoke = useOnline((s) => s.karaoke);
  const playing = usePlayer((s) => s.playing);
  const art = usePulse();
  const idle = useIdle(playing);
  const [noDust, setNoDust] = useState(false);
  const unsupported = useCallback(() => setNoDust(true), []);
  const wanted = noDust && style === 'dust' ? 'bars' : style;
  const look = LOOKS.find((l) => l.id === wanted) ?? LOOKS[0];
  const cinema = look.id === 'dust' || look.id === 'vu' || look.id === 'spectrogram';

  useEffect(() => () => window.nocturne.windowControl('windowed'), []);

  const names = (
    <div className="immerse-names">
      <h1 title={track?.title}>{track?.title ?? 'Nothing playing'}</h1>
      {track && (
        <p>
          <button type="button" className="link" onClick={() => go(isRemoteId(track.id) ? { name: 'discover' } : { name: 'artist', artist: filingArtist(track) })}>{track.artist}</button>
        </p>
      )}
    </div>
  );

  const controls = (
    <div className="immerse-controls">
      <div className="immerse-side">{track && <Heartbeat ids={[track.id]} />}</div>
      <Transport large />
      <div className="immerse-side">
        <AudioButton size={18} />
        <IconButton label="Lyrics (Y)" active={words} onClick={() => useUi.setState({ lyricsOpen: !words })}><MicVocal size={18} /></IconButton>
        <KaraokeButton />
        <VolumeControl />
      </div>
    </div>
  );

  return (
    <section className={`immerse immerse-${look.id} ${words ? 'has-words' : ''} ${idle ? 'is-idle' : ''}`} aria-label="Now playing">
      {look.id === 'dust' && !karaoke && <Stardust words={words} onUnsupported={unsupported} />}
      {look.id === 'vu' && !karaoke && <VuLook />}
      {look.id === 'spectrogram' && !karaoke && <SpectrogramLook />}

      <div className="immerse-top">
        <IconButton label="Close (Esc)" onClick={toggleNowPlaying}><ChevronDown size={24} /></IconButton>
        <div className="drag-space" />
        <CastButton />
        <IconButton label="Background (W)" onClick={openStudio}><ImageIcon size={18} /></IconButton>
        <IconButton
          label={`Look: ${look.label}`}
          onClick={(e) => openMenu(e, LOOKS.map(({ id, label, icon: Icon }) => ({
            label, icon: <Icon size={15} />, checked: id === look.id, run: () => updateSettings({ visualizer: id }),
          })))}
        >
          <look.icon size={18} />
        </IconButton>
        <IconButton label="Fill the screen (F11)" onClick={() => window.nocturne.windowControl('fullscreen')}><Maximize size={17} /></IconButton>
        <WindowButtons />
      </div>

      {look.id === 'vinyl' ? (
        !karaoke && <Turntable names={names} controls={controls} lyrics={words ? <LyricsView /> : null} />
      ) : cinema ? (
        <>
          {words && <div className="immerse-words is-aside"><LyricsView /></div>}
          <div className="cinema">
            {names}
            <SeekBar />
            {controls}
          </div>
        </>
      ) : (
        <>
          <div className="immerse-body">
            <div className="immerse-main">
              <div className="immerse-stage">
                {look.id === 'ring' && <Visualizer style="ring" />}
                <div ref={art} className="immerse-art">
                  <Art key={track?.albumKey ?? 'none'} artId={track?.artId} label={track?.album ?? 'nocturne'} size={1000} kind="track" />
                </div>
              </div>
              {names}
              <SeekBar />
              {controls}
            </div>
            {words && <div className="immerse-words"><LyricsView /></div>}
          </div>
          {look.id !== 'ring' && <div className="immerse-waves"><Visualizer style={look.id} /></div>}
        </>
      )}
      {karaoke && <Karaoke extra={<KaraokeControls />} />}
    </section>
  );
}
