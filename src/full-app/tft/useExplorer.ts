import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { answerForKey, answersAgree, loadingAnswer, requestKey, totalRequest, viewRequest, type Question, type Request, type View } from "./explorerQuery";
import type { Places } from "./explorerStats";

type Reply = {
  rows: { key: string | null; places: Places }[];
  patch: string | null; ranks_used: string | null; fetched_at: number; stale: boolean;
};
export type ExplorerFailure = "offline" | "refused" | "changed" | "invalid" | "mismatch";
export type ExplorerAnswer = {
  key: string; question: Question; view: View; subject: string;
  total: Places; rows: Reply["rows"];
  patch: string | null; ranksUsed: string | null; fetchedAt: number; stale: boolean;
};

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
export function useExplorer(question: Question, view: View, subject: string) {
  const [answer, setAnswer] = useState<ExplorerAnswer | null>(null);
  const [failed, setFailed] = useState<{ key: string; kind: ExplorerFailure } | null>(null);
  const [slowKey, setSlowKey] = useState("");
  const [attempt, setAttempt] = useState(0);
  const request = viewRequest(question, view, subject);
  const key = question.terms.length ? requestKey(request) : "";

  useEffect(() => {
    if (!key) { setAnswer(null); return; }
    if (answer?.key === key) return;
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
  return {
    answer: answerForKey(answer, key),
    pending: loadingAnswer(answer, key, view, subject, busy),
    failure, busy, slow: busy && slowKey === key,
    retry: () => { setFailed(null); setSlowKey(""); setAttempt(n => n + 1); },
  };
}
