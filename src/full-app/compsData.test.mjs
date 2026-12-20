import { test } from "node:test";
import assert from "node:assert/strict";
import { ANSWERS, CHAMPION_IDS, CHAMPION_NAMES, COMBO_TEXTS, COUNTER_TEXTS, PRO_META, STYLES, VARIATIONS } from "./compsData.ts";

test("all names resolve to a champion id (no silent 266 fallback)", () => {
  const names = new Set();
  for (const v of VARIATIONS) for (const s of v.slots) for (const o of s.options) names.add(o.name);
  for (const a of ANSWERS) { a.threat.forEach(n => names.add(n)); a.answer.forEach(n => names.add(n)); }
  for (const p of PRO_META) { names.add(p.champion); p.answers.forEach(n => names.add(n)); }
  for (const s of STYLES) names.add(s.art);
  for (const n of names) assert.ok(n in CHAMPION_IDS, `unknown champion name: ${n}`);
});
test("every champion named in a variation title is a core option", () => {
  for (const v of VARIATIONS) {
    const core = new Set(v.slots.flatMap(s => s.options.filter(o => o.core).map(o => o.name)));
    for (const part of v.name.split(" + ")) assert.ok(core.has(part), `${v.id}: ${part} is not core`);
  }
});
test("no duplicate example keys within a variation", () => {
  for (const v of VARIATIONS) {
    const keys = v.proExamples.map(g => `${g.title}|${g.tournament}|${g.detail}`);
    assert.equal(new Set(keys).size, keys.length, v.id);
  }
});
test("every vod has a vodStart", () => {
  for (const v of VARIATIONS) for (const g of v.proExamples) if (g.vod) assert.equal(typeof g.vodStart, "number", `${v.id} ${g.title}`);
});
test("weakAgainst values are style names", () => {
  const styles = new Set(STYLES.map(s => s.name));
  for (const v of VARIATIONS) for (const w of v.weakAgainst) assert.ok(styles.has(w), `${v.id}: ${w}`);
});
test("every pro example has a separate tournament field", () => {
  for (const v of VARIATIONS) for (const g of v.proExamples) {
    assert.ok(g.title.trim().length > 0, `${v.id}: empty matchup title`);
    assert.ok(g.tournament.trim().length > 0, `${v.id} ${g.title}: empty tournament`);
  }
});
test("no Leaguepedia disambiguation left in titles", () => {
  for (const v of VARIATIONS) for (const g of v.proExamples) assert.ok(!g.title.includes("(2024"), g.title);
});
test("comboTexts matches VARIATIONS order, kinds, counts, valid tokens, variation champions, and chain rules", () => {
  // Arrange
  const validKinds = new Set(["combo", "poke", "weakside", "style"]);
  const validKeys = new Set(["P", "Q", "W", "E", "R"]);
  const counts = { combo: 0, poke: 0, weakside: 0, style: 0 };
  const variationById = new Map(VARIATIONS.map(v => [v.id, v]));

  // Act & Assert
  assert.deepEqual(COMBO_TEXTS.map(entry => entry.id), VARIATIONS.map(v => v.id), "same ids in VARIATIONS order");
  for (const v of VARIATIONS) assert.equal("winCondition" in v, false, `${v.id} must not keep winCondition`);

  for (const entry of COMBO_TEXTS) {
    assert.ok(validKinds.has(entry.kind), `${entry.id}: invalid kind ${entry.kind}`);
    counts[entry.kind]++;
    assert.ok(typeof entry.text === "string" && entry.text.trim().length > 0, `${entry.id}: empty text`);

    const variation = variationById.get(entry.id);
    const coreIds = new Set(variation.slots.flatMap(slot => slot.options.filter(opt => opt.core).map(opt => opt.championId)));
    const stripped = entry.text.replace(/\{a:(\d+):([PQWER])\}/g, (_, id, key) => {
      assert.ok(validKeys.has(key), `${entry.id}: invalid key ${key}`);
      assert.ok(coreIds.has(Number(id)), `${entry.id}: token champion ${id} is not a core of ${variation.name}`);
      return "";
    });
    assert.equal(/[{}]/.test(stripped), false, `${entry.id}: invalid token syntax in "${entry.text}"`);

    if (entry.kind !== "combo") {
      assert.equal("chain" in entry, false, `${entry.id} (${entry.kind}) must not have a chain`);
    } else if (entry.chain !== undefined) {
      assert.ok(Array.isArray(entry.chain) && entry.chain.length > 0, `${entry.id}: chain must be non-empty when present`);
      for (const step of entry.chain) {
        assert.ok(validKeys.has(step.key), `${entry.id}: invalid chain key ${step.key}`);
        assert.ok(coreIds.has(step.champion), `${entry.id}: chain champion ${step.champion} is not a core of ${variation.name}`);
      }
    }
  }
  assert.deepEqual(counts, { combo: 18, poke: 7, weakside: 1, style: 34 });
});

test("counterTexts covers every lane id plus kept draft ids without duplicates and has clean text for kept/conditional entries", () => {
  const laneIds = ANSWERS.filter(a => a.kind === "lane").map(a => a.id);
  const keptDraftIds = new Set(["lucian-milio-xayah-rakan-draft", "nocturne-ahri-draft", "gnar-sylas-draft"]);
  const allowedIds = new Set([...laneIds, ...keptDraftIds]);
  const validVerdicts = new Set(["keep", "conditional", "drop"]);
  const validKeys = new Set(["P", "Q", "W", "E", "R"]);
  const forbidden = /\d+(\.\d+)?%|\d+ of \d+|\bgames?\b|win ?rate|—/i;
  const seen = new Set();

  for (const entry of COUNTER_TEXTS) {
    assert.ok(!seen.has(entry.id), `duplicate counterTexts id: ${entry.id}`);
    seen.add(entry.id);
    assert.ok(allowedIds.has(entry.id), `unknown or non-lane counterTexts id: ${entry.id}`);
    assert.ok(validVerdicts.has(entry.verdict), `${entry.id}: invalid verdict ${entry.verdict}`);
    if (entry.verdict === "keep" || entry.verdict === "conditional") {
      assert.ok(typeof entry.text === "string" && entry.text.trim().length > 0, `${entry.id}: missing text`);
      assert.doesNotMatch(entry.text, forbidden, `${entry.id}: forbidden text "${entry.text}"`);
      const stripped = entry.text.replace(/\{a:(\d+):([PQWER])\}/g, (_, id, key) => {
        assert.ok(validKeys.has(key), `${entry.id}: invalid key ${key}`);
        assert.ok(CHAMPION_NAMES.has(Number(id)), `${entry.id}: unknown champion token ${id}`);
        return "";
      });
      assert.equal(/[{}]/.test(stripped), false, `${entry.id}: invalid token syntax in "${entry.text}"`);
    }
    if (entry.verdict === "conditional") {
      assert.ok(entry.need && typeof entry.need === "object", `${entry.id}: conditional entry missing need`);
    }
  }
  for (const id of allowedIds) {
    assert.ok(seen.has(id), `missing id in counterTexts: ${id}`);
  }
});

test("draft counters stay hidden until they are recounted by real pick order", () => {
  assert.ok(ANSWERS.length > 0 && ANSWERS.every(a => a.kind === "lane"));
});

test("no ANSWERS why or tip contains a record or percentage", () => {
  const forbidden = /\d+(\.\d+)?%|\d+\s+of\s+\d+|\bwin ?rates?\b|\bwon\s+(all\s+)?\d+|\blost\s+\d+|\btook\s+\d+|\bwent\s+\d+|\b\d+\s+(pro|recorded)\s+games?\b|\bsplitting\s+them\b|\bbase\s+rate\b|\b\d+\s+games?\b/i;
  for (const a of ANSWERS) {
    assert.doesNotMatch(a.why, forbidden, `${a.id} why contains record/percentage: ${a.why}`);
    for (const tip of a.tips) {
      assert.doesNotMatch(tip, forbidden, `${a.id} tip contains record/percentage: ${tip}`);
    }
  }
});
