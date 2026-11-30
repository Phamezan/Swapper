// Dev only: the in-memory Ranked 5s draft behind the simulator. Pure, so node:test can cover it.
import type { Draft, DraftMember, DraftTurn } from "../champ-select-model";
import { ROLES } from "../championsModel.ts";
import type { ScoutRole } from "./types";

export type SimConfig = { role: ScoutRole; /** Your place in your team's order, 0 to 4. */ seat: number; firstPick: boolean };
export type SimPhase = "idle" | "planning" | "draft" | "final";
/** `log` holds the champion of every completed turn, in draft order. */
export type SimState = { config: SimConfig; phase: SimPhase; left: number; waited: number; log: number[]; hover: number; banHover: number };
export type SimTurn = { ally: boolean; seat: number; kind: "ban" | "pick"; mine: boolean };
/** The champion for a turn nobody at the keyboard decides. */
export type Choose = (state: SimState, turn: SimTurn) => number;

const PLANNING_SECONDS = 5;
const TURN_SECONDS = 30;
const OTHERS_SECONDS = 3;
const FINAL_SECONDS = 60;
const TEAM_SIZE = 5;
const LCU_POSITIONS: Record<ScoutRole, string> = { top: "top", jungle: "jungle", mid: "middle", adc: "bottom", support: "utility" };
const LCU_PHASES: Record<SimPhase, string> = { idle: "", planning: "PLANNING", draft: "BAN_PICK", final: "FINALIZATION" };

/** Tournament order: the first-pick team's ("F") and the other team's ("S") seats, "b" for a ban and "p" for a pick. */
const ORDER = ["F0b", "S0b", "F1b", "S1b", "F2b", "S2b", "F0p", "S0p", "S1p", "F1p", "F2p", "S2p", "S3b", "F3b", "S4b", "F4b", "S3p", "F3p", "F4p", "S4p"];

export const newDraft = (config: SimConfig): SimState => ({ config, phase: "idle", left: 0, waited: 0, log: [], hover: 0, banHover: 0 });

export function turnsOf({ seat: own, firstPick }: SimConfig): SimTurn[] {
  return ORDER.map(([team, seat, kind]) => {
    const ally = (team === "F") === firstPick;
    return { ally, seat: Number(seat), kind: kind === "b" ? "ban" : "pick", mine: ally && Number(seat) === own };
  });
}

export const currentTurn = (state: SimState): SimTurn | null => (state.phase === "draft" ? turnsOf(state.config)[state.log.length] ?? null : null);
export const myTurn = (state: SimState): SimTurn | null => { const turn = currentTurn(state); return turn?.mine ? turn : null; };
export const gone = (state: SimState): Set<number> => new Set(state.log);

/** Your seat has your role; the others fill the rest, top to support. */
export function seatRole({ role, seat: own }: SimConfig, seat: number): ScoutRole {
  if (seat === own) return role;
  return ROLES.filter(other => other !== role)[seat < own ? seat : seat - 1];
}

export const pickedBy = (state: SimState, ally: boolean, seat: number, kind: SimTurn["kind"] = "pick"): number =>
  state.log[turnsOf(state.config).findIndex(turn => turn.ally === ally && turn.seat === seat && turn.kind === kind)] ?? 0;

export const start = (state: SimState): SimState => (state.phase === "idle" ? { ...state, phase: "planning", left: PLANNING_SECONDS } : state);

const startTurns = (state: SimState): SimState => ({ ...state, phase: "draft", left: TURN_SECONDS, waited: 0 });

/** Ends the current turn with a champion. */
export function commit(state: SimState, championId: number): SimState {
  const turn = currentTurn(state);
  if (!turn || gone(state).has(championId)) return state;
  const log = [...state.log, championId];
  const isDone = log.length === ORDER.length;
  const isOwnPick = turn.mine && turn.kind === "pick";
  const openHover = state.hover === championId ? 0 : state.hover;
  return {
    ...state, log, waited: 0, banHover: 0, phase: isDone ? "final" : "draft", left: isDone ? FINAL_SECONDS : TURN_SECONDS,
    hover: isOwnPick ? championId : openHover,
  };
}

/** Your hover counts when your time runs out. */
function timeOut(state: SimState, turn: SimTurn, choose: Choose): SimState {
  const hovered = turn.kind === "ban" ? state.banHover : state.hover;
  return commit(state, hovered && !gone(state).has(hovered) ? hovered : choose(state, turn));
}

/** One second later. */
export function tick(state: SimState, choose: Choose): SimState {
  if (state.phase === "idle") return state;
  if (state.phase === "planning" && state.left <= 1) return startTurns(state);
  const turn = currentTurn(state);
  if (turn?.mine && state.left <= 1) return timeOut(state, turn, choose);
  if (turn && !turn.mine && state.waited + 1 >= OTHERS_SECONDS) return commit(state, choose(state, turn));
  return { ...state, left: Math.max(0, state.left - 1), waited: turn && !turn.mine ? state.waited + 1 : 0 };
}

/** Plays everyone else's turns until yours, or to the end. */
export function skip(state: SimState, choose: Choose): SimState {
  const started = state.phase === "idle" || state.phase === "planning" ? startTurns(state) : state;
  const turn = currentTurn(started);
  if (!turn || turn.mine) return started;
  const next = commit(started, choose(started, turn));
  return next === started ? started : skip(next, choose);
}

/** Selecting a champion: your ban on your ban turn, else your pick. */
export function hover(state: SimState, championId: number): SimState {
  if (gone(state).has(championId)) return state;
  return myTurn(state)?.kind === "ban" ? { ...state, banHover: championId } : { ...state, hover: championId };
}

type Table = { enemyCells: number[]; planned: (seat: number) => number };

/** Your team sits on whichever half of the ten cells the enemies leave. */
function cellOf({ ally, seat }: { ally: boolean; seat: number }, enemyCells: number[]): number {
  const enemiesFirst = (enemyCells[0] ?? 0) < TEAM_SIZE;
  if (!ally) return enemyCells[seat] ?? (enemiesFirst ? seat : TEAM_SIZE + seat);
  return enemiesFirst ? TEAM_SIZE + seat : seat;
}

function members(state: SimState, ally: boolean, { enemyCells, planned }: Table): DraftMember[] {
  return ROLES.map((_, seat) => {
    const local = ally && seat === state.config.seat;
    const picked = pickedBy(state, ally, seat);
    const hoverId = picked || !ally ? 0 : local ? state.hover : planned(seat);
    return { championId: picked || hoverId, hoverId, position: ally ? LCU_POSITIONS[seatRole(state.config, seat)] : "", local, locked: picked > 0, cellId: cellOf({ ally, seat }, enemyCells) };
  });
}

/** The state as the payload League's draft arrives in. `planned` is what each teammate means to pick. */
export function toDraft(state: SimState, table: Table, queueId: number): Draft {
  const turn = myTurn(state);
  const turns = turnsOf(state.config).map((turn, i): DraftTurn => ({
    id: i, cellId: cellOf(turn, table.enemyCells), ally: turn.ally, kind: turn.kind, championId: state.log[i] ?? 0,
    completed: i < state.log.length, inProgress: state.phase === "draft" && i === state.log.length,
  }));
  const bans = (ally?: boolean) => turns.filter(turn => turn.kind === "ban" && turn.completed && (ally === undefined || turn.ally === ally)).map(turn => turn.championId);
  return {
    supported: true, queueId, localCellId: cellOf({ ally: true, seat: state.config.seat }, table.enemyCells), turns,
    allies: members(state, true, table), enemies: members(state, false, table),
    bans: bans(), allyBans: bans(true), enemyBans: bans(false), canLock: turn?.kind === "pick",
    ...(turn?.kind === "ban" && { banTurn: state.banHover }),
    timer: state.phase === "idle" ? null : { phase: LCU_PHASES[state.phase], remainingMs: state.left * 1000 },
  };
}
