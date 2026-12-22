import assert from "node:assert/strict";
import test from "node:test";
import { rollHitChances } from "./rollOdds.ts";
import { benchSlots, rollDown, rollOnce, startSim } from "./rollSim.ts";

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function units(cost) {
  return [1, 2, 3].map(index => ({ id: `${cost}-unit-${index}`, name: `Unit ${cost}-${index}`, cost }));
}

const unitsByCost = Object.fromEntries([1, 2, 3, 4, 5].map(cost => [cost, units(cost)]));

function scenario(target, config) {
  return { ...config, target, unitsByCost };
}

function measured(config, trials, seed) {
  const random = seeded(seed);
  const counts = [0, 0, 0];
  for (let trial = 0; trial < trials; trial += 1) {
    const { found } = rollDown(config, random);
    for (let index = 0; index < counts.length; index += 1) if (found >= index + 1) counts[index] += 1;
  }
  return counts.map(count => count / trials * 100);
}

test("seeded roll-downs land within a small tolerance of rollHitChances", () => {
  const cases = [
    {
      label: "4-cost Vayne at level 8",
      config: scenario({ id: "Vayne", name: "Vayne", cost: 4 }, {
        copies: 10, pool: 130, odds: [15, 20, 32, 30, 3], owned: 0, taken: 0, gold: 40,
      }),
    },
    {
      label: "3-cost Ahri with copies owned and out",
      config: scenario({ id: "Ahri", name: "Ahri", cost: 3 }, {
        copies: 18, pool: 252, odds: [16, 30, 43, 10, 1], owned: 2, taken: 1, gold: 40,
      }),
    },
    {
      label: "1-cost Lillia at level 6",
      config: scenario({ id: "Lillia", name: "Lillia", cost: 1 }, {
        copies: 30, pool: 420, odds: [30, 40, 25, 5, 0], owned: 4, taken: 6, gold: 30,
      }),
    },
  ];
  for (const [index, { label, config }] of cases.entries()) {
    const expected = rollHitChances({
      shopChance: (config.odds[config.target.cost - 1] ?? 0) / 100,
      copies: config.copies, pool: config.pool, owned: config.owned, taken: config.taken,
      slots: Math.floor(config.gold / 2) * 5,
    });
    const observed = measured(config, 8000, 0xC0FFEE + index * 97);
    for (let at = 0; at < 3; at += 1) {
      assert.ok(Math.abs(observed[at] - expected[at]) < 2.5,
        `${label}: ${at + 1}+ measured ${observed[at].toFixed(1)}% vs ${expected[at]}%`);
    }
  }
});

test("gold stays non-negative and rolling stops below 2 gold", () => {
  const config = scenario({ id: "Vayne", name: "Vayne", cost: 4 }, {
    copies: 10, pool: 130, odds: [15, 20, 32, 30, 3], owned: 0, taken: 0, gold: 5,
  });
  const done = rollDown(config, seeded(7));
  assert.equal(done.gold, 1);
  assert.equal(done.rolls, 2);
  assert.equal(done.shop.length, 5);
  assert.equal(rollOnce(done, config), done);
  const broke = startSim(0);
  assert.equal(rollDown({ ...config, gold: 0 }, seeded(1)).rolls, 0);
  assert.equal(rollOnce(broke, config), broke);
});

test("no more copies appear than the pool holds", () => {
  const config = scenario({ id: "Lillia", name: "Lillia", cost: 1 }, {
    copies: 30, pool: 420, odds: [100, 0, 0, 0, 0], owned: 28, taken: 1, gold: 20,
  });
  const random = seeded(11);
  let state = startSim(config.gold);
  let hits = 0;
  while (state.gold >= 2) {
    state = rollOnce(state, config, random);
    hits += state.shop.filter(slot => slot.hit).length;
  }
  assert.equal(state.found, 1);
  assert.equal(hits, 1);
  const noneLeft = rollDown({ ...config, owned: 29, taken: 1 }, seeded(11));
  assert.equal(noneLeft.found, 0);
  assert.ok(noneLeft.shop.every(slot => slot.unit.id !== "Lillia"));
});

test("other slots show real units of the rolled cost", () => {
  const config = scenario({ id: "Vayne", name: "Vayne", cost: 4 }, {
    copies: 10, pool: 130, odds: [0, 0, 100, 0, 0], owned: 0, taken: 0, gold: 10,
  });
  const state = rollOnce(startSim(10), config, seeded(3));
  assert.equal(state.shop.length, 5);
  assert.ok(state.shop.every(slot => slot.unit.cost === 3 && unitsByCost[3].includes(slot.unit)));
});

test("three copies merge into a two-star on the bench", () => {
  assert.deepEqual(benchSlots(0), []);
  assert.deepEqual(benchSlots(1).map(slot => slot.stars), [1]);
  assert.deepEqual(benchSlots(2).map(slot => slot.stars), [1, 1]);
  assert.deepEqual(benchSlots(3).map(slot => slot.stars), [2]);
  assert.deepEqual(benchSlots(4).map(slot => slot.stars), [1, 2]);
  assert.deepEqual(benchSlots(6).map(slot => slot.stars), [2, 2]);
});

test("slots draw in order from a pool that shrinks with every copy", () => {
  // Owned 1 and out 1 leave 2 of 8: a 25% share, then 1 of 7 after the first hit.
  const target = { id: "Vayne", name: "Vayne", cost: 4 };
  const config = scenario(target, { copies: 4, pool: 10, odds: [0, 0, 0, 100, 0], owned: 1, taken: 1, gold: 2 });
  const script = [
    .5, .24,    // hit: misses if owned or out stay in the pool
    .5, .2, 0,  // miss: hits if the copies left do not drop
    .5, .13,    // hit: misses if the pool does not drop
    .5, .4,     // no copies left, so only the unit is drawn
    .5, .9,
  ];
  const state = rollOnce(startSim(2), config, () => script.shift());
  assert.deepEqual(state.shop.map(slot => slot.unit.id), ["Vayne", "4-unit-1", "Vayne", "4-unit-2", "4-unit-3"]);
  assert.equal(state.found, 2);
  assert.equal(script.length, 0);
});
