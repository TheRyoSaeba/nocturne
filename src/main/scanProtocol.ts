import type { ParsedTrack } from './metadata';

export interface ScanRequest {
  folders: string[];
  known: { path: string; size: number; mtime: number }[];
  artDir: string;
  full: boolean;
}

export type ScanMessage =
  | { type: 'progress'; found: number; processed: number; current: string }
  | { type: 'batch'; tracks: ParsedTrack[] }
  | { type: 'done'; seen: string[]; unavailable: string[]; errors: number }
  | { type: 'failed'; message: string };
