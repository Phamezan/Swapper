import type { Draft, EnemyRoleInfo } from "../champ-select-model";
import type { TierRow } from "../../runes/types";
import { crestForTier } from "../buildLogic.ts";
import { ROLES } from "../championsModel.ts";
import { cleanHistories, type playedThere } from "./history.ts";
import { freezeRows, type LikelyRow } from "./likely.ts";
import { perRole, roleShares, type ChampionByPlayer, type ChampionRoles, type RoleOdds, type TeamOdds } from "./roles.ts";
import type { RankedScout, ScoutEnemy, ScoutRank, ScoutRole, ScoutSourceState } from "./types";

/** The queues with the scouting column (710 is Ranked 5s). */
export const SCOUT_QUEUES: readonly number[] = [710];
const SECOND_PHASE_BANS = 6;
/** Roles below this do not count for the pick suggestions. */
const MIN_SHOWN = 0.05;
const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];

export const ROLE_NAMES: Record<ScoutRole, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };
export const isScoutQueue = (draft: Draft | null) => SCOUT_QUEUES.includes(draft?.queueId ?? 0);
export const playerName = (enemy: ScoutEnemy) => enemy.riotId.split("#")[0];

/** Everything scouting reads from a draft. Its JSON changes when one of these does, never with the timer. */
export type DraftFacts = {
  enemies: { cellId: number; locked: number; hovered: number }[];
  bans: number[]; locked: number[]; allyHovers: number[];
  bansDone: number; banning: boolean;
};

export function draftFacts(draft: Draft | null): DraftFacts {
  const members = [...(draft?.allies ?? []), ...(draft?.enemies ?? [])];
  const banTurns = (draft?.turns ?? []).filter(turn => turn.kind === "ban");
  return {
    enemies: (draft?.enemies ?? []).map(({ cellId = -1, locked, championId, hoverId = 0 }) =>
      ({ cellId, locked: locked ? championId : 0, hovered: locked ? 0 : hoverId || championId })),
    bans: draft?.bans ?? [],
    locked: members.filter(member => member.locked && member.championId > 0).map(member => member.championId),
    allyHovers: (draft?.allies ?? []).filter(member => !member.locked).map(member => member.hoverId ?? 0).filter(id => id > 0),
    bansDone: banTurns.filter(turn => turn.completed).length,
    banning: draft?.banTurn !== undefined,
  };
}

export const isSecondPhase = (facts: DraftFacts) => facts.bansDone >= SECOND_PHASE_BANS;
export const unavailableIds = (facts: DraftFacts) => [...facts.bans, ...facts.locked];

/** Enemy locks and hovers by player, through the seat each player sits on. */
export function enemyChampions(facts: DraftFacts, enemies: ScoutEnemy[]): { locks: ChampionByPlayer; hovers: ChampionByPlayer } {
  const seats = enemies.map(({ puuid, cellId }) => ({ puuid, seat: facts.enemies.find(seat => seat.cellId === cellId) }));
  return {
    locks: Object.fromEntries(seats.map(({ puuid, seat }) => [puuid, seat?.locked ?? 0])),
    hovers: Object.fromEntries(seats.map(({ puuid, seat }) => [puuid, seat?.hovered ?? 0])),
  };
}

/** Each champion's games per role, from the tier lists. */
export function championRoles(lists: Record<string, TierRow[]>): ChampionRoles {
  const entries = ROLES.flatMap(role => (lists[role] ?? []).map(row => ({ id: row.championId, role, games: row.games })));
  return entries.reduce<ChampionRoles>((all, { id, role, games }) => Object.assign(all, { [id]: { ...all[id], [role]: games } }), {});
}

export type Pools = Record<string, Record<ScoutRole, ReturnType<typeof playedThere>>>;
/** One player's own games: the share and the most played champion per role (0 without games), and the role played most. */
export type MatrixRow = { enemy: ScoutEnemy; shares: RoleOdds; champions: Record<ScoutRole, number>; main: ScoutRole | null };

/** Top mains first, players without games last. */
export function matrixRows(enemies: ScoutEnemy[], pools: Pools, now: number): MatrixRow[] {
  const histories = cleanHistories(enemies);
  const rows = enemies.map((enemy): MatrixRow => {
    const shares = roleShares(histories.get(enemy.puuid) ?? [], now);
    const most = ROLES.reduce<ScoutRole>((best, role) => (shares[role] > shares[best] ? role : best), ROLES[0]);
    return { enemy, shares, champions: perRole(role => pools[enemy.puuid]?.[role][0]?.championId ?? 0), main: shares[most] > 0 ? most : null };
  });
  const place = ({ main }: MatrixRow) => (main ? ROLES.indexOf(main) : ROLES.length);
  return rows.sort((a, b) => place(a) - place(b));
}

export const sharePercent = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);

/** The enemy cards from top to support. Seats whose player is unknown take the places that are left, without a role. */
export function enemyCards<T extends { cellId?: number }>(seats: T[], enemies: ScoutEnemy[], roles: Record<string, ScoutRole>): { seat: T; enemy?: ScoutEnemy; role?: ScoutRole }[] {
  const cards = seats.map(seat => {
    const enemy = enemies.find(({ puuid, cellId }) => cellId === seat.cellId && roles[puuid]);
    return { seat, enemy, role: enemy && roles[enemy.puuid] };
  });
  const unknown = cards.filter(({ role }) => !role);
  return [...ROLES.flatMap(role => cards.find(card => card.role === role) ?? unknown.shift() ?? []), ...unknown];
}

/** Whole percent; nothing solved is certain. */
export const percent = (value: number) => Math.min(99, Math.round(value * 100));

/** Your own ban may not take a champion your team wants. */
export const canBanRow = (championId: number, allyHovers: ReadonlySet<number>) => !allyHovers.has(championId);

/** A chance for a list row: never 0 or 100 for something that is only likely. */
export const chanceText = (value: number) => (value < 0.005 ? "<1%" : `${Math.min(99, Math.round(value * 100))}%`);

/** Solo before Flex: one rank fits the row. */
const shownRank = ({ solo, flex }: ScoutEnemy) => solo ?? flex;

/** The crest of the shown rank, `all` when unranked. */
export const rankCrest = (enemy: ScoutEnemy) => crestForTier(shownRank(enemy)?.tier);

/** The loading screen frame of the shown rank; empty when unranked. */
export function frameTier(enemy: ScoutEnemy): string {
  const crest = rankCrest(enemy);
  return crest === "all" ? "" : crest;
}

export function rankText(enemy: ScoutEnemy): string {
  const rank = shownRank(enemy);
  if (!rank) {
    if (enemy.rankChecked === null) return "Loading rank…";
    return enemy.rankChecked === false ? "Rank unavailable" : "Unranked";
  }
  return formatScoutRank(rank);
}

export function formatScoutRank({ tier, division, lp }: ScoutRank): string {
  const name = tier.charAt(0) + tier.slice(1).toLowerCase();
  return APEX_TIERS.includes(tier) ? `${name} ${lp} LP` : `${name} ${division}`.trim();
}

/** The list to show: frozen on your own ban turn, else fresh. */
export const shownRows = (previous: LikelyRow[], fresh: LikelyRow[], facts: DraftFacts): LikelyRow[] =>
  (facts.banning && previous.length ? freezeRows(previous, fresh, unavailableIds(facts)) : fresh);

/** The solved roles in the shape the pick suggestions use, so they and the cards tell the same story. */
export function enemyRoles(facts: DraftFacts, enemies: ScoutEnemy[], odds: TeamOdds, assigned: Record<string, ScoutRole>): EnemyRoleInfo[] {
  return facts.enemies.flatMap(({ cellId, locked, hovered }) => {
    const player = enemies.find(enemy => enemy.cellId === cellId);
    const championId = locked || hovered;
    if (!player || !odds[player.puuid] || championId <= 0) return [];
    const roles = ROLES.map(role => ({ role, weight: odds[player.puuid][role] })).filter(({ weight }) => weight >= MIN_SHOWN).sort((a, b) => b.weight - a.weight);
    return [{ championId, locked: locked > 0, assignedRole: assigned[player.puuid], roles }];
  });
}

const SOURCE_NAMES: [keyof RankedScout["sources"], string][] = [["card", "Riot player cards"], ["opgg", "OP.GG"], ["ugg", "u.gg"], ["client", "match history"]];
const isMissing = (state: ScoutSourceState) => state === "failed" || state === "partial";

/** One quiet line when a source failed or is off; empty otherwise. */
export function sourceNote({ sources }: RankedScout): string {
  const missing = SOURCE_NAMES.filter(([key]) => isMissing(sources[key])).map(([, name]) => name);
  if (missing.length) return `Some data is missing: ${missing.join(", ")}`;
  return sources.opgg === "off" && sources.ugg === "off" ? "Enemy lookup is off in Settings" : "";
}

export const isPending = ({ sources }: RankedScout) => Object.values(sources).includes("pending");
