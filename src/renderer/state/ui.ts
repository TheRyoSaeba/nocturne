import type { ReactNode } from 'react';
import { create } from 'zustand';
import type { SmartPlaylist } from '../../shared/types';

export type Route =
  | { name: 'home' }
  | { name: 'songs' }
  | { name: 'albums' }
  | { name: 'album'; key: string }
  | { name: 'artists' }
  | { name: 'artist'; artist: string }
  | { name: 'genres' }
  | { name: 'genre'; genre: string }
  | { name: 'folders'; path?: string }
  | { name: 'favorites' }
  | { name: 'playlists' }
  | { name: 'playlist'; id: string }
  | { name: 'smart'; id: string }
  | { name: 'search' }
  | import('./discover').DiscoverRoute
  | { name: 'settings' }
  | { name: 'map' }
  | import('./organize').OrganizeRoute;

export interface MenuItem {
  label?: string;
  icon?: ReactNode;
  hint?: string;
  run?: () => void;
  submenu?: MenuItem[];
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
}

export type Dialog =
  | { type: 'prompt'; title: string; label: string; value: string; confirm: string; onSubmit: (value: string) => void }
  | { type: 'confirm'; title: string; message: string; confirm: string; danger?: boolean; onConfirm: () => void }
  | { type: 'info'; trackId: string }
  | { type: 'smart'; playlist: SmartPlaylist | null }
  | { type: 'shortcuts' }
  | { type: 'share'; trackId: string };

export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'error';
  action?: { label: string; run: () => void };
}

interface UiState {
  route: Route;
  back: Route[];
  forward: Route[];
  queueOpen: boolean;
  lyricsOpen: boolean;
  searchOpen: boolean;
  nowPlaying: boolean;
  mini: boolean;
  eqOpen: boolean;
  paletteOpen: boolean;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dialog: Dialog | null;
  toasts: Toast[];
  query: string;
  dragging: string[] | null;
}

export const useUi = create<UiState>(() => ({
  route: { name: 'home' },
  back: [],
  forward: [],
  queueOpen: false,
  lyricsOpen: false,
  searchOpen: false,
  nowPlaying: false,
  mini: false,
  eqOpen: false,
  paletteOpen: false,
  menu: null,
  dialog: null,
  toasts: [],
  query: '',
  dragging: null,
}));

const get = useUi.getState;
const set = useUi.setState;

export const routeKey = (route: Route) => JSON.stringify(route);

export function go(route: Route): void {
  const { route: current, back } = get();
  set({ nowPlaying: false, queueOpen: false, menu: null });
  if (routeKey(current) === routeKey(route)) return;
  set({ route, back: [...back.slice(-50), current], forward: [] });
}

export function goBack(): void {
  const { back, forward, route } = get();
  const previous = back[back.length - 1];
  if (!previous) return;
  set({ route: previous, back: back.slice(0, -1), forward: [route, ...forward], nowPlaying: false });
}

export function goForward(): void {
  const { back, forward, route } = get();
  const next = forward[0];
  if (!next) return;
  set({ route: next, forward: forward.slice(1), back: [...back, route], nowPlaying: false });
}

export function setQuery(query: string): void {
  set({ query });
  if (query.trim()) go({ name: 'search' });
  else if (get().route.name === 'search') goBack();
}

export const toggleQueue = () => set((s) => ({ queueOpen: !s.queueOpen }));
export const toggleLyrics = () =>
  set((s) => (s.nowPlaying && s.lyricsOpen ? { lyricsOpen: false } : { nowPlaying: true, lyricsOpen: true }));
export const toggleNowPlaying = () => set((s) => ({ nowPlaying: !s.nowPlaying }));

export function setMini(mini: boolean): void {
  set({ mini, menu: null, eqOpen: false, paletteOpen: false, dialog: null });
  window.nocturne.setMiniMode(mini);
}

export function openMenu(event: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuItem[]): void {
  event.preventDefault?.();
  event.stopPropagation?.();
  set({ menu: { x: event.clientX, y: event.clientY, items } });
}

export const closeMenu = () => set({ menu: null });
export const openDialog = (dialog: Dialog) => set({ dialog, menu: null });
export const closeDialog = () => set({ dialog: null });

let toastId = 0;

export function toast(message: string, options: { kind?: Toast['kind']; action?: Toast['action'] } = {}): void {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, kind: options.kind ?? 'info', action: options.action }] }));
  setTimeout(() => dismissToast(id), options.action ? 7000 : 3600);
}

export const dismissToast = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
