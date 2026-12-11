import { Pin } from "lucide-react";
import { useState } from "react";
import { GaugeIcon } from "@/components/icons/gauge-icon";
import { ChevronDown, ChevronRight } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { Art, TraitChip } from "./TftBoard";
import {
  assetName, carries, difficultyHint, difficultyLabel, difficultyTone, orderedBoardUnits, planLabel, STYLE_ICONS, styleHint, tierGroup, traitRows, variantDiff,
  type Assets, type Comp, type CompGroup, type Unit,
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

function StripUnit({ unit, assets, carryRole }: { unit: Unit; assets?: Assets; carryRole?: "main" | "sub" }) {
  const champ = assets?.champions[unit.api_name];
  const name = assetName(unit.api_name, champ);
  const cost = assets?.champion_costs[unit.api_name];
  const items = unit.items.slice(0, 3);
  const stars = unit.stars != null && unit.stars > 2 ? Math.min(unit.stars, 4) : 0;
  const label = [
    name,
    carryRole === "main" ? "Main carry" : carryRole === "sub" ? "Carry" : null,
    stars ? `${stars} stars` : null,
    ...items.map(id => assetName(id, assets?.items[id])),
  ].filter(Boolean).join(" · ");

  return <div className="tft-strip-unit" data-cost={cost} data-carry={carryRole}>
    <Tooltip label={label}>
      <div className="tft-strip-portrait" tabIndex={0} aria-label={label}>
        {stars > 0 && <span className="tft-strip-stars" aria-hidden>
          {Array.from({ length: stars }, (_, idx) => <i key={idx} />)}
        </span>}
        {carryRole === "main" && <span className="tft-carry-badge" aria-hidden>
          <svg viewBox="0 0 12 12" width="10" height="10"><path d="M6 1l1.5 3.2L11 4.7 8.4 7.1l.7 3.4L6 8.8l-3.1 1.7.7-3.4L1 4.7l3.5-.5z" fill="currentColor" /></svg>
        </span>}
        <span className="tft-strip-frame">
          <Art id={unit.api_name} asset={champ} />
        </span>
        {items.length > 0 && <span className="tft-strip-items">
          {items.map((id, idx) => <Art key={idx} id={id} asset={assets?.items[id]} />)}
        </span>}
      </div>
    </Tooltip>
    <span className="tft-strip-unit-name">{name}</span>
  </div>;
}

export function VariantDiffChips({ base, variant, assets }: { base: Comp; variant: Comp; assets?: Assets }) {
  const diff = variantDiff(base, variant, assets);
  const plan = diff.styleChanged ? planLabel(variant) : null;
  if (!diff.addedUnits.length && !diff.itemChanges.length && !plan) {
    return diff.summary ? <span className="tft-var-note">{diff.summary}</span> : null;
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

export function TftStripRow({ group, assets, pinned, busy, onOpen, onPin }: {
  group: CompGroup;
  assets?: Assets;
  pinned: boolean;
  busy: boolean;
  onOpen: (comp: Comp) => void;
  onPin: (id: string) => void;
}) {
  const [variantsOpen, setVariantsOpen] = useState(false);
  const comp = group.comp;
  const tier = tierGroup(comp);
  const traits = traitRows(comp, assets);
  const units = orderedBoardUnits(comp, assets);
  const carryIds = new Set(carries(comp).map(unit => unit.api_name));
  const styleText = planLabel(comp);
  const styleTip = styleHint(comp);
  const diffTone = difficultyTone(comp.difficulty);
  const diffText = difficultyLabel(comp.difficulty);
  const diffTip = difficultyHint(comp.difficulty);
  const reroll = /reroll/i.test(comp.style ?? "") && !/fast/i.test(comp.style ?? "");
  const extraVariants = group.variants.filter(variant => variant.id !== comp.id);

  return <article className="tft-strip-family" data-tier={tier} data-pinned={pinned} data-open={variantsOpen || undefined}>
    <div className="tft-strip-row" onClick={() => onOpen(comp)}>
      <div className="tft-strip-id">
        <span className="tft-strip-tier" data-tier={tier} aria-label={tier === "X" ? "Situational" : `${tier} tier`}>{tier}</span>
        <div className="tft-strip-head">
          <h3>
            <Button variant="ghost" type="button" className="tft-button tft-strip-name" onClick={event => {
              event.stopPropagation();
              onOpen(comp);
            }}>{comp.name}</Button>
          </h3>
          <div className="tft-strip-tags">
            {styleText && styleTip && <Tooltip label={styleTip}>
              <span className="tft-strip-tag" tabIndex={0}>
                <img src={reroll ? STYLE_ICONS.reroll : STYLE_ICONS.boost} alt="" />
                {styleText}
              </span>
            </Tooltip>}
            {diffTone && diffText && diffTip && <Tooltip label={diffTip}>
              <span className={`tft-strip-tag tft-diff is-${diffTone}`} tabIndex={0}>
                <GaugeIcon size={13} />
                {diffText}
              </span>
            </Tooltip>}
            {extraVariants.length > 0 && <button type="button" className="tft-var-toggle"
              aria-expanded={variantsOpen}
              onClick={event => { event.stopPropagation(); setVariantsOpen(open => !open); }}>
              <span>+{extraVariants.length} {extraVariants.length === 1 ? "variant" : "variants"}</span>
              <ChevronDown size={13} aria-hidden />
            </button>}
          </div>
        </div>
      </div>

      <div className="tft-strip-board">
        {traits.length > 0 && <div className="tft-strip-traits">
          {traits.map(row => <TraitChip compact key={row.id} row={row} asset={assets?.traits[row.id]} />)}
        </div>}
        <div className="tft-strip-units">
          {units.map((unit, idx) => {
            const role = unit.api_name === comp.main_champion ? "main"
              : carryIds.has(unit.api_name) ? "sub" : undefined;
            return <StripUnit key={`${unit.api_name}-${idx}`} unit={unit} assets={assets} carryRole={role} />;
          })}
        </div>
      </div>

      <div className="tft-strip-right">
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
          <span className="tft-strip-chevron" aria-hidden><ChevronRight size={16} /></span>
        </div>
      </div>
    </div>

    {variantsOpen && extraVariants.length > 0 && <div className="tft-strip-variants" role="group" aria-label={`${comp.name} variants`}>
      {extraVariants.map(variant => {
        const vTier = tierGroup(variant);
        const vPlan = planLabel(variant);
        return <button key={variant.id} type="button" className="tft-strip-subrow" data-tier={vTier}
          onClick={() => onOpen(variant)}>
          <span className="tft-strip-subtier" data-tier={vTier}>{vTier}</span>
          <span className="tft-strip-subname">{variant.name}</span>
          {vPlan && vPlan === styleText && <span className="tft-var-tag">{vPlan}</span>}
          <VariantDiffChips base={comp} variant={variant} assets={assets} />
          <span className="tft-strip-subright">
            <StripStats comp={variant} />
            <ChevronRight size={14} aria-hidden />
          </span>
        </button>;
      })}
    </div>}
  </article>;
}
