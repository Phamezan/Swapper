import { test } from "node:test";
import { strict as assert } from "node:assert";
import { hotkeyLabel, readTft, TFT_OVERLAY_DEFAULT } from "./overlaySettings.ts";

test("a settings file with no TFT section uses the defaults", () => {
  assert.deepEqual(readTft(undefined), TFT_OVERLAY_DEFAULT);
  assert.equal(readTft({}).shopVeil, false);
  assert.equal(readTft({}).xpHelper, true);
  assert.equal(readTft({ xpHelper: false }).xpHelper, false);
  assert.equal(readTft({}).enabled, false);
  assert.equal(readTft({ teamPlanner: false }).teamPlanner, false);
});

test("bad scale, side, and hotkey fall back without dropping the rest", () => {
  const read = readTft({ scale: 90, side: "top", foldKey: 1, opacity: 85, shopMarks: false });
  assert.equal(read.scale, 100);
  assert.equal(read.side, "left");
  assert.equal(read.foldKey, 192);
  assert.equal(read.opacity, 85);
  assert.equal(read.shopMarks, false);
});

test("fold and planner hotkey labels match the stored virtual keys", () => {
  assert.equal(hotkeyLabel(true, 192), "Alt + `");
  assert.equal(hotkeyLabel(true, 49), "Alt + 1");
  assert.equal(hotkeyLabel(true, 112), "Alt + F1");
});
