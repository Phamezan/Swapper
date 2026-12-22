import type { RowSubject } from "./explorerQuery";
import type { Summary } from "./explorerStats";

export function mostFrequentItems<T extends { subject: RowSubject; stats: Summary }>(rows: readonly T[]) {
  const items = rows.filter((row): row is T & { subject: Extract<RowSubject, { kind: "item" }> } => row.subject.kind === "item");
  return items.sort((a, b) => b.stats.games - a.stats.games).slice(0, 12);
}
