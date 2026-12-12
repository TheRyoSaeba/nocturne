import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronRight, FolderOpen, Plus, Trash2, X } from 'lucide-react';
import type { RuleField, RuleOp, SmartPlaylist, SmartRule, SortKey } from '../../shared/types';
import { evaluateSmart } from '../lib/catalog';
import { formatBytes, formatRelative, formatTime, plural } from '../lib/format';
import { newId, saveSmartPlaylist, statsOf, useLibrary } from '../state/library';
import { openEditor } from '../state/organize';
import { closeDialog, closeMenu, dismissToast, go, useUi, type Dialog, type MenuItem } from '../state/ui';
import { Art, IconButton, Stars } from './common';
import { ShareCard } from './ShareCard';

function MenuList({ items, x, y, parentWidth = 0 }: { items: MenuItem[]; x: number; y: number; parentWidth?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x, y, ready: false });
  const [open, setOpen] = useState<{ index: number; x: number; y: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const element = ref.current!;
    const { offsetWidth: width, offsetHeight: height } = element;
    let left = x;
    if (left + width > window.innerWidth - 8) left = parentWidth ? x - parentWidth - width : window.innerWidth - width - 8;
    setPosition({ x: Math.max(8, left), y: Math.max(8, Math.min(y, window.innerHeight - height - 8)), ready: true });
  }, [x, y, parentWidth, items]);

  useEffect(() => {
    if (position.ready) ref.current?.focus();
  }, [position.ready]);

  const keys = (event: KeyboardEvent) => {
    const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>(':scope > .menu-item:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(at + step + buttons.length) % buttons.length]?.focus();
    } else if (event.key === 'ArrowRight' && at >= 0 && buttons[at].dataset.sub) {
      buttons[at].click();
    } else if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      closeMenu();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <div ref={ref} className="menu" role="menu" tabIndex={-1} style={{ left: position.x, top: position.y, visibility: position.ready ? 'visible' : 'hidden' }} onKeyDown={keys}>
        {items.map((item, i) => {
          if (item.separator) return <hr key={i} />;
          const showSub = (element: HTMLElement) => {
            if (!item.submenu) return setOpen(null);
            const box = element.getBoundingClientRect();
            setOpen({ index: i, x: box.right + 2, y: box.top - 6, width: box.width + 4 });
          };
          return (
            <button
              key={i}
              type="button"
              role="menuitem"
              data-sub={item.submenu ? '1' : undefined}
              className={`menu-item ${item.danger ? 'is-danger' : ''} ${open?.index === i ? 'is-open' : ''}`}
              disabled={item.disabled}
              onPointerEnter={(e) => showSub(e.currentTarget)}
              onClick={(e) => {
                if (item.submenu) return showSub(e.currentTarget);
                closeMenu();
                item.run?.();
              }}
            >
              <span className="menu-icon">{item.checked ? <Check size={15} /> : item.icon}</span>
              <span className="menu-label">{item.label}</span>
              {item.hint && <span className="menu-hint">{item.hint}</span>}
              {item.submenu && <ChevronRight size={14} />}
            </button>
          );
        })}
      </div>
      {open && items[open.index]?.submenu && (
        <MenuList items={items[open.index].submenu!} x={open.x} y={open.y} parentWidth={open.width} />
      )}
    </>
  );
}

export function ContextMenu() {
  const menu = useUi((s) => s.menu);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      if (!(event.target as Element).closest?.('.menu')) closeMenu();
    };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('wheel', dismiss, true);
    window.addEventListener('blur', closeMenu);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('wheel', dismiss, true);
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('resize', closeMenu);
    };
  }, [menu]);
  return menu ? <MenuList key={`${menu.x},${menu.y}`} items={menu.items} x={menu.x} y={menu.y} /> : null;
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind === 'error' ? 'is-error' : ''}`}>
          <span>{t.message}</span>
          {t.action && (
            <button type="button" className="toast-action" onClick={() => { t.action!.run(); dismissToast(t.id); }}>
              {t.action.label}
            </button>
          )}
          <IconButton label="Dismiss" size="sm" onClick={() => dismissToast(t.id)}><X size={13} /></IconButton>
        </div>
      ))}
    </div>
  );
}

export function Modal({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && closeDialog()}>
      <div
        className={`modal ${wide ? 'is-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); closeDialog(); }
        }}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <IconButton label="Close" size="sm" onClick={closeDialog}><X size={16} /></IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}

function Prompt({ dialog }: { dialog: Extract<Dialog, { type: 'prompt' }> }) {
  const [value, setValue] = useState(dialog.value);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim()) return;
    closeDialog();
    dialog.onSubmit(value);
  };
  return (
    <Modal title={dialog.title}>
      <form onSubmit={submit}>
        <label className="field">
          <span>{dialog.label}</span>
          <input autoFocus type="text" maxLength={120} value={value} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={closeDialog}>Cancel</button>
          <button type="submit" className="btn is-primary" disabled={!value.trim()}>{dialog.confirm}</button>
        </div>
      </form>
    </Modal>
  );
}

function Confirm({ dialog }: { dialog: Extract<Dialog, { type: 'confirm' }> }) {
  return (
    <Modal title={dialog.title}>
      <p className="modal-text">{dialog.message}</p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={closeDialog} autoFocus>Cancel</button>
        <button type="button" className={`btn ${dialog.danger ? 'is-danger' : 'is-primary'}`} onClick={() => { closeDialog(); dialog.onConfirm(); }}>
          {dialog.confirm}
        </button>
      </div>
    </Modal>
  );
}

function TrackInfo({ trackId }: { trackId: string }) {
  const track = useLibrary((s) => s.tracks.get(trackId));
  if (!track) return null;
  const stats = statsOf(trackId);
  const rows: [string, ReactNode][] = [
    ['Artist', track.artist],
    ['Album', track.album],
    ['Album artist', track.albumArtist],
    ['Composer', track.composer],
    ['Genre', track.genres.join(', ')],
    ['Year', track.year],
    ['Track', track.trackNo ? `${track.trackNo}${track.discNo ? ` · disc ${track.discNo}` : ''}` : null],
    ['Length', formatTime(track.duration)],
    ['Format', `${track.ext.toUpperCase()} · ${track.codec}`],
    ['Quality', [
      track.bitrate ? `${Math.round(track.bitrate / 1000)} kbps` : null,
      track.sampleRate ? `${+(track.sampleRate / 1000).toFixed(1)} kHz` : null,
      track.bitDepth ? `${track.bitDepth}-bit` : null,
      track.channels === 1 ? 'mono' : track.channels === 2 ? 'stereo' : track.channels ? `${track.channels} channels` : null,
      track.lossless ? 'lossless' : null,
    ].filter(Boolean).join(' · ')],
    ['ReplayGain', track.rgTrackGain !== null ? `${track.rgTrackGain.toFixed(2)} dB` : null],
    ['Size', formatBytes(track.size)],
    ['Added', formatRelative(track.addedAt)],
    ['Played', plural(stats.playCount, 'time')],
    ['Last played', stats.lastPlayedAt ? formatRelative(stats.lastPlayedAt) : 'Never'],
  ];
  return (
    <Modal title="Song info" wide>
      <div className="info-head">
        <Art artId={track.artId} label={track.album} size={200} kind="track" />
        <div>
          <h3>{track.title}</h3>
          <Stars trackId={track.id} />
        </div>
      </div>
      <dl className="info-grid">
        {rows.filter(([, v]) => v !== null && v !== '' && v !== undefined).map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
        <div className="info-path"><dt>File</dt><dd>{track.path}</dd></div>
      </dl>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={() => window.nocturne.showInFolder(track.id)}>
          <FolderOpen size={15} /> Show in Explorer
        </button>
        <button type="button" className="btn" onClick={() => { closeDialog(); openEditor([track.id]); }}>Edit info</button>
        <button type="button" className="btn is-primary" onClick={closeDialog}>Done</button>
      </div>
    </Modal>
  );
}

const FIELDS: { id: RuleField; label: string; kind: 'text' | 'number' | 'date' | 'bool' }[] = [
  { id: 'title', label: 'Title', kind: 'text' },
  { id: 'artist', label: 'Artist', kind: 'text' },
  { id: 'album', label: 'Album', kind: 'text' },
  { id: 'genre', label: 'Genre', kind: 'text' },
  { id: 'composer', label: 'Composer', kind: 'text' },
  { id: 'format', label: 'Format', kind: 'text' },
  { id: 'path', label: 'File path', kind: 'text' },
  { id: 'year', label: 'Year', kind: 'number' },
  { id: 'playCount', label: 'Play count', kind: 'number' },
  { id: 'rating', label: 'Rating (stars)', kind: 'number' },
  { id: 'duration', label: 'Length (minutes)', kind: 'number' },
  { id: 'addedAt', label: 'Date added', kind: 'date' },
  { id: 'lastPlayedAt', label: 'Last played', kind: 'date' },
  { id: 'favorite', label: 'Liked', kind: 'bool' },
  { id: 'lossless', label: 'Lossless', kind: 'bool' },
];

const OPS: Record<'text' | 'number' | 'date' | 'bool', { id: RuleOp; label: string }[]> = {
  text: [{ id: 'contains', label: 'contains' }, { id: 'notContains', label: 'doesn’t contain' }, { id: 'is', label: 'is' }, { id: 'isNot', label: 'is not' }],
  number: [{ id: 'is', label: 'is' }, { id: 'isNot', label: 'is not' }, { id: 'gt', label: 'is more than' }, { id: 'lt', label: 'is less than' }],
  date: [{ id: 'inLast', label: 'in the last (days)' }, { id: 'notInLast', label: 'not in the last (days)' }],
  bool: [{ id: 'is', label: 'is' }],
};

const SORTS: { id: SortKey; label: string }[] = [
  { id: 'title', label: 'Title' }, { id: 'artist', label: 'Artist' }, { id: 'album', label: 'Album' },
  { id: 'year', label: 'Year' }, { id: 'addedAt', label: 'Date added' }, { id: 'lastPlayedAt', label: 'Last played' },
  { id: 'playCount', label: 'Play count' }, { id: 'rating', label: 'Rating' }, { id: 'duration', label: 'Length' },
  { id: 'random', label: 'Random' },
];

function SmartEditor({ playlist }: { playlist: SmartPlaylist | null }) {
  const [draft, setDraft] = useState<SmartPlaylist>(() => playlist ?? {
    id: newId(), name: '', match: 'all', rules: [{ field: 'genre', op: 'contains', value: '' }],
    sort: 'artist', sortDir: 'asc', limit: null, createdAt: Date.now(),
  });
  const catalog = useLibrary((s) => s.catalog);
  const stats = useLibrary((s) => s.stats);
  const count = evaluateSmart(draft, catalog, stats).length;

  const change = (patch: Partial<SmartPlaylist>) => setDraft((d) => ({ ...d, ...patch }));
  const changeRule = (i: number, patch: Partial<SmartRule>) =>
    change({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    saveSmartPlaylist({ ...draft, name: draft.name.trim() });
    closeDialog();
    go({ name: 'smart', id: draft.id });
  };

  return (
    <Modal title={playlist ? 'Edit smart playlist' : 'New smart playlist'} wide>
      <form onSubmit={save}>
        <label className="field">
          <span>Name</span>
          <input autoFocus type="text" maxLength={120} placeholder="e.g. Late night jazz" value={draft.name} onChange={(e) => change({ name: e.target.value })} />
        </label>
        <div className="rule-intro">
          Match
          <select value={draft.match} onChange={(e) => change({ match: e.target.value as 'all' | 'any' })}>
            <option value="all">all</option>
            <option value="any">any</option>
          </select>
          of these rules
        </div>
        <div className="rules">
          {draft.rules.map((rule, i) => {
            const field = FIELDS.find((f) => f.id === rule.field)!;
            return (
              <div key={i} className="rule">
                <select
                  aria-label="Field"
                  value={rule.field}
                  onChange={(e) => {
                    const nextField = FIELDS.find((f) => f.id === e.target.value)!;
                    const same = nextField.kind === field.kind;
                    changeRule(i, {
                      field: nextField.id,
                      op: same ? rule.op : OPS[nextField.kind][0].id,
                      value: same ? rule.value : nextField.kind === 'bool' ? 'yes' : nextField.kind === 'date' ? '30' : '',
                    });
                  }}
                >
                  {FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
                <select aria-label="Condition" value={rule.op} onChange={(e) => changeRule(i, { op: e.target.value as RuleOp })}>
                  {OPS[field.kind].map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
                {field.kind === 'bool' ? (
                  <select aria-label="Value" value={rule.value} onChange={(e) => changeRule(i, { value: e.target.value })}>
                    <option value="yes">yes</option>
                    <option value="no">no</option>
                  </select>
                ) : (
                  <input aria-label="Value" type={field.kind === 'text' ? 'text' : 'number'} min={0} value={rule.value} onChange={(e) => changeRule(i, { value: e.target.value })} />
                )}
                <IconButton label="Remove rule" size="sm" disabled={draft.rules.length === 1} onClick={() => change({ rules: draft.rules.filter((_, j) => j !== i) })}>
                  <Trash2 size={14} />
                </IconButton>
              </div>
            );
          })}
        </div>
        <button type="button" className="btn is-ghost" onClick={() => change({ rules: [...draft.rules, { field: 'artist', op: 'contains', value: '' }] })}>
          <Plus size={14} /> Add rule
        </button>
        <div className="rule-intro">
          Sort by
          <select value={draft.sort} onChange={(e) => change({ sort: e.target.value as SortKey })}>
            {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          {draft.sort !== 'random' && (
            <select value={draft.sortDir} onChange={(e) => change({ sortDir: e.target.value as 'asc' | 'desc' })}>
              <option value="asc">ascending</option>
              <option value="desc">descending</option>
            </select>
          )}
          limit
          <input type="number" min={1} placeholder="none" value={draft.limit ?? ''} onChange={(e) => change({ limit: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : null })} />
        </div>
        <div className="modal-actions">
          <span className="modal-count">{plural(count, 'matching song')}</span>
          <button type="button" className="btn" onClick={closeDialog}>Cancel</button>
          <button type="submit" className="btn is-primary" disabled={!draft.name.trim()}>Save</button>
        </div>
      </form>
    </Modal>
  );
}

export const SHORTCUTS: [string, [string, string][]][] = [
  ['Playback', [
    ['Space', 'Play or pause'], ['Ctrl →  /  Ctrl ←', 'Next or previous song'], ['→  /  ←', 'Seek 5 seconds'],
    ['Ctrl ↑  /  Ctrl ↓', 'Volume'], ['M', 'Mute'], ['S', 'Shuffle'], ['R', 'Repeat'], ['L', 'Like the current song'], ['B', 'Loop a section (A, B, clear)'],
    ['Ctrl Alt P', 'Play or pause from any app (when enabled)'],
  ]],
  ['Views', [
    ['N', 'Full screen player'], ['W', 'Backgrounds'], ['F11', 'Fill the screen'], ['Q', 'Queue'], ['Y', 'Lyrics'], ['K', 'Karaoke'], ['[  /  ]', 'Words earlier or later'], ['E', 'Equalizer'], ['G', 'Sound map'], ['C', 'Cast and phone remote'], ['D', 'Discover'], ['/', 'Search in Discover'], ['A', 'Sound'], ['Ctrl M', 'Mini player'],
    ['Alt ←  /  Alt →', 'Back and forward'], ['Ctrl ,', 'Settings'],
  ]],
  ['Library', [
    ['Ctrl K', 'Command palette'], ['Ctrl F', 'Search'], ['Ctrl O', 'Add a music folder'], ['Ctrl N', 'New playlist'],
    ['Enter', 'Play selected'], ['Ctrl A', 'Select all'], ['Delete', 'Remove from playlist'], ['?', 'This list'],
  ]],
];

function Shortcuts() {
  return (
    <Modal title="Keyboard shortcuts" wide>
      <div className="shortcuts">
        {SHORTCUTS.map(([group, rows]) => (
          <div key={group}>
            <h3>{group}</h3>
            {rows.map(([keys, what]) => (
              <div key={keys} className="shortcut"><span>{what}</span><kbd>{keys}</kbd></div>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  );
}

export function Dialogs() {
  const dialog = useUi((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.type === 'prompt') return <Prompt key={dialog.title} dialog={dialog} />;
  if (dialog.type === 'confirm') return <Confirm dialog={dialog} />;
  if (dialog.type === 'info') return <TrackInfo trackId={dialog.trackId} />;
  if (dialog.type === 'smart') return <SmartEditor playlist={dialog.playlist} />;
  if (dialog.type === 'share') return <Modal title="Share"><ShareCard trackId={dialog.trackId} /></Modal>;
  return <Shortcuts />;
}
