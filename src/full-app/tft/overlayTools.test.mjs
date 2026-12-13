import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { data, output } from "../../../scripts/build-tft-overlay-tools.mjs";
import { TOOL_TABLES } from "./toolsData.ts";

test("native tools match the full app tables", () => {
  assert.ok(readFileSync(output, "utf8").replaceAll("\r\n", "\n") === data, "Run node scripts/build-tft-overlay-tools.mjs");
  const actual = JSON.parse(data).sheets.map(s => s.id);
  const expected = TOOL_TABLES.map(t => t.id).filter(id => !["recipes", "augment-list"].includes(id));
  assert.deepEqual(actual.sort(), expected.sort());
});
