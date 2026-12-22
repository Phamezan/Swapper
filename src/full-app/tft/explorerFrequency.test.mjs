import assert from "node:assert/strict";
import test from "node:test";
import { mostFrequentItems } from "./explorerFrequency.ts";

const item = games => ({ subject: { kind: "item", id: String(games), copy: 1 }, stats: { games } });

test("frequency takes up to twelve item rows from the supplied results without changing their order", () => {
  const rows = Array.from({ length: 14 }, (_, index) => item(index + 1));
  rows.push({ subject: { kind: "unit", id: "unit", copy: 1 }, stats: { games: 100 } });
  const before = [...rows];
  assert.deepEqual(mostFrequentItems(rows), rows.slice(2, 14).reverse());
  assert.deepEqual(rows, before);
  assert.deepEqual(mostFrequentItems([rows[2], rows[0], rows[1]]), [rows[2], rows[1], rows[0]]);
  assert.deepEqual(mostFrequentItems([]), []);
});
