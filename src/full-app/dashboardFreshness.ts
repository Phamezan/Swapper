import type { DashboardView } from "./types";
import { savedStatsNotice } from "./dashboardModel.ts";

export type DashboardGamesSource = "live" | "saved" | "ugg";

export type DashboardFreshness = {
  /** Snapshot identity, rank and LP came from a successful, connected League response. */
  identityLive: boolean;
  /** The whole snapshot (identity, rank, LP and games) is cached from an earlier response. */
  statsSaved: boolean;
  /** Where the recent-games list came from. */
  gamesSource: DashboardGamesSource;
  /** League Client is known offline or unreachable. */
  offline: boolean;
  /** A fresh League response has empty live history and is waiting on saved/fallback games. */
  historyPending: boolean;
  /** Warning above the dashboard sheet, or null when everything shown is live. */
  notice: string | null;
  /** Page header prefix: saved snapshot vs freshly fetched data. */
  headerLabel: "Updated" | "Saved";
  /** The LP graph and rank snapshot are cached rather than live. */
  graphStale: boolean;
};

export type DashboardConnection = {
  clientHealth: string;
  error?: string;
};

/** Mirrors `resolve_fresh_snapshot` and `season_fallback` in `src-tauri/src/full_app.rs`. */
export function viewHasLiveIdentity(view: DashboardView | null): boolean {
  if (!view?.snapshot) return false;
  if (!view.stale) return true;
  return view.message == null || view.message.startsWith("No recent games in League's history");
}

export function dashboardFreshness(view: DashboardView | null, connection: DashboardConnection = { clientHealth: "ok" }): DashboardFreshness {
  const message = view?.message ?? "";
  const offline = connection.clientHealth !== "ok" || Boolean(connection.error) || /closed|not running/i.test(message);
  if (!view?.snapshot) {
    return { identityLive: false, statsSaved: false, gamesSource: "live", offline, historyPending: false, notice: null, headerLabel: "Updated", graphStale: false };
  }
  const freshResponse = viewHasLiveIdentity(view);
  const seasonStats = message.includes("season stats from u.gg");
  const seasonGames = message.includes("season games from u.gg");
  const identityLive = freshResponse;
  const statsSaved = view.stale && !freshResponse && !seasonStats;
  let gamesSource: DashboardGamesSource = "live";
  if (seasonStats || seasonGames) gamesSource = "ugg";
  else if (statsSaved) gamesSource = "saved";
  else if (view.stale && message.includes("showing saved games")) gamesSource = "saved";
  const historyPending = identityLive && view.stale && (gamesSource === "saved" || gamesSource === "ugg");
  let notice: string | null = null;
  if (statsSaved) notice = savedStatsNotice(true, view.snapshot.fetchedAt, offline);
  else if (seasonStats) notice = `${offline ? "League offline. " : ""}Showing season stats from u.gg.`;
  else if (gamesSource === "saved") notice = `${offline ? "League offline. " : ""}Showing saved games.`;
  else if (gamesSource === "ugg") notice = `${offline ? "League offline. " : ""}Showing season games from u.gg.`;
  return {
    identityLive, statsSaved, gamesSource, offline, historyPending, notice,
    headerLabel: statsSaved ? "Saved" : "Updated",
    graphStale: statsSaved,
  };
}
