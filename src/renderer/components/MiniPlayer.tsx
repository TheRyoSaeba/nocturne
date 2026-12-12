import { Maximize2, X } from 'lucide-react';
import { useCurrentTrack } from '../state/player';
import { setMini } from '../state/ui';
import { Art, IconButton } from './common';
import { Transport } from './PlayerBar';
import { SeekBar } from './SeekBar';

export function MiniPlayer() {
  const track = useCurrentTrack();
  return (
    <div className="mini">
      <Art key={track?.albumKey ?? 'none'} artId={track?.artId} label={track?.album ?? 'nocturne'} size={640} kind="track" />
      <div className="mini-over">
        <div className="mini-top">
          <IconButton label="Back to the full player (Ctrl+M)" onClick={() => setMini(false)}><Maximize2 size={16} /></IconButton>
          <IconButton label="Close" onClick={() => window.nocturne.windowControl('close')}><X size={17} /></IconButton>
        </div>
        <Transport />
        <div className="mini-names">
          <strong title={track?.title}>{track?.title ?? 'Nothing playing'}</strong>
          <span>{track?.artist}</span>
        </div>
      </div>
      <SeekBar compact />
    </div>
  );
}
