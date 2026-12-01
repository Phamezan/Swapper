import { test } from "node:test";
import assert from "node:assert/strict";
import { bestRoles, canBanRow, chanceText, draftFacts, enemyChampions, enemyRoles, heat, isScoutQueue, isSecondPhase, percent, pinsOf, rowOrder, shownRows, sourceNote, unavailableIds } from "./draft.ts";
import { pinRole, roleOdds } from "./roles.ts";
import { NO_SCOUT, onAnswer, onCall, onEvent } from "./scoutState.ts";
import { enemy, freeze, games, NOW, ROLES } from "./fixtures.mjs";

const turn = (id, kind, extra = {}) => ({ id, cellId: id % 10, ally: id % 10 >= 5, kind, championId: 0, completed: false, inProgress: false, ...extra });
const member = (cellId, extra = {}) => ({ cellId, championId: 0, hoverId: 0, position: "", local: false, locked: false, ...extra });
const draft = (extra = {}) => freeze({ queueId: 710, allies: [], enemies: [], bans: [], turns: [], timer: null, ...extra });
const row = championId => ({ championId, contributors: [], games: 0, winRate: null, strong: false, comfort: false, chance: 0 });
const ids = rows => rows.map(entry => entry.championId);
const odds = (top, jungle, mid, adc, support) => ({ top, jungle, mid, adc, support });

test("only queue 710 is scouted", () => {
  assert.deepEqual([710, 420, 440, 450, 700, 0].map(queueId => isScoutQueue(draft({ queueId }))), [true, false, false, false, false, false]);
  assert.equal(isScoutQueue(null), false);
});

test("enemy locks and hovers follow the seat, not the order the players arrived in", () => {
  const facts = draftFacts(draft({ enemies: [member(0, { championId: 11, locked: true }), member(1, { championId: 12, hoverId: 12 }), member(2)] }));
  const { locks, hovers } = enemyChampions(facts, [enemy("c", [], { cellId: 2 }), enemy("b", [], { cellId: 1 }), enemy("a", [], { cellId: 0 })]);
  assert.deepEqual(locks, { c: 0, b: 0, a: 11 });
  assert.deepEqual(hovers, { c: 0, b: 12, a: 0 });
});

test("bans and locks are unavailable; hovers of either team stay listed, your team's cannot be your ban", () => {
  const facts = draftFacts(draft({
    bans: [1], allies: [member(5, { championId: 2, locked: true, hoverId: 0 }), member(6, { championId: 3, hoverId: 3, local: true }), member(7, { hoverId: 4 })],
    enemies: [member(0, { championId: 5, locked: true }), member(1, { championId: 6, hoverId: 6 })],
  }));
  assert.deepEqual(unavailableIds(facts).sort(), [1, 2, 5]);
  assert.deepEqual(facts.allyHovers, [3, 4]);
  assert.deepEqual([3, 4, 6].map(id => canBanRow(id, new Set(facts.allyHovers))), [false, false, true]);
});

test("the second ban phase starts at six completed bans, and the list stops counting picks", () => {
  const facts = done => draftFacts(draft({ turns: [...Array.from({ length: 10 }, (_, i) => turn(i, "ban", { completed: i < done })), turn(10, "pick", { completed: true })] }));
  assert.deepEqual([0, 5, 6, 10].map(done => isSecondPhase(facts(done))), [false, false, true, true]);
  assert.equal(facts(10).bansDone, 10);
});

test("a draft event that only moves the timer leaves the facts unchanged", () => {
  const at = remainingMs => JSON.stringify(draftFacts(draft({ enemies: [member(0)], timer: { phase: "BAN_PICK", remainingMs } })));
  assert.equal(at(30_000), at(29_000));
});

test("the highlight is a player's highest percentage, also where two players share a role", () => {
  assert.deepEqual(bestRoles({ a: odds(0, 0, .55, .45, 0), b: odds(0, 0, .6, .1, .3), c: odds(.98, .02, 0, 0, 0) }), { a: "mid", b: "mid", c: "top" });
});

test("the highlight equals the maximum after every pin", () => {
  const team = [enemy("a", [...games(9, "mid", 1), ...games(6, "adc", 2)]), enemy("b", [...games(7, "mid", 3), ...games(6, "adc", 4)]), enemy("c", games(8, "top", 5))];
  for (const { puuid } of team) for (const role of ROLES) {
    const found = roleOdds(team, {}, {}, pinRole({}, puuid, role), NOW), best = bestRoles(found);
    for (const id of Object.keys(found)) assert.equal(found[id][best[id]], Math.max(...Object.values(found[id])));
    assert.equal(best[puuid], role);
  }
});

test("the list ends once all five enemies have locked", () => {
  const over = locks => draftFacts(draft({ enemies: Array.from({ length: 5 }, (_, i) => member(i, { championId: i + 1, locked: i < locks })) })).enemiesLocked;
  assert.deepEqual([0, 4, 5].map(over), [false, false, true]);
  assert.equal(draftFacts(draft()).enemiesLocked, false);
});

test("cells turn orange at 40% and red at 75%; a chance is never 0% or 100%", () => {
  assert.deepEqual([.05, .399, .4, .749, .75, 1].map(heat), ["", "", "is-warm", "is-warm", "is-hot", "is-hot"]);
  assert.deepEqual([.001, .006, .48, .999].map(chanceText), ["<1%", "1%", "48%", "99%"]);
});

test("rows follow the roles until the first ban turn starts, then stay", () => {
  const first = { a: "mid", b: "top", c: "jungle" }, later = { a: "top", b: "mid", c: "jungle", d: "adc" };
  assert.deepEqual(rowOrder([], first, false), ["b", "c", "a"]);
  assert.deepEqual(rowOrder(["b", "c", "a"], later, false), ["a", "c", "b", "d"]);
  assert.deepEqual(rowOrder(["b", "c", "a"], later, true), ["b", "c", "a", "d"], "a late player goes last");
  assert.deepEqual(rowOrder([], first, true), ["b", "c", "a"], "opened mid-draft");
  const started = turns => draftFacts(draft({ turns })).bansStarted;
  assert.equal(started([turn(0, "ban")]), false);
  assert.equal(started([turn(0, "ban", { inProgress: true })]), true);
  assert.equal(started([turn(10, "pick", { inProgress: true })]), false);
});

test("the list keeps its order on your own ban turn, minus what became unavailable", () => {
  const facts = extra => draftFacts(draft({ bans: [2], ...extra }));
  const before = [row(1), row(2), row(3)], fresh = [row(3), row(4), row(1)];
  assert.deepEqual(ids(shownRows(before, fresh, facts({ banTurn: 0 }))), [1, 3, 4]);
  assert.deepEqual(ids(shownRows(before, fresh, facts({}))), [3, 4, 1]);
  assert.deepEqual(ids(shownRows([], fresh, facts({ banTurn: 0 }))), [3, 4, 1], "nothing to keep yet");
});

test("pins belong to one draft", () => {
  const saved = { gameId: 7, pins: { a: "mid" } };
  assert.deepEqual(pinsOf(saved, 7), { a: "mid" });
  assert.deepEqual(pinsOf(saved, 8), {});
  assert.equal(pinsOf(saved, 8), pinsOf(saved, 9), "a stable empty object, so nothing recomputes");
});

test("only a pin shows 100%", () => {
  assert.deepEqual([percent(0.999, false), percent(1, false), percent(1, true), percent(0.046, false)], [99, 99, 100, 5]);
});

test("the pick suggestions get the matrix's roles", () => {
  const team = [enemy("a", [], { cellId: 0 }), enemy("b", [], { cellId: 1 })];
  const facts = draftFacts(draft({ enemies: [member(0, { championId: 11, locked: true }), member(1)] }));
  assert.deepEqual(enemyRoles(facts, team, { a: odds(0, .04, .36, .6, 0), b: odds(1, 0, 0, 0, 0) }, { a: "adc", b: "top" }),
    [{ championId: 11, locked: true, assignedRole: "adc", roles: [{ role: "adc", weight: .6 }, { role: "mid", weight: .36 }] }]);
});

test("one line names the sources that failed, and nothing is said while all is well", () => {
  const note = sources => sourceNote({ gameId: 1, enemies: [], sources: { card: "ok", opgg: "ok", ugg: "ok", client: "ok", ...sources } });
  assert.equal(note({}), "");
  assert.equal(note({ opgg: "pending" }), "");
  assert.match(note({ opgg: "failed", client: "partial" }), /OP\.GG, match history/);
  assert.match(note({ opgg: "off", ugg: "off" }), /off in Settings/);
});

const scout = (gameId, count, label) => ({ gameId, label, enemies: Array.from({ length: count }, (_, i) => enemy(`p${i}`)), sources: {} });

test("scout events of another game are ignored", () => {
  const state = onAnswer(NO_SCOUT, scout(1, 5, "answer"));
  assert.equal(onEvent(state, scout(2, 5, "other")), state);
  assert.equal(onEvent(state, scout(1, 5, "update")).scout.label, "update");
});

test("an event before the first answer waits for it, and only counts for the same game", () => {
  const early = game => onEvent(onCall(NO_SCOUT), scout(game, 5, "event"));
  assert.equal(early(1).scout, null);
  assert.equal(onAnswer(early(1), scout(1, 5, "answer")).scout.label, "event");
  assert.equal(onAnswer(early(2), scout(1, 5, "answer")).scout.label, "answer");
});

test("an answer that knows more players beats an older update, and a new call forgets earlier ones", () => {
  const state = onEvent(onCall(onAnswer(NO_SCOUT, scout(1, 3, "first"))), scout(1, 3, "old"));
  assert.equal(onAnswer(state, scout(1, 5, "more")).scout.label, "more");
  assert.equal(onAnswer(onCall(state), scout(1, 3, "again")).scout.label, "again");
});
