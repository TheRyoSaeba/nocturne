import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  ArrowLeft, Check, ChevronDown, Keyboard, LoaderCircle, Minus, Pause, PencilLine, Play, Plus,
  Projector, RotateCcw, RotateCw, Save, Search, SkipBack, Sparkles, Timer, Undo2,
} from 'lucide-react';
import {
  LYRICS_PROVIDERS, lrcTime, serializeLrc,
  type LyricLine, type LyricsCandidate, type LyricsDoc, type LyricsSearch as SearchResult, type SongLyrics,
} from '../../shared/online';
import type { Track } from '../../shared/types';
import { formatTime } from '../lib/format';
import { seek, toggle, usePlayer } from '../state/player';
import {
  changedLyrics, openOnlineSettings, openTool, resetLyrics, saveLrc, setDraft, setOffset, startKaraoke,
  undoable, updateOnline, useOnline, useOnlineSettings,
} from '../state/online';
import { toast } from '../state/ui';
import { IconButton, Switch } from './common';
import { playbackTime, useEscape } from './Karaoke';
import '../styles/online.css';

export function sourceName(lyrics: SongLyrics): string {
  switch (lyrics.source) {
    case 'file': return 'Your .lrc';
    case 'embedded': return 'In the file';
    case 'edited': return 'Your edit';
    case null: return '';
    default: return LYRICS_PROVIDERS[lyrics.source].label;
  }
}

export const asText = (doc: LyricsDoc, offset: number) => (doc.synced ? serializeLrc(doc.synced, offset) : doc.plain ?? '');

const plainLines = (lyrics: SongLyrics) => (lyrics.synced ? lyrics.synced.map((l) => l.text) : (lyrics.plain ?? '').split('\n'))
  .map((l) => l.trim())
  .filter(Boolean);

function Tool({ icon, label, title, active, onClick }: {
  icon: ReactNode; label: string; title: string; active?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className={`lyx-tool ${active ? 'is-active' : ''}`} title={title} aria-pressed={active} onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function OffsetControl({ offset, close }: { offset: number; close: () => void }) {
  useEscape(close);
  const nudge = (step: number) => (
    <button key={step} type="button" title={`Show the words ${Math.abs(step)}s ${step < 0 ? 'earlier' : 'later'}`} onClick={() => setOffset(offset + step)}>
      {step < 0 ? <Minus size={11} /> : <Plus size={11} />}{Math.abs(step)}
    </button>
  );
  return (
    <div className="lyx-offset" role="group" aria-label="Timing of the words">
      <em>Earlier</em>
      {[-0.5, -0.1].map(nudge)}
      <button type="button" className="lyx-offset-value" title="Back to no shift" onClick={() => setOffset(0)}>
        {offset > 0 ? '+' : ''}{offset.toFixed(1)}s
      </button>
      {[0.1, 0.5].map(nudge)}
      <em>Later</em>
    </div>
  );
}

export function LyricsToolbar({ lyrics }: { lyrics: SongLyrics }) {
  const [timing, setTiming] = useState(false);
  const { autoLyrics } = useOnlineSettings();
  const hasDraft = useOnline((s) => s.drafts[lyrics.trackId]);
  const found = lyrics.state === 'found';
  const words = Boolean(lyrics.synced?.some((l) => l.words));
  const text = Boolean(lyrics.plain || lyrics.synced);
  const unsaved = lyrics.synced && (lyrics.source !== 'file' || lyrics.offset !== 0);

  return (
    <div className="lyx-bar-wrap">
      {timing && lyrics.synced && <OffsetControl offset={lyrics.offset} close={() => setTiming(false)} />}
      <div className="lyx-bar glass">
        <div className="lyx-meta">
          {found && lyrics.source
            ? (
              <span className="lyx-source" title={words ? 'Timed word by word' : lyrics.synced ? 'Timed line by line' : lyrics.plain ? 'Not timed' : undefined}>
                {words && <Sparkles size={12} />}
                {lyrics.source === 'file' || lyrics.source === 'embedded' || lyrics.source === 'edited' ? sourceName(lyrics) : `From ${sourceName(lyrics)}`}
              </span>
            )
            : <span />}
          <span className="lyx-auto" title="Look up lyrics online when a song has none of its own">
            Find automatically
            <Switch
              label="Find lyrics automatically"
              checked={autoLyrics}
              onChange={(on) => {
                updateOnline({ autoLyrics: on });
                undoable(on ? 'Lyrics will be looked up automatically' : 'Automatic lookup is off', () => updateOnline({ autoLyrics: !on }));
              }}
            />
          </span>
        </div>
        <div className="lyx-tools" role="toolbar" aria-label="Lyrics">
          <Tool icon={<Projector size={17} />} label="Karaoke" title="Sing along (K)" onClick={startKaraoke} />
          <Tool icon={<Search size={17} />} label="Versions" title="Choose another version online" onClick={() => openTool('search')} />
          {lyrics.synced && (
            <Tool icon={<Timer size={17} />} label="Timing" title="Words earlier or later ( [ and ] )" active={timing} onClick={() => setTiming(!timing)} />
          )}
          <Tool
            icon={<PencilLine size={17} />}
            label={text ? 'Edit' : 'Write'}
            title={hasDraft?.text !== undefined ? 'You have unsaved changes' : text ? 'Edit the words' : 'Type the words in'}
            onClick={() => openTool('edit')}
          />
          {text && (
            <Tool icon={<Keyboard size={17} />} label="Sync" title={hasDraft?.sync ? 'Carry on tapping lines into time' : 'Tap each line into time'} onClick={() => openTool('sync')} />
          )}
          {unsaved && (
            <Tool icon={<Save size={17} />} label="Save" title="Save as a .lrc file beside the song" onClick={() => void saveLrc(lyrics.trackId)} />
          )}
          {(lyrics.pinned || lyrics.offset !== 0) && (
            <Tool icon={<RotateCcw size={17} />} label="Reset" title="Drop my changes and pick automatically" onClick={() => void resetLyrics(lyrics.trackId)} />
          )}
        </div>
      </div>
    </div>
  );
}

function PanelHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="lyx-head">
      <IconButton label="Back to the lyrics (Esc)" size="sm" onClick={() => openTool(null)}><ArrowLeft size={17} /></IconButton>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function Preview({ candidate, trackId }: { candidate: LyricsCandidate; trackId: string }) {
  const [doc, setDoc] = useState<LyricsDoc | null | 'loading'>('loading');
  const [using, setUsing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void window.nocturne.online.previewLyrics(candidate.id).catch(() => null).then((result) => !cancelled && setDoc(result));
    return () => { cancelled = true; };
  }, [candidate.id]);

  if (doc === 'loading') return <div className="lyx-preview is-loading" role="status"><LoaderCircle size={18} className="spin" /></div>;
  if (!doc) return <div className="lyx-preview quiet">Couldn’t open this one. Try another.</div>;
  const use = async () => {
    setUsing(true);
    changedLyrics(await window.nocturne.online.chooseLyrics(trackId, candidate.id), 'Lyrics changed');
    openTool(null);
  };
  return (
    <div className="lyx-preview">
      <pre>
        {doc.instrumental ? '♪ Instrumental'
          : doc.synced ? doc.synced.filter((l) => l.text).slice(0, 40).map((l) => `${formatTime(l.time)}  ${l.text}`).join('\n')
            : doc.plain}
      </pre>
      <div className="lyx-preview-foot">
        <span className="lyx-tag">{doc.synced?.some((l) => l.words) ? 'Word by word' : doc.synced ? 'Timed' : 'Not timed'}</span>
        <button type="button" className="btn is-primary lyx-small" disabled={using} onClick={() => void use()}>
          {using ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />} Use this
        </button>
      </div>
    </div>
  );
}

export function LyricsSearch({ track }: { track: Track }) {
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist === 'Unknown Artist' ? '' : track.artist);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const ticket = useRef(0);
  const sources = useOnlineSettings().lyricsProviders.filter((p) => p.enabled).length;

  useEscape(() => openTool(null));

  const run = async (query: { title: string; artist: string }) => {
    const mine = ++ticket.current;
    setBusy(true);
    setOpen(null);
    const found = await window.nocturne.online.searchLyrics(track.id, query).catch(() => null);
    if (mine !== ticket.current) return;
    setResult(found);
    setBusy(false);
  };
  useEffect(() => { void run({ title, artist }); }, [track.id]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run({ title, artist });
  };

  const nothing = !busy && !result?.candidates.length;
  const offline = nothing && Boolean(sources) && (!result || result.failed.length === sources);

  return (
    <div className="lyx-panel glass">
      <PanelHead title="Versions" />
      <form className="lyx-search" onSubmit={submit}>
        <input type="text" aria-label="Title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input type="text" aria-label="Artist" placeholder="Artist" value={artist} onChange={(e) => setArtist(e.target.value)} />
        <button type="submit" className="orb is-glass" title="Search" aria-label="Search">
          {busy ? <LoaderCircle size={17} className="spin" /> : <Search size={17} />}
        </button>
      </form>
      <ul className="lyx-results">
        {result?.candidates.map((c) => (
          <li key={c.id} className={open === c.id ? 'is-open' : ''}>
            <button type="button" className="lyx-result" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
              <span className="lyx-match" style={{ '--match': c.score } as CSSProperties} title={`${Math.round(c.score * 100)}% match`} />
              <span className="lyx-result-text">
                <strong>{c.title}</strong>
                <em>{[c.artist, c.album].filter(Boolean).join(' · ')}</em>
              </span>
              <span className="lyx-result-meta">
                <span className="lyx-tags">
                  {c.words ? <span className="lyx-tag is-good">Words</span> : c.synced ? <span className="lyx-tag is-good">Timed</span> : c.synced === false ? <span className="lyx-tag">Not timed</span> : null}
                </span>
                <span>{LYRICS_PROVIDERS[c.provider].label}{c.duration ? ` · ${formatTime(c.duration)}` : ''}</span>
              </span>
              <ChevronDown size={15} className="lyx-chevron" />
            </button>
            {open === c.id && <Preview candidate={c} trackId={track.id} />}
          </li>
        ))}
      </ul>
      {busy && !result && <p className="quiet lyx-note" role="status">Searching…</p>}
      {nothing && (
        <div className="lyx-note">
          <p className="quiet">
            {!sources ? 'All lyrics sources are switched off.'
              : offline ? 'Couldn’t reach any service. Check your connection.'
                : 'Nothing found. Try fewer words, or check the spelling.'}
          </p>
          {!sources && <button type="button" className="btn is-glass lyx-small" onClick={openOnlineSettings}>Open settings</button>}
          {offline && <button type="button" className="btn is-glass lyx-small" onClick={() => void run({ title, artist })}><RotateCw size={14} /> Try again</button>}
        </div>
      )}
      {!busy && !offline && result && result.failed.length > 0 && (
        <p className="quiet lyx-note">Couldn’t reach {result.failed.map((id) => LYRICS_PROVIDERS[id].label).join(', ')}</p>
      )}
    </div>
  );
}

export function LyricsEditor({ lyrics }: { lyrics: SongLyrics }) {
  const { trackId } = lyrics;
  const [original] = useState(() => asText(lyrics, lyrics.offset));
  const [text, setText] = useState(() => useOnline.getState().drafts[trackId]?.text ?? original);
  const [busy, setBusy] = useState(false);
  const changed = text !== original;

  useEscape(() => openTool(null));

  const write = (value: string) => {
    setText(value);
    setDraft(trackId, { text: value === original ? undefined : value });
  };
  const commit = async () => {
    setBusy(true);
    const result = await window.nocturne.online.editLyrics(trackId, text);
    setDraft(trackId, { text: undefined });
    changedLyrics(result, text.trim() ? 'Lyrics saved' : 'Back to automatic');
    openTool(null);
  };

  return (
    <div className="lyx-panel glass">
      <PanelHead title="Edit">
        {changed && <button type="button" className="btn lyx-small" title="Throw away what you typed" onClick={() => write(original)}>Discard</button>}
        <button type="button" className="btn is-primary lyx-small" disabled={busy || !changed} title="Save (Ctrl+Enter)" onClick={() => void commit()}>
          <Check size={15} /> Save
        </button>
      </PanelHead>
      <textarea
        className="lyx-editor"
        aria-label="Lyrics text"
        spellCheck={false}
        autoFocus
        value={text}
        placeholder={'Type or paste the words, one line per row'}
        title="Times are optional: [minutes:seconds] before a line, for example [00:12.50]"
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
            e.preventDefault();
            e.stopPropagation();
            if (changed) void commit();
          }
        }}
      />
    </div>
  );
}

export function TapSync({ lyrics }: { lyrics: SongLyrics }) {
  const { trackId } = lyrics;
  const [lines] = useState(() => plainLines(lyrics));
  const [stamps, setStamps] = useState<number[]>(() => {
    const draft = useOnline.getState().drafts[trackId]?.sync;
    return draft && draft.lines.join('\n') === lines.join('\n') ? draft.stamps : [];
  });
  const playing = usePlayer((s) => s.playing);
  const list = useRef<HTMLOListElement>(null);
  const tap = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const saved = useRef(false);
  const done = stamps.length >= lines.length;

  const keep = (next: number[]) => {
    setStamps(next);
    setDraft(trackId, { sync: next.length ? { lines, stamps: next } : undefined });
  };
  const stamp = () => {
    if (!done) keep([...stamps, playbackTime()]);
  };
  const undo = () => {
    const last = stamps[stamps.length - 1];
    if (last === undefined) return;
    keep(stamps.slice(0, -1));
    seek(Math.max(0, last - 3));
  };
  const restart = () => {
    const previous = stamps;
    keep([]);
    seek(0);
    if (previous.length) undoable('Started over', () => keep(previous));
  };
  const commit = async () => {
    const timed: LyricLine[] = lines.map((text, i) => ({ time: stamps[i], end: null, text, words: null }));
    const result = await window.nocturne.online.editLyrics(trackId, serializeLrc(timed));
    saved.current = true;
    setDraft(trackId, { sync: undefined });
    changedLyrics(result, 'Lyrics synced');
    openTool(null);
  };

  useEscape(() => openTool(null));

  useEffect(() => () => {
    if (!saved.current && useOnline.getState().drafts[trackId]?.sync) toast('Your timing is kept. Press Sync on that song to carry on.');
  }, [trackId]);

  useEffect(() => {
    if (done && lines.length) saveButton.current?.focus();
  }, [done, lines.length]);

  const keys = useRef({ stamp, undo });
  keys.current = { stamp, undo };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key !== ' ' && event.key !== 'Enter' && event.key !== 'Backspace') return;
      const focused = document.activeElement;
      if (focused && focused !== tap.current && focused.matches('button:focus-visible') && event.key !== 'Backspace') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.key === 'Backspace') keys.current.undo();
      else if (usePlayer.getState().playing) keys.current.stamp();
      else toggle();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(`[data-row="${Math.min(stamps.length, lines.length - 1)}"]`);
    if (row && list.current) list.current.scrollTo({ top: row.offsetTop - list.current.clientHeight * 0.4, behavior: 'smooth' });
  }, [stamps.length, lines.length]);

  return (
    <div className="lyx-panel glass">
      <PanelHead title="Sync">
        <span className="quiet">{stamps.length}/{lines.length}</span>
        <button ref={saveButton} type="button" className="btn is-primary lyx-small" disabled={!done || !lines.length} title={done ? 'Save the timing' : 'Time every line first'} onClick={() => void commit()}>
          <Check size={15} /> Save
        </button>
      </PanelHead>
      <ol ref={list} className="lyx-sync">
        {lines.map((text, i) => (
          <li key={i} data-row={i} className={i === stamps.length ? 'is-next' : i < stamps.length ? 'is-done' : ''}>
            <time>{i < stamps.length ? lrcTime(stamps[i]) : ''}</time>
            <span>{text}</span>
          </li>
        ))}
      </ol>
      <div className="lyx-sync-foot">
        <IconButton label="Start over" disabled={!stamps.length} onClick={restart}><SkipBack size={18} /></IconButton>
        <IconButton label="Undo the last line (Backspace)" disabled={!stamps.length} onClick={undo}><Undo2 size={18} /></IconButton>
        <button
          ref={tap}
          type="button"
          className="lyx-tap"
          disabled={done}
          title={playing ? 'Press Space, or click, as each line begins' : 'Press Space to start the song'}
          onClick={() => (playing ? stamp() : toggle())}
        >
          {playing ? <kbd>Space</kbd> : <Play size={18} fill="currentColor" />}
          <span>{done ? 'All lines timed' : playing ? 'as each line starts' : 'Play, then tap'}</span>
        </button>
        <IconButton label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </IconButton>
      </div>
    </div>
  );
}
