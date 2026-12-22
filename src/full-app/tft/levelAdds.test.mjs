import assert from "node:assert/strict";
import test from "node:test";
import { emptyQuestion, patchKey } from "./explorerQuery.ts";
import { baseUnitId, level10Exclude, LEVEL_ADD_MIN_BOARDS, levelAddRequest, pickLevelAdd, sameLevelAddCohort } from "./levelAdds.ts";

// Real MetaTFT units_unique rows for Choreographer Ahri, Gold–Diamond, 3 days.
const BOARD = ["DA_19_Ahri", "DA_Alune19", "DA_Garen19", "DA_KSante19", "DA_Leona19", "DA_Malzahar19", "DA_Viego19", "DA_Yone19"];
const row = (key, total) => ({ key, total });
const boardRows = total => BOARD.map(id => row(`${id}-1`, total));
const LEVEL_9 = [...boardRows(2346), row("DA_DrMundo19-1", 981), row("DA_Nidalee19-1", 867), row("DA_Rakan19-1", 167)];
const LEVEL_10 = [...boardRows(622), row("DA_Nidalee19-1", 444), row("DA_DrMundo19-1", 438), row("DA_Rakan19-1", 107)];

test("level 9 excludes every board unit and picks the top added unit", () => {
  const pick = pickLevelAdd(LEVEL_9, BOARD);
  assert.deepEqual([pick.unit, pick.boards, pick.total], ["DA_DrMundo19", 981, 2346]);
  assert.ok(Math.abs(pick.share - 981 / 2346) < 1e-9);
  assert.equal(baseUnitId("DA_DrMundo19-1"), "DA_DrMundo19");
});

test("level 10 excludes the board and the level 9 pick, so it shows the incremental unit", () => {
  const nine = pickLevelAdd(LEVEL_9, BOARD);
  const ten = pickLevelAdd(LEVEL_10, BOARD, [nine.unit]);
  assert.deepEqual([ten.unit, ten.boards, ten.total], ["DA_Nidalee19", 444, 622]);
  // Even when the Lv 9 pick leads the Lv 10 rows, excluding it picks the next unit.
  const rows = [...boardRows(100), row("DA_DrMundo19-1", 80), row("DA_Nidalee19-1", 60)];
  assert.equal(pickLevelAdd(rows, BOARD).unit, "DA_DrMundo19");
  assert.equal(pickLevelAdd(rows, BOARD, ["DA_DrMundo19"]).unit, "DA_Nidalee19");
});

test("fewer than 30 boards is too few; 30 boards is enough", () => {
  assert.equal(LEVEL_ADD_MIN_BOARDS, 30);
  assert.equal(pickLevelAdd([row("DA_19_Ahri-1", 29), row("DA_DrMundo19-1", 20)], ["DA_19_Ahri"]), null);
  assert.equal(pickLevelAdd([row("DA_19_Ahri-1", 30), row("DA_DrMundo19-1", 20)], ["DA_19_Ahri"]).unit, "DA_DrMundo19");
  assert.equal(pickLevelAdd([], ["DA_19_Ahri"]), null);
  assert.equal(pickLevelAdd(boardRows(100), BOARD), null);
});

test("level add request repeats unit_unique for the full board with rank, days and level", () => {
  const question = { ...emptyQuestion, rank: "gold_plus", days: 3 };
  assert.deepEqual(levelAddRequest(question, ["DA_A", "DA_B"], 9), {
    path: "units_unique",
    params: [["days", "3"], ["rank", "GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER"], ["unit_unique", "DA_A-1"], ["unit_unique", "DA_B-1"], ["level", "9"]],
  });
  assert.deepEqual(levelAddRequest({ ...question, rank: "all" }, ["DA_A"], 10).params, [["days", "3"], ["unit_unique", "DA_A-1"], ["level", "10"]]);
});

test("level add request carries a previous patch before days and rank", () => {
  const question = {
    ...emptyQuestion, rank: "gold_plus", days: 3,
    patch: patchKey({ patch: "19.1", b_patch: "c" }),
  };
  assert.deepEqual(levelAddRequest(question, ["DA_A"], 9), {
    path: "units_unique",
    params: [
      ["patch", "19.1"], ["b_patch", "c"], ["days", "3"], ["rank", "GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER"],
      ["unit_unique", "DA_A-1"], ["level", "9"],
    ],
  });
});

test("level 10 excludes the level 9 pick only when patch and ranks match", () => {
  const ninePick = pickLevelAdd(LEVEL_9, BOARD);
  const nine = { patch: "19.2", ranks_used: null, fetched_at: 100, stale: false, pick: ninePick };
  const same = { patch: "19.2", ranks_used: null, fetched_at: 100, stale: false };
  const diffPatch = { patch: "19.1c", ranks_used: null, fetched_at: 100, stale: true };
  const diffRanks = { patch: "19.2", ranks_used: "CHALLENGER,MASTER", fetched_at: 100, stale: false };
  assert.equal(sameLevelAddCohort(nine, same), true);
  assert.deepEqual(level10Exclude(nine, same), ["DA_DrMundo19"]);
  assert.equal(sameLevelAddCohort(nine, diffPatch), false);
  assert.deepEqual(level10Exclude(nine, diffPatch), []);
  assert.equal(sameLevelAddCohort(nine, diffRanks), false);
  assert.deepEqual(level10Exclude(nine, diffRanks), []);
  const unknown = { patch: null, ranks_used: null, fetched_at: 100, stale: false };
  assert.equal(sameLevelAddCohort({ ...unknown, pick: ninePick }, unknown), false);
  assert.deepEqual(level10Exclude({ ...unknown, pick: ninePick }, unknown), []);
  assert.equal(sameLevelAddCohort({ ...nine, patch: "" }, { ...same, patch: "" }), false);
});
