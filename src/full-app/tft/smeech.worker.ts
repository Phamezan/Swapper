/// <reference lib="webworker" />
import {
  makeSmeechSolver,
  type SmeechCatalog,
  type SmeechQuery,
  type SmeechSolvedBoard,
} from "./smeechSolver";

export type SmeechAltQuery = { key: "swaps" | "emblems" | "filters"; query: SmeechQuery };

export type SmeechWorkerRequest =
  | { type: "init"; assets: SmeechCatalog }
  | { type: "solve"; seq: number; query: SmeechQuery; alts: SmeechAltQuery[] };

export type SmeechWorkerResponse = {
  seq: number;
  boards: SmeechSolvedBoard[];
  done: boolean;
  ms?: number;
  nodes?: number;
  alts?: { key: SmeechAltQuery["key"]; board: SmeechSolvedBoard | null }[] | null;
};

let solve: ReturnType<typeof makeSmeechSolver> | null = null;

self.onmessage = (event: MessageEvent<SmeechWorkerRequest>) => {
  const message = event.data;
  if (message.type === "init") {
    solve = makeSmeechSolver(message.assets);
    return;
  }
  if (!solve) return;
  const { seq, query, alts } = message;
  const start = performance.now();
  let lastPost = 0;
  const result = solve(query, (boards, nodes) => {
    const now = performance.now();
    if (!lastPost || now - lastPost > 90) {
      lastPost = now;
      self.postMessage({ seq, boards, done: false, nodes } satisfies SmeechWorkerResponse);
    }
  });
  const ms = performance.now() - start;
  const altResults = result.boards.length
    ? null
    : alts.map(alt => ({
        key: alt.key,
        board: solve!({ ...alt.query, top: 1 }).boards[0] ?? null,
      }));
  self.postMessage({
    seq,
    boards: result.boards,
    done: true,
    ms,
    nodes: result.nodes,
    alts: altResults,
  } satisfies SmeechWorkerResponse);
};
