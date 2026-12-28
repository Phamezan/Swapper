import { Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RetryImg } from "../ui/RetryImg";
import { Tooltip } from "../ui/Tooltip";
import { Art, TraitChip } from "./TftBoard";
import { DifficultyChip } from "./TftCompDetail";
import { CompChangeChip } from "./TftStripRow";
import { tierSectionId } from "./TftTierRail";
import { VersionCount } from "./TftVersionTabs";
import {
  assetName, buildItems, compCarry, planLabel, restOfBoard, styleIcon, traitRows,
  pinnedVariant, type Assets, type Comp, type CompGroup, type Fit, type ListColumns, type Tier,
} from "./model";

export type CompListRow = {
  group: CompGroup;
  tier: Tier | null;
  groupStart: boolean;
  tierLabel?: string | null;
  fit?: Fit;
  fitNote?: string;
  fitAlt?: boolean;
};

function CompListRowView({ row, assets, pinnedId, busy, onOpen, onPin }: {
  row: CompListRow; assets?: Assets; pinnedId: string | null; busy: boolean;
  onOpen: (comp: CompGroup["comp"]) => void; onPin: (id: string) => void;
}) {
  const { group, fit, fitNote = "", fitAlt = false } = row;
  const comp = group.comp;
  // Any pinned version marks the group, and its pin button unpins that version.
  const pinnedComp = pinnedVariant(group, pinnedId);
  const pinned = pinnedComp != null;
  const pinTarget = pinnedComp ?? comp;
  const carry = compCarry(comp);
  const items = carry ? buildItems(carry.items).slice(0, 3) : [];
  const rest = restOfBoard(comp, assets);
  const traits = traitRows(comp, assets).slice(0, 3);
  const planText = planLabel(comp);
  const names = (ids: string[], art?: Assets["items"]) => ids.map(id => assetName(id, art?.[id])).join(", ");
  const hasSub = Boolean(planText || group.variants.length > 1 || fit === "best");

  return <article className="tft-list-row" data-tft-group={comp.id} data-tier-start={row.groupStart || undefined}
    data-pinned={pinned || undefined} data-fit={fit}>
    <button type="button" className="tft-list-open" data-fit={fit} onClick={() => onOpen(comp)}>
      <span className="tft-list-cell tft-list-tier-cell">
        {row.tier && <span className="tft-list-tier" data-tier={row.tier}>{row.tier}</span>}
      </span>
      <span className="tft-list-cell tft-list-carry-cell">
        {carry && <span className="tft-unit tft-list-hex" data-cost={assets?.champion_costs[carry.api_name]}>
          <span className="tft-unit-frame"><Art id={carry.api_name} asset={assets?.champions[carry.api_name]} /></span>
        </span>}
      </span>
      <span className="tft-list-cell tft-list-name-cell">
        <span className="tft-list-name-row">
          <span className="tft-list-name">{comp.name}</span>
          <CompChangeChip comp={comp} />
          {row.tierLabel && <span className="tft-list-tier-label">{row.tierLabel}</span>}
        </span>
        {hasSub && <span className="tft-list-sub">
          {planText && <span className="tft-list-plan">
            <RetryImg src={styleIcon(comp)} alt="" />
            <span>{planText}</span>
          </span>}
          <VersionCount count={group.variants.length} />
          {fit === "best" && <span className="tft-list-best">Best fit</span>}
        </span>}
        {fitNote && <span className="tft-list-note">{fitAlt ? `Alt build: ${fitNote}` : fitNote}</span>}
      </span>
      <span className="tft-list-cell tft-list-items-cell">
        {items.length > 0 && <span className="sr-only">Carry items: {names(items, assets?.items)}.</span>}
        {items.map((id, index) => <Art key={`${id}-${index}`} id={id} asset={assets?.items[id]} />)}
      </span>
      <span className="tft-list-cell tft-list-rest-cell">
        {rest.length > 0 && <span className="sr-only">Board: {names(rest.map(unit => unit.api_name), assets?.champions)}.</span>}
        {rest.map((unit, index) => <span key={`${unit.api_name}-${index}`} className="tft-unit tft-list-hex tft-list-hex-sm"
          data-cost={assets?.champion_costs[unit.api_name]}>
          <span className="tft-unit-frame"><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></span>
        </span>)}
      </span>
      <span className="tft-list-cell tft-list-traits-cell">
        {traits.map(trait => <TraitChip compact focusable={false} key={trait.id} row={trait}
          asset={assets?.traits[trait.id]} assets={assets} />)}
      </span>
      <span className="tft-list-cell tft-list-diff-cell">
        <DifficultyChip difficulty={comp.difficulty} className="tft-list-diff" iconSize={14} />
      </span>
    </button>
    <Tooltip label={pinned ? "Pinned for next game" : "Show in the in-game overlay"}>
      <Button type="button" variant="ghost" className="tft-button tft-list-pin"
        aria-pressed={pinned} aria-disabled={busy}
        aria-label={`${pinned ? "Unpin" : "Pin"} ${pinTarget.name}`}
        onClick={event => { event.stopPropagation(); if (!busy) onPin(pinTarget.id); }}>
        <Pin size={16} aria-hidden />
      </Button>
    </Tooltip>
  </article>;
}

export function TftCompList({ rows, framed, columns, assetsOf, pinnedId, busy, onOpen, onPin }: {
  rows: readonly CompListRow[];
  /** Rows come grouped by tier, so each group gets its tier's border. */
  framed: boolean;
  columns: ListColumns;
  assetsOf: (comp: Comp) => Assets | undefined;
  pinnedId: string | null;
  busy: boolean;
  onOpen: (comp: CompGroup["comp"]) => void;
  onPin: (id: string) => void;
}) {
  const drawRow = (row: CompListRow) => <CompListRowView key={row.group.comp.id} row={row} assets={assetsOf(row.group.comp)}
    pinnedId={pinnedId} busy={busy} onOpen={onOpen} onPin={onPin} />;
  const starts = framed ? rows.flatMap((row, index) => row.groupStart ? [index] : []) : [];
  return <div className="tft-list" data-framed={framed || undefined}
    data-tier={columns.tier || undefined} data-items={columns.items || undefined}
    data-rest={columns.rest || undefined} data-traits={columns.traits || undefined}
    data-diff={columns.difficulty || undefined}>
    <div className="tft-list-head" aria-hidden="true">
      <span className="tft-list-h-tier" />
      <span className="tft-list-h-comp">Comp</span>
      <span className="tft-list-h-items">Carry items</span>
      <span className="tft-list-h-rest">Rest of the board</span>
      <span className="tft-list-h-traits">Traits</span>
      <span className="tft-list-h-diff">Difficulty</span>
      <span className="tft-list-h-pin" />
    </div>
    {framed ? starts.map((start, index) => <section key={rows[start].tier} className="tft-tier-frame tft-list-group" data-tier={rows[start].tier}
      id={rows[start].tier ? tierSectionId(rows[start].tier) : undefined} tabIndex={-1} aria-label={rows[start].tierLabel ?? `${rows[start].tier} tier`}>
      {rows.slice(start, starts[index + 1]).map(drawRow)}
    </section>) : rows.map(drawRow)}
  </div>;
}
