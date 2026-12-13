import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronDown, RefreshCw } from "@/components/icons/lucide";
import tftIcon from "../../assets/client-icons/tft.svg";
import { RankCrest } from "../../runes/RankCrest";
import { crestForTier } from "../buildLogic";
import { ladderScore } from "../dashboardModel";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { DashboardEmpty, MisoSprite } from "../ui/DashboardEmpty";
import { Tooltip } from "../ui/Tooltip";
import { DashboardIcon } from "../ui/icons";
import { Art, TraitChip } from "./TftBoard";
import { assetName, type Assets } from "./model";
import {
  avgTone, chartPoints, durationLabel, filterQueue, gamesLabel, lpDelta, meta, nextStep, percentileMark,
  placeTone, placementSpread, rankLabel, serverRank, summarize, traitTone,
  type Dashboard, type LobbyPlayer, type MetaRow, type SavedGame, type Unit, PAGE, STRIP,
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
const SHORT: Record<string, string> = {
  IRON: "Ir", BRONZE: "B", SILVER: "S", GOLD: "G", PLATINUM: "P", EMERALD: "E", DIAMOND: "D", MASTER: "M",
};
const DIVS = ["IV", "III", "II", "I"];
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];

function Source({ id, stale = false }: { id?: string | null; stale?: boolean }) {
  const [failed, setFailed] = useState<string>();
  const source = id === "metatft" ? SOURCES.metatft : id === "lolchess" ? SOURCES.lolchess : null;
  if (!source) return null;
  return <Tooltip label={stale ? `${source.label} · saved earlier` : source.label}>
    <span className="tft-source-avatar" aria-label={source.label} tabIndex={0}>
      {failed === source.icon ? source.label.charAt(0) : <img src={source.icon} alt="" onError={() => setFailed(source.icon)} />}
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

function Portrait({ unit, assets }: { unit: Unit; assets?: Assets }) {
  const stars = Math.min(unit.stars ?? 0, 4);
  const items = (unit.items ?? []).slice(0, 3);
  const champion = assets?.champions[unit.api_name];
  return <span className="tft-unit" data-cost={assets?.champion_costs[unit.api_name]} data-stars={stars} role="img"
    aria-label={[assetName(unit.api_name, champion), stars > 0 && `${stars} stars`, ...items.map(id => assetName(id, assets?.items[id]))].filter(Boolean).join(", ")}>
    <span className="tft-unit-frame"><Art id={unit.api_name} asset={champion} /></span>
    {stars > 1 && <span className="tft-unit-stars" aria-hidden>{Array.from({ length: stars }, (_, index) => <i key={index} />)}</span>}
    {items.length > 0 && <span className="tft-unit-items">{items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}</span>}
  </span>;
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

function Graph({ points }: { points: ReturnType<typeof chartPoints> }) {
  const fill = useId();
  const [cursor, setCursor] = useState<number | null>(null);
  const scores = points.map(point => ladderScore({
    tier: point.tier.toUpperCase(), division: (point.division ?? "").toUpperCase(), lp: point.lp,
  }));
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const span = Math.max(1, max - min);
  const lo = min - span * 0.08;
  const hi = max + span * 0.08;
  const yOf = (score: number) => 14 + (1 - (score - lo) / (hi - lo)) * 148;
  const xOf = (index: number) => 1 + index / (points.length - 1) * 398;
  const line = scores.map((score, index) => `${xOf(index)},${yOf(score)}`).join(" ");
  const divisions = TIERS.flatMap((tier, tierIndex) => DIVS.map((division, divisionIndex) => {
    const score = tierIndex * 400 + divisionIndex * 100;
    return score >= lo && score <= hi ? { score, label: `${SHORT[tier]} ${division}` } : null;
  })).filter((row): row is { score: number; label: string } => row != null);
  const guides = divisions.filter((_, i) => i % Math.ceil(divisions.length / 5) === 0);
  const latest = points.length - 1;
  const selected = Math.min(cursor ?? latest, latest);
  const point = points[selected];
  const reading = `${rankLabel(point)} · ${point.lp} LP${point.placement == null ? "" : ` · ${ordinal(point.placement)} place`}`;
  const yShare = (score: number) => `${yOf(score) / 190 * 100}%`;
  const promoted = points.reduce((lastPromotion, point, index) =>
    index > 0 && point.tier !== points[index - 1].tier && scores[index] > scores[index - 1] ? index : lastPromotion, -1);
  return <div className="tft-dash-plot">
    <div className="tft-dash-y" aria-hidden>
      {guides.map(guide => <span key={guide.label} style={{ top: yShare(guide.score) }}>{guide.label}</span>)}
    </div>
    <div className="tft-dash-field"
      onPointerMove={event => {
        const { left, width } = event.currentTarget.getBoundingClientRect();
        setCursor(Math.max(0, Math.round((event.clientX - left) / width * latest)));
      }}
      onPointerLeave={() => setCursor(null)}>
      <input type="range" min={0} max={latest} value={selected} aria-label="Ranked LP history"
        aria-valuetext={`Snapshot ${selected + 1} of ${points.length}, ${reading}`}
        onChange={event => setCursor(event.target.valueAsNumber)}
        onBlur={() => setCursor(null)} />
      <svg viewBox="0 0 400 190" preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id={fill} x2="0" y2="1">
          <stop stopColor="var(--ui-brand)" stopOpacity=".22" />
          <stop offset="1" stopColor="var(--ui-brand)" stopOpacity="0" />
        </linearGradient></defs>
        {guides.map(guide => <line key={guide.label} x1="0" x2="400" y1={yOf(guide.score)} y2={yOf(guide.score)}
          stroke={guide === guides[guides.length - 1] ? "var(--ui-line-3)" : "var(--ui-line-1)"}
          strokeDasharray={guide === guides[guides.length - 1] ? "3 5" : undefined} vectorEffect="non-scaling-stroke" />)}
        <polygon points={`1,190 ${line} 399,190`} fill={`url(#${fill})`} />
        <polyline points={line} fill="none" stroke="var(--ui-brand)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      {scores.map((score, index) => <i key={index} className="tft-dash-point"
        data-tone={points[index].placement == null ? undefined : placeTone(points[index].placement)}
        style={{ left: `${xOf(index) / 4}%`, top: yShare(score) }} />)}
      {cursor != null && <span className="tft-dash-cursor" style={{ left: `${xOf(selected) / 4}%` }} />}
      {cursor == null && promoted >= 0 && <span className="tft-dash-promotion" style={{ left: `clamp(38px, ${xOf(promoted) / 4}%, 100% - 85px)`, top: yShare(scores[promoted]) }}>Promoted</span>}
    </div>
    <div className="tft-dash-axis">
      <span>{selected === latest ? `${points.length} snapshots` : `Snapshot ${selected + 1} of ${points.length}`}</span>
      <span>{selected === latest && "Latest · "}{reading}</span>
    </div>
    <div className="tft-dash-legend">
      {["1st", "2nd", "3rd", "4th", "5th–8th"].map((label, index) => <span key={label}><i data-tone={placeTone(index + 1)} />{label}</span>)}
    </div>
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
      <header>Placements · {gamesLabel(games.length)}</header>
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

export default function TftDashboard({ gameFound = false }: { gameFound?: boolean }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [assets, setAssets] = useState<Assets>();
  const [error, setError] = useState("");
  const [limit, setLimit] = useState<20 | 50>(20);
  const [tab, setTab] = useState<Tab>("comps");
  const [queue, setQueue] = useState<Queue>("all");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(true);

  useEffect(() => {
    let live = true;
    invoke<Dashboard>("tft_dashboard").then(next => {
      if (live) setData(next);
    }, () => {
      if (live) setError("Couldn't load the TFT dashboard.");
    }).finally(() => {
      if (live) setPending(false);
    });
    return () => { live = false; };
  }, [refresh]);

  useEffect(() => {
    let live = true;
    invoke<Assets>("tft_assets").then(next => { if (live) setAssets(next); }, () => {});
    return () => { live = false; };
  }, []);

  const reload = () => {
    setPending(true);
    setError("");
    setRefresh(value => value + 1);
  };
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
      {points.length > 1 && <section className="tft-dash-graph">
        <div className="tft-dash-head">
          <h2>Ranked LP</h2>
          {net != null && <b className={net >= 0 ? "up" : "down"}>{net > 0 ? "+" : ""}{net} LP</b>}
          <div className="tft-dash-switch" role="group" aria-label="LP window">
            {([20, 50] as const).map(count => <Button key={count} type="button" variant="ghost" className="tft-button" aria-pressed={limit === count} onClick={() => setLimit(count)}>Last {count}</Button>)}
          </div>
        </div>
        <Graph points={points} />
      </section>}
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
                <span className="tft-traits">{traits.map(trait => <span className="tft-trait" data-tone={traitTone(trait.style)} key={trait.api_name}><span className="tft-trait-icon"><Art id={trait.api_name} asset={assets?.traits[trait.api_name]} /></span>{trait.count != null && <strong>{trait.count}</strong>}</span>)}</span>
                <span className="tft-match-board">{(game.units ?? []).map((unit, unitIndex) => <Portrait key={`${unit.api_name}-${unitIndex}`} unit={unit} assets={assets} />)}</span>
                <span className="tft-augs">{(game.augments ?? []).slice(0, 3).map((id, index) => <span key={index} role="img" aria-label={assetName(id, assets?.augments[id])}><Art id={id} asset={assets?.augments[id]} /></span>)}</span>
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
