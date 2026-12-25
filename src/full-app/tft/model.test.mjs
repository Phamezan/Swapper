import { test } from "node:test";
import { strict as assert } from "node:assert";
import { abilityParts, availableFamilyIds, availableItemFamilies, STATS, TONE_STAT, buildItems, carryBuildOptions, CLOSED_PREVIEW, compCarry, compChangeChip, compGroups, compListAgeLabel, drawnCompGroups, failureCopy, failureKindOf, isCompListReady, listColumns, matchesPlayStyle, mergeDetailMap, orderedVersions, pinnedVariant, playStyleKeys, rankGroups, restOfBoard, recheckCompListSet, retryAfterMs, searchRank, shouldAutoRefetch, isTieredSource, mainVersion, itemFamily, itemFamilyIds, itemHolders, itemStartMatch, itemStartNote, isThiefsGloves, effectRows, fillDetails, itemStats, matchCompGroups, pickGroupLead, previewSelection, returnPreviewId, sortExperimentalGroups, unitAltBuild, unitSplashUrls, isBoardChampion, itemsFirst, manaLabel, orderedBoardUnits, relatedComps, tierGroups, unplacedIds, variantDiff, versionFit, componentIds, componentOverlap, componentFits, syncBeachPopInstruments, isBeachPopInstrument, traitRows, BEACH_POP_TRAIT, BEACH_POP_EMBLEM } from "./model.ts";

const unit = (...ids) => ids.map(api_name => ({ api_name, stars: null, items: [], board_index: null }));

function comp(id, name, tier, units, source = "TFTAcademy") {
  return {
    id, name, tier, source, source_url: "https://tftacademy.com", set: 19,
    units, traits: [], augments: [], stage_tips: [], style: null, difficulty: null,
    main_champion: "v", early_units: [], carousel: [],
  };
}

const graves = comp("a", "Vayne Graves", "A", unit("v", "g", "z", "k", "y"));
const juggs = comp("b", "AD Juggs (Vayne)", "A", unit("v", "g", "z", "k", "m"));
const jazz = comp("c", "Jazz Vayne", "B", unit("v", "g", "z", "y", "m"));
const bridge = comp("bridge", "Bridge", "A", unit("v", "1", "2", "3"));
const side = comp("side", "Side", "C", unit("v", "1", "2", "9"));
const far = comp("far", "Far", "A", unit("v", "2", "9", "8"));

test("same carry and board collapse to one row in the best tier, source order on a tie", () => {
  const kayle = comp("kayle", "Kayle", "A", unit("k", "g", "z", "y", "m"));
  kayle.main_champion = "k";
  const groups = compGroups([graves, juggs, jazz, kayle]);
  const vayne = groups.find(group => group.variants.some(row => row.id === "a"));
  assert.equal(groups.length, 2);
  assert.equal(vayne.comp.id, "a");
  assert.equal(vayne.variants.map(row => row.id).join(","), "a,b,c");
  assert.deepEqual(compGroups([juggs, graves, { ...jazz, tier: "S" }]).map(group => group.comp.id), ["c"]);
  assert.equal(compGroups([graves, juggs])[0].comp.id, "a");
});

test("a shared carry with too little of the board stays its own comp, and sources stay apart", () => {
  assert.equal(compGroups([comp("thin-a", "A", "A", unit("v", "1", "2", "3")), comp("thin-b", "B", "A", unit("v", "1", "9", "8"))]).length, 2);
  const otherSource = { ...juggs, id: "meta", source: "MetaTFT" };
  const groups = compGroups([graves, otherSource]);
  assert.deepEqual(groups.map(group => group.comp.id), ["a", "meta"]);
});

test("explicit variant groups collapse even when the boards differ, best tier wins", () => {
  const one = { ...comp("v1", "JAXD", "A", unit("v", "1", "2", "3")), variant_group: "jax", variant_order: 1 };
  const two = { ...comp("v2", "JAXD Alt", "S", unit("v", "4", "5", "6")), variant_group: "jax", variant_order: 0 };
  const other = { ...comp("v3", "Other", "A", unit("v", "1", "2", "9")), variant_group: "other" };
  const groups = compGroups([one, two, other]);
  assert.equal(groups.length, 2);
  const jax = groups.find(group => group.comp.variant_group === "jax");
  assert.equal(jax.comp.id, "v2");
  assert.deepEqual(jax.variants.map(row => row.id), ["v2", "v1"]);
});

test("variants connected through a middle board stay one cluster", () => {
  const cluster = relatedComps(bridge, [bridge, side, far]);
  assert.deepEqual(cluster.map(row => row.id), ["bridge", "side", "far"]);
  assert.equal(compGroups([bridge, side, far])[0].variants.length, 3);
});

test("board props have no champion card, and mana shows start only when the catalog sends it", () => {
  const assets = {
    champion_costs: { DA_Pyke19: 5, TFT19_Maracas: 0 },
    champion_traits: { DA_Pyke19: { DA_Renegade19: 1 } },
  };
  assert.equal(isBoardChampion("DA_Pyke19", assets), true);
  assert.equal(isBoardChampion("TFT19_Maracas", assets), false);
  assert.equal(isBoardChampion("TFT19_Idol", assets), false);
  assert.equal(manaLabel(0, 30), "0/30");
  assert.equal(manaLabel(null, 30), "0/30");
  assert.equal(manaLabel(0, null), null);
});

test("a search for any variant name still finds that comp before grouping", () => {
  const query = "jazz";
  const eligible = [graves, juggs, jazz].filter(row => row.name.toLowerCase().includes(query));
  const groups = compGroups(eligible);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].comp.name, "Jazz Vayne");
});

test("tierGroups returns all comps in a tier without default 6 or 3 card truncation", () => {
  const tenA = Array.from({ length: 10 }, (_, i) => {
    const row = comp(`a-${i}`, `Comp A${i}`, "A", unit(`carry-${i}`, "1", "2", "3"));
    row.main_champion = `carry-${i}`;
    return row;
  });
  const fiveB = Array.from({ length: 5 }, (_, i) => {
    const row = comp(`b-${i}`, `Comp B${i}`, "B", unit(`bcarry-${i}`, "4", "5", "6"));
    row.main_champion = `bcarry-${i}`;
    return row;
  });
  const groups = compGroups([...tenA, ...fiveB]);
  assert.equal(tierGroups(groups, "A").length, 10);
  assert.equal(tierGroups(groups, "B").length, 5);
});

test("orderedBoardUnits sorts placed champions by board_index, skips props, keeps unplaced order", () => {
  const row = {
    ...graves,
    units: [
      { api_name: "back", stars: 2, items: [], board_index: 27 },
      { api_name: "prop", stars: null, items: [], board_index: 5 },
      { api_name: "front", stars: 2, items: [], board_index: 2 },
      { api_name: "unplaced", stars: 2, items: [], board_index: null },
    ],
  };
  const assets = {
    champion_costs: { back: 4, prop: 0, front: 3, unplaced: 2 },
    champion_traits: { back: { t: 1 }, front: { t: 1 }, unplaced: { t: 1 } },
  };
  assert.deepEqual(orderedBoardUnits(row, assets).map(u => u.api_name), ["front", "back", "unplaced"]);
});

test("itemsFirst moves itemized units left and keeps order inside both groups", () => {
  const row = (api_name, ...items) => ({ api_name, stars: null, items, board_index: null });
  const units = [row("a"), row("b", "x"), row("c"), row("d", "x", "y", "z")];
  assert.deepEqual(itemsFirst(units).map(u => u.api_name), ["b", "d", "a", "c"]);
});

test("variantDiff highlights added units, changed items, and style shifts", () => {
  const base = { ...graves, style: "4-Cost Fast 8", units: [{ api_name: "v", stars: 2, items: ["A"], board_index: 27 }, ...unit("g", "z")] };
  const alt = { ...jazz, style: "Fast 9", units: [{ api_name: "v", stars: 2, items: ["A", "B"], board_index: 27 }, ...unit("g", "alune")] };
  const diff = variantDiff(base, alt);
  assert.deepEqual(diff.addedUnits.map(u => u.api_name), ["alune"]);
  assert.equal(diff.itemChanges.length, 1);
  assert.deepEqual(diff.itemChanges[0].addedItems, ["B"]);
  assert.equal(diff.styleChanged, true);
  assert.deepEqual(diff.summary, ["+alune", "Fast 9"]);
  assert.equal(diff.summary.some(part => part.includes("·")), false);
});

test("a unit the catalog does not list stays in the strip, as it does on the board", () => {
  const assets = { champion_costs: { prop: 0 }, champion_traits: {}, champions: {}, items: {} };
  const row = { ...graves, units: unit("new-champion", "prop") };
  assert.deepEqual(orderedBoardUnits(row, assets).map(u => u.api_name), ["new-champion"]);
  assert.deepEqual(variantDiff({ ...graves, units: [] }, row, assets).addedUnits.map(u => u.api_name), ["new-champion"]);
});

test("unplacedIds covers every variant a card can switch to, not just the lead", () => {
  const placed = { ...juggs, units: [{ api_name: "v", stars: 2, items: [], board_index: 3 }] };
  assert.deepEqual(unplacedIds([{ comp: graves, variants: [graves, placed, jazz] }]), ["a", "c"]);
});

test("fillDetails loads every comp two at a time and gives up on a dead source", async () => {
  let running = 0, peak = 0;
  const done = [];
  await fillDetails(["a", "b", "c", "d", "e"], async id => {
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setImmediate(resolve));
    running--;
    return { id };
  }, next => done.push(next.id), () => true);
  assert.equal(peak, 2);
  assert.deepEqual(done.sort(), ["a", "b", "c", "d", "e"]);

  let calls = 0;
  await fillDetails(Array.from({ length: 20 }, (_, i) => `${i}`), async () => { calls++; throw new Error("down"); }, () => {}, () => true);
  assert.ok(calls <= 4, `${calls} calls`);
});

test("unit splash prefers the set art and falls back to the base League splash", () => {
  const [set, base] = unitSplashUrls("DA_Leona19", "Leona");
  assert.match(set, /championsplashes\/da_leona19\.png$/);
  assert.match(set, /width=640/);
  assert.match(base, /characters\/leona\/skins\/base\/images\/leona_splash_centered_0\.jpg$/);
  assert.match(unitSplashUrls("DA_18_Leona", "Leona")[0], /da_18_leona\.png$/);
  const unsafe = unitSplashUrls("../x?y", "Leona");
  assert.equal(unsafe.length, 1);
  assert.match(unsafe[0], /skins\/base/);
});

test("card text drops the stray number and runtime blocks, keeping real values", () => {
  const plain = text => abilityParts(text).map(part => part.text).join("");
  assert.equal(plain('Gain <stat type="ap">40%</stat> Durability for 2 seconds. 4 \n\nActive: hit.'),
    "Gain 40% Durability for 2 seconds.\n\nActive: hit.");
  assert.equal(plain("Gain gold.\n\n 3"), "Gain gold.");
  assert.equal(plain("Reduce Magic Resist by 4."), "Reduce Magic Resist by 4.");
  assert.equal(plain('Drop 1 Gold!<TFTConditionalStyle value="0"> (Total: 0)</>'), "Drop 1 Gold!");
});

test("item stats and trait breakpoint rows", () => {
  assert.deepEqual(itemStats({ ad: 35, hp: 150, nope: 1 }).map(stat => [stat.name, stat.value]),
    [["Attack Damage", "35%"], ["Health", "150"]]);
  assert.deepEqual(effectRows(["(2) 22", "Prismatic"]), [{ need: 2, text: "22" }, { need: null, text: "Prismatic" }]);
  assert.deepEqual(effectRows(undefined, [3, 5, 5]), [{ need: 3, text: "" }, { need: 5, text: "" }]);
});

test("stat numbers keep their stat and runtime-only numbers drop with their sentence", () => {
  const gifts = abilityParts('Gifts that grant <stat type="ad">25%</stat> or <stat type="ap">25%</stat>');
  assert.deepEqual(gifts.filter(part => part.tone).map(part => STATS[TONE_STAT[part.tone]].name), ["Attack Damage", "Ability Power"]);
  const [heal] = abilityParts('<stat type="heal">100</stat>; Letters');
  assert.equal(STATS[TONE_STAT[heal.tone]].name, "Health");
  const plain = text => abilityParts(text).map(part => part.text).join("");
  const curve = '<TFTCurveTable row="BaseHealth" format="percent" icon="icon.AD, icon.AP"/>';
  assert.equal(plain(`${curve}, ${curve}x Hype`), "");
  assert.equal(plain(`Gain Health. They generate ${curve}/${curve} Hype.\n\nHit 1.5 levels!`), "Gain Health.\n\nHit 1.5 levels!");
});

const recipes = {
  items: {
    DA_Shojin: { composition: ["DA_Component_TearOfTheGoddess", "DA_Component_BFSword"] },
    DA_Steraks: { composition: ["DA_Component_BFSword", "DA_Component_GiantsBelt"] },
    DA_Warmogs: { composition: ["DA_Component_GiantsBelt", "DA_Component_GiantsBelt"] },
    DA_Artifact: {},
  },
};
const built = (...items) => comp("i", "Items", "A", [{ api_name: "v", stars: null, items, board_index: null }]);

test("component ids come from the recipes, in bench order", () => {
  assert.deepEqual(componentIds(recipes), ["DA_Component_BFSword", "DA_Component_TearOfTheGoddess", "DA_Component_GiantsBelt"]);
  assert.deepEqual(componentIds(undefined), []);
});

test("overlap counts held components the items use, copies included", () => {
  const held = { DA_Component_BFSword: 2, DA_Component_GiantsBelt: 1 };
  assert.equal(componentOverlap(built("DA_Shojin", "DA_Steraks"), held, recipes), 3);
  assert.equal(componentOverlap(built("DA_Shojin", "DA_Warmogs"), held, recipes), 2);
  assert.equal(componentOverlap(built("DA_Warmogs"), { DA_Component_GiantsBelt: 3 }, recipes), 2);
  assert.equal(componentOverlap(built("DA_Artifact", "DA_Unknown"), { DA_Component_BFSword: 1 }, recipes), 0);
  assert.equal(componentOverlap(built("DA_Component_BFSword"), { DA_Component_BFSword: 1 }, recipes), 1);
  assert.equal(componentOverlap(built("DA_Shojin"), { DA_Component_BFSword: 1 }, undefined), 0);
});

test("fits mark the top overlap best, ties included, and a row takes its best variant", () => {
  const row = (id, ...variants) => ({ comp: { ...variants[0], id }, variants });
  const both = row("both", built("DA_Shojin", "DA_Steraks"));
  const tie = row("tie", built("DA_Steraks", "DA_Shojin"));
  const belt = row("belt", built("DA_Warmogs"));
  const none = row("none", built("DA_Artifact"));
  const family = row("family", built("DA_Artifact"), built("DA_Warmogs"));
  const held = { DA_Component_BFSword: 2, DA_Component_GiantsBelt: 1 };
  const fits = componentFits([both, tie, belt, none, family], held, () => recipes);
  assert.deepEqual([...fits], [["both", "best"], ["tie", "best"], ["belt", "some"], ["none", "none"], ["family", "some"]]);
});

test("no held components or no overlap gives no best fit", () => {
  const rows = [{ comp: built("DA_Artifact"), variants: [built("DA_Artifact")] }];
  assert.deepEqual([...componentFits(rows, {}, () => recipes).values()], ["none"]);
  assert.deepEqual([...componentFits(rows, { DA_Component_BFSword: 1 }, () => recipes).values()], ["none"]);
});

test("Beach Pop spawns at 3 and 5, stays at 2 for 7, removes on drop, and avoids duplicates", () => {
  const beachIds = ["DA_Taric19", "DA_Zoe19", "DA_Ashe19", "DA_Renekton19", "DA_Syndra19", "DA_Graves19", "DA_Zac19"];
  const assets = {
    set: 19,
    champions: {},
    items: {},
    traits: { [BEACH_POP_TRAIT]: { name: "Beach Pop", icon_url: null } },
    augments: {},
    champion_costs: {
      ...Object.fromEntries(beachIds.map(id => [id, 2])),
      DA_Vayne19: 4,
      TFT19_Maracas: 0,
      TFT19_Ukelele: 0,
    },
    champion_traits: {
      ...Object.fromEntries(beachIds.map(id => [id, { [BEACH_POP_TRAIT]: 1 }])),
      DA_Vayne19: { DA_Trickshot19: 1 },
    },
    trait_breakpoints: { [BEACH_POP_TRAIT]: [0], DA_Trickshot19: [2] },
    trait_colors: { [BEACH_POP_TRAIT]: [1] },
    item_traits: { [BEACH_POP_EMBLEM]: BEACH_POP_TRAIT },
  };
  const placed = (api_name, board_index, items = []) => ({ api_name, stars: 2, items, board_index });
  const instruments = units => units.filter(u => isBeachPopInstrument(u.api_name)).map(u => [u.api_name, u.board_index]);

  // 2 -> 3 Beach Pop
  const two = syncBeachPopInstruments([placed("DA_Taric19", 0), placed("DA_Zoe19", 1)], assets);
  assert.deepEqual(instruments(two), []);
  const three = syncBeachPopInstruments([...two, placed("DA_Ashe19", 2)], assets);
  assert.deepEqual(instruments(three), [["TFT19_Maracas", 21]]);

  // Drag Maracas to hex 10, then 3 -> 5 (using Beach Pop Emblem on Vayne)
  const dragged = three.map(u => u.api_name === "TFT19_Maracas" ? { ...u, board_index: 10 } : u);
  const five = syncBeachPopInstruments(
    [...dragged, placed("DA_Renekton19", 3), placed("DA_Vayne19", 4, [BEACH_POP_EMBLEM])],
    assets,
  );
  assert.deepEqual(instruments(five), [["TFT19_Maracas", 10], ["TFT19_Ukelele", 21]]);

  // 5 -> 7 Beach Pop: no 3rd instrument
  const seven = syncBeachPopInstruments([...five, placed("DA_Syndra19", 5), placed("DA_Graves19", 6)], assets);
  assert.deepEqual(instruments(seven), [["TFT19_Maracas", 10], ["TFT19_Ukelele", 21]]);

  // 7 -> 4 Beach Pop: drops newest (Ukelele), keeps dragged Maracas at 10
  const four = syncBeachPopInstruments(
    seven.filter(u => !["DA_Graves19", "DA_Syndra19", "DA_Vayne19"].includes(u.api_name)),
    assets,
  );
  assert.deepEqual(instruments(four), [["TFT19_Maracas", 10]]);

  // 5 -> 2 Beach Pop: drops all instruments
  const backToTwo = syncBeachPopInstruments(
    five.filter(u => !["DA_Ashe19", "DA_Renekton19", "DA_Vayne19"].includes(u.api_name)),
    assets,
  );
  assert.deepEqual(instruments(backToTwo), []);

  // Pre-existing instrument in comp (demo Vayne Graves) gets no duplicate
  const demo = [
    placed("DA_Taric19", 0),
    placed("DA_Graves19", 2),
    placed("DA_Zac19", 3),
    { api_name: "TFT19_Maracas", stars: null, items: [], board_index: 11 },
  ];
  assert.deepEqual(instruments(syncBeachPopInstruments(demo, assets)), [["TFT19_Maracas", 11]]);

  // traitRows activates Beach Pop at 3/5/7 despite placeholder [0] breakpoints and ignores instruments
  assert.deepEqual(traitRows(comp("bp2", "BP", "A", two), assets), []);
  assert.equal(traitRows(comp("bp3", "BP", "A", three), assets)[0]?.tone, "bronze");
  assert.equal(traitRows(comp("bp5", "BP", "A", five), assets)[0]?.tone, "silver");
  assert.equal(traitRows(comp("bp7", "BP", "A", seven), assets)[0]?.tone, "gold");
});

test("reported traits with no unit contributor still show their reached breakpoint count", () => {
  const assets = {
    set: 19, champions: {}, items: {}, augments: {}, champion_costs: { DA_Seraphine19_Indie: 2 },
    champion_traits: { DA_Seraphine19_Indie: { DA_Seraphine19_IndieTrait: 1 } },
    traits: { DA_Seraphine19_SuperstarTrait: { name: "Superstar", icon_url: null } },
    trait_breakpoints: { DA_Seraphine19_SuperstarTrait: [1] }, trait_colors: { DA_Seraphine19_SuperstarTrait: [4] }, item_traits: {},
  };
  const superstar = {
    ...comp("superstar", "Superstar", "S", unit("DA_Seraphine19_Indie")),
    traits: [{ api_name: "DA_Seraphine19_SuperstarTrait", level: 1, count: null }],
  };
  assert.deepEqual(traitRows(superstar, assets).map(row => [row.id, row.count, row.tone, row.active]),
    [["DA_Seraphine19_SuperstarTrait", 1, "unique", true]]);
});

test("comp change chip maps new, up and down labels and hides when absent", () => {
  assert.equal(compChangeChip(graves), null);
  assert.equal(compChangeChip({ change: undefined }), null);
  assert.equal(compChangeChip({ change: null }), null);
  assert.deepEqual(compChangeChip({ change: { kind: "new", prev_tier: null, since: 1 } }),
    { kind: "new", label: "New", ariaLabel: "New comp", prevTier: null });
  assert.deepEqual(compChangeChip({ change: { kind: "up", prev_tier: "B", since: 1 } }),
    { kind: "up", label: "↑ B", ariaLabel: "Up from B", prevTier: "B" });
  assert.deepEqual(compChangeChip({ change: { kind: "down", prev_tier: "a", since: 1 } }),
    { kind: "down", label: "↓ A", ariaLabel: "Down from A", prevTier: "A" });
  assert.equal(compChangeChip({ change: { kind: "up", prev_tier: null, since: 1 } }), null);
});

test("item families split components, completed, artifacts, radiant and emblems", () => {
  const assets = {
    items: {
      DA_Component_RecurveBow: { name: "Recurve Bow" },
      DA_InfinityEdge: { name: "Infinity Edge", composition: ["DA_Component_BFSword", "DA_Component_RecurveBow"] },
      DA_GuinsoosRageblade: { name: "Guinsoo's Rageblade", composition: ["DA_Component_RecurveBow", "DA_Component_RecurveBow"] },
      DA_GuinsoosRagebladeRadiant: { name: "Radiant Guinsoo's Rageblade" },
      DA_Artifact_StatikkShiv: { name: "Statikk Shiv" },
      DA_Jazz19_Emblem: { name: "Jazz Emblem", composition: ["DA_Component_BFSword", "DA_Component_BFSword"] },
      DA_ThiefsGloves: { name: "Thief's Gloves" },
    },
    item_traits: { DA_Jazz19_Emblem: "DA_Jazz19" },
    champions: {},
  };
  assert.equal(itemFamily("DA_Component_RecurveBow", assets), "components");
  assert.equal(itemFamily("DA_InfinityEdge", assets), "completed");
  assert.equal(itemFamily("DA_Artifact_StatikkShiv", assets), "artifacts");
  assert.equal(itemFamily("DA_GuinsoosRagebladeRadiant", assets), "radiant");
  assert.equal(itemFamily("DA_Jazz19_Emblem", assets), "emblems");
  assert.deepEqual(itemFamilyIds("emblems", assets), ["DA_Jazz19_Emblem"]);
  assert.equal(isThiefsGloves("DA_ThiefsGloves"), true);
  assert.deepEqual(buildItems(["DA_GuinsoosRageblade", "DA_ThiefsGloves"]), ["DA_ThiefsGloves"]);
});

test("item start matches components, completed, radiant base, artifact, emblem and alt builds", () => {
  const assets = {
    items: {
      DA_Component_RecurveBow: { name: "Recurve Bow" },
      DA_Component_BFSword: { name: "B. F. Sword" },
      DA_Component_ChainVest: { name: "Chain Vest" },
      DA_GuinsoosRageblade: { name: "Guinsoo's Rageblade", composition: ["DA_Component_RecurveBow", "DA_Component_RecurveBow"] },
      DA_GuinsoosRagebladeRadiant: { name: "Radiant Guinsoo's Rageblade" },
      DA_InfinityEdge: { name: "Infinity Edge", composition: ["DA_Component_BFSword", "DA_Component_RecurveBow"] },
      DA_Artifact_StatikkShiv: { name: "Statikk Shiv" },
      DA_Jazz19_Emblem: { name: "Jazz Emblem", composition: ["DA_Component_BFSword", "DA_Component_BFSword"] },
    },
    item_traits: { DA_Jazz19_Emblem: "DA_Jazz19" },
    champions: { DA_Vayne19: { name: "Vayne" } },
  };
  const base = {
    ...comp("item-start", "Item Start", "A", unit("DA_Vayne19", "DA_Jhin19")),
    units: [
      { api_name: "DA_Vayne19", stars: null, items: ["DA_Component_RecurveBow", "DA_Artifact_StatikkShiv"], board_index: null },
      { api_name: "DA_Jhin19", stars: null, items: ["DA_InfinityEdge", "DA_Jazz19_Emblem"], board_index: null },
    ],
    alt_builds: [{ api_name: "DA_Vayne19", stars: null, items: ["DA_GuinsoosRagebladeRadiant"], board_index: null }],
  };
  for (const [id, alt] of [["DA_Component_BFSword", false], ["DA_InfinityEdge", false],
    ["DA_GuinsoosRageblade", true], ["DA_Artifact_StatikkShiv", false], ["DA_Jazz19_Emblem", false]]) {
    const hit = itemStartMatch(base, { [id]: 1 }, assets);
    assert.equal(hit?.alt, alt, id);
    assert.equal(hit?.score, 1, id);
  }
  assert.equal(itemStartMatch(base, { DA_Component_ChainVest: 1 }, assets), null);
  assert.equal(itemStartMatch(base, { DA_Component_BFSword: 1, DA_Artifact_StatikkShiv: 1 }, assets)?.score, 2);
  assert.equal(
    itemStartNote(itemStartMatch(base, { DA_GuinsoosRageblade: 1 }, assets), assets),
    "Guinsoo's Rageblade → Radiant Guinsoo's Rageblade (Vayne)",
  );
  assert.equal(itemStartMatch(base, { DA_GuinsoosRageblade: 1 }, assets)?.alt, true);
  assert.ok(!itemStartNote(itemStartMatch(base, { DA_GuinsoosRageblade: 1 }, assets), assets).includes("·"));
  assert.equal(
    itemStartNote(itemStartMatch(base, { DA_InfinityEdge: 1 }, assets), assets),
    "Infinity Edge → Jhin",
  );
  assert.equal(
    itemStartNote(itemStartMatch(base, { DA_Component_BFSword: 1 }, assets), assets),
    "B. F. Sword → Infinity Edge (Jhin)",
  );
  assert.deepEqual(carryBuildOptions(base).map(row => row.alt.api_name), ["DA_Vayne19"]);
});

test("unit alt build prefers comp alt_builds then Bamboo per-unit alternatives", () => {
  const base = {
    ...comp("alt", "Alt", "A", unit("DA_Vayne19")),
    alt_builds: [{ api_name: "DA_Vayne19", stars: null, items: ["DA_Statikk", "DA_RedBuff", "DA_Extra", "DA_More"], board_index: null }],
  };
  assert.deepEqual(unitAltBuild(base, "DA_Vayne19"), ["DA_Statikk", "DA_RedBuff", "DA_Extra"]);
  assert.deepEqual(unitAltBuild(base, "DA_Jhin19"), []);
  const bamboo = {
    ...comp("bamboo", "Bamboo", "A", [], "Bamboo"),
    source: "Bamboo",
    itemizations: { DA_Vayne19: { best: [], alt: ["DA_GiantSlayer"], radiant: [], artifact: [], emblem: [] } },
  };
  assert.deepEqual(unitAltBuild(bamboo, "DA_Vayne19"), ["DA_GiantSlayer"]);
  const guide = { DA_Vayne19: { role: "", best: [], alt: ["DA_Guardbreaker"], radiant: [], artifact: [], emblem: [] } };
  assert.deepEqual(unitAltBuild(comp("plain", "Plain", "A", unit("DA_Vayne19")), "DA_Vayne19", guide), ["DA_Guardbreaker"]);
  assert.deepEqual(unitAltBuild(null, "DA_Vayne19"), []);
});

test("item availability only offers items used by current source and hides empty tabs", () => {
  const assets = {
    items: {
      DA_Component_BFSword: { name: "B. F. Sword" },
      DA_Component_RecurveBow: { name: "Recurve Bow" },
      DA_Component_FryingPan: { name: "Frying Pan" },
      DA_Component_ChainVest: { name: "Chain Vest" },
      DA_InfinityEdge: { name: "Infinity Edge", composition: ["DA_Component_BFSword", "DA_Component_RecurveBow"] },
      DA_InfinityEdgeRadiant: { name: "Radiant Infinity Edge" },
      DA_BrambleVest: { name: "Bramble Vest", composition: ["DA_Component_ChainVest", "DA_Component_ChainVest"] },
      DA_Artifact_Fishbones: { name: "Fishbones" },
      DA_Renegade19_Emblem: { name: "Renegade Emblem", composition: ["DA_Component_FryingPan", "DA_Component_RecurveBow"] },
    },
    item_traits: { DA_Renegade19_Emblem: "DA_Renegade19" },
    champions: { DA_Jhin19: { name: "Jhin" }, DA_Vayne19: { name: "Vayne" } },
  };
  const simple = {
    ...comp("simple", "Simple", "A", []),
    units: [{ api_name: "DA_Jhin19", stars: null, items: ["DA_InfinityEdge"], board_index: null }],
    alt_builds: [],
  };
  // No comp uses Chain Vest, Frying Pan, Bramble Vest, Fishbones, or Renegade Emblem.
  assert.deepEqual(availableFamilyIds("components", [simple], assets), ["DA_Component_BFSword", "DA_Component_RecurveBow"]);
  assert.deepEqual(availableFamilyIds("completed", [simple], assets), ["DA_InfinityEdge"]);
  assert.deepEqual(availableFamilyIds("radiant", [simple], assets), ["DA_InfinityEdgeRadiant"]);
  assert.deepEqual(availableFamilyIds("artifacts", [simple], assets), []);
  assert.deepEqual(availableFamilyIds("emblems", [simple], assets), []);
  assert.deepEqual(availableItemFamilies([simple], assets).map(f => f.id), ["components", "completed", "radiant"]);

  // Adding a comp with Renegade Emblem in alt_builds makes Frying Pan + Emblems appear.
  const withAlt = {
    ...comp("with-alt", "Vayne Graves", "A", []),
    units: [{ api_name: "DA_Vayne19", stars: null, items: ["DA_InfinityEdge"], board_index: null }],
    alt_builds: [{ api_name: "DA_Vayne19", stars: null, items: ["DA_Renegade19_Emblem"], board_index: null }],
  };
  assert.equal(availableFamilyIds("components", [withAlt], assets).includes("DA_Component_FryingPan"), true);
  assert.deepEqual(availableFamilyIds("emblems", [withAlt], assets), ["DA_Renegade19_Emblem"]);
});

test("matchCompGroups promotes matching variant and explains indirect Frying Pan emblem matches", () => {
  const assets = {
    items: {
      DA_Component_FryingPan: { name: "Frying Pan" },
      DA_Component_RecurveBow: { name: "Recurve Bow" },
      DA_Component_SparringGloves: { name: "Sparring Gloves" },
      DA_HandOfJustice: { name: "Hand of Justice", composition: ["DA_Component_SparringGloves", "DA_Component_SparringGloves"] },
      DA_Swiftstriker19_Emblem: { name: "Swiftstriker Emblem", composition: ["DA_Component_FryingPan", "DA_Component_RecurveBow"] },
      DA_Renegade19_Emblem: { name: "Renegade Emblem", composition: ["DA_Component_FryingPan", "DA_Component_SparringGloves"] },
    },
    item_traits: {
      DA_Swiftstriker19_Emblem: "DA_Swiftstriker19",
      DA_Renegade19_Emblem: "DA_Renegade19",
    },
    champions: { DA_Graves19: { name: "Graves" }, DA_Vayne19: { name: "Vayne" } },
  };
  const beachBeats = {
    ...comp("beach-beats", "Beach Beats", "A", []),
    main_champion: "DA_Graves19",
    units: [
      { api_name: "DA_Graves19", stars: null, items: ["DA_HandOfJustice"], board_index: null },
      { api_name: "DA_Zac19", stars: null, items: [], board_index: null },
      { api_name: "DA_Pyke19", stars: null, items: [], board_index: null },
    ],
    alt_builds: [],
  };
  const swiftGraves = {
    ...comp("swift-graves", "Swiftstriker Graves", "A", []),
    main_champion: "DA_Graves19",
    units: [
      { api_name: "DA_Graves19", stars: null, items: ["DA_Swiftstriker19_Emblem"], board_index: null },
      { api_name: "DA_Zac19", stars: null, items: [], board_index: null },
      { api_name: "DA_Pyke19", stars: null, items: [], board_index: null },
    ],
    alt_builds: [],
  };
  const vayneGraves = {
    ...comp("vayne-graves", "Vayne Graves", "A", []),
    main_champion: "DA_Vayne19",
    units: [{ api_name: "DA_Vayne19", stars: null, items: ["DA_HandOfJustice"], board_index: null }],
    alt_builds: [{ api_name: "DA_Vayne19", stars: null, items: ["DA_Renegade19_Emblem"], board_index: null }],
  };
  const groups = compGroups([beachBeats, swiftGraves, vayneGraves]);
  assert.equal(groups[0].comp.id, "beach-beats");
  assert.equal(groups[0].variants.length, 2);

  const filtered = matchCompGroups(groups, { DA_Component_FryingPan: 1 }, () => assets);
  assert.deepEqual(filtered.groups.map(g => g.comp.id), ["swift-graves", "vayne-graves"]);
  assert.equal(
    itemStartNote(filtered.matches.get("swift-graves"), assets),
    "Frying Pan → Swiftstriker Emblem (Graves)",
  );
  assert.equal(
    itemStartNote(filtered.matches.get("vayne-graves"), assets),
    "Frying Pan → Renegade Emblem (Vayne)",
  );
  assert.equal(filtered.matches.get("vayne-graves")?.alt, true);
});

test("Experimental source is untiered and sorts flat newest-first by found_at then name", () => {
  assert.equal(isTieredSource("Experimental"), false);
  assert.equal(isTieredSource("TFTAcademy"), true);
  assert.equal(isTieredSource("MetaTFT"), true);

  const exp = (id, name, found_at, change = null) => ({
    ...comp(id, name, "X", unit("v"), "Experimental"),
    found_at,
    change,
  });
  const rows = [
    exp("e1", "Zebra Board", "2026-04-10"),
    exp("e2", "Alpha Undated", null),
    exp("e3", "Beta Tie", "2026-04-14"),
    exp("e4", "Alpha Tie", "2026-04-14", { kind: "new", prev_tier: null, since: 1 }),
    exp("e5", "Newest Timestamp", "2026-04-15T12:00:00Z"),
    exp("e6", "Omega Undated", undefined),
  ];
  const sorted = sortExperimentalGroups(compGroups(rows));
  assert.deepEqual(sorted.map(g => g.comp.id), ["e5", "e4", "e3", "e1", "e2", "e6"]);
  assert.deepEqual(compChangeChip(sorted[1].comp), {
    kind: "new", label: "New", ariaLabel: "New comp", prevTier: null,
  });
});

test("item holders put the main carry first, most items next, keep order on ties and skip board props", () => {
  const row = {
    ...comp("hold", "Holders", "A", []),
    main_champion: "main",
    units: [
      { api_name: "side-one", stars: null, items: ["a"], board_index: null },
      { api_name: "tank-two", stars: null, items: ["a", "b"], board_index: null },
      { api_name: "main", stars: null, items: ["a"], board_index: null },
      { api_name: "side-two", stars: null, items: ["a"], board_index: null },
      { api_name: "props", stars: null, items: ["a"], board_index: null },
    ],
  };
  const assets = { set: 19, champions: {}, items: {}, traits: {}, augments: {}, champion_costs: { props: 0 }, champion_traits: {}, trait_breakpoints: {}, trait_colors: {}, item_traits: {} };
  assert.deepEqual(itemHolders(row, assets).map(unit => unit.api_name), ["main", "tank-two", "side-one", "side-two"]);
  assert.deepEqual(itemHolders({ ...row, main_champion: null }, assets).map(unit => unit.api_name), ["tank-two", "side-one", "main", "side-two"]);
});

test("preview selection distinguishes explicit closed state from default first comp, tracks variants and hidden filters", () => {
  const a = comp("a", "Alpha", "A", unit("v"));
  const b = { ...comp("b", "Beta", "B", unit("v")), variant_group: "beta", variant_order: 0 };
  const bAlt = { ...comp("b-alt", "Beta Alt", "B", unit("v")), variant_group: "beta", variant_order: 1 };
  const groups = compGroups([a, b, bAlt]);
  assert.equal(previewSelection(groups, null).comp.id, "a");
  assert.equal(previewSelection(groups, CLOSED_PREVIEW), null);
  assert.equal(previewSelection(groups, "b-alt").comp.id, "b-alt");
  assert.equal(previewSelection(groups, "b-alt").group.comp.id, "b");

  const filtered = tierGroups(groups, "B");
  assert.deepEqual(filtered.map(group => group.comp.id), ["b"]);
  assert.equal(previewSelection(filtered, "a").comp.id, "b");
  assert.equal(previewSelection(filtered, CLOSED_PREVIEW), null);
  assert.equal(previewSelection([], "a"), null);
});

test("drawnCompGroups opens the top-tier comp first when tiered without a search", () => {
  const aFirst = { ...comp("a-first", "Alpha", "A", unit("a")), main_champion: "a" };
  const sSecond = { ...comp("s-second", "Sierra", "S", unit("s")), main_champion: "s" };
  const groups = compGroups([aFirst, sSecond]);
  assert.equal(previewSelection(drawnCompGroups(groups, true, false), null).comp.id, "s-second");
  assert.equal(previewSelection(drawnCompGroups(groups, true, true), null).comp.id, "a-first");
  assert.equal(previewSelection(drawnCompGroups(groups, false, false), null).comp.id, "a-first");
});

test("returnPreviewId keeps the version chosen in the guide when its group is visible", () => {
  const a = { ...comp("a", "Alpha", "A", unit("v")), variant_group: "g", variant_order: 0 };
  const b = { ...comp("b", "Beta", "B", unit("v")), variant_group: "g", variant_order: 1 };
  const c = { ...comp("c", "Other", "C", unit("x")), main_champion: "x" };
  const groups = compGroups([a, b, c]);
  assert.equal(returnPreviewId(groups, "a", "b"), "b");
  assert.equal(returnPreviewId([groups[1]], "c", "b"), "c");
});

test("versionFit computes match and fit for the shown version without borrowing the lead's note", () => {
  const assets = {
    items: {
      DA_Component_BFSword: { name: "B.F. Sword" },
      DA_InfinityEdge: { name: "Infinity Edge", composition: ["DA_Component_BFSword", "DA_Component_SparringGloves"] },
      DA_ChainVest: { name: "Chain Vest" },
    },
    champions: { v: { name: "Vayne" } },
  };
  const lead = { ...comp("lead", "Lead", "A", [{ api_name: "v", stars: null, items: ["DA_InfinityEdge"], board_index: null }]), variant_group: "g" };
  const miss = { ...comp("miss", "Miss", "B", [{ api_name: "v", stars: null, items: ["DA_ChainVest"], board_index: null }]), variant_group: "g" };
  assert.deepEqual(versionFit(lead, {}, assets, 1), {});
  assert.deepEqual(versionFit(miss, { DA_Component_BFSword: 1 }, assets, 1), {});
  const hit = versionFit(lead, { DA_Component_BFSword: 1 }, assets, 2);
  assert.equal(hit.fit, "some");
  assert.equal(hit.match?.item, "DA_Component_BFSword");
  assert.equal(versionFit(lead, { DA_Component_BFSword: 1 }, assets, 1).fit, "best");
});

test("orderedVersions puts the main version first and variantDiff reports added and removed units", () => {
  const v1 = { ...comp("v1", "Base A", "A", unit("v", "a", "b")), variant_group: "g", variant_order: 0 };
  const v2 = { ...comp("v2", "Lead S", "S", unit("v", "a", "c")), variant_group: "g", variant_order: 1 };
  const v3 = { ...comp("v3", "Alt B", "B", unit("v", "d", "e")), variant_group: "g", variant_order: 2 };
  const lead = pickGroupLead([v1, v2, v3]);
  assert.equal(lead.id, "v2");
  assert.deepEqual(orderedVersions(lead, [v1, v2, v3]).map(c => c.id), ["v2", "v1", "v3"]);

  assert.deepEqual(variantDiff(v2, v1).addedUnits.map(u => u.api_name), ["b"]);
  assert.deepEqual(variantDiff(v2, v1).removedUnits.map(u => u.api_name), ["c"]);
  assert.deepEqual(variantDiff(v1, v2).addedUnits.map(u => u.api_name), ["c"]);
  assert.deepEqual(variantDiff(v1, v2).removedUnits.map(u => u.api_name), ["b"]);
  const assetsWithProp = { champion_costs: { prop: 0 }, champion_traits: {}, champions: {}, items: {} };
  const withProp = { ...v1, units: [...v1.units, ...unit("prop")] };
  assert.deepEqual(variantDiff(withProp, v2, assetsWithProp).removedUnits.map(u => u.api_name), ["b"]);

  const twoCopies = { ...v1, units: [...v1.units, ...unit("b")] };
  assert.deepEqual(variantDiff(twoCopies, v1).removedUnits.map(u => u.api_name), ["b"]);
  assert.deepEqual(variantDiff(v1, twoCopies).addedUnits.map(u => u.api_name), ["b"]);
  assert.deepEqual(variantDiff(twoCopies, v2).removedUnits.map(u => u.api_name), ["b", "b"]);
});

test("the main version stays the same when a filter promotes or removes versions", () => {
  const v1 = { ...comp("v1", "Base A", "A", unit("v", "a", "b")), variant_group: "g", variant_order: 0 };
  const v2 = { ...comp("v2", "Lead S", "S", unit("v", "a", "c")), variant_group: "g", variant_order: 1 };
  assert.equal(mainVersion(v1, [v1, v2]).id, "v2");
  assert.equal(mainVersion(v1, [v1]).id, "v1");
  assert.deepEqual(orderedVersions(v2, [v1]).map(c => c.id), ["v1"]);
});

test("play style matching names Fast 8, Fast 9 and every reroll style", () => {
  const styled = style => ({ ...comp("s", "Styled", "A", unit("v")), style });
  assert.deepEqual(playStyleKeys(styled("4-Cost Fast 8")), ["fast8"]);
  assert.deepEqual(playStyleKeys(styled("Fast 9")), ["fast9"]);
  assert.deepEqual(playStyleKeys(styled("2-Cost Reroll")), ["reroll"]);
  assert.deepEqual(playStyleKeys(styled("1-Cost Reroll")), ["reroll"]);
  assert.deepEqual(playStyleKeys(styled("3-Cost Reroll")), ["reroll"]);
  assert.deepEqual(playStyleKeys(styled("Reroll")), ["reroll"]);
  assert.deepEqual(playStyleKeys(styled("4-Cost Reroll")), ["reroll"]);
  assert.deepEqual(playStyleKeys(styled("Lvl 6")), []);
  assert.deepEqual(playStyleKeys(styled(null)), []);
  assert.equal(matchesPlayStyle(styled(null), "all"), true);
  assert.equal(matchesPlayStyle(styled("4-Cost Fast 8"), "fast8"), true);
  assert.equal(matchesPlayStyle(styled("4-Cost Fast 8"), "fast9"), false);
  assert.equal(matchesPlayStyle(styled("Fast 9"), "fast9"), true);
  assert.equal(matchesPlayStyle(styled("3-Cost Reroll"), "reroll"), true);
  assert.equal(matchesPlayStyle(styled("4-Cost Reroll"), "reroll"), true);
  assert.equal(matchesPlayStyle(styled("Fast 8"), "reroll"), false);
});

test("list columns omit data missing for the whole source and row pieces leave the carry out", () => {
  const items = (...ids) => ({ api_name: "v", stars: null, items: ids, board_index: null });
  const assets = {
    set: 19, champions: { v: { name: "Vayne" }, g: { name: "Graves" } }, items: {}, traits: {}, augments: {},
    champion_costs: { v: 4, g: 4 }, champion_traits: { v: { t: 1 }, g: { t: 1 } },
    trait_breakpoints: { t: [2] }, trait_colors: { t: [1] }, item_traits: {},
  };
  const full = {
    ...comp("full", "Vayne Graves", "A", [items("i1", "i2"), { api_name: "g", stars: null, items: [], board_index: 1 }, { api_name: "v", stars: null, items: [], board_index: 2 }]),
    main_champion: "v", difficulty: "Easy",
  };
  assert.equal(compCarry(full).api_name, "v");
  assert.deepEqual(restOfBoard(full, assets).map(unit => unit.api_name), ["g", "v"]);
  assert.deepEqual(listColumns([full], () => assets, true), { tier: true, items: true, rest: true, traits: true, difficulty: true });

  const twins = { ...full, units: [...full.units, { ...full.units.find(unit => unit.api_name === "g") }] };
  assert.deepEqual(restOfBoard(twins, assets).map(unit => unit.api_name), ["g", "g", "v"]);

  const bare = { ...comp("bare", "Bare", "X", [items()]), main_champion: "v", difficulty: null };
  assert.deepEqual(listColumns([bare], () => assets, false), { tier: false, items: false, rest: false, traits: false, difficulty: false });
  assert.deepEqual(listColumns([full, bare], () => assets, true), { tier: true, items: true, rest: true, traits: true, difficulty: true });
  const noItems = { ...full, units: full.units.map(unit => ({ ...unit, items: [] })) };
  assert.equal(listColumns([noItems], () => assets, true).items, false);
  assert.equal(listColumns([noItems], () => assets, true).rest, true);
  const noDiff = { ...full, difficulty: null };
  assert.equal(listColumns([noDiff], () => assets, true).difficulty, false);
});

test("comp search ranks name, then how many of the trait, then carry, then the rest", () => {
  const assets = {
    champions: { a: { name: "Aphelios" }, s: { name: "Sett" } },
    items: { i: { name: "Heartsteel Blade" } },
    traits: { hs: { name: "Heartsteel" } },
    champion_traits: {}, item_traits: {},
  };
  const row = (id, name, tier, units, count = 0) => ({
    ...comp(id, name, tier, unit(...units)), main_champion: null,
    traits: count ? [{ api_name: "hs", level: 1, count }] : [],
  });
  const item = row("item", "Poke", "S", ["x"]);
  item.units[0].items = ["i"];
  const rows = [
    item, row("one", "Qiyana", "S", ["a"], 1), row("three", "JAXD", "A", ["a"], 3), row("seven", "Sett Flex", "B", ["s"], 7),
    row("inside", "Superheartsteel", "S", ["x"]), row("max", "Max Heartsteel", "C", ["s"], 7), row("none", "Yummi", "S", ["x"]),
  ];
  const groups = rows.map(comp => ({ comp, variants: [comp] }));
  const found = groups.filter(group => searchRank(group.comp, "heartsteel", assets));
  assert.deepEqual(rankGroups(found, "heartsteel", () => assets).map(group => group.comp.id), ["max", "inside", "seven", "three", "one", "item"]);
  assert.deepEqual(searchRank(rows[3], "sett", assets), [2, 0, 0, 1]);
  // A group leads with the variant that answers best, unless its head must stay.
  const pair = [{ comp: rows[1], variants: [rows[1], rows[5]] }];
  assert.equal(rankGroups(pair, "heartsteel", () => assets)[0].comp.id, "max");
  assert.equal(rankGroups(pair, "heartsteel", () => assets, true)[0].comp.id, "one");
});

test("failure copy, failure kind parsing and comp list age labels are honest", () => {
  assert.equal(failureCopy("TFTAcademy", "offline"), "Can't reach TFTAcademy");
  assert.equal(failureCopy("MetaTFT", "blocked"), "MetaTFT blocked the request");
  assert.equal(failureCopy("La Casita", "rate_limited"), "La Casita is rate-limiting, try again in a minute");
  assert.equal(failureCopy("Bamboo", "bad_data"), "Bamboo sent data we couldn't read");
  assert.equal(failureCopy("TFT Handbook", "server"), "Can't reach TFT Handbook");

  assert.equal(failureKindOf({ kind: "blocked", message: "HTTP 403" }), "blocked");
  assert.equal(failureKindOf({ kind: "rate_limited", message: "HTTP 429", retry_after: 12 }), "rate_limited");
  assert.equal(failureKindOf(new Error("Bamboo set mismatch")), "bad_data");
  assert.equal(failureKindOf(new Error("HTTP 503")), "server");
  assert.equal(failureKindOf(new Error("offline")), "offline");

  const twoHoursAgo = Math.floor(Date.now() / 1000) - 7200;
  assert.equal(compListAgeLabel({ fetched_at: 0, stale: false, bundled: true }), "Bundled comps");
  assert.equal(compListAgeLabel({ fetched_at: twoHoursAgo, stale: true, bundled: false }), "Saved 2 h ago");
  assert.equal(compListAgeLabel({ fetched_at: twoHoursAgo, stale: true, old_set: true, set: 18 }), "Saved from Set 18 (2 h ago)");
  assert.equal(compListAgeLabel({ fetched_at: twoHoursAgo, stale: false, bundled: false }), "Updated 2 h ago");

  assert.equal(shouldAutoRefetch("blocked"), false);
  assert.equal(shouldAutoRefetch("rate_limited"), false);
  assert.equal(shouldAutoRefetch("offline"), true);
  assert.equal(shouldAutoRefetch("server"), true);
  assert.equal(shouldAutoRefetch("bad_data"), true);
  assert.equal(shouldAutoRefetch(null), true);

  assert.equal(retryAfterMs({ kind: "rate_limited", retry_after: 12 }), 12_000);
  assert.equal(retryAfterMs({ kind: "rate_limited", retry_after: 999 }), 60_000);
  assert.equal(retryAfterMs(new Error("offline")), 0);

  const staleBoard = comp("lacasita:jax", "Stale", "A", unit("v"));
  const freshBoard = comp("lacasita:jax", "Fresh", "S", unit("v", "g"));
  assert.equal(mergeDetailMap({ [staleBoard.id]: staleBoard }, [freshBoard], false), null);
  assert.equal(mergeDetailMap({ [staleBoard.id]: staleBoard }, [freshBoard], true)[freshBoard.id].name, "Fresh");

  const oldList = { data: [{ ...staleBoard, set: 18 }], fetched_at: twoHoursAgo, stale: false, set: 18 };
  const rechecked = recheckCompListSet(oldList, 19);
  assert.equal(rechecked.stale, true);
  assert.equal(rechecked.old_set, true);
  assert.equal(rechecked.set, 18);
  assert.equal(recheckCompListSet(oldList, 18).old_set, undefined);
});

test("isCompListReady rejects missing, loading, errored, stale and failed responses", () => {
  const fresh = { stale: false, failure: null };
  assert.equal(isCompListReady({ result: fresh, isPending: false, isFetching: false, hasError: false }), true);
  assert.equal(isCompListReady({ result: undefined, isPending: false, isFetching: false, hasError: false }), false);
  assert.equal(isCompListReady({ result: fresh, isPending: true, isFetching: false, hasError: false }), false);
  assert.equal(isCompListReady({ result: fresh, isPending: false, isFetching: true, hasError: false }), false);
  assert.equal(isCompListReady({ result: fresh, isPending: false, isFetching: false, hasError: true }), false);
  assert.equal(isCompListReady({ result: { stale: true, failure: null }, isPending: false, isFetching: false, hasError: false }), false);
  assert.equal(isCompListReady({ result: { stale: false, failure: "offline" }, isPending: false, isFetching: false, hasError: false }), false);
});

test("an inferred cluster cannot reclaim an explicit group's variants", () => {
  const named = [graves, juggs].map(row => ({ ...row, variant_group: "named" }));
  const groups = compGroups([...named, jazz]);
  assert.deepEqual(groups.map(group => group.variants.map(row => row.id)), [["a", "b"], ["c"]]);
});

test("a pinned comp resolves to its exact variant even when another version leads", () => {
  const [group] = compGroups([graves, juggs]);
  assert.equal(pinnedVariant(group, juggs.id), juggs);
  assert.equal(pinnedVariant(group, "elsewhere"), undefined);
});

test("explicit families own their members even when an inferred board leads the feed", () => {
  const members = [graves, juggs].map(row => ({ ...row, variant_group: "named" }));
  const feed = [jazz, ...members];
  assert.deepEqual(compGroups(feed).map(group => group.variants.map(row => row.id)), [["c"], ["a", "b"]]);
  assert.deepEqual(relatedComps(members[0], feed).map(row => row.id), ["a", "b"]);
  assert.deepEqual(relatedComps(jazz, feed), []);
});
