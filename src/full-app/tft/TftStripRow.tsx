import { ChevronRight, Pin } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { DifficultyChip } from "./TftCompDetail";
import { CompPreview } from "./TftCompPreview";
import { TftVersionTabs, VersionCount, versionTabId } from "./TftVersionTabs";
import {
  tierGroup, tierLabel,
  carries, compChangeChip, orderedVersions, planLabel, styleHint, styleIcon, traitRows,
  pinnedVariant, type Assets, type Comp, type CompGroup, type Fit,
} from "./model";

function formatPct(value: number) {
  const pct = value <= 1 ? value * 100 : value;
  return `${pct.toFixed(1)}%`;
}

function StripStats({ comp }: { comp: Comp }) {
  const hasAvg = comp.avg_place != null && Number.isFinite(comp.avg_place);
  const hasTop4 = comp.top4_rate != null && Number.isFinite(comp.top4_rate);
  const hasPick = comp.pick_rate != null && Number.isFinite(comp.pick_rate);
  if (!hasAvg && !hasTop4 && !hasPick) return null;

  const avgTone = hasAvg ? (comp.avg_place! < 4.2 ? "good" : comp.avg_place! > 4.5 ? "bad" : undefined) : undefined;
  const top4Pct = hasTop4 ? (comp.top4_rate! <= 1 ? comp.top4_rate! * 100 : comp.top4_rate!) : 0;
  const top4Tone = hasTop4 && top4Pct >= 55 ? "good" : undefined;

  return <div className="tft-strip-stats">
    {hasAvg && <div className="tft-strip-stat">
      <span>Avg place</span>
      <strong data-tone={avgTone}>{comp.avg_place!.toFixed(2)}</strong>
    </div>}
    {hasTop4 && <div className="tft-strip-stat">
      <span>Top 4</span>
      <strong data-tone={top4Tone}>{formatPct(comp.top4_rate!)}</strong>
    </div>}
    {hasPick && <div className="tft-strip-stat">
      <span>Pick rate</span>
      <strong>{comp.pick_rate!.toFixed(2)}</strong>
    </div>}
  </div>;
}

/** The row's own tier, for search results, which have no tier headings. */
export function RankedTier({ comp }: { comp: Comp }) {
  const tier = tierGroup(comp);
  return <span className="tft-ranked-tier" role="img" aria-label={tierLabel(tier, comp.source)}><TierCrest tier={tier} /></span>;
}

export function CompChangeChip({ comp }: { comp: Comp }) {
  const chip = compChangeChip(comp);
  if (!chip) return null;
  return <span className="tft-change" data-kind={chip.kind} role="img" aria-label={chip.ariaLabel}>
    {chip.kind === "new" ? "New" : <>
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={chip.kind === "up" ? "M6 10V2M2.5 5.5 6 2l3.5 3.5" : "M6 2v8M2.5 6.5 6 10l3.5-3.5"} />
      </svg>
      <span>{chip.prevTier}</span>
    </>}
  </span>;
}

export function TftStripRow({
  group, activeComp, main = group.comp, assets, pinnedId, busy, fit, fitNote, fitAlt = false,
  expanded = false, rankedTier = false, showTier = true,
  onToggle, onPickVersion, onOpen, onPin,
}: {
  group: CompGroup;
  activeComp?: Comp;
  main?: Comp;
  assets?: Assets;
  pinnedId: string | null;
  busy: boolean;
  fit?: Fit;
  fitNote?: string;
  fitAlt?: boolean;
  expanded?: boolean;
  rankedTier?: boolean;
  showTier?: boolean;
  onToggle: (group: CompGroup) => void;
  onPickVersion: (group: CompGroup, comp: Comp) => void;
  onOpen: (comp: Comp) => void;
  onPin: (id: string) => void;
}) {
  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const tabPrefix = `${baseId}-tab`;
  const bodyId = `${baseId}-body`;
  const planHintId = `${baseId}-plan-hint`;
  const comp = expanded && activeComp ? activeComp : group.comp;
  const pinTarget = expanded ? comp : pinnedVariant(group, pinnedId) ?? comp;
  const pinned = pinnedId === pinTarget.id;
  const featured = carries(comp);
  const traits = traitRows(comp, assets).slice(0, 4);
  const versions = orderedVersions(main, group.variants);
  const hasVersions = versions.length > 1;
  const planText = planLabel(comp);
  const planTip = styleHint(comp);
  const hasStats = (comp.avg_place != null && Number.isFinite(comp.avg_place))
    || (comp.top4_rate != null && Number.isFinite(comp.top4_rate))
    || (comp.pick_rate != null && Number.isFinite(comp.pick_rate));

  return <article className="tft-strip-family" data-open={expanded || undefined} data-pinned={pinned || undefined}
    data-tft-group={group.comp.id} data-fit={fit}>
    <div className="tft-strip-head" onClick={event => {
      if ((event.target as Element).closest("button, a, [tabindex], [data-tooltip], .tft-trait")) return;
      onToggle(group);
    }}>
      <button type="button" className="tft-guide-row"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        aria-describedby={planText && planTip ? planHintId : undefined}
        data-tft-row={group.comp.id}
        onClick={event => { event.stopPropagation(); onToggle(group); }}>
        <ChevronRight className="tft-strip-chev" size={16} aria-hidden />
        <span className="tft-strip-carries" aria-hidden={featured.length === 0 || undefined}>
          <CarryLayer units={featured} assets={assets} />
        </span>
        <span className="tft-strip-body">
          <span className="tft-strip-title">
            {rankedTier && <RankedTier comp={comp} />}
            <span className="tft-strip-name">{comp.name}</span>
            <CompChangeChip comp={comp} />
          </span>
          <span className="tft-strip-plan">
            {planText && (planTip
              ? <Tooltip label={planTip}>
                <span className="tft-strip-plan-text">
                  <img src={styleIcon(comp)} alt="" />
                  {planText}
                </span>
              </Tooltip>
              : <span className="tft-strip-plan-text">
                <img src={styleIcon(comp)} alt="" />
                {planText}
              </span>)}
            <DifficultyChip difficulty={comp.difficulty} className="tft-strip-tag" iconSize={13} />
            {fit === "best" && <span className="tft-strip-tag tft-best-fit">Best fit</span>}
            {fitNote && <span className="tft-strip-tag tft-fit-note">{fitNote}</span>}
            {fitAlt && <span className="tft-alt-tag">Alt</span>}
            {!expanded && <VersionCount count={versions.length} />}
          </span>
        </span>
      </button>
      {planText && planTip && <span id={planHintId} className="sr-only">{planTip}</span>}
      {(traits.length > 0 || hasStats) && <div className="tft-strip-sub">
        {traits.length > 0 && <div className="tft-strip-traits">
          {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} assets={assets} />)}
        </div>}
        <StripStats comp={comp} />
      </div>}
      <div className="tft-strip-actions">
        {expanded && <Button type="button" variant="outline" className="tft-button tft-strip-open"
          onClick={event => { event.stopPropagation(); onOpen(comp); }}>
          Open guide
        </Button>}
        <Tooltip label={pinned ? "Pinned for next game" : "Pin to overlay"}>
          <Button type="button" variant="ghost"
            className={`tft-button tft-strip-pin ${pinned ? "is-pinned" : ""}`}
            aria-pressed={pinned} aria-disabled={busy} aria-label={pinned ? "Unpin comp" : "Pin comp"}
            onClick={event => { event.stopPropagation(); if (!busy) onPin(pinTarget.id); }}>
            <Pin size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </div>

    {expanded && <div className="tft-strip-panel" id={panelId}>
      {hasVersions && <TftVersionTabs
        versions={versions}
        main={main}
        activeId={comp.id}
        assets={assets}
        showTier={showTier}
        label={`${group.comp.name} versions`}
        idPrefix={tabPrefix}
        panelId={bodyId}
        onPick={variant => onPickVersion(group, variant)}
      />}
      <div className="tft-strip-panel-body" id={bodyId}
        role={hasVersions ? "tabpanel" : undefined}
        aria-labelledby={hasVersions ? versionTabId(tabPrefix, comp.id) : undefined}>
        <CompPreview comp={comp} base={main} assets={assets} />
      </div>
    </div>}
  </article>;
}
