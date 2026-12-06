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
    useLayoutEffect() {}, memo: component => component,
    useMemo(make, deps) { const i = cursor++; if (changed(slots[i]?.deps, deps)) slots[i] = { deps, value: make() }; return slots[i].value; },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "radix-ui": { HoverCard: { Root: "root", Trigger: "trigger", Portal: "portal", Content: "content" } },
    "../ui/Tooltip": { Tooltip: "tooltip" }, "../../runes/RankCrest": { RankCrest: "crest" }, "./EnemyFlyout": { EnemyFlyout: "enemy flyout", RoleFlyout: "role flyout" }, "../buildLogic": buildLogic, "../championsModel": championsModel, "./draft": draftModel, "./history": history, "./likely": likely, "./roles": roles,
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
  assert.deepEqual([before.likely, after.likely].map(rows => rows.map(row => row.championId).sort()), [[1, 2, 3], []], "a lock removes the champion and its player");
});

test("the list says why it is empty: all five locked, or no champions yet", () => {
  const five = open => draft({ enemies: [0, 1, 2, 3, 4].map(cellId => seat(cellId, cellId + 20, cellId !== open)) });
  const { render } = load("./useScouting.ts");
  const scout = { gameId: 1, enemies: [...team, enemy("c", games(3, "jungle", 7, { at }), { cellId: 9 })], sources: {} };
  const read = state => render(({ useScouting }) => useScouting({ draft: state, scout, roleLists: {}, role: "mid" }));
  const before = read(five(4));
  assert.equal(before.allLocked, false);
  assert.ok(before.likely.some(row => row.championId === 7));
  const done = read(five());
  assert.deepEqual([done.allLocked, done.likely], [true, []], "also with a player whose seat is unknown");
  const list = load("./LikelyPicks.tsx");
  const note = allLocked => nodes(list.render(({ LikelyPicks }) => LikelyPicks({ scouting: { likely: [], allLocked, allyHovers: new Set() }, names: new Map(), busy: false, onSelect() {} }))).find(node => node.type === "p").props.children;
  assert.deepEqual([note(true), note(false)], ["All five enemies locked in", "Waiting for the enemies' champions"]);
});

test("only a champion your team hovers wears the Team hover tag, read out once", () => {
  const row = championId => ({ championId, chance: .5, winRate: null, games: 0, contributors: [] });
  const { render } = load("./LikelyPicks.tsx");
  const rows = nodes(render(({ LikelyPicks }) => LikelyPicks({ scouting: { likely: [row(1), row(2)], enemies: [], allyHovers: new Set([1]) }, names: new Map([[1, "Ahri"], [2, "Zed"]]), banTurn: 0, busy: false, onSelect() {} }))).filter(node => node.type === "button");
  const tags = rows.map(button => nodes(button).filter(node => node.props?.className === "r5-own-tag").map(({ props }) => [props.children, props["aria-hidden"]]));
  assert.deepEqual(tags, [[["Team hover", "true"]], []]);
  assert.deepEqual(rows.map(({ props }) => [props["aria-label"].split("your team's hover").length - 1, props["aria-disabled"]]), [[1, true], [0, false]]);
});

test("only the strongest player's picks carry the brass class, also when your team hovers one", () => {
  const row = (championId, strong) => ({ championId, strong, chance: .5, winRate: null, games: 0, contributors: [] });
  const { render } = load("./LikelyPicks.tsx");
  const rows = nodes(render(({ LikelyPicks }) => LikelyPicks({ scouting: { likely: [row(1, true), row(2, true), row(3, false)], enemies: [], allyHovers: new Set([2]) }, names: new Map(), busy: false, onSelect() {} }))).filter(node => node.type === "button");
  assert.deepEqual(rows.map(({ props }) => props.className), ["r5-pick is-strong", "r5-pick is-own is-strong", "r5-pick"]);
  assert.deepEqual(rows.map(button => nodes(button).some(node => node.type === "tooltip" && node.props.label === "Strongest player")), [true, true, false]);
  assert.deepEqual(rows.map(button => nodes(button).some(node => node.props?.className === "r5-own-tag")), [false, true, false]);
});

const flyout = kind => {
  const { render } = load("./EnemyFlyout.tsx");
  const scouting = { pools: {}, matrix: [], gone: new Set() };
  const show = () => render(exports => exports[kind]({ enemy: team[0], role: "mid", share: 0.5, scouting, names: new Map(), children: "button" }));
  const part = type => nodes(show()).find(node => node.type === type).props;
  // The trigger's own element, as React sets it.
  nodes(show()).find(node => node.type === "trigger").props.ref.current = { contains: target => target === "trigger" };
  return {
    open: () => part("root").open, hover: value => part("root").onOpenChange(value), click: () => part("trigger").onClick(), expanded: () => part("trigger")["aria-expanded"],
    key: key => { const event = { key, prevented: false, preventDefault() { this.prevented = true; } }; part("trigger").onKeyDown(event); return event.prevented; },
    scroller: () => part("content").ref,
    escape: () => part("content").onEscapeKeyDown(), outside: target => { const event = { target, prevented: false, preventDefault() { this.prevented = true; } }; part("content").onPointerDownOutside(event); return event.prevented; },
  };
};

for (const kind of ["EnemyFlyout", "RoleFlyout"]) {
test(`${kind}: hover opens the flyout and leaving closes it`, () => {
  const card = flyout(kind);
  assert.equal(card.open(), false);
  card.hover(true);
  assert.equal(card.open(), true);
  card.hover(false);
  assert.equal(card.open(), false);
});

test(`${kind}: a click keeps the flyout open after the pointer leaves; the second click closes it, also while hovering`, () => {
  const card = flyout(kind);
  card.hover(true); card.click(); card.hover(false);
  assert.deepEqual([card.open(), card.expanded()], [true, true]);
  card.hover(true);
  assert.equal(card.outside("trigger"), true, "pressing the trigger leaves closing to the click");
  card.click();
  assert.deepEqual([card.open(), card.expanded()], [false, false]);
});

test(`${kind}: Escape and a click elsewhere close the flyout, hovered or kept`, () => {
  for (const close of [card => card.escape(), card => card.outside("page")]) for (const kept of [true, false]) {
    const card = flyout(kind);
    card.hover(true);
    if (kept) card.click();
    close(card);
    assert.equal(card.open(), false);
  }
});

test(`${kind}: the arrow keys scroll the open flyout, other keys pass`, () => {
  const card = flyout(kind);
  assert.equal(card.key("ArrowDown"), false, "nothing to scroll yet");
  const scrolled = [];
  card.scroller().current = { scrollBy: (x, y) => scrolled.push(y) };
  assert.deepEqual([card.key("ArrowDown"), card.key("ArrowUp"), card.key("Enter")], [true, true, false]);
  assert.deepEqual(scrolled, [60, -60]);
});
}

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

test("the enemy flyout shows Solo and Flex separately", () => {
  const player = { ...team[0], solo: { tier: "EMERALD", division: "IV", lp: 84 }, flex: { tier: "DIAMOND", division: "II", lp: 14 } };
  const { render } = load("./EnemyFlyout.tsx");
  const all = nodes(render(({ EnemyFlyout }) => EnemyFlyout({ enemy: player, scouting: { pools: {}, matrix: [], gone: new Set() }, names: new Map(), children: "button" })));
  assert.deepEqual(all.filter(node => node.type === "crest").map(node => node.props.tier), ["emerald", "diamond"]);
  assert.deepEqual(all.filter(node => node.type === "small").map(node => node.props.children), ["Solo/Duo", "Flex"]);
});

const longPool = enemy("long", [
  ...games(3, "mid", 10, { win: false }), ...games(5, "mid", 20), ...games(9, "top", 30), ...Array.from({ length: 12 }, (_, i) => games(1, "mid", 40 + i)).flat(),
]);
const pools = { long: Object.fromEntries(championsModel.ROLES.map(role => [role, history.playedThere(longPool, role)])) };

test("a cell lists every champion of that role, most played first, the gone ones dimmed", () => {
  const { render } = load("./EnemyFlyout.tsx");
  const names = new Map([[10, "Ten"], [20, "Twenty"]]);
  const all = nodes(render(({ RoleFlyout }) => RoleFlyout({ enemy: longPool, role: "mid", share: 0.4, scouting: { pools, matrix: [], gone: new Set([10]) }, names, children: "button" })).props.content);
  const rows = all.filter(node => node.type === "li");
  const text = node => nodes(node).flatMap(({ props }) => [props?.children].flat()).filter(value => typeof value === "string" || typeof value === "number").join(" ");
  assert.equal(rows.length, 14, "all of them, none from another role");
  assert.match(text(rows[0]), /Twenty .*5 +games 100%/);
  assert.match(text(rows[1]), /Ten .*3 +games 0%/);
  assert.deepEqual(rows.map(row => row.props.className === "is-gone"), rows.map((_, i) => i === 1));
  assert.ok(all.some(node => node.props?.role === "img" && node.props["aria-label"] === "Mid"));
  assert.ok(all.some(node => node.props?.className === "r5-fly-role" && node.props.children.includes("40%")));
});

test("the matrix shows the played roles only, most played first, and no earlier games", () => {
  const { exports } = load("./RoleMatrix.tsx");
  const none = { top: 0, jungle: 0, mid: 0, adc: 0, support: 0 };
  const player = { ...longPool, met: [{ championId: 10, role: "mid", youWon: true, at, queue: "ranked5s" }] };
  const show = shares => nodes(exports.RoleMatrix({ scouting: { pools, matrix: [{ enemy: player, shares: { ...none, ...shares }, champions: { ...none, mid: 20 }, main: "mid" }], gone: new Set() }, names: new Map() }));
  const all = show({ top: 0.25, mid: 0.75 });
  const open = all.filter(node => node.type === "role flyout").map(({ props }) => [props.role, props.share, props.children.type]);
  assert.deepEqual(open, [["mid", 0.75, "button"], ["top", 0.25, "button"]]);
  assert.ok(!all.some(node => ["r5-none", "r5-met"].includes(node.props?.className) || node.type === "tooltip"));
  assert.equal(nodes(all.find(node => node.type === "enemy flyout").props.children).find(node => node.type === "crest").props.tier, "all", "the crest beside the rank");
  const empty = show({});
  assert.ok(!empty.some(node => node.type === "role flyout"));
  assert.equal(empty.find(node => node.props?.className === "r5-none").props.children, "No role history");
});

test("the hero, full-height slices and stacked pairs follow the number of played roles", () => {
  const { exports } = load("./RoleMatrix.tsx");
  const order = ["mid", "top", "adc", "jungle", "support"], dealt = [.4, .25, .2, .1, .05];
  const deal = (count, values) => Object.fromEntries(order.map((role, i) => [role, i < count ? values[i] : 0]));
  const show = count => nodes(exports.RoleMatrix({ scouting: { pools: {}, matrix: [{ enemy: enemy("slices"), shares: deal(count, dealt), champions: deal(count, [10, 11, 12, 13, 14]), main: "mid" }], gone: new Set() }, names: new Map([[10, "Ten"], [11, "Eleven"]]) }));
  const layouts = [[], ["is-hero"], ["is-hero", "is-tall"], ["is-hero", "is-tall", "is-tall"], ["is-hero", "is-tall", "is-stacked", "is-stacked"], ["is-hero", "is-stacked", "is-stacked", "is-stacked", "is-stacked"]];
  const pairs = [[], [], [], [], [["adc", "jungle"]], [["top", "adc"], ["jungle", "support"]]];
  const labels = ["Mid 40%, Ten", "Top 25%, Eleven", "Bot 20%", "Jungle 10%", "Support 5%"].map(label => `Example slices ${label}`);
  const rolesIn = all => all.filter(node => node.type === "role flyout").map(({ props }) => props.role);
  for (const [count, kinds] of layouts.entries()) {
    const all = show(count);
    const cells = all.filter(node => node.props?.className?.startsWith("r5-cell "));
    assert.deepEqual(cells.map(({ props }) => props.className), kinds.map(kind => `r5-cell ${kind}`));
    assert.deepEqual(rolesIn(all), order.slice(0, count));
    assert.deepEqual(all.filter(node => node.props?.className === "r5-pair").map(pair => rolesIn(nodes(pair))), pairs[count]);
    assert.equal(all.filter(node => node.type === "u").length, count ? 1 : 0, "one share bar, in the hero");
    assert.equal(all.filter(node => node.props?.className === "r5-cell-art").length, count);
    assert.equal(all.some(node => node.props?.className === "r5-none"), count === 0);
    assert.equal(all.find(node => node.props?.role === "group").props["aria-label"], "Example slices");
    assert.deepEqual(cells.map(({ props }) => props["aria-label"]), labels.slice(0, count));
  }
});

test("a role without a champion shows no art", () => {
  const { exports } = load("./RoleMatrix.tsx");
  const none = { top: 0, jungle: 0, mid: 0, adc: 0, support: 0 };
  const all = nodes(exports.RoleMatrix({ scouting: { pools: {}, matrix: [{ enemy: enemy("bare"), shares: { ...none, mid: 1 }, champions: none, main: "mid" }], gone: new Set() }, names: new Map() }));
  assert.ok(!all.some(node => node.props?.className === "r5-cell-art"));
  assert.equal(all.find(node => node.props?.className === "r5-cell is-hero").props["aria-label"], "Example bare Mid 100%");
});

test("the flyout's earlier games say champion, result, date and queue in a tooltip, without letters", () => {
  const { render } = load("./EnemyFlyout.tsx");
  const day = new Date(2026, 10, 29).getTime();
  const player = { ...team[0], met: [{ championId: 61, role: "mid", youWon: false, at: day, queue: "ranked5s" }, { championId: 7, role: "", youWon: true, at: day, queue: "flex" }] };
  const all = nodes(render(({ EnemyFlyout }) => EnemyFlyout({ enemy: player, scouting: { pools: {}, matrix: [], gone: new Set() }, names: new Map([[61, "Orianna"]]), children: "button" })).props.content);
  const tips = all.filter(node => node.type === "tooltip");
  const labels = ["Orianna mid, you lost, Nov 29, Ranked 5s", "Champion, you won, Nov 29, Flex"];
  assert.deepEqual(tips.map(({ props }) => props.label), labels);
  assert.deepEqual(tips.map(({ props: { children: { props } } }) => [props["aria-label"], props.tabIndex, props.className]), [[labels[0], 0, "is-loss"], [labels[1], 0, "is-win"]]);
  assert.ok(!all.some(({ props }) => [props?.children].flat().some(child => child === "W" || child === "L")));
});
