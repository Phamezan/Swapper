// Pure match-finish logic: which saved game plays, and the order the lobby falls.
import {
  filterQueue, nextStep, rankLabel, SNAPSHOT_SLACK_MS, STRIP,
  type LobbyPlayer, type LpPoint, type SavedGame, type Trait, type Unit,
} from "./dashboardModel.ts";

export const FINISH_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export const FINISH_ROW_IN_MS = 280;
export const FINISH_ROW_STAGGER_MS = 40;
export const FINISH_INTRO_MS = 560;
export const FINISH_STEP_MS = 220;
export const FINISH_DRAIN_MS = 160;
export const FINISH_OWN_DELAY_MS = 160;
export const FINISH_OWN_DRAIN_MS = 220;
export const FINISH_SLAM_MS = 380;
export const FINISH_LAND_MS = 270;
export const FINISH_BURST_MS = 760;
export const FINISH_LP_MS = 650;
export const FINISH_FLY_MS = 360;
export const FINISH_FADE_MS = 200;

export type FinishSeen = { id: number | null; at: number | null };
export type FinishChoice = { game: SavedGame | null; seen: FinishSeen; persist: boolean };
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

/** Double Up is only playable when the saved lobby holds team places (1–4). */
export function finishPlayable(game: SavedGame) {
  if (game.queue !== "double") return true;
  const teamPlace = (place: number) => Number.isInteger(place) && place >= 1 && place <= 4;
  return teamPlace(game.placement) && game.lobby.every(player => teamPlace(player.placement));
}

/**
 * Decides the one game, if any, to play now. With no remembered game the newest
 * one becomes the baseline and nothing plays (an app update must stay quiet).
 * `persist` means nothing is waiting to be played, so `seen` can be stored at once.
 */
export function nextFinishGame(games: SavedGame[], seen: FinishSeen | null, now: number): FinishChoice {
  const ordered = [...games].sort((a, b) => (gameTime(b) ?? -Infinity) - (gameTime(a) ?? -Infinity) || b.id - a.id);
  if (seen == null) {
    return ordered.length
      ? { game: null, seen: { id: ordered[0].id, at: gameTime(ordered[0]) }, persist: true }
      : { game: null, seen: { id: null, at: null }, persist: true };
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
  if (!candidate) return { game: null, seen, persist: false };
  const at = gameTime(candidate);
  const nextSeen = { id: candidate.id, at };
  if (at == null || now - at > FINISH_MAX_AGE_MS) return { game: null, seen: nextSeen, persist: true };
  if (!finishPlayable(candidate)) return { game: null, seen: nextSeen, persist: true };
  return { game: candidate, seen: nextSeen, persist: false };
}

export type FinishWatch = { visible: boolean; focused: boolean; busy: boolean };

/** Play only an unseen finish on a visible, focused page with no finish on screen. */
export function finishAutoplay(choice: FinishChoice, watch: FinishWatch): "idle" | "store" | "wait" | "play" {
  if (choice.game) return watch.visible && watch.focused && !watch.busy ? "play" : "wait";
  return choice.persist ? "store" : "idle";
}

/** What a `tft_game_saved` event should do with the dashboard query right now. */
export function savedFetchAction(query: { visible: boolean; inFlight: boolean }): "wait" | "later" | "refetch" {
  if (!query.visible) return "wait";
  return query.inFlight ? "later" : "refetch";
}

export type FinishRow = {
  key: string;
  place: number;
  label: string;
  level: number | null;
  units: Unit[];
  me: boolean;
  partner: boolean;
  stillPlaying: boolean;
  /** Highlighted and kept bright after the fall (you, and your partner in Double Up). */
  team: boolean;
  /** Zero-based step when this row falls; null if it placed above you. */
  fallStep: number | null;
  /** True for rows at your placement (the final step of the fall). */
  ownStep: boolean;
  /** True on the first row of each Double Up team after the first. */
  teamStart: boolean;
};

export type FinishLobby = {
  double: boolean;
  rows: FinishRow[];
  steps: number;
  drainMs: number;
};

export type FinishOwnBoard = {
  units: Unit[];
  traits: Trait[];
  level: number | null;
};

function playerLabel(player: LobbyPlayer) {
  return (player.name ?? "").split("#")[0].trim();
}

function validPlace(place: number, max: number) {
  return Number.isInteger(place) && place >= 1 && place <= max;
}

/** Most items first, then highest stars, keeping board order on ties. */
function orderOwnUnits(units: Unit[]): Unit[] {
  return [...units].sort((a, b) =>
    (b.items?.length ?? 0) - (a.items?.length ?? 0) ||
    (b.stars ?? 0) - (a.stars ?? 0));
}

/**
 * Lobby rows from `game.lobby`, first place on top. Double Up groups teams of two
 * (places 1–4) so both teammates fall together. Missing players or fields are omitted.
 */
export function finishLobby(game: SavedGame): FinishLobby {
  const double = game.queue === "double";
  const max = double ? 4 : 8;
  const own = validPlace(game.placement, max) ? game.placement : null;
  const raw = (game.lobby ?? []).filter(player => validPlace(player.placement, max));
  const hasExplicitMe = raw.some(player => player.me === true);

  const sorted = [...raw].sort((a, b) => {
    const aLive = a.still_playing === true ? 0 : 1;
    const bLive = b.still_playing === true ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    if (a.placement !== b.placement) return a.placement - b.placement;
    const rank = (player: LobbyPlayer) => player.me ? 0 : player.partner ? 1 : 2;
    return rank(a) - rank(b);
  });

  const fallPlaces = [...new Set(sorted.filter(player => !player.still_playing).map(player => player.placement))]
    .filter(place => own == null || place >= own)
    .sort((a, b) => b - a);
  const stepByPlace = new Map(fallPlaces.map((place, index) => [place, index]));
  const otherSteps = fallPlaces.filter(place => own == null || place > own).length;
  const hasOwnStep = own != null && stepByPlace.has(own);

  let prevPlace: number | null = null;
  const rows = sorted.map((player, index): FinishRow => {
    const place = player.placement;
    const stillPlaying = player.still_playing === true;
    const me = player.me === true || (!hasExplicitMe && !double && own != null && place === own && player.me !== false);
    const partner = double && !me && player.partner === true;
    const team = double
      ? (me || partner || (own != null && place === own && hasExplicitMe && sorted.some(other => other.placement === place && other.me === true)))
      : me;
    const name = playerLabel(player);
    let label: string;
    if (me) label = "You";
    else if (partner) label = "Your partner";
    // Double Up teammates share a place, so count rows there.
    else label = name || `Player ${double ? index + 1 : place}`;

    const fallStep = stillPlaying ? null : (stepByPlace.get(place) ?? null);
    const ownStep = !stillPlaying && own != null && place === own;
    const teamStart = double && prevPlace != null && prevPlace !== place;
    prevPlace = place;

    return {
      key: `${place}-${index}-${me ? "me" : partner ? "partner" : name || "p"}`,
      place,
      label,
      level: player.level != null && Number.isFinite(player.level) ? player.level : null,
      units: (player.units ?? []).map(unit => ({ ...unit, items: [] })),
      me,
      partner,
      stillPlaying,
      team,
      fallStep,
      ownStep,
      teamStart,
    };
  });

  const drainMs = rows.length === 0 || fallPlaces.length === 0
    ? 0
    : FINISH_INTRO_MS + otherSteps * FINISH_STEP_MS + (hasOwnStep ? FINISH_OWN_DELAY_MS + FINISH_OWN_DRAIN_MS : FINISH_DRAIN_MS);

  return { double, rows, steps: fallPlaces.length, drainMs };
}

/**
 * Your board for the right column. Falls back to `game.units`, `game.traits`,
 * and `game.level` when the lobby misses you or lacks those fields.
 */
export function finishOwnBoard(game: SavedGame): FinishOwnBoard {
  const double = game.queue === "double";
  const max = double ? 4 : 8;
  const own = validPlace(game.placement, max) ? game.placement : null;
  const lobby = game.lobby ?? [];
  const me = lobby.find(player => player.me === true)
    ?? (!double && own != null ? lobby.find(player => player.placement === own && player.me !== false) : undefined);

  const units = (me?.units?.length ? me.units : game.units) ?? [];
  const traits = (me?.traits?.length ? me.traits : game.traits) ?? [];
  const activeTraits = traits
    .filter(trait => (trait.style ?? 0) > 0)
    .sort((a, b) => (b.style ?? 0) - (a.style ?? 0) || (b.count ?? 0) - (a.count ?? 0));
  const rawLevel = me?.level ?? game.level ?? null;
  const level = rawLevel != null && Number.isFinite(rawLevel) ? rawLevel : null;

  return {
    units: orderOwnUnits(units),
    traits: activeTraits,
    level,
  };
}

/** Average place over up to 20 recent games of the same queue, with how many it covers. */
export function finishAvgPlace(games: SavedGame[], queue: string): { avg: number; games: number } | null {
  if (queue !== "ranked" && queue !== "double") return null;
  const recent = filterQueue(games, queue).filter(finishPlayable).slice(0, STRIP);
  if (!recent.length) return null;
  const sum = recent.reduce((acc, game) => acc + game.placement, 0);
  return { avg: sum / recent.length, games: recent.length };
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

const norm = (value: string | undefined | null) => (value ?? "").trim().toUpperCase();

/**
 * LP appears only when the saved game already carries its LP change. The total
 * counts from A to B only when the LP history matches this one game, the prior
 * point shares its tier and division, and the difference equals the game delta.
 * Stricter than chartPoints: the game must end between the two points, and no
 * other ranked game may fall there, counting undated ones by their file time.
 */
export function finishLp(game: SavedGame, lp: LpPoint[] = [], games: SavedGame[] = []): FinishLp | null {
  if (game.lp_delta == null || !Number.isFinite(game.lp_delta)) return null;
  const delta = game.lp_delta;
  const change = `${delta > 0 ? "+" : ""}${delta} LP`;
  const onlyChange: FinishLp = { delta, change, from: null, to: null, rank: null, next: null, fill: null };
  if (game.queue !== "ranked" || lp.length < 2) return onlyChange;
  const ended = game.ended_at;
  if (ended == null) return onlyChange;
  const points = [...lp].sort((a, b) => a.at - b.at);
  const index = points.findIndex(point => ended <= point.at);
  if (index <= 0) return onlyChange;
  const point = points[index];
  const before = points[index - 1];
  const rival = games.some(other => {
    if (other.id === game.id || other.queue !== "ranked") return false;
    const at = gameTime(other);
    const slack = other.ended_at == null ? SNAPSHOT_SLACK_MS : 0;
    return at == null || (at > before.at && at <= point.at + slack);
  });
  if (rival) return onlyChange;
  if (norm(before.tier) !== norm(point.tier) || norm(before.division) !== norm(point.division)) return onlyChange;
  const to = point.lp;
  const from = before.lp;
  if (to - from !== delta) return onlyChange;
  const rank = { tier: point.tier, division: point.division, lp: to };
  const step = nextStep(rank);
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
