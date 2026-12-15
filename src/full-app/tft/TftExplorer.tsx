import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ExternalLink } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { RankPicker } from "../Picker";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { AnswerRows, Compare, Headline, type Saved } from "./TftExplorerAnswer";
import { ExclusionsPanel, ExplorerSearch, ExplorerStart, TermCard, termKey, termName } from "./TftExplorerQuestion";
import {
  addUnit, DAY_LABEL, DAYS, dropHeld, dropTerm, emptyQuestion, holdItem, itemTerm, levelTerm, pushHistory, putTerm, requestKey, siteUrl, totalRequest, traitTerm, undoQuestion, viewsFor,
  type Hit, type Question, type Term, type UnitTerm, type View,
} from "./explorerQuery";
import { MIN_GAMES, summarize } from "./explorerStats";
import { assetName, dataAge, SOURCE_ICONS, type Assets } from "./model";
import { useExplorer, type ExplorerFailure } from "./useExplorer";
import "./tft-explorer.css";

const VIEW_LABEL: Record<View, string> = { builds: "Builds", items: "Single items", holders: "Holders", units: "Units", traits: "Traits", levels: "Levels" };
const FAILED: Record<ExplorerFailure, string> = {
  offline: "MetaTFT didn’t answer. It may be down, or you are offline.",
  refused: "MetaTFT refused the question. Its explorer may be closed to other apps for now.",
  changed: "MetaTFT answered in a form Swapper can’t read. Its explorer has probably changed.",
  invalid: "Swapper couldn’t put this question to MetaTFT. Remove a condition and try again.",
};

type Focus = { kind: "unit" | "item"; id: string };
type Memory = { question: Question; focus: Focus | null; view: View; kept: Saved[]; history: Question[] };
// The question survives a look at another page. It ends with the session, like the patch data behind it.
let memory: Memory = { question: emptyQuestion, focus: null, view: "builds", kept: [], history: [] };

const savedKey = (question: Question) => requestKey(totalRequest(question));

export function TftExplorer({ assets, assetsFailed }: { assets: Assets | null; assetsFailed: boolean }) {
  const [state, setState] = useState(memory);
  const [trail, setTrail] = useState<{ now: Saved | null; before: Saved | null }>({ now: null, before: null });
  const { question, focus, kept, history } = state;
  const subject = focus ? question.terms.find(term => term.kind === focus.kind && term.id === focus.id) : undefined;
  const views = viewsFor(subject);
  const view = views.includes(state.view) ? state.view : views[0];
  const { answer, failure, busy, slow, retry } = useExplorer(question, view, subject?.id ?? "");

  useEffect(() => { memory = state; }, [state]);
  useEffect(() => {
    if (!answer) { setTrail({ now: null, before: null }); return; }
    const now = { key: savedKey(answer.question), question: answer.question, places: answer.total };
    setTrail(last => last.now?.key === now.key ? { ...last, now } : { now, before: last.now });
  }, [answer]);

  function change(next: Question, focused?: Focus) {
    setState(last => {
      const known = (wanted: Focus | null | undefined) => wanted && next.terms.some(term => term.kind === wanted.kind && term.id === wanted.id && !term.not) ? wanted : null;
      const fallback = [...next.terms].reverse().find(term => (term.kind === "unit" || term.kind === "item") && !term.not);
      const focus = known(focused) ?? known(last.focus) ?? (fallback ? { kind: fallback.kind as Focus["kind"], id: fallback.id } : null);
      // A new subject opens on its own best view; otherwise the player keeps the one they are reading.
      const moved = focused && (last.focus?.kind !== focused.kind || last.focus.id !== focused.id);
      const history = next !== last.question ? pushHistory(last.history, last.question) : last.history;
      return { ...last, question: next, focus, view: moved ? viewsFor(next.terms.find(term => term.kind === focused.kind && term.id === focused.id))[0] : last.view, history };
    });
  }

  function undoLast() {
    setState(last => {
      const undone = undoQuestion(last.history);
      if (!undone) return last;
      const next = undone.question;
      const focus = last.focus && next.terms.some(term => term.kind === last.focus?.kind && term.id === last.focus?.id && !term.not)
        ? last.focus
        : (() => {
          const fallback = [...next.terms].reverse().find(term => (term.kind === "unit" || term.kind === "item") && !term.not);
          return fallback ? { kind: fallback.kind as Focus["kind"], id: fallback.id } : null;
        })();
      const views = viewsFor(focus ? next.terms.find(term => term.kind === focus.kind && term.id === focus.id) : undefined);
      return { ...last, question: next, focus, history: undone.history, view: views.includes(last.view) ? last.view : views[0] };
    });
  }

  function reset() {
    setState(last => ({
      ...last,
      question: { terms: [], rank: last.question.rank, days: last.question.days },
      focus: null,
      history: [],
    }));
  }

  function add(hit: Hit) {
    if (hit.kind === "unit") {
      // Adding a partner to a carry keeps the carry selected.
      return change(addUnit(question, hit.id, hit.stars), subject?.kind === "unit" ? undefined : { kind: "unit", id: hit.id });
    }
    if (hit.kind === "trait") return change(putTerm(question, traitTerm(hit.id, hit.at)));
    if (hit.kind === "level") return change(putTerm(question, levelTerm(hit.at)));
    if (hit.on) return change(holdItem(question, hit.on, hit.id));
    change(putTerm(question, itemTerm(hit.id)), { kind: "item", id: hit.id });
  }

  const keep = (saved: Saved) => setState(last => ({ ...last, kept: last.kept.some(other => other.key === saved.key) ? last.kept : [...last.kept, saved] }));
  const openSite = (url: string) => void invoke("open_guide_source", { url }).catch(() => {});
  const site = siteUrl(question, view);

  if (!assets && assetsFailed) return <Notice tone="error">The unit and item list didn’t load. Reopen Tools to try again.</Notice>;
  if (!assets) return <Skeleton label="Loading units and items" rows={6} height={48} />;

  const stats = answer && summarize(answer.total);
  // What to take back when nothing matches: the last item in hand, else the last condition.
  const last = question.terms[question.terms.length - 1];
  const item = subject?.kind === "unit" ? subject.held[subject.held.length - 1] : undefined;
  const removeSuggestion = subject && item ? { name: assetName(item, assets.items[item]), next: dropHeld(question, subject.id, (subject as UnitTerm).held.length - 1) }
    : last && { name: termName(last, assets), next: dropTerm(question, last) };
  const siteButton = <Button variant="outline" type="button" className="xp-button" onClick={() => openSite(site)}>Open MetaTFT <ExternalLink size={14} /></Button>;
  return <section className="xp" aria-label="Stats explorer">
    <div className="xp-bar">
      <ExplorerSearch assets={assets} holder={subject?.kind === "unit" && subject.held.length < 3 ? subject.id : null} onPick={add} />
      <RankPicker value={question.rank} onChange={rank => change({ ...question, rank })} />
      <div className="xp-steps" role="group" aria-label="Games from the last">{DAYS.map(days =>
        <button key={days} type="button" aria-pressed={question.days === days} onClick={() => change({ ...question, days })}>{DAY_LABEL[days]}</button>)}</div>
      <Tooltip label="Numbers from MetaTFT. Opens the same conditions there; set rank and days on their page.">
        <button type="button" className="xp-source" onClick={() => openSite(site)}>
          <img src={SOURCE_ICONS.MetaTFT} alt="MetaTFT" />{answer?.patch ? `Patch ${answer.patch}` : "MetaTFT"}<ExternalLink size={14} aria-hidden /></button>
      </Tooltip>
    </div>

    {!question.terms.length ? <>
      {history.length > 0 && <div className="xp-toolbar"><div className="xp-tb-group">
        <Button variant="outline" type="button" className="xp-button" onClick={undoLast}>Undo</Button>
      </div></div>}
      <ExplorerStart assets={assets} onPick={add} />
    </> : <div className="xp-body">
      <div className="xp-question">
        <section className="xp-builder-panel" aria-label="Question builder">
          <header className="xp-panel-head"><b>Question builder</b><small>Unit, item, trait, level</small></header>
          <ul className="xp-terms" aria-label="Conditions">{question.terms.filter(term => !term.not).map(term => <TermCard key={termKey(term)} term={term} question={question} assets={assets}
            selected={focus?.kind === term.kind && focus.id === term.id} onChange={change}
            onSelect={() => change(question, { kind: term.kind as Focus["kind"], id: term.id })} />)}</ul>
        </section>
        <ExclusionsPanel question={question} assets={assets} onChange={change} />
      </div>

      <div className="xp-answer" aria-busy={busy}>
        <div className="xp-toolbar">
          <div className="xp-tb-group">
            <Button variant="outline" type="button" className="xp-button" disabled={!history.length} onClick={undoLast}>Undo</Button>
            <Button variant="outline" type="button" className="xp-button" disabled={!question.terms.length} onClick={reset}>Reset</Button>
          </div>
        </div>
        <ViewTabs views={views} view={view} subject={subject} assets={assets} onView={next => setState(last => ({ ...last, view: next }))} />
        <p className="sr-only" role="status">{busy ? "Loading" : stats ? `Average place ${stats.avg.toFixed(2)} over ${stats.games} games` : ""}</p>
        {slow && <Notice tone="warn" action={siteButton}>MetaTFT is slow to answer right now.</Notice>}
        {failure ? <Notice tone="error" action={<span className="xp-actions"><Button variant="outline" type="button" className="xp-button" onClick={retry}>Try again</Button>{siteButton}</span>}>{FAILED[failure]}</Notice>
          : !answer ? <Skeleton label="Loading the answer" rows={9} height={44} />
          : <div className="xp-result" data-busy={busy || undefined}>
            {answer.stale && <Notice tone="warn" action={siteButton}>MetaTFT didn’t answer. These numbers are from {dataAge(answer.fetchedAt)}.</Notice>}
            {answer.ranksUsed && <Notice tone="warn">Too few games at this rank, so MetaTFT answered for {answer.ranksUsed.toLowerCase().replace(/,/g, ", ")}.</Notice>}
            {!stats ? <>
              <Compare question={question} now={answer.total} before={trail.before} kept={kept} assets={assets} onOpen={saved => change(saved.question)} onKeep={keep} onDrop={drop} />
              <EmptyState title="No games match all of this" action={removeSuggestion && <Button variant="outline" type="button" className="xp-button" onClick={() => change(removeSuggestion.next)}>Remove {removeSuggestion.name}</Button>}>
                Nobody finished a ranked game with this board at this rank in these days.</EmptyState>
            </> : <>
              <Headline places={answer.total} stats={stats} kept={kept.some(saved => saved.key === trail.now?.key)} onKeep={() => trail.now && keep(trail.now)} />
              {stats.games < MIN_GAMES && <Notice tone="warn">Only {stats.games} {stats.games === 1 ? "game" : "games"} match. That is too few to call anything good or bad. Lower the rank, add days or drop a condition.</Notice>}
              <Compare question={question} now={answer.total} before={trail.before} kept={kept.filter(saved => saved.key !== trail.now?.key)} assets={assets} onOpen={saved => change(saved.question)} onKeep={keep} onDrop={drop} />
              <AnswerRows key={answer.view + answer.subject} answer={answer} assets={assets} onChange={change} />
            </>}
          </div>}
      </div>
    </div>}
  </section>;

  function drop(saved: Saved) {
    setState(last => ({ ...last, kept: last.kept.filter(other => other.key !== saved.key) }));
  }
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
