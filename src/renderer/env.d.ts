import type { Api, CardApi } from '../shared/types';

declare global {
  interface Window {
    nocturne: Api;
    card: CardApi;
  }
}

export {};
