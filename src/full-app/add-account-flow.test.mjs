import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Renders AddAccountFlow without React: local step components are called, imported ones stay as named nodes.
function render(overrides = {}) {
  const calls = [];
  const controller = {
    data: { accounts: [] }, busy: null, addStage: "signIn", detect: { phase: "idle" }, conflictingSavedAccount: null,
    setError: value => calls.push(["setError", value]),
    setAddStage: stage => calls.push(["setAddStage", stage]),
    setDetectRound: fn => calls.push(["setDetectRound", fn(1)]),
    action: (key, fn, after) => { calls.push(["action", key]); fn(); after?.(); },
    navigate: view => calls.push(["navigate", view]),
    saveDetected: (identity, key, after) => { calls.push(["saveDetected", key]); after?.(); },
    ...overrides,
  };
  const jsx = (type, props) => typeof type === "function" ? type(props) : { type, props };
  const modules = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@tauri-apps/api/core": { invoke: async name => { calls.push(["invoke", name]); } },
    "@/components/icons/lucide": { LoaderCircle: "loader" },
    "../full-app/ui/icons": { CheckIcon: "check", RefreshIcon: "refresh" },
    "@/components/ui/button": { Button: "Button" },
    "../riotIcon": { RiotClientIcon: "riot-icon" },
    "./IdentityCard": { IdentityCard: "IdentityCard" },
    "../assets/add-account/riot-signin.png": { __esModule: true, default: "riot-signin.png" },
    "../assets/add-account/stay-signed-in.png": { __esModule: true, default: "stay-signed-in.png" },
  };
  const source = readFileSync(new URL("../app/AddAccountFlow.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  new Function("require", "exports", code)(name => { if (!(name in modules)) throw new Error(`unmapped ${name}`); return modules[name]; }, exports);
  return { tree: exports.AddAccountFlow({ controller }), calls };
}
const nodes = tree => !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)];
const text = tree => !tree ? "" : typeof tree === "string" || typeof tree === "number" ? String(tree) : Array.isArray(tree) ? tree.map(text).join("") : typeof tree === "object" ? text(tree.props?.children) : "";
const byText = (tree, label) => nodes(tree).find(node => (node.type === "Button" || node.type === "button") && text(node).includes(label));
const stepStates = tree => nodes(tree).filter(node => node.type === "li" && node.props.className?.startsWith("add-step ")).map(node => node.props.className.split(" ")[1]);
const identity = { puuid: "p", gameName: "Ashfall", tagLine: "EUW", platform: "EUW1", region: "EUW", profileIconId: null, iconDataUrl: null };

test("step 1 explains the flow, opens Riot Client and can skip to detection", () => {
  const { tree, calls } = render();
  assert.deepEqual(stepStates(tree), ["is-active", "is-upcoming", "is-upcoming"]);
  assert.match(text(tree), /Save a Riot account/);
  assert.match(text(tree), /Swapper never sees your password/);
  assert.equal(nodes(tree).filter(node => node.props.className === "add-checklist").length, 1);
  const launch = byText(tree, "Open Riot Client");
  assert.match(launch.props.className, /riot-launch/);
  launch.props.onClick();
  assert.deepEqual(calls.slice(0, 3), [["action", "launch"], ["invoke", "open_riot"], ["setAddStage", "identify"]]);
  byText(tree, "Already signed in? Detect account").props.onClick();
  assert.deepEqual(calls.at(-1), ["setAddStage", "identify"]);
});

test("step 1 with saved accounts signs in to another account through begin_add", () => {
  const { tree, calls } = render({ data: { accounts: [{ id: "a" }] } });
  assert.match(text(tree), /Add another account/);
  assert.match(text(tree), /opens on the sign-in screen/);
  byText(tree, "Sign in to another account").props.onClick();
  assert.deepEqual(calls[1], ["invoke", "begin_add"]);
});

test("step 2 waiting shows live status, the Stay signed in hint and recovery actions", () => {
  for (const [reason, heading, status] of [["noClient", "Open Riot Client", "Looking for Riot Client…"], ["signingIn", "Sign in inside Riot Client", "Watching for your sign-in…"]]) {
    const { tree, calls } = render({ addStage: "identify", detect: { phase: "waiting", reason } });
    assert.deepEqual(stepStates(tree), ["is-complete", "is-active", "is-upcoming"]);
    assert.equal(nodes(tree).find(node => node.type === "h2").props.children, heading);
    assert.match(text(nodes(tree).find(node => node.props.role === "status")), new RegExp(status));
    assert.match(text(nodes(tree).find(node => node.props.className === "add-hint")), /Sign out in Riot Client/);
    byText(tree, "Open Riot Client again").props.onClick();
    assert.deepEqual(calls.slice(0, 2), [["action", "launch"], ["invoke", "open_riot"]]);
    byText(tree, "Back to step 1").props.onClick();
    assert.deepEqual(calls.at(-1), ["setAddStage", "signIn"]);
  }
});

test("step 2 failed offers try again and back", () => {
  const { tree, calls } = render({ addStage: "identify", detect: { phase: "failed" } });
  assert.deepEqual(stepStates(tree), ["is-complete", "is-active", "is-upcoming"]);
  assert.match(text(tree), /couldn't find a saved login yet/);
  byText(tree, "Try again").props.onClick();
  assert.deepEqual(calls, [["setError", null], ["setDetectRound", 2]]);
  byText(tree, "Back to step 1").props.onClick();
  assert.deepEqual(calls.at(-1), ["setAddStage", "signIn"]);
});

test("step 3 saves a new account, updates a saved one and blocks a conflicting one", () => {
  const fresh = render({ addStage: "identify", detect: { phase: "found", identity, savedAccountId: null } });
  assert.deepEqual(stepStates(fresh.tree), ["is-complete", "is-complete", "is-active"]);
  assert.equal(nodes(fresh.tree).find(node => node.type === "IdentityCard").props.identity, identity);
  byText(fresh.tree, "Save account").props.onClick();
  assert.deepEqual(fresh.calls, [["saveDetected", "save"], ["navigate", "accounts"]]);
  byText(fresh.tree, "Use a different account").props.onClick();
  assert.deepEqual(fresh.calls.at(-1), ["setAddStage", "signIn"]);

  const saved = render({ addStage: "identify", detect: { phase: "found", identity, savedAccountId: "a" } });
  byText(saved.tree, "Update saved account").props.onClick();
  assert.deepEqual(saved.calls, [["saveDetected", "update"], ["navigate", "accounts"]]);

  const conflict = render({ addStage: "identify", detect: { phase: "found", identity, savedAccountId: null }, conflictingSavedAccount: { id: "b" } });
  assert.match(text(conflict.tree), /already saved differently/);
  assert.equal(byText(conflict.tree, "Save account"), undefined);
  byText(conflict.tree, "Back to accounts").props.onClick();
  assert.deepEqual(conflict.calls, [["navigate", "accounts"]]);
});

test("the guide shows both bundled screenshots, rings the checkbox until the account is found", () => {
  const waiting = render({ addStage: "identify", detect: { phase: "waiting", reason: "signingIn" } }).tree;
  const images = nodes(waiting).filter(node => node.type === "img");
  assert.deepEqual(images.map(node => node.props.src), ["riot-signin.png", "stay-signed-in.png"]);
  assert.ok(images.every(node => node.props.alt && node.props.width && node.props.height));
  assert.equal(nodes(waiting).filter(node => node.props.className === "add-guide-ring").length, 1);
  assert.match(text(waiting), /Check this box/);

  const found = render({ addStage: "identify", detect: { phase: "found", identity, savedAccountId: null } }).tree;
  assert.equal(nodes(found).find(node => node.type === "aside").props.className, "add-guide is-done");
  assert.equal(nodes(found).filter(node => node.props.className === "add-guide-ring").length, 0);
});

test("copy has no middle dots or em dashes", () => {
  const source = readFileSync(new URL("../app/AddAccountFlow.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /[·—]/);
});
