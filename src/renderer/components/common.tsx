import { memo, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { Disc3, Heart, Music, Star, User } from 'lucide-react';
import { artUrl } from '../lib/color';
import { hueOf } from '../lib/format';
import { setFavorite, useLibrary, patchStats } from '../state/library';
import { isRemoteId } from '../lib/remote';

interface ArtProps {
  artId: string | null | undefined;
  label?: string;
  size?: number;
  kind?: 'track' | 'album' | 'artist';
  className?: string;
}

export const Art = memo(function Art({ artId, label = '', size = 320, kind = 'album', className = '' }: ArtProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const round = kind === 'artist' ? ' art-round' : '';
  const Icon = kind === 'artist' ? User : kind === 'track' ? Music : Disc3;
  const show = artId && failed !== artId;
  return (
    <div
      className={`art${round} ${className}`}
      style={{ '--hue': hueOf(label) } as CSSProperties}
      aria-hidden
    >
      {(!show || loaded !== artId) && <Icon className="art-icon" strokeWidth={1.4} />}
      {show && (
        <img
          src={artUrl(artId, size)}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          crossOrigin="anonymous"
          className={loaded === artId ? 'is-loaded' : ''}
          onLoad={() => setLoaded(artId)}
          onError={() => setFailed(artId)}
        />
      )}
    </div>
  );
});

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  active?: boolean;
  size?: 'sm' | 'md' | 'lg';
};

export function IconButton({ label, active, size = 'md', className = '', children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`icon-btn icon-btn-${size}${active ? ' is-active' : ''} ${className}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Heartbeat({ ids, className = '' }: { ids: string[]; className?: string }) {
  const liked = useLibrary((s) => ids.length > 0 && ids.every((id) => s.stats[id]?.favorite));
  return (
    <button
      type="button"
      className={`heart ${liked ? 'is-on' : ''} ${className}`}
      title={ids.some(isRemoteId) ? (liked ? 'Remove from Saved (L)' : 'Save in Discover (L)') : liked ? 'Remove from Liked (L)' : 'Add to Liked (L)'}
      aria-label={ids.some(isRemoteId) ? (liked ? 'Remove from Saved' : 'Save in Discover') : liked ? 'Remove from Liked' : 'Add to Liked'}
      aria-pressed={liked}
      onClick={(e) => { e.stopPropagation(); setFavorite(ids, !liked); }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
    </button>
  );
}

export function Stars({ trackId }: { trackId: string }) {
  const rating = useLibrary((s) => s.stats[trackId]?.rating ?? 0);
  return (
    <div className="stars" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={rating === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className={n <= rating ? 'is-on' : ''}
          onClick={() => patchStats(trackId, { rating: rating === n ? 0 : n })}
        >
          <Star size={15} fill={n <= rating ? 'currentColor' : 'none'} />
        </button>
      ))}
    </div>
  );
}

export function Equalizing({ playing }: { playing: boolean }) {
  return (
    <span className={`eq-bars ${playing ? '' : 'is-paused'}`} aria-label={playing ? 'Playing' : 'Paused'}>
      <i /><i /><i /><i />
    </span>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

interface HeaderProps {
  eyebrow?: string;
  title: string;
  meta?: ReactNode;
  art?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ eyebrow, title, meta, art, actions }: HeaderProps) {
  return (
    <header className={`page-header ${art ? 'has-art' : ''}`}>
      {art && <div className="page-header-art">{art}</div>}
      <div className="page-header-text">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className={title.length > 28 ? 'is-long' : ''} title={title}>{title}</h1>
        {meta && <div className="meta">{meta}</div>}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </header>
  );
}

export function Slider({
  value, min = 0, max = 1, step = 0.01, onChange, label, className = '', onDoubleClick,
}: {
  value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void;
  label: string; className?: string; onDoubleClick?: () => void;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      className={`slider ${className}`}
      aria-label={label}
      title={label}
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ '--fill': `${fill}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
      onDoubleClick={onDoubleClick}
    />
  );
}
