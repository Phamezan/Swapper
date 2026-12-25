import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as champSelectModel from "./champ-select-model.ts";
import * as types from "../runes/types.ts";

const { outputText } = ts.transpileModule(readFileSync(new URL("./Picker.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
});

function renderPicker(value, onChange = () => {}) {
  const keys = [];
  let content;
  let group;
  const modules = {
    react: React,
    "react/jsx-runtime": {
      ...jsxRuntime,
      jsxs: (type, props, key) => {
        if (type === "button" && props.role === "radio") keys.push(props);
        if (type === "div" && props.role === "radiogroup") group = props;
        return jsxRuntime.jsxs(type, props, key);
      },
    },
    "radix-ui": {
      Popover: {
        Root: ({ children }) => children,
        Trigger: props => React.createElement("button", props),
        Portal: ({ children }) => children,
        Content: props => {
          content = props;
          return React.createElement("div", { className: props.className, "aria-label": props["aria-label"] }, props.children);
        },
      },
    },
    "@/components/icons/lucide": { Check: () => null, ChevronDown: () => null },
    "@/components/ui/search-field": { SearchField: () => null },
    "./ui/icons": { SearchIcon: () => null },
    "../runes/ChampionIcon": { ChampionIcon: () => null },
    "../runes/RankCrest": { RankCrest: ({ tier }) => React.createElement("span", { "data-crest": tier }) },
    "../runes/types": types,
    "./NearViewport": { NearViewport: ({ children }) => children },
    "./ui/Tooltip": { Tooltip: ({ children }) => children },
    "./champ-select-model": champSelectModel,
    "./picker.css": {},
  };
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected picker import: ${name}`);
    return modules[name];
  }, exports);

  const html = renderToStaticMarkup(React.createElement(exports.RankPicker, { value, onChange }));
  return { html, keys, content, group };
}

test("the rank dock renders all seven crest keys in order with accessible and text labels", () => {
  const { html, keys } = renderPicker("diamond_plus");
  assert.match(html, /class="fa-picker-popover fa-rank-dock"/);
  assert.match(html, /class="fa-rank-well"[^>]*role="radiogroup"/);
  assert.deepEqual(keys.map(key => key["data-tier"]), types.TIER_OPTIONS.map(option => option.value));
  assert.equal(keys.length, 7);
  for (const [index, option] of types.TIER_OPTIONS.entries()) {
    const key = keys[index];
    assert.match(key.className, /^fa-picker-option fa-rank-key(?: |$)/);
    assert.equal(key["aria-label"], option.label);
    assert.equal(key["aria-checked"], option.value === "diamond_plus");
    assert.equal(key.tabIndex, option.value === "diamond_plus" ? 0 : -1);
    assert.match(html, new RegExp(`<span class="fa-sr-only">${option.label.replace("+", "\\+")}</span>`));
  }
});

test("the rank dock opens centered on its trigger", () => {
  const { content } = renderPicker("all");
  assert.equal(content.align, "center");
  assert.equal(content.sideOffset, 8);
  assert.equal(content.collisionPadding, 12);
});

test("the rank dock omits the bottom text bar and titles each crest key", () => {
  const { html, keys } = renderPicker("platinum_plus");
  assert.ok(!html.includes("fa-rank-footer"));
  assert.deepEqual(keys.map(key => key.title), types.TIER_OPTIONS.map(option => option.label));
});

test("the trigger and crest keys use each tier's metallic accent", () => {
  for (const [value, accent] of Object.entries({
    all: "#d9dde4",
    gold_plus: "#e6b45a",
    platinum_plus: "#7fd4cf",
    emerald_plus: "#4ee09e",
    diamond_plus: "#a29bfe",
    master_plus: "#c6a1e9",
    challenger: "#f0c46c",
  })) {
    const { html, keys } = renderPicker(value);
    assert.ok(html.includes(`class="fa-picker fa-rank-trigger" style="--tier-accent:${accent}"`), value);
    assert.equal(keys.find(key => key["data-tier"] === value).style["--tier-accent"], accent);
  }
});

test("clicking a crest key selects its bracket", () => {
  const selections = [];
  const { keys } = renderPicker("all", value => selections.push(value));
  const diamond = keys.find(key => key["aria-label"] === "Diamond+");
  assert.ok(diamond);
  diamond.onClick();
  assert.deepEqual(selections, ["diamond_plus"]);
});

test("arrow keys wrap and Home and End focus the first and last brackets", () => {
  for (const [value, key, expected] of [
    ["all", "ArrowLeft", "challenger"],
    ["challenger", "ArrowRight", "all"],
    ["gold_plus", "ArrowUp", "all"],
    ["all", "ArrowDown", "gold_plus"],
    ["diamond_plus", "Home", "all"],
    ["diamond_plus", "End", "challenger"],
  ]) {
    const { keys, group } = renderPicker(value, () => assert.fail("Moving focus must not select a bracket"));
    let focused;
    for (const option of keys) {
      option.ref({ focus: () => { focused = option["data-tier"]; } });
    }
    let prevented = false;
    group.onKeyDown({ key, preventDefault: () => { prevented = true; } });
    assert.equal(focused, expected, key);
    assert.equal(prevented, true, key);
  }
});
