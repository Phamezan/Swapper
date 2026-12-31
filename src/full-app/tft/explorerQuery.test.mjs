import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { emptyExplorerMemory, rememberedExplorer } from "./explorerMemory.ts";
import {
  allowsExclusion, changeExclusionHolder, dateNote, dateOptions, effectiveDays, DEFAULT_RANK, exclusionFor, ladderTerm,
  addItem, addRowFilter, setCommonStars, addUnit, answerForKey, answersAgree, assignHolder, applyBuild, breakpointLabel, buildMatchesItemType, clearExclusions, dropHeld, dropTerm, emptyQuestion, excludeItem, excludeRow, excludeUnit, exclusionsOf, hitItemTarget,   holdItem, holderCarriesItem, isNoise, itemUse, itemUseQuestion, itemGroup, itemSlotStates, itemTerm, itemTypeMatches, levelTerm, loadingAnswer, loadingTotals, missingItems, nextStep, patchKey, patchLabel, patchParams, PATCH_CURRENT, pushHistory, putTerm, questionParams, rankCountsRequest,
  RANK_PRESETS, rankCodes, rankLabel, rankParam, replaceUnit, requestKey, resolveItemTarget, resultFamilyChoices, rowMatchesItemType, rowSearchText, rowSubject, searchTerms, siteUrl, suggestedUnitFilters, totalRequest, traitTerm, undoQuestion, unitTerm, viewRequest, viewsFor, requireThreeItems, withVariants } from "./explorerQuery.ts";

// Names, costs and breakpoints as TFTAcademy serves them, next to answers MetaTFT really gave.
const { catalog: assets, answers } = JSON.parse(readFileSync(new URL("./explorerFixture.json", import.meta.url), "utf8"));
const KAYLE = "DA_Kayle19";
const GUINSOO = "DA_GuinsoosRageblade";

test("typed item count and stars carry into a champion exclusion", () => {
  for (const [stars, up] of [[null, false], [2, true]]) {
    const term = exclusionFor({ kind: "unit", id: KAYLE, name: "Kayle", threeItems: true, stars, up });
    assert.deepEqual(term, unitTerm(KAYLE, { not: true, itemCount: "3", stars: stars == null ? null : { at: stars, up } }));
  }
});

test("a sixth champion is refused through each route but existing holders are editable", () => {
  const five = ["a", "b", "c", "d", "e"].reduce((q, id) => addUnit(q, id), emptyQuestion);
  const q = putTerm(five, itemTerm(GUINSOO));
  assert.equal(addUnit(q, KAYLE), q);
  assert.equal(requireThreeItems(q, KAYLE), q);
  assert.equal(assignHolder(q, KAYLE, GUINSOO), q);
  assert.equal(addRowFilter(q, "units", GUINSOO, { kind: "unit", id: KAYLE }), q);
  assert.deepEqual(assignHolder(q, "e", GUINSOO).terms.find(term => term.id === "e").held, [GUINSOO]);
  assert.equal(requireThreeItems(q, "e").terms.find(term => term.id === "e").itemCount, "3");
});

test("item then champion moves only the focused item from every add path", () => {
  const flickerblades = "DA_Artifact_NavoriFlickerblade";
  const before = excludeItem(putTerm(putTerm(emptyQuestion, itemTerm(GUINSOO)), itemTerm(flickerblades)), flickerblades, KAYLE);
  const row = { kind: "unit", id: KAYLE, copy: 1 };
  for (const [path, after] of [
    ["search", addUnit(before, KAYLE, null, false, flickerblades)],
    ["suggestion", addUnit(before, KAYLE, null, false, flickerblades)],
    ["holders row", assignHolder(before, KAYLE, flickerblades)],
    ["row action", addRowFilter(before, "units", flickerblades, row)],
  ]) {
    assert.deepEqual(after.terms, [itemTerm(GUINSOO), unitTerm(KAYLE, { held: [flickerblades] })], path);
    assert.equal(undoQuestion(pushHistory([], before)).question, before);
  }
  assert.deepEqual(addUnit(before, KAYLE, 2, true, flickerblades).terms.at(-1),
    unitTerm(KAYLE, { held: [flickerblades], stars: { at: 2, up: true } }));
  assert.deepEqual(requireThreeItems(before, KAYLE, flickerblades).terms.at(-1),
    unitTerm(KAYLE, { held: [flickerblades], itemCount: "3" }));
});
const JUGGERNAUT = "DA_Juggernaut19";
const conditions = question => questionParams(question).slice(2).map(pair => pair.join("="));
const ask = (...terms) => ({ ...emptyQuestion, terms });

test("a question defaults to the last three days in Diamond and up", () => {
  assert.equal(DEFAULT_RANK, "diamond_plus");
  assert.deepEqual(questionParams(emptyQuestion), [["days", "3"], ["rank", "DIAMOND,MASTER,GRANDMASTER,CHALLENGER"]]);
  assert.equal(questionParams({ ...emptyQuestion, rank: "challenger", days: 1 }).map(pair => pair[1]).join(" "), "1 CHALLENGER");
});

test("rank presets send the same request params as the overlay, and All omits rank", () => {
  const expected = [
    ["all", null],
    ["gold_plus", "GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER"],
    ["platinum_plus", "PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER"],
    ["emerald_plus", "EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER"],
    ["diamond_plus", "DIAMOND,MASTER,GRANDMASTER,CHALLENGER"],
    ["master_plus", "MASTER,GRANDMASTER,CHALLENGER"],
    ["challenger", "CHALLENGER"],
  ];
  assert.deepEqual(RANK_PRESETS.map(preset => preset.value), expected.map(([value]) => value));
  assert.deepEqual(RANK_PRESETS.map(preset => preset.label), ["All ranks", "Gold+", "Platinum+", "Emerald+", "Diamond+", "Master+", "Challenger"]);
  for (const [value, param] of expected) {
    assert.equal(rankParam(value), param);
    const params = questionParams({ ...emptyQuestion, rank: value });
    assert.deepEqual(params, param ? [["days", "3"], ["rank", param]] : [["days", "3"]]);
  }
  assert.deepEqual(rankCodes("diamond_plus"), ["DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]);
  assert.deepEqual(rankCodes("all"), ["RANKUNKNOWN", "IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]);
});

test("a previous patch asks with MetaTFT's patch and b_patch pair", () => {
  const previous = { ...emptyQuestion, patch: patchKey({ patch: "19.1", b_patch: "c" }) };
  assert.equal(previous.patch, "19.1_c");
  assert.equal(patchLabel(previous.patch), "19.1c");
  assert.deepEqual(patchParams(previous.patch), [["patch", "19.1"], ["b_patch", "c"]]);
  assert.deepEqual(questionParams(previous), [
    ["patch", "19.1"], ["b_patch", "c"], ["days", "3"], ["rank", "DIAMOND,MASTER,GRANDMASTER,CHALLENGER"],
  ]);
  assert.deepEqual(patchParams(PATCH_CURRENT), []);
  assert.deepEqual(questionParams(emptyQuestion), [["days", "3"], ["rank", "DIAMOND,MASTER,GRANDMASTER,CHALLENGER"]]);
});

test("date windows have distinct keys even when they cover the same patch", () => {
  const hour = 3600, now = 200 * hour;
  const patches = [{ patch: "19.2", b_patch: "b", start: now - 28 * hour }, { patch: "19.2", b_patch: "", start: now - 100 * hour }];
  const questions = [1, 3, 7].map(days => ({ ...emptyQuestion, days }));
  assert.equal(new Set(questions.map(q => requestKey(totalRequest(q)))).size, 3);
  assert.deepEqual(questions.map(q => dateNote(patches, q, now)), ["", "Full patch (28h)", "Full patch (28h)"]);
  assert.deepEqual(questions.map(q => dateNote(patches, { ...q, patch: "19.2_" }, now)),
    ["No overlap", "44h on patch", "72h on patch"]);
  assert.equal(dateNote([{ patch: "19.2", b_patch: "" }], emptyQuestion, now), "");
  assert.equal(dateNote(patches, emptyQuestion, patches[0].start + 90), "Full patch (<1h)");
});

test("date options keep every shorter window plus the smallest covering window, hiding only when one choice is left", () => {
  const hour = 3600;
  const now = 400 * hour;
  const fresh = [{ patch: "19.2", b_patch: "b", start: now - 29 * hour }, { patch: "19.2", b_patch: "", start: now - 100 * hour }];
  assert.deepEqual(dateOptions(fresh, emptyQuestion, now), [1, 3]);
  assert.equal(effectiveDays(fresh, emptyQuestion, now), 3);
  const older = [{ patch: "19.2", b_patch: "b", start: now - 4 * 86400 }, { patch: "19.2", b_patch: "", start: now - 8 * 86400 }];
  assert.deepEqual(dateOptions(older, emptyQuestion, now), [1, 3, 7]);
  assert.equal(effectiveDays(older, emptyQuestion, now), 3);
  assert.equal(effectiveDays(older, { ...emptyQuestion, days: 7 }, now), 7);
  assert.equal(effectiveDays(older, { ...emptyQuestion, days: 1 }, now), 1);
  const previous = { ...emptyQuestion, patch: "19.2_" };
  assert.deepEqual(dateOptions(older, previous, now), [1, 3, 7]);
  assert.equal(effectiveDays(older, { ...previous, days: 7 }, now), 7);
  const beforeDay = [{ patch: "19.2", b_patch: "b", start: now - 5 * hour }];
  assert.deepEqual(dateOptions(beforeDay, emptyQuestion, now), [1]);
  assert.equal(effectiveDays(beforeDay, emptyQuestion, now), 1);
  assert.deepEqual(dateOptions(null, emptyQuestion, now), [1, 3, 7]);
});

test("returning to the explorer keeps a finished answer for an unchanged request", () => {
  const memory = emptyExplorerMemory();
  const answer = { key: "k1", question: emptyQuestion, view: "items", subject: KAYLE, total: [], rows: [], patch: null, ranksUsed: null, fetchedAt: 1, stale: false };
  memory.answer = answer;
  memory.slowKey = "k1";
  const same = rememberedExplorer(memory, "k1");
  assert.equal(same.answer, answer);
  assert.equal(same.failed, null);
  assert.equal(same.slowKey, "");
  assert.equal(rememberedExplorer(memory, "k2").answer, null);
  memory.failed = { key: "k2", kind: "offline" };
  assert.deepEqual(rememberedExplorer(memory, "k2").failed, { key: "k2", kind: "offline" });
  assert.equal(rememberedExplorer(emptyExplorerMemory(), "k1").answer, null);
});

test("rank counts follow the selected patch and days", () => {
  const request = rankCountsRequest("19.1_c", 7);
  assert.deepEqual(request, { path: "rank", params: [["patch", "19.1"], ["b_patch", "c"], ["days", "7"]] });
  assert.equal(requestKey(request), "rank?patch=19.1&b_patch=c&days=7");
});

test("rank labels are the preset words or the raw list", () => {
  assert.equal(rankLabel("diamond_plus"), "Diamond+");
  assert.equal(rankLabel("all"), "All ranks");
  assert.equal(rankLabel(""), "All ranks");
  assert.equal(rankLabel("DIAMOND,MASTER,GRANDMASTER,CHALLENGER"), "Diamond+");
  assert.equal(rankLabel("MASTER,GRANDMASTER,CHALLENGER"), "Master+");
  assert.equal(rankLabel("GOLD,EMERALD"), "Gold, Emerald");
});

test("a 2-star Kayle with Guinsoo's asks for three items on her and that one in hand", () => {
  const question = holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO);
  assert.deepEqual(conditions(question), [`unit_tier_numitems_unique=${KAYLE}-1_2_3`, `unit_item_unique=${KAYLE}-1&${GUINSOO}-1`]);
  assert.equal(viewRequest(question, "builds", KAYLE).path, `unit_builds/${KAYLE}`);
});

test("item count and star ranges combine before negation", () => {
  const stars = { at: 3, up: true };
  for (const not of [true, false]) {
    const term = unitTerm("U", { itemCount: "2+", stars, not });
    assert.deepEqual(conditions(ask(term)), [`unit_tier_numitems_unique=${not ? "!" : ""}U-1_3_2,U-1_3_3,U-1_4_2,U-1_4_3`]);
    assert.deepEqual(conditions(ask(unitTerm("U", { itemCount: "0", not }))), [`unit_tier_numitems_unique=${not ? "!" : ""}U-1_.*_0`]);
  }
});

test("the same item twice asks for two copies, not for one twice", () => {
  const question = holdItem(holdItem(ask(unitTerm(KAYLE)), KAYLE, GUINSOO), KAYLE, GUINSOO);
  assert.deepEqual(conditions(question), [`unit_tier_numitems_unique=${KAYLE}-1_.*_.*`, `unit_item_unique=${KAYLE}-1&${GUINSOO}-2`]);
});

test("a unit holds three items at most", () => {
  const full = [1, 2, 3, 4].reduce(question => holdItem(question, KAYLE, GUINSOO), ask(unitTerm(KAYLE)));
  assert.equal(full.terms[0].held.length, 3);
  assert.deepEqual(viewsFor(full.terms[0]), ["units", "traits", "levels", "teams"]);
  assert.equal(dropHeld(full, KAYLE, 0).terms[0].held.length, 2);
});

test("steps ask for exactly one, or that one and everything above", () => {
  assert.deepEqual(conditions(ask(traitTerm(JUGGERNAUT, 2))), [`trait=${JUGGERNAUT}_2`]);
  assert.deepEqual(conditions(ask({ ...traitTerm(JUGGERNAUT, 7), step: { at: 7, up: true } })), [`trait=${JUGGERNAUT}_7,${JUGGERNAUT}_8`]);
  // MetaTFT reads `8-9` as no level at all.
  assert.deepEqual(conditions(ask({ ...levelTerm(9), step: { at: 9, up: true } })), ["level=9,10,11"]);
  assert.deepEqual(conditions(ask(unitTerm(KAYLE, { stars: { at: 3, up: true } }))), [`unit_tier_numitems_unique=${KAYLE}-1_3_.*,${KAYLE}-1_4_.*`]);
});

test("clicking a step goes from exact to or more to any", () => {
  const exact = nextStep(null, 2);
  const more = nextStep(exact, 2);
  assert.deepEqual([exact, more, nextStep(more, 2), nextStep(more, 3)], [{ at: 2, up: false }, { at: 2, up: true }, null, { at: 3, up: false }]);
});

test("board filters and exclusions encode counts, placement, item effects and per-unit type counts", () => {
  for (const [query, key, value] of [
    ["placement 1-4", "placement", "1,2,3,4"], ["emblems 1-3", "emblem_count", "1-3"],
    ["3-star units 2", "3_star_count", "2-2"], ["5-cost units 2+", "5_cost_count", "2-any"],
    ["shred", "tags", "Shred_Item"], ["emblems 1 on Braum", "unit_itemtype_counts", "DA_Braum19-1|emblem_1"],
    ["artifacts 2+ on any unit", "unit_itemtype_counts", ".*|artifact_2,3"],
  ]) {
    const hit = searchTerms(query, assets, null)[0];
    assert.equal(hit.kind, "board", query);
    assert.deepEqual(conditions(ask({ ...hit, not: false })), [key + "=" + value]);
    assert.deepEqual(conditions(ask(exclusionFor(hit))), [key + "=!" + value]);
  }
  for (const query of ["placement 9", "placement 3-1", "emblems 4 on Braum", "emblems 2 on nonexistent"]) {
    assert.ok(!searchTerms(query, assets, null).some(hit => hit.kind === "board"));
  }
});

test("exclude searches keep breakpoint, level and star scopes", () => {
  const hit = text => searchTerms(text, assets, null)[0];
  const negative = text => exclusionFor(hit(text));
  assert.deepEqual(conditions(ask(negative("4 jaz"), negative("level 8+"))), ["trait=!DA_Jazz19_3", "level=!8,9,10,11"]);
  assert.deepEqual(conditions(ask(negative("3+ jaz"))), ["trait=!DA_Jazz19_2,DA_Jazz19_3,DA_Jazz19_4,DA_Jazz19_5,DA_Jazz19_6,DA_Jazz19_7,DA_Jazz19_8"]);
  assert.deepEqual(conditions(ask(ladderTerm(hit("level 7+")))), ["level=7,8,9,10,11"]);
  const q = putTerm(putTerm(ask(negative("4 jaz")), negative("3 jaz")), ladderTerm(hit("2 jaz")));
  assert.equal(q.terms.length, 3);
  assert.deepEqual(conditions(clearExclusions(q)), ["trait=DA_Jazz19_1"]);
  assert.equal(allowsExclusion(q, negative("2 jaz")), false);
  assert.equal(allowsExclusion(q, negative("4 jaz")), false);
  assert.deepEqual(conditions(ask(negative("Braum 3"))), ["unit_tier_numitems_unique=!DA_Braum19-1_3_.*"]);
  assert.equal(isNoise(ask(negative("Braum 3")), "units", "", { kind: "unit", id: "DA_Braum19", copy: 1 }), false);
  assert.deepEqual(conditions(excludeRow(emptyQuestion, "levels", "", { kind: "level", at: 8 })), ["level=!8"]);
  assert.deepEqual(conditions(excludeRow(emptyQuestion, "traits", "", { kind: "trait", id: "DA_Jazz19", at: 3 })), ["trait=!DA_Jazz19_3"]);
});

test("a refined unit excludes only the specified loadout, grouping multiple conditions", () => {
  const one = holdItem(excludeUnit(emptyQuestion, KAYLE), KAYLE, GUINSOO, true);
  assert.deepEqual(conditions(one), [`unit_item_unique=!${KAYLE}-1&${GUINSOO}-1`]);
  const two = holdItem(one, KAYLE, GUINSOO, true);
  const full = putTerm(two, { ...two.terms[0], itemCount: "3" });
  assert.deepEqual(conditions(full), [
    `sf[0][!and][0][unit_tier_numitems_unique]=${KAYLE}-1_.*_3`,
    `sf[0][!and][1][unit_item_unique]=${KAYLE}-1&${GUINSOO}-2`,
  ]);
  assert.equal(new URL(siteUrl(full, "units")).searchParams.get("sf[0][!and][1][unit_item_unique]"), `${KAYLE}-1&${GUINSOO}-2`);
  assert.deepEqual(conditions(dropHeld(one, KAYLE, 0, true)), [`unit_unique=!${KAYLE}-1`]);
});

test("item searches and editable exclusions cover every selected unit and the board", () => {
  const holders = [KAYLE, "DA_Draven19"];
  const hits = searchTerms("jg", assets, KAYLE, 12, holders).filter(h => h.id === "DA_JeweledGauntlet");
  assert.deepEqual(hits.map(h => h.on), [...holders, null]);
  const base = addUnit(addUnit(emptyQuestion, KAYLE), holders[1]);
  let q = excludeItem(base, GUINSOO);
  for (const id of [...holders, null]) {
    q = changeExclusionHolder(q, exclusionsOf(q)[0], id);
    assert.equal(conditions(q).at(-1), id ? `unit_item_unique=!${id}-1&${GUINSOO}-1` : `item_unique=!${GUINSOO}-1`);
    assert.equal(exclusionsOf(q).length, 1);
  }
  assert.equal(changeExclusionHolder(q, exclusionsOf(q)[0], null), q);
});

test("the first unit starts at its most common star level, unless a star level was asked for", () => {
  const stars = (id, asked) => addUnit(emptyQuestion, id, asked).terms[0].stars;
  setCommonStars({ DA_Jax19: 3 });
  try {
    assert.deepEqual(stars("DA_Jax19"), { at: 3, up: false });
    assert.deepEqual(stars("DA_Jax19", 1), { at: 1, up: false });
    assert.deepEqual(stars(KAYLE), { at: 2, up: false });
    assert.equal(addUnit(addUnit(emptyQuestion, KAYLE), "DA_Jax19").terms[1].stars, null);
  } finally { setCommonStars({}); }
});

test("only the first unit starts with three items and defaults to two stars, and adding it again keeps what was set", () => {
  const two = addUnit(addUnit(emptyQuestion, KAYLE), "DA_Zac19");
  assert.deepEqual(two.terms.map(term => term.itemCount), ["3", "any"]);
  assert.deepEqual([two.terms[0].stars, two.terms[1].stars], [{ at: 2, up: false }, null]);
  const again = addUnit(holdItem(two, KAYLE, GUINSOO), KAYLE, 2);
  assert.equal(again.terms.length, 2);
  assert.deepEqual([again.terms[0].held, again.terms[0].stars], [[GUINSOO], { at: 2, up: false }]);
});

test("exclusions cover units and items, including an item on one unit", () => {
  const held = holdItem(holdItem(addUnit(emptyQuestion, KAYLE), KAYLE, GUINSOO), KAYLE, GUINSOO);
  const itemOnUnit = excludeItem(held, GUINSOO, KAYLE);
  assert.deepEqual(conditions(itemOnUnit).at(-1), `unit_item_unique=!${KAYLE}-1&${GUINSOO}-3`);
  assert.equal(isNoise(itemOnUnit, "items", KAYLE, { kind: "item", id: GUINSOO, copy: 3 }), true);

  const build = item => isNoise(itemOnUnit, "builds", KAYLE, { kind: "build", unit: KAYLE, items: [GUINSOO, GUINSOO, item] });
  assert.equal(build("DA_RedBuff"), false);
  assert.equal(build(GUINSOO), true);
  assert.deepEqual(exclusionsOf(dropHeld(itemOnUnit, KAYLE, 0)), []);

  const globalItem = excludeItem(ask(unitTerm(KAYLE)), GUINSOO);
  assert.deepEqual(conditions(globalItem), [`unit_unique=${KAYLE}-1`, `item_unique=!${GUINSOO}-1`]);
  assert.equal(isNoise(globalItem, "items", KAYLE, { kind: "item", id: GUINSOO, copy: 1 }), true);

  const bannedUnit = excludeUnit(emptyQuestion, KAYLE);
  assert.deepEqual(conditions(bannedUnit), [`unit_unique=!${KAYLE}-1`]);
  assert.equal(isNoise(bannedUnit, "units", "", { kind: "unit", id: KAYLE, copy: 1 }), true);
  assert.deepEqual(exclusionsOf(clearExclusions(bannedUnit)), []);

  let capped = emptyQuestion;
  for (const id of ["a", "b", "c", "d", "e", "f", "g"]) capped = excludeUnit(capped, id);
  assert.equal(exclusionsOf(capped).length, 6);
});

test("undo history restores the previous question and caps at forty entries", () => {
  let question = emptyQuestion;
  let history = [];
  const apply = next => { history = pushHistory(history, question); question = next; };
  apply(addUnit(question, KAYLE));
  assert.deepEqual(question.terms[0].stars, { at: 2, up: false });
  apply(putTerm(question, traitTerm(JUGGERNAUT, 2)));
  const once = undoQuestion(history);
  assert.equal(once?.question.terms.length, 1);
  assert.equal(once?.history.length, 1);
  const twice = undoQuestion(once.history);
  assert.deepEqual(twice?.question, emptyQuestion);
  assert.equal(undoQuestion([]), null);
  for (let i = 0; i < 45; i++) history = pushHistory(history, question);
  assert.equal(history.length, 40);
});

test("questions never carry augments", () => {
  const question = putTerm(putTerm(holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO), traitTerm(JUGGERNAUT, 1)), levelTerm(8));
  assert.doesNotMatch(requestKey(totalRequest(question)), /augment/i);
  assert.ok(searchTerms("augment", assets, null).every(hit => !/augment/i.test(hit.id)));
});

test("the MetaTFT link holds the same conditions", () => {
  const question = putTerm(holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO), traitTerm(JUGGERNAUT, 2));
  assert.equal(siteUrl(question, "builds"),
    `https://www.metatft.com/explorer?tab=builds&unit=${KAYLE}-1_2_3&unit_item=${KAYLE}-1%26${GUINSOO}-1&trait=${JUGGERNAUT}_2`);
});

test("every captured row reads as something the catalog knows", () => {
  const views = { unit_builds: "builds", unit_items_unique: "items", item_units_unique: "holders", units_unique: "units", traits: "traits", level: "levels" };
  let rows = 0;
  for (const [request, answer] of Object.entries(answers)) {
    const view = views[request.split(/[/?]/)[0]];
    if (!view) continue;
    for (const [key] of answer.rows) {
      if (key === null) continue; // The total, and boards with no trait at all.
      const subject = rowSubject(view, key);
      assert.ok(subject, `${view}: ${key}`);
      if (subject.kind === "build") assert.ok(subject.items.every(id => assets.items[id]), key);
      if (subject.kind === "unit") assert.ok(assets.champions[subject.id], key);
      if (subject.kind === "item") assert.ok(assets.items[subject.id], key);
      if (subject.kind === "trait") assert.ok(assets.traits[subject.id], key);
      rows += 1;
    }
  }
  assert.ok(rows > 500);
});

test("the previous-patch Draven 3-star fixture is filtered, not the whole patch", () => {
  const rank = "platinum_plus";
  const patch = patchKey({ patch: "19.1", b_patch: "c" });
  const question = {
    ...emptyQuestion, terms: [unitTerm("DA_Draven19", { stars: { at: 3, up: false } })], rank, patch,
  };
  const total = answers[requestKey(totalRequest(question))];
  const builds = answers[requestKey(viewRequest(question, "builds", "DA_Draven19"))];
  const unfiltered = answers[requestKey(totalRequest({ ...emptyQuestion, rank, patch }))];
  const sum = rows => rows.reduce((acc, [, places]) => acc + places.reduce((one, count) => one + count, 0), 0);
  const filtered = sum(total.rows);
  const all = sum(unfiltered.rows);
  assert.equal(total.patch, "19.1c");
  assert.ok(filtered > 10000);
  assert.notEqual(filtered, all);
  assert.ok(filtered * 10 < all);
  assert.ok(total.rows[0][1][0] > total.rows[0][1][7] * 2);
  assert.ok(builds.rows.length > 100);
});

test("rows that repeat the question are left out", () => {
  const question = holdItem(addUnit(emptyQuestion, KAYLE), KAYLE, GUINSOO);
  assert.equal(isNoise(question, "units", "", { kind: "unit", id: KAYLE, copy: 1 }), true);
  assert.equal(isNoise(question, "items", KAYLE, { kind: "item", id: GUINSOO, copy: 1 }), true);
  assert.equal(isNoise(question, "items", KAYLE, { kind: "item", id: GUINSOO, copy: 2 }), false);
  // A second Kayle on the board brings her own build along.
  const build = items => isNoise(question, "builds", KAYLE, { kind: "build", unit: KAYLE, items });
  assert.deepEqual([build([GUINSOO, "DA_RedBuff", "DA_VoidStaff"]), build(["DA_AdaptiveHelm", "DA_RedBuff", "DA_VoidStaff"])], [false, true]);
});

test("a build shows what is still missing, counting copies", () => {
  assert.deepEqual(missingItems(["a", "a", "b"], ["a"]), ["a", "b"]);
  assert.deepEqual(missingItems(["a", "b", "c"], ["c", "a"]), ["b"]);
});

test("search understands stars, breakpoints, initials and levels", () => {
  const first = (text, holder = null) => searchTerms(text, assets, holder)[0];
  assert.deepEqual([first("kayle 2").id, first("2 kayle").stars], [KAYLE, 2]);
  const jug = first("4 jug");
  assert.deepEqual([jug.kind, jug.id, breakpointLabel(jug.id, jug.at, assets)], ["trait", JUGGERNAUT, "4"]);
  assert.deepEqual([first("jg", KAYLE).id, first("jg", KAYLE).on], ["DA_JeweledGauntlet", KAYLE]);
  assert.equal(first("level 8").at, 8);
  assert.equal(first("level 4").at, 4);
  assert.equal(first("level 11").at, 11);
  assert.equal(searchTerms("board", assets, null).length, 21);
  assert.deepEqual([searchTerms("  ", assets, null), searchTerms("zzzz", assets, null)], [[], []]);
});

test("a typed trait name offers the trait and each of its breakpoints", () => {
  const hits = searchTerms("juggernaut", assets, null).filter(hit => hit.id === JUGGERNAUT);
  assert.deepEqual(hits.map(hit => hit.at), [null, ...assets.trait_breakpoints[JUGGERNAUT].map((_, index) => index + 1)]);
});

test("a number alone offers every trait step at that count, and the level", () => {
  const steps = text => searchTerms(text, assets, null).filter(hit => hit.kind === "trait");
  for (const count of [2, 4]) {
    const want = Object.entries(assets.trait_breakpoints).filter(([id, needs]) => needs.includes(count) && assets.traits[id]).map(([id]) => id);
    assert.deepEqual([...new Set(steps(String(count)).map(hit => hit.id))].sort(), want.sort());
    assert.ok(steps(String(count)).every(hit => assets.trait_breakpoints[hit.id][hit.at - 1] === count));
  }
  assert.deepEqual(searchTerms("8", assets, null)[0], { kind: "level", id: "level", name: "Level 8", at: 8 });
  assert.deepEqual(searchTerms("99", assets, null), []);
});

test("a count two steps share offers both", () => {
  const [id, needs] = Object.entries(assets.trait_breakpoints).find(([id, needs]) => assets.traits[id] && needs.some((need, at) => need && needs.indexOf(need) !== at));
  const count = needs.find((need, at) => need && needs.indexOf(need) !== at);
  const hits = searchTerms(`${count} ${assets.traits[id].name}`, assets, null).filter(hit => hit.id === id);
  assert.deepEqual(hits.map(hit => hit.at), needs.flatMap((need, at) => need === count ? [at + 1] : []));
});

test("no two steps of a trait share a label", () => {
  for (const [id, needs] of Object.entries(assets.trait_breakpoints)) {
    const labels = needs.map((_, index) => breakpointLabel(id, index + 1, assets));
    assert.equal(new Set(labels).size, labels.length, `${id}: ${labels}`);
  }
});

test("teams is the last explorer view and requests the total endpoint", () => {
  const question = addUnit(emptyQuestion, KAYLE, 2);
  assert.deepEqual(viewsFor(question.terms[0]), ["items", "builds", "units", "traits", "levels", "teams"]);
  assert.equal(viewRequest(question, "teams", KAYLE).path, "total");
});

test("swapping a unit keeps stars, held items and the three-item filter", () => {
  const question = holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO);
  const swapped = replaceUnit(question, 0, "DA_Vi19");
  assert.equal(swapped.terms[0].id, "DA_Vi19");
  assert.deepEqual([swapped.terms[0].stars, swapped.terms[0].itemCount, swapped.terms[0].held], [{ at: 2, up: false }, "3", [GUINSOO]]);
  // Duplicate units are not created.
  const two = addUnit(question, "DA_Vi19");
  assert.equal(replaceUnit(two, 0, "DA_Vi19"), two);
  // Exclusions tied to the old unit or item on it are dropped.
  const excluded = dropTerm(putTerm(putTerm(question, unitTerm("DA_Vi19", { not: true })), itemTerm("DA_RedBuff", true, KAYLE)), itemTerm("DA_RedBuff", true, KAYLE));
  const clean = replaceUnit(excluded, 0, "DA_Vi19");
  assert.ok(clean.terms.every(term => !term.not));
  const refined = excludeUnit(question, "DA_Vi19", { at: 3, up: false });
  assert.deepEqual(exclusionsOf(replaceUnit(refined, 0, "DA_Vi19")), exclusionsOf(refined));
});

test("item target resolves to a holder or any unit, and addItem routes there", () => {
  const question = holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO);
  assert.deepEqual(resolveItemTarget(question, { kind: "unit", id: KAYLE }, null), { kind: "unit", id: KAYLE });
  const onUnit = addItem(question, "DA_RedBuff", { kind: "unit", id: KAYLE });
  assert.deepEqual(onUnit.terms[0].held, [GUINSOO, "DA_RedBuff"]);
  const any = addItem(question, "DA_RedBuff", { kind: "any" });
  assert.ok(any.terms.some(term => term.kind === "item" && !term.not && term.id === "DA_RedBuff"));
  assert.deepEqual(resolveItemTarget(question, { kind: "unit", id: KAYLE }, { kind: "any" }), { kind: "any" });
  const full = holdItem(holdItem(question, KAYLE, "DA_RedBuff"), KAYLE, "DA_BlueBuff");
  assert.deepEqual(resolveItemTarget(full, { kind: "unit", id: KAYLE }, null), { kind: "any" });
});

test("an item search hit applies its own target instead of the focused champion", () => {
  const question = addUnit(emptyQuestion, KAYLE, 2);
  const hits = searchTerms("jg", assets, KAYLE).filter(hit => hit.kind === "item");
  const onChampion = hits.find(hit => hit.on === KAYLE);
  const anyUnit = hits.find(hit => hit.on === null);
  assert.ok(onChampion && anyUnit && onChampion.id === anyUnit.id);
  assert.deepEqual(hitItemTarget(onChampion), { kind: "unit", id: KAYLE });
  assert.deepEqual(hitItemTarget(anyUnit), { kind: "any" });

  const anyNext = addItem(question, anyUnit.id, hitItemTarget(anyUnit));
  assert.deepEqual(anyNext.terms[0].held, []);
  assert.ok(anyNext.terms.some(term => term.kind === "item" && !term.not && term.id === anyUnit.id));
  const onNext = addItem(question, onChampion.id, hitItemTarget(onChampion));
  assert.deepEqual(onNext.terms[0].held, [onChampion.id]);
  assert.equal(hitItemTarget({ kind: "unit", id: KAYLE, name: "Kayle", stars: null }), null);
});

test("only an answer for the current key is shown, and totals must agree with details", () => {
  const question = addUnit(emptyQuestion, KAYLE, 2);
  const key = requestKey(viewRequest(question, "items", KAYLE));
  const answer = { key, patch: "19.2", ranks_used: null };
  assert.equal(answerForKey(answer, key), answer);
  assert.equal(answerForKey(answer, `${key}x`), null);
  assert.equal(answerForKey(answer, ""), null);
  assert.equal(answerForKey(null, key), null);
  assert.equal(answersAgree({ patch: "19.2", ranks_used: null }, { patch: "19.2", ranks_used: null }), true);
  assert.equal(answersAgree({ patch: "19.2", ranks_used: null }, null), true);
  assert.equal(answersAgree({ patch: "19.2", ranks_used: null }, { patch: "19.1", ranks_used: null }), false);
  assert.equal(answersAgree({ patch: "19.2", ranks_used: "EMERALD,DIAMOND" }, { patch: "19.2", ranks_used: null }), false);
});

test("totals stay while another view of the same question loads", () => {
  const question = putTerm(emptyQuestion, unitTerm(KAYLE));
  const answer = { question };
  assert.equal(loadingTotals(answer, { ...question }, true), answer);
  assert.equal(loadingTotals(answer, putTerm(question, unitTerm("DA_Zac19")), true), null);
  assert.equal(loadingTotals(answer, { ...question, days: question.days + 1 }, true), null);
  assert.equal(loadingTotals(answer, question, false), null);
  assert.equal(loadingTotals(null, question, true), null);
});

test("only the previous same-view answer is kept as a loading placeholder", () => {
  const answer = { key: "k1", view: "items", subject: KAYLE };
  assert.equal(loadingAnswer(answer, "k2", "items", KAYLE, true), answer);
  assert.equal(loadingAnswer(answer, "k2", "builds", KAYLE, true), null);
  assert.equal(loadingAnswer(answer, "k2", "items", "DA_Zac19", true), null);
  assert.equal(loadingAnswer(answer, "k2", "items", KAYLE, false), null);
  assert.equal(loadingAnswer(answer, "k1", "items", KAYLE, true), null);
  assert.equal(loadingAnswer(null, "k2", "items", KAYLE, true), null);
});

test("assigning an item to a full holder leaves the board-item condition alone", () => {
  const full = [GUINSOO, "DA_RedBuff", "DA_BlueBuff"].reduce((q, item) => holdItem(q, KAYLE, item), addUnit(emptyQuestion, KAYLE, 2));
  const filtered = putTerm(full, itemTerm("DA_VoidStaff"));
  assert.equal(assignHolder(filtered, KAYLE, "DA_VoidStaff"), filtered);
  assert.ok(filtered.terms.some(term => term.kind === "item" && term.id === "DA_VoidStaff"));

  const two = holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO);
  const next = assignHolder(putTerm(two, itemTerm("DA_VoidStaff")), KAYLE, "DA_VoidStaff");
  assert.deepEqual(next.terms.find(term => term.kind === "unit").held, [GUINSOO, "DA_VoidStaff"]);
  assert.ok(!next.terms.some(term => term.kind === "item" && term.id === "DA_VoidStaff"));
});

test("applying a build adds every missing item up to three, counting copies", () => {
  const question = holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO);
  const next = applyBuild(question, KAYLE, [GUINSOO, GUINSOO, "DA_RedBuff", "DA_BlueBuff"]);
  assert.deepEqual(next.terms[0].held, [GUINSOO, GUINSOO, "DA_RedBuff"]);
  assert.ok(next.terms.some(term => term.kind === "item" && term.not && term.id === "DA_RedBuff") === false);
  assert.equal(applyBuild(emptyQuestion, KAYLE, [GUINSOO]), emptyQuestion);
});

const ARTIFACT = "DA_Artifact_StatikkShiv";
const RADIANT = "DA_HandOfJusticeRadiant";
const EMBLEM = "DA_KDA19_Emblem";

test("item type filter groups items, hides empty groups and hides itself for one group", () => {
  assert.deepEqual(
    [itemGroup(GUINSOO, assets), itemGroup(ARTIFACT, assets), itemGroup(RADIANT, assets), itemGroup(EMBLEM, assets)],
    ["Craftable", "Artifacts", "Radiant", "Emblems"],
  );
  assert.equal(itemGroup("DA_Component_BFSword", assets), null);
  assert.equal(itemGroup("DA_MysteryItem", assets), "Other");

  assert.equal(itemTypeMatches(GUINSOO, "All", assets), true);
  assert.equal(itemTypeMatches(GUINSOO, "Craftable", assets), true);
  assert.equal(itemTypeMatches(GUINSOO, "Artifacts", assets), false);
  assert.equal(itemTypeMatches(ARTIFACT, "Artifacts", assets), true);
});

test("item slots add and remove in order, three sockets at most", () => {
  const empty = unitTerm(KAYLE);
  assert.deepEqual(itemSlotStates(empty), [null, null, null]);
  const one = holdItem(ask(empty), KAYLE, GUINSOO);
  assert.deepEqual(itemSlotStates(one.terms[0]), [GUINSOO, null, null]);
  const two = holdItem(one, KAYLE, "DA_RedBuff");
  assert.deepEqual(itemSlotStates(two.terms[0]), [GUINSOO, "DA_RedBuff", null]);
  const removed = dropHeld(two, KAYLE, 0);
  assert.deepEqual(itemSlotStates(removed.terms[0]), ["DA_RedBuff", null, null]);
  const refilled = holdItem(removed, KAYLE, "DA_BlueBuff");
  assert.deepEqual(itemSlotStates(refilled.terms[0]), ["DA_RedBuff", "DA_BlueBuff", null]);
});

test("star pips go exact, or that star and above, then any", () => {
  const one = nextStep(null, 1);
  const two = nextStep(null, 2);
  const three = nextStep(null, 3);
  assert.deepEqual([one, two, three], [{ at: 1, up: false }, { at: 2, up: false }, { at: 3, up: false }]);
  const twoPlus = nextStep(two, 2);
  assert.deepEqual(twoPlus, { at: 2, up: true });
  assert.deepEqual(conditions(ask(unitTerm(KAYLE, { stars: twoPlus }))), [`unit_tier_numitems_unique=${KAYLE}-1_2_.*,${KAYLE}-1_3_.*,${KAYLE}-1_4_.*`]);
  assert.equal(nextStep(twoPlus, 2), null);
  assert.deepEqual(nextStep(twoPlus, 3), { at: 3, up: false });
});

test("suggested filters rank by how much more a unit is played here than usual", () => {
  const question = putTerm(putTerm(addUnit(emptyQuestion, KAYLE), unitTerm("DA_Vi19")), unitTerm("DA_Zac19", { not: true }));
  const even = games => Array(8).fill(games / 8);
  const row = (id, games, copy = 1) => ({ key: `${id}-${copy}`, places: even(games) });
  const usual = { total: even(80_000), rows: [row(KAYLE, 8_000), row("DA_Vi19", 8_000), row("DA_Zac19", 8_000), row("DA_Leona19", 48_000),
    row("DA_Gwen19", 4_000), row("DA_Jinx19", 8_000), row("DA_Rare19", 40), row("DA_Weak19", 4_000)] };
  const asked = { total: even(8_000), rows: [
    row(KAYLE, 8_000), row("DA_Vi19", 8_000), row("DA_Zac19", 4_000),
    row("DA_Leona19", 4_800), // most played, but no more than everywhere else
    row("DA_Gwen19", 3_200), row("DA_Jinx19", 3_200), row("DA_Gwen19", 3_200, 2),
    row("DA_Rare19", 40), // far above usual, too few games
    { key: "DA_Weak19-1", places: [0, 0, 0, 0, 800, 800, 800, 800] }, // common here, places worse
    row("DA_New19", 3_200), // no usual share to compare with
  ] };
  assert.deepEqual(suggestedUnitFilters(asked, usual, question), [{ id: "DA_Gwen19", avg: 4.5 }, { id: "DA_Jinx19", avg: 4.5 }]);
  assert.deepEqual(suggestedUnitFilters(asked, usual, question, 1).map(unit => unit.id), ["DA_Gwen19"]);
  assert.deepEqual(suggestedUnitFilters({ total: Array(8).fill(0), rows: [] }, usual, question), []);
  assert.deepEqual(suggestedUnitFilters(asked, { total: Array(8).fill(0), rows: [] }, question), []);
});

test("family chips stay all five when the result has only one group", () => {
  assert.equal(buildMatchesItemType([GUINSOO, "DA_RedBuff"], "Craftable", assets), true);
  assert.equal(buildMatchesItemType([GUINSOO, ARTIFACT], "Craftable", assets), false);
  assert.equal(buildMatchesItemType([ARTIFACT, ARTIFACT], "Artifacts", assets), true);
  assert.equal(buildMatchesItemType([ARTIFACT], "All", assets), true);
});

test("holder rows keep item scope for Add filter and Exclude", () => {
  const base = addUnit(emptyQuestion, KAYLE, 2);
  const question = putTerm(base, itemTerm(GUINSOO));
  const holderRow = { kind: "unit", id: "DA_Vi19", copy: 1 };
  const added = addRowFilter(question, "holders", GUINSOO, holderRow);
  const vi = added.terms.find(term => term.kind === "unit" && term.id === "DA_Vi19");
  assert.deepEqual(vi?.held, [GUINSOO]);
  assert.ok(!added.terms.some(term => term.kind === "item" && !term.not && term.id === GUINSOO));

  let fullQuestion = putTerm(base, itemTerm(GUINSOO));
  fullQuestion = addUnit(fullQuestion, "DA_Vi19");
  for (const item of [GUINSOO, "DA_RedBuff", "DA_BlueBuff"]) fullQuestion = holdItem(fullQuestion, "DA_Vi19", item);
  assert.equal(addRowFilter(fullQuestion, "holders", GUINSOO, holderRow), fullQuestion);

  const excluded = excludeRow(question, "holders", GUINSOO, holderRow);
  assert.ok(excluded.terms.some(term => term.kind === "item" && term.not && term.id === GUINSOO && term.on_unit === "DA_Vi19"));
  assert.ok(!excluded.terms.some(term => term.kind === "unit" && term.not && term.id === "DA_Vi19"));
  assert.equal(holderCarriesItem(question, "DA_Vi19", GUINSOO), false);
  assert.equal(holderCarriesItem(added, "DA_Vi19", GUINSOO), true);
  assert.equal(holderCarriesItem(added, "DA_Vi19", "DA_RedBuff"), false);
  assert.equal(holderCarriesItem(excluded, "DA_Vi19", GUINSOO), false);

  const excludedUnit = excludeRow(question, "units", "", { kind: "unit", id: KAYLE, copy: 1 });
  assert.ok(excludedUnit.terms.some(term => term.kind === "unit" && term.not && term.id === KAYLE));
  assert.equal(excludeRow(question, "builds", KAYLE, { kind: "build", unit: KAYLE, items: [GUINSOO] }), null);
});

test("family chips count visible rows after search and Min games with the table predicate", () => {
  const question = addUnit(emptyQuestion, KAYLE, 2);
  const rows = [
    { key: `${KAYLE}&${GUINSOO}-1`, places: [200, 0, 0, 0, 0, 0, 0, 0] },
    { key: `${KAYLE}&${ARTIFACT}-1`, places: [200, 0, 0, 0, 0, 0, 0, 0] },
    { key: `${KAYLE}&${ARTIFACT}-2`, places: [50, 0, 0, 0, 0, 0, 0, 0] },
    { key: `${KAYLE}&${RADIANT}-1`, places: [200, 0, 0, 0, 0, 0, 0, 0] },
  ];
  assert.deepEqual(resultFamilyChoices("items", rows, question, KAYLE, "", 100, assets), [
    { key: "All", count: 3 },
    { key: "Craftable", count: 1 },
    { key: "Artifacts", count: 1 },
    { key: "Radiant", count: 1 },
    { key: "Emblems", count: 0 },
  ]);
  assert.deepEqual(resultFamilyChoices("items", rows, question, KAYLE, "statikk", 100, assets), [
    { key: "All", count: 1 },
    { key: "Craftable", count: 0 },
    { key: "Artifacts", count: 1 },
    { key: "Radiant", count: 0 },
    { key: "Emblems", count: 0 },
  ]);

  const buildRows = [
    { key: `${KAYLE}&${GUINSOO}|DA_RedBuff`, places: [200, 0, 0, 0, 0, 0, 0, 0] },
    { key: `${KAYLE}&${GUINSOO}|${ARTIFACT}`, places: [200, 0, 0, 0, 0, 0, 0, 0] },
    { key: `${KAYLE}&${RADIANT}|${ARTIFACT}`, places: [50, 0, 0, 0, 0, 0, 0, 0] },
  ];
  assert.deepEqual(resultFamilyChoices("builds", buildRows, question, KAYLE, "", 100, assets), [
    { key: "All", count: 2 },
    { key: "Craftable", count: 1 },
    { key: "Artifacts", count: 0 },
    { key: "Radiant", count: 0 },
    { key: "Emblems", count: 0 },
  ]);
  assert.deepEqual(resultFamilyChoices("builds", buildRows, question, KAYLE, "statikk", 100, assets), [
    { key: "All", count: 1 },
    { key: "Craftable", count: 0 },
    { key: "Artifacts", count: 0 },
    { key: "Radiant", count: 0 },
    { key: "Emblems", count: 0 },
  ]);
  assert.equal(rowSearchText({ kind: "item", id: GUINSOO, copy: 1 }, assets), assets.items[GUINSOO].name);
  assert.equal(rowMatchesItemType({ kind: "build", unit: KAYLE, items: [GUINSOO, ARTIFACT] }, "Craftable", assets), false);
  assert.equal(rowMatchesItemType({ kind: "build", unit: KAYLE, items: [GUINSOO, ARTIFACT] }, "All", assets), true);
});

test("the two rail sections each own a persistent search and only Filters takes /", () => {
  const page = readFileSync(new URL("./TftExplorer.tsx", import.meta.url), "utf8");
  const question = readFileSync(new URL("./TftExplorerQuestion.tsx", import.meta.url), "utf8");
  assert.match(page, /^ +<ExplorerSearch .*onPick=\{add\}/m);
  assert.match(question, /^ +<ExplorerSearch .*exclude disabled=\{full\}/m);
  assert.doesNotMatch(page + question, /xp-add-term/);
  assert.match(question, /if \(exclude\) return;\s+const focus/);
});

test("rail suggestions are portalled outside sibling search stacking contexts without taking focus", () => {
  const search = readFileSync(new URL("./TftExplorerQuestion.tsx", import.meta.url), "utf8").split("export function ExplorerSearch")[1];
  assert.match(search, /<Popover.Anchor[^>]*>\s*<SearchField/);
  assert.match(search, /<Popover.Portal>\s*<Popover.Content[^]*?onOpenAutoFocus=\{event => event.preventDefault\(\)\}[^]*?role="listbox"[^]*?<\/Popover.Portal>/);
});

test("the best unit match also offers 3 items, 3 star, 2 star and excluded", () => {
  const hits = question => withVariants(searchTerms("kayle", assets, null), question);
  const own = hits(emptyQuestion).slice(0, 5);
  assert.ok(own.every(hit => hit.id === KAYLE));
  assert.deepEqual(own.map(hit => [hit.stars, !!hit.threeItems, !!hit.exclude]), [[null, false, false], [null, true, false], [3, false, false], [2, false, false], [null, false, true]]);
  // A typed star level already says which one, and an excluded unit cannot be excluded twice.
  assert.equal(withVariants(searchTerms("kayle 2", assets, null), emptyQuestion).filter(hit => hit.id === KAYLE).length, 1);
  assert.ok(!hits(putTerm(emptyQuestion, exclusionFor(own[4]))).some(hit => hit.exclude));
  assert.deepEqual(requireThreeItems(emptyQuestion, KAYLE).terms[0], unitTerm(KAYLE, { itemCount: "3" }));
});

test("traits keep their steps before the excluded row, and items exclude for any unit", () => {
  const trait = withVariants(searchTerms("juggernaut", assets, null), emptyQuestion).filter(hit => hit.id === JUGGERNAUT);
  assert.ok(trait.at(-1).exclude && trait.slice(0, -1).every(hit => !hit.exclude));
  const item = withVariants(searchTerms("jg", assets, KAYLE), emptyQuestion).find(hit => hit.exclude);
  assert.deepEqual([item.id, item.on], ["DA_JeweledGauntlet", null]);
});

test("the item dropdown counts one more copy of each item and drops thin place changes", () => {
  const question = holdItem(addUnit(emptyQuestion, KAYLE, 2), KAYLE, GUINSOO);
  const places = n => [n, n, n, n, 0, 0, 0, 0];
  const rows = [
    { key: `${KAYLE}-1&${GUINSOO}-1`, places: places(100) },
    { key: `${KAYLE}-1&${GUINSOO}-2`, places: places(30) },
    { key: `${KAYLE}-1&${ARTIFACT}-2`, places: places(5) },
    { key: `${KAYLE}-1&${ARTIFACT}-1`, places: places(10) },
  ];
  const use = itemUse(question, KAYLE, Array(8).fill(200), rows);
  assert.deepEqual([use.get(GUINSOO).games, use.get(ARTIFACT).games], [120, 40]);
  assert.ok(use.get(GUINSOO).change < 0);
  assert.equal(use.get(ARTIFACT).change, null);
  // An excluded champion is on none of the asked boards, so its items are asked about alone.
  const unit = { ...question.terms[0], not: true };
  assert.deepEqual(itemUseQuestion({ ...question, terms: [...question.terms, unit] }, unit).terms, [{ ...unit, not: false }]);
});
