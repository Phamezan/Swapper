import { useRef, useState, type ReactElement, type Ref } from "react";
import { HoverCard } from "radix-ui";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { RankCrest } from "../../runes/RankCrest";
import { RoleIcon } from "../../runes/RoleIcon";
import { crestForTier } from "../buildLogic";
import { ROLES } from "../championsModel";
import { playerName, rankText, ROLE_NAMES, sharePercent } from "./draft";
import { FitText } from "./FitText";
import { sortMet, winRate } from "./history";
import type { ScoutEnemy, ScoutMet, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";
import "./flyout.css";

type Names = ReadonlyMap<number, string>;
type Played = { championId: number; role: ScoutRole | ""; games: number; rate: number | null };
const PLAYED_ROWS = 8;
/** Below this the card fits on neither side of a name. */
const MIN_SIDE_WIDTH = 640;

/** Most played first, one row per champion and role; the player card fills in while no game history is here. */
export function mostPlayed(scouting: Pick<Scouting, "pools">, { puuid, topChampions }: ScoutEnemy): Played[] {
  const played = ROLES.flatMap(role => (scouting.pools[puuid]?.[role] ?? []).map(({ championId, games, winRate: rate }): Played => ({ championId, role, games, rate })));
  const card = topChampions.map(({ championId, games, wins }): Played => ({ championId, role: "", games, rate: winRate(wins, games) }));
  return (played.length ? played : card).sort((a, b) => b.games - a.games);
}

/** Hovering or focusing `children` (one button) shows everything known about the player; a click keeps it open
 *  until the next click, a click elsewhere or Escape. */
export function EnemyFlyout({ enemy, scouting, names, side = "bottom", children }: {
  enemy: ScoutEnemy; scouting: Scouting; names: Names; side?: "bottom" | "left"; children: ReactElement;
}) {
  const [hovered, setHovered] = useState(false);
  const [kept, setKept] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  const placed = window.innerWidth < MIN_SIDE_WIDTH ? "bottom" : side;
  const close = () => { setKept(false); setHovered(false); };
  return <HoverCard.Root open={kept || hovered} onOpenChange={setHovered} openDelay={120} closeDelay={120}>
    <HoverCard.Trigger asChild ref={trigger as Ref<HTMLAnchorElement>} aria-expanded={kept || hovered} onClick={() => (kept ? close() : setKept(true))}>{children}</HoverCard.Trigger>
    <HoverCard.Portal>
      <HoverCard.Content className="r5-flyout" side={placed} align={placed === "left" ? "start" : "center"} sideOffset={8} collisionPadding={8} aria-label={`${playerName(enemy)}'s champions`}
        onEscapeKeyDown={close} onPointerDownOutside={event => { if (trigger.current?.contains(event.target as Node)) event.preventDefault(); else close(); }}>
        <Content enemy={enemy} scouting={scouting} names={names} />
      </HoverCard.Content>
    </HoverCard.Portal>
  </HoverCard.Root>;
}

const Role = ({ role }: { role: ScoutRole }) => <span role="img" aria-label={ROLE_NAMES[role]}><RoleIcon role={role} size={15} mode="desktop" /></span>;

function Content({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const shares = scouting.matrix.find(row => row.enemy.puuid === enemy.puuid)?.shares;
  const rows = mostPlayed(scouting, enemy).slice(0, PLAYED_ROWS);
  return <>
    <header><strong><FitText>{playerName(enemy)}</FitText></strong>
      <span className="r5-fly-rank"><RankCrest tier={crestForTier((enemy.solo ?? enemy.flex)?.tier)} size={30} mode="desktop" />{rankText(enemy)}</span></header>
    <div className="r5-fly-roles">{shares && ROLES.filter(role => shares[role] > 0).map(role => <span key={role}><Role role={role} />{sharePercent(shares[role])}</span>)}</div>
    {rows.length ? <ul>{rows.map(row => <PlayedRow key={`${row.championId}-${row.role}`} row={row} most={rows[0].games} name={names.get(row.championId) ?? "Champion"} gone={scouting.gone.has(row.championId)} />)}</ul>
      : <p>No games found.</p>}
    {enemy.met.length > 0 && <Met met={sortMet(enemy.met)} names={names} />}
  </>;
}

function PlayedRow({ row: { championId, role, games, rate }, most, name, gone }: { row: Played; most: number; name: string; gone: boolean }) {
  return <li className={gone ? "is-gone" : ""}>
    <ChampionIcon id={championId} mode="desktop" />
    <b>{name}</b>
    {role ? <Role role={role} /> : <span />}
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
