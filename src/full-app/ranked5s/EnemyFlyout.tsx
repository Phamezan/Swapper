import type { ReactNode } from "react";
import { HoverCard } from "radix-ui";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { RoleIcon } from "../../runes/RoleIcon";
import { ROLES } from "../championsModel";
import { MIN_SHOWN, percent, playerName, rankText, ROLE_NAMES } from "./draft";
import { sortMet, winRate } from "./history";
import type { ScoutEnemy, ScoutMet, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";
import "./flyout.css";

type Names = ReadonlyMap<number, string>;
type Played = { championId: number; role: ScoutRole | ""; games: number; rate: number | null };
const PLAYED_ROWS = 8;
/** Below this the card fits on neither side of a name. */
const MIN_SIDE_WIDTH = 640;

/** Most played first; the player card fills in while no game history is here. */
export function mostPlayed(scouting: Scouting, { puuid, topChampions }: ScoutEnemy): Played[] {
  const played = ROLES.flatMap(role => (scouting.pools[puuid]?.[role] ?? []).map(({ championId, games, winRate: rate }): Played => ({ championId, role, games, rate })));
  const card = topChampions.map(({ championId, games, wins }): Played => ({ championId, role: "", games, rate: winRate(wins, games) }));
  return (played.length ? played : card).sort((a, b) => b.games - a.games);
}

/** Hovering or focusing `children` shows everything known about the player. `children` must accept a ref and props. */
export function EnemyFlyout({ enemy, scouting, names, side = "bottom", children }: {
  enemy: ScoutEnemy; scouting: Scouting; names: Names; side?: "bottom" | "left"; children: ReactNode;
}) {
  const placed = window.innerWidth < MIN_SIDE_WIDTH ? "bottom" : side;
  return <HoverCard.Root openDelay={120} closeDelay={120}>
    <HoverCard.Trigger asChild>{children}</HoverCard.Trigger>
    <HoverCard.Portal>
      <HoverCard.Content className="r5-flyout" side={placed} align={placed === "left" ? "start" : "center"} sideOffset={8} collisionPadding={8} aria-label={`${playerName(enemy)}'s champions`}>
        <Content enemy={enemy} scouting={scouting} names={names} />
      </HoverCard.Content>
    </HoverCard.Portal>
  </HoverCard.Root>;
}

function Content({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const odds = scouting.odds[enemy.puuid];
  const roles = ROLES.filter(role => odds[role] >= MIN_SHOWN);
  const rows = mostPlayed(scouting, enemy).slice(0, PLAYED_ROWS);
  return <>
    <header><strong>{playerName(enemy)}</strong><span>{rankText(enemy)}</span></header>
    <div className="r5-fly-roles">{roles.map(role => <span key={role} role="img" aria-label={`${ROLE_NAMES[role]} ${percent(odds[role], scouting.pins[enemy.puuid] === role)}%`}>
      <RoleIcon role={role} size={15} mode="desktop" />{percent(odds[role], scouting.pins[enemy.puuid] === role)}%</span>)}</div>
    {rows.length ? <ul>{rows.map(row => <PlayedRow key={`${row.championId}-${row.role}`} row={row} most={rows[0].games} name={names.get(row.championId) ?? "Champion"} gone={scouting.gone.has(row.championId)} />)}</ul>
      : <p>No games found.</p>}
    {enemy.met.length > 0 && <Met met={sortMet(enemy.met)} names={names} />}
  </>;
}

function PlayedRow({ row: { championId, role, games, rate }, most, name, gone }: { row: Played; most: number; name: string; gone: boolean }) {
  return <li className={gone ? "is-gone" : ""}>
    <ChampionIcon id={championId} mode="desktop" />
    <span className="r5-fly-name"><b>{name}</b>{role && <small>{ROLE_NAMES[role]}</small>}</span>
    <i aria-hidden="true"><u style={{ transform: `scaleX(${most > 0 ? games / most : 0})` }} /></i>
    <span>{games} {games === 1 ? "game" : "games"}</span>
    <strong className={rate === null ? "" : rate < 0.5 ? "is-loss" : "is-win"}>{rate === null ? "" : `${Math.round(rate * 100)}%`}</strong>
  </li>;
}

function Met({ met, names }: { met: ScoutMet[]; names: Names }) {
  return <footer>Played against you{met.slice(0, PLAYED_ROWS).map(({ championId, youWon, at }, i) =>
    <span key={`${at}-${i}`} className={youWon ? "is-win" : "is-loss"}><ChampionIcon id={championId} mode="desktop" />
      <span className="sr-only">{names.get(championId) ?? "Champion"}, you {youWon ? "won" : "lost"}</span><b aria-hidden="true">{youWon ? "W" : "L"}</b></span>)}</footer>;
}
