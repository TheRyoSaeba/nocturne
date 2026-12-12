import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  Check, ChevronLeft, ChevronRight, Copy, Droplet, FileImage, Image as ImageIcon, LoaderCircle, Moon, Music2, Palette as PaletteIcon,
  Pause, Pencil, Play, Plus, RotateCcw, SlidersHorizontal, Sparkles, Trash2, Wind, X,
} from 'lucide-react';
import { BUILT_IN, isBuiltIn, themeById, type BackdropStyle, type BackdropTheme, type FourColours } from '../../shared/backdrop';
import { coloursOf, PALETTES, STYLE_NAMES, SWATCH_ROLES, vivid } from '../backdrop/looks';
import '../styles/backdrop.css';
import { rgbToHsl, hexToRgb, type Palette } from '../lib/color';
import {
  allThemes, applyTheme, chooseMedia, closeStudio, commitEdit, cancelEdit, deleteTheme, dropMedia, duplicateTheme, editTheme,
  newTheme, openStudio, patchDraft, readBackdrop, restyle, setStill, useBackdrop, useStudio,
} from '../state/backdrops';
import { useLibrary } from '../state/library';
import { usePalette } from '../state/palette';
import { openMenu, useUi, type MenuItem } from '../state/ui';
import { IconButton, Slider } from './common';
import { ThemePreview } from './ThemePreview';

function useLight(): boolean {
  const theme = useLibrary((s) => s.settings.theme);
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light');
  useEffect(() => {
    const read = () => setLight(document.documentElement.dataset.theme === 'light');
    const watcher = new MutationObserver(read);
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    read();
    return () => watcher.disconnect();
  }, [theme]);
  return light;
}

const toHex = (c: string | [number, number, number]): string =>
  typeof c === 'string' ? c : `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

const colourName = (hex: string) => {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  if (s < 0.15) return l > 0.7 ? 'white' : l < 0.3 ? 'black' : 'grey';
  return ['red', 'orange', 'yellow', 'lime', 'green', 'teal', 'cyan', 'blue', 'violet', 'purple', 'pink', 'red'][Math.round(h / 30) % 12];
};

function themeMenu(theme: BackdropTheme): MenuItem[] {
  if (isBuiltIn(theme.id)) return [{ label: 'Make my own from this', icon: <SlidersHorizontal size={15} />, run: () => newTheme(theme) }];
  return [
    { label: 'Edit', icon: <Pencil size={15} />, hint: 'E', run: () => editTheme(theme) },
    { label: 'Duplicate', icon: <Copy size={15} />, hint: 'D', run: () => duplicateTheme(theme) },
    { separator: true },
    { label: 'Delete', icon: <Trash2 size={15} />, hint: 'Del', danger: true, run: () => deleteTheme(theme.id) },
  ];
}

function Card({ theme, current, light, animate }: { theme: BackdropTheme; current: boolean; light: boolean; animate: boolean }) {
  const missing = useStudio((s) => Boolean(theme.media && theme.style === 'media' && s.broken.includes(theme.media.id)));
  const own = !isBuiltIn(theme.id);
  return (
    <div className={`bd-card ${current ? 'is-on' : ''}`} onContextMenu={(e) => openMenu(e, themeMenu(theme))}>
      <button
        type="button"
        role="radio"
        aria-checked={current}
        tabIndex={current ? 0 : -1}
        data-theme-id={theme.id}
        className="bd-face"
        title={missing ? `${theme.name}: its file is missing` : theme.name}
        onClick={() => applyTheme(theme.id)}
        onDoubleClick={closeStudio}
      >
        <ThemePreview theme={theme} light={light} animate={animate} missing={missing} />
        {current && <span className="bd-tick"><Check size={13} strokeWidth={3} /></span>}
        <span className="bd-name">{theme.name}</span>
        {missing && <span className="bd-warn">File missing</span>}
      </button>
      <div className="bd-tools">
        {own ? (
          <>
            <IconButton label={`Edit ${theme.name} (E)`} size="sm" onClick={() => editTheme(theme)}><Pencil size={14} /></IconButton>
            <IconButton label={`Duplicate ${theme.name} (D)`} size="sm" onClick={() => duplicateTheme(theme)}><Copy size={14} /></IconButton>
            <IconButton label={`Delete ${theme.name} (Del)`} size="sm" onClick={() => deleteTheme(theme.id)}><Trash2 size={14} /></IconButton>
          </>
        ) : (
          <IconButton label={`Make my own from ${theme.name} (E)`} size="sm" onClick={() => newTheme(theme)}><SlidersHorizontal size={14} /></IconButton>
        )}
      </div>
    </div>
  );
}

function Shelf({ light }: { light: boolean }) {
  const settings = useBackdrop();
  const rail = useRef<HTMLDivElement>(null);
  const themes = allThemes(settings);
  const current = themeById(settings, settings.current).id;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const still = settings.still || reduced;

  useLayoutEffect(() => {
    const chosen = rail.current?.querySelector<HTMLElement>(`[data-theme-id="${CSS.escape(current)}"]`);
    chosen?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!document.activeElement || document.activeElement === document.body || rail.current?.contains(document.activeElement)) {
      chosen?.focus({ preventScroll: true });
    }
  }, [current, themes.length]);

  const onKeyDown = (event: KeyboardEvent) => {
    const cards = [...rail.current!.querySelectorAll<HTMLButtonElement>('.bd-face')];
    const at = cards.indexOf(document.activeElement as HTMLButtonElement);
    const focused = themes[at];
    const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const key = event.key.toLowerCase();
    if (move !== undefined && at >= 0) {
      const next = (at + move + cards.length) % cards.length;
      if (next < themes.length) applyTheme(themes[next].id);
      cards[next].focus();
    } else if (focused && key === 'e') {
      if (isBuiltIn(focused.id)) newTheme(focused);
      else editTheme(focused);
    } else if (focused && key === 'd' && !isBuiltIn(focused.id)) duplicateTheme(focused);
    else if (focused && event.key === 'Delete' && !isBuiltIn(focused.id)) deleteTheme(focused.id);
    else return;
    event.preventDefault();
  };

  return (
    <section className="bd-shelf glass" role="dialog" aria-label="Backgrounds">
      <header>
        <h2>Background</h2>
        <IconButton label="New theme" onClick={() => newTheme()}><Plus size={19} /></IconButton>
        <IconButton
          label={reduced ? 'Held still by your Windows animation setting' : still ? 'Let backgrounds move' : 'Hold backgrounds still'}
          active={still}
          disabled={reduced}
          onClick={() => setStill(!settings.still)}
        >
          {still ? <Play size={17} /> : <Pause size={17} />}
        </IconButton>
        <IconButton label="Close (Esc)" onClick={closeStudio}><X size={19} /></IconButton>
      </header>
      <div
        className="bd-rail"
        role="radiogroup"
        aria-label="Backgrounds"
        ref={rail}
        onKeyDown={onKeyDown}
        onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}
      >
        {themes.map((t) => <Card key={t.id} theme={t} current={t.id === current} light={light} animate={!still} />)}
        <div className="bd-card">
          <button type="button" className="bd-face bd-new" title="Make a new theme, or drop a picture or video here" onClick={() => newTheme()}>
            <span className="bd-preview"><Plus size={28} strokeWidth={1.6} /></span>
            <span className="bd-name">New</span>
          </button>
        </div>
      </div>
    </section>
  );
}

const STYLES: BackdropStyle[] = ['artwork', 'acid', 'aero', 'vapor', 'media'];

function Dial({ icon, label, value, max = 1, onChange }: { icon: ReactNode; label: string; value: number; max?: number; onChange: (v: number) => void }) {
  return (
    <label className="bd-dial">
      {icon}
      <span>{label}</span>
      <Slider label={label} min={0} max={max} step={0.05} value={value} onChange={onChange} />
    </label>
  );
}

function Colours({ draft, artwork }: { draft: BackdropTheme; artwork: Palette }) {
  const shown = coloursOf(draft, artwork).map(toHex) as FourColours;
  const media = draft.style === 'media';
  const set = (colors: FourColours | null) => patchDraft(media ? { colors, tint: colors ? draft.tint || 0.55 : 0 } : { colors });
  const originalLabel = draft.style === 'artwork' ? 'From the cover' : media ? 'No colour wash' : 'Original colours';
  return (
    <div className="bd-colours">
      <div className={`bd-wells ${media && !draft.colors ? 'is-off' : ''}`}>
        {shown.map((hex, i) => (
          <input
            key={i}
            type="color"
            value={hex}
            title={`${SWATCH_ROLES[draft.style][i]} colour`}
            aria-label={`${SWATCH_ROLES[draft.style][i]} colour, ${colourName(hex)}`}
            onChange={(e) => {
              const next = [...shown] as FourColours;
              next[i] = e.target.value;
              set(next);
            }}
          />
        ))}
      </div>
      <div className="bd-palettes" role="radiogroup" aria-label="Palettes">
        <button type="button" role="radio" aria-checked={!draft.colors} className="bd-original" title={originalLabel} aria-label={originalLabel} onClick={() => set(null)}>
          <RotateCcw size={13} />
        </button>
        {PALETTES.map((p) => (
          <button
            key={p.name}
            type="button"
            role="radio"
            aria-checked={draft.colors?.join() === p.colors.join()}
            title={p.name}
            aria-label={`${p.name} colours`}
            style={{ background: `conic-gradient(${p.colors[0]} 0 25%, ${p.colors[1]} 0 50%, ${p.colors[2]} 0 75%, ${p.colors[3]} 0)` } as CSSProperties}
            onClick={() => set(p.colors)}
          />
        ))}
      </div>
    </div>
  );
}

function Editor({ draft, light }: { draft: BackdropTheme; light: boolean }) {
  const settings = useBackdrop();
  const artwork = usePalette((s) => s.palette);
  const busy = useStudio((s) => s.busy);
  const missing = useStudio((s) => Boolean(draft.media && s.broken.includes(draft.media.id)));
  const exists = settings.custom.some((t) => t.id === draft.id);
  const name = useRef<HTMLInputElement>(null);
  const media = draft.style === 'media';

  useEffect(() => { name.current?.select(); }, [draft.id]);

  const pickStyle = (style: BackdropStyle) => {
    if (style === draft.style) return;
    if (style === 'media' && !draft.media) void chooseMedia();
    else restyle(style);
  };

  return (
    <aside className="bd-editor glass" role="dialog" aria-label="Edit background">
      <header>
        <IconButton label="Back without saving (Esc)" onClick={cancelEdit}><ChevronLeft size={20} /></IconButton>
        <input
          ref={name}
          type="text"
          aria-label="Theme name"
          maxLength={60}
          spellCheck={false}
          value={draft.name}
          onChange={(e) => patchDraft({ name: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && commitEdit()}
        />
      </header>

      <div className="bd-body">
        <div className="bd-styles" role="radiogroup" aria-label="Start from">
          {STYLES.map((style) => {
            const sample: BackdropTheme = style === 'media'
              ? { ...draft, style, colors: null, tint: 0 }
              : style === draft.style ? draft : { ...themeById(settings, style) };
            return (
              <button key={style} type="button" role="radio" aria-checked={draft.style === style} title={style === 'media' ? 'Your picture or video' : BUILT_IN.find((b) => b.id === style)!.name} onClick={() => pickStyle(style)}>
                {style === 'media' && !draft.media
                  ? <span className="bd-preview"><ImageIcon size={18} /></span>
                  : <ThemePreview theme={sample} light={light} missing={style === 'media' && missing} />}
                <span>{STYLE_NAMES[style]}</span>
              </button>
            );
          })}
        </div>

        {media && (
          <button type="button" className={`bd-file ${missing ? 'is-missing' : ''}`} onClick={() => void chooseMedia()} title="Choose a picture or video, or drop one here">
            {busy ? <LoaderCircle size={17} className="spin" /> : <FileImage size={17} />}
            <span>{missing ? `Missing: ${draft.media?.name}` : draft.media?.name ?? 'Choose a picture or video'}</span>
            <ChevronRight size={15} />
          </button>
        )}

        <Colours draft={draft} artwork={artwork} />

        <Dial icon={<Wind size={16} />} label="Motion" max={2} value={draft.speed} onChange={(speed) => patchDraft({ speed })} />
        <Dial icon={<Sparkles size={16} />} label="Intensity" value={draft.intensity} onChange={(intensity) => patchDraft({ intensity })} />
        <Dial icon={<Music2 size={16} />} label="Music" value={draft.reaction} onChange={(reaction) => patchDraft({ reaction })} />
        {media && (
          <>
            {draft.colors && <Dial icon={<PaletteIcon size={16} />} label="Wash" value={draft.tint} onChange={(tint) => patchDraft({ tint })} />}
            <Dial icon={<Moon size={16} />} label="Dim" value={draft.dim} onChange={(dim) => patchDraft({ dim })} />
            <Dial icon={<Droplet size={16} />} label="Soften" value={draft.blur} onChange={(blur) => patchDraft({ blur })} />
          </>
        )}
      </div>

      <footer>
        {exists && <IconButton label="Delete theme" onClick={() => deleteTheme(draft.id)}><Trash2 size={17} /></IconButton>}
        <span className="drag-space" />
        <button type="button" className="btn is-glass" onClick={cancelEdit}>Cancel</button>
        <button type="button" className="btn is-primary" disabled={busy || (media && !draft.media)} onClick={commitEdit}>Save</button>
      </footer>
    </aside>
  );
}

function Studio() {
  const draft = useStudio((s) => s.draft);
  const light = useLight();
  const [over, setOver] = useState(false);
  const route = useUi((s) => s.route);
  const immersed = useUi((s) => s.nowPlaying);
  const came = useRef({ route, immersed });

  useEffect(() => {
    if (came.current.route !== route || came.current.immersed !== immersed) closeStudio();
  }, [route, immersed]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    document.documentElement.dataset.studio = 'open';
    const onKey = (event: globalThis.KeyboardEvent) => {
      const ui = useUi.getState();
      if (event.key !== 'Escape' || ui.menu || ui.paletteOpen || ui.dialog) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (useStudio.getState().draft) cancelEdit();
      else closeStudio();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      delete document.documentElement.dataset.studio;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const files = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const hold = (e: DragEvent) => {
    if (!files(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setOver(true);
  };

  return (
    <div
      className={`bd-studio ${over ? 'is-over' : ''}`}
      onDragEnter={hold}
      onDragOver={hold}
      onDragLeave={(e) => { e.stopPropagation(); if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) void dropMedia(file);
      }}
    >
      {draft ? <Editor draft={draft} light={light} /> : <Shelf light={light} />}
      {over && <div className="bd-drop"><ImageIcon size={52} strokeWidth={1.2} /><strong>Use as background</strong></div>}
    </div>
  );
}

function QuickButton() {
  const settings = useBackdrop();
  const artwork = usePalette((s) => s.palette);
  const hidden = useUi((s) => s.nowPlaying);
  const back = useUi((s) => s.back.length > 0);
  if (hidden) return null;
  const colors = coloursOf(themeById(settings, settings.current), artwork).map(toHex) as FourColours;
  return (
    <button type="button" className={`bd-quick glass ${back ? 'after-back' : ''}`} aria-label="Background (W)" title="Background (W)" onClick={openStudio}>
      <i style={{ background: `conic-gradient(from 210deg, ${colors[0]}, ${colors[1]}, ${colors[2]}, ${colors[3]}, ${colors[0]})`, boxShadow: `0 0 12px ${vivid(colors)}` }} />
    </button>
  );
}

function useEmptySpaceMenu(): void {
  useEffect(() => {
    const onMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (event.defaultPrevented || useStudio.getState().open) return;
      if (!target.closest('.stage') || target.closest('input, textarea, button, a, .capsule, .dock, .drawer, .immerse, .glass')) return;
      const settings = readBackdrop();
      openMenu(event, [
        ...allThemes(settings).map((t) => ({ label: t.name, checked: t.id === settings.current, run: () => applyTheme(t.id) })),
        { separator: true },
        { label: 'All backgrounds…', icon: <ImageIcon size={15} />, hint: 'W', run: openStudio },
      ]);
    };
    window.addEventListener('contextmenu', onMenu);
    return () => window.removeEventListener('contextmenu', onMenu);
  }, []);
}

export function BackdropStudio() {
  const open = useStudio((s) => s.open);
  useEmptySpaceMenu();
  return open ? <Studio /> : <QuickButton />;
}

export function backdropCommands(): { id: string; title: string; icon: ReactNode; run: () => void }[] {
  const artwork = usePalette.getState().palette;
  return [
    { id: 'backgrounds', title: 'Change background (wallpaper)…', icon: <ImageIcon size={16} />, run: openStudio },
    ...allThemes(readBackdrop()).map((t) => ({
      id: `background:${t.id}`,
      title: `Background: ${t.name}`,
      icon: <i className="bd-dot" style={{ background: vivid(coloursOf(t, artwork).map(toHex) as FourColours) }} />,
      run: () => applyTheme(t.id),
    })),
    { id: 'background-new', title: 'Make a new background theme…', icon: <Plus size={16} />, run: () => newTheme() },
  ];
}

export function BackdropRow() {
  const settings = useBackdrop();
  const light = useLight();
  const current = themeById(settings, settings.current);
  const shown = isBuiltIn(current.id) ? BUILT_IN : [...BUILT_IN, current];
  return (
    <div className="setting bd-setting">
      <span className="setting-icon"><ImageIcon size={18} /></span>
      <span className="setting-title">Background</span>
      <div className="setting-control">
        <div className="bd-minis" role="radiogroup" aria-label="Background">
          {shown.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={t.id === current.id} title={t.name} aria-label={t.name} onClick={() => applyTheme(t.id)}>
              <ThemePreview theme={t} light={light} />
            </button>
          ))}
        </div>
        <button type="button" className="btn is-glass" onClick={openStudio}>All <ChevronRight size={15} /></button>
      </div>
    </div>
  );
}
