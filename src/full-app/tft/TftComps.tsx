import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Pin } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { Tooltip } from "../ui/Tooltip";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { CompsIcon } from "../ui/icons";
import { Art, Board, CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { CompStyle, PinButton, TftCompDetail } from "./TftCompDetail";
import {
  applyBoardPositions, assetName, carries, compGroups, dataAge, readStored, relatedComps, SOURCE_ICONS, SOURCES, STYLE_FILTERS, STYLE_ICONS, styleKeys, tierGroup, tierLabel, TIERS, traitRows, writeStored,
  type Assets, type Comp, type CompList, type Source, type StyleFilter, type Tier,
} from "./model";
import "./tft-comps.css";

type LoadState = { source: Source; result?: CompList };

function assetsFor(comp: Comp, assets?: Assets | null) {
  return assets && (comp.set == null || assets.set === comp.set) ? assets : undefined;
}

const SOURCE_KEY = "swapper.tft.source";
const VIEW_KEY = "swapper.tft.view";

function storedSource(): Source {
  const saved = readStored(SOURCE_KEY);
  return SOURCES.find(source => source === saved) ?? "TFTAcademy";
}

function storedView(): "cards" | "compact" {
  return readStored(VIEW_KEY) === "cards" ? "cards" : "compact";
}

function variantBadge(extra: number) {
  return extra > 0 ? `+${extra} ${extra === 1 ? "variant" : "variants"}` : null;
}

function CompCard({ comp, assets, extra = 0, pinned, busy, onOpen, onPin }: {
  comp: Comp; assets?: Assets; extra?: number; pinned: boolean; busy: boolean;
  onOpen: () => void; onPin: () => void;
}) {
  const featured = carries(comp);
  const traits = traitRows(comp, assets).slice(0, 4);
  const badge = variantBadge(extra);
  return <article className="tft-card" data-pinned={pinned} onClick={onOpen}>
    <div className="tft-card-stage" data-covered={featured.length > 0}>
      <Board units={comp.units} assets={assets} id={comp.id} />
      <CarryLayer units={featured} assets={assets} />
      {pinned && <span className="tft-pin-mark" aria-hidden><Pin size={14} /></span>}
    </div>
    <div className="tft-card-footer">
      <div className="tft-card-info">
        <h3><Button variant="ghost" className="tft-button tft-open-card" type="button">{comp.name}</Button>
          {badge && <small className="tft-more">{badge}</small>}
        </h3>
        <div className="tft-meta"><CompStyle comp={comp} /></div>
        {traits.length > 0 && <div className="tft-traits tft-traits-compact">
          {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} />)}
        </div>}
      </div>
      <div className="tft-card-actions">
        <PinButton pinned={pinned} busy={busy} onPin={onPin} />
      </div>
    </div>
  </article>;
}

function CompChip({ comp, assets, extra = 0, onOpen }: { comp: Comp; assets?: Assets; extra?: number; onOpen: () => void }) {
  const main = comp.units.find(unit => unit.api_name === comp.main_champion) ?? carries(comp)[0] ?? comp.units[0];
  const tier = tierGroup(comp);
  const badge = variantBadge(extra);
  return <button type="button" className="tft-chip" onClick={onOpen}>
    {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
    <span className="tft-chip-name">{comp.name}</span>
    {badge && <small className="tft-more">{badge}</small>}
    <i data-tier={tier}>{tier === "X" ? "X" : tier}</i>
  </button>;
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
  const transition = useRef<ViewTransition | null>(null);
  const pinRevision = useRef(0);
  const pinPending = useRef(false);
  const [source, setSource] = useState<Source>(storedSource);
  const [view, setView] = useState<"cards" | "compact">(storedView);
  const [styles, setStyles] = useState<StyleFilter[]>([]);
  const [load, setLoad] = useState<LoadState>();
  const [assets, setAssets] = useState<Assets | null>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [pinned, setPinned] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(true);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Tier[]>([]);
  const [selected, setSelected] = useState<Comp | null>(null);
  const [details, setDetails] = useState<Record<string, Comp>>({});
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
    void invoke<CompList>("tft_comp_list", { source }).then(
      result => { if (active) setLoad({ source, result }); },
      () => { if (active) setLoad({ source }); },
    );
    return () => { active = false; };
  }, [source, retry]);

  useEffect(() => {
    let active = true;
    void invoke<Assets>("tft_assets").then(
      result => { if (active) setAssets(result); },
      () => { if (active) setAssets(null); },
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
    setPinBusy(true);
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

  const current = load?.source === source ? load : undefined;
  const result = current?.result;
  const search = query.trim().toLowerCase();
  const placed = (result?.data ?? []).map(comp => {
    const resolved = details[comp.id] ?? comp;
    return resolved.source === "MetaTFT" ? applyBoardPositions(resolved, metaPositions[resolved.id]) : resolved;
  });
  const comps = placed.filter(comp => {
    if (styles.length) {
      const cost = assetsFor(comp, assets)?.champion_costs[comp.main_champion ?? ""];
      if (!styleKeys(comp, cost).some(key => styles.includes(key))) return false;
    }
    if (!search) return true;
    const catalog = assetsFor(comp, assets);
    return [
      comp.name,
      ...comp.units.map(unit => assetName(unit.api_name, catalog?.champions[unit.api_name])),
      ...traitRows(comp, catalog).map(row => assetName(row.id, catalog?.traits[row.id])),
    ].some(name => name.toLowerCase().includes(search));
  });
  // Filter before grouping so a search still hits every variant name, then collapse the matches.
  const groups = compGroups(comps);
  const selectedBase = selected ? details[selected.id] ?? selected : null;
  const selectedComp = selectedBase && selectedBase.source === "MetaTFT"
    ? applyBoardPositions(selectedBase, metaPositions[selectedBase.id])
    : selectedBase;
  const selectedAssets = selectedComp ? assetsFor(selectedComp, assets) : undefined;
  const age = result ? dataAge(result.fetched_at) : "";

  useEffect(() => {
    if (!selected || selected.source !== "La Casita" || details[selected.id]) return;
    let active = true;
    void invoke<Comp | null>("tft_comp_detail", { id: selected.id }).then(
      next => {
        if (active && next) setDetails(prev => prev[next.id] ? prev : { ...prev, [next.id]: next });
      },
      () => {},
    );
    return () => { active = false; };
  }, [selected, details]);

  const visibleMetaIds: string[] = [];
  if (selectedComp?.source === "MetaTFT") {
    if (selectedComp.units.every(unit => unit.board_index == null)) visibleMetaIds.push(selectedComp.id);
  } else if (view === "cards" && source === "MetaTFT") {
    for (const tier of TIERS) {
      const rows = groups.filter(group => tierGroup(group.comp) === tier);
      const limit = tier === "S" || tier === "A" ? 6 : 3;
      const shown = expanded.includes(tier) ? rows : rows.slice(0, limit);
      for (const group of shown) {
        if (group.comp.units.every(unit => unit.board_index == null)) visibleMetaIds.push(group.comp.id);
      }
    }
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
      probe.remove();
      node.querySelectorAll<HTMLElement>(".tft-tier-tint").forEach(tint => {
        const box = tint.getBoundingClientRect();
        tint.style.setProperty("--tft-lattice-x", `${origin.left - box.left}px`);
        tint.style.setProperty("--tft-lattice-y", `${origin.top - box.top}px`);
      });
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(node);
    window.addEventListener("resize", align);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [selected, view, source, query, styles, result, expanded]);

  const setNumber = result?.data.find(comp => comp.set != null)?.set;
  const sourceHasS = (result?.data ?? []).some(comp => tierGroup(comp) === "S");
  const pickSource = (value: Source) => {
    setSource(value); setStyles([]); setExpanded([]); setError(""); writeStored(SOURCE_KEY, value);
  };
  const pickView = (value: "cards" | "compact") => { setView(value); writeStored(VIEW_KEY, value); };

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
          </div>
          {setNumber != null && <span className="tft-set">Set {setNumber}</span>}
        </div>
      </div>
      <div className="tft-sources" role="group" aria-label="Comp source">
        {SOURCES.map(value => <button key={value} type="button" className="tft-source-chip" aria-pressed={value === source} onClick={() => pickSource(value)}>
          <img src={SOURCE_ICONS[value]} alt="" onError={event => { event.currentTarget.hidden = true; }} />
          {value}
        </button>)}
      </div>
      {result && !result.stale && <p className="tft-meta tft-updated">Updated {age}</p>}
    </div>}
    {result?.stale && <Notice tone="warn">Can't reach {source}. Showing comps from {age}.</Notice>}
    {assets === null && !!result?.data.length && <Notice tone="warn">TFT art and trait data are unavailable.</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {selectedComp ? <TftCompDetail comp={selectedComp} assets={selectedAssets}
      traits={traitRows(selectedComp, selectedAssets)} variants={relatedComps(selectedComp, placed)}
      onOpen={showComp} onBack={() => showComp(null)} onError={setError}
      pin={<PinButton pinned={pinned === selectedComp.id} busy={pinBusy} onPin={() => void togglePin(selectedComp.id)} />} />
      : !current ? <CompSkeleton />
      : !result ? <>
        <Notice tone="warn">Can't reach {source}.</Notice>
        <EmptyState title="Comps unavailable" icon={<CompsIcon />} action={
          <Button type="button" className="fa-secondary tft-button" onClick={() => { setLoad(undefined); setRetry(value => value + 1); }}>Retry</Button>
        }>Try again or switch sources.</EmptyState>
      </>
      : TIERS.map(tier => {
        const rows = groups.filter(group => tierGroup(group.comp) === tier);
        if (!rows.length && tier !== "S") return null;
        const limit = tier === "S" || tier === "A" ? 6 : 3;
        const showAll = expanded.includes(tier) || view === "compact";
        const label = tierLabel(tier, source);
        const shown = showAll ? rows : rows.slice(0, limit);
        return <section className="tft-tier" data-tier={tier} key={tier} aria-labelledby={`tft-tier-${tier}`}>
          <div className="tft-tier-tint" aria-hidden />
          <header className="tft-tier-heading"><TierCrest tier={tier} /><h2 id={`tft-tier-${tier}`}>{label}</h2>
            {rows.length > 0 && <small>{rows.length} {rows.length === 1 ? "comp" : "comps"}</small>}
          </header>
          {rows.length === 0 ? <div className="tft-tier-empty">
            <b>{sourceHasS ? "No S tier comps match" : "No S tier comps this patch"}</b>
            <p>{sourceHasS ? "Try another search or play style." : `${source} didn't rank any comp S tier${setNumber != null ? ` for Set ${setNumber}` : ""}.`}</p>
          </div> : view === "compact" ? <div className="tft-chip-row">
            {shown.map(group => <CompChip key={group.comp.id} comp={group.comp} extra={group.variants.length - 1}
              assets={assetsFor(group.comp, assets)} onOpen={() => showComp(group.comp)} />)}
          </div> : <div className="tft-card-grid" id={`tft-grid-${tier}`}>
            {shown.map(group => <CompCard key={group.comp.id} comp={group.comp} extra={group.variants.length - 1}
              assets={assetsFor(group.comp, assets)}
              pinned={pinned === group.comp.id} busy={pinBusy} onPin={() => void togglePin(group.comp.id)}
              onOpen={() => showComp(group.comp)} />)}
          </div>}
          {view === "cards" && rows.length > limit && <div className="tft-show-more">
            <Button className="fa-secondary tft-button" type="button" aria-expanded={showAll} aria-controls={`tft-grid-${tier}`}
              onClick={() => setExpanded(values => showAll ? values.filter(value => value !== tier) : [...values, tier])}>
              {showAll ? "Show fewer comps" : `Show ${rows.length - limit} more`}
            </Button>
          </div>}
        </section>;
      })}
  </div>;
}
