import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readTft, TFT_OVERLAY_DEFAULT } from "./overlaySettings.ts";

test("a settings file with no TFT section uses the defaults", () => {
  assert.deepEqual(readTft(undefined), TFT_OVERLAY_DEFAULT);
  assert.equal(readTft({}).shopVeil, false);
  assert.equal(readTft({}).xpHelper, true);
  assert.equal(readTft({ xpHelper: false }).xpHelper, false);
  assert.equal(readTft({}).enabled, false);
});

test("Cheat Code banner collapse survives the settings model", () => {
  assert.equal(readTft({}).cheatBannerCollapsed, false);
  assert.equal(readTft({ cheatBannerCollapsed: true }).cheatBannerCollapsed, true);
});

test("removed panel, module and planner options are dropped and the rest is kept", () => {
  const read = readTft({
    side: "right", scale: 150, opacity: 60, foldKey: 1, foldAlt: false, startCollapsed: true, augmentSource: "MetaTFT",
    teamPlanner: false, augmentTiers: false, plannerKey: 50, shopMarks: false,
  });
  assert.deepEqual(read, { ...TFT_OVERLAY_DEFAULT, shopMarks: false });
});
