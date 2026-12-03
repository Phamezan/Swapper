import type { RankedScout } from "./types";

/** `event` is the newest update since the last call started. */
export type ScoutState = { gameId: number; scout: RankedScout | null; event: RankedScout | null };
export const NO_SCOUT: ScoutState = { gameId: 0, scout: null, event: null };

export const onCall = (state: ScoutState): ScoutState => ({ ...state, event: null });

/** Updates of another game are ignored. Before the first answer names the game, the newest one waits for it. */
export function onEvent(state: ScoutState, event: RankedScout): ScoutState {
  if (!state.gameId) return { ...state, event };
  return event.gameId === state.gameId ? { ...state, event, scout: event } : state;
}

/** The answer names the game. An update that arrived meanwhile is newer, unless the answer knows more players. */
export function onAnswer(state: ScoutState, answer: RankedScout): ScoutState {
  const { event } = state;
  const isNewer = event?.gameId === answer.gameId && event.enemies.length >= answer.enemies.length;
  return { ...state, gameId: answer.gameId, scout: isNewer ? event : answer };
}
