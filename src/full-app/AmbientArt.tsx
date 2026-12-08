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

export function AmbientArt({ src, kind }: { src: string; kind?: "comps" | "matchups" }) {
  return <div className={kind ? `ui-ambient is-${kind}` : "ui-ambient"} aria-hidden="true">
    <img key={src} src={src} alt="" draggable={false} onError={event => { event.currentTarget.hidden = true; }} />
  </div>;
}
