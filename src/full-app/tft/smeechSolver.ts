// Exact branch-and-bound solver for Set 19 Smeech unlock boards.
// Mirrors the rules in src-tauri/src/tft/smeech.rs (board size 9, 9 active non-unique traits,
// first breakpoint only, unique trait color 4 excluded, Smeech excluded, up to 2 swaps,
// up to 2 new emblems with at most 1 new emblem per trait and legal holders). Unlike smeech.rs,
// players can pick any units they hold, declare owned emblems, cap emblems per unit at 1,
// and filter additions.

import type { Assets } from "./model.ts";

export const SMEECH_ID = "DA_Smeech19";
export const SMEECH_BOARD_SIZE = 9;
export const SMEECH_REQUIRED_TRAITS = 9;
export const SMEECH_MAX_SWAPS = 2;
export const SMEECH_MAX_NEW_EMBLEMS = 2;

export type SmeechEmblemGrant = {
  unit: string;
  trait: string;
  item: string;
  owned: boolean;
};

export type SmeechSolvedBoard = {
  emblems: number;
  swaps: number;
  gold: number;
  kept: string[];
  add: string[];
  remove: string[];
  give: SmeechEmblemGrant[];
};

export type SmeechQuery = {
  units: readonly string[];
  swaps?: boolean;
  hideUnlock?: boolean;
  hideCost?: Readonly<Partial<Record<number, boolean>>>;
  owned?: Readonly<Record<string, number>>;
  onlyOwned?: boolean;
  top?: number;
};

export type SmeechCatalog = Pick<
  Assets,
  "set" | "champions" | "items" | "traits" | "champion_costs" | "champion_traits" | "trait_breakpoints" | "trait_colors" | "item_traits" | "champion_cards"
>;

export type SmeechResult = {
  boards: SmeechSolvedBoard[];
  nodes: number;
};

type Piece = {
  id: string;
  cost: number;
  unlockable: boolean;
  traits: [traitIdx: number, value: number][];
  traitPoints: number;
  traitMask: Set<number>;
};

export type SmeechRules = {
  traitIds: string[];
  traitIndex: Map<string, number>;
  firstStep: Int16Array;
  emblemItemByTrait: Map<number, string>;
  hasEmblem: Uint8Array;
  pieces: Piece[];
  byId: Map<string, Piece>;
  maxTraitValue: number;
  supported: boolean;
};

export function isSmeechSetSupported(assets: SmeechCatalog | null | undefined): boolean {
  return Boolean(assets && assets.set === 19 && assets.champions[SMEECH_ID]);
}

/** Canonical trait-id -> emblem item-id map for non-unique traits present in the catalog. */
export function smeechEmblemItems(assets: SmeechCatalog): Map<string, string> {
  const result = new Map<string, string>();
  const nonUnique = new Set<string>();
  for (const [id, steps] of Object.entries(assets.trait_breakpoints)) {
    if (steps.length > 0 && steps[0] > 0 && id in assets.traits && assets.trait_colors[id]?.[0] !== 4) {
      nonUnique.add(id);
    }
  }
  const entries = Object.entries(assets.item_traits)
    .filter(([item, traitId]) => item in assets.items && nonUnique.has(traitId))
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [item, traitId] of entries) {
    if (!result.has(traitId)) result.set(traitId, item);
  }
  return result;
}

export function isUnlockableChampion(assets: SmeechCatalog, id: string): boolean {
  return Boolean(assets.champion_cards?.[id]?.unlock);
}

/** Champions a player can pick or buy in Set 19 (matches smeech.rs candidate filter). */
export function smeechPlayableIds(assets: SmeechCatalog): string[] {
  return Object.entries(assets.champion_costs)
    .filter(([id, cost]) =>
      cost > 0 &&
      id !== SMEECH_ID &&
      id in assets.champions &&
      Object.keys(assets.champion_traits[id] ?? {}).length > 0
    )
    .map(([id]) => id);
}

export function buildSmeechRules(assets: SmeechCatalog): SmeechRules {
  const supported = isSmeechSetSupported(assets);
  const traitIds: string[] = [];
  const stepsList: number[] = [];
  for (const [id, steps] of Object.entries(assets.trait_breakpoints)) {
    if (steps.length > 0 && steps[0] > 0 && id in assets.traits && assets.trait_colors[id]?.[0] !== 4) {
      traitIds.push(id);
      stepsList.push(steps[0]);
    }
  }
  const traitIndex = new Map<string, number>();
  traitIds.forEach((id, i) => traitIndex.set(id, i));
  const firstStep = Int16Array.from(stepsList);

  const emblemItemByTrait = new Map<number, string>();
  const hasEmblem = new Uint8Array(traitIds.length);
  const emblemEntries = Object.entries(assets.item_traits)
    .filter(([item, traitId]) => item in assets.items && traitIndex.has(traitId))
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [item, traitId] of emblemEntries) {
    const idx = traitIndex.get(traitId)!;
    if (!emblemItemByTrait.has(idx)) {
      emblemItemByTrait.set(idx, item);
      hasEmblem[idx] = 1;
    }
  }

  let maxTraitValue = 1;
  const pieces: Piece[] = [];
  const byId = new Map<string, Piece>();
  for (const id of smeechPlayableIds(assets)) {
    const cost = assets.champion_costs[id];
    const traitMap = new Map<number, number>();
    for (const [tid, n] of Object.entries(assets.champion_traits[id] ?? {})) {
      const idx = traitIndex.get(tid);
      if (idx === undefined || n <= 0) continue;
      const next = (traitMap.get(idx) ?? 0) + n;
      traitMap.set(idx, next);
      if (next > maxTraitValue) maxTraitValue = next;
    }
    const traits = [...traitMap.entries()];
    const traitPoints = traits.reduce((sum, [, v]) => sum + v, 0);
    const piece: Piece = {
      id,
      cost,
      unlockable: isUnlockableChampion(assets, id),
      traits,
      traitPoints,
      traitMask: new Set(traits.map(([idx]) => idx)),
    };
    pieces.push(piece);
    byId.set(id, piece);
  }

  return {
    traitIds,
    traitIndex,
    firstStep,
    emblemItemByTrait,
    hasEmblem,
    pieces,
    byId,
    maxTraitValue,
    supported,
  };
}

export function countSmeechTraits(
  assets: SmeechCatalog,
  units: readonly string[],
  give: readonly { trait: string }[] = [],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const id of units) {
    for (const [tid, n] of Object.entries(assets.champion_traits[id] ?? {})) {
      if (n <= 0 || !(tid in assets.traits) || assets.trait_colors[tid]?.[0] === 4) continue;
      const step = assets.trait_breakpoints[tid]?.[0] ?? 0;
      if (step <= 0) continue;
      counts[tid] = (counts[tid] ?? 0) + n;
    }
  }
  for (const grant of give) {
    if (!(grant.trait in assets.traits) || assets.trait_colors[grant.trait]?.[0] === 4) continue;
    const step = assets.trait_breakpoints[grant.trait]?.[0] ?? 0;
    if (step <= 0) continue;
    counts[grant.trait] = (counts[grant.trait] ?? 0) + 1;
  }
  return counts;
}

export function activeSmeechTraits(
  assets: SmeechCatalog,
  counts: Readonly<Record<string, number>>,
): string[] {
  return Object.entries(counts)
    .filter(([tid, value]) => {
      const step = assets.trait_breakpoints[tid]?.[0] ?? 0;
      return step > 0 && tid in assets.traits && assets.trait_colors[tid]?.[0] !== 4 && value >= step;
    })
    .map(([tid]) => tid);
}

/** Independent verification check: 9 distinct valid units, no Smeech, >=9 active non-unique traits, legal emblems. */
export function verifySmeechBoard(assets: SmeechCatalog, board: SmeechSolvedBoard): boolean {
  const units = board.kept.concat(board.add);
  if (units.length !== SMEECH_BOARD_SIZE) return false;
  const unitSet = new Set(units);
  if (unitSet.size !== SMEECH_BOARD_SIZE) return false;
  if (unitSet.has(SMEECH_ID)) return false;
  for (const id of units) {
    if (!(assets.champion_costs[id] > 0) || !(id in assets.champions)) return false;
  }
  const usedHolders = new Set<string>();
  const freshPerTrait = new Map<string, number>();
  for (const grant of board.give) {
    if (!unitSet.has(grant.unit)) return false;
    if (usedHolders.has(grant.unit)) return false;
    usedHolders.add(grant.unit);
    if ((assets.champion_traits[grant.unit]?.[grant.trait] ?? 0) > 0) return false;
    if (assets.trait_colors[grant.trait]?.[0] === 4) return false;
    if (!(grant.item in assets.items)) return false;
    if (assets.item_traits[grant.item] !== grant.trait) return false;
    if (!grant.owned) {
      freshPerTrait.set(grant.trait, (freshPerTrait.get(grant.trait) ?? 0) + 1);
      if (freshPerTrait.get(grant.trait)! > 1) return false;
    }
  }
  const active = activeSmeechTraits(assets, countSmeechTraits(assets, units, board.give));
  return active.length >= SMEECH_REQUIRED_TRAITS;
}

type EmblemOption = {
  traitIdx: number;
  deficit: number;
  ownedUsed: number;
  fresh: number;
  holderMask: number;
  holderCount: number;
};

type EmblemRequest = {
  traitIdx: number;
  owned: boolean;
  holderMask: number;
  holderCount: number;
};

// Bitmask matching for a 9-unit board: each request takes a distinct legal holder bit.
function matchEmblems(
  reqs: EmblemRequest[],
  idx: number,
  occupiedMask: number,
  chosenUnit: Int8Array,
): boolean {
  if (idx === reqs.length) return true;
  let avail = reqs[idx].holderMask & ~occupiedMask;
  while (avail !== 0) {
    const bit = avail & -avail;
    const unitIdx = 31 - Math.clz32(bit);
    chosenUnit[idx] = unitIdx;
    if (matchEmblems(reqs, idx + 1, occupiedMask | bit, chosenUnit)) return true;
    avail ^= bit;
  }
  return false;
}

export function makeSmeechSolver(assets: SmeechCatalog) {
  const rules = buildSmeechRules(assets);
  const { traitIds, firstStep, emblemItemByTrait, hasEmblem, pieces, byId, maxTraitValue, supported } = rules;
  const T = traitIds.length;

  return function solve(
    query: SmeechQuery,
    onBetter?: (boards: SmeechSolvedBoard[], nodes: number) => void,
  ): SmeechResult {
    if (!supported) return { boards: [], nodes: 0 };

    const top = Math.max(1, query.top ?? 6);
    const maxNew = query.onlyOwned ? 0 : SMEECH_MAX_NEW_EMBLEMS;
    const owned = new Int8Array(T);
    for (const [tid, n] of Object.entries(query.owned ?? {})) {
      const idx = rules.traitIndex.get(tid);
      if (idx !== undefined && n > 0) owned[idx] = Math.min(SMEECH_BOARD_SIZE, Math.floor(n));
    }

    const seenTeam = new Set<string>();
    const team: Piece[] = [];
    for (const id of query.units) {
      if (id === SMEECH_ID || seenTeam.has(id)) continue;
      const piece = byId.get(id);
      if (!piece) continue;
      seenTeam.add(id);
      team.push(piece);
      if (team.length >= SMEECH_BOARD_SIZE) break;
    }

    const pool = pieces
      .filter(p =>
        !seenTeam.has(p.id) &&
        !(query.hideUnlock && p.unlockable) &&
        !(query.hideCost && query.hideCost[p.cost])
      )
      .sort((a, b) => a.cost - b.cost || b.traitPoints - a.traitPoints || a.id.localeCompare(b.id));

    const P = pool.length;
    const maxAddSlots = SMEECH_BOARD_SIZE + SMEECH_MAX_SWAPS;

    // wide[i][k]: sum of trait points of the k broadest units from index i onward.
    const wide: Int16Array[] = new Array(P + 1);
    const tops: number[] = [];
    for (let i = P; i >= 0; i--) {
      if (i < P) {
        tops.push(pool[i].traitPoints);
        tops.sort((a, b) => b - a);
        if (tops.length > maxAddSlots) tops.pop();
      }
      const sums = new Int16Array(maxAddSlots + 1);
      for (let k = 0; k < maxAddSlots; k++) sums[k + 1] = sums[k] + (tops[k] ?? 0);
      wide[i] = sums;
    }

    // Per-trait remaining supply from index i onward, for pruning unreachable traits.
    const suffixTrait = new Int16Array((P + 1) * T);
    for (let i = P - 1; i >= 0; i--) {
      const dst = i * T;
      const src = (i + 1) * T;
      for (let t = 0; t < T; t++) suffixTrait[dst + t] = suffixTrait[src + t];
      for (const [t, v] of pool[i].traits) suffixTrait[dst + t] += v;
    }

    // Prefix gold sum for exact minimum-cost lower bound.
    const cheap = new Int32Array(P + 1);
    for (let i = 0; i < P; i++) cheap[i + 1] = cheap[i] + pool[i].cost;

    const count = new Int16Array(T);
    for (const p of team) for (const [t, v] of p.traits) count[t] += v;

    let maxDeficit = 1;
    for (let t = 0; t < T; t++) if (firstStep[t] > maxDeficit) maxDeficit = firstStep[t];
    const needBuckets = new Int16Array(maxDeficit + 2);
    const chosenUnit = new Int8Array(SMEECH_BOARD_SIZE);

    const best: SmeechSolvedBoard[] = [];
    let worst: SmeechSolvedBoard | null = null;
    let nodes = 0;
    let swaps = 0;
    const out: Piece[] = [];
    const outSet = new Set<string>();
    const adds: Piece[] = [];

    const cmpWorst = (e: number, s: number, g: number) =>
      !worst ? -1 : e - worst.emblems || s - worst.swaps || g - worst.gold;

    // Admissible lower bound on fresh emblems needed from `nextIdx..` with `left` more units.
    // Returns maxNew + 1 to prune when reaching 9 traits is impossible.
    // At most 1 fresh emblem may apply per trait and at most maxNew total, so k fresh emblems
    // can reduce total trait deficit by at most k points.
    function minEmblemsNeeded(left: number, nextIdx: number): number {
      let active = 0;
      let possible = 0;
      const base = nextIdx * T;
      const maxNat = left * maxTraitValue;
      const natPoints = wide[nextIdx][left];
      needBuckets.fill(0);

      for (let t = 0; t < T; t++) {
        const embHere = hasEmblem[t];
        const dWithOwned = firstStep[t] - count[t] - (embHere ? owned[t] : 0);
        if (dWithOwned <= 0) {
          active++;
          possible++;
          continue;
        }
        const supply = suffixTrait[base + t];
        const canNat = supply >= dWithOwned && dWithOwned <= maxNat;
        const canEmb = maxNew > 0 && embHere && supply + 1 >= dWithOwned && dWithOwned - 1 <= maxNat;
        if (!canNat && !canEmb) continue;
        possible++;
        if (dWithOwned < needBuckets.length) needBuckets[dWithOwned]++;
      }

      if (possible < SMEECH_REQUIRED_TRAITS) return maxNew + 1;
      const need = SMEECH_REQUIRED_TRAITS - active;
      if (need <= 0) return 0;

      // Sum the `need` smallest deficits `d` using the bucket histogram.
      let deficitSum = 0;
      let rem = need;
      for (let d = 1; d < needBuckets.length && rem > 0; d++) {
        const avail = needBuckets[d];
        if (!avail) continue;
        const take = avail < rem ? avail : rem;
        deficitSum += take * d;
        rem -= take;
      }
      if (rem > 0) return maxNew + 1;

      const minFresh = deficitSum - natPoints;
      if (minFresh <= 0) return 0;
      return minFresh <= maxNew ? minFresh : maxNew + 1;
    }

    function solveEmblems(board: Piece[], options: EmblemOption[], need: number, budget: number): SmeechEmblemGrant[] | null {
      const reqs: EmblemRequest[] = [];
      const picked: EmblemOption[] = [];

      function choose(start: number, left: number, freshLeft: number, totalDeficit: number): boolean {
        if (left === 0) {
          if (totalDeficit > board.length) return false;
          reqs.length = 0;
          for (const o of picked) {
            for (let k = 0; k < o.ownedUsed; k++) {
              reqs.push({ traitIdx: o.traitIdx, owned: true, holderMask: o.holderMask, holderCount: o.holderCount });
            }
            for (let k = 0; k < o.fresh; k++) {
              reqs.push({ traitIdx: o.traitIdx, owned: false, holderMask: o.holderMask, holderCount: o.holderCount });
            }
          }
          // Most-constrained traits (fewest legal holders) first.
          reqs.sort((a, b) => a.holderCount - b.holderCount);
          return matchEmblems(reqs, 0, 0, chosenUnit);
        }
        if (left > options.length - start) return false;
        for (let i = start; i <= options.length - left; i++) {
          const o = options[i];
          if (o.fresh > freshLeft) continue;
          if (totalDeficit + o.deficit > board.length) continue;
          picked.push(o);
          if (choose(i + 1, left - 1, freshLeft - o.fresh, totalDeficit + o.deficit)) return true;
          picked.pop();
        }
        return false;
      }

      if (!choose(0, need, budget, 0)) return null;

      const grants: SmeechEmblemGrant[] = [];
      for (let i = 0; i < reqs.length; i++) {
        const req = reqs[i];
        const item = emblemItemByTrait.get(req.traitIdx);
        if (!item) return null;
        grants.push({
          unit: board[chosenUnit[i]].id,
          trait: traitIds[req.traitIdx],
          item,
          owned: req.owned,
        });
      }
      return grants;
    }

    function leaf(gold: number) {
      let active = 0;
      const options: EmblemOption[] = [];
      const kept = team.filter(p => !outSet.has(p.id));
      const board = kept.concat(adds);

      for (let t = 0; t < T; t++) {
        const deficit = firstStep[t] - count[t];
        if (deficit <= 0) {
          active++;
          continue;
        }
        if (!hasEmblem[t]) continue;
        const fresh = Math.max(0, deficit - owned[t]);
        if (fresh > 1 || fresh > maxNew) continue;

        let holderMask = 0;
        let holderCount = 0;
        for (let u = 0; u < board.length; u++) {
          if (!board[u].traitMask.has(t)) {
            holderMask |= 1 << u;
            holderCount++;
          }
        }
        if (holderCount < deficit) continue;

        options.push({
          traitIdx: t,
          deficit,
          ownedUsed: deficit - fresh,
          fresh,
          holderMask,
          holderCount,
        });
      }

      const need = Math.max(0, SMEECH_REQUIRED_TRAITS - active);
      if (need > options.length) return;

      // Order cheaper (0-fresh before 1-fresh) and smaller-deficit options first.
      options.sort((a, b) => a.fresh - b.fresh || a.deficit - b.deficit || a.holderCount - b.holderCount);

      let minBudget = 0;
      for (let i = 0; i < need; i++) minBudget += options[i].fresh;
      if (minBudget > maxNew) return;
      if (worst && cmpWorst(minBudget, swaps, gold) >= 0) return;

      for (let budget = minBudget; budget <= maxNew; budget++) {
        if (worst && cmpWorst(budget, swaps, gold) >= 0) break;
        const grants = need === 0 ? [] : solveEmblems(board, options, need, budget);
        if (!grants) continue;

        const solved: SmeechSolvedBoard = {
          emblems: budget,
          swaps,
          gold,
          kept: kept.map(p => p.id),
          add: adds.map(p => p.id),
          remove: out.map(p => p.id),
          give: grants,
        };
        if (!verifySmeechBoard(assets, solved)) continue;

        best.push(solved);
        best.sort((a, b) => a.emblems - b.emblems || a.swaps - b.swaps || a.gold - b.gold);
        if (best.length > top) best.pop();
        if (best.length === top) worst = best[top - 1];
        if (onBetter) onBetter(best.slice(), nodes);
        return;
      }
    }

    function add(start: number, left: number, gold: number) {
      if (left === 0) {
        leaf(gold);
        return;
      }
      for (let i = start; i <= P - left; i++) {
        const floor = gold + cheap[i + left] - cheap[i];
        if (worst && cmpWorst(0, swaps, floor) >= 0) break;
        const p = pool[i];
        nodes++;
        for (const [t, v] of p.traits) count[t] += v;
        const rest = left - 1;
        const nextIdx = i + 1;
        const minEmblems = minEmblemsNeeded(rest, nextIdx);
        if (minEmblems <= maxNew) {
          const minNextGold = gold + p.cost + cheap[nextIdx + rest] - cheap[nextIdx];
          if (!(worst && cmpWorst(minEmblems, swaps, minNextGold) >= 0)) {
            adds.push(p);
            add(nextIdx, rest, gold + p.cost);
            adds.pop();
          }
        }
        for (const [t, v] of p.traits) count[t] -= v;
      }
    }

    function remove(start: number, left: number) {
      if (left === 0) {
        const needed = SMEECH_BOARD_SIZE - team.length + swaps;
        if (needed < 0 || needed > P) return;
        if (minEmblemsNeeded(needed, 0) <= maxNew) {
          add(0, needed, 0);
        }
        return;
      }
      for (let i = start; i < team.length; i++) {
        const p = team[i];
        out.push(p);
        outSet.add(p.id);
        for (const [t, v] of p.traits) count[t] -= v;
        remove(i + 1, left - 1);
        out.pop();
        outSet.delete(p.id);
        for (const [t, v] of p.traits) count[t] += v;
      }
    }

    const maxSwaps = query.swaps ? Math.min(SMEECH_MAX_SWAPS, team.length) : 0;
    for (swaps = 0; swaps <= maxSwaps; swaps++) {
      const cap = worst as SmeechSolvedBoard | null;
      if (cap && cap.emblems === 0 && cap.swaps < swaps) break;
      remove(0, swaps);
    }

    return { boards: best, nodes };
  };
}
