export interface SlicePlan {
  kind: 'wav' | 'mp3';
  dataStart: number;
  dataEnd: number;
  bytesPerSecond: number;
  align: number;
  format?: Uint8Array;
}

export type ReadBytes = (from: number, to: number) => Promise<Uint8Array>;

const text = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);

async function planWav(read: ReadBytes, size: number): Promise<SlicePlan | null> {
  const head = await read(0, Math.min(size, 65_536));
  if (text(head, 0, 4) !== 'RIFF' || text(head, 8, 4) !== 'WAVE') return null;
  let at = 12;
  let format: Uint8Array | undefined;
  while (at + 8 <= head.length) {
    const id = text(head, at, 4);
    const length = u32le(head, at + 4);
    if (id === 'fmt ') format = head.slice(at + 8, at + 8 + length);
    else if (id === 'data') {
      if (!format || format.length < 16) return null;
      const tag = u16le(format, 0);
      if (tag !== 1 && tag !== 3 && tag !== 0xfffe) return null;
      const bytesPerSecond = u32le(format, 8);
      const align = u16le(format, 12);
      if (!bytesPerSecond || !align) return null;
      const dataStart = at + 8;
      return { kind: 'wav', dataStart, dataEnd: Math.min(size, dataStart + (length || size)), bytesPerSecond, align, format };
    }
    at += 8 + length + (length % 2);
  }
  return null;
}

const BITRATES: Record<number, number[]> = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = [44100, 48000, 32000];

interface Frame { bitrate: number; sampleRate: number; length: number }

function frameAt(b: Uint8Array, i: number): Frame | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[i + 1] >> 3) & 3;
  const layer = (b[i + 1] >> 1) & 3;
  if (version === 1 || layer !== 1) return null;
  const table = BITRATES[version === 3 ? 1 : 2];
  const bitrate = table[b[i + 2] >> 4];
  const base = RATES[(b[i + 2] >> 2) & 3];
  if (!bitrate || !base) return null;
  const sampleRate = version === 3 ? base : version === 2 ? base / 2 : base / 4;
  const padding = (b[i + 2] >> 1) & 1;
  const length = Math.floor(((version === 3 ? 144 : 72) * bitrate * 1000) / sampleRate) + padding;
  return { bitrate, sampleRate, length };
}

function steadyBitrate(b: Uint8Array, frames = 24): number | null {
  for (let start = 0; start < Math.min(b.length, 4096); start++) {
    const first = frameAt(b, start);
    if (!first) continue;
    let at = start;
    let count = 0;
    while (count < frames) {
      const frame = frameAt(b, at);
      if (!frame) break;
      if (frame.bitrate !== first.bitrate || frame.sampleRate !== first.sampleRate) return null;
      at += frame.length;
      count++;
    }
    if (count >= Math.min(frames, 8)) return first.bitrate;
  }
  return null;
}

async function planMp3(read: ReadBytes, size: number, duration: number): Promise<SlicePlan | null> {
  const start = await read(0, 10);
  let dataStart = 0;
  if (text(start, 0, 3) === 'ID3') {
    dataStart = 10 + ((start[6] << 21) | (start[7] << 14) | (start[8] << 7) | start[9]) + (start[5] & 0x10 ? 10 : 0);
  }
  const head = await read(dataStart, Math.min(size, dataStart + 32_768));
  const bitrate = steadyBitrate(head);
  if (!bitrate) return null;
  if (text(head, 0, Math.min(head.length, 400)).includes('Xing')) return null;
  for (const part of [0.5, 0.9]) {
    const from = dataStart + Math.floor((size - dataStart) * part);
    if (steadyBitrate(await read(from, Math.min(size, from + 32_768))) !== bitrate) return null;
  }
  const bytesPerSecond = (bitrate * 1000) / 8;
  if (duration && Math.abs((size - dataStart) / bytesPerSecond - duration) > Math.max(2, duration * 0.005)) return null;
  return { kind: 'mp3', dataStart, dataEnd: size, bytesPerSecond, align: 1 };
}

export function planSlices(ext: string, read: ReadBytes, size: number, duration: number): Promise<SlicePlan | null> {
  const kind = ext.toLowerCase().replace('.', '');
  if (kind === 'wav') return planWav(read, size);
  if (kind === 'mp3') return planMp3(read, size, duration);
  return Promise.resolve(null);
}

export async function cutSlice(plan: SlicePlan, read: ReadBytes, from: number, to: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; start: number }> {
  const snap = (seconds: number) => {
    const offset = Math.max(0, seconds) * plan.bytesPerSecond;
    return Math.min(plan.dataEnd, plan.dataStart + Math.floor(offset / plan.align) * plan.align);
  };
  const a = snap(from);
  const body = await read(a, snap(to));
  const start = (a - plan.dataStart) / plan.bytesPerSecond;
  if (plan.kind !== 'wav') return { bytes: new Uint8Array(body), start };
  const format = plan.format!;
  const out = new Uint8Array(12 + 8 + format.length + 8 + body.length);
  const view = new DataView(out.buffer);
  const tag = (at: number, name: string) => [...name].forEach((c, i) => { out[at + i] = c.charCodeAt(0); });
  tag(0, 'RIFF');
  view.setUint32(4, out.length - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, format.length, true);
  out.set(format, 20);
  const data = 20 + format.length;
  tag(data, 'data');
  view.setUint32(data + 4, body.length, true);
  out.set(body, data + 8);
  return { bytes: out, start };
}
