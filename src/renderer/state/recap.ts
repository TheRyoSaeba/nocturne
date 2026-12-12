import { create } from 'zustand';
import type { Period } from '../../shared/recap';
import { useUi } from './ui';

interface RecapState {
  open: boolean;
  period: Period | null;
}

export const useRecap = create<RecapState>(() => ({ open: false, period: null }));

export function openRecap(period: Period | null = null): void {
  useUi.setState({ menu: null, paletteOpen: false });
  useRecap.setState({ open: true, period });
}

export const closeRecap = () => useRecap.setState({ open: false });
