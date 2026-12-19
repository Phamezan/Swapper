import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ExternalLink } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { PageHeader } from "../ui/PageHeader";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { AnswerRows, Compare, Headline, RowFilter, type Saved } from "./TftExplorerAnswer";
import { TftExplorerTeams } from "./TftExplorerTeams";
import { ExclusionsPanel, ExplorerSearch, ExplorerStart, ItemTargetRow, TermCard, termKey, termName } from "./TftExplorerQuestion";
import { TftRankPicker } from "./TftRankPicker";
import {
  addItem, addUnit, DAY_LABEL, DAYS, dropHeld, dropTerm, emptyQuestion, hitItemTarget, itemRowIds, itemTypeChoices, levelTerm, patchKey, patchLabel, PATCH_CURRENT, pushHistory, putTerm, rankLabel, rankSelection,
  replaceUnit, requestKey, resolveItemTarget, siteUrl, totalRequest, traitTerm, undoQuestion, viewsFor,
  type Hit, type ItemTarget, type ItemType, type Question, type Term, type UnitTerm, type View,
} from "./explorerQuery";
import { MIN_GAMES, summarize } from "./explorerStats";
import { assetName, dataAge, SOURCE_ICONS, type Assets } from "./model";
import { useExplorer, type ExplorerFailure } from "./useExplorer";
import { useExplorerPatches } from "./useExplorerPatches";
import { useRankCounts } from "./useRankCounts";
import "./tft-explorer.css";

const VIEW_LABEL: Record<View, string> = {
  builds: "Builds", items: "Single items", holders: "Holders", units: "Units", traits: "Traits", levels: "Levels", teams: "Teams",
};
const FAILED: Record<ExplorerFailure, string> = {
  offline: "MetaTFT didn't answer. It may be down, or you are offline.",
  refused: "MetaTFT refused the question. Its explorer may be closed to other apps for now.",
  changed: "MetaTFT answered in a form Swapper can't read. Its explorer has probably changed.",
  invalid: "Swapper couldn't put this question to MetaTFT. Remove a condition and try again.",
  mismatch: "Stats sources disagree on patch or rank; try again shortly.",
};

type Focus = { kind: "unit" | "item"; id: string };
type Memory = { question: Question; focus: Focus | null; target: ItemTarget | null; view: View; history: Question[] };
// The question survives a look at another page. It ends with the session, like the patch data behind it.
let memory: Memory = { question: emptyQuestion, focus: null, target: null, view: "builds", history: [] };

const savedKey = (question: Question) => requestKey(totalRequest(question));
const answerPatch = (question: Question, patch: string | null) => patch ?? (question.patch !== PATCH_CURRENT ? patchLabel(question.patch) : null);
const isPicked = (terms: Term[], focus: Focus | null): Focus | null =>
  focus && terms.some(term => term.kind === focus.kind && term.id === focus.id && !term.not) ? focus : null;
const fallbackFocus = (question: Question): Focus | null => {
  const found = [...question.terms].reverse().find(term => (term.kind === "unit" || term.kind === "item") && !term.not);
  return found ? { kind: found.kind as Focus["kind"], id: found.id } : null;
};

export function TftExplorer({ assets, assetsFailed }: { assets: Assets | null; assetsFailed: boolean }) {
  const [state, setState] = useState(memory);
  const [trail, setTrail] = useState<{ now: Saved | null; before: Saved | null }>({ now: null, before: null });
  const [rowFilter, setRowFilter] = useState("");
  const [itemType, setItemType] = useState<ItemType>("All");
  const { question, focus, history } = state;
  const subject = focus ? question.terms.find(term => term.kind === focus.kind && term.id === focus.id) : undefined;
  const views = viewsFor(subject);
  const view = views.includes(state.view) ? state.view : views[0];
  const { answer, pending, failure, busy, slow, retry } = useExplorer(question, view, subject?.id ?? "");
  const rankCounts = useRankCounts(question.patch, question.days);
  const { patches, loading: patchesLoading } = useExplorerPatches();

  useEffect(() => { memory = state; }, [state]);
  useEffect(() => { setRowFilter(""); setItemType("All"); }, [view, subject?.id]);
  useEffect(() => {
    if (!answer) return;
    const now = { key: savedKey(answer.question), question: answer.question, places: answer.total, patch: answerPatch(answer.question, answer.patch) };
    setTrail(last => last.now?.key === now.key ? { ...last, now } : { now, before: last.now });
  }, [answer]);

  function change(next: Question, focused?: Focus | null, target?: ItemTarget | null | "keep") {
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
  }

  function undoLast() {
    setState(last => {
      const undone = undoQuestion(last.history);
      if (!undone) return last;
      const next = undone.question;
      const active = isPicked(next.terms, last.focus) ?? fallbackFocus(next);
      const views = viewsFor(active ? next.terms.find(term => term.kind === active.kind && term.id === active.id) : undefined);
      const lastTargetId = last.target?.kind === "unit" ? last.target.id : null;
      const target = lastTargetId != null && !next.terms.some(term => term.kind === "unit" && !term.not && term.id === lastTargetId) ? null : last.target;
      return { ...last, question: next, focus: active, target, history: undone.history, view: views.includes(last.view) ? last.view : views[0] ?? "units" };
    });
  }

  function reset() {
    setTrail({ now: null, before: null });
    setState(last => ({
      ...last,
      question: { terms: [], rank: last.question.rank, days: last.question.days, patch: last.question.patch },
      focus: null, target: null, history: [], view: "builds",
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

  const openSite = (url: string) => void invoke("open_guide_source", { url }).catch(() => {});
  const site = siteUrl(question, view);

  if (!assets && assetsFailed) return <Notice tone="error">The unit and item list didn't load. Reopen the page to try again.</Notice>;
  if (!assets) return <Skeleton label="Loading units and items" rows={6} height={48} />;

  const stats = answer && summarize(answer.total);
  const resultAnswer = answer ?? pending;
  const resultStats = answer ? stats : pending ? summarize(pending.total) : null;
  const itemChoices = resultAnswer && resultStats && !failure && view === "items" && subject?.kind === "unit"
    ? itemTypeChoices(itemRowIds(resultAnswer.rows, resultAnswer.question, resultAnswer.subject, rowFilter, assets), assets) : null;
  const activeItemType = itemChoices?.some(choice => choice.key === itemType) ? itemType : "All";
  const reportedRank = answer?.ranksUsed ?? question.rank;
  const pool = rankCounts ? rankSelection(reportedRank).reduce((sum, code) => sum + (rankCounts[code] ?? 0), 0) : 0;
  const share = rankCounts && stats && pool > 0 ? stats.games / pool : null;
  const effectiveTarget = resolveItemTarget(question, focus, state.target);
  const hasUnitTarget = question.terms.some(term => term.kind === "unit" && !term.not);
  const positive = question.terms.filter(term => !term.not);
  let unitIndex = 0;
  const termNodes = positive.map(term => {
    const index = term.kind === "unit" ? unitIndex++ : undefined;
    return <TermCard key={termKey(term)} term={term} question={question} assets={assets}
      selected={focus?.kind === term.kind && focus.id === term.id} unitIndex={index} onSwapUnit={swapUnit}
      onChange={change} onSelect={() => change(question, { kind: term.kind as Focus["kind"], id: term.id })} />;
  });
  // What to take back when nothing matches: the last item in hand, else the last condition.
  const last = question.terms[question.terms.length - 1];
  const item = subject?.kind === "unit" ? subject.held[subject.held.length - 1] : undefined;
  const removeSuggestion = subject && item ? { name: assetName(item, assets.items[item]), next: dropHeld(question, subject.id, (subject as UnitTerm).held.length - 1) }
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
  const sourceLink = <Tooltip label="Numbers from MetaTFT. Opens the same conditions there; set patch, rank and days on their page.">
    <button type="button" className="xp-source" onClick={() => openSite(site)}>
      <img src={SOURCE_ICONS.MetaTFT} alt="MetaTFT" />{shownPatch ? `Patch ${shownPatch}` : "MetaTFT"}<ExternalLink size={14} aria-hidden />
    </button>
  </Tooltip>;

  return <section className="xp" aria-label="Stats explorer">
    <PageHeader title={<><span>Stats explorer</span><small className="xp-page-set">Set 19</small></>}
      actions={<>
        {sourceLink}
        <TftRankPicker value={question.rank} counts={rankCounts} onChange={rank => change({ ...question, rank })} />
        {patchControl}
        <div className="xp-steps" role="group" aria-label="Games from the last">{DAYS.map(days =>
          <button key={days} type="button" aria-pressed={question.days === days} onClick={() => change({ ...question, days })}>{DAY_LABEL[days]}</button>)}</div>
      </>} />

    <div className="xp-body">
      <div className="xp-question">
        <section className="xp-builder-panel" aria-label="Filters">
          <header className="xp-panel-head">
            <b>Filters</b>
            <div className="xp-question-actions">
              {history.length > 0 && <Button variant="ghost" type="button" className="xp-head-button" onClick={undoLast}>Undo</Button>}
              <Button variant="ghost" type="button" className="xp-head-button" disabled={!question.terms.length} onClick={reset}>Reset</Button>
            </div>
          </header>
          <ExplorerSearch assets={assets} holder={effectiveTarget.kind === "unit" ? effectiveTarget.id : null} onPick={add} />
          {termNodes.length > 0 && <ul className="xp-terms" aria-label="Conditions">{termNodes}</ul>}
        </section>
        {(hasUnitTarget || question.terms.length > 0) && <div className="xp-question-meta">
          {hasUnitTarget && <ItemTargetRow question={question} target={effectiveTarget} assets={assets}
            onChange={next => setState(last => ({ ...last, target: next }))} />}
          {question.terms.length > 0 && <ExclusionsPanel question={question} assets={assets} onChange={change} />}
        </div>}
      </div>

      <div className="xp-answer" aria-busy={busy}>
        {!question.terms.length ? <ExplorerStart assets={assets} onPick={add} /> : <>
          {slow && <Notice tone="warn" action={siteButton}>MetaTFT is slow to answer right now.</Notice>}
          {failure && view !== "teams" && <Notice tone="error" action={<span className="xp-actions"><Button variant="outline" type="button" className="xp-button" onClick={retry}>Try again</Button>{siteButton}</span>}>{FAILED[failure]}</Notice>}
          {answer && stats && <Headline places={answer.total} stats={stats} rank={rankLabel(reportedRank)} share={share} pool={pool > 0 ? pool : null} />}
          {answer && trail.now?.key === savedKey(answer.question) && <Compare question={question} now={answer.total} before={trail.before} assets={assets} onOpen={saved => change(saved.question)} />}
          <div className="xp-result-head">
            <ViewTabs views={views} view={view} subject={subject} assets={assets} onView={next => setState(last => ({ ...last, view: next }))} />
            {resultAnswer && resultStats && !failure && view !== "teams" && <RowFilter view={view} value={rowFilter} onChange={setRowFilter}
              itemChoices={itemChoices} itemType={activeItemType} onItemType={setItemType} />}
          </div>
          {view === "teams" ? <TftExplorerTeams assets={assets} question={question} /> : <>
            {failure ? null
              : !resultAnswer ? <Skeleton label="Loading the answer" rows={9} height={44} />
              : <div className="xp-result" data-busy={busy || undefined} data-loading={!answer || undefined}>
                {answer?.stale && <Notice tone="warn" action={siteButton}>MetaTFT didn't answer. These numbers are from {dataAge(answer.fetchedAt)}.</Notice>}
                {answer?.ranksUsed && <Notice tone="warn">Too few games at this rank, so MetaTFT answered for {rankLabel(answer.ranksUsed)}.</Notice>}
                {!answer ? <AnswerRows key={resultAnswer.view + resultAnswer.subject} answer={resultAnswer} assets={assets} onChange={change} filter={rowFilter} itemType={activeItemType} disabled /> : !stats ? <>
                  <EmptyState title="No games match all of this" action={removeSuggestion && <Button variant="outline" type="button" className="xp-button" onClick={() => change(removeSuggestion.next)}>Remove {removeSuggestion.name}</Button>}>
                    Nobody finished a ranked game with this board at this rank in these days.
                  </EmptyState>
                </> : <>
                  {stats.games < MIN_GAMES && <Notice tone="warn">Only {stats.games} {stats.games === 1 ? "game" : "games"} match. That is too few to call anything good or bad. Lower the rank, add days or drop a condition.</Notice>}
                  <AnswerRows key={resultAnswer.view + resultAnswer.subject} answer={resultAnswer} assets={assets} onChange={change} filter={rowFilter} itemType={activeItemType} />
                </>}
              </div>}
          </>}
        </>}
      </div>
    </div>
  </section>;
}

function ViewTabs({ views, view, subject, assets, onView }: { views: View[]; view: View; subject: Term | undefined; assets: Assets; onView: (view: View) => void }) {
  const onKey = (event: ReactKeyboardEvent) => {
    const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!move) return;
    event.preventDefault();
    const index = (views.indexOf(view) + move + views.length) % views.length;
    onView(views[index]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[index]?.focus();
  };
  const own = subject && !subject.not ? termName(subject, assets) : "";
  const label = (item: View): ReactNode => item === "builds" || item === "items" ? <>{VIEW_LABEL[item]}<small>{own}</small></> : VIEW_LABEL[item];
  return <div className="xp-views" role="tablist" aria-label="Look at" onKeyDown={onKey}>{views.map(item =>
    <button key={item} type="button" role="tab" aria-selected={item === view} tabIndex={item === view ? 0 : -1} onClick={() => onView(item)}>{label(item)}</button>)}</div>;
}
