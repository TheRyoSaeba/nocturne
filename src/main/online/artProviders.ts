import type { ArtProviderId } from '../../shared/online';
import type { Http } from './http';

export interface ArtHit {
  provider: ArtProviderId;
  title: string;
  artist: string;
  thumb: string;
  full: string[];
}

export interface AlbumWanted {
  album: string;
  artist: string;
  text?: string;
}

export interface ArtProvider {
  id: ArtProviderId;
  albums(wanted: AlbumWanted, signal?: AbortSignal): Promise<ArtHit[]>;
  artists?(name: string, signal?: AbortSignal): Promise<ArtHit[]>;
}

const HOSTS = ['mzstatic.com', 'dzcdn.net', 'deezer.com', 'coverartarchive.org', 'archive.org'];

export const artHost = (host: string) => HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

const enc = encodeURIComponent;

export interface ItunesSearch {
  results?: { artistName?: string; collectionName?: string; artworkUrl100?: string }[];
}

export function itunesHits(data: ItunesSearch | null): ArtHit[] {
  return (data?.results ?? []).filter((r) => r.artworkUrl100).map((r) => {
    const at = (size: number) => r.artworkUrl100!.replace(/\/\d+x\d+bb(?=\.\w+$)/, `/${size}x${size}bb`);
    return {
      provider: 'itunes' as const,
      title: r.collectionName ?? '',
      artist: r.artistName ?? '',
      thumb: at(300),
      full: [at(1400), r.artworkUrl100!],
    };
  });
}

export function itunes(http: Http): ArtProvider {
  return {
    id: 'itunes',
    async albums(wanted, signal) {
      const term = wanted.text ?? `${wanted.artist} ${wanted.album}`.trim();
      return itunesHits(await http.json<ItunesSearch>(
        `https://itunes.apple.com/search?term=${enc(term)}&media=music&entity=album&limit=12`, { signal },
      ));
    },
  };
}

export interface DeezerAlbums {
  data?: { title?: string; artist?: { name?: string }; cover_medium?: string; cover_xl?: string }[];
  error?: { message?: string };
}

export interface DeezerArtists {
  data?: { name?: string; picture_medium?: string; picture_xl?: string }[];
  error?: { message?: string };
}

const checked = <T extends { error?: { message?: string } }>(data: T | null): T | null => {
  if (data?.error) throw new Error(data.error.message ?? 'Deezer error');
  return data;
};

const real = (url: string | undefined): url is string => Boolean(url && !/\/images\/(artist|cover)\/\//.test(url));

export function deezerAlbumHits(data: DeezerAlbums | null): ArtHit[] {
  return (data?.data ?? []).filter((r) => real(r.cover_xl) && real(r.cover_medium)).map((r) => ({
    provider: 'deezer' as const,
    title: r.title ?? '',
    artist: r.artist?.name ?? '',
    thumb: r.cover_medium!,
    full: [r.cover_xl!],
  }));
}

export function deezerArtistHits(data: DeezerArtists | null): ArtHit[] {
  return (data?.data ?? []).filter((r) => real(r.picture_xl) && real(r.picture_medium)).map((r) => ({
    provider: 'deezer' as const,
    title: r.name ?? '',
    artist: r.name ?? '',
    thumb: r.picture_medium!,
    full: [r.picture_xl!],
  }));
}

export function deezer(http: Http): ArtProvider {
  const search = async <T extends { error?: { message?: string } }>(kind: 'album' | 'artist', q: string, signal?: AbortSignal) =>
    checked(await http.json<T>(`https://api.deezer.com/search/${kind}?q=${enc(q)}&limit=12`, { signal }));
  const quoted = (text: string) => `"${text.replace(/"/g, ' ')}"`;
  return {
    id: 'deezer',
    async albums(wanted, signal) {
      if (wanted.text) return deezerAlbumHits(await search<DeezerAlbums>('album', wanted.text, signal));
      const fields = `${wanted.artist ? `artist:${quoted(wanted.artist)} ` : ''}album:${quoted(wanted.album)}`;
      const exact = deezerAlbumHits(await search<DeezerAlbums>('album', fields, signal));
      if (exact.length) return exact;
      return deezerAlbumHits(await search<DeezerAlbums>('album', `${wanted.artist} ${wanted.album}`.trim(), signal));
    },
    async artists(name, signal) {
      return deezerArtistHits(await search<DeezerArtists>('artist', name, signal));
    },
  };
}

export interface MusicBrainzGroups {
  'release-groups'?: { id: string; title?: string; 'artist-credit'?: { name?: string; joinphrase?: string }[] }[];
}

export function musicbrainzHits(data: MusicBrainzGroups | null): ArtHit[] {
  return (data?.['release-groups'] ?? []).filter((g) => /^[0-9a-f-]{36}$/i.test(g.id)).map((g) => {
    const base = `https://coverartarchive.org/release-group/${g.id}`;
    return {
      provider: 'musicbrainz' as const,
      title: g.title ?? '',
      artist: (g['artist-credit'] ?? []).map((c) => `${c.name ?? ''}${c.joinphrase ?? ''}`).join(''),
      thumb: `${base}/front-250`,
      full: [`${base}/front-1200`, `${base}/front`],
    };
  });
}

const lucene = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`;

export function musicbrainz(http: Http): ArtProvider {
  return {
    id: 'musicbrainz',
    async albums(wanted, signal) {
      const q = wanted.text ?? `releasegroup:${lucene(wanted.album)}${wanted.artist ? ` AND artist:${lucene(wanted.artist)}` : ''}`;
      const url = `https://musicbrainz.org/ws/2/release-group?query=${enc(q)}&fmt=json&limit=6`;
      const data = await http.json<MusicBrainzGroups>(url, { signal })
        .catch(() => http.json<MusicBrainzGroups>(url, { signal }));
      return musicbrainzHits(data);
    },
  };
}

export const createArtProviders = (http: Http): Record<ArtProviderId, ArtProvider> => ({
  itunes: itunes(http),
  deezer: deezer(http),
  musicbrainz: musicbrainz(http),
});
