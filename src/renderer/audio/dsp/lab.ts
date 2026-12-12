import { create } from 'zustand';

export type LabTab = 'sound' | 'eq' | 'space' | 'karaoke' | 'path' | 'meters';

interface LabState {
  open: boolean;
  tab: LabTab;
  compare: boolean;
  advanced: boolean | null;
  paste: string | null;
}

export const useAudioLab = create<LabState>(() => ({ open: false, tab: 'sound', compare: false, advanced: null, paste: null }));

export const openAudioLab = (tab?: LabTab): void => useAudioLab.setState((s) => ({ open: true, tab: tab ?? s.tab }));

export const closeAudioLab = (): void => useAudioLab.setState({ open: false, compare: false, paste: null });
