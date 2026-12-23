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
  MAX_SURVIVORS: 10,
  XP_BUY_GOLD: 4,
  XP_BUY_AMOUNT: 4,
  RECIPE_COMPONENTS: ["Sword", "Bow", "Rod", "Tear", "Vest", "Cloak", "Belt", "Gloves"].map(name => ({ name, icon: "" })),
  RECIPE_GRID: Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, c) => ({
    name: r === 1 && c === 4 || r === 4 && c === 1 ? "Titan's Resolve" : `Item ${r}-${c}`, icon: "",
  }))),
  SHOP_LEVELS: Array.from({ length: 11 }, (_, i) => ({ level: i + 1, odds: [], xp: null })),
  POOL_ROWS: [1, 2, 3, 4, 5, 7].map(cost => ({ cost, copies: 1, units: 1, unlocks: 0, pool: 1, max: 1 })),
  TOOL_TABLES: [
    { id: "augment-odds", tab: "augments", title: "Augment tier odds", blurb: "" },
    { id: "augment-list", tab: "augments", title: "Augment tier list", blurb: "" },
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
  if (name.endsWith("runes/types")) return {
    fmtAgo(updatedAt) {
      if (!updatedAt) return "unknown";
      const seconds = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
      if (seconds < 60) return "just now";
      if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
      if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
      return `${Math.floor(seconds / 86_400)}d ago`;
    },
  };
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
  assert.deepEqual(league.map(group => group.title), ["Use here", "Champions", "Your game", "App"]);
  assert.deepEqual(league[0].entries.map(entry => entry.name), ["Matchup", "Build", "Cooldowns"]);
  assert.deepEqual(league[1].entries.map(entry => entry.name), ["Tier list & Builds"]);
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

test("Palette passes toolValues to PaletteTool and keeps explorer history and visibility shared", () => {
  const paletteSrc = readFileSync(new URL("../src/full-app/palette/Palette.tsx", import.meta.url), "utf8");
  assert.match(paletteSrc, /toolValues\(tool, args, query, props\.champions\)/);
  assert.match(paletteSrc, /<PaletteTool tool=\{tool\} args=\{currentValues\} invalid=\{invalid \|\| undefined\}/);
  const routeSrc = readFileSync(new URL("../src/full-app/toolsRoute.ts", import.meta.url), "utf8");
  assert.match(routeSrc, /return addUnit\(base, unitId\);/);
  assert.doesNotMatch(routeSrc, /requireThreeItems\(addUnit/);
  assert.doesNotMatch(routeSrc, /pendingTable|pendingQuestion/, "no module-level mutable routing state");
  const explorerSrc = readFileSync(new URL("../src/full-app/tft/TftExplorer.tsx", import.meta.url), "utf8");
  const requestEffect = explorerSrc.slice(explorerSrc.indexOf("appliedRequest.current === request.id"), explorerSrc.indexOf("onConsumeRequest?.(request.id);"));
  assert.doesNotMatch(requestEffect, /history: \[\]/, "palette request keeps Undo history");
  assert.match(requestEffect, /change\(next, \{ kind: "unit", id: request\.unitId \}, null\)/);
  const mainSrc = readFileSync(new URL("../src/full-app/main.tsx", import.meta.url), "utf8");
  assert.equal((mainSrc.match(/isPageVisible\(item, visibility\)/g) ?? []).length, 2, "sidebar and palette share isPageVisible");
  const toolsSrc = readFileSync(new URL("../src/full-app/palette/tools.tsx", import.meta.url), "utf8");
  assert.match(toolsSrc, /XP_BUY_GOLD/);
  assert.match(readFileSync(new URL("../src/full-app/tft/PlayerDamage.tsx", import.meta.url), "utf8"), /MAX_SURVIVORS/);
  assert.doesNotMatch(toolsSrc, /cp-rec-head" aria-hidden/);
});

test("editRaw keeps typed spaces and case through a tidied field", () => {
  assert.equal(model.editRaw("Build Star ", "Star", "StarP"), "Build Star P");
  assert.equal(model.editRaw("Build Lee  Sin", "Lee Sin", "Lee Sin#EUW"), "Build Lee  Sin#EUW");
  assert.equal(model.editRaw("Build Zed", "Zed", "Ze"), "Build Ze");
  assert.equal(model.editRaw("Build Star ", "Star", "Sta"), null);
  assert.equal(model.editRaw(null, "a", "ab"), null);
});

test("a spell key may follow the champion without a space", () => {
  const champs = [{ id: 238, name: "Zed" }, { id: 64, name: "Lee Sin" }, { id: 254, name: "Vi" }, { id: 112, name: "Viktor" }, { id: 234, name: "Viego" }];
  assert.deepEqual(model.feedTool("cooldowns", [], "zedq", champs), { args: [238, 0], draft: "", error: "" });
  assert.deepEqual(model.feedTool("cooldowns", [], "Lee SinR", champs), { args: [64, 3], draft: "", error: "" });
  assert.deepEqual(model.feedTool("cooldowns", [], "vie", champs).args, [], "still typing Viego");
  assert.ok(model.feedTool("cooldowns", [], "xq", champs).error);
});

test("a half-typed last value counts as unfinished, a finished or empty one does not", () => {
  assert.equal(model.isUnfinished("xp", [5], "1"), true);
  assert.equal(model.isUnfinished("xp", [5], "8"), false);
  assert.equal(model.isUnfinished("xp", [5], ""), false);
});

test("bad, extra, two-digit, and pasted tool input stays editable without slicing or answering wrong", () => {
  const shop99 = model.feedTool("shop", [4], "99");
  assert.deepEqual(shop99.args, [4]);
  assert.equal(shop99.draft, "99", "never cuts characters off");
  assert.match(shop99.error, /level \(1 to 11\)/);

  const shopExtra = model.feedTool("shop", [4], "8 9");
  assert.deepEqual(shopExtra.args, [4, 8]);
  assert.equal(shopExtra.draft, "9");
  assert.match(shopExtra.error, /Too many values/);

  const shop10 = model.feedTool("shop", [4], "10");
  assert.equal(shop10.error, "");
  assert.deepEqual(model.toolValues("shop", shop10.args, shop10.draft), [4, 10]);

  const shop11 = model.feedTool("shop", [4], "11");
  assert.equal(shop11.error, "");
  assert.deepEqual(model.toolValues("shop", shop11.args, shop11.draft), [4, 11]);

  const poolExtra = model.feedTool("pool", [], "4 7 ");
  assert.deepEqual(poolExtra.args, [4]);
  assert.equal(poolExtra.draft, "7 ");
  assert.match(poolExtra.error, /Too many values/);

  const recipeExtra = model.feedTool("recipes", [], "bo v s ");
  assert.deepEqual(recipeExtra.args, [1, 4]);
  assert.equal(recipeExtra.draft, "s ");
  assert.match(recipeExtra.error, /Too many values/);

  const dmgOver = model.feedTool("player-damage", [4], "12");
  assert.deepEqual(dmgOver.args, [4]);
  assert.equal(dmgOver.draft, "12");
  assert.match(dmgOver.error, /0 to 10/);

  const augInvalid = model.feedTool("augment-odds", [], "q");
  assert.equal(augInvalid.draft, "q");
  assert.equal(augInvalid.error, "Only s, g or p");

  const augExtra = model.feedTool("augment-odds", ["Silver", "Gold", "Prismatic"], "g");
  assert.equal(augExtra.draft, "g");
  assert.match(augExtra.error, /Three augments/);
});

test("tool words do not swallow player names or invalid text, and full Name#TAG wins", () => {
  const names = model.TFT_TOOLS.flatMap(tool => tool.names);
  assert.equal(model.toolFromTyping("tft", "shop Example#ZZZ", names), null);
  assert.equal(model.toolFromTyping("tft", "shop Example", names), null);
  assert.equal(model.toolFromTyping("tft", "shop ", names), null);
  assert.deepEqual(model.toolFromTyping("tft", "aug sg", names), { id: "augment-odds", rest: "sg" });
  const hits = results.resolve({
    game: "tft", text: "shop Example#ZZZ", pages: ["TFT Tools"], assets: tftAssets, champions: [],
    players: [{ riotId: "Example#ZZZ", icon: null, level: 40, ally: null, lastPlayed: null }],
    launchLabel: "Restart client",
  });
  assert.equal(hits[0].kind, "player");
  assert.equal(hits[0].name, "Example#ZZZ");
});

test("K'Sante matches with or without apostrophe and ranks before other hits", () => {
  const champs = [{ id: 897, name: "K'Sante" }, { id: 103, name: "Ahri" }];
  for (const query of ["ksante", "K'Sante", "ks"]) {
    const hits = results.resolve({
      game: "league", text: query, pages: ["Settings", "Accounts"], assets: null, champions: champs, players: [], launchLabel: "Restart client",
    });
    assert.equal(hits[0].kind, "champion", query);
    assert.equal(hits[0].name, "K'Sante", query);
  }
});

test("shortcuts: sgp offers augment odds, 7 cost offers pool, 4 cost level 12 shows range message, days use fmtAgo", () => {
  const sgp = results.resolve({
    game: "tft", text: "sgp", pages: [], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
  });
  assert.equal(sgp[0].kind, "run");
  assert.equal(sgp[0].tool, "augment-odds");
  assert.deepEqual(sgp[0].values, ["Silver", "Gold", "Prismatic"]);

  const cost7 = results.resolve({
    game: "tft", text: "7 cost", pages: [], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
  });
  assert.equal(cost7[0].kind, "run");
  assert.equal(cost7[0].tool, "pool");
  assert.deepEqual(cost7[0].values, [7]);

  const badShop = results.resolve({
    game: "tft", text: "4 cost level 12", pages: [], assets: tftAssets, champions: [], players: [], launchLabel: "Restart client",
  });
  assert.equal(badShop[0].kind, "note");
  assert.match(badShop[0].name, /level \(1 to 11\)/);

  const threeDaysAgo = Date.now() - 3 * 86_400_000;
  const playerHit = results.resolve({
    game: "league", text: "OldMate", pages: [], assets: null, champions: [],
    players: [{ riotId: "OldMate#EUW", icon: null, level: 99, ally: true, lastPlayed: threeDaysAgo }],
    launchLabel: "Restart client",
  })[0];
  assert.match(playerHit.sub, /3d ago/);
});

test("isPageVisible hides draft and mods unless active", () => {
  const navSrc = readFileSync(new URL("../src/full-app/gameNavigation.ts", import.meta.url), "utf8");
  assert.match(navSrc, /export function isPageVisible/);
  assert.match(navSrc, /if \(item\.requires === "draft"\) return state\.inDraft;/);
  assert.match(navSrc, /if \(item\.requires === "mods"\) return state\.customMods;/);
});

const richLeagueChampions = [
  { id: 103, name: "Ahri" },
  { id: 238, name: "Zed" },
  { id: 64, name: "Lee Sin" },
  { id: 145, name: "Kai'Sa" },
  { id: 36, name: "Dr. Mundo" },
  { id: 62, name: "Wukong" },
  { id: 897, name: "K'Sante" },
  { id: 254, name: "Vi" },
  { id: 234, name: "Viego" },
  { id: 112, name: "Viktor" },
];

test("League tool shortcuts commit for matchup, build and cd, and stay search for # or builds", () => {
  const names = results.knownNames();
  assert.deepEqual(model.toolFromTyping("league", "matchup ahri zed", names, richLeagueChampions), { id: "matchup", rest: "ahri zed" });
  assert.deepEqual(model.toolFromTyping("league", "vs ahri zed", names, richLeagueChampions), { id: "matchup", rest: "ahri zed" });
  assert.deepEqual(model.toolFromTyping("league", "build ahri", names, richLeagueChampions), { id: "build", rest: "ahri" });
  assert.deepEqual(model.toolFromTyping("league", "cd zed", names, richLeagueChampions), { id: "cooldowns", rest: "zed" });
  assert.deepEqual(model.toolFromTyping("league", "cd zed r", names, richLeagueChampions), { id: "cooldowns", rest: "zed r" });
  assert.equal(model.toolFromTyping("league", "ahri#euw", names, richLeagueChampions), null);
  assert.equal(model.toolFromTyping("league", "matchup ahri#euw", names, richLeagueChampions), null);
  assert.equal(model.toolFromTyping("league", "builds", names, richLeagueChampions), null);
  assert.equal(model.toolFromTyping("league", "matchup ", names, richLeagueChampions), null);
  assert.equal(model.toolFromTyping("league", "cd ", names, richLeagueChampions), null);
});

test("League champion matching handles ambiguous prefixes, punctuation, spaces and vi vs viktor/viego", () => {
  // Unique prefix answers immediately while staying in draft.
  const ahr = model.feedTool("build", [], "ahr", richLeagueChampions);
  assert.deepEqual(ahr.args, []);
  assert.equal(ahr.draft, "ahr");
  assert.equal(ahr.error, "");
  assert.deepEqual(model.toolValues("build", ahr.args, ahr.draft, richLeagueChampions), [103]);
  assert.equal(model.isUnfinished("build", ahr.args, ahr.draft, richLeagueChampions), false);

  // "vi" must NOT commit early because Viktor and Viego also start with "vi".
  const vi = model.feedTool("build", [], "vi", richLeagueChampions);
  assert.deepEqual(vi.args, []);
  assert.equal(vi.draft, "vi");
  assert.equal(vi.error, "");
  assert.deepEqual(model.toolValues("build", vi.args, vi.draft, richLeagueChampions), []);
  assert.equal(model.isUnfinished("build", vi.args, vi.draft, richLeagueChampions), true);
  assert.deepEqual(model.matchChampions(richLeagueChampions, "vi").map(c => c.name), ["Vi", "Viego", "Viktor"]);

  // Trailing space commits exact Vi; continuing to "vik" resolves Viktor.
  const viDone = model.feedTool("matchup", [], "vi ", richLeagueChampions);
  assert.deepEqual(viDone.args, [254]);
  assert.equal(viDone.draft, "");
  const vik = model.feedTool("build", [], "vik", richLeagueChampions);
  assert.deepEqual(model.toolValues("build", vik.args, vik.draft, richLeagueChampions), [112]);

  // Multi-word and punctuated names work with spaces or stripped punctuation.
  const leeHold = model.feedTool("matchup", [], "lee ", richLeagueChampions);
  assert.deepEqual(leeHold.args, [], "lee followed by space waits for sin");
  assert.equal(leeHold.draft, "lee ");
  const leeSin = model.feedTool("matchup", [], "lee sin zed", richLeagueChampions);
  assert.deepEqual(leeSin.args, [64]);
  assert.equal(leeSin.draft, "zed");
  assert.deepEqual(model.toolValues("matchup", leeSin.args, leeSin.draft, richLeagueChampions), [64, 238]);

  const leeShort = model.feedTool("matchup", [], "lee zed", richLeagueChampions);
  assert.deepEqual(model.toolValues("matchup", leeShort.args, leeShort.draft, richLeagueChampions), [64, 238]);

  for (const [input, expected] of [["kai sa", 145], ["kaisa", 145], ["dr mundo", 36], ["dr. mundo", 36], ["wukong", 62], ["k sante", 897]]) {
    const fed = model.feedTool("build", [], input, richLeagueChampions);
    assert.equal(fed.error, "", input);
    assert.deepEqual(model.toolValues("build", fed.args, fed.draft, richLeagueChampions), [expected], input);
  }
});

test("League matchup skips vs separator and refuses duplicate or unknown champions", () => {
  const vs = model.feedTool("matchup", [], "ahri vs zed", richLeagueChampions);
  assert.equal(vs.error, "");
  assert.deepEqual(model.toolValues("matchup", vs.args, vs.draft, richLeagueChampions), [103, 238]);

  const dup = model.feedTool("matchup", [103], "ahri ", richLeagueChampions);
  assert.deepEqual(dup.args, [103]);
  assert.notEqual(dup.error, "");

  const bad = model.feedTool("build", [], "notachamp", richLeagueChampions);
  assert.deepEqual(bad.args, []);
  assert.notEqual(bad.error, "");
});

test("Cooldowns tool accepts a champion then q, w, e or r and refuses other keys", () => {
  const cd = model.feedTool("cooldowns", [], "zed r", richLeagueChampions);
  assert.equal(cd.error, "");
  assert.deepEqual(cd.args, [238, 3]);
  assert.equal(cd.draft, "");
  assert.equal(model.pieceLabel("cooldowns", 238, 0, [238, 3], richLeagueChampions), "Zed");
  assert.equal(model.pieceLabel("cooldowns", 3, 1, [238, 3], richLeagueChampions), "R");

  const badKey = model.feedTool("cooldowns", [238], "x", richLeagueChampions);
  assert.deepEqual(badKey.args, [238]);
  assert.notEqual(badKey.error, "");
  assert.deepEqual(model.stepBack([238, 3]), [238]);
});

test("League search keeps plain ahri as champion, turns pair queries into Matchup, and keeps # as player", () => {
  const plain = results.resolve({
    game: "league", text: "ahri", pages: ["Tier list & Builds"], assets: null, champions: richLeagueChampions, players: [], launchLabel: "Restart client",
  });
  assert.equal(plain[0].kind, "champion");
  assert.equal(plain[0].name, "Ahri");

  for (const query of ["ahri zed", "ahri vs zed"]) {
    const pair = results.resolve({
      game: "league", text: query, pages: ["Matchups"], assets: null, champions: richLeagueChampions, players: [], launchLabel: "Restart client",
    });
    assert.equal(pair[0].kind, "run", query);
    assert.equal(pair[0].tool, "matchup", query);
    assert.deepEqual(pair[0].values, [103, 238], query);
    assert.equal(pair[0].name, "Ahri vs Zed", query);
  }

  const spacedPair = results.resolve({
    game: "league", text: "lee sin vs kai sa", pages: ["Matchups"], assets: null, champions: richLeagueChampions, players: [], launchLabel: "Restart client",
  });
  assert.equal(spacedPair[0].kind, "run");
  assert.equal(spacedPair[0].tool, "matchup");
  assert.deepEqual(spacedPair[0].values, [64, 145]);

  const player = results.resolve({
    game: "league", text: "ahri#euw", pages: ["Matchups"], assets: null, champions: richLeagueChampions,
    players: [{ riotId: "ahri#EUW", icon: null, level: 55, ally: null, lastPlayed: null }],
    launchLabel: "Restart client",
  });
  assert.equal(player[0].kind, "player");
  assert.equal(player[0].name, "ahri#EUW");
});

test("League invalid tool paste enters tool with editable text and error, never an example", () => {
  const names = results.knownNames();
  assert.deepEqual(model.toolFromTyping("league", "build ahri x", names, richLeagueChampions), { id: "build", rest: "ahri x" });
  assert.deepEqual(model.toolFromTyping("league", "matchup ahri zed x", names, richLeagueChampions), { id: "matchup", rest: "ahri zed x" });
  assert.deepEqual(model.toolFromTyping("league", "build notachamp", names, richLeagueChampions), { id: "build", rest: "notachamp" });
  assert.equal(model.toolFromTyping("league", "build Ahri#EUW", names, richLeagueChampions), null);

  const badNote = results.resolve({
    game: "league", text: "build ahri x", pages: ["Tier list & Builds"], assets: null, champions: richLeagueChampions, players: [], launchLabel: "Restart client",
  });
  assert.equal(badNote[0].kind, "note");
});

test("feedTool and rawToolQuery preserve original case and spaces for player search fallback", () => {
  const nunu = [{ id: 20, name: "Nunu & Willump" }, ...richLeagueChampions];
  const fed = model.feedTool("build", [], "Nunu & Willump", nunu);
  assert.equal(fed.draft, "Nunu & Willump");
  assert.equal(fed.error, "");

  const rebuiltMatchup = model.rawToolQuery("matchup", [103], "Vi#EUW", nunu);
  assert.equal(rebuiltMatchup, "matchup Ahri Vi#EUW");

  const rebuiltShop = model.rawToolQuery("shop", [4], "#EUW", nunu);
  assert.equal(rebuiltShop, "shop 4#EUW");

  const rebuiltCustomWord = model.rawToolQuery("build", [], "Nunu & Willump#EUW", nunu, "Build");
  assert.equal(rebuiltCustomWord, "Build Nunu & Willump#EUW");

  const tftDraft = model.feedTool("recipes", [], "BoZ", nunu);
  assert.equal(tftDraft.draft, "BoZ");
});

test("a tool that runs in the palette is listed once, not again as its Tools table", () => {
  const hits = results.resolve({ game: "tft", text: "augment", pages: [], assets: null, champions: [], players: [], launchLabel: "Restart client" });
  const odds = hits.filter(hit => hit.name === "Augment tier odds");
  assert.deepEqual(odds.map(hit => hit.kind), ["run"]);
  assert.equal(results.opensTable(odds[0]), true, "Enter opens its Tools table");
  const typed = results.resolve({ game: "tft", text: "sgp", pages: [], assets: null, champions: [], players: [], launchLabel: "Restart client" });
  assert.equal(results.opensTable(typed[0]), false, "typed values are answered here");
  assert.ok(hits.some(hit => hit.kind === "table" && hit.name === "Augment tier list"));
});
