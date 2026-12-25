import { ROLES } from "../championsModel.ts";
import { cleanHistories, count, DAY_MS, isDated, isRole, sum } from "./history.ts";
import type { ScoutEnemy, ScoutGame, ScoutRole } from "./types";

export type RoleOdds = Record<ScoutRole, number>;
/** puuid to each role's probability, 0 to 1. */
export type TeamOdds = Record<string, RoleOdds>;
/** puuid to champion id; 0 or missing means none. */
export type ChampionByPlayer = Record<string, number>;
/** Champion id to how its games split over the roles, as games or shares. */
export type ChampionRoles = Record<number, Partial<RoleOdds>>;

/** A saved game has the role as it was really played, so it outweighs any looked-up game. */
const LOCAL_WEIGHT = 3;
const QUEUE_WEIGHT = { ranked5s: 2, clash: 2, flex: 1, solo: 0.5, normal: 0.25 };
const HALF_LIFE_DAYS = 30;
const UNDATED_WEIGHT = 0.5;
/** Pseudo-games per role, so a role never played stays possible. */
const ROLE_SMOOTHING = 0.2;
/** Card games carry no date, queue or champion: each counts little, and all of them together stay light. */
const CARD_GAME_WEIGHT = 0.15;
const CARD_MAX_WEIGHT = 10;
/** How much one weighted game together raises a matching joint assignment. */
const JOINT_STRENGTH = 0.5;
/** Weighted games the general champion prior is worth against the player's own games on it. */
const CHAMPION_PRIOR = 2;
const CHAMPION_ROLE_FLOOR = 0.02;
/** Own games on the locked champion already show the player's habits, so habits lose up to this much (of their exponent). */
const LOCK_HABIT_OVERLAP = 0.5;
const HOVER_POWER = 0.25;

const permutations = (roles: readonly ScoutRole[]): ScoutRole[][] =>
  roles.length ? roles.flatMap(role => permutations(roles.filter(other => other !== role)).map(rest => [role, ...rest])) : [[]];
const ASSIGNMENTS = permutations(ROLES);

export const mostLikely = (values: RoleOdds): ScoutRole =>
  ROLES.reduce<ScoutRole>((best, role) => (values[role] > values[best] ? role : best), ROLES[0]);

export const perRole = (value: (role: ScoutRole) => number): RoleOdds =>
  Object.fromEntries(ROLES.map(role => [role, value(role)])) as RoleOdds;

function gameWeight(game: ScoutGame, now: number): number {
  const recency = isDated(game) ? 0.5 ** (Math.max(0, now - game.at) / DAY_MS / HALF_LIFE_DAYS) : UNDATED_WEIGHT;
  return recency * (game.source === "local" ? LOCAL_WEIGHT : QUEUE_WEIGHT[game.queue]);
}

const roleWeight = (games: ScoutGame[], role: ScoutRole, now: number) =>
  sum(games.filter(game => game.role === role).map(game => gameWeight(game, now)));

/** Only the card's games beyond those already in the history, as the two overlap. */
function cardWeights(enemy: ScoutEnemy, games: ScoutGame[]): RoleOdds {
  const extra = perRole(role =>
    Math.max(0, count(enemy.positionGames[role]) - games.filter(game => game.role === role).length) * CARD_GAME_WEIGHT);
  const scale = Math.min(1, CARD_MAX_WEIGHT / (sum(Object.values(extra)) || 1));
  return perRole(role => extra[role] * scale);
}

/** How a player's own games split over the roles: no prior and no teammates, zeros without games. */
export function roleShares(games: ScoutGame[], now: number): RoleOdds {
  const weight = perRole(role => roleWeight(games, role, now));
  const total = sum(Object.values(weight)) || 1;
  return perRole(role => weight[role] / total);
}

function habits(enemy: ScoutEnemy, games: ScoutGame[], now: number): RoleOdds {
  const card = cardWeights(enemy, games);
  const weight = perRole(role => roleWeight(games, role, now) + card[role] + ROLE_SMOOTHING);
  const total = sum(Object.values(weight));
  return perRole(role => weight[role] / total);
}

/** The champion's general role split, even over all roles when unknown. */
export function championShares(championId: number, championRoles: ChampionRoles): RoleOdds {
  const known = championRoles[championId] ?? {};
  const total = sum(ROLES.map(role => count(known[role])));
  return perRole(role => (total ? count(known[role]) / total : 1 / ROLES.length));
}

function championOdds(championId: number, games: ScoutGame[], championRoles: ChampionRoles, now: number): { odds: RoleOdds; ownShare: number } {
  const own = games.filter(game => game.championId === championId && isRole(game.role));
  const total = sum(own.map(game => gameWeight(game, now)));
  const prior = championShares(championId, championRoles);
  const odds = perRole(role => Math.max(CHAMPION_ROLE_FLOOR, (roleWeight(own, role, now) + CHAMPION_PRIOR * prior[role]) / (total + CHAMPION_PRIOR)));
  return { odds, ownShare: total / (total + CHAMPION_PRIOR) };
}

type SharedGame = { weight: number; roles: (ScoutRole | null)[] };

/** Games at least two of the enemies have in common, with the role each of them had. */
function sharedGames(histories: ScoutGame[][], now: number): SharedGame[] {
  const ids = new Set(histories.flat().map(game => game.id).filter(Boolean));
  return [...ids].flatMap(id => {
    const copies = histories.map(games => games.find(game => game.id === id && isRole(game.role)));
    const found = copies.filter(game => game !== undefined);
    if (found.length < 2) return [];
    return [{ weight: Math.max(...found.map(game => gameWeight(game, now))), roles: copies.map(game => game?.role || null) }];
  });
}

const pairs = (n: number) => (n * (n - 1)) / 2;

/** Every pair of players in the roles they had together supports the assignment; all five together count fully. */
function jointFactor(assignment: ScoutRole[], shared: SharedGame[]): number {
  return 1 + JOINT_STRENGTH * sum(shared.map(({ weight, roles }) => {
    const size = roles.filter(Boolean).length;
    const matched = roles.filter((role, i) => role === assignment[i]).length;
    return (weight * ((size - 1) / (ROLES.length - 1)) * pairs(matched)) / pairs(size);
  }));
}

/** Joint role probabilities. Enemies beyond five and repeats of one player are ignored. With fewer than five
 *  enemies the missing seats are unknown, so each player still sums to 1 but a role may sum to less. */
export function roleOdds(
  enemies: ScoutEnemy[], locks: ChampionByPlayer, hovers: ChampionByPlayer, now: number, championRoles: ChampionRoles = {},
): TeamOdds {
  const team = enemies.filter((enemy, i) => enemies.findIndex(other => other.puuid === enemy.puuid) === i).slice(0, ROLES.length);
  const byPlayer = cleanHistories(team);
  const histories = team.map(enemy => byPlayer.get(enemy.puuid) ?? []);
  const weights = team.map((enemy, i) => {
    const { puuid } = enemy, lock = locks[puuid], hover = hovers[puuid];
    const habit = habits(enemy, histories[i], now);
    if (!lock && !hover) return habit;
    const { odds, ownShare } = championOdds(lock || hover, histories[i], championRoles, now);
    return perRole(role => (lock ? habit[role] ** (1 - LOCK_HABIT_OVERLAP * ownShare) * odds[role] : habit[role] * odds[role] ** HOVER_POWER));
  });
  const shared = sharedGames(histories, now);
  const scored = ASSIGNMENTS.map(roles => ({ roles, score: weights.reduce((score, weight, i) => score * weight[roles[i]], jointFactor(roles, shared)) }));
  const total = sum(scored.map(({ score }) => score));
  const marginal = (i: number) => perRole(role => sum(scored.filter(({ roles }) => roles[i] === role).map(({ score }) => score)) / total);
  return Object.fromEntries(team.map((enemy, i) => [enemy.puuid, marginal(i)]));
}

/** Every player in a role of their own: the assignment whose chances add up highest. */
export function assignRoles(odds: TeamOdds): Record<string, ScoutRole> {
  const players = Object.entries(odds);
  const total = (roles: ScoutRole[]) => sum(players.map(([, chances], i) => chances[roles[i]]));
  const best = ASSIGNMENTS.reduce((found, roles) => (total(roles) > total(found) ? roles : found));
  return Object.fromEntries(players.map(([puuid], i) => [puuid, best[i]]));
}

/** The enemy most likely in the role; null when nobody can be. */
export function laneOpponent(odds: TeamOdds, role: ScoutRole): { puuid: string; probability: number } | null {
  return Object.entries(odds)
    .map(([puuid, roles]) => ({ puuid, probability: roles[role] }))
    .filter(({ probability }) => probability > 0)
    .sort((a, b) => b.probability - a.probability)[0] ?? null;
}
