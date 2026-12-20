import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useRetryableSource } from "../../lib/retryReact";
import { DATA_STALE_MS, isDegradedQuery } from "../../lib/queryClient";
import { Button } from "@/components/ui/button";
import { ChevronDown, RefreshCw } from "@/components/icons/lucide";
import tftIcon from "../../assets/client-icons/tft.svg";
import { RankCrest } from "../../runes/RankCrest";
import { crestForTier } from "../buildLogic";
import { ladderScore, smoothPath } from "../dashboardModel";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { DashboardEmpty, MisoSprite } from "../ui/DashboardEmpty";
import { Tooltip } from "../ui/Tooltip";
import { Slider } from "../ui/Slider";
import { DashboardIcon } from "../ui/icons";
import { Art, TraitChip } from "./TftBoard";
import { assetName, type Assets } from "./model";
import {
  avgTone, chartPoints, durationLabel, filterQueue, gamesLabel, lpCardSide, lpDelta, lpScale, meta, moreGamesLabel, nextStep, percentileMark,
  placeTone, placementSpread, rankLabel, serverRank, summarize, traitTone,
  type Dashboard, type LobbyPlayer, type MetaRow, type SavedGame, type Trait, type Unit, PAGE, STRIP,
} from "./dashboardModel";
import "./tft-comps.css";
import "./tft-dashboard.css";

const SOURCES = {
  lolchess: { icon: "/lolchess.png", label: "LoLCHESS.GG" },
  metatft: { icon: "/tft-sources/metatft.png", label: "MetaTFT" },
} as const;
const TABS = { comps: "Comps", traits: "Traits", units: "Units", items: "Items", augments: "Augments" } as const;
type Tab = keyof typeof TABS;
type Queue = "all" | "ranked" | "double";
const STOPS = [0.1, 1, 10, 100];
const STOP_LABEL = ["Top 0.1%", "1%", "10%", "100%"];
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
const freshFor = (query: { state: { data: unknown } }) => isDegradedQuery(query.state.data) ? 0 : DATA_STALE_MS;

function Source({ id, stale = false }: { id?: string | null; stale?: boolean }) {
  const source = id === "metatft" ? SOURCES.metatft : id === "lolchess" ? SOURCES.lolchess : null;
  const icon = useRetryableSource([source?.icon]);
  if (!source) return null;
  return <Tooltip label={stale ? `${source.label} · saved earlier` : source.label}>
    <span className="tft-source-avatar" aria-label={source.label} tabIndex={0}>
      {icon.src ? <img key={icon.key} src={icon.src} alt="" onError={icon.onError} onLoad={icon.onLoad} /> : source.label.charAt(0)}
    </span>
  </Tooltip>;
}

function pct(value: number) {
  return `${Math.round(value * 100)}%`;
}

function when(at?: number | null) {
  if (at == null) return null;
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "Yesterday";
  const days = Math.floor(hours / 24);
  return days < 14 ? `${days}d ago` : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

function queueLabel(queue: string) {
  return queue === "double" ? "Double Up" : queue === "ranked" ? "Ranked" : "TFT";
}

function unitLabel(unit: Unit, assets?: Assets) {
  const stars = Math.min(unit.stars ?? 0, 4);
  const items = (unit.items ?? []).slice(0, 3);
  const champion = assets?.champions[unit.api_name];
  return [assetName(unit.api_name, champion), stars > 0 && `${stars} stars`, ...items.map(id => assetName(id, assets?.items[id]))].filter(Boolean).join(", ");
}

function Portrait({ unit, assets, tips = false }: { unit: Unit; assets?: Assets; tips?: boolean }) {
  const stars = Math.min(unit.stars ?? 0, 4);
  const items = (unit.items ?? []).slice(0, 3);
  const champion = assets?.champions[unit.api_name];
  const label = unitLabel(unit, assets);
  const face = <span className="tft-unit" data-cost={assets?.champion_costs[unit.api_name]} data-stars={stars} role="img"
    aria-label={label} onPointerMove={tips ? event => event.stopPropagation() : undefined}>
    <span className="tft-unit-frame"><Art id={unit.api_name} asset={champion} /></span>
    {stars > 1 && <span className="tft-unit-stars" aria-hidden>{Array.from({ length: stars }, (_, index) => <i key={index} />)}</span>}
    {items.length > 0 && <span className="tft-unit-items">{items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}</span>}
  </span>;
  return tips ? <Tooltip label={label}>{face}</Tooltip> : face;
}

function TraitChips({ traits, assets, tips = false, names = false }: { traits: Trait[]; assets?: Assets; tips?: boolean; names?: boolean }) {
  return <span className="tft-traits">{traits.map(trait => {
    const name = assetName(trait.api_name, assets?.traits[trait.api_name]);
    const chip = <span className="tft-trait" data-tone={traitTone(trait.style)} onPointerMove={tips ? event => event.stopPropagation() : undefined}>
      <span className="tft-trait-icon" role="img" aria-label={name}><Art id={trait.api_name} asset={assets?.traits[trait.api_name]} /></span>
      {trait.count != null && <strong>{trait.count}</strong>}
      {names && <span>{name}</span>}
    </span>;
    return tips ? <Tooltip key={trait.api_name} label={name}>{chip}</Tooltip> : <Fragment key={trait.api_name}>{chip}</Fragment>;
  })}</span>;
}

function BoardUnits({ units, assets, tips = false, className = "tft-match-board" }: {
  units?: Unit[] | null; assets?: Assets; tips?: boolean; className?: string;
}) {
  return <span className={className}>{(units ?? []).map((unit, index) =>
    <Portrait key={`${unit.api_name}-${index}`} unit={unit} assets={assets} tips={tips} />)}</span>;
}

function AugmentIcons({ augments, assets, tips = false }: { augments?: string[] | null; assets?: Assets; tips?: boolean }) {
  return <span className="tft-augs">{(augments ?? []).slice(0, 3).map((id, index) => {
    const name = assetName(id, assets?.augments[id]);
    const icon = <span role="img" aria-label={name} onPointerMove={tips ? event => event.stopPropagation() : undefined}><Art id={id} asset={assets?.augments[id]} /></span>;
    return tips ? <Tooltip key={index} label={name}>{icon}</Tooltip> : <Fragment key={index}>{icon}</Fragment>;
  })}</span>;
}

function TraitLine({ traits, assets }: { traits: MetaRow["traits"]; assets?: Assets }) {
  if (!traits.length) return null;
  return <span className="tft-dash-synergies">{traits.map(trait => <span className="tft-trait" key={trait.id} data-tone={traitTone(trait.style)}>
    <span className="tft-trait-icon"><Art id={trait.id} asset={assets?.traits[trait.id]} /></span>
    {trait.count != null && <strong>{trait.count}</strong>}
    <small>{assetName(trait.id, assets?.traits[trait.id])}</small>
  </span>)}</span>;
}

function ordinal(place: number) {
  return ["1st", "2nd", "3rd"][place - 1] ?? `${place}th`;
}

const tierTone = (tier: string) => `var(--ui-tier-${crestForTier(tier)}, var(--ui-text-2))`;
const signedLp = (lp: number) => `${lp > 0 ? "+" : ""}${lp} LP`;

function Graph({ points, assets }: { points: ReturnType<typeof chartPoints>; assets?: Assets }) {
  const id = `tftlp${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const descId = `${id}-desc`;
  const [cursor, setCursor] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const pointerFocus = useRef(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardBox, setCardBox] = useState<{ height: number; top: number; above: boolean } | null>(null);
  const scores = points.map(point => ladderScore({
    tier: point.tier.toUpperCase(), division: (point.division ?? "").toUpperCase(), lp: point.lp,
  }));
  const { lo, hi, guides, gate, toGate } = lpScale(scores);
  const yOf = (score: number) => 36 + (1 - (score - lo) / (hi - lo)) * 134;
  const latest = points.length - 1;
  const xOf = (index: number) => 10 + index / latest * 380;
  const coords = scores.map((score, index) => ({ x: xOf(index), y: yOf(score) }));
  const line = smoothPath(coords);
  const selected = Math.min(cursor ?? latest, latest);
  const point = points[selected];
  const matches = selected === 0 ? point.matches.slice(-1) : point.matches;
  const game = matches[matches.length - 1];
  const placement = point.placement == null ? "Unmatched" : `${ordinal(point.placement)} place`;
  const played = when(point.at);
  const reading = [played, rankLabel(point), `${point.lp} LP`, placement];
  const gameDelta = game?.lp_delta;
  const boardSize = game?.units?.length ? `${game.units.length} units` : null;
  const activeTraits = (game?.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
  const traitNames = activeTraits.map(trait => [trait.count, assetName(trait.api_name, assets?.traits[trait.api_name])].filter(value => value != null && value !== "").join(" ")).join(", ");
  const unitNames = (game?.units ?? []).map(unit => assetName(unit.api_name, assets?.champions[unit.api_name])).join(", ");
  const augmentNames = (game?.augments ?? []).slice(0, 3).map(augment => assetName(augment, assets?.augments[augment])).join(", ");
  const shown = cursor != null || keyboard;
  const side = lpCardSide(selected, latest);
  const more = moreGamesLabel(matches.length - 1);
  const description = [
    placement,
    gameDelta == null ? null : `LP change ${signedLp(gameDelta)}`,
    traitNames && `Traits ${traitNames}`,
    unitNames && `Board ${unitNames}`,
    augmentNames && `Augments ${augmentNames}`,
    more,
  ].filter(Boolean).join(". ");
  const nodeShare = yOf(scores[selected]) / 190;
  const xShare = (index: number) => `${xOf(index) / 4}%`;
  const yShare = (score: number) => `${yOf(score) / 190 * 100}%`;
  // Two to four snapshots leave room to print every time.
  const short = points.length <= 4;
  const ticks = short ? points.map((_, index) => index) : [0, Math.round(latest / 2), latest];
  useLayoutEffect(() => {
    if (!shown) {
      setCardBox(null);
      return;
    }
    const field = fieldRef.current;
    const card = cardRef.current;
    if (!field || !card) return;
    const measure = () => {
      const fieldRect = field.getBoundingClientRect();
      const panelRect = field.closest(".tft-dash-graph")?.getBoundingClientRect();
      const height = card.offsetHeight;
      const gap = 14;
      const nodeY = nodeShare * fieldRect.height;
      const panelTop = panelRect ? panelRect.top - fieldRect.top : -Infinity;
      const panelBottom = panelRect ? panelRect.bottom - fieldRect.top : Infinity;
      const belowTop = nodeY + gap;
      let above = false;
      let top = belowTop;
      if (panelRect && belowTop + height > panelBottom) {
        const aboveTop = nodeY - gap - height;
        const spaceBelow = panelBottom - belowTop;
        const spaceAbove = nodeY - gap - panelTop;
        above = aboveTop >= panelTop || spaceAbove > spaceBelow;
        top = above ? aboveTop : belowTop;
        top = Math.min(panelBottom - height, Math.max(panelTop, top));
      }
      setCardBox(previous => previous && previous.height === height && Math.abs(previous.top - top) < 0.5 && previous.above === above
        ? previous : { height, top, above });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(field);
    observer.observe(card);
    return () => observer.disconnect();
  }, [shown, selected, points, assets]);
  return <div className="tft-dash-plot" data-density={short ? "short" : points.length > 30 ? "dense" : undefined}>
    <div className="tft-dash-well">
      <div className="tft-dash-y" aria-hidden>
        {guides.map(guide => <span key={guide.score} data-gate={guide.score === gate || undefined} style={{ top: yShare(guide.score) }}>
          <RankCrest tier={crestForTier(guide.tier)} size={14} mode="desktop" />{guide.label}
        </span>)}
      </div>
      <div className="tft-dash-field" ref={fieldRef}
        onPointerMove={event => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          const x = (event.clientX - left) / width * 400;
          setCursor(Math.min(latest, Math.max(0, Math.round((x - 10) / 380 * latest))));
        }}
        onPointerLeave={() => setCursor(null)}>
        <Slider min={0} max={latest} value={selected} aria-label="Ranked LP history"
          aria-describedby={descId}
          aria-valuetext={[`Snapshot ${selected + 1} of ${points.length}`, ...reading, boardSize,
            gameDelta == null ? null : `Game result ${signedLp(gameDelta)}`].filter(Boolean).join(", ")}
          onPointerDown={() => { pointerFocus.current = true; setKeyboard(false); }}
          onPointerUp={() => { pointerFocus.current = false; }}
          onPointerCancel={() => { pointerFocus.current = false; }}
          onFocus={() => {
            if (!pointerFocus.current) setKeyboard(true);
            pointerFocus.current = false;
          }}
          onValueChange={setCursor}
          onBlur={() => { pointerFocus.current = false; setKeyboard(false); setCursor(null); }}
          onKeyDown={event => {
            if (event.key === "Escape") {
              setKeyboard(false);
              setCursor(null);
              event.currentTarget.blur();
              return;
            }
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) setKeyboard(true);
          }} />
        <span id={descId} className="tft-dash-sr">{description}</span>
        <svg viewBox="0 0 400 190" preserveAspectRatio="none" aria-hidden>
          <defs>
            {/* One colour band per tier, so the line shows the rank it is in. */}
            <linearGradient id={`${id}-tier`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="190">
              {[...TIERS, "MASTER"]
                .map((tier, index) => ({ tier, from: Math.max(lo, index * 400), to: Math.min(hi, tier === "MASTER" ? hi : index * 400 + 400) }))
                // Top tier first, so the gradient offsets ascend.
                .filter(band => band.from < band.to).reverse()
                .flatMap(band => [band.to, band.from].map(score => <stop key={`${band.tier}${score}`} offset={yOf(score) / 190} style={{ stopColor: tierTone(band.tier) }} />))}
            </linearGradient>
            <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="white" stopOpacity=".14" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </linearGradient>
            <mask id={`${id}-mask`}><rect width="400" height="190" fill={`url(#${id}-fade)`} /></mask>
          </defs>
          {guides.map(guide => <line key={guide.score} className="tft-dash-guide" data-major={guide.major || undefined} data-gate={guide.score === gate || undefined}
            x1="0" x2="400" y1={yOf(guide.score)} y2={yOf(guide.score)} />)}
          <path d={`${line} L${xOf(latest)},190 L${xOf(0)},190 Z`} fill={`url(#${id}-tier)`} mask={`url(#${id}-mask)`} />
          <path className="tft-dash-line" d={line} stroke={`url(#${id}-tier)`} />
        </svg>
        {gate != null && <span className="tft-dash-gate" style={{ top: yShare(gate) }}>{toGate} LP to promote</span>}
        {scores.map((score, index) => <i key={index} className="tft-dash-point" data-latest={index === latest || undefined}
          data-selected={cursor === index || undefined}
          data-tone={points[index].placement == null ? undefined : placeTone(points[index].placement)}
          style={{ left: xShare(index), top: yShare(score) }} />)}
        {shown && <span className="tft-dash-cursor" style={{ left: xShare(selected) }} />}
        {shown && <>
          {cardBox && <span className="tft-dash-lp-caret" data-above={cardBox.above || undefined}
            style={{ left: xShare(selected), top: cardBox.above ? cardBox.top + cardBox.height : cardBox.top }} aria-hidden />}
          <div ref={cardRef} className="tft-dash-lp-card" data-side={side} data-above={cardBox?.above || undefined}
            data-pointer={cursor != null && !keyboard ? "true" : undefined}
            style={{ top: cardBox?.top, visibility: cardBox ? undefined : "hidden" }}>
            <div className="tft-dash-lp-head">
              {game && <Place place={game.placement} />}
              <div className="tft-dash-lp-who">
                <span className="tft-dash-lp-rank">
                  <RankCrest tier={crestForTier(point.tier)} size={20} mode="desktop" />
                  <b>{rankLabel(point)}</b>
                  <span>{point.lp} LP</span>
                </span>
                {played && <span className="tft-dash-lp-when">{played}</span>}
              </div>
              {game
                ? gameDelta != null && <b className={`tft-dash-lp-delta ${gameDelta >= 0 ? "up" : "down"}`}>{signedLp(gameDelta)}</b>
                : <span className="tft-dash-lp-unmatched"><i aria-hidden />Unmatched</span>}
            </div>
            {game && <>
              <div className="tft-dash-lp-sec">
                <span className="tft-dash-lp-key">Traits</span>
                <div className="tft-dash-lp-val"><TraitChips traits={activeTraits} assets={assets} tips names /></div>
              </div>
              <div className="tft-dash-lp-sec tft-dash-lp-board-sec">
                <BoardUnits units={game.units} assets={assets} tips className="tft-dash-lp-board" />
              </div>
              <div className="tft-dash-lp-sec">
                <span className="tft-dash-lp-key">Augments</span>
                <div className="tft-dash-lp-val">
                  <AugmentIcons augments={game.augments} assets={assets} tips />
                  {more && <span className="tft-dash-lp-more">{more}</span>}
                </div>
              </div>
            </>}
          </div>
        </>}
        {points.map((snapshot, index) => (index === latest || (index > 0 && snapshot.tier !== points[index - 1].tier)) &&
            <span key={index} className="tft-dash-crest-marker" data-latest={index === latest || undefined}
              style={{ left: xShare(index), top: yShare(scores[index]) }} aria-hidden>
              <RankCrest tier={crestForTier(snapshot.tier)} size={16} mode="desktop" />
            </span>)}
      </div>
      <div className="tft-dash-lp-label" aria-hidden>LP change</div>
      <div className="tft-dash-lp-bars" role="img" aria-label="Recorded LP gains and losses by ranked game">
        {points.flatMap(({ matches }, index) => {
          const visible = index === 0 ? matches.slice(-1) : matches;
          return visible.map((game, offset) => {
            const delta = game.lp_delta;
            if (!delta) return null;
            const position = index === 0 ? 0 : index - 1 + (offset + 1) / visible.length;
            return <i key={game.id} data-loss={delta < 0 || undefined}
              style={{ left: xShare(position), height: Math.min(9, 3 + Math.abs(delta) / 8) }} />;
          });
        })}
      </div>
      <div className="tft-dash-times" aria-hidden>
        {ticks.map(index => <span key={index} style={{ left: xShare(index) }}>{when(points[index].at)?.replace(/ (min|h) /, unit => `${unit[1]} `)}</span>)}
      </div>
    </div>
    <div className="tft-dash-legend">
      {["1st", "2nd", "3rd", "4th", "5th–8th"].map((label, index) => <span key={label}><i data-tone={placeTone(index + 1)} />{label}</span>)}
      <span><i />Unmatched</span>
      <span className="tft-dash-snapshots">{points.length} snapshots</span>
    </div>
  </div>;
}

/** Zero or one snapshot: there is no trend to draw yet. */
function GraphStart({ point }: { point?: ReturnType<typeof chartPoints>[number] }) {
  return <div className="tft-dash-well tft-dash-start">
    {point && <RankCrest tier={crestForTier(point.tier)} size={28} mode="desktop" />}
    <b>{point ? `${rankLabel(point)} · ${point.lp} LP` : "No ranked history yet"}</b>
    <p>{point ? "The trend starts with your next recorded rank." : "Your first saved rank will appear here."}</p>
  </div>;
}

function RankBlock({ rank, region }: { rank: NonNullable<Dashboard["ranked"]>; region?: string | null }) {
  const step = nextStep(rank);
  const standing = serverRank(rank);
  const mark = rank.server_percent != null ? percentileMark(rank.server_percent) : null;
  return <div className="tft-dash-ranked">
    <div className="tft-dash-rank">
      <div className="tft-dash-emblem">
        <RankCrest tier={crestForTier(rank.tier)} size={74} mode="desktop" />
      </div>
      <div>
        <p className="tft-dash-label">Ranked</p>
        <h2>{rankLabel(rank)}</h2>
        <p className="tft-dash-lp">{rank.lp} LP</p>
        {step && <>
          <div className="tft-dash-bar" aria-hidden><i style={{ width: `${step.fill * 100}%` }} /></div>
          <p className="tft-dash-next">{step.label}</p>
        </>}
      </div>
    </div>
    {standing && <div className="tft-dash-server">
      <div className="tft-dash-server-head">
        <p className="tft-dash-label">Server ranking{region ? ` · ${region}` : ""}</p>
        {standing.percent && <b>{standing.percent}</b>}
      </div>
      {standing.place && <strong>{standing.place}</strong>}
      {mark != null && <div className="tft-dash-ladder">
        <i className="tft-dash-track" />
        <b className="tft-dash-mark" style={{ left: `${mark * 100}%` }} />
        {STOPS.map((stop, index) => <span key={stop} style={{ left: `${percentileMark(stop) * 100}%` }}>{STOP_LABEL[index]}</span>)}
      </div>}
    </div>}
  </div>;
}

function Duo({ rank }: { rank: NonNullable<Dashboard["double_up"]> }) {
  const top2 = rank.games && rank.top4 != null ? pct(rank.top4 / rank.games) : null;
  const hasStats = rank.games != null || top2 != null || rank.avg_place != null;
  return <aside className="tft-dash-duo">
    <div className="tft-dash-duo-line">
      <RankCrest tier={crestForTier(rank.tier)} size={28} mode="desktop" />
      <div>
        <p className="tft-dash-label">Double Up</p>
        <h3>{rankLabel(rank)} <span>{rank.lp} LP</span></h3>
      </div>
    </div>
    {hasStats && <div className="tft-dash-duo-stats">
      {rank.games != null && <span><b>{rank.games}</b> games</span>}
      {top2 && <span>Top 2 <b>{top2}</b></span>}
      {rank.avg_place != null && <span>Avg <b>{rank.avg_place.toFixed(2)}</b></span>}
    </div>}
  </aside>;
}

function Stats({ games, lp }: { games: SavedGame[]; lp: number | null }) {
  const summary = summarize(games, lp);
  const spread = placementSpread(games);
  const peak = Math.max(1, ...spread);
  const cells = [
    ["Games", String(summary.games), null],
    ["Avg place", summary.avgPlace == null ? null : summary.avgPlace.toFixed(2), null],
    ["Top 4", summary.top4 == null ? null : pct(summary.top4), null],
    ["Wins", summary.games ? String(summary.wins) : null, summary.winRate == null ? null : pct(summary.winRate)],
    ["Avg level", summary.avgLevel == null ? null : summary.avgLevel.toFixed(1), null],
    ["LP this set", summary.lp == null ? null : `${summary.lp > 0 ? "+" : ""}${summary.lp.toLocaleString("en-US")}`, summary.lp == null ? null : summary.lp >= 0 ? "up" : "down"],
  ] as const;

  return <section className="tft-dash-stats">
    <h2>Set performance</h2>
    <div className="tft-dash-metrics">
      {cells.flatMap(([label, value, extra]) => value == null ? [] : [<div key={label}>
        <span>{label}</span>
        <div>
          <b className={extra === "up" || extra === "down" ? extra : undefined}>{value}</b>
          {extra && extra !== "up" && extra !== "down" && <small>{extra}</small>}
        </div>
      </div>])}
    </div>
    {games.length > 0 && <div className="tft-dash-stat-group">
      <header><span>Placements</span><span>{gamesLabel(games.length)}</span></header>
      <div className="tft-dash-spread">
        {spread.map((count, index) => <div key={index}>
          <span style={{ height: `${count / peak * 100}%` }}>
            <b>{count}</b>
            {/* One segment per game while the gaps remain legible. */}
            <i data-tone={placeTone(index + 1)}
              style={{ backgroundSize: count && peak <= 20 ? `100% ${100 / count}%` : undefined }} />
          </span>
          <small>{ordinal(index + 1)}</small>
        </div>)}
      </div>
    </div>}
  </section>;
}

function Recent({ games }: { games: SavedGame[] }) {
  const recent = summarize(games.slice(0, STRIP), null);
  if (recent.avgPlace == null || recent.top4 == null) return null;
  return <section className="tft-dash-form">
    <div><h2>Last {recent.games}</h2><small>Newest first</small></div>
    <div><small>Avg place</small><b>{recent.avgPlace.toFixed(2)}</b></div>
    <div><small>Top 4</small><b>{pct(recent.top4)}</b></div>
    <div className="tft-dash-strip">
      {recent.strip.map((place, index) => <Place key={index} place={place} />)}
    </div>
  </section>;
}

function MetaList({ rows, assets, tab }: { rows: MetaRow[]; assets?: Assets; tab: Tab }) {
  if (!rows.length) return <EmptyState artwork={<MisoSprite size="sm" state="loaf-asleep" />} title="No data yet">Play more TFT games to see this breakdown.</EmptyState>;
  const art = (id: string) => tab === "traits" ? assets?.traits[id]
    : tab === "items" ? assets?.items[id]
    : tab === "augments" ? assets?.augments[id]
    : assets?.champions[id];
  return <div>
    {rows.slice(0, 5).map(row => <div className="tft-dash-row" key={`${row.id}|${row.second ?? ""}|${row.traits.map(trait => trait.id).join()}`}>
      <span className="tft-dash-faces">
        {tab === "comps" || tab === "units" ? <Portrait unit={{ api_name: row.id }} assets={assets} /> : <Art id={row.id} asset={art(row.id)} />}
        {tab === "comps" && row.second && <Portrait unit={{ api_name: row.second }} assets={assets} />}
      </span>
      <span className="tft-dash-comp">
        <b>{assetName(row.id, art(row.id))}</b>
        {tab === "comps" && <TraitLine traits={row.traits} assets={assets} />}
      </span>
      <span className="tft-dash-avg" data-tone={avgTone(row.avg)}>
        {row.avg.toFixed(2)}
        <small>{gamesLabel(row.games)}</small>
      </span>
    </div>)}
  </div>;
}

function Place({ place }: { place: number }) {
  return <span className="tft-place" data-tone={placeTone(place)} aria-label={`${ordinal(place)} place`}>
    <svg viewBox="0 0 40 44" aria-hidden>
      <path className="tft-place-rim" d="M20 0 39 10v23L20 44 1 33V10Z" />
      <path className="tft-place-face" d="M20 3 36 12v18L20 39 4 30V12Z" />
      <path fill="white" opacity=".3" d="M1 10 20 0l19 10-3 2-16-9-16 9Z" />
      <path fill="black" opacity=".16" d="M4 30 20 39l16-9 3 3-19 11L1 33Z" />
    </svg>
    <b>{place}</b>
  </span>;
}

function Lobby({ player, assets, levels }: { player: LobbyPlayer; assets?: Assets; levels: boolean }) {
  const traits = (player.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
  const [name, tag] = (player.name || "Player").split("#");
  return <div className="tft-lobby-row" data-me={player.me || undefined}>
    <span className="tft-lobby-who">
      <Place place={player.placement} />
      <span className="tft-lobby-name">
        <b>{name}</b>
        <span>
          {tag && <small>#{tag}</small>}
          {player.me && <em>You</em>}
          {player.partner && <em>Partner</em>}
        </span>
      </span>
    </span>
    {levels && <span className="tft-lobby-level">{player.level != null && <><span>Lv </span>{player.level}</>}</span>}
    <span className="tft-traits">{traits.map(trait => <TraitChip compact key={trait.api_name} row={{ id: trait.api_name, count: trait.count ?? undefined, tone: traitTone(trait.style), active: true }} asset={assets?.traits[trait.api_name]} />)}</span>
    <span className="tft-lobby-board">{(player.units ?? []).map((unit, index) => <Portrait key={`${unit.api_name}-${index}`} unit={unit} assets={assets} />)}</span>
  </div>;
}

export default function TftDashboard({ gameFound = false, accountId }: { gameFound?: boolean; accountId?: string | null }) {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState<20 | 50>(20);
  const [tab, setTab] = useState<Tab>("comps");
  const [queue, setQueue] = useState<Queue>("all");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);
  const dashboardQuery = useQuery({
    queryKey: ["tft_dashboard", accountId ?? ""],
    queryFn: () => invoke<Dashboard>("tft_dashboard"),
    enabled: accountId !== undefined,
    staleTime: 0,
  });
  useEffect(() => {
    const stop = listen("tft_pinned_comp_cleared", () => {
      void queryClient.invalidateQueries({ queryKey: ["tft_dashboard"] });
    });
    return () => { void stop.then(unlisten => unlisten()).catch(() => {}); };
  }, [queryClient]);
  const assetsQuery = useQuery({
    queryKey: ["tft_assets"],
    queryFn: () => invoke<Assets>("tft_assets"),
    staleTime: freshFor,
  });
  const data = dashboardQuery.data ?? null;
  const assets = assetsQuery.data;
  const error = dashboardQuery.error ? "Couldn't load the TFT dashboard." : "";
  const pending = dashboardQuery.isFetching;
  const reload = () => { void dashboardQuery.refetch(); };
  if (!data) return <div className="tft-dash">{error ? <Notice tone="error" action={<Button onClick={reload}>Retry</Button>}>{error}</Notice>
    : <Skeleton label="Loading TFT dashboard" rows={4} height={120} />}</div>;

  if (!data.games.length && !data.ranked && !data.double_up) {
    return <>
      {error && <Notice tone="error">{error}</Notice>}
      <DashboardEmpty game="tft" gameFound={gameFound} />
    </>;
  }

  const games = filterQueue(data.games, queue);
  const points = chartPoints(data.lp, data.games, limit);
  const net = lpDelta(points);
  const rows = meta(data.games);
  const seasonLp = lpDelta([...data.lp].reverse());
  const visible = games.slice(0, shown);
  const setLabel = data.set != null ? `Set ${data.set}` : null;
  const updated = data.source ? when(data.fetched_at * 1000) : null;
  const refreshButton = <Tooltip label="Refresh TFT dashboard">
    <Button type="button" variant="outline" size="icon-sm" className="tft-button tft-dash-refresh"
      aria-label="Refresh TFT dashboard" disabled={pending} onClick={reload}><RefreshCw size={14} /></Button>
  </Tooltip>;
  return <div className="tft-dash">
    {error && <Notice tone="error">{error}</Notice>}
    <header className="tft-dash-title">
      <img src={tftIcon} width={30} height={30} alt="" />
      <h1>Teamfight Tactics</h1>
      {setLabel && <span>{setLabel}</span>}
      <small>{updated && `${data.stale ? "Cached" : "Updated"} ${updated}`}</small>
      <Source id={data.source} stale={data.stale} />
      {refreshButton}
    </header>
    <div className="tft-dash-top">
      <section className="tft-dash-standing">
        {data.ranked ? <RankBlock rank={data.ranked} region={data.region} />
          : <div><p className="tft-dash-label">Ranked</p><h2>Rank unavailable</h2></div>}
        {data.double_up && <Duo rank={data.double_up} />}
      </section>
      <section className="tft-dash-graph">
        <div className="tft-dash-head">
          <h2>Ranked LP</h2>
          {net != null && <b className={net >= 0 ? "up" : "down"}>{net > 0 ? "+" : ""}{net} LP</b>}
          {points.length > 1 ? <div className="tft-dash-switch" role="group" aria-label="LP window">
            {([20, 50] as const).map(count => <Button key={count} type="button" variant="ghost" className="tft-button" aria-pressed={limit === count} onClick={() => setLimit(count)}>Last {count}</Button>)}
          </div> : <small>{points.length ? "1 snapshot" : "No snapshots"}</small>}
        </div>
        {points.length > 1 ? <Graph points={points} assets={assets} /> : <GraphStart point={points[0]} />}
      </section>
      <Stats games={data.games} lp={seasonLp} />
    </div>
    <div className="tft-dash-grid">
      <section className="tft-dash-history">
        <header>
          <h2>Match history</h2>
          <div className="tft-dash-switch" role="group" aria-label="Queue">
            {(["all", "ranked", "double"] as const).map(name => <Button key={name} type="button" variant="ghost" className="tft-button" aria-pressed={queue === name} onClick={() => { setQueue(name); setShown(PAGE); setOpen(null); }}>{name === "all" ? "All" : name === "ranked" ? "Ranked" : "Double Up"}</Button>)}
          </div>
        </header>
        <div className="tft-dash-ledger">
          {visible.length === 0 ? <EmptyState title="No matches found" icon={<DashboardIcon />}>Finished TFT games from this queue show up here.</EmptyState>
          : visible.map(game => {
            const expanded = open === game.id;
            const played = [when(game.at), durationLabel(game.duration)].filter(Boolean).join(" · ");
            const traits = (game.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
            const levels = game.lobby.some(player => player.level != null);
            return <div className="tft-match-entry" data-tone={placeTone(game.placement)} key={game.id}>
              <Button type="button" variant="ghost" className="tft-match" aria-expanded={expanded} aria-controls={`tft-lobby-${game.id}`} onClick={() => setOpen(expanded ? null : game.id)}>
                <Place place={game.placement} />
                <span className="tft-match-when"><b>{queueLabel(game.queue)}</b>{played && <small>{played}</small>}</span>
                <span className="tft-match-level">
                  {game.level != null && <span>Lv {game.level}</span>}
                  {game.lp_delta != null && <small className={game.lp_delta >= 0 ? "up" : "down"}>{game.lp_delta > 0 ? "+" : ""}{game.lp_delta} LP</small>}
                </span>
                <TraitChips traits={traits} assets={assets} />
                <BoardUnits units={game.units} assets={assets} />
                <AugmentIcons augments={game.augments} assets={assets} />
                <span className="tft-chevron" data-open={expanded || undefined}><ChevronDown size={16} aria-hidden /></span>
              </Button>
              <div className="tft-lobby" id={`tft-lobby-${game.id}`} data-levels={levels || undefined} hidden={!expanded}>
                {expanded && (game.lobby.length ? <>
                  <div className="tft-lobby-head"><span>Lobby</span>{levels && <span>Level</span>}<span>Traits</span><span>Final board</span></div>
                  {game.lobby.map((player, index) => <Lobby key={index} player={player} assets={assets} levels={levels} />)}
                </> : <EmptyState title="Lobby unavailable">Only your final board is available for this match.</EmptyState>)}
              </div>
            </div>;
          })}
        {shown < games.length && <div className="tft-more-wrap">
          <Button type="button" variant="outline" className="tft-button" onClick={() => setShown(count => count + PAGE)}>Load more</Button>
        </div>}
        </div>
      </section>
      <div className="tft-dash-side">
        <Recent games={data.games} />
        <section className="tft-dash-meta">
          <header>
            <h2>Most played</h2>
            <small>Avg place</small>
          </header>
          <div className="tft-dash-tabs" role="group" aria-label="Meta breakdown">
            {(Object.keys(TABS) as Tab[]).map(name => <Button key={name} type="button" variant="ghost" className="tft-button" aria-pressed={tab === name} onClick={() => setTab(name)}>{TABS[name]}</Button>)}
          </div>
          <MetaList rows={rows[tab]} assets={assets} tab={tab} />
        </section>
      </div>
    </div>
  </div>;
}
