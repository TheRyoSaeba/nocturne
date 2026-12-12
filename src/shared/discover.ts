export const REMOTE = 'net~';
export const isRemoteId = (id: string | null | undefined): id is string => Boolean(id?.startsWith(REMOTE));
export const remoteId = (key: string) => `${REMOTE}${key}`;
export const remoteKey = (id: string) => id.slice(REMOTE.length).split('?')[0];

export type Source = 'radio' | 'apple' | 'audius' | 'archive';
export type ItemKind = 'station' | 'song' | 'playlist' | 'concert';
export type PlayMode = 'live' | 'preview' | 'full' | 'list';

export interface DiscoverItem {
  key: string;
  kind: ItemKind;
  source: Source;
  play: PlayMode;
  title: string;
  subtitle: string;
  art: boolean;
  duration?: number;
  rank?: number;
  album?: string;
  country?: string;
  tags?: string[];
  bitrate?: number;
  codec?: string;
  date?: string;
  count?: number;
}

export type Trouble = 'offline' | 'timeout' | 'gone' | 'format' | 'blocked';

export interface Listing {
  items: DiscoverItem[];
  trouble: Trouble | null;
}

export interface CollectionListing extends Listing {
  item: DiscoverItem | null;
}

export interface SearchListing {
  stations: DiscoverItem[];
  songs: DiscoverItem[];
  playlists: DiscoverItem[];
  concerts: DiscoverItem[];
  trouble: Trouble | null;
  partial: boolean;
}

export type StationOrder = 'popular' | 'rising' | 'loved';
export type Period = 'week' | 'month' | 'allTime';
export type ConcertOrder = 'popular' | 'new' | 'classic';

export interface Shelf {
  saved: DiscoverItem[];
  recent: DiscoverItem[];
}

export type StreamEvent =
  | { key: string; type: 'title'; title: string }
  | { key: string; type: 'reconnecting' }
  | { key: string; type: 'live' };

export type OpenTarget = 'spotify' | 'apple' | 'youtube' | 'source';
export type AboutLink = 'radio' | 'apple' | 'audius' | 'audius-terms' | 'audius-privacy' | 'archive';

export interface DiscoverApi {
  charts(country: string, genre: string): Promise<Listing>;
  stations(genre: string, country: string, order: StationOrder): Promise<Listing>;
  trending(genre: string, period: Period): Promise<Listing>;
  playlists(genre: string, period: Period): Promise<Listing>;
  concerts(order: ConcertOrder): Promise<Listing>;
  search(words: string, country: string): Promise<SearchListing>;
  collection(key: string): Promise<CollectionListing>;
  shelf(): Promise<Shelf>;
  setSaved(key: string, saved: boolean): Promise<Shelf>;
  played(key: string): Promise<Shelf>;
  forget(key: string | null): Promise<Shelf>;
  why(key: string): Promise<Trouble | null>;
  release(key: string): void;
  open(key: string, where: OpenTarget): void;
  about(link: AboutLink): void;
  onStream(callback: (event: StreamEvent) => void): () => void;
}

export interface Genre {
  id: string;
  label: string;
  hue: number;
  apple?: number;
  radio?: string;
  audius?: string;
}

export const GENRES: Genre[] = [
  { id: 'all', label: 'Everything', hue: 262 },
  { id: 'pop', label: 'Pop', hue: 325, apple: 14, radio: 'pop', audius: 'Pop' },
  { id: 'rock', label: 'Rock', hue: 8, apple: 21, radio: 'rock', audius: 'Rock' },
  { id: 'hiphop', label: 'Hip-hop', hue: 36, apple: 18, radio: 'hip', audius: 'Hip-Hop/Rap' },
  { id: 'rnb', label: 'R&B', hue: 280, apple: 15, radio: 'rnb', audius: 'R&B/Soul' },
  { id: 'dance', label: 'Dance', hue: 190, apple: 17, radio: 'dance', audius: 'House' },
  { id: 'electronic', label: 'Electronic', hue: 215, apple: 7, radio: 'electronic', audius: 'Electronic' },
  { id: 'indie', label: 'Indie', hue: 150, apple: 20, radio: 'indie', audius: 'Alternative' },
  { id: 'latin', label: 'Latin', hue: 16, apple: 12, radio: 'latin', audius: 'Latin' },
  { id: 'country', label: 'Country', hue: 44, apple: 6, radio: 'country', audius: 'Country' },
  { id: 'jazz', label: 'Jazz', hue: 232, apple: 11, radio: 'jazz', audius: 'Jazz' },
  { id: 'classical', label: 'Classical', hue: 52, apple: 5, radio: 'classical', audius: 'Classical' },
  { id: 'metal', label: 'Metal', hue: 355, apple: 1153, radio: 'metal', audius: 'Metal' },
  { id: 'reggae', label: 'Reggae', hue: 115, apple: 24, radio: 'reggae', audius: 'Reggae' },
  { id: 'kpop', label: 'K-pop', hue: 300, apple: 51, radio: 'k-pop' },
  { id: 'blues', label: 'Blues', hue: 205, apple: 2, radio: 'blues', audius: 'Blues' },
  { id: 'ambient', label: 'Ambient', hue: 172, radio: 'ambient', audius: 'Ambient' },
  { id: 'lofi', label: 'Lo-fi', hue: 250, radio: 'lofi', audius: 'Lo-Fi' },
  { id: 'oldies', label: 'Oldies', hue: 28, radio: 'oldies' },
  { id: 'news', label: 'News', hue: 222, radio: 'news' },
];

export const genreById = (id: string): Genre => GENRES.find((g) => g.id === id) ?? GENRES[0];

export const COUNTRIES = [
  'US', 'GB', 'DE', 'FR', 'CA', 'AU', 'JP', 'BR', 'MX', 'ES', 'IT', 'NL', 'IN', 'KR', 'SE', 'NO', 'DK', 'FI', 'PL', 'PT',
  'IE', 'BE', 'CH', 'AT', 'GR', 'TR', 'CZ', 'HU', 'RO', 'UA', 'RU', 'CN', 'TW', 'HK', 'ID', 'PH', 'TH', 'VN', 'MY', 'SG',
  'NZ', 'ZA', 'NG', 'KE', 'GH', 'EG', 'MA', 'IL', 'AE', 'SA', 'AR', 'CL', 'CO', 'PE', 'VE', 'UY', 'DO', 'JM', 'CU', 'PR',
  'IS', 'HR', 'RS', 'BG', 'SK', 'SI', 'EE', 'LV', 'LT', 'PK', 'BD', 'LK', 'NP', 'TZ', 'UG', 'SN', 'CI', 'EC', 'BO', 'PY',
  'CR', 'PA', 'GT', 'TT',
];
