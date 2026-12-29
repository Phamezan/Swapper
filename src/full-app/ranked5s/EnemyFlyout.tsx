import { useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { HoverCard } from "radix-ui";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { RankCrest } from "../../runes/RankCrest";
import { RoleIcon } from "../../runes/RoleIcon";
import { ROLES } from "../championsModel";
import { crestForTier } from "../buildLogic";
import { Tooltip } from "../ui/Tooltip";
import { formatScoutRank, playerName, rankCrest, rankText, ROLE_NAMES, sharePercent } from "./draft";
import { FitText } from "./FitText";
import { sortMet, winRate } from "./history";
import type { ScoutEnemy, ScoutMet, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";
import "./flyout.css";

type Names = ReadonlyMap<number, string>;
type Played = { championId: number; role: ScoutRole | ""; games: number; rate: number | null };
const QUEUE_NAMES: Record<ScoutMet["queue"], string> = { ranked5s: "Ranked 5s", clash: "Clash", flex: "Flex", solo: "Solo queue", normal: "Normal" };
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const PLAYED_ROWS = 8;
/** Below this the card fits on neither side of a name. */
const MIN_SIDE_WIDTH = 640;
const KEY_SCROLL: Record<string, number> = { ArrowDown: 60, ArrowUp: -60 };

/** Most played first, one row per champion and role; the player card fills in while no game history is here. */
export function mostPlayed(scouting: Pick<Scouting, "pools">, { puuid, topChampions }: ScoutEnemy): Played[] {
  const played = ROLES.flatMap(role => (scouting.pools[puuid]?.[role] ?? []).map(({ championId, games, winRate: rate }): Played => ({ championId, role, games, rate })));
  const card = topChampions.map(({ championId, games, wins }): Played => ({ championId, role: "", games, rate: winRate(wins, games) }));
  return (played.length ? played : card).sort((a, b) => b.games - a.games);
}

/** Hovering or focusing `children` (one button) shows `content`; a click keeps it open until the next click,
 *  a click elsewhere or Escape. The arrow keys scroll the content and Tab goes through its tooltips. */
function Flyout({ label, side = "bottom", content, children }: { label: string; side?: "bottom" | "left"; content: ReactNode; children: ReactElement }) {
  const [hovered, setHovered] = useState(false);
  const [kept, setKept] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const placed = window.innerWidth < MIN_SIDE_WIDTH ? "bottom" : side;
  const close = () => { setKept(false); setHovered(false); };
  // Radix takes everything in a hover card out of the tab order, so Tab is moved by hand.
  const returning = useRef(false);
  const focusTrigger = () => {
    returning.current = true;
    trigger.current?.focus();
    returning.current = false;
  };
  const tab = (event: KeyboardEvent) => {
    const stops = [trigger.current, ...(card.current?.querySelectorAll<HTMLElement>("[data-tooltip]") ?? [])];
    const next = stops.findIndex(stop => stop === document.activeElement) + (event.shiftKey ? -1 : 1);
    if (stops.length < 2 || next < 0) return;
    // Past the last one: from the button, the browser goes on to the page's next control.
    if (next === stops.length) { close(); focusTrigger(); return; }
    event.preventDefault();
    setKept(next > 0);
    setHovered(true);
    stops[next]?.focus();
  };
  // Radix closes 120ms after the pointer leaves, and focus coming back cancels only its latest timer.
  // An older one must not close the card while the keyboard is on the button or in the card.
  const onOpenChange = (open: boolean) => {
    if (!open && (trigger.current?.matches(":focus-visible") || card.current?.querySelector(":focus-visible"))) return;
    setHovered(open);
  };
  const escape = () => {
    close();
    if (card.current?.contains(document.activeElement)) focusTrigger();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab") return tab(event);
    if (!card.current || !KEY_SCROLL[event.key]) return;
    event.preventDefault();
    card.current.scrollBy(0, KEY_SCROLL[event.key]);
  };
  return <HoverCard.Root open={kept || hovered} onOpenChange={onOpenChange} openDelay={120} closeDelay={120}>
    <HoverCard.Trigger asChild ref={trigger as Ref<HTMLAnchorElement>} aria-expanded={kept || hovered} onKeyDown={onKeyDown} onFocus={event => { if (returning.current) event.preventDefault(); }} onClick={() => (kept ? close() : setKept(true))}>{children}</HoverCard.Trigger>
    <HoverCard.Portal>
      <HoverCard.Content ref={card} className="r5-flyout" side={placed} align={placed === "left" ? "start" : "center"} sideOffset={8} collisionPadding={8} aria-label={label}
        onKeyDown={onKeyDown} onEscapeKeyDown={escape} onPointerDownOutside={event => { if (trigger.current?.contains(event.target as Node)) event.preventDefault(); else close(); }}>
        {content}
      </HoverCard.Content>
    </HoverCard.Portal>
  </HoverCard.Root>;
}

/** Everything known about the player. */
export function EnemyFlyout({ enemy, scouting, names, side, children }: {
  enemy: ScoutEnemy; scouting: Scouting; names: Names; side?: "bottom" | "left"; children: ReactElement;
}) {
  return <Flyout label={`${playerName(enemy)}'s champions`} side={side} content={<Content enemy={enemy} scouting={scouting} names={names} />}>{children}</Flyout>;
}

/** Every champion the player played in one role, most played first. */
export function RoleFlyout({ enemy, role, share, scouting, names, children }: {
  enemy: ScoutEnemy; role: ScoutRole; share: number; scouting: Scouting; names: Names; children: ReactElement;
}) {
  const rows = (scouting.pools[enemy.puuid]?.[role] ?? []).map(({ championId, games, winRate: rate }): Played => ({ championId, role: "", games, rate }));
  return <Flyout label={`${playerName(enemy)}'s ${ROLE_NAMES[role].toLowerCase()} champions`} content={<>
    <header className="is-role"><strong><FitText>{playerName(enemy)}</FitText></strong><span className="r5-fly-role"><Role role={role} />{sharePercent(share)}</span></header>
    <PlayedList rows={rows} scouting={scouting} names={names} />
  </>}>{children}</Flyout>;
}

const Role = ({ role }: { role: ScoutRole }) => <span role="img" aria-label={ROLE_NAMES[role]}><RoleIcon role={role} size={16} mode="desktop" /></span>;

function Content({ enemy, scouting, names }: { enemy: ScoutEnemy; scouting: Scouting; names: Names }) {
  const shares = scouting.matrix.find(row => row.enemy.puuid === enemy.puuid)?.shares;
  const rows = mostPlayed(scouting, enemy).slice(0, PLAYED_ROWS);
  const ranks = [["Solo/Duo", enemy.solo], ["Flex", enemy.flex]] as const;
  return <>
    <header><strong><FitText>{playerName(enemy)}</FitText></strong>
      {enemy.solo || enemy.flex ? <div className="r5-fly-ranks">{ranks.map(([queue, rank]) => rank && <span key={queue} className="r5-fly-rank">
        <RankCrest tier={crestForTier(rank.tier)} size={24} mode="desktop" /><small>{queue}</small>{formatScoutRank(rank)}
      </span>)}</div> : <span className="r5-fly-rank"><RankCrest tier={rankCrest(enemy)} size={32} mode="desktop" />{rankText(enemy)}</span>}</header>
    <div className="r5-fly-roles">{shares && ROLES.filter(role => shares[role] > 0).map(role => <span key={role}><Role role={role} />{sharePercent(shares[role])}</span>)}</div>
    <PlayedList rows={rows} scouting={scouting} names={names} />
    {enemy.met.length > 0 && <Met met={sortMet(enemy.met)} names={names} />}
  </>;
}

function PlayedList({ rows, scouting, names }: { rows: Played[]; scouting: Scouting; names: Names }) {
  if (!rows.length) return <p>No games found</p>;
  return <ul>{rows.map(row => <PlayedRow key={`${row.championId}-${row.role}`} row={row} most={rows[0].games} name={names.get(row.championId) ?? "Champion"} gone={scouting.gone.has(row.championId)} />)}</ul>;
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
  return <footer>Played against you{met.slice(0, PLAYED_ROWS).map(({ championId, role, youWon, at, queue }, i) => {
    const where = role ? ` ${ROLE_NAMES[role].toLowerCase()}` : "";
    const label = `${names.get(championId) ?? "Champion"}${where}, you ${youWon ? "won" : "lost"}, ${date.format(at)}, ${QUEUE_NAMES[queue]}`;
    return <Tooltip key={`${at}-${i}`} label={label}>
      <span role="img" tabIndex={0} aria-label={label} className={youWon ? "is-win" : "is-loss"}><ChampionIcon id={championId} mode="desktop" /></span>
    </Tooltip>;
  })}</footer>;
}
