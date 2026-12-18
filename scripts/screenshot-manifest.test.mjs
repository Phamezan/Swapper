import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  collectDeps,
  hashBuffer,
  hashFile,
  hashScene,
  mergeManifest,
  normaliseCrlf,
  sceneEntry,
  sceneKey,
  staleReasons,
  urlToRepoPath,
} from "./screenshot-manifest.mjs";

const origin = "http://127.0.0.1:5173";
const root = path.resolve("repo-root");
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

test("urlToRepoPath maps Vite module URLs to repo paths", () => {
  assert.equal(urlToRepoPath(`${origin}/src/full-app/SettingsPage.tsx?t=123&import`, { origin, root }), "src/full-app/SettingsPage.tsx");
  assert.equal(urlToRepoPath(`${origin}/src/full-app/ui/Button.tsx?used`, { origin, root }), "src/full-app/ui/Button.tsx");
  assert.equal(urlToRepoPath(fsUrl(path.join(root, "src", "full-app", "A.tsx")) + "?v=1", { origin, root }), "src/full-app/A.tsx");
  assert.equal(urlToRepoPath("https://cdn.example.com/src/full-app/A.tsx", { origin, root }), null);
  assert.equal(urlToRepoPath(`${origin}/@vite/client`, { origin, root }), null);
  assert.equal(urlToRepoPath(`${origin}/@react-refresh`, { origin, root }), null);
  assert.equal(urlToRepoPath(fsUrl(path.join(root, "node_modules", "pkg", "index.js")), { origin, root }), null);
  assert.equal(urlToRepoPath(fsUrl(path.resolve("..", "outside", "x.ts")), { origin, root }), null);
  assert.equal(urlToRepoPath(`${origin}/src/full-app/`, { origin, root }), "src/full-app/");
});

test("collectDeps keeps existing repo files, deduplicates and sorts", () => {
  const urls = [
    `${origin}/src/b.tsx?t=1`,
    `${origin}/src/a.tsx?import`,
    `${origin}/src/a.tsx?t=2`,
    `${origin}/src/missing.tsx`,
    `${origin}/node_modules/pkg/index.js`,
    fsUrl(path.join(root, "src", "full-app", "c.tsx")),
  ];
  const exists = file => ["src/a.tsx", "src/b.tsx", "src/full-app/c.tsx"].includes(path.relative(root, file).replace(/\\/g, "/"));
  assert.deepEqual(collectDeps(urls, { origin, root, exists }), ["src/a.tsx", "src/b.tsx", "src/full-app/c.tsx"]);
});

test("sceneKey, sceneEntry and hashScene describe a scene", () => {
  const scene = {
    files: ["settings-general", "settings-runes"],
    async run(ctx) { return ctx; },
  };
  assert.equal(sceneKey(scene), "settings-general,settings-runes");
  assert.equal(hashScene(scene), createHash("sha1").update(scene.run.toString()).digest("hex"));
  const entry = sceneEntry(scene, { "src/z.ts": "2", "src/a.ts": "1" }, { commit: "abc123", at: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(entry, {
    files: ["settings-general", "settings-runes"],
    deps: { "src/a.ts": "1", "src/z.ts": "2" },
    scene: hashScene(scene),
    commit: "abc123",
    at: "2026-01-01T00:00:00.000Z",
  });
});

test("staleReasons reports new, missing png, scene change and dep changes", () => {
  const scene = { files: ["a"], async run() {} };
  const entry = sceneEntry(scene, { "src/a.ts": "hash-a", "src/b.ts": "hash-b" }, { commit: "c", at: "t" });
  assert.deepEqual(staleReasons({ entry: undefined, scene }), ["new"]);
  assert.deepEqual(staleReasons({
    entry,
    scene,
    missingPngs: ["a"],
    depHashes: { "src/a.ts": "hash-a", "src/b.ts": "hash-b" },
  }), ["missing png"]);
  const changedScene = { files: ["a"], async run() { return 1; } };
  assert.deepEqual(staleReasons({
    entry,
    scene: changedScene,
    depHashes: { "src/a.ts": "hash-a", "src/b.ts": "hash-b" },
  }), ["scene changed"]);
  assert.deepEqual(staleReasons({
    entry,
    scene,
    depHashes: { "src/a.ts": "other", "src/b.ts": null },
  }), ["src/a.ts changed", "src/b.ts deleted"]);
  assert.deepEqual(staleReasons({
    entry,
    scene,
    depHashes: { "src/a.ts": "hash-a", "src/b.ts": "hash-b" },
  }), []);
});

test("mergeManifest keeps valid existing entries, drops obsolete scenes and applies updates", () => {
  const existing = {
    version: 1,
    scenes: {
      keep: { scene: "old-keep" },
      replace: { scene: "old-replace" },
      removed: { scene: "gone" },
    },
  };
  const merged = mergeManifest(existing, { replace: { scene: "new-replace" }, added: { scene: "new-added" } }, ["keep", "replace", "added"]);
  assert.deepEqual(merged, {
    version: 1,
    scenes: {
      keep: { scene: "old-keep" },
      replace: { scene: "new-replace" },
      added: { scene: "new-added" },
    },
  });
  assert.deepEqual(Object.keys(existing.scenes), ["keep", "replace", "removed"]);
  assert.deepEqual(mergeManifest(null, { added: { scene: "x" } }, ["added"]), {
    version: 1,
    scenes: { added: { scene: "x" } },
  });
});
