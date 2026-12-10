import assert from "node:assert/strict";
import test from "node:test";
import { AUGMENT_PATHS, secondTierOdds, thirdTierOdds } from "../src/full-app/tft/augmentOdds.ts";
import { rollHitChances, rollSlots } from "../src/full-app/tft/rollOdds.ts";

test("level 8 four-cost roll odds buy each hit", () => {
  assert.equal(rollSlots(40), 100);
  assert.deepEqual(rollHitChances({
    shopChance: 0.3,
    copies: 10,
    pool: 130,
    owned: 0,
    taken: 0,
    slots: 100,
  }), [90.3, 64.8, 34.5]);
});

test("an empty pool cannot hit", () => {
  assert.deepEqual(rollHitChances({
    shopChance: 0.3, copies: 10, pool: 130, owned: 10, taken: 0, slots: 100,
  }), [0, 0, 0]);
});

test("silver then silver shows 50 gold and 50 prismatic at 4-2", () => {
  assert.deepEqual(secondTierOdds("Silver"), [
    { tier: "Silver", percent: 36 },
    { tier: "Gold", percent: 61 },
    { tier: "Prismatic", percent: 4 },
  ]);
  assert.deepEqual(thirdTierOdds("Silver", "Silver"), [
    { tier: "Gold", percent: 50 },
    { tier: "Prismatic", percent: 50 },
  ]);
});

test("published augment paths sum to 100", () => {
  const total = AUGMENT_PATHS.reduce((sum, path) => sum + Number(path.chance.replace("%", "")), 0);
  assert.ok(Math.abs(total - 100) < 0.02);
  assert.equal(AUGMENT_PATHS.length, 18);
});
