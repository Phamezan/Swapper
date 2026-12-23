import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { output } from "../../../scripts/build-tft-overlay-tools.mjs";
import { PRISMATIC } from "./toolsData.ts";
import explorer from "./explorerFixture.json" with { type: "json" };

const tools = JSON.parse(readFileSync(output, "utf8"));
const embedded = new Set(readdirSync(new URL("./loot/", output)).map(file => "DA_" + file.replace(/\.webp$/, "")));
const { catalog } = explorer;
const hasArt = id => Boolean(
  tools.art[id] || embedded.has(id) || catalog.champions[id]?.icon_url ||
  catalog.items[id]?.icon_url || catalog.traits[id]?.icon_url
);

const isNonRewardRow = (sheetId, group, row, index) =>
  (sheetId === "cheat-code" && row.label.includes("→")) ||
  (sheetId === "prismatic" && index === 0);

test("every row in tools.json obeys structured rewards rules", () => {
  let rowsWithRewards = 0;
  for (const sheet of tools.sheets) {
    for (const group of sheet.groups) {
      group.rows.forEach((row, index) => {
        const ctx = `${sheet.id} / ${group.title} / ${row.label}`;
        assert.ok(Array.isArray(row.rewards), `Missing rewards array on ${ctx}`);
        if (isNonRewardRow(sheet.id, group, row, index)) {
          assert.equal(row.icons.length, 0, `Non-reward row unexpectedly has icons on ${ctx}`);
          assert.equal(row.rewards.length, 0, `Non-reward row unexpectedly has rewards on ${ctx}`);
          return;
        }
        assert.ok(row.rewards.length > 0, `Reward row has empty rewards on ${ctx}`);
        rowsWithRewards++;

        for (const entry of row.rewards) {
          assert.deepEqual(Object.keys(entry).sort(), ["icon", "name", "qty"], `Unexpected keys on ${ctx}`);
          assert.equal(typeof entry.name, "string", `Non-string name on ${ctx}`);
          assert.ok(entry.name.trim().length > 0, `Empty name on ${ctx}`);
          if (entry.icon === null) {
            assert.equal(entry.qty, null, `No-icon reward must have qty null on ${ctx}`);
          } else {
            assert.equal(typeof entry.icon, "string", `Invalid icon on ${ctx}`);
            assert.ok(hasArt(entry.icon), `Missing art for reward icon ${entry.icon} on ${ctx}`);
            if (entry.icon === "assistgivegold") {
              assert.ok(
                entry.name === "Gold" || entry.name === "Gold (amount unconfirmed)",
                `Gold reward must be named Gold on ${ctx}, got ${entry.name}`
              );
            }
          }
          if (entry.qty !== null) {
            assert.equal(typeof entry.qty, "string", `qty must be string or null on ${ctx}`);
            assert.notEqual(entry.qty, "1", `qty must be null when 1 on ${ctx}`);
            assert.match(entry.qty, /^\d+(?:–\d+)?$/, `Invalid qty ${entry.qty} on ${ctx}`);
          }
        }

        // Every icon in icons[] must have exactly one rewards entry, in the same order.
        const iconEntries = row.rewards.filter(r => r.icon !== null).map(r => r.icon);
        assert.ok(iconEntries.length >= row.icons.length, `Fewer icon rewards than icons[] on ${ctx}`);
        assert.deepEqual(iconEntries.slice(0, row.icons.length), row.icons, `Icon order mismatch on ${ctx}`);
        for (const extra of iconEntries.slice(row.icons.length)) {
          assert.ok(!row.icons.includes(extra), `Duplicate icon ${extra} in rewards on ${ctx}`);
        }
      });
    }
  }
  assert.ok(rowsWithRewards > 250, `Expected >250 reward rows, saw ${rowsWithRewards}`);
});

test("every sheet header image resolves to native art", () => {
  const byId = new Map(tools.sheets.map(s => [s.id, s]));
  for (const sheet of tools.sheets) {
    assert.ok(sheet.image, `Missing sheet header image for ${sheet.id}`);
    assert.ok(hasArt(sheet.image), `Missing art for sheet header ${sheet.id}: ${sheet.image}`);
  }
  for (const [id, expected] of [
    ["shop", "reroll_default"],
    ["pool", "DA_19_Ahri"],
    ["xp", "boost_default"],
    ["player-damage", "DA_SteadfastHeart"],
    ["augment-odds", "prismaticdestiny_iii"],
    ["magic-roll", "DA_MagicRoll"],
    ["cheat-code", "DA_CheatCodeGold"],
    ["expedition", "DA_Expedition"],
    ["slightly-magic-roll", "DA_SlightlyMagicRoll"],
    ["backline-blueprint", "DA_BacklineBlueprint"],
    ["frontline-foundation", "DA_FrontlineFoundation"],
    ["trait-ladder", "DA_TraitLadder"],
    ["call-to-chaos", "DA_CallToChaos"],
    ["expected-unexpectedness", "DA_ExpectedUnexpectedness"],
    ["pve", "loot-orb-unreal-blue"],
    ["solo-1-costs", "doubleup_assistarmory_champ_1c"],
  ]) {
    assert.equal(byId.get(id)?.image, expected);
    assert.ok(tools.art[expected], `${id} header ${expected} missing from tools.json art map`);
  }
});

test("spot-checks structured reward quantities, ranges, text-only and gap-filled rows", () => {
  const rows = id => tools.sheets.find(s => s.id === id).groups.flatMap(g => g.rows);

  const egg2 = rows("golden-egg").find(r => r.label === "2 Crowns, Thief's Gloves, 30 gold");
  assert.deepEqual(egg2.rewards, [
    { icon: "DA_TacticiansCrown", qty: "2", name: "Tactician's Crown" },
    { icon: "DA_ThiefsGloves", qty: null, name: "Thief's Gloves" },
    { icon: "assistgivegold", qty: "30", name: "Gold" },
  ]);

  const egg5 = rows("golden-egg").find(r => r.label === "Crown, 2 Champion Duplicators, 4 random 5-costs, 30 gold");
  assert.deepEqual(egg5.rewards, [
    { icon: "DA_TacticiansCrown", qty: null, name: "Tactician's Crown" },
    { icon: "DA_Consumable_ChampionDuplicator", qty: "2", name: "Champion Duplicator" },
    { icon: "doubleup_assistarmory_champ_5c", qty: "4", name: "Random 5-cost" },
    { icon: "assistgivegold", qty: "30", name: "Gold" },
  ]);

  const hp = rows("magic-roll").find(r => r.label === "+250 HP per unit");
  assert.deepEqual(hp.rewards, [{ icon: null, qty: null, name: "+250 HP per unit" }]);

  const range = rows("magic-roll").find(r => r.label === "4–6 gold, 3× Lesser Champion Duplicator");
  assert.deepEqual(range.rewards, [
    { icon: "assistgivegold", qty: "4–6", name: "Gold" },
    { icon: "DA_Consumable_LesserChampionDuplicator", qty: "3", name: "Lesser Champion Duplicator" },
  ]);

  const pentakillPlus = tools.sheets.find(s => s.id === "prismatic")
    .groups.find(g => g.title === "Pentakill").rows.find(r => r.kind === "plus");
  assert.deepEqual(pentakillPlus.rewards.at(-1), { icon: "assistgivegold", qty: "6", name: "Gold" });

  const kdaBase = tools.sheets.find(s => s.id === "prismatic")
    .groups.find(g => g.title === "K/DA").rows.find(r => r.kind === "base");
  assert.deepEqual(kdaBase.rewards.slice(3), [
    { icon: "t_consumable_tinychampionduplicator", qty: "2", name: "Tiny Champion Duplicator" },
    { icon: "DA_Consumable_LesserChampionDuplicator", qty: null, name: "Lesser Champion Duplicator" },
    { icon: "assistgivegold", qty: "10", name: "Gold" },
  ]);

  const kdaPlus = tools.sheets.find(s => s.id === "prismatic")
    .groups.find(g => g.title === "K/DA").rows.find(r => r.kind === "plus");
  assert.deepEqual(kdaPlus.rewards.slice(3), [
    { icon: "DA_Consumable_LesserChampionDuplicator", qty: null, name: "Lesser Champion Duplicator" },
    { icon: "reroll_default", qty: "8", name: "Shop reroll" },
  ]);

  const ionic = tools.sheets.find(s => s.id === "prismatic").groups.find(g => g.title === "Ionic Spark").rows[0];
  assert.match(ionic.label, /2-star Ionic Spark member starts combat in the fansign hex/);
  assert.match(ionic.quest.goals[0].text, /2-star Ionic Spark starts combat in fansign hex/);
  assert.match(ionic.quest.reward, /\b700\b/);

  const td = tools.sheets.find(s => s.id === "prismatic").groups.find(g => g.title === "True Damage").rows[0];
  assert.match(td.label, /Offered at 4-2 if you have 3 True Damage and 40\+ HP/);
  assert.match(td.quest.title, /offered at 4-2 with 3 True Damage and 40\+ HP/);

  const superstar = rows("encounters").find(r => r.label === "Superstar");
  assert.equal(superstar.value, "Get another copy of your starter every 3 combats, including PvE.");

  const gold23 = tools.sheets.find(s => s.id === "orbs").groups.find(g => g.title === "Gold orb Stage 2–3");
  const twoStar = gold23.rows.find(r => r.label === "5× Gold Coin, 2-star 3-cost");
  assert.deepEqual(twoStar.rewards, [
    { icon: "assistgivegold", qty: "5", name: "Gold" },
    { icon: "doubleup_assistarmory_champ_3c", qty: null, name: "2-star 3-cost" },
  ]);

  const pveGroups = tools.sheets.find(s => s.id === "pve").groups;
  for (const title of ["Stage 5 Dragon", "Stage 6+ Elder Dragon"]) {
    const dragon = pveGroups.find(g => g.title === title);
    assert.deepEqual(dragon.rows.map(r => r.value), ["66%", "33%", "On kill"]);
  }

  // R14 data fixes: rounded cheat-code odds, radiant chest icon, Pan+Spatula tokens, consistent titles, en dash.
  const cheatStage3 = tools.sheets.find(s => s.id === "cheat-code").groups.find(g => g.title === "Stage 3");
  assert.deepEqual(cheatStage3.rows.slice(0, 3).map(r => r.value), ["33.3%", "33.3%", "33.3%"]);

  const orbs = tools.sheets.find(s => s.id === "orbs");
  for (const g of orbs.groups) {
    assert.match(g.title, /^(Prismatic|Gold|Blue|Silver) orb Stage (\d+–\d+|\d+\+)$/);
    assert.ok(g.icon && hasArt(g.icon), `Missing orb group icon on ${g.title}`);
  }
  const radiantRow = orbs.groups[0].rows.find(r => r.label.includes("Radiant Lucky Item Chest"));
  assert.equal(radiantRow.rewards[0].icon, "DA_RadiantLuckyItemChest");

  for (const title of ["Gold orb Stage 2–3", "Gold orb Stage 4+"]) {
    const panSpat = orbs.groups.find(g => g.title === title).rows.find(r => r.label.includes("Frying Pan or Spatula"));
    assert.ok(panSpat.rewards.some(r => r.icon === "t_component_fryingpan"), `Missing pan in ${title}`);
    assert.ok(panSpat.rewards.some(r => r.icon === "t_component_spatula"), `Missing spatula in ${title}`);
  }
  const silver5 = orbs.groups.find(g => g.title === "Silver orb Stage 5+");
  assert.equal(silver5.rows[0].value, "–");
});

test("prismatic sheet has structured quests, completion rewards and parsed stage metadata", () => {
  const allowedGoalIcons = new Set([
    "combat", "damage-physical", "damage-magic", "mitigated", "heal",
    "gold", "star", "signature", "units",
  ]);
  const prismatic = tools.sheets.find(s => s.id === "prismatic");
  assert.equal(prismatic.groups.length, 5);

  for (const group of prismatic.groups) {
    const [questRow, ...stageRows] = group.rows;
    assert.ok(questRow.quest, `Missing quest object on ${group.title}`);
    assert.equal(typeof questRow.quest.title, "string", `Missing quest title on ${group.title}`);
    assert.ok(questRow.quest.title.trim().length > 0, `Empty quest title on ${group.title}`);
    assert.equal(typeof questRow.quest.reward, "string", `Missing quest reward on ${group.title}`);
    assert.ok(questRow.quest.reward.trim().length > 0, `Empty quest reward on ${group.title}`);
    assert.equal(questRow.quest.reward, PRISMATIC.find(q => q.name === group.title)?.reward, `Reward mismatch on ${group.title}`);
    assert.ok(Array.isArray(questRow.quest.goals) && questRow.quest.goals.length >= 1, `Empty quest goals on ${group.title}`);

    for (const goal of questRow.quest.goals) {
      assert.deepEqual(Object.keys(goal).sort(), ["icon", "qty", "text"], `Unexpected goal keys on ${group.title}`);
      assert.ok(goal.qty === null || typeof goal.qty === "string", `Invalid goal qty on ${group.title}`);
      assert.ok(goal.icon === null || allowedGoalIcons.has(goal.icon), `Invalid goal icon ${goal.icon} on ${group.title}`);
      assert.equal(typeof goal.text, "string", `Non-string goal text on ${group.title}`);
      assert.ok(goal.text.trim().length > 0, `Empty goal text on ${group.title}`);
      assert.doesNotMatch(goal.text, /\bthe (?:chart|plan)\b/i, `Non-self-contained goal text on ${group.title}`);
      if (goal.qty !== null) {
        assert.ok(!goal.text.includes(goal.qty), `Goal text repeats qty ${goal.qty} on ${group.title}: ${goal.text}`);
      }
    }

    assert.ok(stageRows.length >= 1, `Missing stage rows on ${group.title}`);
    for (const stageRow of stageRows) {
      assert.equal(typeof stageRow.stage, "string", `Missing stage on ${group.title} / ${stageRow.label}`);
      assert.match(stageRow.stage, /^\d+-\d+(?:,\s*\d+-\d+)*$/, `Invalid stage ${stageRow.stage} on ${group.title}`);
      assert.ok(stageRow.kind === "base" || stageRow.kind === "plus", `Invalid kind ${stageRow.kind} on ${group.title}`);
      if (stageRow.kind === "plus") {
        const nonChamp = stageRow.rewards.filter(r => !r.icon || !catalog.champions[r.icon]);
        assert.ok(nonChamp.length >= 1, `Plus row missing non-champion rewards on ${group.title}`);
      }
    }
  }
});
