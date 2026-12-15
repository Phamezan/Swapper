import { test } from "node:test";
import { strict as assert } from "node:assert";
import { CHEAT_CODE_STAGES } from "./cheatCodeData.ts";
import {
  CHEAT_CODE_TIER_LABELS, cheatCodeBeats, cheatStepState, cheatTierRewards,
  clampCheatTier, markCheatStep, resetCheatProgress,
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
  const ten = CHEAT_CODE_STAGES[3].codes[0].steps;
  assert.deepEqual(cheatCodeBeats(ten).map(beat => beat.label), ["1-4", "5-8", "9-10"]);
  assert.equal(cheatCodeBeats(ten).at(-1)?.steps.at(-1)?.number, 10);
});

test("progress advances on click and resets", () => {
  const total = 7;
  let done = resetCheatProgress();
  assert.equal(cheatStepState(done, 0, total), "next");
  assert.equal(cheatStepState(done, 1, total), "todo");
  done = markCheatStep(done, 0, total);
  assert.equal(done, 1);
  assert.equal(cheatStepState(done, 0, total), "done");
  assert.equal(cheatStepState(done, 1, total), "next");
  done = markCheatStep(done, 2, total);
  assert.equal(done, 3);
  assert.equal(cheatStepState(done, 1, total), "done");
  assert.equal(cheatStepState(done, 3, total), "next");
  done = markCheatStep(done, 1, total);
  assert.equal(done, 1);
  done = markCheatStep(done, 6, total);
  assert.equal(done, 7);
  assert.equal(cheatStepState(done, 6, total), "done");
  assert.equal(cheatStepState(done, 7, total), "todo");
  assert.equal(markCheatStep(done, 9, total), total);
  assert.equal(resetCheatProgress(), 0);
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
});
