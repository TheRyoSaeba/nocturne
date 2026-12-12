import { DLNA_FEATURES } from './mediaServer';
import type { Media } from './transport';
import { escapeXml } from './xml';

export function upnpTime(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

export function parseUpnpTime(value: string): number | null {
  const match = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)/.exec(value.trim());
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

export function didl(media: Media): string {
  const tag = (name: string, value: string) => (value ? `<${name}>${escapeXml(value)}</${name}>` : '');
  const art = media.artUrl
    ? `<upnp:albumArtURI${media.artMime === 'image/jpeg' ? ' dlna:profileID="JPEG_TN"' : ''}>${escapeXml(media.artUrl)}</upnp:albumArtURI>`
    : '';
  const duration = media.duration > 0 ? ` duration="${upnpTime(media.duration)}.000"` : '';
  return (
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/"'
    + ' xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/">'
    + '<item id="0" parentID="-1" restricted="1">'
    + tag('dc:title', media.title || 'Unknown')
    + tag('dc:creator', media.artist)
    + tag('upnp:artist', media.artist)
    + tag('upnp:album', media.album)
    + art
    + '<upnp:class>object.item.audioItem.musicTrack</upnp:class>'
    + `<res protocolInfo="http-get:*:${escapeXml(media.mime)}:${DLNA_FEATURES}" size="${media.size}"${duration}>${escapeXml(media.url)}</res>`
    + '</item></DIDL-Lite>'
  );
}
