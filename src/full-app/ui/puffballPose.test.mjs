import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PUFFBALL_POSE,
  PUFFBALL_COLORS,
  PUFFBALL_STATES,
  PUFFBALL_STILL_T,
  blendPuffballPose,
  mixHex,
  mouthPath,
  puffballPose,
  ribbonPath,
  rootTransform,
  scallopPath,
} from "./puffballPose.ts";

test("all Puffball states produce finite poses and valid SVG paths", () => {
  for (const state of PUFFBALL_STATES) {
    for (const t of [0, PUFFBALL_STILL_T, 1.37, 4.9]) {
      const weights = Object.fromEntries(PUFFBALL_STATES.map(s => [s, s === state ? 1 : 0]));
      const pose = blendPuffballPose(weights, t, 0.4, 0.8);
      for (const [key, value] of Object.entries(pose)) {
        assert.equal(Number.isFinite(value), true, `${state} @ ${t}: ${key} should be finite`);
      }
      const transform = rootTransform(pose);
      const body = scallopPath(100, 116, 54, 47, 16, 7.5, pose.ruffle, t);
      const ribbon = ribbonPath(140, 140, pose.tailAng, 30, 10, 1.5 + pose.scarf * 6, t, 4 + pose.scarf * 9);
      const mouth = mouthPath(100, 126, 6.5, pose.mouth);
      for (const str of [transform, body, ribbon.d, mouth]) {
        assert.equal(str.includes("NaN"), false, `${state} @ ${t}: path/transform must not contain NaN`);
        assert.equal(str.includes("undefined"), false, `${state} @ ${t}: path/transform must not contain undefined`);
      }
    }
  }
});

test("blendPuffballPose interpolates states and adds gaze head turn", () => {
  const weights = { switching: 0.5, loading: 0, sleeping: 0.5, empty: 0, error: 0 };
  const switching = { ...DEFAULT_PUFFBALL_POSE, ...puffballPose("switching", PUFFBALL_STILL_T) };
  const sleeping = { ...DEFAULT_PUFFBALL_POSE, ...puffballPose("sleeping", PUFFBALL_STILL_T) };
  const neutral = blendPuffballPose(weights, PUFFBALL_STILL_T, 0, 0);
  assert.ok(Math.abs(neutral.eyeOpen - (switching.eyeOpen + sleeping.eyeOpen) / 2) < 1e-6);

  const turned = blendPuffballPose(weights, PUFFBALL_STILL_T, 0.8, 1);
  assert.ok(Math.abs(turned.rot - (neutral.rot + 4)) < 1e-6);
});

test("mixHex blends scarf sage to error coral cleanly", () => {
  assert.equal(mixHex(PUFFBALL_COLORS.sage, PUFFBALL_COLORS.coral, 0), PUFFBALL_COLORS.sage);
  assert.equal(mixHex(PUFFBALL_COLORS.sage, PUFFBALL_COLORS.coral, 1), PUFFBALL_COLORS.coral);
  assert.match(mixHex(PUFFBALL_COLORS.sage, PUFFBALL_COLORS.coral, 0.5), /^#[0-9a-f]{6}$/);
});
