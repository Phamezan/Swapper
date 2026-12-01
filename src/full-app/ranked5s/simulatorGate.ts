// Dev only: when the draft page shows the simulator instead of League's draft.
export const PRACTICE_TOOL_QUEUE = 3140;

type Stage = "draft" | "live" | "idle";
/** `manual`: opened with the button. `closed`: closed during this champion select. */
export type SimGate = { manual: boolean; closed: boolean };
export const NO_GATE: SimGate = { manual: false, closed: false };

/** The queue is 0 until the client has named it; that draft decides nothing yet. */
const isOther = (queueId: number) => queueId !== 0 && queueId !== PRACTICE_TOOL_QUEUE;

/** A game, or a draft in any other queue, closes the simulator for good; a new champion select starts over. */
export function nextGate(gate: SimGate, stage: Stage, queueId: number): SimGate {
  const manual = gate.manual && stage !== "live" && !(stage === "draft" && isOther(queueId));
  const closed = gate.closed && stage === "draft";
  return manual === gate.manual && closed === gate.closed ? gate : { manual, closed };
}

export function isSimulating(gate: SimGate, stage: Stage, queueId: number): boolean {
  if (stage === "live" || isOther(queueId)) return false;
  if (stage === "idle" || queueId === 0) return gate.manual;
  return !gate.closed;
}

export const closeGate = (stage: Stage): SimGate => ({ manual: false, closed: stage === "draft" });
