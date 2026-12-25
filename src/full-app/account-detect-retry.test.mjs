import { test } from "node:test";
import assert from "node:assert/strict";
import { detectRetry } from "../accounts/detectRetry.ts";

test("account detection only gives up after fifteen consecutive unavailable probes", () => {
  const exhausted = detectRetry();
  for (const state of ["notRunning", "signingIn"]) {
    for (let i = 0; i < 14; i++) assert.equal(exhausted("unavailable"), false);
    assert.equal(exhausted(state), false);
  }
  for (let i = 0; i < 14; i++) assert.equal(exhausted("unavailable"), false);
  assert.equal(exhausted("unavailable"), true);
});
