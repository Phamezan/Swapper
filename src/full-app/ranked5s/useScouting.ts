import { useMemo, useRef } from "react";
import type { Draft, EnemyRoleInfo } from "../champ-select-model";
import type { TierRow } from "../../runes/types";
import { ROLES } from "../championsModel";
import { likelyPicks, type LikelyRow } from "./likely";
import { championRoles, draftFacts, enemyChampions, enemyRoles, isSecondPhase, matrixRows, shownRows, unavailableIds, type DraftFacts, type MatrixRow, type Pools } from "./draft";
import { playedThere } from "./history";
import { assignRoles, laneOpponent, roleOdds, type ChampionByPlayer, type ChampionRoles, type TeamOdds } from "./roles";
import type { RankedScout, ScoutEnemy, ScoutRole } from "./types";

export type LaneOpponent = { enemy: ScoutEnemy; probability: number; championId: number };
export type Scouting = {
  enemies: ScoutEnemy[]; /** The role each player's card shows. */ roles: Record<string, ScoutRole>; matrix: MatrixRow[]; pools: Pools;
  likely: LikelyRow[]; /** Every enemy has locked a champion. */ allLocked: boolean; gone: ReadonlySet<number>; /** Hovered by your team: listed, but not yours to ban. */ allyHovers: ReadonlySet<number>;
  enemyInfo: EnemyRoleInfo[]; lane: LaneOpponent | null;
};

type Team = { enemies: ScoutEnemy[]; locks: ChampionByPlayer; odds: TeamOdds; assigned: Record<string, ScoutRole> };
const NO_ENEMIES: ScoutEnemy[] = [];

const isAllLocked = ({ enemies }: DraftFacts) => enemies.length === ROLES.length && enemies.every(({ locked }) => locked > 0);

/** The same object until its content changes, so an event that only moves the timer recomputes nothing. */
const useStable = <T,>(value: T): T => useMemo(() => value, [JSON.stringify(value)]);

function useTeam(scout: RankedScout | null, facts: DraftFacts, roles: ChampionRoles, now: number): Team {
  const enemies = scout?.enemies ?? NO_ENEMIES;
  const { locks, hovers } = useStable(enemyChampions(facts, enemies));
  const odds = useMemo(() => roleOdds(enemies, locks, hovers, now, roles), [enemies, locks, hovers, now, roles]);
  const assigned = useMemo(() => assignRoles(odds), [odds]);
  return { enemies, locks, odds, assigned };
}

function useLikely({ enemies, locks, odds }: Team, facts: DraftFacts, roles: ChampionRoles, now: number, gameId: number): LikelyRow[] {
  const shown = useRef<{ gameId: number; rows: LikelyRow[] }>({ gameId: 0, rows: [] });
  return useMemo(() => {
    // Also when a lock could not be matched to its player.
    const fresh = isAllLocked(facts) ? [] : likelyPicks({ enemies, odds, locks, bans: facts.bans, locked: facts.locked, secondPhase: isSecondPhase(facts), now, championRoles: roles });
    const rows = shownRows(shown.current.gameId === gameId ? shown.current.rows : [], fresh, facts);
    shown.current = { gameId, rows };
    return rows;
  }, [enemies, odds, locks, facts, now, roles, gameId]);
}

/** The player with the highest chance in your lane. */
function findLane({ enemies, odds, locks }: Team, role: string): LaneOpponent | null {
  const lane = ROLES.find(known => known === role);
  const found = lane && laneOpponent(odds, lane);
  const enemy = found && enemies.find(enemy => enemy.puuid === found.puuid);
  return enemy ? { enemy, probability: found.probability, championId: locks[enemy.puuid] ?? 0 } : null;
}

/** Everything the scouting column shows, and what it tells the rest of the page. Null while no enemy is known. */
export function useScouting({ draft, scout, roleLists, role }: { draft: Draft | null; scout: RankedScout | null; roleLists: Record<string, TierRow[]>; role: string }): Scouting | null {
  const facts = useStable(draftFacts(draft));
  const gameId = scout?.gameId ?? 0;
  const now = useMemo(() => Date.now(), [gameId]);
  const roles = useMemo(() => championRoles(roleLists), [roleLists]);
  const team = useTeam(scout, facts, roles, now);
  const { enemies, odds, assigned } = team;
  const likely = useLikely(team, facts, roles, now, gameId);
  const pools = useMemo<Pools>(() => Object.fromEntries(enemies.map(enemy => [enemy.puuid, {
    top: playedThere(enemy, "top"), jungle: playedThere(enemy, "jungle"), mid: playedThere(enemy, "mid"), adc: playedThere(enemy, "adc"), support: playedThere(enemy, "support"),
  }])), [enemies]);
  const matrix = useMemo(() => matrixRows(enemies, pools, now), [enemies, pools, now]);
  const enemyInfo = useMemo(() => enemyRoles(facts, enemies, odds, assigned), [facts, enemies, odds, assigned]);
  const gone = useMemo(() => new Set(unavailableIds(facts)), [facts]);
  const allyHovers = useMemo(() => new Set(facts.allyHovers), [facts]);
  if (!enemies.length) return null;
  return { enemies, roles: assigned, matrix, pools, likely, allLocked: isAllLocked(facts), gone, allyHovers, enemyInfo, lane: findLane(team, role) };
}
