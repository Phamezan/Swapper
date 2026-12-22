// Pure match-finish logic: which saved game plays, and the order the lobby falls.
import { nextStep, rankLabel, type LobbyPlayer, type Rank, type SavedGame } from "./dashboardModel.ts";

export const FINISH_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export const FINISH_INTRO_MS = 220;
export const FINISH_STEP_MS = 280;
export const FINISH_OWN_DELAY_MS = 120;
export const FINISH_OWN_DRAIN_MS = 360;
export const FINISH_RESULT_MIN_MS = 1700;
export const FINISH_TARGET_MS = 3600;
export const FINISH_SKIP_HOLD_MS = 260;
export const FINISH_LP_MS = 650;
export const FINISH_FLY_MS = 360;
export const FINISH_FADE_MS = 200;
export const FINISH_REDUCED_HOLD_MS = 1200;

export type FinishSeen = { id: number | null; at: number | null };
export type FinishPhase = "drain" | "result" | "done";

const PLACE_TITLES = ["First place", "Second place", "Third place", "Fourth place", "Fifth place", "Sixth place", "Seventh place", "Eighth place"];
export function finishPlaceTitle(place: number) {
  return PLACE_TITLES[place - 1] ?? `${place}th place`;
}

export function finishSeenKey(accountId: string) {
  return `swapper.tft.finish.${accountId}`;
}

export function parseFinishSeen(raw: string | null): FinishSeen | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!("id" in value) && !("at" in value)) return null;
    const id = typeof value.id === "number" && Number.isFinite(value.id) ? value.id : null;
    const at = typeof value.at === "number" && Number.isFinite(value.at) ? value.at : null;
    return { id, at };
  } catch {
    return null;
  }
}

const gameTime = (game: SavedGame) => game.ended_at ?? game.at ?? null;

/**
 * Decides the one game, if any, to play now. With no remembered game the newest
 * one becomes the baseline and nothing plays (an app update must stay quiet).
 */
export function nextFinishGame(games: SavedGame[], seen: FinishSeen | null, now: number) {
  const ordered = [...games].sort((a, b) => (gameTime(b) ?? -Infinity) - (gameTime(a) ?? -Infinity) || b.id - a.id);
  if (seen == null) {
    return ordered.length
      ? { game: null, seen: { id: ordered[0].id, at: gameTime(ordered[0]) } }
      : { game: null, seen: { id: null, at: null } };
  }
  let newer: SavedGame[];
  if (seen.id == null) {
    newer = ordered;
  } else {
    const index = ordered.findIndex(game => game.id === seen.id);
    newer = index >= 0
      ? ordered.slice(0, index)
      : ordered.filter(game => {
        const at = gameTime(game);
        return at != null && seen.at != null && at > seen.at;
      });
  }
  const candidate = newer.find(game => game.local === true);
  if (!candidate) return { game: null, seen };
  const at = gameTime(candidate);
  const nextSeen = { id: candidate.id, at };
  if (at == null || now - at > FINISH_MAX_AGE_MS) return { game: null, seen: nextSeen };
  return { game: candidate, seen: nextSeen };
}

export type FinishBar = { place: number; label: string; me: boolean };
export type FinishLadder = { bars: FinishBar[]; fall: FinishBar[] };

function playerLabel(player: LobbyPlayer) {
  return (player.name ?? "").split("#")[0].trim();
}

/** Bars use only placements present in the saved lobby (plus the player's own). */
export function finishLadder(game: SavedGame): FinishLadder {
  const double = game.queue === "double";
  const max = double ? 4 : 8;
  const own = Number.isInteger(game.placement) && game.placement >= 1 && game.placement <= max ? game.placement : null;
  const byPlace = new Map<number, LobbyPlayer[]>();
  for (const player of game.lobby ?? []) {
    if (!Number.isInteger(player.placement) || player.placement < 1 || player.placement > max) continue;
    const list = byPlace.get(player.placement);
    if (list) list.push(player);
    else byPlace.set(player.placement, [player]);
  }
  if (own != null && !byPlace.has(own)) byPlace.set(own, []);
  const bars = [...byPlace.entries()].sort(([a], [b]) => a - b).map(([place, players]): FinishBar => {
    const me = place === own || players.some(player => player.me === true);
    const name = playerLabel(players[0] ?? { placement: place });
    let label: string;
    if (me) label = double ? "Your team" : "You";
    else if (double) label = `Team ${place}`;
    else label = name || `Player ${place}`;
    return { place, label, me };
  });
  if (own == null) return { bars, fall: [...bars].sort((a, b) => b.place - a.place) };
  const ownBar = bars.find(bar => bar.place === own)!;
  const fall = [...bars.filter(bar => bar.place > own).sort((a, b) => b.place - a.place), ownBar];
  return { bars, fall };
}

export type FinishLp = {
  delta: number;
  change: string;
  from: number | null;
  to: number | null;
  rank: string | null;
  next: string | null;
  fill: number | null;
};

/** LP appears only when the saved game already carries its LP change. */
export function finishLp(game: SavedGame, rank: Rank | null | undefined): FinishLp | null {
  if (game.lp_delta == null || !Number.isFinite(game.lp_delta)) return null;
  const delta = game.lp_delta;
  const change = `${delta > 0 ? "+" : ""}${delta} LP`;
  if (!rank) return { delta, change, from: null, to: null, rank: null, next: null, fill: null };
  const step = nextStep(rank);
  const to = rank.lp;
  const from = Math.max(0, to - delta);
  return {
    delta,
    change,
    from,
    to,
    rank: rankLabel(rank),
    next: step?.label ?? null,
    fill: step?.fill ?? null,
  };
}
