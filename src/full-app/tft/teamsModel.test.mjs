import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { unitTeams } from "./teamsModel.ts";

const { catalog: assets } = JSON.parse(readFileSync(new URL("./explorerFixture.json", import.meta.url), "utf8"));
const Kayle = "DA_Kayle19";
const Sona = "DA_Sona19";
const comp = (id, name, source, tier, units) => ({
  id, name, source, tier, unit_list: units,
  units: units.map(api_name => ({ api_name, stars: 2, items: [], board_index: null })),
});
const comps = [
  comp("a", "Lucky Kayle", "TFTAcademy", "A", [Kayle, "DA_Garen19"]),
  comp("b", "Kayle Sona", "MetaTFT", "S", [Kayle, Sona]),
  comp("c", "Other Kayle", "La Casita", "S", [Kayle]),
  comp("d", "Sona Only", "TFTAcademy", "S", [Sona]),
];

test("teams require every selected unit on the final board", () => {
  assert.deepEqual(unitTeams(comps, [Kayle]).map(row => row.id), ["b", "c", "a"]);
  assert.deepEqual(unitTeams(comps, [Kayle, Sona]).map(row => row.id), ["b"]);
  assert.deepEqual(unitTeams(comps, [Kayle, "DA_Missing19"]), []);
  assert.deepEqual(unitTeams(comps, []), []);
});

test("teams filter by comp name, source or unit name and keep tier/source/name order", () => {
  assert.deepEqual(unitTeams(comps, [Kayle], "lucky", assets).map(row => row.id), ["a"]);
  assert.deepEqual(unitTeams(comps, [Kayle], "metatft", assets).map(row => row.id), ["b"]);
  assert.deepEqual(unitTeams(comps, [Kayle], "garen", assets).map(row => row.id), ["a"]);
  const tied = [
    comp("z", "Zed", "TFTAcademy", "A", [Kayle]),
    comp("y", "Alpha", "TFTAcademy", "A", [Kayle]),
    comp("x", "Beta", "MetaTFT", "A", [Kayle]),
  ];
  assert.deepEqual(unitTeams(tied, [Kayle]).map(row => row.id), ["y", "z", "x"]);
});
