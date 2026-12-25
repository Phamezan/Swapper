import assert from "node:assert/strict";
import test from "node:test";
import { casitaDetailKey, loadGuideCompsProgressWith, recheckGuideCompsState } from "./teamsModel.ts";

const comp = (id, name, source, tier, units) => ({ id, name, source, tier,
  units: units.map(api_name => ({ api_name, stars: 2, items: [], board_index: null })),
});
const comps = [
  comp("a", "Lucky Kayle", "TFTAcademy", "A", ["DA_Kayle19", "DA_Garen19"]),
  comp("b", "Kayle Sona", "MetaTFT", "S", ["DA_Kayle19", "DA_Sona19"]),
  comp("c", "Other Kayle", "La Casita", "S", ["DA_Kayle19"]),
  comp("d", "Sona Only", "TFTAcademy", "S", ["DA_Sona19"]),
];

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
