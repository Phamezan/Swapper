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
};

export type SavedGame = {
  id: number;
  at?: number | null;
  queue: string;
  placement: number;
  level?: number | null;
  lp_delta?: number | null;
  set?: number | null;
  units?: Unit[];
  traits?: Trait[];
  augments?: string[];
  lobby: LobbyPlayer[];
};

export type Dashboard = {
  fetched_at: number;
  stale: boolean;
  set?: number | null;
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
  top4: number | null;
  wins: number;
  winRate: number | null;
  avgLevel: number | null;
  lp: number | null;
  strip: number[];
};

export function summarize(games: SavedGame[], lp: number | null): Summary {
  const places = games.map(game => game.placement);
  const levels = games.flatMap(game => game.level == null ? [] : [game.level]);
  const wins = places.filter(place => place === 1).length;
  return {
    games: games.length,
    avgPlace: mean(places),
    top4: places.length ? places.filter(place => place <= 4).length / places.length : null,
    wins,
    winRate: places.length ? wins / places.length : null,
    avgLevel: mean(levels),
    lp,
    strip: places.slice(0, STRIP),
  };
}

export type MetaRow = { id: string; games: number; avg: number; trait?: string };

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
    id, games: places.length, avg: mean(places) ?? 0,
  })).sort((a, b) => b.games - a.games || a.avg - b.avg || a.id.localeCompare(b.id));
}

function carry(game: SavedGame) {
  const units = game.units ?? [];
  return [...units].sort((a, b) => (b.items?.length ?? 0) - (a.items?.length ?? 0) || (b.stars ?? 0) - (a.stars ?? 0))[0];
}

function leadTrait(game: SavedGame) {
  return [...(game.traits ?? [])].sort((a, b) => (b.style ?? 0) - (a.style ?? 0) || (b.count ?? 0) - (a.count ?? 0))[0];
}

export function meta(games: SavedGame[]) {
  const comps = new Map<string, { id: string; trait?: string; places: number[] }>();
  for (const game of games) {
    const unit = carry(game);
    if (!unit) continue;
    const trait = leadTrait(game)?.api_name;
    const key = `${unit.api_name}|${trait ?? ""}`;
    const row = comps.get(key) ?? { id: unit.api_name, trait, places: [] };
    row.places.push(game.placement);
    comps.set(key, row);
  }
  return {
    comps: [...comps.values()].map((row): MetaRow => ({
      id: row.id, trait: row.trait, games: row.places.length, avg: mean(row.places) ?? 0,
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

export function filterQueue(games: SavedGame[], queue: "all" | "ranked" | "double") {
  return queue === "all" ? games : games.filter(game => game.queue === queue);
}

export function placeTone(place: number) {
  return place === 1 ? "first" : place <= 4 ? "top" : "bot";
}
