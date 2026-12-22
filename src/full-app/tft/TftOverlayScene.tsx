import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";
import { useRetryableSource } from "../../lib/retryReact";
import { DATA_STALE_MS } from "../../lib/queryClient";
import { RetryImg } from "../ui/RetryImg";
import { observeMotion } from "../ui/motionPause";
import { SOURCE_ICONS, unitSplashUrls } from "./model";
import {
  BOARD_UNITS, PANEL_CARRIES, PLAYER_HEALTH, PLAN_NAMES, dealShop, opponentsForRound, shopVeilActive, xpLines,
} from "./overlayScene";
import { hotkeyLabel, type TftOverlay } from "./overlaySettings";

const ROLL_MS = 4000;
const PANEL_SCALE: Record<TftOverlay["scale"], number> = { 80: 0.52, 100: 0.64, 125: 0.72, 150: 0.8 };
const SOURCE_LABEL: Record<TftOverlay["augmentSource"], string> = {
  TFTAcademy: "TFTAcademy",
  MetaTFT: "MetaTFT",
  "TFT Handbook": "TFT Handbook",
};
const TABS = [
  { label: "Planner", glyph: "planner" },
  { label: "Comps", glyph: "comps" },
  { label: "Items", glyph: "items" },
  { label: "Augments", glyph: "augments" },
  { label: "Stats", glyph: "stats" },
  { label: "Tools", glyph: "tools" },
] as const;
const TRAITS = [
  { name: "Jazz", count: "1", tone: "silver" },
  { name: "Marksman", count: "1", tone: "bronze" },
  { name: "Bodyguard", count: "2", tone: "silver" },
  { name: "Choreographer", count: "1", tone: "gold" },
];
const AUGMENT_ROWS = [
  { tier: "S", name: "Glass Cannon II", rarity: "gold" },
  { tier: "A", name: "Commerce Core", rarity: "gold" },
  { tier: "A", name: "Staffsmith II", rarity: "silver" },
  { tier: "B", name: "Caster Apprentice", rarity: "silver" },
  { tier: "B", name: "Wand Overflow", rarity: "gold" },
];

function useOverlayBanner() {
  const latest = useQuery({
    queryKey: ["newest_tft_patch_notes"],
    queryFn: () => invoke<string>("newest_tft_patch_notes"),
    staleTime: DATA_STALE_MS,
    retry: false,
  });
  const version = latest.data;
  const banner = useQuery({
    queryKey: ["tft_patch_banner", version],
    queryFn: () => invoke<string | null>("tft_patch_banner", { version }),
    enabled: Boolean(version),
    staleTime: DATA_STALE_MS,
    retry: false,
  });
  return banner.data ?? null;
}

function UnitArt({ name, className = "" }: { name: string; className?: string }) {
  const img = useRetryableSource(unitSplashUrls(name, name));
  if (!img.src) return <span className={`tft-ov-unit-fallback ${className}`.trim()}>{name.slice(0, 1)}</span>;
  return <img key={img.key} className={className} src={img.src} alt="" draggable={false} loading="lazy" decoding="async"
    onError={img.onError} onLoad={img.onLoad} />;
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

function HexBoard({ compact = false, stars = true }: { compact?: boolean; stars?: boolean }) {
  return <div className={`tft-ov-hexboard${compact ? " is-compact" : ""}`}>
    {Array.from({ length: 4 }, (_, row) => <div className="tft-ov-hexrow" key={row} data-odd={row % 2 === 1}>
      {Array.from({ length: 7 }, (_, col) => {
        const cell = row * 7 + col;
        const unit = BOARD_UNITS.find(item => item.cell === cell);
        return <span className="tft-ov-hex" key={cell} data-unit={Boolean(unit)}>
          {unit && <>
            <UnitArt name={unit.name} className="tft-ov-hex-art" />
            {stars && <b className="tft-ov-stars">{"★".repeat(unit.stars)}</b>}
          </>}
        </span>;
      })}
    </div>)}
  </div>;
}

function Coin() {
  return <svg className="tft-ov-coin" viewBox="0 0 16 16" aria-hidden>
    <ellipse cx="8" cy="9.5" rx="6.5" ry="4" opacity=".55" />
    <ellipse cx="8" cy="7" rx="6.5" ry="4" />
  </svg>;
}

function PanelBoard({ source }: { source: TftOverlay["augmentSource"] }) {
  return <div className="tft-ov-plan">
    <div className="tft-ov-planhead"><i aria-hidden /><b>Custom team</b><span>5 units</span></div>
    <div className="tft-ov-planmain">
      <HexBoard compact stars={false} />
      <div className="tft-ov-traits">
        {TRAITS.map(trait => <span key={trait.name} className="tft-ov-trait">
          <i data-tone={trait.tone} aria-hidden>{trait.count}</i>
          <em>{trait.name}</em>
        </span>)}
      </div>
    </div>
    <div className="tft-ov-ribbon">
      {PANEL_CARRIES.map(name => <span className="tft-ov-carry" key={name}>
        <UnitArt name={name} className="tft-ov-carry-art" />
        <b>{name}</b>
        <i className="tft-ov-gears" aria-hidden><u /><u /><u /></i>
      </span>)}
    </div>
    <div className="tft-ov-segments"><span>Units</span><span>Guide</span><span data-on>Augments</span></div>
    <div className="tft-ov-source">
      <span className="tft-ov-source-tile">
        <RetryImg src={SOURCE_ICONS[source]} alt="" draggable={false} fallback={<span className="tft-ov-source-fallback">{source === "TFTAcademy" ? "TA" : source === "MetaTFT" ? "MT" : "TH"}</span>} />
      </span>
      <span>{SOURCE_LABEL[source]} tiers</span>
    </div>
    <div className="tft-ov-augrows">
      {AUGMENT_ROWS.map(row => <span className="tft-ov-augrow" key={row.name}>
        <b data-tier={row.tier}>{row.tier}</b>
        <i data-rarity={row.rarity} aria-hidden />
        <em>{row.name}</em>
      </span>)}
    </div>
  </div>;
}

function Plate() {
  return <svg className="tft-ov-plate-svg" viewBox="0 0 49 26" aria-hidden>
    <polygon points="24.5,0.7 47.6,12.5 47.6,13.5 24.5,25.3 1.4,13.5 1.4,12.5" fill="#c9a464" stroke="#030e17" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="24.5,3.9 43.2,13 24.5,22.1 5.8,13" fill="none" stroke="#f2dfb6" strokeWidth="0.9" strokeLinejoin="round" />
    <g fill="#030e17" transform="translate(14.54 3.04) scale(0.83)">
      <polygon points="2,2 7.2,3.6 17.2,14.7 19.7,12.2 21.5,14.1 19.2,16.4 22.4,19.7 19.7,22.4 16.4,19.2 14.1,21.5 12.2,19.7 14.7,17.2 3.6,7.2" />
      <polygon points="22,2 16.8,3.6 13.1,7.8 16.2,10.9 20.4,7.2" />
      <polygon points="7.8,13.1 6.8,14.7 4.3,12.2 2.5,14.1 4.8,16.4 1.6,19.7 4.3,22.4 7.6,19.2 9.9,21.5 11.8,19.7 9.3,17.2 10.9,16.2" />
    </g>
  </svg>;
}

export default function TftOverlayScene({ tft }: { tft: TftOverlay }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [round, setRound] = useState(0);
  const [inView, setInView] = useState(true);
  const [sceneWidth, setSceneWidth] = useState(0);
  const [paused, setPaused] = useState(() => typeof document !== "undefined" && (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches));
  const banner = useOverlayBanner();
  const shop = useMemo(() => dealShop(round), [round]);
  const opponents = useMemo(() => new Set(opponentsForRound(round)), [round]);
  const xp = xpLines(52, 28);
  const off = !tft.enabled;
  const veil = !off && shopVeilActive(tft.shopMarks, tft.shopVeil);
  const foldKey = hotkeyLabel(tft.foldAlt, tft.foldKey).replace(" + ", "+");
  const baseScale = PANEL_SCALE[tft.scale];
  const maxPanelWidth = sceneWidth > 0 ? Math.max(0, sceneWidth - 38 - 150) : 380 * baseScale;
  const panelScale = baseScale * Math.min(1, maxPanelWidth / (380 * baseScale));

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

  const style = {
    "--ov-panel-scale": panelScale,
    "--ov-opacity": tft.opacity / 100,
  } as CSSProperties;

  return <div ref={rootRef} className="tft-ov-scene" data-side={tft.side} data-enabled={tft.enabled} data-folded={tft.startCollapsed}
    data-veil={veil} style={style} aria-hidden="true">
    <RetryImg className="tft-ov-art" src={banner} alt="" draggable={false} />
    <div className="tft-ov-shade" />
    {!off && <div className="tft-ov-panel" data-folded={tft.startCollapsed}>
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
        ? <div className="tft-ov-foldrow"><span>Open planner</span><kbd>{foldKey}</kbd></div>
        : <PanelBoard source={tft.augmentSource} />}
    </div>}
    <div className="tft-ov-free">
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
      <div className="tft-ov-board"><HexBoard /></div>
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
        const planned = PLAN_NAMES.has(unit.name);
        return <div className="tft-ov-shopcard" key={`${round}-${index}`} data-cost={unit.cost} data-planned={planned}
          style={{ "--i": index } as CSSProperties}>
          <UnitArt name={unit.name} className="tft-ov-shop-art" />
          <span className="tft-ov-shop-veil" />
          <span className="tft-ov-shop-name"><span>{unit.name}</span><b>{unit.cost}</b></span>
          {planned && <span className="tft-ov-mark" data-on={!off && tft.shopMarks}><i className="tft-ov-mark-inner">★</i></span>}
        </div>;
      })}
    </div>
    {off && <div className="tft-ov-off">Overlay is off</div>}
  </div>;
}
