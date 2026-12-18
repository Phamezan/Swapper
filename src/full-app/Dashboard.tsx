import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ChevronRight } from "@/components/icons/lucide";
import type { Account } from "../App";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RankCrest } from "../runes/RankCrest";
import { RoleIcon } from "../runes/RoleIcon";
import { RuneIcon } from "../runes/RuneIcon";
import { SpellIcon } from "../runes/SpellIcon";
import { fmtAgo } from "../runes/types";
import { useChampionArt } from "./art";
import { benchKey, defaultQueue, deltaText, formatStat, formPortraitWidth, gaugeArc, gaugePoint, meter, MIN_COMPARED, newestFirst, opponent, playTime, rankProgress, supportVision, tierLabel, tiles, today, tone, visionGap, wholePortraits } from "./dashboardModel";
import type { AccountCard, Bench, Game, LpPoint, Mmr, RoleRecord, Snapshot } from "./types";
type ChampionRecord = Snapshot["summaries"][string]["champions"][number];
import { Slot } from "./ui/Slot";
import { Tooltip } from "./ui/Tooltip";
import { EmptyState, Notice, Skeleton } from "./ui/States";
import { DashboardEmpty, MisoSprite } from "./ui/DashboardEmpty";
import { isGameFoundPhase, MISO_SIT_CYCLE } from "./ui/dashboardEmptyModel";
import { fmtCompact } from "./ui/format";
export const queueLabels: Record<string, string> = { all: "All", solo: "Solo/Duo", flex: "Flex", ranked5s: "Ranked 5s", normal: "Normal", clash: "Clash" };
const roleLabels: Record<string, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };
const EMPTY_ROLES: RoleRecord[] = Object.keys(roleLabels).map(role => ({ role, wins: 0, games: 0 }));

export { crestForTier as crestSlug } from "./buildLogic";
import { crestForTier as crestSlug } from "./buildLogic";
import { LpGraph, useLpGraph } from "./LpGraph";
import { MmrLine } from "./MmrLine";

export function titleCase(text: string) {
  return text.charAt(0) + text.slice(1).toLowerCase();
}

export function splitRiotId(riotId: string): [string, string] {
  const at = riotId.lastIndexOf("#");
  return at > 0 ? [riotId.slice(0, at), riotId.slice(at)] : [riotId, ""];
}

/** True once the element has come within a screen of the viewport. Match rows
 *  load their ~10 icons only then, so opening the Dashboard decodes a third
 *  of them (each icon is a data URL held by the page). */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || seen) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setSeen(true); observer.disconnect(); }
    }, { rootMargin: "200px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

const pct = (wins: number, games: number) => (games ? Math.round(100 * wins / games) : 0);

export function RoleStrip({ roles }: { roles: RoleRecord[] }) {
  const most = Math.max(0, ...roles.map(r => r.games));
  return <div className="role-strip" aria-label="Win rate by role (estimated from spells, items and lane)">
    {Object.entries(roleLabels).map(([role, label]) => {
      const r = roles.find(r => r.role === role) ?? { role, games: 0, wins: 0 };
      return <Tooltip key={role} label={`${label}: ${r.wins}W ${r.games - r.wins}L`}><div className={!r.games ? "is-empty" : r.games === most ? "is-main" : ""}>
        <RoleIcon role={role} size={18} mode="desktop" />
        <b className={!r.games ? "" : pct(r.wins, r.games) >= 50 ? "up" : "down"}>{r.games ? `${pct(r.wins, r.games)}%` : "–"}</b>
        <small>{r.games} {r.games === 1 ? "game" : "games"}</small>
        <i style={{ "--rate": `${pct(r.wins, r.games)}%` } as CSSProperties} aria-hidden />
      </div></Tooltip>;
    })}
  </div>;
}
// Large stats (damage) as 22.4k so the big tile number fits.
const big = (value: number, digits: number, unit: string) => value >= 1000 ? fmtCompact(value) : formatStat(value, digits, unit);
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

type Props = {
  snapshot: Snapshot; phase: string; inGame?: boolean; onOpenLive: () => void; onOpenChampion: (id: number, name: string) => void;
  onOpenMatch: (game: Game) => void;
  /** A game that just ended but is not in match history yet. */
  justEnded?: Game | null;
  /** True while only the saved snapshot is available (League Client closed). */
  stale?: boolean;
  /** Warning above the sheet when stats or games are saved or from a fallback source. */
  notice?: string | null;
  /** The sidebar podium owns accounts now; main.tsx may still pass these. */
  region?: string | null; accounts?: Account[]; activeId?: string | null; cards?: Record<string, AccountCard>; busy?: boolean; onSwitch?: (id: string) => void;
};

/** The match opened last, so the list can mark it when the user comes back. Lives
 *  outside the component because opening a match unmounts the Dashboard. */
let lastOpenedMatch: number | null = null;

export function isLeagueDashboardEmpty(snapshot: Snapshot, justEnded?: Game | null) {
  return snapshot.games.length === 0 && !justEnded && !snapshot.rank;
}

export function Dashboard(props: Props) {
  const { snapshot, onOpenChampion, stale = false, notice = null } = props;
  const [queue, setQueue] = useState(() => defaultQueue(snapshot.games));
  const [benches, setBenches] = useState<Record<string, Bench>>({});
  const allGames = newestFirst(snapshot.games);
  const games = allGames.filter(game => queue === "all" || game.queue === queue);
  const graph = useLpGraph(snapshot.lpHistory);
  const summary = snapshot.summaries[queue] ?? (queue === "all" ? snapshot.summaries.all : { metrics: [], champions: [], roles: EMPTY_ROLES });
  const name = (id: number) => snapshot.championNames[id] ?? `Champion ${id}`;
  const tier = snapshot.rank?.tier ?? "";
  const picks = [...new Set(snapshot.games.filter(g => g.role).map(benchKey))].sort().join(",");
  const openMatch = (game: Game) => { lastOpenedMatch = game.id; props.onOpenMatch(game); };
  const count = `${games.length}${queue === "all" ? "" : ` ${queueLabels[queue]}`} ${games.length === 1 ? "game" : "games"}${queue === "all" ? " in all queues" : ""}`;
  useEffect(() => {
    if (!isTauri() || !picks) return;
    let live = true;
    const list = picks.split(",").map(key => { const [id, role] = key.split("|"); return [Number(id), role]; });
    invoke<Record<string, Bench>>("dashboard_benchmarks", { picks: list, tier }).then(next => { if (live) setBenches(next); }).catch(() => {});
    return () => { live = false; };
  }, [picks, tier]);
  const listed = props.justEnded && !snapshot.games.some(game => game.id === props.justEnded!.id) ? [props.justEnded, ...games] : games;
  useEffect(() => { document.querySelector(".match-row.is-last")?.scrollIntoView({ block: "nearest" }); }, []);
  if (isLeagueDashboardEmpty(snapshot, props.justEnded)) {
    return <DashboardEmpty game="league" gameFound={isGameFoundPhase(props.phase, props.inGame)} />;
  }
  return <>
    {notice && <Notice tone="warn">{notice}</Notice>}
    <div className="dash-v2">
    <div className="dash-hero">
    <div className="dash-top">
      <RankCard snapshot={snapshot} stale={stale} graph={graph} queue={queue} />
      <TodayCard games={allGames} name={name} rank={snapshot.rank} history={snapshot.lpHistory} graph={graph} mmr={snapshot.mmr} live={inGamePhases.has(props.phase)} onOpenLive={props.onOpenLive} />
    </div>
    <Performance games={games} queue={queue} onQueue={setQueue} benches={benches} tier={tier} name={name} />
    </div>
    <div className="dash-columns">
      <section className="panel matches-panel" aria-labelledby="matches-title">
        <div className="panel-head"><h2 id="matches-title">Recent games</h2><small>{count}</small></div>
        {!games.length ? <NoMatches queue={queue} hasOthers={snapshot.games.length > 0} onShowAll={() => setQueue("all")} />
          : <ol className="match-list">{listed.map((game, i) => <Fragment key={game.id}>
            {(i === 0 || dayOf(listed[i - 1].createdAt) !== dayOf(game.createdAt)) && <DayHeader games={listed.filter(g => dayOf(g.createdAt) === dayOf(game.createdAt))} />}
            <MatchRow game={game} name={name} isLast={game.id === lastOpenedMatch} onOpen={() => openMatch(game)} />
          </Fragment>)}</ol>}
      </section>
      <section className="panel" aria-labelledby="champions-title">
        <div className="panel-head"><h2 id="champions-title">Champions &amp; roles</h2><small>{count}</small></div>
        {!summary.champions.length ? <p className="panel-empty">Play a game in this queue to see champions.</p> : <ul className="champ-perf">
          {summary.champions.map(c => <ChampCard key={c.id} c={c} name={name(c.id)} onOpen={() => onOpenChampion(c.id, name(c.id))} />)}
        </ul>}
        <RoleStrip roles={summary.roles} />
      </section>
    </div>
  </div>
  </>;
}

const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** Heads each day's games in the list: the day and its record. LP stays on the Today card, which reads the recorded history. */
function DayHeader({ games }: { games: Game[] }) {
  const days = Math.round((dayOf(Date.now()) - dayOf(games[0].createdAt)) / 864e5);
  const wins = games.filter(g => g.win).length;
  return <li className="match-day">
    <strong>{days === 0 ? "Today" : days === 1 ? "Yesterday" : new Date(games[0].createdAt).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}</strong>
    <small>{wins}W {games.length - wins}L</small>
  </li>;
}

function ChampCard({ c, name, onOpen }: { c: ChampionRecord; name: string; onOpen: () => void }) {
  const [item, seen] = useSeen<HTMLLIElement>();
  const art = useChampionArt(seen ? c.id : null, "splash");
  const total = c.wins + c.losses;
  const rate = pct(c.wins, total);
  return <li ref={item}><Tooltip label={`Open ${name} build`}><button className={`ui-row champ-card${art ? " has-art" : ""}`} onClick={onOpen}>
    {art && <img className="champ-art" src={art} alt="" aria-hidden />}
    {!art && <ChampionIcon id={c.id} mode="desktop" />}
    <span className="champ-perf-copy"><strong>{name}</strong><small><b className={`champ-kda ${c.kda >= 3 ? "up" : c.kda >= 2 ? "mid" : "down"}`}>{c.kda.toFixed(2)} KDA</b><span className="champ-record"><b>{total} {total === 1 ? "game" : "games"}</b> <b className="up">{c.wins}W</b> <b className="down">{c.losses}L</b></span></small></span>
    <span className="champ-perf-rate"><b className={rate >= 50 ? "up" : "down"}>{rate}%</b><i style={{ "--rate": `${rate}%` } as CSSProperties} aria-hidden /></span>
  </button></Tooltip></li>;
}

/** Placeholder shaped like the Dashboard while the first snapshot loads. */
export function DashboardSkeleton() {
  // Same shape as the loaded page: one hero card (rank and graph, today, over five stat tiles), then the match list.
  return <div className="dash-v2">
    <div className="dash-hero">
      <div className="dash-top"><Skeleton label="Loading rank" rows={1} height={250} /><Skeleton label="Loading today" rows={1} height={250} /></div>
      <Skeleton label="Loading performance" rows={1} height={150} />
    </div>
    <Skeleton label="Loading match history" rows={5} height={76} />
  </div>;
}

function NoMatches({ queue, hasOthers, onShowAll }: { queue: string; hasOthers: boolean; onShowAll: () => void }) {
  const filtered = queue !== "all" && hasOthers;
  return <EmptyState artwork={<MisoSprite cycle={MISO_SIT_CYCLE} size="md" />} title={filtered ? `No ${queueLabels[queue]} games in your latest 100` : "No games yet"}
    action={filtered ? <button className="fa-text-button" onClick={onShowAll}>Show all queues</button> : undefined}>
    Games appear a minute after the end screen.
  </EmptyState>;
}

const inGamePhases = new Set(["GameStart", "InProgress", "Reconnect"]);

function TodayCard({ games, name, rank, history, graph, mmr, live, onOpenLive }: {
  games: Game[]; name: (id: number) => string; rank: Snapshot["rank"]; history?: LpPoint[];
  graph: ReturnType<typeof useLpGraph>; mmr?: Mmr | null; live: boolean; onOpenLive: () => void;
}) {
  const day = today(games, Date.now(), rank, history);
  const since = day.since == null ? "no games yet" : `since ${new Date(day.since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  const none = day.games === 0;
  // Today's results, newest first; `since` is today's first game.
  const results = day.since == null ? [] : games.filter(g => g.createdAt >= day.since!).map(g => g.win);
  const run = results.findIndex(win => win !== results[0]);
  const streak = run < 0 ? results.length : run;
  return <section className="panel today-card" aria-label="Today">
    <div className="card-head"><h2>Today</h2>{!none && <small>{since}</small>}{live && <button className="fa-primary live-button" onClick={onOpenLive}>Open live game</button>}</div>
    {none ? <div className="today-empty"><MisoSprite size="sm" state="loaf-asleep" /><p>No games played today</p></div> : <dl className="today-stats">
      <div><dt>{day.games === 1 ? "game" : "games"}</dt><dd>{day.games}</dd></div>
      <div><dt>wins–losses</dt><dd>{none ? "–" : <><span className="up">{day.wins}</span>–<span className="down">{day.losses}</span></>}</dd></div>
      <Tooltip label={day.lp == null ? "No Solo/Duo LP change could be worked out for today" : "Ranked Solo/Duo only, from your recorded LP"}><div>
        <dt>{day.lp != null && day.lp < 0 ? "LP lost" : "LP gained"}</dt><dd className={day.lp == null ? "" : day.lp >= 0 ? "up" : "down"}>{day.lp == null ? "–" : `${day.lp >= 0 ? "+" : "−"}${Math.abs(day.lp)}`}</dd></div></Tooltip>
      <div><dt>played</dt><dd>{none ? "–" : playTime(day.seconds)}</dd></div>
    </dl>}
    {!none && <div className="today-form" aria-label={`Today's results, oldest first: ${[...results].reverse().map(win => win ? "win" : "loss").join(", ")}`}>
      {[...results].reverse().map((win, i) => <i key={i} className={win ? "" : "is-loss"} />)}
      {streak >= 2 && <small className={results[0] ? "up" : "down"}>{streak} {results[0] ? "win" : "loss"} streak</small>}
    </div>}
    {mmr && <MmrLine mmr={mmr} explain={`Swapper's estimate, not Riot's: the average Solo/Duo rank of the other players in your last ${mmr.games} ranked ${mmr.games === 1 ? "game" : "games"}, as recorded when each game started (current ranks for games before Swapper recorded them).`} />}
    {none && <TodayRecap lastGame={games[0]} name={name} rank={rank} graph={graph} />}
  </section>;
}

function TodayRecap({ lastGame, name, rank, graph }: {
  lastGame?: Game; name: (id: number) => string; rank: Snapshot["rank"]; graph: ReturnType<typeof useLpGraph>;
}) {
  const progress = rank && rankProgress(rank);
  const deltas = [
    { label: "Last 7 days", lp: graph?.week },
    { label: "Last 30 days", lp: graph?.month },
  ];

  return <>
    {(lastGame || deltas.some(row => row.lp != null)) && <dl className="today-recap">
      {lastGame && <div>
        <dt>Last match</dt>
        <dd><span>{name(lastGame.championId)}</span><b className={lastGame.win ? "up" : "down"}>{lastGame.win ? "Win" : "Loss"}</b><small>{fmtAgo(lastGame.createdAt)}</small></dd>
      </div>}
      {deltas.map(({ label, lp }) => lp != null && <div key={label}>
        <dt>{label}</dt>
        <dd className={lp === 0 ? "" : lp > 0 ? "up" : "down"}>{lp > 0 ? "+" : ""}{lp} LP</dd>
      </div>)}
    </dl>}
    {rank && <div className="today-progress">
      <div><span>{titleCase(rank.tier)} {rank.division} <b>{rank.lp} LP</b></span>
        {progress?.next && <strong>{progress.toNext} LP to {progress.next}</strong>}
      </div>
      {progress?.next && <progress max={100} value={progress.lp} aria-label={`LP toward ${progress.next}`} />}
    </div>}
  </>;
}

/** The full ranked emblem art for a tier slug, or null until (or unless) it loads. */
function useRankEmblem(tier: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (tier !== "all") void invoke<string | null>("rank_emblem", { tier }).then(found => { if (live) setUrl(found); }).catch(() => {});
    return () => { live = false; };
  }, [tier]);
  return url;
}

function RankCard({ snapshot, stale, graph, queue }: {
  snapshot: Snapshot; stale: boolean; graph: ReturnType<typeof useLpGraph>; queue: string;
}) {
  const rank = snapshot.rank;
  const total = rank ? rank.wins + rank.losses : 0;
  const queueNote = <small>Ranked Solo/Duo{stale && `, saved ${fmtAgo(snapshot.fetchedAt)}`}</small>;
  if (!rank) return <section className="panel rank-card" aria-label="Ranked progress">
    <div className="card-head"><h2>Unranked</h2>{queueNote}</div>
    <p className="rank-empty">Finish placements to see progress.</p>
  </section>;
  const name = `${titleCase(rank.tier)} ${rank.division}`.trim();
  return <section className="panel rank-card" data-tier={crestSlug(rank.tier)} aria-label="Ranked progress">
    <div className="rank-layout">
    <div className="rank-summary">
      <RankGauge rank={rank} name={name} />
      <div className="rank-id">
        {queueNote}<h2>{name}</h2><b className="rank-lp">{rank.lp}<small>LP</small></b>
        {total > 0 && <div className="rank-record" aria-label={`${pct(rank.wins, total)}% win rate, ${rank.wins} wins, ${rank.losses} losses`}>
          <strong className={rank.wins * 2 >= total ? "up" : "down"}>{pct(rank.wins, total)}%<small>WR</small></strong>
          <span aria-hidden><b className="up">{rank.wins}W</b><em>{total} games</em><b className="down">{rank.losses}L</b></span>
          <div className="rank-record-bar" aria-hidden><i style={{ width: `${100 * rank.wins / total}%` }} /></div>
        </div>}
      </div>
    </div>
    <LpGraph key={queue} graph={graph} stale={stale} /></div>
  </section>;
}

/** The tier crest inside a 270° gauge: green is this division's LP, the rest of the arc is the next rank's
 *  colour and ends in its crest. Apex tiers have no next step, so the whole arc takes the tier colour. */
function RankGauge({ rank, name }: { rank: NonNullable<Snapshot["rank"]>; name: string }) {
  const tier = crestSlug(rank.tier);
  const emblem = useRankEmblem(tier);
  const progress = rankProgress(rank);
  const next = progress.nextTier ? crestSlug(progress.nextTier) : null;
  const head = gaugePoint(progress.lp / 100), end = gaugePoint(1);
  return <div className={`rank-gauge${next ? "" : " is-apex"}`} role="img" style={next ? { "--rank-next-tone": `var(--ui-tier-${next})` } as CSSProperties : undefined}
    aria-label={next ? `${name}, ${rank.lp} LP, ${progress.toNext} LP to ${progress.next}` : `${name}, ${rank.lp} LP, apex tier`}>
    <svg viewBox="0 0 200 200" aria-hidden>
      <path className="rank-gauge-track" d={gaugeArc(0, 1)} />
      {next && <><path className="rank-gauge-fill" d={gaugeArc(0, progress.lp / 100)} /><circle className="rank-gauge-head" cx={head.x} cy={head.y} r={5} /></>}
    </svg>
    {emblem ? <span className="rank-gauge-emblem" style={{ backgroundImage: `url("${emblem}")` }} aria-hidden /> : <RankCrest tier={tier} size={64} mode="desktop" />}
    {next && <span className="rank-gauge-next" style={{ left: `${end.x / 2}%`, top: `${end.y / 2}%` }} aria-hidden>
      <RankCrest tier={next} size={20} mode="desktop" />{progress.nextDivision && <em>{progress.nextDivision}</em>}
    </span>}
    <p className="rank-gauge-gap" aria-hidden>{next ? <><b>{progress.toNext} LP</b><span>to {progress.next}</span></> : <><b>{rank.lp} LP</b><span>Apex tier</span></>}</p>
  </div>;
}

const FORM_GAMES = 20;

function Performance({ games, queue, onQueue, benches, tier, name }: {
  games: Game[]; queue: string; onQueue: (queue: string) => void; benches: Record<string, Bench>; tier: string; name: (id: number) => string;
}) {
  const rows = tiles(games, benches, tierLabel(tier), name);
  const wins = games.filter(g => g.win).length;
  const recent = games.slice(0, FORM_GAMES);
  const portraitStrip = useRef<HTMLDivElement>(null);
  const [visiblePortraits, setVisiblePortraits] = useState(recent.length);
  useLayoutEffect(() => {
    const node = portraitStrip.current;
    if (!node) return;
    const measure = (width: number) => setVisiblePortraits(Math.min(recent.length, wholePortraits(width)));
    measure(node.clientWidth);
    const observer = new ResizeObserver(entries => measure(entries[0].contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [recent.length]);
  const queueBar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = queueBar.current!;
    const active = bar.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!active) return;
    const measure = () => {
      bar.style.setProperty("--queue-x", `${active.offsetLeft}px`);
      bar.style.setProperty("--queue-width", `${active.offsetWidth}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const button of bar.children) observer.observe(button);
    return () => observer.disconnect();
  }, [queue]);
  return <section className="panel performance" aria-labelledby="performance-title">
    <div className="performance-head">
      <h2 id="performance-title">Performance</h2>
      <div ref={queueBar} className="fa-seg performance-queue" role="group" aria-label="Queue">
        {Object.entries(queueLabels).map(([value, label]) => <button key={value} aria-pressed={queue === value} onClick={() => onQueue(value)}>{label}</button>)}
      </div>
      <div className="wl-strip" aria-label={`${wins} wins, ${games.length - wins} losses, newest first`}>
        <div ref={portraitStrip} className="form-portraits-fit">
          <div className="form-portraits" tabIndex={0} role="group" aria-label={`Latest ${recent.length} games`} style={{ width: `${formPortraitWidth(visiblePortraits)}px` }}>{recent.map(g => <Tooltip key={g.id} label={`${g.win ? "Win" : "Loss"} on ${name(g.championId)}, ${g.kills}/${g.deaths}/${g.assists}, ${fmtAgo(g.createdAt)}`}><span className={g.win ? "is-win" : "is-loss"}>
            <ChampionIcon id={g.championId} mode="desktop" /></span></Tooltip>)}</div>
        </div>
        {games.length > 0 && <span className="wl-ring" style={{ "--rate": `${pct(wins, games.length)}%` } as CSSProperties} aria-label={`Win rate ${pct(wins, games.length)}%`}>{pct(wins, games.length)}%</span>}
        <small>{wins}W {games.length - wins}L</small>
      </div>
    </div>
    <div className="tiles">{rows.map(tile => {
      const versus = tile.value != null ? tile.versus : null;
      const m = versus ? meter(tile.value!, versus.value) : 0;
      return <Tooltip key={tile.key} label={versus ? `You ${formatStat(tile.value!, tile.digits, tile.unit)} vs ${versus.label} ${formatStat(versus.value, tile.digits, tile.unit)} over the same ${versus.games} games` : undefined}>
      <article className={`tile tone-${versus ? tone(tile.value!, versus.value) : "none"}`}>
        <small className="tile-label">{tile.label}</small>
        <strong className="tile-value">{tile.value == null ? "–" : big(tile.value, tile.digits, tile.unit)}</strong>
        {versus && <i className={`tile-meter${m < 0 ? " is-neg" : ""}`} style={{ "--w": `${Math.abs(m) * 50}%` } as CSSProperties} aria-hidden />}
        <p className="tile-foot">{versus ? deltaText({ ...tile, versus }) : tile.value == null ? `Needs ${MIN_COMPARED} games`
          : games.length < MIN_COMPARED ? `Needs ${MIN_COMPARED} games to compare` : "Not enough comparable games"}</p>
      </article>
      </Tooltip>;
    })}</div>
  </section>;
}

const ITEM_SLOTS = 7;

export function MatchRow({ game, name, isLast, onOpen }: { game: Game; name: (id: number) => string; isLast: boolean; onOpen: () => void }) {
  const ratio = (game.kills + game.assists) / Math.max(1, game.deaths);
  const [row, seen] = useSeen<HTMLLIElement>();
  const opp = opponent(game);
  const csDiff = opp ? game.cs - opp.cs : null;
  // Supports barely farm: their row stat is vision score, not CS.
  const vision = supportVision(game);
  const visionDiff = visionGap(game, opp);
  const art = useChampionArt(seen ? game.championId : null, "splash");
  return <li ref={row} className={`match-row ${game.win ? "is-win" : "is-loss"}${isLast ? " is-last" : ""}`} onClick={onOpen}>
    {art && <img className="match-art" src={art} alt="" aria-hidden />}
    <Tooltip label={`Open ${name(game.championId)} match details`}><button className="match-champ" onClick={event => { event.stopPropagation(); onOpen(); }} aria-label={`Open ${name(game.championId)} match details`}>
      <ChampionIcon id={game.championId} mode="desktop" />
      {game.level > 0 && <b>{game.level}</b>}
    </button></Tooltip>
    <div className="match-result">
      <p><strong>{game.win ? "Victory" : "Defeat"}</strong>{game.lpChange != null &&
        <b className={game.lpChange >= 0 ? "up" : "down"}>{game.lpChange >= 0 ? "+" : "−"}{Math.abs(game.lpChange)} LP</b>}</p>
      <small className="match-meta"><span className="match-queue">{queueLabels[game.queue]}</span><span>{fmtAgo(game.createdAt)}</span><b className="match-duration">{clock(game.duration)}</b></small>
      {isLast && <em className="match-seen">Last opened</em>}
    </div>
    <div className="match-kda">
      <strong>{game.kills} <i>/</i> <em>{game.deaths}</em> <i>/</i> {game.assists}</strong>
      <small className={ratio >= 3 ? "up" : ratio >= 2 ? "mid" : "down"}>{ratio.toFixed(2)} KDA</small>
    </div>
    <div className="match-loadout" aria-label="Spells and keystone">
      {seen && game.spells.map((id, i) => <SpellIcon key={i} id={id} mode="desktop" />)}
      {seen && game.keystone > 0 && <RuneIcon id={game.keystone} mode="desktop" className="match-keystone" />}
    </div>
    <div className="match-cs">{vision ? <><strong>{vision.total} vision</strong><small>{vision.perMin.toFixed(1)} / min</small></> : <><strong>{game.cs || "–"} CS</strong><small>{game.metrics[2] == null ? "per game" : `${game.metrics[2].toFixed(1)} / min`}</small></>}</div>
    <Tooltip label={opp ? `Lane opponent: ${name(opp.championId)}` : "Lane opponent unclear"}><div className="match-opp">
      {opp ? <>{seen && <ChampionIcon id={opp.championId} mode="desktop" />}<span><small>vs {name(opp.championId)}</small>{vision ? (visionDiff != null && <b className={visionDiff >= 0 ? "up" : "down"}>{visionDiff >= 0 ? "+" : "−"}{Math.abs(visionDiff)} vision</b>) : <b className={csDiff! >= 0 ? "up" : "down"}>{csDiff! >= 0 ? "+" : "−"}{Math.abs(csDiff!)} CS</b>}</span></> : <small>–</small>}
    </div></Tooltip>
    {/* Shown only on wide rows (CSS container query); own team first, as the data orders it. */}
    {game.players.length === 10 && <div className="match-teams" aria-label="Teams">
      {[game.players.slice(0, 5), game.players.slice(5)].map((team, t) => <span key={t}>
        {team.map((player, i) => <span key={i} className={player.me ? "is-me" : undefined}>{seen && <ChampionIcon id={player.championId} name={name(player.championId)} mode="desktop" />}</span>)}
      </span>)}
    </div>}
    <div className="match-items" aria-label="Items">
      {!game.items.length ? <small>Refresh to load items</small>
        : Array.from({ length: ITEM_SLOTS }, (_, i) => <Slot key={i} kind="item" id={game.items[i] ?? 0} pending={!seen} className={i === ITEM_SLOTS - 1 ? "is-trinket" : undefined} />)}
    </div>
    <Tooltip label="Rank among all 10 players by KDA, damage, CS and vision"><div className={`placement${game.placement === 1 ? " is-mvp" : ""}`}>
      {game.placement ? <><b>#{game.placement}</b><small>{game.placement === 1 ? "MVP" : "place"}</small></> : <small>–</small>}
    </div></Tooltip>
    <ChevronRight className="match-chevron" size={18} aria-hidden />
  </li>;
}
