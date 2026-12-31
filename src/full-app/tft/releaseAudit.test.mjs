import { test } from "node:test";
import { strict as assert } from "node:assert";
import { rollHitChances, rollPoolSize } from "./rollOdds.ts";

test("F2: unlockable 4-cost counts itself in the pool (10.3% vs 11.0%)", () => {
  const basePool = rollPoolSize(130, 10, false);
  const unlockPool = rollPoolSize(130, 10, true);
  assert.equal(basePool, 130);
  assert.equal(unlockPool, 140);
  assert.equal(rollHitChances({ shopChance: 0.3, copies: 10, pool: basePool, owned: 0, taken: 0, slots: 5 })[0], 11.0);
  assert.equal(rollHitChances({ shopChance: 0.3, copies: 10, pool: unlockPool, owned: 0, taken: 0, slots: 5 })[0], 10.3);
});
