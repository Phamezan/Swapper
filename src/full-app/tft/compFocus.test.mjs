import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCompControl } from "./compFocus.ts";

function queryFor(available) {
  return selector => selector.split(",").map(item => item.trim()).find(item => available.includes(item)) ?? null;
}

test("comp focus restores the origin control or the lead fallback in card, compact and strip views", () => {
  assert.equal(pickCompControl(".tft-open-card", queryFor([".tft-open-card"])), ".tft-open-card", "card open button");
  assert.equal(pickCompControl(null, queryFor([".tft-chip"])), ".tft-chip", "single compact chip");
  assert.equal(pickCompControl(".tft-chip-sub", queryFor([".tft-chip-lead", ".tft-chip"])), ".tft-chip-lead", "collapsed compact variant falls back to lead chip");
  assert.equal(pickCompControl(".tft-chip-sub", queryFor([".tft-chip-sub"])), ".tft-chip-sub", "compact variant restored when still present");
  assert.equal(pickCompControl(".tft-guide-subrow", queryFor([".tft-guide-row"])), ".tft-guide-row", "strip variant falls back to its row");
  assert.equal(pickCompControl(".tft-guide-row", queryFor([".tft-guide-row"])), ".tft-guide-row", "strip row");
});
