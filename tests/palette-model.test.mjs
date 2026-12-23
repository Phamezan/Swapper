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
