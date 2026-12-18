import type { ChampionBuild, MatchupView } from "../runes/types";
import { displayPatch } from "../patchDisplay";
import { GuideAuthorCredits, GuideTips, type GuideAbilities } from "./MatchupGuideContent";
import { itemChanges, type AuthoredGuide } from "./matchupGuide";
import { fmtCount } from "./ui/format";

/** Without an authored guide there are no tips, only the comparison line, so it renders as one compact strip row. */
export function MatchupItemization({ detail, usual, guide, abilities }: {
  detail: MatchupView | null; usual: ChampionBuild | null; guide: AuthoredGuide | null; abilities: GuideAbilities;
}) {
  const changes = usual && detail?.build && !detail.fallback ? itemChanges(usual.items.items, detail.build.items) : [];
  const summary = detail?.fallback ? "Too few games for a matchup build. Showing the general build."
    : !usual || !detail?.build ? "Build comparison is not available yet."
    : changes.length ? <ul className="mg-item-changes">{changes.map(change => <li key={change}>{change}</li>)}</ul>
    : "Same item order as Most played.";
  const source = detail?.stats && <small className="mg-item-source"><span>{fmtCount(detail.stats.games)} matchup games</span><span>Data patch {displayPatch(detail.stats.patch)}</span></small>;
  if (!guide) return <section className="mg-itemization is-compact" aria-label="Itemization">
    <h3>Itemization</h3><div className="mg-item-summary">{summary}</div>{source}
  </section>;
  return <section className="ui-card mg-itemization" aria-label="Itemization">
    <h3>Itemization</h3>
    <div className="mg-build-diff"><strong>Compared with Most played</strong>
      <div className="mg-item-summary">{summary}</div>
      {source}
    </div>
    <GuideAuthorCredits sources={guide.sources} /><GuideTips tips={guide.itemization} sources={guide.sources} abilities={abilities} />
  </section>;
}
