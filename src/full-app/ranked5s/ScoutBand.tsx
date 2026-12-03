import { useEffect, useRef, useState } from "react";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { ChampionAbilitiesHover } from "../AbilityHover";
import { ChampionSlot } from "../ChampionSlot";
import { secondsLeft, roleSlug, turnLabel, type Draft, type DraftMember, type DraftTurn } from "../champ-select-model";
import { ROLES } from "../championsModel";
import { Tooltip } from "../ui/Tooltip";
import { enemyCards, frameTier, playerName, ROLE_NAMES } from "./draft";
import { EnemyFlyout } from "./EnemyFlyout";
import { FitText } from "./FitText";
import { HelmetIcon } from "./HelmetIcon";
import type { ScoutEnemy, ScoutRole } from "./types";
import type { Scouting } from "./useScouting";

type Names = Map<number, string>;
const EMPTY: DraftMember = { championId: 0, position: "", local: false, locked: false };
const TEAM = 5;

/** The draft band of a Ranked 5s draft: everyone in their seat, the enemies with what scouting knows. */
export function ScoutBand({ draft, readAt, names, scouting }: { draft: Draft | null; readAt: number; names: Names; scouting: Scouting | null }) {
  const active = (draft?.turns ?? []).filter(turn => turn.inProgress);
  const isNow = (member: DraftMember) => active.some(turn => turn.kind === "pick" && turn.cellId === member.cellId);
  const banning = (ally: boolean) => active.filter(turn => turn.kind === "ban" && turn.ally === ally).length;
  const seats = (members: DraftMember[] | undefined) => Array.from({ length: Math.max(TEAM, members?.length ?? 0) }, (_, i) => members?.[i] ?? EMPTY);
  return <section className="fa-card r5-band" aria-label="Draft">
    <div className="r5-side is-ally">
      <Bans ids={draft?.allyBans ?? []} hovered={draft?.banTurn ?? 0} active={banning(true)} names={names} label="Your team's bans" />
      <div className="r5-team" aria-label="Your team's picks">{seats(draft?.allies).map((member, i) => <AllySlot key={i} member={member} name={names.get(member.championId)} now={isNow(member)} />)}</div>
    </div>
    <Clock draft={draft} readAt={readAt} active={active} />
    <div className="r5-side is-enemy">
      <Bans ids={draft?.enemyBans ?? []} hovered={0} active={banning(false)} names={names} label="Enemy team's bans" />
      <div className="r5-team" aria-label="Enemy team's picks">{enemyCards(seats(draft?.enemies), scouting?.enemies ?? [], scouting?.roles ?? {}).map(({ seat, enemy, role }, i) =>
        enemy && role && scouting ? <EnemySlot key={enemy.puuid} member={seat} enemy={enemy} role={role} scouting={scouting} names={names} now={isNow(seat)} />
          : <ChampionSlot key={i} championId={seat.championId} name={names.get(seat.championId)} heading={seat.championId > 0 ? <FitText>{names.get(seat.championId) ?? "Champion"}</FitText> : undefined} role="" state={stateOf(seat)} locked={seat.locked} className={classesOf(seat, isNow(seat))}>{helmetOf(seat)}</ChampionSlot>)}</div>
    </div>
  </section>;
}

const isHovering = ({ championId, locked }: DraftMember) => championId > 0 && !locked;
const stateOf = (member: DraftMember) => (member.local ? "Your pick" : isHovering(member) ? "Hovering" : "");
const classesOf = (member: DraftMember, now: boolean) =>
  [member.local && "is-you", isHovering(member) && "is-hover", now && "is-now"].filter(Boolean).join(" ");

const helmetOf = ({ championId }: DraftMember) => (championId > 0 ? null : <HelmetIcon />);

function AllySlot({ member, name, now }: { member: DraftMember; name?: string; now: boolean }) {
  return <ChampionAbilitiesHover championId={member.championId} name={name}>
    <ChampionSlot championId={member.championId} name={name} heading={name ? <FitText>{name}</FitText> : undefined} role={roleSlug(member.position)} state={stateOf(member)} locked={member.locked} className={classesOf(member, now)}>{helmetOf(member)}</ChampionSlot>
  </ChampionAbilitiesHover>;
}

/** The card wears League's loading screen frame of the player's rank. */
function EnemySlot({ member, enemy, role, scouting, names, now }: { member: DraftMember; enemy: ScoutEnemy; role: ScoutRole; scouting: Scouting; names: Names; now: boolean }) {
  const isLane = scouting.lane?.enemy.puuid === enemy.puuid;
  const picked = member.championId > 0;
  const state = isLane ? "Your matchup" : stateOf(member);
  const player = <FitText>{playerName(enemy)}</FitText>;
  const frame = frameTier(enemy);
  return <EnemyFlyout enemy={enemy} scouting={scouting} names={names}>
    <button type="button" className={`r5-card${frame ? " is-framed" : ""}`} aria-label={[playerName(enemy), picked ? names.get(member.championId) : "Not picked", ROLE_NAMES[role], state, member.locked && "locked in"].filter(Boolean).join(", ")}>
      <ChampionSlot championId={member.championId} name={names.get(member.championId)} role={role} state={state} locked={member.locked} heading={picked ? <FitText>{names.get(member.championId) ?? "Champion"}</FitText> : player}
        className={[classesOf(member, now), isLane && "is-laner"].filter(Boolean).join(" ")} caption={picked ? player : ""}>
        {helmetOf(member)}
      </ChampionSlot>
      {frame && <span className={`r5-frame is-${frame}`} aria-hidden="true" />}
    </button>
  </EnemyFlyout>;
}

/** The next `active` empty slots are being banned now; your hovered ban shows in the first. */
function Bans({ ids, hovered, active, names, label }: { ids: number[]; hovered: number; active: number; names: Names; label: string }) {
  return <div className="r5-ban-row" role="list" aria-label={label}>{ROLES.map((slot, index) => {
    const id = ids[index];
    const shown = id || (index === ids.length ? hovered : 0);
    const text = id ? `Banned: ${names.get(id) ?? "Champion"}` : undefined;
    const now = index >= ids.length && index < ids.length + active;
    return <Tooltip key={slot} label={text}>
      <span role="listitem" className={[id ? "is-banned" : "", now && "is-now"].filter(Boolean).join(" ")} aria-label={text ?? "Empty ban slot"}>{shown > 0 && <ChampionIcon id={shown} mode="desktop" />}</span>
    </Tooltip>;
  })}</div>;
}

/** One tick a second, only while a draft timer is counting down. Nothing else on the page renders with it. */
function Clock({ draft, readAt, active }: { draft: Draft | null; readAt: number; active: DraftTurn[] }) {
  const timer = draft?.timer ?? null;
  const [now, setNow] = useState(() => Date.now());
  const running = !!timer && timer.remainingMs > 0;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, readAt]);
  const seconds = secondsLeft(timer, readAt, now);
  const mine = draft?.banTurn !== undefined || !!draft?.canLock;
  const label = turnLabel(draft);
  // League never says how long a turn is, so the bar is full at the most time this turn was seen with.
  const turn = `${timer?.phase} ${active.map(({ id }) => id).join()}`;
  const full = useRef({ turn: "", seconds: 0 });
  if (full.current.turn !== turn) full.current = { turn, seconds: 0 };
  full.current.seconds = Math.max(full.current.seconds, seconds ?? 0);
  const left = seconds !== null && full.current.seconds > 0 ? seconds / full.current.seconds : 1;
  const side = mine ? "is-yours" : active.length && active.every(entry => !entry.ally) ? "is-enemy" : "";
  return <div className={`r5-clock ${side}`}>
    <strong role="timer" aria-label={seconds !== null ? `${seconds} seconds remaining` : "Waiting for draft timer"}>{seconds ?? "–"}</strong>
    <span aria-live="polite">{label}</span>
    <i key={turn} aria-hidden="true"><u style={{ transform: `scaleX(${left})` }} /></i>
  </div>;
}
