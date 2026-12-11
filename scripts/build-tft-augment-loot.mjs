// Run: node scripts/build-tft-augment-loot.mjs
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const SET = 19;
const META = "https://data.metatft.com/lookups/latest_TFTSet19_tables.json";
const ACADEMY = "https://tftacademy.com/api/assets";
const get = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
};
const assetList = async kind => {
  const data = (await get(`${ACADEMY}/${kind}?set=${SET}`))[kind];
  assert.ok(Array.isArray(data) && data.length);
  return data.filter(entry => entry.set === SET);
};
const [data, augments, champions, traits, items] = await Promise.all([
  get(META), ...["augments", "champions", "traits", "items"].map(assetList),
]);
assert.equal(data._metadata?.set, `TFTSet${SET}`);
assert.equal(data._metadata?.schemaVersion, 2);
const { expedition, traitLadder, magicRoll } = data.lootTables;

const apiId = value => {
  assert.ok(typeof value === "string" && /^[A-Za-z0-9_]+$/.test(value), `Invalid API ID: ${value}`);
  return value;
};
const label = value => {
  assert.ok(typeof value === "string" && /^[^<>\x00-\x1f]{1,250}$/.test(value), `Invalid label: ${value}`);
  return value;
};
const itemKeys = {
  DA_GoldTable: "gold", DA_Components: "component", DA_CompletedItems: "completed",
  DA_AnvilComponent: "componentAnvil", DA_AnvilCompletedItems: "completedAnvil",
  DT_AnvilCompletedItems: "completedAnvil", DA_AnvilArtifact: "artifactAnvil",
  DA_MasterworkUpgrade: "masterwork", DA_OneShopRerollTable: "reroll",
  DA_LuckyItemChest: "chest", DA_Reforger: "reforger", DA_TacticiansCrown: "crown",
  DA_TacticiansCape: "cape", DA_Component_FryingPan: "pan",
  DA_Consumable_ItemRemover: "remover", DA_ThiefsGlovesRadiant: "radiantGloves",
  DA_Consumable_ChampionDuplicator: "duplicator", DA_Consumable_LesserChampionDuplicator: "lesserDuplicator",
};
const reward = (kind, count = 1) => ({ kind, count });
function bundle(entries) {
  assert.ok(Array.isArray(entries) && entries.length > 0);
  const counts = new Map();
  for (const { apiName, count, costs, filters, strategy, contents } of entries) {
    apiId(apiName);
    assert.ok(Number.isSafeInteger(count) && count > 0);
    if (strategy === "All") {
      assert.equal(count, 1);
      for (const part of bundle(contents)) counts.set(part.kind, (counts.get(part.kind) ?? 0) + part.count);
      continue;
    }
    assert.ok(["Normal", "Repeat", "Unique"].includes(strategy));
    let kind = Object.hasOwn(itemKeys, apiName) ? itemKeys[apiName] : null;
    if (apiName === "DT_Shared_ChampionsTable") {
      assert.ok(costs?.length === 1 && [1, 2, 3, 4, 5].includes(costs[0]));
      kind = strategy === "Repeat" ? `championCopies${costs[0]}` : `champion${costs[0]}`;
    }
    if (apiName === "DT_Shared_ItemsTable") {
      assert.deepEqual(filters?.[0]?.requiredTags, ["Item.Equippable.Item.Emblem"]);
      kind = "emblem";
    }
    assert.ok(kind, `Unmapped reward: ${apiName}`);
    counts.set(kind, (counts.get(kind) ?? 0) + count);
  }
  return Array.from(counts, ([kind, count]) => reward(kind, count));
}

const row = (condition, rewards, chance = null) => ({ condition, rewards, chance });
const group = (stage, rows) => ({ stage, rows });
const aug = (id, apiName, groups, note) => {
  const entry = augments.find(augment => augment.apiName === apiName);
  assert.ok(entry && !entry.disabled && [1, 2, 3].includes(entry.tier), apiName);
  assert.ok(entry.stages.length && entry.stages.every(stage => data.augmentRounds.includes(stage)), apiName);
  return { id, apiName, title: label(entry.name), tier: entry.tier, rounds: entry.stages, rule: label(entry.description), groups, note };
};
const dice = key => bundle(magicRoll[key].contents);
const pbe = "Bundles from MetaTFT’s Set 19 PBE data. Live values are unverified.";

// Riot 19.1C takes precedence over the earlier MetaTFT snapshot.
const patches = JSON.parse(readFileSync(new URL("../src/full-app/tft/patchFixture.json", import.meta.url), "utf8"));
const patch = patches["19.1"];
const ladder = [...patch.steps.flatMap(step => step.sections), ...patch.sections]
  .flatMap(section => section.entries).find(entry => entry.name === "Trait Ladder");
const [removed, nine, thirteen] = ladder.groups.flatMap(({ lines }) => lines);
assert.match(removed.text, /Removed breakpoints 10, 11, and 12/);
assert.equal(nine.after, "3x 5 cost, 20g, Lucky Item Chest");
assert.equal(thirteen.after, "Radiant TG, champion duplicator, 30g, remover");
const ladderOverride = {
  9: [reward("champion5", 3), reward("gold", 20), reward("chest")],
  13: [reward("radiantGloves"), reward("duplicator"), reward("gold", 30), reward("remover")],
};
const ladderRows = [2, 3, 4, 5, 6, 7, 8, 9, 13, 14].flatMap(number => {
  const condition = `${number} traits`;
  if (Object.hasOwn(ladderOverride, number)) return row(condition, ladderOverride[number], 100);
  return traitLadder[`DT_TraitLadder_Loot${number}`].contents.map((entry, _, options) => {
    assert.ok(options.length === 1 || (entry.chance >= 0 && entry.chance <= 1));
    return row(condition, bundle([entry]), options.length === 1 ? 100 : entry.chance * 100);
  });
});

// MetaTFT's live unit pages identify these two Academy "Specialists" as Tanks.
const tankRoleOverrides = new Set(["DA_Kennen19", "DA_Olaf19"]);
function classRewards(cost, tank) {
  const candidates = champions.filter(unit => unit.cost === cost
    && (/\bTank$/.test(unit.role) || tankRoleOverrides.has(unit.apiName)) === tank);
  const rows = candidates.flatMap(unit => traits.filter(trait => trait.type === "class"
    && Object.hasOwn(unit.traitContributions, trait.apiName)).flatMap(trait => {
    const emblem = items.find(item => item.type === "emblems"
      && (item.trait === trait.apiName || item.apiName === `${trait.apiName}_Emblem`));
    if (!emblem) return [];
    return [{
      ...row(label(unit.name), [reward("emblem")]),
      unit: apiId(unit.apiName), stars: tank ? 2 : 1,
      emblem: apiId(emblem.apiName), emblemName: label(emblem.name),
    }];
  }));
  assert.ok(rows.length);
  return rows.sort((a, b) => a.condition.localeCompare(b.condition) || a.emblemName.localeCompare(b.emblemName));
}

const candidatesNote = "Candidates from the roster’s cost, role and class. The exact augment pool, emblem pick rules and odds are unknown.";
const unknownRoll = row("Unknown", []);
const result = [
  aug("expedition", "DA_Expedition", [group("2", [
    row("On pick", [reward("champion3")], 100),
    row("Sacrifice 33 gold in champions", bundle(expedition.DT_Expedition.contents), 100),
  ])], `The cashout may have extra scripted rewards. ${pbe}`),
  aug("magic-roll", "DA_MagicRoll", [group("3", [
    ...["Reward2", "Reward3", "Reward4", "SmallJackpotReward", "JackpotReward", "SecretReward"]
      .map(key => row(key.includes("Jackpot") ? "Jackpot roll (exact result unknown)" :
        key === "SecretReward" ? "Secret roll (exact result unknown)" : "Dice total unknown", dice(`DT_MagicRoll${key}`))),
    unknownRoll,
  ])], `Exact dice totals, odds, and extra scripted rewards are unknown. ${pbe}`),
  // TFTAcademy's Set 19 Call to Chaos sheet lists ten bundles and assumes equal odds.
  aug("call-to-chaos", "DA_CallToChaos", [group("4", [
    [reward("gold", 58)], [reward("gloves", 3), reward("remover")],
    [reward("radiantChest"), reward("gold", 8), reward("remover")],
    [reward("chest", 3), reward("remover")], [reward("uniqueComponent", 6)],
    [reward("spatula"), reward("pan"), reward("componentAnvil", 2)],
    [reward("egg"), reward("completedAnvil")], [reward("golem")],
    [reward("reroll", 40)], [reward("xp", 64)],
  ].map(rewards => row("On pick", rewards, 10)))], "Estimated odds assume all ten outcomes are equally likely. The actual weights and RNGolem item details are unknown."),
  aug("expected-unexpectedness", "DA_ExpectedUnexpectedness", [2, 3, 4].map(stage =>
    group(String(stage), [
      ...[1, 2, 3, 4].map(number => row("Dice total unknown", dice(`DT_ExpectedUnexpectednessReward${number}Stage${stage}`))),
      row("Jackpot roll (exact result unknown)", dice(`DT_ExpectedUnexpectednessJackpotRewardStage${stage}`)),
    ])), `Exact dice totals and odds are unknown. ${pbe}`),
  aug("backline-blueprint", "DA_BacklineBlueprint", [group("2", classRewards(3, false))], candidatesNote),
  aug("frontline-foundation", "DA_FrontlineFoundation", [group("2", classRewards(1, true))], candidatesNote),
  aug("slightly-magic-roll", "DA_SlightlyMagicRoll", [group("2", [1, 2, 3, 4, 5, 6].map(face =>
    row(String(face), face === 5 ? [] : dice(`DT_SlightlyMagicReward${face}`))))],
    `Die weights and the face 5 reward details are unknown. ${pbe}`),
  aug("trait-ladder", "DA_TraitLadder", [group("2", [row("On pick", [reward("emblem")], 100), ...ladderRows])],
    "Riot 19.1C removed 10–12 and updated 9 and 13. Other breakpoints and live odds are unverified (MetaTFT PBE)."),
];

const intro = data.stages.find(stage => stage.stage === 1).rounds.filter(round => ["intro2", "intro3"].includes(round.type));
assert.deepEqual(intro.map(round => round.id), ["1-3", "1-4"]);
const output = [
  "// Generated by scripts/build-tft-augment-loot.mjs from MetaTFT, TFTAcademy and Riot.",
  `export const AUGMENT_LOOT = [\n${result.map(({ groups, ...sheet }) =>
    `  { ...${JSON.stringify(sheet)}, groups: [\n${groups.map(({ stage, rows }) =>
      `    { stage: ${JSON.stringify(stage)}, rows: [\n${rows.map(entry => `      ${JSON.stringify(entry)},`).join("\n")}\n    ] },`
    ).join("\n")}\n  ] },`).join("\n")}\n] as const;`,
  "type SoloClear = { unit: string; name: string; placement: string };",
  "export const SOLO_ROUNDS: readonly { stage: string; clears: readonly SoloClear[] | null }[] = [",
  ...intro.map(round => `  { stage: ${JSON.stringify(round.id)}, clears: null },`),
  "];",
  "",
].join("\n");
writeFileSync(new URL("../src/full-app/tft/augmentLootData.ts", import.meta.url), output);
