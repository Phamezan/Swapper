import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as runeTypes from "../runes/types.ts";
import * as model from "./champ-select-model.ts";
import * as liveGameModel from "./LiveGameModel.ts";
import * as buildLogic from "./buildLogic.ts";
import * as championsModel from "./championsModel.ts";
import * as format from "./ui/format.ts";
import * as cooldownModel from "./cooldownModel.ts";
import * as proBuilds from "./champ-select-pro.ts";
import * as runesPanelModel from "../runes/runesPanelModel.ts";
import * as patchDisplay from "../patchDisplay.ts";
import * as scoutDraft from "./ranked5s/draft.ts";
import { fixtureView, fixtureDraft } from "./champ-select-fixtures.ts";

// Execute the actual components with deterministic hooks and command/event boundaries.
function harness(file, exportName, commands = {}, visibility = "visible", environment = {}) {
  const states = [], effects = [], memos = [], handlers = new Map(), timers = new Map();
  const calls = [];
  let cursor = 0, pending = [], result, props, nextTimer = 0;
  const changed = (a, b) => !a || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], value => { states[i] = typeof value === "function" ? value(states[i]) : value; }];
    },
    useRef(initial) { return hooks.useState({ current: initial })[0]; },
    useEffect(fn, deps) {
      const i = cursor++;
      if (environment.effects === false) return;
      if (changed(effects[i]?.deps, deps)) pending.push(() => {
        effects[i]?.cleanup?.(); effects[i] = { deps, cleanup: fn() };
      });
    },
    useMemo(fn, deps) {
      const i = cursor++;
      if (changed(memos[i]?.deps, deps)) memos[i] = { deps, value: fn() };
      return memos[i].value;
    },
  };
  const document = {
    visibilityState: visibility,
    addEventListener(name, fn) { handlers.set(name, fn); },
    removeEventListener(name) { handlers.delete(name); },
  };
  const window = {
    setInterval(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearInterval(id) { timers.delete(id); },
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    ...environment.window,
  };
  const invoke = async (name, args) => {
    calls.push({ name, args });
    return typeof commands[name] === "function" ? commands[name](args) : commands[name] ?? (name === "get_rune_presets" ? [] : null);
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react: hooks, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@tauri-apps/api/core": { invoke, isTauri: () => true },
    "./AmbientArt": { useAmbientChampion: () => {} },
    "./LiveGameModel": liveGameModel,
    "./Picker": { ROLES: [["top", "Top"], ["jungle", "Jungle"], ["mid", "Mid"], ["adc", "Bot"], ["support", "Support"]] },
    "./cooldownModel": cooldownModel,
    "radix-ui": { HoverCard: { Root: "hover-root", Trigger: "hover-trigger", Portal: "hover-portal", Content: "hover-content" } },
    "@tauri-apps/api/event": { listen: async (name, fn) => { handlers.set(name, fn); return () => handlers.delete(name); } },
    "../runes/types": runeTypes, "./champ-select-model": model, "./buildLogic": buildLogic, "./championsModel": championsModel, "./ui/format": format,
    "./types": runeTypes, "../full-app/champ-select-pro": proBuilds, "./champ-select-pro": proBuilds, "./proRows": { useProRows: () => 3, pageStart: offset => offset },
    "./runesPanelModel": runesPanelModel, "../runes/runesPanelModel": runesPanelModel,
    "../patchDisplay": patchDisplay,
    "../settingsEvents": { useSettingsVersion: () => 0 },
    "./ranked5s/draft": scoutDraft, "./ranked5s/useScouting": { useScouting: () => null },
    "./ranked5s/useRankedScout": { useRankedScout: () => ({ scout: null, failed: false }) },
    ...environment.modules,
  };
  const load = path => {
    const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports = {};
    new Function("require", "exports", "document", "window", ...Object.keys(environment.globals ?? {}), code)(name => modules[name] ?? {}, exports, document, window, ...Object.values(environment.globals ?? {}));
    return exports;
  };
  for (const name of ["./draftActions", "./useDraftState", "./useDraftBuild", "./useDraftSelect"]) modules[name] = load(`${name}.ts`);
  const exports = load(file);
  const render = value => { props = value ?? props; cursor = 0; result = exports[exportName](props); pending.splice(0).forEach(fn => fn()); return result; };
  return {
    render, calls, timers, document,
    async flush() { for (let i = 0; i < 8; i++) { await new Promise(resolve => setImmediate(resolve)); render(); } return result; },
    async emit(name, payload) { handlers.get(name)?.({ payload }); return this.flush(); },
    async visible(value) { document.visibilityState = value; handlers.get("visibilitychange")?.(); return this.flush(); },
    tree: () => result,
  };
}
function nodes(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  // The hook-free parts of the champion select page.
  if (["BuildWorkspace", "RoleButtons"].includes(tree.type?.name)) return nodes(tree.type(tree.props));
  return [tree, ...nodes(tree.props?.children)];
}
function textOf(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (!tree) return "";
  return Array.isArray(tree) ? tree.map(textOf).join("") : textOf(tree.props?.children);
}
const button = (h, text) => nodes(h.tree()).find(n => n.type === "button" && textOf(n) === text);
const pressedBuild = h => nodes(h.tree()).find(n => n.props.className?.startsWith("cs-build-row") && n.props["aria-pressed"] === true);
async function openMoreRunes(h) {
  nodes(h.tree()).find(n => n.props.className === "cs-more-runes-toggle").props.onClick();
  await h.flush();
  nodes(h.tree()).find(n => n.props.className?.includes("cs-more-rune-row")).props.onClick();
}
const build = () => ({ runes: fixtureView("locked").presets[0], spells: [4, 12], skillOrder: "QWE", items: { items: [], starters: [], options: [], coreGames: 100, coreWinPct: 51, coreLen: 0 } });
const catalog = { trees: [
  { id: 8000, name: "Precision", keystones: [{ id: 8010 }], rows: [9111, 9104, 8299].map(id => ({ runes: [{ id }] })) },
  { id: 8300, name: "Inspiration", keystones: [], rows: [8304, 8347].map(id => ({ runes: [{ id }] })) },
], shards: [] };
function panel(overrides = {}, commands = {}) {
  const view = { ...fixtureView("locked"), applied: null, spells: { ...fixtureView("locked").spells, spell1Id: 14, spell2Id: 4, applyWithRunes: false } };
  const props = { championId: 266, name: "Aatrox", lane: "top", tier: "diamond_plus", build: build(), liveView: view, ...overrides };
  const h = harness("./BuildPanel.tsx", "BuildPanel", { full_app_rune_catalog: catalog, full_app_abilities: [], get_runes: view, ...commands });
  h.render(props);
  return { h, props };
}

const itemBuild = () => ({
  starters: [{ id: 1054, name: "Doran's Shield", count: 1 }, { id: 2003, name: "Health Potion", count: 2 }],
  items: [{ id: 6692, name: "Eclipse" }, { id: 3047, name: "Plated Steelcaps" }],
  options: [{ id: 3053, name: "Sterak's Gage", slot: 4, games: 80, winPct: 52 }],
  games: 100, coreGames: 100, coreLen: 2, coreWinPct: 51, stale: false, updatedAt: null, skillPriority: "QWE",
});
const proBuild = () => ({
  ...fixtureView("locked").presets[0], matchId: "fixture-pro", proName: "Demo Pro", spells: [4, 12],
  finalItems: [...itemBuild().items, { id: 3340, name: "Trinket" }], completedItems: itemBuild().items,
  itemPath: [{ minute: 0, items: itemBuild().starters }], skillOrder: ["Q", "W", "E"],
});

test("draft Apply all sends the chosen full build including starters", async () => {
  const chosen = itemBuild();
  const { h } = panel({ matchups: [{ enemyChampionId: 122, enemyName: "Darius", preset: build().runes, build: chosen, fallback: false }] });
  await h.flush();
  nodes(h.tree()).find(n => n.type === "button" && textOf(n).startsWith("vs Darius")).props.onClick(); h.render();
  nodes(h.tree()).find(n => n.type === "button" && textOf(n).includes("Apply all")).props.onClick(); await h.flush();
  assert.deepEqual(h.calls.filter(c => c.name.startsWith("import_")), [{ name: "import_full_item_build", args: { championId: 266, championName: "Aatrox", build: chosen } }]);
});

test("a build that missed the slow pro load gets its buy order once the pro games arrive", async () => {
  const bare = { ...itemBuild(), highestWin: null, highestWinMatchesPick: false };
  const ordered = { ...bare, buyFirst: [{ id: 1037, name: "Pickaxe" }], bootsAfter: 1 };
  let loads = 0, prosArrived = false, release;
  const pros = new Promise(resolve => { release = resolve; });
  const { h } = panel({}, {
    get_keystone_build: () => (++loads, h.calls.some(call => call.name === "get_pro_builds") && prosArrived ? ordered : bare),
    get_pro_builds: async () => { await pros; prosArrived = true; return { championId: 266, page: 1, hasMore: false, matches: [proBuild()] }; },
  });
  await h.flush();
  assert.ok(!textOf(h.tree()).includes("Buy first"), "the cold load has no buy order yet");
  release(); await h.flush(); h.render(); await h.flush();
  assert.ok(textOf(h.tree()).includes("Buy first"));
  const settled = loads;
  h.render(); await h.flush(); h.render(); await h.flush();
  assert.equal(loads, settled, "it asks again only once");
});

test("tray controller imports the full item build", async () => {
  const h = harness("../app/useAppController.ts", "useAppController", {}, "visible", { effects: false });
  h.render();
  const chosen = itemBuild();
  await h.tree().importItemBuild(266, "Aatrox", chosen);
  assert.deepEqual(h.calls, [{ name: "import_full_item_build", args: { championId: 266, championName: "Aatrox", build: chosen } }]);
});

test("switch during launch keeps launch errors visible and allows the next Play", async () => {
  const environment = { effects: false };
  const commands = { restart_plan: "save", client_health: "closed", detect_account_identity: { state: "notRunning" } };
  const h = harness("../app/useAppController.ts", "useAppController", commands, "visible", environment);
  h.render();
  const state = { ...h.tree().data, activeId: "smurf", accounts: [{ id: "smurf" }, { id: "main" }] };
  commands.get_state = state;
  environment.effects = true;
  h.render(); await h.flush();

  await h.tree().switchToAccount("smurf");
  await h.emit("switch_done", { id: "smurf", view: state });
  // The backend released the switch lease, but League is still launching.
  await h.tree().switchToAccount("main");
  await h.emit("switch_started", { id: "main", name: "Main" });
  await h.tree().switchToAccount("main"); await h.flush();
  assert.match(h.tree().error, /Something else is running/);
  const selected = { ...state, activeId: "main" };
  commands.get_state = selected;
  await h.emit("switch_done", { id: "main", view: selected });
  await h.emit("launch_failed", { id: "main", error: "League needs an update. Open Riot Client, then press Play again." });
  assert.match(h.tree().error, /League needs an update/);
  assert.equal(h.tree().launchFailed, true, "a launch failure offers Open Riot Client");
  assert.equal(h.tree().data.activeId, "main");
  assert.equal(h.tree().switchingAccountId, null);
  await h.tree().switchToAccount("main");
  assert.deepEqual(h.calls.filter(c => c.name === "switch_account").map(c => c.args.id), ["smurf", "main", "main"]);
});

for (const mode of ["desktop", "remote"]) test(`${mode} pro import preserves starter stacks and completed items`, async () => {
  const calls = [], chosen = proBuild();
  const h = harness("../runes/RunesPanel.tsx", "RunesPanel");
  h.render({ mode, view: fixtureView("locked"), sessionKey: "fixture", onLoadBuild: async () => null,
    onLoadProBuilds: async () => ({ matches: [chosen] }), onLoadMatchup: async () => null,
    onApply: async () => {}, onImportItems: async (...args) => calls.push(args), championApi: {} });
  await h.flush();
  button(h, "Pro builds").props.onClick(); await h.flush();
  const list = nodes(h.tree()).find(n => n.props?.onImport);
  list.props.onImport(chosen); await h.flush();
  assert.deepEqual(calls, [[266, "Aatrox", proBuilds.proVariant(chosen).items]]);
  assert.deepEqual(calls[0][2].starters, itemBuild().starters);
  assert.deepEqual(calls[0][2].items, chosen.completedItems);
});

test("phone item import posts the full build with its action header", async () => {
  const requests = [], view = fixtureView("locked");
  const h = harness("../remote/RemoteApp.tsx", "default", {}, "visible", {
    window: { location: { protocol: "https:", host: "fixture.invalid" } },
    globals: {
      WebSocket: class { close() {} },
      fetch: async (url, init) => {
        requests.push({ url, init });
        const body = url === "/api/status" ? { lcuConnected: true } : url === "/api/game" ? { phase: "ChampSelect", championSelect: { availableChampionIds: [] } }
          : url.startsWith("/api/runes") ? view : url === "/api/champions" ? [] : { ok: true };
        return { ok: true, json: async () => body };
      },
    },
  });
  h.render(); await h.flush();
  button(h, "Runes").props.onClick(); await h.flush();
  const runes = nodes(h.tree()).find(n => n.props?.onImportItems), chosen = itemBuild();
  await runes.props.onImportItems(266, "Aatrox", chosen);
  const request = requests.find(r => r.url === "/api/items/import");
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers["X-Swapper-Action"], "1");
  assert.deepEqual(JSON.parse(request.init.body), { championId: 266, championName: "Aatrox", build: chosen });
});

test("Apply all explicitly writes the displayed spell pair with automatic spells off", async () => {
  const { h } = panel(); await h.flush();
  await button(h, "Apply all").props.onClick(); await h.flush();
  const writes = h.calls.filter(c => c.name === "apply_spell").map(c => c.args);
  assert.deepEqual(writes, [{ slot: "d", spellId: 12 }, { slot: "f", spellId: 4 }]);
  const shown = nodes(h.tree()).filter(n => n.props?.mode === "desktop" && [4, 12].includes(n.props?.id)).map(n => n.props.id);
  assert.deepEqual(shown, [12, 4]);
});
test("Apply all reports a spell failure", async () => {
  const { h } = panel({}, { apply_spell: () => { throw Error("Spells rejected"); } }); await h.flush();
  button(h, "Apply all").props.onClick(); await h.flush();
  assert.match(textOf(h.tree()), /Spells rejected/);
});
test("equivalent parent build objects preserve rune edits; a changed source resets them", async () => {
  const { h, props } = panel(); await h.flush();
  // Clicking a rune edits the page directly; Reset appears once it differs.
  const page = nodes(h.tree()).find(n => n.props?.catalog && n.props?.selection);
  assert.ok(page?.props.onChange, "runes are editable without an edit mode");
  page.props.onChange({ ...page.props.selection, keystone: 8010 }); h.render();
  assert.ok(button(h, "Reset"));
  const before = h.calls.filter(c => c.name === "get_keystone_build").length;
  h.render({ ...props, build: structuredClone(props.build) }); await h.flush();
  assert.ok(button(h, "Reset"), "equivalent source discarded rune edits");
  assert.equal(h.calls.filter(c => c.name === "get_keystone_build").length, before);
  h.render({ ...props, build: { ...props.build, spells: [4, 14] } }); await h.flush();
  assert.equal(button(h, "Reset"), undefined);
});
test("draft events update taken picks during planning without a local view change", async () => {
  const view = fixtureView("planning"), draft = fixtureDraft("planning");
  let buildReads = 0;
  const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: draft });
  h.render({ view, championApi: { list: async () => [], overview: async () => null, tierList: async () => ({ rows: [] }) }, onLoadBuild: async () => { buildReads++; return null; }, onLoadMatchup: async () => null }); await h.flush();
  const before = buildReads;
  const next = { ...draft, bans: [...draft.bans, 11], enemies: [{ championId: 238, position: "top", locked: true }] };
  await h.emit("draft_changed", next);
  const suggestions = nodes(h.tree()).find(n => n.props?.taken);
  assert.deepEqual(suggestions.props.enemyIds, [238]);
  assert.ok(suggestions.props.taken.has(11));
  assert.equal(buildReads, before, "enemy reveals must not reload and reset the source build");
});
test("only Ranked 5s drafts get the scouting page; every other queue keeps the normal band, tabs and workspace", async () => {
  for (const [queueId, scouted] of [[420, false], [400, false], [440, false], [700, false], [3140, false], [0, false], [710, true]]) {
    const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: { ...fixtureDraft("planning"), queueId } }, "visible", {
      modules: { "./ChampionSelectDraft": { DraftBand: "normal-band" }, "./ranked5s/ScoutBand": { ScoutBand: "scout-band" }, "./ranked5s/ScoutRail": { ScoutRail: "scout-rail" } },
    });
    h.render({ view: fixtureView("planning"), championApi: { list: async () => [], tierList: async () => ({ rows: [] }) } });
    await h.flush();
    const all = nodes(h.tree()), has = type => all.some(n => n.type === type);
    assert.deepEqual([has("normal-band"), has("scout-band"), has("scout-rail")], [!scouted, scouted, scouted], String(queueId));
    assert.equal(h.tree().props.className, `fa-draft-page dash-scope is-planning${scouted ? " r5-page" : ""}`);
    assert.equal(all.find(n => n.props?.taken).props.scouted, scouted);
  }
});
test("unsupported draft shows a note instead of players, including after unclassified pushes", async () => {
  const draft = { ...fixtureDraft("planning"), supported: false };
  const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: draft });
  h.render({ view: fixtureView("planning"), championApi: { list: async () => [], tierList: async () => ({ rows: [] }) } });
  await h.flush();
  assert.equal(textOf(h.tree()), liveGameModel.UNSUPPORTED_GAME);
  assert.equal(nodes(h.tree()).some(n => n.props?.draft), false);
  await h.emit("draft_changed", fixtureDraft("planning"));
  assert.equal(textOf(h.tree()), liveGameModel.UNSUPPORTED_GAME);
});

test("unsupported live and compact views show the same note without player rows", async () => {
  const view = { supported: false, players: [{ key: "example", isSelf: true }], gameId: 1 };
  const full = harness("./LiveGame.tsx", "LiveGameContent");
  full.render({ view, error: "", loaded: true, championNames: new Map() });
  assert.equal(textOf(full.tree()), liveGameModel.UNSUPPORTED_GAME);
  assert.equal(nodes(full.tree()).some(n => n.props?.className === "lg-row"), false);
  const compact = harness("./LiveGameCompact.tsx", "LiveGameCompact", {}, "visible", {
    modules: { "./LiveGameData": { useInGame: () => true, useLiveGame: () => ({ view }) } },
  });
  compact.render();
  const card = compact.tree().type(compact.tree().props);
  assert.equal(textOf(card), liveGameModel.UNSUPPORTED_GAME);
  assert.equal(nodes(card).some(n => n.type === "li"), false);
});

test("draft events update enemy build context without reloading the source build", async () => {
  const view = fixtureView("locked"), draft = fixtureDraft("locked");
  let buildReads = 0;
  const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: draft });
  h.render({ view, championApi: { list: async () => [], overview: async () => null, tierList: async () => ({ rows: [] }) }, onPositionChange() {}, onLoadBuild: async () => { buildReads++; return null; }, onLoadMatchup: async () => null }); await h.flush();
  const before = buildReads;
  await h.emit("draft_changed", { ...draft, enemies: [{ championId: 238, position: "top", locked: true }] });
  assert.ok(nodes(h.tree()).find(n => n.props?.enemyIds)?.props.enemyIds.includes(238));
  assert.equal(buildReads, before);
});

test("the draft guide follows one resolved laner and disappears for ambiguous or unknown opponents", async () => {
  const view = fixtureView("locked-guide"), draft = fixtureDraft("locked-guide");
  const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: draft }, "visible", {
    modules: { "./ChampionSelectMatchup": { ChampionSelectMatchup: "matchup-card" } },
  });
  h.render({ view, championApi: { list: async () => [], overview: async () => null,
    tierList: async () => ({ rows: [238, 7].map(championId => ({ championId, pickPct: 5 })) }) },
    onPositionChange() {}, onLoadBuild: async () => null, onLoadMatchup: async () => null });
  await h.flush();
  let card = nodes(h.tree()).find(n => n.type === "matchup-card");
  assert.equal(card.props.champion.id, 103);
  assert.equal(card.props.enemyId, 238);
  assert.equal(card.props.lane, "mid");
  await h.emit("draft_changed", { ...draft, enemies: [238, 7].map(championId => ({ championId, position: "", locked: true })) });
  assert.equal(nodes(h.tree()).some(n => n.type === "matchup-card"), false);
  await h.emit("draft_changed", { ...draft, enemies: [] });
  assert.equal(nodes(h.tree()).some(n => n.type === "matchup-card"), false);
});

test("ability hover prefers resolved text and falls back for both spells and passives", async () => {
  for (const key of ["Q", "P"]) for (const tooltip of ["Deals 75/150/225 (+60% AP) damage.", null]) {
    const sheet = { championId: 103, passive: { name: "Passive", description: "Short fallback.", tooltip }, spells: [{ key: "Q", name: "Spell", description: "Short fallback.", tooltip, cooldowns: [7], costs: [], ranges: [], charges: 0, recharge: [] }] };
    const h = harness("./AbilityHover.tsx", "AbilityHover", { champion_abilities: sheet });
    h.render({ championId: 103, abilityKey: key, children: "Q" });
    h.tree().props.onOpenChange(true); await h.flush();
    const details = nodes(h.tree()).find(n => n.type?.name === "AbilityDetails");
    const text = nodes(details.type(details.props)).find(n => n.props?.className === "fa-ability-text");
    assert.equal(textOf(text), tooltip ?? "Short fallback.");
    if (tooltip) assert.ok(nodes(text).some(n => n.props?.className === "fa-ability-ap"));
  }
});
test("game-state pushes update navigation immediately and beat a stale startup read", async () => {
  let finish;
  const h = harness("./LiveGameData.ts", "useInGame", {
    live_game_active: () => new Promise(resolve => { finish = resolve; }),
  });
  h.render(); await h.flush();
  await h.emit("live_game_state", true);
  assert.equal(h.tree(), true);
  assert.equal(h.timers.size, 0, "navigation must not wait for a refresh timer");
  finish(false); await h.flush();
  assert.equal(h.tree(), true, "stale startup state overwrote the game-start event");
  await h.emit("live_game_state", false);
  assert.equal(h.tree(), false);
});

test("hidden Live Game surfaces defer initial data and ignore player events until shown", async () => {
  const h = harness("./LiveGameData.ts", "useLiveGame", { live_game_active: true, live_game_view: { gameId: 1 } }, "hidden");
  h.render(false); await h.flush();
  assert.equal(h.calls.filter(c => c.name === "live_game_view").length, 0);
  await h.emit("live_game", { gameId: 1 }); assert.equal(h.tree().view, null);
  await h.visible("visible");
  assert.equal(h.calls.filter(c => c.name === "live_game_view").length, 1);
  assert.equal(h.tree().view.gameId, 1);
});
test("inactive Live Game clears data, stops polling and discards in-flight reads", async () => {
  let finish;
  const h = harness("./LiveGameData.ts", "useLiveGame", { live_game_active: true, live_game_view: { gameId: 1 }, live_game_live: () => new Promise(resolve => { finish = resolve; }) });
  h.render(true); await h.flush(); assert.ok(h.timers.size);
  await h.emit("live_game_state", false);
  assert.equal(h.tree().view, null); assert.equal(h.timers.size, 0);
  finish?.({ gameId: 1 }); await h.flush(); assert.equal(h.tree().view, null);
});
test("a visible active game keeps retrying when its initial view is still loading", async () => {
  const h = harness("./LiveGameData.ts", "useLiveGame", { live_game_active: true,
    live_game_view: () => { throw Error("Still loading"); }, live_game_live: { gameId: 1 } });
  h.render(true); await h.flush();
  assert.equal(h.timers.size, 1);
  assert.equal(h.tree().view.gameId, 1);
});

test("a shard that appears in two rows is chosen only in its own row", async () => {
  const { shardChosen } = await import("../runes/types.ts");
  const hecarim = { shards: [5008, 5001, 5011] }; // adaptive offense, health flex, health scaling defense
  assert.equal(shardChosen(hecarim, 0, 5008), true);
  assert.equal(shardChosen(hecarim, 1, 5008), false);
  assert.equal(shardChosen(hecarim, 1, 5001), true);
  assert.equal(shardChosen(hecarim, 2, 5001), false);
});

test("chosen build tab follows its label when the tab list changes", async () => {
  const mk = (id, enemyName) => ({ enemyChampionId: id, enemyName, preset: build().runes, build: itemBuild(), fallback: false });
  const { h, props } = panel({ matchups: [mk(122, "Darius")] });
  await h.flush();
  nodes(h.tree()).find(n => n.type === "button" && textOf(n).startsWith("vs Darius")).props.onClick(); h.render();
  h.render({ ...props, matchups: [mk(238, "Zed"), mk(122, "Darius")] });
  const pressed = nodes(h.tree()).filter(n => n.type === "button" && n.props["aria-pressed"] && /^(Most played|vs )/.test(textOf(n)));
  assert.deepEqual(pressed.map(n => textOf(n).slice(0, 9)), ["vs Darius"]);
});

test("BuildPanel shows a skeleton, not 'unavailable', while the build loads", async () => {
  const { h, props } = panel({ build: null, loading: true });
  assert.ok(!textOf(h.tree()).includes("Build unavailable"));
  h.render({ ...props, loading: false });
  assert.ok(textOf(h.tree()).includes("Build unavailable"));
});


test("locked roleless draft keeps the champion main lane instead of the saved planning lane", async () => {
  const changes = [];
  const view = { ...fixtureView("locked"), championId: 126, championName: "Jayce", position: "top" };
  const draft = { ...fixtureDraft("locked"), allies: [{ championId: 126, position: "", local: true, locked: true }] };
  const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: draft }, "visible", {
    globals: { localStorage: { getItem: () => "mid", setItem() {} } },
    modules: { "./BuildPanel": { BuildPanel: "build-panel" } },
  });
  const props = { view: { ...view, locked: false }, championApi: { list: async () => [], overview: async () => null, tierList: async () => ({ rows: [] }) },
    onPositionChange: role => changes.push(role), onLoadBuild: async () => null, onLoadMatchup: async () => null };
  h.render(props); await h.flush();
  assert.deepEqual(changes, [], "planning must not overwrite the inferred backend lane");
  h.render({ ...props, view }); await h.flush();
  assert.deepEqual(changes, [], "saved Mid must not replace Jayce Top");
  assert.equal(nodes(h.tree()).find(n => n.props["aria-label"] === "Top").props["aria-pressed"], true);
  assert.equal(nodes(h.tree()).find(n => n.type === "build-panel").props.laneInferred, true);
  nodes(h.tree()).find(n => n.props["aria-label"] === "Mid").props.onClick();
  await h.flush();
  assert.equal(changes.at(-1), "mid", "manual lane still wins");
  assert.equal(nodes(h.tree()).find(n => n.type === "build-panel").props.laneInferred, false);
});

test("draft more main runes excludes shown keystones and loads a chosen full build", async () => {
  const preset = { ...fixtureView("locked").presets[0], keystone: 8128, title: "Dark Harvest", primaryPageId: 8100, play: 250 };
  const liveView = { ...fixtureView("locked"), keystonePresets: [build().runes, preset, { ...preset, play: 10 }] };
  const chosenItems = { ...itemBuild(), coreWinPct: 59 };
  const { h } = panel({ liveView, laneInferred: true }, { get_keystone_build: ({ keystone }) => keystone === 8128 ? chosenItems : null });
  await h.flush();
  const toggle = nodes(h.tree()).find(n => n.props.className === "cs-more-runes-toggle");
  assert.ok(toggle, "more runes stay folded into the list");
  assert.equal(toggle.props["aria-label"], "Show 1 more main runes");
  assert.match(textOf(toggle), /Other keystones/);
  assert.ok(!nodes(h.tree()).some(n => n.props.className?.includes("cs-more-rune-row")), "rows stay hidden until opened");
  toggle.props.onClick(); await h.flush();
  const moreRow = nodes(h.tree()).find(n => n.props.className?.includes("cs-more-rune-row"));
  assert.ok(moreRow, "opening shows the other keystone as a build row");
  assert.match(textOf(moreRow), /Dark Harvest/);
  assert.match(textOf(moreRow), /250 games/);
  assert.match(textOf(h.tree()), /Builds · Top/);
  assert.match(textOf(h.tree()), /Inferred/);
  moreRow.props.onClick(); await h.flush();
  assert.deepEqual(h.calls.findLast(c => c.name === "get_keystone_build").args, {
    championId: 266, position: "top", tier: "diamond_plus", keystone: 8128, mostPlayed: runeTypes.selectionFromPreset(preset),
  });
  assert.match(textOf(pressedBuild(h)), /Dark Harvest/);
  assert.ok(!nodes(h.tree()).some(n => n.props.className === "cs-more-runes-toggle"), "hide when no other keystones remain");
  button(h, "Apply all").props.onClick(); await h.flush();
  assert.equal(h.calls.find(c => c.name === "apply_rune_page").args.selection.keystone, 8128);
});


test("other main rune failures preserve the current build and stale responses cannot change lanes", async () => {
  const preset = { ...build().runes, keystone: 8128, title: "Dark Harvest" };
  const liveView = { ...fixtureView("locked"), keystonePresets: [preset] };
  const failed = panel({ liveView }, { get_keystone_build: () => null });
  await failed.h.flush();
  await openMoreRunes(failed.h);
  await failed.h.flush();
  assert.match(textOf(failed.h.tree()), /No build for this rune/);
  assert.match(textOf(pressedBuild(failed.h)), /Most played/);
  let finish;
  const waiting = new Promise(resolve => { finish = resolve; });
  const { h, props } = panel({ liveView }, { get_keystone_build: ({ keystone }) => keystone === 8128 ? waiting : null });
  await h.flush();
  await openMoreRunes(h);
  h.render({ ...props, lane: "mid" }); await h.flush();
  finish(itemBuild()); await h.flush();
  assert.match(textOf(pressedBuild(h)), /Most played/);
  assert.equal(nodes(h.tree()).some(n => n.props.className === "cs-build-row" && /Dark Harvest/.test(textOf(n))), false);
});

test("draft BuildPanel combines champion identity, capitalized lane and controls without repeating the name", async () => {
  const { h, props } = panel({
    name: "Wukong", lane: "jungle", enemyNames: "Darius",
    matchupChip: { type: "span", props: { className: "cs-matchup-chip", children: "51.0% in this lane" } },
    children: { type: "span", props: { className: "test-controls", children: "Role pickers" } },
  }, {
    get_pro_builds: () => ({ championId: 266, page: 1, hasMore: false, matches: [{ ...proBuild(), team: "G2", playedAgo: "2h ago", patch: "16.21" }] }),
  });
  await h.flush();
  const head = nodes(h.tree()).find(n => n.props.className === "cs-build-head cs-toolbar");
  assert.ok(head, "unified draft header renders");
  assert.match(textOf(head), /Wukong vs Darius/);
  assert.match(textOf(head), /51\.0% in this lane/);
  assert.match(textOf(head), /Role pickers/);
  assert.equal(nodes(head).find(n => n.props.className === "cs-build-selected"), undefined, "a standard build repeats neither lane nor build name");
  nodes(h.tree()).find(n => n.props.className === "cs-build-row is-pro").props.onClick();
  await h.flush();
  const proHead = nodes(h.tree()).find(n => n.props.className === "cs-build-head cs-toolbar");
  assert.match(textOf(nodes(proHead).find(n => n.props.className === "cs-build-selected")), /Demo Pro’s build.*G2.*2h ago/);
  assert.ok(nodes(proHead).some(n => n.props.className === "fa-seg cs-pro-part"));
  h.render({ ...props, lane: "adc", build: null, loading: false });
  assert.ok(nodes(h.tree()).some(n => n.props.className === "test-controls"), "controls remain usable when build is unavailable");
  const champ = panel({ name: "Jinx", lane: "adc", preview: true });
  await champ.h.flush();
  assert.equal(nodes(champ.h.tree()).some(n => n.props.className === "cs-build-identity"), false, "champion preview does not duplicate the hero header");
  assert.equal(nodes(champ.h.tree()).some(n => n.props.className === "cs-build-head"), false, "a standard champion-page build has no header bar");
});

test("a champion-page build header shows only for a pro build or a rank fallback", async () => {
  const headIn = h => nodes(h.tree()).find(n => n.props.className === "cs-build-head");
  const { h, props } = panel({ name: "Jinx", lane: "adc", preview: true }, {
    get_pro_builds: () => ({ championId: 266, page: 1, hasMore: false, matches: [{ ...proBuild(), team: "G2", playedAgo: "2h ago", patch: "16.21" }] }),
  });
  await h.flush();
  assert.equal(headIn(h), undefined);
  h.render({ ...props, build: { ...props.build, fromTier: "emerald_plus" } }); await h.flush();
  assert.equal(textOf(headIn(h)), "From Emerald+ games");
  nodes(h.tree()).find(n => n.props.className === "cs-build-row is-pro").props.onClick(); await h.flush();
  assert.match(textOf(headIn(h)), /Demo Pro’s build.*G2.*2h ago/);
  assert.ok(nodes(headIn(h)).some(n => n.props.className === "fa-seg cs-pro-part"));
});

test("a draft build header names only a pro build or a rank fallback", async () => {
  const selectedIn = h => nodes(h.tree()).find(n => n.props.className === "cs-build-selected");
  const props = { name: "Ahri", lane: "mid", children: { type: "span", props: { children: "Role pickers" } } };
  const { h, props: full } = panel(props, {
    get_pro_builds: () => ({ championId: 266, page: 1, hasMore: false, matches: [{ ...proBuild(), team: "G2", playedAgo: "2h ago", patch: "16.21" }] }),
  });
  await h.flush();
  assert.equal(selectedIn(h), undefined);
  h.render({ ...full, build: { ...full.build, fromTier: "emerald_plus" } }); await h.flush();
  assert.equal(textOf(selectedIn(h)), "From Emerald+ games");
  nodes(h.tree()).find(n => n.props.className === "cs-build-row is-pro").props.onClick(); await h.flush();
  assert.match(textOf(selectedIn(h)), /Demo Pro’s build.*G2.*2h ago/);
});

test("Draft shows the champion page's build and falls back to the client's top page without it", async () => {
  const view = fixtureView("locked"), draft = fixtureDraft("locked");
  const tierlist = { ...build(), runes: { ...view.presets[0], keystone: 8010, title: "Conqueror" } };
  const items = { ...build().items, skillOrder: "QEW" };
  const render = async overview => {
    const loads = [];
    const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: draft }, "visible", { modules: { "./BuildPanel": { BuildPanel: "build-panel" } } });
    let finish;
    h.render({ view, championApi: { list: async () => [], overview: () => new Promise(resolve => { finish = resolve; }), tierList: async () => ({ rows: [] }) },
      onPositionChange() {}, onLoadBuild: async (...args) => { loads.push(args); return items; }, onLoadMatchup: async () => null });
    await h.flush();
    const panelProps = () => nodes(h.tree()).find(n => n.type === "build-panel").props;
    assert.deepEqual([panelProps().build, panelProps().loading], [null, true], "nothing shows before the champion page's build is known");
    finish(overview); await h.flush();
    return { props: panelProps(), loads };
  };
  const same = await render({ build: tierlist });
  assert.equal(same.props.build, tierlist);
  assert.equal(same.props.loading, false);
  assert.deepEqual(same.loads, [], "the client's top page is not loaded when the champion page has a build");
  const fallback = await render({ build: null });
  assert.equal(fallback.props.build.runes, view.presets[0]);
  assert.equal(fallback.props.build.items, items);
  assert.equal(fallback.props.build.skillOrder, "QEW");
  assert.equal(fallback.loads[0][3], view.presets[0].keystone);
});

test("Normal Draft picks spells on the D and F tiles, not toolbar pickers", async () => {
  const view = fixtureView("locked"), draft = fixtureDraft("locked");
  const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: { ...draft, queueId: 420 } }, "visible", { modules: { "./BuildPanel": { BuildPanel: "build-panel" } } });
  const picks = [];
  h.render({ view, busy: false, championApi: { list: async () => [], overview: async () => null, tierList: async () => ({ rows: [] }) },
    onPositionChange() {}, onPickSpell: (...args) => picks.push(args), onLoadBuild: async () => null, onLoadMatchup: async () => null });
  await h.flush();
  const panel = nodes(h.tree()).find(n => n.type === "build-panel");
  assert.equal(panel.props.spellPicker.disabled, false);
  panel.props.spellPicker.onPick("f", 4);
  assert.deepEqual(picks, [["f", 4]]);
  assert.equal(nodes(panel.props.children).some(n => /^Summoner/.test(n.props?.label ?? "")), false);
});
