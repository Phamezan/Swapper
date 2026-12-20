import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { loadMatchupGuide } from "./loadMatchupGuide";
import type { MatchupGuideResult } from "./matchupGuide";
import type { GuideAbilities } from "./MatchupGuideContent";

const guideKey = (champion: number, enemy: number, lane: string) => ["get_matchup_guide", champion, enemy, lane];

export function useMatchupGuide(champion: number, enemy: number, lane: string) {
  const active = champion > 0 && enemy > 0 && champion !== enemy;
  const queryClient = useQueryClient();
  // Register before the first read so a record change during startup restarts it.
  useEffect(() => {
    if (!active) return;
    const stop = listen("matchup_records_changed", () => {
      void queryClient.invalidateQueries({ queryKey: guideKey(champion, enemy, lane) });
    }).catch(() => () => {});
    return () => { void stop.then(unlisten => unlisten()); };
  }, [active, champion, enemy, lane, queryClient]);
  const guideQuery = useQuery({
    queryKey: guideKey(champion, enemy, lane),
    queryFn: () => loadMatchupGuide(champion, enemy, lane),
    enabled: active,
    retry: active ? undefined : false,
    staleTime: 0,
  });
  const abilitiesQuery = useQuery({
    queryKey: ["matchup_guide_abilities", champion, enemy],
    queryFn: async () => {
      const entries = await Promise.all([champion, enemy].map(async id =>
        [id, await invoke<GuideAbilities[number]>("full_app_abilities", { championId: id })] as const));
      return Object.fromEntries(entries) as GuideAbilities;
    },
    enabled: active,
    retry: active ? undefined : false,
  });
  const result: MatchupGuideResult | null = active ? guideQuery.data ?? null : null;
  const guide = result?.guide?.champion === champion && (result.guide.enemy === undefined || result.guide.enemy === enemy) && result.guide.lane === lane ? result.guide : null;
  const abilities: GuideAbilities = active ? abilitiesQuery.data ?? {} : {};
  return { guide, record: result?.record, abilities, loading: active && guideQuery.isPending };
}
