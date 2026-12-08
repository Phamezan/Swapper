import { test } from "node:test";
import assert from "node:assert/strict";
import { isPlaceholderItemName, parseItemDescription, resolveItemName } from "./itemDetails.ts";

test("parseItemDescription splits stats and passive blocks cleanly with semantic kinds", () => {
  const shadowflame =
    "<mainText><stats><attention> 110</attention> Ability Power<br><attention> 15</attention> Magic Penetration</stats><br><br><passive>Cinderbloom</passive><br><magicDamage>Magic</magicDamage> and <trueDamage>true damage</trueDamage> <attention>Critically Strike</attention> enemies below 40% Health, dealing 20% increased damage. </mainText>";
  const parsed = parseItemDescription(shadowflame);
  assert.deepEqual(
    parsed.stats.map(line => line.map(s => `${s.kind}:${s.text}`).join("|")),
    ["attention:110|text: Ability Power", "attention:15|text: Magic Penetration"],
  );
  assert.equal(parsed.blocks.length, 1);
  assert.deepEqual(parsed.blocks[0].heading, { text: "Cinderbloom", kind: "passive" });
  assert.ok(parsed.blocks[0].spans.some(s => s.kind === "ap" && s.text === "Magic"));
  assert.ok(parsed.blocks[0].spans.some(s => s.kind === "true" && s.text === "true damage"));
  assert.ok(parsed.blocks[0].spans.some(s => s.kind === "attention" && s.text === "Critically Strike"));
});

test("parseItemDescription collapses extra breaks, marks actives, and strips unknown tags", () => {
  const zhonyas =
    "<mainText><stats><attention> 105</attention> Ability Power<br><attention> 50</attention> Armor</stats><br><br><br> <br><active>Time Stop</active><br>Enter <keyword>Stasis</keyword> for 2.5 seconds.<br><br><rules>Limited to 1 <unknownTag>Stasis</unknownTag> item &amp; effect.</rules></mainText>";
  const parsed = parseItemDescription(zhonyas);
  assert.equal(parsed.stats.length, 2);
  assert.equal(parsed.blocks.length, 2);
  assert.deepEqual(parsed.blocks[0].heading, { text: "Time Stop", kind: "active" });
  assert.ok(parsed.blocks[0].spans.some(s => s.kind === "keyword" && s.text === "Stasis"));
  assert.equal(parsed.blocks[1].muted, true);
  assert.equal(parsed.blocks[1].spans.map(s => s.text).join(""), "Limited to 1 Stasis item & effect.");
});

test("resolveItemName upgrades missing or numeric placeholder names using catalog info", () => {
  const info = { name: "Shadowflame", price: 3200, description: "" };
  assert.equal(isPlaceholderItemName("Item 4645"), true);
  assert.equal(isPlaceholderItemName("Shadowflame"), false);
  assert.equal(resolveItemName(4645, undefined, info), "Shadowflame");
  assert.equal(resolveItemName(4645, "Item 4645", info), "Shadowflame");
  assert.equal(resolveItemName(4645, "Shadowflame ×2", info), "Shadowflame ×2");
  assert.equal(resolveItemName(4645, undefined, null), "Item 4645");
});
