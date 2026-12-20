import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function loadPodium() {
  const { outputText } = ts.transpileModule(readFileSync(new URL("./Podium.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const modules = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "./MotionSlot": { MotionSlot: ({ children }) => children },
    "radix-ui": { Popover: { Trigger: ({ children }) => children } },
    "./icons": { CheckIcon: () => null, ForwardIcon: () => null, InfoIcon: () => null, RefreshIcon: () => null, ReorderIcon: () => null, SwitchIcon: () => null },
    "@/components/icons/lucide": { User: () => null },
    "@/components/ui/search-field": { SearchField: () => null },
    "./Tooltip": { Tooltip: ({ children }) => children },
    "../../components/BrandIcon": { BrandIcon: () => null },
    "../../runes/RankCrest": { RankCrest: () => null },
    "./shell.css": {},
  };
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected Podium import: ${name}`);
    return modules[name];
  }, exports);
  return exports.Podium;
}

const who = { name: "League Client", tag: null, icon: null, level: null, region: null, rank: null, unranked: false };
const render = props => renderToStaticMarkup(React.createElement(loadPodium(), { who, connected: false, open: false, crest: null, disabled: false, ...props }));

test("the rail shows a static rank skeleton while identity is loading instead of Not signed in", () => {
  const loading = render({ loading: true });
  assert.match(loading, /class="podium-rank-skeleton"/);
  assert.equal(loading.includes("Not signed in"), false);
  assert.match(loading, /Loading rank\./);
  assert.match(loading, /aria-busy="true"/);
});

test("the rail keeps Not signed in as the signed-out verdict once loading ends", () => {
  const signedOut = render({ loading: false });
  assert.match(signedOut, /Not signed in/);
  assert.equal(signedOut.includes("podium-rank-skeleton"), false);
});

test("a saved card rank never replaces the signed-out verdict", () => {
  const rank = { tier: "EMERALD", division: "II", lp: 64, wins: 20, losses: 15 };
  const signedOut = render({ connected: false, signedIn: false, who: { ...who, rank } });
  assert.match(signedOut, /<b>Not signed in<\/b>/);
  assert.match(signedOut, /Emerald II<\/span> <span>64 LP saved/);
  assert.match(signedOut, /Not signed in\. Saved rank: Emerald II, 64 LP saved\./);
  const signedIn = render({ connected: true, signedIn: true, who: { ...who, rank } });
  assert.match(signedIn, /<b>Emerald II<\/b>/);
  assert.match(signedIn, /<b>64 LP<\/b>/);
  assert.equal(signedIn.includes("Not signed in"), false);
  const fallback = render({ connected: false, signedIn: false, rankSaved: false, who: { ...who, rank } });
  assert.match(fallback, /<b>Not signed in<\/b>/);
  assert.match(fallback, /Emerald II<\/span> <span>64 LP</);
  assert.equal(fallback.includes("LP saved"), false);
});
