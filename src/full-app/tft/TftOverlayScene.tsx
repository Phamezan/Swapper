import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useRetryableSource } from "../../lib/retryReact";
import { DATA_STALE_MS } from "../../lib/queryClient";
import { RetryImg } from "../ui/RetryImg";
import { observeMotion } from "../ui/motionPause";
import { traitRows, unitSplashUrls, type Assets, type Comp, type TraitRow } from "./model";
import { tftAssetsOptions, useFinishArt } from "./queries";
import type { AugmentRating } from "./compAugments";
import { useAugmentRatingsFeed } from "./useAugmentRatings";
import { GOLD_ICON } from "./toolIcons";
import {
  BOARD_UNITS, PANEL_CARRIES, PINNED_AUGMENT_IDS, PINNED_COMP_NAME, PLAN_UNITS, PLAYER_HEALTH,
  dealShop, opponentsForRound, panelScaleFor, selectSceneAugments, shopMarkFor, shopVeilActive,
  unitReached, xpLines,
} from "./overlayScene";
import type { TftOverlay } from "./overlaySettings";

const ROLL_MS = 4000;
const FREE_FADE_MS = 70;
const TABS = [
  { label: "Planner", glyph: "planner" },
  { label: "Comps", glyph: "comps" },
  { label: "Items", glyph: "items" },
  { label: "Augments", glyph: "augments" },
  { label: "Stats", glyph: "stats" },
  { label: "Tools", glyph: "tools" },
] as const;
const RARITY_CHIPS = [
  { label: "All", tone: null },
  { label: "Silver", tone: "silver" },
  { label: "Gold", tone: "gold" },
  { label: "Prismatic", tone: "prismatic" },
] as const;
const BOARD_CELLS = Array.from({ length: 28 }, (_, index) => index);
const PINNED_COMP: Comp = {
  id: "scene-pinned",
  name: PINNED_COMP_NAME,
  tier: null,
  source: "TFTAcademy",
  source_url: "",
  set: 19,
  units: PLAN_UNITS.map(unit => ({ api_name: unit.apiName, stars: unit.boardStars, items: [], board_index: unit.cell })),
  traits: [],
  augments: [...PINNED_AUGMENT_IDS],
  stage_tips: [],
  style: null,
  difficulty: null,
  main_champion: PLAN_UNITS[0].apiName,
  early_units: [],
  carousel: [],
};

function UnitArt({ apiName, name, assets, portrait = false, className = "" }: {
  apiName: string; name: string; assets?: Assets; portrait?: boolean; className?: string;
}) {
  const icon = assets?.champions[apiName]?.icon_url;
  const splash = useMemo(() => unitSplashUrls(apiName, name), [apiName, name]);
  const sources = useMemo(() => (portrait && icon ? [icon, ...splash] : splash), [portrait, icon, splash]);
  const img = useRetryableSource(sources);
  if (!img.src) return <span className={`tft-ov-unit-fallback ${className}`.trim()}>{name.slice(0, 1)}</span>;
  return <img key={img.key} className={className} src={img.src} alt="" draggable={false} loading="lazy" decoding="async"
    onError={img.onError} onLoad={img.onLoad} />;
}

function StarStrip({ count }: { count: number }) {
  return <span className="tft-ov-stars" aria-hidden>
    {Array.from({ length: Math.min(count, 3) }, (_, index) => (
      <svg key={index} viewBox="0 0 12 12" aria-hidden>
        <path d="M6 1l1.55 3.14 3.45.5-2.5 2.44.59 3.44L6 8.9l-3.09 1.62.59-3.44-2.5-2.44 3.45-.5L6 1z" />
      </svg>
    ))}
  </span>;
}

function TabGlyph({ kind }: { kind: (typeof TABS)[number]["glyph"] }) {
  const shared = { viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (kind === "planner") return <svg {...shared}><path d="M8 1.6 11 3.3v3.4L8 8.4 5 6.7V3.3z" /><path d="M4 9.5 6.5 11v2.8L4 15.2 1.5 13.8V11z" /><path d="M12 9.5 14.5 11v2.8L12 15.2 9.5 13.8V11z" /></svg>;
  if (kind === "comps") return <svg {...shared}><path d="M8 1.6 13 3.4v4.1c0 3.3-2.1 5.8-5 7-2.9-1.2-5-3.7-5-7V3.4z" /><path d="M6 8.2 7.5 9.7 10.4 6.7" /></svg>;
  if (kind === "items") return <svg {...shared}><path d="m3 13 10-10M10.8 2.7l2.5 2.5M2.8 10.5l2.7 2.7M4 12l1.4-3M12 4l-3 1.4" /></svg>;
  if (kind === "augments") return <svg {...shared}><rect x="2.2" y="4.4" width="8" height="9" rx="1.2" /><path d="M5.6 3.6v8.4M11.5 4.4l2.3.8v7.4l-1.1.8" /></svg>;
  if (kind === "stats") return <svg {...shared}><path d="M2.5 13.5h11M4.5 11V7.5M8 11V3.5M11.5 11V6" /></svg>;
  return <svg {...shared}><rect x="2.5" y="2.5" width="11" height="11" rx="1.6" /><path d="M5.6 5.6h.01M10.4 5.6h.01M8 8h.01M5.6 10.4h.01M10.4 10.4h.01" strokeWidth="2.1" /></svg>;
}

function HexBoard({ assets, compact = false, stars = true }: { assets?: Assets; compact?: boolean; stars?: boolean }) {
  return <div className={`tft-ov-hexboard${compact ? " is-compact" : ""}`}>
    {BOARD_CELLS.map(cell => {
      const row = Math.floor(cell / 7);
      const column = cell % 7 + (row % 2) / 2;
      const unit = BOARD_UNITS.find(item => item.cell === cell);
      return <span className="tft-ov-hexcell" key={cell} style={{ "--row": row, "--column": column } as CSSProperties}>
        {unit
          ? <>
            <span className="tft-ov-hex" data-unit="true" data-cost={unit.cost}>
              <span className="tft-ov-hex-inner">
                <UnitArt apiName={unit.apiName} name={unit.name} assets={assets} portrait className="tft-ov-hex-art" />
              </span>
            </span>
            {stars && <StarStrip count={unit.stars} />}
          </>
          : <span className="tft-ov-hex" />}
      </span>;
    })}
  </div>;
}

function Coin() {
  return <img className="tft-ov-coin" src={GOLD_ICON} alt="" draggable={false} />;
}

const TRAIT_STRIP_WIDTH = 132;

function PanelBoard({ source, assets, ratings, traits }: {
  source: TftOverlay["augmentSource"]; assets?: Assets; ratings: AugmentRating[]; traits: TraitRow[];
}) {
  const augments = useMemo(
    () => selectSceneAugments(PINNED_AUGMENT_IDS, assets?.augments, ratings, source, 5),
    [assets, ratings, source],
  );
  let lastTier: string | null | undefined;
  return <div className="tft-ov-plan">
    <div className="tft-ov-planhead">
      <i aria-hidden />
      <b>{PINNED_COMP_NAME}</b>
      <span className="tft-ov-count">{PLAN_UNITS.length} units</span>
      <span className="tft-ov-modes" aria-hidden><em data-on="true">Plan</em><em>Smeech</em></span>
      <span className="tft-ov-reset" aria-hidden>Reset</span>
    </div>
    <div className="tft-ov-planboard"><HexBoard assets={assets} compact /></div>
    <div className="tft-ov-ribbon">
      {PANEL_CARRIES.map(unit => {
        const reached = unitReached(unit);
        return <span className="tft-ov-carry" key={unit.apiName} data-cost={unit.cost} data-reached={reached}>
          <span className="tft-ov-carry-port">
            <UnitArt apiName={unit.apiName} name={unit.name} assets={assets} portrait className="tft-ov-carry-art" />
          </span>
          <b>{unit.name}</b>
          <i className="tft-ov-gears" aria-hidden><u /><u /><u /></i>
        </span>;
      })}
    </div>
    {traits.length > 0 && <div className="tft-ov-trait-strip">
      {traits.map(trait => {
        const asset = assets?.traits[trait.id];
        const next = assets?.trait_breakpoints[trait.id]?.find(need => need > (trait.count ?? 0));
        return <span key={trait.id} className="tft-ov-trait" data-tone={trait.tone}>
          <i aria-hidden>{asset?.icon_url && <RetryImg src={asset.icon_url} alt="" draggable={false} />}</i>
          <span>{asset?.name ?? trait.id}</span>
          <b>{trait.count}{next ? `/${next}` : ""}</b>
        </span>;
      })}
    </div>}
    <div className="tft-ov-segrow">
      <div className="tft-ov-segments"><span>Units</span><span>Guide</span><span data-on>Augments</span></div>
      <span className="tft-ov-source">{source} tiers</span>
    </div>
    <div className="tft-ov-rarities">
      {RARITY_CHIPS.map(chip => <span key={chip.label} className="tft-ov-rarity" data-on={chip.tone === null}>
        {chip.tone && <i data-tone={chip.tone} aria-hidden />}
        {chip.label}
      </span>)}
    </div>
    <div className="tft-ov-augrows">
      {augments.map(row => {
        const showTier = row.tier !== null && row.tier !== lastTier;
        lastTier = row.tier;
        return <span className="tft-ov-augrow" key={row.id} data-tier={row.tier ?? undefined}>
          <b>{showTier ? row.tier : ""}</b>
          <i data-rarity={row.rarity.toLowerCase()} aria-hidden />
          {row.iconUrl
            ? <RetryImg className="tft-ov-aug-icon" src={row.iconUrl} alt="" draggable={false} />
            : <span className="tft-ov-aug-ph" aria-hidden />}
          <em>{row.name}</em>
        </span>;
      })}
    </div>
  </div>;
}

function FoldedUnits({ assets }: { assets?: Assets }) {
  return <div className="tft-ov-foldunits">
    {PLAN_UNITS.map(unit => {
      const reached = unitReached(unit);
      return <span className="tft-ov-foldunit" key={unit.apiName} data-cost={unit.cost} data-reached={reached}>
        <span className="tft-ov-foldunit-hex">
          <span className="tft-ov-foldunit-inner">
            <UnitArt apiName={unit.apiName} name={unit.name} assets={assets} portrait className="tft-ov-hex-art" />
          </span>
        </span>
        <StarStrip count={unit.boardStars} />
      </span>;
    })}
  </div>;
}

/** Exact six-sided geometry from plate() in src-tauri/src/overlay/render/tft/paint/hud.rs. */
function Plate() {
  return <svg className="tft-ov-plate-svg" viewBox="0 -1.5 49 29" aria-hidden>
    <polygon points="1.5,13 10.5,0 38.5,0 47.5,13 38.5,26 10.5,26" fill="#c9a464" stroke="#030e17" strokeWidth="3" strokeLinejoin="round" />
    <polygon points="6,13 12.5,4 36.5,4 43,13 36.5,22 12.5,22" fill="none" stroke="#f2dfb6" strokeWidth="1" strokeLinejoin="round" />
    <g fill="#030e17" transform="translate(14.54 3.04) scale(0.83)">
      <polygon points="2,2 7.2,3.6 17.2,14.7 19.7,12.2 21.5,14.1 19.2,16.4 22.4,19.7 19.7,22.4 16.4,19.2 14.1,21.5 12.2,19.7 14.7,17.2 3.6,7.2" />
      <polygon points="22,2 16.8,3.6 13.1,7.8 16.2,10.9 20.4,7.2" />
      <polygon points="7.8,13.1 6.8,14.7 4.3,12.2 2.5,14.1 4.8,16.4 1.6,19.7 4.3,22.4 7.6,19.2 9.9,21.5 11.8,19.7 9.3,17.2 10.9,16.2" />
    </g>
  </svg>;
}

export default function TftOverlayScene({ tft }: { tft: TftOverlay }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  const [inView, setInView] = useState(true);
  const [sceneWidth, setSceneWidth] = useState(0);
  const [paused, setPaused] = useState(() => typeof document !== "undefined" && (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches));
  const [placed, setPlaced] = useState({ side: tft.side, scale: tft.scale });
  const placedRef = useRef(placed);
  const [free, setFree] = useState<"shown" | "fading" | "gone">("shown");
  const prevRef = useRef({ side: tft.side, scale: tft.scale, collapsed: tft.startCollapsed, enabled: tft.enabled });
  const banner = useFinishArt({ staleTime: DATA_STALE_MS });
  const assetsQuery = useQuery(tftAssetsOptions());
  const ratings = useAugmentRatingsFeed(tft.enabled && !tft.startCollapsed).data?.rows ?? [];
  const assets = assetsQuery.data;
  const shop = useMemo(() => dealShop(round), [round]);
  const opponents = useMemo(() => new Set(opponentsForRound(round)), [round]);
  const xp = xpLines(52, 28);
  const off = !tft.enabled;
  const veil = !off && shopVeilActive(tft.shopMarks, tft.shopVeil);
  // The native Planner orders active traits before inactive traits in paint/planner.rs.
  const traits = useMemo(() => {
    if (!assets || off || tft.startCollapsed) return [];
    const rows = traitRows(PINNED_COMP, assets, true);
    return [...rows.filter(row => row.active).slice(0, 3), ...rows.filter(row => !row.active).slice(0, 2)];
  }, [assets, off, tft.startCollapsed]);
  const stripWidth = traits.length ? TRAIT_STRIP_WIDTH : 0;
  const baseScale = panelScaleFor(placed.scale, sceneWidth);
  // Reserve the trait strip and the player list before shrinking the preview panel.
  const panelScale = stripWidth && sceneWidth > 0
    ? Math.min(baseScale, Math.max(1, sceneWidth - stripWidth - 38 - 142) / 380)
    : baseScale;

  useLayoutEffect(() => observeMotion(document, matchMedia("(prefers-reduced-motion: reduce)"), setPaused), []);
  useLayoutEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const measure = () => setSceneWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      if (entry) setInView(entry.isIntersecting);
    }, { threshold: 0.05 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (off || paused || !inView) return;
    const timer = window.setInterval(() => setRound(value => value + 1), ROLL_MS);
    return () => window.clearInterval(timer);
  }, [off, paused, inView]);

  // Players, board and XP fade out, are gone in the frame the panel starts to move, and return when it has stopped.
  useLayoutEffect(() => {
    const target = { side: tft.side, scale: tft.scale };
    const same = placedRef.current.side === target.side && placedRef.current.scale === target.scale;
    let live = true;
    const place = () => { placedRef.current = target; setPlaced(target); };
    const showWhenStill = () => {
      void Promise.allSettled((panelRef.current?.getAnimations() ?? []).map(animation => animation.finished))
        .then(() => { if (live) setFree("shown"); });
    };
    let timer: number | undefined;
    if (off || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (!same) place();
      setFree("shown");
    } else if (same) {
      showWhenStill();
    } else {
      setFree(current => (current === "shown" ? "fading" : current));
      timer = window.setTimeout(() => {
        flushSync(() => { place(); setFree("gone"); });
        showWhenStill();
      }, FREE_FADE_MS);
    }
    return () => { live = false; window.clearTimeout(timer); };
  }, [tft.side, tft.scale, off]);

  // Under reduced motion, geometry snaps and the panel gets a short opacity fade on key changes.
  useLayoutEffect(() => {
    const prev = prevRef.current;
    const changed = prev.side !== tft.side || prev.scale !== tft.scale || prev.collapsed !== tft.startCollapsed || prev.enabled !== tft.enabled;
    prevRef.current = { side: tft.side, scale: tft.scale, collapsed: tft.startCollapsed, enabled: tft.enabled };
    if (!changed || off) return;
    if (typeof matchMedia === "undefined" || !matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    panelRef.current?.animate?.(
      [{ opacity: 0.25 }, { opacity: tft.opacity / 100 }],
      { duration: 140, easing: "ease-out" },
    );
  }, [tft.side, tft.scale, tft.startCollapsed, tft.enabled, tft.opacity, off]);

  const style = {
    "--ov-panel-scale": panelScale,
    "--ov-trait-width": `${stripWidth}px`,
    "--ov-opacity": tft.opacity / 100,
  } as CSSProperties;

  return <div ref={rootRef} className="tft-ov-scene" data-side={placed.side} data-enabled={tft.enabled} data-folded={tft.startCollapsed}
    data-veil={veil} style={style} aria-hidden="true">
    <RetryImg className="tft-ov-art" src={banner} alt="" draggable={false} />
    <div className="tft-ov-shade" />
    <div ref={panelRef} className="tft-ov-panel" data-folded={tft.startCollapsed}>
      <div className="tft-ov-dock">
        <span className="tft-ov-brand"><img src="/swapper.svg" alt="" draggable={false} /></span>
        <div className="tft-ov-tabs">
          {TABS.map(tab => <span className="tft-ov-tab" key={tab.label} data-on={tab.label === "Planner"}>
            <TabGlyph kind={tab.glyph} />
            <em>{tab.label}</em>
          </span>)}
        </div>
      </div>
      {tft.startCollapsed
        ? <FoldedUnits assets={assets} />
        : <PanelBoard source={tft.augmentSource} assets={assets} ratings={ratings} traits={traits} />}
    </div>
    <div className="tft-ov-free" data-free-side={placed.side} data-free={free}>
      <div className="tft-ov-players">
        {PLAYER_HEALTH.map((health, seat) => <div className="tft-ov-player" key={seat}>
          <span className="tft-ov-plate" data-on={!off && tft.opponentMarks && opponents.has(seat)}>
            <Plate key={`${round}-${seat}`} />
          </span>
          <span className="tft-ov-pinfo">
            <span className="tft-ov-ptop"><span>Player {seat + 1}</span><b>{health}</b></span>
            <span className="tft-ov-php"><i style={{ width: `${health}%` }} /></span>
          </span>
        </div>)}
      </div>
      <div className="tft-ov-board"><HexBoard assets={assets} /></div>
      <div className="tft-ov-xp" data-on={!off && tft.xpHelper}>
        <div><Coin /><b>{xp.cost}</b><span>to level</span></div>
        {xp.left != null && <div>
          <Coin /><b>{xp.gold}</b>
          <svg className="tft-ov-chev" viewBox="0 0 12 12" aria-hidden><path d="m4 2.5 4 3.5-4 3.5" /></svg>
          <b>{xp.left}</b><span>left</span>
        </div>}
      </div>
    </div>
    <div className="tft-ov-shop">
      {shop.map((unit, index) => {
        const mark = off ? "none" : shopMarkFor(unit.apiName, PLAN_UNITS, tft.shopMarks, tft.shopVeil);
        return <div className="tft-ov-shopcard" key={`${round}-${index}`} data-cost={unit.cost} data-mark={mark}
          style={{ "--i": index } as CSSProperties}>
          <UnitArt apiName={unit.apiName} name={unit.name} assets={assets} className="tft-ov-shop-art" />
          <span className="tft-ov-shop-veil" />
          <span className="tft-ov-shop-name"><span>{unit.name}</span><b>{unit.cost}</b></span>
          {mark === "pin" && <span className="tft-ov-pin" aria-hidden>
            <img className="tft-ov-pin-icon" src="/swapper.svg" alt="" draggable={false} />
          </span>}
        </div>;
      })}
    </div>
    {off && <div className="tft-ov-off">Overlay is off</div>}
  </div>;
}
