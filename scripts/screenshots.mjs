// Regenerates docs/screenshots/*.png from the dev-only preview pages (Tauri IPC mocked, invented data).
//   node scripts/screenshots.mjs [--only=<regex on file name>] [--changed] [--check]
// --changed retakes only scenes whose PNGs, scene code or source dependencies changed.
// --check reports stale scenes without starting Vite or a browser (exit code 1 when stale).
// Needs Node 22+, Edge or Chrome (E2E_BROWSER overrides), and network for Data Dragon art.
// Reuses the e2e harness; app code is untouched.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Cdp, Page, poll } from "../tests/e2e/harness.mjs";
import { placeholder } from "../tests/e2e/assets.mjs";
import { scenes } from "./screenshot-scenes.mjs";
import { collectDeps, hashFile, mergeManifest, sceneEntry, sceneKey, staleReasons } from "./screenshot-manifest.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
// A mistyped filter ("--only X") would otherwise retake every scene.
const unknown = process.argv.slice(2).filter(a => !/^--(only|out|scale)=./.test(a) && !["--changed", "--check"].includes(a));
if (unknown.length) {
  console.error(`Unknown arguments: ${unknown.join(" ")}. Use --only=<regex>, --out=<folder>, --scale=<n>, --changed or --check.`);
  process.exit(2);
}
const arg = name => process.argv.slice(2).find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
// --out=DIR and --scale=N capture hi-res stills elsewhere (e.g. for a video) without touching the docs set.
const out = path.resolve(root, arg("out") ?? "docs/screenshots");
const scale = Number(arg("scale") ?? 1);
const onlyArg = process.argv.slice(2).find(arg => arg.startsWith("--only="));
const only = onlyArg ? new RegExp(onlyArg.slice(7)) : null;
const changedOnly = process.argv.includes("--changed");
const check = process.argv.includes("--check");
const manifestPath = path.join(out, "manifest.json");
const toolDeps = ["scripts/screenshot-scenes.mjs", "scripts/screenshots.mjs"];
const children = [];
let profile;

function launch(command, args) {
  const child = spawn(command, args, { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", value => { child.output = (child.output + value).slice(-3000); });
  children.push(child);
  return child;
}

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function cleanup() {
  for (const child of children.toReversed()) {
    if (child.pid && child.exitCode === null) {
      const killer = process.platform === "win32" ? spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }) : null;
      if (killer) await once(killer, "exit"); else child.kill("SIGKILL");
    }
  }
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {});
}

function readManifest() {
  let raw;
  try {
    raw = readFileSync(manifestPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, scenes: {} };
    throw error;
  }
  const parsed = JSON.parse(raw);
  return parsed?.version === 1 && parsed.scenes ? parsed : { version: 1, scenes: {} };
}

function sceneReasons(scene, entry) {
  const missingPngs = scene.files.filter(name => !existsSync(path.join(out, `${name}.png`)));
  const depHashes = {};
  if (entry?.deps) {
    for (const file of Object.keys(entry.deps)) {
      const full = path.join(root, file);
      depHashes[file] = existsSync(full) ? hashFile(full) : null;
    }
  }
  return staleReasons({ entry, missingPngs, depHashes });
}

async function writeManifest(manifest) {
  await mkdir(out, { recursive: true });
  const temporary = `${manifestPath}.tmp`;
  await writeFile(temporary, JSON.stringify(manifest, null, 2) + "\n");
  await rename(temporary, manifestPath);
}

function gitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

async function main() {
  const manifest = readManifest();
  if (check) {
    let stale = 0;
    let total = 0;
    for (const scene of scenes) {
      if (only && !scene.files.some(name => only.test(name))) continue;
      total++;
      const reasons = sceneReasons(scene, manifest.scenes[sceneKey(scene)]);
      if (!reasons.length) continue;
      stale++;
      console.log(`${scene.files.join(", ")}: ${reasons.join(", ")}`);
    }
    console.log(`${stale} stale, ${total - stale} fresh`);
    if (stale) process.exitCode = 1;
    return;
  }
  const selected = [];
  let skipped = 0;
  for (const scene of scenes) {
    if (only && !scene.files.some(name => only.test(name))) continue;
    if (changedOnly && sceneReasons(scene, manifest.scenes[sceneKey(scene)]).length === 0) {
      skipped++;
      continue;
    }
    selected.push(scene);
  }
  if (changedOnly) console.log(`skipped ${skipped} unchanged scene(s)`);
  if (!selected.length) {
    if (changedOnly) await writeManifest(mergeManifest(manifest, {}, scenes.map(sceneKey)));
    return;
  }

  const executable = [process.env.E2E_BROWSER,
    process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe"),
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
    "/usr/bin/microsoft-edge", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(existsSync);
  if (!executable) throw new Error("Edge/Chrome not found. Set E2E_BROWSER.");
  profile = await mkdtemp(path.join(tmpdir(), "swapper-shots-profile-"));
  await mkdir(out, { recursive: true });

  const vitePort = await freePort();
  const origin = `http://127.0.0.1:${vitePort}`;
  const vite = launch(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"]);
  await poll("Vite startup", async () => {
    if (vite.exitCode !== null) throw new Error(vite.output);
    return (await fetch(origin + "/src/full-app/full-app-preview.html", { signal: AbortSignal.timeout(800) })).ok;
  }, 20_000);

  const debugPort = await freePort();
  launch(executable, ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--disable-sync", "--disable-gpu",
    "--hide-scrollbars", "--disable-site-isolation-trials", `--remote-debugging-port=${debugPort}`, "about:blank"]);
  const endpoint = `http://127.0.0.1:${debugPort}`;
  const version = await poll("browser startup", async () => (await fetch(endpoint + "/json/version", { signal: AbortSignal.timeout(500) })).json(), 10_000);
  const browser = await Cdp.connect(version.webSocketDebuggerUrl);
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const targets = await (await fetch(endpoint + "/json/list")).json();
  const cdp = await Cdp.connect(targets.find(target => target.id === targetId).webSocketDebuggerUrl);
  const page = new Page(cdp);

  const cdragonUp = await fetch("https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/emerald.svg", { signal: AbortSignal.timeout(6000) }).then(r => r.ok, () => false);
  if (!cdragonUp) console.warn("raw.communitydragon.org unreachable: rank crests and role icons use a placeholder");
  // YouTube is never contacted: thumbnails become a flat placeholder, embeds an empty dark frame.
  cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
    const { hostname, pathname } = new URL(request.url);
    const fulfill = (type, body) => cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: type }], body: Buffer.from(body).toString("base64") });
    // The phone remote asks its PC for champion icons; point them at Data Dragon.
    const iconId = hostname === "127.0.0.1" && pathname.match(/^\/api\/champion\/icon\/(\d+)$/)?.[1];
    const task = iconId ? cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 302, responseHeaders: [{ name: "Location", value: `https://cdn.communitydragon.org/latest/champion/${iconId}/square` }] })
      : hostname === "i.ytimg.com" ? fulfill("image/svg+xml", placeholder)
      : /youtube(-nocookie)?\.com$/.test(hostname) ? fulfill("text/html", "<body style='margin:0;background:#111'>")
      // raw.communitydragon.org (rank crests, role icons) is unreachable from some networks and stalls font loading;
      // when the probe below failed, serve the neutral placeholder instead of a broken image.
      : hostname === "raw.communitydragon.org" && !cdragonUp ? fulfill("image/svg+xml", placeholder)
      : cdp.send("Fetch.continueRequest", { requestId });
    task.catch(() => {});
  });
  for (const method of ["Page.enable", "Runtime.enable", "Network.enable"]) await cdp.send(method);
  // First-run tips (PuffballHint) would cover the title bar in every shot; mark them dismissed before each page loads.
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const id of ["titlebar-client-dock", "accounts-launch-target"]) localStorage.setItem("swapper.hint." + id, "1");` });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] });
  let recording = null;
  cdp.on("Network.requestWillBeSent", ({ request }) => { if (recording) recording.add(request.url); });

  const ctx = {
    page, cdp, origin,
    async viewport(width, height) { await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false }); },
    async go(url, selector) {
      const result = await cdp.send("Page.navigate", { url: origin + url });
      if (result.errorText) throw new Error(result.errorText);
      // A cold Vite transform of the whole app can take tens of seconds on the first page.
      await poll(selector, () => page.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), 90_000, 250);
    },
    async shot(name) {
      // Let fonts, web art and entrance animations finish; images that never load do not block.
      await cdp.send("Runtime.evaluate", { awaitPromise: true, expression: `(async () => {
        await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 5000))]);
        await Promise.race([Promise.all([...document.images].map(i => i.complete || new Promise(r => { i.onload = i.onerror = r; }))), new Promise(r => setTimeout(r, 6000))]);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()` }, 30_000);
      await new Promise(r => setTimeout(r, 400));
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, 15_000);
      await writeFile(path.join(out, `${name}.png`), Buffer.from(data, "base64"));
      console.log(`  saved ${name}.png`);
    },
    key: async (name, code, modifiers = 0) => {
      for (const type of ["keyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code, modifiers });
      await page.settle();
    },
    nav: async label => {
      const footer = label === "Accounts" || label === "Settings";
      const selector = footer ? ".sidebar-foot button" : `nav[aria-label$=" pages"] button[aria-label="${label}"]`;
      await page.click(selector, footer ? label : null);
      await page.text('.sidebar [aria-current="page"]', label);
    },
  };

  // Warm Vite's transform cache so the first scene is not starved.
  await ctx.go("/src/full-app/full-app-preview.html", ".match-row").catch(() => {});

  const failures = [];
  const updates = {};
  const commit = gitCommit();
  for (const scene of selected) {
    console.log(`> ${scene.files.join(", ")}`);
    recording = new Set();
    try {
      await scene.run(ctx);
      const deps = collectDeps(recording, { origin, root, extra: toolDeps });
      const depHashes = Object.fromEntries(deps.map(file => [file, hashFile(path.join(root, file))]));
      updates[sceneKey(scene)] = sceneEntry(scene, depHashes, { commit, at: new Date().toISOString() });
    } catch (error) {
      failures.push({ files: scene.files, error: error.message });
      updates[sceneKey(scene)] = null;
      console.error(`  FAILED: ${error.message}`);
    } finally {
      recording = null;
    }
  }
  const merged = mergeManifest(manifest, updates, scenes.map(sceneKey));
  await writeManifest(merged);
  cdp.close(); browser.close();
  if (failures.length) { console.error(`\n${failures.length} scene(s) failed:`); for (const f of failures) console.error(` - ${f.files.join(", ")}: ${f.error}`); process.exitCode = 1; }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(cleanup);
