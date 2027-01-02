import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowance, Cdp, horizontalOverflow, Page, poll } from "./harness.mjs";
import { placeholder, runes } from "./assets.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const started = performance.now();
const capture = process.argv.includes("--screenshots");
const matchArg = process.argv.slice(2).find(arg => arg.startsWith("--match="));
const match = matchArg ? new RegExp(matchArg.slice("--match=".length)) : null;
// The suite runs in groups side by side, each in its own browser. A group starts at one of these
// checks and runs to the next, so each must open its own page. About 100 s each on a GitHub runner.
const GROUP_STARTS = [
  "Dashboard preview",
  "Matchups champion grid fills the page at desktop widths",
  "Location history supports compact buttons and Alt left/right",
  "Palette League review fixes: invalid hides answer, raw # search, lane wait/retry, footer source, picker keys, unavailable, no decorative fetch, 900px size",
  "A real draft closes the simulator",
  "Comps filter shows one section at a time and persists across a comp",
];
const LAST_CHECK = "No late page or console errors";
const groupArg = process.argv.slice(2).find(arg => arg.startsWith("--group="));
const group = groupArg ? Number(groupArg.slice("--group=".length)) : null;
assert.ok(group === null || GROUP_STARTS[group - 1], `--group must be 1 to ${GROUP_STARTS.length}`);
assert.ok(!match || group === null, "Use --match or --group, not both");
// CI starts one job per group, so a group added here without a job would never run.
assert.equal(Number(process.env.E2E_GROUPS ?? GROUP_STARTS.length), GROUP_STARTS.length, "ci.yml must list every e2e group");
const runsAll = !match && group === null;
// Each browser keeps about three cores busy; more at once makes checks time out.
const PARALLEL_GROUPS = Math.max(1, Math.min(GROUP_STARTS.length, Math.floor(availableParallelism() / 4)));
let currentGroup = 0;
const unknown = process.argv.slice(2).filter(arg => arg !== "--screenshots" && arg !== matchArg && arg !== groupArg);
assert.equal(unknown.length, 0, `Unknown arguments: ${unknown.join(" ")}`);
assert.ok(Number(process.versions.node.split(".")[0]) >= 22 && typeof WebSocket === "function", "Use Node 22+ with built-in WebSocket");
const processes = [];
const connections = [];
const results = [];
const issues = [];
const allowed = new Map();
let issueIndex = 0;
let profile, screenshots, origin, browser, page, cleanupPromise;
let current = "startup";

function launch(command, args, env = {}) {
  const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", value => { child.output = (child.output + value).slice(-5000); });
  child.on("error", error => { child.launchError = error; });
  processes.push(child);
  return child;
}

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function getJson(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(700) });
  assert.ok(response.ok, `${url}: HTTP ${response.status}`);
  return response.json();
}

async function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    // Only our recorded PID and its children; never use an image-name kill.
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    await once(killer, "exit");
  } else {
    child.kill("SIGTERM");
    await poll(`PID ${child.pid} exit`, () => child.exitCode !== null || child.signalCode !== null, 1500)
      .catch(() => { child.kill("SIGKILL"); });
  }
}

function cleanup() {
  return cleanupPromise ??= (async () => {
    for (const connection of connections) connection.close();
    for (const child of processes.toReversed()) await stop(child);
    if (profile) {
      assert.equal(path.dirname(profile), path.resolve(tmpdir()));
      assert.ok(path.basename(profile).startsWith("swapper-e2e-profile-"));
      await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    }
  })();
}

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  void cleanup().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
});
// GitHub runners are about half as fast as a desktop.
const SUITE_TIMEOUT_MS = process.env.CI ? 900_000 : 310_000;
let timedOut = false;
const cap = new AbortController();
const watchdog = runsAll ? null : setTimeout(() => {
  timedOut = true;
  cap.abort();
  console.error(`TIMEOUT suite exceeded ${Math.round(SUITE_TIMEOUT_MS / 1000)} seconds during ${current}`);
  for (const connection of connections) connection.close();
}, SUITE_TIMEOUT_MS);

async function audit() {
  await page.settle();
  const errors = [];
  for (const issue of issues.slice(issueIndex)) {
    const reason = allowance(issue);
    if (reason) allowed.set(reason, (allowed.get(reason) ?? 0) + 1);
    else errors.push(`${issue.kind} (${issue.page}): ${issue.text ?? `${issue.url} HTTP ${issue.status}`}`);
  }
  issueIndex = issues.length;
  errors.push(...await page.evaluate(`(${horizontalOverflow.toString()})()`));
  assert.ok(errors.length === 0, errors.join("\n"));
}

async function screenshot(name, width = 1280, height = 820) {
  if (!capture) return;
  await page.cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await page.settle();
  const { data } = await page.cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const filename = `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${width}x${height}.png`;
  await writeFile(path.join(screenshots, filename), Buffer.from(data, "base64"));
}

async function check(name, work) {
  if (name === GROUP_STARTS[currentGroup]) currentGroup++;
  if (match ? !match.test(name) : currentGroup !== group && name !== LAST_CHECK) return;
  if (timedOut) {
    results.push({ name, passed: false, notRun: true, ms: 0 });
    console.log(`NOT RUN ${name}`);
    return;
  }
  current = name;
  const start = performance.now();
  let failure;
  try { await work(); } catch (error) { failure = timedOut ? `Suite exceeded ${Math.round(SUITE_TIMEOUT_MS / 1000)}s cap` : error.message; }
  if (!timedOut) try { await audit(); } catch (error) { failure = [failure, error.message].filter(Boolean).join("\n"); }
  if (!timedOut) try { await screenshot(name); } catch (error) { failure = [failure, `Screenshot: ${error.message}`].filter(Boolean).join("\n"); }
  results.push({ name, passed: !failure, ms: Math.round(performance.now() - start), ...(failure && { failure }) });
  console.log(`${failure ? "FAIL" : "PASS"} ${name} (${results.at(-1).ms}ms)`);
  if (failure) console.error(`  ${failure.replaceAll("\n", "\n  ")}`);
}

const fullApp = "/src/full-app/full-app-preview.html";
const draft = "/src/full-app/champ-select-preview.html";
const setup = "/src/onboarding/onboarding-preview.html";

async function navigate(url, selector) {
  const result = await page.cdp.send("Page.navigate", { url: origin + url });
  assert.ok(!result.errorText, result.errorText);
  // A cold Vite start can take longer than one poll window on the first page.
  await poll(selector, () => page.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(el => el.checkVisibility() && el.getBoundingClientRect().width > 0)`), 12_000);
}

async function shell() {
  await page.visible('nav[aria-label="League pages"]');
  // Draft only shows while champion select or a game is live; Live game only replaces it when live.
  for (const label of ["Dashboard", "Tier list", "Matchups"]) await page.text('nav[aria-label="League pages"] button', label);
  for (const label of ["Accounts", "Settings"]) await page.text(".sidebar-foot button", label);
  assert.equal(await page.evaluate("[...document.querySelectorAll('nav[aria-label=\"League pages\"] button')].filter(b => b.textContent.includes('Live game') && !b.querySelector('.nav-badge.live')).length"), 0);
  if (!await page.evaluate("document.querySelector('nav[aria-label=\"League pages\"] [aria-current=\"page\"]')?.textContent.includes('Draft')")) await page.visible(".ui-page-header h1, .ui-dash-empty h2");
}

async function nav(label, selector) {
  // Accounts and Settings belong to the app, not a game, so they sit below the page list.
  const app = label === "Accounts" || label === "Settings";
  if (app) await page.click(".sidebar-foot button", label);
  else await page.click(`nav[aria-label="League pages"] button[aria-label="${label}"]`);
  await page.text(`${app ? ".sidebar-foot" : 'nav[aria-label="League pages"]'} [aria-current="page"]`, label);
  if (label === "Tier list") await page.text(".cv-tier-head h1", "Tier list");
  else if (label !== "Draft") await page.text(".ui-page-header h1", label);
  await page.visible(selector);
}

async function championGridLayout() {
  const measure = "(() => { const el = document.querySelector('.fa-champion-grid'); return {columns: getComputedStyle(el).gridTemplateColumns.split(' ').length, width: el.clientWidth, available: el.parentElement.clientWidth}; })()";
  for (const width of [1280, 1650, 1920]) {
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const centered of [false, true]) {
      // Also exercise the centered parent that caused the real-app collapse.
      if (centered) await page.evaluate("Object.assign(document.querySelector('.fa-matchup-empty').style, {display: 'grid', justifyItems: 'center'})");
      try {
        const grid = await page.evaluate(measure);
        assert.ok(grid.columns > 1, `${width}px: expected multiple champion columns, got ${grid.columns}`);
        assert.ok(grid.width >= grid.available - 1, `${width}px: champion grid must fill its container`);
        if (!centered) {
          const hero = await page.evaluate("(() => { const parent = document.querySelector('.fa-matchup-empty'); const box = parent.getBoundingClientRect(); const yours = parent.querySelector('.cs-slot.is-you'); const enemy = parent.querySelector('.cs-slot.is-empty'); const title = parent.querySelector('.fa-matchup-prompt h2'); const center = yours ? (yours.getBoundingClientRect().left + enemy.getBoundingClientRect().right) / 2 : null; const context = parent.querySelector('.fa-matchup-context')?.getBoundingClientRect(); return {hasSelection: !!yours, offset: center === null ? 0 : Math.abs(center - box.left - box.width / 2), contextOffset: context ? Math.abs(context.left + context.width / 2 - box.left - box.width / 2) : 0, titlePresent: !title || title.getBoundingClientRect().width > 0, hasSteps: /Step [12] of 2/.test(parent.textContent)}; })()");
          assert.ok(hero.offset <= 1 && hero.contextOffset <= 1 && hero.titlePresent, `${width}px: matchup hero and context must be centered`);
          assert.equal(hero.hasSteps, false, "hero must not show step labels");
        }
      } finally { await page.evaluate("document.querySelector('.fa-matchup-empty').removeAttribute('style')"); }
    }
  }
  await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
}

// Every search box: the rounded box shows focus, never a square on the bare input.
// Search fields show focus with a lighter fill and no outline; only the command palette draws a ring (docs/design.md).
async function searchPillFocus(box = '.search-pill') {
  const look = () => page.evaluate(`(() => { const input = document.querySelector('${box} input'); const pill = getComputedStyle(input.closest('label')); return {fill: pill.backgroundColor, borderWidth: parseFloat(pill.borderTopWidth), inputOutline: getComputedStyle(input).outlineStyle, pillOutline: pill.outlineStyle, radius: parseFloat(pill.borderRadius)}; })()`);
  await page.evaluate(`document.querySelector('${box} input').blur()`);
  await pause(250);
  const rest = await look();
  await page.evaluate(`document.querySelector('${box} input').focus()`);
  await pause(250);
  const focus = await look();
  assert.equal(focus.inputOutline, "none", "search input must not draw a square focus outline");
  assert.equal(focus.pillOutline, "none", "search pill must not draw a ring");
  assert.ok(focus.fill !== rest.fill && focus.borderWidth === 0 && focus.radius > 0, "search pill must show keyboard focus: " + JSON.stringify({ rest, focus }));
}

const flyout = "/src/flyout-preview.html";
const emitEvent = (event, payload = null) => page.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: ${JSON.stringify(event)}, payload: ${JSON.stringify(payload)} })`);
const pause = ms => new Promise(resolve => {
  if (cap.signal.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  cap.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});
// Replaces Tauri commands for this page load only; every call is recorded in window.__calls.
const stubInvoke = stubs => page.evaluate(`(() => {
  const t = window.__TAURI_INTERNALS__, stubs = ${JSON.stringify(stubs)};
  t.__orig ??= t.invoke; window.__calls = [];
  t.invoke = (cmd, args, options) => {
    window.__calls.push(cmd);
    if (!(cmd in stubs)) return t.__orig(cmd, args, options);
    const stub = stubs[cmd];
    return stub.reject ? Promise.reject(stub.reject) : Promise.resolve(stub.delayed ? new Promise(resolve => setTimeout(() => resolve(stub.value ?? null), stub.delayed)) : stub.value ?? null);
  };
})()`);
const switchDone = (id, relaunch = false) => page.evaluate(`window.__TAURI_INTERNALS__.invoke('get_state').then(view => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'switch_done', payload: { id: ${JSON.stringify(id)}, relaunch: ${relaunch}, view: { ...view, activeId: ${JSON.stringify(id)} } } }))`);
const hoverToast = async () => {
  const at = await page.evaluate("(() => { const r = document.querySelector('.toast-root').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()");
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
};

// Swap UI events (docs/research/swap-edge-cases.md cases 1, 31, 34, 36): the backend contract is
// switch_started / switch_done / switch_failed / launch_failed / session_expired.
async function swapEvents() {
  await check("Swap events: started shows a spinner and locks the rows, done clears both", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("switch_started", { id: "b", name: "Smurf" });
    await page.wait("[...document.querySelectorAll('.account-row')].find(r => r.textContent.includes('Smurf'))?.textContent.includes('Switching')", "Smurf row switching");
    assert.equal(await page.evaluate("document.querySelectorAll('.account-row .spin').length"), 1);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.account-row')].every(r => r.disabled)"), true, "every row is locked while a switch runs");
    await switchDone("b");
    await page.wait("document.querySelectorAll('.account-row .spin').length === 0", "spinner cleared");
    await page.text(".account-row.is-active", "Smurf");
    assert.equal(await page.evaluate("[...document.querySelectorAll('.account-row')].every(r => !r.disabled)"), true, "rows unlock after switch_done");
  });
  await check("Swap events: launching the account already active shows no Switched to toast", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("switch_started", { id: "a", name: "Main account" });
    await switchDone("a", true);
    await page.wait("document.querySelectorAll('.account-row .spin').length === 0", "spinner cleared");
    assert.equal(await page.evaluate("document.body.textContent.includes('Switched to')"), false);
    await emitEvent("switch_started", { id: "b", name: "Smurf" });
    await switchDone("b");
    await page.text(".toast-root", "Switched to Smurf");
  });
  await check("Swap events: a failed switch clears busy, keeps the old account active and offers Repair", async () => {
    await navigate(flyout, ".account-row.is-active");
    await stubInvoke({ begin_repair: { value: null } });
    await emitEvent("switch_started", { id: "b", name: "Smurf" });
    await emitEvent("switch_failed", { id: "b", error: "Couldn't restore Smurf's sign-in. Try Repair account.", repairable: true });
    await page.text(".error-banner", "Couldn't restore Smurf's sign-in");
    await page.text(".error-banner .repair-banner-action", "Repair account");
    await page.wait("document.querySelectorAll('.account-row .spin').length === 0", "spinner cleared");
    await page.text(".account-row.is-active", "Main account");
    await page.text(".account-row:not(.is-active)", "Needs repair");
    assert.equal(await page.evaluate("[...document.querySelectorAll('.account-row')].every(r => !r.disabled)"), true);
    await page.click(".error-banner .repair-banner-action");
    await page.wait("window.__calls.includes('begin_repair')", "begin_repair invoked");
    await page.wait("!document.querySelector('.error-banner .repair-banner-action')", "Repair action gone after starting repair");
  });
  await check("A failed row switch restores the active account when refresh fails", async () => {
    await navigate(flyout, ".account-row.is-active");
    await stubInvoke({ switch_account: { value: null }, get_state: { reject: "offline" } });
    await page.click(".account-row:not(.is-active)");
    await page.wait("window.__calls.includes('switch_account')");
    await emitEvent("switch_failed", { id: "b", error: "Try again.", repairable: false });
    await page.text(".account-row.is-active", "Main account");
  });

  await check("Reconnect QR request is consumed when the Remote tab opens", async () => {
    await navigate(flyout + "?reconnect", ".reconnect-banner-action");
    await stubInvoke({});
    await page.click(".reconnect-banner-action");
    await page.visible("#remote-qr-panel");
    await screenshot("reconnect-qr-open", 420, 820);
    if (capture) await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click(".settings-tab", "General");
    await page.click(".settings-tab", "Remote");
    await page.text(".remote-qr-toggle", "Pair a phone");
    assert.equal(await page.evaluate("window.__calls.filter(call => call === 'create_lan_pairing_url').length"), 1);
    await navigate(flyout, ".account-row.is-active");
  });

  await check("Repair tolerates an unavailable startup probe", async () => {
    await navigate(flyout, ".account-row.is-active");
    await stubInvoke({ begin_repair: { value: null }, detect_account_identity: { value: { state: "unavailable" } } });
    await emitEvent("switch_failed", { id: "b", error: "Try Repair account.", repairable: true });
    await page.click(".repair-banner-action");
    await page.wait("window.__calls.filter(call => call === 'detect_account_identity').length >= 2", "repair continues polling");
    await page.text(".add-stage", "Watching for your account");
  });

  await check("Swap events: a non-repairable failure shows no Repair action", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("switch_started", { id: "b", name: "Smurf" });
    await emitEvent("switch_failed", { id: "b", error: "Close your game first, then switch accounts.", repairable: false });
    await page.text(".toast-root", "Close your game first");
    assert.equal(await page.evaluate("document.querySelectorAll('.toast-root .repair-banner-action').length"), 0);
    await page.wait("document.querySelectorAll('.account-row .spin').length === 0", "spinner cleared");
  });
  await check("Swap events: launch_failed offers Open Riot Client and a new switch clears it", async () => {
    await navigate(flyout, ".account-row.is-active");
    await stubInvoke({ open_riot: { value: null } });
    await emitEvent("launch_failed", { id: "b", error: "League didn't start. Open Riot Client to finish any update or sign-in." });
    await page.text(".error-banner", "League didn't start");
    await page.click(".error-banner .repair-banner-action", "Open Riot Client");
    await page.wait("window.__calls.includes('open_riot')", "open_riot invoked");
    assert.equal(await page.evaluate("!!document.querySelector('.error-banner')"), true, "opening Riot Client must not hide the banner by itself");
    await emitEvent("switch_started", { id: "c", name: "Practice" });
    await page.wait("!document.querySelector('.error-banner')", "stale launch banner cleared by the next switch");
    await emitEvent("switch_failed", { id: "c", error: "Close your game first, then switch accounts.", repairable: false });
    await page.text(".toast-root", "Close your game first");
    assert.equal(await page.evaluate("!!document.querySelector('.error-banner')"), false, "the old launch banner stays gone");
    assert.equal(await page.evaluate("document.querySelectorAll('.toast-root .repair-banner-action').length"), 0, "Open Riot Client must not leak onto the next failure");
  });
  await check("Swap events: session_expired offers Repair and names a wrong-account mismatch", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("session_expired", { id: "b", name: "Smurf", mismatch: false });
    await page.text(".error-banner", "Smurf's sign-in expired");
    await page.text(".error-banner .repair-banner-action", "Repair account");
    await page.click('.error-banner button[aria-label="Dismiss error"]');
    await page.wait("!document.querySelector('.error-banner')", "banner dismissed");
    await emitEvent("session_expired", { id: "b", name: "Smurf", mismatch: true });
    await page.text(".error-banner", "Wrong account signed in, not Smurf");
    await page.text(".account-row:not(.is-active)", "Needs repair");
  });
  await check("Swap events: a rejected switch command (Something else is running) clears busy", async () => {
    await navigate(flyout, ".account-row.is-active");
    await stubInvoke({ switch_account: { reject: "Something else is running. Wait for it to finish." } });
    await page.click(".account-row:not(.is-active)");
    await page.text(".toast-root", "Something else is running");
    await page.wait("document.querySelectorAll('.account-row .spin').length === 0", "spinner cleared");
    await page.text(".account-row.is-active", "Main account");
    assert.equal(await page.evaluate("[...document.querySelectorAll('.account-row')].every(r => !r.disabled)"), true);
  });
  await check("Swap events: an error toast auto-dismisses after 5 s and a hover pauses the count", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("switch_failed", { id: "b", error: "Riot Client is still open. Close it fully, then try again.", repairable: false });
    await page.text(".toast-root", "Riot Client is still open");
    await pause(2000);
    await hoverToast();
    await pause(4500); // 6.5 s since the toast appeared: a running timer would have dismissed it
    assert.equal(await page.evaluate("!!document.querySelector('.toast-root')"), true, "hovered toast must stay");
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await poll("toast dismissed after the hover ends", () => page.evaluate("!document.querySelector('.toast-root')"), 5000);
  });
  await check("Swap events: a banner with a Repair action never auto-dismisses, only the X closes it", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("switch_failed", { id: "b", error: "Couldn't restore Smurf's sign-in. Try Repair account.", repairable: true });
    await page.text(".error-banner .repair-banner-action", "Repair account");
    await pause(5600);
    await page.text(".error-banner .repair-banner-action", "Repair account");
    await page.text(".account-row:not(.is-active)", "Needs repair");
    await page.click('.error-banner button[aria-label="Dismiss error"]');
    await page.wait("!document.querySelector('.error-banner')", "banner dismissed by the X");
  });
  await check("Swap events: an Open Riot Client banner never auto-dismisses", async () => {
    await navigate(flyout, ".account-row.is-active");
    await emitEvent("launch_failed", { id: "b", error: "League didn't start. Open Riot Client to finish any update or sign-in." });
    await page.text(".error-banner .repair-banner-action", "Open Riot Client");
    await pause(5600);
    await page.text(".error-banner .repair-banner-action", "Open Riot Client");
  });
  await check("Swap events: the full app overlay follows started/failed and shows Open Riot Client on launch_failed", async () => {
    await navigate(fullApp, ".nav-group");
    await emitEvent("switch_started", { id: "b", name: "Alt Account" });
    await page.text(".switch-overlay h2", "Switching to Alt Account");
    await emitEvent("switch_failed", { id: "b", error: "Close your game first, then switch accounts.", repairable: false });
    await page.wait("!document.querySelector('.switch-overlay')", "overlay cleared by switch_failed");
    await emitEvent("launch_failed", { id: "b", error: "League didn't start. Open Riot Client to finish any update or sign-in." });
    await page.text(".ui-notice.is-error", "League didn't start");
    await page.text(".ui-notice.is-error button", "Open Riot Client");
    await pause(5600);
    assert.equal(await page.evaluate("!!document.querySelector('.ui-notice.is-error button')"), true, "full-app launch notice keeps its action");
    // The TFT pages show the same notice, so it needs the same way out.
    await navigate(`${fullApp}?page=TFT%20Comps`, ".nav-group");
    await emitEvent("launch_failed", { id: "b", error: "League didn't start. Open Riot Client to finish any update or sign-in." });
    await page.text('main[aria-label="TFT"] .ui-notice.is-error button', "Open Riot Client");
    await navigate(`${fullApp}?page=Dashboard`, ".nav-group"); // the app remembers the last game
  });
  await check("Swap events: full app overlay survives a started event for another account and clears on done", async () => {
    await navigate(fullApp, ".nav-group");
    await emitEvent("switch_started", { id: "a", name: "Main Account" });
    await page.visible(".switch-overlay");
    await switchDone("a");
    await page.wait("!document.querySelector('.switch-overlay')", "overlay cleared by switch_done");
  });
  await check("Swap events: a failed switch that Swapper did not start from the row blanks the active account until get_state returns", async () => {
    await navigate(flyout, ".account-row.is-active");
    const state = await page.evaluate("window.__TAURI_INTERNALS__.invoke('get_state')");
    await stubInvoke({ get_state: { delayed: 800, value: state } });
    await emitEvent("switch_started", { id: "b", name: "Smurf" }); // tray, shortcut or Restart client: previousActiveId was never set
    await emitEvent("switch_failed", { id: "b", error: "Close your game first, then switch accounts.", repairable: false });
    await pause(150);
    assert.equal(await page.evaluate("document.querySelectorAll('.account-row.is-active').length"), 1, "the signed-in account must stay marked while the state reloads");
  });
}

async function startVite() {
  assert.ok(existsSync(path.join(root, "node_modules/vite/bin/vite.js")), "Run npm ci first.");
  const vitePort = await freePort();
  origin = `http://127.0.0.1:${vitePort}`;
  const vite = launch(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort"]);
  await poll("Vite startup", async () => {
    if (vite.launchError || vite.exitCode !== null) throw new Error(vite.launchError?.message ?? vite.output);
    const response = await fetch(origin + fullApp, { signal: AbortSignal.timeout(500) });
    return response.ok;
  }, 12_000);
}

async function runGroup(number, flags) {
  const child = launch(process.execPath, [fileURLToPath(import.meta.url), `--group=${number}`, ...flags], { E2E_ORIGIN: origin });
  child.stdout.on("data", value => process.stdout.write(value));
  child.stderr.on("data", value => process.stderr.write(value));
  const [code] = await once(child, "close");
  const [, passed = 0, failed = 0] = child.output.match(/(\d+) passed, (\d+) failed/) ?? [];
  return { passed: Number(passed), failed: Number(failed), code };
}

// All groups, a few at a time, sharing one Vite so its dependency cache is only built once.
async function runGroups() {
  await startVite();
  const flags = capture ? ["--screenshots"] : [];
  const totals = [];
  let next = 0;
  const worker = async () => {
    while (next < GROUP_STARTS.length) {
      const index = next++;
      totals[index] = await runGroup(index + 1, flags);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_GROUPS }, worker));
  const sum = key => totals.reduce((total, result) => total + result[key], 0);
  const broken = totals.flatMap((result, index) => result.code === 0 ? [] : [index + 1]);
  console.log(`\nAll groups: ${sum("passed")} passed, ${sum("failed")} failed | ${((performance.now() - started) / 1000).toFixed(2)}s`);
  if (broken.length) console.error(`FAILED groups: ${broken.join(", ")}`);
  return broken.length === 0;
}

async function main() {
  const candidates = [
    process.env.E2E_BROWSER,
    process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft/Edge/Application/msedge.exe"),
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Microsoft/Edge/Application/msedge.exe"),
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Microsoft/Edge/Application/msedge.exe"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
    "/usr/bin/microsoft-edge", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  const executable = candidates.find(existsSync);
  assert.ok(executable, "Edge/Chrome not found. Set E2E_BROWSER to its executable path.");
  profile = await mkdtemp(path.join(tmpdir(), "swapper-e2e-profile-"));
  if (capture) screenshots = await mkdtemp(path.join(tmpdir(), "swapper-e2e-screenshots-"));
  origin = process.env.E2E_ORIGIN;
  if (!origin) await startVite();
  const debugPort = await freePort();
  const endpoint = `http://127.0.0.1:${debugPort}`;
  const edge = launch(executable, ["--headless=new", "--force-prefers-no-reduced-motion", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-gpu",
    // In-process iframes: an out-of-process iframe's own navigations (the VOD controls switch) would bypass the page's Fetch interception and reach YouTube.
    "--disable-site-isolation-trials", "--disable-features=IsolateOrigins,site-per-process",
    "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${debugPort}`, "about:blank"]);
  const version = await poll("headless browser startup", async () => {
    if (edge.launchError || edge.exitCode !== null) throw new Error(edge.launchError?.message ?? edge.output);
    return getJson(endpoint + "/json/version");
  }, 8000);
  console.log(`${version.Browser} | ${origin} | 1280x820 | offline CDN fixtures`);
  browser = await Cdp.connect(version.webSocketDebuggerUrl);
  connections.push(browser);
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const targets = await getJson(endpoint + "/json/list");
  const cdp = await Cdp.connect(targets.find(target => target.id === targetId).webSocketDebuggerUrl);
  connections.push(cdp);
  page = new Page(cdp);
  const record = issue => issues.push({ ...issue, page: current });
  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: e }) => record({ kind: "exception", text: e.exception?.description ?? e.text }));
  cdp.on("Runtime.consoleAPICalled", ({ type, args }) => {
    if (type === "error" || type === "assert") record({ kind: "console", text: args.map(arg => arg.value ?? arg.description ?? arg.type).join(" ") });
  });
  cdp.on("Log.entryAdded", ({ entry }) => {
    if (entry.level === "error") record({ kind: "log", text: entry.text, url: entry.url });
  });
  cdp.on("Network.responseReceived", ({ response }) => {
    if (response.status >= 400) record({ kind: "resource", url: response.url, status: response.status });
  });
  cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
    void (async () => {
      const url = new URL(request.url);
      if (url.hostname === "i.ytimg.com") return cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{name: "Content-Type", value: "image/svg+xml"}], body: Buffer.from(placeholder).toString("base64") });
      if (url.origin === origin) return cdp.send("Fetch.continueRequest", { requestId });
      if (current === 'VOD player controls and persistent mini player' && url.origin === 'https://www.youtube-nocookie.com') {
        // An offline protocol peer tests our controls without depending on a live video.
        const html = `<html><body style="margin:0;background:#151515;color:white">Offline video test peer<script>
          const query = new URLSearchParams(location.search);
          let info = {currentTime:0,duration:1746,playerState:1,muted:false};
          const deliver = () => parent.postMessage(JSON.stringify({event:'infoDelivery',info}), ${JSON.stringify(origin)});
          const viewport = () => parent.postMessage(JSON.stringify({event:'testViewport',width:innerWidth,height:innerHeight,dpr:devicePixelRatio}), ${JSON.stringify(origin)});
          addEventListener('resize', viewport); viewport();
          addEventListener('message', e => {
            if (e.origin !== ${JSON.stringify(origin)}) return;
            const m = JSON.parse(e.data);
            if (m.event === 'command') parent.postMessage(JSON.stringify({event:'testCommand',func:m.func,args:m.args}), ${JSON.stringify(origin)});
            if (m.func === 'seekTo') info.currentTime = m.args[0];
            if (m.func === 'playVideo') info.playerState = 1;
            if (m.func === 'pauseVideo') info.playerState = 2;
            if (m.func === 'mute') info.muted = true;
            if (m.func === 'unMute') info.muted = false;
            deliver();
          });
        </script></body></html>`;
        return cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from(html).toString('base64') });
      }
      if (!["ddragon.leagueoflegends.com", "raw.communitydragon.org", "cdn.communitydragon.org", "i.ytimg.com", "assets.tftacademy.com", "www.metatft.com", "cmsassets.rgpub.io", "tftflow.com", "cdn.metatft.com"].includes(url.hostname)) {
        record({ kind: "network", text: `Unexpected external request: ${url.href}` });
        return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      }
      const json = url.pathname.endsWith("/runesReforged.json");
      await cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: json ? "application/json" : "image/svg+xml" }, { name: "Access-Control-Allow-Origin", value: "*" }],
        body: Buffer.from(json ? JSON.stringify(runes) : placeholder).toString("base64") });
    })().catch(error => {
      if (String(error?.message ?? "").includes("Invalid InterceptionId")) return;
      record({ kind: "harness", text: error.message });
    });
  });
  await cdp.send("Page.enable");
  // This first-run hint takes the first Escape. Only the first group meets it, as a new user would.
  if (group !== 1) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: 'try { localStorage.setItem("swapper.hint.titlebar-client-dock", "1"); } catch {}' });
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Network.enable");
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });

  await check("Dashboard preview", async () => { await navigate(fullApp, ".match-row"); await shell(); });
  await check('Location bar shows Dashboard and keeps empty title space draggable', async () => {
    await page.text('nav[aria-label="Location"] [aria-current="page"]', 'Dashboard');
    await page.text('.title-version', 'v1.0.26');
    assert.equal(await page.evaluate("document.querySelector('.title-location').hasAttribute('data-tauri-drag-region')"), false);
    assert.equal(await page.evaluate("document.querySelector('.title-spacer').hasAttribute('data-tauri-drag-region')"), true);
    assert.ok(await page.evaluate("document.querySelector('.title-spacer').getBoundingClientRect().width >= 32"));
  });
  if (capture && !timedOut) {
    await screenshot("dashboard-evidence", 1440, 900);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  }
  await check("Title bar offers a waiting update on every page", async () => {
    await navigate(fullApp, ".title-bar");
    assert.equal(await page.evaluate("document.querySelector('.title-bar') !== null && document.querySelector('.update-pill') === null"), true);
    await navigate(`${fullApp}?update`, ".update-pill");
    const version = await page.evaluate("window.__TAURI_INTERNALS__.invoke('update_status').then(status => status.availableVersion)");
    assert.ok(version, "mock update_status must expose availableVersion");
    await page.text(".update-pill", `Update to v${version}`);
  });
  await check("LP graph shows gains, tier crests and a hover tooltip", async () => {
    await navigate(`${fullApp}?lp=month`, ".lp-graph svg");
    // Resize before hovering: a resize clears the hover the screenshot should show.
    if (capture) await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.text(".lp-graph-gains", "Last 30d");
    assert.ok(await page.evaluate("document.querySelectorAll('.lp-graph-guide .rank-crest, .lp-graph-guide .rank-crest-fallback').length >= 2"));
    const stops = await page.evaluate("Array.from(document.querySelector('.lp-graph linearGradient').children).map(s => ({ offset: s.offset.baseVal, color: s.style.stopColor }))");
    assert.equal(new Set(stops.map(s => s.color)).size, 3, "Platinum, Emerald and Diamond have their own line colors");
    assert.ok(stops.every((s, i) => !i || s.offset >= stops[i - 1].offset), "SVG gradient stops are ordered");
    const box = await page.evaluate("(() => { const r = document.querySelector('.lp-graph svg').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
    await page.text(".lp-graph-tip", "LP");
    if (capture) await screenshot("lp-graph-hover", 1440, 900);
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await page.wait("document.querySelector('.lp-graph-tip').hidden");
    await page.evaluate("document.querySelector('.lp-graph-plot').focus()");
    await page.text(".lp-graph-tip", "DIAMOND");
    const key = async (name, code) => {
      await page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code });
      await page.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
      await page.settle();
    };
    await key("Home", 36);
    await page.text(".lp-graph-tip", "PLATINUM");
    await page.text(".lp-graph-tip", "Recorded rank");
    await key("ArrowRight", 39);
    await page.text(".lp-graph-tip", "2 games");
    await key("ArrowLeft", 37);
    await page.text(".lp-graph-tip", "Recorded rank");
    await key("End", 35);
    await page.text(".lp-graph-tip", "DIAMOND");
    for (const [width, height] of [[1900, 620], [1280, 820]]) {
      await page.cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await page.settle();
      assert.ok(await page.evaluate(`(() => {
        const graph = document.querySelector('.lp-graph').getBoundingClientRect();
        const plot = document.querySelector('.lp-graph-plot').getBoundingClientRect();
        const tip = document.querySelector('.lp-graph-tip').getBoundingClientRect();
        return plot.height >= 180 && tip.left >= graph.left && tip.right <= graph.right && tip.top >= graph.top && tip.bottom <= graph.bottom;
      })()`), `the plot has breathing room and its tooltip stays inside at ${width}px`);
      if (width === 1900) assert.ok(await page.evaluate(`(() => {
        const graph = document.querySelector('.lp-graph').getBoundingClientRect();
        const record = document.querySelector('.rank-record').getBoundingClientRect();
        return graph.left >= record.right;
      })()`), "the wide card places the graph in the third column");
      if (capture) await screenshot("lp-graph-keyboard", width, height);
    }
    await key("Escape", 27);
    await page.wait("document.querySelector('.lp-graph-tip').hidden");
    await page.evaluate("document.querySelector('.lp-graph-plot').blur()");
  });
  await check("Dashboard match opens and returns", async () => {
    await navigate(fullApp, ".match-row");
    await page.click(".match-champ");
    // ---- matchdetail: Overview is the default; context stays above every tab ----
    await page.visible(".md-page .md-comparison");
    await page.text(".ui-page-header h1", "Match detail");
    await page.text(".md-outcome h2", "Victory");
    await page.text('.location-trail button', 'Dashboard');
    await page.text('.location-trail [aria-current="page"]', 'Aatrox, Victory');
    assert.equal(await page.evaluate("document.querySelector('.ui-crumbs')"), null);
    assert.equal(await page.evaluate("document.querySelector('#md-tab-Overview').getAttribute('aria-selected')"), 'true');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.md-tabs button')].map(el => el.textContent)"), ['Overview', 'Scoreboard', 'Loadout', 'Stats', 'Graphs']);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-team').length"), 0);
    await page.text('.md-header-meta', 'Solo/Duo');
    // ---- end matchdetail default ----
    await audit();
    await screenshot("match-detail");
    // ---- matchdetail: comparison, loadout, searchable stats and timeline graph ----
    // The recap: stat ladder, ten damage dealers and the gold swing with objective markers.
    assert.ok(await page.evaluate("document.querySelectorAll('.md-recap-row').length >= 6"));
    assert.equal(await page.evaluate("document.querySelectorAll('.md-recap-dealer').length"), 10);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-recap-bans img, .md-recap-bans .champion-icon-fallback').length"), 10);
    await page.visible('.md-recap-gold svg');
    if (capture) {
      await page.evaluate("document.querySelector('.md-recap').scrollIntoView()");
      await screenshot("match-recap", 1440, 900);
    }
    assert.equal(await page.evaluate("document.querySelectorAll('.md-fact').length"), 3);
    assert.equal(await page.evaluate("document.querySelector('.md-tower-reading span.is-blue').textContent"), 'Your team');
    assert.ok(await page.evaluate("document.querySelector('.md-share-ring').getAttribute('aria-label').includes('damage to champions')"));
    await page.click('#md-tab-Scoreboard');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-player:not([aria-hidden])').length"), 10);
    await page.text('.md-rank', 'Master 200 LP');
    await page.text('.md-rank', 'Diamond II 45 LP');
    assert.ok(await page.evaluate("document.querySelector('.md-rank').getAttribute('aria-label').startsWith('Current Solo/Duo rank:')"));
    assert.equal(await page.evaluate("document.querySelector('.md-header, .md-comparison')"), null);
    // A tab switch scrolls to the page bottom, but never past the tabs reaching the top.
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop = 0");
    await page.evaluate("document.querySelector('#md-tab-Loadout').click()");
    await page.visible('.md-runes');
    await page.wait("(() => { const s = document.querySelector('.dashboard-main'), tabs = document.querySelector('.md-tabs').getBoundingClientRect().top - s.getBoundingClientRect().top; return s.scrollTop > 0 && (Math.abs(s.scrollTop + s.clientHeight - s.scrollHeight) < 2 || Math.abs(tabs) < 2); })()", 'tab switch scrolls the new panel into view');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-player .md-items .ui-slot').length"), 70);
    await page.click('#md-tab-Stats');
    await page.visible('.md-stats-table');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-stats-group').length"), 6);
    assert.equal(await page.evaluate("document.querySelector('#md-group-Loadout-data, #md-group-Other-client-stats')"), null);
    await page.text('.md-stats-meta', 'across 6 groups');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-stats-portraits th:not(:first-child)').length"), 10);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-stats-portraits .is-me').length"), 1);
    assert.ok(await page.evaluate("document.querySelectorAll('.md-stats-table .is-best').length > 0"));
    await page.click('.md-stats-group button[aria-controls="md-group-Combat"]');
    assert.equal(await page.evaluate("document.querySelector('#md-group-Combat').hidden"), true);
    await page.evaluate("document.querySelector('.md-stats-scroll').scrollTop = 300");
    await page.settle();
    assert.ok(await page.evaluate("Math.abs(document.querySelector('.md-stats-sides th').getBoundingClientRect().top - document.querySelector('.md-stats-scroll').getBoundingClientRect().top) < 2"), 'stats header stays inside its scrolling card');
    await page.evaluate("document.querySelector('.md-stats-scroll').scrollTop = 0");
    await page.type('.md-stat-search input', 'vision');
    await page.wait("document.querySelectorAll('.md-stats-table tbody:not(.md-stats-group) tr').length === 5", 'five vision stats');
    for (const [width, height] of [[1440, 900], [1920, 1080], [2560, 1440], [1280, 820]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await audit();
    }
    await page.click('#md-tab-Graphs');
    await page.visible('.md-chart polyline');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 10);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-lane-mark.is-kill').length"), 8);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-chart .md-chart-event, .md-kill-track').length"), 0);
    await page.click('.md-event-filters button', 'Objectives');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 6);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-lane-mark.is-kill').length"), 8);
    await page.click('.md-event-filters button', 'Kills');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 8);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-chart-event').length"), 0);
    await page.click('.md-event-filters button', 'All');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 12);
    await page.click('.md-event-expand button');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 14);
    await page.click('.md-chart-select [role="slider"]');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home' });
    await page.text('.md-chart-reading', 'Teams even');
    await page.visible('.md-timeline-popover');
    await page.text('.md-timeline-popover', 'Teams even at 0:00');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
    await page.text('.md-timeline-popover', 'at 1:00');
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop = 10000; document.querySelector('#md-tab-Scoreboard').click()");
    await page.wait("Math.abs(document.querySelector('.md-tabs').getBoundingClientRect().top - document.querySelector('.dashboard-main').getBoundingClientRect().top) < 2", 'offscreen tabs return to viewport top');
    await cdp.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop = 10000; document.querySelector('#md-tab-Graphs').click()");
    await page.wait("Math.abs(document.querySelector('.md-tabs').getBoundingClientRect().top - document.querySelector('.dashboard-main').getBoundingClientRect().top) < 2", 'reduced-motion tab position');
    // Keyboard activation keeps focus on the selected tab without a second browser scroll.
    await page.evaluate("document.querySelector('#md-tab-Graphs').focus({preventScroll: true})");
    await key('Home');
    await page.wait("document.querySelector('#md-tab-Overview').getAttribute('aria-selected') === 'true'", 'Home selects Overview');
    await key('ArrowRight');
    await page.wait("document.querySelector('#md-tab-Scoreboard').getAttribute('aria-selected') === 'true'", 'ArrowRight selects Scoreboard');
    await cdp.send('Emulation.setEmulatedMedia', {features: []});
    for (const [width, height] of [[1280, 820], [1920, 1080], [2560, 1440]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false});
      await audit();
      assert.ok(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.md-rank')).fontSize) >= 14"));
      assert.ok(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.md-identity > strong')).fontSize) >= 15"));
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 820, deviceScaleFactor: 1, mobile: false});
    // ---- end matchdetail tabs ----
    await page.click('.location-trail button', "Dashboard");
    await page.visible(".match-row.is-last");
  });
  // ---- matchdetail: unavailable timeline and absent stats never become fake zeroes ----
  // A row from the previous Dashboard can still be visible before navigation commits.
  async function matchPreview(query = '') {
    await navigate(fullApp + query, '.match-row');
    await page.wait(`location.search === ${JSON.stringify(query)} && document.readyState === 'complete'`, 'match preview navigation committed');
  }
  await check('Match stats with unavailable fields and timeline', async () => {
    await matchPreview('?no-timeline&detail-missing');
    await page.click('.match-champ');
    await page.visible('.md-comparison');
    assert.equal(await page.evaluate("document.querySelector('#md-tab-Graphs')"), null);
    await page.click('#md-tab-Stats');
    await page.type('.md-stat-search input', 'visionScore');
    await page.wait("document.querySelectorAll('.md-stats-table tbody:not(.md-stats-group) tr').length === 1", 'vision score only');
    assert.equal(await page.evaluate("document.querySelector('.md-stats-table tbody:not(.md-stats-group) tr td:nth-of-type(3)').textContent"), '–');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-stats-table .is-best').length"), 0);
    await page.type('.md-stat-search input', 'no-such-stat');
    await page.visible('.md-stats-empty');
    await page.click('.md-stats-empty button');
    await page.wait("document.querySelectorAll('.md-stats-table tbody:not(.md-stats-group) tr').length > 40", 'search cleared');
    await matchPreview();
  });
  await check('Match graphs: dense lanes, kill map, player filters and keyboard', async () => {
    await matchPreview('?timeline-long');
    await page.click('.match-champ');
    await page.click('#md-tab-Graphs');
    await page.visible('.md-map-dot');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-map-dot').length"), 72);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-frame-dot').length"), 35);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-champion-filters button').length"), 10);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-lane').length"), 2);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-lane-mark.is-kill').length"), 24);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 12);
    assert.equal(await page.evaluate("document.querySelector('.md-event-filters button').getAttribute('aria-pressed')"), 'true');
    await page.click('.md-champion-filters button.is-me');
    const personal = await page.evaluate("document.querySelectorAll('.md-map-dot').length");
    assert.ok(personal > 0 && personal < 72);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-map-dot:not(.is-personal)').length"), 0);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-lane-mark.is-kill:not(.is-personal)').length"), 0);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-lane-mark.is-objective').length"), 18);
    for (const [width, height] of [[1440, 900], [2560, 1440], [1280, 820]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false});
      assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.md-graphs-layout')).gridTemplateColumns.split(' ').length"), width >= 1440 ? 2 : 1);
      await audit();
    }
    await page.evaluate("document.querySelector('.md-lane-mark.is-kill').focus()");
    await page.visible('#md-event-tooltip');
    assert.equal(await page.evaluate("document.querySelectorAll('#md-event-tooltip .md-kill-portrait').length > 0"), true);
    await cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
    await page.wait("document.querySelector('#md-event-tooltip') === null", 'event tooltip dismissed');
    await page.click('.md-map-filter-heading button');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-map-dot').length"), 72);
    // Hovering the graph narrows the map to that minute; a click keeps it after the pointer leaves.
    const chart = await page.evaluate("(() => { const el = document.querySelector('.md-chart'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width * .6, y: r.y + r.height / 2 }; })()");
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', ...chart});
    await page.visible('.md-map-minute');
    const minute = await page.evaluate("document.querySelectorAll('.md-map-dot').length");
    assert.ok(minute < 72);
    await cdp.send('Input.dispatchMouseEvent', {type: 'mousePressed', ...chart, button: 'left', clickCount: 1});
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...chart, button: 'left', clickCount: 1});
    await page.visible('.md-frame-dot.is-pinned');
    await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 2, y: 2});
    await page.wait("document.querySelector('#md-minute-tooltip') === null", 'minute tooltip closed');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-map-dot').length"), minute);
    await page.click('.md-map-minute button', 'Show all');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-map-dot').length"), 72);
    await page.click('.md-event-filters button', 'All');
    await page.click('.md-event-expand button');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 90);
    await page.click('.md-event-expand button');
    assert.equal(await page.evaluate("document.querySelectorAll('.md-event-list button').length"), 12);
    await matchPreview('?timeline-long&timeline-no-positions');
    await page.click('.match-champ');
    await page.click('#md-tab-Graphs');
    await page.visible('.md-event-lane');
    assert.equal(await page.evaluate("document.querySelector('.md-kill-map')"), null);
    assert.equal(await page.evaluate("document.querySelectorAll('.md-lane-mark.is-kill').length"), 24);
    await matchPreview();
  });
  await check('Match current ranks: Flex, fallback, unranked and missing LP', async () => {
    await matchPreview('?detail-flex&detail-rank-fallback&detail-unranked&detail-rank-missing-lp');
    await page.click('.match-champ');
    await page.click('#md-tab-Scoreboard');
    await page.text('.md-header-meta', 'Flex');
    const ranks = await page.evaluate("[...document.querySelectorAll('.md-rank')].map(el => ({label: el.textContent, tooltip: el.dataset.tooltip}))");
    assert.equal(ranks[0].tooltip, 'Current Flex rank');
    assert.equal(ranks[1].label, 'Unranked');
    assert.equal(ranks[2].tooltip, 'Current Solo/Duo rank');
    assert.equal(ranks[2].label, 'Diamond II 45 LP');
    assert.ok(!ranks[3].label.includes('LP'), 'missing LP stays missing');
    await page.click('.location-trail button', 'Dashboard');
    await page.click('.match-row ~ .match-row .match-champ');
    await page.wait("document.querySelector('#md-tab-Overview').getAttribute('aria-selected') === 'true'", 'another match resets Overview');
    await matchPreview('?slow-ranks');
    await page.click('.match-champ');
    await page.visible('#md-tab-Overview');
    await page.text('.ui-notice', 'Loading ranks');
    await page.click('#md-tab-Scoreboard');
    await page.text('.md-rank', 'Rank unavailable');
    await page.text('.md-rank', 'Master 200 LP');
    await matchPreview();
  });
  // ---- end matchdetail missing data ----
  await check("Sidebar Tier list", async () => {
    await navigate(fullApp, ".nav-group").catch(() => page.visible(".nav-group"));
    await nav("Tier list", ".cv-tier-table tbody tr");
    assert.equal(await page.evaluate(`document.querySelector('.sidebar button[aria-label="Tier list"] .nav-badge')`), null);
  });
  await check("Shared search pill focuses its rounded container", () => searchPillFocus(".cv-search"));
  await check("Tier list champion overview and build", async () => {
    await navigate(fullApp, ".nav-group");
    await nav("Tier list", ".cv-tier-table tbody tr");
    await page.click(".cv-tier-champ strong", "Aatrox");
    await page.text(".cv-identity h1", "Aatrox");
    await page.text(".cv-hero-tools .cv-patch", "Patch 26.21");
    await page.text('.location-trail button', 'Tier list');
    await page.text('.location-trail [aria-current="page"]', 'Aatrox');
    await page.visible(".cv-build");
    await audit();
    await screenshot("champion-overview");
    await page.evaluate("document.querySelector('.cv-build').scrollIntoView()");
    await screenshot("champion-overview-wide", 1600, 900);
    await page.click('.location-trail button', 'Tier list');
    await page.visible(".cv-tier-table tbody tr");
    await page.text('.location-trail [aria-current="page"]', 'Tier list');
  });
  await check("Tierlist Duos shows paired banner art and filters by either champion", async () => {
    if (!await page.evaluate("!!document.querySelector('.cv-role-tabs')")) {
      await navigate(fullApp, '.nav-group');
      await nav('Tier list', '.cv-tier-table tbody tr');
    }
    await page.click('.cv-role-tabs button', 'Bot');
    await page.click('.cv-duos-toggle', 'Duos');
    await page.visible('.fa-duo-table tbody tr');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr:first-child .fa-duo-half img').length === 2 && Array.from(document.querySelectorAll('.fa-duo-table tbody tr')).every(row => row.querySelectorAll('button.fa-duo-half').length === 2)", 'two champion images per duo');
    await page.text('.fa-duo-table tbody tr:first-child', 'Jinx');
    await page.text('.fa-duo-table tbody tr:first-child', 'Milio');
    await page.text('.fa-duo-table tbody tr:first-child', '54.8%');
    for (const width of [1280, 1650, 1920]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.settle();
      assert.deepEqual(await page.evaluate(`(${horizontalOverflow.toString()})()`), [], `${width}px duo layout`);
      const pair = await page.evaluate("(() => { const row = document.querySelector('.fa-duo-table tbody tr'); const halves = [...row.querySelectorAll('button.fa-duo-half')]; return { halves: halves.length, names: [...row.querySelectorAll('.fa-duo-name strong')].map(n => n.textContent), support: halves[1]?.classList.contains('is-support') }; })()");
      assert.ok(pair.halves === 2 && pair.support && pair.names.join() === 'Jinx,Milio', `${width}px: banner must show the bot and support halves`);
      if (width !== 1650) await screenshot('tierlist-duos-second-pass', width, 900);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click('.fa-duo-table tbody tr:first-child .col-wr');
    assert.equal(await page.evaluate("document.querySelector('.cv-hero')"), null);
    await page.text('.cv-duos-toggle[aria-pressed="true"]', 'Duos');
    await page.click('button[aria-label="Show duos with Ziggs"]');
    await page.text('.fa-duo-filter', 'With Ziggs');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 2", 'Ziggs bot pairs');
    await page.click('button[aria-label="Show duos with Ziggs"]');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 17", 'same image clears filter');
    await page.click('button[aria-label="Show duos with Milio"]');
    await page.text('.fa-duo-filter', 'With Milio');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 5", 'Milio support pairs');
    await page.click('button[aria-label="Show duos with Ziggs"]');
    await page.text('.fa-duo-filter', 'With Ziggs');
    await page.type('[aria-label="Search duo"]', 'mIlIo');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 1", 'champion filter combines with search');
    await page.click('.fa-duo-table th button', 'Games');
    await page.text('.fa-duo-table tbody tr', 'Ziggs');
    await page.click('button[aria-label="Clear champion filter"]');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 5", 'chip clears only champion filter');
    await page.evaluate("document.querySelector('[aria-label=\"Search duo\"]').select()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', windowsVirtualKeyCode: 8 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.click('.cv-role-tabs button', 'All');
    await page.visible('.cv-tier-table tbody tr');
  });
  await check("Tierlist Duos supports search, rank changes, sorting and keyboard selection", async () => {
    await page.click('.cv-role-tabs button', 'Bot');
    await page.evaluate("document.querySelector('.cv-duos-toggle').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.visible('.fa-duo-table tbody tr');
    for (const [query, count] of [['mIlIo', 5], ['Jinx', 2], ['no such duo', 0]]) {
      await page.evaluate("document.querySelector('[aria-label=\"Search duo\"]').select()");
      await cdp.send('Input.insertText', { text: query });
      await page.wait(`document.querySelectorAll('.fa-duo-table tbody tr').length === ${count}`, `duo search ${query}`);
    }
    await page.text('.panel-empty', 'No duo matches');
    await page.evaluate("document.querySelector('[aria-label=\"Search duo\"]').select()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', windowsVirtualKeyCode: 8 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 17", 'cleared duo search');
    await page.click('.fa-duo-table th button', 'Games');
    await page.text('.fa-duo-table tbody tr:nth-child(2)', 'Jinx');
    await page.click('.fa-duo-table th button', 'Rank');
    await page.text('.fa-duo-table tbody tr:nth-child(2)', 'Vayne');
    await page.click('button[aria-label^="Rank:"]');
    await page.click('.fa-picker-option', 'Diamond+');
    await page.text('.fa-duo-table tbody tr:first-child', '53.9%');
    await page.text('.fa-duo-table tbody tr:first-child', '9,210');
    await page.evaluate("document.querySelector('button[aria-label=\"Show duos with Jinx\"]').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.text('.fa-duo-filter', 'With Jinx');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 2", 'keyboard champion filter');
    assert.equal(await page.evaluate("document.querySelector('.cv-hero')"), null);
    await page.evaluate("document.querySelector('button[aria-label=\"Clear champion filter\"]').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.wait("!document.querySelector('.fa-duo-filter')", 'keyboard clears chip');
  });
  await check("Tierlist Duos searches every pair and pages beyond the first forty", async () => {
    await navigate(`${fullApp}?duos=paged`, '.nav-group');
    await nav('Tier list', '.cv-tier-table tbody tr');
    await page.click('.cv-role-tabs button', 'Bot');
    await page.click('.cv-duos-toggle', 'Duos');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 40", 'first forty pairs');
    await page.type('[aria-label="Search duo"]', 'Smolder');
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 4", 'search includes pairs beyond first forty');
    await page.evaluate("document.querySelector('[aria-label=\"Search duo\"]').select()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', windowsVirtualKeyCode: 8 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', windowsVirtualKeyCode: 8 });
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 40", 'search reset starts at forty');
    await page.evaluate("document.querySelector('.fa-duo-table + [aria-hidden]').scrollIntoView({block: 'center'})");
    await page.wait("document.querySelectorAll('.fa-duo-table tbody tr').length === 48", 'remaining pairs load on scroll');
  });
  await check("Tierlist Duos handles loading, empty, unavailable, cached and failed data", async () => {
    for (const state of ['loading', 'empty', 'unavailable', 'stale', 'error']) {
      await navigate(`${fullApp}?duos=${state}`, '.nav-group');
      await nav('Tier list', '.cv-tier-table tbody tr');
      await page.click('.cv-role-tabs button', 'Bot');
      await page.click('.cv-duos-toggle', 'Duos');
      if (state === 'loading') {
        await page.visible('[role="status"][aria-label="Loading bot-lane duos"]');
        await page.visible('.fa-duo-table tbody tr');
      } else if (state === 'empty') await page.text('.panel-empty', 'No bot-lane duo data for this rank yet.');
      else if (state === 'unavailable') await page.text('.ui-notice', 'Duos unavailable');
      else if (state === 'error') {
        await page.text('[role="alert"]', "Couldn't load bot duos.");
        assert.equal(await page.evaluate("document.querySelector('[role=\"alert\"]').textContent.includes('Error:')"), false, 'raw Error: prefix must not reach users');
      }
      else { await page.visible('.fa-duo-table tbody tr'); await page.text('.cached-badge', 'Cached'); }
      await audit();
    }
    await navigate(fullApp, '.nav-group');
  });
  await check("Sidebar Matchups", async () => {
    const podiumArt = () => page.evaluate("getComputedStyle(document.querySelector('.podium-hero')).backgroundImage");
    await poll("sidebar splash to load", async () => (await podiumArt()).includes("url("));
    const previousArt = await podiumArt();
    await nav("Matchups", ".fa-matchup-empty");
    await page.visible(".ui-ambient.is-matchups > img:not([hidden])");
    assert.equal(await podiumArt(), previousArt, "page navigation keeps the same sidebar splash");
    assert.equal(await page.evaluate("document.querySelector('.sidebar [aria-current=page] .nav-item-label')?.textContent"), "Matchups");
    assert.equal(await page.evaluate("[...document.querySelectorAll('.role-tabs button')].some(button => button.textContent === 'Duos')"), false);
  });
  await check('All-champion VOD browser defaults, paging, rows, clearing and side visibility', async () => {
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const base = {title:'League replay',rankClaim:'Master',patch:'26.21',durationSec:1500,moments:[],lane:'mid'};
      const all = Array.from({length:125},(_,i)=>({...base,videoId:'all-vod-'+i,champion:i<64||i===124?103:238,enemy:i<64?238:i===124?157:103,lane:i===124?'top':'mid',patch:i===124?'26.22':'26.21'}));
      window.__vodCalls = [];
      window.__TAURI_INTERNALS__.invoke = (cmd,args) => {
        if(cmd==='get_all_vods') {window.__vodCalls.push(cmd);return Promise.resolve(all);}
        if(cmd==='get_champion_vods') return Promise.resolve(all.filter(v=>v.champion===args.championId));
        return invoke(cmd,args);
      };
    })()`);
    const choose = async (label, prefix) => {
      await page.click(`button[aria-label^="${label}:"]`);
      await page.click('.fa-picker-option', await page.evaluate(`[...document.querySelectorAll('.fa-picker-option')].map(b=>b.textContent.trim()).find(t=>t.startsWith(${JSON.stringify(prefix)}))`));
    };
    await nav('VODs', '.mv-vod-row');
    await page.visible('button[aria-label="Champion: All champions"]');
    await page.visible('button[aria-label="Opponent: Any opponent"]');
    await page.text('.mv-match-count', '125 VODs');
    assert.equal(await page.evaluate("!!document.querySelector('.mv-banner-art')"), false, 'no champion uses a neutral banner');
    await page.text('.mv-champion-picker', 'All champions');
    await page.text('.mv-player-tabs', 'Pros');
    assert.equal(await page.evaluate("document.querySelector('.mv-player-tabs button:last-child').dataset.tooltip"), 'Pros and well-known streamers');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===60", 'all-champion library starts with sixty rows');
    assert.equal(await page.evaluate("document.querySelector('.mv-vod-row').dataset.vodId"), 'all-vod-124@0', 'newest patch first across champions');
    await page.text('.mv-vod-row:first-child .mv-cell-matchup', 'vs Yasuo');
    await page.text('.mv-vod-row:first-child .mv-cell-matchup', 'Top');
    assert.equal(await page.evaluate("document.querySelector('.mv-vod-row:first-child .mv-cell-matchup').querySelectorAll('.champion-icon, .champion-icon-fallback').length"), 2, 'both champions have portraits');
    assert.equal(await page.evaluate("!!document.querySelector('[aria-label=Perspective]')"), false);
    await page.evaluate("document.querySelector('.mv-vod-list').scrollTop=1e6");
    await page.wait("document.querySelectorAll('.mv-vod-row').length===120", 'second page across champions');
    await page.evaluate("document.querySelector('.mv-vod-list').scrollTop=1e6");
    await page.wait("document.querySelectorAll('.mv-vod-row').length===125", 'last page across champions');
    await choose('Opponent', 'Zed');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===60", 'opponent-only filter resets paging');
    assert.equal(await page.evaluate("!!document.querySelector('[aria-label=Perspective]')"), false, 'opponent alone has no reverse toggle');
    await page.click('.mv-matchup-scope button', 'Clear filters');
    await choose('Champion', 'Ahri');
    await page.wait("document.querySelector('.mv-match-count').textContent==='65 VODs'", 'champion filter');
    await page.visible('.mv-banner-art');
    await page.text('.mv-champion-picker', 'Ahri');
    const banner = await page.evaluate("document.querySelector('.mv-filters').getBoundingClientRect().height");
    assert.ok(banner >= 140 && banner <= 170, `desktop banner height: ${banner}`);
    await page.click('.mv-lanes button[aria-label="Top"]');
    await page.text('.mv-match-count', '1 VODs');
    await page.visible('.mv-lanes button[aria-label="Top"][aria-pressed="true"]');
    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await page.text('.mv-match-count', '65 VODs');
    await page.evaluate("document.querySelector('.mv-filter-chips button[aria-label^=\"Rank:\"]').focus()");
    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await page.visible('.fa-picker-popover[aria-label="Rank"]');
    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.wait("!document.querySelector('.fa-picker-popover')", 'rank menu closes with Escape');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    assert.ok(await page.evaluate("(() => { const el = document.querySelector('.mv-filters'); return el.scrollWidth <= el.clientWidth && [...el.querySelectorAll('button')].every(b => b.getBoundingClientRect().right <= el.getBoundingClientRect().right); })()"), 'banner controls wrap in a narrow window');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    assert.equal(await page.evaluate("!!document.querySelector('[aria-label=Perspective]')"), false, 'champion alone has no reverse toggle');
    await choose('Opponent', 'Zed');
    await page.visible('.mv-segment[aria-label="Perspective"]');
    await page.click('.mv-segment[aria-label="Perspective"] button:last-child');
    await page.text('.mv-vod-list[aria-label="From Zed’s side"]', 'vs Ahri');
    await choose('Champion', 'All champions');
    await page.visible('button[aria-label="Champion: All champions"]');
    await page.text('.mv-match-count', '125 VODs');
    await page.visible('button[aria-label="Opponent: Any opponent"]');
    assert.equal(await page.evaluate("!!document.querySelector('[aria-label=Perspective]')"), false, 'clearing champion clears reverse mode');
    await choose('Champion', 'Ahri');
    await nav('Dashboard', '.match-row');
    await nav('VODs', '.mv-vod-row');
    await page.visible('button[aria-label="Champion: All champions"]');
    await page.text('.mv-match-count', '125 VODs');
    assert.deepEqual(await page.evaluate('window.__vodCalls'), ['get_all_vods'], 'changing filters reuses the aggregate library');
  });
  await check('VODs section champion pick, matchup entry, perspectives and library rules', async () => {
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const base = {title:'Ahri vs Zed',rankClaim:'Grandmaster',region:'KR',patch:'26.21',durationSec:1500,moments:[],enemy:238,lane:'mid'};
      const own = [
        {...base,videoId:'anonymous01',uploaded:'2026-11-02'},
        {...base,videoId:'named-old01',player:'Faker',uploaded:'2026-10-01'},
        {...base,videoId:'named-new01',player:'Ruler',uploaded:'2026-11-01',patchEstimated:true},
        {...base,videoId:'named-tie01',player:'Peyz',uploaded:'2026-11-01'},
        {...base,videoId:'patch-new01',patch:'26.22'},
        ...Array.from({length:3},(_,i)=>({...base,videoId:'match-vod0'+i,patch:'26.20'})),
        ...Array.from({length:5},(_,i)=>({...base,videoId:'other-vod0'+i,enemy:157,lane:'top',player:i===0?'Solo player':undefined,patch:'26.20'}))
      ];
      const reverse = [{...base,videoId:'reverse-mid',enemy:103,player:'Zed player'}, {...base,videoId:'reverse-top',enemy:103,lane:'top'}];
      window.__TAURI_INTERNALS__.invoke = (cmd,args) => cmd === 'get_all_vods' ? Promise.resolve([...own.map(v=>({...v,champion:103})),...reverse.map(v=>({...v,champion:238}))])
        : cmd === 'get_champion_vods' ? Promise.resolve(args.championId===103?own:args.championId===238?reverse:[])
        : cmd === 'get_matchup_vods' ? Promise.resolve(args.championId===103 && args.enemyChampionId===238 ? own.filter(v=>v.enemy===238&&v.lane===args.position):[])
        : cmd === 'player_photo' ? Promise.reject('No fixture photo') : invoke(cmd,args);
    })()`);
    await nav('Matchups', '.fa-matchup-empty');
    await page.click('.fa-champion-card[data-champion-id="103"]');
    await page.click('.fa-champion-card[data-champion-id="238"]');
    await page.text('.mv-entry', '8 VODs for Ahri vs Zed');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.mg-workspace-tabs button')].some(b=>b.textContent==='VODs')"), false);
    await page.click('.mv-entry button', 'Watch');
    await page.text('nav button[aria-current="page"]', 'VODs');
    await page.click('button[aria-label="Back"]');
    await page.visible('.mg-guide-view');
    await page.text('.mg-context', 'Ahri vs Zed');
    await page.click('.mg-context button', await page.evaluate("[...document.querySelectorAll('.mg-context button')].find(b=>b.textContent.includes('Watch')).textContent"));
    await page.text('.mv-matchup-scope', 'Ahri vs Zed Mid');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===8", 'entry filters champion, opponent and lane');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.mv-vod-row')].map(r=>r.dataset.vodId)"), ['patch-new01@0','named-new01@0','named-tie01@0','named-old01@0','anonymous01@0','match-vod00@0','match-vod01@0','match-vod02@0']);
    await page.text('.mv-cell-patch', '26.21');
    await page.text('.mv-cell-patch [data-tooltip="Estimated from the upload date"]', 'est.');
    await page.text('.mv-vod-row[data-vod-id="anonymous01@0"] strong', 'Ranked replay');
    await page.click('.mv-segment[aria-label="Players"] button:last-child');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===3", 'named players include people without teams');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.mv-vod-row')].every(r=>!r.querySelector('.mv-team-tag'))"));
    await page.click('button[aria-label^="Rank:"]');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].filter(b=>b.querySelector('.fa-picker-count')?.textContent==='0').every(b=>b.disabled)"), 'zero-count options cannot be chosen');
    await page.click('.fa-picker-option[aria-pressed="true"]');
    await page.click('.mv-segment[aria-label="Perspective"] button:last-child');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===1", 'reverse mid games only');
    await page.text('.mv-vod-list[aria-label="From Zed’s side"]', 'Zed player');
    assert.equal(await page.evaluate("!!document.querySelector('.mv-filters')"), true, 'under eight keeps the navigation filters');
    await page.click('.mv-matchup-scope button');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===13", 'browse all clears filters and perspective');
    await page.click('button[aria-label="Champion: Ahri"]');
    await page.type('.fa-picker-search input', 'Zed');
    await page.click('.fa-picker-option', await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].map(b=>b.textContent.trim()).find(t=>t.startsWith('Zed'))"));
    await page.wait("document.querySelectorAll('.mv-vod-row').length===2", 'searchable champion picker loads Zed');
    assert.equal(await page.evaluate("!!document.querySelector('.mv-filters')"), true);
    await nav('Dashboard', '.match-row');
    await nav('VODs', '.mv-vod-row');
    await page.visible('button[aria-label="Champion: All champions"]');
    await page.wait("document.querySelectorAll('.mv-vod-row').length===15", 'navigation resets to all champions');
    await page.click('button[aria-label="Champion: All champions"]');
    await page.type('.fa-picker-search input', 'Teemo');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].find(b=>b.textContent.startsWith('Teemo'))?.disabled"), 'champions with zero VODs are disabled');
    await page.click('button[aria-label="Champion: All champions"]');
    await nav('Matchups', '.fa-matchup-empty');
    await page.click('.fa-champion-card[data-champion-id="17"]');
    await page.click('.fa-show-all');
    await page.click('.fa-champion-card[data-champion-id="238"]');
    await page.text('.mv-entry', 'No VODs for this matchup');
    await page.click('.mv-entry button', 'Browse all Teemo VODs');
    await page.visible('button[aria-label="Champion: Teemo"]');
  });
  await check('VOD player controls and persistent mini player', async () => {
    await navigate(fullApp, '.match-row');
    await page.evaluate("localStorage.setItem('swapper.vodMomentsHidden','0')");
    await page.evaluate(`(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      // A bright headshot for one pro and a dark CDN-style silhouette for another; everyone else has none.
      const photos = { 'Fixture Pro 1': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFklEQVR4nGO8c+nEfwY8gAmf5PBRAACRSQOFCSL1+gAAAABJRU5ErkJggg==', 'Fixture Pro 2': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR4nGPk4eH7z4AHMOGTHD4KADM1ATVHev50AAAAAElFTkSuQmCC' };
      const playableVods = [{
        videoId:'A_b-cD12345',startSec:0,endSec:1200,title:'Ahri vs Zed, Challenger mid lane',player:'?',rankClaim:'Challenger',patch:'26.22',durationSec:1746,
        moments:[{atSec:184,label:'Ahri takes down Zed',kind:'kill',section:'early-lane'},{atSec:412,label:'Second fight',kind:'teamfight'}, {atSec:416,label:'Dragon secured',kind:'dragon'}, {atSec:710,label:'Ahri catches Zed at river',kind:'kill'}, {atSec:903,label:'Zed takes down Ahri',kind:'death'}, {atSec:1200,label:'Ahri wins the final fight',kind:'kill'}]
      }, {videoId:'B_b-cD12345',title:'Ahri vs Zed, KR Master mid lane',player:'Fixture Pro 3',rankClaim:'KR Master',patch:'26.22',durationSec:1500,result:'L',uploaded:'2026-01-05',moments:[]}].map(vod => ({...vod, enemy:238, lane:'mid'}));
      window.__TAURI_INTERNALS__.invoke = (cmd, args) => cmd === 'player_photo'
        ? (photos[args.player] ? Promise.resolve(photos[args.player]) : Promise.reject('That player photo is unavailable.'))
        : cmd === 'get_matchup_vods' ? Promise.resolve(playableVods)
        : cmd === 'get_all_vods' ? import('/src/full-app/fixtures/ahriChampionVods.ts').then(({ahriChampionVods}) => [...ahriChampionVods, ...playableVods].map(vod=>({...vod,champion:103})))
        : cmd === 'get_champion_vods' && args.championId === 103 ? import('/src/full-app/fixtures/ahriChampionVods.ts').then(({ahriChampionVods}) => [...ahriChampionVods, ...playableVods])
        : invoke(cmd, args);
    })()`);
    await nav('Matchups', '.fa-matchup-empty');
    await page.click('.fa-champion-card[data-champion-id="103"]');
    await page.click('.fa-champion-card[data-champion-id="238"]');
    await page.text('.mv-entry', '2 VODs for Ahri vs Zed');
    await page.click('.mv-entry button', 'Watch');
    await page.text('nav button[aria-current="page"]', 'VODs');
    await screenshot('vod-library-redesign', 1920, 1080);
    // Every Ahri VOD: the dev fixture holds 1,205 across 19 opponents and three lanes.
    await page.click('.mv-matchup-scope button');
    await page.wait("document.querySelectorAll('.mv-vod-row').length === 60", 'a 1,205-VOD library renders its first step');
    await page.text('.mv-match-count', '1,207 VODs');
    const row = name => `[...document.querySelectorAll('.mv-vod-row')].find(row => row.querySelector('.mv-who-line strong').textContent === ${JSON.stringify(name)})`;
    await page.wait(`!!${row('Fixture Pro 1')}?.querySelector('img.mv-row-photo')`, 'a pro with a real headshot shows it');
    assert.ok(await page.evaluate(`!${row('Fixture Pro 2')}.querySelector('img.mv-row-photo') && !!${row('Fixture Pro 2')}.querySelector('.mv-row-initials')`), 'a silhouette placeholder falls back to the rank crest');
    await screenshot('vod-library-photos', 1920, 1080);
    assert.ok(await page.evaluate("(() => { const row = document.querySelector('.mv-vod-row'), cells = [...row.children].map(c => c.getBoundingClientRect()); return Math.max(...cells.slice(1).map((c,i) => c.left - cells[i].right)) < row.getBoundingClientRect().width * .4; })()"), 'no dead column gap');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.mv-thumb')].every(t => Math.abs(t.getBoundingClientRect().width / t.getBoundingClientRect().height - 16/9) < .02)"), 'thumbnail tiles keep 16:9');
    await page.wait("[...document.querySelectorAll('.mv-vod-row')].filter(r => r.dataset.vodId.startsWith('fixture-')).every(r => r.querySelector('.mv-thumb > .mv-thumb-splash'))", 'fixture thumbnails use champion splash art');
    assert.deepEqual(await page.evaluate(`(() => { const thumb = ${row('Fixture Pro 1')}.querySelector('.mv-thumb'); return { hidden: thumb.getAttribute('aria-hidden'), count: thumb.querySelector('.mv-thumb-moments').textContent, flag: !!thumb.querySelector('.mv-thumb-moments svg') }; })()`), { hidden: 'true', count: '4', flag: true }, 'moments count and flag sit inside the hidden thumbnail');
    assert.ok(await page.evaluate(`!${row('Fixture Pro 3')}.querySelector('.mv-thumb-moments')`), 'zero moments hides the thumbnail badge');
    assert.equal(await page.evaluate("document.querySelector('.mv-vod-head .is-end').textContent"), 'Result');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.mv-cell-chips')].every(cell => !cell.querySelector('.mv-moments, .mv-chip'))"), 'the right column contains only the result');

    assert.ok(await page.evaluate("![...document.querySelectorAll('.mv-filters .fa-picker')].some(b => /Sort|patch first|Shortest|Longest/.test(b.getAttribute('aria-label')))"), 'no sort picker');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.mv-vod-row')].every(row => row.getBoundingClientRect().height <= 88)"), 'one dense row per VOD');
    await page.evaluate("document.querySelector('.mv-vod-list').scrollTop = 1e6");
    await page.wait("document.querySelectorAll('.mv-vod-row').length === 120", 'scrolling renders the next step');
    await page.click('button[aria-label^="Opponent:"]');
    await page.visible('.fa-picker-option .champion-icon, .fa-picker-option .champion-icon-fallback');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].every(b => !b.querySelector('span').textContent.includes('·') && /^[\\d,]+$/.test(b.querySelector('.fa-picker-count').textContent))"), 'opponent counts sit apart from names');
    await page.evaluate("document.querySelector('.fa-picker-search input').focus()");
    await screenshot('vod-opponent-picker');
    await page.click('.fa-picker-option', await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].map(b => b.textContent.trim()).find(t => t.startsWith('Yasuo'))"));
    await page.wait("/VODs/.test(document.querySelector('.mv-match-count').textContent) && [...document.querySelectorAll('.mv-vod-row')].every(row => row.getAttribute('aria-label').includes('vs Yasuo'))", 'opponent filter');
    await page.click('.mv-segment[aria-label="Players"] button:last-child');
    await page.wait("[...document.querySelectorAll('.mv-vod-row')].every(row => !row.querySelector('strong.is-unnamed'))", 'named players filter');
    await screenshot('vod-library-filtered');
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    assert.ok(await page.evaluate("[...document.querySelectorAll('.mv-vod-row')].every(row => row.querySelector('.mv-who-line strong').checkVisibility() && row.querySelector('.mv-cell-length').checkVisibility() && row.scrollWidth <= row.clientWidth && row.getBoundingClientRect().height <= 88)"), 'small windows keep player, length and one dense row without overflow');
    await audit();
    await screenshot('vod-library-filtered-small', 1000, 700);
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click('.mv-segment[aria-label="Players"] button:first-child');
    await page.click('button[aria-label^="Opponent:"]');
    await page.click('.fa-picker-option', await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].map(b => b.textContent.trim()).find(t => t.startsWith('Zed'))"));
    await page.click('button[aria-label^="Patch:"]');
    await page.click('.fa-picker-option', await page.evaluate("[...document.querySelectorAll('.fa-picker-option')].map(b => b.textContent.trim()).find(t => t.startsWith('Patch 26.22'))"));
    await page.wait("document.querySelectorAll('.mv-vod-row').length === 2", 'back to the matchup list');
    await page.evaluate("window.__peer = null; window.__commands = []; addEventListener('message', e => { try { const d = JSON.parse(e.data); if (d.event === 'testViewport') window.__peer = d; if (d.event === 'testCommand') window.__commands.push(`${d.func}:${(d.args ?? []).join(',')}`); } catch {} })");
    await page.click('.mv-vod-row[data-vod-id="A_b-cD12345@0"]');
    await page.visible('.mv-embed iframe');
    assert.ok(await page.evaluate("new URL(document.querySelector('.mv-embed iframe').src).searchParams.get('controls') === '1' && !document.querySelector('.mv-quality-button, .mv-track, .mv-speed-button, .mv-time, .mv-control-row')"), "YouTube's own controls, with no second transport of ours");
    assert.ok(await page.evaluate("(() => { const h = document.querySelector('.mv-watch-header').getBoundingClientRect(); return h.bottom <= document.querySelector('.mv-embed').getBoundingClientRect().top; })()"), 'header stays above the picture');
    assert.ok(await page.evaluate("!document.querySelector('.mv-watch-header').textContent.includes('?')"), 'unknown pilot player is never displayed as a question mark');
    await page.text('.mv-header-matchup', 'Ahri');
    await page.text('.mv-header-matchup', 'vs');
    for (const [width, height] of [[1920, 1080], [1000, 700]]) {
      await screenshot('vod-header', width, height);
      assert.ok(await page.evaluate("(() => { const h = document.querySelector('.mv-watch-header'); return h.scrollWidth <= h.clientWidth && h.getBoundingClientRect().bottom <= document.querySelector('.mv-embed').getBoundingClientRect().top; })()"), 'header wraps without overflow above video');
    }
    // What YouTube sizes quality from: the iframe box and the viewport its document reports.
    const frameSize = "(() => { const f = document.querySelector('.mv-embed iframe'), r = f.getBoundingClientRect(); return { box: `${Math.round(r.width)}x${Math.round(r.height)}`, transform: getComputedStyle(f).transform, peer: window.__peer && `${window.__peer.width}x${window.__peer.height}@${window.__peer.dpr}x` }; })()";
    // Exactly 16:9, rail flush under the picture at its width, everything inside the window without nested scrolling.
    const layout = "(() => { const f = document.querySelector('.mv-embed iframe').getBoundingClientRect(), view = document.querySelector('.mv-player-view').getBoundingClientRect(), rail = document.querySelector('.mv-rail-row')?.getBoundingClientRect(); return { ratio: f.width / f.height, chromeAbove: Math.round(f.top - view.top), chromeBelow: Math.round(view.bottom - f.bottom), railFlush: !rail || (Math.abs(rail.top - (document.querySelector('.mv-video-player.is-fullscreen') ? f.top : f.bottom)) <= 1 && Math.abs(rail.left - f.left) <= 1 && Math.abs(rail.width - f.width) <= 1), inside: view.bottom <= innerHeight + 1 && document.querySelector('.mv-player-view').scrollHeight <= document.querySelector('.mv-player-view').clientHeight + 1 }; })()";
    const fitted = (state, label) => { assert.ok(Math.abs(state.ratio - 16 / 9) < 0.01, `${label}: picture is 16:9, got ${state.ratio}`); assert.ok(state.railFlush, `${label}: rail sits under the picture at its width`); };
    let windowedFrame, windowedLayout;
    for (const [width, height] of [[1920, 1080], [1655, 997], [1280, 820]]) {
      await page.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await page.settle();
      const state = await page.evaluate(layout);
      fitted(state, `${width}×${height}`);
      assert.ok(state.inside, `video, rail and moments fit without nested scrolling at ${width}×${height}`);
      await screenshot('vod-fitted-player', width, height);
      if (width === 1920) { await page.wait("(() => { const r = document.querySelector('.mv-embed iframe').getBoundingClientRect(); return window.__peer && window.__peer.width === Math.round(r.width); })()", 'the video document has the windowed size'); windowedFrame = await page.evaluate(frameSize); windowedLayout = state; }
    }
    await page.evaluate("window.__vodFrame = document.querySelector('.mv-embed iframe'); window.__vodWindow = window.__vodFrame.contentWindow; window.__vodRoot = document.querySelector('.mv-video-player'); true");
    await page.wait("!!document.querySelector('.mv-tick:not(:disabled)')", 'the rail connects to the player');
    assert.ok(await page.evaluate("(() => { const f = document.querySelector('.mv-embed iframe').getBoundingClientRect(), b = document.querySelector('button[aria-label=\"Full screen\"]').getBoundingClientRect(); return Math.abs(b.right - f.right) <= 1 && b.top >= f.bottom - 1 && !document.querySelector('.mv-watch-header button[aria-label=\"Full screen\"]'); })()"), 'fullscreen sits bottom right under the picture, not in the header');
    const sent = (...commands) => page.wait(`window.__commands.slice(-${commands.length}).join(' ') === ${JSON.stringify(commands.join(' '))}`, `YouTube receives ${commands.join(' ')}`);
    await page.click('.mv-moment');
    await sent('seekTo:184,true', 'playVideo:');
    await page.wait("document.querySelector('.mv-tick.is-current')?.getAttribute('aria-label').includes('Ahri takes down Zed') && !!document.querySelector('.mv-moment[aria-current]')", 'rail and sidebar mark the current moment');
    await page.evaluate("document.querySelector('.mv-video-player').dispatchEvent(new KeyboardEvent('keydown',{key:']',bubbles:true}))");
    await sent('seekTo:412,true', 'playVideo:');
    await page.evaluate("document.querySelector('.mv-video-player').dispatchEvent(new KeyboardEvent('keydown',{key:'l',bubbles:true}))");
    await sent('seekTo:422,true');
    await page.evaluate("document.querySelector('.mv-video-player').dispatchEvent(new KeyboardEvent('keydown',{key:'k',bubbles:true}))");
    await sent('pauseVideo:');
    const tick = await page.evaluate("(() => { const r = document.querySelector('.mv-tick[aria-label*=\"Ahri takes down Zed\"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...tick });
    await page.wait("[...document.querySelectorAll('.mv-tip')].some(tip => tip.checkVisibility() && tip.querySelector('.mv-portraits .champion-icon') && tip.textContent.includes('3:04'))", 'hovering a tick shows its moment with champion portraits');
    await screenshot('vod-player-polished');
    await page.text('.mv-tick-count', '2');
    await page.click('.mv-tick[aria-label*="Second fight"]');
    await sent('seekTo:412,true', 'playVideo:');
    await page.text('.mv-player-name', 'Challenger replay');
    const noOverlap = "(() => { const f = document.querySelector('.mv-embed iframe').getBoundingClientRect(); return [...document.querySelectorAll('.mv-video-player button, .mv-tip, .mv-notice, .mv-game-over, .mv-side, .mv-mini-actions')].filter(e => e.checkVisibility()).every(e => { const r = e.getBoundingClientRect(); return r.bottom <= f.top || r.top >= f.bottom || r.right <= f.left || r.left >= f.right; }); })()";
    assert.ok(await page.evaluate(noOverlap), 'inline tools stay outside the iframe');
    await page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await page.evaluate("(() => { const r = document.querySelector('.mv-tick').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()") });
    assert.ok(await page.evaluate(noOverlap), 'moment tooltips stay below the iframe');
    await page.click('button[aria-label="Full screen"]');
    await page.visible('.mv-video-player.is-fullscreen');
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    const videoOnly = "(() => { const root = document.querySelector('.mv-video-player'), f = root.querySelector('iframe').getBoundingClientRect(); return f.top === 0 && f.left === 0 && Math.abs(f.width - innerWidth) <= 1 && Math.abs(f.height - innerHeight) <= 1 && !root.querySelector('button, header, .mv-side, .mv-rail-row, .mv-notice, .mv-game-over, .mv-tip') && [...root.querySelectorAll('*')].every(e => e.contains(root.querySelector('iframe'))); })()";
    assert.ok(await page.evaluate(videoOnly), 'fullscreen contains only the video, with no overlays');
    await screenshot('vod-fullscreen-redesign', 1920, 1080);
    await page.evaluate("window.dispatchEvent(new MessageEvent('message', { source: document.querySelector('.mv-embed iframe').contentWindow, origin: 'https://www.youtube-nocookie.com', data: JSON.stringify({event:'infoDelivery',info:{currentTime:1201,playerState:1}}) }))");
    await page.visible('.mv-game-over');
    assert.ok(await page.evaluate("!document.querySelector('.mv-video-player.is-fullscreen') && document.querySelector('.mv-game-over').getBoundingClientRect().top >= document.querySelector('.mv-embed iframe').getBoundingClientRect().bottom"), 'segment end exits fullscreen and puts actions below the picture');
    await screenshot('vod-segment-end');
    await page.click('.mv-game-over button', 'Keep watching');
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.evaluate("window.__nativeFullscreen = window.__vodRoot.requestFullscreen; window.__vodRoot.requestFullscreen = () => Promise.reject(new Error('test refused fullscreen'))");
    await page.click('button[aria-label="Full screen"]');
    await page.wait("document.querySelector('.mv-video-player').matches(':popover-open')", 'Tauri fallback uses top layer');
    assert.ok(await page.evaluate("(() => { const r = document.querySelector('.mv-video-player').getBoundingClientRect(); return r.top === 0 && r.left === 0 && r.bottom === innerHeight && r.right === innerWidth && document.querySelector('.mv-embed iframe') === window.__vodFrame; })()"), 'fallback fills viewport without remounting the video');
    await screenshot('vod-fullscreen-fallback');
    await page.evaluate("document.querySelector('.mv-video-player').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await page.wait("!document.querySelector('.mv-video-player').matches(':popover-open') && !document.querySelector('.mv-video-player.is-fullscreen')", 'Escape exits fallback fullscreen');
    await page.evaluate("window.__vodRoot.requestFullscreen = window.__nativeFullscreen");
    // Some WebViews cannot provide either top-layer API. The CSS fallback must
    // still escape shell containment, hide its title bar and fill the viewport.
    await page.evaluate("window.__nativePopover = window.__vodRoot.showPopover; window.__vodRoot.showPopover = undefined; window.__vodRoot.requestFullscreen = () => Promise.reject(new Error('test CSS-only fullscreen'))");
    await page.click('button[aria-label="Full screen"]');
    await page.visible('.mv-video-player.is-fullscreen');
    await page.settle();
    assert.ok(await page.evaluate("(() => { const r = document.querySelector('.mv-video-player').getBoundingClientRect(); return r.top === 0 && r.left === 0 && r.bottom === innerHeight && r.right === innerWidth && !document.querySelector('.title-bar').checkVisibility() && document.querySelector('.mv-video-player').contains(document.elementFromPoint(10, 10)); })()"), 'CSS-only fullscreen covers the shell and every viewport edge');
    await screenshot('vod-fullscreen-css-fallback');
    await page.evaluate("document.querySelector('.mv-video-player').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await page.visible('.title-bar');
    await page.evaluate("window.__vodRoot.requestFullscreen = window.__nativeFullscreen; window.__vodRoot.showPopover = window.__nativePopover");
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    await audit();
    await screenshot('vod-player-small', 1000, 700);
    fitted(await page.evaluate(layout), '1000×700');
    assert.ok(await page.evaluate("document.querySelector('.mv-player-view').scrollWidth <= document.querySelector('.mv-player-view').clientWidth"), 'narrow player has no horizontal overflow');
    assert.ok(await page.evaluate("document.querySelector('.mv-rail-row').getBoundingClientRect().bottom <= innerHeight"), 'small-window moment rail remains visible');
    await page.click('.mv-moment[aria-label*="final fight"]');
    await screenshot('vod-story-small', 1000, 700);
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click('.mv-section-link');
    await page.visible('.mg-guide-view');
    await page.visible('.is-mini iframe');
    assert.ok(await page.evaluate(noOverlap), 'mini controls stay outside the iframe');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.is-mini iframe')).pointerEvents"), 'none');
    for (const [label, command] of [['Pause video','pauseVideo'],['Play video','playVideo'],['Mute video','mute'],['Unmute video','unMute']]) {
      await page.evaluate("window.__commands = []");
      await page.click(`.mv-mini-actions button[aria-label="${label}"]`);
      await page.wait(`window.__commands.includes(${JSON.stringify(command + ':')})`, `mini sends ${command}`);
    }
    const miniBox = () => page.evaluate("(() => {const r=document.querySelector('.is-mini .mv-video-player').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()");
    const originalMini = await miniBox();
    const dragMini = async (x,y,dx,dy) => {
      await page.cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
      await page.cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+dx,y:y+dy,button:'left',buttons:1});
      await page.cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+dx,y:y+dy,button:'left',clickCount:1});
      await page.settle();
    };
    await dragMini(originalMini.x+35,originalMini.y+25,-100,-80);
    const movedMini = await miniBox();
    assert.ok(movedMini.x < originalMini.x-50 && movedMini.y < originalMini.y-50, 'drag moves mini');
    for (const corner of ['nw','ne','sw','se']) {
      const before = await miniBox();
      const west = corner.includes('w'), north = corner.includes('n');
      const handle = await page.evaluate(`(() => {const h=document.querySelector('.mv-mini-resize[data-corner="${corner}"]'),r=h.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,cursor:getComputedStyle(h).cursor};})()`);
      assert.equal(handle.cursor, ['nw','se'].includes(corner) ? 'nwse-resize' : 'nesw-resize');
      assert.ok(await page.evaluate(`(() => {const h=document.querySelector('.mv-mini-resize[data-corner="${corner}"]').getBoundingClientRect(),v=document.querySelector('.is-mini iframe').getBoundingClientRect();return h.right<=v.left || h.left>=v.right || h.bottom<=v.top || h.top>=v.bottom;})()`), `${corner} handle stays outside picture`);
      await dragMini(handle.x,handle.y,west ? -40 : 40,north ? -22.5 : 22.5);
      const after = await miniBox();
      assert.ok(after.width > before.width+30, `${corner} resizes mini`);
      assert.ok(Math.abs((west ? after.x+after.width : after.x)-(west ? before.x+before.width : before.x))<1, `${corner} anchors opposite x`);
      assert.ok(Math.abs((north ? after.y+after.height : after.y)-(north ? before.y+before.height : before.y))<1, `${corner} anchors opposite y`);
      assert.ok(await page.evaluate("(() => {const r=document.querySelector('.is-mini iframe').getBoundingClientRect();return Math.abs(r.width/r.height-16/9)<.01;})()"), `${corner} preserves aspect`);
      if (corner !== 'se') {
        const handleAfter = await page.evaluate(`(() => {const r=document.querySelector('.mv-mini-resize[data-corner="${corner}"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
        await dragMini(handleAfter.x,handleAfter.y,west ? 40 : -40,north ? 22.5 : -22.5);
      }
    }
    const resizedMini = await miniBox();
    assert.ok(await page.evaluate("JSON.parse(localStorage.getItem('swapper.vodMiniPlacement')).width > 360"), 'size and position are saved');
    for (const type of ['mousePressed','mouseReleased']) await page.cdp.send('Input.dispatchMouseEvent',{type,x:resizedMini.x+35,y:resizedMini.y+25,button:'left',clickCount:2});
    await page.settle();
    const resetMini = await miniBox();
    assert.ok(Math.abs(resetMini.x-originalMini.x)<2 && Math.abs(resetMini.width-originalMini.width)<2, 'header double click resets placement');

    assert.ok(await page.evaluate(`(() => {const b=document.querySelector('.mg-tabs button[role="tab"]:last-of-type');const r=b.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===b;})()`), 'mini player leaves guide section tabs reachable');
    assert.ok(await page.evaluate("document.querySelector('.mv-embed iframe') === window.__vodFrame && window.__vodFrame.contentWindow === window.__vodWindow"), 'guide navigation must retain the iframe and its browsing context');
    assert.ok(await page.evaluate("(() => { const f = document.querySelector('.is-mini iframe').getBoundingClientRect(); return Math.abs(f.width / f.height - 16 / 9) < 0.01 && !document.querySelector('.is-mini :is(.mv-rail-row, .mv-side, .mv-watch-header)'); })()"), 'the mini player is a 16:9 video without rail, sidebar or header');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {event:'champ_select',payload:{phase:'ChampSelect'}})");
    await page.settle();
    assert.ok(await page.evaluate("window.__vodFrame.isConnected"), 'entering draft must not stop the VOD');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {event:'champ_select',payload:{phase:'None'}})");
    await page.evaluate("window.previewGamePhase('InProgress')");
    await page.wait("Array.from(document.querySelectorAll('nav button')).some(button => button.getAttribute('aria-label') === 'Live game' && button.querySelector('.nav-badge.live'))", 'combined draft route stays available during playback');
    assert.ok(await page.evaluate("window.__vodFrame.isConnected"), 'starting a game must not stop the VOD');
    await page.evaluate("window.previewGamePhase('None')");
    await screenshot('vod-mini-player');
    await page.click('.is-mini .mv-embed');
    await page.visible('.mv-player-view:not(.is-mini) iframe');
    assert.ok(await page.evaluate("document.querySelector('.mv-embed iframe') === window.__vodFrame"));
    await nav('Settings', '.full-app-embed');
    assert.ok(await page.evaluate("document.querySelector('.is-mini iframe') === window.__vodFrame"), 'settings retains the same player');
    await page.click('button[aria-label="Close mini player"]');
    await page.wait("!document.querySelector('.mv-embed iframe')", 'mini player closed');
    await nav('VODs', '.mv-vod-row');
    await page.visible('.mv-vod-row');
    // Most VODs have no key moments: then the picture takes the whole width, with only the fullscreen bar below it.
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await page.click('.mv-vod-row[data-vod-id="B_b-cD12345@0"]');
    await page.visible('.mv-embed iframe');
    await page.settle();
    const plain = await page.evaluate("(() => { const f = document.querySelector('.mv-embed iframe').getBoundingClientRect(), stage = document.querySelector('.mv-stage').getBoundingClientRect(); return { none: !document.querySelector('.mv-side, .mv-rail, .mv-chapters') && document.querySelectorAll('.mv-rail-row button').length === 1, filled: Math.abs(f.width - stage.width) <= 1 || Math.abs(f.height + 32 - stage.height) <= 1, facts: document.querySelector('.mv-facts').textContent }; })()");
    assert.ok(plain.none && plain.filled, `no moments: no sidebar or rail, only fullscreen below, and the picture fills its space (${JSON.stringify(plain)})`);
    assert.ok(/Patch 26.22/.test(plain.facts) && /Jan 5, 2026/.test(plain.facts), `header facts: patch and upload date (${plain.facts})`);
    await page.text('.mv-header-rank', 'Master');
    fitted(await page.evaluate(layout), 'no moments');
    const plainFrame = await page.evaluate(frameSize);
    await screenshot('vod-player-no-moments', 1920, 1080);
    await page.click('button[aria-label="Full screen"]');
    await page.visible('.mv-video-player.is-fullscreen');
    await page.settle();
    assert.ok(await page.evaluate(videoOnly), 'fullscreen without moments is video only');
    console.log(`  no-moment VOD at 1920x1080: windowed ${JSON.stringify(plainFrame)} | fullscreen ${JSON.stringify(await page.evaluate(frameSize))}`);
    await page.evaluate("document.querySelector('.mv-video-player').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await page.wait("!document.fullscreenElement && !document.querySelector('.mv-video-player.is-fullscreen')", 'Escape leaves fullscreen');
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click('.mv-back');
    await page.visible('.mv-vod-row');
    await page.evaluate("window.previewGamePhase('InProgress')");
    await page.text('nav button[aria-current="page"]', 'Live game');
    // The lazy Live Game page must commit before the game ends; otherwise the matchup page never unmounts and the next check inherits it.
    await page.visible(':is(.lg, .lg-empty, .ui-notice)');
    await page.evaluate("window.previewGamePhase('None')");
  });
  await check("Matchups champion grid fills the page at desktop widths", async () => {
    await navigate(fullApp, ".match-row");
    await nav("Matchups", ".fa-matchup-empty");
    await championGridLayout();
  });
  await check("Matchups Auto ignores a recent off-role pick", async () => {
    await navigate(fullApp + "?matchup-roles", ".match-row");
    await nav("Matchups", ".fa-matchup-empty");
    await page.click(".fa-quick-pick");
    await page.text('.role-tabs button[aria-pressed="true"]', "Auto");
    await page.text(".fa-matchup-picks .cs-slot.is-you", "LeBlanc");
    await page.text(".fa-matchup-context", "Mid");
    assert.equal(await page.evaluate("document.querySelector('.selected-champion')"), null);
    assert.equal(await page.evaluate("document.querySelector('.fa-champion-card[data-champion-id=\"222\"]')"), null);
  });
  await check("Matchups opponent selection shows your champion versus an empty role slot", async () => {
    await navigate(fullApp + "?matchup-roles", ".match-row");
    await nav("Matchups", ".fa-matchup-empty");
    await page.click(".fa-quick-pick");
    await page.visible(".fa-matchup-picks .cs-slot.is-you");
    await page.text(".fa-matchup-picks .cs-slot.is-you", "LeBlanc");
    await page.text(".fa-matchup-picks .cs-slot.is-empty", "Mid");
    await page.visible(".fa-matchup-picks .cs-slot.is-empty .cs-slot-placeholder");
    await page.text(".fa-matchup-vs", "VS");
    assert.equal(await page.evaluate("document.querySelector('.fa-champion-grid [data-champion-id=\"7\"]')"), null);
    await championGridLayout();
  });
  await check("Matchups hero omits step labels and offers a repick button", async () => {
    assert.equal(await page.evaluate("document.querySelector('.fa-matchup-empty').textContent.includes('Step 2 of 2')"), false);
    await page.visible('button[aria-label="Change your champion"]');
    await searchPillFocus();
    const button = 'button[aria-label="Change your champion"]';
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
    await page.wait("getComputedStyle(document.querySelector('.fa-repick')).opacity === '0'", "repick overlay hidden at rest");
    const position = await page.evaluate("(() => { const r = document.querySelector('.fa-repick').getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2}; })()");
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...position });
    await page.wait("getComputedStyle(document.querySelector('.fa-repick')).opacity === '1'", "repick overlay on hover");
    await page.click(button);
    await page.text(".fa-matchup-prompt h2", "Pick your champion");
    assert.equal(await page.evaluate("document.querySelector('.fa-matchup-empty').textContent.includes('Step 1 of 2')"), false);
    await page.click(".fa-quick-pick");
    await page.visible(button);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
    await page.evaluate("document.querySelector('.search-pill input').focus()");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await page.wait("document.activeElement.matches('.fa-repick:focus-visible') && getComputedStyle(document.activeElement).opacity === '1'", "repick overlay on keyboard focus");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await page.text(".fa-matchup-prompt h2", "Pick your champion");
    await page.click(".fa-quick-pick");
    await page.text(".fa-matchup-picks .cs-slot.is-you", "LeBlanc");
  });
  await check("Matchups grid suggests opponents, shows all and opens on the second pick", async () => {
    await page.click(".fa-show-all");
    await page.visible('.fa-champion-card[data-champion-id="222"]');
    await page.visible('.fa-show-all[aria-pressed="true"]');
    assert.equal(await page.evaluate("document.querySelector('.fa-champion-grid [data-champion-id=\"7\"]')"), null);
    await screenshot("matchups-opponents-all");
    await screenshot("matchups-opponents-all", 1920, 1080);
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click(".fa-show-all");
    assert.equal(await page.evaluate("document.querySelector('.fa-champion-card[data-champion-id=\"222\"]')"), null);
    await page.click('.fa-champion-card[data-champion-id="103"]');
    await page.text('[aria-label="Matchup"]', "LeBlanc");
    await page.text('[aria-label="Matchup"]', "Ahri");
    await page.text('[aria-label="Matchup"]', "Mid");
    await page.text('[aria-label="Matchup"]', "47.6");
    assert.equal(await page.evaluate("document.querySelector('.fa-champion-grid')"), null);
    assert.equal(await page.evaluate("document.activeElement.textContent"), "← Opponents");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.text(".fa-matchup-picks .cs-slot.is-you", "LeBlanc");
    assert.equal(await page.evaluate("document.activeElement.getAttribute('aria-label')"), "Search champion");
    await page.click('.fa-champion-card[data-champion-id="103"]');
    await page.text('[aria-label="Matchup"]', "Ahri");
    // The existing detail pickers and matchup strip still change the opponent.
    await page.click('button[aria-label^="Opponent:"]');
    await page.click(".fa-picker-option", "Darius");
    await page.text('[aria-label="Matchup"]', "Darius");
    await page.click('.fa-matchup-card[data-tooltip^="Jax:"]');
    await page.text('[aria-label="Matchup"]', "Jax");
    await searchPillFocus('.fa-strip-search');
    await page.evaluate("document.activeElement.blur()");
  });
  await check("Matchups can undo picks, search and choose with the keyboard", async () => {
    await page.click(".back-to-list", "← Opponents");
    await page.text(".fa-matchup-picks .cs-slot.is-you", "LeBlanc");
    await page.type('input[aria-label="Search champion"]', "missing-opponent");
    await page.text(".fa-matchup-empty", "No opponent matches");
    const escape = async () => {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    };
    await escape();
    await page.visible('.fa-champion-card[data-champion-id="103"]');
    await escape();
    await page.text(".fa-matchup-prompt h2", "Pick your champion");
    await page.click('.role-tabs button', "Top");
    await page.evaluate("document.querySelector('.fa-champion-card[data-champion-id=\"7\"]').focus()");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await page.text(".fa-matchup-picks .cs-slot.is-empty", "Top");
    await page.click('button[aria-label="Change your champion"]');
    await page.text(".fa-matchup-prompt h2", "Pick your champion");
    await page.click('.role-tabs button', "Auto");
    await page.click(".fa-quick-pick");
    await page.text(".fa-matchup-picks .cs-slot.is-empty", "Mid");
    await page.click('button[aria-label="Change your champion"]');
    await page.text(".fa-matchup-prompt h2", "Pick your champion");
    await navigate(fullApp, ".match-row");
  });
  await check("Sidebar Patch notes", async () => {
    await navigate(fullApp, ".match-row");
    await page.text('nav[aria-label="League pages"] .nav-badge.new', "New");
    await page.click('nav[aria-label="League pages"] button', "Patch notesNew");
    await page.text('nav[aria-label="League pages"] [aria-current="page"]', "Patch notes");
    await page.visible(".pn-entry");
    assert.equal(await page.evaluate("document.querySelector('.sidebar .nav-badge.new')"), null);
    await page.text(".pn-entry", "Azir");
    await page.text(".pn-entry", "50/Level");
    await page.text(".pn-patch-line h2", "Patch 26.21");
    await page.text(".pn-summary", "2 buffs");
    await page.text(".pn-summary", "1 nerf");
    await page.text(".pn-summary", "1 adjustment");
    // The overview groups champions by verdict and jumps to a card.
    await page.text(".pov-group.is-buff", "Azir");
    await page.click(".pov-group.is-buff .pov-champion");
    await page.wait("document.activeElement?.classList.contains('pn-entry') && document.querySelector('.dashboard-main').scrollTop > 0", "overview jump focuses and scrolls to the card");
    await page.wait("(() => { const m = document.querySelector('.dashboard-main'); const t = m.scrollTop; return new Promise(r => setTimeout(() => r(m.scrollTop === t), 300)); })()", "overview scroll settles");
    await page.evaluate("document.activeElement.blur(); document.querySelector('.dashboard-main').scrollTop = 0");
    assert.equal(await page.evaluate("/ARAM|Mayhem|Arena|cosmetic/.test(document.querySelector('.pn-page').textContent)"), false);
    assert.equal(await page.evaluate("document.querySelector('.pn-bugfixes').open"), false);
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-checkpoint').length"), 8);
    await page.text('.pn-entry[aria-label="Caitlyn"] h4', "Q - Piltover Peacemaker");
    await page.text('.pn-entry[aria-label="Caitlyn"] h4', "Passive - Headshot");
    await page.text('.pn-entry[aria-label="Lee Sin"] h4', "R - Dragon's Rage");
    await page.text('.pn-entry[aria-label="Lee Sin"] h4', "E - Tempest");
    await page.wait("Array.from(document.querySelectorAll('.pn-ability-icon')).length === 3 && Array.from(document.querySelectorAll('.pn-ability-icon')).every(img => img.complete && img.naturalWidth > 0)");
    assert.equal(await page.evaluate("Array.from(document.querySelectorAll('.pn-ability-icon')).every(img => img.getBoundingClientRect().left < img.nextElementSibling.getBoundingClientRect().left)"), true, "ability icons appear to the left of the key and name");
    const kick = '.pn-entry[aria-label="Lee Sin"] .pn-group:first-child .pn-after';
    assert.deepEqual(await page.evaluate(`Array.from(document.querySelectorAll('${kick} .is-nerf')).map(el => el.textContent)`), ["150", "350", "550"]);
    assert.equal(await page.evaluate(`document.querySelector('${kick}').querySelector('.is-neutral').textContent`), " / ");
    assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('${kick} .is-neutral')).some(el => el.textContent === '+200')`), true);
    await page.text('.pn-entry[aria-label="Lee Sin"] .pn-tag', "Nerf");
    assert.equal(await page.evaluate("document.querySelector('.pn-entry[aria-label=\"Lee Sin\"] .pn-group:last-child .pn-after .is-nerf').textContent"), "15");
    assert.deepEqual(await page.evaluate("Array.from(document.querySelectorAll('.pn-entry[aria-label=\"Lethal Tempo\"] .pn-after :is(.is-buff, .is-nerf)')).map(el => [el.textContent, el.classList.contains('is-buff') ? 'buff' : 'nerf'])"), [["6", "buff"], ["8", "nerf"]]);
    await page.text('.pn-entry[aria-label="Lethal Tempo"] .pn-tag', "Nerf");
    assert.equal(await page.evaluate("document.querySelector('.pn-entry[aria-label=\"Hubris\"] .pn-after :is(.is-buff, .is-nerf)') === null"), true, "mismatched value shapes stay neutral");
    assert.equal(await page.evaluate("document.querySelector('.pn-entry[aria-label=\"New Preview Relic\"] .pn-entry-letter').textContent"), "N", "unmatched item keeps its letter tile");
    await page.evaluate("document.querySelector('.pn-entry[aria-label=\"Dawncore\"] .item-icon')?.scrollIntoView({ block: 'center', behavior: 'instant' })");
    await page.wait("(() => { const icon = document.querySelector('.pn-entry[aria-label=\"Dawncore\"] .item-icon'); return icon?.complete && icon.naturalWidth > 0; })()", "resolved item uses the existing ItemIcon");
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop = 0");
    assert.equal(await page.evaluate("document.querySelector('.pn-bugfixes').open"), false, "bugfixes are initially collapsed");
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('${kick} .is-nerf')).color === getComputedStyle(document.querySelector('.pn-summary .is-nerf')).color`), true, "numeric nerfs use the loss token");
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.pn-entry[aria-label=\"Azir\"] .pn-after .is-buff')).color === getComputedStyle(document.querySelector('.pn-summary .is-buff')).color"), true, "numeric buffs use the win token");
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    assert.equal(await page.evaluate("(() => { const page = document.querySelector('.pn-page'); const card = document.querySelector('.pn-entry'); return Math.abs(card.getBoundingClientRect().left - page.getBoundingClientRect().left) < 1; })()"), true, "wide cards align with the patch page column");
    assert.equal(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.pn-line')).fontSize) >= 16"), true);
    const checkComparisonLayout = async () => {
      const spacing = await page.evaluate(`(() => {
        const row = document.querySelector('.pn-entry[aria-label="Azir"] .pn-line');
        const label = row.querySelector('.pn-line-label');
        const labelRect = label.getBoundingClientRect();
        const before = row.querySelector('.pn-before').getBoundingClientRect();
        const after = row.querySelector('.pn-after').getBoundingClientRect();
        const arrow = row.querySelector('.pn-arrow');
        const range = document.createRange();
        range.setStart(arrow.firstChild, 0); range.setEnd(arrow.firstChild, 1);
        const glyph = range.getBoundingClientRect();
        const blocks = document.querySelectorAll('.pn-entry[aria-label="Jungle"] .pn-line');
        return { labelAbove: before.top >= labelRect.bottom, labelLeft: Math.abs(before.left - labelRect.left),
          smallerLabel: parseFloat(getComputedStyle(label).fontSize) < parseFloat(getComputedStyle(row).fontSize),
          brighterAfter: getComputedStyle(row.querySelector('.pn-after')).color !== getComputedStyle(row.querySelector('.pn-before')).color,
          blockGap: blocks[1].getBoundingClientRect().top - blocks[0].getBoundingClientRect().bottom,
          beforeGap: glyph.left - before.right, afterGap: after.left - glyph.right,
          arrow: arrow.textContent, sameLine: Math.abs(before.top - after.top) < 2 };
      })()`);
      assert.equal(spacing.arrow, "→");
      assert.equal(spacing.sameLine, true);
      assert.equal(spacing.labelAbove, true, "the stat label sits above its values");
      assert.ok(spacing.labelLeft < 1, "label and values begin at the same left edge");
      assert.equal(spacing.smallerLabel, true);
      assert.equal(spacing.brighterAfter, true);
      assert.ok(spacing.blockGap >= 18, "each change has space before the next block");
      for (const gap of [spacing.beforeGap, spacing.afterGap]) {
        assert.ok(gap >= 10 && gap <= 12, `comparison arrow has a comfortable local gap: ${JSON.stringify(spacing)}`);
      }
    };
    await checkComparisonLayout();
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    await checkComparisonLayout();
    assert.equal(await page.evaluate("document.querySelector('.pn-entry[aria-label=\"Lee Sin\"] .pn-change').getClientRects().length > 1"), true, "long comparisons wrap naturally");
    assert.equal(await page.evaluate("Array.from(document.querySelectorAll('.pn-line')).every(line => line.scrollWidth <= line.clientWidth + 1)"), true, "wrapped comparisons stay inside their cards");
    await screenshot("patch-notes-comparison-small", 760, 820);
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    await screenshot("patch-notes-top");
    const marker = await page.evaluate("document.querySelector('.pn-rail-marker').style.transform");
    await page.click('.pn-checkpoint[aria-label="Read Caitlyn changes"]');
    await page.wait("document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-champions-1'");
    await page.wait("(() => { const main = document.querySelector('.dashboard-main'); const ratio = (document.getElementById('pn-champions-1').getBoundingClientRect().top - main.getBoundingClientRect().top - main.clientTop) / main.clientHeight; return ratio >= .25 && ratio <= .3; })()");
    assert.notEqual(await page.evaluate("document.querySelector('.pn-rail-marker').style.transform"), marker);
    assert.equal(await page.evaluate("window.scrollY"), 0, "the app container owns scrolling");
    const atCaitlyn = await page.evaluate("document.querySelector('.pn-rail-marker').style.transform");
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop += 75");
    await page.wait(`document.querySelector('.pn-rail-marker').style.transform !== ${JSON.stringify(atCaitlyn)}`);
    await page.evaluate("(() => { const main = document.querySelector('.dashboard-main'); const card = document.getElementById('pn-champions-2'); main.scrollTo({ top: main.scrollTop + card.getBoundingClientRect().top - main.getBoundingClientRect().top - main.clientTop - main.clientHeight * .42, behavior: 'instant' }); })()");
    await page.wait("document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-champions-1'");
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop += document.querySelector('.dashboard-main').clientHeight * .04");
    await page.wait("document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-champions-2'", "the next card becomes active as it crosses 40% of the viewport");
    await page.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await page.evaluate("document.querySelector('.pn-checkpoint[aria-label=\"Read Jinx changes\"]').focus()");
    await page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", unmodifiedText: "\r", windowsVirtualKeyCode: 13 });
    await page.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await page.wait("document.activeElement.id === 'pn-champions-2' && document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-champions-2'");
    await page.wait("(() => { const main = document.querySelector('.dashboard-main'); const ratio = (document.activeElement.getBoundingClientRect().top - main.getBoundingClientRect().top - main.clientTop) / main.clientHeight; return ratio >= .25 && ratio <= .3; })()", "keyboard jumps place the focused card below the top quarter");
    await page.click('.pn-checkpoint[aria-label="Read Bugfixes changes"]');
    await page.wait("document.querySelector('.pn-bugfixes').open");
    await page.text(".pn-bugfixes", "Fixed a bug");
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-bugfix-list').length"), 1);
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-bugfix-list > li').length"), 2);
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-bugfixes .pn-entry').length"), 0, "bugfixes are compact rows, not cards");
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-bugfix-wrench').length"), 1);
    await page.wait("(() => { const icon = document.querySelector('.pn-bugfix-list .champion-icon'); return icon?.complete && icon.naturalWidth > 0; })()", "named bugfix uses a champion icon");
    await page.wait("document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-bugfixes'");
    await page.wait("(() => { const main = document.querySelector('.dashboard-main'); return Math.abs(main.scrollTop + main.clientHeight - main.scrollHeight) < 2; })()", "the final checkpoint jump clamps to the bottom");
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 2000, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    await page.click('.pn-checkpoint[aria-label="Read Azir changes"]');
    // The overview sits above the cards, so the first card's jump may stop short of zero; the rail still points at it.
    await page.wait("document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-champions-0'");
    await page.evaluate("document.querySelector('.dashboard-main').scrollTo({ top: 0, behavior: 'instant' })");
    await page.wait("document.querySelector('.dashboard-main').scrollTop === 0 && document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-champions-0'");
    await page.wait("(() => { const marker = document.querySelector('.pn-rail-marker').getBoundingClientRect(); const first = document.querySelector('.pn-checkpoint').getBoundingClientRect(); return Math.abs(marker.top + marker.height / 2 - first.top - first.height / 2) < 1; })()", "the marker is pinned to the first checkpoint at scroll zero");
    await page.evaluate("document.querySelector('.dashboard-main').scrollTop = document.querySelector('.dashboard-main').scrollHeight");
    await page.wait("document.querySelector('.pn-checkpoint[aria-current=location]').getAttribute('aria-controls') === 'pn-bugfixes'", "the bottom selects the final checkpoint even in a tall viewport");
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    await page.evaluate("document.querySelector('.pn-bugfixes').open = false; document.querySelector('.dashboard-main').scrollTop = 0");
    await page.cdp.send("Emulation.setEmulatedMedia", { features: [] });
  });
  await check("Patch notes current and previous", async () => {
    await navigate(fullApp, ".match-row");
    await nav("Patch notes", ".pn-entry");
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-patch-switch button').length"), 2);
    await page.text('.pn-patch-switch [aria-pressed="true"]', "26.21");
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 750, height: 820, deviceScaleFactor: 1, mobile: false });
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.pn-hero-stage')).minHeight"), "210px");
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.pn-hero-backdrop')).height"), "280px");
    await screenshot("patch-notes-narrow", 750, 820);
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click('.pn-patch-switch [aria-label="Patch 26.20, Previous"]');
    await page.text(".pn-patch-line h2", "Patch 26.20");
    await page.text('.pn-patch-switch [aria-pressed="true"]', "26.20");
    await page.text(".pn-patch-line time", "6 October 2026");
    await page.text('.pn-entry[aria-label="Caitlyn"] .pn-tag', "Buff");
    await page.text('.pn-entry[aria-label="Caitlyn"] h4', "Q - Piltover Peacemaker");
    assert.equal(await page.evaluate("document.querySelector('.pn-entry[aria-label=\"Lee Sin\"] .pn-after .is-buff').textContent"), "10");
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-checkpoint').length"), 5);
    assert.equal(await page.evaluate("document.querySelector('.dashboard-main').scrollTop"), 0, "switching starts at the new patch header");
    await screenshot("patch-notes-previous");
    await page.click('.pn-checkpoint[aria-label="Read Caitlyn changes"]');
    await page.wait("document.querySelector('.dashboard-main').scrollTop > 0");
    await page.click('.pn-refresh');
    await page.settle();
    await page.text(".pn-patch-line h2", "Patch 26.20");
    await page.click('.pn-patch-switch [aria-label="Patch 26.21, Current"]');
    await page.text(".pn-patch-line h2", "Patch 26.21");
    assert.equal(await page.evaluate("document.querySelectorAll('.pn-checkpoint').length"), 8);
    await page.click('.pn-patch-switch [aria-label="Patch 26.20, Previous"]');
    await page.text(".pn-patch-line h2", "Patch 26.20");
    await nav("Dashboard", ".match-row");
    await nav("Patch notes", ".pn-entry");
    await page.text(".pn-patch-line h2", "Patch 26.21");
    await page.text('.pn-patch-switch [aria-pressed="true"]', "26.21");
  });
  await check("Active sidebar entries scroll every page back to the top", async () => {
    for (const [label, selector] of [["Patch notes", ".pn-entry"], ["Dashboard", ".match-row"], ["Tier list", ".cv-tier-table"], ["Matchups", ".fa-matchup-empty"], ["Accounts", ".fa-account-card"], ["Settings", ".fa-settings-content"]]) {
      await nav(label, selector);
      const reduce = label !== "Patch notes";
      await page.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
      // Ensure even short empty pages have a real scroll range for this shared behavior.
      await page.evaluate(`(() => {
        const main = document.querySelector('.dashboard-main') ?? document.querySelector('.full-app-embed .main-panel');
        const spacer = document.createElement('div'); spacer.id = 'sidebar-scroll-probe'; spacer.style.minHeight = '1000px'; spacer.style.flexShrink = '0'; main.append(spacer);
        const scroll = main.scrollTo; main.scrollTo = function(options) { window.__sidebarScroll = options; scroll.call(this, options); };
        main.scrollTop = 200; window.__sidebarScroll = null;
      })()`);
      assert.equal(await page.evaluate("(document.querySelector('.dashboard-main') ?? document.querySelector('.full-app-embed .main-panel')).scrollTop > 0"), true);
      await page.click('nav[aria-label="League pages"] button, .sidebar-foot button', label);
      await page.wait("(document.querySelector('.dashboard-main') ?? document.querySelector('.full-app-embed .main-panel')).scrollTop === 0");
      assert.deepEqual(await page.evaluate("window.__sidebarScroll"), { top: 0, behavior: reduce ? "instant" : "smooth" });
      assert.equal(await page.evaluate("Boolean(document.getElementById('sidebar-scroll-probe'))"), true, "same-page clicks preserve page content");
      await page.evaluate("document.getElementById('sidebar-scroll-probe').remove(); delete (document.querySelector('.dashboard-main') ?? document.querySelector('.full-app-embed .main-panel')).scrollTo");
    }
    await page.cdp.send("Emulation.setEmulatedMedia", { features: [] });
    await navigate(fullApp, ".nav-group");
  });
  await check("Patch notes ability fallbacks", async () => {
    await navigate(`${fullApp}?patch-abilities-offline`, ".nav-group");
    await nav("Patch notes", ".pn-entry");
    await page.text('.pn-entry[aria-label="Lee Sin"] h4', "E - Tempest");
    assert.deepEqual(await page.evaluate("Array.from(document.querySelectorAll('.pn-entry[aria-label=\"Caitlyn\"] h4')).map(h => h.textContent)"), ["Passive", "Q"]);
    assert.equal(await page.evaluate("document.querySelector('.pn-ability-icon') === null"), true, "unavailable metadata leaves readable source names or bare keys");
    await navigate(fullApp, ".nav-group");
  });
  await check("Sidebar Draft appears only with champion select", async () => {
    await navigate(fullApp, ".match-row");
    assert.equal(await page.evaluate("[...document.querySelectorAll('nav[aria-label=\"League pages\"] button')].some(b => b.textContent.includes('Draft'))"), false, "hidden while idle");
    await page.evaluate("window.previewGamePhase('ChampSelect')");
    await page.visible(".cs-band");
    await page.text('nav[aria-label="League pages"] [aria-current="page"]', "Draft");
    await page.evaluate("window.previewGamePhase('None')");
    await page.wait("![...document.querySelectorAll('nav[aria-label=\"League pages\"] button')].some(b => b.textContent.includes('Draft'))", "Draft hidden again");
    await navigate(fullApp, ".nav-group");
  });
  await check("Sidebar Accounts", async () => {
    await nav("Accounts", ".fa-account-card");
    await page.text('.fa-account-card.is-active .fa-restart', 'Restart');
  });
  await check("Sidebar Settings", () => nav("Settings", ".fa-settings-content"));

  await check("Copy diagnostics only confirms a successful fallback", async () => {
    await navigate(fullApp, ".match-row");
    await nav("Settings", ".fa-settings-content");
    await stubInvoke({ run_doctor: { value: [] }, doctor_report: { value: "Mock diagnostics" } });
    await page.click("#settings-tab-about");
    await page.click(".doctor-actions button", "Run checks");
    await page.evaluate("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } }); window.copyAttempts = 0; document.execCommand = () => { window.copyAttempts++; return window.copyAttempts === 2; };");
    await page.click(".doctor-actions button", "Copy diagnostics");
    await page.wait("window.copyAttempts === 1");
    assert.equal(await page.evaluate("[...document.querySelectorAll('.doctor-actions button')].at(-1).textContent.trim()"), "Copy diagnostics");
    await page.click(".doctor-actions button", "Copy diagnostics");
    await page.text(".doctor-actions", "Copied");
  });

  await check("Flash key failures are shown on load and save", async () => {
    await navigate(fullApp, ".match-row");
    await nav("Settings", ".fa-settings-content");
    await stubInvoke({ get_flash_key: { reject: "offline" } });
    await page.click("#settings-tab-runes");
    await page.text("#settings-panel-runes [role=alert]", "load your Flash key");
    await page.visible('button[aria-label="Flash key: Choose"]:disabled');
    await page.click("#settings-tab-general");
    await stubInvoke({ get_flash_key: { value: "d" }, set_flash_key: { reject: "offline" } });
    await page.click("#settings-tab-runes");
    await page.click('button[aria-label="Flash key: D"]');
    await page.click(".fa-picker-option", "F");
    await page.text("#settings-panel-runes [role=alert]", "save your Flash key");
    await page.visible('button[aria-label="Flash key: D"]:not(:disabled)');
  });
  // Deceive only applies after a client restart; the backend plan decides (mocked via ?restart=).
  await check("Deceive toggle restarts the client", async () => {
    await navigate(fullApp, ".nav-group");
    await nav("Settings", ".fa-settings-content");
    await page.click('#deceive-switch');
    await page.text('.switch-overlay h2', 'Restarting client');
    await page.wait("!document.querySelector('.switch-overlay')");
    for (const [plan, text, screenshotName] of [["ask", "Restart now to apply this?", "deceive-confirm"], ["defer", "applies after your game", "deceive-deferred"]]) {
      await navigate(`${fullApp}?restart=${plan}`, ".nav-group");
      await nav("Settings", ".fa-settings-content");
      await page.click('#deceive-switch');
      await page.text('.deceive-notice', text);
      assert.equal(await page.evaluate("document.querySelector('.switch-overlay') === null"), true);
      await screenshot(screenshotName);
      await screenshot(screenshotName, 1440, 900);
    }
    await navigate(fullApp, ".nav-group");
  });
  await check("Sidebar Dashboard", () => nav("Dashboard", ".match-row"));
  // Search owns these scenarios; all identities are invented preview fixtures.
  async function key(key, modifiers = 0) {
    const code = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Tab: 9 }[key] ?? 0;
    await page.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers, windowsVirtualKeyCode: code });
    await page.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers, windowsVirtualKeyCode: code });
  }
  const searchInput = '.title-location input';
  await check('Location search opens in place by pill click, Esc and blur leave search', async () => {
    await navigate(fullApp, '.match-row');
    const locationBox = () => page.evaluate("JSON.stringify(document.querySelector('.title-location').getBoundingClientRect().toJSON())");
    const before = await locationBox();
    // The current segment and empty pill area belong to the Search button.
    const label = await page.evaluate("(() => { const r = document.querySelector('.location-trail [aria-current=\"page\"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...label, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...label, button: 'left', clickCount: 1 });
    await page.visible('input[role="combobox"]:focus');
    assert.equal(await locationBox(), before);
    assert.equal(await page.evaluate("document.querySelector('.title-location input').getAttribute('aria-controls')"), 'palette-overview');
    const anchor = await page.evaluate("({input: document.querySelector('.title-location').getBoundingClientRect().bottom, results: document.querySelector('.cp-dialog').getBoundingClientRect().top})");
    assert.ok(anchor.results > anchor.input - 48);
    await key('Escape');
    await page.visible('.location-search-button:focus');
    await page.text('.location-trail [aria-current="page"]', 'Dashboard');
    await key('k', 2);
    await page.visible(searchInput);
    await page.evaluate("document.querySelector('nav[aria-label=\"League pages\"] button').focus()");
    await page.wait("!document.querySelector('.cp-dialog')", 'blur closes search');
    assert.equal(await page.evaluate("document.activeElement.closest('nav').getAttribute('aria-label')"), 'League pages');
    await page.click('.location-search-button');
    await page.click('nav[aria-label="League pages"] button', 'Dashboard');
    await page.wait("!document.querySelector('.cp-dialog')", 'outside click closes search');
  });
  await check('Palette overview columns, plain rows and nothing found', async () => {
    await navigate(fullApp, '.match-row');
    await page.click('nav[aria-label="League pages"] button[aria-label="Comps"]');
    await page.visible(".cp-style-sec");
    await nav("Dashboard", ".match-row");
    await page.evaluate("document.querySelector('.location-search-button').focus()");
    await key('k', 2);
    await page.visible('.cp-dialog');
    // Four calm columns, one selected thing, the footer selects too.
    await page.text('.cp-cols h3', 'Champions');
    await page.text('.cp-cols h3', 'Use here');
    await page.text('.cp-foot', 'Refresh stats');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.cp-foot')).display"), "flex");
    assert.ok(await page.evaluate("document.querySelectorAll('.cp-cols > div').length >= 3"));
    assert.equal(await page.evaluate("document.querySelectorAll('.cp-item[aria-selected=\"true\"]').length"), 1);
    // No white ring on the field or title-location: focus is the lighter fill only.
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.title-location input')).outlineStyle"), 'none');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.cp-query')).outlineStyle"), 'none');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.title-location')).outlineStyle"), 'none');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.title-location')).borderTopColor"), 'rgba(0, 0, 0, 0)');
    // Clicking an empty spot inside the palette keeps it open.
    const emptySpot = await page.evaluate("(() => { const r = document.querySelector('.cp-foot').getBoundingClientRect(); return { x: r.right - 12, y: r.top + r.height / 2 }; })()");
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...emptySpot, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...emptySpot, button: 'left', clickCount: 1 });
    await page.visible('.cp-dialog');
    await page.type(searchInput, 'nothing-will-match');
    // Nothing found shows ordinary example rows and the Name#TAG hint.
    await page.text('.cp-row', 'ahri');
    await page.text('.cp-status', 'Name#TAG');
    assert.equal(await page.evaluate("document.querySelector('.title-location input').getAttribute('aria-activedescendant')"), 'palette-0');
    await key('ArrowDown');
    // One Escape returns to the overview, the next closes and restores focus.
    await key('Escape');
    await page.visible('.cp-cols');
    await key('Escape');
    await page.visible('.location-search-button:focus');
  });
  await check('Palette champion selection and stored recents', async () => {
    await navigate(fullApp, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Ahri');
    await page.visible('.cp-row .champion-icon');
    await key('Enter');
    await page.text('.cv-identity h1', 'Ahri');
    await page.text('.location-trail [aria-current="page"]', 'Ahri');
    await page.click('.location-search-button');
    // The overview no longer shows recents, but they are still stored for player ranking.
    assert.ok(await page.evaluate("JSON.parse(localStorage.getItem('swapper.search.recents.v1')).length >= 1"));
    await key('Escape');
  });
  await check('Partial names appear while typing without Enter', async () => {
    await navigate(fullApp + '?search-slow', '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'pLaYeR 1');
    await page.text('.cp-row .cp-name', 'Player 1#DEMO');
    assert.equal(await page.evaluate("document.querySelector('.player-page')"), null);
    await page.text('.cp-status', 'Searching players');
    assert.equal(await page.evaluate('window.liveChecks.length'), 0);
    await screenshot('search-typing-results');
    await key('Escape');
  });
  await check('Online tagless suggestions and stale responses', async () => {
    await navigate(fullApp + '?search-reorder', '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'exam');
    await page.wait("window.searchCalls.some(c => c.online && c.query === 'exam')", 'online debounce');
    await page.evaluate("document.querySelector('.title-location input').select()");
    await page.cdp.send('Input.insertText', { text: 'Player 2' });
    await page.text('.cp-row .cp-name', 'Player 2#DEMO');
    await page.wait("window.searchCalls.some(c => c.online && c.query === 'Player 2')", 'new query requested');
    await page.wait("!document.querySelector('.cp-status')?.textContent.includes('Searching')", 'new query settled');
    await page.wait("window.searchCalls.some(c => c.query === 'exam' && c.online && c.done)", 'stale response finished');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cp-row .cp-name')].some(el => el.textContent.includes('Example'))"), false);
    await page.evaluate("document.querySelector('.title-location input').select()");
    await page.cdp.send('Input.insertText', { text: 'Example' });
    await page.text('.cp-row .cp-name', 'Example#TAG');
    await page.text('.cp-status', 'OP.GG');
    assert.equal(await page.evaluate('window.liveChecks.length'), 0);
    await key('Enter');
    await page.text('.player-identity h2', 'Example#TAG');
  });
  await check('Profile LIVE badge opens a read-only ten-player view', async () => {
    await navigate(fullApp + '?profile-live', '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1');
    await page.text('.cp-row .cp-name', 'Player 1#DEMO');
    await page.visible('.cp-row .nav-badge.live');
    await key('Enter');
    await page.visible('.player-live-badge');
    await screenshot('profile-live-badge');
    await page.click('.player-live-badge');
    await page.visible('.player-live-game .lg-row');
    assert.equal(await page.evaluate("document.querySelectorAll('.player-live-game .lg-row').length"), 10);
    assert.equal(await page.evaluate("document.querySelectorAll('.player-live-game .lg-live').length"), 0);
    await page.click('.player-live-game .lg-row');
    await page.visible('.lg-profile');
    assert.equal(await page.evaluate("document.querySelector('.lg-profile .cd-sheet')"), null);
    await page.click('.lg-close');
    await screenshot('profile-live-players', 1440, 1400);
    await page.click('.player-live-game .player-back');
    await page.visible('.player-identity');
    await navigate(fullApp, '.match-row');
  });
  await check('Live roster failures keep the profile usable', async () => {
    await navigate(fullApp + '?profile-live&profile-live-fail', '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1');
    await page.text('.cp-row .cp-name', 'Player 1#DEMO');
    await key('Enter');
    await page.click('.player-live-badge');
    await page.text('.player-live-game', 'Live players unavailable');
    await page.click('.player-live-game .player-back');
    await page.visible('.player-identity');
    await navigate(fullApp, '.match-row');
  });
  await check('Palette fits the window at 1280 and 900 for both games and its tools', async () => {
    const fits = async (checkNames = false) => {
      // Loading is not broken: judge images only once every one has finished or failed.
      await waitImages();
      return page.evaluate(`(() => {
      const d = document.querySelector('.cp-dialog'); if (!d) return ['no dialog'];
      const r = d.getBoundingClientRect(); const out = [];
      if (r.left < 0 || r.right > innerWidth + 1) out.push('dialog wider than window ' + Math.round(r.width));
      if (r.bottom > innerHeight + 1) out.push('dialog taller than window ' + Math.round(r.height));
      const centreDelta = Math.abs((r.left + r.right) / 2 - innerWidth / 2);
      if (centreDelta > 1) out.push('dialog off-centre by ' + centreDelta.toFixed(1) + 'px');
      const tl = document.querySelector('.title-location');
      if (tl) {
        const ts = getComputedStyle(tl);
        if (ts.outlineStyle !== 'none' && parseFloat(ts.outlineWidth) > 0) out.push('title-location outline ' + ts.outlineStyle + ' ' + ts.outlineWidth);
        if (ts.borderTopColor !== 'rgba(0, 0, 0, 0)' && parseFloat(ts.borderTopWidth) > 0) out.push('title-location border ' + ts.borderTopColor);
      }
      for (const el of d.querySelectorAll('.cp-query, input')) {
        const es = getComputedStyle(el);
        if (es.outlineStyle !== 'none' && parseFloat(es.outlineWidth) > 0) out.push('outline on ' + el.tagName + ' ' + es.outlineStyle);
      }
      const query = d.querySelector('.cp-query'); if (query && Math.abs(query.getBoundingClientRect().height - 66) > 1.5) out.push('query height ' + query.getBoundingClientRect().height);
      for (const col of d.querySelectorAll('.cp-cols > div')) if (col.getBoundingClientRect().width < 40) out.push('thin column');
      if (${checkNames}) {
        for (const name of d.querySelectorAll('.cp-item .cp-name')) {
          if (name.scrollWidth > name.clientWidth + 1) out.push('clipped name: ' + name.textContent);
        }
      }
      for (const img of d.querySelectorAll('img')) {
        if (!img.complete || img.naturalWidth === 0) out.push('broken image: ' + img.src);
      }
      const body = d.querySelector('.cp-cols, .cp-rows, .cp-tool, .cp-aug'); if (body && body.getBoundingClientRect().width > r.width + 1) out.push('body overflows dialog');
      return out;
    })()`);
    };
    const waitImages = () => page.evaluate(`Promise.race([Promise.all([...document.querySelectorAll('.cp-dialog img')].map(i => { if (!i.complete) i.loading = 'eager'; return i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }); })), new Promise(r => setTimeout(r, 6000))])`);
    for (const [width, height] of [[1280, 820], [900, 700]]) {
      await page.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await navigate(`${fullApp}?page=Dashboard`, '.match-row');
      await page.click('.location-search-button');
      await page.visible('.cp-cols');
      await waitImages();
      assert.deepEqual(await fits(width === 1280), [], `${width}px League overview`);
      await page.type(searchInput, 'Ahri');
      await page.visible('.cp-row .champion-icon');
      await waitImages();
      assert.deepEqual(await fits(), [], `${width}px League search`);
      await key('Escape');
      await key('Escape');
      await page.wait("!document.querySelector('.cp-dialog')");
      await navigate(`${fullApp}?page=TFT%20Comps`, '.tft-list-open, .tft-card');
      await page.click('.location-search-button');
      await page.visible('.cp-cols');
      await waitImages();
      assert.deepEqual(await fits(width === 1280), [], `${width}px TFT overview`);
      await page.type(searchInput, 'aug');
      await key('Tab');
      await page.visible('.cp-aug');
      await page.type('.cp-typed input', 'sgp');
      await waitImages();
      assert.deepEqual(await fits(), [], `${width}px augment odds`);
      // Tool Escape goes back to the overview, then the palette closes.
      await key('Escape');
      await page.visible('.cp-cols');
      await key('Escape');
      await page.wait("!document.querySelector('.cp-dialog')");
    }
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    // Leave the app on League so the checks after this one see the Dashboard.
    await page.evaluate("localStorage.removeItem('full-app-last-game')");
    await navigate(fullApp, '.match-row');
  });
  await check('Palette player profile, match details and back', async () => {
    await navigate(fullApp, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1#DEMO');
    await page.visible('.cp-row .search-profile-icon');
    await page.text('.cp-row .cp-sub', 'Played with you');
    await key('Enter');
    await page.text('.player-identity h2', 'Player 1#DEMO');
    await page.text('.location-trail button', 'Player');
    await page.text('.location-trail [aria-current="page"]', 'Player 1#DEMO');
    assert.equal(await page.evaluate("document.querySelector('.cp-dialog')"), null);
    await page.visible('.player-history .player-match');
    // ---- profile2: shared roles, honest rank and cached teammate portraits ----
    await page.text('.player-standing', 'Solo/Duo');
    assert.equal(await page.evaluate("document.querySelector('.player-standing').textContent.includes('Flex')"), false);
    // ---- profile round9: aggregates, progressive history and responsive layout ----
    assert.equal(await page.evaluate("document.querySelectorAll('.player-metric').length"), 5);
    assert.equal(await page.evaluate("document.querySelectorAll('.player-top-champs li').length"), 3);
    await page.text('.player-dossier', 'Last 12 games');
    await page.text('.player-teammates', '12 games');
    assert.equal(await page.evaluate("document.querySelectorAll('.player-role-bars > li').length"), 5);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.player-role-bars li')].find(li => li.textContent.includes('Jungle'))?.querySelector('b')?.textContent"), '58%');
    assert.equal(await page.evaluate("document.querySelectorAll('.player-role-bars .is-empty').length"), 4);
    assert.equal(await page.evaluate("document.querySelectorAll('.player-teammates img.search-profile-icon').length"), 4);
    assert.equal(await page.evaluate("document.querySelectorAll('.player-top-champs .champion-icon').length"), 3);
    assert.equal(await page.evaluate("document.querySelectorAll('.player-history .player-match').length"), 10);
    for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 820], [960, 820]]) {
      await page.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await page.settle();
      assert.deepEqual(await page.evaluate(`(${horizontalOverflow.toString()})()`), []);
      assert.equal(await page.evaluate("document.querySelector('.player-body').getBoundingClientRect().width <= document.querySelector('.dashboard-main').clientWidth"), true);
      const columns = await page.evaluate("getComputedStyle(document.querySelector('.player-body')).gridTemplateColumns.split(' ').length");
      assert.equal(columns, width > 1000 ? 2 : 1);
    }
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await page.click('.player-more');
    assert.equal(await page.evaluate("document.querySelectorAll('.player-history .player-match').length"), 12);
    assert.equal(await page.evaluate("document.querySelector('.player-more')"), null);
    await page.click('.player-teammates li:first-child button');
    await page.text('.player-identity h2', 'Player 2#DEMO');
    await page.click('.player-back');
    await page.text('.player-identity h2', 'Player 1#DEMO');
    // ---- end profile2 checks ----
    await page.click('.player-history .player-match-open');
    // ---- matchdetail: player-perspective match also opens Overview ----
    await page.visible('.md-comparison');
    await page.text('.location-trail button', 'Player 1#DEMO');
    await page.text('.location-trail [aria-current="page"]', 'Lee Sin, Victory');
    // ---- end matchdetail player perspective ----
    await page.click('.location-trail button', 'Player 1#DEMO');
    await page.visible('.player-identity');
    await nav('Dashboard', '.match-row');
  });
  await check('Location history supports compact buttons and Alt left/right', async () => {
    await navigate(fullApp, '.match-row');
    await nav('Accounts', '.fa-account-card');
    await key('ArrowLeft', 1);
    await page.text('.location-trail [aria-current="page"]', 'Dashboard');
    await key('ArrowRight', 1);
    await page.text('.location-trail [aria-current="page"]', 'Accounts');
    await page.click('button[aria-label="Back"]');
    await page.text('.location-trail [aria-current="page"]', 'Dashboard');
    await page.click('button[aria-label="Forward"]');
    await page.text('.location-trail [aria-current="page"]', 'Accounts');
    await nav('Dashboard', '.match-row');
  });
  await check('Long location trails truncate the middle, keep their tooltip and respect reduced motion', async () => {
    await navigate(`${fullApp}?locbar-long`, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'A very long');
    await page.visible('.cp-row .cp-name');
    await key('Enter');
    await page.visible('.player-history .player-match');
    await page.click('.player-history .player-match-open');
    await page.visible('.md-comparison');
    await page.text('.location-trail [aria-current="page"]', 'Lee Sin, Victory');
    for (const [width, height] of [[1920, 1080], [1280, 820]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const trail = await page.evaluate(`(() => {
        const view = document.querySelector('.location-view'), middle = view.querySelector('li:nth-child(3) button');
        return { tooltip: view.dataset.tooltip, label: middle.textContent, clipped: middle.scrollWidth > middle.clientWidth,
          ellipsis: getComputedStyle(middle).textOverflow,
          fits: view.querySelector('ol').getBoundingClientRect().right < view.querySelector('kbd').getBoundingClientRect().left };
      })()`);
      assert.equal(trail.tooltip, `League / Player / ${trail.label} / Lee Sin, Victory`);
      assert.equal(trail.clipped, true);
      assert.equal(trail.ellipsis, 'ellipsis');
      assert.equal(trail.fits, true);
    }
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.location-trail')).animationName"), 'none');
    await key('k', 2);
    await page.visible(searchInput);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.cp-dialog')).animationName"), 'none');
    await key('Escape');
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    await navigate(fullApp, '.match-row');
  });
  await check('Palette no-client saved players and keyboard across the overview', async () => {
    await navigate(`${fullApp}?stale`, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 5');
    await page.text('.cp-row .cp-sub', 'Played against you');
    await page.text('.cp-status', 'Open League Client');
    await key('Enter');
    await page.text('.player-page .ui-notice', 'Open League Client');
    await page.visible('.player-history .player-match');
    await page.click('.location-search-button');
    // The overview's first column on League is Champions; arrow right reaches the next column.
    await page.text('.cp-cols h3', 'Champions');
    const first = await page.evaluate("document.querySelector('.title-location input').getAttribute('aria-activedescendant')");
    await key('ArrowRight');
    const next = await page.evaluate("document.querySelector('.title-location input').getAttribute('aria-activedescendant')");
    assert.notEqual(next, first, 'right moves to another overview column');
    await key('Enter');
    await page.visible('.ui-page-header h1');
    await key('Escape');
    await navigate(fullApp, '.match-row');
  });
  await check('Palette on TFT keeps player names, half-typed values and the Tools location right', async () => {
    await navigate(`${fullApp}?page=TFT%20Tools`, '.tft-tools');
    const field = '.cp-typed input';
    const first = await page.evaluate("document.querySelector('.tft-tools .tool-head h2').textContent");
    await page.click('.location-search-button');
    // Typed letter by letter, "shop 4" is a tool until the # shows it is a player.
    await page.type(searchInput, 'shop 4');
    await page.text('.cp-sh h2', 'Level 4 shop');
    await page.type(field, '#ZZZ');
    await page.wait("document.querySelector('.cp-typed input').value === 'shop 4#ZZZ' && !document.querySelector('.cp-piece')", 'the full Riot ID is back in the search field');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cp-row .cp-name')].some(row => row.textContent === 'jax 3 star')"), false, 'no example to replace a Riot ID with');
    await key('Escape');
    await page.type(searchInput, 'xp 5 1');
    await page.text('.cp-sh h2', 'XP to level');
    assert.equal(await page.evaluate("Boolean(document.querySelector('.cp-answer'))"), false, 'a half-typed level has no answer');
    await key('Escape');
    await page.type(searchInput, 'aug sgp');
    await page.text('.cp-say', 'of games');
    await page.type(field, 's');
    await page.text('.cp-say', 'Three augments already picked');
    await key('Escape');
    await page.type(searchInput, 'golden egg');
    await page.text('.cp-row', 'The Golden Egg');
    await key('Enter');
    await page.text('.tft-tools .tool-head h2', 'The Golden Egg');
    await key('ArrowLeft', 1);
    await page.text('.tft-tools .tool-head h2', first);
    // The page's own search still marks the entry it opened.
    await page.type('.tool-page-search input', 'True Damage 60');
    await page.visible('.tool-page-search [role=option]');
    await key('Enter');
    await page.text('.tft-tools .tool-head h2', 'True Damage');
    await page.wait("document.querySelectorAll('.tft-tools [data-match=\"true\"]').length > 0", 'the searched entry is highlighted');
  });
  await check('TFT tools Smeech builder picks units, reaches no board and opens a way out', async () => {
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock`, '.smeech-hex-grid .smeech-cz');
    for (const id of ['DA_Kayn19', 'DA_Kobuko19', 'DA_Ziggs19', 'DA_Katarina19']) {
      await page.click(`.smeech-cz[data-champ-id="${id}"]`);
    }
    await page.text('.smeech-head9 b', '3');
    await page.text('.smeech-best .smeech-cost', '7 gold');
    // Pick four more and restrict additions to hit no board, then take the "Allow 2 swaps" way out.
    for (const id of ['DA_Gnar19', 'DA_Olaf19', 'DA_Elise19', 'DA_Taric19']) {
      await page.click(`.smeech-cz[data-champ-id="${id}"]`);
    }
    await page.click('.smeech-filter-btn');
    await page.visible('#smeech-filters');
    await page.evaluate(`(() => {
      const labels = [...document.querySelectorAll('#smeech-filters .smeech-switch-label')];
      for (const text of ['4-cost', '5-cost', '7-cost', 'Only use my emblems']) {
        labels.find(l => l.textContent?.includes(text))?.querySelector('[data-slot="switch"]')?.click();
      }
    })()`);
    await page.click('#smeech-filters .smeech-link');
    await page.click('[aria-label="Add Pentakill Emblem"]');
    await page.text('.smeech-state h4', 'No board from here');
    await page.click('.smeech-state-acts button[data-variant="default"]');
    await page.text('.smeech-best .smeech-cost', '3 gold');
    // Details view opens and returns cleanly.
    await page.click('.smeech-bh-right button');
    await page.visible('.smeech-lines');
    await page.click('.smeech-bh button');
    await page.visible('.smeech-alt-row');
    // Escape in "Search all tools" must not close the builder's Filters panel.
    if (await page.evaluate("!!document.querySelector('.puffball-hint-dismiss')")) await page.click('.puffball-hint-dismiss');
    await page.visible('#smeech-filters');
    await page.type('.tool-page-search input', 'Swift');
    await page.visible('.tool-page-search [role=option]');
    await key('Escape');
    assert.equal(await page.evaluate("Boolean(document.querySelector('#smeech-filters'))"), true, 'Escape in Tools search keeps Filters open');
    // Worker constructor failure shows an honest error with Retry; restoring Worker recovers.
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock`, '.smeech-hex-grid .smeech-cz');
    await page.evaluate(`(() => {
      window.__origWorker = window.Worker;
      window.Worker = class { constructor() { throw new Error('worker blocked'); } };
    })()`);
    await page.click('.smeech-cz[data-champ-id="DA_Kayn19"]');
    await page.text('.smeech-res', 'Couldn’t run the board search.');
    assert.doesNotMatch(await page.evaluate("document.querySelector('.smeech-say').textContent"), /No board/, 'a failed search does not claim there is no board');
    await page.evaluate(`window.Worker = window.__origWorker;`);
    await page.click('.smeech-res button', 'Retry');
    await page.visible('.smeech-best .smeech-cost');
    // Arrow keys switch tabs and update aria-controls / panel visibility.
    await page.click('#smeech-tab-units');
    await key('ArrowRight');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-guides').getAttribute('aria-selected')"), 'true', 'ArrowRight switches to From comp guides');
    await key('ArrowLeft');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-units').getAttribute('aria-selected')"), 'true', 'ArrowLeft switches back to Your units');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-units').getAttribute('aria-controls')"), 'smeech-panel-units');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-guides').getAttribute('aria-controls')"), 'smeech-panel-guides');
    // At 900x700 every visible text node inside .smeech-unlock is >= 14px.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    const tooSmall = await page.evaluate(`(() => {
      const root = document.querySelector('.smeech-unlock');
      if (!root) return ['missing root'];
      const bad = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walk.nextNode())) {
        if (!node.textContent?.trim()) continue;
        const el = node.parentElement;
        if (!el || !el.checkVisibility() || el.tagName === 'KBD' || el.closest('[aria-hidden="true"]')) continue;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 13.9) bad.push(el.className + ':' + fs + ':' + node.textContent.trim().slice(0, 20));
      }
      return bad;
    })()`);
    assert.deepEqual(tooSmall, [], 'all visible text at 900x700 must be >= 14px');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  });
  await check('TFT tools Smeech builder pinned comp works from roster and disables honestly when none pinned', async () => {
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock&smeech-pin=roster`, '.smeech-hex-grid .smeech-cz');
    await page.wait("!document.querySelector('.smeech-head-actions button').disabled", 'pinned comp without Smeech row enables Use pinned comp');
    await page.click('.smeech-head-actions button');
    await page.wait("document.querySelectorAll('.smeech-slot.is-full').length > 0", 'Use pinned comp fills units from comp roster');
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock&smeech-pin=none`, '.smeech-hex-grid .smeech-cz');
    assert.equal(await page.evaluate("document.querySelector('.smeech-head-actions button').disabled"), true, 'disabled when nothing is pinned');
    assert.match(await page.evaluate("document.querySelector('.smeech-head-actions [data-tooltip]').getAttribute('data-tooltip')"), /Pin a comp/);
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock&smeech-pin=error`, '.smeech-hex-grid .smeech-cz');
    await page.wait("/Couldn’t load/.test(document.querySelector('.smeech-head-actions [data-tooltip]').dataset.tooltip)", 'a failed pin lookup says so');
    assert.equal(await page.evaluate("document.querySelector('.smeech-head-actions [data-tooltip]').tabIndex"), 0, 'keyboard reaches the reason');
  });
  await check('TFT tools Smeech builder shows the open board traits after swaps', async () => {
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock`, '.smeech-hex-grid .smeech-cz');
    for (const name of ['Yuumi', 'Lucian', 'Vi', 'Samira', 'Jhin', 'Pyke', 'Alune', 'Annie', 'Bard']) await page.click(`.smeech-cz[data-champ-id="DA_${name}19"]`);
    const cells = "[...document.querySelectorAll('.smeech-nine .smeech-cell:not(.smeech-boss) .smeech-nm')].map(n => n.textContent)";
    assert.ok((await page.evaluate(cells)).includes('Juggernaut'), 'held units have Juggernaut');
    await page.evaluate("[...document.querySelectorAll('.smeech-unlock button')].find(b => b.textContent.trim() === 'Allow 2 swaps').click()");
    await page.wait("!!document.querySelector('.smeech-bh-right button:not(:disabled)')", 'swap board found');
    await page.click('.smeech-bh-right button');
    await page.visible('.smeech-lines');
    const names = await page.evaluate(cells);
    assert.equal(names.length, 9, names.join());
    assert.ok(!names.includes('Juggernaut') && names.includes('Hyperpop'), `swapped-off trait is gone: ${names.join()}`);
  });
  await check('TFT tools Smeech builder opens From comp guides tab on search jump with highlight', async () => {
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock`, '.smeech-hex-grid .smeech-cz');
    assert.equal(await page.evaluate("Boolean(document.querySelector('.smeech-boards'))"), false, 'guides tab is not mounted initially');
    if (await page.evaluate("!!document.querySelector('.puffball-hint-dismiss')")) await page.click('.puffball-hint-dismiss');
    // Plainly opening "Smeech unlock" stays on "Your units".
    await page.type('.tool-page-search input', 'Smeech unlock');
    await page.visible('.tool-page-search [role=option]');
    await key('Enter');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-units').getAttribute('aria-selected')"), 'true', 'plain Smeech unlock stays on Your units');
    // Named guide board opens "From comp guides" with highlight, including a second time.
    await page.type('.tool-page-search input', 'Swiftstriker Kayle');
    await page.visible('.tool-page-search [role=option]');
    await key('Enter');
    await page.visible('.smeech-boards .smeech-row[data-match="true"]');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-guides').getAttribute('aria-selected')"), 'true', 'jump selects From comp guides tab');
    await page.click('#smeech-tab-units');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-units').getAttribute('aria-selected')"), 'true');
    await page.type('.tool-page-search input', 'Swiftstriker Kayle');
    await page.visible('.tool-page-search [role=option]');
    await key('Enter');
    await page.visible('.smeech-boards .smeech-row[data-match="true"]');
    assert.equal(await page.evaluate("document.querySelector('#smeech-tab-guides').getAttribute('aria-selected')"), 'true', 'second jump to same named board re-opens From comp guides');
    // A filter left in the guide list must not hide the board a jump asks for.
    await page.type('.smeech-boards input', 'Vayne Graves');
    await page.wait("!document.querySelector('.smeech-row[data-match=\"true\"]')", 'the filter hides the jumped board');
    await page.type('.tool-page-search input', 'Swiftstriker Kayle');
    await page.visible('.tool-page-search [role=option]');
    await key('Enter');
    await page.visible('.smeech-boards .smeech-row[data-match="true"]');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.settle();
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.smeech-comp > h3, .smeech-comp > strong, .smeech-swaps, .smeech-swaps p')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 14).map(e => e.textContent)"), [], 'guide text is at least 14px');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    // Source buttons filter the list; each row shows its source as an avatar, not text.
    await page.click('.smeech-filter .tool-switch button', 'Bamboo');
    await page.wait("!document.querySelector('.smeech-row .tool-source') && document.querySelectorAll('.smeech-row .tft-bamboo-avatar').length > 0", 'only Bamboo boards stay');
    await page.click('.smeech-filter .tool-switch button', 'TFTAcademy');
    await page.wait("!document.querySelector('.smeech-row .tft-bamboo-avatar') && document.querySelectorAll('.smeech-row .tool-source img').length > 0", 'only TFTAcademy boards stay');
    assert.doesNotMatch(await page.evaluate("document.querySelector('.smeech-comp').textContent"), /TFTAcademy/, 'the source is an avatar');
    // Leaving on the guides tab and coming back the plain way starts on Your units.
    await page.click('.tool-nav-tool', 'Prismatic Tour');
    await page.click('.tool-nav-tool', 'Smeech unlock');
    await page.visible('#smeech-tab-units[aria-selected="true"]');
  });
  await check('TFT tools Tech Vault groups tips and jumps from its rail', async () => {
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=tech-vault`, '.tool-vault .pn-rail');
    assert.equal(await page.evaluate("Boolean(document.querySelector('.tool-vault .ui-notice'))"), false, 'fresh tips show no banner');
    const titles = "[...document.querySelectorAll('.tool-vault .pn-section-title')].map(h => h.firstChild.textContent).join()";
    assert.equal(await page.evaluate("[...document.querySelectorAll('.tool-vault .tft-pn-rail-list > li > .pn-checkpoint .pn-checkpoint-name')].map(n => n.textContent).join()"), await page.evaluate(titles), 'rail lists the page sections');
    await page.click('.tool-vault [aria-label="Read Items tips"]');
    await page.visible('.tool-vault li.is-open > [aria-label="Read Items tips"]');
    await page.wait("!!document.querySelector('.tool-vault li.is-open .is-child')?.checkVisibility()", 'the open section lists its subjects');
    await page.click('.tool-vault-filters button', 'Units');
    await page.wait(`${titles} === 'Units'`, 'a filter narrows the page and the rail');
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=set19&tft-table=tech-vault&vault-state=unreadable`, '.tool-vault .ui-notice');
    await page.text('.tool-vault .ui-notice', "Bamboo sent data we couldn't read. Showing saved tips");
  });
  await check("Explorer moves Flickerblades to Kayle and keeps explicit stars", async () => {
    await navigate(fullApp + "?page=TFT%20Stats%20explorer", ".xp-start");
    const search = '.xp-block[aria-label="Filters"] input';
    await page.type(search, "flickerblades");
    await page.click(".xp-suggestions [role=option]", "Flickerblades");
    await page.type(search, "kayle");
    await page.click(".xp-suggestions [role=option]");
    await page.visible('.xp-pip.is-any[aria-pressed="true"]');
    await page.visible(".xp-slot.is-filled");
    await page.text(".xp-count", "Any");
    await page.visible('.xp-tabs [role="tab"][aria-selected="true"]');
    await page.click(".xp-head-button", "Undo");
    await page.text(".xp-filters-list", "Flickerblades");
    await page.type(search, "kayle 2+ 3 items");
    await page.click(".xp-suggestions [role=option]");
    await page.visible('.xp-pip[aria-label="2-star or more"][aria-pressed="true"]');
    await page.text(".xp-count", "3");
    await page.visible(".xp-slot.is-filled");
    // Item count shares a row with the item slots and shows its dropdown arrow.
    const countRow = await page.evaluate(`(() => {
      const slots = document.querySelector(".xp-loadout .xp-slots")?.getBoundingClientRect();
      const count = document.querySelector(".xp-loadout .xp-count")?.getBoundingClientRect();
      const chevron = document.querySelector(".xp-loadout .xp-count [data-chevron]");
      return slots && count ? { sameRow: Math.abs(slots.top - count.top) <= 4 && count.left >= slots.right - 1, hasChevron: !!chevron } : null;
    })()`);
    assert.deepEqual(countRow, { sameRow: true, hasChevron: true });
  });
  await check("Explorer Min games slider shows every value and takes clicks and arrow keys", async () => {
    await navigate(fullApp + "?page=TFT%20Stats%20explorer", ".xp-start");
    await page.click('.xp-start button[aria-label="Kayle"]');
    await page.visible(".xp-min-games [role=slider]");
    const state = `[...document.querySelectorAll('.xp-min-stops span')].map(el => el.textContent + (el.dataset.on ? '*' : '')).join(' ')`;
    const thumb = "document.querySelector('.xp-min-games [role=slider]')";
    assert.equal(await page.evaluate(state), "10* 20 50 100");
    const at = await page.evaluate(`(() => {
      const el = document.querySelectorAll('.xp-min-stops span')[2];
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y + r.height / 2 };
    })()`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await page.cdp.send("Input.dispatchMouseEvent", { type, ...at, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
    }
    await page.wait(`${state} === '10 20 50* 100'`, "clicking a number picks it");
    // The thumb sits over the number it picked.
    assert.ok(Math.abs(await page.evaluate(`(() => { const r = ${thumb}.getBoundingClientRect(); return r.x + r.width / 2; })()`) - at.x) <= 1);
    await page.evaluate(`${thumb}.focus()`);
    for (const type of ["keyDown", "keyUp"]) await page.cdp.send("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await page.wait(`${state} === '10 20 50 100*' && ${thumb}.getAttribute('aria-valuetext') === '100 games'`, "arrow key steps to the next value");
  });
  await check("Explorer adds the focused item through suggestions and both row actions", async () => {
    await navigate(fullApp + "?page=TFT%20Stats%20explorer&explorer-parity-test", ".xp-start");
    // Controlled samples make Kayle a suggestion and a holder for this interaction test.
    await page.evaluate(`(() => {
      const tauri = window.__TAURI_INTERNALS__;
      const invoke = tauri.invoke;
      tauri.invoke = (cmd, args, ...rest) => {
        if (cmd !== 'tft_explorer') return invoke(cmd, args, ...rest);
        const { path, params } = args.request;
        const filtered = params.some(([key]) => key === 'item_unique');
        const gamesPerPlace = path === 'total' ? 100 : filtered ? 50 : 10;
        const key = path === 'total' ? null
          : path.startsWith('item_units_unique/') ? 'DA_Kayle19-1&DA_Artifact_NavoriFlickerblade-1'
          : path.startsWith('unit_items_unique/') ? 'DA_Kayle19-1&DA_GuinsoosRageblade-1'
          : 'DA_Kayle19-1';
        const rows = [{ key, places: Array(8).fill(gamesPerPlace) }];
        return Promise.resolve({ rows, patch: '19.2', ranks_used: null, fetched_at: Date.now() / 1000, stale: false });
      };
    })()`);
    const search = '.xp-block[aria-label="Filters"] input';
    for (const path of ["suggestion", "holder", "ledger"]) {
      await page.type(search, "flickerblades");
      await page.click(".xp-suggestions [role=option]", "Flickerblades");
      if (path === "suggestion") {
        await page.text(".xp-suggest", "Kayle");
        await page.click(".xp-suggest");
      }
      if (path === "holder") await page.click(".xp-table .xp-subject", "Kayle");
      if (path === "ledger") {
        await page.click(".xp-tabs [role=tab]", "Units");
        await page.click(".xp-table .xp-expand");
        await page.click(".xp-detail-act", "Add filter");
      }
      await page.visible('.xp-loadout .xp-pip.is-any[aria-pressed="true"]');
      await page.visible(".xp-slot.is-filled");
      await page.text(".xp-count", "Any");
      await page.text('.xp-tabs [role=tab][aria-selected="true"]', "Items");
      await page.click(".xp-head-button", "Undo");
      await page.text(".xp-filters-list", "Flickerblades");
      await page.text('.xp-tabs [role=tab][aria-selected="true"]', path === "ledger" ? "Units" : "Holders");
      await page.click(".xp-head-button", "Reset");
    }
    const addChampion = async champion => { await page.type(search, champion); await page.click(".xp-suggestions [role=option]", champion); };
    // The "Previous" row needs one answered question before it.
    await addChampion("Jax");
    await page.visible(".xp-headline:not([data-blank])");
    await addChampion("Sona");
    await page.visible(".xp-headline:not([data-blank])");
    // Loading a changed question keeps the summary's space: its old numbers go, the tabs do not move.
    await page.evaluate(`(() => {
      const top = () => { const tabs = document.querySelector('.xp-tabs'), main = document.querySelector('.dashboard-main'); return Math.round(tabs.getBoundingClientRect().top + main.scrollTop); };
      window.tabTops = [top()]; window.wasBlank = false;
      const watch = () => { window.wasBlank ||= !!document.querySelector('.xp-headline[data-blank]'); if (window.tabTops.at(-1) !== top()) window.tabTops.push(top()); if (window.tabTops) requestAnimationFrame(watch); };
      watch();
    })()`);
    for (const champion of ["Taric", "Gwen", "Yorick"]) await addChampion(champion);
    await page.wait("document.querySelectorAll('.xp-filters-list .xp-loadout').length === 5", "five champions");
    await page.visible(".xp-headline:not([data-blank])");
    assert.deepEqual(await page.evaluate("({ blank: window.wasBlank, moves: window.tabTops.length - 1 })"), { blank: true, moves: 0 }, await page.evaluate("window.tabTops.join()"));
    await page.click(".xp-tabs [role=tab]", "Units");
    await page.visible(".xp-table .xp-subject:disabled");
    await page.click(".xp-table .xp-expand");
    await page.visible(".xp-detail-act:disabled");
    assert.equal(await page.evaluate("document.querySelector('.xp-suggest-list')"), null);
  });
  await check("Explorer Teams keeps the comp and Back after source and pin failures", async () => {
    await navigate(fullApp + "?page=TFT%20Stats%20explorer", ".xp-start");
    await page.click('.xp-start button[aria-label="Kayle"]');
    await page.visible(".xp-headline:not([data-blank])");
    // The totals sit above the tabs: if they go while a tab loads, everything below jumps under the pointer.
    await page.evaluate("(() => { window.totalsLost = false; new MutationObserver(() => { window.totalsLost ||= !document.querySelector('.xp-headline:not([data-blank])'); }).observe(document.querySelector('.xp-answer'), { childList: true, subtree: true }); })()");
    await page.click(".xp-toolbar button", "Teams");
    await page.click(".xp-team-details");
    await stubInvoke({ open_guide_source: { reject: "offline" }, tft_pinned_comp_cas: { reject: "offline" } });
    await page.click(".tft-source");
    await page.text(".tft-detail [role=alert]", "open the source link");
    await page.click(".tft-detail button[aria-pressed]", "Pin");
    await page.text(".tft-detail [role=alert]", "update the pinned comp");
    await screenshot("explorer-teams-errors");
    await page.click(".tft-detail .tft-back", "Teams");
    await page.visible(".xp-team-list");
    await page.wait("document.querySelector('.xp-answer')?.getAttribute('aria-busy') === null", "Teams totals loaded");
    assert.equal(await page.evaluate("window.totalsLost"), false);
    await page.text(".xp-team-main [role=alert]", "open the source link");
    await page.text(".xp-team-main [role=alert]", "update the pinned comp");

    await navigate(fullApp + "?page=TFT%20Stats%20explorer", ".xp-start");
    await page.click('.xp-start button[aria-label="Kayle"]');
    await page.visible(".xp-headline:not([data-blank])");
    await page.click(".xp-toolbar button", "Teams");
    await page.click(".xp-team-details");
    await page.evaluate("(() => { const tauri = window.__TAURI_INTERNALS__; const invoke = tauri.invoke; tauri.invoke = (command, ...args) => command === 'open_guide_source' ? new Promise((_, reject) => { window.rejectGuideLink = reject; }) : invoke(command, ...args); })()");
    await page.click(".tft-source");
    await page.click(".tft-detail .tft-back", "Teams");
    await page.wait("typeof window.rejectGuideLink === 'function'");
    await page.evaluate("window.rejectGuideLink('offline')");
    await page.text(".xp-team-main [role=alert]", "open the source link");
    await page.click(".xp-team-details");
    await page.visible(".tft-detail");
    assert.equal(await page.evaluate("[...document.querySelectorAll('[role=alert]')].some(node => node.textContent.includes('open the source link'))"), false);
  });

  await check("Expanded TFT strip pins the displayed variant", async () => {
    await navigate(fullApp + "?page=TFT%20Comps", ".tft-list-row, .tft-strip-family");
    await page.evaluate('localStorage.setItem("swapper.tft.view", "strip")');
    const strip = ".tft-strip-family[data-open]";
    await navigate(fullApp + "?page=TFT%20Comps", ".tft-strip-family .tft-guide-row");
    await page.settle();
    assert.equal(await page.evaluate(`document.querySelectorAll('${strip}').length`), 0, "no comp opens by itself");
    await page.click(".tft-strip-family .tft-guide-row");
    await page.visible(strip + ' [role="tab"]:nth-child(2)');
    const pin = strip + " .tft-strip-pin";
    await page.click(pin);
    await page.visible(pin + '[aria-pressed="true"]');
    const leadPin = await page.evaluate("window.__TAURI_INTERNALS__.invoke('tft_pinned_comp_get')");
    assert.ok(leadPin);
    await page.click(strip + ' [role="tab"]:nth-child(2)');
    await page.visible(pin + '[aria-pressed="false"]');
    await page.click(pin);
    await page.visible(pin + '[aria-pressed="true"]');
    const variantPin = await page.evaluate("window.__TAURI_INTERNALS__.invoke('tft_pinned_comp_get')");
    assert.ok(variantPin && variantPin !== leadPin);
    await screenshot("tft-strip-expanded-variant-pin");
    await page.evaluate('localStorage.removeItem("swapper.tft.view")');
  });

  await check("TFT comps draw one border per tier in every view, and none in a search", async () => {
    await navigate(fullApp + "?page=TFT%20Comps", ".tft-list-row, .tft-strip-family, .tft-card");
    const frames = `[...document.querySelectorAll('.tft-tier-frame')].map(el => el.dataset.tier + ':' + el.querySelectorAll('[data-tft-group]').length).join(' ')`;
    const seen = [];
    for (const view of ["List", "Boards", "Strip"]) {
      await page.click(".tft-view-toggle button", view);
      await page.wait(`[...document.querySelectorAll('.tft-view-toggle button')].some(el => el.textContent === '${view}' && el.getAttribute('aria-pressed') === 'true') && !!document.querySelector('.tft-tier-frame')`, view + " frames");
      seen.push(await page.evaluate(frames));
      const stray = await page.evaluate(`document.querySelectorAll('[data-tft-group]').length - document.querySelectorAll('.tft-tier-frame [data-tft-group]').length`);
      assert.equal(stray, 0, view + " keeps every comp inside a tier");
      // The rail lists the same tiers and jumps to them.
      assert.equal(await page.evaluate("[...document.querySelectorAll('.tft-rail .pn-checkpoint b')].map(el => el.textContent).join() === [...document.querySelectorAll('.tft-tier-frame')].map(el => el.dataset.tier).join()"), true, view + " rail");
      await page.evaluate("document.querySelector('.dashboard-main').scrollTo({ top: 0, behavior: 'instant' })");
      await page.click('.tft-rail li[data-tier="B"] .pn-checkpoint');
      await page.wait("document.querySelector('.tft-rail .pn-checkpoint[aria-current] b')?.textContent === 'B'", view + " rail lights B");
      await page.wait("(r => r.top >= 0 && r.top < innerHeight)(document.getElementById('tft-section-B').getBoundingClientRect())", view + " shows B");
    }
    assert.equal(new Set(seen).size, 1, seen.join(" | "));
    await page.click(".tft-view-toggle button", "List");
    await page.type(".tft-comps-toolbar input", "vayne");
    await page.wait("!!document.querySelector('.tft-list-row') && !document.querySelector('.tft-tier-frame, .tft-rail')", "a search is one ranked list");
    await page.evaluate('localStorage.removeItem("swapper.tft.view")');
  });

  await check("Explorer shows a failed MetaTFT link and keeps its retry action", async () => {
    await navigate(fullApp + "?page=TFT%20Stats%20explorer&tft-state=offline", ".xp-start");
    await stubInvoke({ open_guide_source: { reject: "offline" } });
    await page.click('.xp-start button[aria-label="Kayle"]');
    await page.click(".xp-answer button", "Open MetaTFT");
    await page.text(".xp-answer [role=alert]", "open MetaTFT");
    await page.visible(".xp-answer .xp-actions button");
  });

  await check('Palette on TFT runs augment odds inside and opens a Tools table', async () => {
    await navigate(`${fullApp}?page=TFT%20Comps`, '.tft-list-open, .tft-card');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.game-switch [role=radio]')].some(b => b.getAttribute('aria-checked') === 'true' && b.getAttribute('aria-label') === 'Teamfight Tactics')"), true, "the sidebar switch is on TFT");
    await page.click('.location-search-button');
    await page.visible('.cp-dialog');
    await page.text('.cp-cols h3', 'Use here');
    await page.text('.cp-item', 'Shop odds');
    // Every Tools table in the results has its art, augment loot tables included.
    for (const text of ['augment', 'expedition', 'the', 'ladder']) {
      await page.type(searchInput, text);
      await page.wait("document.querySelectorAll('.cp-row').length > 0", `results for ${text}`);
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.cp-row')].filter(row => ['Tools', 'Use here'].includes(row.querySelector('.cp-sub')?.textContent) && !row.querySelector('.cp-art img')?.getAttribute('src')).map(row => row.textContent)"), [], `tool rows without art for ${text}`);
      await key('Escape');
    }
    // One row per tool: Enter opens its Tools table, Tab uses it inside the palette.
    await page.type(searchInput, 'aug');
    await page.text('.cp-row', 'Augment tier odds');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cp-name')].filter(name => name.textContent === 'Augment tier odds').length"), 1);
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')", 'Enter opens the odds page');
    await page.text('.tft-tools .tool-head h2', 'Augment tier odds');
    await page.click('.location-search-button');
    await page.type(searchInput, 'aug');
    await page.text('.cp-row[aria-selected="true"]', 'Augment tier odds');
    await page.click('.cp-row[aria-selected="true"] .cp-here');
    await page.visible('.cp-aug');
    await key('Escape');
    await page.type(searchInput, 'aug');
    await page.text('.cp-row[aria-selected="true"]', 'Augment tier odds');
    await key('Tab');
    await page.visible('.cp-aug');
    assert.equal(await page.evaluate("document.querySelectorAll('.cp-aug-sections section').length"), 3);
    // `sgp` walks the path; the first picked tier shows its opening chance, 4-2 odds and path chance appear.
    await page.type('.cp-typed input', 'sgp');
    await page.text('.cp-aug-sections section[data-state="set"] .cp-dim', 'was 26%');
    await page.text('.cp-say', 'Silver, Gold, Prismatic');
    await page.text('.cp-aug-sections', '4-2');
    // One Escape returns to the overview, a second closes back to the page.
    await key('Escape');
    await page.visible('.cp-cols');
    // Arrow down from the last row of the 4th column reaches the footer.
    const lastCol4 = await page.evaluate("(() => { const r = document.querySelector('.cp-cols > div:last-child .cp-item:last-child').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...lastCol4 });
    await page.wait("document.querySelector('.cp-cols > div:last-child .cp-item:last-child')?.getAttribute('aria-selected') === 'true'", 'hover selects last row of 4th column');
    await key('ArrowDown');
    assert.equal(await page.evaluate("Boolean(document.querySelector('.cp-foot .cp-act[aria-selected=\"true\"]'))"), true, 'down from 4th column reaches footer');
    await key('Escape');
    await page.wait("!document.querySelector('.cp-dialog')", 'a second Escape closes the palette');
    await page.visible('.location-search-button:focus');
    // shop 4 8 and recipes bo v show their finished answers, and pieces use icons/labels.
    await page.click('.location-search-button');
    await page.type(searchInput, 'shop 4 8');
    await page.text('.cp-sh h2', '4-cost at level 8');
    // Inside a tool, the input must not claim an expanded listbox that does not exist.
    assert.equal(await page.evaluate("document.querySelector('.cp-typed input').getAttribute('aria-expanded')"), 'false');
    assert.equal(await page.evaluate("document.querySelector('.cp-typed input').getAttribute('aria-controls')"), null);
    // Removing the cost piece also clears the draft so it does not jump to Level 8 shop.
    await page.click('.cp-piece.is-arg[aria-label="Remove 4-cost"]');
    assert.equal(await page.evaluate("document.querySelector('.cp-typed input').value"), '');
    // Tab to a shop button and press Escape: dialog handles Escape back to overview.
    await page.evaluate("document.querySelector('.cp-shop .cp-card').focus()");
    await key('Escape');
    await page.visible('.cp-cols');
    // Bad input stays editable in the field with no wrong answer.
    await page.type(searchInput, 'shop 4 ');
    await page.type('.cp-typed input', '99');
    assert.equal(await page.evaluate("document.querySelector('.cp-typed input').value"), '99');
    await page.text('.cp-note', 'level (1 to 11)');
    assert.equal(await page.evaluate("document.querySelector('.cp-sh h2').textContent.includes('Level 9')"), false);
    await key('Escape');
    await page.type(searchInput, 'damage 4 3');
    await page.text('.pd-answer', '7 from stage 4 plus 3 from 3 units');
    await page.click('.pd-row button[aria-label="5 units, 5 damage"]');
    await page.text('.pd-answer', '7 from stage 4 plus 5 from 5 units');
    await key('Escape');
    await page.type(searchInput, 'recipes bo v');
    await page.text('.cp-rec-made h2', "Titan's Resolve");
    assert.ok(await page.evaluate("Boolean(document.querySelector('.cp-piece.is-arg[aria-label=\"Remove Bow\"] img'))"), 'recipe piece shows Bow icon');
    await key('Escape');
    // Down 18 times in a long search list scrolls the selected row into view.
    await page.type(searchInput, 'a');
    await page.visible('.cp-rows .cp-row');
    for (let i = 0; i < 18; i += 1) await key('ArrowDown');
    const inView = await page.evaluate(`(() => {
      const list = document.querySelector('.cp-rows'), row = list.querySelector('.cp-row[aria-selected="true"]');
      if (!row) return false;
      const lr = list.getBoundingClientRect(), rr = row.getBoundingClientRect();
      return rr.top >= lr.top - 1 && rr.bottom <= lr.bottom + 1;
    })()`);
    assert.equal(inView, true, 'selected row stays scrolled into view');
    await key('Escape');
    await page.type(searchInput, '4 cost');
    await page.text('.cp-row .cp-name', '4-cost at level 8');
    await key('Escape');
    await page.type(searchInput, 'jax 3 star');
    await page.text('.cp-row .cp-name', 'Jax 3 star');
    await key('Escape');
    await page.type(searchInput, 'bow vest');
    await page.text('.cp-row .cp-name', "Titan's Resolve");
    await key('Escape');
    // Augment loot rows are reachable with arrows + Enter and close the palette.
    await page.type(searchInput, 'augment loot');
    await page.text('.cp-row', 'Augment loot');
    await key('Enter');
    await page.visible('.cp-loot');
    await key('ArrowDown');
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')", 'augment loot table closes the palette');
    await page.visible('.tft-tools');
    // A Tools table opens its page from the palette, and Back/Forward remembers tables.
    await page.click('.location-search-button');
    await page.type(searchInput, 'golden egg');
    await page.text('.cp-row', 'The Golden Egg');
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')", 'the palette closes onto the Tools page');
    await page.text('.tft-tools .tool-head h2', 'The Golden Egg');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Tools');
    await page.click('.location-search-button');
    await page.type(searchInput, 'cheat code');
    await page.text('.cp-row', 'Cheat Code');
    await key('Enter');
    await page.text('.tft-tools .tool-head h2', 'Cheat Code');
    await key('ArrowLeft', 1);
    await page.text('.tft-tools .tool-head h2', 'The Golden Egg');
    await key('ArrowRight', 1);
    await page.text('.tft-tools .tool-head h2', 'Cheat Code');
    // Same table twice in a row still works.
    await page.click('.location-search-button');
    await page.type(searchInput, 'cheat code');
    await page.text('.cp-row', 'Cheat Code');
    await key('Enter');
    await page.text('.tft-tools .tool-head h2', 'Cheat Code');
    // Enter on a TFT champion in search opens the Stats explorer, and a second pick keeps Undo history.
    await page.click('.location-search-button');
    await page.type(searchInput, 'jax 3 star');
    await page.visible('.cp-row .cp-stars');
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')", 'the palette closes onto the explorer');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Stats explorer');
    await page.text('.xp-unit-name, .tft-explorer, .xp-tool-main, [aria-label="TFT"]', 'Jax');
    await page.click('.location-search-button');
    await page.type(searchInput, 'jax 2 star');
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')");
    await page.wait("!![...document.querySelectorAll('.xp-head-button')].find(b => b.textContent.includes('Undo') && !b.disabled)", 'Undo enabled after second palette question');
    await page.click('.xp-head-button', 'Undo');
    await page.text('.xp-unit-name, .tft-explorer, .xp-tool-main, [aria-label="TFT"]', 'Jax');
    await page.evaluate("localStorage.removeItem('full-app-last-game')");
    await navigate(fullApp, '.match-row');
  });
  await check('Palette on League runs matchup, build and cooldowns inside and opens the full page', async () => {
    await navigate(fullApp, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup ahri zed');
    await page.visible('.cp-vs-side img');
    await page.text('.cp-vs-side.is-left h2', 'Ahri');
    await page.text('.cp-vs-side.is-right h2', 'Zed');
    await page.visible('.cp-cd-btn');
    await page.visible('.cp-tips li');
    assert.equal(await page.evaluate("document.querySelector('.cp-tips').textContent.includes('{cd:')"), false, 'live cooldown tokens resolve');
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')", 'matchup Enter closes palette');
    await page.text('.mg-hero-title', 'Ahri');
    await page.text('.mg-hero-title', 'Zed');

    await page.click('.location-search-button');
    await page.type(searchInput, 'build ahri');
    await page.text('.cp-build-head h2', 'Ahri');
    await page.visible('.cp-build-line[aria-label="Runes"]');
    await page.visible('.cp-build-group[aria-label="Summoner spells"]');
    await page.visible('.cp-build-items');
    await page.visible('.cp-build-splash img');
    await key('Enter');
    await page.wait("!document.querySelector('.cp-dialog')", 'build Enter closes palette');
    await page.text('.cv-identity h1', 'Ahri');

    await page.click('.location-search-button');
    await page.type(searchInput, 'cd zed');
    await page.text('.cp-sh h2', 'Zed');
    await page.wait("document.querySelectorAll('.cp-cdbig-btn strong').length === 4", 'Q W E R cooldowns shown');
    await page.text('.cp-cdbig', 'Death Mark');
    await page.type('.cp-typed input', ' r');
    await page.text('.cp-spell-head h2', 'Death Mark');
    await page.wait("document.querySelectorAll('.cp-ranks > div').length === 3", 'R has 3 ranks');
    await page.text('.cp-ranks', '120');
  });
  await check('Palette on League handles missing guide, failed load retry and late response', async () => {
    await navigate(fullApp, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup ahri yasuo');
    await page.text('.cp-vs-side.is-left h2', 'Ahri');
    await page.text('.cp-vs-side.is-right h2', 'Yasuo');
    await page.text('.cp-tips-empty', 'No written guide for this matchup.');
    await key('Escape');
    await key('Escape');

    // Failed load with Retry recovers cleanly (fresh champion not cached by overview).
    await stubInvoke({ champion_abilities: { reject: 'Preview abilities offline' } });
    await page.click('.location-search-button');
    await page.type(searchInput, 'cd darius');
    await page.visible('.cp-error-line .cp-retry');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke = window.__TAURI_INTERNALS__.__orig");
    await page.click('.cp-retry');
    await page.text('.cp-cdbig', 'The Darkin Blade');
    await key('Escape');
    await key('Escape');

    // Slow response for previous champion (Ahri 103) must not replace newer champion (Zed 238).
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const t = window.__TAURI_INTERNALS__;
      const orig = t.__orig || t.invoke;
      t.__orig = orig;
      window.__lateDone = false;
      t.invoke = (cmd, args, options) => {
        if (cmd === 'champion_abilities' && args?.championId === 103) {
          return orig(cmd, args, options).then(res => new Promise(resolve => setTimeout(() => { window.__lateDone = true; resolve(res); }, 500)));
        }
        return orig(cmd, args, options);
      };
    })()`);
    await page.click('.location-search-button');
    await page.type(searchInput, 'cd');
    await key('Enter');
    await page.visible('.cp-faces');
    await page.type('.cp-typed input', 'ahri');
    await page.evaluate("(() => { const el = document.querySelector('.cp-typed input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await page.type('.cp-typed input', 'zed');
    await page.text('.cp-cdbig', 'Death Mark');
    await page.wait("window.__lateDone === true", 'late Ahri response settled');
    await page.text('.cp-sh h2', 'Zed');
    await page.text('.cp-cdbig', 'Death Mark');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke = window.__TAURI_INTERNALS__.__orig");
    await key('Escape');
    await key('Escape');
    await page.wait("!document.querySelector('.cp-dialog')");
  });
  await check('Palette League review fixes: invalid hides answer, raw # search, lane wait/retry, footer source, picker keys, unavailable, no decorative fetch, 900px size', async () => {
    // 7. Opening League palette must not call champion_abilities for decoration.
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const t = window.__TAURI_INTERNALS__;
      const orig = t.__orig || t.invoke;
      t.__orig = orig;
      window.__openCmds = [];
      t.invoke = (cmd, args, options) => {
        window.__openCmds.push(cmd);
        return orig(cmd, args, options);
      };
    })()`);
    await page.click('.location-search-button');
    await page.visible('.cp-cols');
    await page.wait("true");
    assert.equal(await page.evaluate("window.__openCmds.includes('champion_abilities')"), false, 'overview must not call champion_abilities');
    await key('Escape');

    // 1. Invalid trailing token hides old answer (never keeps previous build/matchup).
    await page.click('.location-search-button');
    await page.type(searchInput, 'build ahri');
    await page.visible('.cp-build-items');
    await page.type('.cp-typed input', ' x');
    await page.visible('.cp-note[data-on="true"]');
    assert.equal(await page.evaluate("Boolean(document.querySelector('.cp-build-items'))"), false, 'invalid build hides old answer');
    await key('Escape');
    await key('Escape');

    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup ahri zed');
    await page.visible('.cp-vs-side');
    await page.type('.cp-typed input', ' x');
    await page.visible('.cp-note[data-on="true"]');
    assert.equal(await page.evaluate("Boolean(document.querySelector('.cp-vs-side'))"), false, 'invalid matchup hides old answer');
    await key('Escape');
    await key('Escape');

    // 2. Keeping original case & spaces, and rebuilding after picking a piece.
    await page.click('.location-search-button');
    await page.type(searchInput, 'Build Ahri');
    await page.type('.cp-typed input', '#EUW');
    await page.wait("document.querySelector('.cp-typed input').value === 'Build Ahri#EUW'", 'preserves case on # search');
    await key('Escape');
    await key('Escape');

    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup');
    await key('Enter');
    await page.visible('.cp-faces');
    await page.type('.cp-typed input', 'Ahri');
    await key('Enter');
    await page.visible('.cp-piece.is-arg');
    await page.type('.cp-typed input', 'Vi#EUW');
    await page.wait("document.querySelector('.cp-typed input').value === 'matchup Ahri Vi#EUW'", 'rebuilds from tool word + pieces + draft');
    await key('Escape');
    await key('Escape');

    await navigate(`${fullApp}?page=TFT%20Comps`, '.tft-list-open, .tft-card');
    await page.click('.location-search-button');
    await page.type(searchInput, 'shop');
    await key('Tab');
    await page.visible('.cp-shop');
    await page.click('.cp-card[data-cost="4"]');
    await key('Backspace');
    await page.type('.cp-typed input', '#EUW');
    await page.wait("document.querySelector('.cp-typed input').value === 'shop 4#EUW'", 'TFT rebuilds from tool word + piece + #');
    await key('Escape');
    await key('Escape');
    await page.evaluate("localStorage.removeItem('full-app-last-game')");

    // 3. Delayed tier list: Enter on matchup waits and opens Lee Sin's real lane (jungle), not Mid.
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const t = window.__TAURI_INTERNALS__;
      const orig = t.__orig || t.invoke;
      t.__orig = orig;
      t.invoke = (cmd, args, options) => {
        if (cmd === 'get_tier_list') {
          return orig(cmd, args, options).then(res => new Promise(resolve => setTimeout(() => resolve(res), 450)));
        }
        return orig(cmd, args, options);
      };
    })()`);
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup lee sin zed');
    await page.visible('.cp-vs-side');
    await key('Enter');
    await page.text('.mg-hero-meta', 'Jungle');
    assert.equal(await page.evaluate("document.querySelector('.cp-dialog')"), null);

    // 3b. When ALL tier lists fail, show retry line instead of guessing Mid.
    await navigate(fullApp, '.match-row');
    await stubInvoke({ get_tier_list: { reject: 'tier lists offline' } });
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup ahri zed');
    await page.visible('.cp-error-line .cp-retry');
    await key('Enter');
    await page.visible('.cp-dialog');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke = window.__TAURI_INTERNALS__.__orig");
    await page.click('.cp-retry');
    await page.visible('.cp-tips li');
    await key('Escape');
    await key('Escape');

    // 3c. The backend reports a missing source as empty, unavailable lists: still no guess.
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const t = window.__TAURI_INTERNALS__, orig = t.__orig || t.invoke;
      t.__orig = orig;
      t.invoke = (cmd, args, options) => cmd === 'get_tier_list'
        ? Promise.resolve({ rows: [], unavailable: true, stale: false, updatedAt: null }) : orig(cmd, args, options);
    })()`);
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup lee sin zed');
    await page.visible('.cp-error-line .cp-retry');
    await key('Enter');
    await page.visible('.cp-dialog');
    await key('Escape');
    // 3d. A player name typed letter by letter behind a tool word keeps its spaces.
    for (const letter of 'Build Star Player#EUW') await cdp.send('Input.insertText', { text: letter });
    await page.wait("document.querySelector('.cp-typed input').value === 'Build Star Player#EUW'", 'the typed Riot ID survives');
    await key('Escape');
    await key('Escape');

    // 4. Build footer uses build's own tier & games, omits narrower stats patch/games when fromTier set, and ignores mismatched itemStats.
    await navigate(fullApp, '.match-row');
    await page.evaluate(`(() => {
      const t = window.__TAURI_INTERNALS__;
      const orig = t.__orig || t.invoke;
      t.__orig = orig;
      t.invoke = (cmd, args, options) => {
        if (cmd === 'get_champion_overview' && args?.championId === 103) {
          return orig(cmd, args, options).then(res => ({
            ...res,
            stats: { ...res.stats, patch: '99.99', games: 999999 },
            build: { ...res.build, fromTier: 'gold_plus', items: { ...res.build.items, coreGames: 1234, games: 5678, options: [{ id: 3135, name: 'Void Staff', slot: 4, games: 100, winPct: 52 }] } },
            itemStats: { cores2: [], cores3: [], firstItems: [], boots: [], slots: [[], [], [{ id: 3089, name: "Rabadon's Deathcap", games: 100, winPct: 55 }], [], []], fromTier: null },
          }));
        }
        return orig(cmd, args, options);
      };
    })()`);
    await page.click('.location-search-button');
    await page.type(searchInput, 'build ahri');
    await page.text('.cp-build-meta', 'Gold+');
    await page.text('.cp-build-meta', '1,234 games');
    assert.equal(await page.evaluate("document.querySelector('.cp-build-meta').textContent.includes('99.99')"), false, 'does not mix narrower patch into wider build');
    assert.equal(await page.evaluate("document.querySelector('.cp-build-meta').textContent.includes('999,999')"), false, 'does not mix narrower stats games into wider build');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cp-item-block img')].some(i => i.src.includes('/3089.png'))"), false, 'ignores mismatched itemStats tier');
    await key('Escape');
    await key('Escape');

    // 6. get_champion_overview returning { unavailable: true, build: null } shows retry line.
    await navigate(fullApp, '.match-row');
    await stubInvoke({ get_champion_overview: { value: { championId: 103, position: 'mid', stats: null, damage: null, build: null, unavailable: true } } });
    await page.click('.location-search-button');
    await page.type(searchInput, 'build ahri');
    await page.visible('.cp-error-line .cp-retry');
    await key('Escape');
    await key('Escape');

    // 5. Picker keys & aria-controls & single active portrait.
    await navigate(fullApp, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup');
    await key('Enter');
    await page.visible('.cp-faces');
    const controlsId = await page.evaluate("document.querySelector('.cp-typed input').getAttribute('aria-controls')");
    assert.equal(await page.evaluate(`Boolean(document.getElementById(${JSON.stringify(controlsId)})?.matches('.cp-faces[role="listbox"]'))`), true, 'aria-controls matches picker listbox id');
    await page.type('.cp-typed input', 'vi');
    await page.evaluate("document.querySelector('.cp-typed input').setSelectionRange(2, 2)");
    await key('ArrowLeft');
    assert.equal(await page.evaluate("document.querySelector('.cp-typed input').selectionStart"), 1, 'ArrowLeft moves caret when field has text');
    await key('ArrowDown');
    assert.equal(await page.evaluate("document.querySelectorAll('.cp-face[data-on]').length"), 1, 'only one portrait selected');
    await key('Escape');
    await key('Escape');

    // 8. Matchup cooldowns stay >= 14px at 900x700 without clipping.
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.click('.location-search-button');
    await page.type(searchInput, 'matchup ahri zed');
    await page.visible('.cp-cd-btn');
    const cdCheck = await page.evaluate(`(() => {
      const btns = [...document.querySelectorAll('.cp-cd-btn')];
      const bad = [];
      for (const b of btns) {
        const fs = parseFloat(getComputedStyle(b).fontSize);
        if (fs < 14) bad.push('fontSize ' + fs);
        if (b.scrollWidth > b.clientWidth + 1) bad.push('clipped ' + b.textContent);
      }
      return bad;
    })()`);
    assert.deepEqual(cdCheck, [], '900x700 cooldowns >= 14px and unclipped');
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    await key('Escape');
    await key('Escape');
  });
  await check('Player missing record keeps tier and LP with five empty roles', async () => {
    await navigate(fullApp + '?profile-no-record&profile-no-roles', '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1#DEMO');
    await key('Enter');
    await page.visible('.player-history .player-match');
    await page.text('.player-standing', 'Emerald II');
    await page.text('.player-standing', '40');
    // The MMR estimate follows the profile and lands on its rank card.
    await page.text('.player-standing .mmr-line', 'Emerald I');
    await page.text('.player-standing', 'Season record unavailable');
    assert.equal(await page.evaluate("document.querySelectorAll('.player-rank-rate').length"), 0);
    assert.equal(await page.evaluate("document.querySelector('.player-standing').textContent.includes('win rate')"), false);
    assert.equal(await page.evaluate("document.querySelectorAll('.player-role-bars .is-empty').length"), 5);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.player-role-bars li')].find(li => li.textContent.includes('Jungle'))?.querySelector('b')?.textContent"), '–');
    assert.equal(await page.evaluate("document.querySelectorAll('.player-role-bars meter').length"), 0);
    await page.click('.player-back');
    assert.equal(await page.evaluate("document.querySelectorAll('.role-strip > div').length"), 5);
    assert.equal(await page.evaluate("document.querySelector('.role-strip [data-tooltip=\"Top: 7W 3L\"] b').textContent"), '70%');
  });
  // ---- end profile2 missing data checks ----
  // ---- record: u.gg season-record fallback (mock resolves it) ----
  await check('Player record from the u.gg fallback shows a source label', async () => {
    await navigate(fullApp + '?profile-ugg-record', '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1#DEMO');
    await key('Enter');
    await page.visible('.player-history .player-match');
    await page.text('.player-standing .player-rank-rate', '%');
    await page.text('.player-record-source', 'Season record from u.gg');
    assert.equal(await page.evaluate("document.querySelector('.player-record-source').dataset.tooltip"), "Your League Client didn't return this player's season record.");
  });
  // ---- end record checks ----

  await check('Player partial data keeps games and offers retry', async () => {
    await navigate(`${fullApp}?search-partial`, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1#DEMO');
    await page.visible('.cp-row .cp-name');
    await key('Enter');
    await page.text('.player-page .ui-notice', 'Some profile data could not be loaded');
    await page.visible('.player-history .player-match');
    await page.visible('.player-page .ui-notice button:not(:disabled)');
  });
  await check('Player lookup failure keeps saved rows and offers retry', async () => {
    await navigate(`${fullApp}?search-error`, '.match-row');
    await page.click('.location-search-button');
    await page.type(searchInput, 'Player 1#DEMO');
    await page.visible('.cp-row .cp-name');
    await key('Enter');
    await page.text('.player-page .ui-notice', "Couldn't load this profile");
    await page.visible('.player-history .player-match');
    await page.click('.player-page .ui-notice button', 'Try again');
    await page.visible('.player-page .ui-notice button:not(:disabled)');
    await navigate(fullApp, '.match-row');
  });
  await check("Sidebar selector opens flat account picker", async () => {
    await page.click(".podium-switch");
    await page.visible('[role="dialog"][aria-label="Switch account"]');
    assert.equal(await page.evaluate("document.querySelectorAll('.picker-row').length"), 3);
    await page.visible('.podium-switch[aria-expanded="true"]');
    await page.text('.picker-row.is-current .picker-tier', 'Emerald II');
    await page.text('.picker-copy', 'Alt Account');
    assert.equal(await page.evaluate("document.querySelectorAll('.account-picker h2, .picker-group').length"), 0);
    await page.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.wait("!document.querySelector('.account-picker')");
    assert.equal(await page.evaluate("document.activeElement.classList.contains('podium-switch')"), true);
    await page.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.click('.podium-switch');
    await page.visible('.account-picker');
    await audit();
    await screenshot("account-picker");
    await screenshot("account-picker", 1440, 900);
    // Switching onto the signed-in account restarts the client (same backend path as the tray flyout).
    await page.text('.picker-restart', 'Restart client');
    assert.equal(await page.evaluate("document.querySelectorAll('.picker-row.is-current + .picker-restart').length"), 1);
    await page.click('.picker-restart');
    await page.text('.switch-overlay h2', 'Restarting client');
    await screenshot("restart-overlay");
    await page.wait("!document.querySelector('.switch-overlay')");
    await page.click('.podium-switch');
    await page.visible('.account-picker');
    // The picker's Reorder lands on Accounts already in reorder mode.
    await page.click(".picker-foot button", "Reorder");
    await page.visible(".fa-reorder-hint");
    await page.text(".fa-reorder-toggle", "Done");
    // Leaving and coming back the normal way starts outside reorder mode.
    await page.click('nav[aria-label="League pages"] button', 'Dashboard');
    await page.click('.sidebar-foot button', 'Accounts');
    await page.visible(".fa-account-card");
    await page.text(".fa-reorder-toggle", "Reorder");
  });
  await check("Accounts reorder mode moves cards and the sidebar picker follows", async () => {
    const cardNames = "[...document.querySelectorAll('.fa-account-card h2')].map(h => h.textContent).join('|')";
    assert.equal(await page.evaluate("document.querySelectorAll('.fa-account-grip, .fa-account-step').length"), 0, 'no reorder controls outside reorder mode');
    await page.click('.fa-reorder-toggle', 'Reorder');
    await page.visible('.fa-reorder-hint');
    assert.equal(await page.evaluate("document.querySelectorAll('.fa-account-card .fa-switch').length"), 0, 'card actions step aside in reorder mode');
    assert.equal(await page.evaluate("document.querySelector('[aria-label=\"Move Swapper Demo up\"]').disabled"), true, 'first card cannot move up');
    await page.click('[aria-label="Move Swapper Demo down"]');
    await page.wait(`${cardNames} === 'Alt Account|Swapper Demo|Smurf Two'`, 'Move down moves the card');
    await page.text('.fa-accounts [aria-live]', 'Moved Swapper Demo to position 2 of 3');
    // ArrowUp on the drag handle moves its card.
    await page.evaluate("document.querySelectorAll('.fa-account-grip')[2].focus()");
    await key('ArrowUp');
    await page.wait(`${cardNames} === 'Alt Account|Smurf Two|Swapper Demo'`, 'handle ArrowUp moves the card');
    assert.equal(await page.evaluate("document.activeElement.getAttribute('aria-label')"), 'Reorder Smurf Two, position 2 of 3', 'focus stays on the moved handle');
    await page.click('.fa-reorder-toggle', 'Done');
    await page.visible('.fa-account-card .fa-switch');
    await page.click('.podium-switch');
    await page.visible('.account-picker');
    await page.wait("[...document.querySelectorAll('.picker-copy b')].map(b => b.textContent).join('|') === 'Alt Account|Smurf Two|Swapper Demo'", 'picker follows the saved order');
    await page.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  });
  // Every restart entry point asks the backend plan first (mocked via ?restart=); the status offer is mocked via ?client=.
  await check("Title bar offers direct launch and guarded restart", async () => {
    await navigate(`${fullApp}?restart=ask`, ".dock-action");
    await page.text(".dock-action", "Restart");
    assert.equal(await page.evaluate("document.querySelector('.dock-action').getAttribute('aria-label')"), "Restart League");
    assert.equal(await page.evaluate("document.querySelector('.client-dock button').hasAttribute('aria-haspopup')"), false);
    await page.click(".dock-action");
    await page.text(".restart-dialog h2", "Restart during champion select?");
    await page.click(".restart-dialog button", "Cancel");

    await navigate(`${fullApp}?client=closed`, ".dock-action");
    await page.text(".dock-action", "Launch");
    assert.equal(await page.evaluate("document.querySelector('.dock-action').getAttribute('aria-label')"), "Launch League");
    await page.click(".dock-action");
    await page.text(".switch-overlay p", "Signing in through Riot Client.");
  });
  await check("Picker restart action explains itself and is guarded", async () => {
    await navigate(`${fullApp}?restart=ask`, ".nav-group");
    await page.click(".podium-switch");
    await page.evaluate("document.querySelector('.picker-restart').focus()");
    await screenshot("restart-picker-action", 1920, 1080);
    await page.click('.picker-restart');
    await page.text('.restart-dialog h2', 'Restart during champion select?');
    assert.equal(await page.evaluate("document.querySelector('.switch-overlay') === null"), true);
    await screenshot("restart-confirm", 1920, 1080);
    await page.click('.restart-dialog .fa-primary', 'Restart anyway');
    await page.text('.switch-overlay h2', 'Restarting client');
    await page.wait("!document.querySelector('.switch-overlay')");
    await navigate(`${fullApp}?restart=defer`, ".nav-group");
    await page.evaluate(`(() => {
      const tauri = window.__TAURI_INTERNALS__;
      const invoke = tauri.invoke;
      window.__switchRequests = [];
      tauri.invoke = (command, args, options) => {
        if (command === "switch_account") window.__switchRequests.push(args);
        return invoke(command, args, options);
      };
    })()`);
    await page.click(".podium-switch");
    await page.click('.picker-restart');
    await page.text('.restart-dialog h2', 'Close running game?');
    await page.text('.restart-dialog .fa-primary', 'Restart anyway');
    await page.click('.restart-dialog .fa-secondary', 'Cancel');
    await page.wait("!document.querySelector('.restart-dialog')");
    assert.deepEqual(await page.evaluate("window.__switchRequests"), []);
    await page.evaluate("document.querySelector('.dock-action').focus()");
    await page.click('.dock-shortcut[aria-label="Launch VALORANT"]');
    await page.text('.restart-dialog h2', 'Close running game?');
    await page.click('.restart-dialog .fa-primary', 'Restart anyway');
    await page.wait("window.__switchRequests.length === 1", "confirmed launch calls switch_account");
    assert.deepEqual(await page.evaluate("window.__switchRequests.map(({ target, force }) => ({ target, force }))"), [{ target: "valorant", force: true }]);
    await navigate(`${fullApp}?restart=ask`, ".nav-group");
    await nav("Accounts", ".fa-account-card");
    await page.click('.fa-account-card.is-active .fa-restart');
    await page.text('.restart-dialog h2', 'Restart during champion select?');
    await page.click('.restart-dialog button', 'Cancel');
    await navigate(fullApp, ".nav-group");
  });
  // A press replaces a button's transform, so centring with it moved the button out from under a held click.
  await check("Restart icon stays under a held click in both motion modes", async () => {
    for (const value of ["no-preference", "reduce"]) {
      await page.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
      await navigate(`${fullApp}?restart=ask`, ".nav-group");
      await page.click(".podium-switch");
      await page.visible('.picker-restart');
      await page.evaluate("Promise.all(document.querySelector('.account-picker').getAnimations({ subtree: true }).filter(a => a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))");
      const point = await page.evaluate("(() => { const r = document.querySelector('.picker-restart').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 5 }; })()");
      await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
      await page.evaluate("new Promise(resolve => setTimeout(resolve, 250))");
      await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
      await page.text('.restart-dialog h2', 'Restart during champion select?');
    }
    await page.cdp.send("Emulation.setEmulatedMedia", { features: [] });
    await navigate(fullApp, ".nav-group");
  });
  await check("Ctrl+K palette restarts the client", async () => {
    await page.evaluate("document.querySelector('.location-search-button').focus()");
    await key('k', 2);
    await page.visible('.cp-dialog');
    await page.type(searchInput, 'restart');
    await page.text('.cp-row', 'Restart client');
    await screenshot("restart-palette", 1920, 1080);
    await key('Enter');
    await page.text('.switch-overlay h2', 'Restarting client');
    await page.wait("!document.querySelector('.switch-overlay')");
  });
  await check("Closed client offers Open League across account actions", async () => {
    await navigate(`${fullApp}?client=closed`, ".dock-action");
    await page.text('.dock-action', 'Launch');
    await nav("Accounts", ".fa-account-card");
    await page.text('.fa-account-card.is-active .fa-restart', 'Launch');
    await page.click('.podium-switch');
    await page.text('.picker-restart', 'Launch League');
    await key('Escape');
    await page.wait("!document.querySelector('.account-picker')");
    await page.evaluate("document.querySelector('.location-search-button').focus()");
    await key('k', 2);
    await page.visible('.cp-dialog');
    await page.type(searchInput, 'launch league');
    await page.text('.cp-row', 'Launch League');
    for (const query of ['restart', 'restart client', 'restart riot client']) {
      await page.evaluate("document.querySelector('.title-location input').select()");
      await page.cdp.send('Input.insertText', { text: query });
      await page.text('.cp-row', 'Launch League');
    }
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'running_clients', payload: { riotClient: false, league: true, valorant: false, tft: false } })");
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'client_health', payload: 'ok' })");
    await page.text('.cp-row', 'Restart client');
    await page.text('.fa-account-card.is-active .fa-restart', 'Restart');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'running_clients', payload: { riotClient: false, league: false, valorant: false, tft: false } })");
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'client_health', payload: 'closed' })");
    await page.text('.cp-row', 'Launch League');
    await page.text('.fa-account-card.is-active .fa-restart', 'Launch');
    await key('Enter');
    await page.text('.switch-overlay p', 'Signing in through Riot Client.');
    await page.wait("!document.querySelector('.switch-overlay')");
    await navigate(fullApp, ".nav-group");
  });
  await check("Not-responding status offers a guarded restart", async () => {
    await navigate(fullApp, ".nav-group");
    assert.equal(await page.evaluate("document.querySelector('.podium-status') === null"), true);
    for (const state of ["hung", "dead"]) {
      await navigate(`${fullApp}?client=${state}&restart=ask`, ".podium-status");
      await page.text('.podium-status', "League Client isn't responding");
      if (state === "hung") await screenshot("restart-not-responding", 1920, 1080);
      await page.click('.podium-status button', 'Restart client');
      await page.text('.restart-dialog h2', 'Restart during champion select?');
      await page.click('.restart-dialog button', 'Cancel');
    }
    await navigate(`${fullApp}?client=closed`, ".dock-action");
    await page.text('.dock-action', 'Launch');
    assert.equal(await page.evaluate("document.querySelector('.podium-status') === null"), true);
    // Hidden while Swapper is switching.
    await navigate(`${fullApp}?client=hung&switching`, ".switch-overlay");
    assert.equal(await page.evaluate("document.querySelector('.podium-status') === null"), true);
    await navigate(fullApp, ".nav-group");
  });

  for (const [query, selector, expected] of [
    ["stale", ".match-row", null],
    ["loading", '[aria-label="Loading today"]', null],
    ["disconnected", ".ui-empty", "Sign in to League Client"],
    ["empty", ".ui-dash-empty", "Waiting for your first game"],
    ["live=1", ".lg-team", "Blue team"],
  ]) {
    await check(`Full app ?${query}`, async () => {
      await navigate(`${fullApp}?${query}`, selector);
      await shell();
      if (expected) await page.text(selector, expected);
      if (query === "stale") {
        await page.visible(".podium-dot.is-off");
        await page.text(".ui-page-actions", "Saved 2h ago");
      }
      if (query === "live=1") {
        await nav("Live game", ".lg-team");
        assert.equal(await page.evaluate("document.querySelectorAll('.lg-row').length"), 10);
      }
    });
  }

  await check("Live game refresh preserves focus in the player drawer", async () => {
    await navigate(fullApp + "?page=Dashboard", ".match-row");
    await page.evaluate("window.previewGamePhase('InProgress')");
    await page.visible(".lg-row");
    await page.click(".lg-row");
    await page.visible(".lg-profile:focus");
    await page.evaluate("document.querySelector('.lg-close').focus()");
    const liveView = await page.evaluate("window.__TAURI_INTERNALS__.invoke('live_game_view')");
    await emitEvent("live_game", { ...liveView, gameTime: 123 });
    await page.text(".lg-clock", "2:03");
    await page.visible(".lg-close:focus");
    await screenshot("live-player-focus-after-refresh");
    await key("Escape");
    await page.wait("!document.querySelector('.lg-profile')");
  });

  await check("Live game columns align with long names, badges and hidden players", async () => {
    for (const pregame of [false, true]) {
      await navigate(`${fullApp}?live=1&live-stress${pregame ? '&live-pregame' : ''}`, '.lg-row');
      assert.equal(await page.evaluate("document.querySelectorAll('.lg-team.is-red .lg-row')[2].querySelectorAll('.lg-badge').length"), 3);
      await page.text('.lg-team.is-blue .lg-dmg', 'AD 75%');
      for (const width of [1624, 1280, 1100, 900, 800]) {
        await page.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1100, deviceScaleFactor: 1, mobile: false });
        await page.settle();
        const errors = await page.evaluate(`(() => {
          const errors = [];
          for (const team of document.querySelectorAll('.lg-team')) {
            const header = team.querySelector('.lg-cols');
            const columns = getComputedStyle(header).gridTemplateColumns;
            const wide = getComputedStyle(header).display !== 'none';
            for (const row of team.querySelectorAll('.lg-row')) {
              if (Math.abs(row.getBoundingClientRect().width - team.querySelector('ol').getBoundingClientRect().width) > 1) errors.push('row does not fill the team');
              if (wide && getComputedStyle(row).gridTemplateColumns !== columns) errors.push('row columns differ from header');
              for (const cell of row.children) {
                const bounds = cell.getBoundingClientRect();
                if (bounds.right > row.getBoundingClientRect().right + 1) errors.push('cell overflows row');
                if (wide && !cell.classList.contains('lg-streamer')) {
                  const colClass = ['lg-lane', 'lg-player', 'lg-loadout', 'lg-rank', 'lg-form', 'lg-oncha', 'lg-live', 'lg-scout'].find(cls => cell.classList.contains(cls));
                  const column = colClass ? header.querySelector('.' + colClass) : header.children[[...row.children].indexOf(cell)];
                  const expected = column.getBoundingClientRect();
                  if (bounds.left < expected.left - 1 || bounds.right > expected.right + 1) errors.push('cell outside its header column');
                }
              }
            }
          }
          return errors;
        })()`);
        assert.deepEqual(errors, [], `${pregame ? 'pregame' : 'live'} at ${width}px`);
        assert.deepEqual(await page.evaluate(`(${horizontalOverflow.toString()})()`), []);
        if ([1624, 1280, 900].includes(width)) await screenshot(`live-columns-${pregame ? 'pregame' : 'live'}`, width, 1100);
        if (capture && width === 900) {
          await page.evaluate("document.querySelector('.lg-team.is-red').scrollIntoView({ block: 'end' })");
          await screenshot(`live-columns-${pregame ? 'pregame' : 'live'}-red`, width, 1100);
          await page.evaluate("document.querySelector('.lg-team.is-blue').scrollIntoView({ block: 'start' })");
        }
      }
    }
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  });

  await check("Ranked 5s simulator bans, pins, locks and keeps scouting beside the build", async () => {
    await navigate(`${draft}?fixture=idle`, '.fa-draft-empty button');
    await page.click('.fa-draft-empty button');
    await page.visible('.sim-bar');
    await page.click('.sim-bar button', 'Skip to my turn');
    await page.text('.r5-clock', 'Your ban');
    const shares = await page.evaluate("[...document.querySelectorAll('.r5-strip')].map(strip => [...strip.querySelectorAll('button.r5-cell b')].map(b => parseFloat(b.textContent)))");
    assert.equal(shares.length, 5);
    assert.ok(shares.every(row => row.length > 0 && row.length < 5 && row.every((share, i) => share > 0 && (!i || share <= row[i - 1]))), `played roles only, most played first: ${JSON.stringify(shares)}`);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('[aria-label=\"Suggestions\"] button')].map(b => b.textContent + ':' + b.getAttribute('aria-pressed'))"), ['All:true', 'Best:false', 'Counters:false']);
    assert.ok(await page.evaluate("[...document.querySelectorAll('.r5-cell')].every(cell => cell.tagName === 'BUTTON')"), 'every cell opens');
    assert.equal(await page.evaluate("document.querySelectorAll('.r5-matrix [data-tooltip], .r5-matrix .r5-helmet').length"), 0);
    assert.ok(await page.evaluate("[...document.querySelectorAll('.r5-band .cs-slot')].every(slot => !!slot.querySelector('.r5-helmet') === slot.classList.contains('is-empty'))"), 'a helmet in every empty card');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.r5-card')].map(card => card.querySelector('.r5-frame')?.className.split('is-')[1] ?? '')"), ['master', 'diamond', 'grandmaster', 'emerald', '']);
    const cells = () => page.evaluate("JSON.stringify([...document.querySelectorAll('.r5-cell')].map(cell => cell.getAttribute('aria-label')))");
    const firstCells = await cells();
    // A click keeps the flyout open; the second click, Escape and a click elsewhere close it.
    const opened = "!!document.querySelector('.r5-flyout')", shut = `!(${opened})`;
    const press = key => page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: { Escape: 27, Enter: 13 }[key], ...(key === "Enter" && { text: "\r" }) });
    const moveAway = () => page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await page.click('.r5-card');
    await moveAway();
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(await page.evaluate(opened), 'a clicked flyout stays after the pointer left');
    await page.click('.r5-card');
    await page.wait(shut, 'the second click closes the flyout');
    await page.click('.r5-card');
    await page.wait(opened, 'the flyout again');
    await press("Escape");
    await page.wait(shut, 'Escape closes the flyout');
    await page.click('.r5-name');
    await page.wait(opened, "the matrix name's flyout");
    await page.click('.r5-likely h2');
    await page.wait(shut, 'a click elsewhere closes the flyout');
    // An earlier game's tooltip shows over the open flyout, for the pointer and the keyboard.
    const met = '.r5-row:nth-of-type(3) .r5-name', tip = "document.querySelector('.ui-tooltip')", games = '.r5-flyout > footer > [data-tooltip]';
    await page.click(met);
    await page.visible(games);
    assert.equal(await page.evaluate("document.querySelector('.r5-flyout > footer').innerText.trim()"), 'Played against you');
    const game = await page.evaluate(`(box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))(document.querySelector('${games}').getBoundingClientRect())`);
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...game });
    await page.wait(`!!${tip}`, "the earlier game's tooltip");
    assert.match(await page.evaluate(`${tip}.innerText`), /, you (won|lost), [A-Z][a-z]{2} \d{1,2}, Ranked 5s/);
    assert.ok(await page.evaluate(`+getComputedStyle(${tip}.parentElement).zIndex > +getComputedStyle(document.querySelector('.r5-flyout').parentElement).zIndex`), 'the tooltip is above the flyout');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(await page.evaluate(opened), 'hovering an earlier game keeps the flyout');
    await moveAway();
    await page.wait(`!${tip}`, 'the tooltip closes');
    const tabKey = async (modifiers = 0) => { for (const type of ["keyDown", "keyUp"]) await page.cdp.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers }); };
    const focused = selector => page.evaluate(`document.activeElement === document.querySelector('${selector}')`);
    await tabKey();
    assert.ok(await focused(games), 'Tab reaches the earlier game');
    await page.wait(`!!${tip}`, 'focus opens the tooltip');
    await tabKey(8);
    assert.ok(await focused(met), 'Shift+Tab returns to the name');
    await tabKey();
    await page.wait(`!!${tip}`, 'the tooltip again');
    // Leaving with the mouse, then Tab and Shift+Tab at once, must not close the card under the keyboard.
    await tabKey(8);
    for (let n = 0; n < 6; n++) {
      await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...game });
      await page.settle();
      await moveAway();
      await tabKey();
      await tabKey(8);
      await new Promise(resolve => setTimeout(resolve, 200));
      assert.ok(await page.evaluate(opened), 'the card stays open while its name has focus');
    }
    await tabKey();
    assert.ok(await focused(games), 'Tab goes back into the card');
    await page.wait(`!!${tip}`, 'the tooltip after the mouse left');
    await press("Escape");
    await page.wait(`!${tip}`, 'Escape closes the tooltip');
    await press("Escape");
    await page.wait(shut, 'Escape closes the flyout');
    assert.ok(await focused(met), 'and focus is back on the name');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(await page.evaluate(shut), 'without opening it again');
    await page.evaluate("document.activeElement.blur()");
    // A matrix cell's dropdown behaves the same.
    const cell = 'button.r5-cell';
    const spot = await page.evaluate(`(box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))(document.querySelector('${cell}').getBoundingClientRect())`);
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...spot });
    await page.wait(opened, 'hover opens the cell');
    await moveAway();
    await page.wait(shut, 'leaving closes the cell');
    await page.click(cell);
    await moveAway();
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(await page.evaluate(opened), 'a clicked cell stays after the pointer left');
    await page.click(cell);
    await page.wait(shut, 'the second click closes the cell');
    await page.evaluate("document.activeElement.blur()");
    await page.evaluate(`document.querySelector('${cell}').focus()`);
    await page.wait(opened, 'focus opens the cell');
    await press("Escape");
    await page.wait(shut, 'Escape closes the cell');
    await page.evaluate("document.querySelector('.r5-card').focus()");
    await page.wait(opened, 'focus opens the flyout');
    await press("Escape");
    await page.wait(shut, 'Escape closes the focused flyout');
    await moveAway();
    const before = await page.evaluate("[...document.querySelectorAll('.r5-likely li')].map(li => li.dataset.champId)");
    await page.click('.r5-pick:not([aria-disabled=true])');
    await page.text('.cs-lock-in', 'Ban ');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.r5-likely li')].map(li => li.dataset.champId)"), before, 'the list stays still on your ban turn');
    await page.click('.cs-lock-in');
    await page.wait("document.querySelectorAll('.r5-ban-row [aria-label^=Banned]').length === 1", 'the ban');
    await page.click('.sim-bar button', 'Skip to my turn');
    await page.click('.cs-pick-select');
    await page.visible('.cs-lock-in:not(:disabled)');
    await page.click('.cs-lock-in');
    await page.visible('.fa-build-section');
    await page.visible('.r5-likely');
    await page.click('.sim-bar button', 'Skip to my turn');
    await page.text('.r5-likely .r5-quiet', 'All five enemies locked in');
    assert.equal(await page.evaluate("document.querySelectorAll('.r5-pick').length"), 0, 'locked champions leave the list');
    assert.equal(await page.evaluate("document.querySelectorAll('.cs-build-controls .fa-picker').length"), 2, 'only the role and rank pickers in the toolbar');
    await page.click('.fa-spells > .cs-spell-tile');
    await page.click('.fa-picker-popover .fa-picker-option', 'Teleport');
    await page.visible('.fa-spells > [aria-label="Summoner D: Teleport"]');
    await page.click('.fa-spells > .cs-spell-tile');
    await page.visible('.fa-picker-popover.cs-spell-tile');
    await press("Escape");
    await page.wait("!document.querySelector('.fa-picker-popover')", 'Escape closes the spells');
    await page.visible('.fa-build-section');
    assert.equal(await cells(), firstCells, 'the draft changes nothing in the matrix');
    await page.click('.sim-bar button', 'Close simulator');
    await page.visible('.fa-draft-empty');
  });
  await check("Ranked 5s pro builds fill the list, page through every game and follow a resize", async () => {
    const tallWindow = { width: 1920, height: 1300, deviceScaleFactor: 1, mobile: false };
    await page.cdp.send('Emulation.setDeviceMetricsOverride', tallWindow);
    await cdp.send('Page.navigate', { url: `${origin}${draft}?fixture=idle&pro-pages=6` });
    await poll('simulator entry', () => page.evaluate("!!document.querySelector('.fa-draft-empty button')"), 20_000);
    await page.click('.fa-draft-empty button');
    await page.click('.sim-bar button', 'Skip to my turn');
    await page.click('.r5-pick:not([aria-disabled=true])');
    await page.click('.cs-lock-in');
    await page.wait("document.querySelectorAll('.r5-ban-row [aria-label^=Banned]').length === 1", 'the ban');
    await page.click('.sim-bar button', 'Skip to my turn');
    await page.click('.cs-pick-select');
    await page.visible('.cs-lock-in:not(:disabled)');
    await page.click('.cs-lock-in');
    await page.visible('.r5-page .cv-build-option[aria-pressed="true"]');
    await page.visible('.r5-page .cs-core-record strong');
    await page.visible('.r5-page .cs-skill-levels');
    assert.equal(await page.evaluate("document.querySelectorAll('.cs-skill-levels').length"), 1);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.cs-skill-levels tbody th')].map(cell => cell.textContent)"), ['Q', 'W', 'E', 'R']);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cs-sheet-side button')].some(button => button.textContent.includes('Apply spells'))"), false);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.cs-skill-levels [data-learn=true]')].map(cell => Number(cell.textContent)).sort((a,b) => a-b)"), Array.from({ length: 18 }, (_, index) => index + 1));
    await screenshot('ranked-5s-build-polish', 1920, 1300);
    await page.click('.cs-view-tabs button:nth-child(2)');
    await page.visible('.r5-page .cs-match-score b[aria-label]');
    await page.visible('.cs-match-list .cv-pro-avatar');
    await page.visible('.cs-match-list .team-logo');
    assert.notEqual(await page.evaluate("getComputedStyle(document.querySelector('.cs-match-list button[data-win=true]')).backgroundImage"), 'none');
    await screenshot('ranked-5s-pro-polish', 1920, 1300);
    const names = () => page.evaluate("[...document.querySelectorAll('.cs-pro-entries strong')].map(node => node.textContent)");
    const room = () => page.evaluate(`(() => {
      const list = document.querySelector('.cs-build-list');
      return { rows: document.querySelectorAll('.cs-pro-entries > *').length, scrolls: list.scrollHeight > list.clientHeight,
        short: Math.round(document.querySelector('.cs-build-grid').getBoundingClientRect().bottom - list.getBoundingClientRect().bottom) };
    })()`);
    const loaded = "![...document.querySelectorAll('.cs-pro-pages button')].some(button => button.textContent === 'Loading…')";
    await page.wait(`document.querySelectorAll('.cs-pro-entries > *').length >= 3 && ${loaded}`, 'at least three rows');
    await page.settle();
    const tall = await room();
    assert.deepEqual([tall.scrolls, tall.short], [false, 0], 'the list ends with the build and does not scroll');
    assert.equal(await page.evaluate("new Promise(done => { let changes = 0; const watch = new MutationObserver(list => { changes += list.length; }); watch.observe(document.querySelector('.cs-build-list'), { subtree: true, childList: true, attributes: true }); setTimeout(() => { watch.disconnect(); done(changes); }, 500); })"), 0, 'the rows are still');
    const seen = await names();
    while (seen.length < 24) {
      const before = (await names())[0];
      await page.click('.cs-pro-pages button', 'Next');
      await page.wait(`document.querySelector('.cs-pro-entries strong').textContent !== ${JSON.stringify(before)} && ${loaded}`, 'the next page');
      await page.settle();
      seen.push(...await names());
    }
    assert.deepEqual(seen, Array.from({ length: 24 }, (_, i) => `Pro player ${String.fromCharCode(65 + i)}`), 'every game once, in order');
    assert.ok(await page.evaluate("[...document.querySelectorAll('.cs-pro-pages button')].at(-1).disabled"), 'no page after the last');
    if (seen.length % tall.rows) assert.ok((await room()).short > 0, 'a short page ends after its last row');
    const first = (await names())[0];
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { ...tallWindow, height: 1000 });
    await page.settle();
    assert.ok((await names()).includes(first), 'the game shown first stays');
    await page.click('.cs-pro-pages button', 'Previous');
    await page.wait(`!document.querySelector('.cs-build-list.is-short') && document.querySelector('.cs-pro-entries strong').textContent !== ${JSON.stringify(first)}`, 'a full page in a smaller window');
    await page.settle();
    const small = await room();
    assert.equal(small.rows, tall.rows, 'the window height does not stretch the build or change its rows');
    await page.cdp.send('Emulation.setDeviceMetricsOverride', tallWindow);
    await page.click('.cs-pro-kind button', 'OTP');
    await page.wait(`document.querySelectorAll('.cs-pro-entries > *').length === ${tall.rows} && ${loaded}`, 'as many OTP rows');
    await navigate(`${draft}?fixture=locked`, '.cs-view-tabs');
    await page.click('.cs-view-tabs button:nth-child(2)');
    await page.wait("document.querySelectorAll('.cs-build-row.is-pro').length === 4", 'four rows in other queues');
    assert.equal(await page.evaluate("document.querySelectorAll('.cs-pro-entries, .is-short').length"), 0);
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  });
  await check("A real draft closes the simulator", async () => {
    await navigate(fullApp, ".nav-group");
    await page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
    await page.type('.cp-typed input', 'Draft');
    await page.click('.cp-row .cp-name', 'Champion select');
    await page.click('.fa-draft-empty button');
    await page.visible('.sim-bar');
    await page.evaluate("window.previewGamePhase('ChampSelect')");
    await page.visible('.cs-band');
    await page.wait("!document.querySelector('.sim-bar')", 'the simulator to close');
    await page.evaluate("window.previewGamePhase('None')");
    await page.wait("!document.querySelector('.cs-band, .sim-bar')", 'it stays closed afterwards');
    // Entering the Practice Tool opens it; closing it keeps the normal draft until the next champion select.
    await page.evaluate("window.previewGamePhase('ChampSelect', true, 3140)");
    await page.visible('.sim-bar');
    assert.ok(await page.evaluate("!!document.querySelector('.r5-page') && !document.querySelector('.cs-band')"));
    await page.click('.sim-bar button', 'Close simulator');
    await page.visible('.cs-band');
    await page.evaluate("window.previewGamePhase('None')");
    await page.wait("!document.querySelector('.cs-band, .sim-bar')", 'the draft to end');
    await page.evaluate("window.previewGamePhase('ChampSelect', true, 3140)");
    await page.visible('.sim-bar');
    await page.evaluate("window.previewGamePhase('None')");
  });

  await check("Draft follows champ select, loading, live, reconnect and game end", async () => {
    await navigate(fullApp, ".nav-group");
    await page.evaluate("window.previewGamePhase('ChampSelect')");
    await page.visible(".cs-band");
    for (const phase of ["GameStart", "InProgress", "Reconnect"]) {
      await page.evaluate(`window.previewGamePhase('${phase}')`);
      await page.visible(".lg-team");
      await page.text('.ui-page-header h1', 'Live game');
      await page.text('nav[aria-label="League pages"] [aria-current="page"]', "Live game");
      assert.equal(await page.evaluate("document.querySelectorAll('.lg-row').length"), 10);
    }
    await nav("Dashboard", ".match-row");
    await page.evaluate("window.previewNavigate('live')");
    await page.visible(".lg-team");
    await page.text('nav[aria-label="League pages"] [aria-current="page"]', "Live game");
    await page.evaluate("window.previewGamePhase('EndOfGame')");
    await page.text('nav[aria-label="League pages"] [aria-current="page"]', "Dashboard");
    await shell();
  });

  await check("An automatically opened match survives a later account switch", async () => {
    await navigate(fullApp + "?page=Dashboard", ".match-row");
    const ended = await page.evaluate("window.__TAURI_INTERNALS__.invoke('dashboard_snapshot').then(({ snapshot }) => ({ ...snapshot.games[0], id: 987654321 }))");
    await page.evaluate("window.previewGamePhase('InProgress')");
    await page.visible(".lg-team");
    await page.evaluate("window.previewGamePhase('EndOfGame')");
    await page.visible(".match-row");
    await emitEvent("game_ended", ended);
    await page.visible(".md-hero-champion");
    const before = await page.evaluate("document.querySelector('.podium-wrap').textContent");
    await page.evaluate("window.previewSwitchAccount('b')");
    await page.wait("window.__TAURI_INTERNALS__.invoke('get_state').then(state => state.activeId === 'b')", "new active account stored");
    await page.wait(`document.querySelector('.podium-wrap').textContent !== ${JSON.stringify(before)}`, "new active account shown");
    await page.settle();
    await page.visible(".md-hero-champion");
  });

  await check("Unsupported draft and live games show the SR note without players", async () => {
    await navigate(fullApp, ".nav-group");
    await page.evaluate("window.previewGamePhase('ChampSelect', false)");
    await page.text(".fa-draft-page", "Swapper's draft and live game work for Summoner's Rift games.");
    assert.equal(await page.evaluate("document.querySelectorAll('.cs-slot').length"), 0);
    await page.evaluate("window.previewGamePhase('GameStart', false)");
    await page.text(".ui-notice", "Swapper's draft and live game work for Summoner's Rift games.");
    assert.equal(await page.evaluate("document.querySelectorAll('.lg-row').length"), 0);
  });

  const draftGeometry = () => page.evaluate(`(() => {
    const selectors = ['.cs-band', '.cs-band-head', '.cs-band-phase', '.cs-band-side', '.cs-bans', '.cs-bans > span', '.cs-teams', '.cs-team', '.cs-slot', '.cs-slot-role', '.cs-draft-clock', '.cs-draft-clock > *', '.cs-workspace'];
    // Page coordinates, so a sub-pixel scroll from focusing a button is not mistaken for a layout change.
    const scroll = document.querySelector('.dashboard-main')?.scrollTop ?? 0;
    return Object.fromEntries(selectors.map(selector => [selector, Array.from(document.querySelectorAll(selector), el => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y + scroll, r.width, r.height].map(value => Math.round(value));
    })]));
  })()`);
  let draftLayout;
  await check("Roleless draft keeps its main lane and loads other main runes", async () => {
    await navigate(`${fullApp}?draft-guide`, 'nav[aria-label="League pages"] button[aria-label="Draft"]');
    await page.evaluate("window.previewGamePhase('None')");
    await page.wait("![...document.querySelectorAll('nav[aria-label=\"League pages\"] button')].some(b => b.textContent.includes('Draft'))", 'Draft left');
    await page.evaluate(`(async () => {
      localStorage.setItem('cs-role', 'mid');
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const base = await invoke('get_runes');
      const extra = {index:1,title:'Lethal Tempo',primaryPageId:8000,secondaryPageId:8300,keystone:8008,
        primaryRunes:[9111,9104,8299],secondaryRunes:[8304,8347],shards:[5005,5008,5001],play:250,winPct:52,spells:[4,12]};
      const view = {...base,championId:126,championName:'Jayce',position:'top',applied:null,enemyChampionId:0,enemies:[],keystonePresets:[...base.presets,extra]};
      window.__draftBuildCalls=[];
      window.__TAURI_INTERNALS__.invoke=(cmd,args,options)=> {
        if(['get_runes','get_keystone_build','apply_rune_page'].includes(cmd)) window.__draftBuildCalls.push({cmd,args});
        if(cmd==='get_runes') return Promise.resolve(view);
        if(cmd==='full_app_draft') return Promise.resolve({supported:true,allies:[{championId:126,position:'',local:true,locked:true}],enemies:[],bans:[],timer:null});
        if(cmd==='get_other_build') return Promise.resolve(null);
        return invoke(cmd,args,options);
      };
    })()`);
    await page.evaluate("window.previewGamePhase('ChampSelect')");
    await nav('Draft', '.cs-build-row');
    await page.visible('.cs-variant-strip[aria-label="Builds, Top"]');
    await page.visible('button[aria-label="Role: Top"]');
    await page.visible('.cs-inferred-lane[data-tooltip]');
    await page.visible('.cs-more-runes-toggle');
    await page.visible('.cs-more-runes-toggle[data-tooltip="Keystones and presets"]');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-more-rune-row')"), false, 'more runes start folded');
    assert.equal(await page.evaluate("window.__draftBuildCalls.some(c=>c.cmd==='get_runes' && c.args?.position==='mid')"), false);
    await page.click('.cs-more-runes-toggle');
    await page.text('.cs-more-rune-row', 'Lethal Tempo');
    assert.ok(await page.evaluate("(() => { const row = document.querySelector('.cs-more-rune-row'); const icon = row.querySelector('.ui-slot').getBoundingClientRect(); const text = row.querySelector('strong').getBoundingClientRect(); const gap = text.left - icon.right; return gap >= 0 && gap <= 16; })()"), 'other keystone text sits beside its icon');
    await page.click('.cs-more-rune-row strong', 'Lethal Tempo');
    await page.text('.cs-variant-strip .cs-build-row[aria-pressed="true"]', 'Lethal Tempo');
    assert.ok(await page.evaluate("window.__draftBuildCalls.some(c=>c.cmd==='get_keystone_build' && c.args?.championId===126 && c.args.position==='top' && c.args.keystone===8008)"));
    assert.equal(await page.evaluate("!!document.querySelector('.cs-build-options')"), false, 'the menu closes when a keystone is picked');
    await page.click('.cs-apply-bar .fa-primary');
    await page.wait("window.__draftBuildCalls.some(c=>c.cmd==='apply_rune_page' && c.args.selection.keystone===8008)", 'chosen main rune applies');
  });
  await check("Draft planning fits the viewport", async () => {
    await navigate(`${draft}?fixture=planning`, ".cs-pick");
    assert.equal(await page.evaluate("!!document.querySelector('.fa-draft-page :is(.ui-page-header, .cs-preview, .cs-band-foot)')"), false);
    await page.visible('.cs-picks .cs-role-buttons');
    await page.visible('.cs-picks [aria-label^="Rank:"]');
    assert.equal(await page.evaluate("['html', 'body', '.dashboard-main', '.fa-draft-page'].every(selector => { const el = document.querySelector(selector); return el.scrollHeight <= el.clientHeight + 1; })"), true, "only the champion grid may scroll");
    assert.equal(await page.evaluate("!!document.querySelector('.cs-workspace > .cs-planning')"), true, "picks occupy the shared workspace below the draft band");
    await page.evaluate("Promise.all(document.querySelector('.fa-draft-page').getAnimations().map(animation => animation.finished)).then(() => true)");
    draftLayout = await draftGeometry();
    await page.click('.cs-picks button[aria-label="Top"]');
    await page.click('.cs-picks .fa-seg[aria-label="Suggestions"] button', 'Recommended');
    await page.wait("document.querySelectorAll('.cs-pick').length >= 10 && document.querySelectorAll('.cs-pick').length <= 14", "adaptive recommendations (up to 14)");
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cs-pick-select')].some(button => !!button.getAttribute('aria-description'))"), true, "pick reasons are exposed to assistive technology");
    assert.equal(await page.evaluate("document.querySelector('.dashboard-main').scrollHeight <= document.querySelector('.dashboard-main').clientHeight + 1"), true, "recommended cards fit in the scrollable grid");
    assert.equal(await page.evaluate("document.querySelector('.cs-bans').firstElementChild.getAttribute('aria-label')"), 'Banned: Yasuo');
    await page.click('.cs-picks .fa-seg[aria-label="Suggestions"] button', 'All');
    await page.wait("document.querySelectorAll('.cs-pick').length > 8", "all champions to load");
    const card = await page.evaluate("(() => { const r = document.querySelector('.cs-pick').getBoundingClientRect(); return { width: r.width, height: r.height }; })()");
    assert.ok(card.width >= 120 && card.height >= card.width * 1.3, `the overflowing All grid keeps portrait cards (${card.width}x${card.height})`);
    assert.equal(await page.evaluate("document.querySelector('.dashboard-main').scrollHeight <= document.querySelector('.dashboard-main').clientHeight + 1"), true);
  });
  await check("Draft shows Lock in only after clicking a champion", async () => {
    await navigate(`${draft}?fixture=planning`, ".cs-pick");
    await page.click('.cs-picks .fa-seg[aria-label="Suggestions"] button', 'All');
    await page.type('input[aria-label="Search champion"]', "Aatrox");
    await page.text(".cs-pick strong", "Aatrox");
    assert.equal(await page.evaluate("document.querySelector('.cs-pick-select').getAttribute('aria-pressed')"), "false", "locking must also work before declaring intent");
    const position = await page.evaluate("(() => { const r = document.querySelector('.cs-pick').getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 3}; })()");
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...position });
    assert.equal(await page.evaluate("document.querySelector('.cs-lock-in').disabled"), true, "Lock in stays inactive until a champion is selected");
    await page.click(".cs-pick-select");
    await page.visible(".cs-lock-in:not(:disabled)");
    assert.equal(await page.evaluate("document.querySelector('.cs-lock-in').dataset.tooltip"), "Lock in Aatrox", "the button locks the selected champion");
    await page.evaluate("document.querySelector('.cs-lock-in').focus()");
    await key("Tab");
    await key("Tab", 8);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.cs-lock-in:focus-visible')).outlineStyle"), "solid");
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.cs-lock-in')).outlineWidth"), "1px");
  });
  await check("Draft one click locks and preserves the complete top layout", async () => {
    await page.click(".cs-lock-in");
    await page.visible(".fa-build-section");
    await page.wait("!document.querySelector('.cs-planning')", "planning panel to close");
    assert.deepEqual(await draftGeometry(), draftLayout, "team cards, bans, timer and the replacement workspace keep their complete bounds");
    await page.visible('.cs-workspace > .fa-build-section');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-lock, .cs-preview')"), false);
    assert.equal(await page.evaluate("document.querySelector('.dashboard-main').scrollHeight <= document.querySelector('.dashboard-main').clientHeight + 1"), true);
  });
  for (const fixture of ["hover", "locked", "locked-blind"]) {
    await check(`Draft ${fixture} fixture`, async () => {
      await navigate(`${draft}?fixture=${fixture}`, fixture === "hover" ? ".cs-pick" : ".fa-build-section");
      if (fixture !== "hover") await page.text(".cs-toolbar h2", "Aatrox");
      await page.visible('[aria-label="Your team\'s picks"]');
      await page.visible('[aria-label="Enemy team\'s picks"]');
      if (fixture === "locked") {
        await page.click('.cs-view-tabs button:nth-child(2)');
        await page.visible('.cs-pro-pages');
        await page.click('.cs-pro-pages button', 'Next');
        await page.text('.cs-build-row.is-pro', 'Pro player E');
        await page.text('.cs-build-row.is-pro', 'Pro player H');
        await page.click('.cs-pro-pages button', 'Previous');
        await page.text('.cs-build-row.is-pro', 'Pro player A');
      }
      if (fixture === "locked-blind") await page.wait("!document.querySelector('.cs-toolbar h2 small')", "blind draft has no revealed opponent");
    });
  }
  await check("Draft matchup summary keeps builds visible and reuses live guide tips", async () => {
    await navigate(`${draft}?fixture=locked-guide`, '.cs-matchup-guide');
    await page.text('.cs-toolbar h2', 'Ahri');
    await page.text('.cs-toolbar h2', 'Zed');
    await page.text('.cs-matchup-guide > summary', 'Skill matchup');
    await page.text('.cs-matchup-guide > summary', '5W – 20L');
    const layout = await page.evaluate(`(() => {
      const guide = document.querySelector('.cs-matchup-guide');
      const rune = document.querySelector('.fa-build-section .fa-rune-row');
      return { open: guide.open, height: guide.getBoundingClientRect().height, runeTop: rune?.getBoundingClientRect().top, viewport: innerHeight };
    })()`);
    assert.equal(layout.open, false);
    assert.ok(layout.height < 200 && layout.runeTop < layout.viewport - 24, JSON.stringify(layout));
    await screenshot('draft-matchup-guide-collapsed');
    await page.click('.cs-matchup-guide > summary');
    await page.visible('.cs-matchup-guide .mg-summary');
    assert.equal(await page.evaluate("document.querySelectorAll('.cs-matchup-guide .mg-tips > li').length"), 3);
    await page.text('.cs-matchup-guide .mg-author-heading strong', 'Peng04');
    await page.text('.cs-matchup-guide .mg-live-cooldown', '20/18.5/17/15.5/14s');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-matchup-guide .mg-deck, .cs-matchup-guide .mg-sources-trigger, .cs-matchup-guide .mg-visual')"), false);
    await screenshot('draft-matchup-guide-expanded');
    await page.click('.cs-guide-footer button', 'Open full guide');
    await page.text('.mg-workspace-tabs [aria-selected="true"]', 'Guide');
    await page.text('.mg-context strong', 'Ahri vs Zed');
    await page.text('.mg-context', 'Mid');
  });
  await check("Draft without a guide shows only an available record", async () => {
    await navigate(`${draft}?fixture=locked&record`, '.cs-guide-record-only');
    await page.text('.cs-guide-record-only', '5W – 20L');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-matchup-guide, .cs-guide-footer')"), false);
    await navigate(`${draft}?fixture=locked-blind`, '.fa-build-section');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-matchup-guide, .cs-guide-record-only')"), false);
  });
  await check("Open full guide navigates the real app to this pair and Guide tab", async () => {
    await navigate(`${fullApp}?draft-guide`, 'nav[aria-label="League pages"]');
    await nav('Draft', '.cs-matchup-guide');
    const runeTop = await page.evaluate("document.querySelector('.fa-build-section .fa-rune-row').getBoundingClientRect().top");
    assert.ok(runeTop < 820 - 24, `full-app runes must stay in view: ${runeTop}`);
    await screenshot('draft-matchup-guide-shell');
    await page.click('.cs-matchup-guide > summary');
    await page.click('.cs-guide-footer button', 'Open full guide');
    await page.text('nav[aria-label="League pages"] [aria-current="page"]', 'Matchups');
    await page.text('.mg-workspace-tabs [aria-selected="true"]', 'Guide');
    await page.text('.mg-context strong', 'Ahri vs Zed');
    await page.text('.mg-context', 'Mid');
    await screenshot('draft-open-full-guide');
    assert.equal(await page.evaluate("!!document.querySelector('.mg-deck .ui-notice.is-warn')"), false, 'a matchup-specific guide has no general-guide banner');
    await page.wait("document.querySelectorAll('.mg-context button[data-slot=\"button\"]').length === 2", 'guide sources and VOD actions to load');
    const actions = await page.evaluate(`Array.from(document.querySelectorAll('.mg-context button[data-slot="button"]'), button => {
      const style = getComputedStyle(button);
      return { variant: button.dataset.variant, height: button.getBoundingClientRect().height, radius: style.borderRadius,
        padding: style.padding, background: style.backgroundColor, icon: button.querySelector('svg')?.getAttribute('aria-hidden'), count: button.querySelector('b')?.textContent };
    })`);
    assert.deepEqual(actions.map(action => action.variant), ['secondary', 'secondary']);
    assert.equal(actions[0].height, actions[1].height);
    assert.equal(actions[0].radius, actions[1].radius);
    assert.equal(actions[0].padding, actions[1].padding);
    assert.ok(actions.every(action => action.icon === 'true' && Number(action.count) > 0));
    await page.click('.mg-sources-trigger');
    await page.visible('[aria-label="Guide sources"]');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  });
  await check("General guide fallback renders in Draft and the Matchups carousel", async () => {
    await navigate(`${fullApp}?draft-guide`, 'nav[aria-label="League pages"] button[aria-label="Draft"]');
    await page.evaluate("window.previewGamePhase('None')");
    await page.wait("![...document.querySelectorAll('nav[aria-label=\"League pages\"] button')].some(b => b.textContent.includes('Draft'))", 'Draft left');
    await page.evaluate(`(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const tip = { scope: "champion", text: "General Ahri advice." };
      const guide = { champion: 103, lane: "mid", patch: "26.20", reviewed: true,
        keyTips: [tip, tip, tip], itemization: [], sources: [],
        sections: Object.fromEntries(["overview", "early-lane", "mid-lane", "win-condition"].map(id => [id, { tips: [tip] }])) };
      window.__TAURI_INTERNALS__.invoke = (cmd, args, options) => cmd === "get_matchup_guide"
        ? Promise.resolve({ guide, record: null }) : invoke(cmd, args, options);
    })()`);
    await page.evaluate("window.previewGamePhase('ChampSelect')");
    await nav('Draft', '.cs-matchup-guide');
    await page.text('.cs-matchup-guide > summary', 'General Ahri guide (no Zed matchup guide yet)');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-guide-difficulty, .cs-guide-outlook')"), false);
    await page.click('.cs-matchup-guide > summary');
    await page.text('.cs-guide-reading', 'General Ahri advice.');
    assert.equal(await page.evaluate("!!document.querySelector('.cs-guide-reading .mg-summary-outlook')"), false);
    await page.click('.cs-guide-footer button', 'Open full guide');
    await page.text('.mg-deck .ui-notice[role="status"]', "No Ahri vs Zed guide yet. Showing the general Ahri guide, so tips aren't specific to this matchup.");
    assert.equal(await page.evaluate("document.querySelector('.mg-deck .ui-notice svg').getAttribute('aria-hidden')"), 'true');
    await page.text('.mg-slide:not([hidden])', 'General Ahri advice.');
    assert.equal(await page.evaluate("!!document.querySelector('.mg-summary-outlook, .mg-context .mg-difficulty')"), false);
    await page.click('.mg-tabs [role="tab"]', 'Win condition');
    await page.text('.mg-slide:not([hidden])', 'General Ahri advice.');
    await page.evaluate("document.querySelector('button[aria-label=\"Collapse guide\"]').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.visible('button[aria-label="Expand guide"][aria-expanded="false"]');
    assert.ok(await page.evaluate("document.querySelector('.mg-deck-content').hidden"));
    assert.ok(await page.evaluate("document.querySelector('.mg-deck').getBoundingClientRect().height >= document.querySelector('.mg-card-header').getBoundingClientRect().height"), 'collapsed card keeps its header height');
    assert.equal(await page.evaluate("localStorage.getItem('swapper.guideHidden')"), '1');
    await nav('Draft', '.cs-matchup-guide');
    await page.click('.cs-guide-footer button', 'Open full guide');
    await page.visible('button[aria-label="Expand guide"][aria-expanded="false"]');
    await page.click('button[aria-label="Expand guide"]');
    await page.visible('.mg-tabs');
  });
  await check("Guide tips inline listed items and rune names without duplicate reference chips", async () => {
    await navigate(`${fullApp}?draft-guide`, 'nav[aria-label="League pages"] button[aria-label="Draft"]');
    await page.evaluate("window.previewGamePhase('None')");
    await page.wait("![...document.querySelectorAll('nav[aria-label=\"League pages\"] button')].some(b => b.textContent.includes('Draft'))", 'Draft left');
    await page.evaluate(`(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const tip = { scope: "champion", text: "Take Conqueror or Second Wind. Open Black Cleaver with Triumph, Alacrity and Haste; ability haste and Eclipse stay plain.", itemIds: [3071] };
      const guide = { champion: 103, lane: "mid", patch: "26.20", reviewed: true,
        keyTips: [tip, tip, tip], itemization: [], sources: [],
        sections: Object.fromEntries(["overview", "early-lane", "mid-lane", "win-condition"].map(id => [id, { tips: [tip] }])) };
      window.__TAURI_INTERNALS__.invoke = (cmd, args, options) => cmd === "get_matchup_guide"
        ? Promise.resolve({ guide, record: null }) : invoke(cmd, args, options);
    })()`);
    await page.evaluate("window.previewGamePhase('ChampSelect')");
    await nav('Draft', '.cs-matchup-guide');
    await page.click('.cs-matchup-guide > summary');
    await page.wait("document.querySelectorAll('.cs-guide-reading .mg-tips li:first-child .mg-inline-reference img').length === 6", 'inline item, utility runes and short aliases');
    const inline = await page.evaluate(`(() => {
      const tip = document.querySelector('.cs-guide-reading .mg-tips li');
      return { names: [...tip.querySelectorAll('.mg-inline-reference')].map(el => el.textContent),
        sizes: [...tip.querySelectorAll('.mg-inline-reference img')].map(el => el.getBoundingClientRect().width / parseFloat(getComputedStyle(el.parentElement).fontSize)),
        chips: tip.querySelectorAll('.mg-references .ui-slot.is-item').length,
        rows: tip.querySelectorAll('.mg-references').length };
    })()`);
    assert.deepEqual(inline.names, ['Conqueror', 'Second Wind', 'Black Cleaver', 'Triumph', 'Alacrity', 'Haste']);
    assert.ok(inline.sizes.every(size => Math.abs(size - 1.2) < .01), JSON.stringify(inline.sizes));
    assert.equal(inline.chips, 0);
    assert.equal(inline.rows, 0);
  });
  await (await import('./guide-layout.mjs')).guideLayoutChecks({ check, navigate, fullApp, page, nav, cdp: page.cdp });
  await check("Draft lock busy state and errors", async () => {
    await navigate(`${draft}?fixture=planning&lock-delay&lock-fail`, '.cs-pick');
    await page.type('input[aria-label="Search champion"]', 'Aatrox');
    await page.visible('.cs-pick-select');
    await page.click('.cs-pick-select');
    await page.visible('.cs-lock-in:not(:disabled)');
    await page.evaluate("document.querySelector('.cs-lock-in').focus()");
    await page.wait("document.activeElement.matches('.cs-lock-in')", 'Lock in is keyboard focusable');
    await page.evaluate("Promise.all(document.querySelector('.fa-draft-page').getAnimations({ subtree: true }).filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished)).then(() => true)");
    const beforeFailure = await draftGeometry();
    await page.click('.cs-lock-in');
    await page.visible('.cs-lock-in:disabled[aria-busy="true"]');
    await page.text('.cs-picks .ui-notice', 'Lock in failed. Try again.');
    assert.deepEqual(await draftGeometry(), beforeFailure, "an error stays in the workspace without moving the top section");
    assert.equal(await page.evaluate("document.body.dataset.lockCalls"), '1');
    await page.visible('.cs-lock-in:not(:disabled)');
    await page.evaluate("history.replaceState(null, '', location.href.replace('&lock-fail', ''))");
    await page.click('.cs-lock-in');
    await page.visible('.fa-build-section');
  });
  await check("Draft hides lock outside your pick turn or availability", async () => {
    for (const query of ['turn=waiting', 'turn=intent']) {
      await navigate(`${draft}?fixture=planning&${query}`, '.cs-pick');
      await page.type('input[aria-label="Search champion"]', 'Aatrox');
      await page.visible('.cs-pick-select');
      await page.click('.cs-pick-select'); await page.visible('.cs-pick.is-hovered');
      assert.equal(await page.evaluate("document.querySelector('.cs-lock-in').disabled"), true, query);
    }
  });
  await check("Draft bans the selected champion on your ban turn", async () => {
    await navigate(`${draft}?fixture=planning&turn=ban&unavailable`, '.cs-pick');
    await page.text('.cs-lock-in', 'Ban');
    assert.equal(await page.evaluate("document.querySelector('.cs-lock-in').disabled"), true, 'nothing selected to ban yet');
    await page.type('input[aria-label="Search champion"]', 'Aatrox');
    await page.click('.cs-pick-select');
    await page.visible('.cs-pick.is-hovered');
    await page.wait("!document.querySelector('.cs-lock-in').disabled", 'the Ban button for a champion you do not own');
    await page.click('.cs-lock-in');
    await page.wait("document.body.dataset.banned === '266'", 'the ban of the selected champion');
  });
  await check("Draft hides champions the player can't pick", async () => {
    await navigate(`${draft}?fixture=planning&unavailable&turn=waiting`, '.cs-pick');
    await page.click('.cs-picks .fa-seg button', 'All');
    await page.wait("document.querySelectorAll('.cs-pick strong').length > 3", 'the champion list');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cs-pick strong')].some(n => n.textContent === 'Aatrox')"), false, 'an unowned champion is not offered on All');
    await page.type('input[aria-label="Search champion"]', 'Aatrox');
    await page.wait("!document.querySelector('.cs-pick-select')", 'search to skip the unowned champion');
  });
  await check("Draft role buttons override the assigned role, also on All", async () => {
    await navigate(`${draft}?fixture=planning`, '.cs-pick');
    assert.equal(await page.evaluate("document.querySelectorAll('.cs-role-buttons button').length"), 5);
    const assigned = await page.evaluate("document.querySelector('.cs-role-buttons [aria-pressed=\"true\"]').getAttribute('aria-label')");
    const target = assigned === 'Jungle' ? 'Support' : 'Jungle';
    await page.click('.cs-picks .fa-seg button', 'All');
    await page.click(`.cs-role-buttons button[aria-label="${target}"]`);
    await page.wait(`document.querySelector('.cs-role-buttons [aria-pressed="true"]')?.getAttribute('aria-label') === '${target}'`, 'the picked role to stick');
  });
  await check("Adaptive Recommended shows draft badges without a Counters tab", async () => {
    const hoverBadgeTip = async (selector, icons = true) => {
      await page.wait(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
      const tip = await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute('data-tooltip') || ''`);
      assert.ok(tip.length > 0 && !tip.includes('{a:'), `plain-text data-tooltip for ${selector}: ${tip}`);
      const box = await page.evaluate(`(async () => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); const top = () => el.getBoundingClientRect().top; for (let last = NaN, still = 0, n = 0; still < 4 && n < 40; n++) { await new Promise(r => setTimeout(r, 50)); still = top() === last ? still + 1 : 0; last = top(); } const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
      if (icons) await page.wait("document.querySelectorAll('.ui-tooltip .ct-spell').length >= 1", `ability icon in tooltip for ${selector}`);
      else await page.wait(`document.querySelector('.ui-tooltip')?.textContent.includes(${JSON.stringify(tip)})`, `full text in tooltip for ${selector}`);
      await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
      await page.wait("!document.querySelector('.ui-tooltip')", 'tooltip to close');
    };
    await navigate(`${draft}?fixture=planning`, '.cs-pick');
    const tabs = await page.evaluate("[...document.querySelectorAll('.cs-picks-tools .fa-seg[aria-label=\"Suggestions\"] button')].map(b => b.textContent)");
    assert.deepEqual(tabs, ['Recommended', 'All'], 'only Recommended and All tabs');
    await page.wait("document.querySelectorAll('.cs-badge.is-ally').length >= 2 && document.querySelectorAll('.cs-badge.is-enemy').length >= 2", 'ally and enemy badges');
    await page.wait("!!document.querySelector('.cs-badge.is-combo') && !!document.querySelector('.cs-badge.is-deny') && !!document.querySelector('.cs-badge.is-hovering') && !!document.querySelector('.cs-badge-more') && !!document.querySelector('.cs-pick-warn')", 'combo, deny, hovering, overflow +n, and warning states');
    assert.equal(await page.evaluate("document.querySelector('.cs-laner-pick')"), null, 'old Counters enemy chooser is gone');
    await hoverBadgeTip('.cs-badge.is-combo');
    assert.equal(await page.evaluate("document.querySelector('.cs-pick-warn').hasAttribute('data-tooltip')"), false, 'warning chip has no tooltip');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cs-pick [data-tooltip]')].some(el => /\\d+(\\.\\d+)?%|\\bgames?\\b|win ?rate/i.test(el.getAttribute('data-tooltip') || ''))"), false, 'no card or badge tooltip contains a percentage or game count');
    await navigate(`${draft}?fixture=planning-poke`, '.cs-pick');
    await hoverBadgeTip('.cs-badge.is-poke', false); // the poke text names no abilities
    await navigate(`${draft}?fixture=planning-weakside`, '.cs-pick');
    await hoverBadgeTip('.cs-badge.is-weakside');
    await hoverBadgeTip('.cs-badge.is-enemy');
    await navigate(`${draft}?fixture=hidden-roles`, '.cs-pick');
    await page.wait("document.querySelectorAll('.cs-badge.is-enemy').length >= 2", 'hidden-role likely laners produce counter badges');
  });
  await check("Comps hero shows cast chain above tokenized text when present and text icons when not", async () => {
    await navigate(fullApp, ".sidebar nav button");
    if (await page.evaluate("!!document.querySelector('.puffball-hint-dismiss')")) await page.click('.puffball-hint-dismiss');
    await page.click('.sidebar nav button', 'Comps');
    await page.visible('.cp-style-sec');
    await page.settle();
    const styles = await page.evaluate("[...document.querySelectorAll('.cp-style-hdr h2')].map(h => h.textContent)");
    assert.deepEqual(styles, ["Engage", "Pick", "Poke", "Protect the carry"], 'four merged comp styles');
    assert.equal(await page.evaluate("document.querySelectorAll('.cp-pager').length"), 0, 'no paging on comps list');
    await page.visible('.cp-filter-bar');
    await page.click('.cp-var strong', 'Rumble + Jarvan IV');
    await page.wait("document.querySelectorAll('.cp-rail-hero .ct-chain .ct-spell').length === 2 && document.querySelectorAll('.cp-rail-hero p .ct-spell').length >= 1", 'hero chain and inline spell icons');
    await page.wait("document.querySelectorAll('.pc-row').length === 5 && document.querySelectorAll('.pc-row .ct-spell').length >= 5", 'potential counters render with inline icons');
    assert.equal(await page.evaluate("document.querySelectorAll('.cp-page h1').length"), 1, 'comp name appears once as h1');
    assert.equal(await page.evaluate("document.querySelector('.cp-page h1')?.textContent"), 'Rumble + Jarvan IV');
    await page.click('.cp-counters .ans-roles button span', 'Mid');
    await page.wait("document.querySelectorAll('.pc-row').length === 1 && document.querySelector('.pc-name')?.textContent === 'Taliyah'", 'role filter narrows counters to Mid');
    await page.click('.cp-counters .ans-roles button:first-child');
    await page.wait("document.querySelectorAll('.pc-row').length === 5", 'All role tab restores every counter');
    assert.equal(await page.evaluate("!!document.querySelector('[data-counter-row=\"taliyah-engage-dash\"] [data-into-id=\"12\"]')"), true, 'Alistar carries the dash trait before swap');
    await page.click('button[aria-label*="Swap in Bard"]');
    await page.wait("!document.querySelector('[data-counter-row=\"taliyah-engage-dash\"] [data-into-id=\"12\"]') && !!document.querySelector('[data-counter-row=\"taliyah-engage-dash\"] [data-into-id=\"59\"]')", 'swapping Alistar to Bard updates trait portraits');
    await page.click('.cp-head-back');
    await page.visible('.cp-var strong');
    await page.click('.cp-var strong', 'Yunara + Lulu');
    await page.wait("!document.querySelector('.cp-rail-hero .ct-chain') && document.querySelectorAll('.cp-rail-hero p .ct-spell').length >= 2", 'hero without chain still renders inline spell icons');
    await page.click('.cp-head-back');
    await page.visible('.cp-var strong');
    await page.click('.cp-var strong', 'Trundle + Viktor');
    await page.wait("document.querySelector('.cp-counters .ui-empty h2')?.textContent === 'No clear counter to this comp yet.' && document.querySelectorAll('.pc-row').length === 0", 'empty comp renders exact EmptyState');
  });
  await check("Comps Pro meta omits Countered by and comp detail lists counters", async () => {
    await navigate(fullApp, ".sidebar nav button");
    if (await page.evaluate("!!document.querySelector('.puffball-hint-dismiss')")) await page.click('.puffball-hint-dismiss');
    await page.click('.sidebar nav button', 'Comps');
    await page.visible('.cp-tabs-main button');
    await page.click('.cp-tabs-main button:nth-child(2)');
    await page.visible('.cp-meta-card');
    await page.settle();
    const metaText = await page.evaluate("document.querySelector('.cp-meta')?.textContent ?? ''");
    assert.equal(metaText.includes('Countered by'), false, 'Pro meta removes Countered by');
    assert.equal(metaText.includes('No clear counter yet'), false, 'Pro meta removes No clear counter yet');
    await page.click('.cp-tabs-main button:nth-child(1)');
    await page.click('.cp-var strong', 'Yone + Rumble');
    await page.visible('.cp-counters .pc-row');
  });
  await check("Comps cards are even", async () => {
    const geometry = () => page.evaluate(`(() => {
      const cards = [...document.querySelectorAll('.cp-var')];
      const rects = cards.map(c => c.getBoundingClientRect());
      const sections = [...document.querySelectorAll('.cp-style-sec')].map(sec => {
        const sc = [...sec.querySelectorAll('.cp-var')];
        const heights = [...new Set(sc.map(c => Math.round(c.getBoundingClientRect().height)))];
        const offsets = [...new Set(sc.map(c => {
          const base = c.getBoundingClientRect();
          const h = c.querySelector('.cp-var-h').getBoundingClientRect();
          const strip = c.querySelector('.cp-lineup').getBoundingClientRect();
          const foot = c.querySelector('.cp-var-foot').getBoundingClientRect();
          return [h.top - base.top, strip.top - base.top, foot.top - base.top].map(n => Math.round(n)).join(',');
        }))];
        return { name: sec.getAttribute('aria-label'), heights, offsets };
      });
      const widths = new Set(rects.map(r => Math.round(r.width)));
      const icons = new Set(cards.flatMap(c => [...c.querySelectorAll('.cp-lineup .cp-slot-col > span:first-child')].map(s => {
        const r = s.getBoundingClientRect();
        return Math.round(r.width) + 'x' + Math.round(r.height);
      })));
      const iconsPerCard = new Set(cards.map(c => c.querySelectorAll('.cp-lineup .cp-slot-col > span:first-child').length));
      const stripBorder = new Set(cards.map(c => getComputedStyle(c.querySelector('.cp-lineup')).borderTopWidth));
      const overflow = cards.some(c => {
        const cr = c.getBoundingClientRect();
        return [...c.querySelectorAll('*')].some(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > cr.right + 1 || r.left < cr.left - 1);
        });
      });
      return { count: cards.length, sections, widths: [...widths], icons: [...icons], iconsPerCard: [...iconsPerCard], stripBorder: [...stripBorder], overflow };
    })()`);
    const assertEven = async label => {
      const g = await geometry();
      assert.ok(g.count > 0, `${label}: no cards rendered`);
      for (const sec of g.sections) {
        assert.equal(sec.heights.length, 1, `${label} (${sec.name}): card heights differ: ${JSON.stringify(sec.heights)}`);
        assert.equal(sec.offsets.length, 1, `${label} (${sec.name}): title/strip/footer offsets differ: ${JSON.stringify(sec.offsets)}`);
      }
      // 1fr grid tracks can legitimately round to a 1px difference across columns at some widths.
      assert.ok(Math.max(...g.widths) - Math.min(...g.widths) <= 1, `${label}: card widths differ by more than rounding: ${JSON.stringify(g.widths)}`);
      assert.equal(g.icons.length, 1, `${label}: icon sizes differ: ${JSON.stringify(g.icons)}`);
      assert.deepEqual(g.iconsPerCard, [5], `${label}: not every card shows exactly 5 icons: ${JSON.stringify(g.iconsPerCard)}`);
      assert.deepEqual(g.stripBorder, ['0px'], `${label}: icon strip has a border: ${JSON.stringify(g.stripBorder)}`);
      assert.equal(g.overflow, false, `${label}: an element is wider than its card`);
      return g;
    };

    for (const [width, height] of [[1280, 900], [1600, 900], [1920, 1080]]) {
      await page.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

      await navigate(fullApp, '.sidebar nav button');
      if (await page.evaluate("!!document.querySelector('.puffball-hint-dismiss')")) await page.click('.puffball-hint-dismiss');
      await page.click('.sidebar nav button', 'Comps');
      await page.visible('.cp-var');
      await page.settle();
      await assertEven(`${width}px`);
      assert.equal(await page.evaluate("!!document.querySelector('.cp-team')"), false, `${width}px: Your team bar stays removed`);
      await screenshot('comps-cards', width, height);
    }
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  });
  await check("Comps filter shows one section at a time and persists across a comp", async () => {
    await navigate(fullApp, '.sidebar nav button');
    await page.click('.sidebar nav button', 'Comps');
    await page.visible('.cp-filter-bar');
    await page.settle();
    assert.equal(await page.evaluate("document.querySelectorAll('.cp-jump-bar, .cp-jump-links, .cp-style-dot').length"), 0, 'old dotted jump chips are gone');
    const allCount = await page.evaluate("document.querySelector('.cp-filter-bar .cp-arch-tab')?.querySelector('em')?.textContent");
    assert.equal(allCount, '60', 'All shows every comp');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.cp-style-sec')].map(s => s.getAttribute('aria-label'))"), ['Engage', 'Pick', 'Poke', 'Protect the carry'], 'All shows the four sections');

    const scroller = "(document.querySelector('.dashboard-main') ?? document.querySelector('.full-app-embed .main-panel'))";
    await page.click('.cp-filter-bar .cp-arch-tab span', 'Pick');
    await page.wait("document.querySelectorAll('.cp-style-sec').length === 1 && document.querySelector('.cp-style-sec').getAttribute('aria-label') === 'Pick'", 'Pick shows only the Pick section');
    assert.equal(await page.evaluate("document.querySelector('.cp-filter-bar .cp-arch-tab[aria-selected=\"true\"] em')?.textContent"), '11', 'Pick entry shows 11');
    assert.equal(await page.evaluate("document.querySelector('.cp-style-hdr h2')?.textContent"), 'Pick', 'the Pick section keeps its heading');
    await page.settle();
    await screenshot('comps-cards-pick-filter', 1280, 820);

    await page.evaluate(`${scroller}.scrollTo({ top: ${scroller}.scrollHeight })`);
    await page.wait(`${scroller}.scrollTop > 0`, 'the filtered list scrolled');
    const scrolledBefore = await page.evaluate(`${scroller}.scrollTop`);

    // Click the last card: it is already at the bottom of the scrolled list, so the harness's own
    // scrollIntoView-before-click (which centers the target) clamps at the same max scroll position
    // instead of moving it, letting this assert the app's own save/restore and not the harness's scroll.
    await page.click('.cp-cards-grid .cp-var:last-of-type');
    await page.visible('.cp-rail-hero');
    await page.click('.cp-head-back');
    await page.visible('.cp-var strong');
    await page.wait("document.querySelector('.cp-filter-bar .cp-arch-tab[aria-selected=\"true\"] span')?.textContent === 'Pick'", 'the Pick filter is kept after returning from a comp');
    await page.wait(`${scroller}.scrollTop === ${scrolledBefore}`, 'the scroll position is kept after returning from a comp');

    await page.click('.cp-filter-bar .cp-arch-tab span', 'All');
    await page.wait("document.querySelectorAll('.cp-style-sec').length === 4", 'All restores every section');

    await page.click('.cp-var strong', 'Yone + Rumble');
    await page.visible('.cp-rail-hero');
    await page.settle();
    await screenshot('comps-cards-yone-rumble', 1280, 820);
  });
  await check("Rune tree menus show each tree's colour without a heading", async () => {
    await navigate(`${draft}?fixture=locked`, '.fa-build-section .fa-rune-tree .fa-picker');
    assert.equal(await page.evaluate("!!document.querySelector('.fa-rune-tree .fa-picker.is-accented')?.style.getPropertyValue('--accent')"), true, 'the chosen tree shows its colour');
    await page.click('.fa-build-section .fa-rune-tree .fa-picker');
    await page.wait("document.querySelectorAll('.fa-picker-popover.fa-tree-picker .fa-picker-option.is-accented').length >= 3", 'coloured tree options');
    assert.equal(await page.evaluate("!!document.querySelector('.fa-picker-popover.fa-tree-picker .fa-picker-label')"), false, 'no Primary tree heading');
  });
  await check("Custom runes save as a champion preset, reopen and delete", async () => {
    await cdp.send('Page.navigate', { url: `${origin}${draft}?fixture=locked` });
    await poll('loaded runes', () => page.evaluate("!!document.querySelector('.fa-build-section .fa-rune-row button')"), 20_000);
    await page.click('.fa-build-section .fa-rune-row button:not(.is-chosen)');
    await page.click('.cs-rune-actions button', 'Save preset');
    await page.type('.cs-preset-save input', 'Lane bully');
    await page.click('.cs-preset-save button', 'Save');
    await page.visible('.fa-rune-area[aria-label="Lane bully runes"]');
    await page.click('.cs-more-runes-toggle');
    await page.wait("document.querySelector('.cs-build-options .cs-preset-row button')?.getAttribute('aria-pressed') === 'true'", 'the saved preset selected in the shared menu');
    await page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.click('.cs-variant-strip .cs-build-row');
    await page.visible('.fa-rune-area[aria-label="Runes"]');
    await page.click('.fa-build-section .fa-rune-row button:not(.is-chosen):nth-child(2)');
    await page.click('.cs-rune-actions button', 'Save preset');
    await page.wait("document.querySelector('.cs-preset-save input')?.value === ''", 'an empty name for the second preset');
    await page.type('.cs-preset-save input', 'Safe');
    await page.click('.cs-preset-save button', 'Save');
    await page.click('.cs-more-runes-toggle');
    await page.wait("document.querySelectorAll('.cs-build-options .cs-preset-row').length === 2", 'two presets');
    await page.click('.cs-build-options .cs-preset-row .cs-build-option');
    await page.wait("!document.querySelector('.cs-build-options')", 'close after selecting a preset');
    await page.visible('.fa-rune-area[aria-label="Lane bully runes"]');
    await page.click('.fa-build-section .fa-rune-row button:not(.is-chosen):nth-child(3)');
    await page.click('.cs-rune-actions button', 'Update Lane bully');
    await page.visible('.fa-rune-area[aria-label="Lane bully runes"]');
    await page.click('.cs-more-runes-toggle');
    await page.wait("document.querySelectorAll('.cs-build-options .cs-preset-row').length === 2", 'the update replaces in place');
    await page.click('.cs-preset-delete');
    await page.wait("document.querySelectorAll('.cs-build-options .cs-preset-row').length === 1", 'one preset left');
    await page.click('.cs-preset-delete');
    await page.wait("!document.querySelector('.cs-build-options .cs-preset-row')", 'all named presets deleted');
  });
  await check("A pro build can lend only its runes or only its items", async () => {
    await navigate(`${draft}?fixture=locked`, '.cs-view-tabs');
    await page.click('.cs-view-tabs button:nth-child(2)');
    await page.click('.cs-build-row.is-pro');
    await page.wait("document.querySelector('.cs-build-selected strong')?.textContent.endsWith('’s build')", 'the whole pro build');
    await page.click('.cs-pro-part button', 'Runes only');
    await page.wait("document.querySelector('.cs-build-selected strong')?.textContent.endsWith('’s runes')", 'pro runes only');
    await page.text('.cs-build-selected small', 'with Most played items');
    await page.click('.cs-pro-part button', 'Items only');
    await page.text('.cs-build-selected small', 'with Most played runes');
  });
  await check("Draft build keeps its controls and item path opaque in glass themes", async () => {
    await cdp.send('Page.navigate', { url: `${origin}${draft}?fixture=locked-guide` });
    await poll('loaded draft build', () => page.evaluate("!!document.querySelector('.cs-lower > .fa-item-area')"), 20_000);
    const resolved = await page.evaluate(`(() => {
      const frame = document.querySelector('.fa-frame');
      frame.dataset.look = 'glass-context';
      const probe = document.createElement('span');
      probe.style.color = getComputedStyle(frame).getPropertyValue('--ui-surface-2').trim();
      frame.appendChild(probe);
      const surface = getComputedStyle(probe).color;
      probe.remove();
      const surfaces = ['.cs-build-head', '.cs-variant-strip', '.cs-lower > .fa-item-area'].map(selector => {
        const { backgroundColor, backgroundImage } = getComputedStyle(document.querySelector(selector));
        return [backgroundColor, backgroundImage];
      });
      return { surface, surfaces };
    })()`);
    assert.deepEqual(resolved.surfaces, [[resolved.surface, 'none'], ['rgba(0, 0, 0, 0)', 'none'], [resolved.surface, 'none']]);
    const runePanelActions = () => page.evaluate("[...document.querySelectorAll('.cs-rune-actions button')].map(button => button.textContent.trim())");
    const runeAlignment = () => page.evaluate(`(() => {
      const save = document.querySelector('.cs-save-preset').getBoundingClientRect();
      const selector = document.querySelector('.fa-rune-tree > .fa-picker').getBoundingClientRect();
      return Math.abs(save.top - selector.top) < 1 && save.left > selector.right;
    })()`);
    assert.deepEqual(await runePanelActions(), ['Save preset']);
    assert.ok(await runeAlignment(), 'Build save button aligns with the rune selectors');
    assert.equal(await page.evaluate("document.querySelector('.fa-rune-area h4')"), null);
    await screenshot('draft-build-glass', 1440, 900);
    await page.click('.cs-view-tabs button:nth-child(2)');
    await page.visible('.cs-pro-meta');
    assert.deepEqual(await runePanelActions(), ['Save preset']);
    assert.ok(await runeAlignment(), 'Pro & OTP save button aligns with the rune selectors');
    assert.ok(!(await page.evaluate("document.querySelector('.cs-pro-meta').textContent")).includes('·'));
    await screenshot('draft-pro-glass', 1440, 900);
    await page.click('.cs-pro-part button', 'Runes only');
    await page.text('.cs-pro-meta', 'with Most played items');
    await page.click('.cs-pro-part button', 'Items only');
    await page.text('.cs-pro-meta', 'with Most played runes');
  });
  await check("Ranked 5s can page through pro builds during enemy locks", async () => {
    await cdp.send('Page.navigate', { url: `${origin}${draft}?fixture=locked&pro-pages=12` });
    await poll('loaded draft build', () => page.evaluate("!!document.querySelector('.cs-view-tabs')"), 20_000);
    await page.evaluate(`(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const session = await invoke('full_app_draft');
      session.queueId = 710;
      session.enemies = session.enemies.map((enemy, cellId) => ({ ...enemy, cellId, championId: 0, hoverId: 0, locked: false }));
      const publish = () => invoke('plugin:event|emit', { event: 'draft_changed', payload: session });
      window.__lockDraftEnemy = async (cell, championId) => {
        session.enemies[cell] = { ...session.enemies[cell], championId, locked: true };
        await publish();
      };
      await publish();
    })()`);
    await page.visible('.r5-matrix');
    await page.click('.cs-view-tabs button:nth-child(2)');
    await page.text('.cs-match-list', 'Pro player A');
    for (const [cell, champion] of [[0, 122], [1, 64]]) {
      await page.visible('.cs-pro-pages button:last-child:not(:disabled)');
      const current = await page.evaluate("document.querySelector('.cs-match-list strong').textContent");
      await page.evaluate(`(async () => {
        document.querySelector('.cs-pro-pages button:last-child').click();
        await window.__lockDraftEnemy(${cell}, ${champion});
      })()`);
      await page.wait(`document.querySelector('.cs-match-list strong')?.textContent !== ${JSON.stringify(current)} && !!document.querySelector('.cs-match-list strong')`, 'next page after enemy lock');
      await page.visible('.cs-pro-sheet .fa-rune-tree');
    }
  });
  await check("Hovering a draft card shows that champion's abilities", async () => {
    await navigate(`${draft}?fixture=locked`, '.cs-band .cs-slot:not(.is-empty)');
    assert.equal(await page.evaluate("document.querySelector('.cd-sheet')"), null, "the cooldown strip below the build is gone");
    const box = await page.evaluate("(() => { const r = document.querySelector('.cs-band .cs-slot:not(.is-empty)').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
    await page.wait("document.querySelectorAll('.fa-ability-card.is-champion section').length === 5", 'five ability sections');
    await page.text(".fa-ability-card.is-champion", "Passive");
    await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await page.wait("!document.querySelector('.fa-ability-card.is-champion')", 'the card to close');
  });
  await check("A just-ended game shows on the dashboard before match history has it", async () => {
    await navigate(fullApp + "?ended", ".match-row");
    await page.wait("document.querySelector('.match-row .match-kda')?.textContent.includes('7 / 2 / 9')", 'the just-ended game on top');
    await page.text(".match-row", "Victory");
    await page.click(".match-row .match-champ");
    await page.visible('#md-tab-Overview');
  });
  await check("Tray flyout browser preview", async () => {
    await navigate("/index.html", ".shell .main-panel");
    await page.text("h1", "Accounts");
    await page.visible(".empty-state");
    await page.visible('button[aria-label="Settings"]');
  });
  await check("Closed client offers Launch League in the tray", async () => {
    await navigate('/src/flyout-preview.html?client=closed', '.account-card.is-active .account-launch-btn');
    await page.visible('.account-card.is-active .account-launch-btn[aria-label="Launch League"]');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'client_health', payload: 'ok' })");
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'running_clients', payload: { riotClient: false, league: true, valorant: false, tft: false } })");
    await page.visible('.account-card.is-active .account-launch-btn[aria-label="Restart League"]');
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'client_health', payload: 'closed' })");
    await page.evaluate("window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'running_clients', payload: { riotClient: false, league: false, valorant: false, tft: false } })");
    await page.visible('.account-card.is-active .account-launch-btn[aria-label="Launch League"]');
  });
  await check("TFT comp detail and recap keep sidebar highlights and restore on Back", async () => {
    await navigate(`${fullApp}?page=TFT%20Comps`, '.tft-list-open, .tft-card');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Comps');
    await page.click('.tft-list-open, .tft-card');
    await page.visible('[data-tft-back]');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Comps');
    await page.click('nav[aria-label="TFT pages"] button[aria-label="Comps"]');
    await page.wait("!document.querySelector('[data-tft-back]')", 'highlighted Comps returns to the list');
    await page.click('.tft-list-open, .tft-card');
    await page.visible('[data-tft-back]');
    const versionText = await page.evaluate("Array.from(document.querySelectorAll('.tft-version-tab')).find(el => el.textContent.includes('AD Juggs'))?.textContent.trim()");
    assert.ok(versionText, 'AD Juggs version tab present');
    await page.click('.tft-version-tab', versionText);
    await page.text('nav[aria-label="Location"]', 'AD Juggs (Vayne)');
    await page.click('button[aria-label="Back"]');
    await page.wait("!document.querySelector('[data-tft-back]')", 'Back leaves comp version in one step');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Comps');
    await page.click('button[aria-label="Forward"]');
    await page.visible('[data-tft-back]');
    await page.text('nav[aria-label="Location"]', 'AD Juggs (Vayne)');
    await page.click('button[aria-label="Back"]');
    await page.wait("!document.querySelector('[data-tft-back]')", 'Back leaves comp detail');

    await page.click('nav[aria-label="TFT pages"] button[aria-label="Dashboard"]');
    await page.visible('.tft-match-entry .tft-match');
    const gameId = await page.evaluate("document.querySelector('.tft-match-entry')?.dataset.gameId");
    await page.click('.tft-match-entry .tft-match');
    await page.visible('.tft-recap-open');
    await page.click('.tft-recap-open');
    await page.visible('.tft-recap-shell');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Dashboard');
    await page.text('nav[aria-label="Location"]', 'Match recap');
    assert.equal(await page.evaluate("document.querySelector('.tft-dash')?.hasAttribute('inert')"), true, 'dashboard is inert under recap');

    await page.click('nav[aria-label="TFT pages"] button[aria-label="Comps"]');
    await page.wait("!document.querySelector('.tft-recap-shell')", 'Comps leaves recap');
    await page.click('button[aria-label="Back"]');
    await page.visible('.tft-recap-shell');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Dashboard');
    await page.text('nav[aria-label="Location"]', 'Match recap');
    assert.equal(await page.evaluate("document.querySelector('.tft-dash')?.hasAttribute('inert')"), true, 'dashboard stays inert after Back to recap');

    await page.click('button[aria-label="Back"]');
    await page.wait("!document.querySelector('.tft-recap-shell')", 'Back closes recap');
    assert.equal(await page.evaluate("document.querySelector('.tft-dash')?.hasAttribute('inert')"), false, 'inert clears after recap closes');
    await page.wait(`document.querySelector('.tft-match-entry[data-game-id="${gameId}"] .tft-match')?.getAttribute('aria-expanded') === 'true'`, 'match stays expanded after Back twice');
    await page.wait(`document.activeElement?.matches('.tft-match-entry[data-game-id="${gameId}"] .tft-recap-open')`, 'focus returns to Match recap button');

    await page.click('button[aria-label="Forward"]');
    await page.visible('.tft-recap-shell');
    await page.click('button[aria-label="League of Legends"]');
    await page.wait("!document.querySelector('.tft-recap-shell')", 'League switch hides recap');
    await page.click('button[aria-label="Back"]');
    await page.visible('.tft-recap-shell');
    await page.text('nav[aria-label="TFT pages"] [aria-current="page"]', 'Dashboard');

    // Tab and Shift+Tab must be able to leave the nonmodal recap dialog.
    const sendTab = async (shift = false) => {
      const modifiers = shift ? 8 : 0;
      await page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers });
      await page.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers });
    };
    await page.evaluate("document.querySelector('.tft-recap-dialog button')?.focus()");
    await sendTab(true);
    await page.wait("!document.activeElement?.closest('.tft-recap-dialog')", 'Shift+Tab leaves recap dialog');
    await page.evaluate("const btns = [...document.querySelectorAll('.tft-recap-dialog button')]; btns[btns.length - 1]?.focus();");
    await sendTab(false);
    await page.wait("!document.activeElement?.closest('.tft-recap-dialog')", 'Tab leaves recap dialog');

    // Item 1: older match past row 10 stays visible, expanded and focused after Comps -> Back twice.
    await page.click('button[aria-label="Back"]');
    await page.wait("!document.querySelector('.tft-recap-shell')", 'Back closes recap');
    await page.click('button', 'Load more');
    await page.wait("document.querySelectorAll('.tft-match-entry').length > 10", 'older matches loaded');
    const olderId = await page.evaluate("const entries = document.querySelectorAll('.tft-match-entry'); entries[entries.length - 1].dataset.gameId");
    await page.click(`.tft-match-entry[data-game-id="${olderId}"] .tft-match`);
    await page.visible(`.tft-match-entry[data-game-id="${olderId}"] .tft-recap-open`);
    await page.click(`.tft-match-entry[data-game-id="${olderId}"] .tft-recap-open`);
    await page.visible('.tft-recap-shell');
    await page.click('nav[aria-label="TFT pages"] button[aria-label="Comps"]');
    await page.wait("!document.querySelector('.tft-recap-shell')", 'Comps leaves older recap');
    await page.click('button[aria-label="Back"]');
    await page.visible('.tft-recap-shell');
    await page.click('button[aria-label="Back"]');
    await page.wait("!document.querySelector('.tft-recap-shell')", 'Back closes older recap');
    await page.wait(`document.querySelector('.tft-match-entry[data-game-id="${olderId}"] .tft-match')?.getAttribute('aria-expanded') === 'true'`, 'older match restored and expanded');
    await page.wait(`document.activeElement?.matches('.tft-match-entry[data-game-id="${olderId}"] .tft-recap-open')`, 'focus returns to older Match recap button');
    await page.wait("(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()", 'older Match recap button is on screen');

    // Item 4: removed comp replaces the dead entry so Back hits League and Forward stays valid.
    await page.evaluate(`(() => {
      const orig = window.__TAURI_INTERNALS__.invoke;
      window.__metaMode = 'stale';
      window.__TAURI_INTERNALS__.invoke = (cmd, args, opts) => {
        if (cmd === 'tft_comp_list' && args?.source === 'MetaTFT') {
          if (window.__metaMode === 'stale') return orig(cmd, args, opts).then(res => ({ ...res, stale: true, failure: 'offline' }));
          if (window.__metaMode === 'drop') return orig(cmd, args, opts).then(res => ({ ...res, stale: false, failure: null, data: res.data.slice(1) }));
        }
        return orig(cmd, args, opts);
      };
    })()`);
    await page.click('nav[aria-label="TFT pages"] button[aria-label="Comps"]');
    await page.click('.tft-source-chip', 'MetaTFT');
    await page.visible('.ui-notice button');
    await page.click('.tft-list-open, .tft-card');
    await page.visible('[data-tft-back]');
    await page.click('button[aria-label="League of Legends"]');
    await page.visible('main[aria-label="League"]');
    await page.click('button[aria-label="Teamfight Tactics"]');
    await page.visible('[data-tft-back]');
    await page.click('nav[aria-label="TFT pages"] button[aria-label="Comps"]');
    await page.wait("!document.querySelector('[data-tft-back]')", 'Comps leaves resumed comp');
    await page.evaluate("window.__metaMode = 'drop'");
    await page.click('.ui-notice button', 'Retry');
    await page.wait("!document.querySelector('.ui-notice button')", 'fresh list drops comp');
    await page.click('button[aria-label="Back"]');
    await page.wait("!document.querySelector('[data-tft-back]')", 'dead comp replaced with Comps');
    await page.text('nav[aria-label="Location"]', 'Comps');
    await page.click('button[aria-label="Back"]');
    await page.text('nav[aria-label="Location"]', 'League');
    await page.click('button[aria-label="Forward"]');
    await page.text('nav[aria-label="Location"]', 'Comps');
    assert.equal(await page.evaluate(`document.querySelector('button[aria-label="Forward"]').disabled`), true, 'no second Comps entry after the dropped comp');
    await page.click('nav[aria-label="TFT pages"] button[aria-label="Dashboard"]');
    await page.text('nav[aria-label="Location"]', 'Dashboard');
    await page.click('button[aria-label="Back"]');
    await page.text('nav[aria-label="Location"]', 'Comps');
    await page.click('button[aria-label="Forward"]');
    await page.text('nav[aria-label="Location"]', 'Dashboard');
  });
  await swapEvents();
  if (existsSync(path.join(root, setup))) {
    await check("Setup next back and finish", async () => {
      await navigate(setup, '.ob-card [role="radio"]');
      await page.text("#ob-title", "How you use Swapper");
      await page.click(".ob-card button", "Next");
      await page.text("#ob-title", "In game");
      await page.click(".ob-card button", "Back");
      await page.text("#ob-title", "How you use Swapper");
      await page.click(".ob-card button", "Next");
      await page.click(".ob-card button", "Next");
      await page.text("#ob-title", "Extras");
      await audit();
      await screenshot("setup-extras");
      await page.click(".ob-card button", "Done");
      await page.wait("document.body.dataset.closed === '1'", "setup close callback");
    });
    await check("Setup skip asks and can be cancelled", async () => {
      await navigate(setup, '.ob-card [role="radio"]');
      await page.click(".ob-card button", "Skip setup");
      await page.visible('[role="alertdialog"][aria-label="Skip setup"]');
      assert.equal(await page.evaluate("document.body.dataset.closed"), undefined);
      await page.click(".ob-confirm button", "Keep going");
      await page.wait("!document.querySelector('.ob-confirm')", "skip confirmation to close");
      await page.click(".ob-card button", "Skip setup");
      await page.click(".ob-confirm button", "Skip setup");
      await page.wait("document.body.dataset.closed === '1'", "confirmed skip close callback");
    });
  } else console.log("SKIP setup preview: file not present");
  await check("TFT release fixes: focusable augments, patch refresh, failed states, stale grades, alive when you left", async () => {
    // F11: reach augment icons with real Tab presses, verify card opens on focus, Escape & next Tab keep row open.
    await navigate(`${fullApp}?page=TFT%20Dashboard`, '.tft-match-entry .tft-match');
    assert.equal(await page.evaluate("document.querySelectorAll('.tft-lobby-meta .tft-augs [tabindex=\"0\"]').length"), 0, 'no augment tab stop while collapsed');
    await page.click('.tft-match-entry .tft-match');
    await page.visible('.tft-lobby-meta .tft-augs [tabindex="0"]');
    await page.evaluate("document.querySelector('.tft-match-entry .tft-match')?.focus()");
    let landed = false;
    for (let i = 0; i < 6; i += 1) {
      await key('Tab');
      if (await page.evaluate("!!document.activeElement?.closest('.tft-lobby-meta .tft-augs')")) {
        landed = true;
        break;
      }
    }
    assert.equal(landed, true, 'real Tab reaches augment icon');
    await page.visible('.tft-card-tip');
    await key('Escape');
    assert.equal(await page.evaluate("document.querySelector('.tft-match-entry .tft-match')?.getAttribute('aria-expanded')"), 'true', 'Escape keeps row open');
    await key('Tab');
    assert.equal(await page.evaluate("document.querySelector('.tft-match-entry .tft-match')?.getAttribute('aria-expanded')"), 'true', 'tabbing on keeps row open');

    // F1: expanded lobby marks living opponents with Alive when you left and no place number.
    await navigate(`${fullApp}?page=TFT%20Dashboard&tft-dashboard=still-playing`, '.tft-match-entry .tft-match');
    await page.click('.tft-match-entry .tft-match');
    await page.visible('.tft-lobby-row[data-still-playing]');
    assert.equal(await page.evaluate("document.querySelectorAll('.tft-lobby-row[data-still-playing] .tft-place').length"), 0, 'alive rows have no place number');
    assert.equal(await page.evaluate("/Alive when you left/.test(document.querySelector('.tft-lobby-row[data-still-playing]')?.textContent ?? '')"), true, 'alive wording shown');

    // F7: distinguish unavailable, no_region, and no_set outcomes.
    await navigate(`${fullApp}?page=TFT%20Dashboard&tft-dashboard=unavailable`, '.ui-notice');
    await page.text('.ui-notice', "Couldn't load TFT match history");
    await page.visible('.ui-notice button');
    await navigate(`${fullApp}?page=TFT%20Dashboard&tft-dashboard=no-region`, '.ui-notice');
    await page.text('.ui-notice', "region isn't known yet");
    await navigate(`${fullApp}?page=TFT%20Dashboard&tft-dashboard=no-set`, '.ui-notice');
    await page.text('.ui-notice', "current set couldn't be loaded");
    await page.visible('.ui-notice button');

    // F9: failed units keep static shop odds table visible; Retry fails once then succeeds.
    await navigate(`${fullApp}?page=TFT%20Tools&tft-assets=fail`, '.tool-shop');
    await page.visible('.ui-notice button');
    assert.equal(await page.evaluate("!!document.querySelector('.tft-tools [aria-label=\"Loading units\"]')"), false, 'no permanent shop skeleton');
    await page.evaluate(`(() => {
      let count = 0;
      const orig = window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke = (cmd, args, opts) => {
        if (cmd === 'tft_assets') {
          count += 1;
          if (count === 1) return Promise.reject('Still offline');
          return Promise.resolve({ set: 19, champions: { DA_Ahri19: { name: 'Ahri' } }, champion_costs: { DA_Ahri19: 4 }, champion_cards: {}, traits: {}, trait_breakpoints: {}, trait_colors: {}, items: {}, augments: {} });
        }
        return orig(cmd, args, opts);
      };
    })()`);
    await page.click('.ui-notice button', 'Retry');
    await page.visible('.ui-notice button');
    await page.click('.ui-notice button', 'Retry');
    await page.visible('#roll-calculator');

    // F9: failed overlay settings stop skeleton with Retry.
    await navigate(`${fullApp}?page=TFT%20Overlay&tft-overlay-settings=fail`, '.tft-ov .ui-notice');
    assert.equal(await page.evaluate("!!document.querySelector('.tft-ov [aria-label=\"Loading overlay settings\"]')"), false, 'no permanent overlay skeleton');
    await page.visible('.tft-ov .ui-notice button');
    await page.evaluate("document.querySelector('.tft-ov-how').focus()");
    await page.text('.tft-ov-how-tip', "never reads the game's memory");

    // F8: stale grades show dated warning Notice; missing source shows error Notice; Retry fails once then succeeds.
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list&tft-ratings=stale`, '.ui-notice');
    await page.text('.ui-notice', 'Showing saved TFTAcademy grades from 3 d ago');
    await navigate(`${fullApp}?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list&tft-ratings=missing-metatft`, '.tool-aug-bar');
    await page.click('.tool-aug-bar [aria-label*="MetaTFT"]');
    await page.text('.ui-notice', "Can't reach MetaTFT");
    assert.equal(await page.evaluate("/No augments to show/.test(document.body.textContent)"), false, 'missing source must not suggest changing rarity');
    await page.evaluate(`(() => {
      let retries = 0;
      const orig = window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke = (cmd, args, opts) => {
        if (cmd === 'tft_augment_ratings_feed' && args?.refresh === 'MetaTFT') {
          retries += 1;
          if (retries === 1) return Promise.resolve({ rows: [], sources: [{ provider: 'MetaTFT', stale: false, failure: 'offline', available: false }] });
          return Promise.resolve({
            rows: [{ augment_api_name: 'DA_SwordSmith1', provider: 'MetaTFT', tier: 'S' }],
            sources: [{ provider: 'MetaTFT', fetched_at: Math.floor(Date.now() / 1000), stale: false, failure: null, available: true }],
          });
        }
        return orig(cmd, args, opts);
      };
    })()`);
    await page.click('.ui-notice button', 'Retry');
    await page.text('.ui-notice', "Can't reach MetaTFT");
    await page.click('.ui-notice button', 'Retry');
    await page.visible('.tool-tier-board');

    // F10: pick Previous (18.7), pick Current (19.1), server rolls to newer patch (19.2), Refresh lands on 19.2.
    await navigate(`${fullApp}?page=TFT%20Patch%20notes&tft-patch=base`, '.pn-patch-tab');
    await page.evaluate(`(() => {
      let rolled = false;
      const orig = window.__TAURI_INTERNALS__.invoke;
      window.__patchRolloverArgs = [];
      window.__rollPatch = () => { rolled = true; };
      window.__TAURI_INTERNALS__.invoke = async (cmd, args, opts) => {
        if (cmd === 'tft_patch_notes') {
          if (args?.force) window.__patchRolloverArgs.push(args);
          const data = await orig(cmd, args, opts);
          if (rolled && args?.version === undefined) {
            return { ...data, patch: '19.2', steps: [], availablePatches: [{ version: '19.2', bannerUrl: data.bannerUrl }, { version: '19.1', bannerUrl: data.bannerUrl }] };
          }
          return data;
        }
        return orig(cmd, args, opts);
      };
    })()`);
    await page.click('.pn-patch-tab[aria-label*="18.7"]');
    await page.text('.pn-patch-line h2', 'Patch 18.7');
    await page.click('.pn-patch-tab[aria-label*="19.1"]');
    await page.text('.pn-patch-line h2', 'Patch 19.1');
    await page.evaluate('window.__rollPatch()');
    await page.click('.pn-refresh');
    await page.text('.pn-patch-line h2', 'Patch 19.2');
    assert.equal(await page.evaluate('window.__patchRolloverArgs[0]?.version === undefined'), true, 'Current after Previous returns to unversioned latest query');
  });
  await check(LAST_CHECK, () => page.settle());
  assert.equal(currentGroup, GROUP_STARTS.length, `Group start missing or out of order: ${GROUP_STARTS[currentGroup]}`);
}

if (runsAll) {
  let passed = false;
  try { passed = await runGroups(); } finally { await cleanup(); }
  process.exit(passed ? 0 : 1);
}
try { await main(); assert.ok(results.length > 0, "No browser scenarios matched the requested filter."); }
catch (error) {
  results.push({ name: current, passed: false, failure: error.stack });
  console.error(`FAIL ${current}: ${error.stack}`);
} finally {
  try { await cleanup(); }
  catch (error) { results.push({ name: "cleanup", passed: false, failure: error.message }); console.error(`FAIL cleanup: ${error.message}`); }
  clearTimeout(watchdog);
}
const passed = results.filter(result => result.passed).length;
const notRun = results.filter(result => result.notRun).length;
const failed = results.length - passed - notRun;
const seconds = ((performance.now() - started) / 1000).toFixed(2);
console.log(`\n${passed} passed, ${failed} failed${notRun ? `, ${notRun} not run` : ""} | ${seconds}s (including startup and cleanup)`);
for (const [reason, count] of allowed) console.log(`ALLOW ${count}x: ${reason}`);
if (screenshots) {
  await writeFile(path.join(screenshots, "report.json"), JSON.stringify({ seconds: Number(seconds), results, issues, allowances: [...allowed] }, null, 2));
  console.log(`Screenshots and report: ${screenshots}`);
}
process.exitCode = failed || notRun || timedOut ? 1 : 0;
