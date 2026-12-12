import dgram from 'node:dgram';
import os from 'node:os';

export interface LanAddress {
  address: string;
  netmask: string;
  name: string;
  score: number;
}

const VIRTUAL = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|tailscale|zerotier|wireguard|openvpn|vpn|\btap\b|\btun\d*\b|bluetooth|loopback|pseudo|npcap|radmin|hamachi/i;

const toNumber = (ip: string) => ip.split('.').reduce((n, part) => (n * 256 + Number(part)) >>> 0, 0);

const sameSubnet = (a: string, b: string, netmask: string) =>
  ((toNumber(a) & toNumber(netmask)) >>> 0) === ((toNumber(b) & toNumber(netmask)) >>> 0);

export function isPrivate(address: string): boolean {
  const ip = address.replace(/^::ffff:/i, '');
  if (ip === '::1') return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip);
  if (!match) return /^f[cd][0-9a-f]{2}:|^fe80:/i.test(ip);
  const a = Number(match[1]);
  const b = Number(match[2]);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

export function lanAddresses(interfaces = os.networkInterfaces()): LanAddress[] {
  const found: LanAddress[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const info of list ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      let score = 0;
      if (info.address.startsWith('192.168.')) score = 40;
      else if (info.address.startsWith('10.')) score = 30;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(info.address)) score = 20;
      else if (info.address.startsWith('169.254.')) score = -60;
      else score = -20;
      if (VIRTUAL.test(name)) score -= 50;
      else if (/wi-?fi|wlan|ethernet/i.test(name)) score += 5;
      found.push({ address: info.address, netmask: info.netmask, name, score });
    }
  }
  return found.sort((a, b) => b.score - a.score);
}

export function routeSource(target: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const done = (value: string | null) => {
      try { socket.close(); } catch { }
      resolve(value);
    };
    socket.once('error', () => done(null));
    try {
      socket.connect(9, target, () => {
        const { address } = socket.address();
        done(address && address !== '0.0.0.0' ? address : null);
      });
    } catch {
      done(null);
    }
  });
}

export async function addressFor(host: string): Promise<string> {
  if (host === 'localhost' || host.startsWith('127.')) return '127.0.0.1';
  const local = lanAddresses();
  const neighbour = local.find((a) => sameSubnet(a.address, host, a.netmask));
  if (neighbour) return neighbour.address;
  return (await routeSource(host)) ?? local[0]?.address ?? '127.0.0.1';
}

export async function bestAddress(): Promise<string | null> {
  const local = lanAddresses();
  const routed = await routeSource('192.0.2.1');
  const preferred = local.find((a) => a.address === routed);
  if (preferred && preferred.score > 0) return preferred.address;
  return local[0]?.address ?? null;
}
