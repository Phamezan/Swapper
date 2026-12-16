import { isTauri, invoke } from "@tauri-apps/api/core";
import { Pin } from "lucide-react";
import { GaugeIcon } from "@/components/icons/gauge-icon";
import { ChevronLeft, ExternalLink } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { useEffect, useState, type ReactNode } from "react";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { Art, Board, TierCrest, TraitChip } from "./TftBoard";
import { CardTip, cardFor } from "./TftHoverCard";
import {
  assetName, buildItems, caption, carryBuildOptions, difficultyLabel, difficultyTone, isThiefsGloves, planLabel, SOURCE_ICONS, STYLE_ICONS, styleHint, syncBeachPopInstruments, tierGroup,
  type Asset, type Assets, type Comp, type LevelPack, type Source, type TraitRow, type Unit,
} from "./model";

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

function SourceMark({ source }: { source: Source }) {
  return <Tooltip label={source}>
    <span className="tft-source-mark" tabIndex={0} role="img" aria-label={source}>
      <img src={SOURCE_ICONS[source]} alt="" draggable={false} onError={event => { event.currentTarget.hidden = true; }} />
    </span>
  </Tooltip>;
}

function Panel({ title, source, action, children }: { title: string; source?: Source; action?: ReactNode; children: ReactNode }) {
  return <section className="tft-panel">
    <header><h2>{title}</h2>{action}{source && <SourceMark source={source} />}</header>
    {children}
  </section>;
}

export function DifficultyChip({ difficulty, className = "tft-plan-chip", iconSize = 16 }: {
  difficulty: string | null; className?: string; iconSize?: number;
}) {
  const tone = difficultyTone(difficulty);
  const name = difficultyLabel(difficulty);
  if (!tone || !name) return null;
  return <span className={`${className} tft-diff is-${tone}`}>
    <GaugeIcon size={iconSize} />
    {name}
  </span>;
}

function PlanIcons({ comp, hideLevelPlan = false }: { comp: Comp; hideLevelPlan?: boolean }) {
  const rawLabel = planLabel(comp);
  const label = hideLevelPlan && rawLabel && /^(?:lvl|level)\s*\d+$/i.test(rawLabel) ? null : rawLabel;
  const hint = styleHint(comp);
  const reroll = /reroll/i.test(comp.style ?? "");
  return <div className="tft-plan">
    {label && hint && <Tooltip label={hint}>
      <span className="tft-plan-chip" tabIndex={0}>
        <img src={reroll && !/fast/i.test(comp.style ?? "") ? STYLE_ICONS.reroll : STYLE_ICONS.boost} alt="" />
        {label}
      </span>
    </Tooltip>}
    <DifficultyChip difficulty={comp.difficulty} />
  </div>;
}

function NamedArt({ id, asset }: { id: string; asset?: Asset }) {
  return <span className="tft-named-art"><Art id={id} asset={asset} />{assetName(id, asset)}</span>;
}

function CarryBuildRow({ unit, alt, assets }: { unit: Unit; alt: Unit; assets?: Assets }) {
  const [side, setSide] = useState<"main" | "alt">("main");
  const items = buildItems(side === "main" ? unit.items : alt.items);
  const playerName = assetName(unit.api_name, assets?.champions[unit.api_name]);
  const solo = items.length === 1 && isThiefsGloves(items[0]);
  return <div className="tft-carry-row tft-carry-build">
    <NamedArt id={unit.api_name} asset={assets?.champions[unit.api_name]} />
    <div className="tft-carry-build-body">
      <div className="tft-carry-seg" role="group" aria-label={`${playerName} build`}>
        <button type="button" aria-pressed={side === "main"} onClick={() => setSide("main")}>Main</button>
        <button type="button" aria-pressed={side === "alt"} onClick={() => setSide("alt")}>Alt</button>
      </div>
      {solo ? <div className="tft-solo-build">
        <Art id={items[0]} asset={assets?.items[items[0]]} />
        <b>{assetName(items[0], assets?.items[items[0]])}</b>
        <span>Fills all 3 slots</span>
      </div> : <div className="tft-carry-items">{items.map((id, itemIndex) =>
        <CardTip key={itemIndex} label={assetName(id, assets?.items[id])} card={cardFor("item", id, assets)}>
          <span tabIndex={0} role="img" aria-label={assetName(id, assets?.items[id])}><Art id={id} asset={assets?.items[id]} /></span>
        </CardTip>)}</div>}
    </div>
  </div>;
}

function LevelPlans({ comp, assets }: { comp: Comp; assets?: Assets }) {
  const [pack, setPack] = useState<LevelPack | null>(null);
  useEffect(() => {
    let live = true;
    setPack(null);
    void invoke<LevelPack>("tft_level_options", {
      id: comp.id, main: comp.main_champion, units: comp.units.map(unit => unit.api_name),
    }).then(
      next => { if (live) setPack(next?.boards ? next : { boards: [], curve: [] }); },
      () => { if (live) setPack({ boards: [], curve: [] }); },
    );
    return () => { live = false; };
  }, [comp.id, comp.main_champion, comp.units]);
  if (!pack || (!pack.boards.length && !pack.curve.length)) return null;
  const note = styleHint(comp);
  return <>
    {pack.curve.length > 0 && <Panel title="Levelling" source="MetaTFT">
      <div className="tft-curve">
        {pack.curve.map(step => <span key={step.label} data-roll={step.roll || undefined}>
          <img src={STYLE_ICONS.boost} alt="" />
          <b>{step.level}</b>
          <small>{step.roll ? `${step.label} roll` : step.label}</small>
        </span>)}
      </div>
      {note && <p className="tft-curve-note">{note}</p>}
    </Panel>}
    {pack.boards.length > 0 && <Panel title="Level 8, 9 and 10" source="MetaTFT">
      {pack.boards.map(board => {
        const added = new Set(board.added);
        return <div className="tft-level-row" key={board.level}>
          <div><b>Lvl {board.level}</b><small>{(board.share * 100).toFixed(1)}% · {board.avg.toFixed(2)}</small></div>
          <div className="tft-level-units">
            {board.units.map(id => <Tooltip key={id} label={added.has(id) ? `${assetName(id, assets?.champions[id])} added at ${board.level}` : assetName(id, assets?.champions[id])}>
              <span className="tft-level-unit" data-added={added.has(id) || undefined} tabIndex={0}>
                <Art id={id} asset={assets?.champions[id]} />
              </span>
            </Tooltip>)}
          </div>
        </div>;
      })}
    </Panel>}
  </>;
}

export function TftCompDetail({ comp, assets, traits, variants, onOpen, onBack, onError, pin, backLabel = "Comps", hideLevelPlan = false }: {
  comp: Comp; assets?: Assets; traits: TraitRow[]; variants: Comp[];
  onOpen: (comp: Comp) => void; onBack: () => void; onError: (message: string) => void; pin: ReactNode; backLabel?: string; hideLevelPlan?: boolean;
}) {
  const tier = tierGroup(comp);
  const tierText = comp.tier
    ? comp.tier.toUpperCase() === "X"
      ? comp.source === "Experimental" ? "Experimental" : "Situational"
      : `${comp.tier} tier`
    : null;
  const hasPositions = comp.units.some(unit => unit.board_index != null && unit.board_index < 28);
  const boardUnits = hasPositions ? syncBeachPopInstruments(comp.units, assets) : comp.units;
  const carryBuilds = carryBuildOptions(comp);
  const description = comp.description?.trim();
  return <div className="tft-detail" onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onBack(); }
  }}>
    <Button variant="ghost" type="button" className="tft-button tft-back" data-tft-back onClick={onBack}>
      <ChevronLeft size={14} aria-hidden />{backLabel}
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
    {variants.length > 1 && <div className="tft-variants" role="group" aria-label="Board variations">
      {variants.map(variant => {
        const letter = tierGroup(variant);
        return <Button key={variant.id} type="button" variant="ghost" className="tft-button tft-variant" data-tier={letter}
          aria-pressed={variant.id === comp.id} onClick={() => { if (variant.id !== comp.id) onOpen(variant); }}>
          <i data-tier={letter}>{letter}</i>{variant.name}
        </Button>;
      })}
    </div>}
    <div className="tft-meta tft-detail-meta"><PlanIcons comp={comp} hideLevelPlan={hideLevelPlan} /></div>
    <div className="tft-detail-grid">
      <div className="tft-detail-column">
        <section className="tft-board-open">
          <header><h2>{hasPositions ? "Final board" : "Final roster"}</h2>{hasPositions && <small>Front row at the top</small>}</header>
          <div className="tft-detail-stage">
            <div className="tft-detail-board"><Board units={boardUnits} assets={assets} id={comp.id} detail /></div>
          </div>
          {traits.length > 0 && <div className="tft-traits">
            {traits.map(row => <TraitChip key={row.id} row={row} asset={assets?.traits[row.id]} assets={assets} />)}
          </div>}
        </section>
        {description && <section className="tft-stage-plan">
          <div>
            <h3>Notes</h3><p>{description}</p>
          </div>
        </section>}
        {comp.stage_tips.length > 0 && <section className="tft-stage-plan">
          {comp.stage_tips.map(({ stage, tip }, index) => <div key={index}>
            <h3>{stage}</h3><p>{tip}</p>
          </div>)}
        </section>}
      </div>
      <div className="tft-detail-column">
        <LevelPlans comp={comp} assets={assets} />
        {comp.augments.length > 0 && <Panel title="Augments" source={comp.source}>
          <div className="tft-icon-row">{comp.augments.map(id => <CardTip key={id} label={assetName(id, assets?.augments[id])} card={cardFor("augment", id, assets)}>
            <span tabIndex={0} role="img" aria-label={assetName(id, assets?.augments[id])}><Art id={id} asset={assets?.augments[id]} /></span>
          </CardTip>)}</div>
        </Panel>}
        {comp.carousel.length > 0 && <Panel title="Carousel" source={comp.source}>
          <div className="tft-icon-row">{comp.carousel.map((id, index) => <CardTip key={index} label={assetName(id, assets?.items[id])} card={cardFor("item", id, assets)}>
            <span tabIndex={0} role="img" aria-label={assetName(id, assets?.items[id])}><Art id={id} asset={assets?.items[id]} /></span>
          </CardTip>)}</div>
        </Panel>}
        {carryBuilds.length > 0 && <Panel title="Carry builds" source={comp.source}>
          {carryBuilds.map(({ unit, alt }) => <CarryBuildRow key={unit.api_name} unit={unit} alt={alt} assets={assets} />)}
        </Panel>}
        {comp.early_units.length > 0 && <Panel title="Early board" source={comp.source}>
          <div className="tft-icon-row">{comp.early_units.map((unit, index) => {
            const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
            return <Tooltip key={index} label={name}>
              <span className="tft-early-unit" tabIndex={0} role="img" aria-label={name}>
                <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
              </span>
            </Tooltip>;
          })}</div>
        </Panel>}
      </div>
    </div>
  </div>;
}
