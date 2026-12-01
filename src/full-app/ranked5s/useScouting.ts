import { useMemo, useRef, useState } from "react";
import type { Draft, EnemyRoleInfo } from "../champ-select-model";
import type { TierRow } from "../../runes/types";
import { ROLES } from "../championsModel";
import { likelyPicks, type LikelyRow } from "./likely";
import { bestRoles, championRoles, draftFacts, enemyChampions, enemyRoles, isSecondPhase, pinsOf, rowOrder, shownRows, unavailableIds, type DraftFacts } from "./draft";
import { playedThere } from "./history";
import { laneOpponent, pinRole, roleOdds, type ChampionByPlayer, type ChampionRoles, type Pins, type TeamOdds } from "./roles";
import type { RankedScout, ScoutEnemy, ScoutRole } from "./types";

export type Pool = ReturnType<typeof playedThere>;
export type LaneOpponent = { enemy: ScoutEnemy; role: ScoutRole; probability: number; pinned: boolean; championId: number };
export type Scouting = {
  enemies: ScoutEnemy[]; odds: TeamOdds; best: Record<string, ScoutRole>; locks: ChampionByPlayer;
  pools: Record<string, Record<ScoutRole, Pool>>; pins: Pins; pin: (puuid: string, role: ScoutRole) => void;
  likely: LikelyRow[]; gone: ReadonlySet<number>; /** Hovered by your team: listed, but not yours to ban. */ allyHovers: ReadonlySet<number>; picksOver: boolean;
  enemyInfo: EnemyRoleInfo[]; lane: LaneOpponent | null;
};

type Team = { enemies: ScoutEnemy[]; locks: ChampionByPlayer; odds: TeamOdds; best: Record<string, ScoutRole> };
const NO_ENEMIES: ScoutEnemy[] = [];

/** The same object until its content changes, so an event that only moves the timer recomputes nothing. */
const useStable = <T,>(value: T): T => useMemo(() => value, [JSON.stringify(value)]);

function usePins(gameId: number) {
  const [saved, setSaved] = useState({ gameId: 0, pins: {} as Pins });
  const pins = pinsOf(saved, gameId);
  const pin = (puuid: string, role: ScoutRole) => setSaved(current => ({ gameId, pins: pinRole(pinsOf(current, gameId), puuid, role) }));
  return { pins, pin };
}

function useTeam(scout: RankedScout | null, facts: DraftFacts, pins: Pins, roles: ChampionRoles, now: number): Team {
  const enemies = scout?.enemies ?? NO_ENEMIES;
  const { locks, hovers } = useStable(enemyChampions(facts, enemies));
  const odds = useMemo(() => roleOdds(enemies, locks, hovers, pins, now, roles), [enemies, locks, hovers, pins, now, roles]);
  const best = useMemo(() => bestRoles(odds), [odds]);
  return { enemies, locks, odds, best };
}

function useLikely({ enemies, locks, odds }: Team, facts: DraftFacts, roles: ChampionRoles, now: number, gameId: number): LikelyRow[] {
  const shown = useRef<{ gameId: number; rows: LikelyRow[] }>({ gameId: 0, rows: [] });
  return useMemo(() => {
    if (facts.enemiesLocked) return [];
    const fresh = likelyPicks({ enemies, odds, locks, bans: facts.bans, locked: facts.locked, secondPhase: isSecondPhase(facts), now, championRoles: roles });
    const rows = shownRows(shown.current.gameId === gameId ? shown.current.rows : [], fresh, facts);
    shown.current = { gameId, rows };
    return rows;
  }, [enemies, odds, locks, facts, now, roles, gameId]);
}

function useRows(best: Record<string, ScoutRole>, frozen: boolean, gameId: number): string[] {
  const order = useRef<{ gameId: number; rows: string[] }>({ gameId: 0, rows: [] });
  return useMemo(() => {
    const rows = rowOrder(order.current.gameId === gameId ? order.current.rows : [], best, frozen);
    order.current = { gameId, rows };
    return rows;
  }, [best, frozen, gameId]);
}

/** The player with the highest chance in your lane. */
function findLane({ enemies, odds, locks }: Team, role: string, pins: Pins): LaneOpponent | null {
  const lane = ROLES.find(known => known === role);
  const found = lane && laneOpponent(odds, lane);
  const enemy = found && enemies.find(enemy => enemy.puuid === found.puuid);
  return enemy ? { enemy, role: lane, probability: found.probability, pinned: pins[enemy.puuid] === lane, championId: locks[enemy.puuid] ?? 0 } : null;
}

/** Everything the scouting column shows, and what it tells the rest of the page. Null while no enemy is known. */
export function useScouting({ draft, scout, roleLists, role }: { draft: Draft | null; scout: RankedScout | null; roleLists: Record<string, TierRow[]>; role: string }): Scouting | null {
  const facts = useStable(draftFacts(draft));
  const gameId = scout?.gameId ?? 0;
  const now = useMemo(() => Date.now(), [gameId]);
  const roles = useMemo(() => championRoles(roleLists), [roleLists]);
  const { pins, pin } = usePins(gameId);
  const team = useTeam(scout, facts, pins, roles, now);
  const { enemies, odds, best, locks } = team;
  const likely = useLikely(team, facts, roles, now, gameId);
  const rows = useRows(best, facts.bansStarted, gameId);
  const pools = useMemo(() => Object.fromEntries(enemies.map(enemy => [enemy.puuid,
    Object.fromEntries(ROLES.map(role => [role, playedThere(enemy, role)])) as Record<ScoutRole, Pool>])), [enemies]);
  const enemyInfo = useMemo(() => enemyRoles(facts, enemies, odds, best), [facts, enemies, odds, best]);
  const gone = useMemo(() => new Set(unavailableIds(facts)), [facts]);
  const allyHovers = useMemo(() => new Set(facts.allyHovers), [facts]);
  if (!enemies.length) return null;
  return {
    enemies: rows.flatMap(puuid => enemies.find(enemy => enemy.puuid === puuid) ?? []), odds, best, locks, pools, pins, pin, likely, gone, allyHovers,
    picksOver: facts.enemiesLocked, enemyInfo, lane: findLane(team, role, pins),
  };
}
