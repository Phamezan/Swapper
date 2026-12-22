import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  ALL_SCENE_UNITS, BOARD_UNITS, PINNED_AUGMENT_IDS, PLAN_UNITS, PLAYER_HEALTH,
  dealShop, opponentsForRound, panelScaleFor, selectSceneAugments, shopMarkFor,
  shopVeilActive, starTarget, unitReached, xpLines,
} from "./overlayScene.ts";

test("a shop roll deals five distinct cards with one or two marked units needing copies", () => {
  for (let round = 0; round < 12; round += 1) {
    const shop = dealShop(round);
    const next = new Set(dealShop(round + 1).map(unit => unit.apiName));
    assert.ok(shop.every(unit => !next.has(unit.apiName)), `round ${round} repeats a card in the next shop`);
    assert.equal(shop.length, 5);
    assert.equal(new Set(shop.map(unit => unit.apiName)).size, 5);
    const pins = shop.filter(unit => shopMarkFor(unit.apiName, PLAN_UNITS, true, false) === "pin");
    assert.ok(pins.length === 1 || pins.length === 2, `round ${round} had ${pins.length} pins`);
    assert.ok(shop.every(unit => unit.cost >= 2 && unit.cost <= 5));
  }
});

test("shop marks follow native mark() rules for star targets and veil", () => {
  assert.equal(starTarget({ targetStars: 3 }), 3);
  assert.equal(starTarget({ targetStars: 2 }), 2);
  const needing = PLAN_UNITS.find(unit => !unitReached(unit));
  const reached = PLAN_UNITS.find(unit => unitReached(unit));
  assert.ok(needing && reached, "plan should include both unreached and reached units");

  // Unreached planned unit is pinned regardless of veil while shopMarks is on.
  assert.equal(shopMarkFor(needing.apiName, PLAN_UNITS, true, false), "pin");
  assert.equal(shopMarkFor(needing.apiName, PLAN_UNITS, true, true), "pin");

  // Reached planned unit and non-planned units are veiled only when shopMarks and shopVeil are on.
  assert.equal(shopMarkFor(reached.apiName, PLAN_UNITS, true, false), "none");
  assert.equal(shopMarkFor(reached.apiName, PLAN_UNITS, true, true), "veil");
  assert.equal(shopMarkFor("DA_Garen19", PLAN_UNITS, true, false), "none");
  assert.equal(shopMarkFor("DA_Garen19", PLAN_UNITS, true, true), "veil");

  // Shop marks off disables both pin and veil.
  assert.equal(shopMarkFor(needing.apiName, PLAN_UNITS, false, true), "none");
  assert.equal(shopMarkFor("DA_Garen19", PLAN_UNITS, false, true), "none");
});

test("every scene unit uses a catalog-shaped apiName and board stars agree with the plan", () => {
  for (const unit of ALL_SCENE_UNITS) {
    assert.match(unit.apiName, /^DA_[A-Za-z0-9]+19$/);
  }
  assert.equal(new Set(BOARD_UNITS.map(unit => unit.apiName)).size, PLAN_UNITS.length);
  assert.equal(new Set(BOARD_UNITS.map(unit => unit.cell)).size, BOARD_UNITS.length);
  assert.ok(BOARD_UNITS.every(unit => unit.cell >= 0 && unit.cell < 28));
  for (const unit of PLAN_UNITS) {
    const onBoard = BOARD_UNITS.find(item => item.apiName === unit.apiName);
    assert.equal(onBoard?.stars, unit.boardStars);
  }
  assert.equal(PLAYER_HEALTH.length, 7);
  assert.ok(PLAYER_HEALTH.every(health => health > 0 && health <= 100));
});

test("augment rows reflect real provider tiers and stay tierless without ratings", () => {
  const ratings = [
    { augment_api_name: "DA_19_PyramidScheme", provider: "TFTAcademy", tier: "S" },
    { augment_api_name: "DA_TrueDamage19_PainIntoPassion", provider: "TFTAcademy", tier: "A" },
    { augment_api_name: "DA_19_PyramidScheme", provider: "MetaTFT", tier: "B" },
    { augment_api_name: "DA_TrueDamage19_PainIntoPassion", provider: "MetaTFT", tier: "S" },
  ];
  const academy = selectSceneAugments(PINNED_AUGMENT_IDS, undefined, ratings, "TFTAcademy", 5);
  assert.equal(academy[0].id, "DA_19_PyramidScheme");
  assert.equal(academy[0].tier, "S");
  const meta = selectSceneAugments(PINNED_AUGMENT_IDS, undefined, ratings, "MetaTFT", 5);
  assert.equal(meta[0].id, "DA_TrueDamage19_PainIntoPassion");
  assert.equal(meta[0].tier, "S");
  assert.equal(meta.find(row => row.id === "DA_19_PyramidScheme")?.tier, "B");
  const empty = selectSceneAugments(PINNED_AUGMENT_IDS, undefined, [], "TFT Handbook", 5);
  assert.equal(empty.length, 5);
  assert.ok(empty.every(row => row.tier === null));
  assert.equal(empty.find(row => row.id === "DA_ExpectedUnexpectedness")?.name, "Expected Unexpectedness");
});

test("panel scales stay distinct at 1280x820 and 1100x700 scene widths", () => {
  for (const sceneWidth of [590, 800, 524, 480]) {
    const values = [80, 100, 125, 150].map(scale => panelScaleFor(scale, sceneWidth));
    for (let i = 1; i < values.length; i += 1) {
      assert.ok(values[i] - values[i - 1] >= 0.05, `width ${sceneWidth}: ${values}`);
    }
  }
});

test("opponent plates pick three distinct players and change on a new round", () => {
  for (let round = 0; round < 9; round += 1) {
    const marks = opponentsForRound(round);
    assert.equal(marks.length, 3);
    assert.equal(new Set(marks).size, 3);
    assert.ok(marks.every(seat => seat >= 0 && seat < 7));
    assert.deepEqual([...marks].sort((a, b) => a - b), marks);
    assert.notDeepEqual(marks, opponentsForRound(round + 1));
  }
  assert.deepEqual(opponentsForRound(-1).length, 3);
});

test("XP lines add up and the second line needs enough gold", () => {
  assert.deepEqual(xpLines(52, 28), { cost: 28, gold: 52, left: 24 });
  assert.deepEqual(xpLines(28, 28), { cost: 28, gold: 28, left: 0 });
  assert.deepEqual(xpLines(20, 28), { cost: 28, gold: 20, left: null });
});

test("the shop veil only shows while shop marks are on", () => {
  assert.equal(shopVeilActive(true, true), true);
  assert.equal(shopVeilActive(true, false), false);
  assert.equal(shopVeilActive(false, true), false);
});
