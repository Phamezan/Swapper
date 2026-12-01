import { test } from "node:test";
import assert from "node:assert/strict";
import { freezeRows, likelyPicks } from "./likely.ts";
import { DAY, enemy, freeze, game, games, NOW, ROLES } from "./fixtures.mjs";

const certain = role => Object.fromEntries(ROLES.map(r => [r, Number(r === role)]));
const rank = (tier, division = "I", lp = 0) => ({ tier, division, lp });
const list = (enemies, odds, extra = {}) =>
  likelyPicks(freeze({ enemies, odds, roles: {}, locks: {}, picked: [], bans: [], locked: [], secondPhase: false, now: NOW, ...extra }));
const ids = rows => rows.map(row => row.championId);
const chanceOf = (rows, id) => rows.find(row => row.championId === id)?.chance;
const one = (champions, extra) => [enemy("a", champions.flatMap(([id, n, more]) => games(n, "mid", id, more)), extra)];
const mid = { a: certain("mid") };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("every champion is listed, also after one game, likeliest first", () => {
  assert.deepEqual(ids(list(one([[1, 1], [2, 12], [3, 4]]), mid)), [2, 3, 1]);
  assert.equal(list(one(Array.from({ length: 70 }, (_, i) => [i + 1, 1])), mid).length, 70);
});

test("a chance is the role's odds times the share of the pool in that role, with room for unseen champions", () => {
  // Ranked 5s games weigh 2, so champion 1 weighs 12 of 16, plus 2 for anything unseen.
  near(chanceOf(list(one([[1, 6], [2, 2]]), mid), 1), 12 / 18);
  const half = { a: { ...certain("mid"), mid: 0.5, top: 0.5 } };
  near(chanceOf(list(one([[1, 6], [2, 2]]), half), 1), 6 / 18);
});

test("within one player all chances over all roles stay below 1, leaving room for champions never seen", () => {
  const odds = { a: { top: 0.5, jungle: 0.125, mid: 0.125, adc: 0.125, support: 0.125 } };
  const history = ROLES.flatMap((role, r) => [1, 2, 3].flatMap(id => games(40, role, r * 2 + id)));
  const rows = list([enemy("a", [...history, ...games(9, "", 50)], { topChampions: [{ championId: 60, games: 500, wins: 250 }], masteries: [{ championId: 70, points: 900_000 }] })], odds);
  const total = rows.reduce((all, row) => all + row.contributors[0].chance, 0);
  assert.ok(total > 0.9 && total < 1, `${total}`);
  for (const row of rows) near(row.chance, row.contributors[0].chance);
  assert.equal(chanceOf(list(one([[1, 1]]), mid), 1), 0.5, "one game never makes a champion certain");
});

test("several players combine to the chance that at least one of them picks it, and every one is named", () => {
  const rows = list([enemy("a", games(8, "mid", 1)), enemy("b", games(3, "top", 1)), enemy("c", games(1, "adc", 1))], { a: certain("mid"), b: certain("top"), c: certain("adc") });
  assert.equal(rows.length, 1);
  near(rows[0].chance, 1 - (1 - 16 / 18) * (1 - 6 / 8) * (1 - 2 / 4));
  assert.deepEqual(rows[0].contributors.map(c => [c.puuid, c.role, c.games]), [["a", "mid", 8], ["b", "top", 3], ["c", "adc", 1]]);
  assert.equal(rows[0].games, 12);
});

test("recent and Ranked 5s games and likelier roles raise a champion", () => {
  assert.deepEqual(ids(list(one([[1, 8, { at: NOW - 60 * DAY }], [2, 8]]), mid)), [2, 1]);
  assert.deepEqual(ids(list(one([[1, 8, { queue: "flex" }], [2, 8]]), mid)), [2, 1]);
  const both = [enemy("a", [...games(8, "mid", 1), ...games(8, "top", 2)])];
  assert.deepEqual(ids(list(both, { a: { ...certain("mid"), mid: 0.3, top: 0.7 } })), [2, 1]);
});

test("the remaining pool shares what a ban frees", () => {
  const team = one([[1, 6], [2, 6], [3, 2]]);
  near(chanceOf(list(team, mid), 2), 12 / 30);
  near(chanceOf(list(team, mid, { bans: [1] }), 2), 12 / 18);
});

test("games older than the season do not count", () => {
  assert.deepEqual(ids(list(one([[1, 8, { at: NOW - 200 * DAY }]]), mid)), []);
});

test("row data carries contributors, games and win rates, null when unknown", () => {
  const history = [...games(6, "mid", 1), ...games(2, "mid", 1, { win: false }), game("mid", 1, { win: null })];
  const [row] = list([enemy("a", history, { solo: rank("GOLD") })], mid);
  const chance = 18 / 20;
  near(row.chance, chance);
  assert.deepEqual({ ...row, chance, contributors: [{ ...row.contributors[0], chance }] }, {
    championId: 1, contributors: [{ puuid: "a", role: "mid", probability: 1, chance, games: 9, winRate: 0.75 }],
    games: 9, winRate: 0.75, strong: true, comfort: true, chance, picked: false,
  });
  assert.equal(list(one([[1, 6, { win: null }]]), mid)[0].winRate, null);
});

test("banned and locked champions and locked players are left out", () => {
  const team = one([[1, 8], [2, 8], [3, 8]]);
  assert.deepEqual(ids(list(team, mid, { bans: [1], locked: [2] })), [3]);
  assert.deepEqual(ids(list([...team, enemy("b", games(3, "top", 9))], { ...mid, b: certain("top") }, { locks: { b: 2 } })), [1, 3], "an enemy lock takes the champion from everyone");
});

test("a locked champion moves to the bottom as picked; when all five are locked only those five are left", () => {
  const team = ROLES.map((role, i) => enemy(role, [...games(4, role, i + 1), ...games(1, role, i + 1, { win: false }), ...games(9, role, i + 11)]));
  const roles = Object.fromEntries(ROLES.map(role => [role, role])), odds = Object.fromEntries(ROLES.map(role => [role, certain(role)]));
  const at = n => {
    const locks = Object.fromEntries(ROLES.map((role, i) => [role, i < n ? i + 1 : 0])), picked = [1, 2, 3, 4, 5].slice(0, n);
    return list(team, odds, { roles, locks, picked, locked: picked });
  };
  const two = at(2);
  assert.deepEqual(two.map(row => row.picked), [...Array(6).fill(false), true, true]);
  assert.deepEqual(ids(two).slice(-2), [1, 2]);
  assert.deepEqual(two.at(-1), { championId: 2, contributors: [{ puuid: "jungle", role: "jungle", probability: 1, chance: 1, games: 5, winRate: 0.8 }], games: 5, winRate: 0.8, strong: false, comfort: false, chance: 1, picked: true });
  assert.deepEqual(at(5).map(row => [row.championId, row.picked]), [1, 2, 3, 4, 5].map(id => [id, true]));
  assert.deepEqual(list([], {}, { picked: [9] }).map(row => [row.championId, row.contributors, row.picked]), [[9, [], true]], "an unknown player's lock");
  const later = freezeRows(two, freeze([...two].reverse()), [1, 2, 13]);
  assert.deepEqual(later.map(row => row.picked), [...Array(5).fill(false), true, true], "also while the order is frozen");
});

test("crown means the strongest player only, and nobody when all are unranked", () => {
  const team = [enemy("w", games(20, "top", 1), { solo: rank("DIAMOND", "IV") }), enemy("s", games(3, "mid", 2), { solo: rank("SILVER"), flex: rank("DIAMOND", "III") })];
  const rows = list(team, { w: certain("top"), s: certain("mid") });
  assert.deepEqual(rows.map(row => [row.championId, row.strong]), [[1, false], [2, true]]);
  assert.equal(list(one([[1, 8]]), mid)[0].strong, false);
});

test("target means a large part of the pool, in the second phase of what is left of it", () => {
  const team = one([[1, 8], [2, 12], [3, 12]]);
  const comfort = extra => list(team, mid, extra).find(row => row.championId === 1).comfort;
  assert.equal(comfort({ bans: [2, 3] }), false);
  assert.equal(comfort({ bans: [2, 3], secondPhase: true }), true);
});

test("the card's season total is not added to the games already known", () => {
  const top = n => [{ championId: 1, games: n, wins: n / 2 }];
  assert.equal(list(one([[1, 6]], { topChampions: top(6) }), mid)[0].games, 6);
  assert.equal(list(one([[1, 6]], { topChampions: top(40) }), mid)[0].games, 40);
  const [row] = list(one([], { topChampions: top(40) }), mid);
  assert.deepEqual([row.games, row.winRate], [40, 0.5]);
  assert.deepEqual(list(one([], { topChampions: top(0) }), mid), []);
});

test("mastery fills gaps after played champions and breaks ties", () => {
  const masteries = [{ championId: 7, points: 900_000 }, { championId: 8, points: 1_000 }, { championId: 2, points: 300_000 }];
  const rows = list(one([[1, 6], [2, 6]], { masteries, solo: rank("GOLD") }), mid);
  assert.deepEqual(ids(rows), [2, 1, 7]);
  assert.ok(rows[2].chance > 0 && rows[2].chance < rows[1].chance);
  assert.deepEqual([rows[2].games, rows[2].winRate, rows[2].strong, rows[2].comfort], [0, null, false, false]);
  assert.deepEqual(ids(list(one([[1, 6]], { masteries }), mid, { bans: [7, 2] })), [1]);
});

test("no enemies, no odds and empty or broken histories give no NaN", () => {
  assert.deepEqual(list([], {}), []);
  assert.deepEqual(list([enemy("a")], mid), []);
  assert.deepEqual(list(one([[1, 9]]), {}), []);
  assert.deepEqual(list(one([[1, 9]]), { a: Object.fromEntries(ROLES.map(role => [role, 0])) }), []);
  const rows = list([enemy("a", games(9, "", 1), { solo: rank("UNKNOWN"), topChampions: [{ championId: 1, games: NaN, wins: NaN }] })], mid);
  assert.ok(rows[0].chance > 0);
});

test("freezeRows keeps the order with fresh numbers, drops unavailable rows and adds new ones last", () => {
  const row = (championId, chance) => ({ championId, contributors: [], games: 0, winRate: null, strong: false, comfort: false, chance, picked: false });
  const previous = freeze([row(1, 0.3), row(2, 0.2), row(3, 0.1)]), next = freeze([row(3, 0.9), row(1, 0.8), row(4, 0.7), row(5, 0.6)]);
  assert.deepEqual(freezeRows(previous, next, [2, 5]).map(r => [r.championId, r.chance]), [[1, 0.8], [3, 0.9], [4, 0.7]]);
  assert.deepEqual(ids(freezeRows([], next, [])), [3, 1, 4, 5]);
  assert.deepEqual(ids(freezeRows(previous, [], [])), [1, 2, 3]);
});
