// Shop odds practice rolls. The hit odds per slot mirror rollHitChances in rollOdds.ts:
// roll the cost first, then the target's share of that cost's remaining pool.
export type SimUnit = { id: string; name: string; cost: number };
export type SimOdds = readonly (number | null)[];
export type RollSimConfig = {
  target: SimUnit;
  copies: number;
  pool: number;
  odds: SimOdds;
  owned: number;
  taken: number;
  gold: number;
  unitsByCost: Partial<Record<number, readonly SimUnit[]>>;
};
export type SimSlot = { unit: SimUnit; hit: boolean };
export type SimState = { gold: number; rolls: number; found: number; shop: readonly SimSlot[]; turn: number };

const COSTS = [1, 2, 3, 4, 5] as const;

export function startSim(gold: number): SimState {
  return { gold: Math.max(0, Math.floor(gold)), rolls: 0, found: 0, shop: [], turn: 0 };
}

export function rollCost(odds: SimOdds, rng: () => number): number {
  const threshold = rng() * 100;
  let total = 0;
  for (let index = 0; index < COSTS.length; index += 1) {
    total += Math.max(0, odds[index] ?? 0);
    if (threshold < total) return COSTS[index];
  }
  for (let index = COSTS.length - 1; index >= 0; index -= 1) {
    if ((odds[index] ?? 0) > 0) return COSTS[index];
  }
  return COSTS[0];
}

function fallbackUnit(cost: number): SimUnit {
  return { id: `cost-${cost}`, name: `${cost}-cost unit`, cost };
}

/** One roll costs 2 gold and fills five slots. Target copies bought this roll leave the pool at once. */
export function rollOnce(state: SimState, config: RollSimConfig, rng: () => number = Math.random): SimState {
  if (state.gold < 2) return state;
  const owned = Math.max(0, config.owned);
  const taken = Math.max(0, config.taken);
  const maxFound = Math.max(0, config.copies - owned - taken);
  let found = Math.min(Math.max(0, state.found), maxFound);
  let targetLeft = config.copies - owned - taken - found;
  let poolLeft = config.pool - owned - taken - found;
  const targetCost = Math.max(1, Math.min(5, config.target.cost));
  const shop: SimSlot[] = [];

  for (let slot = 0; slot < 5; slot += 1) {
    const cost = rollCost(config.odds, rng);
    let hit = false;
    if (cost === targetCost && targetLeft > 0 && poolLeft > 0 && rng() < targetLeft / poolLeft) {
      hit = true;
      found += 1;
      targetLeft -= 1;
      poolLeft -= 1;
    }
    if (hit) {
      shop.push({ unit: config.target, hit: true });
      continue;
    }
    const others = (config.unitsByCost[cost] ?? []).filter(unit => unit.id !== config.target.id);
    const unit = others.length
      ? others[Math.min(others.length - 1, Math.floor(rng() * others.length))]
      : fallbackUnit(cost);
    shop.push({ unit, hit: false });
  }

  return { gold: state.gold - 2, rolls: state.rolls + 1, found, shop, turn: state.turn + 1 };
}

export function rollDown(config: RollSimConfig, rng: () => number = Math.random): SimState {
  let state = startSim(config.gold);
  while (state.gold >= 2) state = rollOnce(state, config, rng);
  return state;
}

/** Bench slots: three one-star copies merge into one two-star. */
export function benchSlots(copies: number): { stars: 1 | 2; copies: number }[] {
  const total = Math.max(0, Math.floor(copies));
  const slots: { stars: 1 | 2; copies: number }[] = [];
  for (let index = 0; index < total % 3; index += 1) slots.push({ stars: 1, copies: 1 });
  for (let index = 0; index < Math.floor(total / 3); index += 1) slots.push({ stars: 2, copies: 3 });
  return slots;
}
