import { isTauri, invoke } from "@tauri-apps/api/core";
import { Pin } from "lucide-react";
import { ChevronLeft, ExternalLink } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { Art, Board, TierCrest, TraitChip } from "./TftBoard";
import { assetName, caption, tierGroup, type Asset, type Assets, type Comp, type Unit, type TraitRow } from "./model";

export function CompSourceLink({ comp, onError, attribution = false }: {
  comp: Comp; onError: (message: string) => void; attribution?: boolean;
}) {
  return <a className="tft-source" href={comp.source_url} target="_blank" rel="noreferrer" onClick={event => {
    event.stopPropagation();
    if (!isTauri()) return;
    event.preventDefault();
    void invoke("open_guide_source", { url: comp.source_url }).catch(() => onError("Couldn't open the source link."));
  }}>{attribution ? "From " : ""}{comp.source}<ExternalLink size={13} aria-hidden /></a>;
}

export function PinButton({ pinned, busy, onPin }: { pinned: boolean; busy: boolean; onPin: () => void }) {
  return <Tooltip label={pinned ? "Pinned for next game" : "Show in the in-game overlay"}>
    <Button type="button" className={pinned ? "fa-primary tft-button" : "fa-secondary tft-button"} aria-pressed={pinned}
      aria-disabled={busy} onClick={event => { event.stopPropagation(); if (!busy) onPin(); }}>
      <Pin size={14} aria-hidden />{pinned ? "Pinned" : "Pin"}
    </Button>
  </Tooltip>;
}

export function CompStyle({ comp }: { comp: Comp }) {
  return <>
    {comp.style && <span>{caption(comp.style)}</span>}
    {comp.difficulty && <span>{caption(comp.difficulty)}</span>}
  </>;
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="tft-panel">
    <header><h2>{title}</h2>{action}</header>
    {children}
  </section>;
}

function NamedArt({ id, asset }: { id: string; asset?: Asset }) {
  return <span className="tft-named-art"><Art id={id} asset={asset} />{assetName(id, asset)}</span>;
}

export function TftCompDetail({ comp, assets, traits, carries, onBack, onError, pin }: {
  comp: Comp; assets?: Assets; traits: TraitRow[]; carries: Unit[];
  onBack: () => void; onError: (message: string) => void; pin: ReactNode;
}) {
  const tier = tierGroup(comp);
  const tierText = comp.tier
    ? comp.tier.toUpperCase() === "X" ? "Situational" : `${comp.tier} tier`
    : null;
  const hasPositions = comp.units.some(unit => unit.board_index != null && unit.board_index < 28);
  return <div className="tft-detail" onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onBack(); }
  }}>
    <Button variant="ghost" type="button" className="tft-button tft-back" data-tft-back onClick={onBack}>
      <ChevronLeft size={14} aria-hidden />Comps
    </Button>
    <PageHeader
      leading={tierText ? <Tooltip label={tierText}>
        <span className="tft-detail-crest" data-tier={tier} tabIndex={0} role="img" aria-label={tierText}>
          <TierCrest tier={tier} />
        </span>
      </Tooltip> : undefined}
      title={comp.name}
      actions={<>
        <CompSourceLink comp={comp} onError={onError} />
        {pin}
      </>}
    />
    <div className="tft-meta tft-detail-meta">
      <CompStyle comp={comp} />
    </div>
    <div className="tft-detail-grid">
      <div className="tft-detail-column">
        <Panel title={hasPositions ? "Final board" : "Final roster"} action={hasPositions ? <small>Front row at the top</small> : undefined}>
          <div className="tft-detail-board"><Board units={comp.units} assets={assets} id={comp.id} detail /></div>
          {traits.length > 0 && <div className="tft-traits">
            {traits.map(row => <TraitChip key={row.id} row={row} asset={assets?.traits[row.id]} />)}
          </div>}
        </Panel>
        {comp.early_units.length > 0 && <Panel title="Early board" action={<small>Stage 2</small>}>
          <div className="tft-early-units">{comp.early_units.map((unit, index) => {
            const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
            return <Tooltip key={index} label={name}>
              <span className="tft-early-unit" tabIndex={0} role="img" aria-label={name}>
                <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
              </span>
            </Tooltip>;
          })}</div>
        </Panel>}
        {comp.stage_tips.length > 0 && <Panel title="Stage plan" action={<CompSourceLink comp={comp} onError={onError} attribution />}>
          <dl className="tft-stage-tips">{comp.stage_tips.map(({ stage, tip }, index) => <div key={index}>
            <dt>{stage}</dt><dd>{tip}</dd>
          </div>)}</dl>
        </Panel>}
      </div>
      <div className="tft-detail-column">
        {carries.length > 0 && <Panel title="Carries and items">
          {carries.map((unit, index) => <div className="tft-carry-row" key={index}>
            <NamedArt id={unit.api_name} asset={assets?.champions[unit.api_name]} />
            <div className="tft-carry-items">{unit.items.map((id, itemIndex) =>
              <NamedArt key={itemIndex} id={id} asset={assets?.items[id]} />)}</div>
          </div>)}
        </Panel>}
        {comp.augments.length > 0 && <Panel title="Augments">
          <div className="tft-recommendations">{comp.augments.map(id => <NamedArt key={id} id={id} asset={assets?.augments[id]} />)}</div>
        </Panel>}
        {comp.carousel.length > 0 && <Panel title="Carousel">
          <div className="tft-recommendations">{comp.carousel.map((id, index) =>
            <NamedArt key={index} id={id} asset={assets?.items[id]} />)}</div>
        </Panel>}
      </div>
    </div>
  </div>;
}
