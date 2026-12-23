import { test } from "node:test";
import { deepEqual, ok } from "node:assert/strict";
import { EMBLEMS } from "./emblemData.ts";
import { CHEAT_CODE_STAGES } from "./cheatCodeData.ts";
import { STAGE_DAMAGE, SURVIVOR_DAMAGE } from "./toolsData.ts";
import { augmentIndex, matchesAugment, searchTools } from "./toolsSearch.ts";

test("searches checkpoint names and exact numbers across tabs", () => {
  deepEqual(searchTools(" True Damage 60 ").map(hit => hit.anchor), ["td-60"]);
  deepEqual(searchTools("8-Bit 175k").map(hit => hit.anchor), ["bit-175k"]);
  deepEqual(searchTools("8 bit 175,000").map(hit => hit.anchor), ["bit-175k"]);
  deepEqual(searchTools("true damage 600").map(hit => hit.anchor), ["td-600"]);
  deepEqual(searchTools("shop odds").map(hit => hit.table.id), ["shop"]);
  deepEqual(searchTools("   "), []);
});

test("indexes an augment, recipe, encounter and reward rows", () => {
  const augments = { DA_Example: { name: "Glass Cannon II", icon_url: null } };
  deepEqual(searchTools("glass cann", augments).map(hit => hit.anchor), ["augment-DA_Example"]);
  ok(searchTools("Guinsoo's Rageblade").some(hit => hit.table.id === "recipes" && hit.anchor === "recipe-1-2"));
  ok(searchTools("Superstar").some(hit => hit.table.id === "encounters" && hit.anchor?.startsWith("encounter-")));
  const hits = searchTools("reforger");
  ok(hits.some(hit => hit.table.id === "orbs" && hit.anchor?.startsWith("prismatic-orb")));
  ok(searchTools("champion duplicator").some(hit => hit.table.id === "golden-egg" && hit.anchor?.startsWith("golden-egg-reward-")));
});

test("finds the Cheat Code reference for each augment tier", () => {
  const augments = { DA_CheatCodePrismatic: { name: "Cheat Code III", icon_url: null } };
  for (const tier of ["", " I", " II", " III"]) {
    const hit = searchTools(`cheat code${tier}`, augments).find(hit => hit.table.id === "cheat-code");
    deepEqual([hit.table.tab, hit.anchor, hit.group], ["augments", undefined, "Codes and rewards"]);
  }
  ok(searchTools("cheat code iii", augments).some(hit => hit.anchor === "augment-DA_CheatCodePrismatic"));
});

test("Cheat Code lists ten distinct action sequences and three payouts per stage", () => {
  deepEqual(CHEAT_CODE_STAGES.map(row => [row.stage, row.codes.length]), [
    ["2", 1], ["3", 3], ["4", 2], ["5", 2], ["6+", 2],
  ]);
  for (const { codes, rewards } of CHEAT_CODE_STAGES) {
    ok(Math.abs(codes.reduce((sum, code) => sum + code.chance, 0) - 100) < 1e-10);
    deepEqual(new Set(codes.map(({ steps }) => steps.join(","))).size, codes.length);
    for (const { steps, chance } of codes) {
      ok(chance > 0 && steps.length >= 4 && steps.every(step => ["buy", "xp", "roll", "sell"].includes(step)));
    }
    deepEqual(rewards.length, 3);
    for (const bundle of rewards) {
      ok(bundle.length && bundle.every(reward => Number.isInteger(reward.count) && reward.count > 0));
      ok(bundle.every(reward => reward.kind === "champion" ? [3, 4, 5].includes(reward.cost)
        : ["gold", "component"].includes(reward.kind)));
    }
  }
});

test("finds the Standard player damage table and preserves the Set 19 values", () => {
  deepEqual(searchTools("player damage").map(hit => [hit.table.tab, hit.table.id]), [["odds", "player-damage"]]);
  deepEqual(STAGE_DAMAGE, [0, 2, 6, 7, 10, 12, 17, 150]);
  deepEqual(SURVIVOR_DAMAGE, 1);
});

test("indexes emblems by name and component, once per recipe item", () => {
  const hit = searchTools("arcanist emblem")[0];
  deepEqual([hit.anchor, hit.table.tab], ["emblem-DA_Arcanist19_Emblem", "items"]);
  ok(hit.icon);
  const pan = searchTools("frying pan").filter(entry => entry.anchor?.startsWith("emblem-"));
  deepEqual(pan.length, EMBLEMS.filter(emblem => emblem.recipe.some(part => part.name === "Frying Pan")).length);
  deepEqual(searchTools("Guinsoo's Rageblade").filter(entry => entry.table.id === "recipes").length, 1);
});

test("emblem data has a usable shape", () => {
  deepEqual(new Set(EMBLEMS.map(emblem => emblem.id)).size, EMBLEMS.length);
  for (const emblem of EMBLEMS) {
    ok(["origin", "class"].includes(emblem.kind) && emblem.name.endsWith("Emblem"), emblem.name);
    ok(emblem.icon.startsWith("https://assets.tftacademy.com/") && emblem.traitIcon, emblem.name);
    ok(emblem.stats.length && emblem.stats.every(stat => stat.value > 0), emblem.name);
    ok(emblem.recipe.length === 0 || emblem.recipe.length === 2, emblem.name);
    if (emblem.recipe.length) deepEqual(emblem.recipe[0].name, emblem.kind === "origin" ? "Spatula" : "Frying Pan");
    ok(!/<|The holder gains|(?<![\d.,])0 bonus/.test(emblem.effect), emblem.name);
  }
});

test("every hit names its section, so the two Cheat Code entries differ", () => {
  const augments = { DA_CheatCode: { name: "Cheat Code", icon_url: null, tier: 1 } };
  deepEqual(searchTools("cheat code", augments).map(hit => [hit.table.tab, hit.section, hit.tier]).sort(), [
    ["augments", "Cheat Code sheet", undefined], ["augments", "Tier list", 1],
  ]);
});

test("roll searches jump to the calculator and emblem results identify their family", () => {
  for (const query of ["roll odds", "roll calculator", "calculator"]) {
    deepEqual(searchTools(query)[0].anchor, "roll-calculator");
  }
  for (const emblem of EMBLEMS) {
    const hit = searchTools(emblem.name).find(hit => hit.anchor === "emblem-" + emblem.id);
    deepEqual(hit.section, emblem.kind === "origin" ? "Origin emblems" : "Class emblems");
  }
});

test("rated augments remain searchable without assets and across duplicate provider rows", () => {
  const ids = ["DA_Cloning", "DA_Cloning", "DA_JeweledLotus_II", "DA_TheTraitTreePlus", "DA_GlassCannon_Gold"];
  const index = augmentIndex({ DA_GlassCannon_Gold: { name: "Glass Cannon II", icon_url: null } },
    ids.map(augment_api_name => ({ augment_api_name })));
  deepEqual(index.DA_JeweledLotus_II.icon_url, "https://cdn.metatft.com/file/metatft/augments/da_jeweledlotus_ii.png");
  for (const label of ["Cloning", "Jeweled Lotus II", "The Trait Tree Plus", "Glass Cannon II"]) {
    deepEqual(searchTools(label, index).map(hit => hit.label), [label]);
  }
});

test("augment search finds any part of the name, like the overlay", () => {
  ok(matchesAugment("Pyramid Scheme", ""));
  ok(matchesAugment("Pyramid Scheme", "SCHEME"));
  ok(matchesAugment("I'm Built Different", "im built"));
  ok(!matchesAugment("Pyramid Scheme", "pyramid crown"));
});
