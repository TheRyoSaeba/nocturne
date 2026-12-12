import { isRemoteId, type PlayMode } from '../../shared/discover';
import type { MenuItem } from '../state/ui';

export { isRemoteId };

const modes = new Map<string, PlayMode>();
export const setRemoteMode = (id: string, mode: PlayMode): void => { modes.set(id, mode); };
export const isLiveId = (id: string | null | undefined): boolean => Boolean(id) && modes.get(id!) === 'live';

export interface RemoteHooks {
  stats(id: string, patch: { favorite?: boolean }): void;
  failed(id: string, skip: () => void): void;
  ended(id: string | null): boolean;
  castBlocked(retry: () => void): void;
  menu(ids: string[], extra: MenuItem[], onPlay?: () => void): MenuItem[];
  announce(): void;
}

export const remoteHooks: RemoteHooks = {
  stats: () => {},
  failed: (_id, skip) => skip(),
  ended: () => false,
  castBlocked: () => {},
  menu: (_ids, extra) => extra,
  announce: () => {},
};
