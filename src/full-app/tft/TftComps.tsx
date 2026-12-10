import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Pin } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { PageHeader } from "../ui/PageHeader";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { CompsIcon } from "../ui/icons";
import { Board, CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { CompStyle, PinButton, TftCompDetail } from "./TftCompDetail";
import {
  applyBoardPositions, assetName, carries, dataAge, SOURCE_ICONS, SOURCES, styleGroup, tierGroup, tierLabel, TIERS, traitRows,
  type Assets, type Comp, type CompList, type Source, type Tier,
} from "./model";
import "./tft-comps.css";

type LoadState = { source: Source; result?: CompList };

function assetsFor(comp: Comp, assets?: Assets | null) {
  return assets && (comp.set == null || assets.set === comp.set) ? assets : undefined;
}

function Selector({ label, value, options, onChange }: {
  label: string; value: string; options: { value: string; label: string; icon?: string }[]; onChange: (value: string) => void;
}) {
  return <ToggleGroup.Root type="single" className="tft-selector" aria-label={label} value={value}
    onValueChange={next => { if (next) onChange(next); }}>
    {options.map(option => <ToggleGroup.Item key={option.value} value={option.value} asChild>
      <Button type="button" className="tft-button" variant="ghost">
        {option.icon && <img className="tft-source-icon" src={option.icon} alt="" aria-hidden draggable={false}
          onError={event => { event.currentTarget.hidden = true; }} />}
        {option.label}
      </Button>
    </ToggleGroup.Item>)}
  </ToggleGroup.Root>;
}

function CompCard({ comp, assets, pinned, busy, onOpen, onPin }: {
  comp: Comp; assets?: Assets; pinned: boolean; busy: boolean;
  onOpen: () => void; onPin: () => void;
}) {
  const featured = carries(comp);
  const traits = traitRows(comp, assets).slice(0, 4);
  return <article className="tft-card" data-pinned={pinned} onClick={onOpen}>
    <div className="tft-card-stage" data-covered={featured.length > 0}>
      <Board units={comp.units} assets={assets} id={comp.id} />
      <CarryLayer units={featured} assets={assets} />
      {pinned && <span className="tft-pin-mark" aria-hidden><Pin size={14} /></span>}
    </div>
    <div className="tft-card-footer">
      <div className="tft-card-info">
        <h3><Button variant="ghost" className="tft-button tft-open-card" type="button">{comp.name}</Button></h3>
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
  const [source, setSource] = useState<Source>("TFTAcademy");
  const [load, setLoad] = useState<LoadState>();
  const [assets, setAssets] = useState<Assets | null>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [pinned, setPinned] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(true);
  const [query, setQuery] = useState("");
  const [style, setStyle] = useState("all");
  const [expanded, setExpanded] = useState<Tier[]>([]);
  const [selected, setSelected] = useState<Comp | null>(null);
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
  const styles = new Set((result?.data ?? []).map(comp => styleGroup(comp.style)).filter(Boolean));
  const comps = (result?.data ?? []).map(comp =>
    comp.source === "MetaTFT" ? applyBoardPositions(comp, metaPositions[comp.id]) : comp,
  ).filter(comp => {
    if (style !== "all" && styleGroup(comp.style) !== style) return false;
    if (!search) return true;
    const catalog = assetsFor(comp, assets);
    return [
      comp.name,
      ...comp.units.map(unit => assetName(unit.api_name, catalog?.champions[unit.api_name])),
      ...traitRows(comp, catalog).map(row => assetName(row.id, catalog?.traits[row.id])),
    ].some(name => name.toLowerCase().includes(search));
  });
  const selectedComp = selected && selected.source === "MetaTFT"
    ? applyBoardPositions(selected, metaPositions[selected.id])
    : selected;
  const selectedAssets = selectedComp ? assetsFor(selectedComp, assets) : undefined;
  const age = result ? dataAge(result.fetched_at) : "";

  const visibleMetaIds: string[] = [];
  if (selectedComp?.source === "MetaTFT") {
    if (selectedComp.units.every(unit => unit.board_index == null)) visibleMetaIds.push(selectedComp.id);
  } else if (source === "MetaTFT") {
    for (const tier of TIERS) {
      const rows = comps.filter(comp => tierGroup(comp) === tier);
      const limit = tier === "S" || tier === "A" ? 6 : 3;
      const shown = expanded.includes(tier) ? rows : rows.slice(0, limit);
      for (const comp of shown) {
        if (comp.units.every(unit => unit.board_index == null)) visibleMetaIds.push(comp.id);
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

  return <div className="tft-comps" ref={root}>
    {!selectedComp && <>
      <PageHeader title="Comps" actions={<Selector label="Comp source" value={source}
        options={SOURCES.map(value => ({ value, label: value, icon: SOURCE_ICONS[value] }))} onChange={value => {
          setSource(value as Source); setStyle("all"); setExpanded([]); setError("");
        }} />} />
      {result && <p className="tft-meta tft-updated">
        {result.data[0]?.set != null && <span>Set {result.data[0].set}</span>}
        {!result.stale && <span>Updated {age}</span>}
      </p>}
      <div className="tft-filters">
        <SearchField wrapperClassName="tft-search" aria-label="Search comps, units, traits" placeholder="Search comps, units, traits"
          value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} clearOnEscape />
        {styles.size > 0 && <Selector label="Comp style" value={style} onChange={setStyle} options={[
          { value: "all", label: "All styles" },
          ...Array.from(styles).sort().map(value => ({ value, label: value })),
        ]} />}
      </div>
    </>}
    {result?.stale && <Notice tone="warn">Can't reach {source}. Showing comps from {age}.</Notice>}
    {assets === null && !!result?.data.length && <Notice tone="warn">TFT art and trait data are unavailable.</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {selectedComp ? <TftCompDetail comp={selectedComp} assets={selectedAssets} carries={carries(selectedComp)}
      traits={traitRows(selectedComp, selectedAssets)} onBack={() => showComp(null)} onError={setError}
      pin={<PinButton pinned={pinned === selectedComp.id} busy={pinBusy} onPin={() => void togglePin(selectedComp.id)} />} />
      : !current ? <CompSkeleton />
      : !result ? <>
        <Notice tone="warn">Can't reach {source}.</Notice>
        <EmptyState title="Comps unavailable" icon={<CompsIcon />} action={
          <Button type="button" className="fa-secondary tft-button" onClick={() => { setLoad(undefined); setRetry(value => value + 1); }}>Retry</Button>
        }>Try again or switch sources.</EmptyState>
      </>
      : comps.length === 0 ? <EmptyState icon={<CompsIcon />} title={result.data.length ? "No matching comps" : "No comps available"}>
        {result.data.length ? "Try a different search or style." : `${source} has no comps to show.`}
      </EmptyState>
      : TIERS.map(tier => {
        const rows = comps.filter(comp => tierGroup(comp) === tier);
        if (!rows.length) return null;
        const limit = tier === "S" || tier === "A" ? 6 : 3;
        const showAll = expanded.includes(tier);
        const label = tierLabel(tier, source);
        return <section className="tft-tier" data-tier={tier} key={tier} aria-labelledby={`tft-tier-${tier}`}>
          <header className="tft-tier-heading"><TierCrest tier={tier} /><h2 id={`tft-tier-${tier}`}>{label}</h2>
            <small>{rows.length} {rows.length === 1 ? "comp" : "comps"}</small>
          </header>
          <div className="tft-card-grid" id={`tft-grid-${tier}`}>
            {(showAll ? rows : rows.slice(0, limit)).map(comp => <CompCard key={comp.id} comp={comp} assets={assetsFor(comp, assets)}
              pinned={pinned === comp.id} busy={pinBusy} onPin={() => void togglePin(comp.id)}
              onOpen={() => showComp(comp)} />)}
          </div>
          {rows.length > limit && <div className="tft-show-more">
            <Button className="fa-secondary tft-button" type="button" aria-expanded={showAll} aria-controls={`tft-grid-${tier}`}
              onClick={() => setExpanded(values => showAll ? values.filter(value => value !== tier) : [...values, tier])}>
              {showAll ? "Show fewer comps" : `Show ${rows.length - limit} more`}
            </Button>
          </div>}
        </section>;
      })}
  </div>;
}
