// Dev only: invented players for when the private fixture file is missing. No real names or ids.
import type { SimEnemy, SimScout } from "./simulatorChoices";
import type { ScoutGame, ScoutMet, ScoutRank, ScoutRole } from "./types";

const DAY_MS = 86_400_000;
type Habit = [championId: number, role: ScoutRole, games: number, wins: number];
type Met = [championId: number, role: ScoutRole, youWon: boolean, daysAgo: number];
type Invented = { name: string; solo: ScoutRank | null; flex?: ScoutRank; habits: Habit[]; met?: Met[] };

const PLAYERS: Invented[] = [
  { name: "Example", solo: { tier: "DIAMOND", division: "II", lp: 41 }, habits: [[59, "jungle", 12, 7], [113, "jungle", 7, 4], [64, "jungle", 5, 2], [150, "top", 2, 1]], met: [[113, "jungle", true, 9]] },
  { name: "Example Two", solo: { tier: "GRANDMASTER", division: "I", lp: 612 }, habits: [[61, "mid", 12, 9], [103, "mid", 7, 4], [81, "adc", 6, 4], [145, "adc", 4, 2]],
    met: [[61, "mid", false, 2], [61, "mid", false, 8], [103, "mid", true, 16], [81, "adc", true, 20], [81, "adc", false, 24], [103, "mid", true, 31]] },
  { name: "Example Three", solo: { tier: "EMERALD", division: "I", lp: 70 }, habits: [[81, "adc", 11, 6], [103, "mid", 9, 5], [84, "mid", 4, 2], [222, "adc", 3, 2]] },
  { name: "Example Four", solo: null, flex: { tier: "MASTER", division: "I", lp: 214 }, habits: [[799, "top", 13, 9], [266, "top", 7, 4], [150, "top", 5, 3], [59, "jungle", 4, 2]], met: [[799, "top", true, 2], [266, "top", false, 8]] },
  { name: "Example Five", solo: { tier: "DIAMOND", division: "III", lp: 12 }, habits: [[111, "support", 14, 9], [201, "support", 9, 5], [43, "support", 5, 2]], met: [[201, "support", true, 2]] },
];

function games(player: number, habits: Habit[], now: number): ScoutGame[] {
  return habits.flatMap(([championId, role, count, wins], h) => Array.from({ length: count }, (_, i): ScoutGame => ({
    id: `invented-${player}-${h}-${i}`, at: now - (i * 2 + h + 1) * DAY_MS, queue: i % 3 ? "solo" : "ranked5s", role, championId, win: i < wins, source: "opgg",
  })));
}

const met = ([championId, role, youWon, daysAgo]: Met, now: number): ScoutMet => ({ championId, role, youWon, at: now - daysAgo * DAY_MS, queue: "ranked5s" });

export function inventedScout(now: number): SimScout {
  const enemies = PLAYERS.map(({ name, solo, flex = null, habits, met: played = [] }, i): SimEnemy => ({
    puuid: `invented-${i}`, riotId: `${name}#TAG`, cellId: i, profileIconId: null, solo, flex,
    positionGames: {}, topChampions: [], masteries: [], games: games(i, habits, now), met: played.map(entry => met(entry, now)),
  }));
  return { gameId: 1, enemies, sources: { card: "ok", opgg: "ok", ugg: "ok", client: "ok" } };
}
