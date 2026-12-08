import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cloneElement, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const transpile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

const memoryStorage = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: i => [...map.keys()][i] ?? null,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    entries: () => Object.fromEntries(map),
  };
};
const broken = { get length() { throw new Error("blocked"); }, key() { throw new Error("blocked"); }, getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };

// The page's window: its localStorage, and the listeners the module registers.
const listeners = {};
const events = [];
globalThis.window = {
  localStorage: memoryStorage(),
  addEventListener: (type, fn) => { listeners[type] = fn; },
  removeEventListener: () => {},
  dispatchEvent: event => { events.push(event); return true; },
};

// Radix stand-ins: the root renders its card only while open, and records what each part was given.
const seen = {};
const Popover = {
  Root: props => { seen.root = props; return props.open ? props.children : props.children[0]; },
  Anchor: ({ asChild, children, ...props }) => { seen.anchor = props; return cloneElement(children, props); },
  Portal: ({ children }) => children,
  Content: ({ children, className, side, ...props }) => { seen.content = { side, ...props }; seen.card = children; return createElement("div", { className, "data-side": side }, children); },
  Arrow: ({ className }) => createElement("svg", { className }),
};
const Puffball = props => { seen.puffball = props; return createElement("span", { "data-puffball": props.state }); };

const exports = {};
const stubs = { "radix-ui": { Popover }, "./Puffball": { Puffball }, "../../onboarding/onboardingModel": { RUN_EVENT: "swapper:run-onboarding" } };
new Function("require", "exports", transpile("./ui/PuffballHint.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
const { PuffballHint, isHintDismissed, dismissHint, resetHints } = exports;

const render = (props = {}) => renderToStaticMarkup(createElement(PuffballHint, {
  id: "demo", active: true, title: "Default game on swap", body: "Pick a game icon.", ...props,
}, createElement("div", { className: "target" }, "icons")));

test("storage helpers keep one flag per hint under swapper.hint.", () => {
  const storage = memoryStorage({ other: "x" });
  assert.equal(isHintDismissed("a", storage), false);
  dismissHint("a", storage);
  dismissHint("b", storage);
  assert.equal(isHintDismissed("a", storage), true);
  assert.deepEqual(storage.entries(), { other: "x", "swapper.hint.a": "1", "swapper.hint.b": "1" });
  resetHints(storage);
  assert.deepEqual(storage.entries(), { other: "x" }, "reset only clears hints");
  assert.equal(isHintDismissed("a", storage), false);
});

test("storage helpers survive blocked or missing storage", () => {
  assert.equal(isHintDismissed("a", broken), false);
  assert.doesNotThrow(() => dismissHint("a", broken));
  assert.doesNotThrow(() => resetHints(broken));
  assert.equal(isHintDismissed("a", null), false);
});

test("helpers tell mounted hints what changed", () => {
  events.length = 0;
  const storage = memoryStorage();
  dismissHint("a", storage);
  resetHints(storage);
  assert.deepEqual(events.map(e => e.detail), ["a", null]);
});

test("running setup again brings every hint back", () => {
  window.localStorage.setItem("swapper.hint.demo", "1");
  listeners["swapper:run-onboarding"]();
  assert.equal(window.localStorage.getItem("swapper.hint.demo"), null);
});

test("an unseen, active hint spotlights the target and shows Puffball's card", () => {
  const html = render();
  assert.match(html, /<div class="target" data-puffball-spotlight="true">icons<\/div>/);
  assert.match(html, /class="puffball-hint" data-side="top"/);
  assert.match(html, /<strong id="puffball-hint-demo">Default game on swap<\/strong><p>Pick a game icon\.<\/p>/);
  assert.match(html, /<button type="button" class="puffball-hint-dismiss">Got it<\/button>/);
  assert.match(html, /class="puffball-hint-arrow"/);
  assert.equal(seen.root.modal, false, "never blocks the page");
  assert.equal(seen.puffball.size, 60);
  assert.ok(seen.puffball.gazeTarget.y > 0.5, "Puffball looks down at the target below the card");
  for (const handler of ["onOpenAutoFocus", "onInteractOutside", "onFocusOutside"]) {
    let prevented = false;
    seen.content[handler]({ preventDefault: () => { prevented = true; } });
    assert.ok(prevented, `${handler} is prevented`);
  }
  render({ side: "bottom" });
  assert.ok(seen.puffball.gazeTarget.y < -0.5, "below the target, Puffball looks up");
});

test("inactive or dismissed hints render only the target", () => {
  for (const html of [render({ active: false }), (window.localStorage.setItem("swapper.hint.demo", "1"), render())]) {
    assert.equal(html, '<div class="target">icons</div>');
  }
  window.localStorage.removeItem("swapper.hint.demo");
});

test("Got it, Escape and using the target each dismiss for good", () => {
  const find = (node, match) => !node || typeof node !== "object" ? null : Array.isArray(node) ? node.map(n => find(n, match)).find(Boolean) ?? null
    : match(node) ? node : find(node.props?.children, match);
  const dismissals = {
    "Got it": () => find(seen.card, n => n.props?.className === "puffball-hint-dismiss").props.onClick(),
    Escape: () => seen.root.onOpenChange(false),
    target: () => seen.anchor.onClick(),
  };
  for (const [name, dismiss] of Object.entries(dismissals)) {
    window.localStorage.removeItem("swapper.hint.demo");
    render();
    dismiss();
    assert.equal(window.localStorage.getItem("swapper.hint.demo"), "1", name);
    assert.equal(render(), '<div class="target">icons</div>', `${name}: stays dismissed`);
  }
});
