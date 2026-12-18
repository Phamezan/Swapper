import type { LaunchTarget } from "../app/types";
import { LAUNCH_TARGET_NAMES } from "../app/launchTarget.ts";

/** What the title bar's client dock shows: the resolved launch target. */
export type DockTarget = LaunchTarget;
export type ClientState = "closed" | "launching" | "restarting" | "connected" | "trouble" | "champ_select" | "in_game";
/** Which Riot clients have a process, from the backend's `running_clients`. */
export type RunningClients = { riotClient: boolean; league: boolean; valorant: boolean; tft?: boolean };

export const launchLabel = (target: DockTarget) => `Launch ${LAUNCH_TARGET_NAMES[target]}`;
export const otherTargets = (target: DockTarget) =>
  (Object.keys(LAUNCH_TARGET_NAMES) as DockTarget[]).filter(game => game !== target);

/** League uses `health`. TFT, VALORANT, and Riot Client use their own process state. */
export function targetClientState(target: DockTarget, health: string, running?: RunningClients | null) {
  if (target === "tft") return running?.tft ? "connected" : "closed";
  if (target === "valorant") return running?.valorant ? "connected" : "closed";
  if (target === "riot_client") return running?.riotClient ? "connected" : "closed";
  if (health === "dead" || health === "hung") return "trouble";
  if (health === "closed" || (running != null && !running.league)) return "closed";
  return "connected";
}

/** One-shot label for a client action, from that client's own running state. */
export const targetActionLabel = (target: DockTarget, health: string, running?: RunningClients | null): "Launch" | "Restart" =>
  targetClientState(target, health, running) === "closed" ? "Launch" : "Restart";

/** Switch and live game signals take precedence over the target's own process. */
export function clientState({ target, health, running, switching, restarting, inChampSelect, inGame }: {
  target: DockTarget; health: string; running?: RunningClients | null; switching: boolean; restarting?: boolean; inChampSelect: boolean; inGame: boolean;
}): ClientState {
  if (switching) return restarting ? "restarting" : "launching";
  if (inGame) return "in_game";
  if (inChampSelect) return "champ_select";
  return targetClientState(target, health, running);
}

/** Champion select and live games only exist in League, whatever the account launches. */
export const shownTarget = (target: DockTarget, state: ClientState): DockTarget =>
  state === "champ_select" || state === "in_game" ? "league" : target;

export function dockLabel(state: ClientState): string {
  switch (state) {
    case "closed": return "Launch";
    case "launching": return "Launching…";
    case "restarting": return "Restarting…";
    case "champ_select": return "Champion select";
    case "in_game": return "In game";
    default: return "Restart";
  }
}

export function dockActionLabel(state: ClientState, target: DockTarget): string {
  const game = LAUNCH_TARGET_NAMES[target];
  if (state === "champ_select") return "Open champion select";
  if (state === "in_game") return "Open live game";
  if (state === "launching") return `Launching ${game}…`;
  if (state === "restarting") return `Restarting ${game}…`;
  return `${dockLabel(state)} ${game}`;
}
