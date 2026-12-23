/// <reference lib="webworker" />
import {
  makeSmeechSolver,
  type SmeechCatalog,
  type SmeechQuery,
  type SmeechSolvedBoard,
} from "./smeechSolver";

export type SmeechAltKey = "swaps" | "emblems" | "filters";
export type SmeechAltQuery = { key: SmeechAltKey; query: SmeechQuery };

export type SmeechWorkerRequest =
  | { type: "init"; assets: SmeechCatalog }
  | { type: "solve"; seq: number; query: SmeechQuery; alts: SmeechAltQuery[] };

export type SmeechWorkerResponse =
  | { type: "progress"; seq: number; boards: SmeechSolvedBoard[] }
  | { type: "result"; seq: number; boards: SmeechSolvedBoard[]; altsPending: boolean }
  | { type: "alt"; seq: number; key: SmeechAltKey; board: SmeechSolvedBoard | null; altsDone: boolean };

let solve: ReturnType<typeof makeSmeechSolver> | null = null;

self.onmessage = (event: MessageEvent<SmeechWorkerRequest>) => {
  const message = event.data;
  if (message.type === "init") {
    solve = makeSmeechSolver(message.assets);
    return;
  }
  if (!solve) return;
  const { seq, query, alts } = message;
  let lastPost = 0;
  const result = solve(query, boards => {
    const now = performance.now();
    if (!lastPost || now - lastPost > 90) {
      lastPost = now;
      self.postMessage({ type: "progress", seq, boards } satisfies SmeechWorkerResponse);
    }
  });
  const hasAlts = result.boards.length === 0 && alts.length > 0;
  self.postMessage({
    type: "result",
    seq,
    boards: result.boards,
    altsPending: hasAlts,
  } satisfies SmeechWorkerResponse);

  if (hasAlts) {
    alts.forEach((alt, index) => {
      const board = solve!({ ...alt.query, top: 1 }).boards[0] ?? null;
      self.postMessage({
        type: "alt",
        seq,
        key: alt.key,
        board,
        altsDone: index === alts.length - 1,
      } satisfies SmeechWorkerResponse);
    });
  }
};
