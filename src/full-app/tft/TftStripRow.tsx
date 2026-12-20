import { Pin } from "lucide-react";
import { useState } from "react";
import { ChevronDown, ChevronRight } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { Art, CarryLayer, TierCrest, TraitChip } from "./TftBoard";
import { DifficultyChip } from "./TftCompDetail";
import {
  tierGroup, tierLabel,
  assetName, carries, compChangeChip, planLabel, styleHint, styleIcon, traitRows, variantDiff,
  type Assets, type Comp, type CompGroup, type Fit,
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

export function VariantDiffChips({ base, variant, assets }: { base: Comp; variant: Comp; assets?: Assets }) {
  const diff = variantDiff(base, variant, assets);
  const plan = diff.styleChanged ? planLabel(variant) : null;
  if (!diff.addedUnits.length && !diff.itemChanges.length && !plan) {
    return diff.summary.length ? <span className="tft-var-note">{diff.summary.map((part, i) => <span key={i}>{part}</span>)}</span> : null;
  }
  return <span className="tft-var-diffs">
    {diff.addedUnits.slice(0, 3).map(unit => {
      const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
      return <span className="tft-var-chip" key={unit.api_name}>
        <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
        <span>+{name}</span>
      </span>;
    })}
    {diff.addedUnits.length === 0 && diff.itemChanges.slice(0, 2).map(({ unit, addedItems }) => {
      const champ = assetName(unit.api_name, assets?.champions[unit.api_name]);
      return <span className="tft-var-chip" key={unit.api_name}>
        <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
        <span>{champ}</span>
        {addedItems.slice(0, 2).map((id, idx) => <Art key={idx} id={id} asset={assets?.items[id]} />)}
      </span>;
    })}
    {plan && <span className="tft-var-tag">{plan}</span>}
  </span>;
}

function StripPlan({ comp }: { comp: Comp }) {
  const text = planLabel(comp);
  const tip = styleHint(comp);
  if (!text || !tip) return null;
  return <Tooltip label={tip}>
    <span className="tft-strip-plan-text" tabIndex={0}>
      <img src={styleIcon(comp)} alt="" />
      {text}
    </span>
  </Tooltip>;
}

export function TftStripRow({ group, assets, pinned, busy, fit, fitNote, fitAlt = false, selected = false, rankedTier = false, onSelect, onOpen, onPin }: {
  group: CompGroup;
  assets?: Assets;
  pinned: boolean;
  busy: boolean;
  fit?: Fit;
  fitNote?: string;
  fitAlt?: boolean;
  selected?: boolean;
  rankedTier?: boolean;
  onSelect: (comp: Comp) => void;
  onOpen: (comp: Comp) => void;
  onPin: (id: string) => void;
}) {
  const [variantsOpen, setVariantsOpen] = useState(false);
  const comp = group.comp;
  const featured = carries(comp);
  const traits = traitRows(comp, assets).slice(0, 4);
  const extraVariants = group.variants.filter(variant => variant.id !== comp.id);

  return <article className="tft-strip-family" data-pinned={pinned} data-selected={selected} data-open={variantsOpen || undefined}
    data-tft-group={comp.id} data-fit={fit}>
    <div className="tft-guide-row" role="option" aria-selected={selected} tabIndex={selected ? 0 : -1}
      data-tft-row={comp.id} onClick={() => onSelect(comp)} onDoubleClick={() => onOpen(comp)}>
      <div className="tft-strip-carries" aria-hidden={featured.length === 0 || undefined}>
        <CarryLayer units={featured} assets={assets} />
      </div>
      <div className="tft-strip-body">
        <div className="tft-strip-title">
          {rankedTier && <RankedTier comp={comp} />}
          <h3 className="tft-strip-name">{comp.name}</h3>
          <CompChangeChip comp={comp} />
          {extraVariants.length > 0 && <button type="button" className="tft-var-toggle"
            aria-expanded={variantsOpen}
            aria-label={variantsOpen ? "Hide variants" : `Show ${extraVariants.length} ${extraVariants.length === 1 ? "variant" : "variants"}`}
            onClick={event => { event.stopPropagation(); setVariantsOpen(open => !open); }}>
            <span>+{extraVariants.length}</span>
            <ChevronDown size={11} aria-hidden />
          </button>}
        </div>
        <div className="tft-strip-plan">
          <StripPlan comp={comp} />
          <DifficultyChip difficulty={comp.difficulty} className="tft-strip-tag" iconSize={13} />
          {fitNote && <span className="tft-strip-tag tft-fit-note">{fitNote}</span>}
          {fitAlt && <span className="tft-alt-tag">Alt</span>}
        </div>
      </div>
      {traits.length > 0 && <div className="tft-strip-traits">
        {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} assets={assets} />)}
      </div>}
      <StripStats comp={comp} />
      <div className="tft-strip-actions">
        <Tooltip label={pinned ? "Pinned for next game" : "Pin to overlay"}>
          <Button type="button" variant="ghost"
            className={`tft-button tft-strip-pin ${pinned ? "is-pinned" : ""}`}
            aria-pressed={pinned} aria-disabled={busy} aria-label={pinned ? "Unpin comp" : "Pin comp"}
            onClick={event => { event.stopPropagation(); if (!busy) onPin(comp.id); }}>
            <Pin size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </div>

    {variantsOpen && extraVariants.length > 0 && <div className="tft-strip-variants" role="group" aria-label={`${comp.name} variants`}>
      {extraVariants.map(variant => <button key={variant.id} type="button" className="tft-guide-subrow"
        onClick={() => onSelect(variant)}
        onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); onOpen(variant); }
        }}>
        <span className="tft-guide-subrow-name">{variant.name}<CompChangeChip comp={variant} /></span>
        <VariantDiffChips base={comp} variant={variant} assets={assets} />
        <ChevronRight size={13} aria-hidden />
      </button>)}
    </div>}
  </article>;
}
