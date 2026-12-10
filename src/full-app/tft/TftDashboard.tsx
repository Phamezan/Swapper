import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronDown } from "@/components/icons/lucide";
import { RankCrest } from "../../runes/RankCrest";
import { crestForTier } from "../buildLogic";
import { ladderScore } from "../dashboardModel";
import { PageHeader } from "../ui/PageHeader";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { DashboardIcon } from "../ui/icons";
import { Art, TraitChip } from "./TftBoard";
import { assetName, type Assets } from "./model";
import {
  avgTone, chartPoints, durationLabel, filterQueue, gamesLabel, lpDelta, meta, nextStep, percentileMark,
  placeTone, placementSpread, rankLabel, serverRank, summarize, titleTier, traitTone,
  type Dashboard, type LobbyPlayer, type MetaRow, type SavedGame, type Unit, PAGE,
} from "./dashboardModel";
import "./tft-comps.css";
import "./tft-dashboard.css";

const SOURCES = {
  lolchess: { icon: "https://cdn.dak.gg/tft/images2/favicon/favicon-32x32.png", label: "LoLCHESS.GG" },
  metatft: { icon: "https://www.metatft.com/MetaTFTLogo.png", label: "MetaTFT" },
} as const;
// CommunityDragon has no TFT19 splash yet. This Ahri tile is the live set splash (HTTP 200).
const SET_ART = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/tft18_ahri/skins/base/images/tft18_ahri_splash_tile_27.tft_set18.png";
const TABS = ["comps", "traits", "units", "items", "augments"] as const;
type Tab = typeof TABS[number];
type Queue = "all" | "ranked" | "double";
const STOPS = [0.1, 1, 10, 100];
const STOP_LABEL = ["Top 0.1%", "1%", "10%", "All players"];
const SHORT: Record<string, string> = {
  IRON: "Ir", BRONZE: "B", SILVER: "S", GOLD: "G", PLATINUM: "P", EMERALD: "E", DIAMOND: "D", MASTER: "M",
};
const DIVS = ["IV", "III", "II", "I"];
const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];

function Source({ id, stale = false }: { id?: string | null; stale?: boolean }) {
  const source = id === "metatft" ? SOURCES.metatft : id === "lolchess" ? SOURCES.lolchess : null;
  if (!source) return null;
  return <Tooltip label={stale ? `${source.label} · saved earlier` : source.label}>
    <img className="tft-source-avatar" src={source.icon} alt="" tabIndex={0} />
  </Tooltip>;
}

function pct(value: number) {
  return `${Math.round(value * 100)}%`;
}

function when(at?: number | null) {
  if (at == null) return null;
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 14 ? `${days}d ago` : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
}

function queueLabel(queue: string) {
  return queue === "double" ? "Double Up" : queue === "ranked" ? "Ranked" : "TFT";
}

function dotColor(place?: number) {
  if (place === 1) return "var(--ui-tier-splus)";
  if (place != null && place <= 4) return "var(--ui-win)";
  if (place === 8) return "var(--ui-loss)";
  return "var(--ui-text-3)";
}

function Portrait({ unit, assets }: { unit: Unit; assets?: Assets }) {
  const stars = Math.min(unit.stars ?? 0, 3);
  const items = (unit.items ?? []).slice(0, 3);
  return <span className="tft-dash-unit">
    {stars > 1 && <span className="tft-dash-stars" aria-hidden>{Array.from({ length: stars }, (_, index) => <i key={index} />)}</span>}
    <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
    {items.length > 0 && <span className="tft-dash-items">{items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}</span>}
  </span>;
}

function TraitLine({ traits, assets }: { traits: { id: string; count?: number }[]; assets?: Assets }) {
  if (!traits.length) return null;
  return <small>{traits.map(trait => `${assetName(trait.id, assets?.traits[trait.id])}${trait.count != null ? ` ${trait.count}` : ""}`).join(" · ")}</small>;
}

function Graph({ points }: { points: ReturnType<typeof chartPoints> }) {
  const scores = points.map(point => ladderScore({
    tier: point.tier.toUpperCase(), division: (point.division ?? "").toUpperCase(), lp: point.lp,
  }));
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const span = Math.max(1, max - min);
  const lo = min - span * 0.08;
  const hi = max + span * 0.08;
  const yOf = (score: number) => 8 + (1 - (score - lo) / (hi - lo)) * 152;
  const xOf = (index: number) => points.length === 1 ? 200 : (index / (points.length - 1)) * 400;
  const line = scores.map((score, index) => `${xOf(index).toFixed(1)},${yOf(score).toFixed(1)}`).join(" ");
  const guides = TIERS.flatMap((tier, tierIndex) => DIVS.map((division, divisionIndex) => {
    const score = tierIndex * 400 + divisionIndex * 100;
    return score > min && score < max ? { score, label: `${SHORT[tier]} ${division}` } : null;
  })).filter((row): row is { score: number; label: string } => row != null);
  const last = points[points.length - 1];
  const yShare = (score: number) => `${((yOf(score) / 168) * 100).toFixed(2)}%`;
  return <div className="tft-dash-plot">
    <div className="tft-dash-y" aria-hidden>
      {guides.map(guide => <span key={guide.label} style={{ top: yShare(guide.score) }}>{guide.label}</span>)}
    </div>
    <div className="tft-dash-field">
    <svg viewBox="0 0 400 168" role="img" aria-label={`LP, ${rankLabel(last)} ${last.lp} LP`}>
      {guides.map(guide => <line key={guide.label} x1="0" x2="400" y1={yOf(guide.score)} y2={yOf(guide.score)} stroke="var(--ui-line-1)" />)}
      <polyline points={line} fill="none" stroke="var(--ui-text-2)" strokeWidth="1.5" />
      {scores.map((score, index) => <circle key={index} cx={xOf(index)} cy={yOf(score)} r="3.5" fill={dotColor(points[index].placement)} />)}
    </svg>
    <span className="tft-dash-end">
      <RankCrest tier={crestForTier(last.tier)} size={18} mode="desktop" />
      {rankLabel(last)} · {last.lp} LP
    </span>
    </div>
    <div className="tft-dash-axis"><span>{points.length} games ago</span><span>Latest</span></div>
    <div className="tft-dash-legend">
      <i data-tone="first" />1st
      <i data-tone="top" />Top 4
      <i data-tone="mid" />5th–7th
      <i data-tone="bot" />8th
    </div>
  </div>;
}

function RankBlock({ rank, region, source, stale }: { rank: NonNullable<Dashboard["ranked"]>; region?: string | null; source?: string | null; stale: boolean }) {
  const step = nextStep(rank);
  const standing = serverRank(rank);
  const mark = rank.server_percent != null ? percentileMark(rank.server_percent) : null;
  return <>
    <div className="tft-dash-rank">
      <p className="tft-dash-kicker"><Source id={source} stale={stale} />Ranked TFT</p>
      <div className="tft-dash-rank-line">
        <RankCrest tier={crestForTier(rank.tier)} size={64} mode="desktop" />
        <div>
          <h2>{rankLabel(rank)}</h2>
          <p className="tft-dash-lp"><b>{rank.lp}</b> LP</p>
        </div>
      </div>
      {step && <>
        <div className="tft-dash-bar" aria-hidden><i style={{ width: `${step.fill * 100}%` }} /></div>
        <p className="tft-dash-next">{step.label}</p>
      </>}
    </div>
    {standing && <div className="tft-dash-server">
      <p className="tft-dash-kicker">Server ranking{region ? ` · ${region}` : ""}</p>
      {standing.place && <strong>{standing.place}</strong>}
      {standing.percent && <em>{standing.percent}</em>}
      {mark != null && <div className="tft-dash-ladder">
        <i className="tft-dash-track" />
        <b className="tft-dash-mark" style={{ left: `${mark * 100}%` }} />
        {STOPS.map((stop, index) => <span key={stop} style={{ left: `${percentileMark(stop) * 100}%` }}>{STOP_LABEL[index]}</span>)}
      </div>}
    </div>}
  </>;
}

function Duo({ rank }: { rank: NonNullable<Dashboard["double_up"]> }) {
  const top2 = rank.games && rank.top4 != null ? `Top 2 ${pct(rank.top4 / rank.games)}` : null;
  return <aside className="tft-dash-duo">
    <p className="tft-dash-kicker">Double Up</p>
    <div className="tft-dash-duo-line">
      <RankCrest tier={crestForTier(rank.tier)} size={36} mode="desktop" />
      <div>
        <h3>{rankLabel(rank)}</h3>
        <p>{rank.lp} LP</p>
      </div>
    </div>
    <dl>
      {rank.games != null && <div><dt>Games</dt><dd>{rank.games}</dd></div>}
      {top2 && <div><dt>Top 2</dt><dd>{top2.replace("Top 2 ", "")}</dd></div>}
      {rank.avg_place != null && <div><dt>Avg</dt><dd>{rank.avg_place.toFixed(2)}</dd></div>}
    </dl>
  </aside>;
}

function Stats({ games, lp, set }: { games: SavedGame[]; lp: number | null; set?: number | null }) {
  const summary = summarize(games, lp);
  const spread = placementSpread(games);
  const peak = Math.max(1, ...spread);
  const cells = [
    ["Games", String(summary.games), null],
    ["Avg place", summary.avgPlace == null ? null : summary.avgPlace.toFixed(2), null],
    ["Top 4", summary.top4 == null ? null : pct(summary.top4), null],
    ["Wins", summary.games ? String(summary.wins) : null, summary.winRate == null ? null : pct(summary.winRate)],
    ["Avg level", summary.avgLevel == null ? null : summary.avgLevel.toFixed(1), null],
    ["LP", summary.lp == null ? null : `${summary.lp > 0 ? "+" : ""}${summary.lp.toLocaleString("en-US")}`, summary.lp == null ? null : summary.lp >= 0 ? "up" : "down"],
  ] as const;
  return <section className="tft-dash-stats">
    <header>
      <h2>Ranked stats</h2>
      {set != null && <small>All games of Set {set}</small>}
    </header>
    <div className="tft-dash-metrics">
      {cells.flatMap(([label, value, extra]) => value == null ? [] : [<div key={label}>
        <span>{label}</span>
        <b className={extra === "up" || extra === "down" ? extra : undefined}>{value}</b>
        {extra && extra !== "up" && extra !== "down" && <small>{extra}</small>}
      </div>])}
    </div>
    {summary.strip.length > 0 && <div className="tft-dash-strip" aria-label="Last 20 placements, newest first">
      {[summary.strip.slice(0, 10), summary.strip.slice(10, 20)].filter(row => row.length > 0).map(row => <span key={row.join("-")}>
        {row.map((place, index) => <i key={index} data-tone={placeTone(place)}>{place}</i>)}
      </span>)}
    </div>}
    {games.length > 0 && <div className="tft-dash-spread" aria-label="Placement spread">
      {spread.map((count, index) => <div key={index}>
        <i data-tone={placeTone(index + 1)} style={{ height: `${Math.max(8, (count / peak) * 48)}px` }} />
        <span>{index + 1}</span>
      </div>)}
    </div>}
  </section>;
}

function MetaList({ rows, assets, tab }: { rows: MetaRow[]; assets?: Assets; tab: Tab }) {
  if (!rows.length) return null;
  const art = (id: string) => tab === "traits" ? assets?.traits[id]
    : tab === "items" ? assets?.items[id]
    : tab === "augments" ? assets?.augments[id]
    : assets?.champions[id];
  return <div>
    {rows.slice(0, 5).map(row => <div className="tft-dash-row" key={`${row.id}|${row.second ?? ""}|${row.traits.map(trait => trait.id).join()}`}>
      <span className="tft-dash-faces">
        <Art id={row.id} asset={art(row.id)} />
        {tab === "comps" && row.second && <Art id={row.second} asset={assets?.champions[row.second]} />}
      </span>
      <span className="tft-dash-comp">
        <b>{assetName(row.id, art(row.id))}</b>
        {tab === "comps" && <TraitLine traits={row.traits} assets={assets} />}
      </span>
      <small>{gamesLabel(row.games)}</small>
      <span className="tft-dash-avg" data-tone={avgTone(row.avg)}>{row.avg.toFixed(2)}</span>
    </div>)}
  </div>;
}

function Lobby({ player, assets }: { player: LobbyPlayer; assets?: Assets }) {
  const traits = (player.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
  return <div className="tft-lobby-row" data-me={player.me || undefined}>
    <span className="tft-place" data-tone={placeTone(player.placement)}>{player.placement}</span>
    <span className="tft-lobby-who">
      <b>{player.name || "Player"}{player.me && <em>You</em>}</b>
      {player.level != null && <small>Lv {player.level}</small>}
    </span>
    <span className="tft-traits">{traits.map(trait => <TraitChip compact key={trait.api_name} row={{ id: trait.api_name, count: trait.count ?? undefined, tone: traitTone(trait.style), active: true }} asset={assets?.traits[trait.api_name]} />)}</span>
    <span className="tft-lobby-board">{(player.units ?? []).map((unit, index) => <Portrait key={`${unit.api_name}-${index}`} unit={unit} assets={assets} />)}</span>
  </div>;
}

export default function TftDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [assets, setAssets] = useState<Assets>();
  const [error, setError] = useState("");
  const [window, setWindow] = useState<20 | 50>(20);
  const [tab, setTab] = useState<Tab>("comps");
  const [queue, setQueue] = useState<Queue>("all");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(() => new URLSearchParams(location.search).has("tft-lobby") ? 0 : null);
  const [art, setArt] = useState(true);

  useEffect(() => {
    let live = true;
    invoke<Dashboard>("tft_dashboard").then(next => { if (live) setData(next); }, () => { if (live) setError("Couldn't load the TFT dashboard."); });
    invoke<Assets>("tft_assets").then(next => { if (live) setAssets(next); }, () => {});
    return () => { live = false; };
  }, []);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Skeleton label="Loading TFT dashboard" rows={4} height={120} />;

  const games = filterQueue(data.games, queue);
  const points = chartPoints(data.lp, data.games, window);
  const rows = meta(data.games);
  const seasonLp = lpDelta(chartPoints(data.lp, data.games, data.lp.length || 1));
  const visible = games.slice(0, shown);
  return <div className="tft-dash">
    <PageHeader title="Dashboard" leading={<DashboardIcon />} />
    {(data.ranked || data.double_up) && <section className="tft-dash-hero">
      {art && <div className="tft-dash-art" aria-hidden><img src={SET_ART} alt="" onError={() => setArt(false)} /></div>}
      {data.ranked && <RankBlock rank={data.ranked} region={data.region} source={data.source} stale={data.stale} />}
      {data.double_up && <Duo rank={data.double_up} />}
    </section>}
    {points.length > 1 && <section className="tft-dash-graph">
      <div className="tft-dash-head">
        <div className="tft-dash-kicker"><h2>Tier graph{data.set ? ` · Set ${data.set}` : ""}</h2><Source id={data.source} stale={data.stale} /></div>
        <div className="tft-dash-switch" role="group" aria-label="LP window">
          {([20, 50] as const).map(count => <Button key={count} type="button" variant="ghost" className="tft-button" aria-pressed={window === count} onClick={() => setWindow(count)}>Last {count}</Button>)}
        </div>
      </div>
      <Graph points={points} />
    </section>}
    <div className="tft-dash-grid">
      <Stats games={data.games} lp={seasonLp} set={data.set} />
      <section className="tft-dash-meta">
        <header>
          <h2>Your meta</h2>
          <div className="tft-dash-tabs" role="tablist">
            {TABS.map(name => <Button key={name} type="button" variant="ghost" className="tft-button" role="tab" aria-pressed={tab === name} onClick={() => setTab(name)}>{titleTier(name)}</Button>)}
          </div>
        </header>
        <MetaList rows={rows[tab]} assets={assets} tab={tab} />
      </section>
    </div>
    <section className="tft-dash-history">
      <header>
        <h2>Match history</h2>
        <div className="tft-dash-filters" role="group" aria-label="Queue">
          {(["all", "ranked", "double"] as const).map(name => <Button key={name} type="button" variant="ghost" className="tft-button" aria-pressed={queue === name} onClick={() => { setQueue(name); setShown(PAGE); setOpen(null); }}>{name === "all" ? "All" : name === "ranked" ? "Ranked" : "Double Up"}</Button>)}
        </div>
      </header>
      {visible.length === 0 ? <EmptyState title="No saved games" icon={<DashboardIcon />}>Finished TFT games from this account show up here.</EmptyState>
        : visible.map((game, index) => {
          const expanded = open === index;
          const played = [when(game.at), durationLabel(game.duration)].filter(Boolean).join(" · ");
          const traits = (game.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
          return <div key={game.id}>
            <button type="button" className="tft-match" data-tone={placeTone(game.placement)} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : index)}>
              <span className="tft-place" data-tone={placeTone(game.placement)}>{game.placement}</span>
              <span className="tft-match-when"><b>{queueLabel(game.queue)}</b>{played && <small>{played}</small>}</span>
              <span className="tft-match-level">
                {game.level != null && <b>Lv {game.level}</b>}
                {game.lp_delta != null && <small className={game.lp_delta >= 0 ? "up" : "down"}>{game.lp_delta > 0 ? "+" : ""}{game.lp_delta} LP</small>}
              </span>
              <span className="tft-traits">{traits.map(trait => <span className="tft-trait" data-tone={traitTone(trait.style)} key={trait.api_name}><span className="tft-trait-icon"><Art id={trait.api_name} asset={assets?.traits[trait.api_name]} /></span>{trait.count != null && <strong>{trait.count}</strong>}</span>)}</span>
              <span className="tft-match-board">{(game.units ?? []).slice(0, 8).map((unit, unitIndex) => <Portrait key={`${unit.api_name}-${unitIndex}`} unit={unit} assets={assets} />)}</span>
              <span className="tft-augs">{(game.augments ?? []).slice(0, 3).map(id => <Art key={id} id={id} asset={assets?.augments[id]} />)}</span>
              <span className="tft-chevron" data-open={expanded || undefined}><ChevronDown size={16} aria-hidden /></span>
            </button>
            {expanded && <div className="tft-lobby">{game.lobby.map(player => <Lobby key={`${player.placement}-${player.name ?? ""}`} player={player} assets={assets} />)}</div>}
          </div>;
        })}
      {shown < games.length && <div className="tft-more-wrap">
        <Button type="button" variant="ghost" className="tft-button" onClick={() => setShown(count => count + PAGE)}>Load more</Button>
      </div>}
    </section>
  </div>;
}
