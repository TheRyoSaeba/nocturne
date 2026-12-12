import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, FolderDown, ImagePlus, LoaderCircle, RotateCcw, RotateCw, Search, Square, X } from 'lucide-react';
import { ART_PROVIDERS, type ArtCandidate, type ArtResult, type ArtSearch, type ArtTarget } from '../../shared/online';
import { VARIOUS } from '../lib/catalog';
import { useLibrary } from '../state/library';
import {
  closeArtworkPicker, findCovers, openArtworkPicker, openOnlineSettings, saveCover, undoable, useOnline, useOnlineSettings,
} from '../state/online';
import { toast } from '../state/ui';
import { Art, IconButton } from './common';
import { useEscape } from './Karaoke';
import '../styles/online.css';

function Tile({ candidate, busy, chosen, onPick }: {
  candidate: ArtCandidate; busy: boolean; chosen: boolean; onPick: () => void;
}) {
  const [image, setImage] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void window.nocturne.online.artPreview(candidate.id).then((url) => !cancelled && setImage(url));
    return () => { cancelled = true; };
  }, [candidate.id]);

  if (image === null) return null;
  const caption = [candidate.title, candidate.artist !== candidate.title ? candidate.artist : ''].filter(Boolean).join(' — ');
  return (
    <button
      type="button"
      className={`artpick-tile ${chosen ? 'is-chosen' : ''}`}
      title={`${caption}\n${ART_PROVIDERS[candidate.provider].label}`}
      aria-label={`Use ${caption} from ${ART_PROVIDERS[candidate.provider].label}`}
      disabled={!image || busy}
      onClick={onPick}
    >
      {image && <img src={image} alt="" draggable={false} />}
      <span className="artpick-source">{ART_PROVIDERS[candidate.provider].label}</span>
      {(busy || chosen) && <span className="artpick-mark">{busy ? <LoaderCircle size={28} className="spin" /> : <Check size={28} />}</span>}
    </button>
  );
}

function Picker({ target }: { target: ArtTarget }) {
  const album = useLibrary((s) => (target.type === 'album' ? s.catalog.albumByKey.get(target.key) : undefined));
  const artist = useLibrary((s) => (target.type === 'artist' ? s.catalog.artistByName.get(target.name) : undefined));
  const changed = useOnline((s) => Boolean(target.type === 'album' ? s.overrides.albums[target.key] : s.overrides.artists[target.name]));
  const name = target.type === 'artist' ? target.name : album?.title ?? '';
  const by = target.type === 'album' && album && album.artist !== VARIOUS && album.artist !== 'Unknown Artist' ? album.artist : '';
  const artId = target.type === 'album' ? album?.artId : artist?.artId;

  const [query, setQuery] = useState(() => `${by} ${name}`.trim());
  const [result, setResult] = useState<ArtSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const ticket = useRef(0);
  const dialog = useRef<HTMLDivElement>(null);

  const sources = useOnlineSettings().artProviders.filter((p) => p.enabled && (target.type === 'album' || p.id === 'deezer')).length;

  useEscape(closeArtworkPicker);
  useEffect(() => {
    const returnTo = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => returnTo?.focus?.({ preventScroll: true });
  }, []);

  const search = async (text?: string) => {
    const mine = ++ticket.current;
    setSearching(true);
    setChosen(null);
    const found = await window.nocturne.online.searchArt(target, text).catch(() => ({ candidates: [], failed: [] }) as ArtSearch);
    if (mine !== ticket.current) return;
    setResult(found);
    setSearching(false);
  };
  useEffect(() => { void search(); }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void search(query);
  };

  const takeBack = () => void window.nocturne.online.undoArt(target).then(() => setChosen(null));
  const finish = (outcome: ArtResult) => {
    if (outcome.ok) undoable(target.type === 'album' ? 'Cover changed' : 'Photo changed', takeBack);
    else if (outcome.error) toast(`${outcome.error}. Try another picture.`, { kind: 'error' });
    return outcome.ok;
  };
  const original = async () => {
    await window.nocturne.online.clearArt(target);
    setChosen(null);
    undoable(target.type === 'album' ? 'Back to the original cover' : 'Back to the original photo', takeBack);
  };
  const pick = async (id: string) => {
    setBusy(id);
    const ok = finish(await window.nocturne.online.useArt(target, id));
    setBusy(null);
    if (ok) setChosen(id);
  };
  const fromFile = async () => {
    setBusy('file');
    if (finish(await window.nocturne.online.useArtFile(target))) setChosen(null);
    setBusy(null);
  };

  return (
    <div className="overlay artpick-overlay" onPointerDown={(e) => e.target === e.currentTarget && closeArtworkPicker()}>
      <div
        ref={dialog}
        tabIndex={-1}
        className="modal artpick"
        role="dialog"
        aria-modal="true"
        aria-label={target.type === 'album' ? 'Album cover' : 'Artist photo'}
        onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
      >
        <aside className="artpick-now">
          <Art key={artId ?? 'none'} artId={artId} label={name} size={640} kind={target.type === 'artist' ? 'artist' : 'album'} />
          <h2 title={name}>{name}</h2>
          {by && <p>{by}</p>}
          <div className="artpick-actions">
            <button type="button" title="Use a picture from this computer" disabled={busy !== null} onClick={() => void fromFile()}>
              <span className="orb is-glass">{busy === 'file' ? <LoaderCircle size={18} className="spin" /> : <ImagePlus size={18} />}</span>
              From file
            </button>
            {target.type === 'album' && (
              <button type="button" title={artId ? 'Write cover.jpg into the album folder, for other players' : 'Choose a cover first'} disabled={!artId} onClick={() => void saveCover(target.key)}>
                <span className="orb is-glass"><FolderDown size={18} /></span>
                Save to folder
              </button>
            )}
            {changed && (
              <button type="button" title="Go back to what the files have" onClick={() => void original()}>
                <span className="orb is-glass"><RotateCcw size={18} /></span>
                Original
              </button>
            )}
          </div>
        </aside>
        <div className="artpick-main">
          <form className="artpick-search" onSubmit={submit}>
            <input type="text" aria-label="Search words" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button type="submit" className="orb is-glass" title="Search" aria-label="Search">
              {searching ? <LoaderCircle size={17} className="spin" /> : <Search size={17} />}
            </button>
            <IconButton label="Close (Esc)" onClick={closeArtworkPicker}><X size={18} /></IconButton>
          </form>
          <div className={`artpick-grid ${target.type === 'artist' ? 'is-round' : ''}`}>
            {searching && !result && Array.from({ length: 8 }, (_, i) => <span key={i} className="artpick-tile is-blank" />)}
            {result?.candidates.map((c) => (
              <Tile key={c.id} candidate={c} busy={busy === c.id} chosen={chosen === c.id} onPick={() => void pick(c.id)} />
            ))}
          </div>
          {searching && <p className="quiet artpick-note" role="status">Searching…</p>}
          {!searching && result && !result.candidates.length && (
            <div className="artpick-note">
              <p className="quiet">
                {!sources ? (target.type === 'artist' ? 'Artist photos come from Deezer, which is switched off.' : 'All cover sources are switched off.')
                  : result.failed.length >= sources ? 'Couldn’t reach the services. Check your connection, or use a file.'
                    : 'Nothing found. Try other words, or use a file.'}
              </p>
              {!sources && <button type="button" className="btn is-glass lyx-small" onClick={() => { closeArtworkPicker(); openOnlineSettings(); }}>Open settings</button>}
              {sources > 0 && result.failed.length >= sources && (
                <button type="button" className="btn is-glass lyx-small" onClick={() => void search(query)}><RotateCw size={14} /> Try again</button>
              )}
            </div>
          )}
          {!searching && result && result.candidates.length > 0 && (
            <p className="quiet artpick-note">
              {result.failed.length ? `Couldn’t reach ${result.failed.map((id) => ART_PROVIDERS[id].label).join(', ')}` : 'Click a picture to use it'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function ArtworkPicker() {
  const target = useOnline((s) => s.picker);
  if (!target) return null;
  return <Picker key={target.type === 'album' ? `a:${target.key}` : `r:${target.name}`} target={target} />;
}

export function ArtButton({ target, inline = false }: { target: ArtTarget; inline?: boolean }) {
  const cover = useLibrary((s) => Boolean(target.type === 'album' && s.catalog.albumByKey.get(target.key)?.artId));
  const photo = useOnline((s) => Boolean(target.type === 'artist' && s.overrides.artists[target.name]));
  const has = cover || photo;
  const what = target.type === 'album' ? 'cover' : 'photo';
  const label = `${has ? 'Change' : 'Find'} ${what}`;
  return (
    <button
      type="button"
      className={inline ? 'btn is-glass' : `art-change ${has ? '' : 'is-empty'}`}
      title={`${label} from the web or a file`}
      onClick={(e) => { e.stopPropagation(); openArtworkPicker(target); }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <ImagePlus size={inline ? 16 : 15} />
      {label}
    </button>
  );
}

export function MissingCovers() {
  const missing = useLibrary((s) => s.catalog.albums.reduce((n, a) => n + (!a.artId && a.title !== 'Unknown Album' ? 1 : 0), 0));
  const progress = useOnline((s) => s.progress);
  if (progress.running) {
    return (
      <span className="covers-busy" role="status" title={progress.current}>
        <LoaderCircle size={15} className="spin" />
        Finding covers {progress.done}/{progress.total}
        <IconButton label="Stop looking" size="sm" onClick={() => window.nocturne.online.cancelArtFetch()}><Square size={12} fill="currentColor" /></IconButton>
      </span>
    );
  }
  if (!missing) return null;
  return (
    <button type="button" className="btn is-glass lyx-small" title="Look online for the albums without a cover. Music files are not changed." onClick={findCovers}>
      <ImagePlus size={15} />
      Find {missing} {missing === 1 ? 'cover' : 'covers'}
    </button>
  );
}
