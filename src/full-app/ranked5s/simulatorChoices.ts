// Dev only: what the simulated players hover, ban and lock.
import type { TierRow } from "../../runes/types";
import { ROLES } from "../championsModel.ts";
import { cleanHistories } from "./history.ts";
import { gone, pickedBy, seatRole, type SimState, type SimTurn } from "./simDraft.ts";
import type { RankedScout, ScoutEnemy } from "./types";

/** `championId` is the champion the player locked in the recorded game, when there is one. */
export type SimEnemy = ScoutEnemy & { championId?: number };
export type SimScout = RankedScout & { enemies: SimEnemy[] };
/** `champions` is every champion, for when no list has a free one. */
export type SimWorld = { tiers: Record<string, TierRow[]>; enemies: SimEnemy[]; champions: number[] };

const byRate = (rows: TierRow[], rate: "pickPct" | "banPct") => [...rows].sort((a, b) => b[rate] - a[rate]).map(row => row.championId);

/** A player's champions, most played first. */
function pool(enemy: SimEnemy): number[] {
  const games = (cleanHistories([enemy]).get(enemy.puuid) ?? []).map(game => game.championId).filter(id => id > 0);
  const count = (id: number) => games.filter(other => other === id).length;
  return [...new Set(games)].sort((a, b) => count(b) - count(a));
}

/** What a teammate means to pick: the most played champion of the role nobody else has or means to pick. */
export function planned(state: SimState, world: SimWorld, seat: number): number {
  const taken = gone(state);
  const plans: number[] = [state.hover];
  for (let other = 0; other <= seat; other++) {
    if (other === state.config.seat || pickedBy(state, true, other)) { plans.push(0); continue; }
    plans.push(byRate(world.tiers[seatRole(state.config, other)] ?? [], "pickPct").find(id => !taken.has(id) && !plans.includes(id)) ?? 0);
  }
  return plans[seat + 1];
}

function enemyWish(world: SimWorld, seat: number): number[] {
  const enemy = world.enemies[seat];
  return [enemy?.championId ?? 0, ...(enemy ? pool(enemy) : []), ...byRate(world.tiers[ROLES[seat]] ?? [], "pickPct")];
}

/** In order of preference; the first one still free is taken. */
function wishes(state: SimState, turn: SimTurn, world: SimWorld): number[] {
  if (turn.ally && turn.kind === "pick") return [planned(state, world, turn.seat), ...byRate(world.tiers[seatRole(state.config, turn.seat)] ?? [], "pickPct")];
  if (turn.kind === "pick") return enemyWish(world, turn.seat);
  if (turn.ally) return world.enemies.flatMap(enemy => pool(enemy).slice(0, 2));
  return byRate(Object.values(world.tiers).flat(), "banPct");
}

/** Champions a bot leaves alone: your hover, your team's plans and, for their own bans, the enemies' picks. */
function reserved(state: SimState, turn: SimTurn, world: SimWorld): Set<number> {
  const plans = ROLES.map((_, seat) => planned(state, world, seat));
  const own = turn.ally && turn.kind === "pick" ? [] : plans;
  const recorded = turn.kind === "ban" && !turn.ally ? world.enemies.map(enemy => enemy.championId ?? 0) : [];
  return new Set([state.hover, ...own, ...recorded]);
}

export function choose(state: SimState, turn: SimTurn, world: SimWorld): number {
  const taken = gone(state);
  const kept = reserved(state, turn, world);
  const free = (id: number) => id > 0 && !taken.has(id);
  const list = [...wishes(state, turn, world), ...world.champions];
  return list.find(id => free(id) && !kept.has(id)) ?? list.find(free) ?? 0;
}
