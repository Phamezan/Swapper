import { test } from "node:test";
import { strict as assert } from "node:assert";
import { CHEAT_CODE_PATCH, CHEAT_CODE_STAGES } from "./cheatCodeData.ts";
import { TOOLS_PATCH } from "./toolsData.ts";
import {
  CHEAT_CODE_TIER_LABELS, cheatCodeBeats, cheatCodePatchNote, cheatTierRewards, clampCheatTier,
} from "./cheatCodeModel.ts";

test("every Cheat Code step is numbered in order and laid out in beats of four", () => {
  assert.deepEqual(CHEAT_CODE_TIER_LABELS, ["Silver", "Gold", "Prismatic"]);
  for (const stage of CHEAT_CODE_STAGES) {
    for (const { steps } of stage.codes) {
      const beats = cheatCodeBeats(steps);
      assert.equal(beats.length, Math.ceil(steps.length / 4));
      assert.deepEqual(beats.flatMap(beat => beat.steps.map(step => step.number)),
        steps.map((_, index) => index + 1));
      for (const beat of beats) {
        assert.ok(beat.steps.length >= 1 && beat.steps.length <= 4);
        assert.equal(beat.label, `${beat.start + 1}-${beat.start + beat.steps.length}`);
      }
      assert.deepEqual(beats[0].steps.map(step => step.index), steps.slice(0, 4).map((_, i) => i));
    }
  }
  const ten = ["xp", "xp", "roll", "roll", "buy", "sell", "buy", "sell", "xp", "roll"];
  assert.deepEqual(cheatCodeBeats(ten).map(beat => beat.label), ["1-4", "5-8", "9-10"]);
  assert.equal(cheatCodeBeats(ten).at(-1)?.steps.at(-1)?.number, 10);
  assert.deepEqual(CHEAT_CODE_STAGES[3].codes.map(c => c.steps.length), [8, 8]);
  assert.deepEqual(CHEAT_CODE_STAGES[4].codes.map(c => c.steps.length), [8, 8]);
});

test("Cheat Code patch note shows when data lags TOOLS_PATCH", () => {
  assert.equal(cheatCodePatchNote("19.1", "19.2"), "19.1 numbers");
  assert.equal(cheatCodePatchNote("19.2", "19.2"), null);
  assert.equal(CHEAT_CODE_PATCH, TOOLS_PATCH);
  assert.equal(cheatCodePatchNote(CHEAT_CODE_PATCH, TOOLS_PATCH), null);
});

test("tier pick clamps and promotes that stage's reward bundle", () => {
  assert.equal(clampCheatTier(1), 1);
  assert.equal(clampCheatTier(9), 2);
  assert.equal(clampCheatTier(-3), 0);
  const stage = CHEAT_CODE_STAGES[2];
  assert.deepEqual(cheatTierRewards(stage, 0), stage.rewards[0]);
  assert.deepEqual(cheatTierRewards(stage, 1), stage.rewards[1]);
  assert.deepEqual(cheatTierRewards(stage, 2), stage.rewards[2]);
  assert.notDeepEqual(stage.rewards[0], stage.rewards[1]);
  assert.deepEqual(CHEAT_CODE_STAGES[4].rewards.map(b => b[0].count), [10, 12, 14]);
});
