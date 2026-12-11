import { test } from "node:test";
import { deepEqual, ok } from "node:assert/strict";
import { EMBLEMS } from "./emblemData.ts";
import { searchTools } from "./toolsSearch.ts";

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
