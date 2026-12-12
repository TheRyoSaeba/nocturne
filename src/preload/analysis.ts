import { ipcRenderer } from 'electron';
import type { AnalysisApi } from '../shared/analysis';

export const analysisApi: AnalysisApi = {
  decode: (id) => ipcRenderer.invoke('analysis:decode', id),
};
