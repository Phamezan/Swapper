import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  goldFinding,
  groupRoundsByStage,
  isShopChampion,
  openingChapter,
  poissonBinomialTails,
  recapCarry,
  resultFinding,
  roundBreakdown,
  shopLuckFinding,
  usualStats,
} from "./tftRecap.ts";

const now = 1_800_000_000_000;
const hour = 3_600_000;

const assets = {
  set: 19,
  champions: {
    DA_19_Ahri: { name: "Ahri", icon_url: null },
    DA_Leona19: { name: "Leona", icon_url: null },
    DA_Alune19: { name: "Alune", icon_url: null },
    DA_Vayne19: { name: "Vayne", icon_url: null },
    DA_Lux19: { name: "Lux", icon_url: null },
    DA_Prop: { name: "Prop", icon_url: null },
    DA_Unlock4: { name: "UnlockUnit", icon_url: null },
  },
  items: {},
  traits: {},
  augments: {},
  champion_costs: {
    DA_19_Ahri: 4,
    DA_Leona19: 4,
    DA_Alune19: 4,
    DA_Vayne19: 4,
    DA_Lux19: 2,
    DA_Prop: 0,
    DA_Unlock4: 4,
  },
  champion_traits: {},
  trait_breakpoints: {},
  trait_colors: {},
  item_traits: {},
  champion_cards: {
    DA_Unlock4: { unlock: "Field 3 Jazz" },
  },
};

const ahriCarry = { api_name: "DA_19_Ahri", stars: 2, items: ["A", "B", "C"] };

function game(id, extra = {}) {
  return {
    id,
    at: now - id * hour,
    ended_at: now - id * hour,
    queue: "ranked",
    placement: 6,
    level: 8,
    lp_delta: -24,
    duration: 1800,
    units: [ahriCarry, { api_name: "DA_Lux19", stars: 2, items: [] }],
    traits: [],
    augments: [],
    lobby: [],
    ...extra,
  };
}

function round(label, extra = {}) {
  return {
    round: label,
    level: 8,
    start_gold: 40,
    end_gold: 20,
    rolls: 0,
    xp_buys: 0,
    buys: 0,
    sells: 0,
    bought: [],
    shops: [],
    partial: false,
    ...extra,
  };
}

function track(rounds, complete = true) {
  return { version: 1, complete, rounds };
}

function shop(level, units) {
  return { level, units };
}

function fillShops(count, level, unit = "DA_Lux19", copies = 0, target = "DA_19_Ahri") {
  const shops = [];
  let left = copies;
  for (let i = 0; i < count; i += 1) {
    const slots = [];
    for (let j = 0; j < 5; j += 1) {
      if (left > 0) {
        slots.push(target);
        left -= 1;
      } else {
        slots.push(unit);
      }
    }
    shops.push(shop(level, slots));
  }
  return shops;
}

// ---------- Result finding ----------

test("resultFinding requires at least 5 other same-queue games", () => {
  const target = game(1, { placement: 6 });
  const fourOthers = [2, 3, 4, 5].map(id => game(id, { placement: 3 }));
  assert.equal(resultFinding(target, [target, ...fourOthers]), null);

  const doubleUp = [6, 7].map(id => game(id, { queue: "double", placement: 1 }));
  assert.equal(resultFinding(target, [target, ...fourOthers, ...doubleUp]), null);

  const fiveOthers = [...fourOthers, game(6, { placement: 4 })];
  const res = resultFinding(target, [target, ...fiveOthers]);
  assert.equal(res?.kind, "below");
  assert.equal(res?.label, "Below your average");
  assert.equal(res?.numbers.games, 5);
  assert.equal(res?.numbers.avgPlace, 3.2);
});

test("resultFinding classifies below, above, and about at the 1.0 place threshold", () => {
  const others = Array.from({ length: 10 }, (_, i) => game(i + 2, { placement: 4 }));
  assert.equal(resultFinding(game(1, { placement: 5 }), others)?.kind, "below");
  assert.equal(resultFinding(game(1, { placement: 3 }), others)?.kind, "above");
  assert.equal(resultFinding(game(1, { placement: 4 }), others)?.kind, "about");

  const avg31 = [
    ...Array.from({ length: 9 }, (_, i) => game(i + 2, { placement: 3 })),
    game(11, { placement: 4 }),
  ];
  // 4 vs 3.1 => diff 0.9 => about
  assert.equal(resultFinding(game(1, { placement: 4 }), avg31)?.kind, "about");
});

test("resultFinding uses only the last 20 other games and handles Double Up", () => {
  const target = game(1, { placement: 4, queue: "double" });
  const recent = Array.from({ length: 20 }, (_, i) => game(i + 2, { queue: "double", placement: 2 }));
  const oldBad = Array.from({ length: 10 }, (_, i) => game(i + 30, { queue: "double", placement: 4 }));
  const res = resultFinding(target, [target, ...recent, ...oldBad]);
  assert.equal(res?.numbers.games, 20);
  assert.equal(res?.numbers.avgPlace, 2);
  assert.equal(res?.kind, "below");
});

// ---------- Carry selection ----------

test("recapCarry breaks ties by items, then stars, then cost", () => {
  const g = game(1, {
    units: [
      { api_name: "DA_Lux19", stars: 2, items: ["A", "B"] },
      { api_name: "DA_Leona19", stars: 2, items: ["A", "B"] },
      { api_name: "DA_19_Ahri", stars: 1, items: ["A", "B"] },
    ],
  });
  assert.equal(recapCarry(g, assets)?.api_name, "DA_Leona19");
  assert.equal(isShopChampion("DA_19_Ahri", assets), true);
  assert.equal(isShopChampion("DA_Prop", assets), false);
  assert.equal(isShopChampion("DA_Unlock4", assets), false);
});

// ---------- Gold finding ----------

test("goldFinding unspent threshold edge (19 vs 20) and 1st place exemption", () => {
  const g19 = game(1, { placement: 6, track: track([round("4-2", { end_gold: 19 })]) });
  assert.notEqual(goldFinding(g19, [], assets)?.kind, "unspent");

  const g20 = game(1, { placement: 6, track: track([round("4-2", { end_gold: 20 })]) });
  const f20 = goldFinding(g20, [], assets);
  assert.equal(f20?.kind, "unspent");
  assert.equal(f20?.label, "20 gold left unspent");

  const first = game(1, { placement: 1, track: track([round("6-1", { end_gold: 40 })]) });
  assert.notEqual(goldFinding(first, [], assets)?.kind, "unspent");
});

test("goldFinding withholds unspent label on partial final round or incomplete track", () => {
  const partialLast = game(1, { placement: 6, track: track([round("4-2", { end_gold: 26, partial: true })], true) });
  assert.notEqual(goldFinding(partialLast, [], assets)?.kind, "unspent");

  const incomplete = game(1, { placement: 6, track: track([round("4-2", { end_gold: 26, partial: false })], false) });
  assert.notEqual(goldFinding(incomplete, [], assets)?.kind, "unspent");
});

test("goldFinding detects low-odds rolling (>= 20 gold at <= 10% odds) and marks partial minimums", () => {
  // Ahri is 4-cost: level 7 has 10% odds (counts), level 8 has 30% odds (does not count).
  const g9 = game(1, {
    placement: 5,
    track: track([round("4-2", { level: 7, rolls: 9, end_gold: 4 })]),
  });
  assert.notEqual(goldFinding(g9, [], assets)?.kind, "low_odds_roll");

  const g10 = game(1, {
    placement: 5,
    track: track([round("4-2", { level: 7, rolls: 10, end_gold: 4 })]),
  });
  const f10 = goldFinding(g10, [], assets);
  assert.equal(f10?.kind, "low_odds_roll");
  assert.equal(f10?.label, "20 gold rolled at level 7");
  assert.equal(f10?.partial, false);

  const gPartial = game(1, {
    placement: 5,
    track: track([round("4-2", { level: 7, rolls: 17, end_gold: 10, partial: true })]),
  });
  const fp = goldFinding(gPartial, [], assets);
  assert.equal(fp?.kind, "low_odds_roll");
  assert.equal(fp?.label, "At least 34 gold rolled at level 7");
  assert.equal(fp?.partial, true);

  // Rolling 20 gold at level 8 (30% odds for 4-cost) must NOT trigger low_odds_roll.
  const gLvl8 = game(1, {
    placement: 5,
    track: track([round("4-1", { level: 7, end_gold: 50 }), round("4-2", { level: 8, rolls: 15, end_gold: 4 })]),
  });
  const f8 = goldFinding(gLvl8, [], assets);
  assert.equal(f8?.kind, "level8");
  assert.equal(f8?.label, "Reached level 8 at 4-2");
});

test("goldFinding uses exact per-shop levels when shops match paid rolls", () => {
  // 1 free shop at 7 + 10 paid rolls at 7 + 5 paid rolls at 8 => only 20g rolled at 7.
  const shops = [...fillShops(11, 7), ...fillShops(5, 8)];
  const g = game(1, {
    placement: 4,
    track: track([round("4-2", { level: 8, rolls: 15, end_gold: 8, shops })]),
  });
  const f = goldFinding(g, [], assets);
  assert.equal(f?.kind, "low_odds_roll");
  assert.equal(f?.label, "20 gold rolled at level 7");
  assert.equal(f?.numbers.rolls, 10);
});

// ---------- Usual baselines ----------

test("usualStats needs 5 tracked games of the same queue and reports how many are missing", () => {
  const target = game(1, { track: track([round("4-2", { end_gold: 26 })]) });
  const tracked3 = [2, 3, 4].map(id => game(id, { track: track([round("4-2", { end_gold: 10 })]) }));
  const u3 = usualStats(target, [target, ...tracked3]);
  assert.equal(u3.trackedGames, 3);
  assert.equal(u3.needed, 2);
  assert.equal(u3.finishGold, null);

  const tracked5 = [2, 3, 4, 5, 6].map(id => game(id, {
    track: track([round("4-2", { end_gold: 10 })]),
  }));
  const u5 = usualStats(target, [target, ...tracked5]);
  assert.equal(u5.trackedGames, 5);
  assert.equal(u5.needed, 0);
  assert.equal(u5.finishGold?.avg, 10);
});

// ---------- Exact Poisson-Binomial hand-worked check ----------

test("poissonBinomialTails matches hand-worked Bernoulli sum", () => {
  // Two slots with p1 = 0.2, p2 = 0.5:
  // P(0) = 0.8 * 0.5 = 0.4
  // P(1) = 0.8 * 0.5 + 0.2 * 0.5 = 0.5
  // P(2) = 0.2 * 0.5 = 0.1
  const t0 = poissonBinomialTails([0.2, 0.5], 0);
  assert.ok(Math.abs(t0.lowChance - 0.4) < 1e-12);
  assert.ok(Math.abs(t0.highChance - 1.0) < 1e-12);

  const t1 = poissonBinomialTails([0.2, 0.5], 1);
  assert.ok(Math.abs(t1.lowChance - 0.9) < 1e-12);
  assert.ok(Math.abs(t1.highChance - 0.6) < 1e-12);

  const t2 = poissonBinomialTails([0.2, 0.5], 2);
  assert.ok(Math.abs(t2.lowChance - 1.0) < 1e-12);
  assert.ok(Math.abs(t2.highChance - 0.1) < 1e-12);
});

test("shopLuckFinding checks hand-worked expected copies and exact binomial tail", () => {
  // 4-cost Ahri: 13 base shop champions (POOL_ROWS).
  // At level 8: 30% chance of 4-cost per slot => p = 0.30 / 13.
  // 20 shops * 5 slots = 100 readable slots => expected = 100 * 0.30 / 13 = 30 / 13 ≈ 2.3076923.
  // Hand-worked P(S <= 0) = (1 - 0.30/13)^100 ≈ 0.096926 (<= 0.15 => Unlucky!).
  const p = 0.30 / 13;
  const expectedHand = 100 * p;
  const p0Hand = (1 - p) ** 100;
  const p1Hand = 100 * p * (1 - p) ** 99;

  const g0 = game(1, {
    track: track([round("4-2", { level: 8, shops: fillShops(20, 8, "DA_Lux19", 0) })]),
  });
  const f0 = shopLuckFinding(g0, assets);
  assert.equal(f0?.kind, "unlucky");
  assert.equal(f0?.label, "Unlucky shops");
  assert.ok(Math.abs(f0.numbers.expected - expectedHand) < 1e-10);
  assert.ok(Math.abs(f0.numbers.lowChance - p0Hand) < 1e-10);

  // With 1 copy: P(S <= 1) = p0 + p1 ≈ 0.3257 (> 0.15 => Normal!)
  const g1 = game(1, {
    track: track([round("4-2", { level: 8, shops: fillShops(20, 8, "DA_Lux19", 1) })]),
  });
  const f1 = shopLuckFinding(g1, assets);
  assert.equal(f1?.kind, "normal");
  assert.ok(Math.abs(f1.numbers.lowChance - (p0Hand + p1Hand)) < 1e-10);

  // With 5 copies: P(S >= 5) ≈ 0.077 (<= 0.15 => Lucky!)
  const g5 = game(1, {
    track: track([round("4-2", { level: 8, shops: fillShops(20, 8, "DA_Lux19", 5) })]),
  });
  const f5 = shopLuckFinding(g5, assets);
  assert.equal(f5?.kind, "lucky");
  assert.equal(f5?.label, "Lucky shops");
});

test("shopLuckFinding skips null slots, null shop levels, partial rounds, unlock carries, and <2 expected", () => {
  // Expected < 2: 10 shops * 5 slots at level 8 => 50 * 0.30/13 = 1.1538 < 2
  const lowExp = game(1, {
    track: track([round("4-2", { level: 8, shops: fillShops(10, 8, "DA_Lux19", 0) })]),
  });
  assert.equal(shopLuckFinding(lowExp, assets)?.kind, "insufficient");

  // Null slots and null shop level are excluded from expected copies.
  const mixed = game(1, {
    track: track([round("4-2", {
      level: 8,
      shops: [
        shop(8, ["DA_19_Ahri", null, "DA_Lux19", null, "DA_Lux19"]), // 3 readable slots
        shop(null, ["DA_19_Ahri", "DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19"]), // skipped
      ],
    })]),
  });
  const fm = shopLuckFinding(mixed, assets);
  assert.equal(fm?.numbers.slots, 3);
  assert.equal(fm?.numbers.seen, 1);
  assert.ok(Math.abs(fm.numbers.expected - 3 * (0.30 / 13)) < 1e-10);
  assert.equal(fm?.numbers.unreadSlots, 7);

  // Partial round withholds Lucky and Normal, but keeps Unlucky.
  const partial = copies => shopLuckFinding(game(1, {
    track: track([round("4-2", { level: 8, partial: true, shops: fillShops(20, 8, "DA_Lux19", copies) })]),
  }), assets);
  assert.equal(partial(0)?.kind, "unlucky");
  assert.equal(partial(0)?.partial, true);
  assert.equal(partial(1)?.kind, "partial");
  assert.equal(partial(5)?.kind, "partial");
  assert.equal(partial(5)?.label, "At least 5 Ahri offered");

  // Unlock champion carry is not a standard shop champion.
  const unlockGame = game(1, {
    units: [{ api_name: "DA_Unlock4", stars: 2, items: ["A", "B", "C"] }],
    track: track([round("4-2", { level: 8, shops: fillShops(20, 8) })]),
  });
  assert.equal(shopLuckFinding(unlockGame, assets), null);
});

// ---------- Round breakdown ----------

test("roundBreakdown computes exact income and hides unknown unit spend or sells", () => {
  // Contract example: 70 start, 17 rolls (34g), 2 known 4-cost buys (8g), 0 sells, 28 end => 0 income
  const b1 = roundBreakdown(round("4-2", {
    level: 7, start_gold: 70, end_gold: 28, rolls: 17, xp_buys: 0, buys: 2, sells: 0,
    bought: ["DA_Leona19", "DA_Alune19"],
  }), 7, assets);
  assert.equal(b1.unitSpend, 8);
  assert.equal(b1.rollSpend, 34);
  assert.equal(b1.income, 0);
  assert.equal(b1.kind, "roll");

  // Wireframe example: 58 start, 12 income, 8 units, 34 rolls => 28 left
  const b2 = roundBreakdown(round("4-2", {
    level: 7, start_gold: 58, end_gold: 28, rolls: 17, xp_buys: 0, buys: 2, sells: 0,
    bought: ["DA_Leona19", "DA_Alune19"],
  }), 7, assets);
  assert.equal(b2.income, 12);
  assert.match(b2.sentence, /Started with 58 gold, earned 12, spent 8 on units, 34 on 17 rolls, leaving 28 gold\./);

  // Unknown sell hides income and unit gold.
  const bSell = roundBreakdown(round("4-2", {
    start_gold: 50, end_gold: 40, buys: 1, sells: 1, bought: ["DA_Leona19"],
  }), 7, assets);
  assert.equal(bSell.unitSpend, null);
  assert.equal(bSell.income, null);

  // Partial round says "at least" and hides derived income.
  const bPart = roundBreakdown(round("4-2", {
    start_gold: 50, end_gold: 20, rolls: 10, partial: true,
  }), 7, assets);
  assert.equal(bPart.income, null);
  assert.match(bPart.sentence, /at least 20 on 10 rolls/);

  // Stage grouping
  const stages = groupRoundsByStage([round("2-1"), round("4-2"), round("2-5")]);
  assert.deepEqual(stages.map(s => s.stage), [2, 4]);
  assert.deepEqual(stages[0].rounds.map(r => r.round), ["2-1", "2-5"]);
});

// ---------- Opening chapter priority order ----------

test("openingChapter picks highest strength and breaks ties gold -> shop -> result -> rank", () => {
  // Unspent 26g (91.5) beats borderline unlucky (81) and result (62).
  assert.equal(openingChapter([
    { id: "result", strength: 62 },
    { id: "shop", strength: 81 },
    { id: "gold", strength: 91.5 },
    { id: "rank", strength: 40 },
  ]), "gold");

  // Severe unlucky (94) beats borderline unspent 20g (90).
  assert.equal(openingChapter([
    { id: "gold", strength: 90 },
    { id: "shop", strength: 94 },
    { id: "result", strength: 60 },
  ]), "shop");

  // Tie breaks gold -> shop -> result -> rank.
  assert.equal(openingChapter([{ id: "rank", strength: 40 }, { id: "result", strength: 40 }]), "result");
  assert.equal(openingChapter([{ id: "result", strength: 80 }, { id: "shop", strength: 80 }]), "shop");
  assert.equal(openingChapter([{ id: "shop", strength: 80 }, { id: "gold", strength: 80 }]), "gold");

  // Untracked: result beats rank when verdict is below/above; rank beats neutral result.
  assert.equal(openingChapter([{ id: "result", strength: 62 }, { id: "rank", strength: 40 }]), "result");
  assert.equal(openingChapter([{ id: "result", strength: 20 }, { id: "rank", strength: 40 }]), "rank");
  assert.equal(openingChapter([]), "result");
});
