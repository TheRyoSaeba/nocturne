import {
  useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode,
} from 'react';
import {
  ArchiveRestore, ChartColumn, Check, CircleCheck, Disc3, EyeOff, FolderOpen, Heart, Link2, ListOrdered, Plus,
  RotateCcw, Save, Search, TriangleAlert, WandSparkles, X,
} from 'lucide-react';
import { EDIT_FIELDS, qualityOf, type EditField, type EditInfo, type ExportProgress, type TrackEdit } from '../../shared/organize';
import type { Track } from '../../shared/types';
import { compareNames, fold, type Album } from '../lib/catalog';
import { plural } from '../lib/format';
import { useLibrary } from '../state/library';
import {
  addToCollection, backupNow, cancelExport, closeEditor, closePicker, dismissExport, goOrganize, isLikedAlbum,
  LIKED_ALBUMS, openExportFolder, openTidy, resolveAlbums, restoreFromFile, retryExport, saveEdits, toggleLikedAlbum,
  useOrganize,
} from '../state/organize';
import { toast } from '../state/ui';
import { Art, IconButton } from './common';
import '../styles/organize.css';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

function Shell({ title, note, onClose, keepOpen, className = '', children }: {
  title: string; note?: string; onClose: () => void;
  keepOpen?: () => boolean;
  className?: string; children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);

  const onKey = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape') onClose();
    if (event.key !== 'Tab') return;
    const items = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    if (event.shiftKey ? at === first || at === box.current : at === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && !keepOpen?.() && onClose()}>
      <div ref={box} className={`modal org-modal ${className}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={onKey}>
        <div className="modal-head">
          <h2>{title}{note && <em>{note}</em>}</h2>
          <IconButton label="Close (Esc)" size="sm" onClick={onClose}><X size={16} /></IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}

export function formatBadge(t: Track): string {
  const depth = t.lossless && t.bitDepth && t.sampleRate ? ` ${t.bitDepth}/${+(t.sampleRate / 1000).toFixed(1)}` : '';
  const rate = !t.lossless && t.bitrate ? ` ${Math.round(t.bitrate / 1000)}k` : '';
  return `${t.ext.toUpperCase()}${depth}${rate}`;
}

export function QualityChip({ track }: { track: Track }) {
  return <span className={`org-chip q-${qualityOf(track)}`}><i />{formatBadge(track)}</span>;
}

const LABELS: Record<EditField, string> = {
  title: 'Title', artist: 'Artist', albumArtist: 'Album artist', album: 'Album', year: 'Year',
  genre: 'Genre', composer: 'Composer', trackNo: 'Track', discNo: 'Disc',
};
const LAYOUT: [EditField, number][] = [
  ['title', 6], ['artist', 3], ['albumArtist', 3], ['album', 4], ['year', 2], ['genre', 3], ['composer', 3],
  ['trackNo', 3], ['discNo', 3],
];
const NUMERIC = new Set<EditField>(['year', 'trackNo', 'discNo']);
const REQUIRED = new Set<EditField>(['title', 'artist', 'album']);

const asText = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const current = (info: EditInfo, field: EditField) => asText(field in info.edit ? info.edit[field] : info.file[field]);

interface Start { value: string; mixed: boolean }
interface Draft { value: string; reset: boolean }

function shared(values: string[]): Start {
  return values.every((v) => v === values[0]) ? { value: values[0], mixed: false } : { value: '', mixed: true };
}

const each = <T,>(make: (field: EditField) => T) =>
  Object.fromEntries(EDIT_FIELDS.map((f) => [f, make(f)])) as Record<EditField, T>;

function EditorForm({ infos, onDirty }: { infos: EditInfo[]; onDirty: (dirty: boolean) => void }) {
  const tracks = useLibrary((s) => s.tracks);
  const catalog = useLibrary((s) => s.catalog);
  const initial = useMemo(() => each((f) => shared(infos.map((i) => current(i, f)))), [infos]);
  const [draft, setDraft] = useState(() => each<Draft>((f) => ({ value: initial[f].value, reset: false })));
  const [numbering, setNumbering] = useState(false);
  const [albumFocus, setAlbumFocus] = useState(false);
  const [linked, setLinked] = useState(() => initial.albumArtist.value !== '' && initial.albumArtist.value === initial.artist.value);
  const [saving, setSaving] = useState(false);

  const many = infos.length > 1;
  const selection = infos.map((i) => tracks.get(i.id)).filter((t) => t !== undefined);
  const covers = [...new Set(selection.map((t) => t.artId).filter((a) => a !== null))].slice(0, 3);
  const first = selection[0];

  const change = (field: EditField, value: string) => {
    if (field === 'albumArtist') setLinked(false);
    setDraft((d) => ({
      ...d,
      [field]: { value, reset: false },
      ...(field === 'artist' && linked ? { albumArtist: { value, reset: false } } : {}),
    }));
  };
  const fileValue = (field: EditField) => shared(infos.map((i) => asText(i.file[field])));
  const reset = (field: EditField) => {
    if (field === 'albumArtist') setLinked(false);
    setDraft((d) => ({ ...d, [field]: { value: fileValue(field).value, reset: true } }));
  };

  const changed = (field: EditField) => (draft[field].reset
    ? infos.some((i) => field in i.edit)
    : draft[field].value !== initial[field].value);
  const overridden = (field: EditField) => !draft[field].reset && (changed(field) || infos.some((i) => field in i.edit));
  const invalid = (field: EditField) => NUMERIC.has(field) && !/^\d{0,4}$/.test(draft[field].value.trim());
  const dirty = numbering || EDIT_FIELDS.some(changed);
  const anyOverride = EDIT_FIELDS.some(overridden);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const placeholder = (field: EditField) => {
    if (draft[field].reset && fileValue(field).mixed) return 'Each file’s own';
    if (initial[field].mixed) return 'Mixed: leave empty to keep each';
    if (field === 'albumArtist') return draft.artist.value;
    if (REQUIRED.has(field) && !draft[field].value) return `Empty keeps the file’s: ${fileValue(field).value}`;
    return '';
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || EDIT_FIELDS.some(invalid)) return;
    if (!dirty) return closeEditor();
    setSaving(true);
    const changes = infos.map((info, index) => {
      const edit: Record<string, unknown> = { ...info.edit };
      for (const field of EDIT_FIELDS) {
        const { value, reset: back } = draft[field];
        if (back) delete edit[field];
        else if (value !== initial[field].value) {
          edit[field] = NUMERIC.has(field) ? (value.trim() ? Number(value) : null) : value;
        }
      }
      if (numbering) edit.trackNo = index + 1;
      return { id: info.id, edit: edit as TrackEdit };
    });
    try {
      await saveEdits(changes, infos.map((i) => ({ id: i.id, edit: i.edit })));
      closeEditor();
    } catch {
      setSaving(false);
      toast('Couldn’t save those changes. Try again', { kind: 'error' });
    }
  };

  const albumTouched = changed('album') || changed('albumArtist');
  const typed = fold(draft.album.value.trim());
  const sources = new Set(selection.map((t) => t.albumKey));
  const suggestions: Album[] = albumFocus || albumTouched
    ? catalog.albums
      .filter((a) => !sources.has(a.key) && a.title !== 'Unknown Album' && fold(a.title).includes(typed))
      .sort((a, b) => Number(fold(b.title) === typed) - Number(fold(a.title) === typed) || compareNames(a.artist, b.artist))
      .slice(0, 4)
    : [];
  const artistTyped = fold(draft.albumArtist.value.trim());
  const target = suggestions.find((a) => fold(a.title) === typed && fold(a.artist) === artistTyped);
  const isNew = albumTouched && typed !== '' && !catalog.albums.some((a) => fold(a.title) === typed);
  const join = (album: Album) => {
    setLinked(false);
    setDraft((d) => ({
      ...d,
      album: { value: album.title, reset: false },
      albumArtist: { value: album.artist, reset: false },
    }));
  };

  const lists: Partial<Record<EditField, string[]>> = {
    artist: catalog.artists.map((a) => a.name),
    albumArtist: catalog.artists.map((a) => a.name),
    genre: catalog.genres.map((g) => g.name),
    composer: [...new Set(catalog.all.map((t) => t.composer).filter((c) => c !== null))],
  };

  return (
    <form className="org-editor" onSubmit={(e) => void submit(e)}>
      <div className="org-editor-body">
        <div className="org-editor-side">
          <div className={`org-fan ${covers.length > 1 ? 'is-many' : ''}`}>
            {(covers.length ? covers : [null]).map((id, i) => (
              <Art key={id ?? 'none'} artId={id} label={first?.album ?? ''} size={440} className={`org-fan-${i}`} />
            ))}
            {many && <b className="org-count">{infos.length}</b>}
          </div>
          {!many && first && (
            <div className="org-file">
              <QualityChip track={first} />
              <span title={first.path}>{first.path.split(/[\\/]/).pop()}</span>
              <IconButton label="Show in Explorer" size="sm" onClick={() => window.nocturne.showInFolder(first.id)}>
                <FolderOpen size={15} />
              </IconButton>
            </div>
          )}
          <p className="org-note">{many ? 'Only what you change is applied. ' : ''}Your files stay as they are.</p>
        </div>

        <div className="org-fields">
          {LAYOUT.map(([field, span]) => (
            <div key={field} className={`org-field ${overridden(field) ? 'is-edited' : ''}`} style={{ '--span': span } as CSSProperties}>
              <label htmlFor={`org-${field}`}>
                {LABELS[field]}
                {field === 'albumArtist' && linked && changed('artist') && <Link2 size={12} aria-label="Follows the artist" />}
                {invalid(field) && <small role="alert">Numbers only</small>}
              </label>
              <div>
                <input
                  id={`org-${field}`}
                  type="text"
                  inputMode={NUMERIC.has(field) ? 'numeric' : undefined}
                  autoFocus={field === 'title'}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={NUMERIC.has(field) ? 4 : 500}
                  list={lists[field] ? `org-list-${field}` : undefined}
                  aria-invalid={invalid(field)}
                  disabled={field === 'trackNo' && numbering}
                  value={field === 'trackNo' && numbering ? `1 to ${infos.length}` : draft[field].value}
                  placeholder={placeholder(field)}
                  onFocus={() => { if (field === 'album' || field === 'albumArtist') setAlbumFocus(true); }}
                  onChange={(e) => change(field, e.target.value)}
                />
                {field === 'trackNo' && many && (
                  <button type="button" className={`org-mini ${numbering ? 'is-on' : ''}`} aria-pressed={numbering} title="Number the songs 1, 2, 3 in the order you selected them" onClick={() => setNumbering((n) => !n)}>
                    <ListOrdered size={14} /> Number them
                  </button>
                )}
                {overridden(field) && (
                  <IconButton
                    label={fileValue(field).mixed ? 'Undo: use each file’s own' : `Undo: the file says ${fileValue(field).value || 'nothing'}`}
                    size="sm"
                    onClick={() => reset(field)}
                  >
                    <RotateCcw size={13} />
                  </IconButton>
                )}
              </div>
              {lists[field] && (
                <datalist id={`org-list-${field}`}>
                  {lists[field].map((value) => <option key={value} value={value} />)}
                </datalist>
              )}
            </div>
          ))}

          {(suggestions.length > 0 || isNew) && (
            <div className="org-targets" role="group" aria-label="Move to album">
              <span className="org-targets-label">{isNew ? 'Makes a' : 'Move to'}</span>
              {isNew && <span className="org-target is-new is-on"><Plus size={18} /><span><strong>New album</strong><em>{draft.album.value}</em></span></span>}
              {suggestions.map((album) => (
                <button
                  type="button"
                  key={album.key}
                  className={`org-target ${target?.key === album.key ? 'is-on' : ''}`}
                  title={`Move into ${album.title} by ${album.artist}`}
                  onClick={() => join(album)}
                >
                  <Art artId={album.artId} label={album.title} size={96} />
                  <span><strong>{album.title}</strong><em>{album.artist}</em></span>
                  {target?.key === album.key && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="modal-actions org-editor-actions">
        {anyOverride && (
          <button type="button" className="btn is-ghost" onClick={() => { for (const field of EDIT_FIELDS) reset(field); setNumbering(false); }}>
            <RotateCcw size={15} /> {many ? 'Use the files’ own tags' : 'Use the file’s own tags'}
          </button>
        )}
        <span className="org-spacer" />
        <button type="button" className="btn" onClick={closeEditor}>Cancel</button>
        <button type="submit" className="btn is-primary" title="Enter" disabled={!dirty || saving || EDIT_FIELDS.some(invalid)}>
          <Check size={16} /> Save
        </button>
      </div>
    </form>
  );
}

export function MetadataEditor({ ids }: { ids: string[] }) {
  const [infos, setInfos] = useState<EditInfo[] | null>(null);
  const dirty = useRef(false);
  const onDirty = useMemo(() => (value: boolean) => { dirty.current = value; }, []);
  useEffect(() => {
    let live = true;
    const fail = (message: string) => {
      if (!live) return;
      closeEditor();
      toast(message, { kind: 'error' });
    };
    window.nocturne.organize.getEditInfo(ids).then(
      (found) => {
        if (!live) return;
        if (found.length) setInfos(found);
        else fail('Those songs are no longer in your library');
      },
      () => fail('Couldn’t read the song’s info. Try again'),
    );
    return () => { live = false; };
  }, [ids]);
  return (
    <Shell title="Edit info" note={ids.length > 1 ? plural(ids.length, 'song') : undefined} onClose={closeEditor} keepOpen={() => dirty.current} className="is-editor">
      {infos ? <EditorForm infos={infos} onDirty={onDirty} /> : <div className="org-loading"><Disc3 size={34} className="spin" /></div>}
    </Shell>
  );
}

function AlbumPicker({ collectionId }: { collectionId: string }) {
  const catalog = useLibrary((s) => s.catalog);
  const collection = useOrganize((s) => s.collections.find((c) => c.id === collectionId));
  const liked = useOrganize((s) => s.likedAlbums);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const title = collectionId === LIKED_ALBUMS ? 'Liked albums' : collection?.name ?? '';
  const present = useMemo(
    () => new Set(resolveAlbums(collectionId === LIKED_ALBUMS ? liked : collection?.albums ?? [], catalog).map((a) => a.key)),
    [collectionId, collection, liked, catalog],
  );
  const needle = fold(query.trim());
  const albums = catalog.albums
    .filter((a) => !present.has(a.key) && (!needle || fold(`${a.title} ${a.artist}`).includes(needle)))
    .sort((a, b) => compareNames(a.artist, b.artist));
  const flip = (key: string) => setChosen((old) => {
    const next = new Set(old);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return (
    <Shell title={`Add to ${title}`} onClose={closePicker} keepOpen={() => chosen.size > 0} className="is-picker">
      <label className="org-search">
        <Search size={17} />
        <input autoFocus type="text" placeholder="Search albums" aria-label="Search albums" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className="org-pick">
        {albums.map((album) => (
          <button
            type="button"
            key={album.key}
            className={`org-pick-item ${chosen.has(album.key) ? 'is-on' : ''}`}
            aria-pressed={chosen.has(album.key)}
            title={`${album.title} · ${album.artist}`}
            onClick={() => flip(album.key)}
          >
            <Art artId={album.artId} label={album.title} size={240} />
            <i><Check size={20} /></i>
            <span>{album.title}</span>
          </button>
        ))}
        {!albums.length && (
          <div className="org-pick-none">
            <p>{needle ? `No album matches “${query}”` : catalog.albums.length ? 'Every album is already here' : 'There is no music to add yet'}</p>
            {needle
              ? <button type="button" className="btn is-glass" onClick={() => setQuery('')}>Clear search</button>
              : !catalog.albums.length && <button type="button" className="btn is-primary" onClick={() => void window.nocturne.pickFolders()}>Add folder</button>}
          </div>
        )}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={closePicker}>Cancel</button>
        <button
          type="button"
          className="btn is-primary"
          disabled={!chosen.size}
          onClick={() => {
            addToCollection(collectionId, [...chosen].map((k) => catalog.albumByKey.get(k)).filter((a) => a !== undefined));
            closePicker();
          }}
        >
          <Plus size={16} /> {chosen.size ? `Add ${plural(chosen.size, 'album')}` : 'Choose albums'}
        </button>
      </div>
    </Shell>
  );
}

function ExportPanel({ job }: { job: ExportProgress }) {
  const running = job.state === 'running';
  const troubled = job.state === 'failed' || job.state === 'cancelled' || job.failed > 0 || Boolean(job.error);
  const ratio = job.totalBytes ? job.bytes / job.totalBytes : job.total ? job.done / job.total : 0;
  const circle = 2 * Math.PI * 18;
  const summary = [
    job.copied && `${job.copied} copied`,
    job.skipped && `${job.skipped} already there`,
    job.failed && `${job.failed} failed`,
  ].filter(Boolean).join(' · ');
  const title = running
    ? `Copying ${Math.min(job.done + 1, job.total)} of ${job.total}`
    : job.state === 'cancelled' ? 'Export stopped' : job.state === 'failed' ? 'Export failed' : 'Export finished';
  const detail = running ? job.current : job.error ?? summary;
  return (
    <aside className={`org-export is-${job.state}`} aria-label="Export">
      <div className="org-ring" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
        <svg viewBox="0 0 44 44" width="44" height="44">
          <circle cx="22" cy="22" r="18" />
          <circle cx="22" cy="22" r="18" strokeDasharray={circle} strokeDashoffset={circle * (1 - ratio)} transform="rotate(-90 22 22)" />
        </svg>
        {running ? <em>{Math.round(ratio * 100)}</em> : troubled ? <TriangleAlert size={18} /> : <CircleCheck size={20} />}
      </div>
      <div className="org-export-text" aria-live="polite">
        <strong>{title}</strong>
        <span title={detail}>{detail}</span>
      </div>
      {running ? (
        <button type="button" className="org-mini" title="Stop copying. Songs already copied stay" onClick={cancelExport}>Stop</button>
      ) : (
        <>
          {troubled && <button type="button" className="org-mini" title="Choose the folder again; finished songs are skipped" onClick={retryExport}>Try again</button>}
          {job.copied + job.skipped > 0 && <button type="button" className="org-mini" onClick={openExportFolder}><FolderOpen size={14} /> Open</button>}
          <IconButton label="Dismiss" size="sm" onClick={dismissExport}><X size={15} /></IconButton>
        </>
      )}
    </aside>
  );
}

export function OrganizeOverlays() {
  const editor = useOrganize((s) => s.editor);
  const picker = useOrganize((s) => s.picker);
  const job = useOrganize((s) => s.job);
  return (
    <>
      {editor && <MetadataEditor key={editor.join()} ids={editor} />}
      {picker && <AlbumPicker collectionId={picker} />}
      {job && <ExportPanel job={job} />}
    </>
  );
}

export function BackupControls() {
  return (
    <>
      <button type="button" className="org-tool" title="Save playlists, ratings, edits, collections, history and settings to one file" onClick={() => void backupNow()}>
        <Save size={16} /><span>Back up</span>
      </button>
      <button type="button" className="org-tool" title="Bring back everything from a backup file" onClick={() => void restoreFromFile()}>
        <ArchiveRestore size={16} /><span>Restore</span>
      </button>
    </>
  );
}

function SettingLine({ icon, title, tip, action, run }: {
  icon: ReactNode; title: string; tip: string; action: string; run: () => void;
}) {
  return (
    <div className="setting" title={tip}>
      <span className="setting-icon">{icon}</span>
      <span className="setting-title">{title}</span>
      <div className="setting-control">
        <button type="button" className="btn is-glass" onClick={run}>{action}</button>
      </div>
    </div>
  );
}

export function DataSettings() {
  const removed = useOrganize((s) => s.hidden.length);
  return (
    <>
      <h2 className="group-title">Your data</h2>
      <section className="group glass">
        <SettingLine icon={<Save size={18} />} title="Back up" tip="Playlists, ratings, edits, collections, history and settings, in one file. Music files are not included" action="Back up…" run={() => void backupNow()} />
        <SettingLine icon={<ArchiveRestore size={18} />} title="Restore" tip="Replace your data with a backup. You can undo it" action="Choose file…" run={() => void restoreFromFile()} />
        <SettingLine icon={<WandSparkles size={18} />} title="Tidy up the library" tip="Duplicates and songs with missing info" action="Open" run={() => openTidy('duplicates')} />
        <SettingLine icon={<ChartColumn size={18} />} title="Listening stats" tip="What you listen to, and what your library is made of" action="Open" run={() => goOrganize({ name: 'stats' })} />
        {removed > 0 && (
          <SettingLine icon={<EyeOff size={18} />} title={plural(removed, 'removed song')} tip="Songs you removed from the library; the files are still on disk" action="Review" run={() => openTidy('hidden')} />
        )}
      </section>
    </>
  );
}

export function AlbumHeart({ album }: { album: Album }) {
  const liked = useOrganize(() => isLikedAlbum(album.key));
  const label = liked ? 'Unlike album' : 'Like album';
  return (
    <button type="button" className={`heart ${liked ? 'is-on' : ''}`} title={label} aria-label={label} aria-pressed={liked} onClick={() => toggleLikedAlbum(album)}>
      <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
    </button>
  );
}
