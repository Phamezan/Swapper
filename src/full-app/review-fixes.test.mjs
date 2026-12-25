import { detectRetry } from "../accounts/detectRetry.ts";
import { errorMessage } from "../lib/errorMessage.ts";
import * as retryModel from "../lib/retry.ts";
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
import * as playerModel from "./playerModel.ts";
import * as customModsModel from "./customModsModel.ts";

// Minimal in-memory TanStack Query stand-in for the deterministic hook harness.
function reactQuery(hooks, cache) {
  const hash = key => JSON.stringify(key);
  const useQuery = options => {
    const key = hash(options.queryKey);
    const enabled = options.enabled !== false;
    const ref = hooks.useRef(null);
    const [, force] = hooks.useState(0);
    const bump = () => force(value => value + 1);
    if (!ref.current || ref.current.key !== key || ref.current.enabled !== enabled) {
      ref.current = {
        key, enabled, status: enabled && cache.has(key) ? "success" : "pending",
        data: enabled ? cache.get(key) : undefined, error: undefined, fetching: enabled && !cache.has(key),
      };
    }
    const state = ref.current;
    hooks.useEffect(() => {
      if (!enabled) return;
      if (cache.has(key)) { state.status = "success"; state.data = cache.get(key); state.error = undefined; state.fetching = false; return; }
      let active = true;
      state.fetching = true;
      Promise.resolve().then(() => options.queryFn()).then(data => {
        cache.set(key, data);
        if (!active || ref.current !== state) return;
        state.status = "success"; state.data = data; state.error = undefined; state.fetching = false; bump();
      }, error => {
        if (!active || ref.current !== state) return;
        state.status = "error"; state.error = error; state.fetching = false; bump();
      });
      return () => { active = false; };
    }, [key, enabled]);
    const refetch = () => {
      cache.delete(key);
      ref.current = { key, enabled, status: "pending", data: undefined, error: undefined, fetching: true };
      const next = ref.current;
      bump();
      return Promise.resolve().then(() => options.queryFn()).then(data => {
        cache.set(key, data);
        if (ref.current === next) { next.status = "success"; next.data = data; next.error = undefined; next.fetching = false; bump(); }
        return data;
      }, error => {
        if (ref.current === next) { next.status = "error"; next.error = error; next.fetching = false; bump(); }
        return undefined;
      });
    };
    return {
      data: enabled ? state.data : undefined, error: enabled ? state.error : undefined,
      isPending: enabled && state.status === "pending", isFetching: enabled && state.fetching,
      isError: enabled && state.status === "error", refetch,
    };
  };
  const useInfiniteQuery = options => {
    const key = hash(options.queryKey);
    const enabled = options.enabled !== false;
    const ref = hooks.useRef(null);
    const [, force] = hooks.useState(0);
    const bump = () => force(value => value + 1);
    if (!ref.current || ref.current.key !== key) ref.current = { key, pages: [], started: false, fetching: enabled, pending: enabled, error: undefined };
    const state = ref.current;
    const load = pageParam => Promise.resolve().then(() => options.queryFn({ pageParam })).then(value => { state.error = undefined; return value; });
    hooks.useEffect(() => {
      if (!enabled || state.started) return;
      state.started = true; state.fetching = true; state.pending = true;
      let active = true;
      load(options.initialPageParam).then(value => {
        if (!active || ref.current !== state) return;
        state.pages = [value]; state.fetching = false; state.pending = false; bump();
      }, error => {
        if (!active || ref.current !== state) return;
        state.error = error; state.fetching = false; state.pending = false; bump();
      });
      return () => { active = false; };
    }, [key, enabled]);
    const data = state.pages.length ? { pages: state.pages } : undefined;
    const hasNextPage = state.pages.length > 0 && options.getNextPageParam(state.pages[state.pages.length - 1], state.pages) !== undefined;
    const fetchNextPage = () => {
      if (state.fetching) return Promise.resolve({ isError: false, data });
      const pageParam = state.pages.length ? options.getNextPageParam(state.pages[state.pages.length - 1], state.pages) : undefined;
      if (pageParam === undefined) return Promise.resolve({ isError: false, data });
      state.fetching = true; bump();
      return load(pageParam).then(value => {
        if (ref.current === state) { state.pages = [...state.pages, value]; state.fetching = false; state.pending = false; bump(); }
        return { isError: false, data: { pages: state.pages } };
      }, error => {
        if (ref.current === state) { state.error = error; state.fetching = false; bump(); }
        return { isError: true, error, data: { pages: state.pages } };
      });
    };
    const refetch = () => {
      state.pages = []; state.started = false; state.error = undefined; state.pending = enabled; state.fetching = enabled;
      bump();
      if (!enabled) return Promise.resolve({ isError: false, data: undefined });
      state.started = true;
      return load(options.initialPageParam).then(value => {
        if (ref.current === state) { state.pages = [value]; state.fetching = false; state.pending = false; bump(); }
        return { isError: false, data: { pages: state.pages } };
      }, error => {
        if (ref.current === state) { state.error = error; state.fetching = false; state.pending = false; bump(); }
        return { isError: true, error };
      });
    };
    return {
      data, error: state.error, isFetching: enabled && state.fetching,
      isFetchingNextPage: enabled && state.fetching && state.pages.length > 0,
      isPending: enabled && state.pending && !state.pages.length,
      isError: enabled && Boolean(state.error),
      isFetchNextPageError: enabled && Boolean(state.error) && state.pages.length > 0,
      hasNextPage, fetchNextPage, refetch,
    };
  };
  const client = {
    getQueryData: key => cache.get(hash(key)),
    setQueryData: (key, data) => { cache.set(hash(key), data); },
    fetchQuery: async ({ queryKey, queryFn }) => {
      const key = hash(queryKey);
      if (cache.has(key)) return cache.get(key);
      const data = await queryFn();
      cache.set(key, data);
      return data;
    },
    prefetchQuery: async ({ queryKey, queryFn }) => {
      const key = hash(queryKey);
      if (cache.has(key)) return;
      try { cache.set(key, await queryFn()); } catch { /* prefetch never throws */ }
    },
    invalidateQueries: async ({ queryKey } = {}) => {
      if (queryKey === undefined) { cache.clear(); return; }
      const prefix = hash(queryKey).slice(0, -1);
      for (const key of [...cache.keys()]) if (key === hash(queryKey) || key.startsWith(`${prefix},`)) cache.delete(key);
    },
  };
  return { useQuery, useInfiniteQuery, useQueryClient: () => client };
}

// Execute the actual components with deterministic hooks and command/event boundaries.
function harness(file, exportName, commands = {}, visibility = "visible", environment = {}) {
  const queryCache = environment.queryCache ?? new Map();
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
  const pageMath = {
    clampPage: (page, rows, total, showAll) => {
      const limit = Math.max(0, total);
      if (!limit) return { start: 0, end: 0 };
      if (showAll) return { start: 0, end: limit };
      if (!page) return { start: 0, end: Math.min(rows, limit) };
      const start = Math.min(Math.max(0, page.start), limit - 1);
      return { start, end: Math.min(Math.max(page.end, start + 1), limit) };
    },
    fitPage: (page, rows, total) => {
      const limit = Math.max(0, total);
      if (!limit) return { start: 0, end: 0 };
      const start = Math.min(Math.max(0, page.start), limit - 1);
      return { start, end: Math.min(start + Math.max(1, rows), limit) };
    },
    nextPage: (page, rows, total) => page.end >= Math.max(0, total) ? null : { start: page.end, end: Math.min(page.end + Math.max(1, rows), Math.max(0, total)) },
    previousPage: (page, rows, total) => ({ start: Math.max(0, page.start - Math.max(1, rows)), end: Math.min(page.start, Math.max(0, total)) }),
  };
  const modules = {
    react: hooks, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "motion/react": {
      AnimatePresence: ({ children }) => children,
      LayoutGroup: ({ children }) => children,
      motion: new Proxy({}, { get: (_, tag) => String(tag) }),
    },
    "@tauri-apps/api/core": { invoke, isTauri: () => true },
    "@tanstack/react-query": reactQuery(hooks, queryCache),
    "./AmbientArt": { useAmbientChampion: () => {} },
    "./LiveGameModel": liveGameModel,
    "./Picker": { ROLES: [["top", "Top"], ["jungle", "Jungle"], ["mid", "Mid"], ["adc", "Bot"], ["support", "Support"]] },
    "./cooldownModel": cooldownModel,
    "radix-ui": { Popover: { Root: "popover", Trigger: "popover-trigger", Portal: "popover-portal", Content: "popover-content" }, HoverCard: { Root: "hover-root", Trigger: "hover-trigger", Portal: "hover-portal", Content: "hover-content" } },
    "@tauri-apps/api/event": { listen: async (name, fn) => { handlers.set(name, fn); return () => handlers.delete(name); } },
    "../runes/types": runeTypes, "./champ-select-model": model, "./buildLogic": buildLogic, "./championsModel": championsModel, "./ui/format": format,
    "./types": runeTypes, "../full-app/champ-select-pro": proBuilds, "./champ-select-pro": proBuilds, "./proRows": { useProRows: () => 3, pageStart: offset => offset, ...pageMath },
    "./runesPanelModel": runesPanelModel, "../runes/runesPanelModel": runesPanelModel,
    "./ui/Toast": { useToast: () => toast => calls.push({ name: "toast", args: toast }) },
    "../full-app/ui/Toast": { useToast: () => toast => calls.push({ name: "toast", args: toast }) },
    "../patchDisplay": patchDisplay,
    "../settingsEvents": { useSettingsVersion: () => 0 },
    "@/components/ui/search-field": {
      SearchField: ({ leading, trailing, onClear, showClear, clearLabel, clearClassName, clearOnEscape, wrapperClassName, variant, size, inputType, ...rest }) => ({
        type: "label",
        props: {
          className: wrapperClassName,
          children: [
            leading,
            { type: "input", props: rest },
            onClear && (showClear ?? Boolean(rest.value))
              ? { type: "button", props: { type: "button", className: clearClassName || "sw-search-clear", "aria-label": clearLabel || "Clear search", onClick: onClear } }
              : null,
            trailing,
          ],
        },
      }),
    },
    "./ranked5s/draft": scoutDraft, "./ranked5s/useScouting": { useScouting: () => null },
    "./ranked5s/useRankedScout": { useRankedScout: () => ({ scout: null, failed: false }) },
    "./detectRetry": { detectRetry }, "../accounts/detectRetry": { detectRetry }, "../lib/errorMessage": { errorMessage },
    "../lib/retry": { ...retryModel, scheduleRetry() {}, retryImageUrl: url => url, onRetryClear: () => () => {}, startOnlineRetry() {} },
    "../lib/retryReact": { useRetry: () => ({ tick: 0, retry() {}, settled() {} }), useRetryableSource: candidates => { const src = candidates.find(Boolean) ?? null; return { src, key: src ?? "", onError() {}, onLoad() {}, failed: !src }; } },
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
    render, calls, timers, document, queryCache,
    async flush() { for (let i = 0; i < 8; i++) { await new Promise(resolve => setImmediate(resolve)); render(); } return result; },
    async emit(name, payload) { handlers.get(name)?.({ payload }); return this.flush(); },
    async visible(value) { document.visibilityState = value; handlers.get("visibilitychange")?.(); return this.flush(); },
    tree: () => result,
    exports,
  };
}
function nodes(tree) {
  if (!tree || typeof tree !== "object") return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  // The hook-free parts of the champion select page and SearchField stub.
  if (["BuildWorkspace", "RoleButtons", "SearchField"].includes(tree.type?.name)) return nodes(tree.type(tree.props));
  return [tree, ...nodes(tree.props?.guide), ...nodes(tree.props?.children)];
}
function textOf(tree) {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (!tree) return "";
  return Array.isArray(tree) ? tree.map(textOf).join("") : textOf(tree.props?.children);
}
const button = (h, text) => nodes(h.tree()).find(n => n.type === "button" && textOf(n) === text);
const openPro = async h => {
  nodes(h.tree()).find(n => n.type === "button" && /^Pro & OTP/.test(textOf(n))).props.onClick();
  await h.flush();
};
const pressedBuild = h => nodes(h.tree()).find(n => n.props.className?.startsWith("cs-build-row") && n.props["aria-pressed"] === true);
async function openMoreRunes(h) {
  nodes(h.tree()).find(n => n.type === "popover" && n.props.onOpenChange).props.onOpenChange(true);
  await h.flush();
  nodes(h.tree()).find(n => n.props.className?.includes("cs-more-rune-row")).props.onClick();
}
const build = () => ({ runes: fixtureView("locked").presets[0], spells: [4, 12], skillOrder: "QWE", items: { items: [], starters: [], options: [], coreGames: 100, coreWinPct: 51, coreLen: 0 } });
const catalog = { trees: [
  { id: 8000, name: "Precision", keystones: [{ id: 8010 }], rows: [9111, 9104, 8299].map(id => ({ runes: [{ id }] })) },
  { id: 8300, name: "Inspiration", keystones: [], rows: [8304, 8347].map(id => ({ runes: [{ id }] })) },
], shards: [] };
const withDomination = { ...catalog, trees: [...catalog.trees, { id: 8100, name: "Domination", keystones: [{ id: 8112 }], rows: [] }] };

test("the public build panel uses the read-only layout without loading client controls", async () => {
  const h = harness("./BuildPanel.tsx", "BuildPanel", {}, "visible", {
    modules: { "./ChampionBuildPreview": { ChampionBuildPreview: "champion-build-preview" } },
  });
  h.render({
    championId: 266, name: "Aatrox", lane: "top", tier: "emerald_plus", build: build(), preview: true,
    championPreview: { abilities: [], catalog }, actions: { read: () => assert.fail("read-only builds never load live client controls") },
  });
  await h.flush();
  assert.equal(h.tree().type, "champion-build-preview");
  assert.deepEqual(h.calls, []);
});

test("the public build switcher puts an icon-only keystone trigger beside the alternative", async () => {
  const other = { preset: { ...fixtureView("locked").presets[0], title: "Alternative item" }, build: build().items };
  const h = harness("./ChampionBuildPreview.tsx", "ChampionBuildPreview", { get_other_build: other }, "visible", {
    modules: {
      "radix-ui": { Popover: { Root: "popover", Trigger: "trigger", Portal: "portal", Content: "content" } },
      "./ChampionBuildParts": { runeNames: () => new Map([[8112, "Electrocute"]]) },
      "./ui/Tooltip": { Tooltip: "tooltip" },
    },
  });
  h.render({
    championId: 266, lane: "top", tier: "emerald_plus", build: build(),
    data: { abilities: [], catalog: withDomination, keystones: [{ id: 8112, games: 600 }] },
  });
  await h.flush();
  const rail = nodes(h.tree()).find(node => node.props.className === "cv-build-switcher");
  const [main, alternate, menu] = rail.props.children.filter(Boolean);
  assert.match(textOf(main), /^Most played/);
  assert.match(textOf(alternate), /^Alternative item/);
  const tooltip = nodes(menu).find(node => node.type === "tooltip");
  const trigger = nodes(tooltip).find(node => node.type === "button");
  assert.equal(tooltip.props.label, "Other keystones");
  assert.equal(trigger.props["aria-label"], "Other keystones");
  assert.equal(textOf(trigger), "");
  assert.equal(nodes(trigger.props.children).length, 1);
  // With room in the row the keystones slide out inline BEFORE the collapse arrow instead of opening a menu.
  trigger.props.onClick();
  await h.flush();
  const expandedRail = nodes(h.tree()).find(node => node.props.className === "cv-build-switcher");
  const visible = expandedRail.props.children.filter(Boolean);
  const stripIndex = visible.findIndex(node => node.props?.className === "cv-build-extra");
  const arrowIndex = visible.findIndex(node => nodes(node).some(child => child.props?.className === "cv-build-more"));
  assert.ok(stripIndex > 1 && stripIndex < arrowIndex, "extended keystones sit before the collapse arrow");
  assert.match(textOf(visible[stripIndex]), /Electrocute600/);
});

test("read-only ChampionBuildPreview renders icon-only summoners with accessible tooltip labels", async () => {
  const h = harness("./ChampionBuildPreview.tsx", "ChampionBuildPreview", {}, "visible", {
    modules: {
      "./ChampionBuildParts": { runeNames: () => new Map(), spellName: id => ({ 4: "Flash", 14: "Ignite" }[id] ?? "Summoner spell"), ChampionSkill: "skill", SkillPriority: "priority" },
      "./ui/Slot": { Slot: "slot" },
      "./ui/Tooltip": { Tooltip: "tooltip" },
    },
  });
  h.render({
    championId: 266, lane: "mid", tier: "emerald_plus", build: { ...build(), spells: [4, 14] },
    data: { abilities: [], catalog },
  });
  await h.flush();
  const buildSkills = nodes(h.tree()).find(node => node.type?.name === "BuildSkills");
  const skillsTree = buildSkills.type(buildSkills.props);
  const summoners = nodes(skillsTree).find(node => node.props?.className === "cv-summoners");
  assert.equal(summoners.props["aria-label"], "Summoner spells");
  assert.equal(textOf(summoners), "");
  assert.equal(nodes(summoners).filter(node => node.type === "kbd" || node.type === "small").length, 0);
  const slots = nodes(summoners).filter(node => node.type === "slot");
  assert.deepEqual(slots.map(s => [s.props.kind, s.props.id, s.props.label]), [
    ["spell", 4, "Flash (D)"],
    ["spell", 14, "Ignite (F)"],
  ]);
});

test("other keystones list real keystones only, most played first, without tiny samples or shown ones", async () => {
  const { otherKeystones } = harness("./ChampionBuildPreview.tsx", "otherKeystones", {}, "visible", {
    modules: { "./ChampionBuildParts": {}, "./ui/Tooltip": {} },
  }).exports;
  const shares = [
    { id: 5001, games: 184600 }, // Adaptive Force shard
    { id: 8226, games: 9000 }, // Manaflow Band, a minor rune
    { id: 8010, games: 20 }, { id: 8112, games: 2000 }, { id: 8128, games: 30000 }, { id: 8214, games: 60000 },
  ];
  const keystones = { trees: [{ id: 8000, keystones: [{ id: 8010 }] }, { id: 8100, keystones: [{ id: 8112 }, { id: 8128 }] }, { id: 8200, keystones: [{ id: 8214 }] }], shards: [] };
  assert.deepEqual(otherKeystones(shares, keystones, [8214, undefined]).map(rune => rune.id), [8128, 8112]);
  assert.deepEqual(otherKeystones(shares, null, []), []);
});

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
  assert.deepEqual(h.calls.filter(call => call.name === "import_full_item_build"), [{ name: "import_full_item_build", args: { championId: 266, championName: "Aatrox", build: chosen } }]);
  assert.deepEqual(h.calls.filter(call => call.name === "toast"), [{ name: "toast", args: { tone: "success", title: "Item set added to the League shop." } }]);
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
  assert.ok(h.calls.some(call => call.name === "toast" && call.args.tone === "error" && /Something else is running/.test(call.args.title)));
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
  const sheet = nodes(h.tree()).find(n => n.props?.className?.includes("cs-sheet"));
  const shown = nodes(sheet).filter(n => n.props?.mode === "desktop" && [4, 12].includes(n.props?.id)).map(n => n.props.id);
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
test("Ranked 5s, Clash and scoutable custom/tournament drafts get the scouting page; every other queue keeps the normal band, tabs and workspace", async () => {
  for (const [queueId, scoutable, expected] of [
    [420, false, false], [400, false, false], [440, false, false], [3140, false, false], [0, false, false],
    [700, false, true], [710, false, true], [0, true, true], [3130, true, true],
  ]) {
    const h = harness("./ChampionSelect.tsx", "ChampionSelect", { full_app_draft: { ...fixtureDraft("planning"), queueId, scoutable } }, "visible", {
      modules: { "./ChampionSelectDraft": { DraftBand: "normal-band" }, "./ranked5s/ScoutBand": { ScoutBand: "scout-band" }, "./ranked5s/ScoutRail": { ScoutRail: "scout-rail" } },
    });
    h.render({ view: fixtureView("planning"), championApi: { list: async () => [], tierList: async () => ({ rows: [] }) } });
    await h.flush();
    const all = nodes(h.tree()), has = type => all.some(n => n.type === type);
    assert.deepEqual([has("normal-band"), has("scout-band"), has("scout-rail")], [!expected, expected, expected], `${queueId}/${scoutable}`);
    assert.equal(h.tree().props.className, `fa-draft-page dash-scope is-planning${expected ? " r5-page" : ""}`);
    assert.equal(all.find(n => n.props?.taken).props.scouted, expected);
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

test("draft brief uses the real core length and labels fallback items as Core path", async () => {
  const items = [{ id: 6692, name: "Eclipse" }, { id: 3071, name: "Black Cleaver" }, { id: 6333, name: "Death's Dance" }];
  const testBrief = async coreLen => {
    const { h } = panel({ build: { ...build(), items: { ...itemBuild(), items, coreLen } } });
    await h.flush();
    const brief = nodes(h.tree()).find(n => n.props?.className === "cs-draft-brief");
    return { label: nodes(brief).filter(n => n.type === "h4").map(textOf).at(-1), items: nodes(brief).filter(n => n.props?.kind === "item").map(n => n.props.id) };
  };
  assert.deepEqual(await testBrief(0), { label: "Core path", items: items.map(item => item.id) });
  assert.deepEqual(await testBrief(1), { label: "Core", items: [items[0].id] });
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
  const rolePicker = () => nodes(h.tree()).find(n => n.props.label === "Role").props;
  assert.equal(rolePicker().value, "top");
  assert.equal(nodes(h.tree()).find(n => n.type === "build-panel").props.laneInferred, true);
  rolePicker().onChange("mid");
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
  assert.equal(toggle.props["aria-label"], "Keystones and presets");
  assert.ok(!nodes(h.tree()).some(n => n.props.className?.includes("cs-more-rune-row")), "rows stay hidden until opened");
  nodes(h.tree()).find(n => n.type === "popover" && n.props.onOpenChange).props.onOpenChange(true); await h.flush();
  const moreRow = nodes(h.tree()).find(n => n.props.className?.includes("cs-more-rune-row"));
  assert.ok(moreRow, "opening shows the other keystone as a build row");
  assert.match(textOf(moreRow), /Dark Harvest/);
  assert.match(textOf(moreRow), /250 games/);
  assert.ok(nodes(h.tree()).some(n => n.props["aria-label"] === "Builds, Top"));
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

test("named presets share the overflow menu with eight keystones", async () => {
  const keystonePresets = [8005, 8008, 8021, 8112, 8124, 8128, 8214, 8230].map(keystone => ({ ...build().runes, keystone, title: `Rune ${keystone}` }));
  const liveView = { ...fixtureView("locked"), keystonePresets };
  const { h } = panel({ liveView }, { get_rune_presets: [{ name: "My Akali page", selection: runeTypes.selectionFromPreset(build().runes) }] });
  await h.flush();
  nodes(h.tree()).find(n => n.type === "popover" && n.props.onOpenChange).props.onOpenChange(true);
  await h.flush();
  assert.equal(nodes(h.tree()).filter(n => n.props.className === "cs-build-option cs-more-rune-row").length, 8);
  button(h, "My Akali page").props.onClick();
  await h.flush();
  assert.ok(nodes(h.tree()).some(n => n.props["aria-label"] === "Keystones and presets, My Akali page selected"));
  assert.ok(!nodes(h.tree()).some(n => n.props.className?.includes("cs-build-options")));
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
  await openPro(h);
  const proHead = nodes(h.tree()).find(n => n.props.className === "cs-pro-sheet-head");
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
  await openPro(h);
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

test("tier list row counters run two at a time and drop queued lookups when cancelled", async () => {
  const { counterQueue } = harness("./ChampionTierList.tsx", "counterQueue", {}, "visible", {
    modules: { "./MatchupStrip": {}, "./NearViewport": {}, "./ui/Tooltip": {}, "./ui/States": {}, "../runes/CachedBadge": {} },
  }).exports;
  const enqueue = counterQueue(2);
  const started = [], finish = [];
  const job = id => () => { started.push(id); return new Promise(resolve => finish.push(resolve)); };
  enqueue(job(1)); enqueue(job(2));
  const cancelThird = enqueue(job(3));
  enqueue(job(4));
  assert.deepEqual(started, [1, 2]);
  cancelThird();
  finish[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [1, 2, 4], "a cancelled row never fetches");
});

test("pro and OTP rows load collapsed with the pro's team and a full skill matrix when opened", async () => {
  const match = {
    matchId: 1, region: "KR", proName: "Faker", team: "T1", league: "LCK", otp: false, win: false, playedAgo: "1d ago", patch: "16.23",
    keystone: 8112, primaryPageId: 8100, secondaryPageId: 8300, primaryRunes: [], secondaryRunes: [], shards: [], kills: 1, deaths: 2, assists: 3,
    spells: [4, 14], finalItems: [], completedItems: [], itemPath: [], skillOrder: [..."QWEQQRQEQEREEWWRWW"],
  };
  const view = { matches: [match], hasMore: false, stale: false, unavailable: false };
  const h = harness("./ChampionProBuilds.tsx", "ChampionProBuilds", { get_pro_builds: ({ isOtp }) => isOtp ? { ...view, matches: [] } : view }, "visible", {
    modules: {
      "./ChampionBuildParts": { runeNames: () => new Map(), spellName: () => "", SkillPriority: "skill-priority", ChampionSkill: "skill" },
      "./PlayerPhoto": { usePlayerPhoto: () => null }, "../runes/TeamLogo": { TeamLogo: "team-logo" },
      "./champ-select-pro": { mergeProPage: (_, next) => next },
    },
  });
  h.render({ championId: 7, lane: "mid", champions: [], abilities: [], catalog: null });
  await h.flush();
  const row = nodes(h.tree()).find(node => node.type?.name === "ProRow");
  assert.equal(row.props.open, false, "no row opens on load");
  const card = row.type({ ...row.props, open: true });
  assert.equal(card.props["data-win"], false);
  assert.equal(nodes(card).find(node => node.type === "team-logo").props.team, "T1");
  const matrix = nodes(card).find(node => node.type === "table");
  const cells = nodes(matrix).filter(node => node.type === "td");
  assert.equal(cells.length, 4 * 18);
  assert.equal(cells.filter(cell => cell.props["data-filled"]).length, 18);
});

test("a failed pro builds next page retries the failed page instead of replaying loaded pages", async () => {
  const match = {
    matchId: 1, region: "KR", proName: "Faker", team: "T1", league: "LCK", otp: false, win: false, playedAgo: "1d ago", patch: "16.23",
    keystone: 8112, primaryPageId: 8100, secondaryPageId: 8300, primaryRunes: [], secondaryRunes: [], shards: [], kills: 1, deaths: 2, assists: 3,
    spells: [4, 14], finalItems: [], completedItems: [], itemPath: [], skillOrder: [],
  };
  const pages = [];
  let failOnce = true;
  const h = harness("./ChampionProBuilds.tsx", "ChampionProBuilds", { get_pro_builds: ({ page }) => {
    pages.push(page);
    if (page === 2 && failOnce) { failOnce = false; throw new Error("offline"); }
    return { matches: [match], hasMore: page === 1, stale: false, unavailable: false, page };
  } }, "visible", {
    modules: {
      "./ChampionBuildParts": { runeNames: () => new Map(), spellName: () => "", SkillPriority: "skill-priority", ChampionSkill: "skill" },
      "./PlayerPhoto": { usePlayerPhoto: () => null }, "../runes/TeamLogo": { TeamLogo: "team-logo" },
      "./champ-select-pro": { mergeProPage: (_, next) => next },
    },
  });
  h.render({ championId: 7, lane: "mid", champions: [], abilities: [], catalog: null });
  await h.flush();
  assert.deepEqual(pages, [1, 1]);
  const more = () => nodes(h.tree()).filter(node => node.type === "button").find(node => /More Pro builds|Retry Pro builds/.test(textOf(node)));
  more().props.onClick();
  await h.flush();
  assert.deepEqual(pages, [1, 1, 2], "the first next-page request fails");
  assert.match(textOf(more()), /Retry Pro builds/);
  more().props.onClick();
  await h.flush();
  assert.deepEqual(pages, [1, 1, 2, 2], "the failed page is retried, not page 1");
  // Page 2 is the last page (hasMore only on page 1), so the button goes away once it loads.
  assert.equal(more(), undefined, "no Retry left after the failed page loads");
});

const tierRow = (championId, name, games) => ({ championId, name, tier: "S", winPct: 52, pickPct: 8, banPct: 4, games });
const counterView = (championId, beats) => ({ championId, championName: "", position: "top", bestInto: [], beats, unavailable: false, stale: false, updatedAt: null });
const counterRow = (championId, name, delta) => ({ championId, name, winPct: 50 + delta, delta, games: 900, lowSample: false });

test("returning to the tier list renders cached rows and fetched counters at once without new IPC", async () => {
  const lists = { top: [tierRow(266, "Aatrox", 900)], jungle: [tierRow(64, "Lee Sin", 800)], mid: [tierRow(103, "Ahri", 700)], adc: [tierRow(222, "Jinx", 600)], support: [tierRow(412, "Thresh", 500)] };
  const counters = counterView(266, [counterRow(24, "Jax", -3)]);
  const commands = {
    get_champion_list: [{ id: 266, name: "Aatrox" }],
    get_tier_list: ({ position }) => ({ rows: lists[position], unavailable: false, stale: false, updatedAt: null }),
    full_app_matchups: counters,
  };
  const environment = { queryCache: new Map(), modules: {
    "./art": { useChampionArt: () => null }, "./useMatchupGuide": { useMatchupGuide: () => ({}) },
    "./ChampionTierList": { ChampionTierList: "tier-list" }, "./MatchupTabs": { MatchupTabs: "matchup-tabs", useSlidingInk: () => () => {} },
  } };
  const props = { matchups: false, onSelectionChange() {} };
  const first = harness("./Champions.tsx", "default", commands, "visible", environment);
  assert.equal(first.render(props).props.list, null, "a cold visit loads");
  const loaded = (await first.flush()).props;
  assert.equal(loaded.list.rows.length, 5);
  assert.equal(await loaded.loadCounters(266, "top", "emerald_plus"), counters);
  assert.equal(first.calls.filter(call => call.name === "get_tier_list").length, 5);

  // Switching pages unmounts Champions; the next mount renders from the query cache.
  const second = harness("./Champions.tsx", "default", commands, "visible", environment);
  const remounted = second.render(props).props;
  assert.deepEqual(remounted.list.rows, loaded.list.rows, "no skeleton on return");
  await second.flush();
  assert.deepEqual(second.calls, []);
});

test("tier list counters already in the query cache render at once without queuing again", async () => {
  const queryCache = new Map();
  queryCache.set(JSON.stringify(["full_app_matchups", 266, "top", "emerald_plus"]),
    counterView(266, [counterRow(24, "Jax", -3), counterRow(122, "Darius", -1), counterRow(86, "Garen", 2)]));
  const h = harness("./ChampionTierList.tsx", "TierCounters", {}, "visible", {
    queryCache,
    modules: { "./MatchupStrip": {}, "./NearViewport": {}, "./ui/Tooltip": { Tooltip: "tooltip" }, "./ui/States": {}, "../runes/CachedBadge": {} },
  });
  const queued = [];
  const tree = h.render({ id: 266, role: "top", tier: "emerald_plus", enqueue: job => { queued.push(job); return () => {}; },
    loadCounters: () => assert.fail("cached counters are not fetched again") });
  assert.deepEqual(tree.map(node => node.props.label.split(":")[0]), ["Jax", "Darius"]);
  await h.flush();
  assert.deepEqual(queued, []);
});

const livePlayer = (key, side, overrides = {}) => ({
  key, side, championId: side === "blue" ? 103 : 238, championName: side === "blue" ? "Ahri" : "Zed", riotId: `${key}#TEST`,
  isSelf: false, isBot: false, position: "MIDDLE", spells: [4, 14], keystone: 8112, primaryStyle: 8100, secondaryStyle: 8300,
  summonerLevel: 100, profileIcon: 1, solo: { tier: "GOLD", division: "II", lp: 40, wins: 30, losses: 20 }, flex: null,
  history: { form: { games: 20, wins: 12, kills: 100, deaths: 50, assists: 80 }, onChampion: { games: 5, wins: 3, kills: 30, deaths: 10, assists: 20 }, mainRole: ["mid", 15], streak: 0, recent: [] },
  badges: [{ kind: "streak-win", label: "3 win streak", detail: "Won the last 3 games" }], damage: "magic", status: "ready", live: null, ...overrides,
});
const liveView = () => ({
  gameId: 1, queueId: 420, queue: "Ranked Solo/Duo", mapId: 11, gameTime: 600,
  players: [livePlayer("Ally", "blue", { isSelf: true }), livePlayer("Enemy", "red", { live: { level: 9, kills: 3, deaths: 1, assists: 2, cs: 80, wardScore: 4, items: [], dead: false } })],
  blue: { averageTier: "GOLD", averageDivision: "II", ranked: 1, physical: 40 }, red: { averageTier: "GOLD", averageDivision: "II", ranked: 1, physical: 70 },
});
function liveHarness() {
  const damageIcon = harness("./ui/DamageIcon.tsx", "DamageIcon").exports;
  return harness("./LiveGame.tsx", "LiveGameContent", {}, "visible", { modules: {
    "./ui/DamageIcon": damageIcon, "./AbilityHover": { ChampionAbilitiesHover: function ChampionAbilitiesHover() {} },
    "./LiveGamePlayer": { LiveGamePlayer: function LiveGamePlayer() {} }, "./ui/Tooltip": { Tooltip: "tooltip" }, "./ui/Slot": { Slot: "slot" },
  } });
}
// Team, Row and DamageBar are hook-free, so the test expands them in place.
const expand = (tree, name) => nodes(tree).filter(n => n.type?.name === name).map(n => ({ props: n.props, tree: n.type(n.props) }));

test("live game tables show AD and AP in Swapper's damage colours and marks", () => {
  const h = liveHarness();
  h.render({ view: liveView(), error: "", loaded: true, championNames: new Map() });
  const teams = expand(h.tree(), "Team");
  assert.deepEqual(teams.map(t => t.props.side), ["blue", "red"]);
  const bar = expand(teams[1].tree, "DamageBar")[0];
  assert.equal(bar.props.physical, 70);
  assert.match(textOf(bar.tree), /AD 70%.*30% AP/);
  const icons = nodes(bar.tree).filter(n => n.type?.name === "DamageIcon").map(n => n.type(n.props));
  assert.deepEqual(icons.map(svg => svg.props.children.props.d), [
    "M1 12 11 2l-1 4 5-2-2 5-5 5-4 1 4-5-7 4Zm1-3 6-7 1 1-7 8Z",
    "M13.9 1.8c1.6 1.5 1.6 3.9.2 5.4L8 13.3l.7-3.1-3.5 3.5.6-2.1L1 15l2.7-4.9-2 .7 3.8-4-.7-1.6 3.5-.8L11 1.7c.8-.8 2-.7 2.9.1Z",
  ]);
  const css = readFileSync(new URL("./live-game.css", import.meta.url), "utf8");
  assert.match(css, /--lg-ad: #e06c4e;/);
  assert.match(css, /--lg-ap: #4ea8de;/);
});

test("live game rows wrap the champion in the abilities hover and open the cooldown drawer on click", async () => {
  const h = liveHarness();
  h.render({ view: liveView(), error: "", loaded: true, championNames: new Map() });
  const rows = expand(h.tree(), "Team").flatMap(t => expand(t.tree, "Row"));
  assert.equal(rows.length, 2);
  for (const row of rows) {
    const tooltip = row.tree.props.children;
    assert.equal(tooltip.type, "tooltip");
    assert.equal(tooltip.props.label, row.props.player.riotId, "row focus tooltip carries the full Riot ID");
    const button = tooltip.props.children;
    assert.equal(button.type, "button");
    const hover = nodes(button).find(n => n.type?.name === "ChampionAbilitiesHover");
    assert.equal(hover.props.championId, row.props.player.championId);
    assert.equal(hover.props.name, row.props.player.championName);
    assert.equal(nodes(hover.props.children).some(n => n.props?.className === "lg-portrait"), true);
  }
  const enemyButton = nodes(rows[1].tree).find(n => n.type === "button");
  assert.equal(nodes(enemyButton).some(n => n.props?.className === "lg-live"), true);
  enemyButton.props.onClick();
  h.render();
  const drawer = nodes(h.tree()).find(n => n.type?.name === "LiveGamePlayer");
  assert.equal(drawer.props.player.key, "Enemy");
  assert.equal(drawer.props.enemy, true);

  const panel = harness("./LiveGamePlayer.tsx", "LiveGamePlayer", {}, "visible", { effects: false, modules: {
    "./art": { useChampionArt: () => null }, "./CooldownSheet": { CooldownSheet: "cooldown-sheet" },
  } });
  const enemy = liveView().players[1];
  panel.render({ player: enemy, championNames: new Map(), enemy: true, onClose() {} });
  const sheet = nodes(panel.tree()).find(n => n.type === "cooldown-sheet");
  assert.deepEqual([sheet.props.championId, sheet.props.spells], [238, [4, 14]]);
  assert.equal(textOf(panel.tree()).includes("·"), false);
  panel.render({ player: enemy, championNames: new Map(), enemy: false, onClose() {} });
  assert.equal(nodes(panel.tree()).some(n => n.type === "cooldown-sheet"), false);
});

test("player match history filters by queue and resets paging", async () => {
  const game = (id, queue) => ({ id, queue, championId: 103, createdAt: id, duration: 1500, win: id % 2 === 0, kills: 5, deaths: 2, assists: 7,
    metrics: [6, 50, 7, 500, 1, 1], items: [1001], spells: [], keystone: 0, cs: 180, level: 15, role: "mid", placement: 0, players: [], opponent: null });
  const games = [...Array.from({ length: 12 }, (_, i) => game(i + 1, "solo")), game(13, "flex"), game(14, "normal")];
  const profile = { player: { riotId: "Example#TEST", icon: null, level: 30 }, region: null, solo: null, flex: null, games, live: true, source: null, fetchedAt: 0, message: null };
  const h = harness("./PlayerPage.tsx", "default", { full_app_player_profile: profile, full_app_player_live: { live: false, view: null, message: null } }, "visible", {
    globals: { setInterval: () => 0, clearInterval: () => {} },
    modules: { "./playerModel": playerModel, "./art": { useChampionArt: () => null },
      "./Dashboard": { queueLabels: { solo: "Solo/Duo", flex: "Flex", normal: "Normal" }, RoleStrip: "role-strip", splitRiotId: liveGameModel.splitRiotId, titleCase: liveGameModel.titleCase } },
  });
  h.render({ riotId: "Example#TEST", snapshot: null, names: { 103: "Ahri" }, onBack() {}, onOpenMatch() {}, onOpenPlayer() {} });
  await h.flush();
  const pills = () => nodes(nodes(h.tree()).find(n => n.props?.role === "group")).filter(n => n.type === "button");
  const shown = () => nodes(h.tree()).filter(n => n.type?.name === "MatchRow").map(n => n.props.game.queue);
  assert.deepEqual(pills().map(textOf), ["All queues", "Solo/Duo", "Flex", "Normal"]);
  assert.equal(pills()[0].props["aria-pressed"], true);
  assert.equal(shown().length, 10);
  nodes(h.tree()).find(n => n.props?.className === "player-more").props.onClick();
  await h.flush();
  assert.equal(shown().length, 14);
  pills()[2].props.onClick();
  await h.flush();
  assert.deepEqual(shown(), ["flex"]);
  assert.equal(pills()[2].props["aria-pressed"], true);
  pills()[1].props.onClick();
  await h.flush();
  assert.equal(shown().length, 10);
  assert.equal(nodes(h.tree()).find(n => n.props?.className === "player-more")?.type, "button");
});

test("player profile and live game copy and styles follow the anti-slop rules", () => {
  for (const file of ["./PlayerPage.tsx", "./LiveGame.tsx", "./LiveGamePlayer.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(/[·—]/.test(source), false, `${file} uses a middle dot or em dash`);
    assert.equal(/<[a-z][\w-]*\s[^>]*\btitle=/.test(source), false, `${file} uses a native title tooltip`);
  }
  for (const file of ["./PlayerPage.css", "./live-game.css"]) {
    const css = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(/font-weight:\s*[789]00/.test(css), false, `${file} uses a heavy weight`);
    assert.equal(/text-transform:\s*uppercase/.test(css), false, `${file} uses uppercase labels`);
    assert.equal(/font-size:\s*(?:[0-9]|1[01])(?:\.\d+)?px/.test(css), false, `${file} has text under 12px`);
  }
});

const liveRows = view => {
  const h = liveHarness();
  h.render({ view, error: "", loaded: true, championNames: new Map() });
  return expand(h.tree(), "Team").flatMap(t => expand(t.tree, "Row"));
};
const expandAll = tree => nodes(tree).flatMap(n => ["Record", "RateBar"].includes(n.type?.name) ? [n, ...expandAll(n.type(n.props))] : [n]);

test("live game lane cells show only the role; the main-role breakdown stays in the tooltip", () => {
  const [row] = liveRows(liveView());
  const lane = nodes(row.tree).find(n => n.props?.className === "lg-lane");
  assert.equal(textOf(lane), "Mid");
  assert.equal(nodes(lane).some(n => n.type === "small"), false);
  const tooltip = nodes(row.tree).find(n => n.type === "tooltip" && n.props.children === lane);
  assert.match(tooltip.props.label, /^Usually Mid \(15 of 20, estimated\)/);
  const css = readFileSync(new URL("./live-game.css", import.meta.url), "utf8");
  assert.match(css, /\.lg-lane \{[^}]*min-width: 0; overflow: hidden;/);
});

test("live game rates carry micro bars, framed loadout tiles and quiet empty slots", () => {
  const [ranked] = liveRows(liveView());
  const all = expandAll(ranked.tree);
  const bars = all.filter(n => n.props?.className?.startsWith("lg-rate-bar"));
  // Solo/Duo record (30W 20L), latest 20 (12 of 20) and on champion (3 of 5).
  assert.deepEqual(bars.map(n => [n.props.className, n.props.style["--rate"]]), [["lg-rate-bar is-up", "60%"], ["lg-rate-bar is-up", "60%"], ["lg-rate-bar is-up", "60%"]]);
  assert.deepEqual(all.filter(n => n.type === "slot").map(n => [n.props.kind, n.props.id, n.props.size]), [["spell", 4, 24], ["spell", 14, 24], ["rune", 8112, 24], ["rune", 8300, 24]]);
  const newcomer = livePlayer("New", "blue", { solo: null, history: { ...livePlayer("x", "blue").history, onChampion: { games: 0, wins: 0, kills: 0, deaths: 0, assists: 0 } } });
  const [row] = liveRows({ ...liveView(), players: [newcomer] });
  const quiet = expandAll(row.tree).filter(n => n.props?.className === "lg-quiet").map(textOf);
  assert.deepEqual(quiet, ["First game", "Waiting"]);
  assert.equal(expandAll(row.tree).filter(n => n.props?.className?.startsWith("lg-rate-bar")).length, 1);
});

test("live game KDA ratios are tiered", async () => {
  const h = liveHarness();
  const { kdaTier } = h.exports;
  assert.deepEqual([4.2, 3, 2.5, 1.9].map(kdaTier), ["is-great", "is-good", "", "is-low"]);
});

test("clicks inside the portalled abilities card never open the player drawer", () => {
  const [row] = liveRows(liveView());
  const player = nodes(row.tree).find(n => n.props?.className === "lg-player");
  let stopped = 0;
  const click = inside => player.props.onClick({ target: {}, currentTarget: { contains: () => inside }, stopPropagation: () => stopped++ });
  click(false);
  assert.equal(stopped, 1);
  click(true);
  assert.equal(stopped, 1);
});

test("player profiles use a solid matte canvas without ambient champion art", () => {
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  assert.match(main, /activeBackdropSrc = game !== "league" \|\| playerId != null \? null :/);
  const page = readFileSync(new URL("./PlayerPage.tsx", import.meta.url), "utf8");
  assert.equal(/useAmbientChampion|useChampionArt|player-head-art/.test(page), false);
  const css = readFileSync(new URL("./PlayerPage.css", import.meta.url), "utf8");
  assert.match(css, /\.dashboard-main:has\(> :is\(\.player-page, \.player-live-game\)\) \{\s*background:\s*radial-gradient/);
  assert.match(page, /className="nav-badge live player-live-badge"[\s\S]*?<i aria-hidden \/>LIVE<\/button>/);
  assert.equal(/backdrop-filter|player-head-art/.test(css), false);
});

test("player profile: plain stat labels, aligned history columns, one header and horizontal role bars", async () => {
  const page = readFileSync(new URL("./PlayerPage.tsx", import.meta.url), "utf8");
  assert.equal(/\b(Swords|Crosshair|Wheat|Flame|Eye)\b/.test(page), false);
  const css = readFileSync(new URL("./PlayerPage.css", import.meta.url), "utf8");
  const tracks = [...css.matchAll(/--pm-cols: ([^;]+);/g)].map(m => m[1]);
  assert.equal(tracks.length, 3);
  assert.equal(tracks.some(t => /\bauto\b/.test(t)), false, "header and rows are separate grids, so no track may be auto");
  assert.match(tracks[0], / 186px /);
  for (const block of [".player-metrics {", ".player-history {", ".player-dossier {"]) {
    const rule = css.slice(css.indexOf(block), css.indexOf("}", css.indexOf(block)));
    assert.match(rule, /background: var\(--ui-surface-2\)/, block);
  }
  const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
  assert.match(main, /playerId == null && <PageHeader/);

  const game = (id, role, win) => ({ id, queue: "solo", championId: 103, createdAt: id, duration: 2176, win, kills: 1, deaths: 1, assists: 1,
    metrics: [2, 50, 7, 500, 1, 1], items: [], spells: [], keystone: 0, cs: 100, level: 10, role, placement: 0, players: [], opponent: null });
  const profile = { player: { riotId: "Example#TEST", icon: null, level: 30 }, region: null, solo: null, flex: null, live: true, source: null, fetchedAt: 0, message: null,
    games: [game(1, "mid", true), game(2, "mid", false), game(3, "jungle", true)] };
  const h = harness("./PlayerPage.tsx", "default", { full_app_player_profile: profile, full_app_player_live: { live: false, view: null, message: null } }, "visible", {
    globals: { setInterval: () => 0, clearInterval: () => {} },
    modules: { "./playerModel": playerModel, "./Dashboard": { queueLabels: { solo: "Solo/Duo" }, splitRiotId: liveGameModel.splitRiotId, titleCase: liveGameModel.titleCase } },
  });
  h.render({ riotId: "Example#TEST", snapshot: null, names: { 103: "Ahri" }, onBack() {}, onOpenMatch() {}, onOpenPlayer() {} });
  await h.flush();
  const bars = nodes(h.tree()).find(n => n.type?.name === "RoleBars");
  const items = nodes(bars.type(bars.props)).filter(n => n.type === "li");
  assert.deepEqual(items.map(li => textOf(li.props.children[0])), ["Mid", "Jungle", "Top", "Bot", "Support"]);
  assert.equal(items[0].props.children[1].props.children.props.style.width, `${100 * 2 / 3}%`);
  assert.deepEqual(items.map(li => textOf(li.props.children[2])), ["50%", "100%", "–", "–", "–"]);
  assert.equal(items[2].props.className, "is-empty");
  const row = nodes(h.tree()).find(n => n.type?.name === "MatchRow");
  const result = nodes(row.type(row.props)).find(n => n.props?.className === "player-match-result");
  assert.equal(textOf(result.props.children[0]), "Win36:16");
  assert.equal(textOf(result.props.children[1]), "Solo/Duo" + runeTypes.fmtAgo(1));
});

test("player profile champion filter shows ChampionIcon autocomplete, supports keyboard selection and clears cleanly", async () => {
  const game = (id, championId, queue, win) => ({ id, queue, championId, createdAt: id, duration: 1500, win, kills: 5, deaths: 2, assists: 7,
    metrics: [6, 50, 7, 500, 1, 1], items: [1001], spells: [], keystone: 0, cs: 180, level: 15, role: "mid", placement: 0, players: [], opponent: null });
  const games = [game(1, 103, "solo", true), game(2, 103, "solo", false), game(3, 145, "solo", true), game(4, 236, "flex", true)];
  const profile = { player: { riotId: "Example#TEST", icon: null, level: 30 }, region: "EUW", solo: null, flex: null, games, live: true, source: null, fetchedAt: 0, message: null };
  const opened = [];
  const h = harness("./PlayerPage.tsx", "default", { full_app_player_profile: profile, full_app_player_live: { live: false, view: null, message: null } }, "visible", {
    globals: { setInterval: () => 0, clearInterval: () => {} },
    modules: { "./playerModel": playerModel, "../runes/ChampionIcon": { ChampionIcon: "champion-icon" }, "./Dashboard": { queueLabels: { solo: "Solo/Duo", flex: "Flex" }, splitRiotId: liveGameModel.splitRiotId, titleCase: liveGameModel.titleCase } },
  });
  h.render({ riotId: "Example#TEST", snapshot: null, names: { 103: "Ahri", 145: "Kai'Sa", 236: "Lucian" }, onBack() {}, onOpenMatch: (g, r) => opened.push([g.id, r]), onOpenPlayer() {} });
  await h.flush();
  const combo = () => nodes(h.tree()).find(n => n.type === "input" && n.props?.role === "combobox");
  const options = () => nodes(h.tree()).filter(n => n.props?.role === "option");
  const shown = () => nodes(h.tree()).filter(n => n.type?.name === "MatchRow").map(n => n.props.game.championId);
  assert.equal(shown().length, 4);
  // Focusing opens the autocomplete list with ChampionIcon on every option.
  combo().props.onFocus();
  await h.flush();
  assert.equal(options().length, 3);
  assert.deepEqual(options().map(opt => nodes(opt).find(n => n.type === "champion-icon")?.props.id), [103, 145, 236]);
  assert.equal(textOf(options()[0]).includes("Ahri") && textOf(options()[0]).includes("2 games"), true);
  // ArrowDown moves selection, Escape dismisses.
  combo().props.onKeyDown({ key: "ArrowDown", preventDefault() {} });
  await h.flush();
  assert.equal(options()[1].props["aria-selected"], true);
  combo().props.onKeyDown({ key: "Escape", preventDefault() {} });
  await h.flush();
  assert.equal(options().length, 0);
  // Typing filters suggestions; Enter selects Kai'Sa and filters matches.
  combo().props.onChange({ target: { value: "kaisa" } });
  await h.flush();
  assert.equal(options().length, 1);
  assert.equal(textOf(options()[0]).includes("Kai'Sa"), true);
  combo().props.onKeyDown({ key: "Enter", preventDefault() {} });
  await h.flush();
  assert.deepEqual(shown(), [145]);
  assert.equal(options().length, 0);
  // Opening a match forwards the profile's region for the online fallback.
  const firstRow = nodes(h.tree()).find(n => n.type?.name === "MatchRow");
  firstRow.props.onOpen();
  assert.deepEqual(opened, [[3, "EUW"]]);
  // Clearing restores all matches.
  nodes(h.tree()).find(n => n.props?.className === "player-champ-clear").props.onClick();
  await h.flush();
  assert.equal(shown().length, 4);
  assert.equal(combo().props.value, "");
});

test("custom mods browse loads more pages and retries a failed next page", async () => {
  const mod = id => ({ id, slug: id, name: `Mod ${id}`, author: "A", category: null, champions: [], status: null, thumbnailUrl: null, downloadCount: 0, viewCount: 0, likeCount: 0, publishedAt: null, updatedAt: null, licence: null, pageUrl: "https://example.test", tags: [] });
  let page2Fails = true;
  const h = harness("./CustomModsPage.tsx", "CustomModsPage", {
    mods_list: { mods: [], regionBlocked: false, inGame: false, appliesNextGame: false, needsClose: false },
    get_champion_list: [],
    runeforge_list: ({ page }) => {
      if (page === 1) return { mods: [mod("one")], total: 2, page: 1, champions: [] };
      if (page2Fails) { page2Fails = false; throw new Error("offline"); }
      return { mods: [mod("two")], total: 2, page: 2, champions: [] };
    },
  }, "visible", { modules: {
    "./customModsModel": customModsModel,
    "./NearViewport": { NearViewport: "div" },
    "./ModGalleryDialog": { ModGalleryDialog: () => null },
    "./Picker": { Picker: () => null, ChampionPicker: () => null },
    "./ui/Tooltip": { Tooltip: "span" },
    "./ui/PageHeader": { PageHeader: "header" },
    "./ui/States": { EmptyState: "div", Notice: "notice", Skeleton: () => null },
    "./ui/DashboardEmpty": { MisoSprite: () => null },
    "./ui/dashboardEmptyModel": { MISO_SIT_CYCLE: [] },
    "@/components/icons/lucide": new Proxy({}, { get: (_, name) => String(name) }),
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/switch": { Switch: () => null },
    "../runes/ChampionIcon": { ChampionIcon: () => null },
  } });
  h.render({ ltkInstalled: true, ltkOutdated: false, ltkNeedsSetup: false, ltkInstalling: false, onInstallLtk() {}, koreanFont: false, onKoreanFont() {} });
  await h.flush();
  const header = nodes(h.tree()).find(n => n.props?.title === "Custom mods");
  nodes(header.props.actions).find(n => n.type === "button" && n.props.role === "tab" && textOf(n).startsWith("Browse")).props.onClick();
  await h.flush();
  button(h, "Load more").props.onClick();
  await h.flush();
  assert.equal(h.calls.filter(c => c.name === "runeforge_list").length, 2);
  const retry = button(h, "Retry");
  assert.ok(retry);
  retry.props.onClick();
  await h.flush();
  const pages = h.calls.filter(c => c.name === "runeforge_list").map(c => c.args.page);
  assert.deepEqual(pages, [1, 2, 2]);
  assert.equal(button(h, "Retry"), undefined);
  assert.equal(button(h, "Load more"), undefined);
});

test("reconnect waits for a LAN address and shares the manual QR open guard", async () => {
  const consume = [];
  let finish;
  const h = harness("../settings/RemoteSettings.tsx", "RemoteSettings", {
    create_lan_pairing_url: () => new Promise(resolve => { finish = resolve; }),
  });
  const props = { remote: { enabled: true, lanAddress: null }, transport: "lan", qrRequest: true,
    onConsumeQrRequest: () => consume.push(true) };
  h.render(props);
  for (const fn of h.timers.values()) fn();
  assert.equal(consume.length, 0);
  h.render({ ...props, remote: { enabled: true, lanAddress: "192.0.2.1" } });
  nodes(h.tree()).find(node => node.props?.className === "remote-qr-toggle").props.onClick();
  for (const fn of h.timers.values()) fn();
  assert.equal(consume.length, 1);
  assert.equal(h.calls.filter(call => call.name === "create_lan_pairing_url").length, 1);
  finish("http://192.0.2.1/pair");
  await h.flush();
  assert.ok(nodes(h.tree()).some(node => node.props?.id === "remote-qr-panel"));
});

test("rejected detection shows its error immediately in add and repair", async () => {
  const commands = { detect_account_identity: () => { throw new Error("Settings are locked."); } };
  const repair = harness("../accounts/RepairPanel.tsx", "RepairPanel", commands);
  repair.render({ account: { id: "fixture", name: "Example" } });
  await repair.flush();
  assert.match(textOf(repair.tree()), /Settings are locked/);
  const environment = { effects: false };
  const add = harness("../app/useAppController.ts", "useAppController", commands, "visible", environment);
  add.render();
  commands.get_state = add.tree().data;
  environment.effects = true;
  add.render();
  add.tree().navigate("add");
  add.render();
  add.tree().setAddStage("identify");
  await add.flush();
  assert.deepEqual(add.tree().detect, { phase: "failed", problem: "Settings are locked." });
});

test("pro builds restart on a session change and retry the failed page without clearing page one", async () => {
  const h = harness("../runes/RunesPanel.tsx", "RunesPanel");
  const calls = [];
  let oldResponse;
  let secondAttempts = 0;
  const props = { mode: "desktop", view: fixtureView("locked"), sessionKey: "first", championApi: {},
    onLoadBuild: async () => null, onLoadMatchup: async () => null,
    onLoadProBuilds: async (id, position, page) => {
      calls.push(page);
      if (calls.length === 1) return new Promise(resolve => { oldResponse = resolve; });
      if (page === 2 && secondAttempts++ === 0) throw new Error("Page failed.");
      return { page, hasMore: page === 1, matches: [{ matchId: "game-" + page }] };
    },
  };
  h.render(props);
  await h.flush();
  button(h, "Pro builds").props.onClick();
  await h.flush();
  h.render({ ...props, sessionKey: "second" });
  await h.flush();
  oldResponse({ page: 1, matches: [{ matchId: "superseded" }] });
  await h.flush();
  const list = () => nodes(h.tree()).find(node => node.props?.onLoadMore).props;
  assert.deepEqual(list().view.matches.map(match => match.matchId), ["game-1"]);
  list().onLoadMore();
  await h.flush();
  assert.equal(list().error, "Page failed.");
  assert.equal(list().view.matches.length, 1);
  list().onRetry();
  await h.flush();
  assert.deepEqual(calls, [1, 1, 2, 2]);
  assert.deepEqual(list().view.matches.map(match => match.matchId), ["game-1", "game-2"]);
});

test("a failed retry of unavailable pro builds shows the new error", () => {
  const h = harness("../runes/ProBuilds.tsx", "ProBuilds");
  const view = { unavailable: true, message: "Source is down.", matches: [] };
  const props = { view, loading: false, error: null, otp: false, active: null };
  h.render(props);
  assert.match(textOf(h.tree()), /Source is down/);
  h.render({ ...props, error: "You are offline." });
  assert.match(textOf(h.tree()), /You are offline/);
});
