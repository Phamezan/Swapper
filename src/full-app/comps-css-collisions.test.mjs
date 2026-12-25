import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Guards the comps-cards bug: a class shared by accident between two of these files lets one
// stylesheet's rules (border, padding, margin, grid) leak onto the other's elements, and which
// rule wins depends on load order. Allowed list is for classes that are deliberately reused as
// a single shared component (base rule in one file, a modifier/contextual rule in another).
const FILES = ["comps.css", "comps-team.css", "combo-text.css"];
const ALLOWED_SHARED = new Set(["cp-btn", "cp-pill", "cp-rail-hero"]);
const dir = path.dirname(fileURLToPath(import.meta.url));

/** Split a selector-list string on top-level commas (not inside a pseudo-class function like :is(...)). */
function splitTopLevel(selectorList) {
  const parts = [];
  let depth = 0, current = "";
  for (const ch of selectorList) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(current); current = ""; }
    else current += ch;
  }
  parts.push(current);
  return parts;
}

/** Classes directly defined (base rule or same-element modifier, e.g. `.cp-pill.lobby`) by each file. */
function directClassDefs(css) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const byClass = new Map();
  for (const m of stripped.matchAll(/([^{}]+)\{/g)) {
    const selectorList = m[1].trim();
    if (!selectorList || selectorList.startsWith("@")) continue;
    for (const branch of splitTopLevel(selectorList)) {
      const trimmed = branch.trim();
      if (!/^(\.[\w-]+)+$/.test(trimmed)) continue; // only bare chained-class selectors, no descendants/pseudos
      // Only the first class is the subject being defined; later chained classes are modifiers
      // (e.g. `.cp-pill.lobby` extends `cp-pill`, it does not define a standalone `lobby` class).
      const subject = trimmed.match(/^\.([\w-]+)/)[1];
      if (!byClass.has(subject)) byClass.set(subject, new Set());
      byClass.get(subject).add(trimmed);
    }
  }
  return byClass;
}

test("no comps CSS class is directly defined in more than one stylesheet", () => {
  /** @type {Map<string, Set<string>>} */
  const classToFiles = new Map();
  for (const file of FILES) {
    const css = readFileSync(path.join(dir, file), "utf8");
    for (const cls of directClassDefs(css).keys()) {
      if (!classToFiles.has(cls)) classToFiles.set(cls, new Set());
      classToFiles.get(cls).add(file);
    }
  }
  const collisions = [...classToFiles.entries()]
    .filter(([cls, files]) => files.size > 1 && !ALLOWED_SHARED.has(cls))
    .map(([cls, files]) => `.${cls} in ${[...files].join(", ")}`);
  assert.deepEqual(collisions, [], `class(es) defined in more than one comps stylesheet: ${collisions.join("; ")}`);
});

test("mutation check: a reintroduced collision is caught, a modifier or descendant rule is not", () => {
  const byClass = directClassDefs(".cp-roster { display: flex; }\n.cp-roster.wide { gap: 4px; }");
  assert.ok(byClass.has("cp-roster"));
  assert.equal(byClass.has("wide"), false); // `.cp-roster.wide` is a modifier of cp-roster, not a standalone `wide` class
  // a descendant rule must not count as a direct definition
  const descendantOnly = directClassDefs(".cp-tools em { color: red; }");
  assert.equal(descendantOnly.has("cp-tools"), false);
});

test("Comps does not define the palette footer or split layout classes", () => {
  const comps = directClassDefs(readFileSync(path.join(dir, "comps.css"), "utf8"));
  const palette = directClassDefs(readFileSync(path.join(dir, "palette/palette.css"), "utf8"));
  for (const name of ["cp-foot", "cp-split"]) {
    assert.ok(palette.has(name));
    assert.equal(comps.has(name), false);
  }
});
