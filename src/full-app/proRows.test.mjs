import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPage, fitPage, nextPage, pageStart, previousPage, rowsThatFit } from "./proRows.ts";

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

test("going back keeps the stored page boundary after the row count shrinks", () => {
  const first = clampPage(null, 5, 24, false);
  const second = nextPage(first, 5, 24);
  assert.deepEqual(first, { start: 0, end: 5 });
  assert.deepEqual(second, { start: 5, end: 10 });
  assert.deepEqual(fitPage(second, 4, 24), { start: 5, end: 9 }, "the live page follows the new fit");
  const restored = clampPage(first, 4, 24, false);
  assert.deepEqual(restored, { start: 0, end: 5 }, "a stored page keeps its own end");
  assert.deepEqual(nextPage(restored, 4, 24), { start: 5, end: 9 }, "Next continues from that end, with no overlap or gap");
});

test("a page never advances without a row at the next offset", () => {
  assert.equal(nextPage({ start: 5, end: 9 }, 4, 8), null, "an offset past the known rows has no page");
  assert.equal(nextPage({ start: 5, end: 9 }, 4, 9), null);
  assert.deepEqual(nextPage({ start: 5, end: 9 }, 4, 10), { start: 9, end: 10 });
});

test("all rows fit on one page and the first page follows the fit", () => {
  assert.deepEqual(clampPage({ start: 5, end: 9 }, 4, 24, true), { start: 0, end: 24 });
  assert.deepEqual(clampPage(null, 5, 24, false), { start: 0, end: 5 });
  assert.deepEqual(clampPage({ start: 20, end: 24 }, 5, 24, false), { start: 20, end: 24 });
  assert.deepEqual(previousPage({ start: 9, end: 13 }, 4, 24), { start: 5, end: 9 });
});
