import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "./augmentLootData.ts";
import { lootReward } from "./lootIcons.ts";
import { lootRowId, searchTools, soloRoundId } from "./toolsSearch.ts";

const sheet = id => AUGMENT_LOOT.find(entry => entry.id === id);

test("all eight augment sheets have tier, round, condition, odds and renderable reward labels", () => {
  deepEqual(AUGMENT_LOOT.map(entry => [entry.id, entry.tier, entry.rounds, entry.groups.map(group => group.stage)]), [
    ["expedition", 1, ["2-1"], ["2"]],
    ["magic-roll", 2, ["3-2"], ["3"]],
    ["call-to-chaos", 3, ["4-2"], ["4"]],
    ["expected-unexpectedness", 3, ["2-1"], ["2", "3", "4"]],
    ["backline-blueprint", 2, ["2-1"], ["2"]],
    ["frontline-foundation", 2, ["2-1"], ["2"]],
    ["slightly-magic-roll", 1, ["2-1"], ["2"]],
    ["trait-ladder", 3, ["2-1"], ["2"]],
  ]);
  for (const { id, apiName, rule, note, groups } of AUGMENT_LOOT) {
    ok(apiName.startsWith("DA_") && rule && note, id);
    for (const { rows } of groups) {
      ok(rows.length, id);
      for (const { condition, chance, rewards } of rows) {
        ok(condition, id);
        ok(chance === null || (chance > 0 && chance <= 100), id);
        ok(rewards.every(({ kind, count }) => lootReward(kind).label && Number.isSafeInteger(count) && count > 0), id);
      }
    }
  }
});

test("dice sheets expose gaps and Call to Chaos preserves the ten-option estimate", () => {
  const [slight] = sheet("slightly-magic-roll").groups;
  deepEqual(slight.rows.map(row => row.condition), ["1", "2", "3", "4", "5", "6"]);
  deepEqual(slight.rows[4].rewards, []);
  ok(slight.rows.every(row => row.chance === null));
  ok(sheet("magic-roll").groups[0].rows.some(row => row.condition.includes("Secret")));
  ok(sheet("expected-unexpectedness").groups.every(group => group.rows.length === 5 && group.rows.every(row => row.chance === null)));
  equal(sheet("call-to-chaos").groups[0].rows.length, 10);
  equal(sheet("call-to-chaos").groups[0].rows.reduce((sum, row) => sum + row.chance, 0), 100);
});

test("champion candidates carry class emblem IDs and the right star level", () => {
  for (const [id, stars] of [["backline-blueprint", 1], ["frontline-foundation", 2]]) {
    const rows = sheet(id).groups[0].rows;
    ok(rows.every(row => row.unit?.endsWith("19") && row.emblem && row.emblemName.endsWith("Emblem") && row.stars === stars));
    ok(rows.every(row => row.chance === null));
  }
  ok(sheet("frontline-foundation").groups[0].rows.some(row => row.unit === "DA_Kennen19" && row.emblem === "DA_Bodyguard19_Emblem"));
});

test("Trait Ladder preserves Riot 19.1C’s breakpoints and payouts", () => {
  const rows = sheet("trait-ladder").groups[0].rows;
  deepEqual([...new Set(rows.map(row => row.condition))], [
    "On pick", "2 traits", "3 traits", "4 traits", "5 traits", "6 traits", "7 traits", "8 traits", "9 traits", "13 traits", "14 traits",
  ]);
  const payout = breakpoint => rows.find(row => row.condition === `${breakpoint} traits`).rewards.map(row => [row.kind, row.count]);
  deepEqual(payout(9), [["champion5", 3], ["gold", 20], ["chest", 1]]);
  deepEqual(payout(13), [["radiantGloves", 1], ["duplicator", 1], ["gold", 30], ["remover", 1]]);
});

test("Tools search routes each sheet and matching reward to its section", () => {
  for (const { id, title, tier } of AUGMENT_LOOT) {
    const hit = searchTools(title).find(hit => hit.table.id === id);
    deepEqual([hit.table.tab, hit.section, hit.tier], ["augments", `${title} sheet`, tier]);
  }
  const rewards = sheet("trait-ladder").groups[0].rows;
  const index = rewards.findIndex(row => row.condition === "13 traits");
  ok(searchTools("trait ladder 13 duplicator").some(hit => hit.anchor === lootRowId("trait-ladder", "2", index)));
  ok(searchTools("frontline foundation kennen bodyguard").some(hit => hit.section === "Frontline Foundation sheet" && hit.anchor));
});

test("solo rounds distinguish unknown clears and stay searchable under Loot", () => {
  deepEqual(SOLO_ROUNDS, [{ stage: "1-3", clears: null }, { stage: "1-4", clears: null }]);
  const [index] = searchTools("solo 1-costs");
  deepEqual([index.table.tab, index.section], ["loot", "Solo 1-costs"]);
  for (const { stage } of SOLO_ROUNDS) {
    const hit = searchTools(`solo stage ${stage}`).find(hit => hit.table.id === "solo-1-costs");
    equal(hit.anchor, soloRoundId(stage));
  }
});
