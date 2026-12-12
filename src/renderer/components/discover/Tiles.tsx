import { memo, useState, type CSSProperties, type MouseEvent } from 'react';
import { Disc3, ExternalLink, Heart, LibraryBig, MoreHorizontal, Pause, Play } from 'lucide-react';
import type { DiscoverItem } from '../../../shared/discover';
import { remoteId } from '../../../shared/discover';
import { artUrl } from '../../lib/color';
import { formatTime, hueOf } from '../../lib/format';
import { openAbout, openInItems, itemMenu, openLink, playCollection, playItem, setSaved, useDiscover, useOnNow, useSaved } from '../../state/discover';
import { openMenu } from '../../state/ui';
import { Art, Equalizing, IconButton } from '../common';

const hue = (text: string) => ({ '--hue': hueOf(text) }) as CSSProperties;
const artOf = (item: DiscoverItem) => (item.art ? remoteId(item.key) : null);

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '♪').slice(0, 2);
  return letters.toUpperCase();
}

const contextMenu = (item: DiscoverItem, list: DiscoverItem[]) => (event: MouseEvent) => openMenu(event, itemMenu(item, list));

export function SaveButton({ item, size = 'sm' }: { item: DiscoverItem; size?: 'sm' | 'md' }) {
  const saved = useSaved(item.key);
  return (
    <IconButton
      label={saved ? 'Remove from Saved' : 'Save'}
      size={size}
      className={`disco-heart ${saved ? 'is-on' : ''}`}
      aria-pressed={saved}
      onClick={(e) => { e.stopPropagation(); void setSaved(item.key, !saved); }}
    >
      <Heart size={size === 'sm' ? 15 : 18} fill={saved ? 'currentColor' : 'none'} />
    </IconButton>
  );
}

export function OpenIn({ item }: { item: DiscoverItem }) {
  return (
    <IconButton label="Open in Spotify, Apple Music or YouTube" size="sm" aria-haspopup="menu" onClick={(e) => openMenu(e, openInItems(item))}>
      <ExternalLink size={14} />
    </IconButton>
  );
}

export const Dial = memo(function Dial({ item, list }: { item: DiscoverItem; list: DiscoverItem[] }) {
  const { on, playing } = useOnNow(item.key);
  const onAir = useDiscover((s) => (on ? s.titles[item.key] : undefined));
  const [logo, setLogo] = useState<'wait' | 'good' | 'none'>(item.art ? 'wait' : 'none');
  return (
    <div className={`dial ${on ? 'is-on' : ''} ${playing ? 'is-playing' : ''}`} style={hue(item.title)} onContextMenu={contextMenu(item, list)}>
      <button type="button" className="dial-face" data-nav onClick={() => playItem(item, list)} aria-label={`${playing ? 'Pause' : 'Play'} ${item.title}`}>
        <span className="dial-core">
          {logo !== 'good' && <b aria-hidden>{initials(item.title)}</b>}
          {logo !== 'none' && (
            <img
              src={artUrl(remoteId(item.key), 128)}
              alt=""
              loading="lazy"
              draggable={false}
              className={logo === 'good' ? 'is-loaded' : ''}
              onLoad={(e) => setLogo(e.currentTarget.naturalWidth >= 48 ? 'good' : 'none')}
              onError={() => setLogo('none')}
            />
          )}
        </span>
        <span className="dial-over" aria-hidden>
          {playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="nudge" />}
        </span>
        {on && <Equalizing playing={playing} />}
      </button>
      <strong title={item.title}>{item.title}</strong>
      <span className="dial-meta" title={onAir}>
        {onAir ?? [item.country, item.tags?.find((t) => !/^\d{4}$/.test(t))].filter(Boolean).join(' · ')}
      </span>
      <SaveButton item={item} />
    </div>
  );
});

export const Poster = memo(function Poster({ item, owned, feature = false }: { item: DiscoverItem; owned: boolean; feature?: boolean }) {
  const { on, playing } = useOnNow(item.key);
  return (
    <div className={`poster ${feature ? 'is-feature' : ''} ${on ? 'is-on' : ''}`} style={hue(item.title)} onContextMenu={contextMenu(item, [item])}>
      <div className="poster-face">
        <Art artId={artOf(item)} label={item.title} size={feature ? 600 : 300} kind="track" />
        <button
          type="button"
          className="poster-hit"
          data-nav
          onClick={() => playItem(item)}
          aria-label={`${owned ? 'Play from your library' : playing ? 'Pause' : 'Play a preview of'}: ${item.title} by ${item.subtitle}`}
        >
          <span className="orb disco-play">
            {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="nudge" />}
          </span>
        </button>
        {item.rank !== undefined && <span className="poster-rank" aria-hidden>{item.rank}</span>}
        {owned && <span className="poster-owned" role="img" aria-label="In your library" title="In your library: plays your file"><LibraryBig size={14} /></span>}
        {on && <Equalizing playing={playing} />}
      </div>
      <strong title={item.title}>{item.title}</strong>
      <span className="poster-artist" title={item.subtitle}>{item.subtitle}</span>
      <div className="poster-tools">
        {item.source === 'apple' && (
          <button type="button" className="store-link" onClick={() => openLink(item.key, 'apple')} aria-label={`${item.title} on Apple Music`}>
            Apple Music <ExternalLink size={10} />
          </button>
        )}
        <span className="drag-space" />
        <SaveButton item={item} />
        <OpenIn item={item} />
      </div>
    </div>
  );
});

export const Sleeve = memo(function Sleeve({ item, onOpen }: { item: DiscoverItem; onOpen: (key: string) => void }) {
  const { on, playing } = useOnNow(item.key);
  return (
    <div className={`sleeve ${on ? 'is-on' : ''} ${playing ? 'is-playing' : ''}`} style={hue(item.title)} onContextMenu={contextMenu(item, [item])}>
      <div className="sleeve-face">
        <i className="sleeve-disc" aria-hidden />
        <Art artId={artOf(item)} label={item.title} size={360} />
        <button type="button" className="sleeve-hit" data-nav onClick={() => onOpen(item.key)} aria-label={`Open ${item.title} by ${item.subtitle}`} />
        <button type="button" className="orb disco-play sleeve-play" aria-label={`Play ${item.title}`} onClick={() => void playCollection(item)}>
          <Play size={17} fill="currentColor" className="nudge" />
        </button>
        {on && <Equalizing playing={playing} />}
      </div>
      <strong title={item.title}>{item.title}</strong>
      <span title={item.subtitle}>{item.subtitle}{item.count ? ` · ${item.count}` : ''}</span>
    </div>
  );
});

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export const Ticket = memo(function Ticket({ item, onOpen }: { item: DiscoverItem; onOpen: (key: string) => void }) {
  const { on, playing } = useOnNow(item.key);
  const [year, month, day] = item.date?.split('-') ?? [];
  return (
    <div className={`ticket ${on ? 'is-on' : ''}`} style={hue(item.title)} onContextMenu={contextMenu(item, [item])}>
      <div className="ticket-paper" aria-hidden />
      <div className="ticket-stub" aria-hidden>
        {day ? (
          <>
            <span>{MONTHS[Number(month) - 1]}</span>
            <b>{Number(day)}</b>
            <small>{year}</small>
          </>
        ) : <Disc3 size={26} />}
      </div>
      <button type="button" className="ticket-body" data-nav onClick={() => onOpen(item.key)} aria-label={`Open ${item.title}, ${item.subtitle} ${item.date ?? ''}`}>
        <strong>{item.title}</strong>
        <span>{item.subtitle}</span>
      </button>
      <button type="button" className="orb disco-play ticket-play" aria-label={`Play ${item.title}`} onClick={() => void playCollection(item)}>
        {playing ? <Equalizing playing /> : <Play size={15} fill="currentColor" className="nudge" />}
      </button>
    </div>
  );
});

export const Row = memo(function Row({
  item, list, owned, parent, number, onForget,
}: {
  item: DiscoverItem;
  list: DiscoverItem[];
  owned: boolean;
  parent?: string;
  number?: number;
  onForget?: () => void;
}) {
  const { on, playing } = useOnNow(item.key);
  const station = item.play === 'live';
  return (
    <div className={`drow ${on ? 'is-on' : ''}`} style={hue(item.title)} onContextMenu={(e) => openMenu(e, itemMenu(item, list, onForget ? [{ label: 'Remove from history', run: onForget }] : []))}>
      <button type="button" className="drow-hit" data-nav onClick={() => playItem(item, list, parent)} aria-label={`Play ${item.title}, ${item.subtitle}`}>
        {number !== undefined && <span className="drow-number">{on ? <Equalizing playing={playing} /> : number}</span>}
        <span className="drow-art">
          <Art artId={artOf(item)} label={item.title} size={96} kind="track" />
          {on && number === undefined && <Equalizing playing={playing} />}
        </span>
        <span className="drow-names">
          <strong>{item.title}</strong>
          <span>{item.subtitle}</span>
        </span>
      </button>
      {owned && <span className="drow-tag is-owned" title="In your library: plays your file"><LibraryBig size={13} /></span>}
      {!owned && item.play === 'preview' && <span className="drow-tag">Preview</span>}
      {station && <span className="drow-tag is-live">Live</span>}
      {item.play === 'full' && item.duration ? <span className="drow-time">{formatTime(item.duration)}</span> : null}
      {item.source === 'apple' && (
        <button type="button" className="store-link" onClick={() => openLink(item.key, 'apple')} aria-label={`${item.title} on Apple Music`}>
          Apple Music <ExternalLink size={10} />
        </button>
      )}
      <SaveButton item={item} />
      <IconButton label="More" size="sm" aria-haspopup="menu" onClick={(e) => openMenu(e, itemMenu(item, list, onForget ? [{ label: 'Remove from history', run: onForget }] : []))}>
        <MoreHorizontal size={16} />
      </IconButton>
    </div>
  );
});

export function Credit({ source }: { source: 'radio' | 'apple' | 'audius' | 'archive' }) {
  const text = {
    radio: 'Stations from radio-browser.info',
    apple: 'Charts and previews provided courtesy of iTunes',
    audius: 'Full songs from independent artists on Audius',
    archive: 'Fan recordings from the Live Music Archive, Internet Archive',
  }[source];
  return (
    <button type="button" className="disco-credit" onClick={() => openAbout(source)}>
      {text} <ExternalLink size={11} />
    </button>
  );
}
