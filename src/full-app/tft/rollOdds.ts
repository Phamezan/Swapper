export type RollInput = {
  shopChance: number;
  copies: number;
  pool: number;
  owned: number;
  taken: number;
  slots: number;
};

/** Total copies in a cost's shop pool assuming only the target unlock (if any) is unlocked.
 *  Mirrors `effective_pool` in `src-tauri/src/overlay/render/tft/tools.rs`. */
export function rollPoolSize(basePool: number, copies: number, targetIsUnlock: boolean): number {
  return targetIsUnlock ? basePool + copies : basePool;
}

/** Chance of hitting at least 1, 2, and 3 copies. Each shop slot can buy, so the pool shrinks. */
export function rollHitChances(input: RollInput): [number, number, number] {
  const desired = input.copies - Math.max(0, input.owned) - Math.max(0, input.taken);
  const pool = input.pool - Math.max(0, input.owned) - Math.max(0, input.taken);
  if (desired <= 0 || pool <= 0 || input.slots <= 0 || input.shopChance <= 0) return [0, 0, 0];
  const dp = [1];
  for (let slot = 0; slot < input.slots; slot += 1) {
    const next = new Array<number>(dp.length + 1).fill(0);
    for (let have = 0; have < dp.length; have += 1) {
      const weight = dp[have];
      if (!weight) continue;
      const left = desired - have;
      const remaining = pool - have;
      const hit = left > 0 && remaining > 0 ? input.shopChance * (left / remaining) : 0;
      next[have] += weight * (1 - hit);
      next[have + 1] += weight * hit;
    }
    dp.length = 0;
    dp.push(...next);
  }
  const atLeast = (count: number) => {
    let sum = 0;
    for (let index = count; index < dp.length; index += 1) sum += dp[index];
    return Math.round(sum * 1000) / 10;
  };
  return [atLeast(1), atLeast(2), atLeast(3)];
}

export function rollSlots(gold: number) {
  return Math.max(0, Math.floor(gold / 2)) * 5;
}

export const ROLL_BUDGETS = [10, 20, 30, 40, 50] as const;

export type RollBudget = { gold: number; rolls: number; slots: number; chances: [number, number, number] };

/** Copy odds for each preset roll budget from the same starting state. */
export function rollBudgets(input: Omit<RollInput, "slots">, budgets: readonly number[] = ROLL_BUDGETS): RollBudget[] {
  return budgets.map(gold => {
    const slots = rollSlots(gold);
    return { gold, rolls: slots / 5, slots, chances: rollHitChances({ ...input, slots }) };
  });
}
