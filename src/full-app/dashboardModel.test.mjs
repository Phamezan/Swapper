import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as dashboardModel from "./dashboardModel.ts";
import { defaultQueue, deltaText, formPortraitWidth, gaugeArc, gaugePoint, ladderScore, lpGraph, meter, newestFirst, savedStatsNotice, smoothPath, playTime, rankProgress, supportVision, tiles, tierLabel, today, tone, visionGap, wholePortraits } from "./dashboardModel.ts";

function loadLpGraph() {
  const { outputText } = ts.transpileModule(readFileSync(new URL("./LpGraph.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const modules = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    // A marker element, so the markup shows where real crests render.
    "../runes/RankCrest": { RankCrest: ({ tier, mode }) => React.createElement("i", { className: "rank-crest", "data-tier": tier, "data-mode": mode }) },
    "./buildLogic": { crestForTier: tier => tier.toLowerCase() },
    "./dashboardModel": dashboardModel,
    "./ui/Tooltip": { Tooltip: ({ children }) => children },
    "./lp-graph.css": {},
  };
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected LP graph import: ${name}`);
    return modules[name];
  }, exports);
  return exports.LpGraph;
}

test("the LP graph renders rank rungs with real crests, the journey, the beacon and an accessible tooltip", () => {
  const LpGraph = loadLpGraph();
  const now = new Date(2026, 11, 6, 12).getTime();
  const render = (history, props = {}) => renderToStaticMarkup(React.createElement(LpGraph, { graph: lpGraph(history, now, 400, 210), ...props }));
  const point = (hoursAgo, tier, division, lp, games) => ({ at: now - hoursAgo * 36e5, tier, division, lp, wins: 10 + games, losses: 10 });
  const guides = markup => [...markup.matchAll(/class="lp-graph-guide([^"]*)"[^>]*><i>(.*?)<\/i><\/span>/g)]
    .map(([, kind, inner]) => [inner.replace(/<[^>]+>/g, ""), inner.match(/data-tier="(\w+)"/)?.[1] ?? null, kind.includes("is-gate")]);

  const division = render([point(3, "DIAMOND", "I", 46, 0), point(2, "DIAMOND", "I", 68, 1), point(1, "DIAMOND", "I", 91, 2)]);
  assert.deepEqual(guides(division), [["D1 0 LP", "diamond", false], ["50 LP", null, false], ["Master", "master", true]]);
  assert.ok(!/class="rank-crest" data-tier="w+" data-mode="(?!desktop)/.test(division), "every crest is the desktop RankCrest");
  const gradient = division.match(/<linearGradient[^>]*>(.*?)<\/linearGradient>/)[1];
  assert.match(gradient, /stop-color:var\(--ui-tier-diamond\)/, "the first gradient is the tier gradient");
  const journey = division.slice(division.indexOf('<div class="lp-graph-journey">'), division.indexOf('<div class="lp-graph-well"'));
  const journeyText = journey.replace(/<[^>]+>/g, "");
  assert.match(journeyText, /Now.*Diamond I 91 LP.*\+45 LP since start/);
  assert.match(journeyText, /Start .*Diamond I 46 LP/);
  assert.match(journeyText, /Next 9 LP away.*Master/);
  assert.match(journey, /class="lp-graph-stop"[^>]*>.*?data-tier="diamond"/, "the journey shows the diamond start crest");
  assert.equal(division.includes("lp-graph-link"), false, "the header has no connector rules that force ranks to truncate");
  assert.match(division, /class="lp-graph-guide is-major is-gate"[^>]*><i><i class="rank-crest" data-tier="master"[^>]*><\/i><span>Master<\/span><\/i>/);
  const peak = division.slice(division.indexOf('<span class="lp-graph-peak">'));
  assert.match(peak.replace(/<[^>]+>/g, ""), /^Peak\s+DIAMOND\s+Diamond I\s+91 LP/);
  assert.match(peak, /class="rank-crest" data-tier="diamond"/, "the peak shows the diamond crest");
  assert.match(division, /class="lp-graph-beacon"[^>]*><i class="rank-crest" data-tier="diamond"/);
  assert.match(division, /class="lp-graph-plot" tabindex="0" role="group"/);
  assert.match(division, /class="lp-graph-tip" role="status" aria-atomic="true" hidden=""/);
  assert.match(division, /class="lp-graph-deltas"[^>]*><span class="up"[^>]*>\+22<\/span><span class="up"[^>]*>\+23<\/span>/);
  assert.equal(division.match(/Last 30d/g).length, 1, "Last 30d appears once, in the gains");
  assert.match(division, /class="lp-graph-gains".*Last 7d/);

  // Platinum to Diamond: three ordered tier colors, tier medallions on the curve, rungs with crests.
  const climb = render([point(60, "PLATINUM", "I", 50, 0), point(40, "EMERALD", "III", 30, 4), point(20, "EMERALD", "I", 60, 8), point(1, "DIAMOND", "IV", 40, 12)]);
  const stops = [...climb.match(/<linearGradient[^>]*>(.*?)<\/linearGradient>/)[1].matchAll(/offset="([\d.]+)" style="stop-color:var\(--ui-tier-(\w+)\)"/g)]
    .map(([, offset, tier]) => [+offset, tier]);
  assert.deepEqual([...new Set(stops.map(([, tier]) => tier))], ["diamond", "emerald", "platinum"]);
  assert.ok(stops.every(([offset], i) => !i || offset >= stops[i - 1][0]), "gradient stops are ordered");
  assert.ok(guides(climb).filter(([, tier]) => tier).length >= 2);
  assert.match(climb, /class="lp-graph-medal"[^>]*><i class="rank-crest" data-tier="emerald"/);

  // Apex: plain LP rungs, the floor rung carries the recorded tier's crest, no promotion gate.
  const apex = render([point(3, "MASTER", "", 140, 0), point(1, "GRANDMASTER", "", 380, 5)]);
  assert.deepEqual(guides(apex).map(([label]) => label), ["100 LP", "200 LP", "300 LP", "400 LP"]);
  assert.deepEqual(guides(apex).filter(([, tier]) => tier).map(([, tier]) => tier), ["master"]);
  assert.ok(!apex.includes("lp-graph-gate"));
  assert.match(apex, /Apex ladder/);
});

test("saved LP stats label the graph endpoint Last saved instead of Now", () => {
  const LpGraph = loadLpGraph();
  const now = new Date(2026, 11, 6, 12).getTime();
  const history = [2, 1].map((hoursAgo, i) => ({ at: now - hoursAgo * 36e5, tier: "DIAMOND", division: "I", lp: 40 + i * 20, wins: 10 + i, losses: 10 }));
  const markup = renderToStaticMarkup(React.createElement(LpGraph, { graph: lpGraph(history, now, 400, 210), stale: true }));
  assert.match(markup, /<small>Last saved<\/small>/);
  assert.equal(markup.includes("<small>Now</small>"), false);
  assert.match(markup, /<small><span>Start<\/span>/, "the start date stays");
});

test("saved stats notice names League offline only when the cause is known", () => {
  const fetchedAt = Date.now() - 2 * 36e5;
  assert.equal(savedStatsNotice(false, fetchedAt, true), null);
  assert.equal(savedStatsNotice(true, fetchedAt, true), "League offline. Showing stats saved 2h ago");
  assert.equal(savedStatsNotice(true, fetchedAt, false), "Showing stats saved 2h ago");
});

test("only whole form portraits fit in the performance strip", () => {
  assert.equal(wholePortraits(0), 1);
  assert.equal(wholePortraits(52), 1);
  assert.equal(wholePortraits(53), 2);
  assert.equal(wholePortraits(20 * 24 + 19 * 5), 20);
  assert.equal(wholePortraits(20 * 24 + 19 * 5 - 1), 19);
  assert.equal(formPortraitWidth(1), 30);
  assert.equal(formPortraitWidth(9), 262);
  assert.equal(formPortraitWidth(20), 581);
});

test("tiles carry the per-game series in the given order", () => {
  const games = [game({ cs: 100 }), game({ cs: 200 }), game({ cs: 300 })];
  assert.deepEqual(tiles(games, {}, "Diamond", () => "x")[1].series, [100, 200, 300]);
});

test("supports read vision instead of CS, other roles keep CS", () => {
  const support = { role: "support", duration: 1860, metrics: [null, null, null, null, null, 2.0] };
  assert.deepEqual(supportVision(support), { total: 62, perMin: 2.0 });
  assert.equal(supportVision({ ...support, role: "mid" }), null);
  assert.equal(supportVision({ ...support, metrics: [null, null, null, null, null, null] }), null);
  assert.equal(supportVision({ ...support, duration: 0 }), null);
  assert.equal(visionGap(support, { vision: 47 }), 15);
  assert.equal(visionGap(support, { vision: 0 }), null, "u.gg games carry no opponent vision");
  assert.equal(visionGap({ ...support, role: "adc" }, { vision: 47 }), null);
});

test("meter is signed, full at ±100% and clamped", () => {
  assert.equal(meter(150, 100), 0.5);
  assert.equal(meter(50, 100), -0.5);
  assert.equal(meter(300, 100), 1);
  assert.equal(meter(5, 0), 0);
});

const line = (over = {}) => ({ championId: 1, riotId: "", me: false, ally: true, role: "mid", kills: 2, deaths: 2, assists: 2, cs: 150, damage: 10000, gold: 0, vision: 10, items: [], ...over });
function game({ win = true, deaths = 3, cs = 200, oppCs = 150, champion = 103, queue = "solo", opponent = 7, kills = 5, assists = 5 } = {}) {
  const players = [line({ me: true, championId: champion, kills, deaths, assists, cs, damage: 20000 })];
  for (let i = 0; i < 4; i++) players.push(line({ role: ["top", "jungle", "adc", "support"][i] }));
  for (let i = 0; i < 5; i++) players.push(line({ ally: false, role: ["top", "jungle", "mid", "adc", "support"][i], cs: i === 2 ? oppCs : 150 }));
  return { id: Math.random(), queue, championId: champion, createdAt: 0, duration: 1800, win, kills, deaths, assists,
    metrics: [], items: [], spells: [], keystone: 0, cs, level: 18, role: "mid", placement: 0, players, opponent };
}
const names = id => ({ 103: "Ahri", 238: "Zed" })[id] ?? "?";

test("Solo/Duo is the default once five Solo games exist", () => {
  assert.equal(defaultQueue([game(), game(), game(), game()]), "all");
  assert.equal(defaultQueue([game(), game(), game(), game(), game()]), "solo");
});

test("tiles compare with the champion benchmark, else the lane opponent, else nothing", () => {
  const games = [game(), game(), game(), game()];
  const bench = { "103|mid": { kills: 5, deaths: 5, assists: 5, damage: 18000, gold: 0, cs: 180, games: 9000 } };
  const [kda, cs, damage, kp] = tiles(games, bench, "Diamond", names);
  assert.equal(kda.value, 10 / 3);
  assert.deepEqual([kda.versus.label, kda.versus.value], ["Ahri Diamond", 2]);
  assert.equal(cs.versus.delta, 20);
  assert.equal(damage.versus.games, 4);
  // KP has no benchmark: own team kills are 5 + 4*2 = 13, yours 10 → 76.9% vs 4/(5*2)=40%.
  assert.equal(kp.versus.label, "lane opp.");
  assert.equal(Math.round(kp.value), 77);
  // Without benchmarks CS falls back to the lane opponent; with too few games there is no comparison.
  assert.equal(tiles(games, {}, "Diamond", names)[1].versus.label, "lane opp.");
  assert.equal(tiles(games.slice(0, 3), bench, "Diamond", names)[1].versus, null);
  const ambiguous = games.map(g => ({ ...g, opponent: null }));
  assert.equal(tiles(ambiguous, {}, "Diamond", names)[1].versus, null);
});

test("values within 5% of their reference read as even", () => {
  assert.equal(tone(4.17, 2.72), "up");
  assert.equal(tone(2.8, 2.72), "even");
  assert.equal(tone(2.5, 2.72), "down");
});

test("tier labels match the benchmark brackets", () => {
  assert.equal(tierLabel("DIAMOND"), "Diamond");
  assert.equal(tierLabel("GRANDMASTER"), "Master+");
  assert.equal(tierLabel(undefined), "all ranks");
});

const NOW = new Date(2026, 5, 10, 21, 0).getTime();
const hour = h => new Date(2026, 5, 10, h).getTime();
const played = (h, extra = {}) => ({ ...game(), createdAt: hour(h), duration: 1800, ...extra });
const rank = (tier, division, lp) => ({ tier, division, lp, wins: 0, losses: 0 });
const rec = (h, tier, division, lp) => ({ at: hour(h), tier, division, lp, wins: 0, losses: 0 });

test("today counts the games since local midnight", () => {
  const result = today([played(19), played(18, { win: false }), played(17), { ...played(0), createdAt: new Date(2026, 5, 9, 23).getTime() }], NOW);
  assert.deepEqual([result.games, result.wins, result.losses, result.seconds], [3, 2, 1, 5400]);
  assert.equal(result.since, hour(17));
  assert.deepEqual(today([], NOW), { games: 0, wins: 0, losses: 0, lp: null, seconds: 0, since: null });
  assert.equal(playTime(6720), "1h 52m");
  assert.equal(playTime(2640), "44m");
});

test("today's LP is the ladder change since the last record before the first game", () => {
  const games = [played(19, { win: false }), played(18, { win: false }), played(17, { win: false })];
  // 1-3 style day: unrecorded per-game LP no longer matters, only the ladder.
  const history = [rec(9, "GOLD", "II", 50), rec(16, "GOLD", "II", 60), rec(18, "GOLD", "II", 42), rec(20, "GOLD", "II", 30)];
  assert.equal(today(games, NOW, rank("GOLD", "II", 30), history).lp, -30);
  // Promotion Diamond IV 90 -> Diamond III 10, demotion the other way.
  assert.equal(today(games, NOW, rank("DIAMOND", "III", 10), [rec(16, "DIAMOND", "IV", 90)]).lp, 20);
  assert.equal(today(games, NOW, rank("DIAMOND", "IV", 90), [rec(16, "DIAMOND", "III", 10)]).lp, -20);
  // Apex LP is not capped: Master 0 -> Grandmaster 340 is +340.
  assert.equal(today(games, NOW, rank("GRANDMASTER", "", 340), [rec(16, "MASTER", "", 0)]).lp, 340);
  assert.equal(today(games, NOW, rank("MASTER", "", 80), [rec(16, "DIAMOND", "I", 70)]).lp, 110);
  // The live rank wins over a newer-looking record.
  assert.equal(today(games, NOW, rank("GOLD", "II", 70), history).lp, 10);
});

test("today's LP is a dash without a baseline, a rank or a ranked game", () => {
  const solo = [played(19)];
  assert.equal(today(solo, NOW, rank("GOLD", "II", 30), []).lp, null);
  assert.equal(today(solo, NOW, rank("GOLD", "II", 30), [{ ...rec(9, "GOLD", "II", 50), at: hour(18) - 36e5 * 40 }]).lp, -20);
  assert.equal(today(solo, NOW, null, [rec(9, "GOLD", "II", 50)]).lp, null);
  assert.equal(today([played(19, { queue: "normal" })], NOW, rank("GOLD", "II", 30), [rec(9, "GOLD", "II", 50)]).lp, null);
  // Only a record from today, after the first game, still serves as the baseline.
  assert.equal(today(solo, NOW, rank("GOLD", "II", 30), [rec(20, "GOLD", "II", 50)]).lp, -20);
});

test("rank progress counts LP to the next division and skips apex tiers", () => {
  assert.deepEqual(rankProgress({ tier: "EMERALD", division: "II", lp: 64, wins: 0, losses: 0 }), { lp: 64, next: "Emerald I", toNext: 36, nextTier: "EMERALD", nextDivision: "I" });
  assert.equal(rankProgress({ tier: "EMERALD", division: "I", lp: 10, wins: 0, losses: 0 }).next, "Diamond IV");
  assert.deepEqual(rankProgress({ tier: "EMERALD", division: "I", lp: 10, wins: 0, losses: 0 }).nextTier, "DIAMOND");
  const master = rankProgress({ tier: "DIAMOND", division: "I", lp: 10, wins: 0, losses: 0 });
  assert.deepEqual([master.next, master.nextTier, master.nextDivision], ["Master", "MASTER", ""]);
  assert.deepEqual(rankProgress({ tier: "MASTER", division: "", lp: 120, wins: 0, losses: 0 }), { lp: 120, next: null, toNext: null, nextTier: null, nextDivision: null });
  assert.equal(ladderScore({ tier: "GOLD", division: "I", lp: 90 }), 3 * 400 + 300 + 90);
});

test("rank gauge runs 270 degrees clockwise from bottom left over the top to bottom right", () => {
  assert.deepEqual(gaugePoint(0), { x: 39.19, y: 160.81 });
  assert.deepEqual(gaugePoint(.5), { x: 100, y: 14 });
  assert.deepEqual(gaugePoint(1), { x: 160.81, y: 160.81 });
  assert.deepEqual(gaugePoint(1.4), gaugePoint(1));
  assert.equal(gaugeArc(0, 1), "M39.19 160.81A86 86 0 1 1 160.81 160.81");
  assert.equal(gaugeArc(0, .5), "M39.19 160.81A86 86 0 0 1 100 14");
});

test("the LP graph covers 30 days, frames the line with rank rungs and sums gains", () => {
  const DAY = 864e5, now = 100 * DAY;
  const point = (daysAgo, tier, division, lp, games = 0) => ({ at: now - daysAgo * DAY, tier, division, lp, wins: games, losses: 0 });
  assert.equal(lpGraph(undefined, now, 100, 50), null);
  assert.equal(lpGraph([point(1, "GOLD", "II", 10)], now, 100, 50), null);
  const history = [point(40, "GOLD", "IV", 0), point(20, "GOLD", "II", 90, 10), point(5, "GOLD", "I", 12, 13), point(0, "PLATINUM", "IV", 40, 16)];
  const graph = lpGraph(history, now, 100, 50);
  assert.deepEqual(graph.points.map(p => p.games), [0, 3, 3]);
  assert.ok(graph.path.startsWith(`M${graph.points[0].x.toFixed(1)},`));
  // Gold II 90 to Platinum IV 40: a rung per division touched, crests on each, and Platinum III as the promotion gate.
  assert.deepEqual(graph.guides.map(g => [g.label, g.tier, g.major, g.gate]),
    [["G2", "GOLD", false, false], ["G1", "GOLD", false, false], ["P4", "PLATINUM", true, false], ["P3", "PLATINUM", false, true]]);
  assert.deepEqual(graph.gate && [graph.gate.name, graph.gate.toGo], ["Platinum III", 60]);
  // Emerald I that never reached Diamond: Diamond IV only appears as the gate above it.
  const below = lpGraph([point(2, "EMERALD", "II", 40), point(1, "EMERALD", "I", 88)], now, 100, 50);
  assert.deepEqual(below.guides.map(g => [g.label, g.gate]), [["E2", false], ["E1", false], ["D4", true]]);
  assert.deepEqual(graph.tiers.map(t => t.tier), ["PLATINUM", "GOLD"]);
  assert.equal(graph.month, ladderScore(history[3]) - ladderScore(history[0]), "the 30-day gain starts from the point before the window");
  assert.equal(graph.week, 1640 - 1490);
  assert.equal(graph.peak, history[3]);
  // Only points from the last week: nothing earlier to compare the week with.
  assert.equal(lpGraph(history.slice(2), now, 100, 50).week, 128);
  const apex = lpGraph([point(2, "MASTER", "", 50), point(1, "MASTER", "", 250)], now, 100, 50);
  assert.deepEqual(apex.guides[0], { y: apex.guides[0].y, label: "0 LP", tier: "MASTER", major: true, gate: false });
  assert.deepEqual(apex.tiers, [{ from: 0, to: 1, tier: "MASTER" }]);
  const boundary = lpGraph([point(3, "EMERALD", "IV", 0), point(1, "DIAMOND", "IV", 0)], now, 400, 200);
  assert.ok(boundary.points.every(p => p.y > 0 && p.y < 200), "tier boundaries leave breathing room above and below the series");
  assert.deepEqual(boundary.guides.filter(g => g.major).map(g => g.tier), ["EMERALD", "DIAMOND"]);
  assert.ok(boundary.tiers.every((t, i, tiers) => t.from < t.to && (!i || t.from === tiers[i - 1].to)), "SVG color stops run from top to bottom without gaps");
  const unordered = [history[3], history[0], history[2], history[1], { ...history[2], lp: 20 }, point(-1, "PLATINUM", "I", 99), point(2, "NONE", "", 0)];
  const original = structuredClone(unordered);
  const sorted = lpGraph(unordered, now, 100, 50);
  assert.deepEqual(sorted.points.map(p => p.point.lp), [90, 20, 40], "sort records, keep the last duplicate, exclude future and unranked points");
  assert.equal(sorted.month, graph.month);
  assert.equal(sorted.week, graph.week);
  assert.deepEqual(unordered, original, "the account history is not mutated");
  assert.equal(lpGraph([history[3], { ...history[3], lp: 30 }], now, 100, 50), null);
  const flat = lpGraph([point(2, "IRON", "IV", 0), point(1, "IRON", "IV", 0)], now, 100, 50);
  assert.ok(flat.points.every(p => Number.isFinite(p.y)));
  assert.equal(flat.month, 0);
});

// Local calendar times, so day grouping never shifts with the test machine's timezone.
const lpNow = new Date(2026, 11, 6, 22).getTime();
const lpAt = (daysAgo, hour) => new Date(2026, 11, 6 - daysAgo, hour).getTime();
/** Records from [daysAgo, hour, ladder score] with one more win per record. */
const lpRecords = rows => rows.map(([daysAgo, hour, score], i) => {
  const tier = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"][Math.floor(score / 400)];
  return { at: lpAt(daysAgo, hour), tier, division: ["IV", "III", "II", "I"][Math.floor(score % 400 / 100)], lp: score % 100, wins: 10 + i, losses: 10 };
});

test("small LP histories keep every recorded game with its delta", () => {
  const graph = lpGraph(lpRecords([[1, 10, 2210], [1, 11, 2232], [1, 12, 2214], [1, 13, 2240], [0, 9, 2262]]), lpNow, 400, 210);
  assert.equal(graph.mode, "games");
  assert.equal(graph.recordedCount, 5);
  assert.deepEqual(graph.points.map(p => p.delta), [null, 22, -18, 26, 22]);
  assert.deepEqual(graph.points.map(p => [p.games, p.wins, p.losses]), [[0, 0, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0], [1, 1, 0]]);
  assert.equal(graph.points[0].x, 400 * .05, "edge padding keeps the first node off the axis");
  assert.ok(graph.points.every((p, i, all) => !i || p.x > all[i - 1].x));
  assert.equal(graph.envelope, null);
  assert.ok(graph.pills.length >= 2 && graph.pills.every((p, i, all) => !i || p.x - all[i - 1].x >= 400 * .14), "delta pills never crowd each other");
  // Larger small-game histories keep the curve clean without sticker pills.
  const fifteen = lpGraph(lpRecords(Array.from({ length: 15 }, (_, i) => [15 - i, 12, 2400 + i * 15])), lpNow, 400, 210);
  assert.equal(fifteen.mode, "games");
  assert.equal(fifteen.pills.length, 0);
});

test("an idle break over five days gets a capped corridor and splits the spline", () => {
  const graph = lpGraph(lpRecords([[25, 10, 1450], [25, 11, 1470], [25, 12, 1460], [8, 10, 1440], [8, 11, 1475], [7, 10, 1490]]), lpNow, 400, 210);
  assert.deepEqual(graph.gaps.map(g => g.days), [17]);
  assert.deepEqual(graph.points.map(p => p.breakBefore), [false, false, false, true, false, false]);
  const inner = 400 - 400 * .05 - 400 * .055, corridor = graph.points[3].x - graph.points[2].x;
  assert.ok(corridor >= inner * .1 && corridor <= inner * .14, `corridor ${corridor} is 10–14% of the width`);
  assert.deepEqual(graph.segments.map(s => [s.from, s.to]), [[0, 2], [3, 5]]);
  assert.equal(graph.segments[0].path, smoothPath(graph.points.slice(0, 3)), "each play segment is smoothed on its own");
  assert.ok(graph.path.includes(` L${graph.points[3].x.toFixed(1)},${graph.points[3].y.toFixed(1)}`), "a straight bridge spans the break");
  // A 3-day weekend pause stays part of the continuous climb.
  const weekend = lpGraph(lpRecords([[4, 10, 1450], [1, 10, 1475]]), lpNow, 400, 210);
  assert.equal(weekend.gaps.length, 0);
  // Four breaks over five days would exceed 40%; all corridors together stay capped at 30%.
  const busy = lpGraph(lpRecords([29, 22, 15, 8, 1].flatMap(d => [[d, 10, 1450], [d, 11, 1460]])), lpNow, 400, 210);
  const gaps = busy.points.slice(1).filter(p => p.breakBefore).map(p => p.x - busy.points[busy.points.indexOf(p) - 1].x);
  assert.equal(gaps.length, 4);
  assert.ok(Math.abs(gaps.reduce((a, b) => a + b) - (400 - 400 * .03 - 400 * .055) * .3) < 1e-9);
});

test("medium LP histories group into play sessions with their high and low", () => {
  const rows = [6, 5, 4, 2, 1].flatMap(d => [10, 11, 12, 13, 14].map((h, i) => [d, h, 2000 + d * 20 + (i % 2 ? 15 : 0)]));
  // A five-hour pause on day 3 splits it into two sessions.
  rows.push([3, 10, 2050], [3, 11, 2072], [3, 16, 2060], [3, 17, 2041], [3, 18, 2066]);
  rows.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const graph = lpGraph(lpRecords(rows), lpNow, 400, 210);
  assert.equal(graph.mode, "sessions");
  assert.equal(graph.recordedCount, 30);
  // The first record stays its own anchor, then day 6's other games, days 5 and 4, two sessions on day 3, days 2 and 1.
  assert.equal(graph.points.length, 8);
  assert.deepEqual(graph.points.map(p => p.games), [0, 4, 5, 5, 2, 3, 5, 5]);
  const morning = graph.points[4], evening = graph.points[5];
  assert.deepEqual(morning.range, [2050, 2080], "a session's range starts at the previous close");
  assert.deepEqual(evening.range, [2041, 2072]);
  assert.ok(graph.points.every(p => p.minY <= p.y && p.y <= p.maxY));
  assert.match(graph.envelope, /^M.* Z$/);
});

test("heavy LP histories draw one point per day with a high/low envelope", () => {
  const rows = Array.from({ length: 10 }, (_, d) => [0, 1, 2, 3, 4].map(i => [10 - d, 9 + 2 * i, 2000 + d * 25 + (i % 2 ? -12 : 12)])).flat();
  const graph = lpGraph(lpRecords(rows), lpNow, 400, 210);
  assert.equal(graph.mode, "daily");
  assert.equal(graph.recordedCount, 50);
  assert.equal(graph.points.length, 11, "the opening record plus one point per day");
  assert.equal(graph.points[1].games, 4);
  assert.deepEqual(graph.points[2].range, [2012, 2037], "the range starts at the previous day's close");
  assert.ok(graph.envelope);
  assert.equal(graph.pills.length, 0);
});

test("crossings mark tier medallions and division pips, keeping only the latest crossing per boundary", () => {
  // Emerald III / II wobble: the 2200 boundary is crossed three times, one marker stays.
  const wobble = lpGraph(lpRecords([[3, 10, 2190], [3, 11, 2210], [3, 12, 2195], [3, 13, 2220]]), lpNow, 400, 210);
  assert.equal(wobble.crossings.length, 1);
  assert.deepEqual([wobble.crossings[0].tier, wobble.crossings[0].division, wobble.crossings[0].up, wobble.crossings[0].major], ["EMERALD", "II", true, false]);
  assert.equal(wobble.crossings[0].at, lpAt(3, 13));
  // Platinum I to Emerald IV: a tier medallion on the curve at the boundary's height.
  const promo = lpGraph(lpRecords([[3, 10, 1980], [3, 11, 2030], [3, 12, 2050]]), lpNow, 400, 210);
  const medal = promo.crossings.find(c => c.major);
  assert.deepEqual([medal.tier, medal.division, medal.up], ["EMERALD", "IV", true]);
  assert.ok(Math.abs(medal.y - promo.guides.find(g => g.label === "E4").y) < .5);
  assert.ok(medal.x > promo.points[0].x && medal.x < promo.points[1].x);
  // Demotion reads as down into the lower rank.
  const demo = lpGraph(lpRecords([[3, 10, 2030], [3, 11, 1980]]), lpNow, 400, 210);
  assert.deepEqual([demo.crossings[0].tier, demo.crossings[0].division, demo.crossings[0].up], ["PLATINUM", "I", false]);
  // A single division has nothing to cross.
  assert.deepEqual(lpGraph(lpRecords([[3, 10, 2210], [3, 11, 2250]]), lpNow, 400, 210).crossings, []);
});

test("apex tiers frame plain LP rungs and only mark recorded tier changes", () => {
  const rec = (hour, tier, lp) => ({ at: lpAt(2, hour), tier, division: "", lp, wins: hour, losses: 0 });
  const graph = lpGraph([rec(10, "MASTER", 120), rec(11, "GRANDMASTER", 380), rec(12, "CHALLENGER", 650), rec(13, "CHALLENGER", 640)], lpNow, 400, 210);
  assert.ok(graph.apex);
  assert.equal(graph.gate, null, "apex cut-offs move daily, so there is no fixed gate");
  assert.ok(graph.guides.every(g => /^\d+ LP$/.test(g.label)), "no invented Grandmaster or Challenger cut-off rungs");
  assert.deepEqual(graph.guides.map(g => g.label), ["0 LP", "200 LP", "400 LP", "600 LP", "800 LP"]);
  assert.deepEqual(graph.guides.filter(g => g.tier).map(g => g.tier), ["MASTER"]);
  assert.deepEqual(graph.crossings.map(c => [c.tier, c.up, c.major]), [["GRANDMASTER", true, true], ["CHALLENGER", true, true]]);
  assert.deepEqual(graph.tiers, [{ from: 0, to: 1, tier: "CHALLENGER" }]);
  // Diamond I into Master still crosses the real Master floor.
  const promo = lpGraph([{ ...rec(10, "DIAMOND", 90), division: "I" }, rec(11, "MASTER", 22)], lpNow, 400, 210);
  assert.deepEqual(promo.crossings.map(c => c.tier), ["MASTER"]);
  assert.equal(promo.gate, null);
});

test("a single division frames its crest, 50 LP and the promotion gate", () => {
  const graph = lpGraph(lpRecords([[2, 10, 2746], [2, 11, 2768], [2, 12, 2791]]), lpNow, 400, 210);
  assert.ok(graph.singleDivision);
  assert.deepEqual(graph.guides.map(g => [g.label, g.tier, g.gate]), [["D1", "DIAMOND", false], ["50 LP", null, false], ["Master", "MASTER", true]]);
  assert.equal(graph.guides[0].detail, "0 LP", "the lower rung keeps the LP value as its own label");
  assert.deepEqual(graph.gate, { tier: "MASTER", division: "", name: "Master", toGo: 9, y: graph.guides[2].y });
  assert.deepEqual(graph.ticks.filter(t => t.major).length, 3);
});

test("the smooth LP path never overshoots a flat stretch", () => {
  assert.equal(smoothPath([]), "");
  assert.equal(smoothPath([{ x: 0, y: 10 }]), "M0.0,10.0");
  const path = smoothPath([{ x: 0, y: 10 }, { x: 10, y: 10 }, { x: 20, y: 0 }]);
  // The flat first segment keeps both control points on y = 10.
  assert.equal(path.split(" C")[1].split(" ").slice(0, 2).join(" "), "3.3,10.0 6.7,10.0");
  const points = [{ x: 0, y: 80 }, { x: 3, y: 20 }, { x: 90, y: 40 }, { x: 100, y: 0 }];
  smoothPath(points).split(" C").slice(1).forEach((segment, i) => {
    const [a, b, end] = segment.split(" ").map(p => p.split(",").map(Number));
    for (let step = 0; step <= 20; step++) {
      const t = step / 20, s = 1 - t;
      const y = s ** 3 * points[i].y + 3 * s ** 2 * t * a[1] + 3 * s * t ** 2 * b[1] + t ** 3 * end[1];
      assert.ok(y >= Math.min(points[i].y, end[1]) - .1 && y <= Math.max(points[i].y, end[1]) + .1, "irregularly spaced climbs and dips stay inside recorded LP");
    }
  });
});

test("tile deltas read in points for percentages and in percent otherwise", () => {
  const tile = (unit, value, ref, label = "lane opp.") => ({ unit, digits: 0, versus: { label, value: ref, delta: value - ref, games: 5 } });
  assert.equal(deltaText(tile("%", 62, 41)), "+21 pts vs lane opp. 41%");
  assert.equal(deltaText(tile("", 203, 185, "Emerald avg")), "+10% vs Emerald avg 185");
  assert.equal(deltaText(tile("", 150, 200)), "−25% vs lane opp. 200");
  assert.equal(deltaText({ unit: "", digits: 0, versus: null }), null);
});

test("game lists are newest first whatever order they arrive in", () => {
  const games = [{ id: 1, createdAt: 10 }, { id: 3, createdAt: 30 }, { id: 2, createdAt: 20 }];
  assert.deepEqual(newestFirst(games).map(g => g.id), [3, 2, 1]);
  assert.deepEqual(games.map(g => g.id), [1, 3, 2]);
});

test("the LP graph counts no games across a seeded point", () => {
  const DAY = 864e5, now = 100 * DAY;
  const graph = lpGraph([
    { at: now - 3 * DAY, tier: "DIAMOND", division: "IV", lp: 35, wins: 0, losses: 0, source: "opgg" },
    { at: now - DAY, tier: "DIAMOND", division: "III", lp: 10, wins: 40, losses: 30 },
    { at: now, tier: "DIAMOND", division: "III", lp: 38, wins: 41, losses: 30 },
  ], now, 100, 50);
  assert.deepEqual(graph.points.map(p => p.games), [0, 0, 1]);
});
