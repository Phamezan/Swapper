import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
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
  divisionFill, filterQueue, lpDelta, lpWindow, meta, placeTone, rankLabel, serverRank, summarize, titleTier, traitTone,
  type Dashboard, type LobbyPlayer, type LpPoint, type MetaRow, type SavedGame, type Unit, PAGE,
} from "./dashboardModel";
import "./tft-comps.css";
import "./tft-dashboard.css";

const LOLCHESS = "https://cdn.dak.gg/tft/images2/favicon/favicon-32x32.png";
const SET_ART = "https://cdn.dak.gg/tft/images2/profile/profile-bg-m.jpg";
const TABS = ["comps", "traits", "units", "items", "augments"] as const;
type Tab = typeof TABS[number];
type Queue = "all" | "ranked" | "double";

function Source({ which, stale = false }: { which: "lolchess" | "local"; stale?: boolean }) {
  const label = which === "lolchess" ? (stale ? "LoLCHESS.GG · saved earlier" : "LoLCHESS.GG") : "Saved on this PC";
  return <Tooltip label={label}>
    {which === "lolchess"
      ? <img className="tft-source-avatar" src={LOLCHESS} alt="" tabIndex={0} />
      : <span className="tft-source-avatar tft-source-local" tabIndex={0} />}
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

function UnitFace({ unit, assets }: { unit: Unit; assets?: Assets }) {
  const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
  const items = (unit.items ?? []).map(id => assetName(id, assets?.items[id])).join(", ");
  return <Tooltip label={[name, unit.stars ? `${unit.stars} stars` : "", items].filter(Boolean).join(" · ")}>
    <span className="tft-dash-unit"><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></span>
  </Tooltip>;
}

function Graph({ points }: { points: LpPoint[] }) {
  const scores = points.map(point => ladderScore({
    tier: point.tier.toUpperCase(), division: (point.division ?? "").toUpperCase(), lp: point.lp,
  }));
  const min = Math.min(...scores);
  const span = Math.max(1, Math.max(...scores) - min);
  const line = scores.map((score, index) => {
    const x = points.length === 1 ? 0 : (index / (points.length - 1)) * 400;
    const y = 148 - ((score - min) / span) * 120;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const last = points[points.length - 1];
  return <div className="tft-dash-plot">
    <svg viewBox="0 0 400 168" role="img" aria-label={`LP, ${rankLabel(last)} ${last.lp} LP`}>
      <polyline points={line} fill="none" stroke="var(--ui-brand)" strokeWidth="2" />
    </svg>
    <span className="tft-dash-end">
      <RankCrest tier={crestForTier(last.tier)} size={18} mode="desktop" />
      {rankLabel(last)} · {last.lp} LP
    </span>
  </div>;
}

function RankBlock({ rank, stale }: { rank: NonNullable<Dashboard["ranked"]>; stale: boolean }) {
  const fill = divisionFill(rank);
  const standing = serverRank(rank);
  return <>
    <div className="tft-dash-rank">
      <p className="tft-dash-kicker"><Source which="lolchess" stale={stale} />Ranked TFT</p>
      <div className="tft-dash-rank-line">
        <RankCrest tier={crestForTier(rank.tier)} size={52} mode="desktop" />
        <div>
          <h2>{rankLabel(rank)}</h2>
          <p className="tft-dash-lp"><b>{rank.lp}</b> LP</p>
        </div>
      </div>
      {fill != null && <div className="tft-dash-bar" aria-hidden><i style={{ width: `${fill * 100}%` }} /></div>}
    </div>
    {standing && <div className="tft-dash-server">
      <p className="tft-dash-kicker">Server ranking</p>
      {standing.place && <strong>{standing.place}</strong>}
      {standing.percent && <em>{standing.percent}</em>}
    </div>}
  </>;
}

function Duo({ rank }: { rank: NonNullable<Dashboard["double_up"]> }) {
  const bits = [
    rank.games != null ? `${rank.games} games` : null,
    rank.games && rank.top4 != null ? `Top 2 ${pct(rank.top4 / rank.games)}` : null,
    rank.avg_place != null ? `Avg ${rank.avg_place.toFixed(2)}` : null,
  ].filter(Boolean);
  return <aside className="tft-dash-duo">
    <p className="tft-dash-kicker">Double Up</p>
    <div className="tft-dash-duo-line">
      <RankCrest tier={crestForTier(rank.tier)} size={28} mode="desktop" />
      <div>
        <h3>{rankLabel(rank)}</h3>
        <p>{rank.lp} LP</p>
        {bits.length > 0 && <p>{bits.join("  ")}</p>}
      </div>
    </div>
  </aside>;
}

function Stats({ games, lp }: { games: SavedGame[]; lp: number | null }) {
  const summary = summarize(games, lp);
  const cells = [
    ["Games", String(summary.games), null],
    ["Avg place", summary.avgPlace == null ? null : summary.avgPlace.toFixed(2), null],
    ["Top 4", summary.top4 == null ? null : pct(summary.top4), null],
    ["Wins", summary.wins ? String(summary.wins) : summary.games ? "0" : null, summary.winRate == null ? null : pct(summary.winRate)],
    ["Avg level", summary.avgLevel == null ? null : summary.avgLevel.toFixed(1), null],
    ["LP", summary.lp == null ? null : `${summary.lp > 0 ? "+" : ""}${summary.lp}`, summary.lp == null ? null : summary.lp >= 0 ? "up" : "down"],
  ] as const;
  return <section className="tft-dash-stats">
    <header><h2>This set</h2><Source which="local" /></header>
    <div className="tft-dash-metrics">
      {cells.flatMap(([label, value, extra]) => value == null ? [] : [<div key={label}>
        <span>{label}</span>
        <b className={extra === "up" || extra === "down" ? extra : undefined}>{value}</b>
        {extra && extra !== "up" && extra !== "down" && <small>{extra}</small>}
      </div>])}
    </div>
    {summary.strip.length > 0 && <div className="tft-dash-strip" aria-label="Last 20 placements, newest first">
      {summary.strip.map((place, index) => <i key={index} data-tone={placeTone(place)}>{place}</i>)}
    </div>}
  </section>;
}

function MetaList({ rows, assets, tab }: { rows: MetaRow[]; assets?: Assets; tab: Tab }) {
  if (!rows.length) return null;
  const art = (id: string) => tab === "traits" ? assets?.traits[id] : tab === "items" ? assets?.items[id] : tab === "augments" ? assets?.augments[id] : assets?.champions[id];
  return <div>
    {rows.slice(0, 5).map(row => <div className="tft-dash-row" key={`${row.id}|${row.trait ?? ""}`}>
      <Art id={row.id} asset={art(row.id)} />
      <b>{assetName(row.id, art(row.id))}{row.trait ? ` · ${assetName(row.trait, assets?.traits[row.trait])}` : ""}</b>
      <small>{row.games} games</small>
      <span className="tft-dash-avg">{row.avg.toFixed(2)}</span>
    </div>)}
  </div>;
}

function Lobby({ player, assets }: { player: LobbyPlayer; assets?: Assets }) {
  const traits = (player.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4);
  return <div className="tft-lobby-row" data-me={player.me || undefined}>
    <span className="tft-place" data-tone={placeTone(player.placement)}>{player.placement}</span>
    <span className="tft-lobby-who">
      {player.name && <b>{player.name}</b>}
      {player.level != null && <small>Lv {player.level}</small>}
    </span>
    <span className="tft-lobby-board">
      {(player.units ?? []).map((unit, index) => <UnitFace key={`${unit.api_name}-${index}`} unit={unit} assets={assets} />)}
      {traits.map(trait => <TraitChip compact key={trait.api_name} row={{ id: trait.api_name, count: trait.count ?? undefined, tone: traitTone(trait.style), active: true }} asset={assets?.traits[trait.api_name]} />)}
    </span>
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
  const points = lpWindow(data.lp, window);
  const rows = meta(data.games);
  const seasonLp = lpDelta(lpWindow(data.lp, data.lp.length || 1));
  const visible = games.slice(0, shown);
  return <div className="tft-dash">
    <PageHeader title="Dashboard" leading={<DashboardIcon />} />
    {(data.ranked || data.double_up) && <section className="tft-dash-hero">
      {art && <div className="tft-dash-art" aria-hidden><img src={SET_ART} alt="" onError={() => setArt(false)} /></div>}
      {data.ranked && <RankBlock rank={data.ranked} stale={data.stale} />}
      {data.double_up && <Duo rank={data.double_up} />}
    </section>}
    {points.length > 1 && <section className="tft-dash-graph">
      <div className="tft-dash-head">
        <div className="tft-dash-kicker"><h2>LP{data.set ? ` · Set ${data.set}` : ""}</h2><Source which="lolchess" stale={data.stale} /></div>
        <div className="tft-dash-switch" role="group" aria-label="LP window">
          {([20, 50] as const).map(count => <Button key={count} type="button" variant="ghost" className="tft-button" aria-pressed={window === count} onClick={() => setWindow(count)}>Last {count}</Button>)}
        </div>
      </div>
      <Graph points={points} />
    </section>}
    <div className="tft-dash-grid">
      <Stats games={data.games} lp={seasonLp} />
      <section className="tft-dash-meta">
        <header>
          <h2>Your meta</h2>
          <Source which="local" />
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
        <Source which="local" />
        <div className="tft-dash-filters" role="group" aria-label="Queue">
          {(["all", "ranked", "double"] as const).map(name => <Button key={name} type="button" variant="ghost" className="tft-button" aria-pressed={queue === name} onClick={() => { setQueue(name); setShown(PAGE); setOpen(null); }}>{name === "all" ? "All" : name === "ranked" ? "Ranked" : "Double Up"}</Button>)}
        </div>
      </header>
      {visible.length === 0 ? <EmptyState title="No saved games" icon={<DashboardIcon />}>Finished TFT games from this account show up here.</EmptyState>
        : visible.map((game, index) => {
          const expanded = open === index;
          return <div key={game.id}>
            <button type="button" className="tft-match" data-tone={placeTone(game.placement)} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : index)}>
              <span className="tft-place" data-tone={placeTone(game.placement)}>{game.placement}</span>
              <span className="tft-match-when">
                <b>{queueLabel(game.queue)}</b>
                <small>{[when(game.at), game.level != null ? `Lv ${game.level}` : null, game.lp_delta != null ? `${game.lp_delta > 0 ? "+" : ""}${game.lp_delta} LP` : null].filter(Boolean).join(" · ")}</small>
              </span>
              <span />
              <span className="tft-match-board">{(game.units ?? []).slice(0, 9).map((unit, unitIndex) => <span className="tft-dash-unit" key={`${unit.api_name}-${unitIndex}`}><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></span>)}</span>
              <span className="tft-traits">{(game.traits ?? []).filter(trait => (trait.style ?? 0) > 0).slice(0, 4).map(trait => <span className="tft-trait" data-tone={traitTone(trait.style)} key={trait.api_name}><span className="tft-trait-icon"><Art id={trait.api_name} asset={assets?.traits[trait.api_name]} /></span>{trait.count != null && <strong>{trait.count}</strong>}</span>)}</span>
            </button>
            {expanded && <div className="tft-lobby">
              {game.lobby.map(player => <Lobby key={`${player.placement}-${player.name ?? ""}`} player={player} assets={assets} />)}
            </div>}
          </div>;
        })}
      {shown < games.length && <div className="tft-more-wrap">
        <Button type="button" variant="ghost" className="tft-button" onClick={() => setShown(count => count + PAGE)}>Load more</Button>
      </div>}
    </section>
  </div>;
}
