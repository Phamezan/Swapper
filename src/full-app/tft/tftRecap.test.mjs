import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  biggestRolldown,
  findLevelReached,
  formatResultAverage,
  goldFinding,
  groupRoundsByStage,
  isShopChampion,
  isTrackedGame,
  longestDryRun,
  openingChapter,
  pickStableChapter,
  poissonBinomialTails,
  rankPresetForTier,
  recapCarry,
  resultBasisLabel,
  resultFinding,
  rolldownOdds,
  rolldownTargets,
  rolledForUnits,
  rollGoldByShop,
  rollsAfterStars,
  roundBreakdown,
  selectRankSample,
  shopLabels,
  shopLuckFinding,
  threeStarMoments,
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
    DA_Zeri19: { name: "Zeri", icon_url: null },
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
    DA_Zeri19: 5,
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

function track(rounds, complete = true, version = 2) {
  return { version, complete, rounds };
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
  const g19 = game(1, { placement: 6, gold_left: 19, track: track([round("4-2", { end_gold: 19 })]) });
  assert.notEqual(goldFinding(g19, [], assets)?.kind, "unspent");

  const g20 = game(1, { placement: 6, gold_left: 20, track: track([round("4-2", { end_gold: 20 })]) });
  const f20 = goldFinding(g20, [], assets);
  assert.equal(f20?.kind, "unspent");
  assert.equal(f20?.label, "20 gold left unspent");

  const first = game(1, { placement: 1, gold_left: 40, track: track([round("6-1", { end_gold: 40 })]) });
  assert.notEqual(goldFinding(first, [], assets)?.kind, "unspent");
});

test("goldFinding withholds unspent label without Riot's leftover gold", () => {
  const complete = game(1, { placement: 6, track: track([round("4-2", { end_gold: 26 })]) });
  assert.notEqual(goldFinding(complete, [], assets)?.kind, "unspent");

  const partialLast = game(1, { placement: 6, track: track([round("4-2", { end_gold: 26, partial: true })], true) });
  assert.notEqual(goldFinding(partialLast, [], assets)?.kind, "unspent");

  const incomplete = game(1, { placement: 6, track: track([round("4-2", { end_gold: 26, partial: false })], false) });
  assert.notEqual(goldFinding(incomplete, [], assets)?.kind, "unspent");
});

test("goldFinding trusts Riot's leftover gold over the overlay's last read", () => {
  const gapped = track([round("4-2", { end_gold: 4, partial: true })], false);
  const left = goldFinding(game(1, { placement: 6, gold_left: 26, track: gapped }), [], assets);
  assert.equal(left?.kind, "unspent");
  assert.equal(left?.numbers.gold, 26);

  const read = track([round("4-2", { end_gold: 40 })], true);
  assert.notEqual(goldFinding(game(1, { placement: 6, gold_left: 0, track: read }), [], assets)?.kind, "unspent");
});

test("goldFinding shows Riot's leftover gold for games the overlay never recorded", () => {
  const others = [11, 12, 13, 14, 15].map(id => game(id, { gold_left: 10 }));
  const left = goldFinding(game(1, { placement: 6, gold_left: 26 }), others, assets);
  assert.equal(left?.label, "26 gold left unspent");
  assert.equal(left?.numbers.usual, 10);
  assert.equal(goldFinding(game(1, { placement: 6, gold_left: 19 }), others, assets), null);
  assert.equal(goldFinding(game(1, { placement: 1, gold_left: 40 }), others, assets), null);
  assert.equal(goldFinding(game(1, { placement: 6 }), others, assets), null);
});

test("goldFinding detects low-odds rolling (>= 20 gold at <= 10% odds) and marks partial minimums", () => {
  // Ahri is 4-cost: level 7 has 10% odds (counts), level 8 has 30% odds (does not count).
  // Include 4-1 at level 7 so level 7 did not change mid-round during 4-2.
  const g9 = game(1, {
    placement: 5,
    track: track([round("4-1", { level: 7 }), round("4-2", { level: 7, rolls: 9, end_gold: 4 })]),
  });
  assert.notEqual(goldFinding(g9, [], assets)?.kind, "low_odds_roll");

  const g10 = game(1, {
    placement: 5,
    track: track([round("4-1", { level: 7 }), round("4-2", { level: 7, rolls: 10, end_gold: 4 })]),
  });
  const f10 = goldFinding(g10, [], assets);
  assert.equal(f10?.kind, "low_odds_roll");
  assert.equal(f10?.label, "20 gold rolled at level 7");
  assert.equal(f10?.partial, false);

  const gPartial = game(1, {
    placement: 5,
    track: track([round("4-1", { level: 7 }), round("4-2", { level: 7, rolls: 17, end_gold: 10, partial: true })]),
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

test("non-v2 tracks are treated as untracked for the game and usual averages", () => {
  const v1 = game(1, { track: track([round("4-2", { end_gold: 26, shops: fillShops(20, 8) })], true, 1) });
  assert.equal(isTrackedGame(v1), false);
  assert.equal(goldFinding(v1, [], assets), null);
  assert.equal(shopLuckFinding(v1, assets), null);

  const v3 = game(2, { track: track([round("4-2", { end_gold: 26 })], true, 3) });
  assert.equal(isTrackedGame(v3), false);

  const target = game(10, { track: track([round("4-2", { end_gold: 26 })]) });
  const v1Others = [11, 12, 13, 14, 15].map(id => game(id, { track: track([round("4-2", { end_gold: 10 })], true, 1) }));
  const usual = usualStats(target, [target, ...v1Others]);
  assert.equal(usual.trackedGames, 0);
  assert.equal(usual.needed, 5);
  assert.equal(usual.finishGold, null);
});

test("goldFinding never blames ending level for missed-shop rolls, handles locked shops, and marks left-out rolls", () => {
  // Zeri is 5-cost: level 8 (3%) and level 9 (10%) are both <= 10% odds.
  // 10 rolls at level 8 with one shop missed (partial round, 10 shops = free + 9 paid), then level to 9.
  const zeriCarry = { api_name: "DA_Zeri19", stars: 2, items: ["A", "B", "C"] };
  const missedThen9 = game(1, {
    placement: 5,
    units: [zeriCarry],
    track: track([
      round("4-1", { level: 8, end_gold: 50 }),
      round("4-2", { level: 9, rolls: 10, xp_buys: 1, end_gold: 4, partial: true, shops: fillShops(10, 8) }),
    ]),
  });
  assert.notEqual(goldFinding(missedThen9, [], assets)?.kind, "low_odds_roll");

  // Single round ending at level 7 with no prior level and no shops cannot prove rolls were at level 7.
  const unproven = game(1, {
    placement: 5,
    track: track([round("4-2", { level: 7, rolls: 10, end_gold: 4 })]),
  });
  assert.notEqual(goldFinding(unproven, [], assets)?.kind, "low_odds_roll");

  // Non-partial locked free shop: shops.length === rolls, all 10 paid shops are at level 7.
  const lockedShop = game(1, {
    placement: 5,
    track: track([
      round("4-1", { level: 6, end_gold: 50 }),
      round("4-2", { level: 7, rolls: 10, xp_buys: 1, end_gold: 4, partial: false, shops: fillShops(10, 7) }),
    ]),
  });
  const fl = goldFinding(lockedShop, [], assets);
  assert.equal(fl?.kind, "low_odds_roll");
  assert.equal(fl?.label, "20 gold rolled at level 7");
  assert.equal(fl?.partial, false);

  // Known 20g at level 7 plus an unassignable roll in another round => "At least 20 gold rolled at level 7".
  const withLeftOut = game(1, {
    placement: 5,
    track: track([
      round("4-1", { level: 7, end_gold: 50 }),
      round("4-2", { level: 7, rolls: 10, end_gold: 10 }),
      round("4-3", { level: 8, rolls: 2, xp_buys: 1, end_gold: 2, shops: [] }),
    ]),
  });
  const fLeft = goldFinding(withLeftOut, [], assets);
  assert.equal(fLeft?.kind, "low_odds_roll");
  assert.equal(fLeft?.label, "At least 20 gold rolled at level 7");
  assert.equal(fLeft?.partial, true);
});

test("findLevelReached and usualStats require the immediately preceding round at a lower level", () => {
  const gapTrack = track([
    round("4-1", { level: 7, end_gold: 50 }),
    round("4-3", { level: 8, end_gold: 10 }),
  ]);
  assert.equal(findLevelReached(gapTrack, 8), null);
  const gapGame = game(1, { placement: 5, track: gapTrack });
  assert.notEqual(goldFinding(gapGame, [], assets)?.kind, "level8");

  const nullPrevTrack = track([
    round("4-1", { level: 7, end_gold: 50 }),
    round("4-2", { level: null, end_gold: 30 }),
    round("4-3", { level: 8, end_gold: 10 }),
  ]);
  assert.equal(findLevelReached(nullPrevTrack, 8), null);

  const adjacentTrack = track([
    round("4-1", { level: 7, end_gold: 50 }),
    round("4-2", { level: 8, end_gold: 10 }),
  ]);
  assert.equal(findLevelReached(adjacentTrack, 8)?.round, "4-2");

  // The level-up could have happened in the unread end of 4-1.
  const unreadTail = track([
    round("4-1", { level: 7, end_gold: 50, partial: true }),
    round("4-2", { level: 8, end_gold: 10 }),
  ]);
  assert.equal(findLevelReached(unreadTail, 8), null);
  assert.equal(goldFinding(game(1, { placement: 5, track: unreadTail }), [], assets)?.label, "At least 50 gold banked");

  const target = game(10, { track: adjacentTrack });
  const gapOthers = [11, 12, 13, 14, 15].map(id => game(id, { track: gapTrack }));
  assert.equal(usualStats(target, [target, ...gapOthers]).level8Round, null);

  const adjOthers = [11, 12, 13, 14, 15].map(id => game(id, { track: adjacentTrack }));
  assert.equal(usualStats(target, [target, ...adjOthers]).level8Round?.label, "4-2");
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
    gold_left: 10,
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
  assert.equal(f0?.label, "Unlucky");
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
  assert.equal(f5?.label, "Lucky");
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
      xp_buys: 2,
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

  // A first shop saved without a level counts at the round's level, unless XP bought that round may have raised it.
  const first = (xp_buys, before = []) => shopLuckFinding(game(1, {
    track: track([...before, round("4-2", { level: 8, xp_buys, shops: [shop(null, ["DA_19_Ahri", ...Array(4).fill("DA_Lux19")]), shop(8, Array(5).fill("DA_Lux19"))] })]),
  }), assets)?.numbers;
  assert.deepEqual([first(0).seen, first(0).slots], [1, 10]);
  assert.deepEqual([first(3).seen, first(3).slots], [0, 5]);
  assert.deepEqual([first(3, [round("4-1", { level: 8 })]).seen, first(3, [round("4-1", { level: 7 })]).seen], [1, 0]);

  // Partial round flags no longer block Lucky and Average when <= 10% of slots are missing.
  const partial = copies => shopLuckFinding(game(1, {
    track: track([round("4-2", { level: 8, partial: true, shops: fillShops(20, 8, "DA_Lux19", copies) })]),
  }), assets);
  assert.equal(partial(0)?.kind, "unlucky");
  assert.equal(partial(0)?.partial, false);
  assert.equal(partial(1)?.kind, "normal");
  assert.equal(partial(5)?.kind, "lucky");

  // Unlock champion carry is not a standard shop champion.
  const unlockGame = game(1, {
    units: [{ api_name: "DA_Unlock4", stars: 2, items: ["A", "B", "C"] }],
    track: track([round("4-2", { level: 8, shops: fillShops(20, 8) })]),
  });
  assert.equal(shopLuckFinding(unlockGame, assets), null);
});

test("shopLuckFinding gates Normal and Lucky at 10% missing slots and on missing non-carousel rounds", () => {
  // Partial empty round alone does not block when no rounds are missing.
  const emptyPartial = copies => shopLuckFinding(game(1, {
    track: track([
      round("4-1", { partial: true, shops: [] }),
      round("4-2", { level: 8, shops: fillShops(20, 8, "DA_Lux19", copies) }),
    ]),
  }), assets);
  assert.equal(emptyPartial(1)?.kind, "normal");
  assert.equal(emptyPartial(5)?.kind, "lucky");
  assert.equal(emptyPartial(0)?.kind, "unlucky");

  // Missing round other than 5-1, 5-7 and carousels (x-4) still blocks Lucky and Average, not Unlucky.
  const withGap = (labels, copies) => shopLuckFinding(game(1, {
    track: track(labels.map((label, i) => i === 0
      ? round(label, { level: 8, shops: fillShops(20, 8, "DA_Lux19", copies) })
      : round(label, { level: 8 }))),
  }), assets);
  assert.equal(withGap(["4-7", "5-2"], 2)?.kind, "normal"); // missing 5-1 allowed
  assert.equal(withGap(["4-3", "4-5"], 2)?.kind, "normal"); // missing 4-4 allowed
  assert.equal(withGap(["5-6", "6-1"], 2)?.kind, "normal"); // missing 5-7 allowed
  assert.equal(withGap(["4-3", "4-6"], 2)?.kind, "partial"); // missing 4-5 blocks
  assert.equal(withGap(["4-3", "4-6"], 0)?.kind, "unlucky"); // Unlucky keeps its rule
  assert.equal(withGap(["4-3", "4-6"], 0)?.partial, true);

  // Exactly 10% missing slots (10 of 100) gives the verdict; above 10% (11 of 101) refuses it.
  const unread = (copies, slots) => {
    const shops = fillShops(20, 8, "DA_Lux19", copies);
    for (let i = 0; i < slots; i += 1) shops[19 - Math.floor(i / 5)].units[i % 5] = null;
    return shopLuckFinding(game(1, { track: track([round("4-2", { level: 8, shops })]) }), assets)?.kind;
  };
  assert.equal(unread(2, 10), "normal");
  assert.equal(unread(5, 10), "lucky");
  assert.equal(unread(2, 11), "partial");
  assert.equal(unread(5, 11), "partial");
  assert.equal(unread(0, 11), "unlucky");

  // Unknown-level shops: 2 shops = 10 of 110 (9.09%) allowed; 3 shops = 15 of 115 (13.0%) blocked.
  const withNullLevels = count => shopLuckFinding(game(1, {
    track: track([round("4-2", {
      level: 8,
      xp_buys: 2,
      shops: [
        ...fillShops(20, 8, "DA_Lux19", 1),
        ...Array.from({ length: count }, () => shop(null, ["DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19"])),
      ],
    })]),
  }), assets)?.kind;
  assert.equal(withNullLevels(2), "normal");
  assert.equal(withNullLevels(3), "partial");

  // Paid rolls with no saved shop count as 5 missing slots each.
  const withMissingRollShops = (shopCount, rolls) => shopLuckFinding(game(1, {
    track: track([round("4-2", {
      level: 8,
      rolls,
      shops: fillShops(shopCount, 8, "DA_Lux19", 2),
    })]),
  }), assets)?.kind;
  assert.equal(withMissingRollShops(18, 20), "normal"); // 90 read + 10 missing = 100 (10.0%)
  assert.equal(withMissingRollShops(18, 21), "partial"); // 90 read + 15 missing = 105 (14.3%)
});

// ---------- Round breakdown ----------

test("roundBreakdown hides income when actions occurred before end read and prefixes partial unit spend", () => {
  // Start 30, roll at once, then 28 read for both start and end: must NOT claim "earned 2".
  const immediateRoll = roundBreakdown(round("4-2", {
    level: 7, start_gold: 28, end_gold: 28, rolls: 1, xp_buys: 0, buys: 0, sells: 0,
  }), 7, assets);
  assert.equal(immediateRoll.income, null);
  assert.doesNotMatch(immediateRoll.sentence, /earned/);

  // Spending round cannot prove start_gold was read before the first action, so income is omitted.
  const b1 = roundBreakdown(round("4-2", {
    level: 7, start_gold: 70, end_gold: 28, rolls: 17, xp_buys: 0, buys: 2, sells: 0,
    bought: ["DA_Leona19", "DA_Alune19"],
  }), 7, assets);
  assert.equal(b1.unitSpend, 8);
  assert.equal(b1.rollSpend, 34);
  assert.equal(b1.income, null);
  assert.equal(b1.kind, "roll");

  // Save round with zero spending/selling: reads genuinely bound the round, so income is exact.
  const save = roundBreakdown(round("4-1", {
    level: 7, start_gold: 30, end_gold: 37, rolls: 0, xp_buys: 0, buys: 0, sells: 0,
  }), 7, assets);
  assert.equal(save.income, 7);
  assert.match(save.sentence, /Started with 30 gold, earned 7, leaving 37 gold\./);

  // A gold rise of unknown source hides income, is never called a sale, and leaves named buys exact.
  const bSell = roundBreakdown(round("4-2", {
    start_gold: 50, end_gold: 40, buys: 1, sells: 1, bought: ["DA_Leona19"],
  }), 7, assets);
  assert.equal(bSell.unitSpend, assets.champion_costs.DA_Leona19);
  assert.equal(bSell.income, null);
  assert.doesNotMatch(bSell.sentence, /sold/);

  // Partial round says "at least" for both rolls and known unit spend, and hides income.
  const bPart = roundBreakdown(round("4-2", {
    start_gold: 50, end_gold: 20, rolls: 10, buys: 2, sells: 0,
    bought: ["DA_Leona19", "DA_Alune19"], partial: true,
  }), 7, assets);
  assert.equal(bPart.income, null);
  assert.equal(bPart.unitSpend, 8);
  assert.match(bPart.sentence, /spent at least 8 on units/);
  assert.match(bPart.sentence, /at least 20 on 10 rolls/);

  // Stage grouping
  const stages = groupRoundsByStage([round("2-1"), round("4-2"), round("2-5")]);
  assert.deepEqual(stages.map(s => s.stage), [2, 4]);
  assert.deepEqual(stages[0].rounds.map(r => r.round), ["2-1", "2-5"]);
});

test("selectRankSample never presents level-only stats as the carry when carry has zero boards", () => {
  const levelOnly = { games: 2200, avg: 5.38 };
  const carryOk = { games: 500, avg: 5.88 };
  const carryThin = { games: 120, avg: 5.5 };

  // Zero-board carry (summarize returns null): must fall back explicitly to level_fallback.
  assert.deepEqual(selectRankSample(null, levelOnly), { kind: "level_fallback", stats: levelOnly });
  assert.deepEqual(selectRankSample(carryThin, levelOnly), { kind: "level_fallback", stats: levelOnly });
  assert.deepEqual(selectRankSample(carryOk, levelOnly), { kind: "carry", stats: carryOk });
  assert.deepEqual(selectRankSample(null, null), { kind: "none", stats: null });
});

test("Double Up games with individual places 5-8 produce no recap findings", () => {
  const badDouble = game(1, {
    queue: "double",
    placement: 2,
    lobby: [{ placement: 2, me: true }, { placement: 6, me: false }],
    track: track([round("4-1", { level: 7 }), round("4-2", { level: 8, end_gold: 30, shops: fillShops(20, 8) })]),
  });
  const others = [2, 3, 4, 5, 6].map(id => game(id, { queue: "double", placement: 1 }));
  assert.equal(resultFinding(badDouble, others), null);
  assert.equal(goldFinding(badDouble, others, assets), null);
  assert.equal(shopLuckFinding(badDouble, assets), null);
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

test("pickStableChapter does not jump when rank data arrives late, and picks rank when already present", () => {
  // Opened while rank is still loading (strength 5): shows "result" (20).
  const first = pickStableChapter(null, 1, [{ id: "result", strength: 20 }, { id: "rank", strength: 5 }]);
  assert.deepEqual(first, { gameId: 1, chapter: "result" });

  // Rank arrives later with strength 40: must stay on "result" for game 1.
  const afterRank = pickStableChapter(first, 1, [{ id: "result", strength: 20 }, { id: "rank", strength: 40 }]);
  assert.deepEqual(afterRank, { gameId: 1, chapter: "result" });

  // Opening fresh when rank data is already there picks "rank".
  const freshWithRank = pickStableChapter(null, 2, [{ id: "result", strength: 20 }, { id: "rank", strength: 40 }]);
  assert.deepEqual(freshWithRank, { gameId: 2, chapter: "rank" });
});

test("recap result average uses two decimals and names the other games explicitly", () => {
  assert.equal(formatResultAverage(3.25), "3.25");
  assert.equal(formatResultAverage(4), "4.00");
  assert.equal(resultBasisLabel(20, "ranked"), "20 other recent Ranked games");
  assert.equal(resultBasisLabel(12, "double"), "12 other recent Double Up games");
});

test("free rerolls are named in the shop list and never cost gold", () => {
  const shop = (free) => ({ level: 8, units: ["DA_Lux19", null, null, null, null], ...(free ? { free } : {}) });
  const played = round("4-1", { level: 8, rolls: 1, shops: [shop(), shop(true), shop()], partial: false });
  assert.deepEqual(shopLabels(played), ["Start", "Free roll", "Roll 1"]);
  assert.deepEqual(shopLabels({ ...played, partial: true }), ["Shop 1", "Free roll", "Shop 3"]);
  assert.deepEqual(shopLabels({ ...played, rolls: 2 }), ["Roll 1", "Free roll", "Roll 2"], "a locked shop has no opening offer");
  const breakdown = roundBreakdown(played, 8, assets);
  assert.equal(breakdown.rollSpend, 2);
  assert.match(breakdown.sentence, /used 1 free reroll/);
  const unread = roundBreakdown(round("4-5", { start_gold: null, end_gold: null, buys: 5, partial: true }), null, assets);
  assert.equal(unread.goldUnread, true);
  assert.doesNotMatch(unread.sentence, /bought/);
});

// ---------- Rolldown replay ----------

const boardUnits = [
  { api_name: "DA_Unlock4", stars: 2, items: ["A", "B", "C"] },
  { api_name: "DA_Leona19", stars: 2, items: [] },
  { api_name: "DA_Lux19", stars: 2, items: [] },
  { api_name: "DA_Zeri19", stars: 1, items: [] },
];

test("rolledForUnits keeps the carry, 3-stars and 4-costs up, cheapest first", () => {
  assert.deepEqual(rolledForUnits(game(1, { units: boardUnits }), assets), ["DA_Unlock4", "DA_Leona19", "DA_Zeri19"]);
  const reroll = [{ api_name: "DA_Zeri19", stars: 1, items: ["A"] }, { api_name: "DA_Lux19", stars: 3, items: [] }];
  assert.deepEqual(rolledForUnits(game(1, { units: reroll }), assets), ["DA_Lux19", "DA_Zeri19"]);
});

test("rolldownOdds leaves unlocks out of the average and counts seen unlocks into the pool", () => {
  const lux = "DA_Lux19";
  const played = round("4-2", { level: 8, rolls: 1, shops: [shop(8, ["DA_Leona19", lux, lux, lux, null]), shop(8, ["DA_Unlock4", lux, lux, lux, lux])] });
  const odds = rolldownOdds(track([played]), played, ["DA_Unlock4", "DA_Leona19"], assets);
  assert.deepEqual(odds.ids, ["DA_Leona19"]);
  assert.equal(odds.seen, 1);
  // 4 readable slots from 13 base 4-costs, then 5 slots from 14 once the unlock has shown up.
  assert.ok(Math.abs(odds.expected - (4 * 0.30 / 13 + 5 * 0.30 / 14)) < 1e-10);
  assert.equal(rolldownOdds(track([played]), played, ["DA_Unlock4"], assets), null);
  const none = (1 - 0.30 / 13) ** 4 * (1 - 0.30 / 14) ** 5;
  assert.ok(Math.abs(odds.chance - (1 - none)) < 1e-10, "chance of one copy or more");
  assert.ok(odds.chanceMore < odds.chance);
});

test("a rolldown only counts champions worth rolling for at its level", () => {
  const costs = { ...assets, champion_costs: { ...assets.champion_costs, DA_Lux19: 2, DA_Leona19: 4, DA_Zeri19: 5 } };
  const wanted = ["DA_Lux19", "DA_Leona19", "DA_Zeri19"];
  const at = level => round("3-2", { level, rolls: 1, shops: [shop(level, Array(5).fill("DA_Lux19")), shop(level, Array(5).fill("DA_Lux19"))] });
  const ids = level => rolldownOdds(track([at(level)]), at(level), wanted, costs)?.ids;
  assert.deepEqual(rolldownTargets(track([at(6)]), at(6), wanted, costs), ["DA_Lux19"]);
  const six = at(6);
  assert.deepEqual(rolldownOdds(track([six]), six, wanted, costs).ids, ["DA_Lux19"]);
  const nine = at(9);
  assert.ok(rolldownOdds(track([nine]), nine, wanted, costs).ids.includes("DA_Zeri19"));
});

test("replay gold skips the opening shop and free rerolls, and the dry run stops at unread cards", () => {
  const empty = shop(8, Array(5).fill("DA_Lux19"));
  const hit = shop(8, ["DA_Leona19", ...Array(4).fill("DA_Lux19")]);
  assert.deepEqual(rollGoldByShop(round("4-2", { rolls: 2, shops: [empty, { ...empty, free: true }, empty, empty] })), [0, 0, 2, 4]);
  assert.deepEqual(rollGoldByShop(round("4-2", { rolls: 2, shops: [empty, empty] })), [2, 4], "locked shop");
  assert.deepEqual(longestDryRun([hit, empty, empty, hit, empty], ["DA_Leona19"]), { start: 1, length: 2 });
  assert.deepEqual(longestDryRun([empty, shop(8, [null, ...Array(4).fill("DA_Lux19")]), empty], ["DA_Leona19"]), { start: 0, length: 1 });
  const rounds = [round("4-2", { rolls: 3, shops: [empty, empty] }), round("4-5", { rolls: 9, shops: [] })];
  assert.equal(biggestRolldown(track(rounds)), "4-2");
});

test("3-star moments find the last copy's shop, and rolls after the last one are counted", () => {
  const empty = shop(8, Array(5).fill("DA_Zeri19"));
  const lux = shop(8, ["DA_Lux19", ...Array(4).fill("DA_Zeri19")]);
  const units = [{ api_name: "DA_Lux19", stars: 3, items: [] }, { api_name: "DA_Leona19", stars: 2, items: [] }];
  const starRound = round("4-3", { rolls: 5, shops: [empty, lux, empty, lux, empty, empty], star_ups: [
    { unit: "DA_Leona19", stars: 2, shop: 0 }, { unit: "DA_LuxStage19", stars: 3, shop: 2 }] });
  const after = round("4-6", { rolls: 4, shops: Array(5).fill(empty) });
  const played = game(1, { units, track: track([starRound, after]) });
  assert.deepEqual(threeStarMoments(played.track, ["DA_Lux19", "DA_Leona19"], assets), [{ id: "DA_Lux19", round: starRound, shop: 3 }]);
  const found = rollsAfterStars(played, assets);
  assert.deepEqual([found.rolls, found.atLeast], [6, false]);
  assert.equal(rolldownOdds(played.track, after, ["DA_Lux19"], assets), null, "a finished unit has nothing left to find");
  const cut = game(1, { units, track: track([starRound, { ...after, partial: true }]) });
  assert.equal(rollsAfterStars(cut, assets).atLeast, true);
  const noLog = game(1, { units, track: track([{ ...starRound, star_ups: undefined }, after]) });
  assert.equal(rollsAfterStars(noLog, assets), null);
});

test("a merge that waited for the board counts in the round of its last copy", () => {
  const empty = shop(8, Array(5).fill("DA_Zeri19"));
  const lux = shop(8, ["DA_Lux19", ...Array(4).fill("DA_Zeri19")]);
  const units = [{ api_name: "DA_Lux19", stars: 3, items: [] }, { api_name: "DA_Leona19", stars: 3, items: [] }];
  const rolled = round("4-3", { rolls: 3, shops: [lux, empty, lux, empty] });
  const merged = round("4-5", { rolls: 2, shops: [empty, empty, empty], star_ups: [
    { unit: "DA_Leona19", stars: 3, shop: 0 }, { unit: "DA_Lux19", stars: 3, shop: 0, copy_round: "4-3" }] });
  const played = game(1, { units, track: track([rolled, merged]) });
  assert.deepEqual(threeStarMoments(played.track, ["DA_Lux19", "DA_Leona19"], assets), [
    { id: "DA_Lux19", round: rolled, shop: 2 }, { id: "DA_Leona19", round: merged, shop: 0 }]);
  assert.equal(rollsAfterStars(played, assets).rolls, 2, "counted from the last unit to finish");
});

test("shops after a 3-star no longer count as bad luck", () => {
  const hit = shop(6, ["DA_Lux19", ...Array(4).fill("DA_Zeri19")]);
  const dry = Array(30).fill(shop(6, Array(5).fill("DA_Zeri19")));
  const luck = star_ups => shopLuckFinding(game(1, {
    units: [{ api_name: "DA_Lux19", stars: 3, items: ["A", "B", "C"] }],
    track: track([round("4-3", { level: 6, rolls: 30, shops: [hit, ...dry], star_ups })]),
  }), assets);
  assert.equal(luck(undefined).kind, "unlucky");
  assert.equal(luck([{ unit: "DA_Lux19", stars: 3, shop: 0 }]).numbers.shops, 1);
});

test("shop luck judges the other rolled champions when the carry is an unlock", () => {
  const played = game(1, { units: boardUnits, track: track([round("4-2", { level: 8, shops: fillShops(20, 8, "DA_Lux19", 0) })]) });
  const found = shopLuckFinding(played, assets);
  assert.deepEqual([found.kind, found.ids, found.name], ["unlucky", ["DA_Leona19"], "Leona"]);
});

test("recap board labels describe the queried rank preset", () => {
  for (const tier of ["IRON", "BRONZE", "SILVER"]) {
    assert.deepEqual(rankPresetForTier({ tier }), { preset: "all", label: "All ranks", boardsLabel: "All-rank boards" });
  }
  for (const tier of ["MASTER", "GRANDMASTER"]) {
    assert.deepEqual(rankPresetForTier({ tier }), { preset: "master_plus", label: "Master+", boardsLabel: "Master+ boards" });
  }
  assert.equal(rankPresetForTier({ tier: "DIAMOND" }).boardsLabel, "Diamond+ boards");
});
