import assert from "node:assert/strict";
import test from "node:test";
import { ROLL_BUDGETS, rollBudgets, rollHitChances, rollSlots } from "./rollOdds.ts";

test("five roll budgets reuse the hit math with more slots", () => {
  const base = { shopChance: .30, copies: 10, pool: 130, owned: 0, taken: 0 };
  const rows = rollBudgets(base);
  assert.deepEqual(ROLL_BUDGETS, [10, 20, 30, 40, 50]);
  assert.deepEqual(rows.map(row => row.gold), [10, 20, 30, 40, 50]);
  assert.deepEqual(rows.map(row => row.slots), ROLL_BUDGETS.map(rollSlots));
  assert.deepEqual(rows.map(row => row.rolls), [5, 10, 15, 20, 25]);
  assert.deepEqual(rows[0].chances, rollHitChances({ ...base, slots: 25 }));
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i].chances[0] >= rows[i - 1].chances[0]);
    assert.ok(rows[i].chances[1] >= rows[i - 1].chances[1]);
    assert.ok(rows[i].chances[2] >= rows[i - 1].chances[2]);
  }
  assert.ok(rows[0].chances[0] > 0 && rows[0].chances[2] < rows[0].chances[0]);
});

test("owned and other copies out reduce both pool and desired copies", () => {
  const one = rollBudgets({ shopChance: .30, copies: 10, pool: 130, owned: 2, taken: 1 });
  const none = rollBudgets({ shopChance: .30, copies: 10, pool: 130, owned: 0, taken: 0 });
  assert.notDeepEqual(one[0].chances, none[0].chances);
  assert.ok(one[0].chances[1] < none[0].chances[1]);
});
