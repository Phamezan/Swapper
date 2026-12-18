import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export function normaliseCrlf(input) {
  const source = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (!source.includes(0x0d)) return source;
  const chunks = [];
  let start = 0;
  for (let i = 0; i < source.length - 1; i++) {
    if (source[i] === 0x0d && source[i + 1] === 0x0a) {
      chunks.push(source.subarray(start, i));
      chunks.push(Buffer.from([0x0a]));
      start = i + 2;
      i++;
    }
  }
  if (!chunks.length) return source;
  chunks.push(source.subarray(start));
  return Buffer.concat(chunks);
}

export function hashBuffer(input) {
  return createHash("sha1").update(normaliseCrlf(input)).digest("hex");
}

export function hashText(text) {
  return hashBuffer(Buffer.from(text, "utf8"));
}

export function hashFile(file) {
  return hashBuffer(readFileSync(file));
}

export function hashScene(scene) {
  return hashText(scene.run.toString());
}

export function sceneKey(scene) {
  return scene.files.join(",");
}

export function urlToRepoPath(url, { origin, root }) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== new URL(origin).origin) return null;
  const pathname = decodeURIComponent(parsed.pathname);
  if (pathname.startsWith("/@vite/") || pathname.startsWith("/@react-refresh")) return null;
  let relative;
  if (pathname.startsWith("/src/")) {
    relative = pathname.slice(1);
  } else if (pathname.startsWith("/@fs/")) {
    let filePath = pathname.slice("/@fs/".length);
    if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1);
    relative = path.relative(path.resolve(root), path.resolve(filePath));
  } else {
    return null;
  }
  if (!relative || path.isAbsolute(relative)) return null;
  const normalised = relative.split(path.sep).join("/");
  if (normalised === ".." || normalised.startsWith("../")) return null;
  if (normalised.split("/").includes("node_modules")) return null;
  return normalised;
}

export function collectDeps(urls, { origin, root, exists = existsSync }) {
  const deps = new Set();
  for (const url of urls) {
    const relative = urlToRepoPath(url, { origin, root });
    if (!relative) continue;
    if (!exists(path.join(root, relative))) continue;
    deps.add(relative);
  }
  return [...deps].sort();
}

export function staleReasons({ entry, scene, missingPngs = [], depHashes = {} }) {
  if (!entry) return ["new"];
  const reasons = [];
  if (missingPngs.length) reasons.push("missing png");
  if (entry.scene !== hashScene(scene)) reasons.push("scene changed");
  for (const [file, expected] of Object.entries(entry.deps ?? {})) {
    const current = depHashes[file];
    if (current == null) reasons.push(`${file} deleted`);
    else if (current !== expected) reasons.push(`${file} changed`);
  }
  return reasons;
}

export function sceneEntry(scene, depHashes, { commit, at }) {
  const deps = {};
  for (const file of Object.keys(depHashes).sort()) deps[file] = depHashes[file];
  return {
    files: [...scene.files],
    deps,
    scene: hashScene(scene),
    commit,
    at,
  };
}

export function mergeManifest(existing, updates, sceneKeys) {
  const valid = new Set(sceneKeys);
  const scenes = {};
  for (const [key, entry] of Object.entries(existing?.scenes ?? {})) {
    if (valid.has(key)) scenes[key] = entry;
  }
  for (const [key, entry] of Object.entries(updates)) {
    if (valid.has(key)) scenes[key] = entry;
  }
  return { version: 1, scenes };
}
