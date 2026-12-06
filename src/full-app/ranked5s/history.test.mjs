import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanHistories, playedThere, sortMet } from "./history.ts";
import { DAY, enemy, freeze, game, games, NOW } from "./fixtures.mjs";

const clean = list => cleanHistories([freeze(enemy("a", list))]).get("a");
const at = NOW - DAY;

test("one game from several sources is kept once, from the most trusted", () => {
  const kept = clean([
    game("", 5, { id: "c", at: 0, source: "card", win: false }),
    game("mid", 5, { id: "x", at: at + 120_000, source: "opgg", win: null }),
    game("top", 5, { id: "1", at, source: "client", win: false }),
    game("jungle", 5, { id: "s", at, source: "local", win: null }),
  ]);
  assert.deepEqual(kept.map(({ source, role, win }) => ({ source, role, win })), [{ source: "local", role: "jungle", win: false }]);
});

test("the same id is one game and a less trusted copy fills a missing role", () => {
  const kept = clean([game("", 5, { id: "1", source: "client" }), game("mid", 5, { id: "1", source: "ugg" })]);
  assert.deepEqual(kept.map(({ source, role }) => ({ source, role })), [{ source: "client", role: "mid" }]);
});

test("nearby cross-source matches need the same queue and compatible results", () => {
  const first = game("jungle", 122, { at, source: "opgg", queue: "ranked5s" });
  const flex = game("top", 122, { at, source: "client", queue: "flex" });
  const loss = game("top", 122, { at, source: "client", queue: "ranked5s", win: false });
  assert.equal(clean([first, flex]).length, 2);
  assert.equal(clean([first, loss]).length, 2);
});

test("distinct games stay: other champion, other time, other result, or one source listing both", () => {
  assert.equal(clean([game("mid", 5), game("mid", 6, { source: "client" })]).length, 2);
  assert.equal(clean([game("mid", 5), game("mid", 5, { at: at + 30 * 60_000, source: "client" })]).length, 2);
  assert.equal(clean([game("mid", 5), game("", 5, { at: 0, source: "card", win: false })]).length, 2);
  assert.equal(clean([game("mid", 5), game("mid", 5, { at: at + 60_000 })]).length, 2);
});

test("undated card games each match one known game", () => {
  const card = () => game("", 5, { at: 0, source: "card" });
  assert.equal(clean([...games(2, "mid", 5), card(), card(), card()]).length, 3);
});

test("playedThere lists a role's champions with games and known win rate", () => {
  const e = freeze(enemy("a", [...games(2, "mid", 1), game("mid", 1, { win: false }), game("mid", 2, { win: null }), ...games(4, "top", 3)]));
  assert.deepEqual(playedThere(e, "mid"), [{ championId: 1, games: 3, winRate: 2 / 3 }, { championId: 2, games: 1, winRate: null }]);
  assert.deepEqual(playedThere(e, "adc"), []);
});

test("met games put Ranked 5s first, other ranked by date, normals last", () => {
  const met = (queue, day) => ({ championId: day, role: "", youWon: true, at: NOW - day * DAY, queue });
  const list = freeze([met("normal", 1), met("solo", 3), met("flex", 2), met("ranked5s", 9), met("ranked5s", 8), met("solo", 4)]);
  assert.deepEqual(sortMet(list).map(m => m.championId), [8, 9, 2, 3, 4, 1]);
});
