import { displayPatch } from "../patchDisplay";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Popover } from "radix-ui";
import { listen } from "@tauri-apps/api/event";
import { AccountsIcon, DashboardIcon, DraftIcon, MatchupsIcon, ModsIcon, CompsIcon, PatchNotesIcon, PlayIcon, SettingsIcon, TierlistIcon } from "./ui/icons";
import type { ChampionOption } from "../runes/types";
import type { DashboardView, Game } from "./types";
import { Dashboard, DashboardSkeleton, crestSlug, queueLabels, splitRiotId } from "./Dashboard";
import { formatPatchDate } from "./PatchNotesModel";
import { TitleBar } from "./TitleBar";
import { locationTrail } from './locationTrail';
import { useInGame } from "./LiveGameData";
import { DRAFT_PAGE, draftRoute, draftStage, enterLive, leaveLive } from "./LiveGameModel";
import FlyoutApp from "../App";
import { OnboardingGate } from "../onboarding/Onboarding";
import type { AppState, FullAppBridge, View } from "../App";
import "./dashboard.css";
import "./full-app.css";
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
import { Puffball } from "./ui/Puffball";
import { useRestartClient } from "./restartClient";
import { openLabel, resolveLaunchTarget } from "../app/launchTarget";
import { clientState, targetClientState, type DockTarget, type RunningClients } from "./clientDockModel";
import { Tooltip, TooltipProvider } from "./ui/Tooltip";
import { useUiScale } from "./uiScale";
import { disableDefaultContextMenu } from "../lib/disableContextMenu";

const Champions = lazy(() => import("./Champions"));
const PatchNotes = lazy(() => import("./PatchNotes"));
const CompsPage = lazy(() => import("./Comps").then(m => ({ default: m.Comps })));
const TftComps = lazy(() => import("./tft/TftComps"));
const MatchDetail = lazy(() => import("./MatchDetail"));
const PlayerPage = lazy(() => import('./PlayerPage'));
type MatchLocation = `Match:${number}` | `Match:${number}:${string}`;
type Page = "Dashboard" | "Tier list & Builds" | "Matchups" | "Comps" | "TFT Comps" | "VODs" | "Patch notes" | "Custom mods" | MatchLocation | `Player:${string}`;
type AppPage = "Accounts" | "Champion select" | "Settings";
type Location = Page | AppPage;
// Pages hosted by the flyout's own App component, and the App view each opens.
const appViews: Record<AppPage, View> = { Accounts: "accounts", "Champion select": "runes", Settings: "settings" };
const appPageOf = (view: View): AppPage => view === "runes" ? "Champion select" : view === "settings" ? "Settings" : "Accounts";
const groups: { label: string; items: [Location, typeof DashboardIcon][] }[] = [
  { label: "Overview", items: [["Dashboard", DashboardIcon]] },
  { label: "Champions", items: [["Tier list & Builds", TierlistIcon], ["Matchups", MatchupsIcon], ["Comps", CompsIcon], ["VODs", PlayIcon], ["Patch notes", PatchNotesIcon], ["Champion select", DraftIcon]] },
  { label: "TFT", items: [["TFT Comps", CompsIcon]] },
  { label: "Swapper", items: [["Accounts", AccountsIcon], ["Settings", SettingsIcon]] },
];
const SEEN_PATCH_KEY = "pn-seen-patch";
// The listing itself is cached for six hours by the backend; an hourly check is mostly a cache hit.
const NOTES_CHECK_MS = 60 * 60 * 1000;
const allPages = groups.flatMap(group => group.items.map(([label]) => label));

function App() {
  useUiScale();
  const [ambientIds, setAmbientIds] = useState<AmbientChampions>({ champion: null, player: null, draft: null });
  const publishAmbient = useCallback((kind: keyof AmbientChampions, id: number | null) => {
    setAmbientIds(ids => ids[kind] === id ? ids : { ...ids, [kind]: id });
  }, []);
  const visitedMatches = useRef(new Map<string, Game>());
  const visitedMatchRegions = useRef(new Map<string, string | null>());
  const [page, setPage] = useState<Page | "app">("Dashboard");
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
  const navRef = useRef<HTMLElement>(null);
  const embedRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const vodOpen = useRef(false);
  const vodVisited = useRef(false);
  if (page === "VODs") vodVisited.current = true;
  const trackVodPlayback = useCallback((open: boolean) => { vodOpen.current = open; }, []);
  // Where champion select interrupted the user; restored when it ends.
  const returnTo = useRef<Location | null>(null);
  const go = useCallback((target: Location) => {
    target = draftRoute(target) as Location;
    if (target === "VODs")
      setVodRequest({ champion: null });
    if (target in appViews) { setPage("app"); setRequest({ view: appViews[target as AppPage] }); }
    else setPage(target as Page);
  }, []);
  const openVods = (request: VodRequest) => { if (request.champion && request.enemy && request.lane) setFocus({ champion: request.champion, matchup: { enemy: request.enemy.id, lane: request.lane } }); setVodRequest(request); setPage("VODs"); };
  // Bumped by the sidebar's Comps button so an open comp returns to the overview.
  const [compsHome, setCompsHome] = useState(0);
  const sidebarGo = (target: Location) => {
    if (target === "Comps") setCompsHome(n => n + 1);
    if (target !== currentRef.current) { setFocus(null); go(target); return; }
    const scroller = document.querySelector<HTMLElement>(".dashboard-main")
      ?? document.querySelector<HTMLElement>(".full-app-embed .main-panel");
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
      if (vodOpen.current) return;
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
  const [history, setHistory] = useState<{ stack: Location[]; index: number }>({ stack: ["Dashboard"], index: 0 });
  const travelling = useRef(false);
  useEffect(() => {
    if (travelling.current) { travelling.current = false; return; }
    setHistory(h => h.stack[h.index] === current ? h : { stack: [...h.stack.slice(0, h.index + 1), current].slice(-50), index: Math.min(h.index + 1, 49) });
  }, [current]);
  const travel = (step: number) => {
    const index = history.index + step;
    if (index < 0 || index >= history.stack.length) return;
    travelling.current = true;
    setHistory({ ...history, index });
    go(history.stack[index]);
  };

  const [view, setView] = useState<DashboardView | null>(null);
  const signedIn = view && !view.stale ? view.snapshot?.summoner.riotId ?? null : null;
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
    onOpenMatchupGuide: (champion, enemy, lane) => { setFocus({ champion, matchup: { enemy, lane } }); go("Matchups"); },
    onViewChange: setAppView,
    onChampSelectChange: (active, phase) => {
      setInChampSelect(active);
      if (active) {
        if (vodOpen.current) return;
        // App switches itself to its champion select view.
        returnTo.current = currentRef.current;
        setPage("app");
        return;
      }
      if (draftStage(phase) === "live") return;
      const back = returnTo.current;
      returnTo.current = null;
      if (back && currentRef.current === "Champion select") go(back === "Champion select" ? "Accounts" : back);
    },
  }), [request, go, signedIn, reorderAccounts]);

  const [region, setRegion] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AppState | null>(null);
  const [phase, setPhase] = useState("");
  const [champions, setChampions] = useState<ChampionOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [launchError, setLaunchError] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [patch, setPatch] = useState<string | null>(null);
  // Newest patch in Riot's notes listing (not the game patch: notes can land before or after it).
  // A version newer than the last one opened earns the sidebar's NEW badge.
  const [notesPatch, setNotesPatch] = useState<string | null>(null);
  const [seenPatch, setSeenPatch] = useState(() => { try { return localStorage.getItem(SEEN_PATCH_KEY); } catch { return null; } });
  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    const check = () => void invoke<string>("newest_patch_notes").then(p => { if (live) setNotesPatch(p); }).catch(() => {});
    check();
    const timer = window.setInterval(check, NOTES_CHECK_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (current !== "Patch notes" || !notesPatch || seenPatch === notesPatch) return;
    setSeenPatch(notesPatch);
    try { localStorage.setItem(SEEN_PATCH_KEY, notesPatch); } catch { /* badge only */ }
  }, [current, notesPatch, seenPatch]);
  // The switch flow reports no stages, only started / done / failed.
  const [switching, setSwitching] = useState<{ id: string; name: string; target?: DockTarget; restart: boolean } | null>(null);
  const activeIdRef = useRef<string | null>(null);
  // Backend watch: League Client is closed, or runs but its API or window stopped answering.
  const [clientHealth, setClientHealth] = useState("ok");
  // Which Riot clients run: VALORANT and Riot Client have no health watch of their own.
  const [running, setRunning] = useState<RunningClients | null>(null);
  const clientClosed = useRef<(target?: DockTarget) => boolean>(() => false);
  // League came up after a failed launch: the "didn't start" banner is stale.
  useEffect(() => { if (clientHealth === "ok" && launchError) { setError(""); setLaunchError(false); } }, [clientHealth]);
  const fetching = useRef(false);
  const mounted = useRef(false);
  const queued = useRef(false);
  const lastPhase = useRef("");
  async function refresh() {
    if (!isTauri()) { setError("Open Swapper from the tray to connect to League."); return; }
    if (fetching.current) { queued.current = true; return; }
    fetching.current = true; setLoading(true);
    void invoke<AppState>("get_state").then(state => {
      if (mounted.current) { setAccounts(state); setRegion(state.accounts.find(a => a.id === state.activeId)?.region ?? null); }
    }).catch(() => {});
    try { const next = await invoke<DashboardView>("dashboard_snapshot"); if (mounted.current) { setView(next); setError(""); setLaunchError(false); } }
    catch (reason) { if (mounted.current) { setError(String(reason)); setLaunchError(false); } }
    finally {
      fetching.current = false;
      if (mounted.current) { setLoading(false); if (queued.current) { queued.current = false; void refresh(); } }
    }
  }
  useEffect(() => {
    mounted.current = true;
    const focusRefresh = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", focusRefresh);
    const stop = isTauri() ? listen<{ phase: string }>("champ_select", ({ payload }) => {
      if (lastPhase.current !== payload.phase) { lastPhase.current = payload.phase; setPhase(payload.phase); void refresh(); }
    }) : Promise.resolve(() => {});
    // Tray menu destinations (Add Account, Settings, ...) are App views.
    const navigate = isTauri() ? listen<string>("navigate", ({ payload }) => payload === "live" || payload === "Live Game" ? go(DRAFT_PAGE) : setPage("app")) : Promise.resolve(() => {});
    const switches = isTauri() ? Promise.all([
      // Reusing the signed-in account restarts a client only if that target is already open.
      listen<{ id: string; name: string; target?: DockTarget }>("switch_started", ({ payload }) => { setPickerOpen(false); setError(""); setLaunchError(false); setSwitching({ ...payload, restart: payload.id === activeIdRef.current && !clientClosed.current(payload.target) }); }),
      listen("switch_done", () => { setSwitching(null); void refresh(); }),
      listen("switch_failed", () => setSwitching(null)),
      listen<{ error: string }>("launch_failed", ({ payload }) => { setError(payload.error); setLaunchError(true); }),
    ]) : Promise.resolve([]);
    const health = isTauri() ? listen<string>("client_health", ({ payload }) => setClientHealth(payload)) : Promise.resolve(() => {});
    const runningClients = isTauri() ? listen<RunningClients>("running_clients", ({ payload }) => setRunning(payload)) : Promise.resolve(() => {});
    // A saved account's icon was refreshed: the picker shows it.
    const accountsChanged = isTauri() ? listen("accounts_changed", () => { void invoke<AppState>("get_state").then(state => { if (mounted.current) setAccounts(state); }).catch(() => {}); }) : Promise.resolve(() => {});
    if (isTauri()) void invoke<string>("client_health").then(state => { if (mounted.current) setClientHealth(state); }).catch(() => {});
    if (isTauri()) void invoke<RunningClients>("running_clients").then(state => { if (mounted.current) setRunning(state); }).catch(() => {});
    if (isTauri()) void invoke<ChampionOption[]>("get_champion_list").then(list => { if (mounted.current) setChampions(list); }).catch(() => {});
    if (isTauri()) void invoke<string | null>("get_current_patch").then(p => { if (mounted.current) setPatch(p); }).catch(() => {});
    if (isTauri()) void invoke("window_ready").catch(() => {});
    void refresh();
    return () => {
      mounted.current = false;
      window.removeEventListener("focus", focusRefresh);
      void navigate.then(unlisten => unlisten());
      void switches.then(stops => stops.forEach(unlisten => unlisten()));
      void health.then(unlisten => unlisten());
      void runningClients.then(unlisten => unlisten());
      void accountsChanged.then(unlisten => unlisten());
      void stop.then(unlisten => unlisten());
    };
  }, []);
  const openChampion = (champion: ChampionOption) => { setFocus({ champion }); go("Tier list & Builds"); };
  const championNames = useMemo(() => new Map(champions.map(c => [c.id, c.name])), [champions]);
  const snapshot = view?.snapshot;
  const rank = snapshot?.rank;
  const matchParts = page.startsWith('Match:') ? page.split(':') : null;
  const matchId = matchParts ? Number(matchParts[1]) : null;
  const matchPlayer = matchParts?.[2] ? decodeURIComponent(matchParts[2]) : undefined;
  const playerId = page.startsWith('Player:') ? page.slice(7) : null;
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
  useEffect(() => {
    const pending = afterGame.current;
    if (!pending?.id || (ended?.id !== pending.id && !snapshot?.games.some(game => game.id === pending.id))) return;
    afterGame.current = null;
    if (currentRef.current === pending.from) go(`Match:${pending.id}`);
  }, [snapshot, ended, go]);
  const [detailGame, setDetailGame] = useState<Game | null>(null);
  useEffect(() => { setDetailGame(null); }, [page]);
  const selectedMatch = matchId == null ? null : visitedMatches.current.get(page) ?? snapshot?.games.find(game => game.id === matchId) ?? (ended?.id === matchId ? ended : undefined);
  const selectedMatchRegion = matchId == null ? null : visitedMatchRegions.current.get(page) ?? null;
  const headerMatch = selectedMatch && detailGame?.id === selectedMatch.id ? detailGame : selectedMatch;
  const activeAccount = accounts?.accounts.find(account => account.id === accounts.activeId);
  const activeRiotId = activeAccount?.riotId?.toLowerCase();
  const activeRank = !switching && activeRiotId && snapshot?.summoner.riotId.toLowerCase() === activeRiotId ? rank : null;
  const cards = view?.cards;
  const openActive = openLabel(activeAccount?.launchTarget, accounts?.launchTarget);
  const launchTarget = resolveLaunchTarget(activeAccount?.launchTarget, accounts?.launchTarget);
  clientClosed.current = (target = launchTarget) => targetClientState(target, clientHealth, running) === "closed";
  const dockTarget = switching?.target ?? launchTarget;
  const dockState = clientState({ target: dockTarget, health: clientHealth, running, switching: Boolean(switching), restarting: Boolean(switching?.restart), inChampSelect, inGame });
  // Account cards say Launch or Reload from the same state the dock shows.
  const dockClosed = dockState === "closed";
  const fullAppBridge = useMemo(() => ({ ...bridge, clientClosed: dockClosed, active: page === "app", cards, activeRank }), [bridge, dockClosed, page, cards, activeRank]);
  // Mid-switch the sidebar shows the account being signed into; a snapshot of another account never shows.
  const shownAccount = (switching && accounts?.accounts.find(account => account.id === switching.id)) || activeAccount;
  const ownSnapshot = !switching && snapshot && (!shownAccount?.riotId || snapshot.summoner.riotId.toLowerCase() === shownAccount.riotId.toLowerCase()) ? snapshot : null;
  const [gameName, tag] = splitRiotId(ownSnapshot?.summoner.riotId ?? shownAccount?.riotId ?? "");
  const who: PodiumIdentity = {
    name: gameName || shownAccount?.name || "League Client", tag: tag.slice(1) || null,
    icon: ownSnapshot?.summoner.icon ?? shownAccount?.iconDataUrl ?? null, level: ownSnapshot?.summoner.level ?? null,
    region, rank: ownSnapshot ? rank ?? null : (shownAccount && view?.cards[shownAccount.id]?.rank) || null, unranked: Boolean(ownSnapshot),
  };
  // Connected = the client reported who is signed in (not saved stats, not an error).
  const connected = Boolean(signedIn) && !error;
  const mainChampion = contextualChampion(current, ambientIds, selectedMatch?.championId ?? null);
  const isCompsBackdrop = current === "Comps";
  const backdropKind = isCompsBackdrop ? "comps" : current === "Matchups" ? "matchups" : undefined;
  const pageArt = useAmbientArt(mainChampion);
  // Player profiles sit on a solid matte canvas so their stats never compete with artwork.
  const activeBackdropSrc = playerId != null ? null : isCompsBackdrop ? compsClashArena : pageArt;
  const profileChampions = snapshot?.summaries.all?.champions;
  const ambient = useChampionArt(profileChampions?.[0]?.id, "splash");
  activeIdRef.current = accounts?.activeId ?? null;
  const switchingAccount = switching ? accounts?.accounts.find(account => account.id === switching.id) : undefined;
  const switchTo = (id: string, target?: DockTarget, force?: boolean) => { setPickerOpen(false); setPage("app"); setRequest({ view: "accounts", switchId: id, target, force }); };
  // Every restart entry point (picker, Accounts card, Ctrl+K, status offer) comes through here.
  const { request: restartClient, dialog: restartDialog } = useRestartClient((target, force) => {
    const id = activeIdRef.current;
    if (id) switchTo(id, target, force);
    return Boolean(id);
  });
  restartFn.current = () => void restartClient();
  useLayoutEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('button[aria-current="page"]');
    if (!nav || !active) return;
    const alignIndicator = () => {
      nav.style.setProperty("--nav-active-y", `${active.offsetTop}px`);
      nav.style.setProperty("--nav-active-height", `${active.offsetHeight}px`);
    };
    alignIndicator();
    const observer = new ResizeObserver(alignIndicator);
    nav.querySelectorAll(".nav-group").forEach(group => observer.observe(group));
    return () => observer.disconnect();
  }, [current, inChampSelect, inGame, accounts?.customMods]);

  const hostedView = page === "app" ? appView : null;
  useLayoutEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    if (reduced.matches) return;
    const pane = page === "app" ? embedRef.current?.querySelector(".main-panel") : mainRef.current;
    if (!pane) return;
    // Keep the hosted app and the VOD player mounted across navigation.
    const animations = Array.from(pane.children)
      .filter(child => !child.classList.contains("mv-mini-host"))
      .map(child => child.animate(
        [{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }],
        { duration: 160, easing: "cubic-bezier(.2, .7, .2, 1)" },
      ));
    const cancel = () => animations.forEach(animation => animation.cancel());
    reduced.addEventListener("change", cancel);
    return () => { reduced.removeEventListener("change", cancel); cancel(); };
  }, [page, hostedView]);

  return <TooltipProvider><AmbientArtContext.Provider value={publishAmbient}><div className="fa-frame" data-look="glass-context" style={ambient ? { "--ambient-art": `url("${ambient}")` } as CSSProperties : undefined}>
    <TitleBar canBack={history.index > 0} canForward={history.index < history.stack.length - 1} onBack={() => travel(-1)} onForward={() => travel(1)}
      trail={locationTrail(current, { champion: locationChampion?.name, matchPlayer, match: selectedMatch ? {
        champion: snapshot?.championNames[selectedMatch.championId] ?? championNames.get(selectedMatch.championId) ?? 'Match', win: selectedMatch.win,
      } : null })} onPickLocation={target => { setFocus({ champion: null }); go(target as Location); }}
      onRefresh={() => void refresh()} refreshing={loading} champions={champions} pages={allPages}
      onPickChampion={openChampion} onPickPage={page => go(page as Location)} snapshot={snapshot}
      onPickPlayer={riotId => go(`Player:${riotId}`)} onRestart={target => void restartClient(target)}
      target={dockTarget} state={dockState} showHint={current !== "Accounts"}
      onSwitchAccount={() => switching ? go("Accounts") : setPickerOpen(true)} onOpenLive={() => go(DRAFT_PAGE)} />
    <div className="dashboard-shell">
      {activeBackdropSrc && <AmbientArt src={activeBackdropSrc} kind={backdropKind} />}
      <aside className="sidebar dash-scope">
        <Popover.Root open={pickerOpen} onOpenChange={setPickerOpen}>
          <div className="podium-wrap"><Podium who={who} connected={connected && Boolean(ownSnapshot)} open={pickerOpen} crest={who.rank ? crestSlug(who.rank.tier) : null} disabled={Boolean(switching)} pending={Boolean(switching)}
            trouble={(clientHealth === "dead" || clientHealth === "hung") && !switching && !inGame} onRestart={() => void restartClient()} onOpenProfile={who.tag ? () => go(`Player:${who.name}#${who.tag}`) : undefined} />
            {pickerOpen && <AccountPicker accounts={accounts?.accounts ?? []} activeId={accounts?.activeId ?? null} activeRank={activeRank ?? null} cards={cards ?? {}} disabled={Boolean(switching)} closed={clientHealth === "closed"} openLabel={openActive}
              onSwitch={switchTo} onRestart={() => { setPickerOpen(false); void restartClient(); }} onReorder={() => { setPickerOpen(false); setReorderAccounts(true); go("Accounts"); }} />}
          </div>
        </Popover.Root>
        <nav ref={navRef} aria-label="Swapper pages">
          {groups.map(group => <div className="nav-group" key={group.label} role="group" aria-label={group.label}>
            {group.label === "TFT" && <span className="tft-nav-label" aria-hidden>TFT</span>}
            {/* Champion select only shows while there is one (or its game) to show. */}
            {group.items.filter(([label]) => label !== "Champion select" || inChampSelect || inGame).map(([label, Icon]) => <Fragment key={label}>
              {group.label === "Swapper" && label === "Settings" && accounts?.customMods && <button aria-label="Custom mods" aria-current={current === "Custom mods" ? "page" : undefined} onClick={() => sidebarGo("Custom mods")}>
                <ModsIcon size={19} aria-hidden /><span className="nav-item-label">Custom mods</span>
              </button>}
              <button key={label} aria-label={pageLabel(label)} aria-current={current === label ? "page" : undefined} onClick={() => sidebarGo(label)}>
                <Icon size={19} aria-hidden /><span className="nav-item-label">{label === "TFT Comps" ? "Comps" : pageLabel(label)}</span>
              {label === "Patch notes" && notesPatch && seenPatch !== notesPatch && current !== label && <Tooltip label={`Patch ${displayPatch(notesPatch)} notes are out`}><span className="nav-badge new">NEW!</span></Tooltip>}
              {label === "Champion select" && (inChampSelect || inGame) && <span className="nav-badge live"><i aria-hidden />LIVE</span>}
              </button>
            </Fragment>)}
          </div>)}
        </nav>
      </aside>
      {restartDialog}
      {switching && <SwitchOverlay account={switchingAccount} name={switching.name} restart={switching.restart} artwork={<Puffball state={switching.restart ? "loading" : "switching"} size={112} />} />}
      <div ref={embedRef} className="full-app-embed" style={page === "app" ? undefined : { display: "none" }}><FlyoutApp fullApp={fullAppBridge} /></div>
      <main ref={mainRef} className={page === "app" ? "mv-background-host" : "dashboard-main dash-scope"}>
        {page !== "app" && <>
        {/* Champion and result show once, in the Overview hero and the location trail; the header carries the match facts. */}
        {headerMatch ? <PageHeader title="Match detail" actions={<small className="updated md-header-meta">
            {queueLabels[headerMatch.queue] ?? headerMatch.queue} · {Math.floor(headerMatch.duration / 60)}:{String(headerMatch.duration % 60).padStart(2, "0")} · <time dateTime={new Date(headerMatch.createdAt).toISOString()} title={new Date(headerMatch.createdAt).toLocaleString()}>{formatPatchDate(new Date(headerMatch.createdAt).toISOString())}</time>
          </small>} />
          : page !== "VODs" && page !== "Comps" && page !== "TFT Comps" && page !== "Custom mods" && page !== "Tier list & Builds" && playerId == null && <PageHeader title={matchId != null ? "Match detail" : pageLabel(page)}
            actions={page === "Dashboard" && snapshot && <small className="updated">Updated {fmtAgoShort(snapshot.fetchedAt)}</small>} />}
        {error && <Notice tone="error" action={launchError ? <button type="button" className="fa-secondary" onClick={() => void invoke("open_riot").catch(() => {})}>Open Riot Client</button> : undefined}>{error}</Notice>}
        {page === "VODs" ? null : page === "Dashboard"
          ? snapshot ? <Dashboard snapshot={snapshot} phase={phase} justEnded={ended} onOpenLive={() => go(DRAFT_PAGE)}
              onOpenChampion={(id, name) => openChampion({ id, name })}
              onOpenMatch={game => { const target = `Match:${game.id}` as const; visitedMatches.current.set(target, game); go(target); }} />
            : loading ? <DashboardSkeleton />
            : <EmptyState artwork={<Puffball state="sleeping" size={120} />} title="Sign in to League Client">Open League Client to see your games and rank.</EmptyState>
          : playerId != null ? <Suspense fallback={<Skeleton label="Loading player profile" rows={4} height={64} />}><PlayerPage key={playerId} riotId={playerId} snapshot={snapshot}
              names={snapshot?.championNames ?? Object.fromEntries(championNames)} onBack={() => travel(-1)} onOpenPlayer={riotId => go(`Player:${riotId}`)}
              onOpenMatch={(game, region) => { const target = `Match:${game.id}:${encodeURIComponent(playerId)}` as const; visitedMatches.current.set(target, game); visitedMatchRegions.current.set(target, region ?? null); go(target); }} /></Suspense>
          : selectedMatch ? <Suspense fallback={<Skeleton label="Loading match details" rows={4} height={64} />}><MatchDetail key={page} game={selectedMatch} riotId={matchPlayer} region={selectedMatchRegion} names={snapshot?.championNames ?? Object.fromEntries(championNames)} onOpenPlayer={riotId => go(`Player:${riotId}`)} onGameLoaded={setDetailGame} /></Suspense>
          : page === "Comps" ? <Suspense fallback={<Skeleton label="Loading comps" rows={6} height={72} />}><CompsPage snapshot={snapshot ?? null} champions={champions} signedIn={Boolean(signedIn)} onOpenVods={openVods} homeSignal={compsHome} returnState={compsReturn} onConsumeReturn={consumeCompsReturn} /></Suspense>
          : page === "TFT Comps" ? <Suspense fallback={null}><TftComps /></Suspense>
          : page === "Patch notes" ? <Suspense fallback={<Skeleton label="Loading patch notes" rows={6} height={72} />}><PatchNotes /></Suspense>
          : page === "Custom mods" ? <CustomModsPage ltkInstalled={accounts?.ltkInstalled ?? false} ltkOutdated={accounts?.ltkOutdated ?? false} ltkNeedsSetup={accounts?.ltkNeedsSetup ?? false} ltkInstalling={false} onInstallLtk={() => { void invoke("install_ltk_manager").then(() => refresh()).catch(() => refresh()); }} koreanFont={accounts?.koreanFont ?? false} onKoreanFont={enabled => { void invoke("set_korean_font", { enabled }).then(() => refresh()).catch(() => refresh()); }} />
          : <Suspense fallback={<Skeleton label="Loading champion tools" rows={6} height={52} />}>
              <Champions key={page === "Matchups" && focus?.matchup ? `${page}-${focus.champion?.id}-${focus.matchup.enemy}-${focus.matchup.lane}` : page}
                matchups={page === "Matchups"} focus={page === 'Matchups' && focus?.champion && !focus.matchup ? null : focus} patch={patch}
                onSelectionChange={setLocationChampion} onOpenVods={openVods}
                onOpenMatchup={(champion, enemy, lane) => { setFocus({ champion, matchup: { enemy, lane } }); go("Matchups"); }} />
            </Suspense>}
        </>}
        <div className={page === "VODs" ? "champion-tools runes-panel mv-view mv-section" : "mv-mini-host"}>
          {vodVisited.current && <MatchupVods request={vodRequest} active={page === "VODs"} onReopen={() => go("VODs")} onPlaybackChange={trackVodPlayback}
            onReturn={origin => { if (origin.comps) { setCompsReturn(origin.comps); setPage("Comps"); } }}
            onChampionChange={champion => openVods({ champion })} onGuideSection={(section, watch) => {
              if (!watch.champion || !watch.enemy || !watch.lane) return;
              setFocus({ champion: watch.champion, matchup: { enemy: watch.enemy.id, lane: watch.lane, section } }); go("Matchups");
            }} />}
        </div>
      </main>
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
createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <App />
  </MotionConfig>,
);
