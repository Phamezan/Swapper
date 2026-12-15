import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Ban, Plus, X } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { TIER_OPTIONS } from "../../runes/types";
import { Tooltip } from "../ui/Tooltip";
import { Art, CardTip, cardFor } from "./TftHoverCard";
import { assetName, breakpointTone, STYLE_ICONS, type Assets } from "./model";
import {
  breakpointLabel, clearExclusions, DAY_LABEL, dropHeld, dropTerm, exclusionsOf, holdItem, isOwnTrait, ITEM_GROUPS, itemGroup, LEVELS, MAX_EXCLUSIONS, nextStep, putTerm, searchTerms, SLOTS, STARS,
  type Hit, type Question, type Step, type Term, type UnitTerm,
} from "./explorerQuery";

export function termName(term: Term, assets: Assets) {
  if (term.kind === "level") return "Level";
  const table = term.kind === "unit" ? assets.champions : term.kind === "item" ? assets.items : assets.traits;
  return assetName(term.id, table[term.id]);
}

export const termKey = (term: Term) =>
  `${term.kind}:${term.id}${term.kind === "item" && term.on_unit ? `:${term.on_unit}` : ""}`;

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

const STAR = "★";

function StarSteps({ value, onChange }: { value: Step | null; onChange: (value: Step | null) => void }) {
  return <div className="xp-steps xp-stars" role="group" aria-label="star">
    <Tooltip label="Any star level"><button type="button" aria-pressed={!value} onClick={() => onChange(null)}>Any</button></Tooltip>
    {STARS.map(at => {
      const on = value?.at === at;
      const up = on && value.up;
      const words = `${at}${STAR} star`;
      return <Tooltip key={at} label={up ? `${words} or more. Click for any.` : on ? `${words}. Click again for ${at}${STAR} or more.` : words}>
        <button type="button" aria-pressed={on} data-up={up || undefined} aria-label={up ? `${words} or more` : words}
          onClick={() => onChange(nextStep(value, at))}>{at}{STAR}{up && "+"}</button>
      </Tooltip>;
    })}
  </div>;
}

function ItemPicker({ unit, assets, onPick, children }: { unit: string; assets: Assets; onPick: (id: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const groups = useMemo(() => ITEM_GROUPS.map(group => ({
    group, ids: Object.keys(assets.items).filter(id => itemGroup(id, assets) === group)
      .sort((a, b) => assetName(a, assets.items[a]).localeCompare(assetName(b, assets.items[b]))),
  })), [assets]);
  const found = query.trim() ? searchTerms(query, { ...assets, champions: {}, traits: {} }, unit, 200)
    .flatMap(hit => hit.kind === "item" && hit.on ? [hit.id] : []) : null;
  const pick = (id: string) => { onPick(id); setOpen(false); };
  const grid = (ids: string[]) => <div className="xp-grid" onKeyDown={roveGrid}>{ids.map((id, index) =>
    <CardTip key={id} label={assetName(id, assets.items[id])} card={cardFor("item", id, assets)}>
      <button type="button" tabIndex={index ? -1 : 0} aria-label={assetName(id, assets.items[id])} onClick={() => pick(id)}><Art id={id} asset={assets.items[id]} /></button>
    </CardTip>)}</div>;
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    {children}
    <Popover.Portal><Popover.Content className="fa-picker-popover xp-items" align="start" sideOffset={8} collisionPadding={12} aria-label="Items">
      <SearchField size="sm" wrapperClassName="fa-picker-search" aria-label="Search items" placeholder="Search items" value={query}
        onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")}
        onKeyDown={event => { if (event.key === "Enter" && found?.[0]) { event.preventDefault(); pick(found[0]); } }} />
      <div className="xp-items-scroll">
        {found ? found.length ? grid(found) : <p className="fa-picker-label">No items found.</p>
          : groups.map(({ group, ids }) => ids.length > 0 && <section key={group}><h4>{group}</h4>{grid(ids)}</section>)}
      </div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}

function HeldSlots({ term, assets, question, onChange }: { term: UnitTerm; assets: Assets; question: Question; onChange: (next: Question) => void }) {
  const name = termName(term, assets);
  return <div className="xp-slots" role="group" aria-label={`Items on ${name}`}>{Array.from({ length: SLOTS }, (_, index) => {
    const item = term.held[index];
    if (item) {
      const label = assetName(item, assets.items[item]);
      return <CardTip key={index} label={`Remove ${label}`} card={cardFor("item", item, assets)}>
        <button type="button" className="xp-slot is-filled" aria-label={`Remove ${label}`} onClick={() => onChange(dropHeld(question, term.id, index))}>
          <Art id={item} asset={assets.items[item]} /><X size={14} aria-hidden />
        </button>
      </CardTip>;
    }
    return <ItemPicker key={index} unit={term.id} assets={assets} onPick={id => onChange(holdItem(question, term.id, id))}>
      <Popover.Trigger className="xp-slot" aria-label={`Add an item to ${name}`}><Plus size={14} aria-hidden /></Popover.Trigger>
    </ItemPicker>;
  })}</div>;
}

/** One condition. Every queried unit shows its star and item controls. */
export function TermCard({ term, question, assets, selected, onSelect, onChange }: {
  term: Term; question: Question; assets: Assets; selected: boolean; onSelect: () => void; onChange: (next: Question) => void;
}) {
  const name = termName(term, assets);
  const put = (next: Term) => onChange(putTerm(question, next));
  const picks = term.kind === "unit" || term.kind === "item";
  const cost = term.kind === "unit" ? assets.champion_costs[term.id] : undefined;
  const showBody = term.kind === "unit" && !term.not;
  const art = term.kind === "level" ? <span className="xp-art"><img src={STYLE_ICONS.boost} alt="" /></span>
    : <CardTip label={name} card={cardFor(term.kind, term.id, assets)}>
      <span className="xp-art" data-kind={term.kind}><Art id={term.id} asset={(term.kind === "unit" ? assets.champions : term.kind === "item" ? assets.items : assets.traits)[term.id]} /></span>
    </CardTip>;
  return <li className="xp-term" data-cost={cost} data-selected={selected && picks && !term.not} data-not={term.not || undefined}>
    <div className="xp-term-head">
      {art}
      {picks && !term.not ? <button type="button" className="xp-term-name" aria-pressed={selected} onClick={onSelect}>
        <strong>{name}</strong>
        {term.kind === "unit" && cost != null && <small className="xp-cost-tag">{cost}-cost</small>}
      </button> : <span className="xp-term-name"><strong>{term.not && <em>Without </em>}{name}</strong></span>}
      {term.kind === "trait" && !term.not && <Steps name={name} value={term.step} onChange={step => put({ ...term, step })}
        options={(assets.trait_breakpoints[term.id] ?? [1]).map((_, index) => ({
          at: index + 1, label: breakpointLabel(term.id, index + 1, assets), tone: breakpointTone(assets.trait_colors[term.id]?.[index], index),
        }))} />}
      {term.kind === "level" && <Steps name="level" value={term.step} options={LEVELS.slice(1).map(at => ({ at, label: String(at) }))}
        onChange={step => step ? put({ ...term, step }) : onChange(dropTerm(question, term))} />}
      {term.kind !== "level" && <Tooltip label={term.not ? `Boards with ${name}` : `Boards without ${name}`}>
        <button type="button" className="xp-icon" aria-pressed={term.not} aria-label={`Boards without ${name}`} onClick={() => put({ ...term, not: !term.not })}><Ban size={14} aria-hidden /></button>
      </Tooltip>}
      <Tooltip label={`Remove ${name}`}><button type="button" className="xp-icon" aria-label={`Remove ${name}`} onClick={() => onChange(dropTerm(question, term))}><X size={14} aria-hidden /></button></Tooltip>
    </div>
    {showBody && <div className="xp-term-body">
      <div className="xp-unit-controls">
        <StarSteps value={term.stars} onChange={stars => put({ ...term, stars })} />
        <HeldSlots term={term} assets={assets} question={question} onChange={onChange} />
      </div>
      <Tooltip label="Only count boards where it holds three items"><button type="button" className="xp-toggle" aria-pressed={term.full} onClick={() => put({ ...term, full: !term.full })}>3 items</button></Tooltip>
    </div>}
  </li>;
}

export function ExclusionsPanel({ question, assets, onChange }: {
  question: Question; assets: Assets; onChange: (next: Question) => void;
}) {
  const exclusions = exclusionsOf(question);
  return <section className="xp-exclusions" aria-label="Exclusions">
    <header className="xp-exclusions-head">
      <span className="xp-exclusions-title"><Ban size={13} aria-hidden />Exclusions <b>({exclusions.length}/{MAX_EXCLUSIONS})</b></span>
      {exclusions.length > 0 && <button type="button" className="xp-exclusions-clear" onClick={() => onChange(clearExclusions(question))}>Clear all</button>}
    </header>
    {exclusions.length > 0 ? <ul className="xp-exclusions-list">{exclusions.map(term => {
      const name = termName(term, assets);
      const unit = term.kind === "unit";
      const cost = unit ? assets.champion_costs[term.id] : undefined;
      const table = unit ? assets.champions : term.kind === "item" ? assets.items : assets.traits;
      const scope = unit ? "Excluded from board"
        : term.kind === "item" && term.on_unit ? `Excluded on ${assetName(term.on_unit, assets.champions[term.on_unit])}`
          : "Excluded from board";
      return <li key={termKey(term)} className="xp-exclusion-row">
        <span className="xp-exclusion-art" data-cost={cost}>
          <Art id={term.id} asset={table[term.id]} />
        </span>
        <span className="xp-exclusion-info">
          <strong data-cost={cost}>{name}</strong>
          <small>{scope}</small>
        </span>
        <Tooltip label={`Remove exclusion ${name}`}>
          <button type="button" className="xp-icon xp-exclusion-x" aria-label={`Remove exclusion ${name}`} onClick={() => onChange(dropTerm(question, term))}><X size={14} aria-hidden /></button>
        </Tooltip>
      </li>;
    })}</ul> : <p className="xp-exclusions-empty">Exclude a unit or item from the ledger rows.</p>}
  </section>;
}

const starText = (step: Step) => `${step.at}${STAR}${step.up ? "+" : ""}`;

function UnitBrief({ term, assets }: { term: UnitTerm; assets: Assets }) {
  return <>
    {term.stars && <span className="xp-brief">{starText(term.stars)}</span>}
    {term.held.length > 0 && <span className="xp-brief-items">{term.held.map((item, index) => <Art key={index} id={item} asset={assets.items[item]} />)}</span>}
    {term.full && term.held.length < SLOTS && <span className="xp-brief">3 items</span>}
  </>;
}

/** A question in one line. Rank and days show where they differ from the question it is compared with. */
export function QuestionLine({ question, against, assets }: { question: Question; against: Question; assets: Assets }) {
  return <span className="xp-line">{question.terms.map(term => <span key={termKey(term)} className="xp-line-term" data-not={term.not || undefined}>
    {term.not && <span className="xp-brief">Without</span>}
    {term.kind !== "level" && <span className="xp-line-art"><Art id={term.id} asset={(term.kind === "unit" ? assets.champions : term.kind === "item" ? assets.items : assets.traits)[term.id]} /></span>}
    <span className="xp-line-name" data-cost={term.kind === "unit" ? assets.champion_costs[term.id] : undefined}>{termName(term, assets)}</span>
    {term.kind === "item" && term.not && term.on_unit && <span className="xp-brief">on {assetName(term.on_unit, assets.champions[term.on_unit])}</span>}
    {term.kind === "unit" && !term.not && <UnitBrief term={term} assets={assets} />}
    {term.kind === "trait" && term.step && !term.not && <span className="xp-brief">{breakpointLabel(term.id, term.step.at, assets)}{term.step.up && "+"}</span>}
    {term.kind === "level" && <span className="xp-brief">{term.step.at}{term.step.up && "+"}</span>}
  </span>)}
    {question.rank !== against.rank && <span className="xp-brief">{TIER_OPTIONS.find(option => option.value === question.rank)?.label}</span>}
    {question.days !== against.days && <span className="xp-brief">{DAY_LABEL[question.days]}</span>}
  </span>;
}

// ---------- Search ----------

function hitNote(hit: Hit, assets: Assets, holder: string | null) {
  if (hit.kind === "unit") return hit.stars ? `${hit.stars}${STAR} unit` : "Unit";
  if (hit.kind === "trait") return "Trait";
  if (hit.kind === "level") return "Player level";
  return hit.on ? `On ${assetName(hit.on, assets.champions[hit.on])}` : holder ? "Anywhere on the board" : "Item";
}

export function ExplorerSearch({ assets, holder, onPick }: { assets: Assets; holder: string | null; onPick: (hit: Hit) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hits = useMemo(() => searchTerms(query, assets, holder), [query, assets, holder]);
  const shown = open && Boolean(query.trim());

  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.altKey || (event.target as Element).closest("input, textarea, [contenteditable]")) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);

  const type = (value: string) => { setQuery(value); setActive(0); setOpen(true); };
  const pick = (hit: Hit) => { type(""); onPick(hit); };
  function onKeyDown(event: ReactKeyboardEvent) {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && shown && hits.length) {
      event.preventDefault();
      setActive(index => (index + step + hits.length) % hits.length);
    } else if (event.key === "Enter" && shown && hits[active]) {
      event.preventDefault();
      pick(hits[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (shown) type(""); else input.current?.blur();
    }
  }

  return <div className="tool-search xp-search">
    <SearchField ref={input} aria-label="Add a condition" aria-keyshortcuts="/" value={query}
      placeholder={holder ? `Add an item to ${assetName(holder, assets.champions[holder])}, or a unit or trait` : "Add a unit, trait or item, like kayle 2"}
      role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={list}
      aria-activedescendant={shown && hits[active] ? `${list}-${active}` : undefined}
      trailing={!query && <kbd>/</kbd>} onClear={() => { type(""); input.current?.focus(); }}
      onChange={event => type(event.target.value)} onKeyDown={onKeyDown} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} />
    {shown && <div className="tool-suggest" onPointerDown={event => event.preventDefault()}>
      <div id={list} role="listbox" aria-label="Conditions">{hits.map((hit, index) => {
        const table = hit.kind === "unit" ? assets.champions : hit.kind === "trait" ? assets.traits : assets.items;
        return <div key={`${hit.kind}${hit.id}${hit.kind === "item" ? hit.on : ""}`} id={`${list}-${index}`} className="tool-suggest-option" role="option" aria-selected={index === active}
          onPointerMove={() => setActive(index)} onClick={() => pick(hit)}>
          {hit.kind === "level" ? <img src={STYLE_ICONS.boost} alt="" /> : <Art id={hit.id} asset={table[hit.id]} />}
          <span className="tool-suggest-copy"><strong>{hit.kind === "trait" && hit.at ? `${breakpointLabel(hit.id, hit.at, assets)} ` : ""}{hit.name}</strong></span>
          <span className="tool-suggest-tab">{hitNote(hit, assets, holder)}</span>
        </div>;
      })}</div>
      {!hits.length && <div className="tool-suggest-empty" role="status">No unit, trait or item with that name in this set.</div>}
    </div>}
  </div>;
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
  const button = (hit: Hit, index: number) => {
    const table = hit.kind === "unit" ? assets.champions : hit.kind === "trait" ? assets.traits : assets.items;
    return <CardTip key={hit.id} label={hit.name} card={cardFor(hit.kind === "level" ? "unit" : hit.kind, hit.id, assets)}>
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
