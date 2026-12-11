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
const { expedition, magicRoll } = data.lootTables;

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
const reward = (kind, count = 1, maxCount) => ({ kind, count, ...(maxCount === undefined ? {} : { maxCount }) });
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
      assert.notEqual(strategy, "Repeat", "Check star level before importing this champion reward");
      kind = `champion${costs[0]}`;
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
// Dates printed on the approved LittleBuddyBot Set 19 reference sheets.
const referenceDates = {
  expedition: "2026-08-26",
  "magic-roll": "2026-09-10",
  "call-to-chaos": "2026-08-26",
  "expected-unexpectedness": "2026-10-21",
  "backline-blueprint": "2026-12-03",
  "frontline-foundation": "2026-12-03",
  "slightly-magic-roll": "2026-08-26",
  "trait-ladder": "2026-12-03",
  "solo-1-costs": "2026-12-03",
};
const aug = (id, apiName, groups, note = "") => {
  const entry = augments.find(augment => augment.apiName === apiName);
  assert.ok(entry && !entry.disabled && [1, 2, 3].includes(entry.tier), apiName);
  assert.ok(entry.stages.length && entry.stages.every(stage => data.augmentRounds.includes(stage)), apiName);
  return { id, apiName, title: label(entry.name), tier: entry.tier, rounds: entry.stages, rule: label(entry.description), groups, note };
};
const dice = key => bundle(magicRoll[key].contents);

// Riot 19.1C takes precedence over the older LittleBuddyBot table.
const patches = JSON.parse(readFileSync(new URL("../src/full-app/tft/patchFixture.json", import.meta.url), "utf8"));
const patch = patches["19.1"];
const ladder = [...patch.steps.flatMap(step => step.sections), ...patch.sections]
  .flatMap(section => section.entries).find(entry => entry.name === "Trait Ladder");
const [removed, nine, thirteen] = ladder.groups.flatMap(({ lines }) => lines);
assert.match(removed.text, /Removed breakpoints 10, 11, and 12/);
assert.equal(nine.after, "3x 5 cost, 20g, Lucky Item Chest");
assert.equal(thirteen.after, "Radiant TG, champion duplicator, 30g, remover");
const ladderRows = [
  [2, [reward("gold"), reward("reforger")]],
  [3, [reward("gold", 3)]],
  [4, [reward("gold", 5)]],
  [5, [reward("component")]],
  [6, [reward("gold", 7)], 50],
  [6, [reward("champion3", 2)], 50],
  [7, [reward("gold", 2), reward("componentAnvil")]],
  [8, [reward("uniqueComponent", 2)], 57],
  [8, [reward("completedAnvil")], 43],
  [9, [reward("champion5", 3), reward("gold", 20), reward("chest")]],
  [13, [reward("radiantGloves"), reward("duplicator"), reward("gold", 30), reward("remover")]],
  [14, [reward("gold", 10), reward("masterwork")]],
].map(([number, rewards, chance = 100]) => row(`${number} traits`, rewards, chance));

function classRewards(cost, stars, pairs) {
  return pairs.map(([name, className]) => {
    const unit = champions.find(unit => unit.name === name && unit.cost === cost);
    const trait = traits.find(trait => trait.type === "class" && trait.name === className && unit
      && Object.hasOwn(unit.traitContributions, trait.apiName));
    assert.ok(trait, `Missing ${name} / ${className} in TFTAcademy catalog`);
    const emblem = items.find(item => item.type === "emblems"
      && (item.trait === trait.apiName || item.apiName === `${trait.apiName}_Emblem`));
    assert.ok(emblem, `Missing ${className} emblem`);
    return {
      ...row(label(unit.name), [reward("emblem")]),
      unit: apiId(unit.apiName), stars,
      emblem: apiId(emblem.apiName), emblemName: label(emblem.name),
    };
  });
}

const poolOdds = "The source lists the reward pool. Individual champion odds are unknown.";
const result = [
  aug("expedition", "DA_Expedition", [group("2", [
    row("On pick", [reward("champion3")], 100),
    row("Sacrifice 33 gold in champions", [...bundle(expedition.DT_Expedition.contents), reward("champion5", 2)], 100),
  ])]),
  aug("magic-roll", "DA_MagicRoll", [group("3", [
    row("Sum 4–8", [reward("boardHealth", 250)], 25),
    row("Sum 9–11", [reward("twoStarChampion1"), reward("twoStarChampion2", 2), reward("twoStarChampion3")], 36),
    row("Sum 12–15", [reward("sameComponent", 4), reward("reforger")], 32),
    row("Sum 16–17", [reward("pan"), reward("component", 2)], 4),
    row("111, 222 or 333", [reward("gold", 4, 6), reward("lesserDuplicator", 3)], 1.4),
    row("444, 555 or 666", [reward("cape")], 1.4),
    row("626", [reward("magicEgg")], 0.5),
  ])], "Triples and 626 results take precedence over sums. Odds are rounded. The special egg hatches in 3 turns for 5 gold, two 5-cost champions and a Tactician’s Crown."),
  // TFTAcademy's Set 19 Call to Chaos sheet lists ten bundles and assumes equal odds.
  aug("call-to-chaos", "DA_CallToChaos", [group("4", [
    [reward("gold", 58)], [reward("gloves", 3), reward("remover")],
    [reward("radiantChest"), reward("gold", 8), reward("remover")],
    [reward("chest", 3), reward("remover")], [reward("uniqueComponent", 6)],
    [reward("spatula"), reward("pan"), reward("componentAnvil", 2)],
    [reward("egg"), reward("completedAnvil")], [reward("golem")],
    [reward("reroll", 40)], [reward("xp", 64)],
  ].map(rewards => row("On pick", rewards, 10)))],
    "TFTAcademy estimates 10% across ten bundles. LittleBuddyBot lists 11% across nine and omits RNGolem. Live weights and RNGolem items are unknown."),
  aug("expected-unexpectedness", "DA_ExpectedUnexpectedness", [2, 3, 4].map(stage =>
    group(String(stage), [
      ...[25, 36, 32, 4].map((chance, index) => row("Sum unknown", dice(`DT_ExpectedUnexpectednessReward${index + 1}Stage${stage}`), chance)),
      row("Jackpot", dice(`DT_ExpectedUnexpectednessJackpotRewardStage${stage}`), 3),
    ])), "Odds are rounded. Exact roll conditions are unknown."),
  aug("backline-blueprint", "DA_BacklineBlueprint", [group("2", classRewards(3, 1, [
    ["Bard", "Swiftstriker"], ["Briar", "Slayer"], ["Evelynn", "Renegade"], ["Malzahar", "Prodigy"],
    ["Senna", "Hitmaker"], ["Syndra", "Choreographer"], ["Viego", "Slayer"],
  ]))], poolOdds),
  aug("frontline-foundation", "DA_FrontlineFoundation", [group("2", classRewards(1, 2, [
    ["Elise", "Frontman"], ["Kennen", "Bodyguard"], ["Kobuko", "Frontman"], ["Lillia", "Bodyguard"],
    ["Olaf", "Juggernaut"], ["Sett", "Frontman"], ["Taric", "Juggernaut"],
  ]))], poolOdds),
  aug("slightly-magic-roll", "DA_SlightlyMagicRoll", [group("2", [
    row("1", dice("DT_SlightlyMagicReward1")),
    row("2", dice("DT_SlightlyMagicReward2")),
    row("3", [reward("gold", 3), reward("twoStarChampion2")]),
    row("4", dice("DT_SlightlyMagicReward4")),
    row("5", [reward("boardHealth", 160)]),
    row("6", dice("DT_SlightlyMagicReward6")),
  ])], "Individual die-face odds are unknown."),
  aug("trait-ladder", "DA_TraitLadder", [group("2", [row("On pick", [reward("emblem")], 100), ...ladderRows])],
    "Riot 19.1C removed 10–12 and updated rewards at 9 and 13."),
];

const intro = data.stages.find(stage => stage.stage === 1).rounds.filter(round => ["intro2", "intro3"].includes(round.type));
assert.deepEqual(intro.map(round => round.id), ["1-3", "1-4"]);
const soloNames = { "1-3": ["Katarina", "Kayn", "Kennen", "Lillia", "Olaf", "Taric"], "1-4": ["Kennen"] };
const soloRounds = intro.map(({ id: stage }) => ({
  stage,
  clears: soloNames[stage].map(name => {
    const unit = champions.find(unit => unit.name === name && unit.cost === 1);
    assert.ok(unit, name);
    return { unit: apiId(unit.apiName), name, placement: "Anywhere" };
  }),
}));
const output = [
  "// Generated by scripts/build-tft-augment-loot.mjs from LittleBuddyBot, MetaTFT, TFTAcademy and Riot.",
  `export const LITTLE_BUDDY_DATES: Readonly<Partial<Record<string, string>>> = ${JSON.stringify(referenceDates, null, 2)};`,
  `export const AUGMENT_LOOT = [\n${result.map(({ groups, ...sheet }) =>
    `  { ...${JSON.stringify(sheet)}, groups: [\n${groups.map(({ stage, rows }) =>
      `    { stage: ${JSON.stringify(stage)}, rows: [\n${rows.map(entry => `      ${JSON.stringify(entry)},`).join("\n")}\n    ] },`
    ).join("\n")}\n  ] },`).join("\n")}\n] as const;`,
  "type SoloClear = { unit: string; name: string; placement: string };",
  "export const SOLO_ROUNDS: readonly { stage: string; clears: readonly SoloClear[] | null }[] = [",
  ...soloRounds.map(round => `  ${JSON.stringify(round)},`),
  "];",
  "",
].join("\n");
writeFileSync(new URL("../src/full-app/tft/augmentLootData.ts", import.meta.url), output);
