import assert from "node:assert/strict";
import test from "node:test";
import { bambooTipSubject, encounterTip, searchTechVault, techVaultRows, techVaultSections } from "./bambooModel.ts";
import { ENCOUNTERS } from "./toolsData.ts";
import { searchTools } from "./toolsSearch.ts";

const tip = (overrides = {}) => ({
  category: "Units", text: "A tip.", subject: "DA_Janna19", kind: "unit", date: "2026-12-07T14:13:30Z", ...overrides,
});

const assets = {
  champions: {
    DA_Janna19: { name: "Janna", icon_url: "https://example.test/champions/janna.webp" },
    DA_Bodyguard19: { name: "Wrong champion", icon_url: "https://example.test/champions/wrong.webp" },
  },
  items: { DA_SilvermereDawn: { name: "Silvermere Dawn", icon_url: "https://example.test/items/silvermere.webp" } },
  augments: { DA_BonusGifts: { name: "Bonus Gifts", icon_url: "https://example.test/augments/bonus.webp" } },
  traits: { DA_Bodyguard19: { name: "Bodyguard", icon_url: "https://example.test/traits/bodyguard.webp" } },
};

test("Tech Vault rows sort newest first and keep subjectless rows", () => {
  const input = [
    tip({ text: "oldest", date: "2026-12-07T14:13:30Z" }),
    tip({ text: "newest", date: "2026-12-19T16:30:50Z" }),
    tip({ text: "middle", date: "2026-12-10T12:00:00Z" }),
    tip({ text: "no date", date: "not a date" }),
    tip({ category: "Augments", text: "no subject", subject: null, kind: null, date: "2026-12-07T14:13:31Z" }),
  ];
  const rows = techVaultRows(input);
  assert.deepEqual(rows.map(row => row.text), ["newest", "middle", "no subject", "oldest", "no date"]);
  assert.equal(input[0].text, "oldest");
  assert.ok(rows.some(row => row.subject == null && row.kind == null));
});

test("Tech Vault search matches subject name, category, text and trims category filters", () => {
  const rows = techVaultRows([
    tip({ category: "Augments", text: "Take Pilfer with Bonus Gifts for extra loot.", subject: "DA_BonusGifts", kind: "augment", date: "2026-12-07T14:13:30Z" }),
    tip({ category: "Units", text: "Cheaper Levels limits early hero options.", subject: "DA_Janna19", kind: "unit", date: "2026-12-10T12:00:00Z" }),
    tip({ category: "Traits", text: "Second-row tanks keep the trait alive.", subject: "DA_Bodyguard19", kind: "trait", date: "2026-12-07T14:13:31Z" }),
    tip({ category: "Items", text: "Save Reforgers for Smeech.", subject: "DA_SilvermereDawn", kind: "item", date: "2026-12-07T14:13:32Z" }),
    tip({ category: "Augments", text: "Silver-Gold-Prismatic sequence across stages.", subject: null, kind: null, date: "2026-12-07T14:13:33Z" }),
  ]);

  assert.deepEqual(searchTechVault(rows, "pilfer", "All", assets).map(row => row.subject), ["DA_BonusGifts"]);
  assert.deepEqual(searchTechVault(rows, "PILFER", "All", assets).map(row => row.subject), ["DA_BonusGifts"]);
  assert.deepEqual(searchTechVault(rows, "janna", "All", assets).map(row => row.subject), ["DA_Janna19"]);
  assert.deepEqual(searchTechVault(rows, "Bodyguard", "All", assets).map(row => row.subject), ["DA_Bodyguard19"]);
  assert.deepEqual(searchTechVault(rows, "silvermere", "All", assets).map(row => row.subject), ["DA_SilvermereDawn"]);
  assert.deepEqual(searchTechVault(rows, "traits", "All", assets).map(row => row.subject), ["DA_Bodyguard19"]);
  assert.deepEqual(searchTechVault(rows, "sequence", "All", assets).map(row => row.subject), [null]);
  assert.deepEqual(searchTechVault(rows, "", " Augments ").map(row => row.subject), [null, "DA_BonusGifts"]);
  assert.equal(searchTechVault(rows, "", "all").length, rows.length);
  assert.equal(searchTechVault(rows, "pilfer", "Units", assets).length, 0);
  assert.deepEqual(searchTechVault(rows, "pilfer", "All", null).map(row => row.subject), ["DA_BonusGifts"]);
});

test("trait subjects keep kind trait and read the trait catalog", () => {
  const subject = bambooTipSubject(tip({ category: "Traits", subject: "DA_Bodyguard19", kind: "trait" }), assets);
  assert.equal(subject?.kind, "trait");
  assert.equal(subject?.id, "DA_Bodyguard19");
  assert.equal(subject?.name, "Bodyguard");
  assert.equal(subject?.asset?.icon_url, "https://example.test/traits/bodyguard.webp");
  assert.equal(bambooTipSubject(tip({ subject: null, kind: null }), assets), null);
  assert.equal(bambooTipSubject(tip({ subject: null, kind: "item" }), assets), null);
});

test("opening encounter tips match only the host and a trimmed, case-insensitive Encounters category", () => {
  const tips = [
    tip({ category: "Units", text: "Janna unit note.", subject: "DA_Janna19", kind: "unit", date: "2026-12-19T16:30:50Z" }),
    tip({ category: "Encounters", text: "Cheaper Levels note.", subject: "DA_Janna19", kind: null, date: "2026-12-10T00:00:00Z" }),
    tip({ category: "Encounters", text: "Newer item-kind Cheaper Levels note.", subject: "DA_Janna19", kind: "item", date: "2026-12-18T16:30:50Z" }),
    tip({ category: "  encounters  ", text: "Beat Drop note.", subject: "DA_Braum19", kind: null, date: "2026-12-09T00:00:00Z" }),
    tip({ category: "Encounters", text: "Older Cheaper Levels note.", subject: "DA_Janna19", kind: "unit", date: "2026-12-08T00:00:00Z" }),
  ];
  assert.equal(encounterTip(tips, "DA_Janna19")?.text, "Newer item-kind Cheaper Levels note.");
  assert.equal(encounterTip(tips, " DA_Braum19 ")?.text, "Beat Drop note.");
  assert.equal(encounterTip(tips, "DA_Teemo19"), null);
  assert.equal(encounterTip(tips, null), null);
  assert.equal(encounterTip([tip({ category: "Units", subject: "DA_Braum19" })], "DA_Braum19"), null);
});

test("every opening encounter row carries an explicit host key matching its icon", () => {
  const rows = ENCOUNTERS.flatMap(band => band.rows);
  for (const row of rows) {
    assert.ok("host" in row, row.name);
    const fromIcon = row.icon?.split("/").pop()?.replace(/\.webp$/i, "") ?? null;
    assert.equal(row.host, fromIcon, row.name);
  }
  assert.deepEqual(
    [["Cheaper Levels", "DA_Janna19"], ["Item Forge", "DA_Alune19"], ["Reroll Subscription", "DA_Teemo19"], ["Beat Drop", "DA_Braum19"]]
      .map(([name, host]) => [name, rows.find(row => row.name === name)?.host ?? null, host]),
    [["Cheaper Levels", "DA_Janna19", "DA_Janna19"], ["Item Forge", "DA_Alune19", "DA_Alune19"],
      ["Reroll Subscription", "DA_Teemo19", "DA_Teemo19"], ["Beat Drop", "DA_Braum19", "DA_Braum19"]],
  );
});

test("global tool search finds the Tech Vault entry by name and Bamboo alias", () => {
  for (const query of ["tech vault", "Tech Vault", "bamboo tips"]) {
    const hits = searchTools(query).filter(hit => hit.table.id === "tech-vault");
    assert.equal(hits.length, 1, query);
    assert.deepEqual([hits[0].table.title, hits[0].table.tab, hits[0].table.sources], ["Tech Vault", "set19", ["Bamboo"]]);
  }
});

test("unresolved tip subjects use Bamboo's label before the bare id", async () => {
  const { bambooTipSubject } = await import("./bambooModel.ts");
  const tip = { category: "Items", text: "x", subject: "DA_SilvermereDawn", kind: "item", date: "2026-12-07", subject_label: "Silvermere Dawn" };
  assert.equal(bambooTipSubject(tip, { champions: {}, items: {}, augments: {}, traits: {} })?.name, "Silvermere Dawn");
  assert.equal(bambooTipSubject({ ...tip, subject_label: null }, { champions: {}, items: {}, augments: {}, traits: {} })?.name, "SilvermereDawn");
});

test("Tech Vault sections follow tab order, keep every tip and give each subject one stop", () => {
  const sections = techVaultSections(techVaultRows([
    tip({ category: "Gameplay", text: "general", subject: null, kind: null }),
    tip({ category: "Portals", text: "new category", subject: null, kind: null }),
    tip({ category: " units ", text: "newer", date: "2026-12-19T00:00:00Z" }),
    tip({ text: "older" }),
    tip({ category: "Traits", text: "trait", subject: "DA_Bodyguard19", kind: "trait" }),
  ]), assets);
  assert.deepEqual(sections.map(section => section.title), ["Units", "Traits", "Gameplay", "Portals"]);
  assert.deepEqual(sections.map(section => section.tips.length), [2, 1, 1, 1]);
  assert.deepEqual(sections[0].stops.map(stop => [stop.id, stop.label]), [["vault-units-0", "Janna"]]);
  assert.equal(sections[1].stops[0].trait, true);
  assert.deepEqual(sections[2].stops, []);
});
