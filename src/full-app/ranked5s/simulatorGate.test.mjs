import { test } from "node:test";
import assert from "node:assert/strict";
import { closeGate, isSimulating, NO_GATE, nextGate } from "./simulatorGate.ts";

/** The gate after each step in turn, and whether the simulator shows after the last one. */
const run = (gate, ...steps) => {
  const end = steps.reduce((now, [stage, queueId]) => nextGate(now, stage, queueId), gate);
  return { gate: end, shown: isSimulating(end, ...steps.at(-1)) };
};
const MANUAL = { manual: true, closed: false };

test("only a Practice Tool champion select opens the simulator by itself", () => {
  assert.equal(run(NO_GATE, ["draft", 3140]).shown, true);
  for (const queueId of [0, 400, 420, 440, 700, 710, 3100, 3130]) assert.equal(run(NO_GATE, ["draft", queueId]).shown, false, String(queueId));
  assert.equal(run(NO_GATE, ["idle", 0]).shown, false);
  assert.equal(run(NO_GATE, ["live", 0]).shown, false);
});

test("the Practice Tool draft keeps an open simulator, also before the client names the queue", () => {
  assert.equal(run(MANUAL, ["draft", 0]).shown, true);
  assert.deepEqual(run(MANUAL, ["draft", 0], ["draft", 3140]), { gate: MANUAL, shown: true });
});

test("a draft in any other queue and a game close it for good", () => {
  for (const step of [["draft", 420], ["draft", 710], ["live", 0]]) assert.equal(run(MANUAL, step, ["idle", 0]).shown, false);
});

test("closing shows the normal draft until the next champion select", () => {
  const closed = closeGate("draft");
  assert.equal(run(closed, ["draft", 3140]).shown, false);
  assert.equal(run(closed, ["draft", 3140], ["idle", 0], ["draft", 3140]).shown, true);
  assert.equal(run(closeGate("idle"), ["draft", 3140]).shown, true);
});
