import { test } from "node:test";
import assert from "node:assert/strict";
import { banList, freezeBans } from "./bans.ts";
import { DAY, enemy, freeze, game, games, NOW, ROLES } from "./fixtures.mjs";

const certain = role => Object.fromEntries(ROLES.map(r => [r, Number(r === role)]));
const rank = (tier, division = "I", lp = 0) => ({ tier, division, lp });
const list = (enemies, odds, extra = {}) =>
  banList(freeze({ enemies, odds, locks: {}, bans: [], locked: [], allyHovers: [], secondPhase: false, now: NOW, ...extra }));
const ids = rows => rows.map(row => row.championId);
const one = (champions, extra) => [enemy("a", champions.flatMap(([id, n, more]) => games(n, "mid", id, more)), extra)];
const mid = { a: certain("mid") };

test("more played champions rank higher and fewer than five games is not a threat", () => {
  assert.deepEqual(ids(list(one([[1, 6], [2, 12], [3, 4]]), mid)), [2, 1]);
});

test("better win rates, recent and Ranked 5s games and better players rank higher", () => {
  assert.deepEqual(ids(list(one([[1, 8, { win: false }], [2, 8]]), mid)), [2, 1]);
  assert.deepEqual(ids(list(one([[1, 8, { at: NOW - 60 * DAY }], [2, 8]]), mid)), [2, 1]);
  assert.deepEqual(ids(list(one([[1, 8, { queue: "flex" }], [2, 8]]), mid)), [2, 1]);
  const two = [enemy("a", games(8, "mid", 1), { solo: rank("GOLD") }), enemy("b", games(8, "top", 2), { solo: rank("SILVER"), flex: rank("MASTER", "I", 300) })];
  assert.deepEqual(ids(list(two, { a: certain("mid"), b: certain("top") })), [2, 1]);
});

test("a likelier role makes its champions rank higher and an unlikely one hides them", () => {
  const both = one([[1, 8]]).map(e => ({ ...e, games: [...e.games, ...games(8, "top", 2)] }));
  assert.deepEqual(ids(list(both, { a: { ...certain("mid"), mid: 0.3, top: 0.7 } })), [2, 1]);
  assert.deepEqual(ids(list(both, { a: { ...certain("mid"), mid: 0.96, top: 0.04 } })), [1]);
});

test("games older than the season do not count", () => {
  assert.deepEqual(ids(list(one([[1, 8, { at: NOW - 200 * DAY }]]), mid)), []);
});

test("row data carries contributors, games and win rates, null when unknown", () => {
  const history = [...games(6, "mid", 1), ...games(2, "mid", 1, { win: false }), game("mid", 1, { win: null })];
  const [row] = list([enemy("a", history, { solo: rank("GOLD") })], mid);
  assert.ok(row.score > 0);
  assert.deepEqual({ ...row, score: 0 }, {
    championId: 1, contributors: [{ puuid: "a", role: "mid", probability: 1, games: 9, winRate: 0.75 }],
    games: 9, winRate: 0.75, strong: true, comfort: true, score: 0,
  });
  const [unknown] = list(one([[1, 6, { win: null }]]), mid);
  assert.equal(unknown.winRate, null);
  assert.equal(unknown.contributors[0].winRate, null);
});

test("a flex champion is one row with every player who plays it", () => {
  const rows = list([enemy("a", games(8, "mid", 1)), enemy("b", games(10, "top", 1))], { a: certain("mid"), b: certain("top") });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].contributors.map(c => [c.puuid, c.role, c.games]).sort(), [["a", "mid", 8], ["b", "top", 10]]);
  assert.equal(rows[0].games, 18);
});

test("banned and locked champions and locked players are left out", () => {
  const team = one([[1, 8], [2, 8], [3, 8]]);
  assert.deepEqual(ids(list(team, mid, { bans: [1], locked: [2] })), [3]);
  assert.deepEqual(ids(list(team, mid, { locks: { a: 9 } })), []);
});

test("champions your team hovers are left out", () => {
  assert.deepEqual(ids(list(one([[1, 8], [2, 8]]), mid, { allyHovers: [1, 0] })), [2]);
});

// Four weaker one-tricks outscore the strongest player's spread pool.
const weakRoles = ["top", "jungle", "adc", "support"];
const crownTeam = {
  enemies: [
    ...weakRoles.map((role, i) => enemy(`w${i}`, games(20, role, 10 + i), { solo: rank("DIAMOND", "IV") })),
    enemy("s", [1, 2, 3].flatMap(id => games(6, "mid", id, { win: false })), { solo: rank("DIAMOND", "III") }),
  ],
  odds: { ...Object.fromEntries(weakRoles.map((role, i) => [`w${i}`, certain(role)])), s: certain("mid") },
};

test("the first three hold a crown even when it scores lower", () => {
  const rows = list(crownTeam.enemies, crownTeam.odds);
  assert.deepEqual(rows.slice(0, 4).map(row => row.strong), [false, false, true, false]);
  assert.ok(rows[0].comfort && rows[3].score > rows[2].score, "the crown was moved up");
});

test("the first three hold a target even when it scores lower", () => {
  const strong = enemy("s", [1, 2, 3].flatMap(id => games(7, "mid", id)), { solo: rank("CHALLENGER", "I", 1500) });
  const comfort = enemy("c", games(5, "top", 9, { win: false, queue: "normal" }), { solo: rank("IRON", "IV") });
  const rows = list([strong, comfort], { s: certain("mid"), c: { ...certain("top"), top: 0.3 } });
  assert.deepEqual(rows.map(row => row.comfort), [false, false, true, false]);
  assert.ok(rows[0].strong && rows[3].score > rows[2].score, "the target was moved up");
});

test("crown means the strongest player only, and nobody when all are unranked", () => {
  for (const row of list(crownTeam.enemies, crownTeam.odds)) assert.equal(row.strong, row.contributors[0].puuid === "s");
  assert.equal(list(one([[1, 8]]), mid)[0].strong, false);
});

test("the second ban phase adds weight to what is left of a pool", () => {
  // Player a lost everything but champion 1; player b still has a choice of three.
  const narrow = enemy("a", [...games(8, "mid", 1), ...games(12, "mid", 2), ...games(12, "mid", 3)]);
  const wide = enemy("b", [4, 5, 6].flatMap(id => games(9, "top", id)));
  const odds = { a: certain("mid"), b: certain("top") }, bans = [2, 3];
  assert.equal(list([narrow, wide], odds, { bans })[0].championId, 4);
  const [first] = list([narrow, wide], odds, { bans, secondPhase: true });
  assert.deepEqual([first.championId, first.comfort], [1, true]);
});

test("at most eight rows", () => {
  assert.equal(list(one(Array.from({ length: 12 }, (_, i) => [i + 1, 6])), mid).length, 8);
});

test("the card's season total is not added to the games already known", () => {
  const top = n => [{ championId: 1, games: n, wins: n / 2 }];
  assert.equal(list(one([[1, 6]], { topChampions: top(6) }), mid)[0].games, 6);
  assert.equal(list(one([[1, 6]], { topChampions: top(40) }), mid)[0].games, 40);
  const [row] = list(one([], { topChampions: top(40) }), mid);
  assert.deepEqual([row.games, row.winRate], [40, 0.5]);
});

test("mastery fills gaps after real rows and breaks ties", () => {
  const masteries = [{ championId: 7, points: 900_000 }, { championId: 8, points: 1_000 }, { championId: 2, points: 300_000 }];
  const rows = list(one([[1, 6], [2, 6]], { masteries }), mid);
  assert.deepEqual(ids(rows), [2, 1, 7]);
  assert.deepEqual([rows[2].score, rows[2].games, rows[2].winRate, rows[2].strong, rows[2].comfort], [0, 0, null, false, false]);
  assert.deepEqual(ids(list(one([[1, 6]], { masteries }), mid, { bans: [7], allyHovers: [2] })), [1]);
});

test("no enemies, no odds and empty or broken histories give no NaN", () => {
  assert.deepEqual(list([], {}), []);
  assert.deepEqual(list([enemy("a")], mid), []);
  assert.deepEqual(list(one([[1, 9]]), {}), []);
  assert.deepEqual(list(one([[1, 9]]), { a: Object.fromEntries(ROLES.map(role => [role, 0])) }), []);
  const rows = list([enemy("a", games(9, "", 1), { solo: rank("UNKNOWN"), topChampions: [{ championId: 1, games: NaN, wins: NaN }] })], mid);
  assert.ok(rows[0].score > 0);
});

test("freezeBans keeps the order with fresh numbers, drops unavailable rows and fills from the end", () => {
  const row = (championId, score) => ({ championId, contributors: [], games: 0, winRate: null, strong: false, comfort: false, score });
  const previous = freeze([row(1, 3), row(2, 2), row(3, 1)]), next = freeze([row(3, 9), row(1, 8), row(4, 7), row(5, 6)]);
  assert.deepEqual(freezeBans(previous, next, [2, 5]).map(r => [r.championId, r.score]), [[1, 8], [3, 9], [4, 7]]);
  assert.deepEqual(ids(freezeBans([], next, [])), [3, 1, 4, 5]);
  assert.deepEqual(ids(freezeBans(previous, [], [])), [1, 2, 3]);
});
