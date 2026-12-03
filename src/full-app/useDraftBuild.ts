import { useEffect, useMemo, useState } from "react";
import type { RunesPanelProps } from "../runes/RunesPanelProps";
import type { ChampionBuild, ChampionOverviewView, KeystoneBuildView, MatchupView } from "../runes/types";
import { selectionFromPreset } from "../runes/types";

/** The locked champion's build, and one matchup per possible laner. */
export function useDraftBuild(props: RunesPanelProps, building: boolean, enemyIds: number[]): { build: ChampionBuild | null; loading: boolean; error: string; matchups: MatchupView[] } {
  const { view } = props;
  const [items, setItems] = useState<KeystoneBuildView | null>(null);
  const [overview, setOverview] = useState<ChampionOverviewView | null>(null);
  const [done, setDone] = useState(false);
  const [matchups, setMatchups] = useState<MatchupView[]>([]);
  const [error, setError] = useState("");
  const preset = view?.presets[0];
  useEffect(() => {
    let live = true; setItems(null); setOverview(null); setDone(false); setError("");
    if (building && view?.championId) {
      const { championId, position, tier } = view;
      // The champion page's build first, so Draft shows the same Most played, Highest WR and Other; the client's top page only when it has none.
      const loadPreset = () => preset && props.onLoadBuild(championId, position, tier, preset.keystone, selectionFromPreset(preset)).then(value => { if (live) setItems(value); });
      void props.championApi.overview(championId, position, tier)
        .then(value => { if (!live) return; setOverview(value); if (!value?.build) return loadPreset(); }, reason => { if (live && !preset) throw reason; return live ? loadPreset() : undefined; })
        .catch(reason => { if (live) setError(String(reason)); })
        .finally(() => { if (live) setDone(true); });
    }
    return () => { live = false; };
  }, [building, view?.championId, view?.position, view?.tier, preset?.keystone]);
  const enemyKey = enemyIds.join(",");
  useEffect(() => {
    let live = true; setMatchups([]);
    if (building && view?.championId) void Promise.all(enemyIds.map(id => props.onLoadMatchup(view.championId, id, view.position, view.tier).catch(() => null)))
      .then(values => { if (live) setMatchups(values.filter((value): value is MatchupView => !!value)); });
    return () => { live = false; };
  }, [building, view?.championId, view?.position, view?.tier, enemyKey]);
  const build = useMemo<ChampionBuild | null>(() => overview?.build ?? (preset && items ? { runes: preset, spells: preset.spells, items, skillOrder: items.skillOrder ?? null } : null), [preset, items, overview?.build]);
  return { build, loading: !done, error, matchups };
}
