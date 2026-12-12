import { useMemo } from 'react';
import { create } from 'zustand';
import {
  BUILT_IN, cleanBackdrop, isBuiltIn, themeById,
  type BackdropApi, type BackdropSettings, type BackdropStyle, type BackdropTheme, type PickedMedia,
} from '../../shared/backdrop';
import type { Api, Settings } from '../../shared/types';
import { newId, updateSettings, useLibrary } from './library';
import { toast, useUi } from './ui';

const stored = (s: Settings) => (s as Settings & { backdrop?: unknown }).backdrop;
export const backdropApi = (): BackdropApi | undefined => (window.nocturne as Api & { backdrops?: BackdropApi }).backdrops;

export const readBackdrop = (): BackdropSettings => cleanBackdrop(stored(useLibrary.getState().settings));

export function useBackdrop(): BackdropSettings {
  const value = useLibrary((s) => stored(s.settings));
  return useMemo(() => cleanBackdrop(value), [value]);
}

function save(change: (now: BackdropSettings) => Partial<BackdropSettings>): void {
  const now = readBackdrop();
  updateSettings({ backdrop: { ...now, ...change(now) } } as Partial<Settings>);
}

export const applyTheme = (id: string) => save(() => ({ current: id }));
export const setStill = (still: boolean) => save(() => ({ still }));

export const allThemes = (settings: BackdropSettings): BackdropTheme[] => [...BUILT_IN, ...settings.custom];

interface Studio {
  open: boolean;
  draft: BackdropTheme | null;
  original: BackdropTheme | null;
  suggested: string | null;
  broken: string[];
  busy: boolean;
}

export const useStudio = create<Studio>(() => ({ open: false, draft: null, original: null, suggested: null, broken: [], busy: false }));

const studio = useStudio.getState;

export function openStudio(): void {
  useUi.setState({ menu: null, paletteOpen: false, eqOpen: false, dialog: null, queueOpen: false });
  useStudio.setState({ open: true });
}

export function closeStudio(): void {
  cancelEdit();
  useStudio.setState({ open: false });
}

export function editTheme(theme: BackdropTheme): void {
  openStudio();
  useStudio.setState({ draft: { ...theme }, original: theme, suggested: null });
}

const uniqueName = (wanted: string): string => {
  const taken = new Set(allThemes(readBackdrop()).map((t) => t.name));
  if (!taken.has(wanted)) return wanted;
  let n = 2;
  while (taken.has(`${wanted} ${n}`)) n++;
  return `${wanted} ${n}`;
};

const nameFor = (base: BackdropTheme) =>
  uniqueName(isBuiltIn(base.id) ? `My ${base.style === 'artwork' ? 'colours' : base.name}` : `${base.name} copy`);

export function newTheme(from?: BackdropTheme): void {
  const settings = readBackdrop();
  const base = from ?? themeById(settings, settings.current);
  const name = nameFor(base);
  const draft = { ...base, id: newId(), name };
  openStudio();
  useStudio.setState({ draft, original: draft, suggested: name });
}

export function patchDraft(patch: Partial<BackdropTheme>): void {
  const { draft } = studio();
  if (draft) useStudio.setState({ draft: { ...draft, ...patch } });
}

function suggest(name: string): void {
  const { draft, suggested } = studio();
  if (!draft || draft.name !== suggested) return;
  const next = uniqueName(name);
  useStudio.setState({ draft: { ...draft, name: next }, suggested: next });
}

export function restyle(style: BackdropStyle): void {
  patchDraft({ style, colors: null, tint: 0 });
  const built = BUILT_IN.find((t) => t.id === style);
  if (built) suggest(`My ${style === 'artwork' ? 'colours' : built.name}`);
}

export function commitEdit(): void {
  const { draft } = studio();
  if (!draft) return;
  if (draft.style === 'media' && !draft.media) {
    toast('Choose a picture or video first', { kind: 'error' });
    return;
  }
  const theme = { ...draft, name: draft.name.trim() || 'My theme' };
  save((now) => ({
    custom: now.custom.some((t) => t.id === theme.id)
      ? now.custom.map((t) => (t.id === theme.id ? theme : t))
      : [...now.custom, theme],
    current: theme.id,
  }));
  useStudio.setState({ draft: null, original: null });
}

export function cancelEdit(): void {
  const { draft, original } = studio();
  if (!draft) return;
  useStudio.setState({ draft: null, original: null });
  if (original && JSON.stringify(draft) !== JSON.stringify(original)) {
    toast('Changes discarded', {
      action: { label: 'Undo', run: () => { openStudio(); useStudio.setState({ draft, original }); } },
    });
  }
}

export function deleteTheme(id: string): void {
  const before = readBackdrop();
  const at = before.custom.findIndex((t) => t.id === id);
  if (at < 0) return;
  const theme = before.custom[at];
  const wasOn = before.current === id;
  const fallback = theme.style === 'media' ? 'artwork' : theme.style;
  save((now) => ({ custom: now.custom.filter((t) => t.id !== id), current: wasOn ? fallback : now.current }));
  if (studio().draft?.id === id) useStudio.setState({ draft: null, original: null });
  toast(`Deleted “${theme.name}”`, {
    action: {
      label: 'Undo',
      run: () => save((now) => {
        const custom = [...now.custom];
        custom.splice(Math.min(at, custom.length), 0, theme);
        return { custom, current: wasOn && now.current === fallback ? id : now.current };
      }),
    },
  });
}

export function duplicateTheme(theme: BackdropTheme): void {
  const copy = { ...theme, id: newId(), name: uniqueName(`${theme.name} copy`) };
  save((now) => {
    const custom = [...now.custom];
    const at = custom.findIndex((t) => t.id === theme.id);
    custom.splice(at < 0 ? custom.length : at + 1, 0, copy);
    return { custom, current: copy.id };
  });
}

export function markBroken(id: string): void {
  const { broken } = studio();
  if (!broken.includes(id)) useStudio.setState({ broken: [...broken, id] });
}

export async function takeMedia(get: (api: BackdropApi) => Promise<PickedMedia>): Promise<void> {
  const api = backdropApi();
  if (!api || studio().busy) return;
  useStudio.setState({ busy: true });
  try {
    const result = await get(api);
    if (!result) return;
    if ('error' in result) {
      toast(result.error, { kind: 'error' });
      return;
    }
    if (!studio().draft) newTheme();
    const { draft } = studio();
    if (!draft) return;
    const fresh = draft.style !== 'media';
    patchDraft({ style: 'media', media: result, ...(fresh ? { colors: null, tint: 0 } : {}) });
    const name = result.name.replace(/\.[^.]+$/, '').slice(0, 40).trim();
    if (name) suggest(name);
  } finally {
    useStudio.setState({ busy: false });
  }
}

export const chooseMedia = () => takeMedia((api) => api.pick());
export const dropMedia = (file: File) => takeMedia((api) => api.adopt(file));

const markScene = (current: string) => { document.documentElement.dataset.scene = current; };
useLibrary.subscribe((state) => markScene(state.settings.backdrop.current));
markScene(useLibrary.getState().settings.backdrop.current);
