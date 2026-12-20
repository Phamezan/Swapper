import type { Places } from "./explorerStats.ts";
import type { Question, View } from "./explorerQuery.ts";

export type ExplorerFailure = "offline" | "refused" | "changed" | "invalid" | "mismatch";
export type ExplorerAnswer = {
  key: string; question: Question; view: View; subject: string;
  total: Places; rows: { key: string | null; places: Places }[];
  patch: string | null; ranksUsed: string | null; fetchedAt: number; stale: boolean;
};
export type ExplorerFailureState = { key: string; kind: ExplorerFailure };
export type ExplorerMemory = {
  answer: ExplorerAnswer | null;
  failed: ExplorerFailureState | null;
  slowKey: string;
};

export const emptyExplorerMemory = (): ExplorerMemory => ({ answer: null, failed: null, slowKey: "" });

/** State to restore when the page mounts again. Mirrors sync(false) in
 *  src-tauri/src/overlay/render/tft/stats.rs: keep the finished answer (or failure)
 *  for an unchanged request; an in-flight fetch is dropped and asked again. */
export function rememberedExplorer(memory: ExplorerMemory, key: string): ExplorerMemory {
  return {
    answer: memory.answer?.key === key ? memory.answer : null,
    failed: memory.failed?.key === key ? memory.failed : null,
    slowKey: "",
  };
}
