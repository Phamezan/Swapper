import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { data, output } from "../../../scripts/build-tft-overlay-tools.mjs";
import { TOOL_TABLES, STAGE_DAMAGE, SURVIVOR_DAMAGE, POOL_ROWS, XP_ROWS } from "./toolsData.ts";

test("native tools match the full app tables", () => {
  assert.ok(readFileSync(output, "utf8").replaceAll("\r\n", "\n") === data, "Run node scripts/build-tft-overlay-tools.mjs");
  const { sheets, pools, xp, damage, survivor } = JSON.parse(data);
  const actual = sheets.map(s => s.id);
  for (const sheet of sheets) {
    const source = TOOL_TABLES.find(t => t.id === sheet.id);
    assert.equal(sheet.sources, source.sources.join(" / "));
    assert.ok(!("blurb" in sheet));
  }
  assert.deepEqual(pools, POOL_ROWS.map(({ cost, copies, pool }) => ({ cost, copies, pool })));
  assert.deepEqual(xp, XP_ROWS.map(({ level, gain, total }) => [level, gain, total]));
  assert.deepEqual(damage, STAGE_DAMAGE);
  assert.equal(survivor, SURVIVOR_DAMAGE);
  const expected = TOOL_TABLES.map(t => t.id).filter(id => !["recipes", "augment-list"].includes(id));
  assert.deepEqual(actual.sort(), expected.sort());
});
