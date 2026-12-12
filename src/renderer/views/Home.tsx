import { useMemo } from 'react';
import { Compass, FileAudio, FolderOpen, FolderPlus, Music4, Shuffle } from 'lucide-react';
import { go } from '../state/ui';
import { openFiles } from '../components/CommandPalette';
import { CoverFlow } from '../components/CoverFlow';
import { compareNames } from '../lib/catalog';
import { plural } from '../lib/format';
import { useLibrary } from '../state/library';
import { playTracks } from '../state/player';

function Welcome() {
  const scan = useLibrary((s) => s.scan);
  const looked = useLibrary((s) => s.folders.length > 0);
  const busy = scan.scanning;
  const useMyMusic = () => void window.nocturne.addMusicFolder();
  return (
    <div className="welcome">
      <div className={`halo ${busy ? 'is-busy' : ''}`}>
        <button type="button" className="orb is-giant" aria-label="Add my Music folder" disabled={busy} onClick={useMyMusic}>
          <FolderPlus size={40} strokeWidth={1.6} />
        </button>
      </div>
      <h1>{busy ? 'Finding your music…' : looked ? 'No music in there yet' : 'Add your music'}</h1>
      {busy ? (
        <p className="welcome-note" role="status">
          {scan.found ? `${scan.processed} of ${plural(scan.found, 'song')}` : 'Looking through your folders'}
        </p>
      ) : (
        <>
          <div className="welcome-actions">
            <button type="button" className="btn is-primary" onClick={useMyMusic}><Music4 size={16} /> Use my Music folder</button>
            <button type="button" className="btn is-glass" onClick={() => void window.nocturne.pickFolders()}><FolderOpen size={16} /> Choose folder</button>
            <button type="button" className="btn is-glass" onClick={() => void openFiles()}><FileAudio size={16} /> Open files</button>
          </div>
          <p className="welcome-note">or drop songs anywhere</p>
          <button type="button" className="btn is-ghost" onClick={() => go({ name: 'discover' })}><Compass size={16} /> Or hear what the world is playing</button>
        </>
      )}
    </div>
  );
}

export function Home() {
  const albums = useLibrary((s) => s.catalog.albums);
  const all = useLibrary((s) => s.catalog.all);
  const ordered = useMemo(
    () => [...albums].sort((a, b) => compareNames(a.artist, b.artist) || (a.year ?? 0) - (b.year ?? 0)),
    [albums],
  );
  if (!ordered.length) return <Welcome />;
  return (
    <div className="home">
      <CoverFlow albums={ordered}>
        <button type="button" className="btn is-glass shuffle-all" onClick={() => playTracks(all.map((t) => t.id), 0, { shuffle: true })}>
          <Shuffle size={15} /> Shuffle all
        </button>
      </CoverFlow>
    </div>
  );
}
