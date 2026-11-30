import { useEffect, useMemo, useState } from "react";
import type { RunesPanelProps } from "../runes/RunesPanelProps";
import type { ChampionBuild, ChampionOverviewView, KeystoneBuildView, MatchupView } from "../runes/types";
import { selectionFromPreset } from "../runes/types";

/** The locked champion's build, and one matchup per possible laner. */
export function useDraftBuild(props: RunesPanelProps, building: boolean, enemyIds: number[]): { build: ChampionBuild | null; loading: boolean; error: string; matchups: MatchupView[] } {
  const { view } = props;
  const [items, setItems] = useState<KeystoneBuildView | null>(null);
  const [overview, setOverview] = useState<ChampionOverviewView | null>(null);
  const [matchups, setMatchups] = useState<MatchupView[]>([]);
  const [error, setError] = useState("");
  const preset = view?.presets[0];
  useEffect(() => {
    let live = true; setItems(null); setOverview(null); setError("");
    if (building && view?.championId) {
      if (preset) void props.onLoadBuild(view.championId, view.position, view.tier, preset.keystone, selectionFromPreset(preset)).then(value => { if (live) setItems(value); }).catch(reason => { if (live) setError(String(reason)); });
      void props.championApi.overview(view.championId, view.position, view.tier).then(value => { if (live) setOverview(value); }).catch(reason => { if (live) setError(String(reason)); });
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
  const build = useMemo<ChampionBuild | null>(() => preset && items ? { runes: preset, spells: preset.spells, items, skillOrder: items.skillOrder ?? overview?.build?.skillOrder ?? null } : overview?.build ?? null, [preset, items, overview?.build]);
  return { build, loading: !overview && !error, error, matchups };
}
