import { useQuery } from "@tanstack/react-query";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { assetName, type Assets } from "./model";
import { loadPinnedComp } from "./tftGuideData";
import { SMEECH_ICON } from "./toolsData";
import type { SmeechRow } from "./toolsSearch";
import {
  activeSmeechTraits,
  countSmeechTraits,
  isSmeechSetSupported,
  SMEECH_BOARD_SIZE,
  SMEECH_ID,
  SMEECH_REQUIRED_TRAITS,
  smeechEmblemItems,
  smeechPlayableIds,
  type SmeechSolvedBoard,
} from "./smeechSolver";
import type { SmeechAltQuery, SmeechWorkerRequest, SmeechWorkerResponse } from "./smeech.worker";
import { SmeechPicker } from "./SmeechPicker";
import { SmeechStage, type SmeechStageModel, type SmeechTraitCell } from "./SmeechStage";
import { SmeechResults, type AltBoardsMap, type HideState } from "./SmeechResults";
import "./smeech-builder.css";

const TONE_VAR: Record<number, string> = {
  1: "var(--sm-bronze)",
  3: "var(--sm-silver)",
  5: "var(--sm-gold)",
  6: "var(--sm-prism)",
};

type BuilderTab = "units" | "guides";
type PersistedState = {
  team: string[];
  swaps: boolean;
  hide: HideState;
  owned: Record<string, number>;
  only: boolean;
  cost: number;
  query: string;
};

// Persists player selection across tab switches and leaving/reopening the table during a session.
const sessionState: PersistedState = {
  team: [],
  swaps: false,
  hide: { unlock: false, 4: false, 5: false, 7: false },
  owned: {},
  only: false,
  cost: 0,
  query: "",
};

type SearchView = {
  key: string;
  boards: SmeechSolvedBoard[];
  done: boolean;
  slow: boolean;
  alts: AltBoardsMap;
  altsPending: boolean;
  error: boolean;
};

const EMPTY_SEARCH: SearchView = {
  key: "",
  boards: [],
  done: true,
  slow: false,
  alts: {},
  altsPending: false,
  error: false,
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function traitToneVar(assets: Assets, traitId: string, count: number): string {
  const steps = assets.trait_breakpoints[traitId] ?? [];
  const level = Math.max(0, steps.filter(step => step <= count).length - 1);
  const code = assets.trait_colors[traitId]?.[level] ?? 1;
  return TONE_VAR[code] ?? "var(--sm-bronze)";
}

export function SmeechUnlock({
  assets,
  assetsLoading,
  assetsError,
  onRetryAssets,
  smeechRows,
  rule,
  pin,
  pinFailed,
  jumpAnchor,
  jumpSeq,
  onNeedGuides,
  renderGuides,
}: {
  assets: Assets | null;
  assetsLoading: boolean;
  assetsError: boolean;
  onRetryAssets: () => void;
  smeechRows: SmeechRow[] | null;
  rule: string | null;
  pin: string | null;
  pinFailed: boolean;
  jumpAnchor: string;
  jumpSeq: number;
  onNeedGuides: () => void;
  renderGuides: () => ReactNode;
}) {
  const [tab, setTab] = useState<BuilderTab>(() =>
    jumpAnchor.startsWith("smeech-") ? "guides" : "units"
  );
  const [team, setTeam] = useState<string[]>(() => sessionState.team);
  const [swaps, setSwaps] = useState(() => sessionState.swaps);
  const [hide, setHide] = useState<HideState>(() => sessionState.hide);
  const [owned, setOwned] = useState<Record<string, number>>(() => sessionState.owned);
  const [only, setOnly] = useState(() => sessionState.only);
  const [cost, setCost] = useState(() => sessionState.cost);
  const [query, setQuery] = useState(() => sessionState.query);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [emblemsOpen, setEmblemsOpen] = useState(false);
  const [openBoard, setOpenBoard] = useState<number | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [guidesMounted, setGuidesMounted] = useState(() => tab === "guides");
  const [gridMetrics, setGridMetrics] = useState({ width: 320, narrow: false });
  const [result, setResult] = useState<SearchView>(EMPTY_SEARCH);
  const [retryToken, setRetryToken] = useState(0);

  const rootRef = useRef<HTMLElement>(null);
  const gridWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const addEmblemBtnRef = useRef<HTMLButtonElement>(null);
  const unitsTabRef = useRef<HTMLButtonElement>(null);
  const guidesTabRef = useRef<HTMLButtonElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerAssetsRef = useRef<Assets | null>(null);
  const workerBusyRef = useRef(false);
  const seqRef = useRef(0);
  const slowTimerRef = useRef<number>(0);
  const orderRef = useRef<string[]>([]);
  const wasHereRef = useRef<boolean | null>(null);
  const lastJumpRef = useRef(jumpSeq);
  const scrolledJumpRef = useRef(-1);

  const pinnedCompQuery = useQuery({
    queryKey: ["tft_pinned_comp", pin],
    queryFn: () => loadPinnedComp(),
    enabled: Boolean(pin),
    staleTime: 60_000,
    retry: false,
  });

  // Persist builder state across tab switches & remounts within the session.
  useEffect(() => {
    Object.assign(sessionState, { team, swaps, hide, owned, only, cost, query });
  }, [team, swaps, hide, owned, only, cost, query]);

  // Named guide-board jumps switch to "From comp guides"; plain "smeech-unlock" stays on "Your units".
  useEffect(() => {
    if (jumpSeq !== lastJumpRef.current) {
      lastJumpRef.current = jumpSeq;
      if (jumpAnchor.startsWith("smeech-")) {
        setTab("guides");
        setGuidesMounted(true);
        onNeedGuides();
      } else {
        setTab("units");
      }
    }
  }, [jumpAnchor, jumpSeq, onNeedGuides]);

  useEffect(() => {
    if (tab === "guides") {
      setGuidesMounted(true);
      onNeedGuides();
    }
  }, [tab, onNeedGuides]);

  // Scroll to the jumped guide board once the guides tab is visible and rows are ready.
  useLayoutEffect(() => {
    if (tab !== "guides" || !jumpAnchor.startsWith("smeech-") || !smeechRows || !assets) return;
    if (scrolledJumpRef.current === jumpSeq) return;
    const el = document.getElementById(jumpAnchor);
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "instant" });
      scrolledJumpRef.current = jumpSeq;
    }
  }, [tab, jumpAnchor, jumpSeq, smeechRows, assets]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 2000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Measure the honeycomb width and container mode so hexes fill available width without sideways scroll.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => {
      const containerW = el.clientWidth;
      const narrow = containerW <= 680;
      const wrapW = gridWrapRef.current?.clientWidth ?? 290;
      setGridMetrics(prev =>
        prev.width === wrapW && prev.narrow === narrow ? prev : { width: wrapW, narrow }
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (gridWrapRef.current) ro.observe(gridWrapRef.current);
    return () => ro.disconnect();
  }, [tab, assets]);

  // Global `/` shortcut focuses the honeycomb search when not typing elsewhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "/" || tab !== "units") return;
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab]);

  useEffect(() => () => {
    window.clearTimeout(slowTimerRef.current);
    workerRef.current?.terminate();
    workerRef.current = null;
    workerAssetsRef.current = null;
    workerBusyRef.current = false;
  }, []);

  const supported = isSmeechSetSupported(assets);
  const playableIds = useMemo(() => (assets ? smeechPlayableIds(assets) : []), [assets]);
  const playableSet = useMemo(() => new Set(playableIds), [playableIds]);
  const emblemByTrait = useMemo(() => (assets ? smeechEmblemItems(assets) : new Map<string, string>()), [assets]);

  const champs = useMemo(() => {
    if (!assets) return [];
    return playableIds
      .map(id => ({ id, cost: assets.champion_costs[id], name: assetName(id, assets.champions[id]) }))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  }, [assets, playableIds]);

  const visibleChamps = useMemo(() => {
    if (!assets) return [];
    const q = norm(query);
    return champs.filter(c => {
      if (cost && c.cost !== cost) return false;
      if (!q) return true;
      if (norm(c.name).includes(q)) return true;
      return Object.keys(assets.champion_traits[c.id] ?? {}).some(tid =>
        assets.trait_colors[tid]?.[0] !== 4 && norm(assetName(tid, assets.traits[tid])).includes(q)
      );
    });
  }, [assets, champs, cost, query]);

  const pinnedComp = pinnedCompQuery.data ?? null;
  const pinnedUnits = useMemo(() => {
    if (!pinnedComp) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const unit of pinnedComp.units) {
      const id = unit.api_name;
      if (id === SMEECH_ID || seen.has(id) || !playableSet.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= SMEECH_BOARD_SIZE) break;
    }
    return out;
  }, [pinnedComp, playableSet]);

  const pinnedTooltip = !pin
    ? pinFailed
      ? "Couldn’t load the pinned comp"
      : "Pin a comp in TFT Comps to fill its units here"
    : pinnedCompQuery.isError
      ? "Couldn’t load the pinned comp"
      : pinnedCompQuery.isPending
        ? "Loading pinned comp…"
        : pinnedUnits.length
          ? `Fill units from ${pinnedComp!.name}`
          : "Pinned comp has no playable Set 19 units";

  const hasHideFilter = hide.unlock || hide[4] || hide[5] || hide[7];
  const ownedList = useMemo(
    () => Object.entries(owned).flatMap(([tid, count]) => Array<string>(count).fill(tid)),
    [owned]
  );
  const cleanTeam = useMemo(() => team.filter(id => id !== SMEECH_ID && playableSet.has(id)), [team, playableSet]);

  const reqQuery = useMemo(() => ({
    units: cleanTeam,
    swaps,
    hideUnlock: hide.unlock,
    hideCost: { 4: hide[4], 5: hide[5], 7: hide[7] },
    owned,
    onlyOwned: only,
    top: 6,
  }), [cleanTeam, swaps, hide, owned, only]);
  const queryKey = useMemo(() => JSON.stringify(reqQuery), [reqQuery]);

  // Run the exact branch-and-bound solver in a Vite-bundled Web Worker.
  useEffect(() => {
    if (!assets || !supported) return;
    window.clearTimeout(slowTimerRef.current);
    const seq = ++seqRef.current;

    if (!cleanTeam.length) {
      if (workerBusyRef.current && workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
        workerAssetsRef.current = null;
        workerBusyRef.current = false;
      }
      setResult({ ...EMPTY_SEARCH, key: queryKey });
      return;
    }

    if (workerRef.current && (workerBusyRef.current || workerAssetsRef.current !== assets)) {
      workerRef.current.terminate();
      workerRef.current = null;
      workerAssetsRef.current = null;
      workerBusyRef.current = false;
    }

    let worker = workerRef.current;
    if (!worker) {
      try {
        worker = new Worker(new URL("./smeech.worker.ts", import.meta.url), { type: "module" });
        workerRef.current = worker;
        workerAssetsRef.current = assets;
        worker.postMessage({ type: "init", assets } satisfies SmeechWorkerRequest);
      } catch {
        setResult({ key: queryKey, boards: [], done: true, slow: false, alts: {}, altsPending: false, error: true });
        return;
      }
    }

    worker.onmessage = (event: MessageEvent<SmeechWorkerResponse>) => {
      const msg = event.data;
      if (msg.seq !== seqRef.current) return;
      if (msg.type === "progress") {
        setResult(prev =>
          prev.key === queryKey && prev.slow
            ? { ...prev, boards: msg.boards, done: false }
            : prev
        );
      } else if (msg.type === "result") {
        window.clearTimeout(slowTimerRef.current);
        if (!msg.altsPending) workerBusyRef.current = false;
        setResult({
          key: queryKey,
          boards: msg.boards,
          done: true,
          slow: false,
          alts: {},
          altsPending: msg.altsPending,
          error: false,
        });
        setOpenBoard(prev => (prev != null && prev >= msg.boards.length ? null : prev));
      } else if (msg.type === "alt") {
        if (msg.altsDone) workerBusyRef.current = false;
        setResult(prev =>
          prev.key === queryKey
            ? {
                ...prev,
                alts: { ...prev.alts, [msg.key]: msg.board },
                altsPending: !msg.altsDone,
              }
            : prev
        );
      }
    };
    worker.onerror = () => {
      if (seq !== seqRef.current) return;
      workerBusyRef.current = false;
      workerRef.current?.terminate();
      workerRef.current = null;
      workerAssetsRef.current = null;
      window.clearTimeout(slowTimerRef.current);
      setResult({ key: queryKey, boards: [], done: true, slow: false, alts: {}, altsPending: false, error: true });
    };

    const alts: SmeechAltQuery[] = [];
    if (!reqQuery.swaps) alts.push({ key: "swaps", query: { ...reqQuery, swaps: true } });
    if (reqQuery.onlyOwned) alts.push({ key: "emblems", query: { ...reqQuery, onlyOwned: false } });
    if (hasHideFilter) alts.push({ key: "filters", query: { ...reqQuery, hideUnlock: false, hideCost: {} } });

    // Clear old results immediately so stale boards never display under new inputs.
    setResult({ key: queryKey, boards: [], done: false, slow: false, alts: {}, altsPending: false, error: false });
    slowTimerRef.current = window.setTimeout(() => {
      if (seq === seqRef.current) {
        setResult(prev => (prev.key === queryKey && !prev.done ? { ...prev, slow: true } : prev));
      }
    }, 110);

    workerBusyRef.current = true;
    worker.postMessage({ type: "solve", seq, query: reqQuery, alts } satisfies SmeechWorkerRequest);

    return () => {
      window.clearTimeout(slowTimerRef.current);
    };
  }, [assets, supported, cleanTeam.length, queryKey, reqQuery, hasHideFilter, retryToken]);

  const activeResult = result.key === queryKey ? result : { ...EMPTY_SEARCH, key: queryKey, done: !cleanTeam.length };

  function toggleUnit(id: string) {
    setOpenBoard(null);
    setTeam(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= SMEECH_BOARD_SIZE) {
        setNotice("Nine units is a full board. Take one out first.");
        return prev;
      }
      return [...prev, id];
    });
  }

  function applyPinned() {
    if (!pinnedUnits.length) return;
    setOpenBoard(null);
    setTeam(pinnedUnits);
  }

  function resetFilters() {
    setOpenBoard(null);
    setHide({ unlock: false, 4: false, 5: false, 7: false });
    setOwned({});
    setOnly(false);
  }

  function addOwnedEmblem(traitId: string) {
    setOpenBoard(null);
    setEmblemsOpen(false);
    setOwned(prev => ({ ...prev, [traitId]: Math.min(2, (prev[traitId] ?? 0) + 1) }));
    addEmblemBtnRef.current?.focus();
  }

  function dropOwnedEmblem(traitId: string) {
    setOpenBoard(null);
    setOwned(prev => {
      const next = { ...prev };
      const count = (next[traitId] ?? 0) - 1;
      if (count <= 0) delete next[traitId];
      else next[traitId] = count;
      return next;
    });
  }

  function onRetryWorker() {
    workerRef.current?.terminate();
    workerRef.current = null;
    workerAssetsRef.current = null;
    workerBusyRef.current = false;
    setRetryToken(token => token + 1);
  }

  function onRootKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.key !== "Escape" || tab !== "units") return;
    if (emblemsOpen) {
      event.preventDefault();
      setEmblemsOpen(false);
      addEmblemBtnRef.current?.focus();
    } else if (openBoard != null) {
      event.preventDefault();
      setOpenBoard(null);
    } else if (filtersOpen) {
      event.preventDefault();
      setFiltersOpen(false);
      filterBtnRef.current?.focus();
    }
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next: BuilderTab =
        event.key === "Home" ? "units" : event.key === "End" ? "guides" : tab === "units" ? "guides" : "units";
      setTab(next);
      (next === "units" ? unitsTabRef : guidesTabRef).current?.focus();
    }
  }

  const stage: SmeechStageModel | null = useMemo(() => {
    if (!assets) return null;
    const mine = countSmeechTraits(assets, cleanTeam);
    const on = activeSmeechTraits(assets, mine);
    const nextOrder = orderRef.current.filter(tid => on.includes(tid)).concat(on.filter(tid => !orderRef.current.includes(tid)));
    orderRef.current = nextOrder;

    const board = activeResult.boards[openBoard ?? 0] ?? null;
    const full = board ? countSmeechTraits(assets, board.kept.concat(board.add), board.give) : null;
    const isDetail = openBoard != null && board != null;

    const hasHover = hoverId != null && cleanTeam.includes(hoverId);
    const after = hoverId
      ? countSmeechTraits(assets, hasHover ? cleanTeam.filter(id => id !== hoverId) : [...cleanTeam, hoverId])
      : null;
    const gain = hoverId && !hasHover && cleanTeam.length < SMEECH_BOARD_SIZE && after
      ? activeSmeechTraits(assets, after).filter(tid => !on.includes(tid))
      : [];
    const lose = hoverId && hasHover && after
      ? on.filter(tid => !activeSmeechTraits(assets, after).includes(tid))
      : [];

    const makeCell = (tid: string, kind: SmeechTraitCell["kind"]): SmeechTraitCell => {
      const step = assets.trait_breakpoints[tid]?.[0] ?? 1;
      const n = isDetail && full ? full[tid] ?? 0 : (kind === "pre" || kind === "lose") && after ? after[tid] ?? 0 : mine[tid] ?? 0;
      const faces = kind === "plan" && board ? [
        ...board.add.filter(id => (assets.champion_traits[id]?.[tid] ?? 0) > 0).slice(0, board.give.some(g => g.trait === tid) ? 1 : 2)
          .map(id => ({ key: id, src: assets.champions[id]?.icon_url ?? null, emblem: false })),
        ...board.give.filter(g => g.trait === tid).slice(0, 1)
          .map(g => ({ key: g.item, src: assets.items[g.item]?.icon_url ?? null, emblem: true })),
      ] : [];
      const statusText = {
        on: "active on your units",
        plan: "switched on by the board",
        pre: "would switch on",
        lose: "would switch off",
        near: "not active yet",
      }[kind];
      return {
        tid,
        kind,
        name: assetName(tid, assets.traits[tid]),
        icon: assets.traits[tid]?.icon_url ?? null,
        n,
        step,
        tone: traitToneVar(assets, tid, Math.max(n, step)),
        faces,
        label: `${assetName(tid, assets.traits[tid])}, ${n} of ${step}, ${statusText}`,
      };
    };

    // An open board shows its own traits: ones its swaps switch off drop out of the strip.
    const shown = isDetail && full ? nextOrder.filter(tid => activeSmeechTraits(assets, full).includes(tid)) : nextOrder;
    const cells = shown.map(tid => makeCell(tid, !isDetail && lose.includes(tid) ? "lose" : "on"));
    if (!isDetail) cells.push(...gain.map(tid => makeCell(tid, "pre")));
    if (board && full) {
      for (const tid of activeSmeechTraits(assets, full)) {
        if (!cells.some(c => c.tid === tid)) cells.push(makeCell(tid, "plan"));
      }
    } else if (activeResult.done && cleanTeam.length) {
      const near = Object.keys(mine)
        .filter(tid => !cells.some(c => c.tid === tid))
        .sort((a, b) => ((assets.trait_breakpoints[a]?.[0] ?? 1) - mine[a]) - ((assets.trait_breakpoints[b]?.[0] ?? 1) - mine[b]) || mine[b] - mine[a]);
      cells.push(...near.map(tid => makeCell(tid, "near")));
    }

    return { cells: cells.slice(0, 9), on, gain, lose, after, board, full, isDetail };
  }, [assets, cleanTeam, activeResult.boards, activeResult.done, openBoard, hoverId]);

  const here = (stage?.on.length ?? 0) >= SMEECH_REQUIRED_TRAITS;
  const arrive = here && wasHereRef.current === false;
  useEffect(() => { wasHereRef.current = here; }, [here]);

  const headerRule = rule || assets?.champion_cards?.[SMEECH_ID]?.unlock || "Level 9, nine non-unique traits";

  return (
    <section
      ref={rootRef}
      className="smeech-unlock"
      data-narrow={gridMetrics.narrow || undefined}
      aria-label="Smeech unlock"
      onKeyDown={onRootKeyDown}
    >
      <header className="smeech-head">
        <div className="smeech-head-title">
          <RetryImg src={SMEECH_ICON} alt="" />
          <h2>
            Smeech unlock
            <small>{headerRule}</small>
          </h2>
        </div>
        <div className="smeech-tabs" role="tablist" aria-label="Smeech unlock view">
          <button
            ref={unitsTabRef}
            id="smeech-tab-units"
            type="button"
            role="tab"
            className="smeech-tab"
            aria-selected={tab === "units"}
            aria-controls="smeech-panel-units"
            tabIndex={tab === "units" ? 0 : -1}
            onClick={() => setTab("units")}
            onKeyDown={onTabKeyDown}
          >
            Your units
          </button>
          <button
            ref={guidesTabRef}
            id="smeech-tab-guides"
            type="button"
            role="tab"
            className="smeech-tab"
            aria-selected={tab === "guides"}
            aria-controls="smeech-panel-guides"
            tabIndex={tab === "guides" ? 0 : -1}
            onClick={() => setTab("guides")}
            onKeyDown={onTabKeyDown}
          >
            From comp guides
          </button>
        </div>
        {tab === "units" && supported && (
          <div className="smeech-head-actions">
            <Tooltip label={pinnedTooltip}>
              <span tabIndex={pinnedUnits.length ? undefined : 0}>
                <Button type="button" variant="outline" disabled={!pinnedUnits.length} onClick={applyPinned}>
                  <Pin size={15} aria-hidden />
                  Use pinned comp
                </Button>
              </span>
            </Tooltip>
          </div>
        )}
      </header>

      <div id="smeech-panel-units" role="tabpanel" aria-labelledby="smeech-tab-units" hidden={tab !== "units"}>
        {assetsError ? (
          <div className="smeech-state">
            <Notice tone="error" action={<Button type="button" variant="outline" onClick={onRetryAssets}>Retry</Button>}>
              Couldn’t load the Set 19 champion catalog.
            </Notice>
          </div>
        ) : assetsLoading || !assets || !stage ? (
          <div className="smeech-state">
            <Skeleton label="Loading champion catalog" rows={4} height={48} />
          </div>
        ) : !supported ? (
          <div className="smeech-state">
            <Notice tone="info">
              Smeech unlock is a Set 19 mechanic and isn’t available for Set {assets.set}.
            </Notice>
          </div>
        ) : (
          <div className="smeech-cols">
            <SmeechPicker
              assets={assets}
              query={query}
              onQueryChange={setQuery}
              cost={cost}
              onCostChange={setCost}
              visibleChamps={visibleChamps}
              cleanTeam={cleanTeam}
              hoverId={hoverId}
              onHover={setHoverId}
              focusId={focusId}
              onFocus={setFocusId}
              gainCountForHover={stage.gain.length}
              onToggleUnit={toggleUnit}
              gridWidth={gridMetrics.width}
              searchInputRef={searchInputRef}
              gridWrapRef={gridWrapRef}
            />
            <div className="smeech-stage">
              <SmeechStage
                assets={assets}
                stage={stage}
                cleanTeam={cleanTeam}
                hoverId={hoverId}
                narrow={gridMetrics.narrow}
                here={here}
                arrive={arrive}
                isWorking={activeResult.slow}
                isDone={activeResult.done && !activeResult.error}
                onToggleUnit={toggleUnit}
                onClearHover={() => setHoverId(null)}
                onClearTeam={() => { setOpenBoard(null); setTeam([]); }}
              />
              <SmeechResults
                assets={assets}
                cleanTeam={cleanTeam}
                swaps={swaps}
                onSetSwaps={next => { setOpenBoard(null); setSwaps(next); }}
                hide={hide}
                onSetHide={next => { setOpenBoard(null); setHide(next); }}
                ownedList={ownedList}
                only={only}
                onSetOnly={next => { setOpenBoard(null); setOnly(next); }}
                filtersOpen={filtersOpen}
                onToggleFilters={() => { setFiltersOpen(open => !open); setEmblemsOpen(false); }}
                emblemsOpen={emblemsOpen}
                onToggleEmblems={() => setEmblemsOpen(open => !open)}
                emblemByTrait={emblemByTrait}
                onAddEmblem={addOwnedEmblem}
                onDropEmblem={dropOwnedEmblem}
                onResetFilters={resetFilters}
                boards={activeResult.boards}
                done={activeResult.done}
                slow={activeResult.slow}
                alts={activeResult.alts}
                altsPending={activeResult.altsPending}
                workerError={activeResult.error}
                onRetryWorker={onRetryWorker}
                openBoard={openBoard}
                onOpenBoard={setOpenBoard}
                onToggleUnit={toggleUnit}
                onClearTeam={() => { setOpenBoard(null); setTeam([]); }}
                canUsePinned={pinnedUnits.length > 0}
                onApplyPinned={applyPinned}
                notice={notice}
                filterBtnRef={filterBtnRef}
                addEmblemBtnRef={addEmblemBtnRef}
              />
            </div>
          </div>
        )}
      </div>

      <div
        id="smeech-panel-guides"
        role="tabpanel"
        aria-labelledby="smeech-tab-guides"
        className="smeech-guides-wrap"
        hidden={tab !== "guides"}
      >
        {guidesMounted && renderGuides()}
      </div>
    </section>
  );
}
