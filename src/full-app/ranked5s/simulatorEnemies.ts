// Dev only: invented players for when the private fixture file is missing. No real names or ids.
import { cleanHistories } from "./history.ts";
import type { SimEnemy, SimScout } from "./simulatorChoices";
import type { ScoutGame, ScoutMet, ScoutRank, ScoutRole } from "./types";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const QUEUES = ["solo", "ranked5s", "flex", "solo"] as const;
type Habit = [championId: number, role: ScoutRole, games: number, wins: number];
type Met = [championId: number, role: ScoutRole, youWon: boolean, daysAgo: number, queue?: ScoutMet["queue"]];
type Invented = { name: string; solo: ScoutRank | null; flex?: ScoutRank; habits: Habit[]; met?: Met[] };

const PLAYERS: Invented[] = [
  {
    name: "Mosshorn Rook", solo: { tier: "DIAMOND", division: "II", lp: 41 },
    habits: [[59, "jungle", 14, 8], [113, "jungle", 9, 5], [64, "jungle", 8, 4], [233, "jungle", 5, 3], [24, "jungle", 3, 1], [24, "top", 4, 2], [150, "top", 3, 2], [79, "mid", 2, 1]],
    met: [[113, "jungle", true, 9]],
  },
  {
    name: "Velvet Static", solo: { tier: "GRANDMASTER", division: "I", lp: 612 },
    habits: [[61, "mid", 15, 10], [103, "mid", 11, 7], [84, "mid", 7, 4], [893, "mid", 6, 4], [238, "mid", 4, 2], [81, "adc", 6, 4], [145, "adc", 4, 2], [115, "adc", 3, 2]],
    met: [[61, "mid", false, 2], [61, "mid", false, 8], [103, "mid", true, 16], [81, "adc", true, 20], [84, "mid", false, 24], [103, "mid", true, 31, "flex"], [145, "adc", true, 37, "flex"]],
  },
  {
    // The longest name League allows.
    name: "ShadowweaverXVII", solo: { tier: "EMERALD", division: "I", lp: 70 },
    habits: [[81, "adc", 13, 7], [222, "adc", 10, 5], [145, "adc", 8, 4], [804, "adc", 5, 3], [115, "adc", 4, 2], [103, "mid", 5, 3], [61, "mid", 3, 1], [117, "support", 4, 2]],
    met: [[222, "adc", true, 5], [81, "adc", false, 18, "flex"]],
  },
  {
    name: "Brinebolt", solo: null, flex: { tier: "MASTER", division: "I", lp: 214 },
    habits: [[799, "top", 13, 8], [266, "top", 8, 4], [150, "top", 7, 4], [897, "top", 6, 3], [126, "top", 4, 2], [58, "top", 3, 1], [59, "jungle", 4, 2], [113, "jungle", 2, 1]],
  },
  {
    name: "Tin Lantern", solo: null,
    habits: [[111, "support", 12, 8], [201, "support", 9, 5], [43, "support", 7, 3], [89, "support", 6, 4], [267, "support", 5, 2], [432, "support", 3, 2], [43, "mid", 3, 1], [222, "adc", 4, 2]],
    met: [[201, "support", true, 2], [111, "support", false, 12, "flex"]],
  },
];

function games(player: number, habits: Habit[], now: number): ScoutGame[] {
  return habits.flatMap(([championId, role, count, wins], h) => Array.from({ length: count }, (_, i): ScoutGame => ({
    id: `invented-${player}-${h}-${i}`, at: now - (i * 2 + h + 1) * DAY_MS - h * HOUR_MS, queue: QUEUES[(i + h) % QUEUES.length], role, championId,
    // Wins spread evenly over the games.
    win: Math.floor(((i + 1) * wins) / count) > Math.floor((i * wins) / count), source: "opgg",
  })));
}

const met = ([championId, role, youWon, daysAgo, queue = "ranked5s"]: Met, now: number): ScoutMet => ({ championId, role, youWon, at: now - daysAgo * DAY_MS, queue });

/** Simulated mastery ladders per enemy seat: covers 50k+, 100k+, 500k+, 1M+ badges and unbadged (<50k) picks. */
const SIMULATED_MASTERIES: readonly (readonly number[])[] = [
  [1_240_000, 215_000, 68_000],
  [640_000, 165_000, 32_000],
  [310_000, 82_000],
  [88_000, 540_000, 24_000],
  [34_000, 128_000, 58_000],
];

/** Top played champions for one simulated enemy, deduplicated and sorted most played first. */
function topPlayedIds(enemy: SimEnemy, games: ScoutGame[]): number[] {
  const counts = new Map<number, number>();
  for (const game of games) if (game.championId > 0) counts.set(game.championId, (counts.get(game.championId) ?? 0) + 1);
  if (counts.size) return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
  return [...enemy.topChampions].filter(top => top.championId > 0 && top.games > 0)
    .sort((a, b) => b.games - a.games || a.championId - b.championId)
    .map(top => top.championId)
    .filter((id, i, list) => list.indexOf(id) === i);
}

/** Adds deterministic mastery points to a simulated scout when the fixture did not record any, so mastery badges show in the simulator. */
export function withSimulatedMasteries(scout: SimScout): SimScout {
  if (scout.enemies.some(enemy => enemy.masteries.length > 0)) return scout;
  const histories = cleanHistories(scout.enemies);
  const enemies = scout.enemies.map((enemy, i): SimEnemy => {
    const ladder = SIMULATED_MASTERIES[i % SIMULATED_MASTERIES.length];
    const masteries = topPlayedIds(enemy, histories.get(enemy.puuid) ?? []).slice(0, ladder.length)
      .map((championId, rank) => ({ championId, points: ladder[rank] }));
    return { ...enemy, masteries };
  });
  return { ...scout, enemies };
}

export function inventedScout(now: number): SimScout {
  const enemies = PLAYERS.map(({ name, solo, flex = null, habits, met: played = [] }, i): SimEnemy => ({
    puuid: `invented-${i}`, riotId: `${name}#TAG`, cellId: i, profileIconId: null, solo, flex,
    positionGames: {}, topChampions: [], masteries: [], games: games(i, habits, now), met: played.map(entry => met(entry, now)),
  }));
  return withSimulatedMasteries({ gameId: 1, enemies, sources: { card: "ok", opgg: "ok", ugg: "ok", client: "ok" } });
}
