import type { Draft, EnemyRoleInfo } from "../champ-select-model";
import type { TierRow } from "../../runes/types";
import { crestForTier } from "../buildLogic.ts";
import { ROLES } from "../championsModel.ts";
import { cleanHistories, count, type playedThere } from "./history.ts";
import { freezeRows, type LikelyRow } from "./likely.ts";
import { perRole, roleShares, type ChampionByPlayer, type ChampionRoles, type RoleOdds, type TeamOdds } from "./roles.ts";
import type { RankedScout, ScoutEnemy, ScoutRank, ScoutRole, ScoutSourceState } from "./types";

/** The matchmade queues with the scouting column (710 Ranked 5s, 700 Clash). Custom/tournament drafts set `draft.scoutable`. */
export const SCOUT_QUEUES: readonly number[] = [710, 700];
const SECOND_PHASE_BANS = 6;
/** Roles below this do not count for the pick suggestions. */
const MIN_SHOWN = 0.05;
const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];

export const ROLE_NAMES: Record<ScoutRole, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };
export const isScoutQueue = (draft: Draft | null) => Boolean(draft?.scoutable) || SCOUT_QUEUES.includes(draft?.queueId ?? 0);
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

/** One small card beside the hero: an off-role with its share, or another champion of the main role. */
export type MiniCard = { kind: "off-role" | "main-pool"; role: ScoutRole; championId: number; share: number; games: number; mastery: number };
export const MINI_CARDS = 4;

const byPoints = ({ masteries }: ScoutEnemy) => [...masteries].sort((a, b) => count(b.points) - count(a.points));
const masteryPoints = ({ masteries }: ScoutEnemy, championId: number) => count(masteries.find(entry => entry.championId === championId)?.points);

/** The hero's champion: the main role's most played, else the card's top champion, else the highest mastery; 0 when none. */
export const heroChampion = ({ enemy, champions, main }: MatrixRow): number =>
  (main ? champions[main] : 0) || enemy.topChampions.find(top => top.championId > 0)?.championId || byPoints(enemy).find(entry => entry.championId > 0)?.championId || 0;

/** Up to four cards: every off-role by share, then the main role's next champions, then the card's and mastery's, never one already shown. */
export function matrixMiniCards(row: MatrixRow, pools: Pools): MiniCard[] {
  const { enemy, shares, champions, main } = row;
  if (!main) return [];
  const off = ROLES.filter(role => role !== main && shares[role] > 0).sort((a, b) => shares[b] - shares[a])
    .map((role): MiniCard => ({ kind: "off-role", role, championId: champions[role], share: shares[role], games: 0, mastery: masteryPoints(enemy, champions[role]) }));
  const shown = new Set([heroChampion(row), ...off.map(card => card.championId)]);
  const candidates = [
    ...(pools[enemy.puuid]?.[main] ?? []).map(({ championId, games }) => ({ championId, games })),
    ...enemy.topChampions.map(({ championId, games }) => ({ championId, games: count(games) })),
    ...byPoints(enemy).map(({ championId }) => ({ championId, games: 0 })),
  ];
  const pool = candidates
    .filter(({ championId }, i) => championId > 0 && !shown.has(championId) && candidates.findIndex(other => other.championId === championId) === i)
    .map(({ championId, games }): MiniCard => ({ kind: "main-pool", role: main, championId, share: shares[main], games, mastery: masteryPoints(enemy, championId) }));
  return [...off, ...pool].slice(0, MINI_CARDS);
}

/** What the pointer links across the rail: a likely pick and its players, or one player. */
export type ScoutLink = { kind: "pick"; championId: number; contributors: { puuid: string; role: ScoutRole }[] } | { kind: "player"; puuid: string };

/** Mastery worth a badge. */
export const MASTERY_BADGE = 50_000;

/** Compact mastery points, rounded down so 999,999 never reads 1000k; empty below `min`. */
export function formatMastery(points: number, min = MASTERY_BADGE): string {
  if (!(points >= min) || points <= 0) return "";
  if (points >= 1_000_000) return `${Math.floor(points / 100_000) / 10}M`;
  return points >= 1_000 ? `${Math.floor(points / 1_000)}k` : `${Math.floor(points)}`;
}

/** The badge's step of prominence. */
export const masteryTier = (points: number) =>
  (points >= 1_000_000 ? "is-mastery-apex" : points >= 500_000 ? "is-mastery-high" : points >= 100_000 ? "is-mastery-mid" : "");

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
