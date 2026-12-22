import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { levelAddRequest, type LevelAddMeta, type LevelCount } from "./levelAdds";
import type { Question } from "./explorerQuery";

type Reply = {
  rows: { key: string | null; places: number[] }[];
  patch: string | null;
  ranks_used: string | null;
  fetched_at: number;
  stale: boolean;
};
export type LevelRowsState =
  | { status: "loading" }
  | ({ status: "ready"; rows: LevelCount[] } & LevelAddMeta)
  | { status: "error" };

const MAX_ACTIVE = 2;
type Task = { cancelled: boolean; start: (release: () => void) => void };
const queue: Task[] = [];
let active = 0;

function drain() {
  while (active < MAX_ACTIVE && queue.length) {
    const task = queue.shift()!;
    if (task.cancelled) continue;
    active++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active--;
      drain();
    };
    task.start(release);
  }
}

function enqueue(start: Task["start"]) {
  const task: Task = { cancelled: false, start };
  queue.push(task);
  drain();
  return () => { task.cancelled = true; };
}

/** Lazily asks the explorer for level 9 or 10 board additions, at most two requests at a time. */
export function useLevelRows(compId: string, boardUnits: readonly string[], question: Question, level: 9 | 10) {
  const [state, setState] = useState<LevelRowsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const boardKey = boardUnits.join("|");
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    const request = levelAddRequest(question, boardUnits, level);
    const id = crypto.randomUUID();
    let cancelActive: (() => void) | null = null;
    const cancelQueued = enqueue(release => {
      if (!live) { release(); return; }
      cancelActive = () => {
        void invoke("tft_explorer_cancel", { id }).catch(() => {});
        release();
      };
      invoke<Reply>("tft_explorer", { id, request }).then(reply => {
        if (!live) return;
        const rows: LevelCount[] = reply.rows.flatMap(row => row.key
          ? [{ key: row.key, total: row.places.reduce((sum, count) => sum + count, 0) }]
          : []);
        setState({
          status: "ready",
          rows,
          patch: reply.patch,
          ranks_used: reply.ranks_used,
          fetched_at: reply.fetched_at,
          stale: reply.stale,
        });
      }).catch(() => { if (live) setState({ status: "error" }); }).finally(release);
    });
    return () => { live = false; cancelQueued(); cancelActive?.(); };
    // The request depends only on these values; question terms do not affect a board-level query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId, boardKey, question.rank, question.days, question.patch, level, attempt]);
  return { state, retry: () => setAttempt(n => n + 1) };
}
