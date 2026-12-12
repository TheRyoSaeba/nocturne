import {
  useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode,
  type WheelEvent,
} from 'react';
import { Cast, History, LoaderCircle, Power, Shuffle, VolumeX } from 'lucide-react';
import type { Track } from '../../../shared/types';
import { Voice, type ScratchSource } from '../../audio/scratch/voice';
import { loadWaveform } from '../../audio/waveform';
import { artUrl, DEFAULT_PALETTE, paletteOf, type Palette } from '../../lib/color';
import { formatTime } from '../../lib/format';
import { casting, useCast } from '../../state/cast';
import { useLibrary } from '../../state/library';
import {
  currentTrack, engine, isPlaying, jumpTo, pause, play, positionNow, seek, seekBy, useCurrentTrack, usePlayer,
} from '../../state/player';
import { go } from '../../state/ui';
import { Art } from '../common';
import { SeekBar } from '../SeekBar';
import '../../styles/turntable.css';
import {
  fitDeck, parkedSwing, readSwing, stylusAt, swingAt, swingToward, TURN, turnBetween, armAngle,
  SECONDS_PER_TURN, type ArmDrag, type Deck,
} from './geometry';
import { Hand, type ScratchVoice, type Transport } from './hand';
import { drawFrame, paintLabel, paintPlinth, paintRecord, type Plinth, type Pressing } from './paint';

const OMEGA = TURN / SECONDS_PER_TURN;
const HINTED = 'nocturne.turntable.hinted';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Layout {
  wide: boolean;
  deck: Deck;
  side: { left: number; top: number; width: number; height: number };
}

export function layoutFor(width: number, height: number): Layout {
  if (width / height > 1.18 && width >= 860) {
    const side = clamp(width * 0.3, 340, 440);
    return {
      wide: true,
      deck: fitDeck(side + 46, 62, width - side - 74, height - 90),
      side: { left: 30, top: 62, width: side, height: height - 84 },
    };
  }
  const bottom = clamp(height * 0.32, 215, 280);
  const column = Math.min(640, width - 40);
  return {
    wide: false,
    deck: fitDeck(20, 56, width - 40, height - 62 - bottom),
    side: { left: (width - column) / 2, top: height - bottom, width: column, height: bottom - 14 },
  };
}

const isStream = (track: Track | undefined) => Boolean(track && !track.path);
const isStation = (track: Track | undefined) => isStream(track) && !track!.duration;

let hushed = false;
function unhush(): void {
  if (!hushed) return;
  hushed = false;
  const { volume, muted } = usePlayer.getState();
  engine.setVolume(volume, muted);
}

const transport: Transport = {
  position: () => positionNow(),
  duration: () => usePlayer.getState().duration,
  playing: () => isPlaying(),
  speed: () => (casting() ? 1 : usePlayer.getState().rate),
  pause: () => pause(),
  hold: () => {
    if (casting()) return;
    if (!isStation(currentTrack())) return pause();
    hushed = true;
    engine.setVolume(0, false);
  },
  play: () => play(),
  seek: (time) => seek(time),
};

const quietWhenCasting = (voice: Voice): ScratchVoice => ({
  canSound: (time) => !casting() && voice.canSound(time),
  grab: (time) => { if (!casting()) voice.grab(time); },
  move: (time, speed) => voice.move(time, speed),
  drop: () => {
    voice.drop();
    unhush();
  },
});

interface Motion {
  angle: number;
  omega: number;
  slip: number;
  swing: number;
  lift: number;
  arrive: number;
  bass: number;
  level: number;
  time: number;
  last: number;
  synced: number;
  filled: number;
  album: string | null;
  parked: boolean;
  startPending: boolean;
  wheel: { active: boolean; pending: number; at: number };
}

const fresh = (): Motion => ({
  angle: 0, omega: 0, slip: 0, swing: parkedSwing(), lift: 0, arrive: 0, bass: 0, level: 0, time: 0, last: 0,
  synced: 0, filled: 0, album: null, parked: false, startPending: false, wheel: { active: false, pending: 0, at: 0 },
});

function useSleeves(track: Track | undefined) {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const tracks = useLibrary((s) => s.tracks);
  return useMemo(() => {
    const next: { index: number; track: Track }[] = [];
    const seen = new Set([track?.albumKey]);
    for (let i = index + 1; i < queue.length && next.length < 3 && i < index + 400; i++) {
      const found = tracks.get(queue[i].id);
      if (!found || found.missing || seen.has(found.albumKey)) continue;
      seen.add(found.albumKey);
      next.push({ index: i, track: found });
    }
    return next;
  }, [queue, index, tracks, track?.albumKey]);
}

function Sleeves({ track }: { track: Track }) {
  const next = useSleeves(track);
  return (
    <div className={`tt-sleeves ${next.length ? 'has-next' : ''}`}>
      {next.map((item, i) => (
        <button
          key={item.track.albumKey}
          type="button"
          className={`tt-sleeve is-waiting w${i + 1}`}
          title={`Next record: ${item.track.album} · ${item.track.artist}`}
          aria-label={`Play ${item.track.album} by ${item.track.artist} now`}
          onClick={() => jumpTo(item.index)}
        >
          <Art artId={item.track.artId} label={item.track.album} size={320} />
        </button>
      ))}
      <button
        key={track.albumKey}
        type="button"
        className="tt-sleeve is-current"
        title={isStream(track) ? track.album : `${track.album} · open the album`}
        aria-label={isStream(track) ? track.album : `Open the album ${track.album}`}
        disabled={isStream(track)}
        onClick={() => go({ name: 'album', key: track.albumKey })}
      >
        <Art artId={track.artId} label={track.album} size={640} />
      </button>
    </div>
  );
}

function useTheme(): boolean {
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light');
  useEffect(() => {
    const observer = new MutationObserver(() => setLight(document.documentElement.dataset.theme === 'light'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return light;
}

interface Props {
  names: ReactNode;
  controls: ReactNode;
  lyrics: ReactNode | null;
}

export function Turntable({ names, controls, lyrics }: Props) {
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const output = useLibrary((s) => s.settings.outputDeviceId);
  const castName = useCast((s) => (s.status.phase === 'connected' ? s.status.device?.name ?? 'the speaker' : null));
  const light = useTheme();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [source, setSource] = useState<ScratchSource>('loading');
  const [grabbed, setGrabbed] = useState<'record' | 'arm' | null>(null);
  const [hint, setHint] = useState(() => !localStorage.getItem(HINTED));

  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const armHit = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const rig = useRef<{ voice: Voice; hand: Hand } | null>(null);
  const motion = useRef<Motion>(fresh());
  const recordDrag = useRef<{ pointer: number; angle: number } | null>(null);
  const armDrag = useRef<(ArmDrag & { pointer: number; offset: number; was: boolean; wasParked: boolean; from: { x: number; y: number }; moved: boolean }) | null>(null);
  const assets = useRef<{ peaks: number[] | null; image: HTMLImageElement | null; palette: Palette }>({ peaks: null, image: null, palette: DEFAULT_PALETTE });
  const painted = useRef<{ plinthKey: string; plinth: Plinth | null; recordKey: string; record: Pressing | null; labelKey: string; label: HTMLCanvasElement | null }>(
    { plinthKey: '', plinth: null, recordKey: '', record: null, labelKey: '', label: null },
  );

  const layout = useMemo(() => layoutFor(size.width || 1200, size.height || 800), [size]);
  const { deck } = layout;

  const live = useRef({ track, deck, light, casting: Boolean(castName) });
  live.current = { track, deck, light, casting: Boolean(castName) };

  const seen = () => {
    if (!hint) return;
    setHint(false);
    localStorage.setItem(HINTED, '1');
  };

  useLayoutEffect(() => {
    const element = root.current!;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => { setHint(false); localStorage.setItem(HINTED, '1'); }, 7000);
    return () => clearTimeout(timer);
  }, [hint]);

  useEffect(() => {
    const voice = new Voice();
    const hand = new Hand(transport, quietWhenCasting(voice));
    rig.current = { voice, hand };
    voice.onSource = setSource;
    const unsubscribe = usePlayer.subscribe((state, before) => {
      const id = state.queue[state.index]?.id;
      if (id !== before.queue[before.index]?.id) {
        hand.cancel();
        unhush();
        recordDrag.current = null;
        motion.current.wheel.active = false;
        motion.current.startPending = false;
        motion.current.parked = false;
        setGrabbed(null);
      } else if (state.playing && !before.playing) {
        motion.current.parked = false;
        if (hand.phase !== 'off' && !casting()) {
          hand.resume = true;
          hand.finish();
        }
      }
    });
    return () => {
      hand.finish();
      unhush();
      unsubscribe();
      voice.close();
      rig.current = null;
    };
  }, []);

  useEffect(() => { void rig.current?.voice.setOutput(output); }, [output]);
  useEffect(() => { rig.current?.voice.setVolume(volume, muted); }, [volume, muted]);
  useEffect(() => { rig.current?.voice.follow(castName ? null : track ?? null); }, [track, castName]);

  const trackId = track?.id;
  const artId = track?.artId;
  useEffect(() => {
    let cancelled = false;
    assets.current.peaks = null;
    if (!track) return;
    void loadWaveform(track, () => !cancelled).then((peaks) => { if (!cancelled) assets.current.peaks = peaks; });
    return () => { cancelled = true; };
  }, [trackId, track?.mtime]);

  useEffect(() => {
    let cancelled = false;
    assets.current.image = null;
    assets.current.palette = DEFAULT_PALETTE;
    if (!artId) return;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => { if (!cancelled) assets.current.image = image; };
    image.src = artUrl(artId, 700);
    void paletteOf(artId).then((palette) => { if (!cancelled && palette) assets.current.palette = palette; });
    return () => { cancelled = true; };
  }, [artId]);

  useEffect(() => {
    let frame = 0;
    const samples = new Uint8Array(engine.analyser.fftSize);
    const spectrum = new Uint8Array(engine.analyser.frequencyBinCount);
    let accent = '#a58dff';
    let accentAt = 0;

    const draw = (ms: number) => {
      frame = requestAnimationFrame(draw);
      const view = canvas.current;
      const current = rig.current;
      if (!view || !current || !root.current) return;
      const { hand, voice } = current;
      const { deck: d, track: song, light: isLight, casting: remote } = live.current;
      const m = motion.current;
      const now = ms / 1000;
      const dt = clamp(now - (m.last || now), 0, 0.05);
      m.last = now;

      const wheel = m.wheel;
      if (wheel.active) {
        const step = wheel.pending * (1 - Math.exp(-dt / 0.06));
        wheel.pending -= step;
        const stamp = performance.now() / 1000;
        hand.turn(step, stamp);
        if (stamp - wheel.at > 0.16 && Math.abs(wheel.pending) < 0.03) {
          wheel.active = false;
          if (!recordDrag.current) hand.release(stamp);
        }
      }
      hand.tick(performance.now() / 1000, dt);

      const player = usePlayer.getState();
      const busy = hand.phase !== 'off';
      const time = busy ? hand.time : song ? positionNow() : 0;
      const duration = player.duration || song?.duration || 0;
      const speed = remote ? 1 : player.rate;

      if (busy) {
        const turned = (time - m.time) * OMEGA;
        m.angle += turned;
        m.slip += turned - (hand.resume ? speed * OMEGA * dt : 0);
        m.omega = hand.velocity * OMEGA;
      } else {
        const motor = player.playing ? speed * OMEGA : 0;
        m.omega += (motor - m.omega) * (1 - Math.exp(-dt / (player.playing ? 0.22 : 0.4)));
        if (!player.playing && Math.abs(m.omega) < 0.02) m.omega = 0;
        m.angle += m.omega * dt;
        if (m.omega) m.slip += (m.omega - speed * OMEGA) * dt * 0.25;
      }
      m.time = time;

      const album = song?.albumKey ?? null;
      if (album !== m.album) {
        m.album = album;
        m.arrive = 0;
      }
      m.arrive += (1 - m.arrive) * (1 - Math.exp(-dt / 0.16));

      const drag = armDrag.current;
      const away = !song || m.parked;
      const goal = drag ? drag.swing : away ? parkedSwing() : swingAt(d, duration ? time / duration : 0);
      const gap = goal - m.swing;
      let lifted = 0;
      if (drag) {
        m.swing += gap * (1 - Math.exp(-dt / 0.025));
        lifted = 1;
      } else if (Math.abs(gap) > 0.035 && !busy) {
        const stride = Math.max(0.45, Math.abs(gap) * 4) * dt;
        m.swing += Math.sign(gap) * Math.min(Math.abs(gap), stride);
        lifted = 1;
      } else {
        m.swing = goal;
        if (m.startPending) {
          m.startPending = false;
          hand.spin();
        }
      }
      m.lift += (lifted - m.lift) * (1 - Math.exp(-dt / 0.07));

      let bass = 0;
      let level = 0;
      if (busy) level = Math.min(1, voice.level * 2);
      else if (player.playing && !remote) {
        engine.analyser.getByteFrequencyData(spectrum);
        for (let i = 1; i < 9; i++) bass += spectrum[i];
        bass = (bass / 8 / 255) ** 3;
        engine.analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i += 4) sum += ((samples[i] - 128) / 128) ** 2;
        level = Math.min(1, Math.sqrt(sum / (samples.length / 4)) * 3);
      }
      m.bass += (bass - m.bass) * (bass > m.bass ? 0.5 : 0.08);
      m.level += (level - m.level) * 0.35;

      if (now - m.synced > 0.15) {
        m.synced = now;
        if (!remote) voice.listen(engine.position, player.rate, player.playing && !busy && engine.playing);
      }
      if (voice.source === 'window' && now - m.filled > 0.6) {
        m.filled = now;
        void voice.fillWindow(time);
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = root.current.clientWidth;
      const height = root.current.clientHeight;
      if (view.width !== Math.round(width * dpr) || view.height !== Math.round(height * dpr)) {
        view.width = Math.round(width * dpr);
        view.height = Math.round(height * dpr);
      }
      const context = view.getContext('2d')!;
      const cache = painted.current;
      const plinthKey = `${Math.round(d.platter)}:${Math.round(d.plinth.x)}:${Math.round(d.plinth.y)}:${isLight}:${dpr}`;
      if (cache.plinthKey !== plinthKey) {
        cache.plinthKey = plinthKey;
        cache.plinth = paintPlinth(d, dpr, isLight);
      }
      if (song) {
        const { peaks, image, palette } = assets.current;
        const recordKey = `${Math.round(d.platter)}:${dpr}:${song.id}:${peaks ? peaks.length : 0}`;
        if (cache.recordKey !== recordKey) {
          cache.recordKey = recordKey;
          cache.record = paintRecord(d, dpr, peaks, [...song.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1e9, 7));
        }
        const labelKey = `${Math.round(d.platter)}:${dpr}:${song.artId}:${song.title}:${Boolean(image)}:${palette === DEFAULT_PALETTE}`;
        if (cache.labelKey !== labelKey) {
          cache.labelKey = labelKey;
          cache.label = paintLabel(d, dpr, image, palette, song.album, song.artist);
        }
      }
      if (now - accentAt > 0.4) {
        accentAt = now;
        accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || accent;
      }
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, view.width, view.height);
      drawFrame(context, {
        deck: d, dpr, plinth: cache.plinth!, record: song ? cache.record : null, label: song ? cache.label : null,
        angle: m.angle % TURN, slip: m.slip % TURN, swing: m.swing, lift: m.lift, arrive: m.arrive, accent, light: isLight,
        bass: m.bass, level: m.level, played: song && !m.parked && duration ? clamp(time / duration, 0, 1) : 0,
        target: drag && !drag.parked ? drag.fraction : null,
      });

      if (armHit.current) {
        armHit.current.style.transform = `translate(${d.pivot.x}px, ${d.pivot.y - d.platter * 0.1}px) rotate(${armAngle(d, m.swing)}rad)`;
        armHit.current.setAttribute('aria-valuenow', String(Math.round(time)));
        armHit.current.setAttribute('aria-valuetext', `${formatTime(time)} of ${formatTime(duration)}`);
      }
      if (bubble.current && drag) {
        const tip = stylusAt(d, m.swing);
        bubble.current.style.transform = `translate(${tip.x}px, ${tip.y}px)`;
        bubble.current.textContent = drag.parked ? 'Rest' : formatTime(drag.fraction * duration);
      }
      root.current.dataset.hand = hand.phase;
      root.current.dataset.time = time.toFixed(2);
      root.current.dataset.angle = m.angle.toFixed(2);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const local = (event: { clientX: number; clientY: number }) => {
    const box = root.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const clock = () => performance.now() / 1000;
  const angleOf = (point: { x: number; y: number }) => Math.atan2(point.y - deck.centre.y, point.x - deck.centre.x);

  const recordDown = (event: PointerEvent) => {
    if (event.button !== 0 || !track || armDrag.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    motion.current.startPending = false;
    motion.current.wheel.active = false;
    recordDrag.current = { pointer: event.pointerId, angle: angleOf(local(event)) };
    rig.current?.hand.grab(clock());
    setGrabbed('record');
    seen();
  };
  const recordMove = (event: PointerEvent) => {
    const held = recordDrag.current;
    if (!held || held.pointer !== event.pointerId) return;
    const point = local(event);
    const angle = angleOf(point);
    const near = Math.min(1, Math.hypot(point.x - deck.centre.x, point.y - deck.centre.y) / (deck.record * 0.3));
    rig.current?.hand.turn(turnBetween(angle, held.angle) * near, event.timeStamp / 1000);
    held.angle = angle;
  };
  const recordUp = (event: PointerEvent) => {
    if (recordDrag.current?.pointer !== event.pointerId) return;
    recordDrag.current = null;
    rig.current?.hand.release(clock());
    setGrabbed(null);
  };
  const recordWheel = (event: WheelEvent) => {
    if (!track || event.ctrlKey || recordDrag.current || armDrag.current) return;
    const raw = (event.deltaY + event.deltaX) * (event.deltaMode === 1 ? 24 : 1);
    if (!raw) return;
    const wheel = motion.current.wheel;
    if (!wheel.active) {
      motion.current.startPending = false;
      rig.current?.hand.grab(clock());
      wheel.active = true;
      wheel.pending = 0;
    }
    wheel.pending += clamp(raw, -300, 300) * 0.0065;
    wheel.at = clock();
    seen();
  };

  const armDown = (event: PointerEvent) => {
    if (event.button !== 0 || !track || recordDrag.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    rig.current?.hand.finish();
    motion.current.wheel.active = false;
    motion.current.startPending = false;
    const point = local(event);
    const offset = motion.current.swing - swingToward(deck, point);
    const was = isPlaying();
    const wasParked = motion.current.parked;
    armDrag.current = {
      ...readSwing(deck, motion.current.swing), pointer: event.pointerId, offset, was, wasParked, from: point, moved: false,
    };
    motion.current.parked = false;
    if (was) pause();
    setGrabbed('arm');
    seen();
  };
  const armMove = (event: PointerEvent) => {
    const held = armDrag.current;
    if (!held || held.pointer !== event.pointerId) return;
    const point = local(event);
    if (Math.hypot(point.x - held.from.x, point.y - held.from.y) > 4) held.moved = true;
    if (held.moved) Object.assign(held, readSwing(deck, swingToward(deck, point) + held.offset));
  };
  const armUp = (event: PointerEvent) => {
    const held = armDrag.current;
    if (!held || held.pointer !== event.pointerId) return;
    armDrag.current = null;
    setGrabbed(null);
    const m = motion.current;
    if (!held.moved) {
      m.parked = held.wasParked;
      if (held.was) play();
      return;
    }
    if (held.parked) {
      m.parked = true;
      return;
    }
    seek(held.fraction * (usePlayer.getState().duration || track?.duration || 0));
    if (held.was || held.wasParked) play();
  };
  const armCancel = () => {
    const held = armDrag.current;
    if (!held) return;
    armDrag.current = null;
    motion.current.parked = held.wasParked;
    setGrabbed(null);
    if (held.was) play();
  };
  const armKeys = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 5 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -5 : 0;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    motion.current.parked = false;
    seekBy(delta);
  };

  const motor = () => {
    const current = rig.current;
    const m = motion.current;
    if (!current) return;
    seen();
    if (!track) return play();
    if (isPlaying() || (current.hand.phase === 'free' && current.hand.resume)) return current.hand.brake();
    if (m.parked) {
      m.parked = false;
      m.startPending = true;
    } else current.hand.spin();
  };

  const P = deck.platter;
  const spinning = playing || grabbed === 'record';
  const chip = castName
    ? { icon: <Cast size={15} />, text: `Playing on ${castName}. Spinning the record moves the song there; scratch sound plays only on this computer` }
    : source === 'loading' && track
      ? { icon: <LoaderCircle size={15} className="spin" />, text: 'Pressing the record…' }
      : source === 'live' && track
        ? { icon: <History size={15} />, text: `${isStream(track) ? 'Streamed' : 'Too long to load whole'}: scratch sound covers the last minute you heard` }
        : source === 'off' && track
          ? { icon: <VolumeX size={15} />, text: 'No scratch sound on this computer: the record still moves the song' }
          : null;

  return (
    <div ref={root} className={`tt ${layout.wide ? 'is-wide' : 'is-narrow'} ${lyrics ? 'has-lyrics' : ''}`} data-source={castName ? 'cast' : source}>
      <canvas ref={canvas} aria-hidden />

      {track && (
        <>
          <div
            className={`tt-record ${grabbed === 'record' ? 'is-grabbed' : ''}`}
            style={{ left: deck.centre.x - deck.record, top: deck.centre.y - deck.record, width: deck.record * 2, height: deck.record * 2 }}
            role="img"
            aria-label="Record. Drag or swipe around it to scratch"
            title={grabbed ? undefined : 'Spin to scratch'}
            onPointerDown={recordDown}
            onPointerMove={recordMove}
            onPointerUp={recordUp}
            onPointerCancel={recordUp}
            onLostPointerCapture={recordUp}
            onWheel={recordWheel}
          />
          <div
            ref={armHit}
            className={`tt-arm ${grabbed === 'arm' ? 'is-grabbed' : ''}`}
            style={{ width: deck.arm + P * 0.09, height: P * 0.2 }}
            role="slider"
            tabIndex={0}
            aria-label="Tonearm: drag to move through the song"
            aria-valuemin={0}
            aria-valuemax={Math.round(track.duration)}
            aria-valuenow={0}
            title={grabbed ? undefined : 'Drag to seek · to the rest to stop'}
            onPointerDown={armDown}
            onPointerMove={armMove}
            onPointerUp={armUp}
            onPointerCancel={armCancel}
            onKeyDown={armKeys}
          />
        </>
      )}

      <button
        type="button"
        className={`tt-start ${spinning ? 'is-on' : ''}`}
        style={{ left: deck.plinth.x + P * 0.2, top: deck.plinth.y + deck.plinth.height - P * 0.2, width: Math.max(38, P * 0.22), height: Math.max(38, P * 0.22) }}
        title={!track ? 'Shuffle everything' : playing ? 'Stop the platter' : 'Start the platter'}
        aria-label={!track ? 'Shuffle everything' : playing ? 'Stop the platter' : 'Start the platter'}
        onClick={motor}
      >
        {track ? <Power size={Math.max(16, P * 0.085)} /> : <Shuffle size={Math.max(16, P * 0.085)} />}
        <i />
      </button>

      {chip && (
        <span
          className="tt-chip"
          role="status"
          title={chip.text}
          aria-label={chip.text}
          style={{ left: deck.plinth.x + deck.plinth.width - P * 0.17, top: deck.plinth.y + deck.plinth.height - P * 0.17 }}
        >
          {chip.icon}
          {castName && <b>{castName}</b>}
        </span>
      )}

      {hint && track && (
        <>
          <span className="tt-hint" style={{ left: deck.centre.x, top: deck.centre.y + deck.record * 0.66 }} aria-hidden>Spin me</span>
          <span className="tt-hint is-arm" style={{ left: deck.pivot.x - P * 0.52, top: deck.pivot.y + P * 0.62 }} aria-hidden>Drag the arm</span>
        </>
      )}

      {grabbed === 'arm' && <div ref={bubble} className="tt-bubble" aria-live="polite" />}

      <div className="tt-side" style={layout.side}>
        {layout.wide && (
          <div className="tt-shelf">
            {lyrics ? <div className="tt-words">{lyrics}</div> : track && <Sleeves track={track} />}
          </div>
        )}
        {!layout.wide && lyrics && <div className="tt-words is-strip">{lyrics}</div>}
        {names}
        <SeekBar />
        {controls}
      </div>
    </div>
  );
}
