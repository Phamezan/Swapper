import { createContext, useContext, useEffect } from 'react';
import { useChampionArt } from './art';
import type { AmbientChampions } from './lookModel';

export const AmbientArtContext = createContext<(kind: keyof AmbientChampions, id: number | null) => void>(() => {});

/** Display-only page selection; no extra page requests or scroll subscriptions. */
export function useAmbientChampion(kind: keyof AmbientChampions, id: number | null | undefined) {
  const publish = useContext(AmbientArtContext);
  useEffect(() => {
    publish(kind, id || null);
    return () => publish(kind, null);
  }, [kind, id, publish]);
}

export function useAmbientArt(championId: number | null) {
  return useChampionArt(championId, 'splash');
}

export function AmbientArt({ src, crisp = false }: { src: string | null; crisp?: boolean }) {
  return <div className={crisp ? "ui-ambient is-crisp" : "ui-ambient"} aria-hidden="true">
    {src && <img key={src} src={src} alt="" draggable={false} onError={event => { event.currentTarget.hidden = true; }} />}
  </div>;
}
