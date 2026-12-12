import fs from 'node:fs';
import path from 'node:path';
import type { HistoryTrack, PlayRecord } from '../../shared/organize';
import { cleanHistoryTrack, cleanId, cleanPlay, isRecord } from './validate';

const LIMIT = 200_000;

export class HistoryLog {
  private readonly records = new Map<string, PlayRecord>();
  private readonly songs = new Map<string, HistoryTrack>();
  private torn = false;

  constructor(private readonly file: string) {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return;
    }
    this.torn = text !== '' && !text.endsWith('\n');
    let lines = 0;
    for (const line of text.split('\n')) {
      if (!line) continue;
      lines++;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(value)) continue;
      const song = cleanId(value.m);
      if (song) {
        const track = cleanHistoryTrack(value);
        if (track) this.songs.set(song, track);
        continue;
      }
      const play = cleanPlay({ id: value.i, at: value.a, seconds: value.s });
      if (play) this.records.set(`${play.id}@${play.at}`, play);
    }
    if (lines > (this.records.size + this.songs.size) * 2 + 500) this.rewrite();
  }

  private append(line: string): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, `${this.torn ? '\n' : ''}${line}\n`);
      this.torn = false;
    } catch (error) {
      console.error('Could not record listening history', error);
    }
  }

  private static playLine = (p: PlayRecord) => JSON.stringify({ i: p.id, a: p.at, s: p.seconds });

  private rewrite(): void {
    const lines = [
      ...[...this.songs].map(([id, track]) => JSON.stringify({ m: id, ...track })),
      ...this.plays().map(HistoryLog.playLine),
    ];
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, lines.length ? `${lines.join('\n')}\n` : '');
      fs.renameSync(temp, this.file);
      this.torn = false;
    } catch (error) {
      console.error('Could not save listening history', error);
    }
  }

  log(value: unknown, track?: HistoryTrack): boolean {
    const play = cleanPlay(value);
    if (!play || play.at > Date.now() + 60_000) return false;
    if (track) {
      const known = this.songs.get(play.id);
      if (!known || JSON.stringify(known) !== JSON.stringify(track)) {
        this.songs.set(play.id, track);
        this.append(JSON.stringify({ m: play.id, ...track }));
      }
    }
    const key = `${play.id}@${play.at}`;
    if (this.records.get(key)?.seconds === play.seconds) return true;
    this.records.set(key, play);
    this.append(HistoryLog.playLine(play));
    if (this.records.size > LIMIT + 1000) {
      const keep = this.plays().slice(-LIMIT);
      this.records.clear();
      for (const p of keep) this.records.set(`${p.id}@${p.at}`, p);
      this.rewrite();
    }
    return true;
  }

  plays(): PlayRecord[] {
    return [...this.records.values()].sort((a, b) => a.at - b.at);
  }

  song(id: string): HistoryTrack | undefined {
    return this.songs.get(id);
  }

  allSongs(): Record<string, HistoryTrack> {
    return Object.fromEntries(this.songs);
  }

  replace(plays: PlayRecord[], songs: Record<string, HistoryTrack>): void {
    this.records.clear();
    this.songs.clear();
    for (const p of plays.slice(-LIMIT)) this.records.set(`${p.id}@${p.at}`, p);
    for (const [id, track] of Object.entries(songs)) this.songs.set(id, track);
    this.rewrite();
  }

  clear(): void {
    this.replace([], {});
  }
}
