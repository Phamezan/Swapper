import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { entryIcon, isPrismatic, matchNamed, tftChangeSegments, tftOverview, tftPatchTabs, tftPatchView } from "./tftPatchModel.ts";

const assets = {
  champions: {
    DA_Garen: { name: "Garen", icon_url: "garen.webp" }, DA_Ahri: { name: "Ahri", icon_url: "ahri.webp" },
    DA_Smeech: { name: "Smeech", icon_url: "smeech.webp" },
  },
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
    { title: "Units", paragraphs: [], entries: [
      entry("Garen", "50", "40"), entry("Ahri", "30", "36"), entry("Ahri Foxfire", "30", "36"), entry("Smeech", "10", "10"),
    ] },
    { title: "Augments", paragraphs: [], entries: [entry("Prismatic Tour", "2", "4")] },
    { title: "Items", paragraphs: [], entries: [entry("Sterak's Gage", "400", "350"), entry("Armor", "40", "20")] },
    { title: "Systems", paragraphs: [], entries: [entry("Pings", "1", "1")] },
    { title: "Bugfixes", paragraphs: ["Fixed a ghost arrow."], entries: [] },
  ];
  const overview = tftOverview(sections, assets);
  assert.deepEqual(overview.nerfs.map(row => row.name), ["Garen"]);
  assert.deepEqual(overview.buffs.map(row => row.name), ["Ahri"]);
  assert.equal(overview.adjusted[0].name, "Smeech");
  assert.equal(overview.nerfs[0].cost, 4);
  assert.equal(overview.traits[0].icon, "kda.webp");
  assert.equal(overview.traits[0].kind, "nerf");
  assert.equal(overview.augments[0].prismatic, true);
  assert.equal(overview.items[0].icon, "sterak.webp");
  assert.equal(overview.items[1].icon, null);
  assert.deepEqual(overview.counts, { buff: 2, nerf: 4, adjust: 1 });
  assert.equal(overview.bugFixes, 1);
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

test("19.1 tabs prefer balance steps and fall back to the previous article at launch", () => {
  const { "19.1": notes, "18.7": previous } = JSON.parse(readFileSync(new URL("./patchFixture.json", import.meta.url), "utf8"));
  const versions = article => tftPatchTabs(article).map(tab => tab.version);
  assert.deepEqual(versions(notes), ["19.1C", "19.1B", "19.1"]);
  assert.deepEqual(versions({ ...notes, steps: [] }), ["19.1", "18.7"]);
  assert.deepEqual(versions(previous), ["19.1", "18.7"]);
  assert.equal(tftPatchView(notes).patch, "19.1C");
  assert.equal(tftPatchView({ ...notes, steps: [] }).patch, "19.1");
  assert.equal(tftPatchView(previous).patch, "18.7");
});

test("19.1 overview and counts follow the selected step", () => {
  const { "19.1": notes } = JSON.parse(readFileSync(new URL("./patchFixture.json", import.meta.url), "utf8"));
  const { 19: set19 } = JSON.parse(readFileSync(new URL("./previewPatchAssets.json", import.meta.url), "utf8"));
  const base = tftOverview(tftPatchView(notes, "19.1").sections, set19);
  assert.equal(base.buffs.length + base.nerfs.length + base.adjusted.length, 0);
  assert.ok(base.items.some(row => row.name === "Bloodthirster"));
  assert.ok(base.augments.some(row => row.name === "Bonus Gifts"));
  assert.equal(base.bugFixes, 67);
  assert.deepEqual(base.counts, { buff: 7, nerf: 4, adjust: 30 });
  const b = tftOverview(tftPatchView(notes, "19.1B").sections, set19);
  const units = [...b.buffs, ...b.nerfs, ...b.adjusted];
  assert.equal(units.filter(row => row.name === "Yone").length, 1);
  assert.equal(units.filter(row => row.name === "Sona").length, 1);
  assert.equal(units.length, 5);
  assert.match(b.traits[0].icon, /DA_Collab19/);
  assert.equal(b.bugFixes, 19);
  assert.deepEqual(b.counts, { buff: 2, nerf: 2, adjust: 2 });
  const current = tftPatchView(notes);
  const latest = tftOverview(current.sections, set19);
  assert.equal(latest.buffs.length + latest.nerfs.length + latest.adjusted.length, 14);
  assert.deepEqual(latest.items.map(row => row.name), ["The Collector", "Prodigy Emblem"]);
  assert.deepEqual(latest.augments.map(row => row.name), ["Lifeguard on Duty", "Heartsteel Prismatic Tour"]);
  assert.deepEqual(latest.items.map(row => row.kind), ["nerf", "nerf"]);
  assert.deepEqual(latest.augments.map(row => row.kind), ["nerf", "buff"]);
  assert.ok(latest.buffs.some(row => row.name === "Kai'Sa"));
  assert.ok(latest.nerfs.some(row => row.name === "Twisted Fate"));
  assert.ok(latest.adjusted.some(row => row.name === "Lee Sin"));
  assert.equal(latest.bugFixes, 10);
  assert.deepEqual(latest.counts, { buff: 11, nerf: 9, adjust: 2 });
  assert.deepEqual(tftOverview(current.sections, null).counts, latest.counts);
  const prodigy = current.sections.find(section => section.title === "Items").entries.find(row => row.name === "Prodigy Emblem");
  assert.deepEqual(tftChangeSegments(prodigy.groups[0].lines[0], null), [{ text: "15", tone: "nerf" }]);
});
