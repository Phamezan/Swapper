// Pure TFT dashboard maths. The page hides any field this leaves null.
import { ladderScore } from "../dashboardModel.ts";

export type Rank = {
  tier: string;
  division?: string;
  lp: number;
  games?: number | null;
  wins?: number | null;
  top4?: number | null;
  avg_place?: number | null;
  server_rank?: number | null;
  server_percent?: number | null;
};

export type LpPoint = { at: number; tier: string; division?: string; lp: number };

export type Unit = { api_name: string; stars?: number | null; items?: string[] };
export type Trait = { api_name: string; count?: number | null; style?: number | null };

export type LobbyPlayer = {
  name?: string;
  placement: number;
  level?: number | null;
  units?: Unit[];
  traits?: Trait[];
  augments?: string[];
  me?: boolean;
  partner?: boolean;
};

export type TrackShop = {
  level: number | null;
  units: (string | null)[];
  /** Shown by a free reroll, so `rolls` leaves it out. */
  free?: boolean;
};

export type TrackRound = {
  round: string;
  level: number | null;
  start_gold: number | null;
  end_gold: number | null;
  /** Paid rolls only. */
  rolls: number;
  xp_buys: number;
  buys: number;
  /** Gold rises of unknown source (loot, streak gold or a sale), never proof of a sale. */
  sells: number;
  bought: string[];
  shops: TrackShop[];
  /** From the client log, in order. `shop` is the newest saved shop by then and can lag a few rolls.
   *  `copy_round`: earlier round of the last copy, when the merge waited for combat or the carousel to end. */
  star_ups?: { unit: string; stars: number; shop: number | null; copy_round?: string }[];
  partial: boolean;
};

export type GameTrack = {
  version: 2;
  /** The overlay saw round 1-x or 2-1 and kept reading to the last fight. */
  complete: boolean;
  /** Oldest first, one entry per round label that was seen. */
  rounds: TrackRound[];
};

export type SavedGame = {
  id: number;
  at?: number | null;
  ended_at?: number | null;
  queue: string;
  placement: number;
  level?: number | null;
  /** Riot's own figure for the gold left when eliminated; LoLCHESS lists it minutes after the game. */
  gold_left?: number | null;
  lp_delta?: number | null;
  duration?: number | null;
  set?: number | null;
  /** Saved in Swapper's own tft-history folder; only these can trigger the finish. */
  local?: boolean;
  units?: Unit[];
  traits?: Trait[];
  augments?: string[];
  lobby: LobbyPlayer[];
  track?: GameTrack | null;
};

export type Dashboard = {
  fetched_at: number;
  stale: boolean;
  set?: number | null;
  region?: string | null;
  source?: "lolchess" | "metatft" | null;
  ranked?: Rank | null;
  double_up?: Rank | null;
  lp: LpPoint[];
  games: SavedGame[];
};

const LADDER = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
const DIVISIONS = ["IV", "III", "II", "I"];
const TONES = ["inactive", "bronze", "silver", "gold", "prismatic"];

export const PAGE = 10;
export const STRIP = 20;

export function titleTier(tier: string) {
  const word = tier.trim();
  return word ? word.charAt(0) + word.slice(1).toLowerCase() : "";
}

export function rankLabel(rank: Rank) {
  const tier = titleTier(rank.tier);
  const division = rank.division?.trim();
  return division ? `${tier} ${division}` : tier;
}

/** Share of the current division, 0–1. Apex tiers have no division bar. */
export function divisionFill(rank: Rank) {
  if (LADDER.indexOf(rank.tier.toUpperCase()) < 0) return null;
  if (DIVISIONS.indexOf((rank.division ?? "").toUpperCase()) < 0) return null;
  return Math.min(1, Math.max(0, rank.lp / 100));
}

export function serverRank(rank: Rank) {
  const place = rank.server_rank && rank.server_rank > 0 ? rank.server_rank : null;
  const percent = rank.server_percent != null && Number.isFinite(rank.server_percent) ? rank.server_percent : null;
  if (place == null && percent == null) return null;
  return {
    place: place == null ? null : `#${place.toLocaleString("en-US")}`,
    percent: percent == null ? null : `Top ${percent.toLocaleString("en-US", { maximumFractionDigits: 3 })}%`,
  };
}

/** Newest `count` snapshots, oldest first, so the line reads left to right. */
export function lpWindow(points: LpPoint[], count: number) {
  return points.slice(0, count).reverse();
}

/** Ladder score of Master 0 LP; above it there are no divisions to climb. */
const APEX = 2800;

export type LpGuide = { score: number; label: string; tier: string; major: boolean };

/** Chart range from division floor to division ceiling, its labelled rank lines, and the next promotion. */
export function lpScale(scores: number[]) {
  const latest = scores[scores.length - 1];
  const lo = Math.floor(Math.min(...scores) / 100) * 100;
  const hi = (Math.floor(Math.max(...scores) / 100) + 1) * 100;
  const gate = latest < APEX ? (Math.floor(latest / 100) + 1) * 100 : null;
  // At most about five lines, counted from the next promotion so that one always shows.
  const step = Math.ceil((hi - lo) / 100 / 5) * 100;
  const guides: LpGuide[] = [];
  for (let score = lo; score <= hi; score += 100) {
    if ((score - (gate ?? hi)) % step) continue;
    const tier = score < APEX ? LADDER[Math.floor(score / 400)] : "MASTER";
    const label = score < APEX ? `${titleTier(tier)} ${DIVISIONS[(score % 400) / 100]}`
      : score === APEX ? "Master" : `${score - APEX} LP`;
    guides.push({ score, label, tier, major: score <= APEX && score % 400 === 0 });
  }
  return { lo, hi, guides, gate, toGate: gate == null ? null : gate - latest };
}

/** Net ladder LP from the oldest snapshot in the series to the newest. */
export function lpDelta(points: LpPoint[]) {
  if (points.length < 2) return null;
  const score = (point: LpPoint) => ladderScore({ tier: point.tier.toUpperCase(), division: (point.division ?? "").toUpperCase(), lp: point.lp });
  return score(points[points.length - 1]) - score(points[0]);
}

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

export type Summary = {
  games: number;
  avgPlace: number | null;
  top4Games: number;
  top4: number | null;
  wins: number;
  winRate: number | null;
  strip: number[];
};

export type Queue = "ranked" | "double";
const topLimit = (queue: Queue) => queue === "double" ? 2 : 4;

/** Summary for one queue only: mixing Double Up and ranked would compare different place scales. */
export function summarize(games: SavedGame[], queue: Queue = "ranked"): Summary {
  const pool = games.filter(game => game.queue === queue);
  const places = pool.map(game => game.placement);
  const wins = places.filter(place => place === 1).length;
  const top = topLimit(queue);
  const top4Games = places.filter(place => place >= 1 && place <= top).length;
  return {
    games: places.length,
    avgPlace: mean(places),
    top4Games,
    top4: places.length ? top4Games / places.length : null,
    wins,
    winRate: places.length ? wins / places.length : null,
    strip: places.slice(0, STRIP),
  };
}

export type MetaTrait = { id: string; count?: number; style?: number | null };
export type MetaRow = { id: string; second?: string; games: number; avg: number; traits: MetaTrait[] };

const LADDER_TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
const LADDER_DIVS = ["IV", "III", "II", "I"];

/** Division progress, including the LP still needed. Apex ranks have no bar. */
export function nextStep(rank: Rank) {
  const tier = rank.tier.toUpperCase();
  const division = (rank.division ?? "").toUpperCase();
  const tierIndex = LADDER_TIERS.indexOf(tier);
  const divisionIndex = LADDER_DIVS.indexOf(division);
  if (tierIndex < 0 || divisionIndex < 0) return null;
  const [nextTier, nextDivision] = divisionIndex < 3
    ? [tier, LADDER_DIVS[divisionIndex + 1]]
    : tierIndex < LADDER_TIERS.length - 1 ? [LADDER_TIERS[tierIndex + 1], "IV"] : ["MASTER", ""];
  return {
    fill: Math.min(1, Math.max(0, rank.lp / 100)),
    label: `${Math.max(0, 100 - rank.lp)} LP to ${titleTier(nextTier)} ${nextDivision}`.trim(),
  };
}

/** Marker on a log scale from Top 0.1% to all players. */
export function percentileMark(percent: number) {
  const value = Math.min(100, Math.max(0.1, percent));
  return (Math.log10(value) - Math.log10(0.1)) / (Math.log10(100) - Math.log10(0.1));
}

/** Place counts for one queue: eight places in ranked, four teams in Double Up. */
export function placementSpread(games: SavedGame[], queue: Queue = "ranked") {
  const count = queue === "double" ? 4 : 8;
  const counts = Array.from({ length: count }, () => 0);
  for (const game of games) {
    if (game.queue === queue && game.placement >= 1 && game.placement <= count) counts[game.placement - 1] += 1;
  }
  return counts;
}

export function gamesLabel(count: number) {
  return `${count} ${count === 1 ? "game" : "games"}`;
}

export function avgTone(avg: number) {
  return avg <= 3.5 ? "good" : avg <= 4.5 ? "mid" : "bad";
}

export function durationLabel(seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export const SNAPSHOT_SLACK_MS = 5 * 60 * 1000;

/** A poll can capture several ranked results. Its dot represents the latest one. */
export function chartPoints(lp: LpPoint[], games: SavedGame[], count: number) {
  const points = lpWindow(lp, count + 1);
  const hasPrevious = points.length > count;
  const ranked = games.flatMap(game => game.queue === "ranked" && game.ended_at != null
    ? [{ game, end: game.ended_at }] : []).sort((a, b) => a.end - b.end);
  let next = 0;
  // Process one off-screen snapshot so widening the window can't reuse its games.
  return points.map(point => {
    const matches: SavedGame[] = [];
    while (next < ranked.length && ranked[next].end <= point.at + SNAPSHOT_SLACK_MS) {
      matches.push(ranked[next].game);
      next++;
    }
    return { ...point, placement: matches[matches.length - 1]?.placement, matches };
  }).slice(hasPrevious ? 1 : 0);
}

export function lpCardSide(index: number, latest: number): "left" | "right" {
  return index * 2 < latest ? "left" : "right";
}

export function moreGamesLabel(count: number) {
  if (count <= 0) return null;
  return `+${count} more ${count === 1 ? "game" : "games"}`;
}

function tally(games: SavedGame[], ids: (game: SavedGame) => string[]) {
  const rows = new Map<string, number[]>();
  for (const game of games) {
    for (const id of new Set(ids(game).filter(Boolean))) {
      const places = rows.get(id) ?? [];
      places.push(game.placement);
      rows.set(id, places);
    }
  }
  return [...rows].map(([id, places]): MetaRow => ({
    id, games: places.length, avg: mean(places) ?? 0, traits: [],
  })).sort((a, b) => b.games - a.games || a.avg - b.avg || a.id.localeCompare(b.id));
}

function boardTraits(game: SavedGame): MetaTrait[] {
  return [...(game.traits ?? [])]
    .filter(trait => (trait.style ?? 0) > 0)
    .sort((a, b) => (b.style ?? 0) - (a.style ?? 0) || (b.count ?? 0) - (a.count ?? 0))
    .slice(0, 2)
    .map(trait => ({ id: trait.api_name, count: trait.count ?? undefined, style: trait.style }));
}

/** The main unit: most items first, then stars, then board order. */
export function carryUnit(game: SavedGame): Unit | null {
  const units = [...(game.units ?? [])];
  units.sort((a, b) => (b.items?.length ?? 0) - (a.items?.length ?? 0) || (b.stars ?? 0) - (a.stars ?? 0));
  return units[0] ?? null;
}

export function meta(games: SavedGame[]) {
  const comps = new Map<string, { id: string; second?: string; traits: MetaTrait[]; places: number[] }>();
  for (const game of games) {
    const units = [...(game.units ?? [])].sort((a, b) => (b.items?.length ?? 0) - (a.items?.length ?? 0) || (b.stars ?? 0) - (a.stars ?? 0));
    const unit = units[0];
    if (!unit) continue;
    const traits = boardTraits(game);
    const key = `${unit.api_name}|${traits.map(trait => trait.id).join("+")}`;
    const row = comps.get(key) ?? { id: unit.api_name, second: units[1]?.api_name, traits, places: [] };
    row.places.push(game.placement);
    comps.set(key, row);
  }
  return {
    comps: [...comps.values()].map((row): MetaRow => ({
      id: row.id, second: row.second, traits: row.traits, games: row.places.length, avg: mean(row.places) ?? 0,
    })).sort((a, b) => b.games - a.games || a.avg - b.avg),
    traits: tally(games, game => (game.traits ?? []).filter(trait => (trait.style ?? 0) > 0).map(trait => trait.api_name)),
    units: tally(games, game => (game.units ?? []).map(unit => unit.api_name)),
    items: tally(games, game => (game.units ?? []).flatMap(unit => unit.items ?? [])),
    augments: tally(games, game => game.augments ?? []),
  };
}

export function traitTone(style?: number | null) {
  return TONES[style ?? 0] ?? "inactive";
}

export type QueueFilter = "all" | "ranked" | "double";

const queueMemory = new Map<string, QueueFilter>();

function queueMemoryKey(accountId?: string | null, player?: string): string {
  return player ? `player:${player.toLowerCase()}` : `account:${accountId ?? ""}`;
}

/** Session-only queue filter keyed per account, with opponent profiles kept under their Riot ID. */
export function readQueueFilter(accountId?: string | null, player?: string): QueueFilter {
  return queueMemory.get(queueMemoryKey(accountId, player)) ?? "all";
}

export function rememberQueueFilter(accountId: string | null | undefined, player: string | undefined, queue: QueueFilter): void {
  queueMemory.set(queueMemoryKey(accountId, player), queue);
}

export function resetQueueFilterMemory(): void {
  queueMemory.clear();
}

export function filterQueue(games: SavedGame[], queue: QueueFilter) {
  return queue === "all" ? games : games.filter(game => game.queue === queue);
}

export function placeTone(place: number) {
  return place >= 1 && place <= 4 ? String(place) : "low";
}
