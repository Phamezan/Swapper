// Exact branch-and-bound solver for Set 19 Smeech unlock boards.
// Mirrors the rules in src-tauri/src/tft/smeech.rs (board size 9, 9 active non-unique traits,
// first breakpoint only, unique trait color 4 excluded, Smeech excluded, up to 2 swaps,
// up to 2 new emblems with legal holders). Unlike smeech.rs, players can also pick any units
// they hold, declare owned emblems, cap emblems per unit at 1, and filter additions.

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
  for (const grant of board.give) {
    if (!unitSet.has(grant.unit)) return false;
    if (usedHolders.has(grant.unit)) return false;
    usedHolders.add(grant.unit);
    if ((assets.champion_traits[grant.unit]?.[grant.trait] ?? 0) > 0) return false;
    if (assets.trait_colors[grant.trait]?.[0] === 4) return false;
    if (!(grant.item in assets.items)) return false;
    if (assets.item_traits[grant.item] !== grant.trait) return false;
  }
  const active = activeSmeechTraits(assets, countSmeechTraits(assets, units, board.give));
  return active.length >= SMEECH_REQUIRED_TRAITS;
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

    // Prefix gold sum for exact minimum-cost lower bound.
    const cheap = new Int32Array(P + 1);
    for (let i = 0; i < P; i++) cheap[i + 1] = cheap[i] + pool[i].cost;

    const count = new Int16Array(T);
    for (const p of team) for (const [t, v] of p.traits) count[t] += v;

    let maxDeficit = 1;
    for (let t = 0; t < T; t++) if (firstStep[t] > maxDeficit) maxDeficit = firstStep[t];
    const needBuckets = new Int16Array(maxDeficit + 2);

    const best: SmeechSolvedBoard[] = [];
    let worst: SmeechSolvedBoard | null = null;
    let nodes = 0;
    let swaps = 0;
    const out: Piece[] = [];
    const outSet = new Set<string>();
    const adds: Piece[] = [];

    const cmpWorst = (e: number, s: number, g: number) =>
      !worst ? -1 : e - worst.emblems || s - worst.swaps || g - worst.gold;

    // Upper bound on active traits reachable with `left` more units and `points` total trait points.
    function reachable(left: number, points: number): number {
      let active = 0;
      needBuckets.fill(0);
      const maxUnitsContribution = left * maxTraitValue;
      for (let t = 0; t < T; t++) {
        const d = firstStep[t] - count[t] - owned[t];
        if (d <= 0) active++;
        else if (d < needBuckets.length && d <= maxUnitsContribution) needBuckets[d]++;
      }
      for (let d = 1; d < needBuckets.length && points >= d; d++) {
        const avail = needBuckets[d];
        if (!avail) continue;
        const n = Math.min(avail, Math.floor(points / d));
        active += n;
        points -= n * d;
      }
      return active;
    }

    // Backtracking emblem assignment: at most 1 emblem per unit, holder must not already have the trait.
    function assignEmblems(
      board: Piece[],
      requests: { traitIdx: number; owned: boolean }[],
      reqIdx: number,
      usedUnit: Uint8Array,
      outGrants: SmeechEmblemGrant[],
    ): boolean {
      if (reqIdx === requests.length) return true;
      const req = requests[reqIdx];
      const item = emblemItemByTrait.get(req.traitIdx);
      if (!item) return false;
      for (let u = 0; u < board.length; u++) {
        if (usedUnit[u]) continue;
        const piece = board[u];
        if (piece.traitMask.has(req.traitIdx)) continue;
        usedUnit[u] = 1;
        outGrants.push({
          unit: piece.id,
          trait: traitIds[req.traitIdx],
          item,
          owned: req.owned,
        });
        if (assignEmblems(board, requests, reqIdx + 1, usedUnit, outGrants)) return true;
        outGrants.pop();
        usedUnit[u] = 0;
      }
      return false;
    }

    function tryPlaceAll(
      board: Piece[],
      ownedRequests: { traitIdx: number; owned: boolean }[],
      shortTraits: number[],
      freshNeeded: number,
    ): SmeechEmblemGrant[] | null {
      const total = ownedRequests.length + freshNeeded;
      if (total === 0) return [];
      if (total > board.length) return null;
      const usedUnit = new Uint8Array(board.length);
      const grants: SmeechEmblemGrant[] = [];

      if (freshNeeded === 0) {
        return assignEmblems(board, ownedRequests, 0, usedUnit, grants) ? grants : null;
      }

      // Choose `freshNeeded` traits from `shortTraits` and check legal assignment with owned emblems.
      const chosen: number[] = [];
      function pickFresh(start: number, left: number): boolean {
        if (left === 0) {
          const allRequests = ownedRequests.concat(chosen.map(traitIdx => ({ traitIdx, owned: false })));
          if (allRequests.length > board.length) return false;
          // Order most-constrained traits (fewest eligible holders) first.
          allRequests.sort((a, b) => {
            let ca = 0;
            let cb = 0;
            for (const p of board) {
              if (!p.traitMask.has(a.traitIdx)) ca++;
              if (!p.traitMask.has(b.traitIdx)) cb++;
            }
            return ca - cb;
          });
          usedUnit.fill(0);
          grants.length = 0;
          return assignEmblems(board, allRequests, 0, usedUnit, grants);
        }
        for (let i = start; i <= shortTraits.length - left; i++) {
          chosen.push(shortTraits[i]);
          if (pickFresh(i + 1, left - 1)) return true;
          chosen.pop();
        }
        return false;
      }

      return pickFresh(0, freshNeeded) ? grants : null;
    }

    function leaf(gold: number) {
      let activeWithoutOwned = 0;
      let activeWithOwned = 0;
      const shortTraits: number[] = [];
      const ownedRequests: { traitIdx: number; owned: boolean }[] = [];

      for (let t = 0; t < T; t++) {
        const c = count[t];
        const step = firstStep[t];
        if (c >= step) {
          activeWithoutOwned++;
          activeWithOwned++;
          continue;
        }
        const needWithOwned = step - c - owned[t];
        if (needWithOwned <= 0) {
          activeWithOwned++;
          if (hasEmblem[t]) {
            for (let k = c; k < step; k++) ownedRequests.push({ traitIdx: t, owned: true });
          } else {
            // Owned emblem not present in catalog; cannot activate this trait.
            continue;
          }
        } else if (needWithOwned === 1 && hasEmblem[t]) {
          shortTraits.push(t);
        }
      }

      const fresh = Math.max(0, SMEECH_REQUIRED_TRAITS - activeWithOwned);
      if (fresh > maxNew || fresh > shortTraits.length) return;
      if (worst && cmpWorst(fresh, swaps, gold) >= 0) return;

      const kept = team.filter(p => !outSet.has(p.id));
      const board = kept.concat(adds);

      // Recompute only owned emblems that are actually needed for the traits we activate.
      // When owned emblems cover more than needed, keep the smallest valid subset.
      let grants: SmeechEmblemGrant[] | null = null;
      if (ownedRequests.length === 0 && fresh === 0) {
        grants = [];
      } else {
        // Group owned requests by trait so we only spend owned emblems on traits that can actually activate.
        const ownedByTrait: { traitIdx: number; count: number }[] = [];
        for (let t = 0; t < T; t++) {
          const c = count[t];
          const step = firstStep[t];
          if (c < step && c + owned[t] >= step && hasEmblem[t]) {
            ownedByTrait.push({ traitIdx: t, count: step - c });
          }
        }
        const extraOwnedNeeded = Math.max(0, SMEECH_REQUIRED_TRAITS - fresh - activeWithoutOwned);
        if (extraOwnedNeeded === 0) {
          grants = tryPlaceAll(board, [], shortTraits, fresh);
        } else {
          // Pick `extraOwnedNeeded` traits that activate using owned emblems, preferring fewest emblems needed.
          ownedByTrait.sort((a, b) => a.count - b.count);
          const chosenOwned: { traitIdx: number; count: number }[] = [];
          const pickOwned = (start: number, left: number): boolean => {
            if (left === 0) {
              const reqs: { traitIdx: number; owned: boolean }[] = [];
              for (const entry of chosenOwned) {
                for (let k = 0; k < entry.count; k++) reqs.push({ traitIdx: entry.traitIdx, owned: true });
              }
              const placed = tryPlaceAll(board, reqs, shortTraits, fresh);
              if (placed) {
                grants = placed;
                return true;
              }
              return false;
            }
            for (let i = start; i <= ownedByTrait.length - left; i++) {
              chosenOwned.push(ownedByTrait[i]);
              if (pickOwned(i + 1, left - 1)) return true;
              chosenOwned.pop();
            }
            return false;
          };
          // Also allow using an owned emblem + 1 fresh emblem on a trait whose deficit with owned is 1.
          if (!pickOwned(0, extraOwnedNeeded) && fresh > 0) {
            const allOwnedWithFresh: { traitIdx: number; owned: boolean }[] = [];
            for (const entry of ownedByTrait) {
              for (let k = 0; k < entry.count; k++) allOwnedWithFresh.push({ traitIdx: entry.traitIdx, owned: true });
            }
            // Note: for any trait in shortTraits that also has owned[t] > 0, its owned emblems must be placed too.
            for (const st of shortTraits) {
              for (let k = 0; k < owned[st]; k++) allOwnedWithFresh.push({ traitIdx: st, owned: true });
            }
            grants = tryPlaceAll(board, allOwnedWithFresh, shortTraits, fresh);
          }
        }
      }

      // Fallback check: if a short trait had owned[t] > 0, make sure those owned emblems are actually placed.
      if (grants && fresh > 0) {
        for (const g of grants) {
          if (!g.owned) {
            const idx = rules.traitIndex.get(g.trait)!;
            if (owned[idx] > 0) {
              const haveCount = count[idx] + grants.filter(x => x.trait === g.trait).length;
              if (haveCount < firstStep[idx]) {
                const extraNeeded = firstStep[idx] - haveCount;
                const combined: { traitIdx: number; owned: boolean }[] = grants.map(x => ({
                  traitIdx: rules.traitIndex.get(x.trait)!,
                  owned: x.owned,
                }));
                for (let k = 0; k < extraNeeded; k++) combined.push({ traitIdx: idx, owned: true });
                const usedUnit = new Uint8Array(board.length);
                const retryGrants: SmeechEmblemGrant[] = [];
                grants = combined.length <= board.length && assignEmblems(board, combined, 0, usedUnit, retryGrants)
                  ? retryGrants
                  : null;
                break;
              }
            }
          }
        }
      }

      if (!grants) return;

      const solved: SmeechSolvedBoard = {
        emblems: fresh,
        swaps,
        gold,
        kept: kept.map(p => p.id),
        add: adds.map(p => p.id),
        remove: out.map(p => p.id),
        give: grants,
      };
      best.push(solved);
      best.sort((a, b) => a.emblems - b.emblems || a.swaps - b.swaps || a.gold - b.gold);
      if (best.length > top) best.pop();
      if (best.length === top) worst = best[top - 1];
      if (onBetter) onBetter(best.slice(), nodes);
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
        const can = reachable(rest, wide[i + 1][rest]);
        const minEmblems = Math.max(0, SMEECH_REQUIRED_TRAITS - can);
        const minNextGold = gold + p.cost + cheap[i + 1 + rest] - cheap[i + 1];
        if (minEmblems <= maxNew && !(worst && cmpWorst(minEmblems, swaps, minNextGold) >= 0)) {
          adds.push(p);
          add(i + 1, rest, gold + p.cost);
          adds.pop();
        }
        for (const [t, v] of p.traits) count[t] -= v;
      }
    }

    function remove(start: number, left: number) {
      if (left === 0) {
        const needed = SMEECH_BOARD_SIZE - team.length + swaps;
        if (needed < 0 || needed > P) return;
        const bound = Math.max(0, SMEECH_REQUIRED_TRAITS - reachable(needed, wide[0][Math.min(needed, maxAddSlots)]));
        if (bound <= maxNew) add(0, needed, 0);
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
