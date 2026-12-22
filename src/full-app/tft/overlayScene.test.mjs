import { test } from "node:test";
import { strict as assert } from "node:assert";
import { BOARD_UNITS, dealShop, opponentsForRound, PLAN_NAMES, PLAN_UNITS, PLAYER_HEALTH, shopVeilActive, xpLines } from "./overlayScene.ts";

test("a shop roll deals five cards with planned units to mark", () => {
  for (let round = 0; round < 12; round += 1) {
    const shop = dealShop(round);
    assert.equal(shop.length, 5);
    assert.equal(new Set(shop.map(unit => unit.name)).size, 5);
    assert.equal(shop.filter(unit => PLAN_NAMES.has(unit.name)).length, 2);
    assert.ok(shop.every(unit => unit.cost >= 2 && unit.cost <= 5));
  }
  assert.notDeepEqual(dealShop(0).map(unit => unit.name), dealShop(1).map(unit => unit.name));
});

test("the board plans every unit at a distinct hex and the lobby has seven players", () => {
  assert.equal(new Set(BOARD_UNITS.map(unit => unit.name)).size, PLAN_UNITS.length);
  assert.equal(new Set(BOARD_UNITS.map(unit => unit.cell)).size, BOARD_UNITS.length);
  assert.ok(BOARD_UNITS.every(unit => unit.cell >= 0 && unit.cell < 28));
  assert.equal(PLAYER_HEALTH.length, 7);
  assert.ok(PLAYER_HEALTH.every(health => health > 0 && health <= 100));
});

test("opponent plates pick three distinct players and change on a new round", () => {
  for (let round = 0; round < 9; round += 1) {
    const marks = opponentsForRound(round);
    assert.equal(marks.length, 3);
    assert.equal(new Set(marks).size, 3);
    assert.ok(marks.every(seat => seat >= 0 && seat < 7));
    assert.deepEqual([...marks].sort((a, b) => a - b), marks);
    assert.notDeepEqual(marks, opponentsForRound(round + 1));
  }
  assert.deepEqual(opponentsForRound(-1).length, 3);
});

test("XP lines add up and the second line needs enough gold", () => {
  assert.deepEqual(xpLines(52, 28), { cost: 28, gold: 52, left: 24 });
  assert.deepEqual(xpLines(28, 28), { cost: 28, gold: 28, left: 0 });
  assert.deepEqual(xpLines(20, 28), { cost: 28, gold: 20, left: null });
});

test("the shop veil only shows while shop marks are on", () => {
  assert.equal(shopVeilActive(true, true), true);
  assert.equal(shopVeilActive(true, false), false);
  assert.equal(shopVeilActive(false, true), false);
});
