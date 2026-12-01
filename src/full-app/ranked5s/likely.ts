import { ROLES } from "../championsModel.ts";
import { cleanHistories, count, DAY_MS, isDated, isRole, sum, winRate } from "./history.ts";
import { championShares, perRole, type ChampionByPlayer, type ChampionRoles, type RoleOdds, type TeamOdds } from "./roles.ts";
import type { ScoutEnemy, ScoutGame, ScoutRank, ScoutRole } from "./types";

/** `winRate` is 0 to 1 and null when no result is known; `chance` is this player's own chance to pick the champion. */
export type LikelyContributor = { puuid: string; role: ScoutRole; probability: number; chance: number; games: number; winRate: number | null };
/** `strong` is the crown (the strongest enemy plays it), `comfort` the target (it takes someone off comfort).
 *  `chance` is the probability that at least one enemy picks the champion. */
export type LikelyRow = { championId: number; contributors: LikelyContributor[]; games: number; winRate: number | null; strong: boolean; comfort: boolean; chance: number; /** An enemy locked it. */ picked: boolean };
export type LikelyInput = {
  enemies: ScoutEnemy[];
  odds: TeamOdds;
  /** The role each player's card shows. */
  roles: Record<string, ScoutRole>;
  /** Enemy locks: these players pick nothing more. */
  locks: ChampionByPlayer;
  /** Enemy locks by seat, also those whose player is unknown. */
  picked: number[];
  bans: number[];
  /** Champions locked by either team. */
  locked: number[];
  secondPhase: boolean;
  now: number;
  championRoles?: ChampionRoles;
};

const RECENT_DAYS = 30;
/** shortcut: a season is the last 120 days, pass the real season start once a source provides it. */
const SEASON_DAYS = 120;
const OLDER_WEIGHT = 0.25;
const RANKED5S_WEIGHT = 2;
/** Weighted games of champions we never saw, added to every role's pool: the chance left for anything else. */
const UNSEEN_WEIGHT = 2;
/** A champion known by mastery alone counts like one older game. */
const MASTERY_WEIGHT = 0.25;
const COMFORT_SHARE = 0.4;
const MIN_MASTERY = 50_000;
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];
const DIVISIONS = ["IV", "III", "II", "I"];
const MAX_APEX_STEPS = 12;

type Usage = { championId: number; games: number; wins: number; known: number; byRole: RoleOdds };
type Entry = { championId: number; contributor: LikelyContributor; wins: number; known: number; strong: boolean; comfort: boolean; mastery: number };

function rankSteps(rank: ScoutRank | null): number | null {
  if (!rank) return null;
  const tier = rank.tier.toUpperCase();
  if (APEX_TIERS.includes(tier)) return TIERS.length * DIVISIONS.length + Math.min(MAX_APEX_STEPS, count(rank.lp) / 100);
  const index = TIERS.indexOf(tier);
  return index < 0 ? null : index * DIVISIONS.length + Math.max(0, DIVISIONS.indexOf(rank.division.toUpperCase()));
}

/** The higher of the current Solo and Flex rank; null when unranked in both. */
function rankStrength(enemy: ScoutEnemy): number | null {
  const steps = [rankSteps(enemy.solo), rankSteps(enemy.flex)].filter(value => value !== null);
  return steps.length ? Math.max(...steps) : null;
}

const inSeason = (game: ScoutGame, now: number) => !isDated(game) || now - game.at <= SEASON_DAYS * DAY_MS;

function comfortWeight(game: ScoutGame, now: number): number {
  const recent = isDated(game) && now - game.at <= RECENT_DAYS * DAY_MS;
  return (recent ? 1 : OLDER_WEIGHT) * (game.queue === "ranked5s" ? RANKED5S_WEIGHT : 1);
}

/** Games without a role follow the player's own split on the champion, else the champion's and the player's likely roles. */
function roleSplit(own: RoleOdds, championId: number, enemy: ScoutEnemy, input: LikelyInput): RoleOdds {
  const general = championShares(championId, input.championRoles ?? {});
  const likely = perRole(role => general[role] * (input.odds[enemy.puuid]?.[role] ?? 0));
  const source = [own, likely].find(split => sum(Object.values(split)) > 0) ?? general;
  const total = sum(Object.values(source));
  return perRole(role => source[role] / total);
}

function championUsage(championId: number, enemy: ScoutEnemy, history: ScoutGame[], input: LikelyInput): Usage {
  const games = history.filter(game => game.championId === championId);
  const known = games.filter(game => game.win !== null);
  const wins = known.filter(game => game.win).length;
  const card = enemy.topChampions.find(top => top.championId === championId);
  // The card's season total contains the games we already have.
  const extra = Math.max(0, count(card?.games) - games.length);
  const extraWins = Math.min(extra, Math.max(0, count(card?.wins) - wins));
  const weigh = (some: ScoutGame[]) => sum(some.map(game => comfortWeight(game, input.now)));
  const own = perRole(role => weigh(games.filter(game => game.role === role)));
  const split = roleSplit(own, championId, enemy, input);
  const played = weigh(games.filter(game => !isRole(game.role))) + extra * OLDER_WEIGHT;
  const roleless = games.length + extra > 0 ? played : MASTERY_WEIGHT;
  return {
    championId, games: games.length + extra, wins: wins + extraWins, known: known.length + extra,
    byRole: perRole(role => own[role] + roleless * split[role]),
  };
}

const mostLikely = (values: RoleOdds): ScoutRole =>
  ROLES.reduce<ScoutRole>((best, role) => (values[role] > values[best] ? role : best), ROLES[0]);

const masteryOf = (enemy: ScoutEnemy, championId: number) =>
  count(enemy.masteries.find(entry => entry.championId === championId)?.points);

/** Everything the player was seen on this season, and champions they have mastered. */
function championIds(enemy: ScoutEnemy, history: ScoutGame[]): number[] {
  const mastered = enemy.masteries.filter(({ points }) => count(points) >= MIN_MASTERY);
  const ids = [...history, ...enemy.topChampions.filter(top => count(top.games) > 0), ...mastered].map(({ championId }) => championId);
  return [...new Set(ids)].filter(id => id > 0);
}

/** One entry per champion this player may still pick. Their chances add up to less than 1: every role keeps
 *  `UNSEEN_WEIGHT` for champions nobody saw them on. */
function playerEntries(enemy: ScoutEnemy, history: ScoutGame[], strongest: number | null, gone: Set<number>, input: LikelyInput): Entry[] {
  const odds = input.odds[enemy.puuid];
  if (!odds) return [];
  const usages = championIds(enemy, history).map(id => championUsage(id, enemy, history, input));
  const open = usages.filter(usage => !gone.has(usage.championId));
  const roleTotal = perRole(role => sum(open.map(usage => usage.byRole[role])) + UNSEEN_WEIGHT);
  const effective = (usage: Usage) => sum(ROLES.map(role => odds[role] * usage.byRole[role]));
  const pool = sum((input.secondPhase ? open : usages).map(effective));
  const rank = rankStrength(enemy);
  return open.flatMap(usage => {
    const byRole = perRole(role => (odds[role] * usage.byRole[role]) / roleTotal[role]);
    const chance = sum(Object.values(byRole));
    if (!chance) return [];
    const role = mostLikely(byRole);
    return [{
      championId: usage.championId, wins: usage.wins, known: usage.known,
      contributor: { puuid: enemy.puuid, role, probability: odds[role], chance, games: usage.games, winRate: winRate(usage.wins, usage.known) },
      strong: usage.games > 0 && rank !== null && rank === strongest, comfort: usage.games > 0 && effective(usage) / pool >= COMFORT_SHARE,
      mastery: masteryOf(enemy, usage.championId),
    }];
  });
}

function mergeRow(championId: number, own: Entry[]): LikelyRow {
  const contributors = own.map(entry => entry.contributor).sort((a, b) => b.chance - a.chance);
  return {
    championId, contributors,
    games: sum(contributors.map(({ games }) => games)),
    winRate: winRate(sum(own.map(entry => entry.wins)), sum(own.map(entry => entry.known))),
    strong: own.some(entry => entry.strong),
    comfort: own.some(entry => entry.comfort),
    chance: 1 - contributors.reduce((none, { chance }) => none * (1 - chance), 1),
    picked: false,
  };
}

/** One row per champion, likeliest first, ties by mastery. */
function mergeRows(entries: Entry[]): LikelyRow[] {
  const of = (championId: number) => entries.filter(entry => entry.championId === championId);
  const mastery = (row: LikelyRow) => sum(of(row.championId).map(entry => entry.mastery));
  return [...new Set(entries.map(entry => entry.championId))]
    .map(championId => mergeRow(championId, of(championId)))
    .sort((a, b) => b.chance - a.chance || mastery(b) - mastery(a));
}

/** A locked champion, with the record of the player who locked it. */
function pickedRow(championId: number, enemies: ScoutEnemy[], season: (enemy: ScoutEnemy) => ScoutGame[], input: LikelyInput): LikelyRow {
  const enemy = enemies.find(({ puuid }) => input.locks[puuid] === championId && input.roles[puuid]);
  const row = { championId, contributors: [], games: 0, winRate: null, strong: false, comfort: false, chance: 1, picked: true };
  if (!enemy) return row;
  const role = input.roles[enemy.puuid], used = championUsage(championId, enemy, season(enemy), input);
  const record = { games: used.games, winRate: winRate(used.wins, used.known) };
  return { ...row, ...record, contributors: [{ puuid: enemy.puuid, role, probability: input.odds[enemy.puuid][role], chance: 1, ...record }] };
}

/** Every champion an enemy may still pick, likeliest first, then the ones they locked. */
export function likelyPicks(input: LikelyInput): LikelyRow[] {
  const gone = new Set([...input.bans, ...input.locked, ...Object.values(input.locks)]);
  const enemies = input.enemies.filter((enemy, i) => input.enemies.findIndex(other => other.puuid === enemy.puuid) === i);
  const histories = cleanHistories(enemies);
  const season = (enemy: ScoutEnemy) => (histories.get(enemy.puuid) ?? []).filter(game => inSeason(game, input.now));
  const strengths = enemies.map(rankStrength).filter(value => value !== null);
  const strongest = strengths.length ? Math.max(...strengths) : null;
  const open = mergeRows(enemies.filter(enemy => !input.locks[enemy.puuid])
    .flatMap(enemy => playerEntries(enemy, season(enemy), strongest, gone, input)));
  return [...open, ...input.picked.map(id => pickedRow(id, enemies, season, input))];
}

/** During your own ban turn: the same order with fresh numbers, without champions that became unavailable.
 *  New ones go after them and the enemies' locked champions last. */
export function freezeRows(previous: LikelyRow[], next: LikelyRow[], unavailable: Iterable<number>): LikelyRow[] {
  const gone = new Set(unavailable);
  const isOpen = (row: LikelyRow) => !row.picked && !gone.has(row.championId);
  const kept = previous.filter(isOpen).map(row => next.find(fresh => fresh.championId === row.championId) ?? row);
  return [...kept, ...next.filter(row => isOpen(row) && !kept.some(old => old.championId === row.championId)), ...next.filter(row => row.picked)];
}
