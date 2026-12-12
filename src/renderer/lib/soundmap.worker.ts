import { layout, type Placed } from './soundmap';

self.onmessage = (event: MessageEvent<Placed[]>) => {
  self.postMessage(layout(event.data));
};
