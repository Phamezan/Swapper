import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { AUGMENT_LOOT, LITTLE_BUDDY_DATES, SOLO_ROUNDS } from "./augmentLootData.ts";
import { lootReward } from "./lootIcons.ts";
import { TOOL_TABLES } from "./toolsData.ts";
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
  for (const { id, apiName, rule, groups } of AUGMENT_LOOT) {
    ok(apiName.startsWith("DA_") && rule, id);
    for (const { rows } of groups) {
      ok(rows.length, id);
      for (const { condition, chance, rewards } of rows) {
        ok(condition, id);
        ok(chance === null || (chance > 0 && chance <= 100), id);
        ok(rewards.length && rewards.every(({ kind, count, maxCount }) => lootReward(kind).label
          && Number.isSafeInteger(count) && count > 0
          && (maxCount === undefined || (Number.isSafeInteger(maxCount) && maxCount > count))), id);
      }
    }
  }
});

test("Magic Roll and Expected Unexpectedness preserve source odds and associate them with the right bundles", () => {
  const { rows } = sheet("magic-roll").groups[0];
  deepEqual(rows.map(({ condition, chance }) => [condition, chance]), [
    ["Sum 4–8", 25], ["Sum 9–11", 36], ["Sum 12–15", 32], ["Sum 16–17", 4],
    ["111, 222 or 333", 1.4], ["444, 555 or 666", 1.4], ["626", 0.5],
  ]);
  deepEqual(rows[1].rewards.map(({ kind, count }) => [kind, count]), [
    ["twoStarChampion1", 1], ["twoStarChampion2", 2], ["twoStarChampion3", 1],
  ]);
  deepEqual(rows[4].rewards[0], { kind: "gold", count: 4, maxCount: 6 });
  equal(rows[6].rewards[0].kind, "magicEgg");
  ok(sheet("magic-roll").note.includes("hatches in 3 turns"));
  for (const { rows } of sheet("expected-unexpectedness").groups) {
    deepEqual(rows.map(({ chance }) => chance), [25, 36, 32, 4, 3]);
    equal(rows.find(row => row.chance === 25).rewards[0].kind, "gold");
    equal(rows.find(row => row.chance === 3).condition, "Jackpot");
  }
});

test("Slightly Magic Roll has all six rewards and Call to Chaos keeps the ten-option estimate", () => {
  const [slight] = sheet("slightly-magic-roll").groups;
  deepEqual(slight.rows.map(row => row.condition), ["1", "2", "3", "4", "5", "6"]);
  deepEqual(slight.rows[4].rewards, [{ kind: "boardHealth", count: 160 }]);
  ok(slight.rows.every(row => row.chance === null));
  equal(sheet("call-to-chaos").groups[0].rows.length, 10);
  equal(sheet("call-to-chaos").groups[0].rows.reduce((sum, row) => sum + row.chance, 0), 100);
});

test("Expedition includes the scripted 5-cost pair in the 33-gold payout", () => {
  const [picked, cashout] = sheet("expedition").groups[0].rows;
  deepEqual(picked.rewards, [{ kind: "champion3", count: 1 }]);
  equal(cashout.condition, "Sacrifice 33 gold in champions");
  deepEqual(cashout.rewards.find(({ kind }) => kind === "champion5"), { kind: "champion5", count: 2 });
});

test("source-listed champions carry class emblem IDs and the right star level", () => {
  for (const [id, stars] of [["backline-blueprint", 1], ["frontline-foundation", 2]]) {
    const rows = sheet(id).groups[0].rows;
    equal(rows.length, 7);
    ok(rows.every(row => row.unit?.endsWith("19") && row.emblem && row.emblemName.endsWith("Emblem") && row.stars === stars));
    ok(rows.every(row => row.chance === null));
  }
  ok(sheet("frontline-foundation").groups[0].rows.some(row => row.unit === "DA_Kennen19" && row.emblem === "DA_Bodyguard19_Emblem"));
  deepEqual(sheet("backline-blueprint").groups[0].rows.filter(row => row.unit === "DA_Viego19").map(row => row.emblemName), ["Slayer Emblem"]);
});

test("Trait Ladder preserves Riot 19.1C’s breakpoints and payouts", () => {
  const rows = sheet("trait-ladder").groups[0].rows;
  deepEqual([...new Set(rows.map(row => row.condition))], [
    "On pick", "2 traits", "3 traits", "4 traits", "5 traits", "6 traits", "7 traits", "8 traits", "9 traits", "13 traits", "14 traits",
  ]);
  const payout = breakpoint => rows.find(row => row.condition === `${breakpoint} traits`).rewards.map(row => [row.kind, row.count]);
  deepEqual(payout(7), [["gold", 2], ["componentAnvil", 1]]);
  deepEqual(payout(9), [["champion5", 3], ["gold", 20], ["chest", 1]]);
  deepEqual(payout(13), [["radiantGloves", 1], ["duplicator", 1], ["gold", 30], ["remover", 1]]);
  deepEqual(payout(14), [["gold", 10], ["masterwork", 1]]);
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

test("solo clears show the right champions and placement and remain searchable under Loot", () => {
  deepEqual(SOLO_ROUNDS.map(({ stage, clears }) => [stage, clears.map(({ name }) => name)]), [
    ["1-3", ["Katarina", "Kayn", "Kennen", "Lillia", "Olaf", "Taric"]], ["1-4", ["Kennen"]],
  ]);
  ok(SOLO_ROUNDS.every(({ clears }) => clears.every(({ unit, placement }) => unit.endsWith("19") && placement === "Anywhere")));
  const [index] = searchTools("solo 1-costs");
  deepEqual([index.table.tab, index.section], ["loot", "Solo 1-costs"]);
  for (const { stage } of SOLO_ROUNDS) {
    const hit = searchTools(`solo stage ${stage}`).find(hit => hit.table.id === "solo-1-costs");
    equal(hit.anchor, soloRoundId(stage));
  }
  const kennen = searchTools("solo 1-4 kennen").find(hit => hit.table.id === "solo-1-costs");
  equal(kennen.anchor, "solo-round-1-4-DA_Kennen19");
});

test("LittleBuddyBot source badges carry the published image dates", () => {
  deepEqual(LITTLE_BUDDY_DATES, {
    expedition: "2026-08-26",
    "magic-roll": "2026-09-10",
    "call-to-chaos": "2026-08-26",
    "expected-unexpectedness": "2026-10-21",
    "backline-blueprint": "2026-12-03",
    "frontline-foundation": "2026-12-03",
    "slightly-magic-roll": "2026-08-26",
    "trait-ladder": "2026-12-03",
    "solo-1-costs": "2026-12-03",
  });
  for (const id of Object.keys(LITTLE_BUDDY_DATES)) {
    ok(TOOL_TABLES.find(table => table.id === id).sources.includes("LittleBuddyBot"), id);
  }
});
