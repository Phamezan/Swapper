import { MotionSlot } from "./MotionSlot";
import { useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { CheckIcon, ForwardIcon, InfoIcon, PlayIcon, ReorderIcon, SwitchIcon } from "./icons";
import { User } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { Tooltip } from "./Tooltip";
import type { Account } from "../../App";
import { BrandIcon } from "../../components/BrandIcon";
import { RankCrest } from "../../runes/RankCrest";
import type { AccountCard, Snapshot } from "../types";
import "./shell.css";

const addHint = "Sign in through Riot Client to save another account.";
const apexTiers = new Set(["MASTER", "GRANDMASTER", "CHALLENGER"]);
const title = (text: string) => text.charAt(0) + text.slice(1).toLowerCase();
const crestOf = (rank: Snapshot["rank"]) => rank ? rank.tier.toLowerCase().replace(/\s+/g, "") : null;
const rankLabel = (rank: NonNullable<Snapshot["rank"]>) => `${title(rank.tier)}${apexTiers.has(rank.tier) ? "" : ` ${rank.division}`}`;

export type PodiumIdentity = {
  name: string; tag: string | null; icon: string | null; level: number | null; region: string | null;
  rank: Snapshot["rank"]; unranked: boolean;
  hideUnranked?: boolean;
  neutralArt?: boolean;
};

/** Sidebar identity: portrait, account selector, then the game switcher and the active game's rank. */
export function Podium({ who, connected, signedIn = connected, rankSaved = true, open, crest, disabled, pending, loading, trouble, onRestart, onOpenProfile, games }: {
  who: PodiumIdentity; connected: boolean;
  /** The live client reported this account signed in; a cached rank alone is not enough. */
  signedIn?: boolean;
  /** The rank shown while signed out came from Swapper's cache rather than a fallback source. */
  rankSaved?: boolean;
  open: boolean; crest: string | null; disabled: boolean;
  /** A switch to this account is under way. */
  pending?: boolean;
  /** The first snapshot is still loading; identity and rank are not known yet. */
  loading?: boolean;
  /** League Client is running but not answering; offers a restart. */
  trouble?: boolean; onRestart?: () => void; onOpenProfile?: () => void;
  /** The game switcher; sits between the account selector and the active game's rank. */
  games?: ReactNode;
}) {
  const { rank } = who;
  const lp = rank && !apexTiers.has(rank.tier) ? Math.max(0, Math.min(100, rank.lp)) : null;
  const status = pending ? "Signing in." : signedIn ? (rank ? rankLabel(rank) : who.unranked ? "Unranked" : "Not signed in") : "Not signed in";
  const signedOutRank = !signedIn && !pending && rank ? <><span>{rankLabel(rank)}</span>{" "}<span>{rank.lp} LP{rankSaved ? " saved" : ""}</span></> : null;
  const savedRankLabel = !signedIn && !pending && rank ? `${rankLabel(rank)}, ${rank.lp} LP${rankSaved ? " saved" : ""}` : null;
  const label = `${who.name}${who.tag ? `#${who.tag}` : ""}${rank ? `, ${rankLabel(rank)}, ${rank.lp} LP` : ""}. ${loading && !rank ? "Loading rank." : signedIn ? "Signed in." : "Not signed in."}${savedRankLabel ? ` Saved rank: ${savedRankLabel}.` : ""}`;
  return <section className={`profile-podium${pending ? " is-pending" : ""}`} aria-label={label} aria-busy={pending || loading || undefined}>
    <span className="podium-hero" aria-hidden />
    <Tooltip label="Open your profile"><button type="button" className="podium-band" onClick={onOpenProfile} disabled={!onOpenProfile}>
      <span className="podium-portrait">
        {who.icon ? <img src={who.icon} alt="" /> : who.neutralArt ? <User size={40} aria-hidden /> : <BrandIcon size={40} />}
        {who.level != null && <span className="podium-level">Lv {who.level}</span>}
        <i className={`podium-dot${connected ? "" : " is-off"}`} aria-hidden />
      </span>
      <span className="podium-copy">
        <strong>{who.name}{who.tag && <span className="podium-tagpart">#{who.tag}</span>}</strong>
      </span>
    </button></Tooltip>
    {trouble && <div className="podium-status" role="status"><span>League Client isn't responding</span>
      <button type="button" disabled={disabled} onClick={onRestart}><PlayIcon size={14} aria-hidden />Restart client</button></div>}
    <Popover.Trigger asChild>
      <button type="button" className="podium-switch" disabled={disabled}>
        <SwitchIcon size={17} aria-hidden /><span>Switch account</span>
        <span className={`podium-chev${open ? " is-open" : ""}`} aria-hidden><ForwardIcon size={16} /></span>
      </button>
    </Popover.Trigger>
    {games && <div className="podium-games">{games}</div>}
    {(rank || pending || loading || !who.hideUnranked) && <span className="podium-standing">
      <span className="podium-rank">
        {rank && crest && <RankCrest tier={crest} size={36} mode="desktop" />}
        <span className="podium-rank-copy">
          {loading && !pending ? <span className="podium-rank-skeleton" aria-hidden /> : <b>{status}</b>}
          {rank && !pending && (signedIn
            ? <span className="podium-lptext"><b>{rank.lp} LP</b></span>
            : <span className="podium-lptext">{signedOutRank}</span>)}
        </span>
      </span>
      {lp != null && <span className="podium-lp" role="img" aria-label={`${rank!.lp} of 100 LP to the next division`}><i style={{ width: `${lp}%` }} /></span>}
    </span>}
  </section>;
}

/** Account rows keep identity and rank together; Popover owns placement and dismissal. */
export function AccountPicker({ accounts, activeId, activeRank, cards, disabled, closed, openLabel = "Launch League", onSwitch, onRestart, onReorder }: {
  accounts: Account[]; activeId: string | null; cards: Record<string, AccountCard>; disabled: boolean; closed?: boolean;
  /** What the current account's action says when the client is closed, e.g. "Launch VALORANT". */
  openLabel?: string;
  activeRank: Snapshot["rank"]; onSwitch: (id: string) => void; onRestart: () => void; onReorder: () => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = accounts.filter(account => !needle || [account.name, account.nickname, account.riotId].some(value => value?.toLowerCase().includes(needle)));
  return <Popover.Portal><Popover.Content className="account-picker ui-popover" aria-label="Switch account" side="bottom" align="start" sideOffset={8} collisionPadding={12}
    // Focus the filter or the sheet itself, not the restart icon, so its tooltip doesn't pop on every open.
    onOpenAutoFocus={event => { event.preventDefault(); const sheet = event.target as HTMLElement; (sheet.querySelector<HTMLElement>(".picker-search input") ?? sheet).focus(); }}>
    {accounts.length > 5 && <SearchField size="sm" wrapperClassName="picker-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter accounts" aria-label="Filter accounts" onClear={() => setQuery("")} clearOnEscape />}
    <div className="picker-list">
      {shown.map(account => {
          const isCurrent = account.id === activeId;
          const rank = (isCurrent ? activeRank : null) ?? cards[account.id]?.rank ?? null;
          const slug = crestOf(rank);
          const [gameName, tag] = account.riotId?.split("#") ?? [];
          const name = account.nickname || gameName || account.name;
          const region = account.region ?? account.platform;
          const action = closed ? openLabel : "Restart client";
          // The current account's row also holds its client action.
          return <div key={account.id} className={isCurrent ? "picker-current" : "picker-other"}><button type="button" className={`picker-row${isCurrent ? " is-current" : ""}`} disabled={disabled || isCurrent} onClick={() => onSwitch(account.id)}>
            <span className="picker-avatar">
              {account.iconDataUrl ? <img src={account.iconDataUrl} alt="" loading="lazy" /> : <span className="picker-initial">{name[0]?.toUpperCase()}</span>}
              {isCurrent && <span className="picker-check" aria-label="Current account"><CheckIcon size={12} /></span>}
            </span>
            <span className="picker-copy"><b>{name}</b>
              {(tag || region) && <span className="picker-meta">{tag && <span>#{tag}</span>}{tag && region ? " " : null}{region && <span>{region}</span>}</span>}
            </span>
            <span className="picker-tier">{slug && <RankCrest tier={slug} size={24} mode="desktop" />}<span>{rank ? rankLabel(rank) : "Unranked"}</span></span>
            {!isCurrent && <span className="picker-go" aria-hidden><SwitchIcon size={16} /></span>}
          </button>
          {isCurrent && <Tooltip label={action}><button type="button" className="picker-restart" disabled={disabled} onClick={onRestart}>
            <PlayIcon size={16} aria-hidden /><span className="sr-only">{action}</span></button></Tooltip>}</div>;
      })}
      {!shown.length && <p className="picker-empty">{accounts.length ? "No matches." : "No saved accounts yet."}</p>}
    </div>
    <div className="picker-foot">
      <button type="button" disabled={disabled || accounts.length < 2} onClick={onReorder}><ReorderIcon size={18} aria-hidden />Reorder</button>
      <Tooltip label={addHint}><button type="button" className="picker-info" aria-label={addHint}><InfoIcon size={17} aria-hidden /></button></Tooltip>
    </div>
  </Popover.Content></Popover.Portal>;
}

/** Dims the page while a switch runs. The switch flow reports no stages, so the bar is an honest indeterminate one. */
export function SwitchOverlay({ account, name, restart, artwork }: { artwork?: ReactNode; account: Account | undefined; name: string; restart?: boolean }) {
  return <div className="switch-overlay" role="status" aria-live="polite">
    <div className="switching-card ui-card is-raised">
      {artwork != null && <MotionSlot>{artwork}</MotionSlot>}
      <div className="who">
        {account?.iconDataUrl ? <img src={account.iconDataUrl} alt="" /> : <span className="picker-initial">{name[0]?.toUpperCase()}</span>}
        <div><h2>{restart ? "Restarting client" : `Switching to ${name}`}</h2><p>{restart ? `Signing ${name} back in through Riot Client.` : "Signing in through Riot Client."}</p></div>
      </div>
      <div className="switch-bar" aria-hidden><i /></div>
    </div>
  </div>;
}
