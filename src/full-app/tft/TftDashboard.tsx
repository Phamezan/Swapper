import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useRetryableSource } from "../../lib/retryReact";
import { tftAssetsOptions } from "./queries";
import { Button } from "@/components/ui/button";
import { ChevronRight, RefreshCw, RotateCcw } from "@/components/icons/lucide";
import tftIcon from "../../assets/client-icons/tft.svg";
import { RankCrest } from "../../runes/RankCrest";
import { crestForTier } from "../buildLogic";
import { ladderScore, smoothPath } from "../dashboardModel";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { DashboardEmpty, MisoSprite } from "../ui/DashboardEmpty";
import { Tooltip } from "../ui/Tooltip";
import { Slider } from "../ui/Slider";
import { BackIcon, DashboardIcon } from "../ui/icons";
import { Art, TraitChip } from "./TftBoard";
import { CardTip, cardFor } from "./TftHoverCard";
import { BoardUnits, ItemIcons, Portrait } from "./TftDashUnits";
import { TftDaylight } from "./TftDaylight";
import { useFinishArt } from "./queries";
import { TftMatchFinish, useReducedMotion } from "./TftMatchFinish";
import { TftRecap } from "./TftMatchRecap";
import { queueName } from "./tftRecap";
import { ordinal, Place } from "./TftPlace";
import { assetName, type Assets } from "./model";
import {
  avgTone, carryUnit, chartPoints, durationLabel, filterQueue, gamesLabel, lpCardSide, lpDelta, lpScale, meta, moreGamesLabel, nextStep, percentileMark,
  placeTone, placementSpread, rankLabel, readQueueFilter, rememberQueueFilter, serverRank, summarize, traitTone,
  type Dashboard, type LobbyPlayer, type MetaRow, type QueueFilter, type SavedGame, type Trait, PAGE, STRIP,
} from "./dashboardModel";
import { finishAutoplay, finishPlayable, finishSeenKey, nextFinishGame, parseFinishSeen, savedFetchAction, type FinishSeen } from "./tftFinish";
import "./tft-comps.css";
import "./tft-dashboard.css";

const SOURCES = {
  lolchess: { icon: "/lolchess.png", label: "LoLCHESS.GG" },
  metatft: { icon: "/tft-sources/metatft.png", label: "MetaTFT" },
} as const;
const TABS = { comps: "Comps", traits: "Traits", units: "Units", items: "Items", augments: "Augments" } as const;
type Tab = keyof typeof TABS;
const STOPS = [0.1, 1, 10, 100];
const STOP_LABEL = ["Top 0.1%", "1%", "10%", "100%"];
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];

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

function AugmentIcons({ augments, assets, focusable = true }: { augments?: string[] | null; assets?: Assets; focusable?: boolean }) {
  return <span className="tft-augs">{(augments ?? []).slice(0, 3).map((id, index) => {
    const name = assetName(id, assets?.augments[id]);
    return <CardTip key={index} label={name} card={cardFor("augment", id, assets) ?? undefined} side="top">
      <span role="img" aria-label={name} tabIndex={focusable ? 0 : undefined} onPointerMove={event => event.stopPropagation()}><Art id={id} asset={assets?.augments[id]} /></span>
    </CardTip>;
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
                  <AugmentIcons augments={game.augments} assets={assets} focusable={false} />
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

function RankedStats({ games }: { games: SavedGame[] }) {
  const summary = summarize(games, "ranked");
  if (!summary.games) return null;
  // Each rate sits under its own count.
  const cells = [
    ["Games", String(summary.games)],
    ["Wins", String(summary.wins)],
    ["Top 4", String(summary.top4Games)],
    ["Avg place", summary.avgPlace?.toFixed(2)],
    ["Win rate", summary.winRate == null ? null : pct(summary.winRate)],
    ["Top 4 rate", summary.top4 == null ? null : pct(summary.top4)],
  ] as const;
  return <div className="tft-dash-metrics">
    {cells.map(([label, value]) => <div key={label}>
      <span>{label}</span>
      <div><b>{value}</b></div>
    </div>)}
  </div>;
}

function Placements({ games, queue, onQueue }: {
  games: SavedGame[]; queue: "ranked" | "double"; onQueue: (queue: "ranked" | "double") => void;
}) {
  const spread = placementSpread(games, queue);
  const played = spread.reduce((sum, count) => sum + count, 0);
  const peak = Math.max(1, ...spread);
  return <div className="tft-dash-stat-group">
    <header className="tft-dash-stats-head">
      <h2>Placements</h2>
      <div className="tft-dash-switch" role="group" aria-label="Placements queue">
        {(["ranked", "double"] as const).map(name => <Button key={name} type="button" variant="ghost" className="tft-button"
          aria-pressed={queue === name} onClick={() => onQueue(name)}>{name === "ranked" ? "Ranked" : "Double Up"}</Button>)}
      </div>
    </header>
    {played > 0 ? <div className="tft-dash-spread" style={{ "--places": spread.length } as CSSProperties}>
      {spread.map((count, index) => <div key={index}>
        <span style={{ height: `${count / peak * 100}%` }}>
          <b>{count}</b>
          {/* One segment per game while the gaps remain legible. */}
          <i data-tone={placeTone(index + 1)}
            style={{ backgroundSize: count && peak <= 20 ? `100% ${100 / count}%` : undefined }} />
        </span>
        <small>{ordinal(index + 1)}</small>
      </div>)}
    </div> : <p className="tft-dash-form-empty">No {queue === "double" ? "Double Up" : "Ranked"} games yet.</p>}
  </div>;
}

function Recent({ games, queue }: { games: SavedGame[]; queue: "ranked" | "double" }) {
  const recent = summarize(filterQueue(games, queue).slice(0, STRIP), queue);
  const avg = recent.avgPlace;
  const top = recent.top4;
  const empty = avg == null || top == null;
  const queueName = queue === "double" ? "Double Up" : "Ranked";
  return <section className="tft-dash-form" data-empty={empty || undefined}>
    <div><h2>Last {empty ? STRIP : recent.games}</h2><small>Newest first</small></div>
    {empty
      ? <p className="tft-dash-form-empty">No {queueName} games yet.</p>
      : <>
        <div><small>Avg place</small><b>{avg.toFixed(2)}</b></div>
        <div><small>{queue === "double" ? "Top 2" : "Top 4"}</small><b>{pct(top)}</b></div>
        <div className="tft-dash-strip">
          {recent.strip.map((place, index) => <Place key={index} place={place} />)}
        </div>
      </>}
  </section>;
}

function MetaList({ rows, assets, tab, queue }: { rows: MetaRow[]; assets?: Assets; tab: Tab; queue: "ranked" | "double" }) {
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
      <span className="tft-dash-avg" data-tone={avgTone(row.avg, queue)}>
        {row.avg.toFixed(2)}
        <small>{gamesLabel(row.games)}</small>
      </span>
    </div>)}
  </div>;
}

/** `you`: the dashboard's own board is the signed-in user's, not a player opened from a lobby. */
function Lobby({ player, assets, levels, you, onOpenPlayer }: {
  player: LobbyPlayer; assets?: Assets; levels: boolean; you: boolean; onOpenPlayer?: (riotId: string) => void;
}) {
  const traits = (player.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
  const [name, tag] = (player.name || "Player").split("#");
  const stillPlaying = player.still_playing === true;
  return <div className="tft-lobby-row" data-me={player.me || undefined} data-still-playing={stillPlaying || undefined}>
    <span className="tft-lobby-who">
      {stillPlaying ? <span className="tft-lobby-live" aria-hidden>—</span> : <Place place={player.placement} />}
      <span className="tft-lobby-name">
        {tag && !player.me && onOpenPlayer
          ? <button type="button" className="tft-lobby-open" aria-label={`Open ${player.name}`} onClick={() => onOpenPlayer(player.name!)}><b>{name}</b><ChevronRight size={15} aria-hidden /></button>
          : <b>{name}</b>}
        <span>
          {tag && <small>#{tag}</small>}
          {player.me && you && <em>You</em>}
          {player.partner && <em>Partner</em>}
          {stillPlaying && <em>Alive when you left</em>}
        </span>
      </span>
    </span>
    {levels && <span className="tft-lobby-level">{player.level != null && <><span>Lv </span>{player.level}</>}</span>}
    <span className="tft-traits">{traits.map(trait => <TraitChip compact key={trait.api_name} row={{ id: trait.api_name, count: trait.count ?? undefined, tone: traitTone(trait.style), active: true }} asset={assets?.traits[trait.api_name]} />)}</span>
    <span className="tft-lobby-board">{(player.units ?? []).map((unit, index) => <Portrait key={`${unit.api_name}-${index}`} unit={unit} assets={assets} />)}</span>
  </div>;
}

/** The signed-in account's dashboard or, with `player`, the same page for a Riot ID opened from a lobby. */
export default function TftDashboard({ gameFound = false, accountId, player, onOpenPlayer, onBack, recapGameId, onOpenRecap, onCloseRecap }: {
  gameFound?: boolean; accountId?: string | null; player?: string; onOpenPlayer?: (riotId: string) => void; onBack?: () => void;
  recapGameId?: number | null; onOpenRecap?: (gameId: number) => void; onCloseRecap?: () => void;
}) {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState<20 | 50>(20);
  const [tab, setTab] = useState<Tab>("comps");
  const [queue, setQueue] = useState<QueueFilter>(() => readQueueFilter(accountId, player));
  const [perfQueue, setPerfQueue] = useState<"ranked" | "double">("ranked");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(() => recapGameId ?? null);
  const [finishing, setFinishing] = useState<{ game: SavedGame; key: number; lp: Dashboard["lp"]; games: SavedGame[] } | null>(null);
  const [localRecap, setLocalRecap] = useState<{ gameId: number; returnFocusTo: HTMLElement | null } | null>(null);
  const recapFocusRef = useRef<HTMLElement | null>(null);
  const controlledRecap = recapGameId !== undefined;
  const activeRecapId = controlledRecap ? recapGameId : (localRecap?.gameId ?? null);
  const closeRecap = useCallback(() => {
    if (controlledRecap) onCloseRecap?.();
    else setLocalRecap(null);
  }, [controlledRecap, onCloseRecap]);
  const openRecap = useCallback((game: SavedGame, opener: HTMLElement | null) => {
    recapFocusRef.current = opener;
    if (controlledRecap) onOpenRecap?.(game.id);
    else setLocalRecap({ gameId: game.id, returnFocusTo: opener });
  }, [controlledRecap, onOpenRecap]);
  const pickQueue = (name: QueueFilter) => {
    setQueue(name);
    rememberQueueFilter(accountId, player, name);
    setShown(PAGE);
    setOpen(null);
  };
  useEffect(() => {
    setQueue(readQueueFilter(accountId, player));
  }, [accountId, player]);
  const recapArt = useFinishArt();
  const recapReduced = useReducedMotion();
  const [pageVisible, setPageVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  const [focused, setFocused] = useState(() => typeof document === "undefined" || document.hasFocus());
  const savedPending = useRef(false);
  const pendingSeen = useRef<{ key: string; seen: FinishSeen } | null>(null);
  const pageVisibleRef = useRef(pageVisible);
  pageVisibleRef.current = pageVisible;
  const dashboardQuery = useQuery({
    queryKey: player ? ["tft_player", accountId ?? "", player] : ["tft_dashboard", accountId ?? ""],
    queryFn: () => player ? invoke<Dashboard>("tft_player", { riotId: player }) : invoke<Dashboard>("tft_dashboard"),
    enabled: accountId !== undefined,
    staleTime: 0,
  });
  const assetsQuery = useQuery(tftAssetsOptions());
  const data = dashboardQuery.data ?? null;
  const assets = assetsQuery.data;
  const error = dashboardQuery.error ? player ? `Couldn't load ${player}.` : "Couldn't load the TFT dashboard." : "";
  const pending = dashboardQuery.isFetching;
  const accountRef = useRef(accountId);
  accountRef.current = accountId;
  const reload = () => { void dashboardQuery.refetch(); };
  const storeSeen = useCallback((entry: { key: string; seen: FinishSeen }) => {
    try { localStorage.setItem(entry.key, JSON.stringify(entry.seen)); } catch { /* storage unavailable */ }
  }, []);
  const finishSeen = useCallback(() => {
    const pendingStore = pendingSeen.current;
    if (!pendingStore) return;
    pendingSeen.current = null;
    storeSeen(pendingStore);
  }, [storeSeen]);
  const finishDone = useCallback(() => {
    finishSeen();
    setFinishing(null);
  }, [finishSeen]);
  const replay = useCallback((game: SavedGame) => {
    pendingSeen.current = null;
    setFinishing(previous => ({ game, key: (previous?.key ?? 0) + 1, lp: data?.lp ?? [], games: data?.games ?? [] }));
  }, [data]);
  useEffect(() => {
    const saved = () => {
      savedPending.current = true;
      const inFlight = queryClient.isFetching({ queryKey: ["tft_dashboard", accountRef.current ?? ""], exact: true }) > 0;
      const action = savedFetchAction({ visible: pageVisibleRef.current, inFlight });
      if (action === "refetch") {
        savedPending.current = false;
        void queryClient.invalidateQueries({ queryKey: ["tft_dashboard"] });
      }
    };
    const stops = [
      // Rust sends these after a game or track write: the same path, so a second waits instead of restarting the fetch.
      listen("tft_pinned_comp_cleared", saved),
      listen("tft_game_saved", saved),
      listen("tft_track_saved", saved),
    ];
    return () => { stops.forEach(stop => void stop.then(unlisten => unlisten()).catch(() => {})); };
  }, [queryClient]);
  useEffect(() => {
    const syncVisibility = () => {
      const next = typeof document === "undefined" || document.visibilityState !== "hidden";
      pageVisibleRef.current = next;
      setPageVisible(next);
    };
    const onFocus = () => setFocused(typeof document === "undefined" || document.hasFocus());
    const onBlur = () => setFocused(false);
    syncVisibility();
    onFocus();
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  useEffect(() => {
    if (dashboardQuery.isFetching || !pageVisible || !savedPending.current) return;
    savedPending.current = false;
    void queryClient.invalidateQueries({ queryKey: ["tft_dashboard"] });
  }, [dashboardQuery.isFetching, pageVisible, queryClient]);
  const previousAccountId = useRef<string | null>(accountId ?? null);
  useEffect(() => {
    if (accountId == null) return;
    const previous = previousAccountId.current;
    previousAccountId.current = accountId;
    // Close only when a known account switches to a different one, never on mount or first load.
    if (previous == null || previous === accountId) return;
    pendingSeen.current = null;
    setFinishing(null);
    if (controlledRecap) {
      if (recapGameId != null) onCloseRecap?.();
    } else {
      setLocalRecap(null);
    }
  }, [accountId]);
  useEffect(() => {
    if (recapGameId != null) setOpen(recapGameId);
    if (recapGameId == null || !data) return;
    if (!data.games.some(game => game.id === recapGameId)) return;
    const filtered = filterQueue(data.games, queue);
    const inQueue = filtered.some(game => game.id === recapGameId);
    // Reveal a match hidden by the remembered queue filter for this visit without overwriting it.
    if (!inQueue && queue !== "all") setQueue("all");
    const list = inQueue ? filtered : data.games;
    const index = list.findIndex(game => game.id === recapGameId);
    if (index >= 0) setShown(count => Math.max(count, Math.ceil((index + 1) / PAGE) * PAGE));
  }, [recapGameId, data, queue]);
  useEffect(() => {
    if (!controlledRecap || recapGameId == null || !data) return;
    const found = data.games.find(game => game.id === recapGameId);
    if (!found || !finishPlayable(found)) onCloseRecap?.();
  }, [controlledRecap, data, recapGameId, onCloseRecap]);
  useEffect(() => {
    if (pageVisible && focused) return;
    // Only a finish still falling plays again later. A shown result waits for the user.
    if (!pendingSeen.current) return;
    pendingSeen.current = null;
    setFinishing(null);
  }, [pageVisible, focused]);
  useEffect(() => {
    if (!data || player) return;
    const key = finishSeenKey(accountId ?? "");
    let raw: string | null = null;
    try { raw = localStorage.getItem(key); } catch { /* storage unavailable */ }
    const seen = parseFinishSeen(raw);
    const choice = nextFinishGame(data.games, seen, Date.now());
    const action = finishAutoplay(choice, { visible: pageVisible, focused, busy: finishing != null || activeRecapId != null });
    if (action === "store") {
      if (seen?.id !== choice.seen.id || seen?.at !== choice.seen.at) {
        storeSeen({ key, seen: choice.seen });
      }
      return;
    }
    if (action !== "play" || !choice.game) return;
    pendingSeen.current = { key, seen: choice.seen };
    setFinishing({ game: choice.game, key: 1, lp: data.lp, games: data.games });
  }, [accountId, data, player, pageVisible, focused, finishing, activeRecapId, storeSeen]);
  const back = onBack && <button type="button" className="tft-dash-back" onClick={onBack}><BackIcon size={16} />Back</button>;
  if (!data) return <div className="tft-dash">{back}{error ? <Notice tone="error" action={<Button onClick={reload}>Retry</Button>}>{error}</Notice>
    : <Skeleton label="Loading TFT dashboard" rows={4} height={120} />}</div>;

  const matchesStatus = data.matches_status ?? "ok";
  if (!data.games.length && !data.ranked && !data.double_up) {
    if (matchesStatus === "no_region") return <div className="tft-dash">{back}
      <Notice tone="warn">Can't look up TFT match history because this account's region isn't known yet.</Notice>
    </div>;
    if (matchesStatus === "no_set") return <div className="tft-dash">{back}
      <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>
        Can't look up TFT match history because the current set couldn't be loaded.
      </Notice>
    </div>;
    if (matchesStatus === "unavailable") return <div className="tft-dash">{back}
      <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>
        {player ? `Couldn't load match history for ${player}.` : "Couldn't load TFT match history."} LoLCHESS and MetaTFT didn't respond.
      </Notice>
    </div>;
    if (player) return <div className="tft-dash">{back}
      <EmptyState title={`No TFT games found for ${player}`}>LoLCHESS and MetaTFT have no ranked games for this player in the current set.</EmptyState>
    </div>;
    return <>
      {error && <Notice tone="error">{error}</Notice>}
      <DashboardEmpty game="tft" gameFound={gameFound} />
    </>;
  }

  const games = filterQueue(data.games, queue);
  const finishingGame = finishing ? (data.games.find(game => game.id === finishing.game.id) ?? finishing.game) : null;
  const recapGame = activeRecapId != null ? (data.games.find(game => game.id === activeRecapId) ?? null) : null;
  const recapShown = Boolean(recapGame && finishPlayable(recapGame));
  const points = chartPoints(data.lp, data.games, limit);
  const net = lpDelta(points);
  const rows = meta(data.games, perfQueue);
  const visible = games.slice(0, shown);
  const [playerName, playerTag] = player?.split("#") ?? [];
  const setLabel = data.set != null ? `Set ${data.set}` : null;
  const updated = data.source ? when(data.fetched_at * 1000) : null;
  const matchesUpdated = data.matches_fetched_at != null ? when(data.matches_fetched_at * 1000) : null;
  const stampLabel = updated
    ? data.stale ? `Cached ${updated}`
      : (data.matches_stale || matchesStatus === "unavailable") ? `Rank updated ${updated}`
      : `Updated ${updated}`
    : null;
  const hasAugments = (game: SavedGame) => !player && (game.augments?.length ?? 0) > 0;
  const tabs = (Object.keys(TABS) as Tab[]).filter(name => !player || name !== "augments");
  const refreshButton = <Tooltip label={player ? "Refresh player" : "Refresh TFT dashboard"}>
    <Button type="button" variant="outline" size="icon-sm" className="tft-button tft-dash-refresh"
      aria-label={player ? "Refresh player" : "Refresh TFT dashboard"} disabled={pending} onClick={reload}><RefreshCw size={14} /></Button>
  </Tooltip>;
  return <>
    <div className="tft-dash" inert={recapShown}>
    {error && <Notice tone="error">{error}</Notice>}
    <TftDaylight />
    {back}
    <header className="tft-dash-title">
      <img src={tftIcon} width={30} height={30} alt="" />
      <h1>{playerName ? <>{playerName}<small>#{playerTag}</small></> : "Teamfight Tactics"}</h1>
      {setLabel && <span className="tft-page-meta">{setLabel}</span>}
      <small>{stampLabel}</small>
      <Source id={data.source} stale={data.stale} />
      {refreshButton}
    </header>
    <div className="tft-dash-top">
      <section className="tft-dash-standing">
        {data.ranked ? <RankBlock rank={data.ranked} region={data.region} />
          : <div><p className="tft-dash-label">Ranked</p><h2>Rank unavailable</h2></div>}
        <RankedStats games={data.games} />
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
      <section className="tft-dash-stats">
        {data.double_up && <Duo rank={data.double_up} />}
        <Placements games={data.games} queue={perfQueue} onQueue={setPerfQueue} />
      </section>
    </div>
    <div className="tft-dash-grid">
      <section className="tft-dash-history">
        <header>
          <h2>Match history</h2>
          {!player && visible[0] && finishPlayable(visible[0]) && <Tooltip label="Replay the finish of your last game">
            <Button type="button" variant="ghost" size="sm" className="tft-button tft-match-replay" aria-label="Replay last game" onClick={() => replay(visible[0])}>
              <RotateCcw size={14} aria-hidden /><span>Replay last game</span>
            </Button>
          </Tooltip>}
          <div className="tft-dash-switch" role="group" aria-label="Queue">
            {(["all", "ranked", "double"] as const).map(name => <Button key={name} type="button" variant="ghost" className="tft-button" aria-pressed={queue === name} onClick={() => pickQueue(name)}>{name === "all" ? "All" : name === "ranked" ? "Ranked" : "Double Up"}</Button>)}
          </div>
        </header>
        {data.matches_stale && <Notice tone="warn" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>
          Showing cached matches{matchesUpdated ? ` from ${matchesUpdated}` : ""}. Couldn't refresh match history.
        </Notice>}
        {matchesStatus === "unavailable" && data.games.length > 0 && <Notice tone="warn" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>
          Couldn't refresh match history. Showing locally saved games.
        </Notice>}
        {matchesStatus === "no_set" && <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>
          Can't look up match history because the current set couldn't be loaded.
        </Notice>}
        {matchesStatus === "no_region" && <Notice tone="warn">
          Can't look up match history because this account's region isn't known yet.
        </Notice>}
        <div className="tft-dash-ledger">
          {visible.length === 0 ? matchesStatus === "unavailable"
            ? <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>Couldn't load match history. LoLCHESS and MetaTFT didn't respond.</Notice>
            : (matchesStatus === "no_set" || matchesStatus === "no_region") ? null
            : <EmptyState title="No matches found" icon={<DashboardIcon />}>Finished TFT games from this queue show up here.</EmptyState>
          : visible.map(game => {
            const expanded = open === game.id;
            const traits = (game.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 3);
            const levels = game.lobby.some(player => player.level != null);
            const carry = carryUnit(game);
            const others = carry ? (game.units ?? []).filter(unit => unit !== carry) : [];
            const played = when(game.at);
            const duration = durationLabel(game.duration);
            const canRecap = !player && finishPlayable(game);
            return <div className="tft-match-entry" data-tone={placeTone(game.placement)} data-game-id={game.id} key={game.id}>
              <div className="tft-match-row">
                <Button type="button" variant="ghost" className="tft-match" aria-expanded={expanded} aria-controls={`tft-lobby-${game.id}`} onClick={() => setOpen(expanded ? null : game.id)}>
                  <Place place={game.placement} />
                  <span className="tft-match-comp">
                    <b>{carry ? assetName(carry.api_name, assets?.champions[carry.api_name]) : "No board"}</b>
                    {traits.length > 0 && <TraitChips traits={traits} assets={assets} />}
                  </span>
                  {carry && <span className="tft-match-carry"><Portrait unit={{ ...carry, items: [] }} assets={assets} /></span>}
                  <ItemIcons items={carry?.items} assets={assets} />
                  {others.length > 0 && <span className="tft-match-others">
                    {others.map((unit, unitIndex) => <Portrait key={`${unit.api_name}-${unitIndex}`} unit={{ ...unit, items: [] }} assets={assets} />)}
                  </span>}
                  <span className="tft-match-result">
                    {game.lp_delta != null && <b className={game.lp_delta >= 0 ? "up" : "down"}>{game.lp_delta > 0 ? "+" : ""}{game.lp_delta} LP</b>}
                    {game.level != null && <span>Lv {game.level}</span>}
                  </span>
                  <span className="tft-match-when"><b>{queueName(game.queue)}</b>{played && <small>{played}</small>}</span>
                </Button>
              </div>
              <div className="tft-lobby" id={`tft-lobby-${game.id}`} data-levels={levels || undefined} hidden={!expanded}>
                {expanded && <>
                  {(hasAugments(game) || duration || canRecap) && <div className="tft-lobby-meta">
                    {hasAugments(game) && <span className="tft-lobby-meta-item"><span>Augments</span><AugmentIcons augments={game.augments} assets={assets} /></span>}
                    {duration && <span className="tft-lobby-meta-item"><span>Duration</span><b>{duration}</b></span>}
                    {canRecap && (
                      <Button type="button" variant="outline" size="sm" className="tft-button tft-recap-open"
                        onClick={event => openRecap(game, event.currentTarget)}>
                        Match recap
                      </Button>
                    )}
                  </div>}
                  {game.lobby.length ? <>
                    <div className="tft-lobby-head"><span>Lobby</span>{levels && <span>Level</span>}<span>Traits</span><span>{game.lobby.some(seat => seat.still_playing) ? "Board" : "Final board"}</span></div>
                    {game.lobby.map((seat, seatIndex) => <Lobby key={seatIndex} player={seat} assets={assets} levels={levels} you={!player} onOpenPlayer={onOpenPlayer} />)}
                  </> : <EmptyState title="Lobby unavailable">Only this final board is available for this match.</EmptyState>}
                </>}
              </div>
            </div>;
          })}
        {shown < games.length && <div className="tft-more-wrap">
          <Button type="button" variant="outline" className="tft-button" onClick={() => setShown(count => count + PAGE)}>Load more</Button>
        </div>}
        </div>
      </section>
      <div className="tft-dash-side">
        <Recent games={data.games} queue={perfQueue} />
        <section className="tft-dash-meta">
          <header>
            <h2>Most played</h2>
            <small>{perfQueue === "double" ? "Double Up avg place" : "Ranked avg place"}</small>
          </header>
          <div className="tft-dash-tabs" role="group" aria-label="Meta breakdown">
            {tabs.map(name => <Button key={name} type="button" variant="ghost" className="tft-button" aria-pressed={tab === name} onClick={() => setTab(name)}>{TABS[name]}</Button>)}
          </div>
          <MetaList rows={rows[tab]} assets={assets} tab={tab} queue={perfQueue} />
        </section>
      </div>
    </div>
    {finishing && finishingGame && <TftMatchFinish key={finishing.key} game={finishingGame} lp={data.lp} games={data.games} ranked={data.ranked} assets={assets} onDone={finishDone} onSeen={finishSeen} />}
  </div>
    {recapShown && recapGame && <TftRecap game={recapGame} games={data.games} ranked={data.ranked} assets={assets} art={recapArt} reduced={recapReduced} returnFocusTo={controlledRecap ? recapFocusRef.current : (localRecap?.returnFocusTo ?? null)} onClose={closeRecap} />}
  </>;
}
