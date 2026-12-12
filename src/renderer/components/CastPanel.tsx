import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Cast, Check, Copy, LoaderCircle, MonitorSpeaker, Power, QrCode, RotateCw, ShieldCheck, Smartphone, Speaker,
  TriangleAlert, Tv, Volume1, Volume2, VolumeX, Wifi, WifiOff, X,
} from 'lucide-react';
import type { CastDevice } from '../../shared/cast';
import {
  closeCast, connectTo, disconnectCast, dismissProblem, openCast, setRemoteEnabled, useCast,
} from '../state/cast';
import { setVolume, toggleMute, useCurrentTrack, usePlayer } from '../state/player';
import { useUi } from '../state/ui';
import { Equalizing, IconButton, Slider, Switch } from './common';
import '../styles/cast.css';

function useCastSummary() {
  const name = useCast((s) => (s.status.phase === 'connected' ? s.status.device?.name : undefined));
  const phone = useCast((s) => s.remote.enabled);
  const connecting = useCast((s) => Boolean(s.connecting));
  const label = name ? `Playing on ${name} (C)` : phone ? 'Cast (C) · phone remote is on' : 'Cast (C)';
  return { label, connecting, live: Boolean(name) || phone };
}

export function CastButton({ size = 18 }: { size?: number }) {
  const open = useCast((s) => s.open);
  const { label, connecting, live } = useCastSummary();
  return (
    <IconButton label={label} active={live || open} className={live ? 'cast-btn is-live' : 'cast-btn'} onClick={() => openCast()}>
      {connecting ? <LoaderCircle size={size} className="spin" /> : <Cast size={size} />}
    </IconButton>
  );
}

export function CastDockButton() {
  const track = useCurrentTrack();
  const { label, live } = useCastSummary();
  if (track) return null;
  return (
    <button type="button" className={`dock-btn cast-dock ${live ? 'is-live' : ''}`} aria-label={label} data-tip="Cast · C" onClick={() => openCast()}>
      <Cast size={19} />
    </button>
  );
}

export function CastPanel() {
  const open = useCast((s) => s.open);
  return createPortal(open ? <Panel /> : <Pill />, document.body);
}

function Pill() {
  const connected = useCast((s) => s.status.phase === 'connected');
  const connecting = useCast((s) => s.connecting);
  const name = useCast((s) => (s.connecting ? s.devices.find((d) => d.id === s.connecting)?.name : s.status.device?.name));
  const playing = usePlayer((s) => s.playing);
  const mini = useUi((s) => s.mini);
  if (!connected && !connecting) return null;
  return (
    <div className={`cast-pill ${mini ? 'is-mini' : ''}`} role="status">
      <button type="button" className="cast-pill-name" title="Speakers and TVs" onClick={() => openCast()}>
        {connecting ? <LoaderCircle size={14} className="spin" /> : <Equalizing playing={playing} />}
        <span>{connecting ? `Connecting to ${name ?? 'device'}` : name}</span>
      </button>
      <IconButton label={connecting ? 'Cancel' : 'Play on this computer'} size="sm" onClick={() => void disconnectCast()}>
        <X size={15} />
      </IconButton>
    </div>
  );
}

function deviceIcon(device: CastDevice) {
  const text = `${device.name} ${device.model}`;
  if (/speaker|audio|\bhome\b|nest|\bmini\b|sonos|soundbar|hifi|\bamp\b|receiver|streamer/i.test(text)) return <Speaker size={20} />;
  if (/\btv\b|television|bravia|chromecast|shield|webos|tizen/i.test(text)) return <Tv size={20} />;
  return device.kind === 'dlna' ? <Speaker size={20} /> : <Cast size={20} />;
}

interface RowProps {
  icon: ReactNode;
  name: string;
  detail?: string;
  active: boolean;
  busy?: boolean;
  failed?: boolean;
  playing?: boolean;
  title: string;
  onClick: () => void;
}

function Row({ icon, name, detail, active, busy, failed, playing, title, onClick }: RowProps) {
  return (
    <button type="button" className={`cast-row ${active ? 'is-on' : ''} ${failed ? 'is-failed' : ''}`} onClick={onClick} title={title} aria-pressed={active}>
      <span className="cast-chip">{icon}</span>
      <span className="cast-names">
        <strong>{name}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <span className="cast-state">
        {busy ? <LoaderCircle size={18} className="spin" />
          : failed ? <TriangleAlert size={17} />
            : active && playing !== undefined ? <Equalizing playing={playing} />
              : active ? <Check size={18} /> : null}
      </span>
    </button>
  );
}

function DeviceVolume() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const settable = useCast((s) => s.status.canSetVolume);
  const shown = muted ? 0 : volume;
  const Icon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2;
  if (!settable) {
    return (
      <div className="cast-volume is-fixed">
        <Volume2 size={17} />
        <span>Use the device’s own volume</span>
      </div>
    );
  }
  return (
    <div className="cast-volume">
      <IconButton label={muted ? 'Unmute' : 'Mute'} size="sm" onClick={toggleMute}><Icon size={17} /></IconButton>
      <Slider label={`Device volume ${Math.round(shown * 100)}%`} value={shown} onChange={setVolume} />
    </div>
  );
}

function Problem() {
  const problem = useCast((s) => s.problem);
  const device = useCast((s) => s.devices.find((d) => d.id === s.problem?.deviceId));
  if (!problem) return null;
  const unreachable = problem.kind === 'unreachable';
  return (
    <div className="cast-problem" role="alert">
      <TriangleAlert size={18} />
      <div>
        <strong>{unreachable ? `${device?.name ?? 'The device'} can’t reach this computer` : problem.message}</strong>
        <small>{unreachable ? 'Allow Nocturne in Windows Firewall (Private networks).' : 'Check it’s on, and on the same Wi-Fi.'}</small>
        {!unreachable && device && (
          <button type="button" className="btn is-glass" onClick={() => void connectTo(device.id)}>Try again</button>
        )}
      </div>
      <IconButton label="Dismiss" size="sm" onClick={dismissProblem}><X size={14} /></IconButton>
    </div>
  );
}

function Radar({ small }: { small?: boolean }) {
  return <span className={`cast-radar is-on ${small ? 'is-small' : ''}`} aria-hidden><i /><i /><i /><Cast size={18} /></span>;
}

function NoDevices({ onRetry }: { onRetry: () => void }) {
  const network = useCast((s) => s.network);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 7000);
    return () => clearTimeout(timer);
  }, []);
  const retry = <button type="button" className="btn is-glass" onClick={onRetry}><RotateCw size={15} />Search again</button>;

  if (!network) {
    return (
      <div className="cast-empty" role="status">
        <WifiOff size={34} strokeWidth={1.4} />
        <strong>This computer is offline</strong>
        <small>Connect to Wi-Fi or Ethernet.</small>
        {retry}
      </div>
    );
  }
  if (!slow) {
    return (
      <div className="cast-empty" role="status">
        <Radar />
        <small>Looking for speakers and TVs</small>
      </div>
    );
  }
  return (
    <div className="cast-empty" role="status">
      <Radar small />
      <strong>Nothing found yet</strong>
      <ul>
        <li><Power size={15} />The speaker or TV is on</li>
        <li><Wifi size={15} />Same Wi-Fi as this computer</li>
        <li><ShieldCheck size={15} />Allow Nocturne if Windows asks</li>
      </ul>
      {retry}
    </div>
  );
}

function Devices({ onRetry }: { onRetry: () => void }) {
  const devices = useCast((s) => s.devices);
  const scanning = useCast((s) => s.scanning);
  const status = useCast((s) => s.status);
  const connecting = useCast((s) => s.connecting);
  const failedId = useCast((s) => s.problem?.deviceId);
  const playing = usePlayer((s) => s.playing);
  const track = useCurrentTrack();
  const connected = status.phase === 'connected';
  const here = status.phase === 'off' && !connecting;

  return (
    <>
      <div className="cast-scroll">
        <Problem />
        <div className="cast-list">
          <Row
            icon={<MonitorSpeaker size={20} />}
            name="This computer"
            active={here}
            playing={here && track ? playing : undefined}
            title={here ? 'Playing here' : connecting ? 'Cancel and stay here' : 'Play on this computer'}
            onClick={() => { if (!here) void disconnectCast(); }}
          />
          {devices.map((device) => {
            const active = connected && status.device?.id === device.id;
            const busy = connecting === device.id;
            return (
              <Row
                key={device.id}
                icon={deviceIcon(device)}
                name={device.name}
                detail={busy ? 'Connecting…' : active && track ? track.title : device.model || (device.kind === 'chromecast' ? 'Google Cast' : 'DLNA')}
                active={active}
                busy={busy}
                failed={!busy && !active && failedId === device.id}
                playing={active && track ? playing : undefined}
                title={active ? 'Stop casting and play here' : `Play on ${device.name}`}
                onClick={() => void (active ? disconnectCast() : connectTo(device.id))}
              />
            );
          })}
        </div>
        {!devices.length && <NoDevices onRetry={onRetry} />}
        {devices.length > 0 && scanning && <div className="cast-sweep" title="Still looking" />}
      </div>

      {connected && (
        <footer className="cast-foot">
          <DeviceVolume />
          <button type="button" className="btn is-primary" onClick={() => void disconnectCast()}>
            <MonitorSpeaker size={18} />
            Play on this computer
          </button>
        </footer>
      )}
    </>
  );
}

function PhoneRemote() {
  const remote = useCast((s) => s.remote);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await setRemoteEnabled(on);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => {
    if (!remote.url) return;
    void navigator.clipboard.writeText(remote.url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  if (!remote.enabled || !remote.qr || !remote.url) {
    return (
      <div className="cast-scroll">
        <div className="cast-phone is-off">
          <span className="cast-phone-art"><Smartphone size={38} strokeWidth={1.4} /></span>
          <strong>Your phone as a remote</strong>
          <small>Browse, play and set the volume from the sofa. No app to install.</small>
          <button type="button" className="btn is-primary" disabled={busy} onClick={() => void toggle(true)}>
            {busy ? <LoaderCircle size={17} className="spin" /> : <QrCode size={17} />}
            Show QR code
          </button>
          {remote.error && <p className="cast-error" role="alert">{remote.error}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="cast-scroll">
      <div className="cast-phone">
        <img src={remote.qr} alt="QR code that opens the phone remote" draggable={false} />
        <strong>Scan with your phone’s camera</strong>
        <small><Wifi size={13} />Phone on the same Wi-Fi</small>
        <div className="cast-url">
          <code title={remote.url}>{remote.url.replace(/^http:\/\//, '')}</code>
          <IconButton label={copied ? 'Copied' : 'Copy address'} size="sm" onClick={copy}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </IconButton>
        </div>
      </div>
      <div className="cast-phone-foot">
        <span className={`cast-phones ${remote.clients ? 'is-on' : ''}`} role="status">
          <i />
          {remote.clients ? `${remote.clients} connected` : 'Waiting for your phone'}
        </span>
        <span className="cast-help" title={'Page not loading?\nAllow Nocturne in Windows Firewall (Private networks).'}>
          <ShieldCheck size={16} />
        </span>
        <Switch label="Phone remote" checked onChange={(on) => void toggle(on)} />
      </div>
    </div>
  );
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled)';

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !useCast.getState().open) return;
  const ui = useUi.getState();
  if (ui.menu || ui.dialog || ui.paletteOpen) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeCast();
}, true);

function Panel() {
  const tab = useCast((s) => s.tab);
  const box = useRef<HTMLElement>(null);
  const [round, setRound] = useState(0);
  const retry = () => setRound((n) => n + 1);

  useEffect(() => {
    window.nocturne.cast.scan(true);
    return () => window.nocturne.cast.scan(false);
  }, [round]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  const keys = (event: ReactKeyboardEvent) => {
    const panel = box.current!;
    const target = event.target as HTMLElement;
    if (event.key === 'Tab') {
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (target === first || target === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && target === last) {
        event.preventDefault();
        first?.focus();
      }
      return;
    }
    if ((event.key === ' ' || event.key === 'Enter') && target !== panel) event.stopPropagation();
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.ctrlKey && target.classList.contains('cast-row')) {
      const rows = [...panel.querySelectorAll<HTMLElement>('.cast-row')];
      const step = event.key === 'ArrowDown' ? 1 : rows.length - 1;
      rows[(rows.indexOf(target) + step) % rows.length]?.focus();
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div className="cast-veil" onPointerDown={(e) => { if (e.target === e.currentTarget) closeCast(); }}>
      <section ref={box} className="cast-panel" role="dialog" aria-label="Cast and phone remote" tabIndex={-1} onKeyDown={keys}>
        <header className="cast-head">
          <div className="seg" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'devices'} className={tab === 'devices' ? 'is-on' : ''} onClick={() => openCast('devices')}>
              <Cast size={15} />Speakers
            </button>
            <button type="button" role="tab" aria-selected={tab === 'remote'} className={tab === 'remote' ? 'is-on' : ''} onClick={() => openCast('remote')}>
              <Smartphone size={15} />Phone
            </button>
          </div>
          {tab === 'devices' && <IconButton label="Search again" size="sm" onClick={retry}><RotateCw size={16} /></IconButton>}
          <IconButton label="Close (Esc)" size="sm" onClick={closeCast}><X size={17} /></IconButton>
        </header>
        {tab === 'devices' ? <Devices key={round} onRetry={retry} /> : <PhoneRemote />}
      </section>
    </div>
  );
}
