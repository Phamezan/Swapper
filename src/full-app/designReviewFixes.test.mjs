import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as guideModel from "./matchupGuide.ts";
import * as formatModel from "./ui/format.ts";
import * as patchDisplay from "../patchDisplay.ts";
import * as tftModel from "./tft/model.ts";
import { ahriVsZed } from "./fixtures/ahriVsZed.ts";

function load(file, modules, globals = {}) {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const names = Object.keys(globals);
  new Function("require", "exports", ...names, code)(name => modules[name] ?? {}, exports, ...names.map(name => globals[name]));
  return exports;
}
const jsx = (type, props) => ({ type, props });
const nodeList = tree => !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(nodeList) : [tree, ...nodeList(tree.props?.children)];
const textOf = tree => typeof tree === "string" || typeof tree === "number" ? String(tree) : !tree || typeof tree !== "object" ? "" : Array.isArray(tree) ? tree.map(textOf).join("") : textOf(tree.props?.children);

test("matchup itemization shows the mapped display patch and keeps the raw stats patch as data", () => {
  const { MatchupItemization } = load("./MatchupItemization.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "./MatchupGuideContent": { GuideAuthorCredits: "credits", GuideTips: "tips" },
    "./matchupGuide": guideModel,
    "./ui/format": formatModel,
    "../patchDisplay": patchDisplay,
  });
  const tree = MatchupItemization({
    detail: { stats: { games: 3150, patch: "16.21" }, build: { items: [{ id: 3118, name: "Malignance" }, { id: 3157, name: "Zhonya's Hourglass" }] }, fallback: false },
    usual: { items: { items: [{ id: 3118, name: "Malignance" }, { id: 4628, name: "Horizon Focus" }] } },
    guide: null,
    abilities: {},
  });
  const text = textOf(tree);
  assert.match(text, /Data patch 26\.21/);
  assert.equal(text.includes("16.21"), false);
  assert.match(text, /3,150 matchup games/);
});

test("guide summary drops the repeated difficulty chip", () => {
  const { MatchupGuideSummary } = load("./MatchupGuideSummary.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "./MatchupGuideContent": { GuideAuthorCredits: "credits", GuideTips: "tips" },
    "./matchupGuide": guideModel,
  });
  const tree = MatchupGuideSummary({ guide: ahriVsZed, abilities: {}, showAuthors: false });
  assert.equal(nodeList(tree).some(node => node.props?.className === "mg-difficulty"), false);
  assert.match(textOf(tree), /Who has the edge\?/);
});

function guideHarness() {
  const states = [], refs = [], pending = [], listeners = new Map();
  let cursor = 0, props, tree;
  const react = {
    useId: () => "guide",
    useRef(initial) { const i = cursor++; if (!(i in refs)) refs[i] = { current: initial }; return refs[i]; },
    useState(initial) { const i = cursor++; if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial; return [states[i], value => { states[i] = typeof value === "function" ? value(states[i]) : value; }]; },
    useEffect(fn, deps) { const i = cursor++; if (!pending[i] || deps.some((value, j) => !Object.is(value, pending[i].deps[j]))) pending[i] = { deps, fn }; },
  };
  const window = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
  };
  const modules = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/components/icons/lucide": { ChevronDown: "chevron", TriangleAlert: "alert" },
    "./ui/States": { Skeleton: "skeleton" },
    "./MatchupGuideContent": { GuideAuthorCredits: "credits", GuideSectionContent: "content" },
    "./MatchupGuideSummary": { MatchupGuideSummary: "summary" },
    "./matchupGuide": guideModel,
    "./TradeWindows": { TradeWindows: "trade-windows" },
    "./PowerSpikeTimeline": { PowerSpikeTimeline: "power-spikes" },
  };
  const { MatchupGuideCarousel } = load("./MatchupGuideCarousel.tsx", modules, { window });
  const render = value => {
    props = value ?? props;
    cursor = 0;
    tree = MatchupGuideCarousel(props);
    const entries = [...pending];
    pending.length = 0;
    for (const entry of entries) entry?.fn();
    const refList = Object.values(refs).filter(ref => ref && typeof ref === "object" && "current" in ref);
    const attach = node => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(attach);
      if (node.props?.ref && typeof node.props.ref === "object") node.props.ref.current = node.props.ref === refList[0] ? root : node.props.ref === refList[1] ? tabs : panel;
      attach(node.props?.children);
    };
    attach(tree);
    return tree;
  };
  const root = { contains: target => target?.crosses === "inside" };
  const tabs = { contains: () => false, querySelector: () => ({ scrollIntoView() {}, focus() {} }), querySelectorAll: () => [{ focus() {} }] };
  const panel = { contains: () => false };
  return { render, listeners, refs };
}

test("the empty guide overview surfaces the available lane tools", () => {
  const h = guideHarness();
  const tree = h.render({ champion: { id: 103, name: "Ahri" }, enemy: { id: 238, name: "Zed" }, lane: "mid", tier: "emerald_plus", matchup: null, guide: null, loading: false, abilities: {} });
  const overview = nodeList(tree).find(node => node.props?.role === "tabpanel" && !node.props.hidden);
  const inside = nodeList(overview);
  assert.ok(inside.some(node => node.type === "trade-windows"));
  assert.ok(inside.some(node => node.type === "power-spikes"));
  assert.match(textOf(overview), /No written guide yet\./);
  const headings = nodeList(tree).filter(node => node.type === "h2").map(textOf);
  assert.equal(headings.includes("Guide"), false);
  assert.equal(headings.includes("Overview"), false);
});

test("guide arrow keys only change sections while focus is inside the guide", () => {
  const h = guideHarness();
  const render = h.render({ champion: { id: 103, name: "Ahri" }, enemy: { id: 238, name: "Zed" }, lane: "mid", tier: "emerald_plus", matchup: null, guide: ahriVsZed, loading: false, abilities: {} });
  const onKey = h.listeners.get("keydown");
  assert.ok(onKey, "guide registers a keyboard listener");
  const closed = nodeList(render).find(node => node.props?.role === "tabpanel");
  assert.ok(closed);
  const event = target => ({ key: "ArrowRight", target, preventDefault() { this.prevented = true; }, defaultPrevented: false });
  const outside = event({ closest: () => null });
  onKey(outside);
  assert.notEqual(outside.prevented, true);
  const inside = event({ closest: () => null, crosses: "inside" });
  onKey(inside);
  assert.equal(inside.prevented, true);
  const next = h.render();
  const selected = nodeList(next).find(node => node.props?.role === "tab" && node.props["aria-selected"]);
  assert.equal(textOf(selected), "Early lane");
});

test("TFT version tabs render fallback summary as spaced spans, In/Out faces, and omit letters without tiers", () => {
  const { TftVersionTabs } = load("./tft/TftVersionTabs.tsx", {
    "lucide-react": { Layers: "layers" },
    "../ui/Tooltip": { Tooltip: ({ children }) => children },
    "./TftBoard": { Art: "art", CarryLayer: "carry-layer" },
    "./model": tftModel,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
  });
  const base = {
    id: "a", name: "Base", tier: "A", source: "TFTAcademy", source_url: "https://tftacademy.com", set: 19,
    units: ["v", "g", "z", "k", "y"].map(api_name => ({ api_name, stars: null, items: [], board_index: null })),
    traits: [], augments: [], stage_tips: [], style: "4-cost fast 8", difficulty: null, main_champion: "v", early_units: [], carousel: [],
  };
  const styleOnly = { ...base, id: "b", name: "Fast 9", style: "Fast 9" };
  const tree = TftVersionTabs({ versions: [base, styleOnly], activeId: "a", onPick: () => {} });
  const summary = nodeList(tree).find(node => node.props?.className === "tft-version-diff tft-version-summary");
  assert.ok(summary, "renders fallback summary when units match");
  const parts = summary.props.children.filter(child => child?.type === "span");
  assert.deepEqual(parts.map(textOf), ["Fast 9"]);
  assert.equal(textOf(summary).includes(","), false);

  const mainSr = nodeList(tree).find(node => node.props?.className === "sr-only");
  assert.equal(textOf(mainSr), "Main version");
  assert.ok(nodeList(tree).some(node => node.props?.className === "tft-version-diff" && textOf(node) === "Fast 8"));

  const swapped = {
    ...base, id: "c", name: "Swapped", tier: "B",
    units: ["v", "g", "z", "k", "x"].map(api_name => ({ api_name, stars: null, items: [], board_index: null })),
  };
  const swapTree = TftVersionTabs({ versions: [base, swapped], activeId: "a", onPick: () => {} });
  const swapDiff = nodeList(swapTree).filter(node => node.props?.className === "tft-version-diff")[1];
  const labels = nodeList(swapDiff).filter(node => node.props?.className === "tft-version-k").map(textOf);
  assert.deepEqual(labels, ["In", "Out"]);
  const unitLabels = nodeList(swapDiff).filter(node => node.props?.className === "tft-version-unit").map(node => node.props["aria-label"]);
  assert.deepEqual(unitLabels, ["x", "y"]);

  assert.ok(nodeList(swapTree).some(node => node.props?.label === "Swapped. In: x. Out: y"), "focus tooltip names both sides");

  // A filter took the main version out: In and Out still compare against it.
  const filtered = TftVersionTabs({ versions: [swapped, styleOnly], main: base, activeId: "c", onPick: () => {} });
  assert.equal(nodeList(filtered).some(node => node.props?.className === "sr-only"), false);
  assert.ok(nodeList(filtered).some(node => node.props?.label === "Swapped. In: x. Out: y"));

  const untiered = TftVersionTabs({ versions: [base, swapped], activeId: "a", showTier: false, onPick: () => {} });
  assert.equal(nodeList(untiered).some(node => node.props?.className === "tft-version-tier"), false);
  assert.equal(nodeList(untiered).some(node => node.props?.["data-tier"] != null), false);

  const tierX = TftVersionTabs({ versions: [{ ...base, tier: "X" }, { ...swapped, tier: "X" }], activeId: "a", onPick: () => {} });
  assert.equal(nodeList(tierX).some(node => node.props?.className === "tft-version-tier"), false);
  assert.equal(nodeList(tierX).some(node => node.props?.["data-tier"] != null), false);
});
