import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cloneElement, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as dockModel from "./clientDockModel.ts";
import * as paletteModel from "./paletteModel.ts";
import * as playerModel from "./playerModel.ts";
import * as pageNames from "./ui/pageNames.ts";
import * as liveGameModel from "./LiveGameModel.ts";

const require = createRequire(import.meta.url);
const transpile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
// Every icon renders as a marked span so tests can see which one a row uses.
const icons = new Proxy({}, { get: (_, name) => () => createElement("span", { "data-icon": String(name) }) });
// Mirrors the real Tooltip's trigger attribute so the name is visible in markup.
const tooltip = { Tooltip: ({ label, children }) => label ? cloneElement(children, { "data-tooltip": label }) : children };
const gameNav = (() => {
  const exports = {};
  new Function("require", "exports", transpile("./gameNavigation.ts"))(name => name.endsWith(".css") ? {} : name === "./ui/icons" ? icons : require(name), exports);
  return exports;
})();
// The coachmark has its own tests (puffballHint.test.mjs); here it only passes the picker through.
const puffballHint = { PuffballHint: ({ children }) => children, dismissHint: () => {} };

function loadDock(riotIcon = null, react = require("react")) {
  const stubs = {
    react,
    "../riotIcon": { useRiotClientIcon: () => riotIcon },
    "../assets/client-icons/lol.png": { __esModule: true, default: "lol.png" },
    "../assets/client-icons/tft.svg": { __esModule: true, default: "tft.svg" },
    "./ui/icons": icons,
    "./ui/PuffballHint": puffballHint,
    "./ui/Tooltip": tooltip,
    "./clientDockModel": dockModel,
  };
  const exports = {};
  new Function("require", "exports", transpile("./ClientDock.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
  return exports;
}

const noop = () => {};
const dockProps = { onLaunch: noop, onOpenLive: noop };
const renderDock = (props, riotIcon) => renderToStaticMarkup(createElement(loadDock(riotIcon).ClientDock, { ...dockProps, ...props }));

test("closed dock names every target with its own emblem and a neutral chip", () => {
  const cases = { league: ["Launch League", /src="lol.png"/], tft: ["Launch TFT", /src="tft.svg"/], valorant: ["Launch VALORANT", /fill="#ff4655"/], riot_client: ["Launch Riot Client", /fill="#ece9e2"/] };
  for (const [target, [label, mark]] of Object.entries(cases)) {
    const html = renderDock({ target, state: "closed" });
    assert.match(html, /class="client-dock is-closed"/);
    assert.match(html, /class="dock-action"/);
    assert.match(html, new RegExp(`aria-label="${label}"`));
    assert.doesNotMatch(html, new RegExp(`data-tooltip="${label}"`));
    assert.match(html, /<span>Launch<\/span><span class="game-emblem"/);
    assert.match(html, mark, `${target} emblem`);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /emblem-ring| title=/);
  }
  // The installed Riot Client icon wins over the fallback mark.
  assert.match(renderDock({ target: "riot_client", state: "closed" }, "data:image/png;base64,AA"), /src="data:image\/png;base64,AA"/);
});

test("the client action has a neutral chip and respects reduced motion", () => {
  const css = readFileSync(new URL("./client-dock.css", import.meta.url), "utf8");
  const chip = css.match(/\.client-dock \.dock-action \{[^}]*\}/)[0];
  assert.doesNotMatch(chip, /brand|sage|197 227 158|#c5e39e|green/i);
  assert.match(chip, /rgb\(255 255 255 \/ \.048\)/);
  assert.match(chip, /rgb\(255 255 255 \/ \.12\)/);
  const reduced = css.split("@media (prefers-reduced-motion: reduce)")[1];
  assert.match(reduced, /animation: none/);
  assert.match(reduced, /transition: none/);
});

test("launch and restart progress disable the action and keep the target accessible name", () => {
  for (const [state, label] of [["launching", "Launching"], ["restarting", "Restarting"]]) {
    const html = renderDock({ target: "tft", state });
    assert.match(html, /class="dock-action" disabled=""/);
    assert.match(html, new RegExp(`aria-label="${label} TFT…"`));
    assert.doesNotMatch(html, /data-tooltip=/);
    assert.match(html, new RegExp(`<span>${label}…</span><span class="game-emblem"`));
    assert.match(html, /src="tft.svg"/);
    assert.doesNotMatch(html, /dock-shortcuts/);
  }
  const connected = renderDock({ target: "valorant", state: "connected" });
  assert.match(connected, /aria-label="Restart VALORANT"/);
  assert.doesNotMatch(connected, /data-tooltip="Restart VALORANT"/);
  assert.match(connected, /<span>Restart<\/span><span class="game-emblem"/);
  assert.match(connected, /class="emblem-dot"/);
  assert.match(renderDock({ target: "league", state: "trouble" }), /is-trouble.*aria-label="Restart League"/s);
});

test("champion select and in game jump to the live page and always show League", () => {
  for (const [state, label, action] of [["champ_select", "Champion select", "Open champion select"], ["in_game", "In game", "Open live game"]]) {
    const html = renderDock({ target: "valorant", state });
    assert.match(html, new RegExp(`<span>${label}</span><span class="game-emblem"`));
    assert.match(html, new RegExp(`aria-label="${action}"`));
    assert.doesNotMatch(html, /data-tooltip=/);
    assert.match(html, /data-target="league"/);
    assert.match(html, /src="lol.png"/);
    assert.doesNotMatch(html, /dock-shortcuts/);
  }
});

test("client state derivation puts switching and live states before health", () => {
  const at = (health, extra = {}) => dockModel.clientState({ target: "league", health, switching: false, inChampSelect: false, inGame: false, ...extra });
  assert.equal(at("closed"), "closed");
  assert.equal(at("ok"), "connected");
  assert.equal(at("dead"), "trouble");
  assert.equal(at("hung"), "trouble");
  assert.equal(at("closed", { switching: true }), "launching");
  assert.equal(at("ok", { switching: true, restarting: true }), "restarting");
  assert.equal(at("ok", { inChampSelect: true }), "champ_select");
  assert.equal(at("ok", { inGame: true, inChampSelect: true }), "in_game");
  assert.equal(at("ok", { target: "tft" }), "closed");
  assert.equal(at("ok", { target: "tft", running: { riotClient: false, league: true, valorant: false, tft: false } }), "closed");
  assert.equal(at("hung", { target: "tft", running: { riotClient: false, league: false, valorant: false, tft: true } }), "connected");
  assert.equal(at("ok", { running: { riotClient: true, league: false, valorant: false } }), "closed", "no League process");
});

test("VALORANT and Riot Client count as connected only while their own process runs", () => {
  const none = { riotClient: false, league: true, valorant: false };
  const at = (target, running) => dockModel.clientState({ target, health: "ok", running, switching: false, inChampSelect: false, inGame: false });
  assert.equal(at("valorant", none), "closed", "League Client open is not VALORANT running");
  assert.equal(at("valorant", null), "closed");
  assert.equal(at("valorant", { ...none, valorant: true }), "connected");
  assert.equal(at("riot_client", none), "closed");
  assert.equal(at("riot_client", { ...none, riotClient: true }), "connected");
  assert.equal(dockModel.dockLabel(at("valorant", none)), "Launch");
  assert.equal(dockModel.launchLabel("tft"), "Launch TFT");
});

test("launch target picker offers TFT and keeps red picks readable", () => {
  const names = readFileSync(new URL("../app/launchTarget.ts", import.meta.url), "utf8");
  assert.match(names, /tft: "TFT"/);
  const picker = readFileSync(new URL("../settings/LaunchTargetPicker.tsx", import.meta.url), "utf8");
  assert.match(picker, /\["riot_client", "league", "tft", "valorant"\]/);
  assert.match(picker, /<svg[^>]*>\{MARKS\[id\]\}<\/svg>/);
  const general = readFileSync(new URL("../settings/GeneralSettings.tsx", import.meta.url), "utf8");
  assert.match(general, /<LaunchTargetPicker label="Default game"/);
  const css = readFileSync(new URL("../App.css", import.meta.url), "utf8");
  assert.match(css, /\[data-game="tft"\] \{ --game-accent: #f0b45a; \}/);
  assert.match(css, /:is\(\[data-game="riot_client"\], \[data-game="valorant"\]\)\.is-on \{ color: #f5f5f5; \}/);
  assert.match(css, /@container \(max-width: 400px\)/, "narrow pickers show only the picked label");
});

// Minimal hooks: state and refs persist by call order; effects are skipped.
function loadPalette(recents = [], pages = ["Dashboard", "Tier list & Builds", "Matchups", "Settings"]) {
  globalThis.localStorage = { getItem: () => JSON.stringify(recents), setItem: noop };
  const slots = [];
  let cursor = 0;
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
    useRef(initial) { const i = cursor++; slots[i] ??= { current: initial }; return slots[i]; },
    useMemo(make) { cursor++; return make(); },
    useEffect() { cursor++; },
  };
  const stubs = {
    react, "@tauri-apps/api/core": { invoke: () => new Promise(noop), isTauri: () => false }, "@tauri-apps/api/window": {}, "@tauri-apps/api/app": {},
    "./ui/icons": icons, "@/components/icons/lucide": icons,
    "@/components/ui/search-field": { SearchField: ({ leading, trailing, onClear, showClear, clearLabel, clearClassName, clearOnEscape, wrapperClassName, variant, size, inputType, ...rest }) => createElement("label", { className: wrapperClassName }, leading, createElement("input", rest), trailing) },
    "../runes/ChampionIcon": { ChampionIcon: noop }, "./ProfileIcon": { ProfileIcon: noop }, "./playerModel": playerModel,
    "../runes/types": { fmtAgo: () => "" }, "../settings/UpdateSection": { UpdatePill: noop }, "./ui/Tooltip": { Tooltip: ({ children }) => children },
    "./ClientDock": { ClientDock: noop }, "./clientDockModel": dockModel, "./paletteModel": paletteModel, "./ui/pageNames": pageNames,
    "./gameNavigation": gameNav,
  };
  const exports = {};
  new Function("require", "exports", transpile("./TitleBar.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
  const props = {
    champions: [{ id: 103, name: "Ahri" }, { id: 266, name: "Aatrox" }], pages, snapshot: null,
    target: "valorant", state: "closed", onPickChampion: noop, onPickPage: noop, onPickPlayer: noop, onRestart: noop, onRefresh: noop, onSwitchAccount: noop, onClose: noop,
  };
  return () => { cursor = 0; return exports.Palette(props); };
}
const walk = (node, found = []) => {
  if (Array.isArray(node)) node.forEach(child => walk(child, found));
  else if (node && typeof node === "object" && node.props) { found.push(node); walk(node.props.children, found); }
  return found;
};
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : node?.props ? text(node.props.children) : "";

test("shortcuts open after pointer intent or on focus, and launch the selected target", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slots = [];
  let cursor = 0;
  const react = {
    useState(initial) { const i = cursor++; return [slots[i] ?? initial, value => { slots[i] = value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useId: () => "shortcuts",
    useCallback: callback => callback,
    useEffect: noop,
  };
  const { ClientDock } = loadDock(null, react);
  const launches = [];
  const render = (state = "closed") => {
    cursor = 0;
    return ClientDock({ target: "tft", state, onLaunch: target => launches.push(target), onOpenLive: noop });
  };
  const shortcuts = root => walk(root).find(n => n.props.className === "dock-shortcuts");

  render().props.onPointerEnter({ pointerType: "mouse" });
  assert.equal(shortcuts(render()).props.inert, true);
  render().props.onPointerLeave();
  t.mock.timers.tick(150);
  assert.equal(shortcuts(render()).props.inert, true);
  render().props.onPointerEnter({ pointerType: "mouse" });
  t.mock.timers.tick(150);
  assert.equal(shortcuts(render()).props.inert, false);
  render().props.onPointerLeave();
  assert.equal(shortcuts(render()).props.inert, true);

  render().props.onFocus({ currentTarget: { contains: () => false }, relatedTarget: null });
  for (const state of ["closed", "connected", "trouble"]) {
    const group = shortcuts(render(state));
    assert.equal(group.props["data-open"], true);
    const buttons = walk(group).filter(n => n.type === "button");
    assert.deepEqual(buttons.map(n => n.props["aria-label"]), ["Launch Riot Client", "Launch League", "Launch VALORANT"]);
    assert.deepEqual(walk(group).filter(n => n.type === tooltip.Tooltip).map(n => n.props.label), buttons.map(n => n.props["aria-label"]));
  }
  for (const state of ["launching", "restarting", "champ_select", "in_game"]) {
    assert.equal(shortcuts(render(state)), undefined);
  }
  walk(shortcuts(render())).find(n => n.props["aria-label"] === "Launch VALORANT").props.onClick();
  assert.deepEqual(launches, ["valorant"]);
  assert.equal(shortcuts(render()).props.inert, true);
  walk(render()).find(n => n.props.className === "dock-action").props.onClick();
  assert.deepEqual(launches, ["valorant", undefined]);
});

test("the restart guard preserves shortcut targets and only forces confirmed game closures", async t => {
  const document = globalThis.document;
  globalThis.document = { querySelector: () => null };
  t.after(() => { globalThis.document = document; });
  let ask = null;
  let plan = "ask";
  const launches = [];
  const stubs = {
    react: {
      useState: () => [ask, value => { ask = value; }],
      useCallback: callback => callback,
      useRef: current => ({ current }),
    },
    "@tauri-apps/api/core": { invoke: async command => { assert.equal(command, "restart_plan"); return plan; } },
    "radix-ui": { Dialog: icons },
  };
  const exports = {};
  new Function("require", "exports", transpile("./restartClient.tsx"))(name => stubs[name] ?? require(name), exports);
  const render = () => exports.useRestartClient((target, force) => { launches.push({ target, force }); return true; });
  const confirm = () => walk(render().dialog).find(n => n.type === "button" && text(n) === "Restart anyway");
  await render().request("valorant");
  assert.deepEqual(launches, []);
  confirm().props.onClick();
  assert.deepEqual(launches, [{ target: "valorant", force: false }]);
  assert.equal(ask, null);

  plan = "defer";
  await render().request("league");
  assert.match(text(render().dialog), /Close running game\?/);
  assert.match(text(render().dialog), /Restarting now will close the running game and can disconnect an active match\./);
  assert.ok(confirm());
  assert.ok(walk(render().dialog).some(n => n.props.className === "fa-secondary is-compact" && text(n) === "Cancel"));
  render().dialog.props.onOpenChange(false);
  assert.equal(ask, null);
  assert.equal(launches.length, 1);

  await render().request("league");
  confirm().props.onClick();
  assert.deepEqual(launches.at(-1), { target: "league", force: true });
  assert.equal(ask, null);
});

test("empty palette is a wide sheet of Recent, Pages and Actions with column keys", () => {
  const render = loadPalette();
  const nodes = walk(render());
  assert.ok(nodes.some(n => n.props.className === "palette is-wide"));
  assert.ok(nodes.some(n => n.props.id === "palette-results" && n.props.className === "palette-columns"));
  assert.deepEqual(nodes.filter(n => n.type === "h3").map(text), ["Recent", "Pages", "Actions"]);
  assert.match(text(nodes.find(n => n.props.className === "palette-column-hint")), /show up here/);
  assert.ok(nodes.some(n => n.props.className === "palette-page-grid"), "pages sit in a two-column grid");
  assert.equal(nodes.filter(n => n.props.className === "palette-page-col").length, 2, "League and TFT pages use separate columns");
  const actions = nodes.find(n => n.props.role === "group" && n.props["aria-label"] === "Actions");
  assert.deepEqual(walk(actions).filter(n => n.props.role === "option").map(text), ["Launch VALORANT", "Switch account", "Refresh stats"]);
  assert.match(text(nodes.find(n => n.props.className === "palette-keys")), /Column.*Move.*Open.*Close/);
});

test("left and right move between populated columns, up and down within one", () => {
  const render = loadPalette();
  const input = () => walk(render()).find(n => n.props.role === "combobox");
  const press = key => input().props.onKeyDown({ key, preventDefault: noop });
  assert.equal(input().props["aria-activedescendant"], "palette-0", "first page");
  press("ArrowDown");
  assert.equal(input().props["aria-activedescendant"], "palette-1");
  press("ArrowRight");
  assert.equal(input().props["aria-activedescendant"], "palette-3", "same visible row in the next page column");
  press("ArrowRight");
  assert.equal(input().props["aria-activedescendant"], "palette-4", "same row in Actions");
  press("ArrowRight");
  assert.equal(input().props["aria-activedescendant"], "palette-4", "stays on the last column");
  press("ArrowLeft");
  assert.equal(input().props["aria-activedescendant"], "palette-3");
  assert.deepEqual(paletteModel.paletteColumns(["Pages", "Pages", "Actions"], ["Recent", "Pages", "Actions"]), [[0, 1], [2]]);
});

test("wide palette pages break at the game boundary and keyboard columns follow that grouping", () => {
  const render = loadPalette([], ["Dashboard", "Tier list & Builds", "TFT Dashboard", "TFT Comps", "Settings"]);
  const nodes = walk(render());
  const cols = nodes.filter(n => n.props.className === "palette-page-col");
  assert.equal(cols.length, 2);
  assert.deepEqual(walk(cols[0]).filter(n => n.props.role === "option").map(text), ["Dashboard", "Tier list"]);
  assert.deepEqual(walk(cols[1]).filter(n => n.props.role === "option").map(text), ["TFT Dashboard", "TFT Comps", "Settings"]);
  const input = () => walk(render()).find(n => n.props.role === "combobox");
  const press = key => input().props.onKeyDown({ key, preventDefault: noop });
  press("ArrowDown");
  press("ArrowRight");
  assert.equal(input().props["aria-activedescendant"], "palette-3", "row 1 of the TFT column is TFT Comps");
  press("ArrowRight");
  assert.equal(input().props["aria-activedescendant"], "palette-6", "row 1 of Actions is Switch account");
});

test("typing switches to the focused single list with champions first", () => {
  const render = loadPalette();
  walk(render()).find(n => n.props.role === "combobox").props.onChange({ target: { value: "a" } });
  const nodes = walk(render());
  assert.ok(nodes.some(n => n.props.className === "palette"), "no longer wide");
  assert.ok(!nodes.some(n => n.props.className === "palette-columns"));
  assert.deepEqual(nodes.filter(n => n.type === "h3").map(text), ["Champions", "Pages", "Actions"]);
  const input = nodes.find(n => n.props.role === "combobox");
  assert.equal(input.props["aria-controls"], "palette-results");
  assert.equal(input.props["aria-activedescendant"], "palette-0");
  assert.equal(text(nodes.find(n => n.props.id === "palette-0")), "AhriBuild and counters");
});

test("recent rows in the wide sheet give the name the whole row", () => {
  const render = loadPalette([{ kind: "player", riotId: "A Very Long Invented Name#DEMO" }, { kind: "champion", champion: { id: 103, name: "Ahri" } }]);
  const recent = walk(render()).find(n => n.props.role === "group" && n.props["aria-label"] === "Recent");
  const [player, champion] = walk(recent).filter(n => n.props.role === "option");
  assert.equal(text(player), "A Very Long Invented Name#DEMORecent search");
  assert.equal(walk(player).filter(n => n.type === "small").length, 1, "only the subline: no right-hand detail beside the name");
  const tooltip = walk(recent).find(n => n.props.label === "A Very Long Invented Name#DEMO");
  assert.equal(tooltip.props.children, player, "the full Riot ID shows on hover");
  assert.equal(text(champion), "AhriBuild and counters");
  assert.ok(walk(champion).some(n => n.props.className === "palette-player-copy"), "champion name and subline stack like players");
  const css = readFileSync(new URL("./search.css", import.meta.url), "utf8");
  assert.match(css, /\.palette-columns \.palette-player-copy > :is\(span, small\) \{ overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
  assert.match(css, /minmax\(150px, \.72fr\) minmax\(0, 2\.05fr\) minmax\(160px, \.83fr\)/);
  assert.match(css, /\.palette-page-col \+ \.palette-page-col/);
});

test("empty states use open artwork, neutral icon tiles and one shared frame-free treatment", () => {
  const ui = readFileSync(new URL("./ui/ui.css", import.meta.url), "utf8");
  const empty = ui.match(/\.ui-empty \{[^}]*\}/)[0];
  assert.doesNotMatch(empty, /dashed|background/);
  assert.match(ui, /\.ui-empty-icon \{[^}]*border: 1px solid var\(--ui-line-2\)[^}]*background: var\(--ui-surface-2\)[^}]*color: var\(--ui-text-2\)/);
  const select = readFileSync(new URL("./ChampionSelect.tsx", import.meta.url), "utf8");
  assert.match(select, /<DashboardEmpty game="league" gameFound=\{false\} className="fa-draft-empty" title=\{loading \? "Connecting…" : "Waiting for draft"\}/);
  assert.match(select, /<PageHeader title="Draft" \/>/);
  const fullApp = readFileSync(new URL("./full-app.css", import.meta.url), "utf8");
  assert.doesNotMatch(fullApp, /fa-draft-emblem/);
  assert.match(fullApp, /\.fa-frame \.fa-add-account \{[^}]*border: 1px solid var\(--fa-line-2\)/);
  const remote = readFileSync(new URL("../remote/remote.css", import.meta.url), "utf8");
  const offline = remote.match(/\.remote-offline-help \{[^}]*\}/)[0];
  assert.match(offline, /border: 1px solid var\(--ui-line-2\)/);
  assert.match(offline, /border-left: 3px solid var\(--ui-error\)/);
  assert.match(offline, /color: var\(--ui-text-1\)/);
  assert.match(offline, /var\(--ui-surface-2\)/);
  assert.doesNotMatch(offline, /--line-subtle|--danger|--text-primary|--surface-panel/);
  const titlebar = readFileSync(new URL("./TitleBar.tsx", import.meta.url), "utf8");
  assert.match(titlebar, /actionIcon = \(action: ActionId\) => action === 'switch' \? SwitchIcon : action === 'launch' \? PlayIcon : RefreshIcon/);
});

test("flyout target labels follow each client's own running state", () => {
  const mixed = { riotClient: true, league: false, valorant: false, tft: false };
  assert.equal(dockModel.targetActionLabel("riot_client", "closed", mixed), "Restart");
  assert.equal(dockModel.targetActionLabel("league", "closed", mixed), "Launch");
  assert.equal(dockModel.targetActionLabel("tft", "closed", mixed), "Launch");
  assert.equal(dockModel.targetActionLabel("valorant", "closed", mixed), "Launch");
  const reverse = { riotClient: false, league: true, valorant: false, tft: false };
  assert.equal(dockModel.targetActionLabel("riot_client", "ok", reverse), "Launch");
  assert.equal(dockModel.targetActionLabel("league", "ok", reverse), "Restart");
  assert.equal(dockModel.targetActionLabel("tft", "ok", { ...reverse, tft: true }), "Restart");
  assert.equal(dockModel.targetActionLabel("valorant", "ok", { ...reverse, valorant: true }), "Restart");
  const views = readFileSync(new URL("../app/AccountViews.tsx", import.meta.url), "utf8");
  assert.match(views, /targetActionLabel\(target, clientHealth, runningClients\)/);
  const controller = readFileSync(new URL("../app/useAppController.ts", import.meta.url), "utf8");
  assert.match(controller, /listen<RunningClients>\("running_clients"/);
  assert.match(controller, /invoke<RunningClients>\("running_clients"\)/);
});

test("signed-out Open Riot Client failures reach the error notice", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  assert.match(main, /invoke\("open_riot"\)\.catch\(reason => setError\(String\(reason\)\)\)/);
  assert.match(main, /action=\{<button type="button" className="fa-secondary" onClick=\{openRiotClient\}>Open Riot Client<\/button>\}/);
});

test("the sidebar play button is retired", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("./ui/shell.css", import.meta.url), "utf8");
  assert.doesNotMatch(main, /sidebar-play|useRiotClientIcon/);
  assert.doesNotMatch(shell, /sidebar-play/);
  assert.match(main, /<TitleBar[^]*state=\{dockState\}/);
});

test("sidebar active state is a tick and text with no sliding plate or badge colour", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("./ui/shell.css", import.meta.url), "utf8");
  const fullApp = readFileSync(new URL("./full-app.css", import.meta.url), "utf8");
  const dashboard = readFileSync(new URL("./dashboard.css", import.meta.url), "utf8");
  const champions = readFileSync(new URL("./champions.css", import.meta.url), "utf8");
  assert.doesNotMatch(shell, /nav-active|nav::before/);
  assert.doesNotMatch(main, /nav-active|NEW!/);
  assert.match(main, /className="nav-badge new">New</);
  assert.match(shell, /nav button\[aria-current="page"\]::before/);
  assert.match(shell, /width: 2px/);
  assert.match(shell, /box-shadow: var\(--ui-focus\)/);
  assert.match(shell, /\.nav-badge\.new \{[^}]*background: transparent/);
  assert.match(fullApp, /sidebar nav button\[aria-current="page"\][^}]*color: var\(--ui-brand\)/);
  assert.doesNotMatch(dashboard, /performance-queue::before \{ transition/);
  assert.doesNotMatch(champions, /\.cv-role-tabs\[data-ink\] > \.ink \{ transition: (?!none)/);
});

test("account cards pair an icon-only On swap picker with Swap, Launch or Restart", async () => {
  const launchTarget = await import("../app/launchTarget.ts");
  const load = (file, stubs) => {
    const exports = {};
    new Function("require", "exports", transpile(file))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
    return exports;
  };
  const EmptyState = ({ title, children, action }) => createElement("section", { className: "ui-empty" }, createElement("h2", null, title), children, action);
  const picker = load("../settings/LaunchTargetPicker.tsx", { "../app/launchTarget": launchTarget, "../full-app/ui/Tooltip": tooltip });
  const { AccountCards } = load("./AccountCards.tsx", {
    "@tauri-apps/api/core": { invoke: noop }, "./ui/icons": icons, "@/components/icons/lucide": icons, "../settings/LaunchTargetPicker": picker, "./ui/States": { Notice: noop, EmptyState }, "./ui/DashboardEmpty": { MisoSprite: noop }, "./ui/Tooltip": tooltip, "./ui/PuffballHint": puffballHint,
    "./LiveGameModel": liveGameModel, "../runes/RankCrest": { RankCrest: ({ tier }) => createElement("span", { "data-crest": tier }) },
  });
  const account = (id, name) => ({ id, name, riotId: name, nickname: null, platform: null, region: "EUW", profileIconId: null, iconDataUrl: null, launchTarget: null });
  const accounts = [
    { ...account("a", "Main"), nickname: "Main", riotId: "Invented One#DEMO", iconDataUrl: "data:image/png;base64,AAAA" },
    account("b", "Invented Two#DEMO"), account("c", "Invented Three#DEMO"),
  ];
  const rank = (tier, division) => ({ tier, division, lp: 0, wins: 0, losses: 0 });
  const cards = { a: { rank: rank("SILVER", "I") }, b: { rank: rank("GOLD", "II") } };
  const render = (closed, activeRank = rank("DIAMOND", "IV")) => renderToStaticMarkup(createElement(AccountCards, {
    accounts, cards, activeRank, activeId: "a", switchingId: null, repairableId: null, busy: false, closed,
    defaultLaunchTarget: "league", onLaunchTarget: noop, onSwitch: noop, onAdd: noop, onRename: noop, onRemove: noop, onRepair: noop, onError: noop,
  }));
  const html = render(false);
  assert.equal((html.match(/class="segmented launch-picker is-icon-only"/g) ?? []).length, 3);
  for (const name of ["Riot Client", "TFT", "VALORANT"]) assert.match(html, new RegExp(`aria-label="Open ${name} on swap"[^>]*data-tooltip="Open ${name} on swap"`));
  assert.match(html, /aria-label="Opens League on swap \(default\)"[^>]*data-tooltip="Opens League on swap \(default\)"/, "following Settings stays clear");
  const picked = renderToStaticMarkup(createElement(picker.LaunchTargetPicker, { iconOnly: true, perAccount: true, label: "x", global: "league", value: "tft", onChange: noop }));
  assert.match(picked, /aria-label="Opens TFT on swap"[^>]*data-tooltip="Opens TFT on swap"/, "an override drops (default)");
  assert.match(picked, /aria-label="Open League on swap"/);
  assert.doesNotMatch(html, /launch-picker[^]*?<span>League<\/span>/, "no visible game labels");
  assert.match(html, /class="fa-account-pref-label">On swap</, "the preference is named On swap");
  assert.doesNotMatch(html, / title=/);
  assert.doesNotMatch(html, /Opens</);
  assert.match(html, /aria-label="Swap to Invented Two#DEMO"[^>]*><span data-icon="SwitchIcon"><\/span>Swap<\/button>/);
  assert.match(html, /fa-restart"><span data-icon="PlayIcon"><\/span>Restart<\/button>/);
  assert.match(render(true), /fa-restart"><span data-icon="PlayIcon"><\/span>Launch<\/button>/);
  assert.doesNotMatch(html, /Switch account|Restart client/);
  assert.match(html, /<p[^>]*>Invented One#DEMO<\/p>/, "a nickname keeps the Riot ID visible");
  assert.doesNotMatch(html, /<p[^>]*>Invented Two#DEMO<\/p>/, "the heading already shows this Riot ID");
  assert.match(html, /class="fa-account-wash"[^>]*src="data:image\/png;base64,AAAA"/);
  assert.match(html, /data-crest="diamond"[^]*Diamond IV/);
  assert.match(html, /data-crest="gold"[^]*Gold II/);
  assert.equal((html.match(/data-crest=/g) ?? []).length, 2, "missing rank adds no crest");
  assert.match(render(false, null), /data-crest="silver"[^]*Silver I/, "active account falls back to its saved rank");
  assert.match(html, /<\/article><button[^>]*class="fa-add-account"[^]*Add another account[^]*<\/button><\/div><\/div>$/);
  const empty = renderToStaticMarkup(createElement(AccountCards, {
    accounts: [], activeId: null, switchingId: null, repairableId: null, busy: false, onSwitch: noop, onAdd: noop, onRename: noop, onRemove: noop, onRepair: noop, onError: noop,
  }));
  assert.match(empty, /No accounts yet/);
  assert.match(empty, /Save first account/);
  assert.doesNotMatch(empty, /Pick an account|fa-add-account|Add first account/);
});

test("the account picker footer offers Reorder, disabled below two accounts", () => {
  const exports = {};
  let content = null;
  const stubs = {
    "radix-ui": { Popover: { Portal: ({ children }) => children, Content: ({ children }) => { content = children; return createElement("div", null, children); } } },
    "./MotionSlot": { MotionSlot: ({ children }) => children }, "./icons": icons, "./Tooltip": tooltip, "@/components/icons/lucide": icons,
    "@/components/ui/search-field": { SearchField: ({ wrapperClassName, ...rest }) => createElement("label", { className: wrapperClassName }, createElement("input", { value: rest.value, onChange: rest.onChange })) },
    "../../components/BrandIcon": { BrandIcon: noop }, "../../runes/RankCrest": { RankCrest: noop },
  };
  new Function("require", "exports", transpile("./ui/Podium.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
  const account = (id, name) => ({ id, name, riotId: `${name}#DEMO`, nickname: null, platform: null, region: "EUW", profileIconId: null, iconDataUrl: null, launchTarget: null });
  let reordered = 0;
  const render = (accounts, disabled = false) => renderToStaticMarkup(createElement(exports.AccountPicker, {
    accounts, activeId: "a", activeRank: null, cards: {}, disabled, onSwitch: noop, onRestart: noop, onReorder: () => reordered++,
  }));
  const two = [account("a", "Invented One"), account("b", "Invented Two")];
  const html = render(two);
  assert.match(html, /class="picker-foot"><button type="button"><span data-icon="ReorderIcon"><\/span>Reorder<\/button>/);
  assert.match(html, /class="picker-info"/, "the add-account hint stays");
  assert.doesNotMatch(html, /Manage accounts/);
  assert.match(render([two[0]]), /<button type="button" disabled="">.*?Reorder<\/button>/, "one account cannot be reordered");
  assert.match(render(two, true), /<button type="button" disabled="">.*?Reorder<\/button>/, "busy disables it");
  // Click the footer button through the rendered element tree.
  render(two);
  const find = node => !node || typeof node !== "object" ? null : Array.isArray(node) ? node.map(find).find(Boolean) ?? null
    : node.props?.className === "picker-foot" ? node : find(node.props?.children);
  find(content).props.children[0].props.onClick();
  assert.equal(reordered, 1);
});

test("account cards open in reorder mode once when asked and report it to the page header", () => {
  const React = require("react");
  const load = () => {
    // Server rendering skips effects; run each one once so the request can land.
    const ran = new Set();
    const react = { ...React, useEffect: fn => { const key = fn.toString(); if (!ran.has(key)) { ran.add(key); fn(); } } };
    const exports = {};
    const stubs = { react, "@tauri-apps/api/core": { invoke: noop }, "./ui/icons": icons, "@/components/icons/lucide": icons, "../settings/LaunchTargetPicker": { LaunchTargetPicker: noop }, "./ui/States": { Notice: noop, EmptyState: noop }, "./ui/DashboardEmpty": { MisoSprite: noop }, "./ui/Tooltip": tooltip, "./ui/PuffballHint": puffballHint,
      "./LiveGameModel": liveGameModel, "../runes/RankCrest": { RankCrest: noop } };
    new Function("require", "exports", transpile("./AccountCards.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
    return exports.AccountCards;
  };
  const account = (id, name) => ({ id, name, riotId: `${name}#DEMO`, nickname: null, platform: null, region: "EUW", profileIconId: null, iconDataUrl: null, launchTarget: null });
  const two = [account("a", "Invented One"), account("b", "Invented Two")];
  const render = props => {
    let acknowledged = 0;
    const changes = [];
    const html = renderToStaticMarkup(createElement(load(), {
      accounts: two, activeId: "a", switchingId: null, repairableId: null, busy: false,
      onSwitch: noop, onAdd: noop, onRename: noop, onRemove: noop, onRepair: noop, onError: noop, onReorder: noop,
      onReorderStarted: () => acknowledged++, onEditingChange: value => changes.push(value), ...props,
    }));
    return { html, acknowledged, changes };
  };
  const asked = render({ startReorder: true });
  assert.match(asked.html, /fa-reorder-hint/);
  assert.match(asked.html, /fa-account-grip/);
  assert.doesNotMatch(asked.html, /fa-reorder-toggle/, "the toggle lives in the Accounts PageHeader");
  assert.equal(asked.acknowledged, 1, "the request is consumed so Done stays final");
  assert.equal(asked.changes.at(-1), true, "the page header follows reorder mode");
  const plain = render({});
  assert.doesNotMatch(plain.html, /fa-reorder-hint/);
  assert.equal(plain.acknowledged, 0);
  const busy = render({ startReorder: true, busy: true });
  assert.doesNotMatch(busy.html, /fa-reorder-hint/, "never while busy");
  assert.equal(busy.acknowledged, 1);
  const one = render({ startReorder: true, accounts: [two[0]] });
  assert.doesNotMatch(one.html, /fa-reorder-hint/, "never with one account");
  const views = readFileSync(new URL("../app/AccountViews.tsx", import.meta.url), "utf8");
  assert.match(views, /<PageHeader title="Accounts" actions=\{canReorder/);
  assert.match(views, /className="fa-primary fa-reorder-toggle"[^>]*>.*?Done<\/button>/);
  assert.match(views, /className="fa-secondary fa-reorder-toggle"[^>]*>.*?Reorder<\/button>/);
  assert.match(views, /editing=\{reordering\} onEditingChange=\{setReordering\}/);
});
