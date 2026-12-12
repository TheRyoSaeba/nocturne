import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CloudOff, Keyboard, Maximize, MicVocal, Minus, Music, PencilLine, Plus, Projector, RotateCw, Search, X } from 'lucide-react';
import { karaokeFrame, sungLines, type KaraokeFrame, type SongLyrics, type SungLine } from '../../shared/online';
import { artUrl } from '../lib/color';
import { positionNow, useCurrentTrack } from '../state/player';
import { closeKaraoke, loadLyrics, setOffset, showTool, startKaraoke, useSongLyrics } from '../state/online';
import { useUi } from '../state/ui';
import { IconButton } from './common';
import { WindowButtons } from './Nav';
import { Transport } from './PlayerBar';
import { SeekBar } from './SeekBar';
import '../styles/online.css';

export const playbackTime = positionNow;

const layers: (() => void)[] = [];

function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !layers.length) return;
  const ui = useUi.getState();
  if (ui.menu || ui.dialog || ui.paletteOpen || ui.eqOpen) return;
  event.preventDefault();
  event.stopPropagation();
  layers[layers.length - 1]();
}

export function useEscape(run: () => void, active = true): void {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!active) return;
    const close = () => latest.current();
    if (!layers.length) window.addEventListener('keydown', onEscape, true);
    layers.push(close);
    return () => {
      layers.splice(layers.indexOf(close), 1);
      if (!layers.length) window.removeEventListener('keydown', onEscape, true);
    };
  }, [active]);
}

export function KaraokeButton({ className = '' }: { className?: string }) {
  return (
    <button type="button" className={`btn is-glass kara-button ${className}`} title="Karaoke (K)" aria-label="Karaoke" onClick={startKaraoke}>
      <Projector size={16} />
      <span>Karaoke</span>
    </button>
  );
}

export function SweepWords({ line, offset }: { line: SungLine; offset: number }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const spans = ref.current!.querySelectorAll<HTMLElement>('[data-word]');
    const shown: number[] = [];
    let frame = 0;
    const draw = () => {
      const time = playbackTime() - offset;
      line.words.forEach((word, i) => {
        const part = Math.max(0, Math.min(1, (time - word.start) / Math.max(0.01, word.end - word.start)));
        const percent = Math.round(part * 1000) / 10;
        if (percent === shown[i]) return;
        shown[i] = percent;
        spans[i]?.style.setProperty('--p', `${percent}%`);
      });
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [line, offset]);

  return (
    <span ref={ref} className="sweep">
      {line.words.map((word, i) => {
        const text = word.text.trimEnd();
        return (
          <Fragment key={`${line.index}-${i}`}>
            <span data-word className="sweep-word">{text}</span>
            {word.text.slice(text.length)}
          </Fragment>
        );
      })}
    </span>
  );
}

function useFrame(lines: SungLine[], offset: number): KaraokeFrame {
  const read = () => karaokeFrame(lines, playbackTime() - offset);
  const [frame, setFrame] = useState(read);
  useEffect(() => {
    let shown = '';
    const tick = () => {
      const next = read();
      const key = `${next.focus}|${next.waiting}|${next.waiting ? Math.ceil(next.until) : 0}|${next.gap}`;
      if (key === shown) return;
      shown = key;
      setFrame(next);
    };
    tick();
    const timer = setInterval(tick, 60);
    return () => clearInterval(timer);
  }, [lines, offset]);
  return frame;
}

function CountIn({ frame }: { frame: KaraokeFrame }) {
  if (!frame.waiting || frame.gap < 1.5) return null;
  if (frame.until <= 3) {
    const count = Math.max(1, Math.ceil(frame.until));
    return (
      <div className="kara-count" role="timer" aria-label={`Singing in ${count}`}>
        {[3, 2, 1].map((n) => <i key={n} className={n <= count ? 'is-on' : ''} />)}
        <strong key={count}>{count}</strong>
      </div>
    );
  }
  return (
    <div className="kara-count" role="timer" aria-label={`Singing in ${Math.ceil(frame.until)} seconds`}>
      <Music size={26} />
      <span className="kara-wait"><i style={{ width: `${Math.min(100, ((frame.until - 3) / Math.max(1, frame.gap - 3)) * 100)}%` }} /></span>
      <em>{Math.ceil(frame.until)}</em>
    </div>
  );
}

const sizeOf = (text: string) => (text.length > 70 ? 'is-longer' : text.length > 36 ? 'is-long' : '');

function Stage({ lines, offset }: { lines: SungLine[]; offset: number }) {
  const frame = useFrame(lines, offset);
  const line = lines[frame.focus];
  if (!line) return null;
  const next = lines[frame.focus + 1];
  return (
    <div className="kara-stage">
      <CountIn frame={frame} />
      <p key={line.index} className={`kara-line ${sizeOf(line.text)}`} data-testid="kara-line">
        <SweepWords line={line} offset={offset} />
      </p>
      <p key={`next-${line.index}`} className="kara-next">{next?.text ?? ' '}</p>
    </div>
  );
}

function NoWords({ lyrics, loading, trackId }: { lyrics: SongLyrics | null; loading: boolean; trackId: string | undefined }) {
  if (!trackId) {
    return (
      <div className="kara-empty">
        <MicVocal size={72} strokeWidth={1.2} />
        <h2>Nothing playing</h2>
        <p>Play a song to sing along</p>
      </div>
    );
  }
  if (loading || !lyrics) {
    return (
      <div className="kara-empty" role="status">
        <span className="kara-loading" />
        <p>Looking for lyrics…</p>
      </div>
    );
  }

  const again = () => void loadLyrics(trackId, { fetch: true });
  const search = { label: lyrics.plain || lyrics.instrumental ? 'Find timed lyrics' : 'Search by name', icon: <Search size={17} />, run: () => showTool('search') };
  const write = { label: 'Write them', icon: <PencilLine size={17} />, run: () => showTool('edit') };

  let icon = <MicVocal size={72} strokeWidth={1.2} />;
  let title = 'No lyrics found';
  let hint = 'Try another spelling, or type them in';
  let actions = [search, write];
  if (lyrics.instrumental) {
    icon = <Music size={72} strokeWidth={1.2} />;
    title = 'Instrumental';
    hint = 'Nothing to sing on this one';
    actions = [search];
  } else if (lyrics.plain) {
    title = 'These lyrics aren’t timed';
    hint = 'Tap them into time once, or find a timed version';
    actions = [{ label: 'Tap to sync', icon: <Keyboard size={17} />, run: () => showTool('sync') }, search];
  } else if (lyrics.state === 'unreachable') {
    icon = <CloudOff size={72} strokeWidth={1.2} />;
    title = 'Can’t reach the lyrics services';
    hint = 'Check your connection';
    actions = [{ label: 'Try again', icon: <RotateCw size={17} />, run: again }, write];
  } else if (lyrics.state === 'off') {
    title = 'Automatic lookup is off';
    hint = 'Look this one up, or type them in';
    actions = [{ label: 'Find lyrics', icon: <Search size={17} />, run: again }, write];
  }

  return (
    <div className="kara-empty">
      {icon}
      <h2>{title}</h2>
      <p>{hint}</p>
      <div className="kara-actions">
        {actions.map((action, i) => (
          <button key={action.label} type="button" className={`btn ${i ? 'is-glass' : 'is-primary'}`} onClick={action.run}>
            {action.icon} {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function useCover() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current!;
    const returnTo = document.activeElement as HTMLElement | null;
    const hidden = [...(node.parentElement?.children ?? [])].filter((el) => el !== node && !el.hasAttribute('inert'));
    for (const el of hidden) el.setAttribute('inert', '');
    node.focus({ preventScroll: true });
    return () => {
      for (const el of hidden) el.removeAttribute('inert');
      returnTo?.focus?.({ preventScroll: true });
    };
  }, []);
  return ref;
}

export function Karaoke({ extra }: { extra?: ReactNode }) {
  const track = useCurrentTrack();
  const { lyrics, loading } = useSongLyrics(track?.id);
  const synced = lyrics?.synced;
  const lines = useMemo(() => (synced ? sungLines(synced) : []), [synced]);
  const offset = lyrics?.offset ?? 0;
  const root = useCover();

  useEscape(closeKaraoke);
  useEffect(() => closeKaraoke, []);

  return (
    <div ref={root} tabIndex={-1} className="kara" role="dialog" aria-label="Karaoke">
      <div className="kara-back" aria-hidden style={track?.artId ? { '--art': `url("${artUrl(track.artId, 320)}")` } as CSSProperties : undefined}>
        <i /><i /><i />
      </div>
      <header className="kara-top">
        <IconButton label="Close karaoke (Esc)" onClick={closeKaraoke}><X size={22} /></IconButton>
        <div className="kara-title">
          <strong>{track?.title ?? 'Karaoke'}</strong>
          <span>{track?.artist}</span>
        </div>
        {extra}
        {lines.length > 0 && (
          <div className="kara-shift" role="group" aria-label="Timing of the words">
            <span>Timing</span>
            <IconButton label="Words earlier ( [ )" size="sm" onClick={() => setOffset(offset - 0.1)}><Minus size={15} /></IconButton>
            <button type="button" className="kara-shift-value" title="Back to no shift" onClick={() => setOffset(0)}>
              {offset > 0 ? '+' : ''}{offset.toFixed(1)}s
            </button>
            <IconButton label="Words later ( ] )" size="sm" onClick={() => setOffset(offset + 0.1)}><Plus size={15} /></IconButton>
          </div>
        )}
        <IconButton label="Fill the screen (F11)" onClick={() => window.nocturne.windowControl('fullscreen')}><Maximize size={17} /></IconButton>
        <WindowButtons />
      </header>
      {lines.length
        ? <Stage key={track?.id} lines={lines} offset={offset} />
        : <NoWords lyrics={lyrics} loading={loading} trackId={track?.id} />}
      <footer className="kara-foot">
        <SeekBar compact />
        <Transport large />
      </footer>
    </div>
  );
}
