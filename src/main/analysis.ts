import { spawn } from 'node:child_process';
import os from 'node:os';
import { ANALYSIS_MAX_SECONDS, ANALYSIS_RATE } from '../shared/analysis';
import type { Track } from '../shared/types';
import { findFfmpeg } from './transcode';

export interface AnalysisHost {
  handle: <A extends unknown[], R>(channel: string, fn: (...args: A) => R) => void;
  get(id: string): Track | undefined;
}

const LIMIT = ANALYSIS_MAX_SECONDS * ANALYSIS_RATE * 4;

async function decode(track: Track): Promise<Uint8Array | null> {
  const binary = await findFfmpeg();
  if (!binary) return null;
  return new Promise((resolve) => {
    const child = spawn(
      binary,
      ['-v', 'error', '-nostdin', '-i', track.path, '-vn', '-ac', '1', '-ar', String(ANALYSIS_RATE), '-f', 'f32le', 'pipe:1'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 120_000 },
    );
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
    }
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > LIMIT) child.kill();
      else chunks.push(chunk);
    });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 && size >= 4 ? Buffer.concat(chunks, size - (size % 4)) : null));
  });
}

export function registerAnalysis({ handle, get }: AnalysisHost): void {
  handle('analysis:decode', (id: string) => {
    const track = get(id);
    return track && track.playable === 'transcode' ? decode(track) : null;
  });
}
