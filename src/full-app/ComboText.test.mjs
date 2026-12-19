import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as comboTextModel from "./comboTextModel.ts";

function compileModule(relPath, resolver) {
  const code = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)(resolver, exports);
  return exports;
}

function createHarness(commands = {}) {
  const states = [], effects = [], calls = [];
  let cursor = 0, pending = [], tree = null, lastRender = null;
  const changed = (a, b) => !a || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], value => { states[i] = typeof value === "function" ? value(states[i]) : value; }];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (changed(effects[i]?.deps, deps)) pending.push(() => { effects[i]?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; });
    },
  };
  const invoke = async (cmd, args) => {
    calls.push({ cmd, args });
    if (typeof commands[cmd] === "function") return commands[cmd](args);
    if (cmd in commands) return commands[cmd];
    throw new Error(`Unmocked command: ${cmd}`);
  };
  const jsx = (type, props) => ({ type, props });
  const iconCache = new Map();
  const baseModules = {
    react: hooks,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@tauri-apps/api/core": { invoke },
    "../runes/ChampionIcon": { ChampionIcon: props => ({ type: "champ-icon", props }) },
    "../runes/iconLoader": {
      loadIcon: (key, resolve) => {
        if (iconCache.has(key)) return Promise.resolve(iconCache.get(key));
        return resolve().then(v => { iconCache.set(key, v); return v; });
      },
    },
    "./comboTextModel": comboTextModel,
    "./ui/Tooltip": { Tooltip: "tooltip" },
    "./combo-text.css": {},
    "../lib/retry": { scheduleRetry() {}, retryImageUrl: url => url },
    "../lib/retryReact": { useRetry: () => ({ tick: 0, retry() {}, settled() {} }), useRetryableSource: candidates => { const src = candidates.find(Boolean) ?? null; return { src, key: src ?? "", onError() {}, onLoad() {}, failed: !src }; } },
  };
  const mod = compileModule("./ComboText.tsx", key => baseModules[key] ?? {});
  const render = fn => {
    lastRender = fn ?? lastRender;
    cursor = 0;
    tree = lastRender(mod);
    pending.splice(0).forEach(run => run());
    return tree;
  };
  const flush = async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise(resolve => setImmediate(resolve));
      render();
    }
    return tree;
  };
  return { mod, render, flush, calls, tree: () => tree };
}

function expand(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(expand);
  if (typeof tree.type === "function") return expand(tree.type(tree.props));
  return [tree, ...expand(tree.props?.children)];
}

function textOf(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (!tree || typeof tree !== "object") return "";
  if (typeof tree.type === "function") return textOf(tree.type(tree.props));
  return Array.isArray(tree) ? tree.map(textOf).join("") : textOf(tree.props?.children);
}

test("comboTextToPlain turns tokens into champion name plus key and falls back for unknown ids", () => {
  // Arrange
  const names = new Map([[902, "Milio"], [236, "Lucian"]]);
  const text = "Every {a:902:E} gives Lucian 2 autos. {a:902:W} adds range, and {a:9999:P} falls back.";

  // Act
  const plain = comboTextModel.comboTextToPlain(text, names);

  // Assert
  assert.equal(plain, "Every Milio E gives Lucian 2 autos. Milio W adds range, and Champion 9999 P falls back.");
  assert.deepEqual(comboTextModel.comboTextChampionIds(text), [902, 9999]);
});

test("ComboText renders owner portrait, spell icon, key, keeps punctuation attached, and shares ability loads", async () => {
  // Arrange
  const names = new Map([[902, "Milio"], [61, "Orianna"]]);
  const h = createHarness({
    full_app_abilities: ({ championId }) => championId === 902
      ? [{ key: "E", name: "Warm Hugs", icon: "data:image/png;base64,milioE" }]
      : [],
  });

  // Act: render two tokens for the same champion across two sentences.
  h.render(mod => [
    mod.ComboText({ text: "Every {a:902:E}, shield twice.", names }),
    mod.ComboText({ text: "Cast {a:902:E} again.", names }),
  ]);
  await h.flush();

  // Assert
  const nodes = expand(h.tree());
  const spells = nodes.filter(n => n.props?.className === "ct-spell");
  assert.equal(spells.length, 2);
  assert.equal(spells[0].props["aria-label"], "Milio E");
  assert.equal(spells[0].props.title, undefined, "no native title tooltip");
  assert.equal(spells[0].props.tabIndex, 0, "spell chip is keyboard focusable");
  assert.deepEqual(nodes.filter(n => n.type === "tooltip").map(n => n.props.label), ["Milio E: Warm Hugs", "Milio E: Warm Hugs"]);
  assert.ok(nodes.some(n => n.type === "img" && n.props?.className === "ct-icon" && n.props.src === "data:image/png;base64,milioE"));
  assert.ok(nodes.some(n => n.type === "champ-icon" && n.props?.id === 902));
  assert.ok(nodes.some(n => n.props?.className === "ct-nowrap" && textOf(n).endsWith(",")));
  assert.equal(h.calls.filter(c => c.cmd === "full_app_abilities").length, 1, "loads champion abilities once and shares them");
});

test("ComboText falls back to key letter without a broken image when ability icon is missing or lookup fails", async () => {
  // Arrange
  const names = new Map([[412, "Thresh"]]);
  const h = createHarness({
    full_app_abilities: () => [{ key: "W", name: "Dark Passage", icon: null }],
  });

  // Act
  h.render(mod => mod.ComboText({ text: "Click {a:412:W} or {a:412:Q}.", names }));
  await h.flush();

  // Assert
  const nodes = expand(h.tree());
  assert.equal(nodes.filter(n => n.type === "img").length, 0, "never renders a broken img tag");
  const fallbacks = nodes.filter(n => n.props?.className === "ct-icon-fallback");
  assert.deepEqual(fallbacks.map(textOf), ["W", "Q"]);
  const spells = nodes.filter(n => n.props?.className === "ct-spell");
  assert.deepEqual(nodes.filter(n => n.type === "tooltip").map(n => n.props.label), ["Thresh W: Dark Passage", "Thresh Q"]);
  assert.deepEqual(spells.map(s => s.props["aria-label"]), ["Thresh W", "Thresh Q"]);
  assert.deepEqual(spells.map(s => s.props.tabIndex), [0, -1], "one tab stop per inline combo");
});

test("ComboText handles an unknown champion without throwing or rendering a broken image", async () => {
  // Arrange
  const h = createHarness({
    full_app_abilities: () => { throw new Error("Unknown champion."); },
  });

  // Act
  h.render(mod => mod.ComboText({ text: "Trigger {a:9999:R} now.", names: new Map() }));
  await h.flush();

  // Assert
  const nodes = expand(h.tree());
  const spell = nodes.find(n => n.props?.className === "ct-spell");
  assert.equal(spell.props["aria-label"], "Champion 9999 R");
  assert.equal(nodes.filter(n => n.type === "img").length, 0);
  assert.equal(textOf(nodes.find(n => n.props?.className === "ct-icon-fallback")), "R");
});

test("static ComboText chips have no focus or tooltips and keep ability names in the description", async () => {
  // Arrange
  const names = new Map([[902, "Milio"]]);
  const h = createHarness({
    full_app_abilities: () => [{ key: "E", name: "Warm Hugs", icon: null }],
  });

  // Act
  h.render(mod => mod.ComboText({ text: "Use {a:902:E} now.", names, static: true }));
  await h.flush();

  // Assert
  const nodes = expand(h.tree());
  const combo = nodes.find(n => typeof n.props?.className === "string" && n.props.className.startsWith("ct-combo"));
  assert.equal(combo.props.role, "group");
  assert.equal(combo.props["aria-label"], "Use Milio E: Warm Hugs now.");
  const spells = nodes.filter(n => n.props?.className === "ct-spell");
  assert.equal(spells.length, 1);
  assert.equal(spells[0].props.tabIndex, undefined);
  assert.equal(spells[0].props["aria-label"], "Milio E: Warm Hugs");
  assert.equal(nodes.filter(n => n.type === "tooltip").length, 0);
});

test("ComboChain renders ordered steps with arrows including passives, and warmChampionAssets pre-fetches icons", async () => {
  // Arrange
  const names = new Map([[111, "Nautilus"], [145, "Kai'Sa"]]);
  const h = createHarness({
    full_app_abilities: ({ championId }) => championId === 111
      ? [{ key: "P", name: "Staggering Blow", icon: "data:image/png;base64,nautP" }]
      : [{ key: "R", name: "Killer Instinct", icon: "data:image/png;base64,kaisaR" }],
    champion_icon: ({ id }) => `data:image/png;base64,face-${id}`,
  });

  // Act
  h.mod.warmChampionAssets([111, 145]);
  await new Promise(resolve => setImmediate(resolve));
  h.render(mod => mod.ComboChain({ chain: [{ champion: 111, key: "P" }, { champion: 145, key: "R" }], names }));
  await h.flush();

  // Assert
  const nodes = expand(h.tree());
  const list = nodes.find(n => n.type === "ol" && n.props?.className === "ct-chain");
  assert.ok(list);
  assert.equal(list.props["aria-label"], "Cast order");
  assert.equal(nodes.filter(n => n.props?.className === "ct-arrow").length, 1, "one arrow between two steps");
  const spells = nodes.filter(n => n.props?.className === "ct-spell");
  assert.deepEqual(spells.map(s => s.props["aria-label"]), ["Nautilus P", "Kai'Sa R"]);
  assert.deepEqual(spells.map(s => s.props.tabIndex), [0, -1], "one tab stop for the cast chain");
  assert.deepEqual(nodes.filter(n => n.type === "img").map(img => img.props.src), [
    "data:image/png;base64,nautP",
    "data:image/png;base64,kaisaR",
  ]);
  assert.equal(h.calls.filter(c => c.cmd === "full_app_abilities").length, 2, "warmed abilities reused without extra IPC calls");
  assert.equal(h.calls.filter(c => c.cmd === "champion_icon").length, 2, "warmed champion icons");
  assert.equal(h.mod.ComboChain({ chain: [], names }), null);
});
