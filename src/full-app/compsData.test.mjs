import { test } from "node:test";
import assert from "node:assert/strict";
import { ANSWERS, CHAMPION_IDS, COMBO_TEXTS, PRO_META, STYLES, VARIATIONS } from "./compsData.ts";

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
    const keys = v.proExamples.map(g => `${g.title}|${g.detail}`);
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
