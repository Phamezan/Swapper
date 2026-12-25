import { match } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const code = ts.transpileModule(readFileSync(new URL("./UpdateSection.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function offerText(snapshot) {
  const values = [snapshot, false, false];
  const jsx = (_, props) => props.children;
  const modules = {
    react: { useState: () => [values.shift(), () => {}], useEffect() {} },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@tauri-apps/api/core": { isTauri: () => true },
  };
  const exports = {};
  new Function("require", "exports", code)(key => modules[key] ?? {}, exports);
  return exports.UpdateSection().flat(Infinity).filter(value => typeof value === "string").join(" ");
}

test("available offer shows recheck progress and a later check failure", () => {
  const offer = { state: "available", availableVersion: "2.0", currentVersion: "1.0", notes: null };
  const checking = offerText({ ...offer, checking: true, message: null });
  match(checking, /Checking for updates/);
  match(checking, /Update available: v/);
  const failed = offerText({ ...offer, checking: false, message: "Couldn't check for updates." });
  match(failed, /Couldn't check for updates/);
  match(failed, /Update available: v/);
});
