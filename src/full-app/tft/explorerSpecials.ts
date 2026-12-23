import { itemGroup, type RowSubject } from "./explorerQuery.ts";
import type { Assets } from "./model.ts";

const STRIP_SIZE = 12;

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  return list.map(value => ({ value, order: random() })).sort((a, b) => a.order - b.order).map(({ value }) => value);
}

/** A random pick of artifacts, radiants, emblems and other items you cannot build, taken in turn
 *  from each group so none fills the strip. Built items are left to the table. */
export function pickSpecialItems<T extends { subject: RowSubject }>(rows: readonly T[], assets: Assets, random: () => number = Math.random) {
  type ItemRow = T & { subject: Extract<RowSubject, { kind: "item" }> };
  const groups = new Map<string, ItemRow[]>();
  for (const row of rows) {
    if (row.subject.kind !== "item" || row.subject.copy > 1) continue;
    const group = itemGroup(row.subject.id, assets);
    if (!group || group === "Craftable") continue;
    groups.set(group, [...groups.get(group) ?? [], row as ItemRow]);
  }
  const decks = shuffled([...groups.values()], random).map(rows => shuffled(rows, random));
  const longest = Math.max(0, ...decks.map(deck => deck.length));
  return Array.from({ length: longest }, (_, turn) => decks.flatMap(deck => deck.slice(turn, turn + 1))).flat().slice(0, STRIP_SIZE);
}
