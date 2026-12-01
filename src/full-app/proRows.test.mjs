import { test } from "node:test";
import assert from "node:assert/strict";
import { pageStart, rowsThatFit } from "./proRows.ts";

const fit = extra => rowsThatFit({ space: 400, row: 50, gap: 2, pager: 40, total: 100, hasMore: false, ...extra });

test("a page holds every row that fits above the pager, at least three", () => {
  assert.equal(fit(), 6);
  assert.equal(fit({ space: 40 + 7 * 50 + 6 * 2 }), 7, "an exact fit counts");
  assert.equal(fit({ space: 40 + 7 * 50 + 6 * 2 - 1 }), 6);
  for (const space of [0, -200, 100]) assert.equal(fit({ space }), 3);
});

test("one page needs no pager, so its rows may use the pager's height", () => {
  assert.equal(fit({ total: 7 }), 7);
  assert.equal(fit({ total: 8 }), 6);
  assert.equal(fit({ total: 7, hasMore: true }), 6, "more games may come");
});

test("pages never skip or repeat a game, at any size and after any resize", () => {
  const games = Array.from({ length: 24 }, (_, i) => i);
  for (const rows of [3, 5, 8]) {
    const starts = Array.from({ length: Math.ceil(24 / rows) }, (_, page) => pageStart(page * rows, rows, 24));
    assert.deepEqual(starts.flatMap(start => games.slice(start, start + rows)), games);
  }
  for (const offset of games) for (const rows of [3, 5, 8]) {
    const start = pageStart(offset, rows, 24);
    assert.ok(start % rows === 0 && start <= offset && offset < start + rows, "the first game shown before stays on the page");
  }
  assert.equal(pageStart(20, 5, 4), 0, "a shorter list never leaves an empty page");
  assert.equal(pageStart(0, 5, 0), 0);
});
