import type { LaunchTarget } from "../app/types";
import { LAUNCH_TARGET_NAMES } from "../app/launchTarget.ts";

/** What the title bar's client dock shows: the resolved launch target. */
export type DockTarget = LaunchTarget;
export type ClientState = "closed" | "launching" | "connected" | "trouble" | "champ_select" | "in_game";
/** Which Riot clients have a process, from the backend's `running_clients`. */
export type RunningClients = { riotClient: boolean; league: boolean; valorant: boolean };

export const DOCK_GAME_NAMES: Record<DockTarget, string> = {
  league: "League of Legends", valorant: "VALORANT", tft: "Teamfight Tactics", riot_client: "Riot Client",
};

export const launchLabel = (target: DockTarget) => `Launch ${LAUNCH_TARGET_NAMES[target]}`;

/** One state for the target from the app's switch and game signals, then that target's own process.
 *  `health` watches League Client only, so it decides League and TFT (which runs inside League Client);
 *  VALORANT and Riot Client count as connected only while their own process runs. */
export function clientState({ target, health, running, switching, inChampSelect, inGame }: {
  target: DockTarget; health: string; running?: RunningClients | null; switching: boolean; inChampSelect: boolean; inGame: boolean;
}): ClientState {
  if (switching) return "launching";
  if (inGame) return "in_game";
  if (inChampSelect) return "champ_select";
  if (target === "valorant") return running?.valorant ? "connected" : "closed";
  if (target === "riot_client") return running?.riotClient ? "connected" : "closed";
  if (health === "dead" || health === "hung") return "trouble";
  if (health === "closed" || (running != null && !running.league)) return "closed";
  return "connected";
}

/** Champion select and live games only exist in League, whatever the account launches. */
export const shownTarget = (target: DockTarget, state: ClientState): DockTarget =>
  state === "champ_select" || state === "in_game" ? "league" : target;

export function dockLabel(state: ClientState, target: DockTarget): string {
  switch (state) {
    case "closed": return launchLabel(target);
    case "launching": return "Launching…";
    case "trouble": return "Client issue";
    case "champ_select": return "Champion select";
    case "in_game": return "In game";
    default: return "Connected";
  }
}

export function dockSubline(state: ClientState, target: DockTarget, accountName?: string | null): string {
  switch (state) {
    case "closed": return "Client is not running";
    case "launching": return "Starting client…";
    case "trouble": return "Client is not responding";
  }
  // Only League Client reports who is signed in; the others just run.
  if (state === "connected" && target === "valorant") return "VALORANT is running";
  if (state === "connected" && target === "riot_client") return "Riot Client is open";
  return accountName ? `Connected as ${accountName}` : "Connected";
}

/** The popover's main client action: launch when nothing runs, otherwise restart. */
export const primaryAction = (state: ClientState, target: DockTarget) => state === "closed" ? launchLabel(target) : "Restart client";
