import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { casitaDetailKey, loadGuideCompsProgressWith, recheckGuideCompsState, sourceOf, unitTeams } from "./teamsModel.ts";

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

test("sourceOf maps bamboo pin ids straight to Bamboo", () => {
  assert.equal(sourceOf("bamboo:jaxbodyguards"), "Bamboo");
  assert.equal(sourceOf("tftacademy:vayne"), "TFTAcademy");
  assert.equal(sourceOf("lacasita:edm-jax"), "La Casita");
  assert.equal(sourceOf("metatft:430001"), "MetaTFT");
  assert.equal(sourceOf("tfthandbook:rec123"), "TFT Handbook");
  assert.equal(sourceOf("experimental:x"), "Experimental");
});

test("loadGuideCompsProgressWith reports partial rows as sources settle and names failures", async () => {
  const updates = [];
  let releaseSecond;
  const second = new Promise(resolve => { releaseSecond = resolve; });
  const run = loadGuideCompsProgressWith(
    source => {
      if (source === "TFTAcademy") return Promise.resolve({ data: [comps[0]], fetched_at: 100, stale: false });
      if (source === "MetaTFT") return Promise.reject({ kind: "blocked", message: "HTTP 403" });
      return second.then(() => ({ data: [comps[2]], fetched_at: 100, stale: false }));
    },
    state => updates.push(state),
    ["TFTAcademy", "MetaTFT", "La Casita"],
  );
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(updates[0].comps.length, 1);
  assert.equal(updates[0].done, false);
  assert.deepEqual(updates[1].failed, [{ source: "MetaTFT", kind: "blocked" }]);
  assert.deepEqual(updates[1].pending, ["La Casita"]);
  releaseSecond();
  const rows = await run;
  assert.deepEqual(rows.map(row => row.id), ["a", "c"]);
  assert.equal(updates.at(-1).done, true);
  assert.deepEqual(updates.at(-1).failed, [{ source: "MetaTFT", kind: "blocked" }]);
});

test("loadGuideCompsProgressWith tracks stale fulfilled snapshots and keys La Casita details by set and version", async () => {
  const updates = [];
  await loadGuideCompsProgressWith(
    source => source === "La Casita"
      ? Promise.resolve({ data: [comps[2]], fetched_at: 123, set: 19, stale: true, failure: "offline" })
      : Promise.resolve({ data: [comps[0]], fetched_at: 456, set: 19, stale: false }),
    state => updates.push(state),
    ["TFTAcademy", "La Casita"],
  );
  const done = updates.at(-1);
  assert.equal(done.stale.length, 1);
  assert.equal(done.stale[0].source, "La Casita");
  assert.equal(done.stale[0].kind, "offline");
  assert.equal(done.listVersions["La Casita"], "19:123");
  assert.notEqual(
    casitaDetailKey({ id: "lacasita:jax", set: 18 }, "18:100"),
    casitaDetailKey({ id: "lacasita:jax", set: 19 }, "19:200"),
  );
});

test("loadGuideCompsProgressWith keeps failure metadata on partial responses and rechecks old sets", async () => {
  const updates = [];
  await loadGuideCompsProgressWith(
    source => source === "MetaTFT"
      ? Promise.resolve({ data: [comps[1]], fetched_at: 200, set: 19, stale: false, failure: "rate_limited" })
      : Promise.resolve({ data: [{ ...comps[0], set: 18 }], fetched_at: 100, set: 18, stale: false }),
    state => updates.push(state),
    ["TFTAcademy", "MetaTFT"],
  );
  const done = updates.at(-1);
  assert.equal(done.stale.length, 1);
  assert.equal(done.stale[0].source, "MetaTFT");
  assert.equal(done.stale[0].kind, "rate_limited");
  assert.equal(done.stale[0].stale, false);

  const rechecked = recheckGuideCompsState(done, 19);
  assert.equal(rechecked.length, 2);
  const academy = rechecked.find(row => row.source === "TFTAcademy");
  assert.equal(academy.oldSet, true);
  assert.equal(academy.stale, true);
  assert.equal(academy.set, 18);
});
