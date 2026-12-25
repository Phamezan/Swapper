import type { DetectOutcome } from "../app/types";

/** Riot Client can report unavailable while starting. Wait for 15 consecutive failures. */
export function detectRetry() {
  let unavailable = 0;
  return (state: DetectOutcome["state"]): boolean => {
    unavailable = state === "unavailable" ? unavailable + 1 : 0;
    return unavailable >= 15;
  };
}
