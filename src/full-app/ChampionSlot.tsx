import type { HTMLAttributes, ReactNode, Ref } from "react";
import { LockKeyhole } from "@/components/icons/lucide";
import { RoleIcon } from "../runes/RoleIcon";
import { ChampionArt } from "./MatchupStrip";
import { NearViewport } from "./NearViewport";
import { DraftIcon } from "./ui/icons";
import { Tooltip } from "./ui/Tooltip";
import "./champion-slot.css";

const ROLE_LABELS: Record<string, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };

/** A champion or an empty role slot, shared by draft and matchup selection. */
export function ChampionSlot({ championId, name, role, state, locked, emptyLabel = "Not picked", heading, caption, className = "", ref, children, ...rest }: {
  championId: number; name?: string; role: string; state?: string; locked?: boolean; emptyLabel?: string; className?: string; ref?: Ref<HTMLElement>;
  /** The big line, the champion by default; the small line, the role by default. */
  heading?: ReactNode; caption?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "role">) {
  const label = ROLE_LABELS[role] ?? "";
  return <article {...rest} ref={ref} className={`cs-slot${championId ? "" : " is-empty"} ${className}`} aria-label={[name || "Not picked", label, state, locked ? "locked in" : ""].filter(Boolean).join(" · ")}>
    <NearViewport className="cs-slot-art">{championId ? <ChampionArt id={championId} name={name ?? `Champion ${championId}`} kind="loading" /> : <span className="cs-slot-placeholder">{role ? <RoleIcon role={role} size={32} mode="desktop" /> : <DraftIcon size={28} strokeWidth={1.2} aria-hidden />}</span>}</NearViewport>
    <Tooltip label={label}><span className="cs-slot-role">{role ? <RoleIcon role={role} size={16} mode="desktop" /> : <DraftIcon size={15} strokeWidth={1.5} aria-hidden />}</span></Tooltip>
    {locked && <LockKeyhole className="cs-slot-locked" size={13} aria-label="Locked in" />}
    <span className="cs-slot-copy">{state && <span className="cs-slot-state">{state}</span>}<strong>{heading ?? (championId ? name ?? "Champion" : emptyLabel)}</strong><small>{caption ?? label}</small></span>
    {children}
  </article>;
}
