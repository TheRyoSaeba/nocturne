import { analyse } from './features';

export interface WorkerJob {
  channels: Float32Array<ArrayBuffer>[];
  rate: number;
}

self.onmessage = (event: MessageEvent<WorkerJob>) => {
  const { channels, rate } = event.data;
  const [mono, ...rest] = channels;
  for (const other of rest) for (let i = 0; i < mono.length; i++) mono[i] += other[i];
  if (rest.length) for (let i = 0; i < mono.length; i++) mono[i] /= channels.length;
  self.postMessage(analyse(mono, rate));
};
