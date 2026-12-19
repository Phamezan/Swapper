import assert from "node:assert/strict";
import test from "node:test";
import { compare, defaultSortAscending, frequencyShare, inlineRows, MIN_GAMES, PAGE, pagedRows, placeTone, rankRows, sortRows, splitRow, summarize, toggleSort, verdict, withoutPlaces } from "./explorerStats.ts";

const times = (places, factor) => places.map(count => count * factor);
const even = [1, 1, 1, 1, 1, 1, 1, 1];
const good = [3, 2, 2, 1, 1, 1, 1, 1];
/** 4.38 against 4.5: real, but only with thousands of games. */
const edge = [9, 9, 9, 9, 8, 8, 8, 8];

test("average, top 4 and win come from the eight counts", () => {
  const stats = summarize([4, 3, 2, 1, 0, 0, 0, 10]);
  assert.deepEqual([stats.games, stats.avg, stats.top4, stats.win], [20, 5, .5, .2]);
  assert.equal(summarize([0, 0, 0, 0, 0, 0, 0, 0]), null);
});

test("the likely range narrows with games and stays inside 1 to 8", () => {
  const few = summarize(times(even, 5));
  const many = summarize(times(even, 5000));
  assert.ok(few.high - few.low > 5 * (many.high - many.low));
  const wins = summarize([3, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(wins.low, 1);
  assert.ok(wins.high > 2, "three wins in a row prove little");
});

test("a small sample is never called good or bad", () => {
  const all = summarize(times(even, 1000));
  const wins = count => summarize([count, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(verdict(wins(MIN_GAMES - 1), all), "thin");
  assert.equal(verdict(wins(MIN_GAMES), all), "better");
  assert.equal(verdict(summarize(times(edge, 4)), all), "even");
  assert.equal(verdict(summarize(times(good, 100)), all), "better");
  assert.equal(verdict(summarize([...times(good, 100)].reverse()), all), "worse");
});

test("two answers differ only when both have the games to show it", () => {
  assert.equal(compare(times(good, 500), times(even, 500)).verdict, "better");
  assert.equal(compare(times(even, 500), times(good, 500)).verdict, "worse");
  assert.equal(compare(times(edge, 4), times(even, 40)).verdict, "even");
  assert.equal(compare(times(good, 5), times(even, 500)).verdict, "thin");
  assert.equal(compare([0, 0, 0, 0, 0, 0, 0, 0], even), null);
});

test("the default order puts a proven row above a lucky one, and thin rows apart", () => {
  const row = (name, places) => ({ name, stats: summarize(places) });
  const rows = [row("thin", [30, 0, 0, 0, 0, 0, 0, 0]), row("lucky", times(good, 9)), row("proven", times(good, 900).map((n, i) => i === 7 ? n + 100 : n))];
  const names = list => list.map(item => item.name);
  assert.deepEqual(names(rankRows(rows, "proven").solid), ["proven", "lucky"]);
  assert.deepEqual(names(rankRows(rows, "avg").solid), ["lucky", "proven"]);
  assert.deepEqual(names(rankRows(rows, "avg").thin), ["thin"]);
});

test("place colours follow the overlay's five thresholds", () => {
  assert.deepEqual(
    [3.4, 4.05, 4.06, 4.35, 4.36, 4.64, 4.65, 4.94, 4.95, 5.2].map(placeTone),
    ["better", "better", "good", "good", "neutral", "neutral", "bad", "bad", "worse", "worse"],
  );
});

test("Without subtracts the row from the total, and thin rest stays apart", () => {
  assert.deepEqual(withoutPlaces([10, 20, 30, 40, 50, 60, 70, 80], [1, 2, 3, 4, 5, 6, 7, 8]),
    [9, 18, 27, 36, 45, 54, 63, 72]);
  assert.deepEqual(withoutPlaces([1, 1, 0, 0, 0, 0, 0, 0], [2, 1, 0, 0, 0, 0, 0, 0]), [0, 0, 0, 0, 0, 0, 0, 0]);

  const total = times(even, 1000);
  const row = times(good, 100);
  const split = splitRow(row, total);
  assert.equal(split?.with.games, 1200);
  assert.equal(split?.without?.games, 6800);
  assert.deepEqual(withoutPlaces(total, row), [700, 800, 800, 900, 900, 900, 900, 900]);
  assert.ok(Math.abs((split?.delta ?? 0) - (split.with.avg - split.without.avg)) < 1e-9);
  assert.equal(split?.verdict, "better");

  const smallRest = splitRow([100, 5, 0, 0, 0, 0, 0, 0], [100, 50, 0, 0, 0, 0, 0, 0]);
  assert.equal(smallRest?.without, null);
  assert.equal(smallRest?.delta, null);
  assert.equal(smallRest?.verdict, "even");
  assert.equal(splitRow([0, 0, 0, 0, 0, 0, 0, 0], total), null);
});

test("sorting reverses on Without and Delta, keeping missing values last", () => {
  const total = times([100, 90, 80, 70, 60, 50, 40, 30], 10);
  const row = (name, places) => ({ name, places, stats: summarize(places) });
  const rows = [
    row("best", times([30, 20, 10, 5, 4, 3, 2, 1], 10)),
    row("mid", times([20, 20, 20, 10, 10, 10, 5, 5], 10)),
    row("worst", times([5, 8, 12, 15, 20, 20, 20, 20], 10)),
    row("thin", [5, 5, 0, 0, 0, 0, 0, 0]),
  ];
  const asc = sortRows(rows, total, { key: "delta", ascending: true });
  assert.deepEqual(asc.solid.map(item => item.name), ["best", "mid", "worst"]);
  assert.equal(asc.thin[0].name, "thin");
  const desc = sortRows(rows, total, { key: "delta", ascending: false });
  assert.deepEqual(desc.solid.map(item => item.name), ["worst", "mid", "best"]);
  const without = sortRows(rows, total, { key: "without", ascending: true });
  assert.equal(without.solid[0].name, "worst");
  const withoutDesc = sortRows(rows, total, { key: "without", ascending: false });
  assert.equal(withoutDesc.solid[0].name, "best");
  assert.deepEqual(toggleSort({ key: "delta", ascending: true }, "delta"), { key: "delta", ascending: false });
  assert.deepEqual(toggleSort({ key: "delta", ascending: true }, "games"), { key: "games", ascending: false });
  assert.equal(defaultSortAscending("without"), true);
  assert.equal(defaultSortAscending("share"), false);
});

test("low-confidence rows page and expand on their own", () => {
  const solid = Array.from({ length: 80 }, (_, i) => `solid${i}`);
  const thin = Array.from({ length: 80 }, (_, i) => `thin${i}`);
  assert.equal(PAGE, 40);

  // Both groups: thin stays hidden until opened, then shows all of them even if solid is still paged.
  const bothClosed = pagedRows(solid, thin, false, false);
  assert.deepEqual([bothClosed.solid.length, bothClosed.thin.length], [40, 0]);
  const thinOnlyOpen = pagedRows(solid, thin, false, true);
  assert.deepEqual([thinOnlyOpen.solid.length, thinOnlyOpen.thin.length], [40, 80]);
  const solidAll = pagedRows(solid, thin, true, false);
  assert.deepEqual([solidAll.solid.length, solidAll.thin.length], [80, 0]);

  // Only thin groups: the first page shows, and expanding belongs to the thin group alone.
  const thinOnly = pagedRows([], thin, false, false);
  assert.deepEqual([thinOnly.solid.length, thinOnly.thin.length], [0, 40]);
  assert.equal(pagedRows([], thin, true, false).thin.length, 40);
  const thinExpanded = pagedRows([], thin, false, true);
  assert.deepEqual([thinExpanded.solid.length, thinExpanded.thin.length], [0, 80]);
});

test("frequency bars are relative to the most frequent row", () => {
  assert.equal(frequencyShare(29664, 29664), 1);
  assert.equal(frequencyShare(28225, 29664), 28225 / 29664);
  assert.equal(frequencyShare(0, 100), 0);
  assert.equal(frequencyShare(100, 0), 0);
  assert.equal(frequencyShare(150, 100), 1);
  assert.equal(frequencyShare(-5, 100), 0);
});

test("a selected item type keeps low-sample rows inline in the same paged list", () => {
  const solid = Array.from({ length: 30 }, (_, i) => `solid${i}`);
  const thin = Array.from({ length: 20 }, (_, i) => `thin${i}`);
  const first = inlineRows(solid, thin, false);
  assert.equal(first.length, PAGE);
  assert.deepEqual([first[0], first[29], first[30], first[39]], ["solid0", "solid29", "thin0", "thin9"]);
  assert.equal(inlineRows(solid, thin, true).length, 50);
});
