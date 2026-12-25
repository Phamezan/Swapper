import { test } from "node:test";
import assert from "node:assert/strict";
import { peakLabel } from "./compsModel.ts";

test("peak label uses the strongest point in the power curve", () => {
  const variation = { power: { early: 30, mid: 90, late: 60 } };
  assert.equal(peakLabel(variation), "Strong mid game");
});
