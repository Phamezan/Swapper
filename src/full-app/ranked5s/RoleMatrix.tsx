import { ChampionIcon } from "../../runes/ChampionIcon";
import { ROLES } from "../championsModel";
import { Tooltip } from "../ui/Tooltip";
import { MIN_SHOWN, percent, playerName, ROLE_NAMES } from "./draft";
import { limitMet, winRate } from "./history";
import type { ScoutEnemy, ScoutMet, ScoutRank, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

type Names = ReadonlyMap<number, string>;
const HEADINGS: Record<ScoutRole, string> = { top: "Top", jungle: "Jng", mid: "Mid", adc: "Bot", support: "Sup" };
const QUEUE_NAMES: Record<ScoutMet["queue"], string> = { ranked5s: "Ranked 5s", flex: "Flex", solo: "Solo queue", normal: "Normal" };
const APEX_TIERS = ["MASTER", "GRANDMASTER", "CHALLENGER"];
/** A cell's art at no chance at all; it reaches full brightness at 100%. */
const MIN_OPACITY = 0.25;
const POOL_ROWS = 10;
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** Solo before Flex: one rank fits the row. */
export function rankText({ solo, flex }: ScoutEnemy): string {
  const rank: ScoutRank | null = solo ?? flex;
  if (!rank) return "Unranked";
  const tier = rank.tier.charAt(0) + rank.tier.slice(1).toLowerCase();
  return APEX_TIERS.includes(rank.tier) ? `${tier} ${rank.lp} LP` : `${tier} ${rank.division}`;
}

export function RoleMatrix({ scouting, names }: { scouting: Scouting; names: Names }) {
  return <section className="fa-card r5-matrix" aria-label="Enemy roles">
    <div className="r5-row is-head" aria-hidden="true"><span>Enemy</span>{ROLES.map(role => <span key={role}>{HEADINGS[role]}</span>)}</div>
    {scouting.enemies.map(enemy => <div key={enemy.puuid} className={`r5-row${scouting.locks[enemy.puuid] ? " is-locked" : ""}`} role="group" aria-label={playerName(enemy)}>
      <Player enemy={enemy} scouting={scouting} names={names} />
      {ROLES.map(role => <Cell key={role} enemy={enemy} role={role} scouting={scouting} />)}
    </div>)}
  </section>;
}

function Player({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const { shown, more } = limitMet(enemy.met);
  return <div className="r5-player">
    <Tooltip label={`${playerName(enemy)}'s champions`} side="left" content={<PoolTable enemy={enemy} scouting={scouting} names={names} />}>
      <button type="button" className="r5-name"><b>{playerName(enemy)}</b><small>{rankText(enemy)}</small></button>
    </Tooltip>
    {shown.length > 0 && <div className="r5-met" role="list" aria-label="Played before">
      {shown.map((met, i) => <MetBadge key={`${met.at}-${i}`} met={met} names={names} />)}
      {more > 0 && <span role="listitem" className="r5-met-more">+{more}</span>}
    </div>}
  </div>;
}

function MetBadge({ met, names }: { met: ScoutMet; names: Names }) {
  const where = met.role ? ` ${ROLE_NAMES[met.role].toLowerCase()}` : "";
  const label = `${names.get(met.championId) ?? "Champion"}${where}, ${met.youWon ? "you won" : "you lost"}, ${date.format(met.at)}, ${QUEUE_NAMES[met.queue]}`;
  return <Tooltip label={label}>
    <span role="listitem" tabIndex={0} aria-label={label} className={`r5-met-badge ${met.youWon ? "is-won" : "is-lost"}`}><ChampionIcon id={met.championId} mode="desktop" /></span>
  </Tooltip>;
}

/** The champion to expect there: the locked one, else the most played one that is still open. */
export function expectedChampion(scouting: Scouting, puuid: string, role: ScoutRole): number {
  return scouting.locks[puuid] || scouting.pools[puuid]?.[role].find(entry => !scouting.gone.has(entry.championId))?.championId || 0;
}

function Cell({ enemy, role, scouting }: { enemy: ScoutEnemy; role: ScoutRole; scouting: Scouting }) {
  const { puuid } = enemy;
  const chance = scouting.odds[puuid][role];
  const pinned = scouting.pins[puuid] === role;
  const shown = pinned || chance >= MIN_SHOWN;
  const value = percent(chance, pinned);
  const champion = shown ? expectedChampion(scouting, puuid, role) : 0;
  const classes = ["r5-cell", !shown && "is-low", scouting.assignment[puuid] === role && "is-best", pinned && "is-pinned"].filter(Boolean).join(" ");
  return <button type="button" className={classes} aria-pressed={pinned} aria-label={`${playerName(enemy)} ${ROLE_NAMES[role]} ${value}%`} onClick={() => scouting.pin(puuid, role)}>
    <span className="r5-cell-art" style={{ opacity: MIN_OPACITY + chance * (1 - MIN_OPACITY) }}>{champion > 0 && <ChampionIcon id={champion} mode="desktop" />}</span>
    <b aria-hidden="true">{shown ? `${value}%` : ""}</b>
  </button>;
}

function PoolTable({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const rows = ROLES.flatMap(role => (scouting.pools[enemy.puuid]?.[role] ?? []).map(entry => ({ ...entry, role })))
    .sort((a, b) => b.games - a.games).slice(0, POOL_ROWS);
  if (!rows.length) {
    const top = enemy.topChampions.slice(0, POOL_ROWS);
    return top.length ? <div className="r5-pool">{top.map(({ championId, games, wins }) =>
      <PoolRow key={championId} championId={championId} name={names.get(championId)} detail={`${games} games`} rate={winRate(wins, games)} gone={scouting.gone.has(championId)} />)}</div>
      : <>No games found</>;
  }
  return <div className="r5-pool">{rows.map(({ championId, role, games, winRate: rate }) =>
    <PoolRow key={`${championId}-${role}`} championId={championId} name={names.get(championId)} detail={`${ROLE_NAMES[role]}, ${games}`} rate={rate} gone={scouting.gone.has(championId)} />)}</div>;
}

function PoolRow({ championId, name, detail, rate, gone }: { championId: number; name?: string; detail: string; rate: number | null; gone: boolean }) {
  return <div className={gone ? "is-gone" : ""}>
    <ChampionIcon id={championId} mode="desktop" /><b>{name ?? "Champion"}</b><span>{detail}</span>
    <span className={rate === null ? "" : rate < 0.5 ? "is-loss" : "is-win"}>{rate === null ? "" : `${Math.round(rate * 100)}%`}</span>
  </div>;
}
