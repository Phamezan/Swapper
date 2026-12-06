import test from "node:test";
import assert from "node:assert/strict";
import { observeMotion } from "./motionPause.ts";

test("art resumes only when visible and motion is allowed", () => {
  const doc = Object.assign(new EventTarget(), { hidden: true });
  const media = Object.assign(new EventTarget(), { matches: false });
  const states = [];
  const stop = observeMotion(doc, media, paused => states.push(paused));
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  stop();
  doc.dispatchEvent(new Event("visibilitychange"));
  media.dispatchEvent(new Event("change"));
  assert.deepEqual(states, [true, true, true, false]);
});
