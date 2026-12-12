export interface BeatGrid {
  bpm: number;
  time: number;
  confidence: number;
}

export interface TrackFeatures {
  duration: number;
  start: number;
  end: number;
  head: number;
  tail: number;
  loudness: number;
  bpm: number;
  confidence: number;
  intro: BeatGrid | null;
  outro: BeatGrid | null;
  brightness: number;
  onsetRate: number;
  energy: number;
}

export interface AnalysisApi {
  decode(trackId: string): Promise<Uint8Array | null>;
}

export const ANALYSIS_RATE = 22050;
export const ANALYSIS_MAX_SECONDS = 20 * 60;
