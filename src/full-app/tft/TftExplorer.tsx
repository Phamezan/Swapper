import { invoke } from "@tauri-apps/api/core";
import { useMemo, useState, useEffect, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Popover } from "radix-ui";
import { Check, ChevronDown, ExternalLink, Plus, RotateCcw, SkipBack } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { PageHeader } from "../ui/PageHeader";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftHoverCard";
import { AnswerRows, Compare, Headline, ItemFamilyChips, type Saved } from "./TftExplorerAnswer";
import { TftExplorerTeams } from "./TftExplorerTeams";
import { ExclusionsPanel, ExplorerSearch, ExplorerStart, FilterTermCard, ItemSubjectCard, termKey, termName, UnitCard } from "./TftExplorerQuestion";
import { TftRankPicker } from "./TftRankPicker";
import {
  addItem, addUnit, DAY_LABEL, DAYS, dropHeld, dropTerm, emptyQuestion, hitItemTarget, isNoise, itemFamilyChoices, itemGroup, itemRowIds, itemTerm, LEVELS, levelTerm, patchKey, patchLabel, PATCH_CURRENT, pushHistory, putTerm, rankLabel, rankSelection,
  replaceUnit, requestKey, resolveItemTarget, rowSubject, siteUrl, suggestedUnitFilters, totalRequest, traitTerm, undoQuestion, viewsFor,
  type Hit, type ItemTarget, type ItemTerm, type ItemType, type LevelTerm, type Question, type UnitTerm, type View,
} from "./explorerQuery";
import { MIN_GAMES, summarize } from "./explorerStats";
import { assetName, dataAge, SOURCE_ICONS, type Assets } from "./model";
import { useExplorer, type ExplorerFailure } from "./useExplorer";
import { useExplorerPatches } from "./useExplorerPatches";
import { useRankCounts } from "./useRankCounts";
import "./tft-explorer.css";

const VIEW_LABEL: Record<View, string> = {
  items: "Items", builds: "Builds", holders: "Holders", units: "Units", traits: "Traits", levels: "Levels", teams: "Teams",
};
const FAILED: Record<ExplorerFailure, string> = {
  offline: "MetaTFT didn't answer. It may be down, or you are offline.",
  refused: "MetaTFT refused the question. Its explorer may be closed to other apps for now.",
  changed: "MetaTFT answered in a form Swapper can't read. Its explorer has probably changed.",
  invalid: "Swapper couldn't put this question to MetaTFT. Remove a condition and try again.",
  mismatch: "Stats sources disagree on patch or rank; try again shortly.",
};
const MIN_GAME_OPTIONS = [10, 20, 50, 100];

type Focus = { kind: "unit" | "item"; id: string };
type Memory = { question: Question; focus: Focus | null; target: ItemTarget | null; view: View; history: Question[] };
// The question survives a look at another page. It ends with the session, like the patch data behind it.
let memory: Memory = { question: emptyQuestion, focus: null, target: null, view: "items", history: [] };

const savedKey = (question: Question) => requestKey(totalRequest(question));
const answerPatch = (question: Question, patch: string | null) => patch ?? (question.patch !== PATCH_CURRENT ? patchLabel(question.patch) : null);
const isPicked = (terms: Term[], focus: Focus | null): Focus | null =>
  focus && terms.some(term => term.kind === focus.kind && term.id === focus.id && !term.not) ? focus : null;
const fallbackFocus = (question: Question): Focus | null => {
  const found = [...question.terms].reverse().find(term => (term.kind === "unit" || term.kind === "item") && !term.not);
  return found ? { kind: found.kind as Focus["kind"], id: found.id } : null;
};

type PickOption = { value: string; label: string };

function MenuPicker({ ariaLabel, value, options, onChange, disabled, popoverClass }: {
  ariaLabel: string; value: string; options: PickOption[]; onChange: (value: string) => void; disabled?: boolean; popoverClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find(option => option.value === value) ?? options[0];
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".xp-menu-option"));
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="xp-pick" disabled={disabled} aria-label={`${ariaLabel}: ${selected?.label ?? value}`}>
      <span>{selected?.label ?? value}</span><ChevronDown size={13} aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className={`fa-picker-popover xp-menu${popoverClass ? ` ${popoverClass}` : ""}`} align="start" sideOffset={6} collisionPadding={12} aria-label={ariaLabel} onKeyDown={move}>
        <div className="xp-menu-list" role="listbox" aria-label={ariaLabel}>
          {options.map(option => {
            const on = option.value === value;
            return <button key={option.value} type="button" role="option" aria-selected={on} className="xp-menu-option"
              onClick={() => { onChange(option.value); setOpen(false); }}>
              <span>{option.label}</span>{on && <Check size={13} aria-hidden />}
            </button>;
          })}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function BoardItemsPicker({ question, assets, onChange }: { question: Question; assets: Assets; onChange: (next: Question) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = question.terms.filter((term): term is ItemTerm => term.kind === "item" && !term.not && term.on_unit == null).map(term => term.id);
  const chosen = new Set(selected);
  const ids = useMemo(() => Object.keys(assets.items)
    .filter(id => itemGroup(id, assets))
    .filter(id => !query.trim() || assetName(id, assets.items[id]).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => assetName(a, assets.items[a]).localeCompare(assetName(b, assets.items[b]))), [assets, query]);
  const label = selected.length === 0 ? "Any" : selected.length === 1 ? assetName(selected[0], assets.items[selected[0]]) : `${selected.length} items`;
  const toggle = (id: string) => {
    const known = question.terms.some(term => term.kind === "item" && term.id === id && !term.not && term.on_unit == null);
    onChange(known ? dropTerm(question, itemTerm(id)) : putTerm(question, itemTerm(id)));
  };
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    <Popover.Trigger className="xp-pick" aria-label={`Board items: ${label}`}>
      <span>{label}</span><ChevronDown size={13} aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="fa-picker-popover xp-board-items" align="start" sideOffset={6} collisionPadding={12} aria-label="Board items">
        <SearchField size="sm" wrapperClassName="fa-picker-search" aria-label="Search items" placeholder="Search items" value={query}
          onChange={event => setQuery(event.target.value)} onClear={() => setQuery("")} />
        <div className="xp-board-items-list" role="listbox" aria-label="Board items" aria-multiselectable="true">
          {ids.map(id => {
            const on = chosen.has(id);
            return <button key={id} type="button" role="option" aria-selected={on} className="xp-menu-option" onClick={() => toggle(id)}>
              <Art id={id} asset={assets.items[id]} /><span>{assetName(id, assets.items[id])}</span>{on && <Check size={13} aria-hidden />}
            </button>;
          })}
          {!ids.length && <p className="fa-picker-label">No items found.</p>}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function ItemHolderPicker({ units, currentId, assets, onPick }: {
  units: UnitTerm[]; currentId: string; assets: Assets; onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = units.find(unit => unit.id === currentId) ?? units[0];
  if (!current) return null;
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".xp-menu-option"));
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  return <div className="xp-tool-group">
    <small>Item holder</small>
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="xp-pick xp-holder-pick" aria-label={`Item holder: ${assetName(current.id, assets.champions[current.id])}`}>
        <span className="xp-pick-art"><Art id={current.id} asset={assets.champions[current.id]} /></span>
        <span>{assetName(current.id, assets.champions[current.id])}</span><ChevronDown size={13} aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="fa-picker-popover xp-menu" align="start" sideOffset={6} collisionPadding={12} aria-label="Item holder" onKeyDown={move}>
          <div className="xp-menu-list" role="listbox" aria-label="Item holder">
            {units.map(unit => {
              const on = unit.id === current.id;
              return <button key={unit.id} type="button" role="option" aria-selected={on} className="xp-menu-option"
                onClick={() => { onPick(unit.id); setOpen(false); }}>
                <span className="xp-pick-art"><Art id={unit.id} asset={assets.champions[unit.id]} /></span>
                <span>{assetName(unit.id, assets.champions[unit.id])}</span>{on && <Check size={13} aria-hidden />}
              </button>;
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}

export function TftExplorer({ assets, assetsFailed }: { assets: Assets | null; assetsFailed: boolean }) {
  const [state, setState] = useState(memory);
  const [trail, setTrail] = useState<{ now: Saved | null; before: Saved | null }>({ now: null, before: null });
  const [rowFilter, setRowFilter] = useState("");
  const [itemType, setItemType] = useState<ItemType>("All");
  const [minGames, setMinGames] = useState(10);
  const [addingFilter, setAddingFilter] = useState(false);
  const { question, focus, history } = state;
  const subject = focus ? question.terms.find(term => term.kind === focus.kind && term.id === focus.id) : undefined;
  const views = viewsFor(subject);
  const view = views.includes(state.view) ? state.view : views[0];
  const { answer, pending, failure, busy, slow, retry } = useExplorer(question, view, subject?.id ?? "");
  const rankCounts = useRankCounts(question.patch, question.days);
  const { patches, loading: patchesLoading } = useExplorerPatches();

  const change = (next: Question, focused?: Focus | null, target?: ItemTarget | null | "keep") => {
    setState(last => {
      const wanted = focused === undefined ? last.focus : focused;
      const known = isPicked(next.terms, wanted) ?? (focused === undefined ? isPicked(next.terms, last.focus) : null);
      const active = known ?? fallbackFocus(next);
      const moved = focused && focused !== null && (last.focus?.kind !== focused.kind || last.focus.id !== focused.id);
      let nextTarget = target === undefined || target === "keep" ? last.target : target;
      const nextTargetId = nextTarget?.kind === "unit" ? nextTarget.id : null;
      if (nextTargetId != null && !next.terms.some(term => term.kind === "unit" && !term.not && term.id === nextTargetId)) nextTarget = null;
      const nextViews = viewsFor(active ? next.terms.find(term => term.kind === active.kind && term.id === active.id) : undefined);
      let nextView = last.view;
      if (moved && nextView !== "teams") nextView = nextViews[0] ?? "units";
      if (!nextViews.includes(nextView)) nextView = nextViews[0] ?? "units";
      const nextHistory = next !== last.question ? pushHistory(last.history, last.question) : last.history;
      return { ...last, question: next, focus: active, target: nextTarget, view: nextView, history: nextHistory };
    });
  };

  function undoLast() {
    setState(last => {
      const undone = undoQuestion(last.history);
      if (!undone) return last;
      const next = undone.question;
      const active = isPicked(next.terms, last.focus) ?? fallbackFocus(next);
      const nextViews = viewsFor(active ? next.terms.find(term => term.kind === active.kind && term.id === active.id) : undefined);
      const lastTargetId = last.target?.kind === "unit" ? last.target.id : null;
      const target = lastTargetId != null && !next.terms.some(term => term.kind === "unit" && !term.not && term.id === lastTargetId) ? null : last.target;
      return { ...last, question: next, focus: active, target, history: undone.history, view: nextViews.includes(last.view) ? last.view : nextViews[0] ?? "units" };
    });
  }

  function reset() {
    setTrail({ now: null, before: null });
    setState(last => ({
      ...last,
      question: { terms: [], rank: last.question.rank, days: last.question.days, patch: last.question.patch },
      focus: null, target: null, history: [], view: "items",
    }));
  }

  function add(hit: Hit) {
    if (hit.kind === "unit") {
      return change(addUnit(question, hit.id, hit.stars), subject?.kind === "unit" ? undefined : { kind: "unit", id: hit.id });
    }
    if (hit.kind === "trait") return change(putTerm(question, traitTerm(hit.id, hit.at)));
    if (hit.kind === "level") return change(putTerm(question, levelTerm(hit.at)));
    const target = hitItemTarget(hit) ?? { kind: "any" };
    if (target.kind === "unit") return change(addItem(question, hit.id, target), target);
    return change(addItem(question, hit.id, target), { kind: "item", id: hit.id });
  }

  function swapUnit(index: number, id: string) {
    const next = replaceUnit(question, index, id);
    if (next !== question) change(next, { kind: "unit", id });
  }

  function choosePatch(patch: string) {
    if (patch && question.patch !== patch) change({ ...question, patch });
  }

  function focusUnit(id: string) {
    setState(last => ({ ...last, focus: { kind: "unit", id } }));
  }

  const openSite = (url: string) => void invoke("open_guide_source", { url }).catch(() => {});
  const site = siteUrl(question, view);

  if (!assets && assetsFailed) return <Notice tone="error">The unit and item list didn't load. Reopen the page to try again.</Notice>;
  if (!assets) return <Skeleton label="Loading units and items" rows={6} height={48} />;

  const stats = answer && summarize(answer.total);
  const resultAnswer = answer ?? pending;
  const resultStats = answer ? stats : pending ? summarize(pending.total) : null;
  const reportedRank = answer?.ranksUsed ?? question.rank;
  const pool = rankCounts ? rankSelection(reportedRank).reduce((sum, code) => sum + (rankCounts[code] ?? 0), 0) : 0;
  const share = rankCounts && stats && pool > 0 ? stats.games / pool : null;
  const effectiveTarget = resolveItemTarget(question, focus, state.target);
  const positives = question.terms.filter(term => !term.not);
  const subjectTerm = subject && !subject.not ? subject : undefined;
  const subjectKey = subjectTerm ? termKey(subjectTerm) : "";
  const filterTerms = positives.filter(term => termKey(term) !== subjectKey);
  const positiveUnits = question.terms.filter((term): term is UnitTerm => term.kind === "unit" && !term.not);
  const levelFilter = question.terms.find((term): term is LevelTerm => term.kind === "level");

  useEffect(() => { memory = state; }, [state]);
  useEffect(() => { setRowFilter(""); setItemType("All"); setAddingFilter(false); }, [view, subject?.id]);
  useEffect(() => {
    if (!answer) return;
    const now = { key: savedKey(answer.question), question: answer.question, places: answer.total, patch: answerPatch(answer.question, answer.patch) };
    setTrail(lastTrail => lastTrail.now?.key === now.key ? { ...lastTrail, now } : { now, before: lastTrail.now });
  }, [answer]);

  const familyChoices = (() => {
    if (!resultAnswer || !resultStats || failure || (view !== "items" && view !== "builds")) return null;
    const list = resultAnswer;
    const ids = view === "items"
      ? itemRowIds(list.rows, list.question, list.subject, rowFilter, assets)
      : list.rows.flatMap(row => {
        const parsed = rowSubject("builds", row.key);
        return parsed?.kind === "build" && !isNoise(list.question, "builds", list.subject, parsed) ? parsed.items : [];
      });
    return itemFamilyChoices(ids, assets);
  })();

  const unitCandidates = view === "units" && answer ? answer.rows.flatMap(row => {
    const parsed = rowSubject("units", row.key);
    if (!parsed || parsed.kind !== "unit" || parsed.copy !== 1 || isNoise(question, "units", "", parsed)) return [];
    const rowStats = summarize(row.places);
    return rowStats ? [{ id: parsed.id, games: rowStats.games }] : [];
  }) : [];
  const suggestions = view === "units" && answer ? suggestedUnitFilters(unitCandidates, answer.question) : [];

  // What to take back when nothing matches: the last item in hand, else the last condition.
  const last = question.terms[question.terms.length - 1];
  const item = subject?.kind === "unit" ? subject.held[subject.held.length - 1] : undefined;
  const removeSuggestion = subject && subject.kind === "unit" && item
    ? { name: assetName(item, assets.items[item]), next: dropHeld(question, subject.id, subject.held.length - 1) }
    : last && { name: termName(last, assets), next: dropTerm(question, last) };
  const siteButton = <Button variant="outline" type="button" className="xp-button" onClick={() => openSite(site)}>Open MetaTFT <ExternalLink size={14} /></Button>;
  const currentInfo = patches?.[0] ?? null;
  const previous = patches?.[1] ?? null;
  const currentLabel = currentInfo ? patchLabel(patchKey(currentInfo)) : null;
  const previousLabel = previous ? patchLabel(patchKey(previous)) : null;
  const previousKey = previous ? patchKey(previous) : "";
  const previousPatch = question.patch !== PATCH_CURRENT;
  const shownPatch = (answer?.question.patch === question.patch ? answerPatch(answer.question, answer.patch) : null)
    ?? (previousPatch ? patchLabel(question.patch) : null);
  const patchControl = currentLabel ?
    <div className="xp-steps xp-patch-steps" role="group" aria-label="Patch" aria-busy={patchesLoading || undefined}>
      <button type="button" aria-pressed={!previousPatch} disabled={patchesLoading} onClick={() => choosePatch(PATCH_CURRENT)}>{currentLabel}</button>
      {previousLabel
        ? <button type="button" aria-pressed={previousPatch} disabled={patchesLoading} onClick={() => choosePatch(previousKey)}>{previousLabel}</button>
        : <button type="button" disabled aria-hidden="true"><span className="xp-step-skeleton" /></button>}
    </div>
    : patchesLoading
      ? <div className="xp-steps xp-patch-steps" role="group" aria-label="Patch" aria-busy="true">
        <button type="button" disabled aria-hidden="true"><span className="xp-step-skeleton" /></button>
        <button type="button" disabled aria-hidden="true"><span className="xp-step-skeleton" /></button>
      </div>
      : null;

  const clearFilters = () => {
    let next = question;
    for (const term of filterTerms) next = dropTerm(next, term);
    if (next !== question) change(next);
  };

  const searchLabel = view === "items" ? "Search items" : view === "builds" ? "Search builds" : "Search rows";

  return <section className="xp" aria-label="Stats explorer">
    <PageHeader title={<><span>Stats explorer</span><small className="xp-page-set">Set 19</small></>}
      actions={<>
        <Button variant="ghost" type="button" className="xp-head-button" disabled={!history.length} onClick={undoLast}><SkipBack size={14} aria-hidden />Undo</Button>
        <Button variant="ghost" type="button" className="xp-head-button" disabled={!question.terms.length} onClick={reset}><RotateCcw size={14} aria-hidden />Reset</Button>
      </>} />

    <div className="xp-globals" role="group" aria-label="Global filters">
      <div className="xp-global-cell">
        <small>Rank</small>
        <TftRankPicker value={question.rank} counts={rankCounts} onChange={rank => change({ ...question, rank })} />
      </div>
      <div className="xp-global-cell">
        <small>Patch</small>
        {patchControl}
      </div>
      <div className="xp-global-cell">
        <small>Board level</small>
        <MenuPicker ariaLabel="Board level" value={levelFilter ? String(levelFilter.step.at) : "any"}
          options={[{ value: "any", label: "Any" }, ...LEVELS.map(level => ({ value: String(level), label: `Level ${level}` }))]}
          onChange={value => {
            if (value === "any") { if (levelFilter) change(dropTerm(question, levelFilter)); return; }
            change(putTerm(question, levelTerm(Number(value))));
          }} />
      </div>
      <div className="xp-global-cell">
        <small>Board items</small>
        <BoardItemsPicker question={question} assets={assets} onChange={change} />
      </div>
      <div className="xp-global-cell">
        <small>Date</small>
        <div className="xp-steps" role="group" aria-label="Games from the last">{DAYS.map(days =>
          <button key={days} type="button" aria-pressed={question.days === days} onClick={() => change({ ...question, days })}>{DAY_LABEL[days]}</button>)}</div>
      </div>
    </div>

    <div className="xp-body">
      <aside className="xp-filters" aria-label="Filters">
        <section className="xp-block">
          <div className="xp-block-head">
            <h2>Filters</h2>
            <button type="button" className="xp-clear" disabled={!question.terms.length} onClick={reset}>Clear all</button>
          </div>
          {subjectTerm?.kind === "unit" && <UnitCard term={subjectTerm} question={question} assets={assets} variant="subject"
            selected unitIndex={positiveUnits.findIndex(unit => unit.id === subjectTerm.id)} onSwapUnit={swapUnit} onChange={change} />}
          {subjectTerm?.kind === "item" && <ItemSubjectCard term={subjectTerm} question={question} assets={assets} onChange={change} />}
          {!subjectTerm && <p className="xp-filters-empty">Pick a unit or item to start.</p>}
        </section>

        <section className="xp-block" aria-label="Filter #2">
          <div className="xp-block-head">
            <b>Filter #2</b>
            <button type="button" className="xp-clear" disabled={!filterTerms.length} onClick={clearFilters}>Clear all</button>
          </div>
          {filterTerms.length > 0 && <div className="xp-filters-list">{filterTerms.map(term => {
            const isUnit = term.kind === "unit";
            const index = isUnit ? positiveUnits.findIndex(unit => unit.id === term.id) : undefined;
            return <FilterTermCard key={termKey(term)} term={term} question={question} assets={assets}
              selected={focus?.kind === term.kind && focus.id === term.id} unitIndex={index} onSwapUnit={isUnit ? swapUnit : undefined}
              onSelect={term.kind === "unit" || term.kind === "item" ? () => change(question, { kind: term.kind as Focus["kind"], id: term.id }) : undefined}
              onChange={change} />;
          })}</div>}
          {addingFilter && <ExplorerSearch assets={assets} holder={effectiveTarget.kind === "unit" ? effectiveTarget.id : null}
            onPick={hit => { add(hit); setAddingFilter(false); }} />}
          <button type="button" className="xp-add-term" aria-expanded={addingFilter} disabled={false} onClick={() => setAddingFilter(open => !open)}><Plus size={14} aria-hidden />Add filter</button>
        </section>

        <ExclusionsPanel question={question} assets={assets} holder={effectiveTarget.kind === "unit" ? effectiveTarget.id : null} onChange={change} />

        {view === "units" && answer && suggestions.length > 0 && <section className="xp-block" aria-label="Suggested filters">
          <div className="xp-block-head"><small>Suggested filters</small></div>
          <div className="xp-suggest-list">{suggestions.map(id => {
            const name = assetName(id, assets.champions[id]);
            return <button key={id} type="button" className="xp-suggest" onClick={() => change(addUnit(question, id))}>
              <span className="xp-suggest-art"><Art id={id} asset={assets.champions[id]} /></span>
              <span>{name}</span>
              <Plus size={14} aria-hidden />
            </button>;
          })}</div>
        </section>}
      </aside>

      <div className="xp-results">
        <div className="xp-answer" aria-busy={busy || undefined}>
          {!question.terms.length ? <ExplorerStart assets={assets} onPick={add} /> : <>
            {slow && <Notice tone="warn" action={siteButton}>MetaTFT is slow to answer right now.</Notice>}
            {failure && view !== "teams" && <Notice tone="error" action={<span className="xp-actions"><Button variant="outline" type="button" className="xp-button" onClick={retry}>Try again</Button>{siteButton}</span>}>{FAILED[failure]}</Notice>}
            {answer && stats && <Headline places={answer.total} stats={stats} rank={rankLabel(reportedRank)} share={share} pool={pool > 0 ? pool : null} />}
            {answer && trail.now?.key === savedKey(answer.question) && <Compare question={question} now={answer.total} before={trail.before} assets={assets} onOpen={saved => change(saved.question)} />}

            <div className="xp-tabs" role="tablist" aria-label="Look at"><ViewTabs views={views} view={view} onView={next => setState(lastState => ({ ...lastState, view: next }))} /></div>

            {resultAnswer && resultStats && !failure && view !== "teams" && <div className="xp-toolbar">
              {(view === "items" || view === "builds") && positiveUnits.length > 0 && <ItemHolderPicker units={positiveUnits}
                currentId={subject?.kind === "unit" ? subject.id : positiveUnits[0].id} assets={assets} onPick={focusUnit} />}
              <span className="xp-toolbar-spacer" />
              <div className="xp-tool-group">
                <small>Min games</small>
                <MenuPicker ariaLabel="Min games" value={String(minGames)} options={MIN_GAME_OPTIONS.map(value => ({ value: String(value), label: String(value) }))}
                  onChange={value => setMinGames(Number(value))} />
              </div>
              <SearchField size="sm" wrapperClassName="xp-row-search" aria-label={searchLabel} placeholder={searchLabel} value={rowFilter}
                onChange={event => setRowFilter(event.target.value)} onClear={() => setRowFilter("")} />
            </div>}

            {familyChoices && <ItemFamilyChips choices={familyChoices} value={itemType} onChange={setItemType} assets={assets} />}

            {view === "teams" ? <TftExplorerTeams assets={assets} question={question} /> : <>
              {failure ? null
                : !resultAnswer ? <Skeleton label="Loading the answer" rows={9} height={44} />
                : <div className="xp-result" data-busy={busy || undefined} data-loading={!answer || undefined}>
                  {answer?.stale && <Notice tone="warn" action={siteButton}>MetaTFT didn't answer. These numbers are from {dataAge(answer.fetchedAt)}.</Notice>}
                  {answer?.ranksUsed && <Notice tone="warn">Too few games at this rank, so MetaTFT answered for {rankLabel(answer.ranksUsed)}.</Notice>}
                  {!answer ? <AnswerRows key={resultAnswer.view + resultAnswer.subject} answer={resultAnswer} assets={assets} onChange={change} filter={rowFilter} itemType={itemType} minGames={minGames} disabled /> : !stats ? <>
                    <EmptyState title="No games match all of this" action={removeSuggestion && <Button variant="outline" type="button" className="xp-button" onClick={() => change(removeSuggestion.next)}>Remove {removeSuggestion.name}</Button>}>
                      Nobody finished a ranked game with this board at this rank in these days.
                    </EmptyState>
                  </> : <>
                    {stats.games < MIN_GAMES && <Notice tone="warn">Only {stats.games} {stats.games === 1 ? "game" : "games"} match. That is too few to call anything good or bad. Lower the rank, add days or drop a condition.</Notice>}
                    <AnswerRows key={resultAnswer.view + resultAnswer.subject} answer={resultAnswer} assets={assets} onChange={change} filter={rowFilter} itemType={itemType} minGames={minGames} />
                  </>}
                  {resultAnswer && resultStats && !failure && <div className="xp-foot">
                    <Tooltip label="Numbers from MetaTFT. Opens the same conditions there; set patch, rank and days on their page.">
                      <button type="button" className="xp-foot-source" onClick={() => openSite(site)}>
                        <img src={SOURCE_ICONS.MetaTFT} alt="" />MetaTFT{shownPatch ? ` · Patch ${shownPatch}` : ""}<ExternalLink size={12} aria-hidden />
                      </button>
                    </Tooltip>
                    <span>Bars relative to the most frequent result</span>
                  </div>}
                </div>}
            </>}
          </>}
        </div>
      </div>
    </div>
  </section>;
}

function ViewTabs({ views, view, onView }: { views: View[]; view: View; onView: (view: View) => void }) {
  const onKey = (event: ReactKeyboardEvent) => {
    const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!move) return;
    event.preventDefault();
    const index = (views.indexOf(view) + move + views.length) % views.length;
    onView(views[index]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[index]?.focus();
  };
  return <>{views.map(item =>
    <button key={item} type="button" role="tab" aria-selected={item === view} tabIndex={item === view ? 0 : -1} onClick={() => onView(item)}>{VIEW_LABEL[item]}</button>)}</>;
}
