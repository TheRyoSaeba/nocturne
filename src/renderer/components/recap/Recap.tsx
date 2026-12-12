import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Download, LoaderCircle, Pause, Play, RotateCcw, Shuffle, X } from 'lucide-react';
import type { HistoryData, Ranked } from '../../../shared/organize';
import { buildRecap, deckFor, periodsWithData, samePeriod, type Period, type Recap as RecapData, type SlideKind } from '../../../shared/recap';
import { artUrl, paletteOf, type Palette } from '../../lib/color';
import { useLibrary } from '../../state/library';
import { playTracks } from '../../state/player';
import { closeRecap, useRecap } from '../../state/recap';
import { toast } from '../../state/ui';
import { WindowButtons } from '../Nav';
import '../../styles/recap.css';
import { describeSlide, drawSlide, featured, FONT, HEIGHT, SETTLED, WIDTH, type Assets, type SlideData } from './slides';

const DWELL = 8;

function useAssets(artIds: (string | null)[]): { assets: Assets; version: number } {
  const images = useRef(new Map<string, HTMLImageElement | null>());
  const palettes = useRef(new Map<string, Palette | null>());
  const [version, setVersion] = useState(0);
  const key = [...new Set(artIds.filter(Boolean))].join();
  useEffect(() => {
    let live = true;
    const bump = () => { if (live) setVersion((v) => v + 1); };
    for (const id of key ? key.split(',') : []) {
      if (images.current.has(id)) continue;
      images.current.set(id, null);
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        images.current.set(id, image);
        bump();
      };
      image.src = artUrl(id, 700);
      void paletteOf(id).then((p) => {
        palettes.current.set(id, p);
        bump();
      });
    }
    void document.fonts.load(`700 64px ${FONT}`).then(bump, () => {});
    return () => { live = false; };
  }, [key]);
  const assets = useMemo<Assets>(() => ({
    image: (id) => (id ? images.current.get(id) ?? null : null),
    palette: (id) => (id ? palettes.current.get(id) ?? null : null),
  }), []);
  return { assets, version };
}

function useHistory(open: boolean) {
  const [data, setData] = useState<HistoryData | null>(null);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    window.nocturne.organize.getHistory().then(
      (found) => { if (live) { setData(found); setFailed(false); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [open, nonce]);
  return { data, failed, reload: () => setNonce((n) => n + 1) };
}

const monthName = (p: Period) => new Date(p.year, p.month ?? 0, 1).toLocaleDateString(undefined, { month: 'long' });

export const slideData = (recap: RecapData): SlideData => ({
  recap,
  title: recap.period.month === null ? String(recap.period.year) : monthName(recap.period),
  year: recap.period.month === null ? '' : String(recap.period.year),
});

function startingPeriod(plays: HistoryData['plays'], now: number): Period {
  const year = new Date(now).getFullYear();
  const seconds = (y: number) => plays.reduce((sum, p) => sum + (new Date(p.at).getFullYear() === y ? p.seconds : 0), 0);
  return { year: seconds(year) < 600 && seconds(year - 1) >= 600 ? year - 1 : year, month: null };
}

interface CardProps {
  kind: SlideKind;
  data: SlideData;
  assets: Assets;
  version: number;
  offset: number;
  drag: number;
  playing: boolean;
  onDone: () => void;
  onProgress: (value: number) => void;
}

function Card({ kind, data, assets, version, offset, drag, playing, onDone, onProgress }: CardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  const front = offset === 0;
  const callbacks = useRef({ onDone, onProgress });
  callbacks.current = { onDone, onProgress };

  useEffect(() => {
    if (!front) elapsed.current = 0;
  }, [front]);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || Math.abs(offset) > 1) return;
    if (!front) {
      drawSlide(context, kind, data, assets, SETTLED);
      return;
    }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let last = 0;
    let done = false;
    const tick = (ms: number) => {
      if (playing && last) elapsed.current += Math.min(0.1, (ms - last) / 1000);
      last = ms;
      drawSlide(context, kind, data, assets, still ? SETTLED : elapsed.current);
      callbacks.current.onProgress(Math.min(1, elapsed.current / DWELL));
      if (!done && elapsed.current >= DWELL) {
        done = true;
        callbacks.current.onDone();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [front, offset, kind, data, assets, version, playing]);

  return (
    <canvas
      ref={canvas}
      width={WIDTH}
      height={HEIGHT}
      className={`recap-card ${front ? 'is-front' : ''}`}
      style={{ '--o': offset, '--drag': `${drag}px`, visibility: Math.abs(offset) > 1 ? 'hidden' : 'visible' } as CSSProperties}
      role="img"
      aria-label={front ? describeSlide(kind, data) : undefined}
      aria-hidden={!front}
    />
  );
}

export function renderSlide(kind: SlideKind, data: SlideData, assets: Assets): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  drawSlide(canvas.getContext('2d')!, kind, data, assets, SETTLED);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No image'))), 'image/png'));
}

function Story() {
  const wanted = useRecap((s) => s.period);
  const tracks = useLibrary((s) => s.tracks);
  const all = useLibrary((s) => s.catalog.all);
  const albumByKey = useLibrary((s) => s.catalog.albumByKey);
  const artistByName = useLibrary((s) => s.catalog.artistByName);
  const { data: history, failed, reload } = useHistory(true);
  const [picked, setPicked] = useState<Period | null>(wanted);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  const [drag, setDrag] = useState(0);
  const [copied, setCopied] = useState(false);
  const [now] = useState(() => Date.now());
  const progress = useRef<HTMLElement | null>(null);
  const gesture = useRef<{ x: number; at: number; id: number; moved: boolean } | null>(null);
  const wheeled = useRef({ sum: 0, until: 0 });

  const period = picked ?? (history ? startingPeriod(history.plays, now) : { year: new Date(now).getFullYear(), month: null });
  const monthly = period.month !== null;
  const periods = useMemo(() => periodsWithData(history?.plays ?? [], monthly, now), [history, monthly, now]);

  const data = useMemo(() => {
    if (!history) return null;
    const recap = buildRecap(history.plays, (id) => tracks.get(id) ?? history.gone[id], period, now);
    const dress = (list: Ranked[], art: (key: string) => string | null | undefined) => list.map((r) => ({ ...r, artId: art(r.key) ?? r.artId }));
    recap.tracks = dress(recap.tracks, (id) => tracks.get(id)?.artId);
    recap.albums = dress(recap.albums, (key) => albumByKey.get(key)?.artId);
    recap.artists = dress(recap.artists, (name) => artistByName.get(name)?.artId);
    if (recap.discoveries) recap.discoveries = { ...recap.discoveries, top: dress(recap.discoveries.top, (id) => tracks.get(id)?.artId) };
    return slideData(recap);
  }, [history, tracks, albumByKey, artistByName, period.year, period.month, now]);

  const deck = useMemo<SlideKind[]>(() => (data ? deckFor(data.recap) : []), [data]);
  const kind = deck[Math.min(index, deck.length - 1)];

  const artIds = data
    ? [
      ...data.recap.albums.slice(0, 7), ...data.recap.artists.slice(0, 5), ...data.recap.tracks.slice(0, 5),
      ...(data.recap.discoveries?.top ?? []),
    ].map((r) => r.artId).concat(deck.map((k) => featured(k, data.recap)))
    : [];
  const { assets, version } = useAssets(artIds);

  const go = (to: number) => {
    setPaused(false);
    setIndex(Math.min(Math.max(0, to), Math.max(0, deck.length - 1)));
  };
  const show = (next: Period) => {
    setPicked(next);
    setIndex(0);
    setPaused(false);
  };
  const at = periods.findIndex((p) => samePeriod(p, period));
  const older = at > 0 ? periods[at - 1] : null;
  const newer = at >= 0 && at < periods.length - 1 ? periods[at + 1] : null;
  const switchTo = (month: boolean) => {
    if (month === monthly) return;
    const list = periodsWithData(history?.plays ?? [], month, now);
    const inside = list.filter((p) => p.year === period.year);
    show((inside.length ? inside : list)[(inside.length ? inside : list).length - 1]);
  };

  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    event.stopPropagation();
    if (event.key === 'Escape') closeRecap();
    else if (event.key === 'ArrowRight') go(index + 1);
    else if (event.key === 'ArrowLeft') go(index - 1);
    else if (event.key === ' ' && !(event.target as HTMLElement).closest('button')) setPaused((p) => !p);
    else return;
    event.preventDefault();
  };
  useEffect(() => {
    const down = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);

  const down = (event: PointerEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { x: event.clientX, at: performance.now(), id: event.pointerId, moved: false };
    setHolding(true);
  };
  const move = (event: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    const dx = event.clientX - g.x;
    if (Math.abs(dx) > 6) g.moved = true;
    if (g.moved) setDrag((index === 0 && dx > 0) || (index === deck.length - 1 && dx < 0) ? dx * 0.25 : dx);
  };
  const up = (event: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    gesture.current = null;
    setHolding(false);
    setDrag(0);
    const dx = event.clientX - g.x;
    const quick = performance.now() - g.at < 260;
    if (g.moved) {
      if (Math.abs(dx) > 90 || (quick && Math.abs(dx) > 30)) go(index + (dx < 0 ? 1 : -1));
      return;
    }
    if (!quick) return;
    const card = event.currentTarget.querySelector('.recap-card.is-front')!.getBoundingClientRect();
    go(index + (event.clientX < card.left + card.width / 3 ? -1 : 1));
  };
  const cancel = () => {
    gesture.current = null;
    setHolding(false);
    setDrag(0);
  };
  const wheel = (event: WheelEvent) => {
    const w = wheeled.current;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (performance.now() < w.until) {
      w.until = Math.max(w.until, performance.now() + 120);
      return;
    }
    w.sum += delta;
    if (Math.abs(w.sum) > 50) {
      go(index + (w.sum > 0 ? 1 : -1));
      w.sum = 0;
      w.until = performance.now() + 420;
    }
  };

  const fileName = () => `Nocturne ${data!.year ? `${data!.title} ${data!.year}` : data!.title} - ${kind}`;
  const copy = async () => {
    if (!data || !kind) return;
    setPaused(true);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await renderSlide(kind, data, assets) })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Couldn’t copy the image', { kind: 'error' });
    }
  };
  const save = async () => {
    if (!data || !kind) return;
    setPaused(true);
    try {
      const bytes = new Uint8Array(await (await renderSlide(kind, data, assets)).arrayBuffer());
      if (await window.nocturne.saveImage(fileName(), bytes)) toast('Image saved');
    } catch {
      toast('Couldn’t save the image', { kind: 'error' });
    }
  };

  const playable = (() => {
    if (!data) return null;
    const { recap } = data;
    const here = (list: Ranked[]) => list.map((r) => r.key).filter((id) => tracks.has(id));
    if (kind === 'songs' || kind === 'summary') return { ids: here(recap.tracks.slice(0, 50)), title: 'Play your top songs' };
    if (kind === 'new') return { ids: here(recap.discoveries?.top ?? []), title: 'Play what was new' };
    if (kind === 'artist') return { ids: (artistByName.get(recap.artists[0]?.key)?.tracks ?? []).map((t) => t.id), title: `Play ${recap.artists[0]?.name}` };
    if (kind === 'albums') return { ids: (albumByKey.get(recap.albums[0]?.key)?.tracks ?? []).map((t) => t.id), title: `Play ${recap.albums[0]?.name}` };
    return null;
  })();

  const backArt = data && kind ? featured(kind, data.recap) : null;
  const label = monthly ? `${monthName(period)} ${period.year}` : String(period.year);
  const last = index >= deck.length - 1;

  return (
    <div className="recap" role="dialog" aria-modal="true" aria-label="Year in Sound">
      {backArt && <div key={backArt} className="recap-glow" style={{ backgroundImage: `url(${artUrl(backArt, 96)})` }} />}
      <div className="recap-top">
        <button type="button" className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={closeRecap}><X size={22} /></button>
        <div />
        <WindowButtons />
      </div>

      <div className="recap-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onWheel={wheel}>
        {!data && (
          <div className="recap-wait">
            {failed ? (
              <button type="button" className="btn is-primary" onClick={reload}><RotateCcw size={16} /> Try again</button>
            ) : <LoaderCircle size={34} className="spin" />}
          </div>
        )}
        {data && (
          <div className={`recap-deck ${drag ? 'is-dragging' : ''}`}>
            {deck.length > 1 && (
              <div className="recap-bars" aria-hidden>
                {deck.map((k, i) => (
                  <i key={k} className={i < index ? 'is-done' : ''}>
                    <b key={i === index ? 'now' : 'rest'} ref={i === index ? (element) => { progress.current = element; } : undefined} />
                  </i>
                ))}
              </div>
            )}
            {deck.map((k, i) => (
              <Card
                key={`${period.year}-${period.month}-${k}`}
                kind={k}
                data={data}
                assets={assets}
                version={version}
                offset={i - index}
                drag={drag}
                playing={!paused && !holding}
                onDone={() => { if (i < deck.length - 1) setIndex(i + 1); }}
                onProgress={(value) => {
                  if (progress.current) progress.current.style.transform = `scaleX(${i === deck.length - 1 ? 1 : value})`;
                }}
              />
            ))}
            {deck.length > 1 && (
              <>
                <button type="button" className="recap-arrow is-back" disabled={index === 0} onClick={() => go(index - 1)} title="Back (←)" aria-label="Previous page"><ChevronLeft size={26} /></button>
                <button type="button" className="recap-arrow is-next" onClick={() => (last ? go(0) : go(index + 1))} title={last ? 'Start again' : 'Next (→)'} aria-label={last ? 'Start again' : 'Next page'}>
                  {last ? <RotateCcw size={22} /> : <ChevronRight size={26} />}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="recap-foot">
        <div className="recap-when">
          <div className="seg" role="radiogroup" aria-label="Month or year">
            <button type="button" role="radio" aria-checked={monthly} className={monthly ? 'is-on' : ''} onClick={() => switchTo(true)}>Month</button>
            <button type="button" role="radio" aria-checked={!monthly} className={monthly ? '' : 'is-on'} onClick={() => switchTo(false)}>Year</button>
          </div>
          <button type="button" className="icon-btn icon-btn-sm" disabled={!older} title="Earlier" aria-label="Earlier" onClick={() => older && show(older)}><ChevronLeft size={18} /></button>
          <strong>{label}</strong>
          <button type="button" className="icon-btn icon-btn-sm" disabled={!newer} title="Later" aria-label="Later" onClick={() => newer && show(newer)}><ChevronRight size={18} /></button>
        </div>
        <div className="recap-actions">
          {kind === 'quiet' ? (
            <button type="button" className="btn is-primary" disabled={!all.length} onClick={() => { playTracks(all.map((t) => t.id), 0, { shuffle: true }); closeRecap(); }}>
              <Shuffle size={16} /> Shuffle my music
            </button>
          ) : (
            <>
              {deck.length > 1 && !last && (
                <button type="button" className="icon-btn" title={paused ? 'Carry on (Space)' : 'Hold this page (Space)'} aria-label={paused ? 'Carry on' : 'Hold this page'} onClick={() => setPaused((p) => !p)}>
                  {paused ? <Play size={19} fill="currentColor" /> : <Pause size={19} fill="currentColor" />}
                </button>
              )}
              {playable && playable.ids.length > 0 && (
                <button type="button" className="btn is-glass" title={playable.title} onClick={() => playTracks(playable.ids, 0, { shuffle: false })}>
                  <Play size={15} fill="currentColor" /> Play
                </button>
              )}
              <button type="button" className="btn is-glass" disabled={!data} title="Copy this page as a picture" onClick={() => void copy()}>
                {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" className="btn is-primary" disabled={!data} title="Save this page as a picture" onClick={() => void save()}>
                <Download size={16} /> Save
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function RecapHost() {
  const open = useRecap((s) => s.open);
  return open ? <Story /> : null;
}
