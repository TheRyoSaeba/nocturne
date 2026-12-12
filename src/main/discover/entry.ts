import { createHash } from 'node:crypto';
import type { DiscoverItem, ItemKind, Source } from '../../shared/discover';

export interface Ref {
  id: string;
  stream?: string;
  art?: string;
  spares?: string[];
  page?: string;
  store?: string;
}

export interface Entry {
  item: DiscoverItem;
  ref: Ref;
}

export const keyOf = (source: Source, kind: ItemKind, id: string) =>
  createHash('sha1').update(`${source}:${kind}:${id}`).digest('hex').slice(0, 24);

export function tidy(value: unknown, max = 160): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function webAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2000 || !/^https?:\/\//i.test(value)) return undefined;
  return value;
}

export function entry(
  source: Source,
  kind: ItemKind,
  ref: Ref,
  item: Omit<DiscoverItem, 'key' | 'kind' | 'source' | 'art'>,
): Entry {
  return { item: { ...item, key: keyOf(source, kind, ref.id), kind, source, art: Boolean(ref.art) }, ref };
}
