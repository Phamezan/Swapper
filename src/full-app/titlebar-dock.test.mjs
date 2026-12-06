import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as dockModel from "./clientDockModel.ts";
import * as paletteModel from "./paletteModel.ts";
import * as playerModel from "./playerModel.ts";
import * as pageNames from "./ui/pageNames.ts";

const require = createRequire(import.meta.url);
const transpile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
// Every icon renders as a marked span so tests can see which one a row uses.
const icons = new Proxy({}, { get: (_, name) => () => createElement("span", { "data-icon": String(name) }) });

function loadDock(riotIcon = null) {
  const stubs = {
    "../riotIcon": { useRiotClientIcon: () => riotIcon },
    "../assets/client-icons/lol.png": { __esModule: true, default: "lol.png" },
    "../assets/client-icons/tft.svg": { __esModule: true, default: "tft.svg" },
    "./ui/icons": icons,
    "./clientDockModel": dockModel,
  };
  const exports = {};
  new Function("require", "exports", transpile("./ClientDock.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
  return exports;
}

const noop = () => {};
const dockProps = { accountName: "Invented#DEMO", region: "EUW", onLaunch: noop, onSwitchAccount: noop, onOpenSettings: noop, onOpenLive: noop };
const renderDock = (props, riotIcon) => renderToStaticMarkup(createElement(loadDock(riotIcon).ClientDock, { ...dockProps, ...props }));

test("closed dock names every target with its own emblem and a neutral chip", () => {
  const cases = { league: ["Launch League", /src="lol.png"/], tft: ["Launch TFT", /src="tft.svg"/], valorant: ["Launch VALORANT", /fill="#ff4655"/], riot_client: ["Launch Riot Client", /fill="#ece9e2"/] };
  for (const [target, [label, mark]] of Object.entries(cases)) {
    const html = renderDock({ target, state: "closed" });
    assert.match(html, /class="client-dock is-closed"/);
    assert.match(html, /class="dock-chip"/);
    assert.match(html, new RegExp(`<span>${label}</span>`));
    assert.match(html, mark, `${target} emblem`);
    assert.match(html, /aria-label="Client options"/, "chevron opens the popover");
  }
  // The installed Riot Client icon wins over the fallback mark.
  assert.match(renderDock({ target: "riot_client", state: "closed" }, "data:image/png;base64,AA"), /src="data:image\/png;base64,AA"/);
});

test("closed chip CSS is never green", () => {
  const css = readFileSync(new URL("./client-dock.css", import.meta.url), "utf8");
  const chip = css.match(/\.dock-chip \{[^}]*\}/)[0] + css.match(/\.dock-chip:hover \{[^}]*\}/)[0] + css.match(/\.client-dock \.dock-launch \{[^}]*\}/)[0];
  assert.doesNotMatch(chip, /brand|sage|197 227 158|#c5e39e|green/i);
  assert.match(chip, /rgb\(255 255 255 \/ \.048\)/);
  assert.match(chip, /rgb\(255 255 255 \/ \.12\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test("running states are borderless status buttons with the right label", () => {
  const launching = renderDock({ target: "league", state: "launching" });
  assert.match(launching, /class="dock-status"/);
  assert.match(launching, /Launching…/);
  assert.match(launching, /game-emblem is-launching/);
  assert.doesNotMatch(launching, /dock-chip/);
  const connected = renderDock({ target: "valorant", state: "connected" });
  assert.match(connected, /<span>Connected<\/span>/);
  assert.match(connected, /class="emblem-dot"/);
  assert.match(connected, /aria-haspopup="dialog"/, "connected opens the client popover");
  assert.match(renderDock({ target: "league", state: "trouble" }), /Client issue/);
});

test("champion select and in game jump to the live page and always show League", () => {
  for (const [state, label] of [["champ_select", "Champion select"], ["in_game", "In game"]]) {
    const html = renderDock({ target: "valorant", state });
    assert.match(html, new RegExp(`<span>${label}</span>`));
    assert.match(html, /data-target="league"/);
    assert.match(html, /src="lol.png"/);
    assert.doesNotMatch(html, /aria-haspopup/, "live states open the page, not the popover");
  }
});

test("dock popover lists the client action, switch account and settings", () => {
  const { DockPanel } = loadDock();
  const panel = (state, target = "league") => renderToStaticMarkup(createElement(DockPanel, { ...dockProps, target, state, onAction: noop }));
  const closed = panel("closed", "valorant");
  assert.match(closed, /VALORANT<span class="dock-region">EUW<\/span>/);
  assert.match(closed, /Client is not running/);
  assert.match(closed, /Launch VALORANT/);
  assert.match(closed, /Switch account/);
  assert.match(closed, /Client settings/);
  const connected = panel("connected", "tft");
  assert.match(connected, /Teamfight Tactics/);
  assert.match(connected, /Connected as Invented#DEMO/, "TFT runs in League Client, which reports the account");
  assert.match(panel("connected", "valorant"), /VALORANT is running/);
  assert.doesNotMatch(panel("connected", "valorant"), /Connected as/);
  assert.match(panel("connected", "riot_client"), /Riot Client is open/);
  assert.match(connected, /Restart client/);
  assert.match(panel("launching"), /disabled="">.*Restart client/s);
  assert.match(panel("trouble"), /Client is not responding/);
});

test("client state derivation puts switching and live states before health", () => {
  const at = (health, extra = {}) => dockModel.clientState({ target: "league", health, switching: false, inChampSelect: false, inGame: false, ...extra });
  assert.equal(at("closed"), "closed");
  assert.equal(at("ok"), "connected");
  assert.equal(at("dead"), "trouble");
  assert.equal(at("hung"), "trouble");
  assert.equal(at("closed", { switching: true }), "launching");
  assert.equal(at("ok", { inChampSelect: true }), "champ_select");
  assert.equal(at("ok", { inGame: true, inChampSelect: true }), "in_game");
  assert.equal(at("ok", { target: "tft" }), "connected", "TFT follows League Client health");
  assert.equal(at("hung", { target: "tft" }), "trouble");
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
  assert.equal(dockModel.dockLabel(at("valorant", none), "valorant"), "Launch VALORANT");
  assert.equal(dockModel.launchLabel("tft"), "Launch TFT");
});

test("launch target picker offers TFT and keeps red picks readable", () => {
  const names = readFileSync(new URL("../app/launchTarget.ts", import.meta.url), "utf8");
  assert.match(names, /tft: "TFT"/);
  const picker = readFileSync(new URL("../settings/LaunchTargetPicker.tsx", import.meta.url), "utf8");
  assert.match(picker, /\["riot_client", "league", "tft", "valorant"\]/);
  const css = readFileSync(new URL("../App.css", import.meta.url), "utf8");
  assert.match(css, /\[data-game="tft"\] \{ --game-accent: #f0b45a; \}/);
  assert.match(css, /:is\(\[data-game="riot_client"\], \[data-game="valorant"\]\)\.is-on \{ color: #f5f5f5; \}/);
  assert.match(css, /@container \(max-width: 400px\)/, "narrow pickers show only the picked label");
});

// Minimal hooks: state and refs persist by call order; effects are skipped.
function loadPalette(recents = []) {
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
    "./ui/icons": icons, "../runes/ChampionIcon": { ChampionIcon: noop }, "./ProfileIcon": { ProfileIcon: noop }, "./playerModel": playerModel,
    "../runes/types": { fmtAgo: () => "" }, "../settings/UpdateSection": { UpdatePill: noop }, "./ui/Tooltip": { Tooltip: ({ children }) => children },
    "./ClientDock": { ClientDock: noop }, "./clientDockModel": dockModel, "./paletteModel": paletteModel, "./ui/pageNames": pageNames,
  };
  const exports = {};
  new Function("require", "exports", transpile("./TitleBar.tsx"))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
  const props = {
    champions: [{ id: 103, name: "Ahri" }, { id: 266, name: "Aatrox" }], pages: ["Dashboard", "Tier list & Builds", "Matchups", "Settings"], snapshot: null,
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

test("empty palette is a wide sheet of Recent, Pages and Actions with column keys", () => {
  const render = loadPalette();
  const nodes = walk(render());
  assert.ok(nodes.some(n => n.props.className === "palette is-wide"));
  assert.ok(nodes.some(n => n.props.id === "palette-results" && n.props.className === "palette-columns"));
  assert.deepEqual(nodes.filter(n => n.type === "h3").map(text), ["Recent", "Pages", "Actions"]);
  assert.match(text(nodes.find(n => n.props.className === "palette-column-hint")), /show up here/);
  assert.ok(nodes.some(n => n.props.className === "palette-page-grid"), "pages sit in a two-column grid");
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
  assert.equal(input().props["aria-activedescendant"], "palette-5", "same row in Actions");
  press("ArrowRight");
  assert.equal(input().props["aria-activedescendant"], "palette-5", "stays on the last column");
  press("ArrowLeft");
  assert.equal(input().props["aria-activedescendant"], "palette-1");
  assert.deepEqual(paletteModel.paletteColumns(["Pages", "Pages", "Actions"], ["Recent", "Pages", "Actions"]), [[0, 1], [2]]);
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
  assert.match(css, /minmax\(0, 1\.2fr\) minmax\(0, 1\.35fr\) minmax\(0, \.9fr\)/);
});

test("the sidebar play button is retired", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("./ui/shell.css", import.meta.url), "utf8");
  assert.doesNotMatch(main, /sidebar-play|useRiotClientIcon/);
  assert.doesNotMatch(shell, /sidebar-play/);
  assert.match(main, /<TitleBar[^]*state=\{dockState\}/);
});

test("account cards pair an icon-only game picker with Swap, Launch or Reload", async () => {
  const { cloneElement } = await import("react");
  const launchTarget = await import("../app/launchTarget.ts");
  // Mirrors the real Tooltip's trigger attribute so the name is visible in markup.
  const tooltip = { Tooltip: ({ label, children }) => label ? cloneElement(children, { "data-tooltip": label }) : children };
  const load = (file, stubs) => {
    const exports = {};
    new Function("require", "exports", transpile(file))(name => name.endsWith(".css") ? {} : stubs[name] ?? require(name), exports);
    return exports;
  };
  const picker = load("../settings/LaunchTargetPicker.tsx", { "../app/launchTarget": launchTarget, "../full-app/ui/Tooltip": tooltip });
  const { AccountCards } = load("./AccountCards.tsx", {
    "@tauri-apps/api/core": { invoke: noop }, "./ui/icons": icons, "../settings/LaunchTargetPicker": picker, "./ui/States": { Notice: noop }, "./ui/Tooltip": tooltip,
  });
  const account = (id, name) => ({ id, name, riotId: `${name}#DEMO`, nickname: null, platform: null, region: "EUW", profileIconId: null, iconDataUrl: null, launchTarget: null });
  const render = closed => renderToStaticMarkup(createElement(AccountCards, {
    accounts: [account("a", "Invented One"), account("b", "Invented Two")], activeId: "a", switchingId: null, repairableId: null, busy: false, closed,
    defaultLaunchTarget: "league", onLaunchTarget: noop, onSwitch: noop, onAdd: noop, onRename: noop, onRemove: noop, onRepair: noop, onError: noop,
  }));
  const html = render(false);
  assert.equal((html.match(/class="segmented launch-picker is-icon-only"/g) ?? []).length, 2);
  for (const name of ["Riot Client", "TFT", "VALORANT"]) assert.match(html, new RegExp(`aria-label="${name}"[^>]*data-tooltip="${name}"`));
  assert.match(html, /aria-label="League \(default\)"[^>]*data-tooltip="League \(default\)"/, "following Settings stays clear");
  assert.doesNotMatch(html, /launch-picker[^]*?<span>League<\/span>/, "no visible game labels");
  assert.doesNotMatch(html, / title=/);
  assert.doesNotMatch(html, /Opens</);
  assert.match(html, /aria-label="Swap to Invented Two"[^>]*><span data-icon="SwitchIcon"><\/span>Swap<\/button>/);
  assert.match(html, /fa-restart"><span data-icon="RefreshIcon"><\/span>Reload<\/button>/);
  assert.match(render(true), /fa-restart"><span data-icon="PlayIcon"><\/span>Launch<\/button>/);
  assert.doesNotMatch(html, /Switch account|Restart client/);
});
