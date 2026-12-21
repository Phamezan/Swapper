import { test } from "node:test";
import { strict as assert } from "node:assert";
import { FOLD_HOTKEYS, hotkeyLabel, isReservedHotkey, readTft, TFT_OVERLAY_DEFAULT, TFT_SOURCES } from "./overlaySettings.ts";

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

test("bad scale, side, and hotkey fall back without dropping the rest", () => {
  const read = readTft({ scale: 90, side: "top", foldKey: 1, opacity: 85, shopMarks: false });
  assert.equal(read.scale, 100);
  assert.equal(read.side, "left");
  assert.equal(read.foldKey, 192);
  assert.equal(read.opacity, 85);
  assert.equal(read.shopMarks, false);
});

test("old settings with removed module toggles and planner hotkey still read", () => {
  const read = readTft({ teamPlanner: false, pinnedComp: false, augmentTiers: false, itemTiers: false, stageTips: false, plannerKey: 50, plannerAlt: false, foldKey: 120, shopMarks: false });
  assert.equal(read.foldKey, 120);
  assert.equal(read.shopMarks, false);
  assert.equal(read.augmentSource, "TFTAcademy");
  assert.equal("teamPlanner" in read, false);
  assert.equal("plannerKey" in read, false);
});

test("fold hotkey labels match the stored virtual keys", () => {
  assert.equal(hotkeyLabel(true, 192), "Alt + `");
  assert.equal(hotkeyLabel(true, 112), "Alt + F1");
});

test("fold picker omits Windows-reserved chords", () => {
  const values = FOLD_HOTKEYS.map(option => option.value);
  assert.equal(values.includes("alt+9"), false);
  assert.equal(values.includes("alt+115"), false);
  assert.equal(values.includes("alt+192"), true);
  assert.equal(values.includes("alt+112"), true);
  assert.equal(isReservedHotkey(true, 9), true);
  assert.equal(isReservedHotkey(true, 115), true);
  assert.equal(isReservedHotkey(true, 27), true);
  assert.equal(isReservedHotkey(false, 9), false);
  assert.equal(isReservedHotkey(true, 120), false);
});

test("saved reserved or invalid fold hotkey falls back to the default", () => {
  for (const saved of [
    { foldKey: 9, foldAlt: true },
    { foldKey: 115, foldAlt: true },
    { foldKey: 27, foldAlt: true },
    { foldKey: 1, foldAlt: false },
  ]) {
    const read = readTft({ ...saved, shopMarks: false });
    assert.equal(read.foldKey, TFT_OVERLAY_DEFAULT.foldKey);
    assert.equal(read.foldAlt, TFT_OVERLAY_DEFAULT.foldAlt);
    assert.equal(read.shopMarks, false);
  }
  const kept = readTft({ foldKey: 120, foldAlt: true });
  assert.equal(kept.foldKey, 120);
  assert.equal(kept.foldAlt, true);
});

test("overlay augment source excludes Experimental and falls back to the default", () => {
  assert.equal(TFT_SOURCES.includes("Experimental"), false);
  assert.equal(readTft({ augmentSource: "Experimental" }).augmentSource, "TFTAcademy");
  assert.equal(readTft({ augmentSource: "MetaTFT" }).augmentSource, "MetaTFT");
});
