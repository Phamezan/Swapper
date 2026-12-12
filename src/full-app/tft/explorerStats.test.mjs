import assert from "node:assert/strict";
import test from "node:test";
import { compare, MIN_GAMES, rankRows, summarize, verdict } from "./explorerStats.ts";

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
