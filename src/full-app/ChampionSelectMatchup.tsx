import type { CSSProperties, SyntheticEvent } from "react";
import type { ChampionOption } from "../runes/types";
import type { RunesPanelProps } from "../runes/RunesPanelProps";
import { MatchupGuideSummary } from "./MatchupGuideSummary";
import { useMatchupGuide } from "./useMatchupGuide";
import { useChampionArt } from "./art";
import { GuideAuthorCredits } from "./MatchupGuideContent";
import { Tooltip } from "./ui/Tooltip";

function keepGuideInView(event: SyntheticEvent<HTMLDetailsElement>) {
  const details = event.currentTarget;
  if (!details.open) return;
  const reveal = () => {
    const summary = details.querySelector<HTMLElement>(":scope > summary");
    if (!summary) return;
    summary.scrollIntoView?.({ block: "nearest" });
    const active = details.ownerDocument?.activeElement;
    if (active && details.contains(active)) summary.focus({ preventScroll: true });
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(reveal);
  else reveal();
}

export function ChampionSelectMatchup({ champion, enemyId, enemyName, lane, onOpenMatchupGuide }: {
  champion: ChampionOption; enemyId: number; enemyName: string; lane: string;
  onOpenMatchupGuide?: RunesPanelProps["onOpenMatchupGuide"];
}) {
  const { guide, record, abilities } = useMatchupGuide(champion.id, enemyId, lane);
  // Optional call: the hoisted render test stubs this module.
  const splash = useChampionArt?.(champion.id, "splash") ?? null;
  const hasRecord = record && record.wins + record.losses > 0;
  if (!guide && !hasRecord) return null;
  const recordLine = hasRecord && <span className="cs-guide-record" aria-label="Your matchup record">
    <small>Your record</small><strong><span className="w">{record.wins}W</span> – <span className="l">{record.losses}L</span></strong>
  </span>;
  if (!guide) return <div className="cs-guide-record-only">{recordLine}</div>;
  const general = guide.enemy === undefined;
  return <details className="cs-matchup-guide" onToggle={keepGuideInView} style={splash ? { "--guide-art": `url("${splash}")` } as CSSProperties : undefined}>
    <summary>
      <span className="cs-guide-main">
        <span className="cs-guide-heading">{general
          ? <>General {champion.name} guide<span className="cs-guide-sub"> · no {enemyName} matchup guide yet</span></>
          : <>Matchup guide <span className="cs-guide-difficulty">{guide.difficulty}</span></>}</span>
        {!general && <Tooltip label={guide.favoredWhen}><span className="cs-guide-outlook">{guide.favoredWhen}</span></Tooltip>}
      </span>
      {recordLine}
      <span className="cs-guide-chevron" aria-hidden="true">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </span>
    </summary>
    <div className="cs-guide-body">
      <div className="cs-guide-reading"><MatchupGuideSummary guide={guide} abilities={abilities} showAuthors={false} /></div>
      <div className="cs-guide-credits">
        <GuideAuthorCredits sources={guide.sources} />
        <div className="cs-guide-footer"><button type="button" disabled={!onOpenMatchupGuide}
          onClick={() => onOpenMatchupGuide?.(champion, enemyId, lane)}>Open full guide<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button></div>
      </div>
    </div>
  </details>;
}