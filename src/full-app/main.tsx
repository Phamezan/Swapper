import { displayPatch } from "../patchDisplay";
import { Activity, lazy, memo, Suspense, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Popover } from "radix-ui";
import { listen } from "@tauri-apps/api/event";
import type { ChampionOption } from "../runes/types";
import type { DashboardView, Game } from "./types";
import { Dashboard, DashboardSkeleton, crestSlug, isLeagueDashboardEmpty, queueLabels, splitRiotId } from "./Dashboard";
import { dashboardFreshness, viewHasLiveIdentity } from "./dashboardFreshness";
import { isGameFoundPhase } from "./ui/dashboardEmptyModel";
import { formatPatchDate } from "./PatchNotesModel";
import { startOnlineRetry } from "../lib/retry";
import { queryClient } from "../lib/queryClient";
import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { TitleBar } from "./TitleBar";
import { locationTrail } from './locationTrail';
import { replaceCurrentPage } from './shellHistory';
import { paletteRoute, type ExplorerRequest } from './toolsRoute';
import { useInGame } from "./LiveGameData";
import { DRAFT_PAGE, draftRoute, draftStage, enterLive, leaveLive } from "./LiveGameModel";
import FlyoutApp from "../App";
import { OnboardingGate } from "../onboarding/Onboarding";
import type { AppState, FullAppBridge, View } from "../App";
import "./dashboard.css";
import "./full-app.css";
import "./picker.css";
import { AccountCards } from "./AccountCards";
import { SettingsPage } from "./SettingsPage";
import { CustomModsPage } from "./CustomModsPage";
import { DraftPage } from "./DraftPage";
import { MatchupVods } from "./MatchupVods";
import type { CompsReturnState, VodRequest } from "./MatchupVodEntry";
import type { ChampionFocus } from "./Champions";
import { PageHeader } from "./ui/PageHeader";
import { pageLabel } from "./ui/pageNames";
import { AccountPicker, Podium, SwitchOverlay, type PodiumIdentity } from "./ui/Podium";
import { useChampionArt } from "./art";
import { AmbientArt, AmbientArtContext, useAmbientArt } from './AmbientArt';
import compsClashArena from "../assets/comps-backdrops/landing.jpg";
import { contextualChampion, type AmbientChampions } from './lookModel';
import { EmptyState, Notice, Skeleton } from "./ui/States";
import { MisoSprite } from "./ui/DashboardEmpty";
import { useRestartClient } from "./restartClient";
import { resolveLaunchTarget } from "../app/launchTarget";
import { clientState, launchLabel, targetClientState, type DockTarget, type RunningClients } from "./clientDockModel";
import { Tooltip, TooltipProvider } from "./ui/Tooltip";
import { ToastProvider, useToast } from "./ui/Toast";
import { useUiScale } from "./uiScale";
import { disableDefaultContextMenu } from "../lib/disableContextMenu";
import { GameSwitch, SidebarFoot } from "./GameSwitch";
import { APP_PAGES, GAMES, appPage, gameEntry, gameGroups, gameOf, gamePages, isPageVisible, readGame, rememberGame, type AppPage, type GameId, type Location } from "./gameNavigation";

function preloadPage<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  let pending: ReturnType<typeof load> | undefined;
  const preload = () => {
    if (pending) return pending;
    const request = load();
    // Let React read the same promise synchronously once the idle import settles.
    void request.then(
      value => { Object.assign(request, { status: "fulfilled", value }); },
      reason => { Object.assign(request, { status: "rejected", reason }); },
    );
    pending = request;
    return request;
  };
  function Page(props: Props) {
    const Component = use(preload()).default;
    return <Component {...props} />;
  }
  return [Page, preload] as const;
}

const [Champions, preloadChampions] = preloadPage(() => import("./Champions"));
const PatchNotes = lazy(() => import("./PatchNotes"));
const CompsPage = lazy(() => import("./Comps").then(m => ({ default: m.Comps })));
const loadTftComps = () => import("./tft/TftComps");
const [TftComps, preloadTftComps] = preloadPage(loadTftComps);
const TftTools = lazy(() => import("./tft/TftTools"));
const TftStatsExplorer = lazy(() => import("./tft/TftStatsExplorer"));
const TftPatchNotes = lazy(() => import("./tft/TftPatchNotes"));
const TftDashboard = lazy(() => import("./tft/TftDashboard"));
const TftOverlaySettings = lazy(() => import("./tft/TftOverlaySettings"));
const MatchDetail = lazy(() => import("./MatchDetail"));
const PlayerPage = lazy(() => import('./PlayerPage'));
const HostedApp = memo(FlyoutApp);
const LeagueDashboard = memo(Dashboard);
type HostedPage = AppPage | typeof DRAFT_PAGE;
// Pages hosted by the flyout's own App component, and the App view each opens.
const appViews: Record<HostedPage, View> = { Accounts: "accounts", "Champion select": "runes", Settings: "settings" };
const appPageOf = (view: View): HostedPage => view === "runes" ? DRAFT_PAGE : view === "settings" ? "Settings" : "Accounts";
// The listing itself is cached for six hours by the backend; an hourly check is mostly a cache hit.
const NOTES_CHECK_MS = 60 * 60 * 1000;
const LIVE_HISTORY_RETRY_MS = 10_000;
const TFT_AMBIENT_ART = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/ux/tft/outofgame/backgrounds/ranked-reward-celebration-evergreen.jpg";
const TFT_PROFILE_FALLBACK = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/tftevent5yr_pengugarennpc/hud/tftevent5yr_pengugarennpc_square.png";

// Notes can land before or after the game patch.
function useUnreadPatch(command: string, storageKey: string, viewingNotes: boolean) {
  const [notesPatch, setNotesPatch] = useState<string | null>(null);
  const [seenPatch, setSeenPatch] = useState(() => { try { return localStorage.getItem(storageKey); } catch { return null; } });
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    const check = () => void invoke<string>(command).then(p => { if (live) setNotesPatch(p); }).catch(() => {});
    check();
    const timer = window.setInterval(check, NOTES_CHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [command]);
  useEffect(() => {
    if (!viewingNotes || !notesPatch || seenPatch === notesPatch) return;
    setSeenPatch(notesPatch);
    try { localStorage.setItem(storageKey, notesPatch); } catch { /* badge only */ }
  }, [viewingNotes, notesPatch, seenPatch, storageKey]);
  return !viewingNotes && seenPatch !== notesPatch ? notesPatch : null;
}

function App() {
  const toast = useToast();
  useUiScale();
  const [ambientIds, setAmbientIds] = useState<AmbientChampions>({ champion: null, player: null, draft: null });
  const publishAmbient = useCallback((kind: keyof AmbientChampions, id: number | null) => {
    setAmbientIds(ids => ids[kind] === id ? ids : { ...ids, [kind]: id });
  }, []);
  const visitedMatches = useRef(new Map<string, Game>());
  const visitedMatchRegions = useRef(new Map<string, string | null>());
  const search = new URLSearchParams(location.search);
  const askedPage = search.get("tft-tab") === "explorer" ? "TFT Stats explorer" : search.has("tft-tab") ? "TFT Tools" : search.get("page");
  const askedGame = askedPage ? gameOf(askedPage) : undefined;
  const [game, setGame] = useState<GameId>(askedGame ?? readGame);
  const [page, setPage] = useState<Location | "app">(() => askedGame && askedPage ? askedPage as Location : gameEntry(askedGame ?? readGame()).home);
  const gameRef = useRef(game);
  const lastPages = useRef<Partial<Record<GameId, Location>>>({});
  const savedScroll = useRef<Partial<Record<GameId, number>>>({});
  const restoreScroll = useRef(false);
  const tftRef = useRef<HTMLElement>(null);
  const tftVisited = useRef(false);
  const tftCompsVisited = useRef(false);
  const tftVisible = game === "tft" && page !== "app";
  if (tftVisible) tftVisited.current = true;
  const tftPage = tftVisible ? page : lastPages.current.tft ?? gameEntry("tft").home;
  const tftCompId = tftPage.startsWith("TftComp:") ? tftPage.slice("TftComp:".length) : null;
  const tftToolId = tftPage.startsWith("TftTool:") ? tftPage.slice("TftTool:".length) : null;
  const tftRecapId = tftPage.startsWith("TftRecap:") ? Number(tftPage.slice("TftRecap:".length)) : null;
  const [tftCompName, setTftCompName] = useState<string | null>(null);
  const [tftToolName, setTftToolName] = useState<string | null>(null);
  const [explorerRequest, setExplorerRequest] = useState<ExplorerRequest | null>(null);
  const explorerReqSeq = useRef(0);
  if (tftVisible && (tftPage === "TFT Comps" || tftCompId != null)) tftCompsVisited.current = true;
  useEffect(() => {
    const idle = requestIdleCallback(() => {
      void preloadChampions().catch(() => {});
      void preloadTftComps().catch(() => {});
    }, { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }, []);
  const [appView, setAppView] = useState<View>("accounts");
  const [request, setRequest] = useState<FullAppBridge["request"]>(null);
  // Set by the account picker's Reorder; Accounts clears it once it enters reorder mode.
  const [reorderAccounts, setReorderAccounts] = useState(false);
  const [inChampSelect, setInChampSelect] = useState(false);
  const [focus, setFocus] = useState<ChampionFocus | null>(null);
  const [locationChampion, setLocationChampion] = useState<ChampionOption | null>(null);
  const [vodRequest, setVodRequest] = useState<VodRequest>({ champion: null });
  const [compsReturn, setCompsReturn] = useState<CompsReturnState | null>(null);
  const consumeCompsReturn = useCallback(() => setCompsReturn(null), []);
  const current: Location = page === "app" ? appPageOf(appView) : page;
  const currentRef = useRef(current);
  currentRef.current = current;
  const embedRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const vodOpen = useRef(false);
  const vodVisited = useRef(false);
  if (page === "VODs") vodVisited.current = true;
  const trackVodPlayback = useCallback((open: boolean) => { vodOpen.current = open; }, []);
  // Where champion select interrupted the user; restored when it ends.
  const returnTo = useRef<Location | null>(null);
  const go = useCallback((target: Location, context?: GameId) => {
    target = draftRoute(target) as Location;
    const nextGame = gameOf(target) ?? context ?? gameRef.current;
    const from = currentRef.current;
    if (target === "TFT Comps" && from !== target) {
      void loadTftComps().then(module => module.prefetchTftComps()).catch(() => {});
    }
    const restoringGame = nextGame !== gameRef.current || appPage(from);
    if (restoringGame || appPage(target)) {
      const scroller = gameRef.current === "tft" ? tftRef.current : mainRef.current;
      if (!appPage(from) && from !== DRAFT_PAGE && scroller) savedScroll.current[gameRef.current] = scroller.scrollTop;
      restoreScroll.current = true;
    }
    gameRef.current = nextGame;
    setGame(nextGame);
    if (target === "VODs" && !restoringGame)
      setVodRequest({ champion: null });
    if (target !== "TFT Stats explorer") setExplorerRequest(null);
    if (target in appViews) {
      const view = appViews[target as HostedPage];
      setPage("app");
      setAppView(view);
      setRequest({ view });
    } else setPage(target);
  }, []);
  useLayoutEffect(() => {
    if (gameOf(current) === game && current !== DRAFT_PAGE) lastPages.current[game] = current;
    if (!restoreScroll.current) return;
    restoreScroll.current = false;
    const scroller = game === "tft" ? tftRef.current : mainRef.current;
    if (page !== "app" && scroller) scroller.scrollTop = savedScroll.current[game] ?? 0;
  }, [current, game, page]);
  useEffect(() => rememberGame(game), [game]);

  const chooseGame = (next: GameId) => {
    if (game === next && !appPage(current)) return;
    setPickerOpen(false);
    const last = lastPages.current[next];
    go(last && (last !== "Custom mods" || accounts?.customMods) ? last : gameEntry(next).home);
  };
  const openVods = (request: VodRequest) => { if (request.champion && request.enemy && request.lane) setFocus({ champion: request.champion, matchup: { enemy: request.enemy.id, lane: request.lane } }); go("VODs"); setVodRequest(request); };
  // Bumped by the sidebar's Comps button so an open comp returns to the overview.
  const [compsHome, setCompsHome] = useState(0);
  const sidebarGo = (target: Location) => {
    if (target === "Comps") setCompsHome(n => n + 1);
    if (target !== currentRef.current) { if (!appPage(target)) setFocus(null); go(target); return; }
    const scroller = page === "app" ? embedRef.current?.querySelector<HTMLElement>(".main-panel")
      : game === "tft" ? tftRef.current : mainRef.current;
    scroller?.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };

  // A running game switches to Draft's live view; its end restores the earlier page.
  const inGame = useInGame();
  const liveReturn = useRef<Location | null>(null);
  // Where a finished game left the user; its match opens once League files it, unless they moved on.
  const afterGame = useRef<{ from: Location; id: number | null } | null>(null);
  // The end-of-game screen's stats, shown on the dashboard until match history files the game.
  const [ended, setEnded] = useState<Game | null>(null);
  useEffect(() => {
    if (inGame) {
      if (gameRef.current !== "league" || vodOpen.current) return;
      const next = enterLive(currentRef.current, liveReturn.current, returnTo.current);
      liveReturn.current = next.returnTo as Location;
      returnTo.current = null;
      go(next.page as Location);
    } else if (liveReturn.current) {
      const back = leaveLive(currentRef.current, liveReturn.current);
      liveReturn.current = null;
      afterGame.current = back ? { from: back as Location, id: null } : null;
      if (back) go(back as Location);
    }
  }, [inGame, go]);

  // Back/forward over visited pages, browser style.
  const [history, setHistory] = useState<{ stack: { page: Location; game: GameId }[]; index: number }>(() =>
    ({ stack: [{ page: current, game }], index: 0 }));
  const historyRef = useRef(history);
  historyRef.current = history;
  const travelling = useRef(false);
  useEffect(() => {
    if (travelling.current) { travelling.current = false; return; }
    setHistory(h => h.stack[h.index].page === current && h.stack[h.index].game === game ? h
      : { stack: [...h.stack.slice(0, h.index + 1), { page: current, game }].slice(-50), index: Math.min(h.index + 1, 49) });
  }, [current, game]);
  const travel = useCallback((step: number) => {
    const currentHistory = historyRef.current;
    const index = currentHistory.index + step;
    if (index < 0 || index >= currentHistory.stack.length) return;
    travelling.current = true;
    const nextHistory = { ...currentHistory, index };
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    const target = currentHistory.stack[index];
    go(target.page, target.game);
  }, [go]);
  const backTo = useCallback((fallback: Location) => {
    const currentHistory = historyRef.current;
    if (currentHistory.index > 0 && currentHistory.stack[currentHistory.index - 1].page === fallback) {
      travel(-1);
      return;
    }
    go(fallback);
  }, [go, travel]);

  const appQueryClient = useQueryClient();
  const tauri = isTauri();
  // Event listeners mount before the event-driven queries so the first fetch cannot miss an event.
  const [listenersReady, setListenersReady] = useState(!tauri);
  const stateQuery = useQuery({
    queryKey: ["get_state"],
    queryFn: () => invoke<AppState>("get_state"),
    enabled: tauri && listenersReady,
    staleTime: 0,
  });
  // The snapshot is refreshed by client health, phase changes, focus and game end events.
  const snapshotQuery = useQuery({
    queryKey: ["dashboard_snapshot", stateQuery.data?.activeId ?? null],
    queryFn: () => invoke<DashboardView>("dashboard_snapshot"),
    enabled: tauri && listenersReady && Boolean(stateQuery.data?.activeId) && Boolean(stateQuery.data?.accounts.some(account => account.id === stateQuery.data?.activeId)) && stateQuery.data?.isSwitching !== true,
    staleTime: 0,
  });
  const healthQuery = useQuery({
    queryKey: ["client_health"],
    queryFn: () => invoke<string>("client_health"),
    enabled: tauri && listenersReady,
    staleTime: 0,
  });
  const runningQuery = useQuery({
    queryKey: ["running_clients"],
    queryFn: () => invoke<RunningClients>("running_clients"),
    enabled: tauri && listenersReady,
    staleTime: 0,
  });
  const championsQuery = useQuery({
    queryKey: ["get_champion_list"],
    queryFn: () => invoke<ChampionOption[]>("get_champion_list"),
    enabled: tauri,
  });
  const patchQuery = useQuery({
    queryKey: ["get_current_patch"],
    queryFn: () => invoke<string | null>("get_current_patch"),
    enabled: tauri,
  });
  const accounts = stateQuery.data ?? null;
  const activeAccount = accounts?.accounts.find(account => account.id === accounts.activeId) ?? null;
  const region = activeAccount?.region ?? null;
  const view = snapshotQuery.data ?? null;
  const clientHealth = healthQuery.data ?? "ok";
  const running = runningQuery.data ?? null;
  const champions = championsQuery.data ?? [];
  const patch = patchQuery.data ?? null;
  const loading = tauri && (snapshotQuery.isPending || snapshotQuery.isFetching);
  const [localError, setError] = useState("");
  const [launchError, setLaunchError] = useState(false);
  const error = (snapshotQuery.isError ? String(snapshotQuery.error) : "") || localError;
  useEffect(() => {
    if (!tauri) setError("Open Swapper from the tray to connect to League.");
  }, [tauri]);
  useEffect(() => {
    if (!snapshotQuery.isSuccess) return;
    setError("");
    setLaunchError(false);
  }, [snapshotQuery.isSuccess, snapshotQuery.dataUpdatedAt]);
  useEffect(() => {
    if (snapshotQuery.isError) setLaunchError(false);
  }, [snapshotQuery.isError, snapshotQuery.errorUpdatedAt]);
  const signedIn = viewHasLiveIdentity(view) ? view?.snapshot?.summoner.riotId ?? null : null;
  const restartFn = useRef(() => {});
  const bridge = useMemo<FullAppBridge>(() => ({
    request,
    signedIn,
    onRestart: () => restartFn.current(),
    Accounts: AccountCards,
    reorderAccounts,
    onReorderStarted: () => setReorderAccounts(false),
    Settings: SettingsPage,
    Runes: DraftPage,
    autoOpenDraft: game === "league",
    onOpenMatchupGuide: (champion, enemy, lane) => { setFocus({ champion, matchup: { enemy, lane } }); go("Matchups"); },
    onViewChange: setAppView,
    onChampSelectChange: (active, phase) => {
      setInChampSelect(active);
      if (active) {
        if (gameRef.current !== "league" || vodOpen.current) return;
        returnTo.current = currentRef.current;
        go(DRAFT_PAGE);
        return;
      }
      if (draftStage(phase) === "live") return;
      const back = returnTo.current;
      returnTo.current = null;
      if (back && currentRef.current === "Champion select") go(back === "Champion select" ? "Accounts" : back);
    },
  }), [request, go, signedIn, reorderAccounts, game]);

  const [phase, setPhase] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const leagueNotesPatch = useUnreadPatch("newest_patch_notes", "pn-seen-patch", current === "Patch notes");
  const tftNotesPatch = useUnreadPatch("newest_tft_patch_notes", "pn-seen-tft-patch", current === "TFT Patch notes");
  // The switch flow reports no stages, only started / done / failed.
  const [switching, setSwitching] = useState<{ id: string; name: string; target?: DockTarget; restart: boolean } | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const clientClosed = useRef<(target?: DockTarget) => boolean>(() => false);
  const freshness = dashboardFreshness(view, { clientHealth, error });
  // League came up after a failed launch: the "didn't start" banner is stale only on a real transition to ok.
  const previousHealth = useRef(clientHealth);
  useEffect(() => {
    const previous = previousHealth.current;
    previousHealth.current = clientHealth;
    if (previous !== "ok" && clientHealth === "ok" && launchError) { setError(""); setLaunchError(false); }
  }, [clientHealth, launchError]);
  const lastPhase = useRef("");
  function refresh() {
    if (!tauri) { setError("Open Swapper from the tray to connect to League."); return; }
    void appQueryClient.invalidateQueries({ queryKey: ["get_state"] });
    void appQueryClient.invalidateQueries({ queryKey: ["dashboard_snapshot"] });
  }
  useEffect(() => {
    const focusRefresh = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", focusRefresh);
    const stop = isTauri() ? listen<{ phase: string }>("champ_select", ({ payload }) => {
      if (lastPhase.current !== payload.phase) { lastPhase.current = payload.phase; setPhase(payload.phase); void refresh(); }
    }) : Promise.resolve(() => {});
    // Tray menu destinations (Add Account, Settings, ...) are App views.
    const navigate = isTauri() ? listen<string>("navigate", ({ payload }) => {
      if (payload === "live" || payload === "Live Game") {
        if (gameRef.current === "league") go(DRAFT_PAGE);
      } else if (payload === "TFT Tools") go("TFT Tools");
      else if (payload === "TFT Stats explorer") go("TFT Stats explorer");
      else if (payload) setPage("app");
    }) : Promise.resolve(() => {});
    const switches = isTauri() ? Promise.all([
      // Reusing the signed-in account restarts a client only if that target is already open.
      listen<{ id: string; name: string; target?: DockTarget }>("switch_started", ({ payload }) => { setPickerOpen(false); setError(""); setLaunchError(false); setSwitching({ ...payload, restart: payload.id === activeIdRef.current && !clientClosed.current(payload.target) }); }),
      listen("switch_done", () => { setSwitching(null); void refresh(); }),
      listen("switch_failed", () => setSwitching(null)),
      listen<{ error: string }>("launch_failed", ({ payload }) => { setError(payload.error); setLaunchError(true); }),
    ]) : Promise.resolve([]);
    const health = isTauri() ? listen<string>("client_health", ({ payload }) => {
      if (appQueryClient.getQueryData<string>(["client_health"]) === payload) return;
      appQueryClient.setQueryData(["client_health"], payload);
      void refresh();
    }) : Promise.resolve(() => {});
    const runningClients = isTauri() ? listen<RunningClients>("running_clients", ({ payload }) => appQueryClient.setQueryData(["running_clients"], payload)) : Promise.resolve(() => {});
    // A saved account's icon was refreshed: the picker shows it.
    const accountsChanged = isTauri() ? listen("accounts_changed", () => { void appQueryClient.invalidateQueries({ queryKey: ["get_state"] }); }) : Promise.resolve(() => {});
    let live = true;
    void Promise.all([stop, navigate, switches, health, runningClients, accountsChanged]).then(() => { if (live) setListenersReady(true); });
    if (isTauri()) void invoke("window_ready").catch(() => {});
    return () => {
      live = false;
      window.removeEventListener("focus", focusRefresh);
      void navigate.then(unlisten => unlisten());
      void switches.then(stops => stops.forEach(unlisten => unlisten()));
      void health.then(unlisten => unlisten());
      void runningClients.then(unlisten => unlisten());
      void accountsChanged.then(unlisten => unlisten());
      void stop.then(unlisten => unlisten());
    };
  }, []);
  useEffect(() => {
    if (!freshness.historyPending || clientHealth !== "ok" || error || loading) return;
    const timer = window.setTimeout(() => void refresh(), LIVE_HISTORY_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [freshness.historyPending, clientHealth, error, loading, view]);
  const openChampion = useCallback((champion: ChampionOption) => { setFocus({ champion }); go("Tier list & Builds"); }, [go]);
  // The command palette opens a Tools table in history or passes a navigation-bound Stats explorer request.
  const openTftTable = useCallback((id: string) => { go(`TftTool:${id}`); }, [go]);
  const openPalettePage = useCallback((target: string) => {
    const route = paletteRoute(target);
    if (route.table) { go(`TftTool:${route.table}`); return; }
    if (route.explorer) { setExplorerRequest({ id: ++explorerReqSeq.current, ...route.explorer }); go("TFT Stats explorer"); return; }
    go(route.page as Location);
  }, [go]);
  const openDashboardChampion = useCallback((id: number, name: string) => openChampion({ id, name }), [openChampion]);
  const openDashboardMatch = useCallback((game: Game) => {
    const target = `Match:${game.id}` as const;
    visitedMatches.current.set(target, game);
    go(target);
  }, [go]);
  const openLive = useCallback(() => go(DRAFT_PAGE), [go]);
  const championNames = useMemo(() => new Map(champions.map(c => [c.id, c.name])), [champions]);
  const snapshot = view?.snapshot;
  const rank = snapshot?.rank;
  const leagueVisible = game === "league" && page !== "app";
  const leaguePage = leagueVisible ? page : lastPages.current.league ?? "Dashboard";
  const matchParts = leaguePage.startsWith('Match:') ? leaguePage.split(':') : null;
  const matchId = matchParts ? Number(matchParts[1]) : null;
  const matchPlayer = matchParts?.[2] ? decodeURIComponent(matchParts[2]) : undefined;
  const tftPlayer = tftPage.startsWith("TftPlayer:") ? tftPage.slice("TftPlayer:".length) : null;
  useLayoutEffect(() => {
    if (tftPlayer != null && tftRef.current) tftRef.current.scrollTop = 0;
  }, [tftPlayer]);
  const playerId = leaguePage.startsWith('Player:') ? leaguePage.slice(7) : null;
  useEffect(() => {
    if (!isTauri()) return;
    // game_ended: the just-ended game from the end-of-game screen, before match history has it.
    const shown = listen<Game>("game_ended", ({ payload }) => {
      if (afterGame.current) afterGame.current = { ...afterGame.current, id: payload.id };
      setEnded(payload);
    });
    const stop = listen<number>("game_finished", ({ payload }) => {
      if (afterGame.current) afterGame.current = { ...afterGame.current, id: payload };
      void refresh();
    });
    return () => { void stop.then(unlisten => unlisten()); void shown.then(unlisten => unlisten()); };
  }, []);
  useEffect(() => {
    if (ended && snapshot?.games.some(game => game.id === ended.id)) setEnded(null);
  }, [ended, snapshot]);
  const accountIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = accountIdRef.current;
    accountIdRef.current = accounts?.activeId ?? null;
    if (previous !== null && previous !== accountIdRef.current && accountIdRef.current !== null) setEnded(null);
  }, [accounts?.activeId]);
  useEffect(() => {
    const pending = afterGame.current;
    if (!pending?.id) return;
    const game = snapshot?.games.find(game => game.id === pending.id) ?? (ended?.id === pending.id ? ended : null);
    if (!game) return;
    afterGame.current = null;
    if (gameRef.current === "league" && currentRef.current === pending.from) openDashboardMatch(game);
  }, [snapshot, ended, openDashboardMatch]);
  const [detailGame, setDetailGame] = useState<Game | null>(null);
  useEffect(() => { setDetailGame(null); }, [leaguePage]);
  const selectedMatch = matchId == null ? null : visitedMatches.current.get(leaguePage) ?? snapshot?.games.find(game => game.id === matchId) ?? (ended?.id === matchId ? ended : undefined);
  const selectedMatchRegion = matchId == null ? null : visitedMatchRegions.current.get(leaguePage) ?? null;
  const headerMatch = selectedMatch && detailGame?.id === selectedMatch.id ? detailGame : selectedMatch;
  const activeRiotId = activeAccount?.riotId?.toLowerCase();
  const activeRank = !switching && activeRiotId && snapshot?.summoner.riotId.toLowerCase() === activeRiotId ? rank : null;
  const cards = view?.cards;
  const openActive = launchLabel(resolveLaunchTarget(activeAccount?.launchTarget, accounts?.launchTarget));
  const launchTarget = resolveLaunchTarget(activeAccount?.launchTarget, accounts?.launchTarget);
  clientClosed.current = (target = launchTarget) => targetClientState(target, clientHealth, running) === "closed";
  const dockTarget = switching?.target ?? launchTarget;
  const dockState = clientState({ target: dockTarget, health: clientHealth, running, switching: Boolean(switching), restarting: Boolean(switching?.restart), inChampSelect, inGame });
  // Account cards say Launch or Restart from the same state the dock shows.
  const dockClosed = dockState === "closed";
  const hosted = page === "app";
  const fullAppBridge = useMemo(() => ({ ...bridge, clientClosed: dockClosed, active: hosted, cards, activeRank }), [bridge, dockClosed, hosted, cards, activeRank]);
  // Mid-switch the sidebar shows the account being signed into; a snapshot of another account never shows.
  const shownAccount = (switching && accounts?.accounts.find(account => account.id === switching.id)) || activeAccount;
  const ownSnapshot = !switching && snapshot && (!shownAccount?.riotId || snapshot.summoner.riotId.toLowerCase() === shownAccount.riotId.toLowerCase()) ? snapshot : null;
  const [gameName, tag] = splitRiotId(ownSnapshot?.summoner.riotId ?? shownAccount?.riotId ?? "");
  const openTftPlayer = (riotId: string) => {
    const mine = `${gameName}${tag}`.toLowerCase() === riotId.toLowerCase();
    go(mine ? "TFT Dashboard" : `TftPlayer:${riotId}`);
  };
  const who: PodiumIdentity = {
    name: gameName || shownAccount?.name || "League Client", tag: tag.slice(1) || null,
    icon: ownSnapshot?.summoner.icon ?? shownAccount?.iconDataUrl ?? (game === "tft" ? TFT_PROFILE_FALLBACK : null),
    level: ownSnapshot?.summoner.level ?? null,
    region, rank: game === "tft" ? ownSnapshot?.tftRank ?? null
      : ownSnapshot ? rank ?? null : (shownAccount && view?.cards[shownAccount.id]?.rank) || null,
    unranked: Boolean(ownSnapshot), hideUnranked: game === "tft",
  };
  // Connected = the client reported who is signed in (not saved stats, not an error).
  const connected = Boolean(signedIn) && !error && clientHealth === "ok";
  const mainChampion = contextualChampion(current, ambientIds, selectedMatch?.championId ?? null);
  const isCompsBackdrop = current === "Comps";
  const backdropKind = isCompsBackdrop ? "comps" : current === "Matchups" ? "matchups" : undefined;
  const pageArt = useAmbientArt(mainChampion);
  // Player profiles sit on a solid matte canvas so their stats never compete with artwork.
  const activeBackdropSrc = game !== "league" || playerId != null ? null : isCompsBackdrop ? compsClashArena : pageArt;
  const profileChampions = snapshot?.summaries.all?.champions;
  const ambient = useChampionArt(profileChampions?.[0]?.id, "splash");
  activeIdRef.current = accounts?.activeId ?? null;
  const switchingAccount = switching ? accounts?.accounts.find(account => account.id === switching.id) : undefined;
  const switchTo = (id: string, target?: DockTarget, force?: boolean) => { setPickerOpen(false); go("Accounts"); setRequest({ view: "accounts", switchId: id, target, force }); };
  // Every restart entry point (picker, Accounts card, Ctrl+K, status offer) comes through here.
  const { request: restartClient, dialog: restartDialog } = useRestartClient((target, force) => {
    const id = activeIdRef.current;
    if (id) switchTo(id, target, force);
    return Boolean(id);
  });
  restartFn.current = () => void restartClient();
  const openRiotClient = () => {
    void invoke("open_riot").catch(reason => setError(String(reason)));
  };
  const hostedView = page === "app" ? appView : null;
  const showingDashboard = leagueVisible && leaguePage === "Dashboard";
  useLayoutEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    if (reduced.matches) return;
    const pane = hostedView ? embedRef.current?.querySelector(".main-panel")
      : showingDashboard ? mainRef.current : null;
    if (!pane) return;
    const animations = Array.from(pane.children)
      .filter(child => !child.classList.contains("mv-mini-host") && (child as HTMLElement).style.display !== "none")
      .map(child => child.animate(
        [{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }],
        { duration: 160, easing: "cubic-bezier(.2, .7, .2, 1)" },
      ));
    const cancel = () => animations.forEach(animation => animation.cancel());
    reduced.addEventListener("change", cancel);
    return () => { reduced.removeEventListener("change", cancel); cancel(); };
  }, [hostedView, showingDashboard]);
  const replaceHistoryPage = useCallback((nextPage: Location) => {
    const nextHistory = replaceCurrentPage(historyRef.current, nextPage);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    go(nextPage);
  }, [go]);
  const openTftRecap = useCallback((gameId: number) => go(`TftRecap:${gameId}`), [go]);
  const closeTftRecap = useCallback(() => backTo("TFT Dashboard"), [backTo]);
  const openTftComp = useCallback((id: string) => go(`TftComp:${id}`), [go]);
  const replaceTftComp = useCallback((id: string) => replaceHistoryPage(`TftComp:${id}`), [replaceHistoryPage]);
  const closeTftComp = useCallback(() => backTo("TFT Comps"), [backTo]);
  const dropMissingTftComp = useCallback(() => replaceHistoryPage("TFT Comps"), [replaceHistoryPage]);
  const globalPage = appPage(current) ? current as AppPage : undefined;
  const navActive = current.startsWith("TftComp:") ? "TFT Comps"
    : current.startsWith("TftTool:") ? "TFT Tools"
    : current.startsWith("TftRecap:") ? "TFT Dashboard"
    : current;
  const gameInfo = gameEntry(game);
  const liveGame = draftStage(phase, inGame) === "live";
  const draftLabel = pageLabel(liveGame ? "Live Game" : DRAFT_PAGE);
  const trail = locationTrail(current, {
    champion: leagueVisible ? locationChampion?.name : undefined,
    matchPlayer: leagueVisible ? matchPlayer : undefined,
    match: leagueVisible && selectedMatch ? {
      champion: snapshot?.championNames[selectedMatch.championId] ?? championNames.get(selectedMatch.championId) ?? 'Match', win: selectedMatch.win,
    } : null,
    tftComp: tftVisible ? tftCompName : undefined,
    tftTool: tftVisible ? tftToolName : undefined,
    live: liveGame,
  });
  const pageName = gamePages(game).find(item => item.id === current)?.label;
  if (pageName) trail[0].label = pageName;
  if (!globalPage) trail.unshift({ label: gameInfo.label });
  const visibility = { inDraft: inChampSelect || inGame, customMods: Boolean(accounts?.customMods) };
  // Dev builds keep the draft page in the palette: its empty state is the only way to open the simulator by hand.
  const palettePages = [...GAMES.flatMap(entry => gamePages(entry.id)
    .filter(item => isPageVisible(item, visibility) || (import.meta.env.DEV && item.requires === "draft")).map(item => item.id)),
    ...APP_PAGES.map(item => item.id)];

  const leagueDashboardEmpty = leaguePage === "Dashboard" && Boolean(snapshot && isLeagueDashboardEmpty(snapshot, ended));
  const gameFound = isGameFoundPhase(phase, inGame);
  const frameAmbient = game === "tft" ? TFT_AMBIENT_ART : game === "league" ? ambient : null;
  return <TooltipProvider><AmbientArtContext.Provider value={publishAmbient}><div className="fa-frame" data-look="glass-context" style={frameAmbient ? { "--ambient-art": `url("${frameAmbient}")` } as CSSProperties : undefined}>
    <TitleBar canBack={history.index > 0} canForward={history.index < history.stack.length - 1} onBack={() => travel(-1)} onForward={() => travel(1)}
      trail={trail} onPickLocation={target => { setFocus({ champion: null }); go(target as Location); }}
      onRefresh={() => void refresh()} refreshing={loading} champions={champions} pages={palettePages} game={game} accountIcon={who.icon} snapshot={snapshot}
      onOpenTftTable={openTftTable}
      onPickChampion={openChampion}
      onPickMatchup={(champion, enemy, lane) => { setFocus({ champion, matchup: { enemy, lane } }); go("Matchups"); }}
      onPickPage={page => openPalettePage(page)} onPickPlayer={riotId => go(`Player:${riotId}`)} onRestart={target => void restartClient(target)}
      target={dockTarget} state={dockState} showHint={current !== "Accounts"}
      onSwitchAccount={() => switching ? go("Accounts") : setPickerOpen(true)} onOpenLive={openLive} />
    <div className="dashboard-shell">
      {activeBackdropSrc && <AmbientArt src={activeBackdropSrc} kind={backdropKind} />}
      <aside className="sidebar dash-scope">
        <Popover.Root open={pickerOpen} onOpenChange={setPickerOpen}>
          <div className="podium-wrap"><Podium who={who} connected={connected && Boolean(ownSnapshot)} signedIn={connected && Boolean(ownSnapshot)} rankSaved={freshness.statsSaved || !ownSnapshot} loading={view === null && loading} open={pickerOpen} crest={who.rank ? crestSlug(who.rank.tier) : null} disabled={Boolean(switching)} pending={Boolean(switching)}
            trouble={(clientHealth === "dead" || clientHealth === "hung") && !switching && !inGame} onRestart={() => void restartClient()} onOpenProfile={who.tag ? () => go(`Player:${who.name}#${who.tag}`) : undefined}
            games={<GameSwitch game={game} onGame={chooseGame} />} />
            {pickerOpen && <AccountPicker accounts={accounts?.accounts ?? []} activeId={accounts?.activeId ?? null} activeRank={activeRank ?? null} cards={cards ?? {}} disabled={Boolean(switching)} closed={clientHealth === "closed"} openLabel={openActive}
              onSwitch={switchTo} onRestart={() => { setPickerOpen(false); void restartClient(); }} onReorder={() => { setPickerOpen(false); setReorderAccounts(true); go("Accounts"); }} />}
          </div>
        </Popover.Root>
        <nav aria-label={`${gameInfo.label} pages`}>
          {gameGroups(game).map(group => <div className="nav-group" key={group.label} role="group" aria-label={group.label}>
            {group.pages.every(item => item.later) && <span className="nav-later-label" aria-hidden>{group.label}</span>}
            {group.pages.filter(item => isPageVisible(item, visibility))
              .map(({ id, label = id === DRAFT_PAGE ? draftLabel : pageLabel(id), icon: Icon, later }) => {
                const isTftNotes = id === "TFT Patch notes";
                const button = <button key={id} type="button" aria-label={label} disabled={later}
                  aria-current={navActive === id ? "page" : undefined} onClick={later ? undefined : () => sidebarGo(id as Location)}>
                  <Icon size={19} aria-hidden /><span className="nav-item-label">{label}</span>
                  {id === "Patch notes" && leagueNotesPatch && <Tooltip label={`Patch ${displayPatch(leagueNotesPatch)} notes are out`}><span className="nav-badge new">New</span></Tooltip>}
                  {isTftNotes && tftNotesPatch && <span className="nav-badge new">New</span>}
                  {id === DRAFT_PAGE && <span className="nav-badge live"><i aria-hidden />LIVE</span>}
                </button>;
                return isTftNotes
                  ? <Tooltip key={id} keepTrigger label={tftNotesPatch ? `TFT patch ${tftNotesPatch} notes are out` : undefined}>{button}</Tooltip>
                  : button;
              })}
          </div>)}
        </nav>
        <SidebarFoot app={globalPage} onApp={sidebarGo} />
      </aside>
      {restartDialog}
      {switching && <SwitchOverlay account={switchingAccount} name={switching.name} restart={switching.restart} artwork={<MisoSprite state="busy" size="md" />} />}
      <div ref={embedRef} className="full-app-embed" style={hosted ? undefined : { display: "none" }}><HostedApp fullApp={fullAppBridge} /></div>
      <main ref={mainRef} className={leagueVisible ? "dashboard-main dash-scope" : "mv-background-host"} aria-label="League">
        <Activity mode={leagueVisible ? "visible" : "hidden"}>
        {/* Champion and result show once, in the Overview hero and the location trail; the header carries the match facts. */}
        {headerMatch ? <PageHeader title="Match detail" actions={<small className="updated md-header-meta">
            <span>{queueLabels[headerMatch.queue] ?? headerMatch.queue}</span>{" "}<span>{Math.floor(headerMatch.duration / 60)}:{String(headerMatch.duration % 60).padStart(2, "0")}</span>{" "}<Tooltip label={new Date(headerMatch.createdAt).toLocaleString()}><time dateTime={new Date(headerMatch.createdAt).toISOString()}>{formatPatchDate(new Date(headerMatch.createdAt).toISOString())}</time></Tooltip>
          </small>} />
          : !leagueDashboardEmpty && leaguePage !== "VODs" && leaguePage !== "Comps" && leaguePage !== "Custom mods" && leaguePage !== "Tier list & Builds" && playerId == null && <PageHeader title={matchId != null ? "Match detail" : pageLabel(leaguePage)}
            actions={leaguePage === "Dashboard" && snapshot && <small className="updated">{freshness.headerLabel} {fmtAgoShort(snapshot.fetchedAt)}</small>} />}
        {error && <Notice tone="error" action={launchError ? <button type="button" className="fa-secondary" onClick={openRiotClient}>Open Riot Client</button> : undefined}>{error}</Notice>}
        {leaguePage === "VODs" ? null : leaguePage === "Dashboard"
          ? snapshot ? <LeagueDashboard snapshot={snapshot} phase={phase} inGame={inGame} justEnded={ended} onOpenLive={openLive} stale={freshness.graphStale} notice={freshness.notice}
              onOpenChampion={openDashboardChampion} onOpenMatch={openDashboardMatch} />
            : loading ? <DashboardSkeleton />
            : <EmptyState artwork={<MisoSprite state="loaf-asleep" size="md" />} title="Sign in to League Client"
                action={<button type="button" className="fa-secondary" onClick={openRiotClient}>Open Riot Client</button>}>
                Open League Client to see your games and rank.
              </EmptyState>
          : playerId != null ? <Suspense fallback={<Skeleton label="Loading player profile" rows={4} height={64} />}><PlayerPage key={playerId} riotId={playerId} snapshot={snapshot}
              names={snapshot?.championNames ?? Object.fromEntries(championNames)} onBack={() => travel(-1)} onOpenPlayer={riotId => go(`Player:${riotId}`)}
              onOpenMatch={(game, region) => { const target = `Match:${game.id}:${encodeURIComponent(playerId)}` as const; visitedMatches.current.set(target, game); visitedMatchRegions.current.set(target, region ?? null); go(target); }} /></Suspense>
          : selectedMatch ? <Suspense fallback={<Skeleton label="Loading match details" rows={4} height={64} />}><MatchDetail key={leaguePage} game={selectedMatch} riotId={matchPlayer} region={selectedMatchRegion} names={snapshot?.championNames ?? Object.fromEntries(championNames)} onOpenPlayer={riotId => go(`Player:${riotId}`)} onGameLoaded={setDetailGame} /></Suspense>
          : leaguePage === "Comps" ? <Suspense fallback={<Skeleton label="Loading comps" rows={6} height={72} />}><CompsPage snapshot={snapshot ?? null} champions={champions} signedIn={Boolean(signedIn)} onOpenVods={openVods} homeSignal={compsHome} returnState={compsReturn} onConsumeReturn={consumeCompsReturn} /></Suspense>
          : leaguePage === "Patch notes" ? <Suspense fallback={<Skeleton label="Loading patch notes" rows={6} height={72} />}><PatchNotes /></Suspense>
          : leaguePage === "Custom mods" ? <CustomModsPage ltkInstalled={accounts?.ltkInstalled ?? false} ltkOutdated={accounts?.ltkOutdated ?? false} ltkNeedsSetup={accounts?.ltkNeedsSetup ?? false} ltkInstalling={false} onInstallLtk={() => { void invoke("install_ltk_manager").then(() => refresh()).catch(reason => { toast({ tone: "error", title: String(reason) }); refresh(); }); }} koreanFont={accounts?.koreanFont ?? false} onKoreanFont={enabled => { void invoke("set_korean_font", { enabled }).then(() => refresh()).catch(reason => { toast({ tone: "error", title: String(reason) }); refresh(); }); }} />
          : <Suspense fallback={<Skeleton label="Loading champion tools" rows={6} height={52} />}>
              <Champions key={leaguePage === "Matchups" && focus?.matchup ? `${leaguePage}-${focus.champion?.id}-${focus.matchup.enemy}-${focus.matchup.lane}` : leaguePage}
                matchups={leaguePage === "Matchups"} focus={leaguePage === 'Matchups' && focus?.champion && !focus.matchup ? null : focus} patch={patch}
                onSelectionChange={setLocationChampion} onOpenVods={openVods}
                onOpenMatchup={(champion, enemy, lane) => { setFocus({ champion, matchup: { enemy, lane } }); go("Matchups"); }} />
            </Suspense>}
        </Activity>
        <div className={page === "VODs" ? "champion-tools runes-panel mv-view mv-section" : "mv-mini-host"}>
          {vodVisited.current && <MatchupVods request={vodRequest} active={page === "VODs"} onReopen={() => go("VODs")} onPlaybackChange={trackVodPlayback}
            onReturn={origin => { if (origin.comps) { setCompsReturn(origin.comps); go("Comps"); } }}
            onChampionChange={champion => openVods({ champion })} onGuideSection={(section, watch) => {
              if (!watch.champion || !watch.enemy || !watch.lane) return;
              setFocus({ champion: watch.champion, matchup: { enemy: watch.enemy.id, lane: watch.lane, section } }); go("Matchups");
            }} />}
        </div>
      </main>
      {tftVisited.current && <Activity mode={tftVisible ? "visible" : "hidden"}>
        <main ref={tftRef} className="dashboard-main dash-scope" aria-label="TFT">
          {launchError && error && <Notice tone="error" action={<button type="button" className="fa-secondary" onClick={openRiotClient}>Open Riot Client</button>}>{error}</Notice>}
          {tftCompsVisited.current && <Activity mode={tftPage === "TFT Comps" || tftCompId != null ? "visible" : "hidden"}>
            <Suspense fallback={<Skeleton label="Loading TFT comps" rows={3} height={190} />}><TftComps selectedId={tftCompId}
              onOpenComp={openTftComp} onReplaceComp={replaceTftComp} onCloseComp={closeTftComp} onMissingComp={dropMissingTftComp} onSelectedName={setTftCompName} /></Suspense>
          </Activity>}
          {tftPage === "TFT Overlay"
            ? <Suspense fallback={<Skeleton label="Loading overlay settings" rows={4} height={72} />}><TftOverlaySettings /></Suspense>
            : tftPage === "TFT Stats explorer"
            ? <Suspense fallback={<Skeleton label="Loading stats explorer" rows={6} height={48} />}><TftStatsExplorer
                request={explorerRequest} onConsumeRequest={id => setExplorerRequest(current => current?.id === id ? null : current)} /></Suspense>
            : tftPage === "TFT Tools" || tftToolId != null
            ? <Suspense fallback={<Skeleton label="Loading TFT tools" rows={4} height={120} />}><TftTools
                selectedTableId={tftToolId} onSelectTable={openTftTable} onSelectedTitle={setTftToolName} /></Suspense>
            : tftPage === "TFT Patch notes"
              ? <Suspense fallback={<Skeleton label="Loading patch notes" rows={6} height={72} />}><TftPatchNotes /></Suspense>
            : tftPage === "TFT Dashboard" || tftPlayer != null || tftRecapId != null
              ? <Suspense fallback={<Skeleton label="Loading TFT dashboard" rows={4} height={120} />}><TftDashboard key={tftPlayer ?? ""} gameFound={gameFound} accountId={accounts ? accounts.activeId : undefined}
                  player={tftPlayer ?? undefined} onOpenPlayer={openTftPlayer} onBack={tftPlayer != null ? () => travel(-1) : undefined}
                  recapGameId={tftVisible ? tftRecapId : null} onOpenRecap={openTftRecap} onCloseRecap={closeTftRecap} /></Suspense>
              : null}
        </main>
      </Activity>}
    </div>
    {/* Outside the shell: its isolation would put the title bar and sidebar above the setup scrim. */}
    <OnboardingGate />
  </div></AmbientArtContext.Provider></TooltipProvider>;
}

function fmtAgoShort(at: number) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

disableDefaultContextMenu();
startOnlineRetry();
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <App />
      </ToastProvider>
    </MotionConfig>
  </QueryClientProvider>,
);
