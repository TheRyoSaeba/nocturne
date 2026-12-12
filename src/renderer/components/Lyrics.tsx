import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CloudOff, Keyboard, MicVocal, Music, PencilLine, RotateCw, Search, Settings2 } from 'lucide-react';
import { lineAt, sungLines, type SongLyrics } from '../../shared/online';
import { seek, useCurrentTrack, usePlayer } from '../state/player';
import { isRemoteId } from '../lib/remote';
import {
  loadLyrics, openOnlineSettings, openTool, updateOnline, useOnline, useOnlineSettings, useSongLyrics,
} from '../state/online';
import { Empty, Switch } from './common';
import { playbackTime, SweepWords } from './Karaoke';
import { LyricsEditor, LyricsSearch, LyricsToolbar, TapSync } from './LyricsTools';
import '../styles/online.css';

function Lines({ lyrics }: { lyrics: SongLyrics }) {
  const playing = usePlayer((s) => s.playing);
  const position = usePlayer((s) => s.position);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const userScrolled = useRef(0);
  const synced = lyrics.synced;
  const { offset } = lyrics;
  const sung = useMemo(() => new Map(synced ? sungLines(synced).map((l) => [l.index, l]) : []), [synced]);

  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
    userScrolled.current = 0;
    setActive(-1);
  }, [lyrics.trackId, synced]);

  useEffect(() => {
    if (!synced) return;
    const update = () => setActive(lineAt(synced, playbackTime() - offset + 0.15));
    update();
    if (!playing) return;
    const timer = setInterval(update, 100);
    return () => clearInterval(timer);
  }, [synced, offset, playing, position]);

  useEffect(() => {
    if (active < 0 || Date.now() - userScrolled.current < 4000) return;
    const container = box.current;
    const line = container?.querySelector<HTMLElement>(`[data-line="${active}"]`);
    if (!container || !line) return;
    container.scrollTo({ top: line.offsetTop - container.clientHeight * 0.4, behavior: 'smooth' });
  }, [active]);

  return (
    <div
      ref={box}
      className="lyrics"
      onWheel={() => { userScrolled.current = Date.now(); }}
      onPointerDown={() => { userScrolled.current = Date.now(); }}
    >
      {synced
        ? synced.map((line, i) => {
          const words = i === active ? sung.get(i) : undefined;
          return (
            <button
              type="button"
              key={`${line.time}-${i}`}
              data-line={i}
              className={`lyric ${i === active ? 'is-active' : i < active ? 'is-past' : ''}`}
              onClick={() => { userScrolled.current = 0; seek(Math.max(0, line.time + offset)); }}
            >
              {words?.exact ? <SweepWords line={words} offset={offset} /> : line.text || '♪'}
            </button>
          );
        })
        : <pre className="lyric-plain">{lyrics.plain}</pre>}
    </div>
  );
}

function AutoSwitch() {
  const { autoLyrics } = useOnlineSettings();
  return (
    <div className="lyx-autorow" title="Look up lyrics online when a song has none of its own">
      <Switch label="Find lyrics automatically" checked={autoLyrics} onChange={(v) => updateOnline({ autoLyrics: v })} />
      <span>Find automatically</span>
    </div>
  );
}

interface Action {
  label: string;
  icon: ReactNode;
  run: () => void;
}

function Nothing({ lyrics }: { lyrics: SongLyrics }) {
  const { lyricsProviders } = useOnlineSettings();
  const again = () => void loadLyrics(lyrics.trackId, { fetch: true });
  const search: Action = { label: 'Search', icon: <Search size={16} />, run: () => openTool('search') };
  const write: Action = { label: 'Write', icon: <PencilLine size={16} />, run: () => openTool('edit') };

  let icon = <MicVocal size={44} strokeWidth={1.2} />;
  let title = 'No lyrics found';
  let hint = 'Search by another name, or type them in';
  let actions = [search, write, { label: 'Try again', icon: <RotateCw size={16} />, run: again }];
  let auto = true;

  if (lyrics.instrumental) {
    icon = <Music size={44} strokeWidth={1.2} />;
    title = 'Instrumental';
    hint = 'Nothing to sing here';
    actions = [{ ...search, label: 'Search anyway' }];
    auto = false;
  } else if (!lyricsProviders.some((p) => p.enabled)) {
    title = 'All lyrics sources are off';
    hint = 'Switch one on to look songs up';
    actions = [{ label: 'Open settings', icon: <Settings2 size={16} />, run: openOnlineSettings }, write];
    auto = false;
  } else if (lyrics.state === 'unreachable') {
    icon = <CloudOff size={44} strokeWidth={1.2} />;
    title = 'Can’t reach the lyrics services';
    hint = 'Check your connection. It tries again when you’re back online.';
    actions = [{ label: 'Try again', icon: <RotateCw size={16} />, run: again }, write];
  } else if (lyrics.state === 'off') {
    title = 'Automatic lookup is off';
    hint = 'Only .lrc files and tags are shown';
    actions = [{ label: 'Find lyrics', icon: <Search size={16} />, run: again }, write];
  }

  return (
    <div className="lyx-center">
      <Empty icon={icon} title={title}>
        <p className="quiet lyx-hint">{hint}</p>
        <div className="lyx-actions">
          {actions.map((action, i) => (
            <button key={action.label} type="button" className={`btn ${i ? 'is-glass' : 'is-primary'}`} onClick={action.run}>
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
        {auto && <AutoSwitch />}
      </Empty>
    </div>
  );
}

function Untimed() {
  return (
    <div className="lyx-untimed">
      <span>Not timed</span>
      <button type="button" className="btn is-glass lyx-small" title="Tap each line as it is sung" onClick={() => openTool('sync')}>
        <Keyboard size={14} /> Sync
      </button>
      <button type="button" className="btn is-glass lyx-small" title="Look for a timed version online" onClick={() => openTool('search')}>
        <Search size={14} /> Find timed
      </button>
    </div>
  );
}

export function LyricsView() {
  const track = useCurrentTrack();
  const { lyrics } = useSongLyrics(track?.id);
  const tool = useOnline((s) => s.tool);
  useEffect(() => () => openTool(null), []);

  if (track && isRemoteId(track.id)) return <Empty icon={<MicVocal size={44} strokeWidth={1.2} />} title="No lyrics for online music" />;

  if (!track) {
    return (
      <Empty icon={<MicVocal size={44} strokeWidth={1.2} />} title="Nothing playing">
        <p className="quiet">Play a song and its lyrics show up here</p>
      </Empty>
    );
  }

  const text = Boolean(lyrics?.synced || lyrics?.plain);
  const covering = Boolean(lyrics) && (tool === 'search' || tool === 'edit' || (tool === 'sync' && text));

  let body: ReactNode;
  if (!lyrics) {
    body = (
      <div className="lyx-skeleton" role="status">
        {[72, 54, 86, 40, 66].map((width, i) => <i key={i} style={{ width: `${width}%`, animationDelay: `${i * 0.12}s` }} />)}
        <p className="quiet">Looking for lyrics…</p>
      </div>
    );
  } else if (tool === 'search') body = <LyricsSearch key={track.id} track={track} />;
  else if (tool === 'edit') body = <LyricsEditor key={track.id} lyrics={lyrics} />;
  else if (tool === 'sync' && text) body = <TapSync key={track.id} lyrics={lyrics} />;
  else if (text) body = <Lines lyrics={lyrics} />;
  else body = <Nothing lyrics={lyrics} />;

  return (
    <div className="lyx">
      {!covering && lyrics?.plain && !lyrics.synced && <Untimed />}
      <div className="lyx-body">{body}</div>
      {lyrics && text && !covering && <LyricsToolbar lyrics={lyrics} />}
    </div>
  );
}
