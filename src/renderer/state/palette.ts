import { create } from 'zustand';
import { DEFAULT_PALETTE, type Palette } from '../lib/color';

export const usePalette = create<{ palette: Palette }>(() => ({ palette: DEFAULT_PALETTE }));
