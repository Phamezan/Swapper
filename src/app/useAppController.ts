import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as browseForFile } from "@tauri-apps/plugin-dialog";
import {
  disable as disableAutostart, enable as enableAutostart, isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import type { RunesView, ProBuildsView, PresetBuildView, KeystoneBuildView, MatchupView, ChampionApi, Selection, ItemsImported, ShopNotice } from "../runes/types";
import { isGamePhase, shopNoticeFrom } from "../runes/types";
import type { SettingsTab } from "../settings/SettingsView";
import { useSettingsVersion } from "../settingsEvents";
import type { AppState, RemoteStatus, DetectOutcome, DetectState, DetectedIdentity, ChampSelectStatus, View, FullAppBridge, LaunchTarget } from "./types";
import type { RunningClients } from "../full-app/clientDockModel";
import type { DeceivePrompt } from "../settings/DeceiveRestartNotice";
import { riotIdOf } from "./IdentityCard";
import { errorMessage } from "../lib/errorMessage";
import { detectRetry } from "../accounts/detectRetry";
import { useToast } from "../full-app/ui/Toast";

const emptyRemote: RemoteStatus = {
  enabled: false, state: "disabled", address: null, tailscaleAddress: null,
  lanAddress: null, lanMessage: null, lanFirewallNeeded: false, message: null,
  tailscaleInstalled: false, tailscaleRunning: false, dnsName: null, localAddress: null,
  leagueRunning: false, lcuConnected: false,
  lanReconnectNeeded: false, lanReconnectOldAddress: null, lanReconnectNewAddress: null,
  lanReconnectSince: null,
};

const empty: AppState = {
  accounts: [], activeId: null, isSwitching: false, useDeceive: false,
  riotExe: null, riotDetected: false, deceiveDetected: false,
  autoApplyTopPreset: false, runeTier: "emerald_plus", applySpellsWithRunes: true, importItemsWithRunes: true,
  hotkey: null, hotkeyActive: false,
  notificationsEnabled: true, readyCheckNotifications: true, ranked5sLookup: true, koreanFont: false, customMods: false, customModsPaused: false, customModsRiskAck: false, modsRegionBlocked: false, ltkInstalled: false, ltkVersion: null, ltkOutdated: false, ltkLatestVersion: null, ltkNeedsSetup: false, ltkNotice: null, remote: emptyRemote,
};

/** How long a user-triggered rune apply waits for its background shop import result. */
const IMPORT_TOAST_WINDOW_MS = 15_000;
const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

export function useAppController(fullApp?: FullAppBridge) {
  const toast = useToast();
  const [data, setData] = useState<AppState>(empty);
  const [clientHealth, setClientHealth] = useState("ok");
  const [runningClients, setRunningClients] = useState<RunningClients | null>(null);
  const [view, setView] = useState<View>("accounts");
  const [inChampSelect, setInChampSelect] = useState(false);
  const [modeSpin, setModeSpin] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  // Switch failure that left a dead saved session, and the account currently
  // going through the repair flow.
  const [repairableId, setRepairableId] = useState<string | null>(null);
  const [launchFailed, setLaunchFailed] = useState(false);
  // League came up after a failed launch: the "didn't start" banner is stale.
  useEffect(() => { if (clientHealth === "ok" && launchFailed) { setLaunchFailed(false); setError(null); } }, [clientHealth]);
  const [switchAsk, setSwitchAsk] = useState<{ id: string; force: boolean; target?: LaunchTarget } | null>(null);
  const [repairingId, setRepairingId] = useState<string | null>(null);
  const [accountMenu, setAccountMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [useDeceive, setUseDeceive] = useState(false);
  const [deceivePrompt, setDeceivePrompt] = useState<DeceivePrompt | null>(null);
  const [koreanFont, setKoreanFont] = useState(false);
  const [customMods, setCustomMods] = useState(false);
  const [ltkInstalling, setLtkInstalling] = useState(false);
  const [ltkInstallError, setLtkInstallError] = useState<string | null>(null);
  const [riotExe, setRiotExe] = useState("");
  const [addStage, setAddStage] = useState<"signIn" | "identify">("signIn");
  const [detect, setDetect] = useState<DetectState>({ phase: "idle" });
  const [detectRound, setDetectRound] = useState(0);
  const [detectedPrompt, setDetectedPrompt] = useState<DetectedIdentity | null>(null);
  const detectionEpoch = useRef(0);
  const previousActiveId = useRef<string | null | undefined>(undefined);
  const [remoteTransport, setRemoteTransport] = useState<"lan" | "tailscale">("lan");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  // The reconnect banner queues one request for the Remote tab to open its QR panel.
  const [remoteQrRequest, setRemoteQrRequest] = useState(false);
  const consumeRemoteQrRequest = () => setRemoteQrRequest(false);
  const [startOnStartup, setStartOnStartup] = useState(false);
  const [pathMode, setPathMode] = useState<"auto" | "manual" | null>(null);
  const [runes, setRunes] = useState<RunesView | null>(null);
  const [runesLoading, setRunesLoading] = useState(false);
  const [runesBusy, setRunesBusy] = useState(false);
  const [runesError, setRunesError] = useState<string | null>(null);
  const [shopNotice, setShopNotice] = useState<ShopNotice | null>(null);
  const runePosition = useRef<string | undefined>(undefined);
  const runeChampion = useRef(0);
  const runeRequest = useRef(0);
  // Timestamps of shop imports this window asked for, so only those get a toast.
  const pendingImportToasts = useRef<number[]>([]);
  // Bumped when a game ends, so the Champion tab drops its search instead of
  // keeping it for the next champion select.
  const [runeSession, setRuneSession] = useState(0);
  const lastPhase = useRef("");
  const native = isTauri();
  const onChampSelectChange = useRef(fullApp?.onChampSelectChange);
  onChampSelectChange.current = fullApp?.onChampSelectChange;
  const autoOpenDraft = useRef(true);
  autoOpenDraft.current = fullApp?.autoOpenDraft !== false;
  const settingsVersion = useSettingsVersion();
  // Settings changed elsewhere (first-run setup): reload what this window shows.
  useEffect(() => {
    if (native && settingsVersion > 0) invoke<AppState>("get_state").then(sync).catch(() => {});
  }, [settingsVersion]);

  useEffect(() => {
    if (!native) return;
    let champSelectReceived = false;
    invoke<AppState>("get_state").then(sync).catch(showError);
    const unlisteners = Promise.all([
      listen<string>("client_health", ({ payload }) => setClientHealth(payload)),
      listen<RunningClients>("running_clients", ({ payload }) => setRunningClients(payload)),
      listen<string>("navigate", ({ payload }) => {
        if (["accounts", "add", "edit", "remove", "settings"].includes(payload)) {
          // Opening Swapper during champion select lands on the champ select page.
          setView(payload === "accounts" && lastPhase.current === "ChampSelect" && autoOpenDraft.current ? "runes" : payload as View);
          setAccountMenu(null);
          setError(null);
          if (payload === "add") {
            setName("");
            setAddStage("signIn");
            setDetect({ phase: "idle" });
          }
        }
        invoke<AppState>("get_state").then(sync).catch(showError);
        invoke<ChampSelectStatus>("champ_select_status").then(status => { champSelectReceived = true; handleChampSelect(status); }).catch(() => {});
      }),
      listen<ChampSelectStatus>("champ_select", ({ payload }) => {
        champSelectReceived = true;
        handleChampSelect(payload);
      }),
      listen("runes_changed", () => {
        void loadRunes();
      }),
      // Background shop imports have no confirmed result on the apply
      // command, so this event reports the shop status separately.
      listen<ItemsImported>("items_imported", ({ payload }) => {
        const notice = shopNoticeFrom(payload);
        setShopNotice(notice);
        const cutoff = Date.now() - IMPORT_TOAST_WINDOW_MS;
        pendingImportToasts.current = pendingImportToasts.current.filter((at) => at >= cutoff);
        if (pendingImportToasts.current.length > 0) {
          pendingImportToasts.current.shift();
          toast({ tone: notice.ok ? "success" : "error", title: notice.message });
        }
      }),
      listen<{ id: string; name: string }>("switch_started", ({ payload }) => {
        setSwitchingAccountId(payload.id);
        setRepairableId(null);
        setLaunchFailed(false);
        setError(null);
      }),
      listen<{ id: string; view: AppState; relaunch?: boolean }>("switch_done", ({ payload }) => {
        setSwitchingAccountId(null);
        previousActiveId.current = undefined;
        sync(payload.view);
        // Launch on the account already signed in: nothing was switched.
        if (payload.relaunch) return;
        const name = payload.view?.accounts?.find((account) => account.id === payload.id)?.name;
        toast({ tone: "success", title: name ? `Switched to ${name}` : "Account switched" });
      }),
      listen<{ id: string; error: string; repairable: boolean }>("switch_failed", ({ payload }) => {
        setSwitchingAccountId(null);
        // Only a row click records the previous account; tray and shortcut switches never set the active one early.
        restorePreviousAccount();
        if (payload.repairable) {
          setRepairableId(payload.id);
          setError(payload.error);
        } else {
          setRepairableId(null);
          setError(null);
          showError(payload.error);
        }
        invoke<AppState>("get_state").then(sync).catch(() => {});
      }),
      listen<{ id: string; error: string }>("launch_failed", ({ payload }) => {
        setLaunchFailed(true);
        setError(payload.error);
      }),
      listen<{ id: string; name: string; mismatch: boolean }>("session_expired", ({ payload }) => {
        // A background watch decided the switched-in session was dead on
        // arrival; offer the same Repair Account action as a failed switch.
        setRepairableId(payload.id);
        setError(payload.mismatch
          ? `Wrong account signed in, not ${payload.name}. Repair the account to fix it.`
          : `${payload.name}'s sign-in expired. Repair the account to sign in again.`);
      }),
      listen("lan_reconnect_changed", () => {
        invoke<AppState>("get_state").then(sync).catch(() => {});
      }),
      // Saved account details changed in the background (e.g. a profile icon).
      listen("accounts_changed", () => {
        invoke<AppState>("get_state").then(sync).catch(() => {});
      }),
    ]);
    let live = true;
    void unlisteners.then(() => invoke<string>("client_health")).then(health => {
      if (live) setClientHealth(health);
    }).catch(() => {});
    void unlisteners.then(() => invoke<RunningClients>("running_clients")).then(state => {
      if (live) setRunningClients(state);
    }).catch(() => {});
    // Query current champion select state on mount (mirroring live_game_active) so opening mid-draft shows Draft immediately.
    void unlisteners.then(() => invoke<ChampSelectStatus>("champ_select_status")).then(status => {
      if (live && !champSelectReceived) handleChampSelect(status);
    }).catch(() => {});
    // Listeners exist now; a newly created window is shown (and sent its
    // destination) only after this.
    void unlisteners.then(() => invoke("window_ready")).catch(() => {});
    return () => {
      live = false;
      unlisteners.then((fns) => fns.forEach((unlisten) => unlisten()));
    };
  }, [native]);

  useEffect(() => { fullApp?.onViewChange(view); }, [view]);
  useEffect(() => {
    if (!fullApp?.request) return;
    navigate(fullApp.request.view);
    if (fullApp.request.view === "runes") void loadRunes();
    // The Dashboard's Switch buttons reuse the Accounts page's switch flow.
    const { switchId, target, force } = fullApp.request;
    // One-shot dock picks have already passed the shared restart dialog.
    if (switchId) void switchToAccount(switchId, target !== undefined || force !== undefined, target, force);
  }, [fullApp?.request]);

  function sync(next: AppState) {
    setData(next);
    if (!next.isSwitching) {
      setSwitchingAccountId(null);
    }
    setUseDeceive(next.useDeceive);
    setRiotExe(next.riotExe ?? "");
    setKoreanFont(next.koreanFont);
    setCustomMods(next.customMods);
  }

  useEffect(() => {
    if (!native || view !== "settings") return;
    let live = true;
    invoke<RemoteStatus>("probe_remote")
      .then((remote) => {
        if (live) setData((prev) => ({ ...prev, remote }));
      })
      .catch(showError);
    return () => { live = false; };
  }, [native, view]);

  // The startup toggle reads the real OS autostart entry, not a saved flag.
  useEffect(() => {
    if (!native || view !== "settings") return;
    let live = true;
    isAutostartEnabled()
      .then((enabled) => { if (live) setStartOnStartup(enabled); })
      .catch(showError);
    return () => { live = false; };
  }, [native, view, settingsVersion]);

  // Passive detection while the Add Account view waits for a Riot login.
  // Only runs while this stage is open; stops as soon as an account appears.
  useEffect(() => {
    if (view !== "add" || addStage !== "identify") return;
    if (!native) {
      setDetect({ phase: "failed" });
      return;
    }
    setDetect({ phase: "waiting", reason: "signingIn" });
    let cancelled = false;
    const exhausted = detectRetry();
    (async () => {
      while (!cancelled) {
        let outcome: DetectOutcome;
        try {
          outcome = await invoke<DetectOutcome>("detect_account_identity");
        } catch (reason) {
          if (!cancelled) setDetect({ phase: "failed", problem: errorMessage(reason) });
          return;
        }
        if (cancelled) return;
        if (outcome.state === "identified") {
          setDetect({
            phase: "found",
            identity: outcome.identity,
            savedAccountId: outcome.savedAccountId,
          });
          invoke<AppState>("get_state").then((next) => { if (!cancelled) sync(next); }).catch(() => {});
          return;
        }
        if (exhausted(outcome.state)) {
          setDetect({ phase: "failed" });
          return;
        }
        setDetect({
          phase: "waiting",
          reason: outcome.state === "notRunning" ? "noClient" : "signingIn",
        });
        await wait(2000);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, addStage, native, detectRound]);

  // Short detection burst when the accounts view opens (app start or return),
  // so an already signed-in unsaved account can be saved without typing.
  // Bounded on purpose: no polling while the flyout is idle.
  useEffect(() => {
    if (!native || view !== "accounts") {
      setDetectedPrompt(null);
      return;
    }
    let cancelled = false;
    const epoch = detectionEpoch.current;
    setDetectedPrompt(null);
    (async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (attempt > 0) await wait(2000);
        if (cancelled || epoch !== detectionEpoch.current) return;
        let outcome: DetectOutcome;
        try {
          outcome = await invoke<DetectOutcome>("detect_account_identity");
        } catch {
          return;
        }
        if (cancelled || epoch !== detectionEpoch.current) return;
        if (outcome.state === "identified") {
          // The backend may have just refreshed the active account's metadata.
          invoke<AppState>("get_state").then((next) => { if (!cancelled && epoch === detectionEpoch.current) sync(next); }).catch(() => {});
          if (!outcome.savedAccountId) setDetectedPrompt(outcome.identity);
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [native, view]);

  function showError(reason: unknown) {
    toast({ tone: "error", title: String(reason) });
  }

  // Optimistic: the new order shows at once and rolls back if saving fails.
  async function reorderAccounts(ids: string[]) {
    if (!native) { showError("Open the Swapper app on your PC to do this."); return; }
    const before = data.accounts;
    const byId = new Map(before.map(account => [account.id, account]));
    setData(current => ({ ...current, accounts: ids.flatMap(id => byId.get(id) ?? []) }));
    setError(null);
    try { sync(await invoke<AppState>("reorder_accounts", { ids })); }
    catch (reason) { setData(current => ({ ...current, accounts: before })); showError(reason); }
  }

  async function loadRunes(position?: string) {
    if (position) runePosition.current = position;
    const selectedPosition = position ?? runePosition.current;
    const request = ++runeRequest.current;
    setRunesLoading(true);
    try {
      const next = await invoke<RunesView>("get_runes", selectedPosition ? { position: selectedPosition } : {});
      if (request === runeRequest.current) {
        if (next.championId !== runeChampion.current) setShopNotice(null);
        setRunes(next);
        runeChampion.current = next.championId;
        setRunesError(null);
      }
    } catch (reason) {
      if (request === runeRequest.current) setRunesError(String(reason));
    } finally {
      if (request === runeRequest.current) setRunesLoading(false);
    }
  }

  async function importItemBuild(
    championId: number,
    championName: string,
    build: KeystoneBuildView,
  ) {
    setRunesBusy(true);
    setRunesError(null);
    setShopNotice(null);
    try {
      await invoke("import_full_item_build", { championId, championName, build });
      toast({ tone: "success", title: "Item set added to the League shop." });
    } catch (reason) {
      const message = String(reason);
      setRunesError(message);
      toast({ tone: "error", title: message });
      throw reason;
    } finally {
      setRunesBusy(false);
    }
  }

  async function applyRunes(
    selection: Selection,
    presetIndex: number | null,
    spells: number[] | null,
    enemyChampionId?: number | null,
    highestWin = false,
  ) {
    setRunesBusy(true);
    setRunesError(null);
    setShopNotice(null);
    let pendingImportAt: number | null = null;
    try {
      // Presets, matchup builds and highest-win builds start a background item import.
      if ((presetIndex !== null || (enemyChampionId ?? null) !== null || highestWin) && data.importItemsWithRunes) {
        pendingImportAt = Date.now();
        pendingImportToasts.current.push(pendingImportAt);
      }
      await invoke("apply_rune_page", {
        selection,
        presetIndex,
        spells,
        position: runes?.position ?? null,
        enemyChampionId: enemyChampionId ?? null,
        highestWin,
      });
      await loadRunes();
      toast({ tone: "success", title: "Rune page applied." });
    } catch (reason) {
      if (pendingImportAt !== null) {
        const index = pendingImportToasts.current.indexOf(pendingImportAt);
        if (index >= 0) pendingImportToasts.current.splice(index, 1);
      }
      const message = String(reason);
      setRunesError(message);
      toast({ tone: "error", title: message });
    } finally {
      setRunesBusy(false);
    }
  }

  async function pickSpell(slot: "d" | "f", spellId: number) {
    setRunesBusy(true);
    setRunesError(null);
    try {
      await invoke("apply_spell", { slot, spellId });
      await loadRunes();
      toast({ tone: "success", title: "Summoner spells updated." });
    } catch (reason) {
      const message = String(reason);
      setRunesError(message);
      toast({ tone: "error", title: message });
    } finally {
      setRunesBusy(false);
    }
  }

  // Only on this click does Windows ask for firewall permission, for Swapper.
  async function allowLanFirewall() {
    try {
      sync(await invoke<AppState>("allow_lan_firewall"));
      // The service restarts in the background; pick up the LAN address.
      window.setTimeout(() => { invoke<AppState>("get_state").then(sync).catch(() => {}); }, 1500);
    } catch (reason) {
      showError(reason);
    }
  }

  async function setImportItemsWithRunes(enabled: boolean) {
    setRunesBusy(true);
    setRunesError(null);
    try {
      const next = await invoke<AppState>("set_import_items_with_runes", { enabled });
      sync(next);
      await loadRunes();
    } catch (reason) {
      showError(reason);
    } finally {
      setRunesBusy(false);
    }
  }

  async function setApplySpellsWithRunes(enabled: boolean) {
    setRunesBusy(true);
    setRunesError(null);
    try {
      const next = await invoke<AppState>("set_apply_spells_with_runes", { enabled });
      sync(next);
      await loadRunes();
    } catch (reason) {
      showError(reason);
    } finally {
      setRunesBusy(false);
    }
  }

  function loadProBuilds(
    championId: number,
    position: string,
    page: number,
    otp: boolean,
  ): Promise<ProBuildsView> {
    return invoke<ProBuildsView>("get_pro_builds", { championId, position, page, isOtp: otp });
  }

  function loadKeystoneBuild(
    championId: number,
    position: string,
    tier: string,
    keystone: number,
    mostPlayed?: Selection,
  ): Promise<PresetBuildView | null> {
    return invoke<PresetBuildView | null>("get_keystone_build", {
      championId,
      position,
      tier,
      keystone,
      mostPlayed: mostPlayed ?? null,
    });
  }

  function loadMatchup(
    championId: number,
    enemyChampionId: number,
    position: string,
    tier: string,
  ): Promise<MatchupView | null> {
    return invoke<MatchupView | null>("get_matchup", { championId, enemyChampionId, position, tier });
  }

  const championApi: ChampionApi = {
    list: () => invoke("get_champion_list"),
    counters: (championId, position, tier) =>
      invoke("get_champion_counters", { championId, position, tier }),
    overview: (championId, position, tier) =>
      invoke("get_champion_overview", { championId, position, tier }),
    tierList: (position, tier) => invoke("get_tier_list", { position, tier }),
    duoList: (tier) => invoke("get_duo_list", { tier }),
  };

  async function setAutoApply(enabled: boolean) {
    setRunesBusy(true);
    setRunesError(null);
    try {
      const next = await invoke<AppState>("set_auto_apply_top_preset", { enabled });
      sync(next);
      await loadRunes();
    } catch (reason) {
      showError(reason);
    } finally {
      setRunesBusy(false);
    }
  }

  async function setRuneTier(tier: string) {
    setRunesBusy(true);
    setRunesError(null);
    try {
      const next = await invoke<AppState>("set_rune_tier", { tier });
      sync(next);
      await loadRunes();
    } catch (reason) {
      setRunesError(String(reason));
    } finally {
      setRunesBusy(false);
    }
  }

  const setNotifications = (enabled: boolean) =>
    action("notifications", () => invoke<AppState>("set_notifications_enabled", { enabled }));
  const setReadyCheckNotifications = (enabled: boolean) =>
    action("ready-check-notifications", () => invoke<AppState>("set_ready_check_notifications", { enabled }));
  const setRanked5sLookup = (enabled: boolean) =>
    action("ranked5s-lookup", () => invoke<AppState>("set_ranked5s_lookup", { enabled }));
  const setLaunchTarget = (id: string | null, target: LaunchTarget | null) =>
    action("launch-target", () => invoke<AppState>("set_launch_target", { id, target }));
  const setKoreanFontSetting = (enabled: boolean) =>
    action("korean-font", () => invoke<AppState>("set_korean_font", { enabled }));
  const setCustomModsSetting = (enabled: boolean, riskAck: boolean) =>
    action("custom-mods", () => invoke<AppState>("set_custom_mods", { enabled, riskAck }));

  async function installLtkManager() {
    if (!native) {
      showError("Open the Swapper app on your PC to install LTK.");
      return;
    }
    setLtkInstalling(true);
    setLtkInstallError(null);
    try {
      await invoke("install_ltk_manager");
      sync(await invoke<AppState>("get_state"));
    } catch (reason) {
      setLtkInstallError(String(reason));
      // The install can succeed and still report a next step (e.g. "open LTK Manager once"), so re-read the state either way.
      const state = await invoke<AppState>("get_state").catch(() => null);
      if (state) sync(state);
    } finally {
      setLtkInstalling(false);
    }
  }

  function handleChampSelect(payload: ChampSelectStatus) {
    // Leaving a live game bumps the rune session, so the Champion tab's search
    // is cleared before the next champion select opens.
    const inGame = isGamePhase(payload.phase);
    if (isGamePhase(lastPhase.current) && !inGame) setRuneSession((id) => id + 1);
    setInChampSelect(payload.phase === "ChampSelect");
    if ((payload.phase === "ChampSelect") !== (lastPhase.current === "ChampSelect")) {
      onChampSelectChange.current?.(payload.phase === "ChampSelect", payload.phase);
    }
    if (payload.phase === "ChampSelect") {
      if (runeChampion.current !== payload.championId) runePosition.current = undefined;
      if (lastPhase.current !== "ChampSelect" && autoOpenDraft.current) setView("runes");
      void loadRunes();
    } else {
      runeRequest.current++;
      setRunesLoading(false);
      setRunes(current => current ? { ...current, phase: payload.phase } : current);
      if (!fullApp) setView((current) => (current === "runes" ? "accounts" : current));
    }
    lastPhase.current = payload.phase;
  }

  async function setRemote(enabled: boolean) {
    if (!native) {
      showError("Open the Swapper app on your PC to use phone access.");
      return;
    }
    const previous = data.remote;
    setData((prev) => ({
      ...prev,
      remote: { ...prev.remote, enabled, state: enabled ? "starting" : "disabled" },
    }));
    try {
      const remote = await invoke<RemoteStatus>("set_remote_enabled", { enabled });
      setData((prev) => ({ ...prev, remote }));
    } catch (reason) {
      setData((prev) => ({ ...prev, remote: previous }));
      showError(reason);
    }
  }

  // Jumps to Settings → Remote and asks the QR panel to open, for re-pairing a
  // phone after the PC's LAN address changed.
  const showRemoteQr = () => {
    setRemoteTransport("lan");
    setSettingsTab("remote");
    setRemoteQrRequest(true);
    navigate("settings");
  };

  const dismissReconnect = () => {
    if (!native) return;
    invoke("dismiss_lan_reconnect")
      .then(() => invoke<AppState>("get_state").then(sync))
      .catch(showError);
  };

  async function setStartOnStartupSetting(enabled: boolean) {
    await action("autostart", async () => {
      if (enabled) await enableAutostart();
      else await disableAutostart();
      setStartOnStartup(await isAutostartEnabled());
    });
  }

  async function action(key: string, fn: () => Promise<AppState | void>, after?: () => void) {
    if (!native) {
      showError("Open the Swapper app on your PC to do this.");
      return;
    }
    setBusy(key);
    setError(null);
    try {
      const result = await fn();
      if (result) sync(result);
      after?.();
    } catch (reason) {
      showError(reason);
    } finally {
      setBusy(null);
    }
  }

  const navigate = (next: View) => {
    setView(next);
    setAccountMenu(null);
    setError(null);
    setEditing(null);
    setPendingRemove(null);
    if (next === "add") {
      setName("");
      setAddStage("signIn");
      setDetect({ phase: "idle" });
    }
  };
  useEffect(() => {
    if (!accountMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target as Element).closest(".account-context-menu")) setAccountMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountMenu(null);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [accountMenu]);
  const isSwitching = Boolean(switchingAccountId || data.isSwitching);
  const isBusy = busy !== null || isSwitching;

  const openAccountMenu = (id: string, x: number, y: number) => {
    if (isBusy) return;
    setAccountMenu({
      id,
      x: Math.max(8, Math.min(x, window.innerWidth - 192)),
      y: Math.max(8, Math.min(y, window.innerHeight - 164)),
    });
  };
  const menuAccount = data.accounts.find((account) => account.id === accountMenu?.id);
  function restorePreviousAccount() {
    const previous = previousActiveId.current;
    previousActiveId.current = undefined;
    if (previous !== undefined) setData(prev => ({ ...prev, activeId: previous }));
  }

  const switchToAccount = async (id: string, confirmed = false, target?: LaunchTarget, force = false) => {
    if (!native) {
      showError("Open the Swapper app on your PC to do this.");
      return;
    }
    if (isSwitching) { showError("Something else is running. Wait for it to finish."); return; }
    // Switching closes the client, so ask before a game or champion select.
    // The full app's restart flow already checked the plan.
    if (!confirmed && !(fullApp && id === data.activeId)) {
      // An unreadable plan asks instead of switching on a guess.
      const plan = await invoke<string>("restart_plan").catch(() => "ask");
      if (plan === "defer" || plan === "ask") {
        setError(null);
        setSwitchAsk({ id, force: plan === "defer", target });
        return;
      }
    }
    setSwitchAsk(null);
    setError(null);
    setAccountMenu(null);
    detectionEpoch.current += 1;
    setDetectedPrompt(null);
    previousActiveId.current = data.activeId;
    setSwitchingAccountId(id);
    setData((prev) => ({ ...prev, activeId: id }));
    try {
      await invoke("switch_account", { id, ...(target ? { target } : {}), ...(force ? { force: true } : {}) });
    } catch (reason) {
      setSwitchingAccountId(null);
      restorePreviousAccount();
      showError(reason);
    }
  };
  const active = data.accounts.find((account) => account.id === data.activeId);
  // Opens Riot Client for the affected account, then hands over to the
  // repair flow, which waits for that account's sign-in.
  const startRepair = (id: string) => {
    if (!data.accounts.some((account) => account.id === id)) {
      setRepairableId(null);
      return;
    }
    if (!native) {
      showError("Open the Swapper app on your PC to do this.");
      return;
    }
    setBusy("repair-begin");
    void invoke<void>("begin_repair", { id }).then(() => {
      setRepairableId(null);
      setRepairingId(id);
      navigate("repair");
    }).catch((reason) => {
      // Keep the Repair account banner up until the repair actually starts.
      showError(reason);
    }).finally(() => {
      setBusy(null);
    });
  };
  const savedWithRiotId = (identity: DetectedIdentity) => data.accounts.find((account) =>
    account.riotId?.toLowerCase() === riotIdOf(identity).toLowerCase());
  // The display ID is enough to suppress a redundant save prompt, but a
  // different PUUID must never be treated as proof that this is the same login.
  const matchingDetectedAccount = detectedPrompt ? savedWithRiotId(detectedPrompt) : null;
  const visibleDetectedPrompt = detectedPrompt && !matchingDetectedAccount ? detectedPrompt : null;
  const displayedActiveId = detectedPrompt ? null : data.activeId;
  const pageTitle = view === "add" ? "Add account" : view === "settings" ? "Settings" : view === "edit" ? "Edit accounts" : view === "repair" ? "Repair account" : "Remove account";
  const switchingAccount = switchingAccountId ? data.accounts.find((account) => account.id === switchingAccountId) : null;
  const footerUnsaved = Boolean(detectedPrompt && !matchingDetectedAccount);
  // The saved account Swapper switched to, else whoever League Client reports
  // (a login made outside Swapper is still a login).
  const clientName = fullApp?.signedIn ? data.accounts.find((account) => account.riotId?.toLowerCase() === fullApp.signedIn!.toLowerCase())?.name ?? fullApp.signedIn.split("#")[0] : null;
  const footerAccountName = switchingAccount?.name ?? active?.name ?? clientName ?? null;
  const footerState: "switching" | "active" | "unsaved" | "idle" = switchingAccount
    ? "switching"
    : footerUnsaved
      ? "unsaved"
      : footerAccountName
        ? "active"
        : "idle";
  const footerText = footerState === "switching"
    ? `Switching to ${switchingAccount!.name}…`
    : footerState === "unsaved"
      ? "Unsaved account"
      : footerAccountName ?? "Not signed in";
  const footerLoggedIn = footerState === "active" || footerState === "switching";
  const conflictingSavedAccount = detect.phase === "found" && detect.savedAccountId === null
    ? savedWithRiotId(detect.identity) : null;
  const saveDetected = (identity: DetectedIdentity, key: string, after?: () => void) =>
    action(key, () => invoke<AppState>("complete_add", { puuid: identity.puuid }), after);

  const manualPath = pathMode === null ? Boolean(data.riotExe) : pathMode === "manual";
  const configuredPath = () => (manualPath ? riotExe.trim() || null : null);

  // Settings apply immediately. The backend validates and persists, then a state
  // refresh pulls local edits back in line — or rolls them back when it rejects.
  const applySettings = async (patch: { useDeceive: boolean; riotExe: string | null }) => {
    await action("settings", async () => {
      await invoke("save_settings", patch);
    });
    if (native) void invoke<AppState>("get_state").then(sync).catch(showError);
  };

  // Deceive only takes effect on the next client launch, so a running client is restarted
  // through the normal switch onto the signed-in account (the backend decides when that is safe).
  const changeDeceive = async (checked: boolean) => {
    setDeceivePrompt(null);
    let saved = false;
    await action("settings", async () => {
      await invoke("save_settings", { useDeceive: checked, riotExe: configuredPath() });
      saved = true;
    });
    if (!native) return;
    void invoke<AppState>("get_state").then(sync).catch(showError);
    if (!saved) return;
    const plan = await invoke<string>("restart_plan").catch(() => "save");
    // Without a saved session Swapper can't sign the client back in, so the user restarts it.
    if (!data.activeId) { if (plan !== "save") setDeceivePrompt("unsaved"); return; }
    if (plan === "restart") void switchToAccount(data.activeId);
    else if (plan === "ask" || plan === "defer") setDeceivePrompt(plan);
  };
  const restartClientNow = () => {
    setDeceivePrompt(null);
    if (data.activeId) void switchToAccount(data.activeId, true); // The Deceive notice already asked.
  };

  const changeRiotPathMode = (mode: "auto" | "manual") => {
    if (mode === "manual") {
      setPathMode("manual");
      return;
    }
    setPathMode("auto");
    setRiotExe("");
    void applySettings({ useDeceive, riotExe: null });
  };

  const commitRiotPath = (value: string | null) => {
    if (value === null) {
      setPathMode("auto");
      void applySettings({ useDeceive, riotExe: null });
      return;
    }
    void applySettings({ useDeceive, riotExe: value });
  };

  // The backend registers the combination before persisting it, so a rejection
  // (invalid or already owned by another app) leaves the previous one working.
  // HotkeySetting shows the rejection inline instead of the shared error banner.
  const applyHotkey = async (value: string | null) => {
    if (!native) {
      showError("Open the Swapper app on your PC to set a shortcut.");
      return;
    }
    sync(await invoke<AppState>("set_hotkey", { shortcut: value }));
  };

  const browseRiotPath = async () => {
    if (!native) return;
    try {
      const picked = await browseForFile({
        multiple: false,
        filters: [{ name: "Riot Client", extensions: ["exe"] }],
      });
      if (typeof picked === "string" && picked.trim()) {
        setPathMode("manual");
        setRiotExe(picked);
        await applySettings({ useDeceive, riotExe: picked });
      }
    } catch (reason) {
      showError(reason);
    }
  };

  const toolsOpen = view === "champions" || view === "runes";
  const brandMode = toolsOpen ? "champions" : "accounts";
  const otherMode: View = toolsOpen ? "accounts" : inChampSelect ? "runes" : "champions";
  const switchLabel = toolsOpen ? "Switch to accounts" : "Switch to champion lookup";
  // Runes, champions and settings wear the Fullsized App's identity (flyout.css); the accounts screens keep the original look.
  const themed = !fullApp && (toolsOpen || view === "settings");
  // The top bar wears the new identity on every flyout screen, accounts included, so it does not change look between screens.
  const modeName = (mode: string) => fullApp ? mode.toUpperCase() : mode[0].toUpperCase() + mode.slice(1);

  return {
    data, clientHealth, runningClients, view, inChampSelect, modeSpin, setModeSpin, busy, switchingAccountId, error, setError, name,
    setName, editing, setEditing, pendingRemove, setPendingRemove, repairableId, setRepairableId, launchFailed, setLaunchFailed, switchAsk, setSwitchAsk,
    repairingId, setRepairingId, accountMenu, setAccountMenu, useDeceive, koreanFont, customMods, ltkInstalling,
    ltkInstallError, riotExe, setRiotExe, addStage, setAddStage, detect, setDetectRound, setDetectedPrompt,
    remoteTransport, setRemoteTransport, settingsTab, setSettingsTab, remoteQrRequest, consumeRemoteQrRequest, startOnStartup,
    runes, runesLoading, runesBusy, runesError, shopNotice, runeSession, native, sync, showError, reorderAccounts,
    loadRunes, importItemBuild, applyRunes, pickSpell, allowLanFirewall, setImportItemsWithRunes,
    setApplySpellsWithRunes, loadProBuilds, loadKeystoneBuild, loadMatchup, championApi, setAutoApply,
    setRuneTier, setNotifications, setReadyCheckNotifications, setRanked5sLookup, setLaunchTarget, setKoreanFontSetting, setCustomModsSetting, installLtkManager,
    setRemote, showRemoteQr, dismissReconnect, setStartOnStartupSetting, action, navigate, isBusy,
    openAccountMenu, menuAccount, switchToAccount, startRepair, visibleDetectedPrompt, displayedActiveId,
    pageTitle, footerText, footerState, footerAccountName, footerLoggedIn, conflictingSavedAccount, saveDetected, manualPath,
    configuredPath, applySettings, changeDeceive, deceivePrompt, setDeceivePrompt, restartClientNow, changeRiotPathMode, commitRiotPath, applyHotkey, browseRiotPath,
    toolsOpen, brandMode, otherMode, switchLabel, themed, modeName,
  };
}

export type AppController = ReturnType<typeof useAppController>;
