import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as scoutDraft from "./ranked5s/draft.ts";
import * as model from "./champ-select-model.ts";
import * as draftModel from "./draftPicksModel.ts";
import * as compsData from "./compsData.ts";
import * as comboTextModel from "./comboTextModel.ts";
import * as runeTypes from "../runes/types.ts";

function compileModule(relPath, resolver) {
  const code = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)(resolver, exports);
  return exports;
}

function createHarness(commands = {}) {
  const states = [], effects = [], memos = [], calls = [], warmed = [];
  let cursor = 0, pending = [], tree = null, lastProps = null;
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
      if (changed(effects[i]?.deps, deps)) pending.push(() => { effects[i]?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; });
    },
    useLayoutEffect() {},
    useMemo(fn, deps) {
      const i = cursor++;
      if (changed(memos[i]?.deps, deps)) memos[i] = { deps, value: fn() };
      return memos[i].value;
    },
  };
  const invoke = async (cmd, args) => {
    calls.push({ cmd, args });
    if (typeof commands[cmd] === "function") return commands[cmd](args);
    if (cmd in commands) return commands[cmd];
    throw new Error(`Unmocked command: ${cmd}`);
  };
  const jsx = (type, props) => ({ type, props });
  const iconStub = name => props => ({ type: name, props });
  const baseModules = {
    react: hooks,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@tauri-apps/api/core": { invoke },
    "@/components/icons/lucide": {
      AlertTriangle: iconStub("AlertTriangle"), Ban: iconStub("Ban"), Crosshair: iconStub("Crosshair"),
      Link2: iconStub("Link2"), LockKeyhole: iconStub("LockKeyhole"), Sparkles: iconStub("Sparkles"), X: iconStub("X"),
    },
    "./ui/icons": { SearchIcon: iconStub("SearchIcon"), PokeIcon: iconStub("PokeIcon"), WeaksideIcon: iconStub("WeaksideIcon") },
    "./ui/format": { fmtCount: String },
    "./ui/Tooltip": { Tooltip: props => ({ type: "tooltip", props }) },
    "./ui/States": {
      EmptyState: props => ({ type: "empty", props }),
      Notice: props => ({ type: "notice", props }),
      Skeleton: props => ({ type: "skeleton", props }),
    },
    "./MatchupStrip": { ChampionArt: props => ({ type: "art", props }) },
    "./NearViewport": { NearViewport: props => ({ type: "near", props }) },
    "../runes/ChampionIcon": { ChampionIcon: props => ({ type: "champ-icon", props }) },
    "../runes/types": runeTypes,
    "./champ-select-model": model,
    "./draftPicksModel": draftModel,
    "./ranked5s/draft": scoutDraft,
    "./compsData": compsData,
    "./comboTextModel": comboTextModel,
    "./ComboText": { ComboText: props => ({ type: "combo-text", props }), warmChampionAssets: ids => warmed.push(...ids) },
    "../lib/retry": { scheduleRetry() {}, retryImageUrl: url => url },
    "../lib/retryReact": { useRetry: () => ({ tick: 0, retry() {}, settled() {} }), useRetryableSource: candidates => { const src = candidates.find(Boolean) ?? null; return { src, key: src ?? "", onError() {}, onLoad() {}, failed: !src }; } },
  };
  const resolve = key => baseModules[key] ?? {};
  const useDraftMatchupsMod = compileModule("./useDraftMatchups.ts", resolve);
  const pickCardMod = compileModule("./PickCard.tsx", resolve);
  const draftActions = compileModule("./draftActions.ts", resolve);
  const { useDraftSelect } = compileModule("./useDraftSelect.ts", resolve);
  const picksMod = compileModule("./ChampionSelectPicks.tsx", key => (
    key === "./useDraftMatchups" ? useDraftMatchupsMod
      : key === "./PickCard" ? pickCardMod
      : resolve(key)
  ));

  const render = (props = lastProps) => {
    lastProps = props;
    cursor = 0;
    const { banTurn, taken, pickable, canLock } = props;
    const select = useDraftSelect({ actions: draftActions.CLIENT_DRAFT, banning: banTurn !== undefined, taken, pickable, canLock, picking: true });
    tree = picksMod.PickSuggestions({ ...props, select });
    pending.splice(0).forEach(fn => fn());
    return tree;
  };
  const flush = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => setImmediate(resolve));
      render();
    }
    return tree;
  };
  const runEffects = () => { pending.splice(0).forEach(fn => fn()); };
  return { render, flush, runEffects, calls, warmed, tree: () => tree };
}

function expand(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(expand);
  if (typeof tree.type === "function") return expand(tree.type(tree.props));
  return [tree, ...expand(tree.props?.children)];
}

function textOf(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (!tree || typeof tree !== "object") return "";
  if (typeof tree.type === "function") return textOf(tree.type(tree.props));
  return Array.isArray(tree) ? tree.map(textOf).join("") : textOf(tree.props?.children);
}

const tierRow = (championId, winPct = 51, pickPct = 5, games = 20000) => ({
  championId, name: `Champion ${championId}`, tier: "A", winPct, pickPct, banPct: 1, games,
});

test("defaults to Recommended, omits Counters tab, preserves accessible reasons, and hides patch text", async () => {
  // Arrange
  const picks = Array.from({ length: 10 }, (_, i) => ({
    championId: i + 1, winRate: i ? 51 : 0, games: i ? 10000 : 0, flex: false, reason: `Safe farming ${i + 1}.`,
  }));
  const h = createHarness({
    recommended_picks: { picks, curatedPatch: "26.22", currentPatch: "26.23", status: "ready" },
  });
  const names = new Map(picks.map(p => [p.championId, `Champion ${p.championId}`]));

  // Act
  h.render({
    role: "top", tier: "emerald_plus", draft: null, roleLists: {}, taken: new Set(), names,
    hovered: 0, tierList: async () => ({ rows: [] }), controls: null, canLock: false, pickable: new Set(),
  });
  await h.flush();

  // Assert
  const all = expand(h.tree());
  const tabGroup = all.find(n => n.props?.["aria-label"] === "Suggestions");
  const tabButtons = expand(tabGroup).filter(n => n.type === "button");
  assert.deepEqual(tabButtons.map(b => textOf(b)), ["Recommended", "All"]);
  assert.equal(tabButtons[0].props["aria-pressed"], true);
  assert.equal(tabButtons[1].props["aria-pressed"], false);

  const selectButtons = all.filter(n => n.props?.className === "cs-pick-select");
  assert.equal(selectButtons.length, 10);
  assert.match(selectButtons[0].props["aria-description"], /Safe farming 1\./);
  assert.doesNotMatch(textOf(h.tree()), /List from patch/);
});

test("missing curation displays an explicit empty message via EmptyState", async () => {
  // Arrange
  const h = createHarness({
    recommended_picks: { picks: [], curatedPatch: null, currentPatch: "26.23", status: "no_curated_list" },
  });

  // Act
  h.render({
    role: "top", tier: "emerald_plus", draft: null, roleLists: {}, taken: new Set(), names: new Map(),
    hovered: 0, tierList: async () => ({ rows: [] }), controls: null, canLock: false, pickable: new Set(),
  });
  await h.flush();

  // Assert
  const all = expand(h.tree());
  const empty = all.find(n => n.type === "empty");
  assert.ok(empty, "uses house EmptyState");
  assert.match(empty.props.title, /No curated list/);
  assert.equal(all.filter(n => n.props?.className === "cs-pick-select").length, 0);
});

test("freezes order while hovering grid, dims newly taken cards so they cannot be selected or locked, then applies on leave", async () => {
  // Arrange: mid role with Ahri (103) and Orianna (61); then Jarvan IV (59) locks jungle so Orianna jumps to #1,
  // and Ahri becomes banned while the pointer is hovering over the grid.
  const curated = [
    { championId: 103, winRate: 52.5, games: 30000, flex: false, reason: "Safe Ahri." },
    { championId: 61, winRate: 50.0, games: 20000, flex: false, reason: "Safe Orianna." },
  ];
  const roleLists = { mid: [tierRow(103, 52.5, 10, 30000), tierRow(61, 50.0, 6, 20000)] };
  const names = new Map([[103, "Ahri"], [61, "Orianna"], [59, "Jarvan IV"]]);
  const h = createHarness({
    recommended_picks: { picks: curated, status: "ready" },
    draft_matchups: async () => ({ championId: 59, role: "jungle", vsRole: "mid", avgWinPct: 51.66, rows: [] }),
    full_app_hover_champion: async () => null,
    full_app_lock_in: async () => null,
  });
  const baseProps = {
    role: "mid", tier: "emerald_plus",
    draft: { allies: [{ championId: 0, position: "middle", local: true, locked: false }], enemies: [], bans: [], timer: null },
    roleLists, taken: new Set(), names, hovered: 103,
    tierList: async () => ({ rows: roleLists.mid }), controls: null, canLock: true, pickable: new Set([103, 61]),
  };

  // Act 1: initial render -> Ahri #1, Orianna #2.
  h.render(baseProps);
  await h.flush();
  const orderOf = () => expand(h.tree()).filter(n => n.type === "article" && n.props?.["data-champ-id"]).map(n => n.props["data-champ-id"]);
  assert.deepEqual(orderOf(), [103, 61]);

  // Act 2: pointer enters grid -> hover freezes order; draft updates (J4 locks + Ahri banned).
  const grid = expand(h.tree()).find(n => n.props?.className === "cs-pick-grid");
  grid.props.onPointerEnter({ pointerType: "mouse" });
  h.render();
  const nextProps = {
    ...baseProps,
    draft: {
      allies: [
        { championId: 59, position: "jungle", local: false, locked: true },
        { championId: 103, position: "middle", local: true, locked: false },
      ],
      enemies: [], bans: [103], timer: null,
    },
    taken: new Set([103]),
  };
  h.render(nextProps);
  await h.flush();

  // Assert frozen: Ahri stays in slot 0, dimmed as Taken, cannot be selected or locked, and Updated chip is shown.
  assert.deepEqual(orderOf(), [103, 61], "order stays frozen while pointer is over the grid");
  const frozenNodes = expand(h.tree());
  assert.ok(frozenNodes.some(n => n.props?.className === "cs-freeze-chip"), "Updated chip appears while frozen");
  const ahriArticle = frozenNodes.find(n => n.type === "article" && n.props?.["data-champ-id"] === 103);
  assert.match(ahriArticle.props.className, /is-taken-frozen/);
  assert.match(textOf(ahriArticle), /Taken/);
  const ahriSelect = expand(ahriArticle).find(n => n.props?.className === "cs-pick-select");
  assert.equal(ahriSelect.props.disabled, true);
  ahriSelect.props.onClick();
  const lockBtn = frozenNodes.find(n => n.props?.className?.includes("cs-lock-in"));
  assert.equal(lockBtn.props.disabled, true, "taken hovered champion cannot be locked");
  assert.equal(h.calls.filter(c => c.cmd === "full_app_hover_champion" || c.cmd === "full_app_lock_in").length, 0);

  // Act 3: pointer leaves grid -> new order applies immediately (only Orianna left).
  const frozenGrid = frozenNodes.find(n => n.props?.className === "cs-pick-grid");
  frozenGrid.props.onPointerLeave();
  h.render();
  await h.flush();

  // Assert applied
  assert.deepEqual(orderOf(), [61], "new order applies once pointer leaves");
  assert.equal(expand(h.tree()).some(n => n.props?.className === "cs-freeze-chip"), false);
});

test("failed matchup table leaves list usable and clicking a badge selects the card", async () => {
  // Arrange: ally Jarvan IV jungle (combo for Orianna) + enemy Yasuo mid whose table request rejects.
  const curated = [{ championId: 61, winRate: 51, games: 20000, flex: false, reason: "Safe Orianna." }];
  const roleLists = { mid: [tierRow(61, 51, 6, 20000)], jungle: [tierRow(59, 51, 8, 25000)] };
  const names = new Map([[61, "Orianna"], [59, "Jarvan IV"], [157, "Yasuo"]]);
  const h = createHarness({
    recommended_picks: { picks: curated, status: "ready" },
    draft_matchups: async () => { throw new Error("network down"); },
    full_app_hover_champion: async () => null,
  });

  // Act
  h.render({
    role: "mid", tier: "emerald_plus",
    draft: {
      allies: [{ championId: 59, position: "jungle", local: false, locked: true }, { championId: 0, position: "middle", local: true, locked: false }],
      enemies: [{ championId: 157, position: "middle", local: false, locked: true }],
      bans: [], timer: null,
    },
    roleLists, taken: new Set(), names, hovered: 0,
    tierList: async () => ({ rows: roleLists.mid }), controls: null, canLock: true, pickable: new Set([61]),
  });
  await h.flush();

  // Assert: no error notice, Orianna card renders with Jarvan IV combo badge, clicking badge selects Orianna.
  const all = expand(h.tree());
  assert.equal(all.some(n => n.type === "notice"), false, "failed table never errors the page");
  const badge = all.find(n => n.props?.className?.includes("cs-badge is-ally"));
  assert.ok(badge, "combo badge still renders when matchup table fails");
  badge.props.onClick();
  await h.flush();
  assert.deepEqual(h.calls.filter(c => c.cmd === "full_app_hover_champion"), [{ cmd: "full_app_hover_champion", args: { championId: 61 } }]);
});

test("a clicked card does not freeze the list, keyboard focus does", async () => {
  // Arrange
  const curated = [103, 61].map(championId => ({ championId, winRate: 51, games: 30000, flex: false, reason: "Safe." }));
  const roleLists = { mid: [tierRow(103, 52, 10, 30000), tierRow(61, 51, 6, 20000)] };
  const orderAfterFocus = async keyboard => {
    const h = createHarness({ recommended_picks: { picks: curated, status: "ready" }, draft_matchups: async () => null });
    const me = { championId: 0, position: "middle", local: true, locked: false };
    const props = {
      role: "mid", tier: "emerald_plus", draft: { allies: [me], enemies: [], bans: [], timer: null }, roleLists, taken: new Set(),
      names: new Map([[103, "Ahri"], [61, "Orianna"], [59, "Jarvan IV"]]), hovered: 0,
      tierList: async () => ({ rows: roleLists.mid }), controls: null, canLock: true, pickable: new Set([103, 61]),
    };
    h.render(props); await h.flush();
    // Act: focus lands on a card, then Jarvan IV locks jungle and Orianna becomes the better pick.
    expand(h.tree()).find(n => n.props?.className === "cs-pick-grid").props.onFocusCapture({ target: { matches: () => keyboard } });
    h.render();
    h.render({ ...props, draft: { ...props.draft, allies: [{ championId: 59, position: "jungle", local: false, locked: true }, me] } });
    await h.flush(); h.render(); await h.flush();
    return expand(h.tree()).filter(n => n.type === "article" && n.props?.["data-champ-id"]).map(n => n.props["data-champ-id"]);
  };
  // Act & Assert
  assert.deepEqual((await orderAfterFocus(true)), [103, 61]);
  assert.equal((await orderAfterFocus(false))[0], 61);
});

test("card tooltips show curated reason only, warning chips have no tooltip, and enemy badge abilities are warmed", async () => {
  // Arrange: any kept top counter from the shipped file gets its reviewed text and no curated reason;
  // Aatrox (266) gets a curated reason and a warning into the same enemy.
  const kept = compsData.ANSWERS.find(a => a.kind === "lane" && a.role === "top" && compsData.COUNTER_TEXT_BY_ID.get(a.id)?.verdict === "keep"
    && !draftModel.RESTRICTED_PICKS.has(compsData.CHAMPION_IDS[a.answer[0]]));
  const [enemyId, pickId] = [compsData.CHAMPION_IDS[kept.threat[0]], compsData.CHAMPION_IDS[kept.answer[0]]];
  const enemyTable = {
    championId: enemyId, role: "top", vsRole: "top", avgWinPct: 51.66,
    rows: [{ championId: 266, winPct: 56.5, games: 3000, delta: 4.0 }],
  };
  const h = createHarness({
    recommended_picks: { picks: [{ championId: 266, winRate: 51, games: 20000, flex: false, reason: "Safe sustain lane." }], status: "ready" },
    draft_matchups: async () => enemyTable,
  });
  const roleLists = { top: [tierRow(pickId, 50.5, 5, 20000), tierRow(266, 51, 8, 20000)] };
  const names = new Map([[pickId, kept.answer[0]], [266, "Aatrox"], [enemyId, kept.threat[0]]]);

  // Act
  h.render({
    role: "top", tier: "emerald_plus",
    draft: {
      allies: [{ championId: 0, position: "top", local: true, locked: false }],
      enemies: [{ championId: enemyId, position: "top", local: false, locked: true }],
      bans: [], timer: null,
    },
    roleLists, taken: new Set(), names, hovered: 0,
    tierList: async () => ({ rows: roleLists.top }), controls: null, canLock: true, pickable: new Set([pickId, 266]),
  });
  await h.flush();

  // Assert
  const all = expand(h.tree());
  h.runEffects();
  const keptCard = all.find(n => n.type === "article" && n.props?.["data-champ-id"] === pickId);
  const aatroxCard = all.find(n => n.type === "article" && n.props?.["data-champ-id"] === 266);
  const keptSelectTip = expand(keptCard).find(n => n.type === "tooltip" && expand(n).some(c => c.props?.className === "cs-pick-select"));
  const aatroxSelectTip = expand(aatroxCard).find(n => n.type === "tooltip" && expand(n).some(c => c.props?.className === "cs-pick-select"));
  assert.equal(keptSelectTip?.props.label, undefined, "no card tooltip when there is no curated reason");
  assert.equal(aatroxSelectTip?.props.label, "Safe sustain lane.", "card tooltip shows curated reason only (no % or games)");
  const warnTip = expand(aatroxCard).find(n => n.type === "tooltip" && expand(n).some(c => c.props?.className === "cs-pick-warn"));
  assert.equal(warnTip, undefined, "warning chip has no tooltip");
  assert.ok(comboTextModel.comboTextChampionIds(compsData.COUNTER_TEXT_BY_ID.get(kept.id).text).every(id => h.warmed.includes(id)), "enemy badge abilities are warmed by PickCard");
});
