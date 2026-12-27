import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { answerForKey, answersAgree, itemUse, itemUseQuestion, loadingAnswer, loadingTotals, requestKey, suggestedUnitFilters, totalRequest, viewRequest, type ItemUse, type Question, type Request, type UnitTerm, type View } from "./explorerQuery";
import type { Places } from "./explorerStats";
import { emptyExplorerMemory, rememberedExplorer, type ExplorerAnswer, type ExplorerFailureState } from "./explorerMemory";

export type { ExplorerAnswer, ExplorerFailure } from "./explorerMemory";

export type Reply = {
  rows: { key: string | null; places: Places }[];
  patch: string | null; ranks_used: string | null; fetched_at: number; stale: boolean;
};

// The page unmounts when another page opens, like the overlay's tabs. Keep the last
// finished answer so coming back to an unchanged question does not flash loading.
const memory = emptyExplorerMemory();

/** Lets a player click three conditions in a row for one request instead of three. */
const SETTLE_MS = 220;
const SLOW_MS = 3000;

async function ask(request: Request, signal: AbortSignal): Promise<Reply> {
  const id = crypto.randomUUID();
  const cancel = () => void invoke("tft_explorer_cancel", { id }).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try { return await invoke<Reply>("tft_explorer", { id, request }); }
  finally { signal.removeEventListener("abort", cancel); }
}

/** The answer to a question, asked once it settles. The last answer stays while the next one loads. */
export function useExplorer(question: Question, view: View, subject: string, remember = true) {
  const request = viewRequest(question, view, subject);
  const key = question.terms.length ? requestKey(request) : "";
  const restored = remember ? rememberedExplorer(memory, key) : emptyExplorerMemory();
  const [answer, setAnswerState] = useState<ExplorerAnswer | null>(restored.answer);
  const [failed, setFailedState] = useState<ExplorerFailureState | null>(restored.failed);
  const [slowKey, setSlowKeyState] = useState(restored.slowKey);
  const [attempt, setAttempt] = useState(0);
  const setAnswer = (next: ExplorerAnswer | null) => { if (remember) memory.answer = next; setAnswerState(next); };
  const setFailed = (next: ExplorerFailureState | null) => { if (remember) memory.failed = next; setFailedState(next); };
  const setSlowKey = (next: string) => { if (remember) memory.slowKey = next; setSlowKeyState(next); };

  useEffect(() => {
    if (!key) { setFailed(null); setAnswer(null); return; }
    if (answer?.key === key) return;
    if (failed?.key === key) return;
    const control = new AbortController();
    const slow = setTimeout(() => setSlowKey(key), SLOW_MS);
    const settle = setTimeout(() => {
      const rowsRequest = view === "teams" ? Promise.resolve(null) : ask(request, control.signal);
      Promise.all([ask(totalRequest(question), control.signal), rowsRequest]).then(([total, rows]) => {
        if (control.signal.aborted) return;
        if (!total.rows[0]) throw "changed";
        if (!answersAgree(total, rows)) throw "mismatch";
        const detail = rows ?? total;
        setFailed(null);
        setAnswer({
          key, question, view, subject, total: total.rows[0].places, rows: detail.rows,
          patch: detail.patch ?? total.patch, ranksUsed: total.ranks_used ?? detail.ranks_used,
          fetchedAt: Math.min(total.fetched_at, detail.fetched_at), stale: total.stale || detail.stale,
        });
      }).catch((error: unknown) => {
        if (control.signal.aborted) return;
        setFailed({ key, kind: error === "refused" || error === "changed" || error === "invalid" || error === "mismatch" ? error : "offline" });
      }).finally(() => clearTimeout(slow));
    }, SETTLE_MS);
    return () => { clearTimeout(settle); clearTimeout(slow); control.abort(); };
    // `key` holds everything the request depends on.
  }, [key, attempt]);

  const failure = failed?.key === key ? failed.kind : null;
  const busy = Boolean(key) && answer?.key !== key && !failure;
  const current = answerForKey(answer, key);
  return {
    answer: current,
    totals: current ?? loadingTotals(answer, question, busy),
    pending: loadingAnswer(answer, key, view, subject, busy),
    failure, busy, slow: busy && slowKey === key,
    retry: () => { setFailed(null); setSlowKey(""); setAttempt(n => n + 1); },
  };
}

/** Suggested filters for any view: the units on the asked boards against how often each is played overall.
 *  Starts from the shown answer, so it never delays it; the usual shares are cached with the other answers. */
export function useSuggestedUnits(answer: ExplorerAnswer | null) {
  const question = answer?.question;
  const key = question?.terms.length ? requestKey(totalRequest(question)) : "";
  const [found, setFound] = useState<{ key: string; units: ReturnType<typeof suggestedUnitFilters> } | null>(null);
  useEffect(() => {
    if (!key || !question || !answer || found?.key === key) return;
    const control = new AbortController();
    const everything = { ...question, terms: [] };
    Promise.all([
      ask(viewRequest(question, "units", ""), control.signal),
      ask(viewRequest(everything, "units", ""), control.signal),
      ask(totalRequest(everything), control.signal),
    ]).then(([units, usual, usualTotal]) => {
      if (control.signal.aborted) return;
      const comparable = answersAgree({ patch: answer.patch, ranks_used: answer.ranksUsed }, units) && usualTotal.rows[0];
      setFound({ key, units: comparable
        ? suggestedUnitFilters({ total: answer.total, rows: units.rows }, { total: usualTotal.rows[0].places, rows: usual.rows }, question) : [] });
    }).catch(() => {
      // Suggestions are extra: the page already reports when MetaTFT does not answer.
      if (!control.signal.aborted) setFound({ key, units: [] });
    });
    return () => control.abort();
    // `key` holds everything the requests depend on.
  }, [key]);
  return found?.key === key ? found.units : [];
}

/** An open item dropdown waits this long for its numbers, then lists by name. */
const ITEM_USE_MS = 4000;

/** How often each item is on this champion, while its dropdown is open. `undefined` is still loading, `null` unknown. */
export function useItemUse(question: Question, unit: UnitTerm, open: boolean): Map<string, ItemUse> | null | undefined {
  const asked = itemUseQuestion(question, unit);
  const request = viewRequest(asked, "items", unit.id);
  const key = requestKey(request);
  const [found, setFound] = useState<{ key: string; use: Map<string, ItemUse> | null } | null>(null);
  useEffect(() => {
    if (!open) return;
    const control = new AbortController();
    const finish = (use: Map<string, ItemUse> | null) => { if (!control.signal.aborted) setFound({ key, use }); };
    // Listed by name once, the grid stays put: moving it under the pointer picks the wrong item.
    const late = setTimeout(() => { finish(null); control.abort(); }, ITEM_USE_MS);
    Promise.all([ask(totalRequest(asked), control.signal), ask(request, control.signal)])
      .then(([total, rows]) => finish(total.rows[0] && answersAgree(total, rows) ? itemUse(asked, unit.id, total.rows[0].places, rows.rows) : null))
      .catch(() => finish(null))
      .finally(() => clearTimeout(late));
    return () => { clearTimeout(late); control.abort(); setFound(null); };
    // `key` holds everything the requests depend on.
  }, [key, open]);
  return found?.key === key ? found.use : undefined;
}
