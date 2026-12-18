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

export function sceneKey(scene) {
  return scene.files.join(",");
}

function repoPathInside(relative) {
  if (!relative || path.isAbsolute(relative)) return null;
  const normalised = relative.split(path.sep).join("/");
  if (normalised === ".." || normalised.startsWith("../")) return null;
  if (normalised.split("/").includes("node_modules")) return null;
  return normalised;
}

export function urlToRepoPath(url, { origin, root, publicDir = "public", exists = existsSync }) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== new URL(origin).origin) return null;
  const pathname = decodeURIComponent(parsed.pathname);
  if (pathname.startsWith("/@vite/") || pathname.startsWith("/@react-refresh")) return null;
  const candidates = [];
  if (pathname.startsWith("/@fs/")) {
    let filePath = pathname.slice("/@fs/".length);
    if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1);
    candidates.push(repoPathInside(path.relative(path.resolve(root), path.resolve(filePath))));
  } else {
    const withoutSlash = pathname.replace(/^\/+/, "");
    candidates.push(repoPathInside(withoutSlash));
    if (withoutSlash && !withoutSlash.startsWith("src/")) {
      candidates.push(repoPathInside(path.posix.join(publicDir, withoutSlash)));
    }
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (exists(path.join(root, candidate))) return candidate;
  }
  return null;
}

export function parseCssImports(css) {
  const source = String(css).replace(/\/\*[\s\S]*?\*\//g, "");
  const imports = [];
  const pattern = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^)\s'";]+))\s*\)?/gi;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (specifier) imports.push(specifier);
  }
  return imports;
}

function cssImportPath(source, specifier) {
  const clean = specifier.trim();
  if (!clean || clean.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  const withoutQuery = clean.split(/[?#]/)[0];
  if (!withoutQuery) return null;
  let relative;
  if (withoutQuery.startsWith("/")) relative = withoutQuery.slice(1);
  else if (withoutQuery.startsWith(".")) relative = path.posix.normalize(path.posix.join(path.posix.dirname(source), withoutQuery));
  else return null;
  if (!relative || relative === ".." || relative.startsWith("../")) return null;
  if (relative.split("/").includes("node_modules")) return null;
  return relative;
}

export function expandCssDeps(deps, { root, exists = existsSync, read = file => readFileSync(file, "utf8") }) {
  const result = new Set(deps);
  const queue = [...deps].filter(file => file.endsWith(".css"));
  const seen = new Set();
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    let text;
    try {
      text = read(path.join(root, file));
    } catch {
      continue;
    }
    for (const specifier of parseCssImports(text)) {
      const relative = cssImportPath(file, specifier);
      if (!relative) continue;
      if (!exists(path.join(root, relative))) continue;
      if (!result.has(relative)) result.add(relative);
      if (relative.endsWith(".css") && !seen.has(relative)) queue.push(relative);
    }
  }
  return [...result].sort();
}

export function collectDeps(urls, { origin, root, exists = existsSync, read = file => readFileSync(file, "utf8"), extra = [] }) {
  const deps = new Set();
  for (const url of urls) {
    const relative = urlToRepoPath(url, { origin, root, exists });
    if (relative) deps.add(relative);
  }
  for (const file of extra) {
    if (exists(path.join(root, file))) deps.add(file);
  }
  return expandCssDeps([...deps], { root, exists, read });
}

export function staleReasons({ entry, missingPngs = [], depHashes = {} }) {
  if (!entry) return ["new"];
  const reasons = [];
  if (missingPngs.length) reasons.push("missing png");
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
    if (!valid.has(key)) continue;
    if (entry == null) {
      delete scenes[key];
      continue;
    }
    scenes[key] = entry;
  }
  return { version: 1, scenes };
}
