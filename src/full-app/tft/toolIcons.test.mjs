import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { COST_ICONS, GOLD_ICON } from "./toolIcons.ts";
import { LOOT_ICONS } from "./lootIcons.ts";

test("cost and gold icons resolve through one bundled local map", () => {
  deepEqual(COST_ICONS.map(icon => icon.split("/").pop()), [
    "DA_OneCost.png", "DA_TwoCost.png", "DA_ThreeCost.png", "DA_FourCost.png", "DA_FiveCost.png",
  ]);
  equal(new Set(COST_ICONS).size, 5);
  equal(LOOT_ICONS.gold, GOLD_ICON);
  ok(GOLD_ICON.endsWith("/DA_GoldCoin.png"));
});
