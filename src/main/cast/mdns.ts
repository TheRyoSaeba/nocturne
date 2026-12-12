import { EventEmitter } from 'node:events';
import { lanAddresses } from './net';

export interface CastService {
  id: string;
  name: string;
  model: string;
  host: string;
  port: number;
}

interface Found {
  fqdn: string;
  name: string;
  port: number;
  addresses?: string[];
  referer?: { address: string };
  txt?: Record<string, string | undefined>;
}

export function describeService(found: Found): CastService | null {
  const host = found.addresses?.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)) ?? found.referer?.address;
  if (!host || !found.port) return null;
  return {
    id: found.txt?.id || found.fqdn,
    name: (found.txt?.fn || found.name).slice(0, 80),
    model: (found.txt?.md || '').slice(0, 80),
    host,
    port: found.port,
  };
}

interface Browsing {
  destroy(): void;
  update(): void;
  mdns: EventEmitter;
}

export class CastScanner extends EventEmitter<{ found: [CastService]; lost: [string] }> {
  private browsing: Browsing[] = [];
  private repeat: NodeJS.Timeout | null = null;

  get running(): boolean {
    return this.repeat !== null;
  }

  start(): void {
    if (this.running) return;
    const { Bonjour } = require('bonjour-service');
    const ignore = () => {};
    for (const { address } of lanAddresses()) {
      try {
        const bonjour = new Bonjour({ interface: address, bind: '0.0.0.0' }, ignore);
        bonjour.server.mdns.on('error', ignore);
        bonjour.server.mdns.on('warning', ignore);
        const browser = bonjour.find({ type: 'googlecast' });
        browser.on('up', (found: Found) => {
          const service = describeService(found);
          if (service) this.emit('found', service);
        });
        browser.on('down', (found: Found) => this.emit('lost', found.txt?.id || found.fqdn));
        this.browsing.push({
          mdns: bonjour.server.mdns,
          destroy: () => { browser.stop(); bonjour.destroy(); },
          update: () => browser.update(),
        });
      } catch (error) {
        console.error('mDNS is unavailable on', address, (error as Error).message);
      }
    }
    this.repeat = setInterval(() => {
      for (const each of this.browsing) each.update();
    }, 7000);
  }

  stop(): void {
    if (this.repeat) clearInterval(this.repeat);
    this.repeat = null;
    for (const each of this.browsing) {
      try { each.destroy(); } catch { }
    }
    this.browsing = [];
  }
}
