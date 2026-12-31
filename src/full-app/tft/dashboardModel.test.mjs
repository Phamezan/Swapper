import { test } from "node:test";
import { strict as assert } from "node:assert";
import { avgTone, chartPoints, durationLabel, filterQueue, gamesLabel, lpCardSide, lpDelta, lpScale, lpWindow, meta, moreGamesLabel, nextStep, percentileMark, placementSpread, readQueueFilter, rememberQueueFilter, resetQueueFilterMemory, serverRank, placeTone, summarize } from "./dashboardModel.ts";

const game = (placement, extra = {}) => ({ id: placement, queue: "ranked", placement, lobby: [], ...extra });

test("match duration shows minutes and zero-padded seconds", () => {
  assert.equal(durationLabel(2052.8), "34:12");
  assert.equal(durationLabel(1801), "30:01");
  assert.equal(durationLabel(0), null);
});

test("summary uses every game and keeps the newest 20 placements", () => {
  const games = Array.from({ length: 22 }, (_, index) => game(index % 8 + 1));
  const summary = summarize(games);
  assert.equal(summary.games, 22);
  assert.equal(summary.wins, 3);
  assert.equal(summary.strip.length, 20);
  assert.equal(summary.strip[0], 1);
  assert.equal(summary.top4Games, 12);
  assert.equal(summarize([]).avgPlace, null);
});

test("server rank and the division bar hide when the field is missing", () => {
  assert.equal(serverRank({ tier: "DIAMOND", lp: 4 }), null);
  assert.deepEqual(serverRank({ tier: "DIAMOND", lp: 4, server_rank: 1784, server_percent: 1.103 }), {
    place: "#1,784", percent: "Top 1.103%",
  });
  assert.equal(serverRank({ tier: "DIAMOND", lp: 4, server_percent: 0.5 }).place, null);
});

test("LP window is oldest-left and the delta crosses a division", () => {
  const points = [
    { at: 3, tier: "DIAMOND", division: "IV", lp: 50 },
    { at: 2, tier: "DIAMOND", division: "IV", lp: 10 },
    { at: 1, tier: "PLATINUM", division: "I", lp: 80 },
  ];
  assert.deepEqual(lpWindow(points, 2).map(point => point.lp), [10, 50]);
  assert.equal(lpDelta(lpWindow(points, 50)), 470);
  assert.equal(lpDelta(lpWindow(points, 1)), null);
});

test("meta ranks the carry plus its strongest trait, and queue filter drops the rest", () => {
  const games = [
    game(1, { units: [{ api_name: "Ahri", items: ["A", "B"] }], traits: [{ api_name: "KDA", style: 3 }], augments: ["Gold"] }),
    game(4, { units: [{ api_name: "Ahri", items: ["A"] }], traits: [{ api_name: "KDA", style: 2 }], augments: ["Gold"] }),
    game(8, { queue: "double", units: [{ api_name: "Garen", items: ["C"] }], traits: [{ api_name: "KDA", style: 0 }] }),
  ];
  const rows = meta(games);
  assert.equal(rows.comps[0].id, "Ahri");
  assert.equal(rows.comps[0].traits[0].id, "KDA");
  assert.equal(rows.comps[0].traits[0].style, 3);
  assert.equal(rows.comps[0].games, 2);
  assert.equal(gamesLabel(1), "1 game");
  assert.equal(gamesLabel(24), "24 games");
  assert.equal(avgTone(2.9), "good");
  assert.equal(avgTone(5.1), "bad");
  assert.deepEqual(placementSpread(games), [1, 0, 0, 1, 0, 0, 0, 0]);
  assert.equal(nextStep({ tier: "DIAMOND", division: "IV", lp: 41 }).label, "59 LP to Diamond III");
  assert.ok(percentileMark(1.103) > percentileMark(1) && percentileMark(1.103) < percentileMark(10));
  assert.equal(rows.traits[0].id, "KDA");
  assert.equal(rows.traits[0].games, 2);
  assert.equal(rows.items[0].id, "A");
  assert.equal(rows.augments[0].games, 2);
  assert.equal(filterQueue(games, "double").length, 1);
  assert.equal(filterQueue(games, "ranked").length, 2);
});

const minute = 60_000;
const snapshot = at => ({ at: at * minute, tier: "DIAMOND", division: "IV", lp: 41 });

test("delayed LP polls use the latest ranked finish in each interval", () => {
  const lp = [360, 325, 280, 100].map(snapshot);
  const games = [
    game(2, { ended_at: 190 * minute, lp_delta: 28 }),
    game(4, { ended_at: 350 * minute }),
    game(3, { ended_at: 90 * minute }),
    game(6, { ended_at: 150 * minute, lp_delta: -22 }),
    game(1, { queue: "double", ended_at: 280 * minute }),
    game(8, { at: 320 * minute }),
  ];
  const chart = chartPoints(lp, games, 20);
  assert.deepEqual(chart.map(point => point.placement), [3, 2, undefined, 4]);
  assert.deepEqual(chart[1].matches.map(match => match.lp_delta), [-22, 28]);
  assert.deepEqual(chartPoints(lp, games, 2).map(point => point.placement), [undefined, 4]);
});

test("LP polls allow five minutes of clock slack without matching a game twice", () => {
  const lp = [220, 160, 100].map(snapshot);
  const games = [game(3, { ended_at: 105 * minute }), game(1, { ended_at: 165 * minute + 1 })];
  const placements = count => chartPoints(lp, games, count).map(point => point.placement);
  assert.deepEqual(placements(20), [3, undefined, 1]);
  assert.deepEqual(placements(2), [undefined, 1]);
});

test("each top-4 place has its own tone, and Double Up counts only 1st and 2nd as a top 4", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 8].map(placeTone), ["1", "2", "3", "4", "low", "low"]);
  const games = [game(4), game(5), game(2, { queue: "double" }), game(3, { queue: "double" })];
  assert.equal(summarize(games).top4, 0.5);
});

test("queue summaries and bars stay in one queue so top rates match the bars shown", () => {
  const mixed = [
    game(1), game(4), game(5),
    game(2, { queue: "double" }), game(3, { queue: "double" }), game(4, { queue: "double" }),
  ];
  const ranked = summarize(mixed, "ranked");
  assert.equal(ranked.games, 3);
  assert.equal(ranked.top4, 2 / 3);
  assert.deepEqual(placementSpread(mixed, "ranked"), [1, 0, 0, 1, 1, 0, 0, 0]);
  const double = summarize(mixed, "double");
  assert.equal(double.games, 3);
  assert.equal(double.top4, 1 / 3);
  assert.deepEqual(placementSpread(mixed, "double"), [0, 1, 1, 1]);
  const topShare = (summary, spread, top) => spread.slice(0, top).reduce((sum, count) => sum + count, 0) / summary.games;
  assert.equal(topShare(ranked, placementSpread(mixed, "ranked"), 4), ranked.top4);
  assert.equal(topShare(double, placementSpread(mixed, "double"), 2), double.top4);
});

test("LP chart runs from division floor to ceiling with full rank names", () => {
  // Emerald II 8 LP up to Diamond IV 41 LP.
  const scale = lpScale([2208, 2150, 2441]);
  assert.deepEqual([scale.lo, scale.hi, scale.gate, scale.toGate], [2100, 2500, 2500, 59]);
  assert.deepEqual(scale.guides.map(guide => guide.label), ["Emerald III", "Emerald II", "Emerald I", "Diamond IV", "Diamond III"]);
  // One division still shows both of its lines.
  assert.deepEqual(lpScale([1620, 1660]).guides.map(guide => guide.label), ["Platinum IV", "Platinum III"]);
});

test("LP chart thins rank lines, keeps the next promotion and stops promoting at apex", () => {
  const climb = lpScale([410, 1750, 1550]);
  assert.equal(climb.gate, 1600);
  assert.ok(climb.guides.length <= 5);
  assert.ok(climb.guides.some(guide => guide.score === 1600 && guide.label === "Platinum IV" && guide.major));
  const apex = lpScale([2790, 2950]);
  assert.deepEqual([apex.gate, apex.toGate], [null, null]);
  assert.deepEqual(apex.guides.map(guide => guide.label), ["Diamond I", "Master", "100 LP", "200 LP"]);
});

test("LP hover card picks its side from the node and folds extra games into a label", () => {
  assert.equal(lpCardSide(0, 19), "left");
  assert.equal(lpCardSide(9, 19), "left");
  assert.equal(lpCardSide(10, 19), "right");
  assert.equal(lpCardSide(19, 19), "right");
  assert.equal(moreGamesLabel(0), null);
  assert.equal(moreGamesLabel(-1), null);
  assert.equal(moreGamesLabel(1), "+1 more game");
  assert.equal(moreGamesLabel(2), "+2 more games");
});

test("dashboard queue filter persists per account and per opponent Riot ID independently", () => {
  resetQueueFilterMemory();
  assert.equal(readQueueFilter("acct-1"), "all");
  rememberQueueFilter("acct-1", undefined, "double");
  assert.equal(readQueueFilter("acct-1"), "double");
  assert.equal(readQueueFilter("acct-2"), "all");

  assert.equal(readQueueFilter("acct-1", "Enemy#EUW"), "all");
  rememberQueueFilter("acct-1", "Enemy#EUW", "ranked");
  assert.equal(readQueueFilter("acct-1", "Enemy#EUW"), "ranked");
  assert.equal(readQueueFilter("acct-1", "enemy#euw"), "ranked");
  assert.equal(readQueueFilter("acct-1", "Other#NA1"), "all");
  assert.equal(readQueueFilter("acct-1"), "double");

  rememberQueueFilter("acct-1", "acct-1", "ranked");
  assert.equal(readQueueFilter("acct-1"), "double");
  resetQueueFilterMemory();
});

test("meta keeps ranked and Double Up separate with queue-relative colors", () => {
  const games = [
    game(5, { queue: "ranked", units: [{ api_name: "Ahri", items: [] }], traits: [] }),
    game(3, { queue: "double", units: [{ api_name: "Ahri", items: [] }], traits: [] }),
    game(7, { queue: "double", units: [{ api_name: "Ahri", items: [] }], traits: [] }),
  ];
  assert.equal(meta(games, "ranked").units[0].avg, 5);
  assert.equal(meta(games, "ranked").units[0].games, 1);
  assert.equal(meta(games, "double").units[0].avg, 3);
  assert.equal(meta(games, "double").units[0].games, 1);
  assert.equal(avgTone(3.0, "ranked"), "good");
  assert.equal(avgTone(3.0, "double"), "bad");
  assert.equal(avgTone(2.0, "double"), "good");
  assert.equal(avgTone(2.5, "double"), "mid");
});
