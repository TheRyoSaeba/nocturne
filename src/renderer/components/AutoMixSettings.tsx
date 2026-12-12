import { Ear, Pause, Play } from 'lucide-react';
import { setAnalysisPaused, useAnalysis } from '../state/analysis';
import { setAutoMix, useAutoMixOn } from '../state/automix';
import { IconButton, Switch } from './common';
import { MixIcon } from './MixIcon';

export function AutoMixRows() {
  const on = useAutoMixOn();
  const { loaded, done, total, skipped, paused } = useAnalysis();
  const finished = loaded && done >= total;
  return (
    <>
      <div className="setting" title="Blends one song into the next like a DJ: skips silence, chooses the overlap, and lines up beats when both songs have a steady one. Records that run together are left alone.">
        <span className="setting-icon"><MixIcon size={18} /></span>
        <span className="setting-title">Auto Mix</span>
        <div className="setting-control">
          <Switch label="Auto Mix" checked={on} onChange={setAutoMix} />
        </div>
      </div>
      <div className="setting" title={`Tempo, energy and tone are measured on this computer, for the Sound Map and Auto Mix.${skipped ? ` ${skipped} files are too long or can’t be read.` : ''}`}>
        <span className="setting-icon"><Ear size={18} /></span>
        <span className="setting-title">Listening to your music</span>
        <div className="setting-control">
          <span className="quiet">{!loaded ? '…' : finished ? `${done.toLocaleString()} heard` : `${done.toLocaleString()} of ${total.toLocaleString()}${paused ? ' · paused' : ''}`}</span>
          {!finished && (
            <IconButton label={paused ? 'Carry on listening' : 'Pause listening'} onClick={() => setAnalysisPaused(!paused)}>
              {paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
            </IconButton>
          )}
        </div>
      </div>
    </>
  );
}
