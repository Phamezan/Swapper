import { isTauri, invoke } from "@tauri-apps/api/core";
import { Pin } from "lucide-react";
import { GaugeIcon } from "@/components/icons/gauge-icon";
import { ChevronLeft, ExternalLink } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { useEffect, useId, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useRetryableSource, useRetry } from "../../lib/retryReact";
import { PageHeader } from "../ui/PageHeader";
import { Tooltip } from "../ui/Tooltip";
import { Art, Board, TierCrest, TraitChip } from "./TftBoard";
import { CardTip, cardFor } from "./TftHoverCard";
import {
  AUGMENT_RATING_SOURCES, groupCompAugments, topCompAugments, totalCompAugments,
  type AugmentRatingSource, type CompAugment, type CompAugmentGroup,
} from "./compAugments";
import { useAugmentRatings } from "./useAugmentRatings";
import {
  bambooColumns, bambooRows, bambooTipSubject, championColumns, hasBambooData, matchingBambooTips, type BambooColumn,
} from "./bambooModel";
import { loadBambooGuide } from "./tftGuideData";
import {
  assetName, buildItems, caption, carryBuildOptions, difficultyLabel, difficultyTone, isThiefsGloves, planLabel, SOURCE_ICONS, STYLE_ICONS, styleHint, styleIcon, syncBeachPopInstruments, tierGroup, tierLabel, unitAltBuild,
  type Asset, type Assets, type BambooChampionItems, type BambooTip, type Comp, type LevelPack, type Source, type TraitRow, type Unit,
} from "./model";
import "./tft-bamboo.css";

export function CompSourceLink({ comp, onError, attribution = false }: {
  comp: Comp; onError: (message: string) => void; attribution?: boolean;
}) {
  if (!comp.source_url) return null; // scouted boards without a link to open
  return <a className="tft-source" href={comp.source_url} target="_blank" rel="noreferrer" onClick={event => {
    event.stopPropagation();
    if (!isTauri()) return;
    event.preventDefault();
    void invoke("open_guide_source", { url: comp.source_url }).catch(() => onError("Couldn't open the source link."));
  }}>{attribution ? "From " : ""}{comp.source}<ExternalLink size={13} aria-hidden /></a>;
}

const BAMBOO_URL = "https://bambootft.com/";

export function BambooCredit({ onError, className, compact = false, onAttempt }: {
  onError: (message: string) => void; className?: string; compact?: boolean; onAttempt?: () => void;
}) {
  const avatar = useRetryableSource([SOURCE_ICONS.Bamboo]);
  const link = <a className={className ? `tft-source tft-bamboo-credit ${className}` : "tft-source tft-bamboo-credit"}
    href={BAMBOO_URL} target="_blank" rel="noreferrer" aria-label="Bamboo by @ImpetuousPanda" onClick={event => {
      onAttempt?.();
      event.stopPropagation();
      if (!isTauri()) return;
      event.preventDefault();
      void invoke("open_guide_source", { url: BAMBOO_URL }).catch(() => onError("Couldn't open the source link."));
    }}>
    {avatar.src && <img key={avatar.key} className="tft-bamboo-avatar" src={avatar.src} alt="" draggable={false} onError={avatar.onError} onLoad={avatar.onLoad} />}
    <span>Bamboo</span>
    {!compact && <span className="tft-bamboo-author">@ImpetuousPanda</span>}
    <ExternalLink size={13} aria-hidden />
  </a>;
  return compact ? <Tooltip label="Bamboo by @ImpetuousPanda">{link}</Tooltip> : link;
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
  const icon = useRetryableSource([SOURCE_ICONS[source]]);
  return <Tooltip label={source}>
    <span className="tft-source-mark" tabIndex={0} role="img" aria-label={source}>
      {icon.src && <img key={icon.key} src={icon.src} alt="" draggable={false} onError={icon.onError} onLoad={icon.onLoad} />}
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
  const icon = useRetryableSource([styleIcon(comp)]);
  return <div className="tft-plan">
    {label && hint && <Tooltip label={hint}>
      <span className="tft-plan-chip" tabIndex={0}>
        {icon.src && <img key={icon.key} src={icon.src} alt="" onError={icon.onError} onLoad={icon.onLoad} />}
        {label}
      </span>
    </Tooltip>}
    <DifficultyChip difficulty={comp.difficulty} />
  </div>;
}

function NamedArt({ id, asset }: { id: string; asset?: Asset }) {
  return <span className="tft-named-art"><Art id={id} asset={asset} />{assetName(id, asset)}</span>;
}

function CarryBuildItems({ items, assets }: { items: string[]; assets?: Assets }) {
  if (items.length === 1 && isThiefsGloves(items[0])) {
    const id = items[0];
    return <div className="tft-solo-build">
      <Art id={id} asset={assets?.items[id]} />
      <b>{assetName(id, assets?.items[id])}</b>
      <span>Fills all 3 slots</span>
    </div>;
  }
  return <div className="tft-carry-items">{items.map((id, itemIndex) =>
    <CardTip key={itemIndex} label={assetName(id, assets?.items[id])} card={cardFor("item", id, assets)}>
      <span tabIndex={0} role="img" aria-label={assetName(id, assets?.items[id])}><Art id={id} asset={assets?.items[id]} /></span>
    </CardTip>)}</div>;
}

function CarryBuildRow({ unit, alt, assets }: { unit: Unit; alt?: Unit; assets?: Assets }) {
  const playerName = assetName(unit.api_name, assets?.champions[unit.api_name]);
  const mainItems = buildItems(unit.items);
  const altItems = alt ? buildItems(alt.items) : [];
  return <div className="tft-carry-row tft-carry-build">
    <NamedArt id={unit.api_name} asset={assets?.champions[unit.api_name]} />
    <div className="tft-carry-build-body">
      <div className="tft-carry-builds">
        <div className="tft-carry-build-group" role="group" aria-label={`${playerName} main build`}>
          <small>Main</small>
          <CarryBuildItems items={mainItems} assets={assets} />
        </div>
        {altItems.length > 0 && <div className="tft-carry-build-group" role="group" aria-label={`${playerName} alt build`}>
          <small>Alt</small>
          <CarryBuildItems items={altItems} assets={assets} />
        </div>}
      </div>
    </div>
  </div>;
}

function LevelPlans({ comp, assets }: { comp: Comp; assets?: Assets }) {
  const [pack, setPack] = useState<LevelPack | null>(null);
  const boost = useRetryableSource([STYLE_ICONS.boost]);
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
          {boost.src && <img key={boost.key} src={boost.src} alt="" onError={boost.onError} onLoad={boost.onLoad} />}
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

function AugmentSourceSwitch({ value, onChange }: { value: AugmentRatingSource; onChange: (value: AugmentRatingSource) => void }) {
  return <div className="tft-well tft-aug-source-switch" role="group" aria-label="Augment tier source">
    {AUGMENT_RATING_SOURCES.map(source => <Tooltip key={source} label={`Tier letters from ${source}`}>
      <button type="button" className="tft-glyph" aria-pressed={value === source} onClick={() => onChange(source)}>{source}</button>
    </Tooltip>)}
  </div>;
}

function AugmentSource({ value, onChange }: { value: AugmentRatingSource; onChange: (value: AugmentRatingSource) => void }) {
  return <div className="tft-aug-source"><span>Tiers from</span><AugmentSourceSwitch value={value} onChange={onChange} /></div>;
}

function AugmentLetter({ tier }: { tier: string | null }) {
  return <b className={tier ? "tft-aug-letter" : "tft-aug-letter is-unrated"} data-tier={tier ?? undefined} aria-hidden="true">{tier ?? "–"}</b>;
}

function AugmentLine({ item, assets }: { item: CompAugment; assets?: Assets }) {
  return <CardTip label={item.name} card={cardFor("augment", item.id, assets)}>
    <span className="tft-aug-row" tabIndex={0}>
      <AugmentLetter tier={item.tier} />
      <Art id={item.id} asset={assets?.augments[item.id]} />
      <span>{item.name}</span>
    </span>
  </CardTip>;
}

function AugmentPanel({ groups, assets, source, onSource, total, onSeeAll }: {
  groups: CompAugmentGroup[]; assets?: Assets; source: AugmentRatingSource;
  onSource: (source: AugmentRatingSource) => void; total: number; onSeeAll: () => void;
}) {
  return <section className="tft-panel tft-aug-panel">
    <header>
      <h2>Augments</h2>
      <small>{total} in this guide</small>
      <AugmentSource value={source} onChange={onSource} />
    </header>
    {topCompAugments(groups).map(group => <div className="tft-aug-shelf" key={group.rarity}>
      <div className="tft-aug-rarity"><i className="tft-aug-rarity-mark" data-rarity={group.rarity} aria-hidden="true" />{group.rarity}</div>
      <div className="tft-aug-grid">{group.items.map(item => <AugmentLine key={item.id} item={item} assets={assets} />)}</div>
    </div>)}
    <div className="tft-aug-foot"><button type="button" className="tft-aug-all" onClick={onSeeAll}>See all {total}</button></div>
  </section>;
}

function AugmentFullRow({ item, assets }: { item: CompAugment; assets?: Assets }) {
  return <CardTip label={item.name} card={cardFor("augment", item.id, assets)}>
    <span className="tft-aug-full-row" tabIndex={0}>
      <AugmentLetter tier={item.tier} />
      <Art id={item.id} asset={assets?.augments[item.id]} />
      <span className="tft-aug-full-copy"><strong>{item.name}</strong>{item.description && <em>{item.description}</em>}</span>
    </span>
  </CardTip>;
}

function bambooPicks(comp: Comp) {
  const groups = [
    { label: "Artifacts", prefix: "artifact", items: [] as string[] },
    { label: "Radiant", prefix: "radiant", items: [] as string[] },
    { label: "Emblems", prefix: "emblem", items: [] as string[] },
    { label: "Items", prefix: "item", items: [] as string[] },
  ];
  for (const item of comp.special_items ?? []) {
    const kind = item.kind.trim().toLowerCase();
    const group = groups.find(row => kind.startsWith(row.prefix));
    if (group && !group.items.includes(item.api_name)) group.items.push(item.api_name);
  }
  return groups.filter(group => group.items.length > 0);
}

export function formatTipDate(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(time);
}

function BambooItemIcon({ id, assets, size }: { id: string; assets?: Assets; size: "best" | "alt" | "pick" }) {
  const name = assetName(id, assets?.items[id]);
  return <CardTip label={name} card={cardFor("item", id, assets)}>
    <span className={`tft-bamboo-item tft-bamboo-item-${size}`} tabIndex={0} role="img" aria-label={name}>
      <Art id={id} asset={assets?.items[id]} />
    </span>
  </CardTip>;
}

function BambooItemIcons({ items, assets, size }: { items: string[]; assets?: Assets; size: "best" | "alt" | "pick" }) {
  if (!items.length) return <span className="tft-bamboo-none" aria-hidden>–</span>;
  return <div className="tft-bamboo-items">
    {items.map((id, index) => <BambooItemIcon key={`${id}-${index}`} id={id} assets={assets} size={size} />)}
  </div>;
}

function BambooCarryHeader({ column, assets }: { column: BambooColumn; assets?: Assets }) {
  const name = assetName(column.apiName, assets?.champions[column.apiName]);
  return <div className="tft-bamboo-carry">
    <CardTip label={name} card={cardFor("unit", column.apiName, assets)}>
      <span className="tft-bamboo-portrait" tabIndex={0} role="img" aria-label={name}>
        <Art id={column.apiName} asset={assets?.champions[column.apiName]} />
      </span>
    </CardTip>
    <div>
      <h3>{name}</h3>
      <small>{column.role}</small>
    </div>
  </div>;
}

export function BambooTipRow({ tip, assets, textFallback = false, credit }: {
  tip: BambooTip; assets?: Assets; textFallback?: boolean; credit?: ReactNode;
}) {
  const subject = bambooTipSubject(tip, assets);
  const hasArt = Boolean(subject?.asset?.icon_url);
  const showArt = Boolean(subject) && (!textFallback || hasArt);
  return <article className="tft-bamboo-tip">
    {subject && showArt && <CardTip label={subject.name} card={cardFor(subject.kind, subject.id, assets)}>
      <span className="tft-bamboo-tip-art" tabIndex={0} role="img" aria-label={subject.name}>
        <Art id={subject.id} asset={subject.asset} />
      </span>
    </CardTip>}
    <div className="tft-bamboo-tip-body">
      <header>
        {subject && <b>{subject.name}</b>}
        <small>{tip.category}</small>
        <time dateTime={tip.date}>{formatTipDate(tip.date)}</time>
      </header>
      <p>{tip.text}</p>
      {credit && <footer className="tft-bamboo-tip-credit">{credit}</footer>}
    </div>
  </article>;
}

function BambooItemsPanel({ comp, assets, columns, tips, tipsStatus, onError }: {
  comp: Comp; assets?: Assets; columns: BambooColumn[]; tips: BambooTip[];
  tipsStatus: "loading" | "ready" | "error"; onError: (message: string) => void;
}) {
  const own = comp.source === "Bamboo";
  const rows = bambooRows(columns);
  const picks = own ? bambooPicks(comp) : [];
  const visibleTips = matchingBambooTips(tips, comp, columns);
  const showVault = own || visibleTips.length > 0;
  return <div className="tft-bamboo-tab">
    {columns.length > 0 && rows.length > 0 && <section className="tft-bamboo-section">
      <header className="tft-bamboo-head">
        <h2>Item builds</h2>
        {own
          ? <small>Hover or focus an item for its name</small>
          : <div className="tft-bamboo-attribution">
            <small>Bamboo's picks for each champion</small>
            <BambooCredit onError={onError} />
          </div>}
      </header>
      <div className="tft-bamboo-box">
        <table className="tft-bamboo-table" aria-label="Item builds">
          <thead>
            <tr>
              <th scope="col">Champion</th>
              {columns.map(column => <th scope="col" key={column.key}>
                <BambooCarryHeader column={column} assets={assets} />
              </th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {columns.map((column, index) => <td key={column.key}>
                <BambooItemIcons items={row.cells[index]} assets={assets} size={row.key === "best" ? "best" : "alt"} />
              </td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
    </section>}
    {picks.length > 0 && <section className="tft-bamboo-section">
      <header className="tft-bamboo-head"><h2>Comp picks</h2></header>
      <div className="tft-bamboo-box tft-bamboo-picks">
        {picks.map(group => <div className="tft-bamboo-pick-group" key={group.label}>
          <small>{group.label}</small>
          <BambooItemIcons items={group.items} assets={assets} size="pick" />
        </div>)}
      </div>
    </section>}
    {showVault && <section className="tft-bamboo-section">
      <header className="tft-bamboo-head tft-bamboo-vault-head">
        <h2>Tech Vault</h2>
        <BambooCredit onError={onError} />
      </header>
      {own && tipsStatus === "error"
        ? <p className="tft-bamboo-error" role="alert">Couldn't load Tech Vault tips.</p>
        : own && tipsStatus === "loading"
          ? <p className="tft-bamboo-empty">Loading Tech Vault tips…</p>
          : visibleTips.length > 0
            ? <div className="tft-bamboo-box tft-bamboo-tips">
              {visibleTips.map((tip, index) => <BambooTipRow key={`${tip.subject}-${tip.date}-${index}`} tip={tip} assets={assets} />)}
            </div>
            : <p className="tft-bamboo-empty">No Tech Vault tips mention this comp yet.</p>}
    </section>}
  </div>;
}

function AugmentColumns({ groups, assets }: { groups: CompAugmentGroup[]; assets?: Assets }) {
  return <div className="tft-aug-columns">
    {groups.map(group => <section className="tft-aug-column" key={group.rarity} aria-label={`${group.rarity} augments`}>
      <header><i className="tft-aug-rarity-mark" data-rarity={group.rarity} aria-hidden="true" /><h2>{group.rarity}</h2><small>{group.items.length}</small></header>
      <div className="tft-aug-full-list">{group.items.map(item => <AugmentFullRow key={item.id} item={item} assets={assets} />)}</div>
    </section>)}
  </div>;
}

const NO_BAMBOO_TIPS: BambooTip[] = [];
const NO_CHAMPION_ITEMS: Record<string, BambooChampionItems> = {};

type BambooState = {
  compId: string | null;
  status: "loading" | "ready" | "error";
  tips: BambooTip[];
  championItems: Record<string, BambooChampionItems>;
};

export function TftCompDetail({ comp, assets, traits, variants, onOpen, onBack, onError, pin, backLabel = "Comps", hideLevelPlan = false }: {
  comp: Comp; assets?: Assets; traits: TraitRow[]; variants: Comp[];
  onOpen: (comp: Comp) => void; onBack: () => void; onError: (message: string) => void; pin: ReactNode; backLabel?: string; hideLevelPlan?: boolean;
}) {
  const tier = tierGroup(comp);
  const tierText = comp.tier ? tierLabel(tier, comp.source) : null;
  const hasPositions = comp.units.some(unit => unit.board_index != null && unit.board_index < 28);
  const boardUnits = hasPositions ? syncBeachPopInstruments(comp.units, assets) : comp.units;
  const carryBuilds = carryBuildOptions(comp);
  const description = comp.description?.trim();
  const [tab, setTab] = useState<"plan" | "augments" | "items">("plan");
  const [augmentSource, setAugmentSource] = useState<AugmentRatingSource>("TFTAcademy");
  const [bambooState, setBambooState] = useState<BambooState>({ compId: null, status: "loading", tips: [], championItems: {} });
  const ratings = useAugmentRatings();
  const augmentGroups = useMemo(() => groupCompAugments(comp.augments, assets?.augments, ratings, augmentSource), [comp.augments, assets?.augments, ratings, augmentSource]);
  const totalAugments = totalCompAugments(augmentGroups);
  const hasAugments = totalAugments > 0;
  const currentBamboo = bambooState.compId === comp.id;
  const guideStatus = currentBamboo ? bambooState.status : "loading";
  const guideTips = currentBamboo ? bambooState.tips : NO_BAMBOO_TIPS;
  const guideChampionItems = currentBamboo ? bambooState.championItems : NO_CHAMPION_ITEMS;
  const ownBamboo = hasBambooData(comp);
  const bambooCols = useMemo(
    () => ownBamboo
      ? bambooColumns(comp)
      : guideStatus === "ready" ? championColumns(comp, guideChampionItems) : [],
    [comp, ownBamboo, guideStatus, guideChampionItems],
  );
  const visibleBambooTips = useMemo(
    () => matchingBambooTips(guideTips, comp, bambooCols),
    [guideTips, comp, bambooCols],
  );
  const hasBamboo = ownBamboo
    || (guideStatus === "ready" && (bambooRows(bambooCols).length > 0 || visibleBambooTips.length > 0));
  const showTabs = hasAugments || hasBamboo;
  const tabs: { id: "plan" | "augments" | "items"; label: string }[] = [
    { id: "plan", label: "Board and plan" },
    ...(hasAugments ? [{ id: "augments" as const, label: "Augments" }] : []),
    ...(hasBamboo ? [{ id: "items" as const, label: "Items and tips" }] : []),
  ];
  const tabBase = useId();
  const retry = useRetry();
  useEffect(() => { setTab("plan"); }, [comp.id]);
  useEffect(() => {
    if ((tab === "augments" && !hasAugments) || (tab === "items" && !hasBamboo)) setTab("plan");
  }, [hasAugments, hasBamboo, tab]);
  useEffect(() => {
    let live = true;
    setBambooState({ compId: comp.id, status: "loading", tips: [], championItems: {} });
    void loadBambooGuide().then(
      guide => {
        retry.settled();
        if (live) setBambooState({
          compId: comp.id,
          status: "ready",
          tips: guide?.tips ?? [],
          championItems: guide?.champion_items ?? {},
        });
      },
      () => { retry.retry(`bamboo:${comp.id}`); if (live) setBambooState({ compId: comp.id, status: "error", tips: [], championItems: {} }); },
    );
    return () => { live = false; };
  }, [comp.id, retry.tick]);
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    const next = tabs[index]?.id;
    if (!next) return;
    setTab(next);
    buttons[index]?.focus();
  };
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
        {comp.source === "Bamboo"
          ? <BambooCredit onError={onError} />
          : <CompSourceLink comp={comp} onError={onError} />}
        {pin}
      </>}
    />
    {showTabs && <div className="tft-toolbar-main tft-detail-tabs">
      <div className="tft-tabs" role="tablist" aria-label="Comp sections" onKeyDown={onTabKey}>
        {tabs.map(tabRow => <button key={tabRow.id} type="button" role="tab"
          id={`${tabBase}-${tabRow.id}-tab`} aria-selected={tab === tabRow.id}
          aria-controls={`${tabBase}-${tabRow.id}`} tabIndex={tab === tabRow.id ? 0 : -1}
          className="tft-tab" onClick={() => setTab(tabRow.id)}>{tabRow.label}</button>)}
      </div>
      {tab === "augments" && <div className="tft-aug-tab-source"><AugmentSource value={augmentSource} onChange={setAugmentSource} /></div>}
    </div>}
    {tab === "augments" && hasAugments ? <div id={`${tabBase}-augments`} role="tabpanel" aria-labelledby={`${tabBase}-augments-tab`}>
      <AugmentColumns groups={augmentGroups} assets={assets} />
    </div> : tab === "items" && hasBamboo ? <div id={`${tabBase}-items`} role="tabpanel" aria-labelledby={`${tabBase}-items-tab`}>
      <BambooItemsPanel comp={comp} assets={assets} columns={bambooCols} tips={guideTips} tipsStatus={guideStatus} onError={onError} />
    </div> : <div id={showTabs ? `${tabBase}-plan` : undefined} role={showTabs ? "tabpanel" : undefined} aria-labelledby={showTabs ? `${tabBase}-plan-tab` : undefined}>
    {variants.length > 1 && <div className="tft-variants" role="group" aria-label="Board variations">
      {variants.map(variant => {
        const letter = tierGroup(variant);
        return <Button key={variant.id} type="button" variant="ghost" className="tft-button tft-variant" data-tier={letter}
          aria-pressed={variant.id === comp.id} onClick={() => { if (variant.id !== comp.id) onOpen(variant); }}>
          <i data-tier={letter} aria-label={tierLabel(letter, variant.source)}>{letter}</i>{variant.name}
        </Button>;
      })}
    </div>}
    <div className="tft-meta tft-detail-meta"><PlanIcons comp={comp} hideLevelPlan={hideLevelPlan} /></div>
    <div className="tft-detail-grid">
      <div className="tft-detail-column">
        <section className="tft-board-open">
          <header><h2>{hasPositions ? "Final board" : "Final roster"}</h2>{hasPositions && <small>Front row at the top</small>}</header>
          <div className="tft-detail-stage">
            <div className="tft-detail-board"><Board units={boardUnits} assets={assets} id={comp.id} detail
              altFor={unitId => unitAltBuild(comp, unitId, guideChampionItems)} /></div>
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
        {hasAugments && <AugmentPanel groups={augmentGroups} assets={assets} source={augmentSource} onSource={setAugmentSource} total={totalAugments} onSeeAll={() => setTab("augments")} />}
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
    </div>}
  </div>;
}
