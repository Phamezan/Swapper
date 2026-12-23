import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Pin } from "lucide-react";
import { ChevronLeft, ChevronRight, LockKeyhole, Settings2, X } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { Switch } from "@/components/ui/switch";
import { Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { Art } from "./TftBoard";
import { assetName, type Assets } from "./model";
import { GOLD_ICON } from "./toolIcons";
import { SMEECH_ICON } from "./toolsData";
import type { SmeechRow } from "./toolsSearch";
import {
  activeSmeechTraits,
  countSmeechTraits,
  isSmeechSetSupported,
  isUnlockableChampion,
  SMEECH_BOARD_SIZE,
  SMEECH_ID,
  SMEECH_REQUIRED_TRAITS,
  smeechEmblemItems,
  smeechPlayableIds,
  type SmeechSolvedBoard,
} from "./smeechSolver";
import type { SmeechAltQuery, SmeechWorkerRequest, SmeechWorkerResponse } from "./smeech.worker";
import "./smeech-builder.css";

const COST_FILTERS = [0, 1, 2, 3, 4, 5, 7] as const;
const HIDE_COSTS = [4, 5, 7] as const;
const HEX_SHAPE = "27,1 53,16 53,46 27,61 1,46 1,16";
const RING_POINTS = "35,2 68,21 68,59 35,78 2,59 2,21";

const TONE_VAR: Record<number, string> = {
  1: "var(--sm-bronze)",
  3: "var(--sm-silver)",
  5: "var(--sm-gold)",
  6: "var(--sm-prism)",
};

type BuilderTab = "units" | "guides";
type HideState = { unlock: boolean; 4: boolean; 5: boolean; 7: boolean };
type PersistedState = {
  team: string[];
  swaps: boolean;
  hide: HideState;
  owned: Record<string, number>;
  only: boolean;
  cost: number;
  query: string;
  tab: BuilderTab;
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
  tab: "units",
};

type AltResult = { key: SmeechAltQuery["key"]; board: SmeechSolvedBoard | null };
type SearchView = {
  key: string;
  boards: SmeechSolvedBoard[];
  done: boolean;
  slow: boolean;
  alts: AltResult[] | null;
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const joinList = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const shortUnitName = (name: string) =>
  name
    .replace("Renata Glasc", "Renata")
    .replace("Nunu & Willump", "Nunu")
    .replace("True Damage Akali", "TD Akali")
    .replace("Miss Fortune", "M. Fortune");

function traitToneVar(assets: Assets, traitId: string, count: number): string {
  const steps = assets.trait_breakpoints[traitId] ?? [];
  const level = Math.max(0, steps.filter(step => step <= count).length - 1);
  const code = assets.trait_colors[traitId]?.[level] ?? 1;
  return TONE_VAR[code] ?? "var(--sm-bronze)";
}

function pinnedTeamFromRow(row: SmeechRow | null, playable: ReadonlySet<string>): string[] {
  if (!row) return [];
  const base = row.units
    .filter(u => !row.added.includes(u.api_name))
    .map(u => u.api_name)
    .concat(row.removed);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of base) {
    if (id === SMEECH_ID || seen.has(id) || !playable.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= SMEECH_BOARD_SIZE) break;
  }
  return out;
}

export function SmeechUnlock({
  assets,
  assetsLoading,
  assetsError,
  onRetryAssets,
  smeechRows,
  rule,
  pin,
  jumpAnchor,
  jumpSeq,
  renderGuides,
}: {
  assets: Assets | null;
  assetsLoading: boolean;
  assetsError: boolean;
  onRetryAssets: () => void;
  smeechRows: SmeechRow[] | null;
  rule: string | null;
  pin: string | null;
  jumpAnchor: string;
  jumpSeq: number;
  renderGuides: () => ReactNode;
}) {
  const [tab, setTab] = useState<BuilderTab>(() =>
    jumpAnchor.startsWith("smeech-") ? "guides" : sessionState.tab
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
  const [result, setResult] = useState<SearchView>({ key: "", boards: [], done: true, slow: false, alts: null });

  const rootRef = useRef<HTMLElement>(null);
  const gridWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const addEmblemBtnRef = useRef<HTMLButtonElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerAssetsRef = useRef<Assets | null>(null);
  const workerBusyRef = useRef(false);
  const seqRef = useRef(0);
  const slowTimerRef = useRef<number>(0);
  const orderRef = useRef<string[]>([]);
  const wasHereRef = useRef<boolean | null>(null);
  const lastJumpRef = useRef(jumpSeq);

  // Persist builder state across tab switches & remounts within the session.
  useEffect(() => {
    Object.assign(sessionState, { team, swaps, hide, owned, only, cost, query, tab });
  }, [team, swaps, hide, owned, only, cost, query, tab]);

  // Jumping to a specific guide board from Tools search or Palette opens "From comp guides".
  useEffect(() => {
    if (jumpSeq !== lastJumpRef.current) {
      lastJumpRef.current = jumpSeq;
      if (jumpAnchor.startsWith("smeech-")) {
        setTab("guides");
        setGuidesMounted(true);
      }
    }
  }, [jumpAnchor, jumpSeq]);

  useEffect(() => {
    if (tab === "guides") setGuidesMounted(true);
  }, [tab]);

  // Clear notice toast after a short read window.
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

  // Keyboard shortcut: `/` focuses the honeycomb search while on "Your units".
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";
      if (event.key === "/" && !typing && tab === "units") {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === "Escape" && target !== searchInputRef.current && tab === "units") {
        if (emblemsOpen) {
          setEmblemsOpen(false);
          addEmblemBtnRef.current?.focus();
        } else if (openBoard != null) {
          setOpenBoard(null);
        } else if (filtersOpen) {
          setFiltersOpen(false);
          filterBtnRef.current?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, emblemsOpen, openBoard, filtersOpen]);

  // Clean up worker on unmount.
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

  const pinnedRow = useMemo(() => {
    if (!pin || !smeechRows) return null;
    return smeechRows.find(row => row.comp_id === pin) ?? null;
  }, [pin, smeechRows]);

  const pinnedUnits = useMemo(() => pinnedTeamFromRow(pinnedRow, playableSet), [pinnedRow, playableSet]);

  const hasHideFilter = hide.unlock || hide[4] || hide[5] || hide[7];
  const activeFilterCount = Number(hide.unlock) + Number(hide[4]) + Number(hide[5]) + Number(hide[7]) + Number(only);
  const ownedList = useMemo(
    () => Object.entries(owned).flatMap(([tid, count]) => Array<string>(count).fill(tid)),
    [owned]
  );

  // Drop units no longer in the catalog when assets change.
  const cleanTeam = useMemo(() => team.filter(id => id !== SMEECH_ID && playableSet.has(id)), [team, playableSet]);

  // Run the branch-and-bound solver in a Vite-bundled Web Worker.
  useEffect(() => {
    if (!assets || !supported) return;
    const reqQuery = {
      units: cleanTeam,
      swaps,
      hideUnlock: hide.unlock,
      hideCost: { 4: hide[4], 5: hide[5], 7: hide[7] },
      owned,
      onlyOwned: only,
      top: 6,
    };
    const key = JSON.stringify(reqQuery);
    window.clearTimeout(slowTimerRef.current);
    const seq = ++seqRef.current;

    if (!cleanTeam.length) {
      if (workerBusyRef.current && workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
        workerAssetsRef.current = null;
        workerBusyRef.current = false;
      }
      setResult({ key, boards: [], done: true, slow: false, alts: null });
      return;
    }

    // Terminate only if a previous search is still running or assets changed; otherwise reuse the warm worker.
    if (workerRef.current && (workerBusyRef.current || workerAssetsRef.current !== assets)) {
      workerRef.current.terminate();
      workerRef.current = null;
      workerAssetsRef.current = null;
      workerBusyRef.current = false;
    }

    let worker = workerRef.current;
    if (!worker) {
      worker = new Worker(new URL("./smeech.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      workerAssetsRef.current = assets;
      worker.postMessage({ type: "init", assets } satisfies SmeechWorkerRequest);
    }

    worker.onmessage = (event: MessageEvent<SmeechWorkerResponse>) => {
      const msg = event.data;
      if (msg.seq !== seqRef.current) return;
      if (msg.done) {
        workerBusyRef.current = false;
        window.clearTimeout(slowTimerRef.current);
        setResult({ key, boards: msg.boards, done: true, slow: false, alts: msg.alts ?? null });
        setOpenBoard(prev => (prev != null && prev >= msg.boards.length ? null : prev));
      } else {
        setResult(prev => (prev.slow ? { key, boards: msg.boards, done: false, slow: true, alts: null } : prev));
      }
    };
    worker.onerror = () => {
      if (seq !== seqRef.current) return;
      workerBusyRef.current = false;
      window.clearTimeout(slowTimerRef.current);
      setResult({ key, boards: [], done: true, slow: false, alts: null });
    };

    const alts: SmeechAltQuery[] = [];
    if (!reqQuery.swaps) alts.push({ key: "swaps", query: { ...reqQuery, swaps: true } });
    if (reqQuery.onlyOwned) alts.push({ key: "emblems", query: { ...reqQuery, onlyOwned: false } });
    if (hasHideFilter) alts.push({ key: "filters", query: { ...reqQuery, hideUnlock: false, hideCost: {} } });

    setResult(prev => ({ ...prev, key, done: false, slow: false }));
    slowTimerRef.current = window.setTimeout(() => {
      if (seq === seqRef.current) setResult(prev => ({ ...prev, slow: true }));
    }, 130);

    workerBusyRef.current = true;
    worker.postMessage({ type: "solve", seq, query: reqQuery, alts } satisfies SmeechWorkerRequest);

    return () => {
      window.clearTimeout(slowTimerRef.current);
    };
  }, [assets, supported, cleanTeam, swaps, hide, owned, only, hasHideFilter]);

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

  // Derive the 9 trait cells and live status line.
  const stage = useMemo(() => {
    if (!assets) return null;
    const mine = countSmeechTraits(assets, cleanTeam);
    const on = activeSmeechTraits(assets, mine);
    const nextOrder = orderRef.current.filter(tid => on.includes(tid)).concat(on.filter(tid => !orderRef.current.includes(tid)));
    orderRef.current = nextOrder;

    const board = result.boards[openBoard ?? 0] ?? null;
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

    type CellKind = "on" | "plan" | "pre" | "lose" | "near";
    const makeCell = (tid: string, kind: CellKind) => {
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

    const cells = nextOrder.map(tid => makeCell(tid, isDetail ? "on" : lose.includes(tid) ? "lose" : "on"));
    if (!isDetail) cells.push(...gain.map(tid => makeCell(tid, "pre")));
    if (board && full) {
      for (const tid of activeSmeechTraits(assets, full)) {
        if (!nextOrder.includes(tid) && !cells.some(c => c.tid === tid)) {
          cells.push(makeCell(tid, "plan"));
        }
      }
    } else if (result.done && cleanTeam.length) {
      const near = Object.keys(mine)
        .filter(tid => !cells.some(c => c.tid === tid))
        .sort((a, b) => ((assets.trait_breakpoints[a]?.[0] ?? 1) - mine[a]) - ((assets.trait_breakpoints[b]?.[0] ?? 1) - mine[b]) || mine[b] - mine[a]);
      cells.push(...near.map(tid => makeCell(tid, "near")));
    }

    return {
      cells: cells.slice(0, 9),
      on,
      gain,
      lose,
      mine,
      after,
      board,
      full,
      isDetail,
    };
  }, [assets, cleanTeam, result.boards, result.done, openBoard, hoverId]);

  const here = (stage?.on.length ?? 0) >= SMEECH_REQUIRED_TRAITS;
  const arrive = here && wasHereRef.current === false;
  useEffect(() => {
    wasHereRef.current = here;
  }, [here]);

  // Compute dynamic hex grid layout so portraits fill available width nicely.
  const hexPerRow = gridMetrics.narrow ? 5 : 6;
  const hexGap = 4;
  const availW = Math.max(200, gridMetrics.width - 12);
  const hexWidth = Math.max(38, Math.min(54, Math.floor((availW - hexGap * (hexPerRow - 1)) / (hexPerRow + 0.5))));
  const rows: typeof visibleChamps[] = [];
  for (let i = 0; i < visibleChamps.length; i += hexPerRow) {
    rows.push(visibleChamps.slice(i, i + hexPerRow));
  }
  const activeFocusId = visibleChamps.some(c => c.id === focusId) ? focusId : visibleChamps[0]?.id ?? null;

  function onHexKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const move: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - hexPerRow,
      ArrowDown: index + hexPerRow,
      Home: 0,
      End: visibleChamps.length - 1,
    };
    const nextIdx = move[event.key];
    if (nextIdx === undefined) return;
    event.preventDefault();
    if (nextIdx < 0) {
      searchInputRef.current?.focus();
      return;
    }
    const target = visibleChamps[nextIdx];
    if (!target) return;
    setFocusId(target.id);
    setHoverId(target.id);
    gridWrapRef.current?.querySelector<HTMLButtonElement>(`[data-champ-id="${target.id}"]`)?.focus();
  }

  function renderUnitCard(id: string, variant: "add" | "kept" | "rm") {
    if (!assets) return null;
    const fullName = assetName(id, assets.champions[id]);
    const label = shortUnitName(fullName);
    const unlockText = variant === "add" ? assets.champion_cards?.[id]?.unlock : null;
    const costVal = assets.champion_costs[id];
    const tip = unlockText ? `${fullName} (Unlock: ${unlockText}). Click to add.` : variant === "add" ? `Add ${fullName} to your units` : fullName;
    const content = (
      <>
        <span className="smeech-unit-h" data-cost={costVal}>
          <Art id={id} asset={assets.champions[id]} />
          {unlockText && <span className="smeech-unit-lock" aria-hidden><LockKeyhole size={11} /></span>}
        </span>
        <span className="smeech-unit-n">{label}</span>
      </>
    );
    return (
      <Tooltip key={`${variant}-${id}`} label={tip}>
        {variant === "add" ? (
          <button
            type="button"
            className="smeech-unit"
            onClick={() => toggleUnit(id)}
            aria-label={tip}
          >
            {content}
          </button>
        ) : (
          <span className={`smeech-unit${variant === "rm" ? " is-rm" : ""}`} tabIndex={0} aria-label={fullName}>
            {content}
          </span>
        )}
      </Tooltip>
    );
  }

  function renderEmblemLines(board: SmeechSolvedBoard) {
    if (!assets || !board.give.length) return null;
    return board.give.map(grant => (
      <div className="smeech-emline" key={`${grant.trait}-${grant.unit}`}>
        <RetryImg src={assets.items[grant.item]?.icon_url ?? undefined} alt="" />
        <b>{assetName(grant.trait, assets.traits[grant.trait])} Emblem on {assetName(grant.unit, assets.champions[grant.unit])}</b>
        <span>{grant.owned ? "yours" : "you need this one"}</span>
      </div>
    ));
  }

  const boardSummary = (board: SmeechSolvedBoard) =>
    [
      board.remove.length ? `${board.remove.length} ${board.remove.length === 1 ? "swap" : "swaps"}` : "",
      board.emblems ? `${board.emblems} new ${board.emblems === 1 ? "emblem" : "emblems"}` : board.give.length ? "" : "no emblems",
    ].filter(Boolean).join(", ");

  const coin = (gold: number) => (
    <span className="smeech-cost">
      <img src={GOLD_ICON} alt="" />
      {gold} gold
    </span>
  );

  // Status line copy matching mockup.
  let sayContent: ReactNode = null;
  if (assets && stage) {
    if (hoverId && !cleanTeam.includes(hoverId)) {
      const name = assetName(hoverId, assets.champions[hoverId]);
      const closer = cleanTeam.length < SMEECH_BOARD_SIZE && stage.after
        ? Object.keys(assets.champion_traits[hoverId] ?? {}).filter(tid =>
          assets.trait_colors[tid]?.[0] !== 4 &&
          (assets.trait_breakpoints[tid]?.[0] ?? 0) > 0 &&
          !stage.gain.includes(tid) &&
          !stage.on.includes(tid)
        )
        : [];
      sayContent = (
        <>
          <b>{name}</b>:{" "}
          {cleanTeam.length >= SMEECH_BOARD_SIZE
            ? "your board is full"
            : stage.gain.length
              ? <><b>{stage.on.length + stage.gain.length} of 9</b> with them</>
              : "no new trait yet"}
          {closer.length > 0 && `. Builds ${closer.map(tid => `${assetName(tid, assets.traits[tid])} ${stage.after?.[tid] ?? 0}/${assets.trait_breakpoints[tid]?.[0] ?? 1}`).join(", ")}`}
          {isUnlockableChampion(assets, hoverId) && ". Must be unlocked"}
        </>
      );
    } else if (hoverId) {
      const name = assetName(hoverId, assets.champions[hoverId]);
      sayContent = (
        <>
          <b>{name}</b>:{" "}
          {stage.lose.length
            ? <>without them, <b>{stage.on.length - stage.lose.length} of 9</b></>
            : "no trait depends on them"}
        </>
      );
    } else if (!cleanTeam.length) {
      sayContent = "Click the champions you have.";
    } else if (stage.isDetail && stage.board && stage.full) {
      sayContent = (
        <>
          This board has <b>{activeSmeechTraits(assets, stage.full).length} traits</b>. Dashed ones are not on your units yet.
        </>
      );
    } else if (stage.on.length >= SMEECH_REQUIRED_TRAITS) {
      sayContent = <><b>Your units already unlock Smeech.</b> Field them at level 9.</>;
    } else if (result.slow && !result.done) {
      sayContent = result.boards.length ? "Checking for cheaper boards." : "Finding boards.";
    } else if (stage.board) {
      sayContent = <>On your units now.<br /><b>Dashed</b>: what the best board adds.</>;
    } else if (result.done) {
      sayContent = <><b>No board reaches 9</b> with these settings.</>;
    }
  }

  // Nine hex position calculator (5.5 columns wide, or 3 columns on narrow).
  const narrow = gridMetrics.narrow;
  const slotPos = (index: number) => {
    if (narrow) {
      return { left: `${(index % 3) * 33.333}%`, top: `${Math.floor(index / 3) * 34}px`, width: "33.333%" };
    }
    const col = index < 5 ? index : index - 5 + 0.5;
    const row = index < 5 ? 0 : 88;
    const pct = 100 / 5.5;
    return { left: `${col * pct}%`, top: `${row}px`, width: `${pct}%` };
  };

  const haveCount = Math.min(SMEECH_REQUIRED_TRAITS, stage?.on.length ?? 0);
  const planCount = stage?.board ? SMEECH_REQUIRED_TRAITS - haveCount : 0;

  return (
    <section
      ref={rootRef}
      className="smeech-unlock"
      data-narrow={gridMetrics.narrow || undefined}
      aria-label="Smeech unlock"
    >
      <header className="smeech-head">
        <div className="smeech-head-title">
          <RetryImg src={SMEECH_ICON} alt="" />
          <h2>
            Smeech unlock
            <small>{rule || "Level 9, nine non-unique traits"}</small>
          </h2>
        </div>
        <div className="smeech-tabs" role="tablist" aria-label="Smeech unlock view">
          <button
            type="button"
            role="tab"
            className="smeech-tab"
            aria-selected={tab === "units"}
            onClick={() => setTab("units")}
          >
            Your units
          </button>
          <button
            type="button"
            role="tab"
            className="smeech-tab"
            aria-selected={tab === "guides"}
            onClick={() => setTab("guides")}
          >
            From comp guides
          </button>
        </div>
        {tab === "units" && supported && (
          <div className="smeech-head-actions">
            <Tooltip label={pinnedRow ? `Fill units from ${pinnedRow.title}` : "Pin a comp in TFT Comps to fill its units here"}>
              <span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!pinnedUnits.length}
                  onClick={applyPinned}
                >
                  <Pin size={15} aria-hidden />
                  Use pinned comp
                </Button>
              </span>
            </Tooltip>
          </div>
        )}
      </header>

      {tab === "units" && (
        assetsError ? (
          <div className="smeech-state">
            <Notice
              tone="error"
              action={<Button type="button" variant="outline" onClick={onRetryAssets}>Retry</Button>}
            >
              Couldn’t load the Set 19 champion catalog.
            </Notice>
          </div>
        ) : assetsLoading || !assets ? (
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
            {/* Champion honeycomb */}
            <div className="smeech-pick">
              <SearchField
                ref={searchInputRef}
                aria-label="Search champions by name or trait"
                placeholder="Champion or trait"
                value={query}
                trailing={!query && <kbd>/</kbd>}
                onClear={() => setQuery("")}
                onChange={event => {
                  setQuery(event.target.value);
                  setHoverId(null);
                }}
                onKeyDown={event => {
                  if (event.key === "Enter" && query) {
                    const first = visibleChamps.find(c => !cleanTeam.includes(c.id));
                    if (first) {
                      setQuery("");
                      toggleUnit(first.id);
                    }
                  } else if (event.key === "Escape") {
                    setQuery("");
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    gridWrapRef.current?.querySelector<HTMLButtonElement>(".smeech-cz")?.focus();
                  }
                }}
              />
              <div className="smeech-costs" role="group" aria-label="Filter by cost">
                {COST_FILTERS.map(c => (
                  <button
                    key={c}
                    type="button"
                    data-cost={c || undefined}
                    aria-pressed={cost === c}
                    onClick={() => setCost(c)}
                  >
                    {c || "All"}
                  </button>
                ))}
              </div>
              <div
                ref={gridWrapRef}
                className="smeech-hex-scroll"
                onPointerLeave={() => setHoverId(null)}
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHoverId(null);
                }}
              >
                {visibleChamps.length ? (
                  <div
                    className="smeech-hex-grid"
                    role="group"
                    aria-label="Champions. Arrow keys move, Enter or Space adds or removes."
                    style={{ "--sm-w": `${hexWidth}px`, "--sm-g": `${hexGap}px` } as CSSProperties}
                  >
                    {rows.map((row, rowIdx) => (
                      <div className="smeech-hex-row" key={rowIdx}>
                        {row.map((champ, colIdx) => {
                          const flatIndex = rowIdx * hexPerRow + colIdx;
                          const picked = cleanTeam.includes(champ.id);
                          const isHoveredOrFocused = hoverId === champ.id;
                          const gainCount =
                            isHoveredOrFocused && !picked && cleanTeam.length < SMEECH_BOARD_SIZE && stage?.gain.length
                              ? stage.gain.length
                              : 0;
                          const traitNames = Object.keys(assets.champion_traits[champ.id] ?? {})
                            .filter(tid => assets.trait_colors[tid]?.[0] !== 4 && (assets.trait_breakpoints[tid]?.[0] ?? 0) > 0)
                            .map(tid => assetName(tid, assets.traits[tid]));
                          const label = `${champ.name}, ${champ.cost} cost, ${joinList(traitNames) || "no counting trait"}${picked ? ", selected" : ""}`;
                          return (
                            <button
                              key={champ.id}
                              type="button"
                              className={`smeech-cz${picked ? " is-picked" : ""}`}
                              data-champ-id={champ.id}
                              data-cost={champ.cost}
                              tabIndex={champ.id === activeFocusId ? 0 : -1}
                              aria-pressed={picked}
                              aria-label={label}
                              onClick={() => {
                                setFocusId(champ.id);
                                toggleUnit(champ.id);
                              }}
                              onPointerEnter={() => setHoverId(champ.id)}
                              onFocus={event => {
                                setFocusId(champ.id);
                                if (event.currentTarget.matches(":focus-visible")) setHoverId(champ.id);
                              }}
                              onKeyDown={event => onHexKeyDown(event, flatIndex)}
                            >
                              <Art id={champ.id} asset={assets.champions[champ.id]} />
                              <span className="smeech-pips" aria-hidden="true">
                                {Array.from({ length: gainCount }, (_, i) => <i key={i} />)}
                              </span>
                              <span className="smeech-tick" aria-hidden="true" />
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="smeech-empty-search">No champion or trait matches “{query}”.</p>
                )}
              </div>
            </div>

            {/* Right stage */}
            <div className="smeech-stage">
              <div className="smeech-head9">
                <h3>
                  <b>{stage?.on.length ?? 0}</b>
                  of 9 traits
                </h3>
                <p className="smeech-say" aria-live="polite">{sayContent}</p>
              </div>

              <div className="smeech-nine">
                {Array.from({ length: 9 }, (_, i) => {
                  const cell = stage?.cells[i];
                  const pos = slotPos(i);
                  if (!cell) {
                    return (
                      <div key={`sock-${i}`} className="smeech-sock" style={{ ...pos, "--sm-cell-w": pos.width } as CSSProperties} aria-hidden="true">
                        <div className="smeech-hx">
                          <svg className="smeech-shape" viewBox="0 0 54 62" preserveAspectRatio="none">
                            <polygon points={HEX_SHAPE} />
                          </svg>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={cell.tid}
                      className={`smeech-cell is-${cell.kind} is-in`}
                      style={{ ...pos, "--sm-tone": cell.tone, "--sm-cell-w": pos.width } as CSSProperties}
                      role="img"
                      aria-label={cell.label}
                    >
                      <div className="smeech-hx">
                        <svg className="smeech-shape" viewBox="0 0 54 62" preserveAspectRatio="none" aria-hidden="true">
                          <polygon points={HEX_SHAPE} />
                        </svg>
                        {cell.icon && <img className="smeech-ti" src={cell.icon} alt="" loading="lazy" decoding="async" />}
                        <b>{cell.n}/{cell.step}</b>
                        {cell.faces.length > 0 && (
                          <span className="smeech-faces" aria-hidden="true">
                            {cell.faces.map(f => f.src && (
                              <img key={f.key} className={f.emblem ? "is-em" : undefined} src={f.src} alt="" loading="lazy" decoding="async" />
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="smeech-nm">{cell.name}</div>
                    </div>
                  );
                })}

                {/* Smeech tenth hex */}
                <div
                  className={`smeech-cell smeech-boss${here ? " is-here" : ""}${arrive ? " is-arrive" : ""}`}
                  style={slotPos(9) as CSSProperties}
                  role="img"
                  aria-label={here ? "Smeech unlocked by your units" : `Smeech, locked, ${haveCount} of 9 traits on your units`}
                >
                  <div className="smeech-hx">
                    <svg viewBox="0 0 70 80" aria-hidden="true">
                      {Array.from({ length: 9 }, (_, k) => (
                        <polygon key={`bg-${k}`} pathLength={90} points={RING_POINTS} stroke="#333" strokeDasharray="8 90" strokeDashoffset={-k * 10} />
                      ))}
                      {Array.from({ length: haveCount }, (_, k) => (
                        <polygon key={`on-${k}`} pathLength={90} points={RING_POINTS} stroke="#f5f5f5" strokeDasharray="8 90" strokeDashoffset={-k * 10} />
                      ))}
                      {Array.from({ length: planCount }, (_, k) => (
                        <polygon key={`pl-${k}`} pathLength={90} points={RING_POINTS} stroke="#8d8d8d" strokeDasharray="3 2 3 90" strokeDashoffset={-(haveCount + k) * 10} />
                      ))}
                    </svg>
                    <img src={SMEECH_ICON} alt="" loading="lazy" decoding="async" />
                  </div>
                  <div className="smeech-nm">{here ? "Unlocked" : "Smeech"}</div>
                </div>
              </div>

              {/* Picked units strip */}
              <div className="smeech-mine" role="group" aria-label="Your units">
                {Array.from({ length: SMEECH_BOARD_SIZE }, (_, i) => {
                  const id = cleanTeam[i];
                  if (!id) return <span key={`empty-${i}`} className="smeech-slot" aria-hidden="true" />;
                  const removed = Boolean(stage?.board?.remove.includes(id));
                  const name = assetName(id, assets.champions[id]);
                  const tip = removed ? `${name}, this board takes them out. Click to remove.` : `Remove ${name}`;
                  return (
                    <Tooltip key={id} label={tip}>
                      <button
                        type="button"
                        className={`smeech-slot is-full${removed ? " is-out" : ""}`}
                        data-cost={assets.champion_costs[id]}
                        aria-label={tip}
                        onClick={() => {
                          setHoverId(null);
                          toggleUnit(id);
                        }}
                      >
                        <Art id={id} asset={assets.champions[id]} />
                        {removed && <span className="smeech-minus" aria-hidden="true" />}
                      </button>
                    </Tooltip>
                  );
                })}
                <span className="smeech-mine-cnt">{cleanTeam.length} of 9</span>
                {cleanTeam.length > 0 && (
                  <Tooltip label="Clear your units">
                    <button
                      type="button"
                      className="smeech-clear-btn"
                      aria-label="Clear your units"
                      onClick={() => {
                        setOpenBoard(null);
                        setTeam([]);
                      }}
                    >
                      <X size={16} aria-hidden />
                    </button>
                  </Tooltip>
                )}
              </div>

              {/* Controls bar */}
              <div className="smeech-bar">
                <div className="smeech-seg" role="group" aria-label="Team changes">
                  <button
                    type="button"
                    aria-pressed={!swaps}
                    onClick={() => {
                      setOpenBoard(null);
                      setSwaps(false);
                    }}
                  >
                    Keep my team
                  </button>
                  <Tooltip label="The board may take out up to two of your units">
                    <button
                      type="button"
                      aria-pressed={swaps}
                      onClick={() => {
                        setOpenBoard(null);
                        setSwaps(true);
                      }}
                    >
                      Allow 2 swaps
                    </button>
                  </Tooltip>
                </div>
                <Button
                  ref={filterBtnRef}
                  type="button"
                  variant="outline"
                  className="smeech-filter-btn"
                  aria-expanded={filtersOpen}
                  aria-controls="smeech-filters"
                  onClick={() => {
                    setFiltersOpen(open => !open);
                    setEmblemsOpen(false);
                  }}
                >
                  <Settings2 size={15} aria-hidden />
                  Filters{activeFilterCount ? ` (${activeFilterCount})` : ""}
                  {ownedList.map((tid, idx) => {
                    const itemId = emblemByTrait.get(tid);
                    const icon = itemId ? assets.items[itemId]?.icon_url : null;
                    return icon ? <img key={`${tid}-${idx}`} src={icon} alt={`${assetName(tid, assets.traits[tid])} Emblem owned`} /> : null;
                  })}
                </Button>
              </div>

              {/* Collapsible filters */}
              {filtersOpen && (
                <div className="smeech-filters" id="smeech-filters">
                  <div className="smeech-frow">
                    <b>Don’t add</b>
                    <label className="smeech-switch-label">
                      <Switch
                        size="sm"
                        checked={hide.unlock}
                        onCheckedChange={checked => {
                          setOpenBoard(null);
                          setHide(prev => ({ ...prev, unlock: checked }));
                        }}
                      />
                      Units to unlock
                    </label>
                    {HIDE_COSTS.map(c => (
                      <label className="smeech-switch-label" key={c}>
                        <Switch
                          size="sm"
                          checked={hide[c]}
                          onCheckedChange={checked => {
                            setOpenBoard(null);
                            setHide(prev => ({ ...prev, [c]: checked }));
                          }}
                        />
                        {c}-cost
                      </label>
                    ))}
                  </div>
                  <div className="smeech-frow">
                    <b>Your emblems</b>
                    {ownedList.map((tid, idx) => {
                      const itemId = emblemByTrait.get(tid);
                      const tName = assetName(tid, assets.traits[tid]);
                      return (
                        <span className="smeech-emb-chip" key={`${tid}-${idx}`}>
                          {itemId && <RetryImg src={assets.items[itemId]?.icon_url ?? undefined} alt="" />}
                          {tName}
                          <button type="button" aria-label={`Remove ${tName} Emblem`} onClick={() => dropOwnedEmblem(tid)}>
                            <X size={13} aria-hidden />
                          </button>
                        </span>
                      );
                    })}
                    <button
                      ref={addEmblemBtnRef}
                      type="button"
                      className="smeech-link"
                      aria-expanded={emblemsOpen}
                      onClick={() => setEmblemsOpen(open => !open)}
                    >
                      {emblemsOpen ? "Done" : "Add emblem"}
                    </button>
                  </div>
                  {emblemsOpen && (
                    <div className="smeech-emgrid" role="group" aria-label="Choose an emblem you own">
                      {[...emblemByTrait.entries()]
                        .sort(([a], [b]) => assetName(a, assets.traits[a]).localeCompare(assetName(b, assets.traits[b])))
                        .map(([tid, itemId]) => {
                          const tName = assetName(tid, assets.traits[tid]);
                          return (
                            <Tooltip key={tid} label={`${tName} Emblem`}>
                              <button type="button" aria-label={`Add ${tName} Emblem`} onClick={() => addOwnedEmblem(tid)}>
                                <RetryImg src={assets.items[itemId]?.icon_url ?? undefined} alt="" />
                              </button>
                            </Tooltip>
                          );
                        })}
                    </div>
                  )}
                  <div className="smeech-frow">
                    <label className="smeech-switch-label">
                      <Switch
                        size="sm"
                        checked={only}
                        onCheckedChange={checked => {
                          setOpenBoard(null);
                          setOnly(checked);
                        }}
                      />
                      Only use my emblems
                    </label>
                    {(activeFilterCount > 0 || ownedList.length > 0) && (
                      <button type="button" className="smeech-link smeech-reset-link" onClick={resetFilters}>
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Results */}
              <div className="smeech-res" aria-live="polite">
                {!cleanTeam.length ? (
                  <div className="smeech-state">
                    <h4>Nine traits, one champion</h4>
                    <p>Click any champion you have. Boards that reach nine appear here from the first one.</p>
                    {pinnedUnits.length > 0 && (
                      <div className="smeech-state-acts">
                        <Button type="button" variant="outline" onClick={applyPinned}>
                          Use pinned comp
                        </Button>
                      </div>
                    )}
                  </div>
                ) : !result.boards.length && !result.done ? (
                  result.slow ? (
                    <div className="smeech-best">
                      <div className="smeech-bh">
                        <span className="smeech-cost">
                          <span className="smeech-spin" aria-hidden="true" />
                          Finding boards
                        </span>
                        <span className="smeech-bh-sub">You can keep clicking.</span>
                      </div>
                      <div className="smeech-skel-hex" aria-hidden="true">
                        {Array.from({ length: 5 }, (_, i) => <i key={i} />)}
                      </div>
                    </div>
                  ) : null
                ) : !result.boards.length ? (
                  (() => {
                    const altMap = Object.fromEntries((result.alts ?? []).map(a => [a.key, a.board]));
                    const slotsLeft = SMEECH_BOARD_SIZE - cleanTeam.length;
                    const why = !swaps && cleanTeam.length === SMEECH_BOARD_SIZE
                      ? "All nine slots are taken and your team is short of nine traits."
                      : !swaps
                        ? `Keeping all ${cleanTeam.length} of your units leaves ${slotsLeft} ${slotsLeft === 1 ? "slot" : "slots"}, and no ${slotsLeft === 1 ? "single addition reaches" : "additions reach"} nine traits${only ? " with your emblems" : ""}.`
                        : "Even with two swaps, these units and settings stop short of nine traits.";
                    const anyWay = Boolean(altMap.swaps || altMap.emblems || altMap.filters);
                    return (
                      <div className="smeech-state">
                        <h4>No board from here</h4>
                        <p>{why}</p>
                        <div className="smeech-state-acts">
                          {altMap.swaps && (
                            <Button type="button" variant="default" onClick={() => setSwaps(true)}>
                              Allow 2 swaps: {altMap.swaps.gold} gold
                            </Button>
                          )}
                          {altMap.emblems && (
                            <Button type="button" variant="outline" onClick={() => setOnly(false)}>
                              Allow a new emblem: {altMap.emblems.gold} gold
                            </Button>
                          )}
                          {altMap.filters && (
                            <Button type="button" variant="outline" onClick={() => setHide({ unlock: false, 4: false, 5: false, 7: false })}>
                              Allow all units: {altMap.filters.gold} gold
                            </Button>
                          )}
                          <Button type="button" variant="outline" onClick={() => setTeam([])}>
                            Clear units
                          </Button>
                        </div>
                        {!anyWay && <p>Take a unit out and boards come back.</p>}
                      </div>
                    );
                  })()
                ) : openBoard != null && result.boards[openBoard] ? (
                  (() => {
                    const b = result.boards[openBoard];
                    const unlocks = b.add.filter(id => assets.champion_cards?.[id]?.unlock);
                    return (
                      <div className="smeech-best">
                        <div className="smeech-bh">
                          <Button type="button" variant="outline" onClick={() => setOpenBoard(null)}>
                            <ChevronLeft size={15} aria-hidden />
                            All boards
                          </Button>
                          {coin(b.gold)}
                          <span className="smeech-bh-sub">{boardSummary(b)}</span>
                        </div>
                        <div className="smeech-bu">
                          {b.kept.map(id => renderUnitCard(id, "kept"))}
                          {b.add.map(id => renderUnitCard(id, "add"))}
                        </div>
                        <dl className="smeech-lines">
                          {b.kept.length > 0 && (
                            <>
                              <dt>Keep</dt>
                              <dd>{joinList(b.kept.map(id => assetName(id, assets.champions[id])))}</dd>
                            </>
                          )}
                          {b.add.length > 0 && (
                            <>
                              <dt>Add</dt>
                              <dd>{joinList(b.add.map(id => assetName(id, assets.champions[id])))}</dd>
                            </>
                          )}
                          {b.remove.length > 0 && (
                            <>
                              <dt className="is-rm">Remove</dt>
                              <dd>{joinList(b.remove.map(id => assetName(id, assets.champions[id])))}</dd>
                            </>
                          )}
                          {unlocks.map(id => (
                            <div key={id} style={{ display: "contents" }}>
                              <dt>Unlock</dt>
                              <dd className="is-unlock">{assetName(id, assets.champions[id])}: {assets.champion_cards?.[id]?.unlock}</dd>
                            </div>
                          ))}
                        </dl>
                        {renderEmblemLines(b)}
                      </div>
                    );
                  })()
                ) : (
                  (() => {
                    const best = result.boards[0];
                    const unlocked = !best.add.length && !best.give.length && !best.remove.length;
                    const names = (ids: string[]) => joinList(ids.map(id => assetName(id, assets.champions[id])));
                    const differs = (alt: SmeechSolvedBoard) => {
                      const inUnits = alt.add.filter(id => !best.add.includes(id));
                      const outUnits = best.add.filter(id => !alt.add.includes(id));
                      const freshEmb = alt.give.filter(g => !g.owned).map(g => `${assetName(g.trait, assets.traits[g.trait])} Emblem`).join(", ");
                      const body = inUnits.length && outUnits.length
                        ? `${names(inUnits)} for ${names(outUnits)}`
                        : inUnits.length
                          ? `Add ${names(inUnits)}`
                          : outUnits.length
                            ? `Without ${names(outUnits)}`
                            : "Same units";
                      return (
                        <>
                          {alt.remove.length > 0 && <span className="smeech-alt-out">Take out {names(alt.remove)}. </span>}
                          {body}
                          {freshEmb ? `, ${freshEmb}` : ""}
                        </>
                      );
                    };
                    return (
                      <>
                        <div className="smeech-best">
                          <div className="smeech-bh">
                            {unlocked ? (
                              <span className="smeech-cost">Nothing to buy</span>
                            ) : (
                              <>
                                {coin(best.gold)}
                                <span className="smeech-bh-sub">{result.done ? boardSummary(best) : "Still checking"}</span>
                              </>
                            )}
                            <div className="smeech-bh-right">
                              <Button type="button" variant="outline" onClick={() => setOpenBoard(0)}>
                                Details
                              </Button>
                            </div>
                          </div>
                          {!unlocked && (
                            <div className="smeech-bu">
                              {best.add.map(id => renderUnitCard(id, "add"))}
                              {best.remove.length > 0 && (
                                <>
                                  <span className="smeech-sep" aria-label="take out">−</span>
                                  {best.remove.map(id => renderUnitCard(id, "rm"))}
                                </>
                              )}
                            </div>
                          )}
                          {renderEmblemLines(best)}
                        </div>
                        {result.boards.slice(1).map((alt, i) => (
                          <button
                            key={`${alt.add.join()}-${alt.remove.join()}-${i}`}
                            type="button"
                            className="smeech-alt-row"
                            onClick={() => setOpenBoard(i + 1)}
                          >
                            {coin(alt.gold)}
                            <span className="smeech-alt-hs">
                              {alt.add.map(id => (
                                <i
                                  key={id}
                                  className={best.add.includes(id) ? undefined : "is-new"}
                                  data-cost={assets.champion_costs[id]}
                                >
                                  <Art id={id} asset={assets.champions[id]} />
                                </i>
                              ))}
                            </span>
                            <span className="smeech-alt-names">{differs(alt)}</span>
                            <ChevronRight size={15} aria-hidden />
                          </button>
                        ))}
                      </>
                    );
                  })()
                )}
              </div>

              {notice && <p className="tool-note" role="status">{notice}</p>}
            </div>
          </div>
        )
      )}

      {guidesMounted && (
        <div className="smeech-guides-wrap" hidden={tab !== "guides"}>
          {renderGuides()}
        </div>
      )}
    </section>
  );
}
