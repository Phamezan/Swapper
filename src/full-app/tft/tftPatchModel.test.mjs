import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { entryIcon, isPrismatic, matchNamed, tftCounts, tftOverview } from "./tftPatchModel.ts";

const assets = {
  champions: { DA_Garen: { name: "Garen", icon_url: "garen.webp" }, DA_Ahri: { name: "Ahri", icon_url: "ahri.webp" } },
  traits: { DA_KDA: { name: "K/DA", icon_url: "kda.webp" } },
  items: { DA_Sterak: { name: "Sterak's Gage", icon_url: "sterak.webp" } },
  augments: { DA_Tour: { name: "Prismatic Tour", icon_url: "tour.webp" } },
  champion_costs: { DA_Garen: 4, DA_Ahri: 2 },
};

const entry = (name, before, after, extra = {}) => ({
  name, context: null, notes: [],
  groups: [{ title: null, lines: [{ label: "Damage", before, after, text: null }] }],
  ...extra,
});

test("catalog names match apostrophes, slashes, and a leading word", () => {
  assert.equal(matchNamed("K/DA", assets.traits).id, "DA_KDA");
  assert.equal(matchNamed("Sterak's Gage", assets.items).asset.icon_url, "sterak.webp");
  assert.equal(matchNamed("Ahri Foxfire Damage", assets.champions).id, "DA_Ahri");
  assert.equal(matchNamed("Nobody", assets.champions), null);
});

test("unit cost prefers the catalog and prismatic follows the name", () => {
  assert.deepEqual(entryIcon("Units", entry("Garen", "1", "2", { cost: 1 }), assets), { url: "garen.webp", cost: 4 });
  assert.equal(entryIcon("Units", entry("Smeech", "2", "1", { cost: 3 }), assets).cost, 3);
  assert.equal(isPrismatic(entry("Prismatic Tour", "1", "2")), true);
  assert.equal(isPrismatic(entry("Hold the Line", "1", "2")), false);
});

test("overview groups units by verdict and keeps the other buckets", () => {
  const sections = [
    { title: "Traits", paragraphs: [], entries: [entry("K/DA", "10", "8")] },
    { title: "Units", paragraphs: [], entries: [entry("Garen", "50", "40"), entry("Ahri", "30", "36"), entry("Smeech", "10", "10")] },
    { title: "Augments", paragraphs: [], entries: [entry("Prismatic Tour", "2", "4")] },
    { title: "Items", paragraphs: [], entries: [entry("Sterak's Gage", "400", "350")] },
    { title: "Systems", paragraphs: [], entries: [entry("Pings", "1", "1")] },
    { title: "Bugfixes", paragraphs: ["Fixed a ghost arrow."], entries: [] },
  ];
  const overview = tftOverview(sections, assets);
  assert.deepEqual(overview.nerfs.map(row => row.name), ["Garen"]);
  assert.deepEqual(overview.buffs.map(row => row.name), ["Ahri"]);
  assert.equal(overview.adjusted[0].name, "Smeech");
  assert.equal(overview.nerfs[0].cost, 4);
  assert.equal(overview.traits[0].icon, "kda.webp");
  assert.equal(overview.augments[0].prismatic, true);
  assert.equal(overview.items[0].icon, "sterak.webp");
  assert.deepEqual(overview.systems.map(row => row.name), ["Systems", "Bug fixes"]);
  assert.deepEqual(tftCounts(sections), { buffs: 1, nerfs: 1, adjusts: 1 });
});

test("every unit and trait listed in the saved Riot 19.1 HTML has catalog art", () => {
  const html = readFileSync(new URL("../../../tests/fixtures/tft-patch-19-1.html", import.meta.url), "utf8");
  const { 19: set19 } = JSON.parse(readFileSync(new URL("./previewPatchAssets.json", import.meta.url), "utf8"));
  let count = 0;
  for (const [, heading, body] of html.matchAll(/<h2>(.*?)<\/h2>([\s\S]*?)(?=<h2>|$)/g)) {
    const section = heading.includes("TRAITS") ? "Traits" : "Units";
    const entries = heading.includes("BALANCE")
      ? [...body.matchAll(/<li>([^:<]+):/g)]
      : [...body.matchAll(/<li>([^<]+)<ul>/g)];
    for (const [, text] of entries) {
      const name = text.replaceAll("&nbsp;", " ").trim();
      const icon = entryIcon(section, entry(name, "", ""), set19);
      assert.match(icon.url ?? "", /^https:\/\/assets\.tftacademy\.com\//, name);
      count++;
    }
  }
  assert.equal(count, 26);
  assert.match(entryIcon("Units", entry("Akali (True Damage)", "", ""), set19).url, /DA_Akali_TrueDamage19/);
  assert.match(entryIcon("Units", entry("Sona KDA", "", ""), set19).url, /DA_Sona19/);
  assert.match(entryIcon("Augments", entry("Prismatic Tour", "", ""), set19).url, /PrismaticTour/);
});
