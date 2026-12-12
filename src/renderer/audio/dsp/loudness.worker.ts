import { measureLoudness } from './loudness';

const scope = self as unknown as {
  onmessage: (event: MessageEvent<{ channels: Float32Array[]; sampleRate: number }>) => void;
  postMessage(message: unknown): void;
};

scope.onmessage = (event) => scope.postMessage(measureLoudness(event.data.channels, event.data.sampleRate));
