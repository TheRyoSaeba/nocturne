import { useMemo } from 'react';
import { Play } from 'lucide-react';
import { dayKey, type PlayRecord } from '../../../shared/organize';
import { useLibrary } from '../../state/library';
import { openRecap } from '../../state/recap';
import '../../styles/recap.css';
import { Art } from '../common';

export function RecapBanner({ plays }: { plays: PlayRecord[] | undefined }) {
  const tracks = useLibrary((s) => s.tracks);
  const albums = useLibrary((s) => s.catalog.albums);
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();

  const covers = useMemo(() => {
    const heard = new Map<string, number>();
    for (const p of plays ?? []) {
      if (!dayKey(p.at).startsWith(String(year))) continue;
      const art = tracks.get(p.id)?.artId;
      if (art) heard.set(art, (heard.get(art) ?? 0) + p.seconds);
    }
    const top = [...heard].sort((a, b) => b[1] - a[1]).map(([art]) => art);
    const shelf = albums.map((a) => a.artId).filter((a): a is string => Boolean(a));
    return [...new Set([...top, ...shelf])].slice(0, 5);
  }, [plays, tracks, albums, year]);

  return (
    <section className="recap-banner">
      <button type="button" className="recap-banner-main" onClick={() => openRecap()} aria-label={`Your ${year} in sound`}>
        <span className="recap-banner-records" aria-hidden>
          {covers.map((art) => (
            <span key={art}><Art artId={art} size={320} /></span>
          ))}
        </span>
        <span className="recap-banner-words">
          <strong>{year}</strong>
          <em>in sound</em>
        </span>
        <span className="orb recap-banner-play" aria-hidden><Play size={22} fill="currentColor" className="nudge" /></span>
      </button>
      <button type="button" className="recap-banner-month" onClick={() => openRecap({ year, month })}>
        {today.toLocaleDateString(undefined, { month: 'long' })}
      </button>
    </section>
  );
}
