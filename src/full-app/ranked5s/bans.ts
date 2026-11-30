import { ROLES } from "../championsModel.ts";
import { cleanHistories, count, DAY_MS, isDated, isRole, sum, winRate } from "./history.ts";
import { championShares, perRole, type ChampionByPlayer, type ChampionRoles, type RoleOdds, type TeamOdds } from "./roles.ts";
import type { ScoutEnemy, ScoutGame, ScoutRank, ScoutRole } from "./types";

/** `winRate` is 0 to 1 and null when no result is known. */
export type BanContributor = { puuid: string; role: ScoutRole; probability: number; games: number; winRate: number | null };
/** `strong` is the crown (the strongest enemy plays it), `comfort` the target (it takes someone off comfort). */
export type BanRow = { championId: number; contributors: BanContributor[]; games: number; winRate: number | null; strong: boolean; comfort: boolean; score: number };
export type BanInput = {
  enemies: ScoutEnemy[];
  odds: TeamOdds;
  /** Enemy locks: banning against these players is pointless. */
  locks: ChampionByPlayer;
  bans: number[];
  /** Champions locked by either team. */
  locked: number[];
  allyHovers: number[];
  secondPhase: boolean;
  now: number;
  championRoles?: ChampionRoles;
};

const MAX_ROWS = 8;
const TOP_ROWS = 3;
const MIN_GAMES = 5;
/** The page hides role percentages below this. */
const MIN_PROBABILITY = 0.05;
const RECENT_DAYS = 30;
/** shortcut: a season is the last 120 days, pass the real season start once a source provides it. */
const SEASON_DAYS = 120;
const OLDER_WEIGHT = 0.25;
const RANKED5S_WEIGHT = 2;
/** Weighted games added to a role's pool, so one game in an off role is not a 100% share. */
const SHARE_SMOOTHING = 2;
/** Games at 50% added to every win rate. */
const WIN_RATE_PRIOR = 10;
const COMFORT_SHARE = 0.4;
const MIN_MASTERY = 50_000;
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];
const DIVISIONS = ["IV", "III", "II", "I"];
/** Iron IV 0.6, Diamond IV 1.2, Master 1.3, then +0.025 per 100 LP up to 1.6. */
const BASE_STRENGTH = 0.6;
const DIVISION_STRENGTH = 0.025;
const MAX_APEX_STEPS = 12;
/** Gold IV: unknown is neither a threat nor free. */
const UNRANKED_STRENGTH = 0.9;

type Usage = { championId: number; games: number; wins: number; known: number; byRole: RoleOdds };
type Entry = { championId: number; contributor: BanContributor; wins: number; known: number; strong: boolean; comfort: boolean; score: number; mastery: number };
type Reason = "strong" | "comfort";

function rankSteps(rank: ScoutRank | null): number | null {
  if (!rank) return null;
  const tier = rank.tier.toUpperCase();
  if (APEX_TIERS.includes(tier)) return TIERS.length * DIVISIONS.length + Math.min(MAX_APEX_STEPS, count(rank.lp) / 100);
  const index = TIERS.indexOf(tier);
  return index < 0 ? null : index * DIVISIONS.length + Math.max(0, DIVISIONS.indexOf(rank.division.toUpperCase()));
}

/** From the higher of the current Solo and Flex rank; null when unranked in both. */
function rankStrength(enemy: ScoutEnemy): number | null {
  const steps = [rankSteps(enemy.solo), rankSteps(enemy.flex)].filter(value => value !== null);
  return steps.length ? BASE_STRENGTH + DIVISION_STRENGTH * Math.max(...steps) : null;
}

const inSeason = (game: ScoutGame, now: number) => !isDated(game) || now - game.at <= SEASON_DAYS * DAY_MS;

function comfortWeight(game: ScoutGame, now: number): number {
  const recent = isDated(game) && now - game.at <= RECENT_DAYS * DAY_MS;
  return (recent ? 1 : OLDER_WEIGHT) * (game.queue === "ranked5s" ? RANKED5S_WEIGHT : 1);
}

/** Games without a role follow the player's own split on the champion, else the champion's and the player's likely roles. */
function roleSplit(own: RoleOdds, championId: number, enemy: ScoutEnemy, input: BanInput): RoleOdds {
  const general = championShares(championId, input.championRoles ?? {});
  const likely = perRole(role => general[role] * (input.odds[enemy.puuid]?.[role] ?? 0));
  const source = [own, likely].find(split => sum(Object.values(split)) > 0) ?? general;
  const total = sum(Object.values(source));
  return perRole(role => source[role] / total);
}

function championUsage(championId: number, enemy: ScoutEnemy, history: ScoutGame[], input: BanInput): Usage {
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
  const roleless = weigh(games.filter(game => !isRole(game.role))) + extra * OLDER_WEIGHT;
  return {
    championId, games: games.length + extra, wins: wins + extraWins, known: known.length + extra,
    byRole: perRole(role => own[role] + roleless * split[role]),
  };
}

const mostLikely = (values: RoleOdds): ScoutRole =>
  ROLES.reduce<ScoutRole>((best, role) => (values[role] > values[best] ? role : best), ROLES[0]);

const masteryOf = (enemy: ScoutEnemy, championId: number) =>
  count(enemy.masteries.find(entry => entry.championId === championId)?.points);

const contributor = (enemy: ScoutEnemy, role: ScoutRole, odds: RoleOdds, { games, wins, known }: Usage): BanContributor =>
  ({ puuid: enemy.puuid, role, probability: odds[role], games, winRate: winRate(wins, known) });

/** One entry per champion this player may take in a role they are likely to play. */
function playerEntries(enemy: ScoutEnemy, history: ScoutGame[], strongest: number | null, gone: Set<number>, input: BanInput): Entry[] {
  const odds = input.odds[enemy.puuid];
  if (!odds) return [];
  const ids = [...history.map(game => game.championId), ...enemy.topChampions.map(top => top.championId)].filter(id => id > 0);
  const usages = [...new Set(ids)].map(id => championUsage(id, enemy, history, input));
  const open = usages.filter(usage => !gone.has(usage.championId));
  const likely = perRole(role => (odds[role] >= MIN_PROBABILITY ? odds[role] : 0));
  const roleTotal = perRole(role => sum(usages.map(usage => usage.byRole[role])) + SHARE_SMOOTHING);
  const effective = (usage: Usage) => sum(ROLES.map(role => likely[role] * usage.byRole[role]));
  const pool = sum((input.secondPhase ? open : usages).map(effective));
  const rank = rankStrength(enemy);
  return open.filter(usage => usage.games >= MIN_GAMES).flatMap(usage => {
    const byRole = perRole(role => (likely[role] * usage.byRole[role]) / roleTotal[role]);
    const played = sum(Object.values(byRole));
    if (!played) return [];
    const poolShare = effective(usage) / pool;
    const shrunk = (usage.wins + WIN_RATE_PRIOR / 2) / (usage.known + WIN_RATE_PRIOR);
    return [{
      championId: usage.championId, wins: usage.wins, known: usage.known,
      contributor: contributor(enemy, mostLikely(byRole), odds, usage),
      strong: rank !== null && rank === strongest, comfort: poolShare >= COMFORT_SHARE,
      score: played * shrunk * (rank ?? UNRANKED_STRENGTH) * (input.secondPhase ? 1 + poolShare : 1),
      mastery: masteryOf(enemy, usage.championId),
    }];
  });
}

/** Mastery alone: no score and no reason, so these only follow the real rows. */
function masteryEntries(enemy: ScoutEnemy, history: ScoutGame[], gone: Set<number>, input: BanInput): Entry[] {
  const odds = input.odds[enemy.puuid];
  if (!odds) return [];
  const open = enemy.masteries.filter(({ championId, points }) => championId > 0 && !gone.has(championId) && count(points) >= MIN_MASTERY);
  return open.flatMap(({ championId, points }) => {
    const usage = championUsage(championId, enemy, history, input);
    const general = championShares(championId, input.championRoles ?? {});
    const role = mostLikely(perRole(role => odds[role] * general[role]));
    if (odds[role] < MIN_PROBABILITY) return [];
    return [{ championId, wins: usage.wins, known: usage.known, contributor: contributor(enemy, role, odds, usage), strong: false, comfort: false, score: 0, mastery: points }];
  });
}

function mergeRow(championId: number, entries: Entry[]): BanRow {
  const own = entries.filter(entry => entry.championId === championId).sort((a, b) => b.score - a.score || b.mastery - a.mastery);
  return {
    championId,
    contributors: own.map(entry => entry.contributor),
    games: sum(own.map(entry => entry.contributor.games)),
    winRate: winRate(sum(own.map(entry => entry.wins)), sum(own.map(entry => entry.known))),
    strong: own.some(entry => entry.strong),
    comfort: own.some(entry => entry.comfort),
    score: sum(own.map(entry => entry.score)),
  };
}

/** One row per champion, best first, ties by mastery. */
function mergeRows(entries: Entry[]): BanRow[] {
  const mastery = (row: BanRow) => sum(entries.filter(entry => entry.championId === row.championId).map(entry => entry.mastery));
  return [...new Set(entries.map(entry => entry.championId))]
    .map(championId => mergeRow(championId, entries))
    .sort((a, b) => b.score - a.score || mastery(b) - mastery(a));
}

/** Moves the best row with the reason into the first three, never at the cost of the other reason. */
function promote(rows: BanRow[], reason: Reason, other: Reason): BanRow[] {
  const top = rows.slice(0, TOP_ROWS), candidate = rows.find(row => row[reason]);
  if (!candidate || top.includes(candidate)) return rows;
  const replaceable = (row: BanRow) => candidate[other] || !row[other] || top.some(kept => kept !== row && kept[other]);
  const replaced = [...top].reverse().find(replaceable) ?? top[TOP_ROWS - 1];
  return [...top.filter(row => row !== replaced), candidate, replaced, ...rows.slice(TOP_ROWS).filter(row => row !== candidate)];
}

/** The champions worth banning, best first, at most eight. */
export function banList(input: BanInput): BanRow[] {
  const gone = new Set([...input.bans, ...input.locked, ...input.allyHovers, ...Object.values(input.locks)]);
  const enemies = input.enemies.filter((enemy, i) => input.enemies.findIndex(other => other.puuid === enemy.puuid) === i);
  const histories = cleanHistories(enemies);
  const season = (enemy: ScoutEnemy) => (histories.get(enemy.puuid) ?? []).filter(game => inSeason(game, input.now));
  const open = enemies.filter(enemy => !input.locks[enemy.puuid]);
  const strengths = enemies.map(rankStrength).filter(value => value !== null);
  const strongest = strengths.length ? Math.max(...strengths) : null;
  const rows = mergeRows(open.flatMap(enemy => playerEntries(enemy, season(enemy), strongest, gone, input)));
  const ranked = promote(promote(rows, "strong", "comfort"), "comfort", "strong");
  const fill = mergeRows(open.flatMap(enemy => masteryEntries(enemy, season(enemy), gone, input)))
    .filter(row => !rows.some(listed => listed.championId === row.championId));
  return [...ranked, ...fill].slice(0, MAX_ROWS);
}

/** During your own ban turn: the same order with fresh numbers, without champions that became unavailable.
 *  Freed slots fill from the end. */
export function freezeBans(previous: BanRow[], next: BanRow[], unavailable: Iterable<number>): BanRow[] {
  const gone = new Set(unavailable);
  const kept = previous.filter(row => !gone.has(row.championId)).map(row => next.find(fresh => fresh.championId === row.championId) ?? row);
  const added = next.filter(row => !gone.has(row.championId) && !kept.some(old => old.championId === row.championId));
  return [...kept, ...added].slice(0, MAX_ROWS);
}
