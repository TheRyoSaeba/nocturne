import { useEffect } from 'react';
import { create } from 'zustand';
import type { Settings } from '../../shared/types';
import type { MixPlan, Mixing } from '../audio/engine';
import { planMix } from '../audio/mix/plan';
import { isRemoteId } from '../lib/remote';
import { featuresOf, startAnalysis, wantAnalysis } from './analysis';
import { updateSettings, useLibrary } from './library';
import { engine, usePlayer } from './player';

export type WithAutoMix = Settings & { autoMix?: boolean };

export const useMix = create<{ mixing: Mixing | null }>(() => ({ mixing: null }));

export const autoMixOn = (): boolean => Boolean((useLibrary.getState().settings as WithAutoMix).autoMix);
export const useAutoMixOn = (): boolean => useLibrary((s) => Boolean((s.settings as WithAutoMix).autoMix));
export const setAutoMix = (on: boolean): void => updateSettings({ autoMix: on } as Partial<WithAutoMix>);

function neighbours(fromId: string, toId: string): boolean {
  const { tracks, catalog } = useLibrary.getState();
  const from = tracks.get(fromId);
  const to = tracks.get(toId);
  if (!from || !to || from.albumKey !== to.albumKey || from.album === 'Unknown Album') return false;
  const order = catalog.albumByKey.get(from.albumKey)?.tracks;
  if (!order) return false;
  const at = order.findIndex((t) => t.id === fromId);
  const next = order.findIndex((t) => t.id === toId);
  return next === at + 1 || (!usePlayer.getState().shuffle && at === order.length - 1 && next === 0);
}

export function transitionFor(fromId: string, toId: string, duration: number, rate: number): MixPlan | null {
  if (fromId === toId || isRemoteId(fromId) || isRemoteId(toId)) return null;
  if (neighbours(fromId, toId)) return { kind: 'album', at: duration, end: duration, from: 0, overlap: 0, nudge: 1, beat: null };
  const next = useLibrary.getState().tracks.get(toId);
  if (!next || duration < 20 || next.duration < 20) return null;
  const from = featuresOf(fromId);
  const into = featuresOf(toId);
  if (!from || !into) {
    wantAnalysis([fromId, toId]);
    return null;
  }
  return planMix({ features: from, duration }, { features: into, duration: next.duration }, rate);
}

export function useAutoMix(): void {
  const on = useAutoMixOn();
  const ready = useLibrary((s) => s.ready);

  useEffect(() => (ready ? startAnalysis() : undefined), [ready]);

  useEffect(() => {
    engine.planner = transitionFor;
    return engine.watchMix((mixing) => useMix.setState({ mixing }));
  }, []);

  useEffect(() => {
    engine.setAutoMix(on);
    if (!on) return;
    const ahead = () => queueMicrotask(() => {
      const { queue, index } = usePlayer.getState();
      const ids = [engine.trackId, engine.upNext, queue[index + 1]?.id, queue[index + 2]?.id];
      wantAnalysis([...new Set(ids.filter((id): id is string => Boolean(id)))]);
    });
    ahead();
    const unwatchPlayer = usePlayer.subscribe((state, before) => {
      if (state.queue !== before.queue || state.index !== before.index || state.repeat !== before.repeat) ahead();
    });
    const unwatchLibrary = useLibrary.subscribe((state, before) => {
      if (state.ready && !before.ready) ahead();
    });
    return () => {
      unwatchPlayer();
      unwatchLibrary();
    };
  }, [on]);
}
