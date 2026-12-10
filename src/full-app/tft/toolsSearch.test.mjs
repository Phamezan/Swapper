import { test } from "node:test";
import { deepEqual, ok } from "node:assert/strict";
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
