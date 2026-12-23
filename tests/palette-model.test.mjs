import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const transpile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
// Pure model only: transpile it and its two data modules so the parser runs without the app shell.
// Model imports only data modules; toolsData pulls in image URLs (import.meta), so it is stubbed
// with just the shapes the parser reads. augmentOdds stays real: its path maths is the point.
const toolsData = {
  RECIPE_COMPONENTS: ["Sword", "Bow", "Rod", "Tear", "Vest", "Cloak", "Belt", "Gloves"].map(name => ({ name, icon: "" })),
  RECIPE_GRID: Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, c) => ({
    name: r === 1 && c === 4 || r === 4 && c === 1 ? "Titan's Resolve" : `Item ${r}-${c}`, icon: "",
  }))),
  SHOP_LEVELS: Array.from({ length: 11 }, (_, i) => ({ level: i + 1, odds: [], xp: null })),
  POOL_ROWS: [1, 2, 3, 4, 5, 7].map(cost => ({ cost, copies: 1, units: 1, unlocks: 0, pool: 1, max: 1 })),
  TOOL_TABLES: [
    { id: "expedition", tab: "augments", title: "Expedition", blurb: "" },
    { id: "magic-roll", tab: "augments", title: "Magic Roll", blurb: "" },
    { id: "orbs", tab: "loot", title: "Loot orb contents", blurb: "" },
  ],
};
const cache = new Map();
const compile = fileUrl => {
  if (cache.has(fileUrl)) return cache.get(fileUrl);
  const exports = {};
  cache.set(fileUrl, exports);
  new Function("require", "exports", transpile(fileUrl))(resolveFrom(fileUrl), exports);
  return exports;
};
const resolveFrom = fileUrl => name => {
  if (name.endsWith(".png") || name.endsWith(".webp")) return {};
  if (name.endsWith("tft/toolsData")) return toolsData;
  if (name.startsWith(".")) {
    const target = new URL(name, fileUrl);
    return compile(target.pathname.endsWith(".ts") ? target : new URL(`${name}.ts`, fileUrl));
  }
  return require(name);
};
const model = compile(new URL("../src/full-app/palette/model.ts", import.meta.url));
const results = compile(new URL("../src/full-app/palette/results.ts", import.meta.url));

test("augment odds accept only real paths and refuse impossible ones", () => {
  assert.deepEqual(model.feedTool("augment-odds", [], "s").args, ["Silver"]);
  assert.deepEqual(model.feedTool("augment-odds", ["Silver"], "g").args, ["Silver", "Gold"]);
  const done = model.feedTool("augment-odds", ["Silver", "Gold"], "p");
  assert.deepEqual(done.args, ["Silver", "Gold", "Prismatic"]);
  assert.equal(done.error, "", "silver then gold can be followed by prismatic");
  // Silver then Prismatic never reaches Silver at 4-2.
  const bad = model.feedTool("augment-odds", ["Silver", "Prismatic"], "s");
  assert.deepEqual(bad.args, ["Silver", "Prismatic"], "an impossible tier is refused, the picked path stays");
  assert.match(bad.error, /never followed by Silver/);
  assert.equal(model.feedTool("augment-odds", [], "q").error, "Only s, g or p");
});

test("tier choices narrow to the odds the next roll can show", () => {
  assert.deepEqual(model.tierChoices([]).sort(), ["Gold", "Prismatic", "Silver"]);
  // After Silver then Gold, only Gold or Prismatic can come third.
  assert.deepEqual(model.tierChoices(["Silver", "Gold"]).sort(), ["Gold", "Prismatic"]);
});

test("shop odds read a cost then a level, or just a level", () => {
  assert.deepEqual(model.feedTool("shop", [], "4 ").args, [4]);
  const two = model.feedTool("shop", [4], "8");
  assert.deepEqual(model.toolValues("shop", two.args, two.draft), [4, 8]);
  assert.deepEqual(model.toolValues("shop", [], "8"), [8], "one number is a level");
  assert.equal(model.feedTool("shop", [], "x").error, "A level (1 to 11), or a cost then a level: 4 8");
});

test("xp takes a from and a to level, and hides the hint when complete", () => {
  const fed = model.feedTool("xp", [5], "8");
  assert.deepEqual(fed.args, [5]);
  assert.equal(fed.draft, "8");
  assert.deepEqual(model.toolValues("xp", fed.args, fed.draft), [5, 8]);
  assert.equal(model.toolComplete("xp", [10], ""), true, "level 10 is the top: one value is complete");
  assert.equal(model.toolComplete("xp", [5], ""), false);
});

test("recipes read two component codes", () => {
  const first = model.feedTool("recipes", [], "bo ");
  assert.deepEqual(first.args, [model.COMPONENT_CODES.indexOf("bo")], "bo names Bow");
  const second = model.feedTool("recipes", [1], "v");
  assert.deepEqual(model.toolValues("recipes", second.args, second.draft), [1, 4], "v names Vest");
  assert.equal(model.feedTool("recipes", [], "zz").error.startsWith("Components:"), true);
});

test("nonsense is refused, never accepted as a value", () => {
  for (const id of ["shop", "xp", "pool", "player-damage"]) {
    const fed = model.feedTool(id, [], "dragon");
    assert.equal(fed.args.length, 0, `${id} keeps no value from nonsense`);
    assert.notEqual(fed.error, "", `${id} says why`);
  }
});

test("backspace drops the last value, then the tool", () => {
  assert.deepEqual(model.stepBack([4, 8]), [4]);
  assert.deepEqual(model.stepBack([4]), []);
});

test("a tool name plus values commits to that tool", () => {
  const names = model.TFT_TOOLS.flatMap(tool => tool.names);
  assert.deepEqual(model.toolFromTyping("tft", "shop 4 8", names), { id: "shop", rest: "4 8" });
  assert.deepEqual(model.toolFromTyping("tft", "recipes bo v", names), { id: "recipes", rest: "bo v" });
  assert.equal(model.toolFromTyping("tft", "shop odds", names), null, "a name still being spelled stays a search");
  assert.equal(model.toolFromTyping("league", "shop 4 8", names), null, "League has no TFT tools");
});

test("overview groups show the game's own doors and hide the other game", () => {
  const tft = model.overviewGroups("tft", ["TFT Dashboard", "TFT Comps", "Settings", "Accounts"]);
  assert.deepEqual(tft.map(group => group.title), ["Use here", "Go to", "Augments and loot", "Set 19"]);
  assert.deepEqual(tft[0].entries.map(entry => entry.name), ["Augment tier odds", "Shop odds", "XP to level", "Champion pool", "Player damage", "Item recipes"]);
  const goTo = tft[1].entries.map(entry => entry.name);
  assert.ok(goTo.includes("Dashboard") && goTo.includes("Settings"), "visible TFT pages and the app pages");
  assert.ok(!goTo.includes("Matchups"), "no League page leaks into TFT");
  const league = model.overviewGroups("league", ["Dashboard", "Tier list & Builds", "Settings", "Accounts"]);
  assert.deepEqual(league.map(group => group.title), ["Champions", "Your game", "App"]);
  assert.deepEqual(league[0].entries.map(entry => entry.name), ["Tier list & Builds"]);
  assert.ok(!league.flatMap(group => group.entries).some(entry => entry.name === "Shop odds"), "no TFT tool leaks into League");
});

test("a hidden page stays hidden in the overview", () => {
  const league = model.overviewGroups("league", ["Dashboard", "Settings", "Accounts"]);
  const names = league.flatMap(group => group.entries).map(entry => entry.name);
  assert.ok(!names.includes("Champion select"), "draft is hidden when the app hides it");
  assert.ok(!names.includes("Custom mods"), "mods is hidden when the app hides it");
});

test("arrows reach every column, every row and the footer", () => {
  const sizes = [6, 5, 7, 6];
  const cells = model.overviewCells(sizes, 3);
  assert.equal(cells.length, 6 + 5 + 7 + 6 + 3);
  const footerStart = 24;
  // Walk down the first column to its last row.
  let active = 0;
  for (let i = 0; i < 5; i += 1) active = model.moveActive(cells, active, "ArrowDown");
  assert.deepEqual(cells[active], { col: 0, row: 5 });
  // Right moves into the next column.
  active = model.moveActive(cells, active, "ArrowRight");
  assert.equal(cells[active].col, 1, "right goes to the next column");
  // Down at the bottom reaches the footer (below the last row in that column).
  const bottom = cells.findIndex(cell => cell.col === 0 && cell.row === 5);
  const toFooter = model.moveActive(cells, bottom, "ArrowDown");
  assert.ok(toFooter >= footerStart, "down from the last row reaches the footer");
  // Left from the footer walks the footer, not the columns above.
  const second = model.moveActive(cells, footerStart + 2, "ArrowLeft");
  assert.ok(second >= footerStart, "left in the footer stays in the footer");
});

test("stepRow wraps the search list", () => {
  assert.equal(model.stepRow(0, 3, 1), 1);
  assert.equal(model.stepRow(2, 3, 1), 0, "down past the last wraps to the first");
  assert.equal(model.stepRow(0, 3, -1), 2, "up past the first wraps to the last");
  assert.equal(model.stepRow(0, 0, 1), 0, "an empty list stays at zero");
});

test("oddsAfter returns opening chances before any pick so 2-1 shows was 26%", () => {
  const opening = model.oddsAfter([]);
  assert.equal(opening.Silver, 26);
  assert.equal(opening.Gold, 65);
  assert.equal(opening.Prismatic, 9);
});

test("arrow down from the last row of the 4th column reaches the nearest footer item", () => {
  const sizes = [6, 7, 7, 6];
  const cells = model.overviewCells(sizes, 3);
  const lastCol4 = cells.findIndex(cell => cell.col === 3 && cell.row === 5);
  const next = model.moveActive(cells, lastCol4, "ArrowDown");
  assert.ok(next >= 26, "reaches the footer row");
  assert.equal(cells[next].col, 2, "lands on the nearest footer cell (Refresh stats)");
});

test("pieceLabel gives readable names for tool pieces", () => {
  assert.equal(model.pieceLabel("recipes", 1, 0, [1, 4]), "Bow");
  assert.equal(model.pieceLabel("shop", 4, 0, [4, 8]), "4-cost");
  assert.equal(model.pieceLabel("shop", 8, 1, [4, 8]), "level 8");
  assert.equal(model.pieceLabel("shop", 8, 0, [8]), "level 8");
  assert.equal(model.pieceLabel("xp", 5, 0, [5, 8]), "level 5");
  assert.equal(model.pieceLabel("pool", 4, 0, [4]), "4-cost");
  assert.equal(model.pieceLabel("player-damage", 4, 0, [4, 3]), "stage 4");
  assert.equal(model.pieceLabel("player-damage", 3, 1, [4, 3]), "3 units");
  assert.equal(model.pieceLabel("augment-odds", "Silver", 0, ["Silver"]), "Silver");
});

const tftAssets = {
  set: 19,
  champions: { DA_Jax19: { name: "Jax", icon_url: "https://assets.tftacademy.com/champions/champion_icons/DA_Jax19.webp" } },
  items: {},
  traits: { DA_Bodyguard19: { name: "Bodyguard", icon_url: null } },
  augments: {},
  champion_costs: { DA_Jax19: 2 },
  champion_traits: { DA_Jax19: { DA_Bodyguard19: 1 } },
  trait_breakpoints: {},
  trait_colors: {},
  item_traits: {},
};
const leagueChampions = [{ id: 103, name: "Ahri" }, { id: 238, name: "Zed" }];

test("4 cost alone opens shop at level 8", () => {
  const hits = results.resolve({
    game: "tft", text: "4 cost", pages: ["TFT Tools"], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
  });
  assert.equal(hits[0].kind, "run");
  assert.equal(hits[0].tool, "shop");
  assert.deepEqual(hits[0].values, [4, 8]);
  assert.equal(hits[0].name, "4-cost at level 8");
});

test("champion variant queries and two component words match and rank first", () => {
  for (const variant of ["3 star", "2 star", "with 3 items"]) {
    const hits = results.resolve({
      game: "tft", text: `jax ${variant}`, pages: [], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
    });
    assert.equal(hits[0].kind, "ask", `jax ${variant} first row`);
    assert.equal(hits[0].variant, variant);
    assert.equal(hits[0].name, `Jax ${variant}`);
  }
  const plain = results.resolve({
    game: "tft", text: "jax", pages: [], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
  });
  assert.equal(plain[0].kind, "unit");
  assert.equal(plain[0].sub, "Bodyguard");
  assert.equal(plain[0].cost, 2);
  assert.equal(plain[0].iconUrl, tftAssets.champions.DA_Jax19.icon_url);
  for (const query of ["bow vest", "bo v"]) {
    const hits = results.resolve({
      game: "tft", text: query, pages: [], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
    });
    assert.equal(hits[0].kind, "run", query);
    assert.equal(hits[0].tool, "recipes", query);
    assert.deepEqual(hits[0].values, [1, 4], query);
    assert.equal(hits[0].name, "Titan's Resolve", query);
  }
});

test("every tryRows example resolves to a real result in both games", () => {
  for (const game of ["tft", "league"]) {
    const pages = game === "tft" ? ["TFT Dashboard", "TFT Tools"] : ["Dashboard"];
    for (const row of results.tryRows(game)) {
      const hits = results.resolve({
        game, text: row.words.join(" "), pages, assets: tftAssets, champions: leagueChampions, players: [], launchLabel: "Restart client",
      });
      assert.ok(hits.length > 0, `${game} example "${row.words.join(" ")}" should return results`);
      assert.notEqual(hits[0].kind, "try");
    }
  }
});

test("Palette passes toolValues to PaletteTool and toolsRoute notifies open pages", () => {
  const paletteSrc = readFileSync(new URL("../src/full-app/palette/Palette.tsx", import.meta.url), "utf8");
  assert.match(paletteSrc, /const currentValues = tool \? toolValues\(tool, args, query\) : \[\];/);
  assert.match(paletteSrc, /<PaletteTool tool=\{tool as ToolId\} args=\{currentValues\}/);
  const routeSrc = readFileSync(new URL("../src/full-app/toolsRoute.ts", import.meta.url), "utf8");
  assert.match(routeSrc, /else pendingQuestion = addUnit\(base, unitId\);/);
  assert.doesNotMatch(routeSrc, /requireThreeItems\(addUnit/);
  assert.match(routeSrc, /export const subscribeToolsTable/);
  assert.match(routeSrc, /export const subscribeExplorer/);
});
