import { ROLES } from "../championsModel.ts";
import type { ScoutEnemy, ScoutGame, ScoutMet, ScoutRole } from "./types";

export const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];
export const DAY_MS = 86_400_000;
/** Sources stamp creation or loading end differently, but two real games cannot start this close. */
const SAME_GAME_MS = 10 * 60_000;
const TRUST = { local: 4, opgg: 3, client: 2, ugg: 1, card: 0 };
const QUEUE_ORDER = { ranked5s: 0, clash: 0, flex: 1, solo: 1, normal: 2 };

type Kept = { game: ScoutGame; sources: ScoutGame["source"][]; ids: string[] };

export const isRole = (role: unknown): role is ScoutRole => (ROLES as readonly unknown[]).includes(role);
/** A number from outside: anything but a positive finite one counts as 0. */
export const count = (value: number | undefined) => (value !== undefined && Number.isFinite(value) && value > 0 ? value : 0);
export const masteryPoints = ({ masteries }: ScoutEnemy, championId: number) => count(masteries.find(entry => entry.championId === championId)?.points);
export const isDated = (game: ScoutGame) => count(game.at) > 0;
export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
/** Wins over games with a known result, 0 to 1; null when none is known. */
export const winRate = (wins: number, known: number) => (known > 0 ? wins / known : null);

function isSameGame({ game, sources, ids }: Kept, other: ScoutGame): boolean {
  if (other.id && ids.includes(other.id)) return true;
  if (sources.includes(other.source) || game.championId !== other.championId) return false;
  if (game.win !== null && other.win !== null && game.win !== other.win) return false;
  if (isDated(game) && isDated(other)) return game.queue === other.queue && Math.abs(game.at - other.at) <= SAME_GAME_MS;
  // Undated card games match by result, one for one.
  return true;
}

function merge({ game, sources, ids }: Kept, other: ScoutGame): Kept {
  return {
    game: { ...game, at: isDated(game) ? game.at : other.at, role: game.role || other.role, win: game.win ?? other.win },
    sources: [...sources, other.source],
    ids: [...ids, other.id],
  };
}

function mergeGames(games: ScoutGame[]): Kept[] {
  return games
    .filter(game => game.queue in QUEUE_ORDER)
    .sort((a, b) => TRUST[b.source] - TRUST[a.source])
    .reduce<Kept[]>((kept, game) => {
      const at = kept.findIndex(entry => isSameGame(entry, game));
      if (at < 0) return [...kept, { game, sources: [game.source], ids: [game.id] }];
      return kept.map((entry, i) => (i === at ? merge(entry, game) : entry));
    }, []);
}

/** Each enemy's games once, every game under one id even when the enemies' copies come from different sources. */
export function cleanHistories(enemies: ScoutEnemy[]): Map<string, ScoutGame[]> {
  const merged = enemies.map(enemy => ({ puuid: enemy.puuid, entries: mergeGames(enemy.games) }));
  const alias = new Map(merged.flatMap(({ entries }) => entries.flatMap(({ game, ids }) =>
    ids.filter(id => id && id !== game.id).map(id => [id, game.id] as const))));
  // Aliases point to a more trusted source, so chains are short; the depth cap covers malformed ids.
  const canonical = (id: string, depth = Object.keys(TRUST).length): string => {
    const next = alias.get(id);
    return next && depth ? canonical(next, depth - 1) : id;
  };
  return new Map(merged.map(({ puuid, entries }) => [puuid, entries.map(({ game }) => ({ ...game, id: canonical(game.id) }))]));
}

/** Champions the enemy played in a role, most played first. `winRate` is 0 to 1. */
export function playedThere(enemy: ScoutEnemy, role: ScoutRole): { championId: number; games: number; winRate: number | null }[] {
  const games = (cleanHistories([enemy]).get(enemy.puuid) ?? []).filter(game => game.role === role && game.championId > 0);
  return [...new Set(games.map(game => game.championId))]
    .map(championId => {
      const own = games.filter(game => game.championId === championId);
      const known = own.filter(game => game.win !== null);
      return { championId, games: own.length, winRate: winRate(known.filter(game => game.win).length, known.length) };
    })
    .sort((a, b) => b.games - a.games || (b.winRate ?? 0) - (a.winRate ?? 0));
}

/** Ranked 5s first, then the other ranked queues, then normals; newest first in each. */
export const sortMet = (met: ScoutMet[]): ScoutMet[] =>
  [...met].sort((a, b) => QUEUE_ORDER[a.queue] - QUEUE_ORDER[b.queue] || b.at - a.at);
