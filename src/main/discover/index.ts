import { net as electronNet, shell } from 'electron';
import { createNet } from './net';
import { createDiscover, type Discover, type DiscoverHost } from './service';

let discover: Discover | null = null;

export function registerDiscover(host: Omit<DiscoverHost, 'net' | 'openExternal'>): Discover {
  discover = createDiscover({
    ...host,
    net: createNet({ isOnline: () => electronNet.isOnline() }),
    openExternal: (url) => void shell.openExternal(url),
  });
  return discover;
}

const missing = () => new Response(null, { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });

export const remoteMedia = (id: string, request: Request) => discover?.media(id, request) ?? missing();
export const remoteArt = (id: string) => discover?.picture(id) ?? missing();
