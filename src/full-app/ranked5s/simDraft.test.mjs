import { test } from "node:test";
import assert from "node:assert/strict";
import { turnLabel } from "../champ-select-model.ts";
import { MASTERY_BADGE, masteryTier } from "./draft.ts";
import { commit, currentTurn, hover, myTurn, newDraft, pickedBy, seatRole, skip, start, tick, toDraft, turnsOf } from "./simDraft.ts";
import { choose, planned } from "./simulatorChoices.ts";
import { inventedScout, withSimulatedMasteries } from "./simulatorEnemies.ts";
import { freeze, NOW } from "./fixtures.mjs";

const config = (extra = {}) => ({ role: "mid", seat: 0, firstPick: true, ...extra });
/** Champions 1, 2, 3 and so on. */
const next = state => state.log.length + 1;
const ticks = (state, count) => Array.from({ length: count }).reduce(current => freeze(tick(current, next)), state);
const table = { enemyCells: [0, 1, 2, 3, 4], planned: seat => 900 + seat };
const begin = extra => ticks(start(newDraft(config(extra))), 5);

test("twenty turns in tournament order, from either side", () => {
  const order = firstPick => turnsOf(config({ firstPick })).map(turn => `${turn.ally ? "a" : "e"}${turn.kind[0]}`).join(" ");
  assert.equal(order(true), "ab eb ab eb ab eb ap ep ep ap ap ep eb ab eb ab ep ap ap ep");
  assert.equal(order(false), "eb ab eb ab eb ab ep ap ap ep ep ap ab eb ab eb ap ep ep ap");
  for (let seat = 0; seat < 5; seat++) {
    assert.deepEqual(turnsOf(config({ seat })).filter(turn => turn.mine).map(turn => turn.kind).sort(), ["ban", "pick"]);
  }
});

test("planning takes five seconds, others act after three", () => {
  const planning = start(newDraft(config({ seat: 1 })));
  assert.equal(ticks(planning, 4).phase, "planning");
  const drafting = ticks(planning, 5);
  assert.deepEqual([drafting.phase, drafting.left], ["draft", 30]);
  assert.equal(ticks(drafting, 2).log.length, 0);
  assert.equal(ticks(drafting, 3).log.length, 1);
  assert.equal(ticks(drafting, 6).log.length, 2);
});

test("your turn lasts thirty seconds and then takes your hover", () => {
  const mine = begin();
  assert.equal(myTurn(mine).kind, "ban");
  const hovered = hover(mine, 77);
  assert.equal(hovered.banHover, 77);
  assert.equal(ticks(hovered, 29).log.length, 0);
  assert.deepEqual(ticks(hovered, 30).log, [77]);
  assert.deepEqual(ticks(mine, 30).log, [1], "without a hover something free is taken");
  const pick = hover(skip(commit(mine, 50), next), 88);
  assert.equal(myTurn(pick).kind, "pick");
  assert.equal(pickedBy(ticks(pick, 30), true, 0), 88);
});

test("a champion is taken once, and a lost hover is cleared", () => {
  const state = hover(begin({ seat: 1 }), 66);
  const banned = commit(state, 66);
  assert.equal(banned.hover, 0);
  assert.equal(commit(banned, 66), banned);
  assert.equal(hover(banned, 66), banned);
});

test("skip plays up to your turn, then to the end, and finalizing lasts sixty seconds", () => {
  const atBan = skip(newDraft(config({ seat: 4, firstPick: false })), next);
  assert.equal(atBan.log.length, 14, "the last ban of the second side");
  assert.equal(skip(atBan, next), atBan);
  const atPick = skip(commit(atBan, 500), next);
  assert.equal(atPick.log.length, 19, "the very last pick");
  const done = commit(atPick, 501);
  assert.deepEqual([done.phase, done.left, currentTurn(done)], ["final", 60, null]);
  assert.equal(ticks(done, 61).left, 0);
});

test("the payload has League's shape: turns, seats, hovers and your turn", () => {
  const state = hover(begin({ seat: 2 }), 42);
  const draft = toDraft(commit(commit(state, 10), 11), table, 710);
  assert.deepEqual([draft.queueId, draft.localCellId, draft.turns.length], [710, 7, 20]);
  assert.deepEqual([draft.bans, draft.allyBans, draft.enemyBans], [[10, 11], [10], [11]]);
  assert.equal(draft.turns.findIndex(turn => turn.inProgress), 2);
  assert.ok(draft.turns.every(turn => turn.ally === turn.cellId >= 5));
  assert.deepEqual(draft.allies.map(member => member.hoverId), [900, 901, 42, 903, 904]);
  assert.deepEqual(draft.enemies.map(member => member.hoverId), [0, 0, 0, 0, 0]);
  assert.equal("banTurn" in draft, false);
  assert.equal(turnLabel(draft), "Your team bans");
  const mine = toDraft(skip(state, next), table, 710);
  assert.equal(mine.banTurn, 0);
  assert.equal(mine.canLock, false);
  assert.equal(turnLabel(mine), "Your ban");
  assert.deepEqual(toDraft(state, { ...table, enemyCells: [5, 6, 7, 8, 9] }, 710).allies.map(member => member.cellId), [0, 1, 2, 3, 4]);
});

test("a locked pick is no hover, and your team has every role once", () => {
  const state = skip(commit(skip(newDraft(config()), next), 70), next);
  const draft = toDraft(commit(state, 71), table, 710);
  const me = draft.allies.find(member => member.local);
  assert.deepEqual([me.championId, me.locked, me.hoverId], [71, true, 0]);
  for (const role of ["top", "support"]) assert.equal(new Set([0, 1, 2, 3, 4].map(seat => seatRole(config({ role, seat: 3 }), seat))).size, 5);
});

const tiers = Object.fromEntries(["top", "jungle", "mid", "adc", "support"].map((role, r) =>
  [role, [1, 2, 3].map(n => ({ championId: r * 10 + n, pickPct: 10 - n, banPct: n, games: 100, winPct: 50 }))]));
const world = extra => ({ tiers, enemies: inventedScout(NOW).enemies, champions: Array.from({ length: 60 }, (_, i) => 500 + i), ...extra });

test("enemies lock the recorded champion while it is free, else one of their own", () => {
  const recorded = world({ enemies: inventedScout(NOW).enemies.map((enemy, i) => ({ ...enemy, championId: 300 + i })) });
  const turn = { ally: false, seat: 1, kind: "pick", mine: false };
  assert.equal(choose(newDraft(config()), turn, recorded), 301);
  assert.equal(choose({ ...newDraft(config()), log: [301] }, turn, recorded), 61, "their most played champion");
  assert.notEqual(choose(newDraft(config()), { ...turn, kind: "ban" }, recorded), 301, "they keep their own pick open");
});

test("a whole draft never repeats a champion and leaves your hover alone", () => {
  for (const firstPick of [true, false]) for (let seat = 0; seat < 5; seat++) {
    const pick = (state, turn) => choose(state, turn, world());
    let state = hover(newDraft(config({ seat, firstPick })), 21);
    while (state.phase !== "final") {
      state = skip(state, pick);
      if (myTurn(state)) state = commit(state, myTurn(state).kind === "pick" ? 21 : pick(state, myTurn(state)));
    }
    assert.equal(new Set(state.log).size, 20);
    assert.equal(pickedBy(state, true, seat), 21);
  }
});

test("teammates plan different champions and none of them yours", () => {
  const state = { ...newDraft(config()), hover: 1 };
  const plans = [1, 2, 3, 4].map(seat => planned(state, world(), seat));
  assert.equal(new Set(plans).size, 4);
  assert.ok(!plans.includes(1));
});

test("simulated enemies carry mastery badges across every tier plus unbadged picks", () => {
  const scout = inventedScout(NOW);
  const all = scout.enemies.flatMap(enemy => enemy.masteries);
  const badged = all.filter(entry => entry.points >= MASTERY_BADGE);
  assert.deepEqual([...new Set(badged.map(entry => masteryTier(entry.points)))].sort(), ["", "is-mastery-apex", "is-mastery-high", "is-mastery-mid"]);
  assert.ok(all.some(entry => entry.points < MASTERY_BADGE), "leaves some simulated picks without a badge");
  for (const enemy of scout.enemies) {
    const played = new Set(enemy.games.map(game => game.championId));
    assert.ok(enemy.masteries.every(entry => played.has(entry.championId)), "simulated mastery stays on champions the player played");
  }
});

test("withSimulatedMasteries fills fixtures that lack masteries and keeps recorded ones", () => {
  const base = inventedScout(NOW);
  const bare = {
    ...base,
    enemies: base.enemies.map((enemy, i) => (i === 4
      ? { ...enemy, games: [], topChampions: [{ championId: 412, games: 9, wins: 5 }], masteries: [] }
      : { ...enemy, masteries: [] })),
  };
  const filled = withSimulatedMasteries(bare);
  assert.ok(filled.enemies.every(enemy => enemy.masteries.length > 0));
  assert.deepEqual(filled.enemies[4].masteries.map(entry => entry.championId), [412]);
  const recorded = { ...bare, enemies: bare.enemies.map((enemy, i) => (i === 0 ? { ...enemy, masteries: [{ championId: 59, points: 77_000 }] } : enemy)) };
  assert.equal(withSimulatedMasteries(recorded), recorded, "fixtures with real masteries are untouched");
});
