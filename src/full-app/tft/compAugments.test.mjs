import assert from "node:assert/strict";
import test from "node:test";
import {
  augmentCount, augmentDescription, augmentIdentity, groupCompAugments, rarityOf, tierLetter, tierRank, topCompAugments, totalCompAugments,
} from "./compAugments.ts";

const assets = {
  DA_SilverA: { name: "Silver A", icon_url: "silver-a.webp", tier: 1, description: "Gain <stat type=\"ap\">25%</stat> Attack Speed.\n\n3" },
  DA_SilverUnrated: { name: "Silver Unrated", icon_url: "silver-u.webp", tier: 1, description: "Gain 1 gold." },
  DA_GoldA: { name: "Gold A", icon_url: "gold-a.webp", tier: 2, description: "Gain a Tear.\n\nAlso gain 2 gold." },
  DA_GoldUnknown: { name: "Gold Unknown", icon_url: null, description: "No rarity in the catalog." },
  DA_PrismaticA: { name: "Prismatic A", icon_url: "prism-a.webp", tier: 3, description: "Gain 3 Emblems." },
};

const ratings = [
  { augment_api_name: "DA_SilverA", provider: "TFTAcademy", tier: "S" },
  { augment_api_name: "DA_SilverA", provider: "MetaTFT", tier: "B" },
  { augment_api_name: "DA_GoldA", provider: "TFTAcademy", tier: "A" },
  { augment_api_name: "DA_GoldA", provider: "MetaTFT", tier: "C" },
  { augment_api_name: "DA_PrismaticA", provider: "TFTAcademy", tier: "X" },
  { augment_api_name: "DA_PrismaticA", provider: "MetaTFT", tier: "unrated" },
];

test("catalog tier is rarity, and missing rarity falls back to Gold", () => {
  assert.equal(rarityOf(assets.DA_SilverA), "Silver");
  assert.equal(rarityOf(assets.DA_GoldA), "Gold");
  assert.equal(rarityOf(assets.DA_PrismaticA), "Prismatic");
  assert.equal(rarityOf(assets.DA_GoldUnknown), "Gold");
  assert.equal(rarityOf(undefined), "Gold");
});

test("tier letters normalize and unrated sorts after every letter", () => {
  assert.deepEqual(["s+", " S ", "a", "X", "unrated", "", null, "-"].map(tierLetter), ["S+", "S", "A", null, null, null, null, null]);
  assert.deepEqual(["S+", "S", "A", "B", "C", "D", null].map(tierRank), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(tierRank("?"), 6);
});

test("descriptions come from the augment asset, cleaned to one line", () => {
  assert.equal(augmentDescription(assets.DA_SilverA), "Gain 25% Attack Speed.");
  assert.equal(augmentDescription(assets.DA_GoldA), "Gain a Tear. Also gain 2 gold.");
  assert.equal(augmentDescription(undefined), "");
});

test("augment identity separates rarity, effect text, art and missing-art fallbacks", () => {
  const base = { name: "Branching Out", icon_url: "out.webp", tier: 2, description: "Gain 1 gold." };
  assert.equal(augmentIdentity("A", { ...base }), augmentIdentity("B", { ...base }));
  assert.notEqual(augmentIdentity("A", { ...base }), augmentIdentity("A", { ...base, tier: 3 }));
  assert.notEqual(augmentIdentity("A", { ...base }), augmentIdentity("A", { ...base, description: "Gain 2 gold." }));
  assert.notEqual(augmentIdentity("A", { ...base }), augmentIdentity("A", { ...base, icon_url: "other.webp" }));
  const missing = { ...base, icon_url: null };
  assert.notEqual(augmentIdentity("A", missing), augmentIdentity("B", missing));
  assert.equal(augmentIdentity("A", missing), augmentIdentity("A", { ...missing }));
});

test("augments group by rarity and sort by the selected source, unrated last", () => {
  const ids = ["DA_SilverUnrated", "DA_GoldA", "DA_SilverA", "DA_PrismaticA", "DA_GoldUnknown", "DA_SilverA", "DA_GoldA"];
  const academy = groupCompAugments(ids, assets, ratings, "TFTAcademy");
  assert.deepEqual(academy.map(group => group.rarity), ["Silver", "Gold", "Prismatic"]);
  assert.deepEqual(academy[0].items.map(item => [item.id, item.tier]), [["DA_SilverA", "S"], ["DA_SilverUnrated", null]]);
  assert.deepEqual(academy[1].items.map(item => item.tier), ["A", null]);
  assert.deepEqual(academy[2].items.map(item => [item.id, item.tier]), [["DA_PrismaticA", null]]);
  assert.equal(augmentCount(ids), 5);
  assert.equal(totalCompAugments(academy), 5);

  const meta = groupCompAugments(ids, assets, ratings, "MetaTFT");
  assert.deepEqual(meta[0].items.map(item => [item.id, item.tier]), [["DA_SilverA", "B"], ["DA_SilverUnrated", null]]);
  assert.deepEqual(meta[1].items.map(item => [item.id, item.tier]), [["DA_GoldA", "C"], ["DA_GoldUnknown", null]]);
});

test("the compact panel keeps the top two per rarity and drops empty rarities", () => {
  const many = groupCompAugments(
    ["DA_SilverA", "DA_SilverUnrated", "DA_GoldA", "DA_GoldUnknown", "DA_PrismaticA"], assets, ratings, "TFTAcademy",
  );
  assert.deepEqual(topCompAugments(many), many);
  assert.deepEqual(topCompAugments([many[1]], 1).map(group => group.rarity), ["Gold"]);
  assert.deepEqual(groupCompAugments(["DA_PrismaticA"], assets, ratings, "TFTAcademy").map(group => group.rarity), ["Prismatic"]);
});
