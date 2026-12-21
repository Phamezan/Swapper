import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { classifyTftChange, entryIcon, isPrismatic, labelStats, matchNamed, splitUnit, rewardParts, tftChangeSegments, tftOverview, tftPatchTabs, tftPatchView, tftRail, unitOrder, cardWidth, fitLines } from "./tftPatchModel.ts";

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
  assert.deepEqual(entryIcon("Units", entry("Garen", "1", "2", { cost: 1 }), assets), { url: "garen.webp", cost: 4, id: "DA_Garen" });
  assert.equal(entryIcon("Units", entry("Smeech", "2", "1", { cost: 3 }), assets).cost, 3);
  assert.equal(isPrismatic(entry("Prismatic Tour", "1", "2")), true);
  assert.equal(isPrismatic(entry("Hold the Line", "1", "2")), false);
});

const cases = [
  ["Gold", "22", "24", "buff"],
  ["Proc chance", "25%", "35%", "buff"],
  ["All stats", "25", "30", "buff"],
  ["Health per emblem", "30", "18", "nerf"],
  ["Drop chance", "40%", "45%", "buff"],
  ["Max stack true damage", "12%", "10%", "nerf"],
  ["Number of Decibels", "10/15/18", "10/16/18", "buff"],
  ["4-Piece Enhanced Bonuses", "65%", "50%", "nerf"],
  ["Synthwave Shield Amount", "50% of shielding/healing", "40%", "nerf"],
  ["In-Ability Durability", "25%", "30%", "buff"],
  ["AD/AP", "1.5/2.5/4", "1/2/3.5", "nerf"],
  ["Resists", "1.5/2/3.5", "1.5/2/", "nerf"],
  ["Mana cost", "80", "70", "buff"],
  ["Damage taken", "20%", "25%", "nerf"],
  ["Damage", "4/5/6", "5/4/6", "adjust"],
];
for (const [label, before, after, verdict] of cases) {
  test(`${label} ${before} → ${after} is ${verdict}`, () => {
    const change = entry("Entity", before, after);
    change.groups[0].lines[0].label = label;
    assert.equal(classifyTftChange(change), verdict);
  });
}

test("entity verdicts include every line and respect Riot's explicit label", () => {
  const mixed = entry("Entity", "10", "20");
  mixed.groups.push({ title: "Double Up", lines: [{ label: "Damage", before: "20", after: "10", text: null }] });
  assert.equal(classifyTftChange(mixed), "adjust");
  assert.equal(classifyTftChange({ ...mixed, verdict: "nerf" }), "nerf");
  const prose = { label: null, before: null, after: null, text: "Grants another item after a delay." };
  mixed.groups = [{ title: null, lines: [mixed.groups[0].lines[0], prose] }];
  assert.equal(classifyTftChange(mixed), "adjust");
  mixed.groups[0].lines = [prose];
  assert.equal(classifyTftChange(mixed), "adjust");
});

test("reward text keeps its original wording and gets the matching icons", () => {
  const line = "2x 5 cost, 2g → 3x 5 cost, 20g, Lucky Item Chest";
  const parts = rewardParts(line);
  assert.equal(parts.map(part => part.text).join(""), line);
  assert.deepEqual(parts.filter(part => part.icon).map(part => part.cost ?? part.icon.split("/").at(-1)),
    [5, "DA_GoldCoin.png", 5, "DA_GoldCoin.png", "DA_LuckyItemChest.webp"]);
  const variety = "8 gold, remover, 4 components → Radiant TG, champion duplicator, 30g, remover, unknown reward";
  assert.deepEqual(rewardParts(variety).filter(part => part.icon).map(part => part.icon.split("/").at(-1)),
    ["DA_GoldCoin.png", "DA_Consumable_ItemRemover.webp", "DA_RandomComponent.png", "DA_ThiefsGlovesRadiant.webp",
      "DA_Consumable_ChampionDuplicator.webp", "DA_GoldCoin.png", "DA_Consumable_ItemRemover.webp"]);
  assert.equal(rewardParts(variety).at(-1).text, ", unknown reward");
  assert.deepEqual(rewardParts("a Tiny Champion Duplicator, 2 Lesser Champion Duplicators").filter(part => part.icon)
    .map(part => [part.text, part.icon.split("/").at(-1)]),
    [["Tiny Champion Duplicator", "t_consumable_tinychampionduplicator.png"],
      ["Lesser Champion Duplicators", "DA_Consumable_LesserChampionDuplicator.webp"]]);
});

test("entity descriptions use the matched catalog row and champion ability", () => {
  const catalog = {
    ...assets,
    champion_cards: { DA_Garen: { ability: 'Deal <stat type="ad">20</stat> damage.' } },
    items: { DA_Sterak: { ...assets.items.DA_Sterak, description: "Gain a shield." } },
  };
  assert.equal(entryIcon("Units", { name: "Garen" }, catalog).description, "Deal 20 damage.");
  assert.equal(entryIcon("Items", { name: "Sterak’s Gage" }, catalog).description, "Gain a shield.");
  assert.equal(entryIcon("Traits", { name: "K/DA" }, catalog).description, undefined);
  const result = tftOverview([{ title: "Units", entries: [entry("Garen", "10", "20")], paragraphs: [] }], catalog);
  assert.equal(result.buffs[0].description, "Deal 20 damage.");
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
  assert.deepEqual(base.counts, { buff: 7, nerf: 3, adjust: 32 });
  const b = tftOverview(tftPatchView(notes, "19.1B").sections, set19);
  const units = [...b.buffs, ...b.nerfs, ...b.adjusted];
  assert.equal(units.filter(row => row.name === "Yone").length, 1);
  assert.equal(units.filter(row => row.name === "Sona").length, 1);
  assert.equal(units.length, 5);
  assert.match(b.traits[0].icon, /DA_Collab19/);
  assert.equal(b.bugFixes, 19);
  assert.deepEqual(b.counts, { buff: 2, nerf: 3, adjust: 1 });
  const current = tftPatchView(notes);
  const latest = tftOverview(current.sections, set19);
  assert.equal(latest.buffs.length + latest.nerfs.length + latest.adjusted.length, 14);
  assert.deepEqual(latest.items.map(row => row.name), ["The Collector", "Prodigy Emblem"]);
  assert.deepEqual(latest.augments.map(row => row.name), ["Lifeguard on Duty", "Heartsteel Prismatic Tour"]);
  assert.deepEqual(latest.items.map(row => row.kind), ["nerf", "nerf"]);
  assert.deepEqual(latest.augments.map(row => row.kind), ["nerf", "adjust"]);
  assert.ok(latest.buffs.some(row => row.name === "Kai'Sa"));
  assert.ok(latest.adjusted.some(row => row.name === "Twisted Fate"));
  assert.ok(latest.adjusted.some(row => row.name === "Lee Sin"));
  assert.equal(latest.bugFixes, 10);
  assert.deepEqual(latest.counts, { buff: 10, nerf: 8, adjust: 4 });
  assert.ok(["Illaoi", "Aphelios"].every(name => latest.buffs.some(row => row.name === name)));
  assert.deepEqual(tftOverview(current.sections, null).counts, latest.counts);
  const prodigy = current.sections.find(section => section.title === "Items").entries.find(row => row.name === "Prodigy Emblem");
  assert.deepEqual(tftChangeSegments(prodigy.groups[0].lines[0]), [{ text: "15", tone: "nerf" }]);
});

test("rail nests units by cost and other entries under their section, in page order", () => {
  const entry = (name, extra = {}) => ({ name, context: null, groups: [], notes: [], ...extra });
  const rail = tftRail([
    { title: "Units", paragraphs: [], entries: [entry("Zed", { cost: 3 }), entry("Ahri", { cost: 1 }), entry("Lux", { cost: 3 }), entry("2-COST UNITS", { editorial: true })] },
    { title: "Systems", paragraphs: [], entries: [entry("Carousel", { editorial: true })] },
    { title: "Bugfixes", paragraphs: ["x"], entries: [] },
  ], null);
  assert.deepEqual(rail.map(section => [section.label, section.children.map(child => [child.label, child.id])]), [
    ["Units", [["1-cost", "pn-units-1"], ["3-cost", "pn-units-0"]]],
    ["Systems", [["Carousel", "pn-systems-0"]]],
    ["Bug fixes", []],
  ]);
});

for (const [label, before, after, verdict] of [
  ["Casts Required to Proc Disco", "6", "5", "buff"],
  ["Attacks needed to cast", "4", "5", "nerf"],
  ["Fame Needed", "185", "175", "buff"],
  ["Physical Damage Required", "175,000", "125,000", "buff"],
  ["Gold Required for Cashout", "25", "20", "buff"],
  ["Penalty on Loss", "20%", "10%", "buff"],
  ["Minimum HP to see the Augment", "50", "40", "buff"],
  // Starting mana / total mana: more to start with and less to fill are both buffs.
  ["Mana", "40/180", "50/180", "buff"],
  ["Base mana", "30/70", "30/65", "buff"],
  ["Mana", "0/60", "0/70", "nerf"],
  ["Mana", "50/100", "40/90", "adjust"],
  ["Total Mana", "220", "240", "nerf"],
  ["Starting Mana", "20", "30", "buff"],
  ["Mana Regen", "5", "6", "buff"],
]) {
  test(`${label} ${before} → ${after} is ${verdict}`, () => {
    const change = entry("Entity", before, after);
    change.groups[0].lines[0].label = label;
    assert.equal(classifyTftChange(change), verdict);
  });
}

test("named stats and AD/AP units become icons", () => {
  assert.deepEqual(labelStats("Resists"), { text: "Resists", stats: ["ar", "mr"] });
  assert.deepEqual(labelStats("Healing Ratio (AP)"), { text: "Healing Ratio", stats: ["ap"] });
  assert.deepEqual(labelStats("AD/AP"), { text: "AD/AP", stats: ["ad", "ap"] });
  assert.deepEqual(labelStats("Heartsteel Bias Armor Penetration"), { text: "Heartsteel Bias Armor Penetration", stats: [] });
  assert.deepEqual(splitUnit("200/300 AD"), { value: "200/300", stats: ["ad"] });
  assert.deepEqual(splitUnit("305/375/575/775 AP"), { value: "305/375/575/775", stats: ["ap"] });
  assert.deepEqual(splitUnit("50% of shielding/healing"), { value: "50% of shielding/healing", stats: [] });
});

test("a Requirement heading makes a lower value a buff", () => {
  const entry = title => ({ name: "Quest", context: null, notes: [], groups: [{ title, lines: [{ label: "Damage Mitigated", before: "300,000", after: "185,000", text: null }] }] });
  assert.equal(classifyTftChange(entry("Double Up Requirements")), "buff");
  assert.equal(classifyTftChange(entry("Double Up")), "nerf");
  assert.equal(tftChangeSegments(entry(null).groups[0].lines[0], "Double Up Requirements")[0].tone, "buff");
});

test("units group by cost tier, each tier's note ahead of its cards", () => {
  const unit = (name, cost) => ({ name, cost, context: null, notes: [], groups: [{ title: null, lines: [] }] });
  const note = (name, cost) => ({ name, cost, context: null, notes: [], groups: [], editorial: true });
  const order = unitOrder([unit("Five", 5), note("5-COST + UNITS"), unit("Two", 2), note("Set Mechanic"), note("2-cost units", 2), unit("Seven", 7)], null);
  assert.deepEqual(order.map(row => [row.index, row.tier]), [[3, 0], [4, 2], [2, 2], [1, 5], [0, 5], [5, 5]]);
});

test("a card asks for more width with longer values or more rows", () => {
  const entry = (...lines) => ({ name: "Unit", context: null, notes: [], groups: [{ title: null, lines }] });
  const line = (before, after) => ({ label: "Damage", before, after, text: null });
  const short = cardWidth(entry(line("60%", "45%")), true);
  const long = cardWidth(entry(line("180/270/450/800 AD", "195/290/475/825 AD")), true);
  const rows = cardWidth(entry(...Array(4).fill(line("180/270/450/800 AD", "195/290/475/825 AD"))), true);
  assert.ok(short < long && long < rows);
  assert.equal(cardWidth(entry(...Array(9).fill(line("1", "2"))), false), 2000);
});

test("cards break into even lines that fill the width", () => {
  assert.deepEqual(fitLines([300, 300, 250, 250], 896, 12), [442, 442, 442, 442]);
  assert.deepEqual(fitLines([2000, 250], 896, 12), [896, 896]);
  assert.deepEqual(fitLines([250, 250, 250], 896, 12), [290, 290, 290]);
});
