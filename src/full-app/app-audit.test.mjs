import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { searchKey } from "./champ-select-model.ts";
import * as retryModel from "../lib/retry.ts";
import * as runesPanelModel from "../runes/runesPanelModel.ts";
import * as runeTypes from "../runes/types.ts";
import { errorMessage } from "../lib/errorMessage.ts";

function load(path, imports, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("require", "exports", ...Object.keys(globals), outputText)(name => {
    if (name === "react/jsx-runtime") return jsxRuntime;
    assert.ok(Object.hasOwn(imports, name), "Unexpected import: " + name);
    return imports[name];
  }, exports, ...Object.values(globals));
  return exports;
}

function* nodes(element) {
  if (Array.isArray(element)) {
    for (const child of element) yield* nodes(child);
  } else if (element?.props) {
    yield element;
    yield* nodes(element.props.children);
  }
}

const motion = new Proxy({}, { get: (_, tag) => tag });
const iconImports = {
  react: {
    forwardRef: render => render,
    useImperativeHandle() {},
    useEffect() {},
    useCallback: callback => callback,
    useMemo: compute => compute(),
    useState: initial => [initial, () => {}],
    useRef: current => ({ current }),
    useId: () => "heart-test",
  },
  "motion/react": { motion, useAnimate: () => [{}, () => {}] },
};

test("a decorative heart has no click handler and a controlled like forwards clicks", () => {
  const { HeartIcon } = load("../components/icons/heart-icon.tsx", iconImports);
  const heart = props => [...nodes(HeartIcon(props))].find(node => node.type === "svg");
  for (const props of [{}, { filled: true, trigger: "manual" }]) {
    assert.equal(heart(props).props.onClick, undefined);
  }
  const event = {};
  let click;
  heart({ isLiked: false, onClick: value => { click = value; } }).props.onClick(event);
  assert.equal(click, event);
});

test("search icon retains its pivot alongside adapter styles", () => {
  const { SearchIcon } = load("../components/icons/search-icon.tsx", iconImports);
  const { style } = SearchIcon({ style: { overflow: "visible", color: "red" } }).props;
  assert.equal(style.transformOrigin, "75% 75%");
  assert.equal(style.color, "red");
});

test("the shared picker finds Kai’Sa with case, punctuation and spaces ignored", () => {
  let index = 0;
  const { Picker } = load("./Picker.tsx", {
    react: { Fragment: Symbol(), useState: () => [index++ === 0 || " KAI SA ", () => {}] },
    "radix-ui": { Popover: { Root: "root", Trigger: "trigger", Portal: "portal", Content: "content" } },
    "@/components/icons/lucide": {},
    "@/components/ui/search-field": { SearchField: () => null },
    "../runes/ChampionIcon": {},
    "../runes/RankCrest": {},
    "../runes/types": {},
    "./champ-select-model": { searchKey },
    "./NearViewport": {},
    "./ui/Tooltip": {},
    "./picker.css": {},
  });
  const options = [{ value: "kaisa", label: "Kai’Sa" }, { value: "kayn", label: "Kayn" }];
  const buttons = [...nodes(Picker({ label: "Champion", searchable: true, options }))].filter(node => node.props["data-control"] === "option");
  assert.deepEqual(buttons.map(button => button.key), ["kaisa"]);
});

test("plain error copy preserves messages from Error and string rejections", () => {
  assert.equal(errorMessage(new Error("Couldn’t import items.")), "Couldn’t import items.");
  assert.equal(errorMessage("No client"), "No client");
});

test("an uncached desktop icon ID uses its fallback even with a previous icon loaded", () => {
  const { useGameIcon } = load("../runes/useGameIcon.ts", {
    react: { useEffect() {}, useState: () => [{ key: "spell:4", src: "old-icon" }] },
    "../lib/retryReact": { useRetry: () => ({}), useRetryableSource: ([src]) => src },
    "./iconLoader": { cachedIcon: () => undefined },
  });
  assert.equal(useGameIcon("spell", 4, "desktop"), "old-icon");
  assert.equal(useGameIcon("spell", 7, "desktop"), undefined);
  assert.equal(useGameIcon("spell", 7, "remote"), "/api/spell/icon/7");
});

function requestEffects() {
  const effects = [];
  const gates = [];
  const react = {
    useState: initial => [typeof initial === "function" ? initial() : initial, () => {}],
    useEffect: effect => { effects.push(effect); },
    useMemo: compute => compute(),
    useRef: current => ({ current }),
  };
  const retry = {
    useRetry() {
      const gate = { tick: 0, pending: false, retry() { gate.pending = true; }, settled() { gate.pending = false; } };
      gates.push(gate);
      return gate;
    },
  };
  return { react, retry, effects, gates };
}

test("a successful champion counters request does not cancel the overview retry", async () => {
  const { react, retry, effects, gates } = requestEffects();
  const ui = Object.fromEntries(["ChampionIcon", "CachedBadge", "RoleIcon", "CounterStrips", "ChampionOverview", "RankPicker", "TierList"].map(name => ["./" + name, {}]));
  const { ChampionTab } = load("../runes/ChampionTab.tsx", {
    ...ui, react, "./types": runeTypes, "../lib/retryReact": retry, "./runesPanelModel": runesPanelModel,
    "@/components/ui/search-field": {}, "../full-app/ui/Tooltip": {},
  });
  let finishCounters;
  ChampionTab({
    mode: "desktop", sessionKey: "test", initialTier: "all", prefillChampion: { id: 1, name: "Annie" }, prefillPosition: "mid",
    api: {
      list: async () => [],
      overview: async () => { throw new Error("Offline"); },
      counters: () => new Promise(resolve => { finishCounters = resolve; }),
    },
  });
  for (const effect of effects) effect();
  await new Promise(setImmediate);
  assert.equal(gates.filter(gate => gate.pending).length, 1);
  finishCounters(null);
  await new Promise(setImmediate);
  assert.equal(gates.filter(gate => gate.pending).length, 1);
});

test("only failed presets retry, even while another request hangs", async () => {
  const { react, retry, effects } = requestEffects();
  const timers = [];
  const calls = [];
  const ui = Object.fromEntries(["ChampionIcon", "RuneIcon", "RoleIcon", "SpellIcon", "PresetBuild", "MatchupBanner", "ChampionTab", "ProBuilds", "CachedBadge", "RuneEditor", "RankPicker", "RunesPanelIcons"].map(name => ["./" + name, {}]));
  const { RunesPanel } = load("../runes/RunesPanel.tsx", {
    ...ui, react, "motion/react": { motion }, "./types": runeTypes, "../lib/retryReact": retry,
    "../lib/errorMessage": { errorMessage }, "../full-app/champ-select-pro": {}, "../full-app/ui/Tooltip": {},
    "./runesPanelModel": { positionLabels: { mid: "Mid" }, modeLabels: {}, runeRoles: [] }, "./runes.css": {},
    "../lib/retry": retryModel,
  }, { window: { setTimeout: fn => timers.push(fn), clearTimeout() {} } });
  const preset = keystone => ({
    index: keystone, keystone, title: "Test", primaryRunes: [], secondaryRunes: [], shards: [], spells: [],
  });
  RunesPanel({
    mode: "desktop", sessionKey: "test",
    view: { championId: 1, championName: "Annie", position: "mid", presets: [preset(1), preset(2), preset(3)], trees: [], spells: { spell1Id: 0, spell2Id: 0, available: [] } },
    onLoadBuild: async (id, position, tier, keystone) => {
      calls.push(keystone);
      if (keystone === 1 && calls.filter(id => id === 1).length === 1) throw new Error("Offline");
      if (keystone === 3) return new Promise(() => {});
      return { coreGames: 10 };
    },
  });
  for (const effect of effects) effect();
  await new Promise(setImmediate);
  assert.equal(timers.length, 1);
  timers.shift()();
  await new Promise(setImmediate);
  assert.deepEqual(calls, [1, 2, 3, 1]);
});
