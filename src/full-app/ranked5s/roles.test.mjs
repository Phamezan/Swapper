import { test } from "node:test";
import assert from "node:assert/strict";
import { assignRoles, laneOpponent, roleOdds, roleShares } from "./roles.ts";
import { DAY, enemy, freeze, game, games, NOW, ROLES } from "./fixtures.mjs";

const solve = (enemies, { locks = {}, hovers = {}, roles } = {}) =>
  roleOdds(freeze(enemies), freeze(locks), freeze(hovers), NOW, roles);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const sumsToOne = odds => {
  for (const roles of Object.values(odds)) close(Object.values(roles).reduce((a, b) => a + b, 0), 1);
  if (Object.keys(odds).length === 5) for (const role of ROLES) close(Object.values(odds).reduce((a, roles) => a + roles[role], 0), 1);
};
const fillers = roles => roles.map(role => enemy(`main-${role}`, games(15, role)));

test("five main-role players get their roles and every row and column sums to 1", () => {
  const odds = solve(fillers(ROLES));
  sumsToOne(odds);
  for (const role of ROLES) assert.ok(odds[`main-${role}`][role] > 0.9);
});

test("the joint solve gives the last free role to a player who seldom plays it", () => {
  // Four clear mains, and a fifth with more mid than support games: mid is taken.
  const odds = solve([...fillers(["top", "jungle", "mid", "adc"]), enemy("flex", [...games(10, "mid"), ...games(2, "support")])]);
  sumsToOne(odds);
  assert.ok(odds.flex.support > 0.9, `support was ${odds.flex.support}`);
});

test("any number of enemies, empty or broken data stay finite", () => {
  for (let n = 0; n <= 6; n++) {
    const team = Array.from({ length: n }, (_, i) => enemy(`p${i}`));
    const odds = solve(team, { locks: { p0: 999, p9: 1 }, hovers: { p1: 998 } });
    assert.equal(Object.keys(odds).length, Math.min(n, 5));
    sumsToOne(odds);
  }
  sumsToOne(solve([enemy("a"), enemy("a")]));
  sumsToOne(solve([enemy("a", [game("", 1, { at: NaN }), game("mid", 1, { at: 0 }), game("mid", 1, { queue: "aram" })], { positionGames: { top: NaN, mid: -3, adc: Infinity } })]));
  close(solve([enemy("a")]).a.top, 0.2);
});

test("a raw share is the player's own weighted games: no smoothing, no teammates, summing to 1", () => {
  const shares = list => roleShares(freeze(list), NOW), none = { at: 0 };
  const split = shares([...games(3, "mid", 1, none), ...games(1, "adc", 2, none)]);
  assert.deepEqual(split, { top: 0, jungle: 0, mid: 0.75, adc: 0.25, support: 0 });
  // Saved 3, Ranked 5s 2, Flex 1, Solo 0.5, normal 0.25; a month halves; ARAM-like games without a role do not count.
  const weighed = shares([game("top", 1, { source: "local", at: NOW }), game("jungle", 1, { at: NOW }), game("mid", 1, { queue: "flex", at: NOW }), game("adc", 1, { queue: "solo", at: NOW }),
    game("support", 1, { queue: "normal", at: NOW }), game("", 1, { at: NOW })]);
  ROLES.forEach((role, i) => close(weighed[role], [3, 2, 1, 0.5, 0.25][i] / 6.75));
  close(shares([game("top", 1, { at: NOW }), game("mid", 1, { at: NOW - 30 * DAY })]).top, 2 / 3);
  assert.deepEqual(shares([]), { top: 0, jungle: 0, mid: 0, adc: 0, support: 0 });
});

test("every player gets a role of their own, the assignment with the highest chances", () => {
  const odds = (top, jungle, mid, adc, support) => ({ top, jungle, mid, adc, support });
  // Both are likeliest mid; b loses less by moving to support.
  assert.deepEqual(assignRoles({ a: odds(0, 0, 0.6, 0.4, 0), b: odds(0, 0, 0.55, 0, 0.45) }), { a: "mid", b: "support" });
  assert.equal(new Set(Object.values(assignRoles(solve(fillers(Array(5).fill("mid")).map((e, i) => ({ ...e, puuid: `p${i}` })))))).size, 5);
  assert.deepEqual(assignRoles({}), {});
});

test("evidence order is saved games, Ranked 5s, Flex, Solo, normals; newer beats older", () => {
  const compare = (topGame, midGame) => solve([enemy("a", [game("top", 1, topGame), game("mid", 2, midGame)])]).a;
  const order = [{ source: "local" }, {}, { queue: "flex" }, { queue: "solo" }, { queue: "normal" }, { queue: "normal", at: NOW - 60 * DAY }];
  for (let i = 1; i < order.length; i++) {
    const odds = compare(order[i - 1], order[i]);
    assert.ok(odds.top > odds.mid, JSON.stringify(order[i]));
  }
});

test("games without a role are no evidence", () => {
  close(solve([enemy("a", games(20, ""))]).a.top, 0.2);
});

test("the card's positions are used, lightly, and never count a known game twice", () => {
  assert.ok(solve([enemy("a", [], { positionGames: { mid: 30 } })]).a.mid > 0.8);
  const list = games(8, "mid");
  close(solve([enemy("a", list, { positionGames: { mid: 8 } })]).a.mid, solve([enemy("a", list)]).a.mid);
  assert.ok(solve([enemy("a", games(15, "mid"), { positionGames: { top: 500 } })]).a.mid > 0.6);
});

test("shared games say who took which role when the players' own records do not", () => {
  // Both play top and mid equally; in the games together a was always top and b mid.
  const own = (shared, other) => [...games(6, other), ...Array.from({ length: 6 }, (_, i) => game(shared, 1, { id: `duo${i}` }))];
  const apart = (shared, other) => [...games(6, other), ...games(6, shared)];
  const rest = fillers(["jungle", "adc", "support"]);
  const together = solve([enemy("a", own("top", "mid")), enemy("b", own("mid", "top")), ...rest]);
  const strangers = solve([enemy("a", apart("top", "mid")), enemy("b", apart("mid", "top")), ...rest]);
  assert.ok(together.a.top > strangers.a.top + 0.05, `${together.a.top} vs ${strangers.a.top}`);
  sumsToOne(together);
});

test("a game of all five supports the whole assignment", () => {
  const next = i => ROLES[(i + 1) % 5];
  const team = id => ROLES.map((role, i) => enemy(`p${i}`, [...games(4, role), ...games(3, next(i)), game(role, 1, { id: id(i) })]));
  const together = solve(team(() => "five")), apart = solve(team(i => `alone${i}`));
  sumsToOne(together);
  ROLES.forEach((role, i) => assert.ok(together[`p${i}`][role] > apart[`p${i}`][role]));
});

test("a shared game is recognised across sources with different ids", () => {
  const twice = [game("top", 7, { id: "opaque" }), game("top", 7, { id: "77", at: NOW - DAY + 60_000, source: "client" })];
  const a = enemy("a", [...twice, ...games(2, "mid")]);
  const viaClient = enemy("b", [game("mid", 8, { id: "77", source: "client" }), ...games(2, "top")]);
  const stranger = enemy("b", [game("mid", 8, { id: "other", source: "client" }), ...games(2, "top")]);
  assert.ok(solve([a, viaClient]).a.top > solve([a, stranger]).a.top);
});

test("a lock uses the player's own games on the champion", () => {
  const list = [...games(12, "mid", 1), ...games(6, "support", 2)];
  const before = solve([enemy("a", list)]).a, after = solve([enemy("a", list)], { locks: { a: 2 } }).a;
  assert.ok(before.mid > before.support && after.support > 0.8, `${after.support}`);
});

test("a lock that tells nothing changes nothing", () => {
  const team = [enemy("a", games(5, "mid", 1))];
  close(solve(team, { locks: { a: 2 } }).a.mid, solve(team).a.mid);
});

test("a lock without own games follows the general prior, a hover only a little", () => {
  const team = [enemy("a", games(3, "mid", 1))], roles = { 2: { jungle: 95, top: 5 } };
  const none = solve(team).a.jungle, hover = solve(team, { hovers: { a: 2 }, roles }).a.jungle, lock = solve(team, { locks: { a: 2 }, roles }).a.jungle;
  assert.ok(lock > 0.5 && hover > none && hover < lock - 0.2, `${none} ${hover} ${lock}`);
});

test("the lane opponent is the likeliest enemy, or nobody", () => {
  assert.equal(laneOpponent(solve(fillers(ROLES)), "adc").puuid, "main-adc");
  assert.equal(laneOpponent({}, "adc"), null);
  assert.equal(laneOpponent({ a: { top: 0, jungle: 0, mid: 1, adc: 0, support: 0 } }, "adc"), null);
});
