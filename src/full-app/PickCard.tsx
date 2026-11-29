import { useEffect } from "react";
import { AlertTriangle, Ban, Crosshair, Link2 } from "lucide-react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { fmtPct } from "../runes/types";
import { CHAMPION_NAMES } from "./compsData";
import { ComboText, warmChampionAssets } from "./ComboText";
import { comboTextChampionIds } from "./comboTextModel";
import { ChampionArt } from "./MatchupStrip";
import { NearViewport } from "./NearViewport";
import { fmtCount } from "./ui/format";
import { PokeIcon, WeaksideIcon } from "./ui/icons";
import { Tooltip } from "./ui/Tooltip";
import type { DraftBadge, DraftWarning } from "./draftPicksModel";

export type PickCardData = {
  championId: number;
  name: string;
  winPct: number;
  games: number;
  curatedReason?: string;
  shownAlly: DraftBadge[];
  shownEnemy: DraftBadge[];
  overflow: DraftBadge[];
  overflowSide: "ally" | "enemy";
  warning: DraftWarning | null;
  shortReason: string;
  ariaDescription: string;
};

type Props = {
  pick: PickCardData;
  names?: ReadonlyMap<number, string>;
  hovered: boolean;
  pending: boolean;
  locking: boolean;
  takenFrozen: boolean;
  busy: boolean;
  onSelect: (championId: number) => void;
};

function wrTone(winPct: number): string {
  if (winPct >= 54) return "is-high";
  if (winPct >= 52) return "is-good";
  if (winPct >= 50) return "is-mid";
  return "is-low";
}

function EdgeBadge({ badge, names, onClick }: { badge: DraftBadge; names: ReadonlyMap<number, string>; onClick: () => void }) {
  const glyph = badge.kind === "counter"
    ? <Crosshair size={10} strokeWidth={2.7} aria-hidden />
    : badge.kind === "deny"
      ? <Ban size={9} strokeWidth={2.7} aria-hidden />
      : badge.kind === "poke"
        ? <PokeIcon size={10} strokeWidth={2.5} />
        : badge.kind === "weakside"
          ? <WeaksideIcon size={10} strokeWidth={2.5} />
          : <Link2 size={9} strokeWidth={2.7} aria-hidden />;
  const cls = [
    "cs-badge",
    `is-${badge.team}`,
    badge.kind !== "counter" && `is-${badge.kind}`,
    !badge.locked && "is-hovering",
  ].filter(Boolean).join(" ");
  const content = badge.tooltipTokens
    ? <span className="ct-tooltip-copy"><ComboText text={badge.tooltipTokens} names={names} /></span>
    : undefined;
  return <Tooltip label={badge.tooltip} content={content}>
    <span className={cls} aria-hidden="true" onClick={onClick}>
      <ChampionIcon id={badge.targetId} mode="desktop" />
      <span className="cs-badge-glyph" aria-hidden="true">{glyph}</span>
    </span>
  </Tooltip>;
}

function OverflowBadge({ overflow, side, names, onClick }: { overflow: DraftBadge[]; side: "ally" | "enemy"; names: ReadonlyMap<number, string>; onClick: () => void }) {
  const label = overflow.map(b => b.tooltip).join("\n");
  const content = <div className="cs-badge-more-tip">{overflow.map((b, i) => (
    <div key={i}>{b.tooltipTokens ? <span className="ct-tooltip-copy"><ComboText text={b.tooltipTokens} names={names} /></span> : b.tooltip}</div>
  ))}</div>;
  return <Tooltip label={label} content={content}>
    <span className={`cs-badge-more is-${side}`} aria-hidden="true" onClick={onClick}>+{overflow.length}</span>
  </Tooltip>;
}

export function PickCard({ pick, names = CHAMPION_NAMES, hovered, pending, locking, takenFrozen, busy, onSelect }: Props) {
  const warmKey = [...new Set(
    [...pick.shownAlly, ...pick.overflow].flatMap(b => b.tooltipTokens ? comboTextChampionIds(b.tooltipTokens) : []),
  )].join(",");
  useEffect(() => {
    if (warmKey) warmChampionAssets(warmKey.split(",").map(Number));
  }, [warmKey]);

  const stats = Number.isFinite(pick.winPct) && pick.games > 0;
  const selectDisabled = busy || takenFrozen;
  const triggerSelect = () => { if (!selectDisabled) onSelect(pick.championId); };
  const cardTip = [
    stats ? `${pick.name}: ${fmtPct(pick.winPct)} over ${fmtCount(pick.games)} games` : pick.name,
    pick.curatedReason,
  ].filter(Boolean).join("\n");
  const hasAlly = pick.shownAlly.length > 0 || (pick.overflow.length > 0 && pick.overflowSide === "ally");
  const hasEnemy = pick.shownEnemy.length > 0 || (pick.overflow.length > 0 && pick.overflowSide === "enemy");
  const classes = [
    "cs-pick",
    hovered && !takenFrozen && "is-hovered",
    locking && "is-locking",
    !!pick.warning && "is-warned",
    takenFrozen && "is-taken-frozen",
  ].filter(Boolean).join(" ");

  return <article className={classes} data-champ-id={pick.championId}>
    <Tooltip label={cardTip}>
      <button
        type="button"
        className="cs-pick-select"
        aria-label={`Select ${pick.name}`}
        aria-pressed={hovered && !takenFrozen}
        aria-description={pick.ariaDescription || undefined}
        disabled={selectDisabled}
        onClick={triggerSelect}
      />
    </Tooltip>
    <NearViewport className="cs-pick-art"><ChampionArt id={pick.championId} name={pick.name} kind="loading" /></NearViewport>
    {(hasAlly || hasEnemy) && (
      <div className="cs-corners">
        {hasAlly && (
          <div className="cs-corners-side is-ally">
            {pick.shownAlly.map(badge => <EdgeBadge key={`${badge.kind}:${badge.targetId}`} badge={badge} names={names} onClick={triggerSelect} />)}
            {pick.overflow.length > 0 && pick.overflowSide === "ally" && <OverflowBadge overflow={pick.overflow} side="ally" names={names} onClick={triggerSelect} />}
          </div>
        )}
        {hasEnemy && (
          <div className="cs-corners-side is-enemy">
            {pick.shownEnemy.map(badge => <EdgeBadge key={`${badge.kind}:${badge.targetId}`} badge={badge} names={names} onClick={triggerSelect} />)}
            {pick.overflow.length > 0 && pick.overflowSide === "enemy" && <OverflowBadge overflow={pick.overflow} side="enemy" names={names} onClick={triggerSelect} />}
          </div>
        )}
      </div>
    )}
    <div className="cs-pick-copy">
      <div className="cs-pick-name-row">
        <strong>{pick.name}</strong>
        {takenFrozen
          ? <span className="cs-pick-state-inline is-taken">Taken</span>
          : pending
            ? <span className="cs-pick-state-inline">Hovering…</span>
            : hovered
              ? <span className="cs-pick-state-inline">Hovered</span>
              : null}
      </div>
      {pick.warning ? (
        <Tooltip label={pick.warning.tooltip}>
          <span className="cs-pick-warn" onClick={triggerSelect}>
            <AlertTriangle size={12} aria-hidden />
            <span>{pick.warning.label}</span>
          </span>
        </Tooltip>
      ) : pick.shortReason ? (
        <span className="cs-pick-reason">{pick.shortReason}</span>
      ) : null}
      <div className="cs-pick-stats">
        {stats ? (
          <>
            <span className={`cs-pick-wr ${wrTone(pick.winPct)}`}>{fmtPct(pick.winPct)}</span>
            <span className="cs-pick-games">{fmtCount(pick.games)} games</span>
          </>
        ) : pick.curatedReason ? (
          <span className="cs-pick-nodata">Curated blind pick</span>
        ) : null}
      </div>
    </div>
  </article>;
}
