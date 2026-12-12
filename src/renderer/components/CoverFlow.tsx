import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Album } from '../lib/catalog';
import { useLibrary } from '../state/library';
import { albumMenu } from '../state/menus';
import { toggle, usePlayer } from '../state/player';
import { go, openMenu } from '../state/ui';
import { playAlbum } from './Cards';
import { Art, Slider } from './common';

const REACH = 6;
let remembered = '';

export function CoverFlow({ albums, children }: { albums: Album[]; children?: ReactNode }) {
  const playingAlbum = usePlayer((s) => s.queue[s.index]?.id);
  const playingKey = useLibrary((s) => (playingAlbum ? s.tracks.get(playingAlbum)?.albumKey : undefined));
  const playing = usePlayer((s) => s.playing);
  const [key, setKey] = useState(() => remembered || playingKey || albums[Math.floor(albums.length / 2)]?.key);
  const index = Math.max(0, albums.findIndex((a) => a.key === key));
  const album = albums[index];
  const stage = useRef<HTMLDivElement>(null);
  const wheel = useRef(0);
  const drag = useRef<{ x: number; from: number; moved: boolean } | null>(null);
  const latest = useRef({ index, albums });
  latest.current = { index, albums };

  const goTo = (i: number) => {
    const { albums: list } = latest.current;
    const next = list[Math.min(list.length - 1, Math.max(0, i))];
    if (!next) return;
    remembered = next.key;
    latest.current.index = list.indexOf(next);
    setKey(next.key);
  };

  const seen = useRef(playingKey);
  useEffect(() => {
    if (playingKey && playingKey !== seen.current) {
      const i = latest.current.albums.findIndex((a) => a.key === playingKey);
      if (i >= 0) goTo(i);
    }
    seen.current = playingKey;
  }, [playingKey]);

  useEffect(() => {
    const element = stage.current!;
    element.focus({ preventScroll: true });
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      wheel.current += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const steps = Math.trunc(wheel.current / 60);
      if (!steps) return;
      wheel.current -= steps * 60;
      goTo(latest.current.index + steps);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey) return;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step) goTo(latest.current.index + step);
    else if (e.key === 'Home') goTo(0);
    else if (e.key === 'End') goTo(albums.length - 1);
    else if (e.key === 'Enter' && album) playAlbum(album);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const down = (e: PointerEvent) => {
    if (e.button === 0) drag.current = { x: e.clientX, from: index, moved: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !(e.buttons & 1)) return;
    const distance = e.clientX - d.x;
    if (Math.abs(distance) > 8 && !d.moved) {
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (d.moved) goTo(d.from - Math.round(distance / 90));
  };

  if (!album) return null;
  const current = album.key === playingKey;

  return (
    <div className="flow">
      <div
        ref={stage}
        className="flow-stage"
        tabIndex={0}
        role="listbox"
        aria-label="Records"
        onKeyDown={keys}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => setTimeout(() => { drag.current = null; })}
      >
        {albums.slice(Math.max(0, index - REACH), index + REACH + 1).map((item) => {
          const offset = albums.indexOf(item) - index;
          const side = Math.sign(offset);
          const distance = Math.abs(offset);
          return (
            <div
              key={item.key}
              className={`flow-item ${offset === 0 ? 'is-front' : ''}`}
              role="option"
              aria-selected={offset === 0}
              aria-label={`${item.title} by ${item.artist}`}
              style={{
                transform: offset === 0
                  ? 'translateX(0) translateZ(90px)'
                  : `translateX(calc(var(--cover) * ${side * (0.62 + (distance - 1) * 0.25)})) translateZ(${-distance * 22}px) rotateY(${-side * 52}deg)`,
                zIndex: 50 - distance,
                opacity: distance === REACH ? 0 : 1,
                '--dim': Math.max(0.3, 1 - distance * 0.13),
              } as CSSProperties}
              onClick={() => {
                if (drag.current?.moved) return;
                if (offset) goTo(index + offset);
                else go({ name: 'album', key: item.key });
              }}
              onContextMenu={(e) => openMenu(e, albumMenu(item))}
            >
              <Art artId={item.artId} label={item.title} size={640} />
              {offset === 0 && (
                <button
                  type="button"
                  className={`orb flow-play ${current && playing ? 'is-on' : ''}`}
                  aria-label={current && playing ? 'Pause' : `Play ${item.title}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); if (current) toggle(); else playAlbum(item); }}
                >
                  {current && playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="nudge" />}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="flow-caption" key={album.key}>
        <h1 title={album.title}>{album.title}</h1>
        <p>{album.artist}</p>
      </div>
      {albums.length > 6 && (
        <Slider className="flow-rail" label="Move through your records" min={0} max={albums.length - 1} step={1} value={index} onChange={goTo} />
      )}
      {children}
    </div>
  );
}
