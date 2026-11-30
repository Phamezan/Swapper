import { test } from "node:test";
import assert from "node:assert/strict";
import { laneOpponent, pinRole, roleOdds } from "./roles.ts";
import { DAY, enemy, freeze, game, games, NOW, ROLES } from "./fixtures.mjs";

const solve = (enemies, { locks = {}, hovers = {}, pins = {}, roles } = {}) =>
  roleOdds(freeze(enemies), freeze(locks), freeze(hovers), freeze(pins), NOW, roles);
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

test("any number of enemies, bad pins and empty or broken data stay finite", () => {
  for (let n = 0; n <= 6; n++) {
    const team = Array.from({ length: n }, (_, i) => enemy(`p${i}`));
    for (const pins of [{}, { p0: "mid", p1: "mid", p2: "nowhere", ghost: "top" }, Object.fromEntries(team.map(e => [e.puuid, "top"]))]) {
      const odds = solve(team, { pins, locks: { p0: 999, p9: 1 }, hovers: { p1: 998 } });
      assert.equal(Object.keys(odds).length, Math.min(n, 5));
      sumsToOne(odds);
    }
  }
  sumsToOne(solve([enemy("a"), enemy("a")]));
  sumsToOne(solve([enemy("a", [game("", 1, { at: NaN }), game("mid", 1, { at: 0 }), game("mid", 1, { queue: "aram" })], { positionGames: { top: NaN, mid: -3, adc: Infinity } })]));
  close(solve([enemy("a")]).a.top, 0.2);
});

test("a pin is certain and pushes the others out of the role", () => {
  const odds = solve(fillers(ROLES), { pins: { "main-top": "support" } });
  sumsToOne(odds);
  assert.equal(odds["main-top"].support, 1);
  assert.equal(odds["main-top"].top, 0);
  assert.equal(odds["main-support"].support, 0);
});

test("a duplicate pin keeps the later one only", () => {
  const odds = solve(fillers(ROLES), { pins: { "main-top": "mid", "main-adc": "mid" } });
  assert.equal(odds["main-adc"].mid, 1);
  assert.equal(odds["main-top"].mid, 0);
  sumsToOne(odds);
});

test("pinRole takes a role over, moves, toggles off and leaves its input alone", () => {
  const pins = freeze({ a: "mid" });
  assert.deepEqual(pinRole(pins, "b", "mid"), { b: "mid" });
  assert.deepEqual(pinRole(pins, "a", "top"), { a: "top" });
  assert.deepEqual(pinRole(pins, "a", "mid"), {});
  assert.deepEqual(pinRole(pins, "b", "top"), { a: "mid", b: "top" });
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
  assert.equal(laneOpponent(solve([enemy("a")], { pins: { a: "mid" } }), "adc"), null);
});
