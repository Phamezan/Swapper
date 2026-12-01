import type { Draft, EnemyRoleInfo } from "../champ-select-model";
import type { TierRow } from "../../runes/types";
import { ROLES } from "../championsModel.ts";
import { freezeRows, type LikelyRow } from "./likely.ts";
import type { ChampionByPlayer, ChampionRoles, Pins, TeamOdds } from "./roles.ts";
import type { RankedScout, ScoutEnemy, ScoutRole, ScoutSourceState } from "./types";

/** The queues with the scouting column (710 is Ranked 5s). */
export const SCOUT_QUEUES: readonly number[] = [710];
const SECOND_PHASE_BANS = 6;
/** Role percentages below this stay hidden. */
export const MIN_SHOWN = 0.05;
const NO_PINS: Pins = {};
const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];

export const ROLE_NAMES: Record<ScoutRole, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };
export const isScoutQueue = (draft: Draft | null) => SCOUT_QUEUES.includes(draft?.queueId ?? 0);
export const playerName = (enemy: ScoutEnemy) => enemy.riotId.split("#")[0];

/** Everything scouting reads from a draft. Its JSON changes when one of these does, never with the timer. */
export type DraftFacts = {
  enemies: { cellId: number; locked: number; hovered: number }[];
  bans: number[]; locked: number[]; allyHovers: number[];
  bansDone: number; bansStarted: boolean; banning: boolean; enemiesLocked: boolean;
};

export function draftFacts(draft: Draft | null): DraftFacts {
  const members = [...(draft?.allies ?? []), ...(draft?.enemies ?? [])];
  const banTurns = (draft?.turns ?? []).filter(turn => turn.kind === "ban");
  return {
    enemies: (draft?.enemies ?? []).map(({ cellId = -1, locked, championId, hoverId = 0 }) =>
      ({ cellId, locked: locked ? championId : 0, hovered: locked ? 0 : hoverId || championId })),
    bans: draft?.bans ?? [],
    locked: members.filter(member => member.locked && member.championId > 0).map(member => member.championId),
    allyHovers: (draft?.allies ?? []).filter(member => !member.locked).map(member => member.hoverId ?? 0).filter(id => id > 0),
    bansDone: banTurns.filter(turn => turn.completed).length,
    bansStarted: banTurns.some(turn => turn.completed || turn.inProgress),
    banning: draft?.banTurn !== undefined,
    enemiesLocked: !!draft?.enemies.length && draft.enemies.every(member => member.locked),
  };
}

export const isSecondPhase = (facts: DraftFacts) => facts.bansDone >= SECOND_PHASE_BANS;
export const unavailableIds = (facts: DraftFacts) => [...facts.bans, ...facts.locked];

/** Enemy locks and hovers by player, through the seat each player sits on. */
export function enemyChampions(facts: DraftFacts, enemies: ScoutEnemy[]): { locks: ChampionByPlayer; hovers: ChampionByPlayer } {
  const seats = enemies.map(({ puuid, cellId }) => ({ puuid, seat: facts.enemies.find(seat => seat.cellId === cellId) }));
  return {
    locks: Object.fromEntries(seats.map(({ puuid, seat }) => [puuid, seat?.locked ?? 0])),
    hovers: Object.fromEntries(seats.map(({ puuid, seat }) => [puuid, seat?.hovered ?? 0])),
  };
}

/** Each champion's games per role, from the tier lists. */
export function championRoles(lists: Record<string, TierRow[]>): ChampionRoles {
  const entries = ROLES.flatMap(role => (lists[role] ?? []).map(row => ({ id: row.championId, role, games: row.games })));
  return entries.reduce<ChampionRoles>((all, { id, role, games }) => Object.assign(all, { [id]: { ...all[id], [role]: games } }), {});
}

/** Every player's most likely role. Two players may share one: the highlight never shows a lower percentage. */
export const bestRoles = (odds: TeamOdds): Record<string, ScoutRole> =>
  Object.fromEntries(Object.entries(odds).map(([puuid, roles]) => [puuid, ROLES.reduce((best, role) => (roles[role] > roles[best] ? role : best))]));

/** Rows by role until the first ban turn, then fixed; someone who appears later goes last. */
export function rowOrder(previous: string[], best: Record<string, ScoutRole>, frozen: boolean): string[] {
  const players = Object.keys(best).sort((a, b) => ROLES.indexOf(best[a]) - ROLES.indexOf(best[b]));
  if (!frozen) return players;
  const kept = previous.filter(puuid => players.includes(puuid));
  return [...kept, ...players.filter(puuid => !kept.includes(puuid))];
}

/** Whole percent; only a pin is certain. */
export const percent = (value: number, pinned: boolean) => (pinned ? 100 : Math.min(99, Math.round(value * 100)));

/** The cell's colour step: yellow, orange from 40%, red from 75%. */
export const heat = (chance: number) => (chance >= 0.75 ? "is-hot" : chance >= 0.4 ? "is-warm" : "");

/** Your own ban may not take a champion your team wants. */
export const canBanRow = (championId: number, allyHovers: ReadonlySet<number>) => !allyHovers.has(championId);

/** A chance for a list row: never 0 or 100 for something that is only likely. */
export const chanceText = (value: number) => (value < 0.005 ? "<1%" : `${Math.min(99, Math.round(value * 100))}%`);

/** Solo before Flex: one rank fits the row. */
export function rankText({ solo, flex }: ScoutEnemy): string {
  const rank = solo ?? flex;
  if (!rank) return "Unranked";
  const tier = rank.tier.charAt(0) + rank.tier.slice(1).toLowerCase();
  return APEX_TIERS.includes(rank.tier) ? `${tier} ${rank.lp} LP` : `${tier} ${rank.division}`;
}

/** Pins belong to one draft: another game id starts without any. */
export const pinsOf = (saved: { gameId: number; pins: Pins }, gameId: number): Pins => (saved.gameId === gameId ? saved.pins : NO_PINS);

/** The list to show: frozen on your own ban turn, else fresh. */
export const shownRows = (previous: LikelyRow[], fresh: LikelyRow[], facts: DraftFacts): LikelyRow[] =>
  (facts.banning && previous.length ? freezeRows(previous, fresh, unavailableIds(facts)) : fresh);

/** The matrix's odds in the shape the pick suggestions use, so both tell the same story. */
export function enemyRoles(facts: DraftFacts, enemies: ScoutEnemy[], odds: TeamOdds, best: Record<string, ScoutRole>): EnemyRoleInfo[] {
  return facts.enemies.flatMap(({ cellId, locked, hovered }) => {
    const player = enemies.find(enemy => enemy.cellId === cellId);
    const championId = locked || hovered;
    if (!player || !odds[player.puuid] || championId <= 0) return [];
    const roles = ROLES.map(role => ({ role, weight: odds[player.puuid][role] })).filter(({ weight }) => weight >= MIN_SHOWN).sort((a, b) => b.weight - a.weight);
    return [{ championId, locked: locked > 0, assignedRole: best[player.puuid], roles }];
  });
}

const SOURCE_NAMES: [keyof RankedScout["sources"], string][] = [["card", "Riot player cards"], ["opgg", "OP.GG"], ["ugg", "u.gg"], ["client", "match history"]];
const isMissing = (state: ScoutSourceState) => state === "failed" || state === "partial";

/** One quiet line when a source failed or is off; empty otherwise. */
export function sourceNote({ sources }: RankedScout): string {
  const missing = SOURCE_NAMES.filter(([key]) => isMissing(sources[key])).map(([, name]) => name);
  if (missing.length) return `Some data is missing: ${missing.join(", ")}.`;
  return sources.opgg === "off" && sources.ugg === "off" ? "Enemy lookup is off in Settings." : "";
}

export const isPending = ({ sources }: RankedScout) => Object.values(sources).includes("pending");
