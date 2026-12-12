import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { request } from './http';
import { isPrivate, lanAddresses } from './net';
import { childText, find, findAll, parseXml, textOf, type XmlNode } from './xml';

const GROUP = '239.255.255.250';
const PORT = 1900;
const TARGETS = ['urn:schemas-upnp-org:device:MediaRenderer:1', 'urn:schemas-upnp-org:service:AVTransport:1'];

export interface UpnpService {
  type: string;
  controlUrl: string;
  scpdUrl: string | null;
}

export interface Renderer {
  id: string;
  name: string;
  model: string;
  host: string;
  avTransport: UpnpService;
  rendering: UpnpService | null;
  connection: UpnpService | null;
}

export function parseDescription(xml: string, location: string): Renderer | null {
  const root = parseXml(xml);
  const base = textOf(root, 'URLBase') || location;
  const host = new URL(location).hostname;

  const servicesOf = (device: XmlNode) =>
    findAll({ ...device, children: device.children.filter((c) => c.name === 'serviceList') }, 'service');
  const serviceOf = (device: XmlNode, kind: string): UpnpService | null => {
    for (const service of servicesOf(device)) {
      const type = childText(service, 'serviceType');
      if (!type.includes(`:service:${kind}:`)) continue;
      const resolve = (value: string) => {
        if (!value) return null;
        const url = new URL(value, base);
        return url.protocol === 'http:' && url.hostname === host ? url.href : null;
      };
      const controlUrl = resolve(childText(service, 'controlURL'));
      if (controlUrl) return { type, controlUrl, scpdUrl: resolve(childText(service, 'SCPDURL')) };
    }
    return null;
  };

  const devices = findAll(root, 'device');
  const device = devices.find((d) => serviceOf(d, 'AVTransport'));
  if (!device) return null;
  const top = devices[0];
  const id = childText(device, 'UDN') || childText(top, 'UDN') || location;
  const name = childText(top, 'roomName') || childText(device, 'friendlyName') || childText(top, 'friendlyName') || host;
  return {
    id,
    name: name.slice(0, 80),
    model: (childText(device, 'modelName') || childText(top, 'modelName') || find(top, 'manufacturer')?.text.trim() || '').slice(0, 80),
    host,
    avTransport: serviceOf(device, 'AVTransport')!,
    rendering: serviceOf(device, 'RenderingControl'),
    connection: serviceOf(device, 'ConnectionManager'),
  };
}

export async function describeRenderer(location: string): Promise<Renderer | null> {
  const url = new URL(location);
  if (url.protocol !== 'http:' || !isPrivate(url.hostname)) return null;
  const reply = await request(url.href, { timeout: 4000 });
  return reply.status === 200 ? parseDescription(reply.body, url.href) : null;
}

export function parseSsdp(message: string): Record<string, string> | null {
  const [status, ...lines] = message.split(/\r?\n/);
  if (!/^HTTP\/1\.\d 200/i.test(status) && !/^NOTIFY /i.test(status)) return null;
  const headers: Record<string, string> = {};
  for (const line of lines) {
    const at = line.indexOf(':');
    if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return headers;
}

export interface SsdpOptions {
  target?: { address: string; port: number };
  interval?: number;
  describe?: (location: string) => Promise<Renderer | null>;
}

export class SsdpScanner extends EventEmitter<{ found: [Renderer]; lost: [string] }> {
  private sockets: dgram.Socket[] = [];
  private timers: NodeJS.Timeout[] = [];
  private repeat: NodeJS.Timeout | null = null;
  private readonly seen = new Map<string, { id: string | null; last: number }>();
  private round = 0;

  constructor(private readonly options: SsdpOptions = {}) {
    super();
  }

  get running(): boolean {
    return this.repeat !== null;
  }

  start(): void {
    if (this.running) return;
    const { target, interval = 8000 } = this.options;
    const addresses = target ? [target.address.startsWith('127.') ? '127.0.0.1' : '0.0.0.0'] : lanAddresses().map((a) => a.address);
    for (const address of addresses) {
      const socket = dgram.createSocket('udp4');
      socket.on('error', () => {
        try { socket.close(); } catch { }
        this.sockets = this.sockets.filter((s) => s !== socket);
      });
      socket.on('message', (data, from) => this.receive(data.toString('utf8'), from.address));
      socket.bind(0, address, () => {
        if (!target) {
          try {
            socket.setMulticastInterface(address);
            socket.setMulticastTTL(4);
          } catch { }
        }
        this.search(socket);
      });
      this.sockets.push(socket);
    }
    this.repeat = setInterval(() => {
      this.round++;
      this.expire();
      this.timers = [];
      for (const socket of this.sockets) this.search(socket);
    }, interval);
  }

  stop(): void {
    if (this.repeat) clearInterval(this.repeat);
    this.repeat = null;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    for (const socket of this.sockets) {
      try { socket.close(); } catch { }
    }
    this.sockets = [];
    this.seen.clear();
  }

  private search(socket: dgram.Socket): void {
    const { address, port } = this.options.target ?? { address: GROUP, port: PORT };
    TARGETS.forEach((target, i) => {
      const message = [
        'M-SEARCH * HTTP/1.1', `HOST: ${GROUP}:${PORT}`, 'MAN: "ssdp:discover"', 'MX: 2', `ST: ${target}`, '', '',
      ].join('\r\n');
      for (const delay of [i * 40, 450 + i * 40]) {
        this.timers.push(setTimeout(() => {
          if (this.sockets.includes(socket)) socket.send(message, port, address, () => {});
        }, delay));
      }
    });
  }

  private receive(message: string, from: string): void {
    const headers = parseSsdp(message);
    const location = headers?.location;
    if (!location || !isPrivate(from)) return;
    const known = this.seen.get(location);
    if (known) {
      known.last = this.round;
      return;
    }
    const entry = { id: null as string | null, last: this.round };
    this.seen.set(location, entry);
    const describe = this.options.describe ?? describeRenderer;
    void describe(location).then((renderer) => {
      if (!renderer || !this.running || this.seen.get(location) !== entry) return;
      entry.id = renderer.id;
      this.emit('found', renderer);
    }, () => {
      this.seen.delete(location);
    });
  }

  private expire(): void {
    for (const [location, entry] of this.seen) {
      if (this.round - entry.last <= 3) continue;
      this.seen.delete(location);
      if (entry.id && ![...this.seen.values()].some((other) => other.id === entry.id)) this.emit('lost', entry.id);
    }
  }
}
