import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dashboardFreshness, viewHasLiveIdentity } from "./dashboardFreshness.ts";

const snapshot = fetchedAt => ({
  championNames: {}, summoner: { riotId: "Player#EUW", level: 100, icon: null },
  rank: { tier: "EMERALD", division: "II", lp: 64, wins: 20, losses: 15 },
  fetchedAt, games: [], summaries: { all: { metrics: [], champions: [], roles: [] } },
});
const view = (over = {}) => ({ snapshot: snapshot(Date.now() - 2 * 36e5), cards: {}, stale: false, message: null, ...over });

test("a fresh League response with empty history keeps identity live and only marks cached games saved", () => {
  const cachedGames = dashboardFreshness(view({ stale: true, message: "No recent games in League's history — showing saved games." }), { clientHealth: "ok" });
  assert.equal(viewHasLiveIdentity(view({ stale: true, message: "No recent games in League's history — showing saved games." })), true);
  assert.equal(cachedGames.identityLive, true);
  assert.equal(cachedGames.statsSaved, false);
  assert.equal(cachedGames.graphStale, false);
  assert.equal(cachedGames.headerLabel, "Updated");
  assert.equal(cachedGames.gamesSource, "saved");
  assert.equal(cachedGames.offline, false);
  assert.equal(cachedGames.notice, "Showing saved games.");
  assert.equal(cachedGames.historyPending, true);
});

test("u.gg fallback games keep their source instead of reading as saved", () => {
  const fallback = dashboardFreshness(view({ stale: true, message: "No recent games in League's history — showing season games from u.gg." }), { clientHealth: "ok" });
  assert.equal(fallback.identityLive, true);
  assert.equal(fallback.statsSaved, false);
  assert.equal(fallback.gamesSource, "ugg");
  assert.equal(fallback.notice, "Showing season games from u.gg.");
  assert.equal(fallback.headerLabel, "Updated");
  const offlineFallback = dashboardFreshness(view({ stale: true, message: "League Client is closed — showing season stats from u.gg." }), { clientHealth: "closed" });
  assert.equal(offlineFallback.identityLive, false);
  assert.equal(offlineFallback.statsSaved, false);
  assert.equal(offlineFallback.gamesSource, "ugg");
  assert.equal(offlineFallback.offline, true);
  assert.equal(offlineFallback.notice, "League offline. Showing season stats from u.gg.");
  assert.equal(offlineFallback.headerLabel, "Updated");
});

test("empty history with no fallback is live identity and has no notice", () => {
  const fresh = dashboardFreshness(view({ stale: true, message: null }), { clientHealth: "ok" });
  assert.equal(fresh.identityLive, true);
  assert.equal(fresh.statsSaved, false);
  assert.equal(fresh.gamesSource, "live");
  assert.equal(fresh.notice, null);
  assert.equal(fresh.historyPending, false);
});

test("cached snapshot shows offline saved stats, then the notice disappears once live", () => {
  const cached = dashboardFreshness(view({ stale: true, message: "League Client is not running." }), { clientHealth: "closed" });
  assert.equal(cached.identityLive, false);
  assert.equal(cached.statsSaved, true);
  assert.equal(cached.graphStale, true);
  assert.equal(cached.headerLabel, "Saved");
  assert.equal(cached.offline, true);
  assert.equal(cached.notice, "League offline. Showing stats saved 2h ago");
  const live = dashboardFreshness(view(), { clientHealth: "ok" });
  assert.equal(live.notice, null);
  assert.equal(live.headerLabel, "Updated");
  assert.equal(live.graphStale, false);
});

test("the snapshot query is keyed by the active account and clears the ended game on switch", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  assert.match(main, /queryKey: \["dashboard_snapshot", stateQuery\.data\?\.activeId \?\? null\]/);
  assert.match(main, /previous !== null && previous !== accountIdRef\.current && accountIdRef\.current !== null\) setEnded\(null\)/);
});

test("the shell refreshes on health changes and retries while live history is pending", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  assert.match(main, /listen<string>\("client_health", \(\{ payload \}\) => \{[\s\S]*?void refresh\(\);/);
  assert.match(main, /freshness\.historyPending[\s\S]*?setTimeout\(\(\) => void refresh\(\), LIVE_HISTORY_RETRY_MS\)/);
  assert.match(main, /stale=\{freshness\.graphStale\} notice=\{freshness\.notice\}/);
});
