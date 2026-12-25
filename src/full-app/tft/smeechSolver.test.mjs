import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  activeSmeechTraits,
  countSmeechTraits,
  isSmeechSetSupported,
  makeSmeechSolver,
  SMEECH_BOARD_SIZE,
  SMEECH_ID,
  SMEECH_REQUIRED_TRAITS,
  verifySmeechBoard,
} from "./smeechSolver.ts";
import { EMBLEMS } from "./emblemData.ts";

function makeFixture() {
  const names = ["carry", "b", "c", "d", "e", "f", "g", "h", "cheap", "mid", "last", "pricey", SMEECH_ID];
  const champions = {};
  const traits = {};
  const items = { emblem_f: { name: "F Emblem", icon_url: null } };
  const champion_costs = {};
  const champion_traits = {};
  const trait_breakpoints = {};
  const trait_colors = {};
  const item_traits = { emblem_f: "f" };
  const champion_cards = {};
  for (const id of names) {
    champion_costs[id] = id === "pricey" ? 5 : 1;
    champions[id] = { name: id, icon_url: null };
    traits[id] = { name: id, icon_url: null };
    champion_traits[id] = { [id]: 1 };
    trait_breakpoints[id] = [1];
    trait_colors[id] = [id === "g" || id === "h" || id === SMEECH_ID ? 4 : 1];
  }
  champion_cards.pricey = { unlock: "Unlock pricey." };
  return {
    set: 19,
    champions,
    items,
    traits,
    champion_costs,
    champion_traits,
    trait_breakpoints,
    trait_colors,
    item_traits,
    champion_cards,
  };
}

function loadRealCatalog() {
  const raw = JSON.parse(readFileSync(new URL("./explorerFixture.json", import.meta.url), "utf8"));
  const cat = structuredClone(raw.catalog);
  // Mirror src-tauri/src/tft/mod.rs Beach Pop fix & enrich item_traits from EMBLEMS so emblem rules run.
  if (cat.trait_breakpoints.DA_OceanSong19?.every(n => n === 0)) {
    cat.trait_breakpoints.DA_OceanSong19 = [3, 5, 7];
    cat.trait_colors.DA_OceanSong19 = [1, 3, 5];
  }
  const traitByName = new Map(Object.entries(cat.traits).map(([id, asset]) => [asset.name.toLowerCase(), id]));
  cat.item_traits = {};
  for (const emb of EMBLEMS) {
    const base = emb.name.replace(/\s+Emblem$/i, "").toLowerCase();
    const tid = traitByName.get(base);
    if (tid && cat.items[emb.id]) cat.item_traits[emb.id] = tid;
  }
  return cat;
}

function independentActiveCount(cat, units, give = []) {
  const totals = new Map();
  for (const id of units) {
    for (const [tid, n] of Object.entries(cat.champion_traits[id] ?? {})) {
      if (cat.trait_colors[tid]?.[0] === 4) continue;
      if (!(tid in cat.traits)) continue;
      if (!((cat.trait_breakpoints[tid]?.[0] ?? 0) > 0)) continue;
      totals.set(tid, (totals.get(tid) ?? 0) + n);
    }
  }
  for (const g of give) {
    if (cat.trait_colors[g.trait]?.[0] === 4) continue;
    totals.set(g.trait, (totals.get(g.trait) ?? 0) + 1);
  }
  let count = 0;
  for (const [tid, value] of totals) {
    if (value >= cat.trait_breakpoints[tid][0]) count++;
  }
  return count;
}

test("excludes unique traits and Smeech, supports keep and 2 swaps", () => {
  const cat = makeFixture();
  const solve = makeSmeechSolver(cat);
  const base = ["carry", "b", "c", "d", "e", "f", "g", "h"];

  const keepRes = solve({ units: base, swaps: false });
  equal(keepRes.boards.length, 0);

  const swapRes = solve({ units: base, swaps: true });
  ok(swapRes.boards.length > 0);
  const best = swapRes.boards[0];
  ok(verifySmeechBoard(cat, best));
  equal(best.emblems, 0);
  equal(best.swaps, 2);
  deepEqual(best.remove.sort(), ["g", "h"]);
  equal(best.kept.concat(best.add).length, SMEECH_BOARD_SIZE);
  ok(independentActiveCount(cat, best.kept.concat(best.add), best.give) >= SMEECH_REQUIRED_TRAITS);
  ok(!best.kept.concat(best.add).includes(SMEECH_ID));

  // Passing Smeech in units ignores him completely.
  const withSmeech = solve({ units: [...base, SMEECH_ID], swaps: true });
  deepEqual(withSmeech.boards[0].remove.sort(), best.remove.sort());
  deepEqual(withSmeech.boards[0].add.sort(), best.add.sort());

  // Unsupported set returns empty.
  equal(isSmeechSetSupported({ ...cat, set: 18 }), false);
  deepEqual(makeSmeechSolver({ ...cat, set: 18 })({ units: base, swaps: true }).boards, []);
});

test("enforces emblem limits, one emblem per unit, owned emblems, and legal holders", () => {
  const cat = makeFixture();
  cat.trait_breakpoints.f = [2, 4];
  cat.trait_colors.f = [1, 5];
  const solve = makeSmeechSolver(cat);
  const base = ["carry", "b", "c", "d", "e", "f", "cheap", "mid"];

  // Needs 1 fresh emblem on f.
  const res = solve({ units: base, swaps: false });
  ok(res.boards.length > 0);
  const best = res.boards[0];
  ok(verifySmeechBoard(cat, best));
  equal(best.emblems, 1);
  equal(best.give.length, 1);
  equal(best.give[0].trait, "f");
  equal(best.give[0].owned, false);
  ok(best.give[0].unit !== "f");

  // With onlyOwned and no owned emblem -> no board.
  equal(solve({ units: base, swaps: false, onlyOwned: true }).boards.length, 0);

  // Declaring owned f emblem drops fresh count to 0.
  const ownedRes = solve({ units: base, swaps: false, owned: { f: 1 }, onlyOwned: true });
  ok(ownedRes.boards.length > 0);
  equal(ownedRes.boards[0].emblems, 0);
  equal(ownedRes.boards[0].give[0].owned, true);
  ok(verifySmeechBoard(cat, ownedRes.boards[0]));

  // Two owned emblems on a trait requiring 3 points must go on two different units.
  cat.trait_breakpoints.f = [3];
  const solve3 = makeSmeechSolver(cat);
  const twoOwned = solve3({ units: base, swaps: false, owned: { f: 2 }, onlyOwned: true });
  ok(twoOwned.boards.length > 0);
  equal(twoOwned.boards[0].give.length, 2);
  equal(new Set(twoOwned.boards[0].give.map(g => g.unit)).size, 2);
  ok(twoOwned.boards[0].give.every(g => g.unit !== "f"));
  ok(verifySmeechBoard(cat, twoOwned.boards[0]));

  // Owned + 1 fresh emblem on the same trait works too.
  const combo = solve3({ units: base, swaps: false, owned: { f: 1 }, onlyOwned: false });
  ok(combo.boards.length > 0);
  equal(combo.boards[0].emblems, 1);
  equal(combo.boards[0].give.length, 2);
  equal(new Set(combo.boards[0].give.map(g => g.unit)).size, 2);
  ok(verifySmeechBoard(cat, combo.boards[0]));
});

test("supports champions adding multiple points to one trait", () => {
  const cat = makeFixture();
  cat.trait_breakpoints.f = [3];
  cat.champion_traits.f = { f: 2 };
  cat.item_traits = {};
  const solve = makeSmeechSolver(cat);
  const res = solve({ units: ["carry", "b", "c", "d", "e", "f", "cheap", "mid"], swaps: false });
  // Without another f point, max active is 8.
  equal(res.boards.length, 0);

  cat.champion_traits.last = { last: 1, f: 1 };
  const okRes = makeSmeechSolver(cat)({ units: ["carry", "b", "c", "d", "e", "f", "cheap", "mid"], swaps: false });
  ok(okRes.boards.length > 0);
  ok(okRes.boards[0].add.includes("last"));
  equal(independentActiveCount(cat, okRes.boards[0].kept.concat(okRes.boards[0].add)), 9);
});

test("ranks by fewest new emblems, then fewest swaps, then least gold", () => {
  const cat = makeFixture();
  cat.champion_costs.cheap = 1;
  cat.champion_costs.mid = 2;
  cat.champion_costs.last = 3;
  cat.champion_costs.pricey = 5;
  cat.trait_breakpoints.f = [2];
  // 0 emblems requires adding f_helper (cost 5), while 1 emblem adds cheap (cost 1).
  cat.champions.f_helper = { name: "F Helper", icon_url: null };
  cat.champion_costs.f_helper = 5;
  cat.champion_traits.f_helper = { f: 1, mid: 1 };
  const solve = makeSmeechSolver(cat);
  const res = solve({ units: ["carry", "b", "c", "d", "e", "f", "g", "cheap"], swaps: true });
  ok(res.boards.length > 0);
  // Fewest new emblems (0) beats cheaper board that needs 1 emblem.
  equal(res.boards[0].emblems, 0);
  for (let i = 1; i < res.boards.length; i++) {
    const prev = res.boards[i - 1];
    const curr = res.boards[i];
    const key = b => [b.emblems, b.swaps, b.gold];
    const [pe, ps, pg] = key(prev);
    const [ce, cs, cg] = key(curr);
    ok(pe < ce || (pe === ce && ps < cs) || (pe === ce && ps === cs && pg <= cg));
  }
});

test("matches brute force on small random catalogs", () => {
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const randInt = n => Math.floor(rand() * n);

  for (let trial = 0; trial < 25; trial++) {
    const T = 10;
    const N = 12;
    const traits = {};
    const trait_breakpoints = {};
    const trait_colors = {};
    const items = {};
    const item_traits = {};
    for (let t = 0; t < T; t++) {
      const tid = `T${t}`;
      traits[tid] = { name: tid, icon_url: null };
      trait_breakpoints[tid] = [rand() < 0.35 ? 2 : 1];
      trait_colors[tid] = [rand() < 0.1 ? 4 : 1];
      if (rand() < 0.5) {
        const iid = `E${t}`;
        items[iid] = { name: `${tid} Emblem`, icon_url: null };
        item_traits[iid] = tid;
      }
    }
    const champions = {};
    const champion_costs = {};
    const champion_traits = {};
    const ids = [];
    for (let i = 0; i < N; i++) {
      const cid = `C${i}`;
      ids.push(cid);
      champions[cid] = { name: cid, icon_url: null };
      champion_costs[cid] = 1 + randInt(5);
      const ct = {};
      const numT = 1 + randInt(3);
      for (let k = 0; k < numT; k++) {
        const tid = `T${randInt(T)}`;
        ct[tid] = (ct[tid] ?? 0) + (rand() < 0.15 ? 2 : 1);
      }
      champion_traits[cid] = ct;
    }
    champions[SMEECH_ID] = { name: "Smeech", icon_url: null };
    champion_costs[SMEECH_ID] = 4;
    champion_traits[SMEECH_ID] = { T0: 1 };

    const cat = { set: 19, champions, items, traits, champion_costs, champion_traits, trait_breakpoints, trait_colors, item_traits, champion_cards: {} };
    const team = ids.slice(0, 6);
    const swaps = rand() < 0.5;
    const onlyOwned = rand() < 0.3;
    const owned = {};
    if (rand() < 0.4) {
      for (const [iid, tid] of Object.entries(item_traits)) {
        if (trait_colors[tid][0] !== 4 && rand() < 0.3) owned[tid] = 1;
      }
    }

    // Brute force best (emblems, swaps, gold) across all 9-unit subsets respecting team & swaps.
    let bruteBest = null;
    const teamSet = new Set(team);
    const maxSwaps = swaps ? 2 : 0;
    const maxNew = onlyOwned ? 0 : 2;
    const embByTrait = new Map();
    for (const [iid, tid] of Object.entries(item_traits)) {
      if (trait_colors[tid][0] !== 4 && !embByTrait.has(tid)) embByTrait.set(tid, iid);
    }

    function canAssign(board, reqs) {
      if (reqs.length > board.length) return false;
      const used = new Set();
      function bt(i) {
        if (i === reqs.length) return true;
        const tid = reqs[i];
        for (const u of board) {
          if (used.has(u) || (champion_traits[u][tid] ?? 0) > 0) continue;
          used.add(u);
          if (bt(i + 1)) return true;
          used.delete(u);
        }
        return false;
      }
      return bt(0);
    }

    function evalBoard(board) {
      const removed = team.filter(u => !board.includes(u)).length;
      if (removed > maxSwaps) return;
      const gold = board.filter(u => !teamSet.has(u)).reduce((s, u) => s + champion_costs[u], 0);
      const baseCounts = countSmeechTraits(cat, board);
      const baseActive = new Set(activeSmeechTraits(cat, baseCounts));
      const allNonUnique = Object.keys(traits).filter(t => trait_colors[t][0] !== 4);
      // Try all subsets of fresh emblems (0..maxNew) and owned emblems.
      const eligibleOwned = [];
      for (const [tid, n] of Object.entries(owned)) {
        if (!embByTrait.has(tid)) continue;
        for (let k = 0; k < n; k++) eligibleOwned.push(tid);
      }
      for (let fresh = 0; fresh <= maxNew; fresh++) {
        if (bruteBest && (fresh > bruteBest[0] || (fresh === bruteBest[0] && removed > bruteBest[1]) || (fresh === bruteBest[0] && removed === bruteBest[1] && gold >= bruteBest[2]))) {
          break;
        }
        const short = allNonUnique.filter(t => embByTrait.has(t) && !baseActive.has(t));
        const tryFresh = (start, chosen) => {
          if (chosen.length === fresh) {
            const needCounts = { ...baseCounts };
            for (const tid of chosen) needCounts[tid] = (needCounts[tid] ?? 0) + 1;
            const activeAfterFresh = activeSmeechTraits(cat, needCounts).length;
            const extraNeeded = 9 - activeAfterFresh;
            if (extraNeeded <= 0) {
              if (canAssign(board, chosen)) {
                bruteBest = [fresh, removed, gold];
                return true;
              }
              return false;
            }
            // Pick any subset of eligibleOwned that activates extraNeeded more traits.
            const ownedTraits = Object.keys(owned).filter(t => embByTrait.has(t) && (needCounts[t] ?? 0) < trait_breakpoints[t][0] && (needCounts[t] ?? 0) + owned[t] >= trait_breakpoints[t][0]);
            if (ownedTraits.length < extraNeeded) return false;
            const pickO = (s, picked) => {
              if (picked.length === extraNeeded) {
                const reqs = chosen.slice();
                for (const tid of picked) {
                  for (let k = needCounts[tid] ?? 0; k < trait_breakpoints[tid][0]; k++) reqs.push(tid);
                }
                if (canAssign(board, reqs)) {
                  bruteBest = [fresh, removed, gold];
                  return true;
                }
                return false;
              }
              for (let i = s; i <= ownedTraits.length - (extraNeeded - picked.length); i++) {
                picked.push(ownedTraits[i]);
                if (pickO(i + 1, picked)) return true;
                picked.pop();
              }
              return false;
            };
            return pickO(0, []);
          }
          for (let i = start; i <= short.length - (fresh - chosen.length); i++) {
            chosen.push(short[i]);
            if (tryFresh(i + 1, chosen)) return true;
            chosen.pop();
          }
          return false;
        };
        if (tryFresh(0, [])) return;
      }
    }

    const combo = [];
    function gen(idx) {
      if (combo.length === 9) { evalBoard(combo); return; }
      for (let i = idx; i <= ids.length - (9 - combo.length); i++) {
        combo.push(ids[i]);
        gen(i + 1);
        combo.pop();
      }
    }
    gen(0);

    const solverRes = makeSmeechSolver(cat)({ units: team, swaps, owned, onlyOwned, top: 6 });
    const solverBest = solverRes.boards[0] ? [solverRes.boards[0].emblems, solverRes.boards[0].swaps, solverRes.boards[0].gold] : null;
    for (const b of solverRes.boards) ok(verifySmeechBoard(cat, b), `trial ${trial} invalid board`);
    deepEqual(solverBest, bruteBest, `trial ${trial} mismatch (swaps=${swaps}, onlyOwned=${onlyOwned}, owned=${JSON.stringify(owned)})`);
  }
});

test("reviewer regression: mixed owned+fresh emblems never drop owned emblems or miss 1-fresh holder fits", () => {
  const realCat = loadRealCatalog();
  const realSolve = makeSmeechSolver(realCat);
  // Case a: exact live board that previously returned 8 active traits and dropped owned Bodyguard Emblem.
  const unitsA = ["DA_Olaf19", "DA_Jinx19", "DA_Nunu19", "DA_Mel19", "DA_Vayne19", "DA_Illaoi19", "DA_Braum19", "DA_Swain19", "DA_Tristana19"];
  const ownedA = {
    DA_Bodyguard19: 1, DA_IonicSpark19: 1, DA_Pentakill19: 1, DA_Jazz19: 1, DA_Swiftstriker19: 1,
    DA_Renegade19: 1, DA_Virtuosos19: 1, DA_Choreographer19: 1, DA_Manager19: 1, DA_Mosher19: 1, DA_Prodigy19: 1,
  };
  const resA = realSolve({ units: unitsA, owned: ownedA });
  ok(resA.boards.length > 0, "case a must find a board");
  for (const board of resA.boards) {
    ok(verifySmeechBoard(realCat, board), "case a board failed verifySmeechBoard");
    ok(independentActiveCount(realCat, board.kept.concat(board.add), board.give) >= 9, "case a must have >=9 active traits");
  }

  // Case b: five 2-point traits with 2 owned emblems each (10 emblems > 9 units); spending 1 fresh emblem on t9 unlocks 9 traits.
  const catB = { set: 19, champions: { [SMEECH_ID]: { name: "Smeech", icon_url: null } }, champion_costs: {}, champion_traits: {}, traits: {}, trait_colors: {}, trait_breakpoints: {}, items: {}, item_traits: {}, champion_cards: {} };
  for (let i = 0; i < 10; i++) {
    const t = `t${i}`;
    catB.traits[t] = { name: t, icon_url: null };
    catB.trait_colors[t] = [1];
    catB.trait_breakpoints[t] = [i >= 4 && i < 9 ? 2 : 1];
    if (i >= 4) {
      catB.items[t] = { name: `${t} Emblem`, icon_url: null };
      catB.item_traits[t] = t;
    }
  }
  const unitsB = [];
  for (let i = 0; i < 9; i++) {
    const u = `u${i}`;
    unitsB.push(u);
    catB.champions[u] = { name: u, icon_url: null };
    catB.champion_costs[u] = 1;
    catB.champion_traits[u] = { [`t${i % 4}`]: 1 };
  }
  const resB = makeSmeechSolver(catB)({ units: unitsB, owned: { t4: 2, t5: 2, t6: 2, t7: 2, t8: 2 } });
  equal(resB.boards.length > 0, true, "case b must find the 1-fresh-emblem solution");
  equal(resB.boards[0].emblems, 1);
  ok(verifySmeechBoard(catB, resB.boards[0]));

  // Verify fixed-seed fuzz (300 cases) with owned multi-trait emblems, onlyOwned, swaps, hidden costs, multi-point traits.
  let seed = 3380;
  const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 8) % n; };
  for (let k = 0; k < 300; k++) {
    const a = { set: 19, champions: { [SMEECH_ID]: { name: "Smeech", icon_url: null } }, champion_costs: {}, champion_traits: {}, traits: {}, trait_colors: {}, trait_breakpoints: {}, items: {}, item_traits: {}, champion_cards: {} };
    const owned = {};
    for (let i = 0; i < 12; i++) {
      const t = `t${i}`;
      a.traits[t] = { name: t, icon_url: null };
      a.trait_colors[t] = [i === 11 ? 4 : 1];
      a.trait_breakpoints[t] = [1 + rand(4)];
      if (rand(5) > 0) {
        a.items[t] = { name: t, icon_url: null };
        a.item_traits[t] = t;
        if (k % 3 && rand(2)) owned[t] = 1 + rand(2);
      }
    }
    for (let i = 0; i < 12; i++) {
      const ts = {};
      for (let j = 0; j < 2 + rand(2); j++) ts[`t${rand(12)}`] = 1 + rand(3);
      const u = `u${i}`;
      a.champions[u] = { name: u, icon_url: null };
      a.champion_costs[u] = [0, 1, 1, 2, 4, 7][rand(6)];
      a.champion_traits[u] = ts;
      if (rand(5) === 0) a.champion_cards[u] = { unlock: "cond" };
    }
    const q = {
      units: Array.from({ length: rand(13) }, (_, i) => `u${i}`),
      swaps: Boolean(rand(2)),
      onlyOwned: k % 3 === 2,
      hideUnlock: !rand(3),
      hideCost: { 4: !rand(3), 7: !rand(3) },
      top: 1 + rand(6),
      owned,
    };
    const out = makeSmeechSolver(a)(q);
    for (const b of out.boards) ok(verifySmeechBoard(a, b), `fuzz ${k} invalid`);
  }
});

test("real preview catalog: known boards and timings for 0, 1, 4, 8 picked units", () => {
  const cat = loadRealCatalog();
  const solve = makeSmeechSolver(cat);
  const byName = name => Object.entries(cat.champions).find(([, c]) => c.name === name)?.[0];
  const four = ["Kayn", "Kobuko", "Ziggs", "Katarina"].map(byName);
  const eight = [...four, ...["Gnar", "Olaf", "Elise", "Taric"].map(byName)];
  const pk = Object.entries(cat.traits).find(([, t]) => t.name === "Pentakill")[0];

  const cases = [
    ["0 units", { units: [] }],
    ["1 unit (Kayn)", { units: [byName("Kayn")] }],
    ["4 units", { units: four }],
    ["8 units (keep, Pentakill emb)", { units: eight, owned: { [pk]: 1 }, onlyOwned: true, hideCost: { 4: true, 5: true, 7: true } }],
    ["8 units (swaps, Pentakill emb)", { units: eight, swaps: true, owned: { [pk]: 1 }, onlyOwned: true, hideCost: { 4: true, 5: true, 7: true } }],
  ];
  for (const [label, q] of cases) {
    const t0 = performance.now();
    const res = solve(q);
    const ms = performance.now() - t0;
    for (const b of res.boards) {
      ok(verifySmeechBoard(cat, b), `${label} failed verify`);
      equal(independentActiveCount(cat, b.kept.concat(b.add), b.give) >= 9, true);
    }
    console.log(`  [bench] ${label}: ${ms.toFixed(1)} ms, ${res.nodes} nodes, ${res.boards.length} boards, best=${res.boards[0] ? `${res.boards[0].gold}g/${res.boards[0].swaps}s/${res.boards[0].emblems}e` : "none"}`);
  }

  // Known answers matching the mockup self-check.
  const a = solve({ units: four }).boards;
  equal(a[0].gold, 7);
  equal(a[0].emblems, 0);
  const noKeep = solve({ units: eight, owned: { [pk]: 1 }, onlyOwned: true, hideCost: { 4: true, 5: true, 7: true } }).boards;
  equal(noKeep.length, 0);
  const withSwap = solve({ units: eight, swaps: true, owned: { [pk]: 1 }, onlyOwned: true, hideCost: { 4: true, 5: true, 7: true } }).boards[0];
  equal(withSwap.gold, 3);
  equal(withSwap.swaps, 1);
  deepEqual(withSwap.remove, [byName("Taric")]);
  equal(withSwap.give[0].unit, byName("Kayn"));
});
