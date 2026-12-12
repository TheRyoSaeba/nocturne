import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertCircle, BellRing, Blend, ChevronRight, CirclePlay, Command, History, Eye, FolderOpen, FolderPlus, Keyboard, Link2, Moon, Palette, Power, RefreshCw,
  Rows3, SlidersVertical, Sparkles, Speaker, Trash2, Volume2, Waves,
} from 'lucide-react';
import type { ReplayGainMode, ThemeMode, ToastMode } from '../../shared/types';
import { TOAST_MODES } from '../lib/toast';
import { IconButton, Slider, Switch } from '../components/common';
import { plural } from '../lib/format';
import { updateSettings, useLibrary } from '../state/library';
import { refreshGain } from '../state/player';
import { openDialog, toast, useUi } from '../state/ui';
import { DataSettings } from '../components/MetadataEditor';
import { AutoMixRows } from '../components/AutoMixSettings';
import { Heading } from './Library';
import { OnlineSettingsGroup } from '../components/OnlineSettingsGroup';
import { BackdropRow } from '../components/BackdropStudio';

export const ACCENTS = [
  { name: 'Violet', value: '#8b6cff' },
  { name: 'Rose', value: '#ff5d8f' },
  { name: 'Coral', value: '#ff7a59' },
  { name: 'Gold', value: '#ffb43d' },
  { name: 'Mint', value: '#2fd6a4' },
  { name: 'Sky', value: '#38b6ff' },
];

function Row({ icon, title, tip, children }: { icon: ReactNode; title: string; tip?: string; children: ReactNode }) {
  return (
    <div className="setting" title={tip}>
      <span className="setting-icon">{icon}</span>
      <span className="setting-title">{title}</span>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function useOutputs() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const load = () => void navigator.mediaDevices.enumerateDevices().then((all) =>
      setDevices(all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')));
    load();
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => navigator.mediaDevices.removeEventListener('devicechange', load);
  }, []);
  return devices;
}

export function Settings() {
  const settings = useLibrary((s) => s.settings);
  const folders = useLibrary((s) => s.folders);
  const scan = useLibrary((s) => s.scan);
  const ffmpeg = useLibrary((s) => s.ffmpeg);
  const version = useLibrary((s) => s.version);
  const songs = useLibrary((s) => s.catalog.all.length);
  const devices = useOutputs();

  return (
    <div className="page settings">
      <Heading title="Settings" />

      <h2 className="group-title">Library</h2>
      <section className="group glass">
        {folders.map((f) => (
          <div key={f.path} className="folder-row">
            {f.available ? <FolderOpen size={18} /> : <AlertCircle size={18} className="warn" />}
            <button type="button" className="link" disabled={!f.available} title="Open in Explorer" onClick={() => window.nocturne.openFolder(f.path)}>{f.path}</button>
            {!f.available && <em className="tag">Unavailable</em>}
            <IconButton
              label="Remove from library"
              onClick={() => openDialog({
                type: 'confirm', title: 'Remove this folder?', confirm: 'Remove', danger: true,
                message: 'Its songs leave the library. The files stay on your computer.',
                onConfirm: () => void window.nocturne.removeFolder(f.path),
              })}
            >
              <Trash2 size={16} />
            </IconButton>
          </div>
        ))}
        <div className="group-actions">
          <button type="button" className="btn is-primary" onClick={() => void window.nocturne.pickFolders()}><FolderPlus size={16} /> Add folder</button>
          <button type="button" className="btn is-glass" disabled={scan.scanning || !folders.length} onClick={() => void window.nocturne.rescan()}>
            <RefreshCw size={16} className={scan.scanning ? 'spin' : ''} /> Rescan
          </button>
          <button type="button" className="btn is-glass" title="Read every file’s tags and artwork again" disabled={scan.scanning || !folders.length} onClick={() => void window.nocturne.rescan(true)}>
            Re-read tags
          </button>
          <span className="quiet">{plural(songs, 'song')}</span>
        </div>
        <Row icon={<Eye size={18} />} title="Watch folders" tip="Pick up new, changed and removed songs automatically">
          <Switch label="Watch folders" checked={settings.watchFolders} onChange={(v) => updateSettings({ watchFolders: v })} />
        </Row>
      </section>

      <h2 className="group-title">Look</h2>
      <section className="group glass">
        <BackdropRow />
        <Row icon={<Moon size={18} />} title="Theme">
          <div className="seg" role="radiogroup" aria-label="Theme">
            {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={settings.theme === t} className={settings.theme === t ? 'is-on' : ''} onClick={() => updateSettings({ theme: t })}>
                {t === 'light' ? 'Light' : t === 'dark' ? 'Dark' : 'Auto'}
              </button>
            ))}
          </div>
        </Row>
        <Row icon={<Palette size={18} />} title="Colour from artwork">
          <Switch label="Colour from artwork" checked={settings.accentFromArtwork} onChange={(v) => updateSettings({ accentFromArtwork: v })} />
        </Row>
        <Row icon={<Blend size={18} />} title="Colour">
          <div className="swatches" role="radiogroup" aria-label="Colour">
            {ACCENTS.map((a) => (
              <button key={a.value} type="button" role="radio" aria-checked={settings.accent === a.value} aria-label={a.name} title={a.name} className={settings.accent === a.value ? 'is-on' : ''} style={{ background: a.value }} onClick={() => updateSettings({ accent: a.value })} />
            ))}
          </div>
        </Row>
        <Row icon={<Rows3 size={18} />} title="Compact lists">
          <Switch label="Compact lists" checked={settings.compactRows} onChange={(v) => updateSettings({ compactRows: v })} />
        </Row>
        <Row icon={<Waves size={18} />} title="Waveform">
          <Switch label="Waveform seek bar" checked={settings.showWaveform} onChange={(v) => updateSettings({ showWaveform: v })} />
        </Row>
      </section>

      <h2 className="group-title">Sound</h2>
      <section className="group glass">
        <Row icon={<Blend size={18} />} title="Crossfade">
          <span className="quiet">{settings.crossfade ? `${settings.crossfade}s` : 'Off'}</span>
          <Slider label="Crossfade seconds" min={0} max={12} step={1} value={settings.crossfade} onChange={(v) => updateSettings({ crossfade: v })} />
        </Row>
        <Row icon={<Link2 size={18} />} title="Gapless">
          <Switch label="Gapless playback" checked={settings.gapless} onChange={(v) => updateSettings({ gapless: v })} />
        </Row>
        <AutoMixRows />
        <Row icon={<Volume2 size={18} />} title="Volume levelling" tip="Uses ReplayGain tags when your files have them">
          <select aria-label="Volume levelling" value={settings.replayGain} onChange={(e) => { updateSettings({ replayGain: e.target.value as ReplayGainMode }); refreshGain(); }}>
            <option value="auto">Auto</option>
            <option value="track">Per song</option>
            <option value="album">Per album</option>
            <option value="off">Off</option>
          </select>
        </Row>
        <Row icon={<Speaker size={18} />} title="Output">
          <select aria-label="Output device" value={settings.outputDeviceId} onChange={(e) => updateSettings({ outputDeviceId: e.target.value })}>
            <option value="">System default</option>
            {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Output ${i + 1}`}</option>)}
          </select>
        </Row>
        <Row icon={<SlidersVertical size={18} />} title="Equalizer">
          <button type="button" className="btn is-glass" onClick={() => useUi.setState({ eqOpen: true })}>{settings.eqEnabled ? settings.eqPresetName : 'Off'} <ChevronRight size={15} /></button>
        </Row>
      </section>

      <h2 className="group-title">Online</h2>
      <OnlineSettingsGroup />

      <h2 className="group-title">App</h2>
      <section className="group glass">
        <Row icon={<CirclePlay size={18} />} title="Resume on launch">
          <Switch label="Resume on launch" checked={settings.resumeOnLaunch} onChange={(v) => updateSettings({ resumeOnLaunch: v })} />
        </Row>
        <Row icon={<BellRing size={18} />} title="Corner card" tip="A small card in the bottom right of your screen showing what’s playing">
          <select aria-label="Corner card" value={settings.toast} onChange={(e) => updateSettings({ toast: e.target.value as ToastMode })}>
            {TOAST_MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </Row>
        <Row icon={<Command size={18} />} title="Shortcuts from any app" tip="Ctrl+Alt with P, the arrow keys or L">
          <Switch
            label="Shortcuts from any app"
            checked={settings.globalHotkeys}
            onChange={(v) => {
              updateSettings({ globalHotkeys: v });
              void window.nocturne.setHotkeys(v).then((taken) => {
                if (taken.length) toast(`Already used by another app: ${taken.join(', ')}`, { kind: 'error' });
              });
            }}
          />
        </Row>
        <Row icon={<History size={18} />} title="Resume long tracks" tip="Mixes and audiobooks over 15 minutes carry on where you left them">
          <Switch label="Resume long tracks" checked={settings.resumeLong} onChange={(v) => updateSettings({ resumeLong: v })} />
        </Row>
        <Row icon={<Power size={18} />} title="Close to tray">
          <Switch label="Close to tray" checked={settings.closeToTray} onChange={(v) => updateSettings({ closeToTray: v })} />
        </Row>
        <Row icon={<Sparkles size={18} />} title="Startup animation">
          <Switch label="Startup animation" checked={settings.splash} onChange={(v) => updateSettings({ splash: v })} />
        </Row>
        <Row icon={<Keyboard size={18} />} title="Shortcuts">
          <button type="button" className="btn is-glass" onClick={() => openDialog({ type: 'shortcuts' })}>View</button>
        </Row>
      </section>

      <DataSettings />

      <p className="quiet about" title={ffmpeg ? 'FFmpeg found: ALAC, AIFF, WMA, APE, WavPack and DSD play too' : 'Install FFmpeg to also play ALAC, AIFF, WMA, APE, WavPack and DSD'}>
        Nocturne {version} · {ffmpeg ? 'FFmpeg ready' : 'FFmpeg not found'}
      </p>
    </div>
  );
}
