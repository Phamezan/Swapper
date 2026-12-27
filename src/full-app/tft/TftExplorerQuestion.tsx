import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { ArrowLeftRight, Plus, X } from "@/components/icons/lucide";
import { Package } from "lucide-react";
import { SearchField } from "@/components/ui/search-field";
import { Picker } from "../Picker";
import { Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art, CardTip, cardFor } from "./TftHoverCard";
import { TraitHex } from "./TftBoard";
import { assetName, breakpointTone, STYLE_ICONS, type Assets } from "./model";
import "./tft-comps.css";
import "./tool-search.css";
import {
  breakpointLabel, canAddUnit, canExclude, clearExclusions, DAY_LABEL, dropHeld, dropTerm, allowsExclusion, changeExclusionHolder, exclusionFor, exclusionsOf, holdItem, isOwnTrait, ITEM_COUNTS, itemCountLabel, ITEM_GROUPS, itemGroup, itemSlotStates, LEVELS, MAX_EXCLUSIONS, nextStep, putTerm, rankLabel, searchTerms, withVariants, SLOTS, STARS,
  type Hit, type ItemCount, type ItemTerm, type Question, type Step, type Term, type UnitTerm,
} from "./explorerQuery";
import { signedChange } from "./explorerStats";
import { useItemUse } from "./useExplorer";

const itemCounts: ItemCount[] = ["any", "0", "1", "1+", "0–1", "2", "2+", "0–2", "3"];

export function termName(term: Term, assets: Assets) {
  if (term.kind === "level") return "Level";
  if (term.kind === "board") return term.name;
  const table = term.kind === "unit" ? assets.champions : term.kind === "item" ? assets.items : assets.traits;
  return assetName(term.id, table[term.id]);
}

export const termKey = (term: Term) =>
  `${term.not ? "!" : ""}${term.kind}:${term.id}${term.not && "step" in term && term.step ? `${term.step.at}${term.step.up}` : ""}${term.kind === "item" && term.on_unit ? `:${term.on_unit}` : ""}`;

/** Arrow keys move through a grid of buttons, so the grid is one Tab stop. */
export function roveGrid(event: ReactKeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[event.key];
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (!step || index < 0) return;
  event.preventDefault();
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") { buttons[index + step]?.focus(); return; }
  const from = buttons[index].getBoundingClientRect();
  const boxes = buttons.map(button => ({ button, box: button.getBoundingClientRect() }))
    .filter(({ box }) => step > 0 ? box.top > from.top + 4 : box.top < from.top - 4);
  const row = (step > 0 ? Math.min : Math.max)(...boxes.map(({ box }) => box.top));
  boxes.filter(({ box }) => Math.abs(box.top - row) < 4)
    .sort((a, b) => Math.abs(a.box.left - from.left) - Math.abs(b.box.left - from.left))[0]?.button.focus();
}

function Steps({ name, options, value, onChange }: {
  name: string; options: { at: number; label: string; tone?: string }[]; value: Step | null; onChange: (value: Step | null) => void;
}) {
  return <div className="xp-steps" role="group" aria-label={name}>{options.map(({ at, label, tone }, index) => {
    const on = value?.at === at;
    const up = on && value.up;
    const last = index === options.length - 1;
    const words = `${label} ${name}`;
    return <Tooltip key={at} label={up ? `${words} or more. Click for any.` : on ? last ? `${words}. Click for any.` : `${words}. Click again for ${label} or more.` : words}>
      <button type="button" aria-pressed={on} data-up={up || undefined} data-trait-tone={tone}
        aria-label={up ? `${words} or more` : words}
        onClick={() => onChange(on && last ? null : nextStep(value, at))}>{label}{up && "+"}</button>
    </Tooltip>;
  })}</div>;
}

function StarIcon({ star }: { star: number }) {
  return <svg className="xp-star" data-star={star} width="16" height="16" aria-hidden="true" viewBox="0 0 24 24">
    <path d="M12 .7 15.35 8l8.1.9-6.02 5.57L19 22.7l-7-4.1-7 4.1 1.57-8.23L.55 8.9l8.1-.9Z" />
    <path className="xp-star-shade" d="M12 .7V12L8.65 8ZM.55 8.9 12 12l-5.43 2.47ZM12 12l5.43 2.47L19 22.7Z" />
    <path className="xp-star-dark" d="M12 .7 15.35 8 12 12Zm11.45 8.2-6.02 5.57L12 12ZM12 12v6.6l-7 4.1Z" />
  </svg>;
}

export function StarPips({ value, onChange }: { value: Step | null; onChange: (value: Step | null) => void }) {
  return <div className="xp-pips" role="group" aria-label="Star level">
    <Tooltip label="Any star level"><button type="button" className="xp-pip is-any" aria-pressed={!value || value.at === 4}
      onClick={() => onChange(null)}>{value?.at === 4 ? "4★" : "Any"}</button></Tooltip>
    {STARS.map(at => {
      const on = value?.at === at;
      const up = on && value.up;
      const words = `${at}-star`;
      return <Tooltip key={at} label={up ? `${words} or more. Click for any.` : on ? `${words}. Click again for ${at}-star or more.` : `${words} only`}>
        <button type="button" className="xp-pip" aria-pressed={on} aria-label={up ? `${words} or more` : words}
          onClick={() => onChange(nextStep(value, at))}>
          <span className="xp-pip-stars">{Array.from({ length: at }, (_, index) => <StarIcon key={index} star={at} />)}</span>
          {up && <span className="xp-pip-up" aria-hidden>+</span>}
        </button>
      </Tooltip>;
    })}
  </div>;
}

const compactGames = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 2 });

function ItemPicker({ unit, question, assets, onPick, children }: { unit: UnitTerm; question: Question; assets: Assets; onPick: (id: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const use = useItemUse(question, unit, open);
  // Most used on this champion first, like item_picker in src-tauri/src/overlay/render/tft/paint/explorer.rs.
  const groups = useMemo(() => ITEM_GROUPS.map(group => ({
    group, ids: Object.keys(assets.items).filter(id => itemGroup(id, assets) === group)
      .sort((a, b) => (use?.get(b)?.games ?? 0) - (use?.get(a)?.games ?? 0)
        || assetName(a, assets.items[a]).localeCompare(assetName(b, assets.items[b]))),
  })), [assets, use]);
  const found = query.trim() ? searchTerms(query, { ...assets, champions: {}, traits: {} }, unit.id, 200)
    .flatMap(hit => hit.kind === "item" && hit.on ? [hit.id] : []) : null;
  const pick = (id: string) => { onPick(id); setOpen(false); };
  const grid = (ids: string[]) => <div className="xp-grid" onKeyDown={roveGrid}>{ids.map((id, index) => {
    const name = assetName(id, assets.items[id]);
    const stats = use?.get(id);
    const change = stats?.change ?? null;
    return <CardTip key={id} label={name} card={cardFor("item", id, assets)}>
      <button type="button" tabIndex={index ? -1 : 0} data-unused={(use && !stats) || undefined} onClick={() => pick(id)}
        aria-label={stats ? `${name}, ${stats.games.toLocaleString("en")} games${change == null ? "" : `, place change ${signedChange(change)}`}` : name}>
        <Art id={id} asset={assets.items[id]} />
        {stats && <><b>{compactGames.format(stats.games)}</b>
          <span className="xp-item-change" data-tone={change == null ? undefined : change < -.005 ? "better" : change > .005 ? "worse" : undefined}>{change == null ? "" : signedChange(change)}</span></>}
      </button>
    </CardTip>;
  })}</div>;
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    {children}
    <Popover.Portal><Popover.Content className="fa-picker-popover xp-items" align="start" sideOffset={8} collisionPadding={12} aria-label="Items">
      <SearchField size="sm" wrapperClassName="fa-picker-search" aria-label="Search items" placeholder="Search items" value={query}
        onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")}
        onKeyDown={event => { if (event.key === "Enter" && found?.[0]) { event.preventDefault(); pick(found[0]); } }} />
      <div className="xp-items-scroll">
        {found ? found.length ? grid(found) : <p className="fa-picker-label">No items found.</p>
          : use === undefined ? <Skeleton label="Loading items" rows={3} height={48} />
          : groups.map(({ group, ids }) => ids.length > 0 && <section key={group}><h4>{group}</h4>{grid(ids)}</section>)}
      </div>
      {use && use.size > 0 && <p className="xp-items-key"><span>Games on {assetName(unit.id, assets.champions[unit.id])}</span><span>Place change, lower is better</span></p>}
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}

function HeldSlots({ term, assets, question, onChange }: { term: UnitTerm; assets: Assets; question: Question; onChange: (next: Question) => void }) {
  const name = termName(term, assets);
  return <div className="xp-slots" role="group" aria-label={`Items on ${name}`}>{itemSlotStates(term).map((item, index) => {
    if (item) {
      const label = assetName(item, assets.items[item]);
      return <CardTip key={index} label={label} card={cardFor("item", item, assets)}>
        <button type="button" className="xp-slot is-filled" aria-label={`Remove ${label}`} onClick={() => onChange(dropHeld(question, term.id, index, term.not))}>
          <Art id={item} asset={assets.items[item]} /><span className="xp-slot-x" aria-hidden><X size={12} /></span>
        </button>
      </CardTip>;
    }
    return <ItemPicker key={index} unit={term} question={question} assets={assets} onPick={id => onChange(holdItem(question, term.id, id, term.not))}>
      <Popover.Trigger className="xp-slot" aria-label={`Add an item to ${name}`}><Plus size={14} aria-hidden /></Popover.Trigger>
    </ItemPicker>;
  })}</div>;
}

function UnitSwap({ term, assets, onSwap }: { term: UnitTerm; assets: Assets; onSwap: (id: string) => void }) {
  const options = useMemo(() => Object.keys(assets.champions)
    .filter(id => (assets.champion_costs[id] ?? 0) > 0)
    .sort((a, b) => assetName(a, assets.champions[a]).localeCompare(assetName(b, assets.champions[b])))
    .map(id => {
      const name = assetName(id, assets.champions[id]);
      const cost = assets.champion_costs[id];
      return {
        value: id, label: name, detail: `${cost}-cost`,
        icon: <span className="xp-art" data-kind="unit" data-cost={cost}><Art id={id} asset={assets.champions[id]} /></span>,
      };
    }), [assets]);
  const name = termName(term, assets);
  return <Picker label="Swap unit" ariaLabel={`Swap ${name}`} tooltip={`Swap ${name}`} value={term.id} options={options}
    onChange={onSwap} searchable selectFirstOnEnter searchLabel="Search units" searchPlaceholder="Search units…"
    emptyLabel="No units match that search." hideLabel hideChevron
    trigger={<ArrowLeftRight size={14} aria-hidden />}
    triggerClassName="xp-icon xp-swap" contentClassName="xp-swap-popover" />;
}

/** One champion filter or exclusion: portrait, name, three item sockets, star pips and
 *  item count. With `onSelect`, a click anywhere else on the card picks it. */
export function UnitCard({ term, question, assets, selected, unitIndex, onSwapUnit, onSelect, onChange }: {
  term: UnitTerm; question: Question; assets: Assets; selected?: boolean;
  unitIndex?: number; onSwapUnit?: (index: number, id: string) => void; onSelect?: () => void;
  onChange: (next: Question) => void;
}) {
  const name = termName(term, assets);
  const put = (next: Term) => onChange(putTerm(question, next));
  const cost = assets.champion_costs[term.id];
  return <div className="xp-loadout is-follow" data-cost={cost} data-selectable={onSelect ? true : undefined} data-selected={(selected && !!onSelect) || undefined}>
    <CardTip label={name} card={cardFor("unit", term.id, assets)}>
      <span className="xp-loadout-portrait" data-cost={cost} onClick={onSelect}><Art id={term.id} asset={assets.champions[term.id]} /></span>
    </CardTip>
    <div className="xp-loadout-id">
      <div className="xp-loadout-head">
        {onSelect
          ? <button type="button" className="xp-loadout-name" aria-pressed={selected} onClick={onSelect}><strong>{name}</strong></button>
          : <strong className="xp-loadout-name">{name}</strong>}
        {onSwapUnit && unitIndex != null && <UnitSwap term={term} assets={assets} onSwap={id => onSwapUnit(unitIndex, id)} />}
        <Tooltip label={`Remove ${name}`}>
          <button type="button" className="xp-icon xp-loadout-x" aria-label={`Remove ${name}`} onClick={() => onChange(dropTerm(question, term))}><X size={14} aria-hidden /></button>
        </Tooltip>
      </div>
    </div>
    <div className="xp-unit-lower">
      <StarPips value={term.stars} onChange={stars => put({ ...term, stars })} />
      {/* Item slots and item count share a row, like unit_card in src-tauri/src/overlay/render/tft/paint/explorer.rs. */}
      <div className="xp-slots-row">
        <HeldSlots term={term} assets={assets} question={question} onChange={onChange} />
        <Picker label="Item count" ariaLabel={`Item count: ${term.itemCount === "any" ? "Any number of items" : itemCountLabel(term.itemCount)}`} tooltip="Item count"
          hideLabel value={term.itemCount} defaultValue="any" triggerClassName="xp-pick xp-count" contentClassName="xp-menu xp-count-menu"
          options={itemCounts.map(value => ({
            value, label: value === "any" ? "Any" : value, ariaLabel: value === "any" ? "Any number of items" : itemCountLabel(value),
            disabled: value !== "any" && Math.max(...ITEM_COUNTS[value]) < term.held.length,
          }))}
          trigger={<span><Package size={14} aria-hidden />{term.itemCount === "any" ? "Any" : term.itemCount}</span>}
          onChange={value => {
            const itemCount = itemCounts.find(count => count === value);
            if (itemCount) put({ ...term, itemCount });
          }} />
      </div>
    </div>
  </div>;
}

/** One positive condition in the Filters list. */
export function FilterTermCard({ term, question, assets, selected, unitIndex, onSwapUnit, onSelect, onChange }: {
  term: Term; question: Question; assets: Assets; selected?: boolean; unitIndex?: number;
  onSwapUnit?: (index: number, id: string) => void; onSelect?: () => void; onChange: (next: Question) => void;
}) {
  if (term.kind === "unit") return <UnitCard term={term} question={question} assets={assets} selected={selected}
    unitIndex={unitIndex} onSwapUnit={onSwapUnit} onSelect={onSelect} onChange={onChange} />;
  const name = termName(term, assets);
  const put = (next: Term) => onChange(putTerm(question, next));
  // The picked breakpoint's in-game colour leads the chip; "any" uses the first breakpoint.
  const level = term.kind === "trait" ? (term.step?.at ?? 1) - 1 : 0;
  const tone = term.kind === "trait" ? breakpointTone(assets.trait_colors[term.id]?.[level], level) : undefined;
  const art = term.kind === "level" || term.kind === "board" ? <span className="xp-art"><img src={STYLE_ICONS.boost} alt="" /></span>
    : <CardTip label={name} card={cardFor(term.kind === "item" ? "item" : "trait", term.id, assets)}>
      <span className="xp-art" data-kind={term.kind} data-trait-tone={tone}><Art id={term.id} asset={term.kind === "item" ? assets.items[term.id] : assets.traits[term.id]} /></span>
    </CardTip>;
  const label = <span className="xp-filter-term-name">
    <strong>{name}</strong>
    {term.kind === "item" && term.on_unit && <small>on {assetName(term.on_unit, assets.champions[term.on_unit])}</small>}
  </span>;
  const remove = (event: ReactMouseEvent<HTMLElement>) => {
    const list = event.currentTarget.closest(".xp-filters-list");
    const controls = list ? Array.from(list.querySelectorAll<HTMLElement>("button.xp-filter-term, .xp-filter-term-main")) : [];
    const index = controls.indexOf(event.currentTarget);
    onChange(dropTerm(question, term));
    requestAnimationFrame(() => {
      const remaining = list ? Array.from(list.querySelectorAll<HTMLElement>("button.xp-filter-term, .xp-filter-term-main")) : [];
      const target = remaining.length ? remaining[Math.min(Math.max(index, 0), remaining.length - 1)] : list?.closest(".xp-block")?.querySelector<HTMLElement>('.xp-search input, input[role="combobox"]') ?? document.querySelector<HTMLElement>('.xp-filters .xp-search input, .xp-search input[role="combobox"]');
      target?.focus();
    });
  };
  if (term.kind === "item" || term.kind === "board") return <button type="button" className="xp-filter-term is-single" data-selected="true" aria-label={`Remove ${name} filter`} onClick={remove}>
    {art}{label}<X size={13} strokeWidth={1.8} aria-hidden="true" />
  </button>;
  return <div className="xp-filter-term" data-selected="true" data-trait-tone={tone}>
    <button type="button" className="xp-filter-term-main" aria-label={`Remove ${name}`} onClick={remove}>
      {art}{label}<X size={13} strokeWidth={1.8} aria-hidden />
    </button>
    {term.kind === "trait" && <Steps name={name} value={term.step} onChange={step => put({ ...term, step })}
      options={(assets.trait_breakpoints[term.id] ?? [1]).map((_, index) => ({
        at: index + 1, label: breakpointLabel(term.id, index + 1, assets), tone: breakpointTone(assets.trait_colors[term.id]?.[index], index),
      }))} />}
    {term.kind === "level" && <Steps name="level" value={term.step} options={LEVELS.filter(at => at === term.step.at || (at >= 6 && at <= 10)).map(at => ({ at, label: String(at) }))}
      onChange={step => step ? put({ ...term, step }) : onChange(dropTerm(question, term))} />}
  </div>;
}

export function ExclusionsPanel({ question, assets, holder = null, onChange }: {
  question: Question; assets: Assets; holder?: string | null; onChange: (next: Question) => void;
}) {
  const exclusions = exclusionsOf(question);
  const full = !canExclude(question);
  const units = question.terms.flatMap(term => term.kind === "unit" && !term.not ? [term.id] : []);
  const onHit = (hit: Hit) => onChange(putTerm(question, exclusionFor(hit)));
  return <section className="xp-block" aria-label="Exclude">
    <div className="xp-block-head">
      <h2>Exclude</h2>
      <button type="button" className="xp-clear" disabled={!exclusions.length} onClick={() => onChange(clearExclusions(question))}>Clear all</button>
    </div>
    {exclusions.length > 0 && <ul className="xp-exclusions-list">{exclusions.map(term => {
      if (term.kind === "unit") return <li key={termKey(term)}>
        <UnitCard term={term} assets={assets} question={question} onChange={onChange} />
      </li>;
      const name = term.kind === "level" ? `Level ${term.step.at}${term.step.up ? "+" : ""}`
        : term.kind === "trait" && term.step ? `${breakpointLabel(term.id, term.step.at, assets)}${term.step.up ? "+" : ""} ${termName(term, assets)}`
        : termName(term, assets);
      const scope = term.kind === "item" && term.on_unit ? `On ${assetName(term.on_unit, assets.champions[term.on_unit])}` : "Any unit";
      return <li key={termKey(term)} className="xp-exclusion-row">
        {term.kind === "trait"
          ? <TraitHex tone={breakpointTone(assets.trait_colors[term.id]?.[(term.step?.at ?? 1) - 1], (term.step?.at ?? 1) - 1)} className="xp-exclusion-art xp-trait-hex"><Art id={term.id} asset={assets.traits[term.id]} /></TraitHex>
          : <span className="xp-exclusion-art">{term.kind === "level" || term.kind === "board" ? <img src={STYLE_ICONS.boost} alt="" width={24} />
            : <Art id={term.id} asset={assets.items[term.id]} />}</span>}
        <span className="xp-exclusion-info">
          <Tooltip label={name}><strong tabIndex={0}>{name}</strong></Tooltip>
          {term.kind === "item" && (units.length || term.on_unit) ? <Picker label={`Exclude ${name} on`} hideLabel
            value={term.on_unit ?? ""} defaultValue="" trigger={<span>{scope}</span>} triggerClassName="xp-pick" contentClassName="xp-menu"
            options={[...new Set([...units, term.on_unit ?? "", ""])].map(id => ({
              value: id, label: id ? assetName(id, assets.champions[id]) : "Any unit",
              disabled: id !== (term.on_unit ?? "") && !allowsExclusion(question, { ...term, on_unit: id || null }),
            }))}
            onChange={id => onChange(changeExclusionHolder(question, term, id || null))} /> : null}
        </span>
        <Tooltip label={`Remove exclusion ${name}`}>
          <button type="button" className="xp-icon xp-exclusion-x" aria-label={`Remove exclusion ${name}`} onClick={() => onChange(dropTerm(question, term))}><X size={14} aria-hidden /></button>
        </Tooltip>
      </li>;
    })}</ul>}
    <ExplorerSearch assets={assets} holder={holder} question={question} exclude disabled={full} onPick={onHit} />
  </section>;
}

/** A focused item subject: its art, name and a remove button. */
export function ItemSubjectCard({ term, question, assets, onChange }: {
  term: ItemTerm; question: Question; assets: Assets; onChange: (next: Question) => void;
}) {
  const name = termName(term, assets);
  const scope = term.on_unit ? `on ${assetName(term.on_unit, assets.champions[term.on_unit])}` : "Item";
  return <div className="xp-loadout is-item" data-cost={term.on_unit ? assets.champion_costs[term.on_unit] : undefined}>
    <CardTip label={name} card={cardFor("item", term.id, assets)}>
      <span className="xp-loadout-portrait is-item"><Art id={term.id} asset={assets.items[term.id]} /></span>
    </CardTip>
    <div className="xp-loadout-id">
      <div className="xp-loadout-head">
        <strong className="xp-loadout-name">{name}</strong>
        <Tooltip label={`Remove ${name}`}>
          <button type="button" className="xp-icon xp-loadout-x" aria-label={`Remove ${name}`} onClick={() => onChange(dropTerm(question, term))}><X size={14} aria-hidden /></button>
        </Tooltip>
      </div>
      <small className="xp-loadout-traits">{scope}</small>
    </div>
  </div>;
}

const starText = (step: Step) => `${step.at}${"★"}${step.up ? "+" : ""}`;

function UnitBrief({ term, assets }: { term: UnitTerm; assets: Assets }) {
  return <>
    {term.stars && <span className="xp-brief">{starText(term.stars)}</span>}
    {term.held.length > 0 && <span className="xp-brief-items">{term.held.map((item, index) => <Art key={index} id={item} asset={assets.items[item]} />)}</span>}
    {term.itemCount !== "any" && term.held.length < SLOTS && <span className="xp-brief">{itemCountLabel(term.itemCount)}</span>}
  </>;
}

/** A question in one line. Rank and days show where they differ from the question it is compared with. */
export function QuestionLine({ question, against, assets }: { question: Question; against: Question; assets: Assets }) {
  return <span className="xp-line">{question.terms.map(term => <span key={termKey(term)} className="xp-line-term" data-not={term.not || undefined}>
    {term.not && <span className="xp-brief">Without</span>}
    {term.kind !== "level" && term.kind !== "board" && <span className="xp-line-art"><Art id={term.id} asset={(term.kind === "unit" ? assets.champions : term.kind === "item" ? assets.items : assets.traits)[term.id]} /></span>}
    <span className="xp-line-name" data-cost={term.kind === "unit" ? assets.champion_costs[term.id] : undefined}>{termName(term, assets)}</span>
    {term.kind === "item" && term.not && term.on_unit && <span className="xp-brief">on {assetName(term.on_unit, assets.champions[term.on_unit])}</span>}
    {term.kind === "unit" && <UnitBrief term={term} assets={assets} />}
    {term.kind === "trait" && term.step && <span className="xp-brief">{breakpointLabel(term.id, term.step.at, assets)}{term.step.up && "+"}</span>}
    {term.kind === "level" && <span className="xp-brief">{term.step.at}{term.step.up && "+"}</span>}
  </span>)}
    {question.rank !== against.rank && <span className="xp-brief">{rankLabel(question.rank)}</span>}
    {question.days !== against.days && <span className="xp-brief">{DAY_LABEL[question.days]}</span>}
  </span>;
}

// ---------- Search ----------

function hitDetail(hit: Hit, assets: Assets) {
  if (hit.exclude) return "Excluded";
  if (hit.kind === "unit" && hit.threeItems) return hit.stars ? `${hit.stars}${hit.up ? "+" : ""} star, 3 items` : "3 items";
  if (hit.kind === "unit" && hit.stars) return `${hit.stars}${hit.up ? "+" : ""} star`;
  return hit.kind === "item" && hit.on ? `On ${assetName(hit.on, assets.champions[hit.on])}` : "";
}
const hitKey = (hit: Hit) => [hit.kind, hit.id, hit.kind === "item" ? hit.on : hit.kind === "trait" ? hit.at : hit.kind === "unit" ? hit.threeItems ? "items" : hit.stars : "", hit.exclude].join("|");

export function ExplorerSearch({ assets, question, holder, exclude = false, disabled, onPick }: {
  assets: Assets; question?: Question; holder: string | null; exclude?: boolean; disabled?: boolean; onPick: (hit: Hit) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = useMemo(() => {
    const holders = question?.terms.flatMap(term => term.kind === "unit" && !term.not && (exclude || term.held.length < SLOTS) ? [term.id] : []);
    const found = searchTerms(query, assets, holder, exclude ? Infinity : 12, holders);
    if (!question) return found;
    if (!exclude) return withVariants(found, question).filter(hit => hit.kind !== "unit" || hit.exclude || canAddUnit(question, hit.id));
    const available = found.filter(hit => allowsExclusion(question, exclusionFor(hit)));
    return /^(?:\d+|board)$/i.test(query.trim()) ? available : available.slice(0, 12);
  }, [query, assets, holder, question, exclude]);
  const shown = !disabled && open && Boolean(query.trim());

  useEffect(() => {
    if (exclude) return;
    const focus = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.altKey || (event.target as Element).closest("input, textarea, [contenteditable]")) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [exclude]);

  const type = (value: string) => { setQuery(value); setActive(0); setOpen(true); };
  const pick = (hit: Hit) => { type(""); onPick(hit); };
  function onKeyDown(event: ReactKeyboardEvent) {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      if (!shown && query.trim()) setOpen(true);
      else if (shown && hits.length) {
        const next = (active + step + hits.length) % hits.length;
        setActive(next);
        document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
      }
    } else if (event.key === "Enter" && shown && hits[active]) {
      event.preventDefault();
      pick(hits[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (shown) setOpen(false); else type("");
    }
  }

  // One input per rail section, as in src-tauri/src/overlay/render/tft/paint/explorer.rs.
  const label = exclude ? "Add exclusion" : "Add filter";
  return <Popover.Root open={shown} onOpenChange={setOpen}>
    <Popover.Anchor className="tool-search xp-search">
      <SearchField ref={input} aria-label={label} aria-keyshortcuts={exclude ? undefined : "/"} value={query}
        disabled={disabled} placeholder={disabled ? `Exclusions full (${MAX_EXCLUSIONS})` : label}
        role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={list}
        aria-activedescendant={shown && hits[active] ? `${list}-${active}` : undefined}
        trailing={!exclude && !query && <kbd>/</kbd>} onClear={() => { type(""); input.current?.focus(); }}
        onChange={event => type(event.target.value)} onKeyDown={onKeyDown} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => setOpen(false)} />
    </Popover.Anchor>
    <Popover.Portal>
      <Popover.Content className="tool-suggest xp-suggestions" align="start" sideOffset={6} collisionPadding={12}
        onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
        // The input owns Escape. Dismissing in Radix capture would also clear the text on that key.
        onEscapeKeyDown={event => event.preventDefault()}
        // Clicking back into the input is "outside" to Radix, which closed the list just as focus opened it. Blur closes it instead.
        onInteractOutside={event => event.preventDefault()} onPointerDown={event => event.preventDefault()}>
        <div id={list} role="listbox" aria-label="Conditions">{hits.map((hit, index) => {
          const table = hit.kind === "unit" ? assets.champions : hit.kind === "trait" ? assets.traits : assets.items;
          const detail = hitDetail(hit, assets);
          return <div key={hitKey(hit)} data-exclude={hit.exclude} id={`${list}-${index}`} className="tool-suggest-option" role="option" aria-selected={index === active}
            onPointerMove={() => setActive(index)} onClick={() => pick(hit)}>
            {hit.kind === "level" || hit.kind === "board" ? <img src={STYLE_ICONS.boost} alt="" />
              : hit.kind === "trait" && hit.at ? <TraitHex tone={breakpointTone(assets.trait_colors[hit.id]?.[hit.at - 1], hit.at - 1)} className="xp-trait-hex"><Art id={hit.id} asset={table[hit.id]} /></TraitHex>
              : <Art id={hit.id} asset={table[hit.id]} />}
            <span className="tool-suggest-copy">
              <strong>{hit.kind === "trait" && hit.at ? `${breakpointLabel(hit.id, hit.at, assets)}${hit.up ? "+" : ""} ` : ""}{hit.name}</strong>
              {detail && <small>{detail}</small>}
            </span>
          </div>;
        })}</div>
        {!hits.length && <div className="tool-suggest-empty" role="status">No matches. Try “board” for more filters.</div>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

// ---------- Start ----------

/** Every unit, trait, emblem and artifact in one place: one click is a question. */
export function ExplorerStart({ assets, onPick }: { assets: Assets; onPick: (hit: Hit) => void }) {
  const { costs, traits, items } = useMemo(() => {
    const byName = (table: Assets["items"]) => (a: string, b: string) => assetName(a, table[a]).localeCompare(assetName(b, table[b]));
    const units = Object.keys(assets.champions).filter(id => (assets.champion_costs[id] ?? 0) > 0).sort(byName(assets.champions));
    return {
      costs: [...new Set(units.map(id => assets.champion_costs[id]))].sort((a, b) => a - b).map(cost => ({ cost, ids: units.filter(id => assets.champion_costs[id] === cost) })),
      traits: Object.keys(assets.traits).filter(id => !isOwnTrait(id, assets) && assets.trait_breakpoints[id]?.some(Boolean)).sort(byName(assets.traits)),
      items: (["Emblems", "Artifacts"] as const).map(group => ({ group, ids: Object.keys(assets.items).filter(id => itemGroup(id, assets) === group).sort(byName(assets.items)) })),
    };
  }, [assets]);
  const button = (hit: Exclude<Hit, { kind: "level" | "board" }>, index: number) => {
    const table = hit.kind === "unit" ? assets.champions : hit.kind === "trait" ? assets.traits : assets.items;
    return <CardTip key={hit.id} label={hit.name} card={cardFor(hit.kind, hit.id, assets)}>
      <button type="button" tabIndex={index ? -1 : 0} aria-label={hit.name} onClick={() => onPick(hit)}><Art id={hit.id} asset={table[hit.id]} /></button>
    </CardTip>;
  };
  return <div className="xp-start">
    <section className="xp-start-units">
      <h2>Units</h2>
      {costs.map(({ cost, ids }) => <div className="xp-cost" key={cost} data-cost={cost}>
        <span aria-hidden>{cost}</span>
        <div className="xp-grid is-units" role="group" aria-label={`${cost}-cost units`} onKeyDown={roveGrid}>
          {ids.map((id, index) => button({ kind: "unit", id, name: assetName(id, assets.champions[id]), stars: null }, index))}
        </div>
      </div>)}
    </section>
    <div className="xp-start-rest">
      {items.map(({ group, ids }) => <section key={group}><h2>{group}</h2><div className="xp-grid" role="group" aria-label={group} onKeyDown={roveGrid}>
        {ids.map((id, index) => button({ kind: "item", id, name: assetName(id, assets.items[id]), on: null }, index))}
      </div></section>)}
      <section><h2>Traits</h2><div className="xp-grid is-traits" role="group" aria-label="Traits" onKeyDown={roveGrid}>
        {traits.map((id, index) => button({ kind: "trait", id, name: assetName(id, assets.traits[id]), at: null }, index))}
      </div></section>
    </div>
  </div>;
}
