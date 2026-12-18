import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  collectDeps,
  expandCssDeps,
  hashBuffer,
  hashFile,
  mergeManifest,
  normaliseCrlf,
  parseCssImports,
  sceneEntry,
  sceneKey,
  staleReasons,
  urlToRepoPath,
} from "./screenshot-manifest.mjs";

const origin = "http://127.0.0.1:5173";
const root = path.resolve("repo-root");
const rel = file => path.relative(root, file).replace(/\\/g, "/");
const fsUrl = value => `${origin}/@fs/${value.replace(/\\/g, "/")}`;

test("normaliseCrlf turns CRLF into LF and leaves other bytes alone", () => {
  const crlf = Buffer.from("one\r\ntwo\r\nthree", "utf8");
  const lf = Buffer.from("one\ntwo\nthree", "utf8");
  assert.deepEqual(normaliseCrlf(crlf), lf);
  assert.deepEqual(normaliseCrlf(Buffer.from("a\rb")), Buffer.from("a\rb"));
  assert.equal(hashBuffer(crlf), hashBuffer(lf));
  assert.equal(hashBuffer(lf), createHash("sha1").update(lf).digest("hex"));
});

test("hashFile hashes file contents with LF normalisation", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "swapper-manifest-"));
  try {
    const crlf = path.join(dir, "crlf.ts");
    const lf = path.join(dir, "lf.ts");
    writeFileSync(crlf, "const a = 1;\r\nconst b = 2;\r\n");
    writeFileSync(lf, "const a = 1;\nconst b = 2;\n");
    assert.equal(hashFile(crlf), hashFile(lf));
    assert.equal(hashFile(lf), hashBuffer(readFileSync(lf)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urlToRepoPath maps Vite module URLs to existing repo paths", () => {
  const exists = () => true;
  assert.equal(urlToRepoPath(`${origin}/src/full-app/SettingsPage.tsx?t=123&import`, { origin, root, exists }), "src/full-app/SettingsPage.tsx");
  assert.equal(urlToRepoPath(`${origin}/src/full-app/ui/Button.tsx?used`, { origin, root, exists }), "src/full-app/ui/Button.tsx");
  assert.equal(urlToRepoPath(fsUrl(path.join(root, "src", "full-app", "A.tsx")) + "?v=1", { origin, root, exists }), "src/full-app/A.tsx");
  assert.equal(urlToRepoPath(`${origin}/remote.html`, { origin, root, exists }), "remote.html");
  assert.equal(urlToRepoPath("https://cdn.example.com/src/full-app/A.tsx", { origin, root, exists }), null);
  assert.equal(urlToRepoPath(`${origin}/@vite/client`, { origin, root, exists }), null);
  assert.equal(urlToRepoPath(`${origin}/@react-refresh`, { origin, root, exists }), null);
  assert.equal(urlToRepoPath(fsUrl(path.join(root, "node_modules", "pkg", "index.js")), { origin, root, exists }), null);
  assert.equal(urlToRepoPath(fsUrl(path.resolve("..", "outside", "x.ts")), { origin, root, exists }), null);
  assert.equal(urlToRepoPath(`${origin}/favicon.ico`, { origin, root, exists: () => false }), null);
});

test("urlToRepoPath resolves public files through Vite's public dir", () => {
  const files = new Set(["public/tft-sources/bamboo.png", "src/theme.css"]);
  const exists = file => files.has(rel(file));
  assert.equal(urlToRepoPath(`${origin}/tft-sources/bamboo.png`, { origin, root, exists }), "public/tft-sources/bamboo.png");
  assert.equal(urlToRepoPath(`${origin}/src/theme.css`, { origin, root, exists }), "src/theme.css");
  assert.equal(urlToRepoPath(`${origin}/missing.png`, { origin, root, exists }), null);
});

test("collectDeps keeps existing repo files, deduplicates, sorts and adds extra files", () => {
  const files = new Set(["src/a.tsx", "src/b.tsx", "src/full-app/c.tsx", "scripts/screenshots.mjs"]);
  const exists = file => files.has(rel(file));
  const urls = [
    `${origin}/src/b.tsx?t=1`,
    `${origin}/src/a.tsx?import`,
    `${origin}/src/a.tsx?t=2`,
    `${origin}/src/missing.tsx`,
    `${origin}/node_modules/pkg/index.js`,
    fsUrl(path.join(root, "src", "full-app", "c.tsx")),
  ];
  assert.deepEqual(
    collectDeps(urls, { origin, root, exists, read: () => "", extra: ["scripts/screenshots.mjs", "scripts/missing.mjs"] }),
    ["scripts/screenshots.mjs", "src/a.tsx", "src/b.tsx", "src/full-app/c.tsx"],
  );
});

test("parseCssImports reads quoted and url imports and skips comments", () => {
  const css = `
    /* @import "ignored.css"; */
    @import "./theme.css";
    @import '/src/base.css';
    @import url("a.css");
    @import url('b.css');
    @import url(c.css) screen;
  `;
  assert.deepEqual(parseCssImports(css), ["./theme.css", "/src/base.css", "a.css", "b.css", "c.css"]);
});

test("expandCssDeps follows relative and /src imports recursively with a cycle guard", () => {
  const cssFiles = {
    "src/app.css": '@import "./theme.css";\n@import "/src/shared.css";\n@import "pkg/style.css";\n@import url("https://example.com/x.css");\n@import "../../../outside.css";',
    "src/theme.css": '@import "./base.css";',
    "src/base.css": '@import "./app.css";',
    "src/shared.css": '@import url("./nested.css");',
    "src/nested.css": "body {}",
  };
  const exists = file => Object.hasOwn(cssFiles, rel(file));
  const read = file => cssFiles[rel(file)];
  assert.deepEqual(
    expandCssDeps(["src/app.css"], { root, exists, read }),
    ["src/app.css", "src/base.css", "src/nested.css", "src/shared.css", "src/theme.css"],
  );
});

test("sceneKey and sceneEntry describe a scene", () => {
  const scene = {
    files: ["settings-general", "settings-runes"],
    async run(ctx) { return ctx; },
  };
  assert.equal(sceneKey(scene), "settings-general,settings-runes");
  const entry = sceneEntry(scene, { "src/z.ts": "2", "src/a.ts": "1" }, { commit: "abc123", at: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(entry, {
    files: ["settings-general", "settings-runes"],
    deps: { "src/a.ts": "1", "src/z.ts": "2" },
    commit: "abc123",
    at: "2026-01-01T00:00:00.000Z",
  });
});

test("staleReasons reports new, missing png and dep changes", () => {
  const scene = { files: ["a"], async run() {} };
  const entry = sceneEntry(scene, { "src/a.ts": "hash-a", "src/b.ts": "hash-b" }, { commit: "c", at: "t" });
  assert.deepEqual(staleReasons({ entry: undefined }), ["new"]);
  assert.deepEqual(staleReasons({
    entry,
    missingPngs: ["a"],
    depHashes: { "src/a.ts": "hash-a", "src/b.ts": "hash-b" },
  }), ["missing png"]);
  assert.deepEqual(staleReasons({
    entry,
    depHashes: { "src/a.ts": "other", "src/b.ts": null },
  }), ["src/a.ts changed", "src/b.ts deleted"]);
  assert.deepEqual(staleReasons({
    entry,
    depHashes: { "src/a.ts": "hash-a", "src/b.ts": "hash-b" },
  }), []);
});

test("mergeManifest keeps valid existing entries, drops obsolete scenes, applies updates and deletions", () => {
  const existing = {
    version: 1,
    scenes: {
      keep: { scene: "old-keep" },
      replace: { scene: "old-replace" },
      removed: { scene: "gone" },
      failed: { scene: "old-failed" },
    },
  };
  const merged = mergeManifest(
    existing,
    { replace: { scene: "new-replace" }, added: { scene: "new-added" }, failed: null },
    ["keep", "replace", "added", "failed"],
  );
  assert.deepEqual(merged, {
    version: 1,
    scenes: {
      keep: { scene: "old-keep" },
      replace: { scene: "new-replace" },
      added: { scene: "new-added" },
    },
  });
  assert.deepEqual(Object.keys(existing.scenes), ["keep", "replace", "removed", "failed"]);
  assert.deepEqual(mergeManifest(null, { added: { scene: "x" } }, ["added"]), {
    version: 1,
    scenes: { added: { scene: "x" } },
  });
});
