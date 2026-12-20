import { invoke } from "@tauri-apps/api/core";
import { Pin } from "lucide-react";
import { Popover } from "radix-ui";
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, ChevronRight, LayoutGrid, List, PanelRightOpen } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { onRetryClear } from "../../lib/retry";
import { useRetry } from "../../lib/retryReact";
import { NearViewport } from "../NearViewport";
import { PageHeader } from "../ui/PageHeader";
import { RetryImg } from "../ui/RetryImg";
import { Tooltip } from "../ui/Tooltip";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { CompsIcon } from "../ui/icons";
import { Art, Board, CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { CompPreview } from "./TftCompPreview";
import { DifficultyChip, PinButton, TftCompDetail } from "./TftCompDetail";
import { CompChangeChip, RankedTier, TftStripRow, VariantDiffChips } from "./TftStripRow";
import { TftTierRail, tierSectionId } from "./TftTierRail";
import { COMP_ORIGIN_SELECTORS, pickCompControl } from "./compFocus";
import { TftComponentFinder } from "./TftComponentFinder";
import { loadBambooGuide } from "./tftGuideData";
import { useTftPin } from "./useTftPin";
import {
  applyBoardPositions, activeTierFilter, caption, carries, compGroups, dataAge, difficultyLabel, fillDetails, isTieredSource, itemStartNote, matchCompGroups, plainQuery, presentTiers, previewSelection, rankGroups, readStored, relatedComps, searchRank, sortExperimentalGroups, SOURCE_ICONS, SOURCES, STYLE_FILTERS, STYLE_ICONS, styleIcon, styleKeys, syncBeachPopInstruments, tierFilterGroups, tierGroup, tierGroups, tierLabel, TIERS, traitRows, unplacedIds, writeStored,
  type Assets, type Comp, type CompGroup, type CompList, type Fit, type Held, type ItemStartMatch, type OverviewView, type Source, type StyleFilter, type Tier,
} from "./model";
import "./tft-comps.css";

type LoadState = { source: Source; result?: CompList };
type CacheEntry<T> = { value?: T; checkedAt?: number; pending?: Promise<T> };
const assetsCache: CacheEntry<Assets> = {};
const compLists = new Map(SOURCES.map(source => [source, {} as CacheEntry<CompList>]));
const noDetails: Record<string, Comp> = {};
const CACHE_RECHECK_MS = 60_000;

function refreshCached<T>(entry: CacheEntry<T>, request: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  if (entry.pending) return entry.pending;
  if (entry.value && entry.checkedAt && Date.now() - entry.checkedAt < CACHE_RECHECK_MS) return Promise.resolve(entry.value);
  entry.pending = request().then(value => {
    if (!keep(value)) {
      entry.checkedAt = undefined;
      throw new Error("Empty response");
    }
    entry.value = value;
    entry.checkedAt = Date.now();
    return value;
  }).finally(() => { entry.pending = undefined; });
  return entry.pending;
}

onRetryClear(() => {
  // Keep any active promise: a second fetch would let the older response
  // overwrite the newer one when it resolves.
  assetsCache.value = undefined;
  assetsCache.checkedAt = undefined;
  for (const entry of compLists.values()) {
    entry.value = undefined;
    entry.checkedAt = undefined;
  }
});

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
  return refreshCached(compLists.get(source)!, () => invoke<CompList>("tft_comp_list", { source }), value => value.data.length > 0);
}

function loadAssets() {
  return refreshCached(assetsCache, () => invoke<Assets>("tft_assets"), value => Object.keys(value.champions).length > 0);
}

export function prefetchTftComps() {
  void loadCompList(storedSource()).catch(() => {});
  void loadAssets().catch(() => {});
  // Ready before a comp opens, so its "Items and tips" tab doesn't pop in and push the board down.
  void loadBambooGuide().catch(() => {});
}

function storedView(): OverviewView {
  const saved = readStored(VIEW_KEY);
  return saved === "cards" || saved === "strip" || saved === "compact" ? saved : "compact";
}

const VIEW_OPTIONS = [
  { id: "cards", label: "Cards", Icon: LayoutGrid },
  { id: "compact", label: "Compact", Icon: List },
  { id: "strip", label: "Strip", Icon: PanelRightOpen },
] as const;

const VIEW_HINTS: Record<OverviewView, string | null> = {
  cards: "Hover or focus a card to reveal its board",
  compact: null,
  strip: "Select a comp to preview its board",
};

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

function VariantPopover({ group, assets, activeId, showTier = true, onPick }: { group: CompGroup; assets?: Assets; activeId: string; showTier?: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const extra = group.variants.length - 1;
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <button type="button" className="tft-more" onClick={event => event.stopPropagation()}>
        +{extra}<span className="pn-sr"> {extra === 1 ? "variant" : "variants"}</span>
        <ChevronDown size={12} aria-hidden />
      </button>
    </Popover.Trigger>
    <Popover.Portal><Popover.Content className="fa-picker-popover tft-var-popover" align="start" sideOffset={6} collisionPadding={12}
      aria-label={`${group.comp.name} variants`} onClick={event => event.stopPropagation()}>
      {group.variants.map(variant => {
        const vTier = tierGroup(variant);
        return <button key={variant.id} type="button" className="tft-var-row" data-tier={showTier ? vTier : undefined} aria-pressed={variant.id === activeId}
          onClick={() => { onPick(variant.id); setOpen(false); }}>
          {showTier && <i aria-label={tierLabel(vTier, variant.source)}>{vTier}</i>}
          <span>{variant.name}</span>
          <span className="tft-var-carries" aria-hidden>
            {carries(variant).map(unit => <b key={unit.api_name}
              style={{ "--tft-cost": `var(--ui-tft-cost-${assets?.champion_costs[unit.api_name]}, var(--ui-text-3))` } as CSSProperties}>
              <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
            </b>)}
          </span>
        </button>;
      })}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}

function CompCard({ group, assets, pinnedId, busy, fit, fitMatch, fitNote, eager, showTier = true, rankedTier = false, onOpen, onPin }: {
  group: CompGroup; assets?: Assets; pinnedId: string | null; busy: boolean; fit?: Fit; fitMatch?: ItemStartMatch; fitNote?: string; eager: boolean; showTier?: boolean; rankedTier?: boolean;
  onOpen: (comp: Comp) => void; onPin: (id: string) => void;
}) {
  const [activeId, setActiveId] = useState(group.comp.id);
  const comp = group.variants.find(variant => variant.id === activeId) ?? group.comp;
  const pinned = pinnedId === comp.id;
  const featured = carries(comp);
  const traits = traitRows(comp, assets).slice(0, 4);
  const extra = group.variants.length - 1;
  const boardUnits = comp.units.some(unit => unit.board_index != null && unit.board_index < 28)
    ? syncBeachPopInstruments(comp.units, assets)
    : comp.units;
  const hasMeta = Boolean(comp.style || difficultyLabel(comp.difficulty));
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
          onClick={event => { event.stopPropagation(); if (!busy) onPin(comp.id); }}>
          <Pin size={13} aria-hidden />{pinned ? "Pinned" : "Pin"}
        </Button>
      </Tooltip>
    </div>
    <div className="tft-card-footer">
      <div className="tft-card-info">
        <div className="tft-card-title">
          <h3>
            {rankedTier && <RankedTier comp={comp} />}
            <Tooltip label={comp.name}><Button variant="ghost" className="tft-button tft-open-card" type="button"><span>{comp.name}</span></Button></Tooltip>
            {extra > 0 && <VariantPopover group={group} assets={assets} activeId={comp.id} showTier={showTier} onPick={setActiveId} />}
          </h3>
          {(isExperimental || comp.change) && <div className="tft-card-badges">
            {isExperimental && <span className="tft-exp-badge">Exp</span>}
            <CompChangeChip comp={comp} />
          </div>}
        </div>
        {hasMeta && <div className="tft-card-meta">
          {comp.style ? <span className="tft-card-style"><RetryImg src={styleIcon(comp)} alt="" />{caption(comp.style)}</span> : <span />}
          <DifficultyChip difficulty={comp.difficulty} className="tft-card-diff" iconSize={14} />
        </div>}
        {traits.length > 0 && <div className="tft-traits tft-traits-compact">
          {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} assets={assets} />)}
        </div>}
      </div>
    </div>
    {fitNote && <div className="tft-card-match">
      {fitMatch && <Art id={fitMatch.item} asset={assets?.items[fitMatch.item]} />}
      {indirectTarget && <>
        <span className="tft-card-match-arrow" aria-hidden>→</span>
        <Art id={indirectTarget} asset={assets?.items[indirectTarget]} />
      </>}
      <span className="tft-card-match-text">{fitNote}</span>
      {fitMatch?.alt && <span className="tft-alt-tag">Alt</span>}
      <span className="tft-card-match-tag">Match</span>
    </div>}
  </article>;
}

function CompChip({ group, assets, fit, fitNote, fitAlt = false, showTier = true, onOpen }: { group: CompGroup; assets?: Assets; fit?: Fit; fitNote?: string; fitAlt?: boolean; showTier?: boolean; onOpen: (comp: Comp) => void }) {
  const [open, setOpen] = useState(false);
  const comp = group.comp;
  const main = comp.units.find(unit => unit.api_name === comp.main_champion) ?? carries(comp)[0] ?? comp.units[0];
  const tier = tierGroup(comp);
  const extraVariants = group.variants.filter(variant => variant.id !== comp.id);
  const tip = fitNote ? (fitAlt ? `Alt build: ${fitNote}` : fitNote) : undefined;

  if (extraVariants.length === 0) {
    const button = <button type="button" className="tft-chip" data-tft-group={comp.id} data-fit={fit} onClick={() => onOpen(comp)}>
      {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
      <span className="tft-chip-name">{comp.name}</span>
      <CompChangeChip comp={comp} />
      {showTier && <i data-tier={tier} aria-label={tierLabel(tier, comp.source)}>{tier}</i>}
    </button>;
    return tip ? <Tooltip label={tip}>{button}</Tooltip> : button;
  }

  const leadButton = <button type="button" className="tft-chip tft-chip-lead" onClick={() => onOpen(comp)}>
    {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
    <span className="tft-chip-name">{comp.name}</span>
    <CompChangeChip comp={comp} />
    {showTier && <i data-tier={tier} aria-label={tierLabel(tier, comp.source)}>{tier}</i>}
  </button>;

  return <div className="tft-chip-family" data-open={open || undefined} data-tft-group={comp.id} data-fit={fit}>
    <div className="tft-chip-split">
      {tip ? <Tooltip label={tip}>{leadButton}</Tooltip> : leadButton}
      <button type="button" className="tft-chip-var-btn" aria-expanded={open}
        aria-label={open ? "Hide variants" : `Show ${extraVariants.length} ${extraVariants.length === 1 ? "variant" : "variants"}`}
        onClick={() => setOpen(value => !value)}>
        <span>+{extraVariants.length}</span>
        <ChevronDown size={11} aria-hidden />
      </button>
    </div>
    {open && <div className="tft-chip-variants" role="group" aria-label={`${comp.name} variants`}>
      {extraVariants.map(variant => {
        const vTier = tierGroup(variant);
        return <button key={variant.id} type="button" className="tft-chip-sub" data-tier={showTier ? vTier : undefined} onClick={() => onOpen(variant)}>
          {showTier && <i data-tier={vTier} aria-label={tierLabel(vTier, variant.source)}>{vTier}</i>}
          <span className="tft-chip-sub-body">
            <span className="tft-chip-sub-name">{variant.name}</span>
            <VariantDiffChips base={comp} variant={variant} assets={assets} />
          </span>
          <ChevronRight size={13} aria-hidden />
        </button>;
      })}
    </div>}
  </div>;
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
  const [source, setSource] = useState<Source>(storedSource);
  const listSource = useDeferredValue(source);
  const [view, setView] = useState<OverviewView>(storedView);
  const [styles, setStyles] = useState<StyleFilter[]>([]);
  const [tierFilter, setTierFilter] = useState<Tier | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [load, setLoad] = useState<LoadState>();
  const [assets, setAssets] = useState<Assets | null | undefined>(() => assetsCache.value);
  const listRetry = useRetry();
  const assetsRetry = useRetry();
  const { pinned, busy: pinBusy, error, setError, togglePin } = useTftPin();
  const [query, setQuery] = useState("");
  const [held, setHeld] = useState<Held>({});
  const [selected, setSelected] = useState<Comp | null>(null);
  const casitaVersion = compLists.get("La Casita")?.value?.fetched_at;
  const detailCache = useMemo(() => new Map<string, Promise<Comp | null>>(), [casitaVersion]);
  const [detailSnapshot, setDetailSnapshot] = useState<{ cache: typeof detailCache; comps: Record<string, Comp> }>();
  const details = detailSnapshot?.cache === detailCache ? detailSnapshot.comps : noDetails;
  const [metaPositions, setMetaPositions] = useState<Record<string, Record<string, number>>>({});
  const requestedPositions = useRef(new Set<string>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    requestedPositions.current.clear();
  }, [listRetry.tick]);

  useEffect(() => {
    let active = true;
    void loadCompList(source).then(
      result => {
        listRetry.settled();
        if (active) setLoad(previous => previous?.source === source && previous.result === result ? previous : { source, result });
      },
      () => {
        listRetry.retry(source);
        const cached = compLists.get(source)?.value;
        if (active) setLoad({ source, result: cached && { ...cached, stale: true } });
      },
    );
    return () => { active = false; };
  }, [source, listRetry.tick]);

  useEffect(() => {
    let active = true;
    void loadAssets().then(
      result => { assetsRetry.settled(); if (active) setAssets(result); },
      () => { assetsRetry.retry("assets"); if (active) setAssets(assetsCache.value ?? null); },
    );
    return () => { active = false; };
  }, [assetsRetry.tick]);

  useEffect(() => () => transition.current?.skipTransition(), []);

  function showComp(next: Comp | null) {
    const comp = next ?? selected;
    if (!comp) return;
    const scroller = root.current?.closest("main");
    const findBoard = () => root.current?.querySelector<HTMLElement>(`[data-tft-board="${CSS.escape(comp.id)}"]`);
    const captureReturnFocus = () => {
      const node = root.current;
      if (!node) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const activeGroup = active?.closest<HTMLElement>("[data-tft-group]");
      const group = findBoard()?.closest<HTMLElement>("[data-tft-group]")
        ?? node.querySelector<HTMLElement>('[data-tft-row][aria-selected="true"]')?.closest<HTMLElement>("[data-tft-group]")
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
        ?? findBoard()?.closest<HTMLElement>("[data-tft-group]");
      const pick = (selector: string) => {
        if (!group) return null;
        return group.matches(selector) ? group : group.querySelector<HTMLElement>(selector);
      };
      return pickCompControl(returnFocus.current?.control, pick)
        ?? node.querySelector<HTMLElement>(`[data-tft-row="${CSS.escape(groupId)}"]`);
    };
    const update = () => {
      const returnGroup = returnFocus.current?.groupId;
      returnBoardId.current = next ? null : returnGroup ?? comp.id;
      flushSync(() => setSelected(next));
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
    const from = findBoard();
    if (!from || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      update();
      return;
    }

    if (document.startViewTransition) {
      from.style.viewTransitionName = "tft-comp-board";
      let to: HTMLElement | null | undefined;
      const flight = document.startViewTransition(() => {
        if (!root.current) return;
        update();
        to = findBoard();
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
      const to = findBoard();
      const after = to?.getBoundingClientRect();
      if (after?.width && after.height) to?.animate([
        { opacity: 1, transformOrigin: "top left", transform: `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width}, ${before.height / after.height})` },
        { transformOrigin: "top left", transform: "none" },
      ], { duration: 260, easing: "cubic-bezier(.23, 1, .32, 1)" });
    }
  }

  const changingSource = listSource !== source;
  const current = !changingSource && load?.source === source ? load : undefined;
  const result = changingSource ? undefined : current ? current.result : compLists.get(source)?.value;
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
  const preview = useMemo(() => previewSelection(shownGroups, previewId), [shownGroups, previewId]);
  const setNumber = result?.data.find(comp => comp.set != null)?.set;
  const finderAssets = assets && (setNumber == null || assets.set === setNumber) ? assets : undefined;
  const fits = startFilter?.fits;
  const fitCount = (level: Fit) => [...fits?.values() ?? []].filter(fit => fit === level).length;
  const used = fits ? visibleGroups.length : 0;
  const noteFor = (comp: Comp) => {
    const hit = startFilter?.matches.get(comp.id);
    return hit ? itemStartNote(hit, assetsFor(comp, assets)) : undefined;
  };

  const getDetail = useCallback((id: string) => {
    const pending = detailCache.get(id);
    if (pending) return pending;
    const request = invoke<Comp | null>("tft_comp_detail", { id }).then(next => {
      if (!next) detailCache.delete(id);
      return next;
    }, reason => {
      detailCache.delete(id);
      listRetry.retry(id);
      throw reason;
    });
    detailCache.set(id, request);
    return request;
  }, [detailCache]);

  const publishDetails = useCallback((next: Comp[]) => {
    setDetailSnapshot(previous => {
      const comps = previous?.cache === detailCache ? previous.comps : noDetails;
      const missing = next.filter(comp => !(comp.id in comps));
      if (!missing.length) return previous;
      return { cache: detailCache, comps: { ...comps, ...Object.fromEntries(missing.map(comp => [comp.id, comp])) } };
    });
  }, [detailCache]);

  useEffect(() => {
    if (!selected || selected.source !== "La Casita" || details[selected.id]) return;
    let active = true;
    void getDetail(selected.id).then(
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
  const missingPositionsKey = visibleMetaIds
    .filter(id => !requestedPositions.current.has(id))
    .slice(0, 24)
    .join(",");

  useEffect(() => {
    if (!missingPositionsKey) return;
    const ids = missingPositionsKey.split(",");
    ids.forEach(id => requestedPositions.current.add(id));
    void invoke<Record<string, Record<string, number>>>("tft_meta_positions", { ids }).then(
      fetched => {
        if (!mounted.current || !fetched || !Object.keys(fetched).length) return;
        setMetaPositions(prev => ({ ...prev, ...fetched }));
      },
      () => { ids.forEach(id => requestedPositions.current.delete(id)); },
    );
  }, [missingPositionsKey]);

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

  const selectStrip = (comp: Comp) => setPreviewId(comp.id);

  const handleStripKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    const option = target.closest('[role="option"]');
    if (!option || !preview) return;
    const moves = event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End";
    if (!moves) {
      if (event.key !== "Enter" || !target.matches('[role="option"]')) return;
      event.preventDefault();
      showComp(preview.comp);
      return;
    }
    const currentIndex = shownGroups.findIndex(group => group.comp.id === preview.group.comp.id);
    let nextIndex = currentIndex;
    if (event.key === "ArrowDown") nextIndex = Math.min(shownGroups.length - 1, currentIndex + 1);
    else if (event.key === "ArrowUp") nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = shownGroups.length - 1;
    event.preventDefault();
    const next = shownGroups[nextIndex];
    if (!next) return;
    setPreviewId(next.comp.id);
    requestAnimationFrame(() => {
      root.current?.querySelector<HTMLElement>(`[data-tft-row="${CSS.escape(next.comp.id)}"]`)?.focus();
    });
  };

  const stripRow = (group: CompGroup) => <TftStripRow key={group.comp.id} group={group}
    assets={assetsFor(group.comp, assets)}
    fit={fits?.get(group.comp.id)}
    fitNote={noteFor(group.comp)}
    fitAlt={startFilter?.matches.get(group.comp.id)?.alt ?? false}
    pinned={pinned === group.comp.id} busy={pinBusy} onPin={id => void togglePin(id)}
    rankedTier={Boolean(search) && tiered}
    selected={preview?.group.comp.id === group.comp.id}
    onSelect={selectStrip} onOpen={showComp} />;

  const viewHint = VIEW_HINTS[view];
  const hint = viewHint ? <span className="tft-tier-hint">{viewHint}</span> : null;
  const viewBar = <div className="tft-view-bar">
    {hint}
    <ViewToggle view={view} onPick={pickView} />
  </div>;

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
        {result && !result.stale && <p className="tft-updated">Updated {age}</p>}
        {fits && <p className="tft-updated tft-finder-summary" role="status">{used} of {groups.length} comps use what you hold{used > 0 && `, ${fitCount("best")} best ${fitCount("best") === 1 ? "fit" : "fits"}`}</p>}
      </div>
    </>}
    {result?.stale && <Notice tone="warn">Can't reach {source}. Showing comps from {age}.</Notice>}
    {assets === null && !!result?.data.length && <Notice tone="warn">TFT art and trait data are unavailable.</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {selectedComp ? <TftCompDetail comp={selectedComp} assets={selectedAssets}
      traits={traitRows(selectedComp, selectedAssets)} variants={relatedComps(selectedComp, placed)}
      onOpen={showComp} onBack={() => showComp(null)} onError={setError}
      pin={<PinButton pinned={pinned === selectedComp.id} busy={pinBusy} onPin={() => void togglePin(selectedComp.id)} />} />
      : !current && !result ? <CompSkeleton />
      : !result ? <Notice action={
        <Button type="button" variant="outline" className="tft-button" onClick={() => {
          compLists.get(source)!.checkedAt = undefined;
          assetsCache.checkedAt = undefined;
          setLoad(undefined);
          listRetry.settled();
          assetsRetry.settled();
          listRetry.retry(source);
        }}>Retry</Button>
      }>Can't reach {source}. Retry or choose another source</Notice>
      : shownGroups.length === 0 ? <EmptyState
        title={hasFilter ? "No matching comps" : source === "Experimental" ? "No experimental comps yet" : "No comps available"}
        icon={<CompsIcon />}
      >{hasFilter
        ? "Try clearing a filter, held item, or search term."
        : source === "Experimental"
          ? "Off-meta comps will appear here as they are discovered."
          : `${source} has no comps listed${setNumber != null ? ` for Set ${setNumber}` : ""}.`}</EmptyState>
      : !tiered || search ? (
        view === "strip" ? <div className="tft-strip-layout">
          <div className="tft-strip-main" onKeyDown={handleStripKeyDown}>
            {viewBar}
            <div className="tft-strip-list" role="listbox" aria-label="Comps">
              {shownGroups.map(stripRow)}
            </div>
          </div>
          <aside className="tft-strip-preview">
            {preview && <CompPreview comp={preview.comp} assets={assetsFor(preview.comp, assets)} onOpen={showComp} />}
          </aside>
        </div>
        : <div className="tft-layout"><div className="tft-lists">
          {viewBar}
          {view === "compact" ? <div className="tft-chip-row">
            {shownGroups.map(group => <CompChip key={group.comp.id} group={group} showTier={tiered}
              assets={assetsFor(group.comp, assets)} fit={fits?.get(group.comp.id)} fitNote={noteFor(group.comp)}
              fitAlt={startFilter?.matches.get(group.comp.id)?.alt ?? false} onOpen={showComp} />)}
          </div> : <div className="tft-card-grid">
            {shownGroups.map((group, index) => <CompCard key={group.comp.id} group={group} showTier={tiered} rankedTier={tiered}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              fitMatch={startFilter?.matches.get(group.comp.id)}
              fitNote={noteFor(group.comp)}
              eager={index < 3 || group.comp.id === returnBoardId.current}
              pinnedId={pinned} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div>}
        </div></div>
      ) : view === "strip" ? <div className="tft-strip-layout">
        <div className="tft-strip-main" onKeyDown={handleStripKeyDown}>
          {tiers.map(({ tier, groups: rows }, index) => {
            const label = tierLabel(tier, source);
            return <section className="tft-tier tft-strip-section" role="group" data-tier={tier} key={tier} id={tierSectionId(tier)} tabIndex={-1} aria-labelledby={`tft-tier-${tier}`}>
              <div className="tft-tier-tint" aria-hidden />
              <header className="tft-tier-heading"><TierCrest tier={tier} /><h2 id={`tft-tier-${tier}`}>{label}</h2>
                {index === 0 && <div className="tft-tier-tools">
                  {hint}
                  <ViewToggle view={view} onPick={pickView} />
                </div>}
              </header>
              <div className="tft-strip-list" role="listbox" aria-label={label} id={`tft-strip-${tier}`}>
                {rows.map(stripRow)}
              </div>
            </section>;
          })}
        </div>
        <aside className="tft-strip-preview">
          {preview && <CompPreview comp={preview.comp} assets={assetsFor(preview.comp, assets)} onOpen={showComp} />}
        </aside>
      </div>
      : <div className="tft-layout" data-rail={showRail || undefined}><div className="tft-lists">{tiers.map(({ tier, groups: rows }, index) => {
        const label = tierLabel(tier, source);
        return <section className="tft-tier" data-tier={tier} key={tier} id={tierSectionId(tier)} tabIndex={-1} aria-labelledby={`tft-tier-${tier}`}>
          <div className="tft-tier-tint" aria-hidden />
          <header className="tft-tier-heading"><TierCrest tier={tier} /><h2 id={`tft-tier-${tier}`}>{label}</h2>
            {index === 0 && <div className="tft-tier-tools">
              {hint}
              <ViewToggle view={view} onPick={pickView} />
            </div>}
          </header>
          {view === "compact" ? <div className="tft-chip-row">
            {rows.map(group => <CompChip key={group.comp.id} group={group}
              assets={assetsFor(group.comp, assets)} fit={fits?.get(group.comp.id)} fitNote={noteFor(group.comp)}
              fitAlt={startFilter?.matches.get(group.comp.id)?.alt ?? false} onOpen={showComp} />)}
          </div> : <div className="tft-card-grid" id={`tft-grid-${tier}`}>
            {rows.map((group, index) => <CompCard key={group.comp.id} group={group}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              fitMatch={startFilter?.matches.get(group.comp.id)}
              fitNote={noteFor(group.comp)}
              eager={(tiers[0]?.tier === tier && index < 3) || group.comp.id === returnBoardId.current}
              pinnedId={pinned} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div>}
        </section>;
      })}</div>
        {showRail && <TftTierRail tiers={tiers} source={source} fits={fits} />}
      </div>}
  </div>;
}
