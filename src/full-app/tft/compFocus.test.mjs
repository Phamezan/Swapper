import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCompControl } from "./compFocus.ts";

function queryFor(available) {
  return selector => selector.split(",").map(item => item.trim()).find(item => available.includes(item)) ?? null;
}

test("comp focus restores the origin control or the lead fallback in card, list and strip views", () => {
  assert.equal(pickCompControl(".tft-open-card", queryFor([".tft-open-card"])), ".tft-open-card", "card open button");
  assert.equal(pickCompControl(null, queryFor([".tft-list-open"])), ".tft-list-open", "list row");
  assert.equal(pickCompControl(".tft-strip-open", queryFor([".tft-strip-open", ".tft-guide-row"])), ".tft-strip-open", "strip open guide button restored when row is still open");
  assert.equal(pickCompControl(".tft-strip-open", queryFor([".tft-guide-row"])), ".tft-guide-row", "strip open guide falls back to row toggle when closed");
  assert.equal(pickCompControl(".tft-guide-row", queryFor([".tft-guide-row"])), ".tft-guide-row", "strip row toggle");
});
