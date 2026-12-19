import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { data, output } from "../../../scripts/build-tft-overlay-tools.mjs";
import { TOOL_TABLES, STAGE_DAMAGE, SURVIVOR_DAMAGE, POOL_ROWS, XP_ROWS, EIGHT_BIT } from "./toolsData.ts";
import explorer from "./explorerFixture.json" with { type: "json" };
import preview from "./previewPatchAssets.json" with { type: "json" };

test("native tools match the full app tables", () => {
  assert.ok(readFileSync(output, "utf8").replaceAll("\r\n", "\n") === data, "Run node scripts/build-tft-overlay-tools.mjs");
  const { sheets, pools, xp, damage, survivor, art } = JSON.parse(data);
  const { catalog } = explorer;
  const embedded = readdirSync(new URL("./loot/", output)).map(file => "DA_" + file.replace(/\.webp$/, ""));
  const actual = sheets.map(s => s.id);
  for (const url of Object.values(art)) {
    assert.equal(new URL(url).protocol, "https:");
    assert.ok(["assets.tftacademy.com", "cdn.metatft.com", "raw.communitydragon.org", "tftflow.com"].includes(new URL(url).hostname));
  }
  for (const sheet of sheets) {
    const source = TOOL_TABLES.find(t => t.id === sheet.id);
    assert.equal(sheet.sources, source.sources.join(" / "));
    assert.ok(!("blurb" in sheet));
    for (const id of sheet.groups.flatMap(g => g.rows.flatMap(r => r.unit ? [r.unit, ...r.icons] : r.icons))) {
      assert.ok(art[id] || embedded.includes(id) || catalog.champions[id]?.icon_url ||
        catalog.items[id]?.icon_url || catalog.traits[id]?.icon_url, "Missing native art for " + id);
    }
  }
  assert.deepEqual(pools, POOL_ROWS.map(({ cost, copies, pool }) => ({ cost, copies, pool })));
  assert.deepEqual(xp, XP_ROWS.map(({ level, gain, total }) => [level, gain, total]));
  assert.deepEqual(damage, STAGE_DAMAGE);
  assert.equal(survivor, SURVIVOR_DAMAGE);
  const expected = TOOL_TABLES.map(t => t.id).filter(id => !["recipes", "augment-list", "tech-vault"].includes(id));
  assert.deepEqual(actual.sort(), expected.sort());
});

test("every rated preview augment has art", () => {
  for (const id of Object.values(preview.academyTiers).flat()) {
    assert.ok(preview[19].augments[id]?.icon_url, id);
  }
});

test("8-Bit shows every score and reward in one group with all icons", () => {
  const { groups } = JSON.parse(data).sheets.find(s => s.id === "eight-bit");
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].rows.map(r => [r.condition, r.label, r.icons.length]),
    EIGHT_BIT.flatMap(g => g.rows.map(r => [g.value, r.label, r.icons.length])));
});

test("native sheets have encounter rules, rarity and display-ready rewards", () => {
  const sheets = new Map(JSON.parse(data).sheets.map(sheet => [sheet.id, sheet]));
  const rows = id => sheets.get(id).groups.flatMap(group => group.rows);
  assert.ok(rows("encounters").every(row => row.value.trim()));
  assert.equal(sheets.get("golden-egg").tier, 3);
  assert.equal(sheets.get("cheat-code").tier, 2);
  assert.ok(rows("expected-unexpectedness").every(row => row.condition !== "unknown"));
  assert.ok(rows("expected-unexpectedness").every(row => row.value === ""));
  assert.ok(rows("magic-roll").every(row => row.value.trim()));
  assert.ok(rows("pve").every(row => row.value !== "0%"));
  assert.ok(rows("prismatic").every(row => !/Dec 8:| {3}/.test(row.label)));
});
