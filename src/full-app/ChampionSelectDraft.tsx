import { useEffect, useState } from "react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { ChampionAbilitiesHover } from "./AbilityHover";
import { ChampionSlot } from "./ChampionSlot";
import { Tooltip } from "./ui/Tooltip";
import { roleSlug, secondsLeft, turnLabel, type Draft, type DraftMember } from "./champ-select-model";
import { assignRoles, ROLES } from "./championsModel";
import type { TierRow } from "../runes/types";

/** What scouting knows about an enemy seat: the player and the role the matrix gives them. */
export type SeatPlayers = ReadonlyMap<number, { name: string; role: string }>;
type Names = Map<number, string>;
const ROLE_LABELS: Record<string, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };
const EMPTY: DraftMember = { championId: 0, position: "", local: false, locked: false };
const BANS_PER_TEAM = 5;

/** Both teams' picks and hovers, your slot highlighted, bans and the phase timer. `players` keeps the enemies
 *  in their seats, named, with the role scouting gives them. */
export function DraftBand({ draft, readAt, names, enemyIds, roleLists, players }: { draft: Draft | null; readAt: number; names: Names; enemyIds: number[]; roleLists: Record<string, TierRow[]>; players?: SeatPlayers }) {
  const active = (draft?.turns ?? []).filter(turn => turn.inProgress);
  const label = turnLabel(draft);
  return <section className="fa-card cs-band" aria-label="Draft">
    {(["allies", "enemies"] as const).map(side => {
      const ally = side === "allies";
      const named = !ally && players?.size ? players : undefined;
      const seats = named ? (draft?.enemies ?? []).map(member => ({ member, seat: named.get(member.cellId ?? -1)?.role ?? "" })) : byRole(draft?.[side] ?? [], roleLists);
      return <div className={`cs-band-side is-${side}`} key={side}>
        <Bans ids={(ally ? draft?.allyBans : draft?.enemyBans) ?? []} hovered={ally ? draft?.banTurn ?? 0 : 0} active={active.filter(turn => turn.kind === "ban" && turn.ally === ally).length}
          names={names} label={ally ? "Your team's bans" : "Enemy team's bans"} />
        <div className={`cs-team is-${side}`} aria-label={ally ? "Your team's picks" : "Enemy team's picks"}>
          {seats.map(({ member = EMPTY, seat }, index) => <Slot key={index} member={member} seat={seat} name={names.get(member.championId)}
            player={named?.get(member.cellId ?? -1)?.name} active={active.some(turn => turn.kind === "pick" && turn.cellId === member.cellId)}
            laner={!ally && enemyIds.includes(member.championId) ? (enemyIds.length > 1 ? "Possible matchup" : "Your matchup") : ""} />)}
        </div>
      </div>;
    })}
    <div className={`cs-draft-clock${label.startsWith("Your ") && !label.startsWith("Your team") ? " is-yours" : ""}`}>
      <Seconds timer={draft?.timer ?? null} readAt={readAt} />
      <span aria-live="polite">{label}</span>
    </div>
  </section>;
}

/** One tick a second, only while a draft timer is counting down. Nothing else on the page renders with it. */
function Seconds({ timer, readAt }: { timer: Draft["timer"]; readAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  const running = !!timer && timer.remainingMs > 0;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, readAt]);
  const seconds = secondsLeft(timer, readAt, now);
  return <strong role="timer" aria-label={seconds !== null ? `${seconds} seconds remaining` : "Waiting for draft timer"}>{seconds !== null ? seconds : "–"}</strong>;
}

/** The next `active` empty slots are being banned now; your hovered ban shows in the first. */
function Bans({ ids, hovered, active, names, label }: { ids: number[]; hovered: number; active: number; names: Names; label: string }) {
  return <div className="cs-bans" role="list" aria-label={label}>{Array.from({ length: BANS_PER_TEAM }, (_, index) => {
    const id = ids[index];
    const now = index >= ids.length && index < ids.length + active;
    const shown = id || (index === ids.length ? hovered : 0);
    const text = id ? `Banned: ${names.get(id) ?? "Champion"}` : undefined;
    return <Tooltip key={index} label={text}>
      <span role="listitem" className={[!id && "is-empty", now && "is-now"].filter(Boolean).join(" ")} aria-label={text ?? "Empty ban slot"}>{shown > 0 && <ChampionIcon id={shown} mode="desktop" />}</span>
    </Tooltip>;
  })}</div>;
}

/** A team top to support. Practice tool, blind pick and ranked enemies give no positions: those
 *  picks take their most likely free role (shown dimmed). Seat order if roles cannot be assigned. */
function byRole(members: DraftMember[], lists: Record<string, TierRow[]>): { member?: DraftMember; seat: string }[] {
  const roles = assignRoles(members.map(member => ({ championId: member.championId, role: roleSlug(member.position) })), lists);
  if (roles.length !== members.length) return Array.from({ length: Math.max(BANS_PER_TEAM, members.length) }, (_, index) => ({ member: members[index], seat: ROLES[index] ?? "" }));
  return ROLES.map(seat => ({ member: members[roles.indexOf(seat)], seat }));
}

function Slot({ member, seat, name, player, active, laner }: { member: DraftMember; seat: string; name?: string; player?: string; active: boolean; laner: string }) {
  const hovering = member.championId > 0 && !member.locked;
  const known = roleSlug(member.position);
  const slug = known || seat;
  const state = member.local ? "Your pick" : laner || (hovering ? "Hovering" : "");
  const who = player ? (member.championId > 0 ? player : "") : member.local ? "You" : "";
  const role = player && !member.championId ? "Not picked" : ROLE_LABELS[slug] ?? "";
  // The role leads an enemy's caption, since a long player name is cut off.
  const caption = who && role ? (player ? `${role}, ${who}` : `${who}, ${role.toLowerCase()}`) : who || role;
  const classes = [!known && "is-seat", member.local && "is-you", hovering && "is-hover", !!laner && "is-laner", active && "is-now"].filter(Boolean).join(" ");
  return <ChampionAbilitiesHover championId={member.championId} name={name}>
    <ChampionSlot championId={member.championId} name={name} role={slug} state={state} locked={member.locked} className={classes} emptyLabel={player} caption={caption} />
  </ChampionAbilitiesHover>;
}
