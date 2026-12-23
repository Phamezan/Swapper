import assert from "node:assert/strict";
import test from "node:test";
import { pickSpecialItems } from "./explorerSpecials.ts";

const assets = { items: { DA_RedBuff: { composition: ["a", "b"] } }, champions: {}, traits: {} };
const item = (id, copy = 1) => ({ subject: { kind: "item", id, copy } });
const many = (prefix, count) => Array.from({ length: count }, (_, index) => item(`${prefix}${index}`));
const seeded = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("the strip mixes every special group and leaves out built items, second copies and other rows", () => {
  const rows = [item("DA_RedBuff"), item("DA_BlueBuffRadiant"), item("DA_KDA19_Emblem"), item("DA_TacticiansCrown"),
    item("DA_KDA19_Emblem", 2), { subject: { kind: "unit", id: "DA_Vi19", copy: 1 } }, ...many("DA_Artifact_", 20)];
  const before = [...rows];
  const ids = pickSpecialItems(rows, assets, seeded(7)).map(row => row.subject.id);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, 12);
  for (const id of ["DA_BlueBuffRadiant", "DA_KDA19_Emblem", "DA_TacticiansCrown"]) assert.ok(ids.slice(0, 4).includes(id), id);
  assert.ok(!ids.includes("DA_RedBuff"));
  assert.deepEqual(rows, before);
});

test("the pick changes with the draw and is empty without special items", () => {
  const rows = many("DA_Artifact_", 30);
  const pick = seed => pickSpecialItems(rows, assets, seeded(seed)).map(row => row.subject.id).join();
  assert.equal(pick(3), pick(3));
  assert.notEqual(pick(3), pick(4));
  assert.deepEqual(pickSpecialItems([item("DA_RedBuff")], assets), []);
});
