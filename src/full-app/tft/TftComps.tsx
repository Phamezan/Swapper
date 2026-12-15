import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Pin } from "lucide-react";
import { Popover } from "radix-ui";
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, ChevronRight } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { NearViewport } from "../NearViewport";
import { Tooltip } from "../ui/Tooltip";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { CompsIcon } from "../ui/icons";
import { Art, Board, CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { CompStyle, PinButton, TftCompDetail } from "./TftCompDetail";
import { CompChangeChip, TftStripRow, VariantDiffChips } from "./TftStripRow";
import { TftTierRail, tierSectionId } from "./TftTierRail";
import { TftComponentFinder } from "./TftComponentFinder";
import {
  applyBoardPositions, assetName, carries, compGroups, dataAge, fillDetails, isTieredSource, itemStartMatch, itemStartNote, readStored, relatedComps, sortExperimentalGroups, SOURCE_ICONS, SOURCES, STYLE_FILTERS, STYLE_ICONS, styleKeys, syncBeachPopInstruments, tierGroup, tierGroups, tierLabel, TIERS, traitRows, unplacedIds, writeStored,
  type Assets, type Comp, type CompGroup, type CompList, type Fit, type Held, type OverviewView, type Source, type StyleFilter,
} from "./model";
import "./tft-comps.css";

type LoadState = { source: Source; result?: CompList };
type CacheEntry<T> = { value?: T; checkedAt?: number; pending?: Promise<T> };
const assetsCache: CacheEntry<Assets> = {};
const compLists = new Map(SOURCES.map(source => [source, {} as CacheEntry<CompList>]));
const noDetails: Record<string, Comp> = {};
const CACHE_RECHECK_MS = 60_000;

function refreshCached<T>(entry: CacheEntry<T>, request: () => Promise<T>): Promise<T> {
  if (entry.pending) return entry.pending;
  if (entry.value && entry.checkedAt && Date.now() - entry.checkedAt < CACHE_RECHECK_MS) return Promise.resolve(entry.value);
  entry.pending = request().then(value => {
    entry.value = value;
    entry.checkedAt = Date.now();
    return value;
  }).finally(() => { entry.pending = undefined; });
  return entry.pending;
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
  return refreshCached(compLists.get(source)!, () => invoke<CompList>("tft_comp_list", { source }));
}

function loadAssets() {
  return refreshCached(assetsCache, () => invoke<Assets>("tft_assets"));
}

export function prefetchTftComps() {
  void loadCompList(storedSource()).catch(() => {});
  void loadAssets().catch(() => {});
}

function storedView(): OverviewView {
  const saved = readStored(VIEW_KEY);
  return saved === "cards" || saved === "strip" || saved === "compact" ? saved : "compact";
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
          {showTier && <i aria-label={vTier === "X" ? "Situational" : `${vTier} tier`}>{vTier}</i>}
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

function CompCard({ group, assets, pinnedId, busy, fit, eager, showTier = true, onOpen, onPin }: {
  group: CompGroup; assets?: Assets; pinnedId: string | null; busy: boolean; fit?: Fit; eager: boolean; showTier?: boolean;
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

  return <article className="tft-card" data-pinned={pinned} data-tft-group={group.comp.id} data-fit={fit} onClick={() => onOpen(comp)}>
    <div className="tft-card-stage" data-covered={featured.length > 0}>
      <NearViewport className="tft-card-board" eager={eager}>
        <OverviewBoard units={boardUnits} assets={assets} id={comp.id} />
        <CarryLayer units={featured} assets={assets} />
      </NearViewport>
      {pinned && <span className="tft-pin-mark" aria-hidden><Pin size={14} /></span>}
    </div>
    <div className="tft-card-footer">
      <div className="tft-card-info">
        <h3>
          <Tooltip label={comp.name}><Button variant="ghost" className="tft-button tft-open-card" type="button"><span>{comp.name}</span></Button></Tooltip>
          <CompChangeChip comp={comp} />
          {extra > 0 && <VariantPopover group={group} assets={assets} activeId={comp.id} showTier={showTier} onPick={setActiveId} />}
        </h3>
        <div className="tft-meta"><CompStyle comp={comp} /></div>
        {traits.length > 0 && <div className="tft-traits tft-traits-compact">
          {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} assets={assets} />)}
        </div>}
      </div>
      <div className="tft-card-actions">
        <PinButton pinned={pinned} busy={busy} onPin={() => onPin(comp.id)} />
      </div>
    </div>
  </article>;
}

function CompChip({ group, assets, fit, showTier = true, onOpen }: { group: CompGroup; assets?: Assets; fit?: Fit; showTier?: boolean; onOpen: (comp: Comp) => void }) {
  const [open, setOpen] = useState(false);
  const comp = group.comp;
  const main = comp.units.find(unit => unit.api_name === comp.main_champion) ?? carries(comp)[0] ?? comp.units[0];
  const tier = tierGroup(comp);
  const extraVariants = group.variants.filter(variant => variant.id !== comp.id);

  if (extraVariants.length === 0) {
    return <button type="button" className="tft-chip" data-tft-group={comp.id} data-fit={fit} onClick={() => onOpen(comp)}>
      {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
      <span className="tft-chip-name">{comp.name}</span>
      <CompChangeChip comp={comp} />
      {showTier && <i data-tier={tier}>{tier === "X" ? "X" : tier}</i>}
    </button>;
  }

  return <div className="tft-chip-family" data-open={open || undefined} data-tft-group={comp.id} data-fit={fit}>
    <div className="tft-chip-split">
      <button type="button" className="tft-chip tft-chip-lead" onClick={() => onOpen(comp)}>
        {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
        <span className="tft-chip-name">{comp.name}</span>
        <CompChangeChip comp={comp} />
        {showTier && <i data-tier={tier}>{tier === "X" ? "X" : tier}</i>}
      </button>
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
          {showTier && <i data-tier={vTier}>{vTier}</i>}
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
  const transition = useRef<ViewTransition | null>(null);
  const pinRevision = useRef(0);
  const pinPending = useRef(false);
  const [source, setSource] = useState<Source>(storedSource);
  const listSource = useDeferredValue(source);
  const [view, setView] = useState<OverviewView>(storedView);
  const [styles, setStyles] = useState<StyleFilter[]>([]);
  const [load, setLoad] = useState<LoadState>();
  const [assets, setAssets] = useState<Assets | null | undefined>(() => assetsCache.value);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [pinned, setPinned] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(true);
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
  }, [retry]);

  useEffect(() => {
    let active = true;
    void loadCompList(source).then(
      result => {
        if (active) setLoad(previous => previous?.source === source && previous.result === result ? previous : { source, result });
      },
      () => {
        const cached = compLists.get(source)?.value;
        if (active) setLoad({ source, result: cached && { ...cached, stale: true } });
      },
    );
    return () => { active = false; };
  }, [source, retry]);

  useEffect(() => {
    let active = true;
    void loadAssets().then(
      result => { if (active) setAssets(result); },
      () => { if (active) setAssets(assetsCache.value ?? null); },
    );
    return () => { active = false; };
  }, [retry]);

  const readPin = useCallback(async () => {
    const revision = ++pinRevision.current;
    try {
      const id = await invoke<string | null>("tft_pinned_comp_get");
      if (pinRevision.current === revision) setPinned(id);
    } catch {
      if (pinRevision.current === revision) setError("Couldn't read the pinned comp.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const stop = listen("tft_pinned_comp_cleared", () => { if (active) void readPin(); });
    const initialize = async () => {
      if (!active) return;
      await readPin();
      if (active) setPinBusy(false);
    };
    void stop.then(initialize, initialize);
    return () => {
      active = false;
      pinRevision.current++;
      void stop.then(unlisten => unlisten()).catch(() => {});
    };
  }, [readPin]);

  useEffect(() => () => transition.current?.skipTransition(), []);

  async function togglePin(id: string) {
    if (pinPending.current) return;
    pinPending.current = true;
    setPinBusy(true);
    setError("");
    try {
      await invoke("tft_pinned_comp_set", { id: pinned === id ? null : id });
      await readPin();
    } catch {
      setError("Couldn't update the pinned comp.");
    } finally {
      pinPending.current = false;
      setPinBusy(false);
    }
  }

  function showComp(next: Comp | null) {
    const comp = next ?? selected;
    if (!comp) return;
    const scroller = root.current?.closest("main");
    if (next) listScroll.current = scroller?.scrollTop ?? 0;
    const findBoard = () => root.current?.querySelector<HTMLElement>(`[data-tft-board="${CSS.escape(comp.id)}"]`);
    const update = () => {
      returnBoardId.current = next ? null : comp.id;
      flushSync(() => setSelected(next));
      if (scroller) scroller.scrollTop = next ? 0 : listScroll.current;
      const focus = next ? root.current?.querySelector<HTMLElement>("[data-tft-back]")
        : findBoard()?.closest(".tft-card")?.querySelector<HTMLElement>(".tft-open-card");
      focus?.focus({ preventScroll: true });
    };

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
  const search = query.trim().toLowerCase();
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
    if (!search) return true;
    return [
      comp.name,
      ...comp.units.map(unit => assetName(unit.api_name, catalog?.champions[unit.api_name])),
      ...traitRows(comp, catalog).map(row => assetName(row.id, catalog?.traits[row.id])),
    ].some(name => name.toLowerCase().includes(search));
  })), [placed, styles, search, assets]);
  const selectedBase = selected ? details[selected.id] ?? selected : null;
  const selectedComp = selectedBase && selectedBase.source === "MetaTFT"
    ? applyBoardPositions(selectedBase, metaPositions[selectedBase.id])
    : selectedBase;
  const selectedAssets = selectedComp ? assetsFor(selectedComp, assets) : undefined;
  const age = result ? dataAge(result.fetched_at) : "";
  const started = useMemo(() => {
    if (!Object.keys(held).length) return undefined;
    const rows = groups.map(group => {
      let best: ReturnType<typeof itemStartMatch> = null;
      for (const variant of group.variants) {
        const hit = itemStartMatch(variant, held, assetsFor(variant, assets));
        if (hit && (!best || hit.score > best.score)) best = hit;
      }
      return [group.comp.id, best] as const;
    });
    const top = Math.max(0, ...rows.map(([, hit]) => hit?.score ?? 0));
    return new Map(rows.map(([id, hit]) => [id, {
      match: hit,
      fit: (!hit ? "none" : hit.score === top ? "best" : "some") as Fit,
    }]));
  }, [groups, held, assets]);
  const tiered = isTieredSource(source);
  const orderedGroups = useMemo(
    () => tiered ? groups : sortExperimentalGroups(groups),
    [groups, tiered],
  );
  const visibleGroups = useMemo(() => started
    ? orderedGroups.filter(group => started.get(group.comp.id)?.match).sort((a, b) =>
      (started.get(b.comp.id)?.match?.score ?? 0) - (started.get(a.comp.id)?.match?.score ?? 0))
    : orderedGroups, [orderedGroups, started]);
  const tierRows = useMemo(() => tiered ? TIERS.map(tier => ({ tier, groups: tierGroups(visibleGroups, tier) })) : [], [visibleGroups, tiered]);
  const tiers = useMemo(() => tierRows.filter(row => row.groups.length > 0), [tierRows]);
  const showRail = tiered && tiers.length > 0;
  const setNumber = result?.data.find(comp => comp.set != null)?.set;
  const finderAssets = assets && (setNumber == null || assets.set === setNumber) ? assets : undefined;
  const fits = useMemo(() => started
    ? new Map([...started].map(([id, row]) => [id, row.fit])) as Map<string, Fit> : undefined, [started]);
  const fitCount = (level: Fit) => [...fits?.values() ?? []].filter(fit => fit === level).length;
  const used = fits ? visibleGroups.length : 0;

  const getDetail = useCallback((id: string) => {
    const pending = detailCache.get(id);
    if (pending) return pending;
    const request = invoke<Comp | null>("tft_comp_detail", { id }).then(next => {
      if (!next) detailCache.delete(id);
      return next;
    }, reason => {
      detailCache.delete(id);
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

  const sourceHasS = (result?.data ?? []).some(comp => tierGroup(comp) === "S");
  const pickSource = (value: Source) => {
    setSource(value); setStyles([]); setError(""); writeStored(SOURCE_KEY, value);
  };
  const pickView = (value: OverviewView) => { setView(value); writeStored(VIEW_KEY, value); };

  return <div className="tft-comps" ref={root} data-view={view}>
    {!selectedComp && <div className="tft-toolbar">
      <div className="tft-toolbar-main">
        <div className="tft-tabs" role="tablist" aria-label="TFT sections">
          <button type="button" className="tft-tab" role="tab" aria-selected="true">Comps</button>
        </div>
        <div className="tft-toolbar-tools">
          <SearchField wrapperClassName="tft-search" aria-label="Search comps, units, traits" placeholder="Search comps"
            value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} clearOnEscape />
          <div className="tft-well" role="group" aria-label="Play style">
            {STYLE_FILTERS.map(filter => <Tooltip key={filter.id} label={filter.hint}>
              <button type="button" className="tft-glyph" aria-pressed={styles.includes(filter.id)} aria-label={filter.label}
                onClick={() => setStyles(current => current.includes(filter.id) ? current.filter(id => id !== filter.id) : [...current, filter.id])}>
                <img src={STYLE_ICONS[filter.icon]} alt="" />
                <b>{filter.mark}</b>
              </button>
            </Tooltip>)}
          </div>
          <div className="tft-well" role="group" aria-label="View">
            <Tooltip label="Cards"><button type="button" className="tft-glyph" aria-pressed={view === "cards"} aria-label="Cards" onClick={() => pickView("cards")}>
              <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden><path d="M1 1h5v5H1zM9 1h5v5H9zM1 9h5v5H1zM9 9h5v5H9z" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
            </button></Tooltip>
            <Tooltip label="Compact"><button type="button" className="tft-glyph" aria-pressed={view === "compact"} aria-label="Compact" onClick={() => pickView("compact")}>
              <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden><path d="M1 2.5h13M1 7.5h13M1 12.5h13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
            </button></Tooltip>
            <Tooltip label="Strip"><button type="button" className="tft-glyph" aria-pressed={view === "strip"} aria-label="Strip" onClick={() => pickView("strip")}>
              <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden><path d="M1 2h13v4H1zM1 9h13v4H1zM4.5 2v4M4.5 9v4" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" /></svg>
            </button></Tooltip>
          </div>
          {setNumber != null && <span className="tft-set">Set {setNumber}</span>}
        </div>
      </div>
      <div className="tft-source-row">
        <div className="tft-sources" role="group" aria-label="Comp source">
          {SOURCES.map(value => <button key={value} type="button" className="tft-source-chip" aria-pressed={value === source} onClick={() => pickSource(value)}>
            <img src={SOURCE_ICONS[value]} alt="" onError={event => { event.currentTarget.hidden = true; }} />
            {value}
          </button>)}
        </div>
        {finderAssets && <TftComponentFinder assets={finderAssets} held={held} onChange={setHeld} />}
      </div>
      <div className="tft-meta">
        {result && !result.stale && <p className="tft-updated">Updated {age}</p>}
        {fits && <p className="tft-updated tft-finder-summary" role="status">{used} of {groups.length} comps use what you hold{used > 0 && `, ${fitCount("best")} best ${fitCount("best") === 1 ? "fit" : "fits"}`}</p>}
      </div>
    </div>}
    {result?.stale && <Notice tone="warn">Can't reach {source}. Showing comps from {age}.</Notice>}
    {assets === null && !!result?.data.length && <Notice tone="warn">TFT art and trait data are unavailable.</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {selectedComp ? <TftCompDetail comp={selectedComp} assets={selectedAssets}
      traits={traitRows(selectedComp, selectedAssets)} variants={relatedComps(selectedComp, placed)}
      onOpen={showComp} onBack={() => showComp(null)} onError={setError}
      pin={<PinButton pinned={pinned === selectedComp.id} busy={pinBusy} onPin={() => void togglePin(selectedComp.id)} />} />
      : !current && !result ? <CompSkeleton />
      : !result ? <>
        <Notice tone="warn">Can't reach {source}.</Notice>
        <EmptyState title="Comps unavailable" icon={<CompsIcon />} action={
          <Button type="button" className="fa-secondary tft-button" onClick={() => {
            compLists.get(source)!.checkedAt = undefined;
            assetsCache.checkedAt = undefined;
            setLoad(undefined);
            setRetry(value => value + 1);
          }}>Retry</Button>
        }>Try again or switch sources.</EmptyState>
      </>
      : !tiered ? <div className="tft-layout"><div className="tft-lists">
        {visibleGroups.length === 0 ? <EmptyState
          title={search || styles.length || fits ? "No matching comps" : "No experimental comps yet"}
          icon={<CompsIcon />}
        >{search || styles.length || fits ? "Try another search or filter." : "Off-meta comps will appear here as they are discovered."}</EmptyState>
          : view === "compact" ? <div className="tft-chip-row">
            {visibleGroups.map(group => <CompChip key={group.comp.id} group={group} showTier={false}
              assets={assetsFor(group.comp, assets)} fit={fits?.get(group.comp.id)} onOpen={showComp} />)}
          </div> : view === "strip" ? <div className="tft-strip-list">
            {visibleGroups.map(group => <TftStripRow key={group.comp.id} group={group} showTier={false}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              fitNote={(() => {
                const hit = started?.get(group.comp.id)?.match;
                return hit ? itemStartNote(hit, assetsFor(group.comp, assets)) : undefined;
              })()}
              pinned={pinned === group.comp.id} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div> : <div className="tft-card-grid">
            {visibleGroups.map((group, index) => <CompCard key={group.comp.id} group={group} showTier={false}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              eager={index < 3 || group.comp.id === returnBoardId.current}
              pinnedId={pinned} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div>}
      </div></div>
      : <div className="tft-layout" data-rail={showRail || undefined}><div className="tft-lists">{tierRows.map(({ tier, groups: rows }) => {
        if (!rows.length && tier !== "S") return null;
        const label = tierLabel(tier, source);
        return <section className="tft-tier" data-tier={tier} key={tier} id={tierSectionId(tier)} tabIndex={-1} aria-labelledby={`tft-tier-${tier}`}>
          <div className="tft-tier-tint" aria-hidden />
          <header className="tft-tier-heading"><TierCrest tier={tier} /><h2 id={`tft-tier-${tier}`}>{label}</h2>
            {rows.length > 0 && <small>{rows.length} {rows.length === 1 ? "comp" : "comps"}</small>}
          </header>
          {rows.length === 0 ? <div className="tft-tier-empty">
            <b>{sourceHasS ? "No S tier comps match" : "No S tier comps this patch"}</b>
            <p>{sourceHasS ? "Try another search or play style." : `${source} didn't rank any comp S tier${setNumber != null ? ` for Set ${setNumber}` : ""}.`}</p>
          </div> : view === "compact" ? <div className="tft-chip-row">
            {rows.map(group => <CompChip key={group.comp.id} group={group}
              assets={assetsFor(group.comp, assets)} fit={fits?.get(group.comp.id)} onOpen={showComp} />)}
          </div> : view === "strip" ? <div className="tft-strip-list" id={`tft-strip-${tier}`}>
            {rows.map(group => <TftStripRow key={group.comp.id} group={group}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
              fitNote={(() => {
                const hit = started?.get(group.comp.id)?.match;
                return hit ? itemStartNote(hit, assetsFor(group.comp, assets)) : undefined;
              })()}
              pinned={pinned === group.comp.id} busy={pinBusy} onPin={id => void togglePin(id)}
              onOpen={showComp} />)}
          </div> : <div className="tft-card-grid" id={`tft-grid-${tier}`}>
            {rows.map((group, index) => <CompCard key={group.comp.id} group={group}
              assets={assetsFor(group.comp, assets)}
              fit={fits?.get(group.comp.id)}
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
