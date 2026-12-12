import { ArrowDown, ArrowUp, Images, MicVocal, RefreshCw, ScanSearch, ShieldCheck, Sparkles, Square } from 'lucide-react';
import { ART_PROVIDERS, LYRICS_PROVIDERS, type Toggle } from '../../shared/online';
import { findCovers, updateOnline, useOnline, useOnlineSettings } from '../state/online';
import { IconButton, Switch } from './common';
import '../styles/online.css';

function Sources<T extends string>({ list, info, onChange }: {
  list: Toggle<T>[];
  info: Record<T, { label: string; note: string }>;
  onChange: (next: Toggle<T>[]) => void;
}) {
  const move = (from: number, by: number) => {
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(from + by, 0, item);
    onChange(next);
  };
  return (
    <ol className="online-sources">
      {list.map((source, i) => (
        <li key={source.id} className={source.enabled ? '' : 'is-off'} title={info[source.id].note}>
          <b>{i + 1}</b>
          <span>{info[source.id].label}</span>
          <em>{info[source.id].note}</em>
          <IconButton label={`Try ${info[source.id].label} sooner`} size="sm" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton>
          <IconButton label={`Try ${info[source.id].label} later`} size="sm" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton>
          <Switch
            label={`Use ${info[source.id].label}`}
            checked={source.enabled}
            onChange={(enabled) => onChange(list.map((s) => (s.id === source.id ? { ...s, enabled } : s)))}
          />
        </li>
      ))}
    </ol>
  );
}

export function OnlineSettingsGroup() {
  const settings = useOnlineSettings();
  const progress = useOnline((s) => s.progress);
  const privacy = 'Only the artist, title, album and length of a song are sent';

  return (
    <section className="group glass online-group">
      <div className="setting" title="Search online when a song has no .lrc file or embedded lyrics">
        <span className="setting-icon"><Sparkles size={18} /></span>
        <span className="setting-title">Find lyrics automatically</span>
        <div className="setting-control">
          <span className="online-privacy" title={privacy} aria-label={privacy} tabIndex={0}><ShieldCheck size={16} /></span>
          <Switch label="Find lyrics automatically" checked={settings.autoLyrics} onChange={(autoLyrics) => updateOnline({ autoLyrics })} />
        </div>
      </div>
      <div className="online-block">
        <span className="setting-icon" title="Lyrics sources, tried from the top"><MicVocal size={18} /></span>
        <div className="online-list">
          <h4>Lyrics sources</h4>
          <Sources list={settings.lyricsProviders} info={LYRICS_PROVIDERS} onChange={(lyricsProviders) => updateOnline({ lyricsProviders })} />
        </div>
      </div>
      <div className="online-block">
        <span className="setting-icon" title="Artwork sources, tried from the top"><Images size={18} /></span>
        <div className="online-list">
          <h4>Cover sources</h4>
          <Sources list={settings.artProviders} info={ART_PROVIDERS} onChange={(artProviders) => updateOnline({ artProviders })} />
        </div>
      </div>
      <div className="setting" title="Look online for albums that have no cover. Music files are not changed.">
        <span className="setting-icon"><ScanSearch size={18} /></span>
        <span className="setting-title">Missing covers</span>
        <div className="setting-control">
          {progress.running ? (
            <>
              <span className="online-progress" title={progress.current}>
                <i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </span>
              <span className="quiet">{progress.done}/{progress.total}</span>
              <IconButton label="Stop looking" onClick={() => window.nocturne.online.cancelArtFetch()}><Square size={14} fill="currentColor" /></IconButton>
            </>
          ) : (
            <>
              {progress.offline ? <span className="quiet">Couldn’t connect</span> : progress.total > 0 && <span className="quiet">{progress.found} of {progress.total} found</span>}
              <button type="button" className="btn is-glass" onClick={findCovers}>Find now</button>
            </>
          )}
        </div>
      </div>
      <div className="setting">
        <span className="setting-icon"><RefreshCw size={18} /></span>
        <span className="setting-title">Find them after every scan</span>
        <div className="setting-control">
          <Switch label="Find missing covers after every scan" checked={settings.autoArtwork} onChange={(autoArtwork) => updateOnline({ autoArtwork })} />
        </div>
      </div>
    </section>
  );
}
