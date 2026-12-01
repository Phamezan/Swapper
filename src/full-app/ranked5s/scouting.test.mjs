import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as buildLogic from "../buildLogic.ts";
import * as championsModel from "../championsModel.ts";
import * as draftModel from "./draft.ts";
import * as history from "./history.ts";
import * as likely from "./likely.ts";
import * as roles from "./roles.ts";
import { DAY, enemy, freeze, games } from "./fixtures.mjs";

/** Runs a real module with deterministic hooks; `render` calls it like React would. */
function load(file) {
  const slots = [];
  let cursor = 0;
  const changed = (a, b) => !a || a.some((value, i) => !Object.is(value, b[i]));
  const react = {
    useState(initial) { const i = cursor++; slots[i] ??= { value: initial }; return [slots[i].value, value => { slots[i].value = value; }]; },
    useRef(initial) { return react.useState({ current: initial })[0]; },
    useMemo(make, deps) { const i = cursor++; if (changed(slots[i]?.deps, deps)) slots[i] = { deps, value: make() }; return slots[i].value; },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "radix-ui": { HoverCard: { Root: "root", Trigger: "trigger", Portal: "portal", Content: "content" } },
    "../../runes/RankCrest": { RankCrest: "crest" }, "../buildLogic": buildLogic, "../championsModel": championsModel, "./draft": draftModel, "./history": history, "./likely": likely, "./roles": roles,
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  new Function("require", "exports", "window", outputText)(name => modules[name] ?? {}, exports, { innerWidth: 1920 });
  return { exports, render: call => { cursor = 0; return call(exports); } };
}
const nodes = tree => (Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === "object"
  ? [tree, ...nodes(typeof tree.type === "function" ? tree.type(tree.props) : tree.props?.children)] : []);

const at = Date.now() - DAY;
const team = freeze([
  enemy("a", [...games(8, "mid", 1, { at }), ...games(4, "adc", 2, { at })], { cellId: 0 }), enemy("b", games(8, "top", 3, { at }), { cellId: 1 }),
]);
const seat = (cellId, championId = 0, locked = false) => ({ cellId, championId, hoverId: 0, position: "", local: false, locked });
const draft = extra => freeze({ queueId: 710, allies: [], enemies: [seat(0), seat(1)], bans: [], turns: [], timer: null, ...extra });

test("the matrix ignores the draft: bans, hovers and locks change the odds but no cell", () => {
  const { render } = load("./useScouting.ts");
  const scout = { gameId: 1, enemies: team, sources: {} };
  const read = state => render(({ useScouting }) => useScouting({ draft: state, scout, roleLists: {}, role: "mid" }));
  const before = read(draft());
  const after = read(draft({ bans: [1, 3], enemies: [seat(0, 2, true), seat(1, 9)], turns: [{ id: 0, cellId: 5, ally: true, kind: "ban", championId: 1, completed: true, inProgress: false }] }));
  assert.equal(after.matrix, before.matrix, "the very same rows");
  assert.deepEqual(after.matrix.map(row => row.enemy.puuid), ["b", "a"]);
  assert.ok(Math.abs(after.matrix[1].shares.mid - 2 / 3) < 1e-9);
  assert.equal(after.matrix[1].champions.mid, 1, "a banned champion stays");
  assert.deepEqual([before.roles.a, after.roles.a], ["mid", "adc"], "the cards do follow the lock");
  assert.deepEqual(after.likely.at(-1).picked, true);
});

const flyout = () => {
  const { render } = load("./EnemyFlyout.tsx");
  const scouting = { pools: {}, matrix: [], gone: new Set() };
  const show = () => render(({ EnemyFlyout }) => EnemyFlyout({ enemy: team[0], scouting, names: new Map(), children: "button" }));
  const part = type => nodes(show()).find(node => node.type === type).props;
  // The trigger's own element, as React sets it.
  nodes(show()).find(node => node.type === "trigger").props.ref.current = { contains: target => target === "trigger" };
  return {
    open: () => part("root").open, hover: value => part("root").onOpenChange(value), click: () => part("trigger").onClick(), expanded: () => part("trigger")["aria-expanded"],
    escape: () => part("content").onEscapeKeyDown(), outside: target => { const event = { target, prevented: false, preventDefault() { this.prevented = true; } }; part("content").onPointerDownOutside(event); return event.prevented; },
  };
};

test("hover opens the flyout and leaving closes it", () => {
  const card = flyout();
  assert.equal(card.open(), false);
  card.hover(true);
  assert.equal(card.open(), true);
  card.hover(false);
  assert.equal(card.open(), false);
});

test("a click keeps the flyout open after the pointer leaves; the second click closes it, also while hovering", () => {
  const card = flyout();
  card.hover(true); card.click(); card.hover(false);
  assert.deepEqual([card.open(), card.expanded()], [true, true]);
  card.hover(true);
  assert.equal(card.outside("trigger"), true, "pressing the trigger leaves closing to the click");
  card.click();
  assert.deepEqual([card.open(), card.expanded()], [false, false]);
});

test("Escape and a click elsewhere close the flyout, hovered or kept", () => {
  for (const close of [card => card.escape(), card => card.outside("page")]) for (const kept of [true, false]) {
    const card = flyout();
    card.hover(true);
    if (kept) card.click();
    close(card);
    assert.equal(card.open(), false);
  }
});

test("a champion played in two roles stays two rows", () => {
  const { exports } = load("./EnemyFlyout.tsx");
  const both = enemy("z", [...games(3, "mid", 115), ...games(5, "adc", 115)]);
  const pools = { z: Object.fromEntries(championsModel.ROLES.map(role => [role, history.playedThere(both, role)])) };
  assert.deepEqual(exports.mostPlayed({ pools }, both).map(row => [row.championId, row.role, row.games]), [[115, "adc", 5], [115, "mid", 3]]);
});

test("the flyout shows the house crest for every tier, also unranked and Master and above, and icons named by role", () => {
  for (const [solo, crest] of [[null, "all"], ["IRON", "iron"], ["MASTER", "master"], ["GRANDMASTER", "grandmaster"], ["CHALLENGER", "challenger"]]) {
    const player = { ...team[0], solo: solo && { tier: solo, division: "I", lp: 10 } };
    const { render } = load("./EnemyFlyout.tsx");
    const pools = { a: { mid: history.playedThere(player, "mid") } };
    const all = nodes(render(({ EnemyFlyout }) => EnemyFlyout({ enemy: player, scouting: { pools, matrix: [], gone: new Set() }, names: new Map(), children: "button" })));
    assert.equal(all.find(node => node.type === "crest").props.tier, crest);
    assert.ok(all.some(node => node.props?.role === "img" && node.props["aria-label"] === "Mid"));
  }
});
