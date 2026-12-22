import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Pin, Rows3 } from "lucide-react";
import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { LayoutGrid, List } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { queryClient } from "../../lib/queryClient";
import { freshFor, tftAssetsOptions } from "./queries";
import { NearViewport } from "../NearViewport";
import { PageHeader } from "../ui/PageHeader";
import { RetryImg } from "../ui/RetryImg";
import { Tooltip } from "../ui/Tooltip";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { CompsIcon } from "../ui/icons";
import { Art, Board, CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { DifficultyChip, PinButton, TftCompDetail } from "./TftCompDetail";
import { CompChangeChip, RankedTier, TftStripRow } from "./TftStripRow";
import { TftTierRail, tierSectionId } from "./TftTierRail";
import { VersionCount } from "./TftVersionTabs";
import { COMP_ORIGIN_SELECTORS, pickCompControl } from "./compFocus";
import { TftComponentFinder } from "./TftComponentFinder";
import { useTftPin } from "./useTftPin";
import {
  applyBoardPositions, activeTierFilter, caption, carries, CLOSED_PREVIEW, compGroups, compListAgeLabel, dataAge, difficultyLabel, drawnCompGroups, failureCopy, failureKindOf, fillDetails, isTieredSource, itemStartNote, mainVersion, matchCompGroups, mergeDetailMap, plainQuery, planLabel, presentTiers, previewSelection, rankGroups, readStored, recheckCompListSet, relatedComps, retryAfterMs, returnPreviewId, searchRank, shouldAutoRefetch, sortExperimentalGroups, SOURCE_ICONS, SOURCES, STYLE_FILTERS, STYLE_ICONS, styleIcon, styleKeys, syncBeachPopInstruments, tierFilterGroups, tierGroups, tierLabel, TIERS, traitRows, unplacedIds, versionFit, writeStored,
  type Assets, type BambooGuide, type Comp, type CompDetail, type CompGroup, type CompList, type FailureKind, type Fit, type Held, type ItemStartMatch, type OverviewView, type Source, type StyleFilter, type Tier,
} from "./model";
import "./tft-comps.css";

const noDetails: Record<string, Comp> = {};
const noDetailMeta: Record<string, Omit<CompDetail, "data">> = {};
const noDetailErrors: Record<string, FailureKind> = {};
const EMPTY_META_POSITIONS: Record<string, Record<string, number>> = {};
const COMP_LIST_STALE_MS = 60_000;

function compListOptions(source: Source) {
  return {
    queryKey: ["tft_comp_list", source],
    queryFn: async () => {
      const value = await invoke<CompList>("tft_comp_list", { source });
      if (!value.data.length) throw new Error("Empty response");
      return value;
    },
    staleTime: COMP_LIST_STALE_MS,
    refetchInterval: (query: { state: { error: unknown; data?: CompList } }) => {
      const failure = query.state.error ? failureKindOf(query.state.error) : query.state.data?.failure;
      return shouldAutoRefetch(failure) ? COMP_LIST_STALE_MS : false;
    },
    refetchOnWindowFocus: (query: { state: { error: unknown; data?: CompList } }) => {
      const failure = query.state.error ? failureKindOf(query.state.error) : query.state.data?.failure;
      return shouldAutoRefetch(failure);
    },
    retry: false,
  };
}

const OverviewBoard = memo(Board);

function assetsFor(comp: Comp, assets?: Assets | null) {
  return assets && (comp.set == null || assets.set === comp.set) ? assets : undefined;
}

const SOURCE_KEY = "swapper.tft.source";
const VIEW_KEY = "swapper.tft.view";

function storedSource(): Source {
  const saved = readStored(SOURCE_KEY);
  return SOURCES.find(source => source === saved) ?? "TFTAcademy";
}

function loadCompList(source: Source) {
  return queryClient.fetchQuery(compListOptions(source));
}

function loadAssets() {
  return queryClient.fetchQuery(tftAssetsOptions());
}

export function prefetchTftComps() {
  void loadCompList(storedSource()).catch(() => {});
  void loadAssets().catch(() => {});
  // Ready before a comp opens, so its "Items and tips" tab doesn't pop in and push the board down.
  void queryClient.prefetchQuery({
    queryKey: ["tft_bamboo_tips"],
    queryFn: () => invoke<BambooGuide>("tft_bamboo_tips"),
    staleTime: freshFor,
  });
}

function storedView(): OverviewView {
  const saved = readStored(VIEW_KEY);
  return saved === "cards" || saved === "strip" || saved === "compact" ? saved : "compact";
}

const VIEW_OPTIONS = [
  { id: "cards", label: "Cards", Icon: LayoutGrid },
  { id: "compact", label: "Compact", Icon: List },
  { id: "strip", label: "Strip", Icon: Rows3 },
] as const;

function ViewToggle({ view, onPick }: { view: OverviewView; onPick: (view: OverviewView) => void }) {
  return <div className="tft-well tft-view-toggle" role="group" aria-label="View">
    {VIEW_OPTIONS.map(({ id, label, Icon }) => <Tooltip key={id} label={label}>
      <button type="button" className="tft-glyph tft-view-btn" aria-pressed={view === id} aria-label={label} onClick={() => onPick(id)}>
        <Icon size={15} aria-hidden />
      </button>
    </Tooltip>)}
  </div>;
}

function TierFilter({ value, options, source, onChange }: { value: Tier | null; options: readonly Tier[]; source: Source; onChange: (tier: Tier | null) => void }) {
  return <div className="tft-well tft-tier-filter" role="group" aria-label="Tier">
    <button type="button" className="tft-glyph tft-tier-btn tft-tier-all" aria-pressed={value === null} aria-label="All tiers" onClick={() => onChange(null)}>All</button>
    {options.map(tier => {
      const label = tierLabel(tier, source);
      return <Tooltip key={tier} label={label}>
        <button type="button" className="tft-glyph tft-tier-btn" data-tier={tier}
          aria-pressed={value === tier} aria-label={label} onClick={() => onChange(tier)}>{tier}</button>
      </Tooltip>;
    })}
  </div>;
}

function CompCard({ group, assets, pinnedId, busy, fit, fitMatch, fitNote, eager, rankedTier = false, onOpen, onPin }: {
  group: CompGroup; assets?: Assets; pinnedId: string | null; busy: boolean; fit?: Fit; fitMatch?: ItemStartMatch; fitNote?: string; eager: boolean; rankedTier?: boolean;
  onOpen: (comp: Comp) => void; onPin: (id: string) => void;
}) {
  const comp = group.comp;
  const pinned = pinnedId === comp.id;
  const featured = carries(comp);
  const traits = traitRows(comp, assets).slice(0, 4);
  const boardUnits = comp.units.some(unit => unit.board_index != null && unit.board_index < 28)
    ? syncBeachPopInstruments(comp.units, assets)
    : comp.units;
  const hasMeta = Boolean(comp.style || difficultyLabel(comp.difficulty) || group.variants.length > 1);
  const isExperimental = comp.source === "Experimental";
  const indirectTarget = fitMatch && fitMatch.target !== fitMatch.item ? fitMatch.target : undefined;

  return <article className="tft-card" data-pinned={pinned} data-tft-group={group.comp.id} data-fit={fit} onClick={() => onOpen(comp)}>
    <div className="tft-card-stage" data-covered={featured.length > 0}>
      <NearViewport className="tft-card-board" eager={eager}>
        <OverviewBoard units={boardUnits} assets={assets} id={comp.id} />
        <CarryLayer units={featured} assets={assets} />
      </NearViewport>
      <Tooltip label={pinned ? "Pinned for next game" : "Show in the in-game overlay"}>
        <Button type="button" variant="ghost" className="tft-button tft-card-pin"
          aria-pressed={pinned} aria-disabled={busy}
          aria-label={pinned ? `Unpin ${comp.name}` : `Pin ${comp.name}`}
          onClick={event => { event.stopPropagation(); if (!busy) onPin(comp.id); }}>
          <Pin size={16} aria-hidden />
        </Button>
      </Tooltip>
    </div>
    <div className="tft-card-footer">
      <div className="tft-card-info">
        <div className="tft-card-title">
          <h3>
            {rankedTier && <RankedTier comp={comp} />}
            <Tooltip label={comp.name}><Button variant="ghost" className="tft-button tft-open-card" type="button"><span>{comp.name}</span></Button></Tooltip>
          </h3>
          {(isExperimental || comp.change) && <div className="tft-card-badges">
            {isExperimental && <span className="tft-exp-badge">Exp</span>}
            <CompChangeChip comp={comp} />
          </div>}
        </div>
        {hasMeta && <div className="tft-card-meta">
          <div className="tft-card-meta-left">
            {comp.style && <span className="tft-card-style"><RetryImg src={styleIcon(comp)} alt="" /><span>{caption(comp.style)}</span></span>}
            <VersionCount count={group.variants.length} />
          </div>
          <DifficultyChip difficulty={comp.difficulty} className="tft-card-diff" iconSize={14} />
        </div>}
        {traits.length > 0 && <div className="tft-traits tft-traits-compact">
          {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} assets={assets} />)}
        </div>}
      </div>
    </div>
    {fitNote && <div className="tft-card-match" data-fit={fit}>
      {fitMatch && <Art id={fitMatch.item} asset={assets?.items[fitMatch.item]} />}
      {indirectTarget && <>
        <span className="tft-card-match-arrow" aria-hidden>→</span>
        <Art id={indirectTarget} asset={assets?.items[indirectTarget]} />
      </>}
      <span className="tft-card-match-text">{fitNote}</span>
      {fitMatch?.alt && <span className="tft-alt-tag">Alt</span>}
      <span className="tft-card-match-tag">{fit === "best" ? "Best fit" : "Match"}</span>
    </div>}
  </article>;
}

function CompChip({ group, assets, fit, fitNote, fitAlt = false, pinned = false, rankedTier = false, onOpen }: { group: CompGroup; assets?: Assets; fit?: Fit; fitNote?: string; fitAlt?: boolean; pinned?: boolean; rankedTier?: boolean; onOpen: (comp: Comp) => void }) {
  const comp = group.comp;
  const main = comp.units.find(unit => unit.api_name === comp.main_champion) ?? carries(comp)[0] ?? comp.units[0];
  const planText = planLabel(comp);
  const note = fitNote ? (fitAlt ? `Alt build: ${fitNote}` : fitNote) : undefined;
  const tip = note ? `${comp.name}: ${note}` : comp.name;

  return <Tooltip label={tip}>
    <button type="button" className="tft-chip" data-tft-group={comp.id} data-fit={fit} data-pinned={pinned || undefined} onClick={() => onOpen(comp)}>
      {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
      <span className="tft-chip-copy">
        <span className="tft-chip-title">
          {rankedTier && <RankedTier comp={comp} />}
          <span className="tft-chip-name">{comp.name}</span>
          <CompChangeChip comp={comp} />
          {pinned && <span className="tft-chip-pin">
            <Pin size={13} aria-hidden />
            <span className="sr-only">Pinned</span>
          </span>}
        </span>
        {(planText || group.variants.length > 1 || fit === "best") && <span className="tft-chip-meta">
          {planText && <span className="tft-chip-style">
            <RetryImg src={styleIcon(comp)} alt="" />
            <span>{planText}</span>
          </span>}
          <VersionCount count={group.variants.length} />
          {fit === "best" && <span className="tft-chip-fit">Best fit</span>}
        </span>}
      </span>
    </button>
  </Tooltip>;
}

function CompSkeleton() {
  return <div role="status" aria-label="Loading TFT comps">
    <div className="tft-card-grid" aria-hidden>
      {Array.from({ length: 6 }, (_, index) => <Skeleton rows={1} height={290} key={index} label="Comp card" />)}
    </div>
  </div>;
}

export default function TftComps() {
  const root = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const returnBoardId = useRef<string | null>(null);
  const returnFocus = useRef<{ groupId: string; control: string | null } | null>(null);
  const transition = useRef<ViewTransition | null>(null);
  const queryClient = useQueryClient();
  const [source, setSource] = useState<Source>(storedSource);
  const [view, setView] = useState<OverviewView>(storedView);
  const [styles, setStyles] = useState<StyleFilter[]>([]);
  const [tierFilter, setTierFilter] = useState<Tier | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const listQuery = useQuery(compListOptions(source));
  const assetsQuery = useQuery(tftAssetsOptions());
  const { pinned, busy: pinBusy, error, setError, togglePin } = useTftPin();
  const [query, setQuery] = useState("");
  const [held, setHeld] = useState<Held>({});
  const [selected, setSelected] = useState<Comp | null>(null);
  const casitaList = queryClient.getQueryData<CompList>(["tft_comp_list", "La Casita"]);
  const casitaVersion = casitaList ? `${casitaList.set ?? ""}:${casitaList.fetched_at}` : undefined;
  const detailCache = useMemo(() => new Map<string, Promise<Comp | null>>(), [casitaVersion]);
  useEffect(() => {
    if (casitaVersion !== undefined) void queryClient.invalidateQueries({ queryKey: ["tft_comp_detail"] });
  }, [casitaVersion, queryClient]);
  const [detailSnapshot, setDetailSnapshot] = useState<{
    cache: typeof detailCache;
    comps: Record<string, Comp>;
    meta: Record<string, Omit<CompDetail, "data">>;
    errors: Record<string, FailureKind>;
  }>();
  const details = detailSnapshot?.cache === detailCache ? detailSnapshot.comps : noDetails;
  const detailMeta = detailSnapshot?.cache === detailCache ? detailSnapshot.meta : noDetailMeta;
  const detailErrors = detailSnapshot?.cache === detailCache ? detailSnapshot.errors : noDetailErrors;
  const [metaPositionsState, setMetaPositionsState] = useState<{ version?: number; positions: Record<string, Record<string, number>> }>({ positions: {} });
  const attemptedPositions = useRef<{ version?: number; ids: Set<string> }>({ ids: new Set() });
  const [positionRequest, setPositionRequest] = useState<{ version?: number; ids: string }>({ ids: "" });

  useEffect(() => () => transition.current?.skipTransition(), []);

  const switchGuideVersion = (next: Comp) => {
    transition.current?.skipTransition();
    setSelected(next);
  };

  function showComp(next: Comp | null) {
    const comp = next ?? selected;
    if (!comp) return;
    const scroller = root.current?.closest("main");
    const syncedPreviewId = !next && view === "strip" ? returnPreviewId(drawnGroups, previewId, comp.id) : previewId;
    const findBoard = (id: string) => root.current?.querySelector<HTMLElement>(`[data-tft-board="${CSS.escape(id)}"]`);
    const captureReturnFocus = () => {
      const node = root.current;
      if (!node) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const activeGroup = active?.closest<HTMLElement>("[data-tft-group]");
      const group = findBoard(comp.id)?.closest<HTMLElement>("[data-tft-group]")
        ?? node.querySelector<HTMLElement>('[data-tft-row][aria-expanded="true"]')?.closest<HTMLElement>("[data-tft-group]")
        ?? activeGroup;
      let control: string | null = null;
      if (active && group) {
        for (const selector of COMP_ORIGIN_SELECTORS) {
          const hit = active.closest<HTMLElement>(selector);
          if (hit && group.contains(hit)) { control = selector; break; }
        }
      }
      returnFocus.current = { groupId: group?.dataset.tftGroup ?? comp.id, control };
    };
    const findCompControl = (groupId: string) => {
      const node = root.current;
      if (!node) return null;
      const group = node.querySelector<HTMLElement>(`[data-tft-group="${CSS.escape(groupId)}"]`)
        ?? findBoard(comp.id)?.closest<HTMLElement>("[data-tft-group]");
      const pick = (selector: string) => {
        if (!group) return null;
        return group.matches(selector) ? group : group.querySelector<HTMLElement>(selector);
      };
      return pickCompControl(returnFocus.current?.control, pick)
        ?? node.querySelector<HTMLElement>(`[data-tft-row="${CSS.escape(groupId)}"]`);
    };
    const returnGroup = returnFocus.current?.groupId;
    const toBoardId = next ? next.id : view === "strip" ? syncedPreviewId ?? comp.id : returnGroup ?? comp.id;
    const update = () => {
      returnBoardId.current = next ? null : returnGroup ?? comp.id;
      flushSync(() => {
        if (!next && view === "strip" && syncedPreviewId !== previewId) setPreviewId(syncedPreviewId);
        setSelected(next);
      });
      if (scroller) scroller.scrollTop = next ? 0 : listScroll.current;
      const focus = next ? root.current?.querySelector<HTMLElement>("[data-tft-back]")
        : findCompControl(returnGroup ?? comp.id);
      focus?.focus({ preventScroll: true });
      if (!next) returnFocus.current = null;
    };
    if (next && !selected) {
      listScroll.current = scroller?.scrollTop ?? 0;
      captureReturnFocus();
    }

    transition.current?.skipTransition();
    const from = findBoard(comp.id);
    if ((!next && view === "compact") || !from || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      update();
      return;
    }

    if (document.startViewTransition) {
      from.style.viewTransitionName = "tft-comp-board";
      let to: HTMLElement | null | undefined;
      const flight = document.startViewTransition(() => {
        if (!root.current) return;
        update();
        to = findBoard(toBoardId);
        if (to) to.style.viewTransitionName = "tft-comp-board";
      });
      transition.current = flight;
      void flight.finished.finally(() => {
        from.style.viewTransitionName = "";
        if (to) to.style.viewTransitionName = "";
        if (transition.current === flight) transition.current = null;
      }).catch(() => {});
    } else {
      const before = from.getBoundingClientRect();
      update();
      const to = findBoard(toBoardId);
      const after = to?.getBoundingClientRect();
      if (after?.width && after.height) to?.animate([
        { opacity: 1, transformOrigin: "top left", transform: `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width}, ${before.height / after.height})` },
        { transformOrigin: "top left", transform: "none" },
      ], { duration: 260, easing: "cubic-bezier(.23, 1, .32, 1)" });
    }
  }

  const assets = assetsQuery.data ?? (assetsQuery.error ? null : undefined);
  const baseResult = listQuery.data ? recheckCompListSet(listQuery.data, assets?.set) : undefined;
  const result = baseResult
    ? (listQuery.error
      ? { ...baseResult, stale: true, failure: failureKindOf(listQuery.error) ?? baseResult.failure }
      : baseResult)
    : undefined;
  // Cooldown is enforced in Rust (fetch_bytes_with_cooldown); this only keeps Retry disabled in the UI.
  const retryWaitMs = useMemo(() => {
    if (listQuery.error && failureKindOf(listQuery.error) === "rate_limited") {
      return retryAfterMs(listQuery.error);
    }
    if (result?.failure === "rate_limited" && result.retry_after != null && result.retry_after > 0) {
      return Math.min(result.retry_after, 60) * 1000;
    }
    return 0;
  }, [listQuery.error, result?.failure, result?.retry_after]);
  const retryWaitKey = `${source}:${listQuery.errorUpdatedAt}:${listQuery.dataUpdatedAt}:${retryWaitMs}`;
  const [expiredWaitKey, setExpiredWaitKey] = useState("");
  useEffect(() => {
    if (retryWaitMs <= 0) return;
    const timer = setTimeout(() => setExpiredWaitKey(retryWaitKey), retryWaitMs);
    return () => clearTimeout(timer);
  }, [retryWaitMs, retryWaitKey]);
  const retryBlocked = retryWaitMs > 0 && expiredWaitKey !== retryWaitKey;
  const metaVersion = source === "MetaTFT" && result ? result.fetched_at : undefined;
  const metaPositions = metaPositionsState.version === metaVersion ? metaPositionsState.positions : EMPTY_META_POSITIONS;
  const search = plainQuery(query);
  const placed = useMemo(() => (result?.data ?? []).map(comp => {
    const resolved = details[comp.id] ?? comp;
    return resolved.source === "MetaTFT" ? applyBoardPositions(resolved, metaPositions[resolved.id]) : resolved;
  }), [result?.data, details, metaPositions]);
  // Filter before grouping so a search still hits every variant name, then collapse the matches.
  const groups = useMemo(() => compGroups(placed.filter(comp => {
    const catalog = assetsFor(comp, assets);
    if (styles.length) {
      const cost = catalog?.champion_costs[comp.main_champion ?? ""];
      if (!styleKeys(comp, cost).some(key => styles.includes(key))) return false;
    }
    return !search || searchRank(comp, search, catalog) !== null;
  })), [placed, styles, search, assets]);
  const selectedBase = selected ? details[selected.id] ?? selected : null;
  const selectedComp = selectedBase && selectedBase.source === "MetaTFT"
    ? applyBoardPositions(selectedBase, metaPositions[selectedBase.id])
    : selectedBase;
  const selectedDetailMeta = selectedComp ? detailMeta[selectedComp.id] : undefined;
  const selectedDetailError = selectedComp ? detailErrors[selectedComp.id] : undefined;
  const selectedAssets = selectedComp ? assetsFor(selectedComp, assets) : undefined;
  const age = result ? dataAge(result.fetched_at) : "";
  const tiered = isTieredSource(source);
  const orderedGroups = useMemo(
    () => tiered ? groups : sortExperimentalGroups(groups),
    [groups, tiered],
  );
  const holding = Object.keys(held).length > 0;
  const startFilter = useMemo(
    () => holding ? matchCompGroups(orderedGroups, held, comp => assetsFor(comp, assets)) : undefined,
    [holding, orderedGroups, held, assets],
  );
  const matchedGroups = startFilter ? startFilter.groups : orderedGroups;
  // A search is one list in relevance order; each row then carries its own tier.
  const visibleGroups = useMemo(
    () => search ? rankGroups(matchedGroups, search, comp => assetsFor(comp, assets), holding) : matchedGroups,
    [matchedGroups, search, assets, holding],
  );
  // Mirrors search-then-reconcile in reconcile_tier (src-tauri/src/overlay/render/tft/paint/comps.rs):
  // search first, then drop a tier selection that no visible comp carries.
  const tierFilterOptions = useMemo((): readonly Tier[] => tiered ? presentTiers(visibleGroups) : [], [visibleGroups, tiered]);
  const activeTier = tiered ? activeTierFilter(tierFilter, visibleGroups) : null;
  useEffect(() => {
    if (tierFilter && !activeTier) setTierFilter(null);
  }, [tierFilter, activeTier]);
  const shownGroups = useMemo(
    () => tiered ? tierFilterGroups(visibleGroups, activeTier) : visibleGroups,
    [visibleGroups, tiered, activeTier],
  );
  const tierRows = useMemo(() => tiered ? TIERS.map(tier => ({ tier, groups: tierGroups(shownGroups, tier) })) : [], [shownGroups, tiered]);
  const tiers = useMemo(() => tierRows.filter(row => row.groups.length > 0), [tierRows]);
  const showRail = tiered && tiers.length > 0 && view !== "strip";
  const drawnGroups = useMemo(() => drawnCompGroups(shownGroups, tiered, Boolean(search)), [shownGroups, tiered, search]);
  const preview = useMemo(() => previewSelection(drawnGroups, previewId), [drawnGroups, previewId]);
  const setNumber = result?.data.find(comp => comp.set != null)?.set;
  const finderAssets = assets && (setNumber == null || assets.set === setNumber) ? assets : undefined;
  const fits = startFilter?.fits;
  const fitCount = (level: Fit) => [...fits?.values() ?? []].filter(fit => fit === level).length;
  const used = fits ? visibleGroups.length : 0;
  const noteFor = (comp: Comp) => {
    const hit = startFilter?.matches.get(comp.id);
    return hit ? itemStartNote(hit, assetsFor(comp, assets)) : undefined;
  };

  const getDetail = useCallback((id: string, force = false, set?: number | null) => {
    const resolvedSet = set ?? casitaList?.data.find(comp => comp.id === id)?.set ?? null;
    if (force) {
      detailCache.delete(id);
    } else {
      const pending = detailCache.get(id);
      if (pending) return pending;
    }
    const request = queryClient.fetchQuery<CompDetail | null>({
      queryKey: ["tft_comp_detail", casitaVersion ?? "", resolvedSet ?? "", id],
      queryFn: () => invoke<CompDetail | null>("tft_comp_detail", { id, set: resolvedSet }),
      staleTime: force ? 0 : freshFor,
      retry: false,
    }).then(next => {
      if (!next) {
        detailCache.delete(id);
        return null;
      }
      const { data, ...meta } = next;
      setDetailSnapshot(previous => {
        const comps = previous?.cache === detailCache ? previous.comps : noDetails;
        const metas = previous?.cache === detailCache ? previous.meta : noDetailMeta;
        const errors = previous?.cache === detailCache ? previous.errors : noDetailErrors;
        const nextErrors = { ...errors };
        delete nextErrors[id];
        return { cache: detailCache, comps, meta: { ...metas, [id]: meta }, errors: nextErrors };
      });
      return data;
    }, reason => {
      detailCache.delete(id);
      const kind = failureKindOf(reason) ?? "offline";
      setDetailSnapshot(previous => {
        const comps = previous?.cache === detailCache ? previous.comps : noDetails;
        const metas = previous?.cache === detailCache ? previous.meta : noDetailMeta;
        const errors = previous?.cache === detailCache ? previous.errors : noDetailErrors;
        return { cache: detailCache, comps, meta: metas, errors: { ...errors, [id]: kind } };
      });
      throw reason;
    });
    detailCache.set(id, request);
    return request;
  }, [casitaList, casitaVersion, detailCache, queryClient]);

  const publishDetails = useCallback((next: Comp[], replace = false) => {
    setDetailSnapshot(previous => {
      const comps = previous?.cache === detailCache ? previous.comps : noDetails;
      const meta = previous?.cache === detailCache ? previous.meta : noDetailMeta;
      const errors = previous?.cache === detailCache ? previous.errors : noDetailErrors;
      const updated = mergeDetailMap(comps, next, replace);
      if (!updated) return previous;
      return { cache: detailCache, meta, errors, comps: updated };
    });
  }, [detailCache]);

  useEffect(() => {
    if (!selected || selected.source !== "La Casita" || details[selected.id]) return;
    let active = true;
    void getDetail(selected.id, false, selected.set).then(
      next => { if (active && next) publishDetails([next]); },
      () => {},
    );
    return () => { active = false; };
  }, [selected, details, getDetail, publishDetails]);

  // La Casita's tier list lacks items, stars and cells, so the overview needs every comp page too.
  const casitaIds = source === "La Casita" && result && !result.stale ? result.data.map(comp => comp.id).join(",") : "";
  useEffect(() => {
    if (!casitaIds) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let batch: Comp[] = [];
    let delay = 32;
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      delay = 150;
      const next = batch;
      batch = [];
      if (active && next.length) startTransition(() => publishDetails(next));
    };
    void fillDetails(casitaIds.split(","), getDetail, next => {
      batch.push(next);
      timer ??= setTimeout(flush, delay);
    }, () => active).then(flush);
    return () => { active = false; clearTimeout(timer); };
  }, [casitaIds, getDetail, publishDetails]);

  const visibleMetaIds: string[] = [];
  if (selectedComp?.source === "MetaTFT") {
    if (selectedComp.units.every(unit => unit.board_index == null)) visibleMetaIds.push(selectedComp.id);
  } else if ((view === "cards" || view === "strip") && source === "MetaTFT") {
    visibleMetaIds.push(...unplacedIds(tiers.flatMap(row => row.groups)));
  }
  const missingPositionsKey = visibleMetaIds.join(",");
  const positionIds = positionRequest.version === metaVersion ? positionRequest.ids : "";
  const positionsQuery = useQuery({
    queryKey: ["tft_meta_positions", metaVersion ?? 0, positionIds],
    queryFn: () => invoke<Record<string, Record<string, number>>>("tft_meta_positions", { ids: positionIds.split(",") }),
    enabled: Boolean(positionIds),
    staleTime: freshFor,
    retry: false,
  });
  useEffect(() => {
    const fetched = positionsQuery.data;
    if (!fetched || !Object.keys(fetched).length) return;
    setMetaPositionsState(prev => ({
      version: metaVersion,
      positions: { ...(prev.version === metaVersion ? prev.positions : {}), ...fetched },
    }));
  }, [positionsQuery.data, metaVersion]);
  useEffect(() => {
    if (positionsQuery.isFetching) return;
    if (attemptedPositions.current.version !== metaVersion) attemptedPositions.current = { version: metaVersion, ids: new Set() };
    const ids = missingPositionsKey
      ? missingPositionsKey.split(",").filter(id => !attemptedPositions.current.ids.has(id)).slice(0, 24)
      : [];
    if (!ids.length) {
      if (positionRequest.ids) setPositionRequest({ version: metaVersion, ids: "" });
      return;
    }
    ids.forEach(id => attemptedPositions.current.ids.add(id));
    setPositionRequest({ version: metaVersion, ids: ids.join(",") });
  }, [missingPositionsKey, metaVersion, metaPositions, positionsQuery.isFetching, positionsQuery.data, positionsQuery.error, positionRequest.version, positionRequest.ids]);

  useEffect(() => {
    const node = root.current;
    if (!node || selected) return;
    const align = () => {
      // Custom properties stay as clamp(); measure the same inset the page lattice uses.
      const probe = document.createElement("div");
      probe.style.cssText = "position:absolute;left:calc(var(--tft-bleed-x) * -1);top:calc(var(--tft-bleed-top) * -1);width:0;height:0";
      node.appendChild(probe);
      const origin = probe.getBoundingClientRect();
      const positions = Array.from(node.querySelectorAll<HTMLElement>(".tft-tier-tint"), tint => ({
        tint, box: tint.getBoundingClientRect(),
      }));
      probe.remove();
      for (const { tint, box } of positions) {
        tint.style.setProperty("--tft-lattice-x", `${origin.left - box.left}px`);
        tint.style.setProperty("--tft-lattice-y", `${origin.top - box.top}px`);
      }
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(node);
    window.addEventListener("resize", align);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [selected, view, source, query, styles, result]);

  const hasFilter = Boolean(search || styles.length || holding || activeTier);
  const pickSource = (value: Source) => {
    setSource(value); setStyles([]); setTierFilter(null); setError(""); writeStored(SOURCE_KEY, value);
  };
  const pickView = (value: OverviewView) => { setView(value); writeStored(VIEW_KEY, value); };

  const anchorScroll = (groupId: string, apply: () => void) => {
    const scroller = root.current?.closest("main");
    const rowBefore = root.current?.querySelector<HTMLElement>(`[data-tft-group="${CSS.escape(groupId)}"]`);
    const topBefore = scroller && rowBefore ? rowBefore.getBoundingClientRect().top : null;
    flushSync(apply);
    if (scroller && topBefore != null) {
      const rowAfter = root.current?.querySelector<HTMLElement>(`[data-tft-group="${CSS.escape(groupId)}"]`);
      if (rowAfter) {
        const delta = rowAfter.getBoundingClientRect().top - topBefore;
        if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
      }
    }
  };

  const toggleStrip = (group: CompGroup) => {
    const isClosing = preview?.group.comp.id === group.comp.id;
    anchorScroll(group.comp.id, () => setPreviewId(isClosing ? CLOSED_PREVIEW : group.comp.id));
    root.current?.querySelector<HTMLElement>(`[data-tft-row="${CSS.escape(group.comp.id)}"]`)?.focus({ preventScroll: true });
  };

  const pickStripVersion = (group: CompGroup, next: Comp) => {
    anchorScroll(group.comp.id, () => setPreviewId(next.id));
  };

  const handleStripKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-tft-row]");
    if (!row) return;
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-tft-row]"))
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return Math.abs(ar.top - br.top) > 1 ? ar.top - br.top : ar.left - br.left;
      });
    const currentIndex = rows.indexOf(row);
    if (currentIndex < 0 || !rows.length) return;
    let nextIndex = currentIndex;
    if (event.key === "ArrowDown") nextIndex = Math.min(rows.length - 1, currentIndex + 1);
    else if (event.key === "ArrowUp") nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = rows.length - 1;
    event.preventDefault();
    rows[nextIndex]?.focus();
  };

  const topFitScore = useMemo(
    () => startFilter ? Math.max(0, ...[...startFilter.matches.values()].map(hit => hit.score)) : 0,
    [startFilter],
  );
  const stripRow = (group: CompGroup) => {
    const activeComp = preview?.group.comp.id === group.comp.id ? preview.comp : undefined;
    const shownComp = activeComp ?? group.comp;
    const shownCatalog = assetsFor(shownComp, assets);
    const shownFit = activeComp
      ? versionFit(activeComp, held, shownCatalog, topFitScore)
      : { fit: fits?.get(group.comp.id), match: startFilter?.matches.get(group.comp.id) };
    return <TftStripRow key={group.comp.id} group={group}
      activeComp={activeComp}
      main={activeComp && mainVersion(activeComp, placed)}
      assets={shownCatalog}
      fit={shownFit.fit}
      fitNote={shownFit.match ? itemStartNote(shownFit.match, shownCatalog) : undefined}
      fitAlt={shownFit.match?.alt ?? false}
      pinnedId={pinned} busy={pinBusy} onPin={id => void togglePin(id)}
      rankedTier={Boolean(search) && tiered}
      showTier={tiered}
      expanded={activeComp !== undefined}
      onToggle={toggleStrip}
      onPickVersion={pickStripVersion}
      onOpen={showComp} />;
  };

  return <div className="tft-comps" ref={root} data-view={view}>
    {!selectedComp && <>
      <PageHeader title="Comps" actions={
        <div className="tft-sources" role="group" aria-label="Comp source">
          {SOURCES.map(value => <button key={value} type="button" className="tft-source-chip" aria-pressed={value === source} onClick={() => pickSource(value)}>
            <RetryImg src={SOURCE_ICONS[value]} alt="" />
            {value}
          </button>)}
        </div>
      } />
      <div className="tft-filter-row">
        <SearchField wrapperClassName="tft-search" aria-label="Search comps, units, traits" placeholder="Find comp, unit or trait"
          value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} clearOnEscape />
        <div className="tft-well" role="group" aria-label="Play style">
          {STYLE_FILTERS.map(filter => <Tooltip key={filter.id} label={filter.hint}>
            <button type="button" className="tft-glyph" aria-pressed={styles.includes(filter.id)} aria-label={filter.label}
              onClick={() => setStyles(current => current.includes(filter.id) ? current.filter(id => id !== filter.id) : [...current, filter.id])}>
              <RetryImg src={STYLE_ICONS[filter.icon]} alt="" />
              <b>{filter.mark}</b>
            </button>
          </Tooltip>)}
        </div>
        {finderAssets && <TftComponentFinder assets={finderAssets} comps={placed} held={held} onChange={setHeld} />}
        {tiered && <TierFilter value={activeTier} options={tierFilterOptions} source={source} onChange={setTierFilter} />}
      </div>
      <div className="tft-meta tft-chrome-meta">
        {setNumber != null && <span className="tft-set">Set {setNumber}</span>}
        {result && !result.stale && <p className="tft-updated">{compListAgeLabel(result)}</p>}
        {fits && <p className="tft-updated tft-finder-summary" role="status">{used} of {groups.length} comps use what you hold{used > 0 && `, ${fitCount("best")} best ${fitCount("best") === 1 ? "fit" : "fits"}`}</p>}
        <ViewToggle view={view} onPick={pickView} />
      </div>
    </>}
    {result?.stale && <Notice tone="warn" action={
      <Button type="button" variant="outline" className="tft-button" disabled={retryBlocked} onClick={() => {
        void listQuery.refetch();
        void assetsQuery.refetch();
      }}>Retry</Button>
    }>{result.old_set && result.set != null && !result.failure
      ? `Showing saved Set ${result.set} comps from ${age}.`
      : `${failureCopy(source, result.failure)}. ${result.old_set && result.set != null ? `Showing saved Set ${result.set} comps from ${age}.` : `Showing comps from ${age}.`}`}</Notice>}
    {assets === null && !!result?.data.length && <Notice tone="warn">TFT art and trait data are unavailable.</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {selectedComp ? <TftCompDetail comp={selectedComp} assets={selectedAssets}
      traits={traitRows(selectedComp, selectedAssets)} variants={relatedComps(selectedComp, placed)}
      detailNotice={selectedComp.source === "La Casita" && (selectedDetailMeta?.stale || selectedDetailError)
        ? <Notice tone="warn" action={
          <Button type="button" variant="outline" className="tft-button" onClick={() => {
            void getDetail(selectedComp.id, true, selectedComp.set).then(next => { if (next) publishDetails([next], true); }, () => {});
          }}>Retry</Button>
        }>{selectedDetailMeta?.stale
          ? `Board saved from ${dataAge(selectedDetailMeta.fetched_at)}. ${failureCopy("La Casita", selectedDetailMeta.failure)}.`
          : `Detailed board unavailable (${failureCopy("La Casita", selectedDetailError)}). Showing the list roster.`}</Notice>
        : undefined}
      onOpen={showComp} onSwitchVersion={switchGuideVersion} onBack={() => showComp(null)} onError={setError}
      pin={<PinButton pinned={pinned === selectedComp.id} busy={pinBusy} onPin={() => void togglePin(selectedComp.id)} />} />
      : listQuery.isPending && !result ? <CompSkeleton />
      : !result ? <Notice action={
        <Button type="button" variant="outline" className="tft-button" disabled={retryBlocked} onClick={() => {
          void listQuery.refetch();
          void assetsQuery.refetch();
        }}>Retry</Button>
      }>{failureCopy(source, failureKindOf(listQuery.error))}. Retry or choose another source.</Notice>
      : shownGroups.length === 0 ? <EmptyState
        title={hasFilter ? "No matching comps" : source === "Experimental" ? "No experimental comps yet" : "No comps available"}
        icon={<CompsIcon />}
      >{hasFilter
        ? "Try clearing a filter, held item, or search term."
        : source === "Experimental"
          ? "Off-meta comps will appear here as they are discovered."
          : `${source} has no comps listed${setNumber != null ? ` for Set ${setNumber}` : ""}.`}</EmptyState>
      : !tiered || search ? (
        view === "strip" ? <div className="tft-strip-main" onKeyDown={handleStripKeyDown}>
          <section className="tft-strip-list" aria-label="Comps">
            {shownGroups.map(stripRow)}
          </section>
        </div>
        : <div className="tft-layout"><div className="tft-lists">
          {view === "compact" ? <div className="tft-chip-row">
            {shownGroups.map(group => <CompChip key={group.comp.id} group={group} rankedTier={tiered}
              pinned={group.variants.some(variant => variant.id === pinned)}
              assets={assetsFor(group.comp, assets)} fit={fits?.get(group.comp.id)} fitNote={noteFor(group.comp)}
              fitAlt={startFilter?.matches.get(group.comp.id)?.alt ?? false} onOpen={showComp} />)}
          </div> : <div className="tft-card-grid">
            {shownGroups.map((group, index) => <CompCard key={group.comp.id} group={group} rankedTier={tiered}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              fitMatch={startFilter?.matches.get(group.comp.id)}
              fitNote={noteFor(group.comp)}
              eager={index < 3 || group.comp.id === returnBoardId.current}
              pinnedId={pinned} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div>}
        </div></div>
      ) : view === "strip" ? <div className="tft-strip-main" onKeyDown={handleStripKeyDown}>
        {tiers.map(({ tier, groups: rows }) => {
          const label = tierLabel(tier, source);
          return <section className="tft-tier tft-strip-section" data-tier={tier} key={tier} id={tierSectionId(tier)} tabIndex={-1} aria-labelledby={`tft-tier-${tier}`}>
            <header className="tft-strip-tier-head">
              <Tooltip label={label}>
                <span className="tft-strip-tier-letter" data-tier={tier} aria-hidden="true">{tier}</span>
              </Tooltip>
              <h2 id={`tft-tier-${tier}`} className={tier === "X" ? "tft-strip-tier-label is-named" : "tft-strip-tier-label"}>{label}</h2>
            </header>
            <div className="tft-strip-list" id={`tft-strip-${tier}`}>
              {rows.map(stripRow)}
            </div>
          </section>;
        })}
      </div>
      : <div className="tft-layout" data-rail={showRail || undefined}><div className="tft-lists">{tiers.map(({ tier, groups: rows }) => {
        const label = tierLabel(tier, source);
        if (view === "compact") {
          return <section className="tft-tier tft-strip-section tft-compact-section" data-tier={tier} key={tier} id={tierSectionId(tier)} tabIndex={-1} aria-labelledby={`tft-tier-${tier}`}>
            <header className="tft-strip-tier-head">
              <Tooltip label={label}>
                <span className="tft-strip-tier-letter" data-tier={tier} aria-hidden="true">{tier}</span>
              </Tooltip>
              <h2 id={`tft-tier-${tier}`} className={tier === "X" ? "tft-strip-tier-label is-named" : "tft-strip-tier-label"}>{label}</h2>
            </header>
            <div className="tft-chip-row">
              {rows.map(group => <CompChip key={group.comp.id} group={group}
                pinned={group.variants.some(variant => variant.id === pinned)}
                assets={assetsFor(group.comp, assets)} fit={fits?.get(group.comp.id)} fitNote={noteFor(group.comp)}
                fitAlt={startFilter?.matches.get(group.comp.id)?.alt ?? false} onOpen={showComp} />)}
            </div>
          </section>;
        }
        return <section className="tft-tier" data-tier={tier} key={tier} id={tierSectionId(tier)} tabIndex={-1} aria-labelledby={`tft-tier-${tier}`}>
          <div className="tft-tier-tint" aria-hidden />
          <header className="tft-tier-heading"><TierCrest tier={tier} /><h2 id={`tft-tier-${tier}`}>{label}</h2></header>
          <div className="tft-card-grid" id={`tft-grid-${tier}`}>
            {rows.map((group, index) => <CompCard key={group.comp.id} group={group}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              fitMatch={startFilter?.matches.get(group.comp.id)}
              fitNote={noteFor(group.comp)}
              eager={(tiers[0]?.tier === tier && index < 3) || group.comp.id === returnBoardId.current}
              pinnedId={pinned} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div>
        </section>;
      })}</div>
        {showRail && <TftTierRail tiers={tiers} source={source} fits={fits} assets={assets ?? undefined} />}
      </div>}
  </div>;
}
