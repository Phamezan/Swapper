import { isTauri, invoke } from "@tauri-apps/api/core";
import { Pin } from "lucide-react";
import { GaugeIcon } from "@/components/icons/gauge-icon";
import { ChevronLeft, ExternalLink } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { useEffect, useState, type ReactNode } from "react";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { Art, Board, TierCrest, TraitChip } from "./TftBoard";
import {
  assetName, caption, difficultyHint, difficultyTone, SOURCE_ICONS, splashUrl, styleHint, tierGroup,
  type Asset, type Assets, type Comp, type LevelBoard, type Source, type TraitRow,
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

function PlanIcons({ comp }: { comp: Comp }) {
  const plan = styleHint(comp);
  const tone = difficultyTone(comp.difficulty);
  const hard = difficultyHint(comp.difficulty);
  const boost = /fast\s*9/i.test(comp.style ?? "") ? "9" : /fast\s*8/i.test(comp.style ?? "") ? "8" : null;
  const reroll = /reroll/i.test(comp.style ?? "");
  return <div className="tft-plan">
    {plan && <Tooltip label={plan}>
      <span className="tft-plan-icon" tabIndex={0} role="img" aria-label={plan}>
        {(boost || reroll) && <img src={boost ? "https://raw.communitydragon.org/latest/game/assets/ux/tft/shopbuttonicons/boost_default.png" : "https://raw.communitydragon.org/latest/game/assets/ux/tft/shopbuttonicons/reroll_default.png"} alt="" />}
        {boost && <b>{boost}</b>}
        {!boost && !reroll && <span>{caption(comp.style ?? "")}</span>}
      </span>
    </Tooltip>}
    {tone && hard && <Tooltip label={hard}>
      <span className={`tft-plan-icon tft-diff is-${tone}`} tabIndex={0} role="img" aria-label={hard}>
        <GaugeIcon size={18} />
      </span>
    </Tooltip>}
  </div>;
}

function NamedArt({ id, asset }: { id: string; asset?: Asset }) {
  return <span className="tft-named-art"><Art id={id} asset={asset} />{assetName(id, asset)}</span>;
}

function LevelPlans({ comp, assets }: { comp: Comp; assets?: Assets }) {
  const [boards, setBoards] = useState<LevelBoard[] | null>(null);
  const [level, setLevel] = useState(8);
  useEffect(() => {
    let live = true;
    setBoards(null);
    void invoke<LevelBoard[]>("tft_level_options", {
      id: comp.id, main: comp.main_champion, units: comp.units.map(unit => unit.api_name),
    }).then(
      rows => { if (live) { setBoards(rows); const best = [...rows].sort((a, b) => b.share - a.share)[0]; if (best) setLevel(best.level); } },
      () => { if (live) setBoards([]); },
    );
    return () => { live = false; };
  }, [comp.id, comp.main_champion, comp.units]);
  if (!boards?.length) return null;
  const shown = boards.find(board => board.level === level) ?? boards[0];
  const added = new Set(shown.added);
  return <Panel title="Level 9 and 10" source="MetaTFT" action={<div className="tft-level-switch" role="group" aria-label="Board level">
    {boards.map(board => <Button key={board.level} type="button" variant="ghost" className="tft-button tft-level"
      aria-pressed={board.level === shown.level} onClick={() => setLevel(board.level)}>
      Lvl {board.level}<small>{Math.round(board.share * 1000) / 10}%</small>
    </Button>)}
  </div>}>
    <p className="tft-level-stat"><b>{shown.avg.toFixed(2)}</b> avg placement</p>
    <div className="tft-level-units">
      {shown.units.map(id => <Tooltip key={id} label={added.has(id) ? `${assetName(id, assets?.champions[id])} added at level ${shown.level}` : assetName(id, assets?.champions[id])}>
        <span className="tft-level-unit" data-added={added.has(id) || undefined} tabIndex={0}>
          <Art id={id} asset={assets?.champions[id]} />
        </span>
      </Tooltip>)}
    </div>
  </Panel>;
}

export function TftCompDetail({ comp, assets, traits, variants, onOpen, onBack, onError, pin }: {
  comp: Comp; assets?: Assets; traits: TraitRow[]; variants: Comp[];
  onOpen: (comp: Comp) => void; onBack: () => void; onError: (message: string) => void; pin: ReactNode;
}) {
  const tier = tierGroup(comp);
  const tierText = comp.tier
    ? comp.tier.toUpperCase() === "X" ? "Situational" : `${comp.tier} tier`
    : null;
  const hasPositions = comp.units.some(unit => unit.board_index != null && unit.board_index < 28);
  const carry = comp.units.find(unit => unit.api_name === comp.main_champion) ?? comp.units[0];
  const carryName = carry ? assetName(carry.api_name, assets?.champions[carry.api_name]) : "";
  const [failedSplash, setFailedSplash] = useState<string | null>(null);
  const splash = carryName && failedSplash !== carryName ? splashUrl(carryName) : null;
  const alts = comp.alt_builds ?? [];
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
    {variants.length > 1 && <div className="tft-variants" role="group" aria-label="Board variations">
      {variants.map(variant => <Button key={variant.id} type="button" variant="ghost" className="tft-button tft-variant"
        aria-pressed={variant.id === comp.id} onClick={() => { if (variant.id !== comp.id) onOpen(variant); }}>
        <i data-tier={tierGroup(variant)}>{tierGroup(variant)}</i>{variant.name}
      </Button>)}
    </div>}
    <div className="tft-meta tft-detail-meta"><PlanIcons comp={comp} /></div>
    <div className="tft-detail-grid">
      <div className="tft-detail-column">
        <div className="tft-detail-stage">
          {splash && <img className="tft-detail-splash" src={splash} alt="" onError={() => setFailedSplash(carryName)} />}
          {hasPositions && <Board units={comp.units} assets={assets} id={`${comp.id}-echo`} echo />}
          <Panel title={hasPositions ? "Final board" : "Final roster"} source={comp.source} action={hasPositions ? <small>Front row at the top</small> : undefined}>
            <div className="tft-detail-board"><Board units={comp.units} assets={assets} id={comp.id} detail /></div>
            {traits.length > 0 && <div className="tft-traits">
              {traits.map(row => <TraitChip key={row.id} row={row} asset={assets?.traits[row.id]} />)}
            </div>}
          </Panel>
        </div>
        {comp.early_units.length > 0 && <Panel title="Early board" source={comp.source} action={<small>Stage 2</small>}>
          <div className="tft-early-units">{comp.early_units.map((unit, index) => {
            const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
            return <Tooltip key={index} label={name}>
              <span className="tft-early-unit" tabIndex={0} role="img" aria-label={name}>
                <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
              </span>
            </Tooltip>;
          })}</div>
        </Panel>}
        <LevelPlans comp={comp} assets={assets} />
        {comp.stage_tips.length > 0 && <Panel title="Stage plan" source={comp.source}>
          <dl className="tft-stage-tips">{comp.stage_tips.map(({ stage, tip }, index) => <div key={index}>
            <dt>{stage}</dt><dd>{tip}</dd>
          </div>)}</dl>
        </Panel>}
      </div>
      <div className="tft-detail-column">
        {alts.length > 0 ? <Panel title="Alt builds" source={comp.source}>
          {alts.map((unit, index) => <div className="tft-carry-row" key={index}>
            <NamedArt id={unit.api_name} asset={assets?.champions[unit.api_name]} />
            <div className="tft-carry-items">{unit.items.map((id, itemIndex) =>
              <NamedArt key={itemIndex} id={id} asset={assets?.items[id]} />)}</div>
          </div>)}
        </Panel> : comp.augments.length > 0 && <Panel title="Augments" source={comp.source}>
          <div className="tft-recommendations">{comp.augments.map(id => <NamedArt key={id} id={id} asset={assets?.augments[id]} />)}</div>
        </Panel>}
        {alts.length > 0 && comp.augments.length > 0 && <Panel title="Augments" source={comp.source}>
          <div className="tft-recommendations">{comp.augments.map(id => <NamedArt key={id} id={id} asset={assets?.augments[id]} />)}</div>
        </Panel>}
        {comp.carousel.length > 0 && <Panel title="Carousel priority" source={comp.source}>
          <div className="tft-recommendations">{comp.carousel.map((id, index) =>
            <NamedArt key={index} id={id} asset={assets?.items[id]} />)}</div>
        </Panel>}
      </div>
    </div>
  </div>;
}
