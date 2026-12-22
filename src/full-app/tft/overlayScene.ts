export type SceneUnit = { name: string; cost: number };

export const PLAN_UNITS: readonly SceneUnit[] = [
  { name: "Vayne", cost: 4 },
  { name: "Graves", cost: 4 },
  { name: "Zac", cost: 4 },
  { name: "Viego", cost: 3 },
  { name: "Yone", cost: 4 },
];

const FILLER_UNITS: readonly SceneUnit[] = [
  { name: "Pyke", cost: 5 },
  { name: "K'Sante", cost: 3 },
  { name: "Malzahar", cost: 3 },
  { name: "Leona", cost: 4 },
  { name: "Kayle", cost: 4 },
  { name: "Garen", cost: 4 },
  { name: "Alune", cost: 4 },
  { name: "Jax", cost: 2 },
  { name: "Zeri", cost: 5 },
  { name: "Nasus", cost: 2 },
  { name: "Qiyana", cost: 2 },
  { name: "Gragas", cost: 2 },
];

export const PLAN_NAMES: ReadonlySet<string> = new Set(PLAN_UNITS.map(unit => unit.name));

export const BOARD_UNITS: readonly { name: string; cell: number; stars: number }[] = [
  { name: "Vayne", cell: 27, stars: 2 },
  { name: "Graves", cell: 2, stars: 2 },
  { name: "Zac", cell: 5, stars: 2 },
  { name: "Viego", cell: 23, stars: 2 },
  { name: "Yone", cell: 24, stars: 2 },
];

export const PANEL_CARRIES: readonly string[] = ["Vayne", "Graves", "Zac"];

export const PLAYER_HEALTH: readonly number[] = [92, 81, 74, 60, 52, 33, 18];

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(list: readonly T[], rand: () => number): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Two planned units and three others, so marks and the veil always have something to show. */
export function dealShop(round: number): SceneUnit[] {
  const rand = random(Math.imul(round + 1, 2654435761));
  return shuffled([
    ...shuffled(PLAN_UNITS, rand).slice(0, 2),
    ...shuffled(FILLER_UNITS, rand).slice(0, 3),
  ], rand);
}

const OPPONENT_ORDER = [4, 0, 6, 2, 5, 1, 3];

/** Up to three marked seats; the set changes each round like TFT's next-opponent swords. */
export function opponentsForRound(round: number): number[] {
  const start = (((round * 2) % OPPONENT_ORDER.length) + OPPONENT_ORDER.length) % OPPONENT_ORDER.length;
  return [0, 1, 2].map(offset => OPPONENT_ORDER[(start + offset) % OPPONENT_ORDER.length]).sort((a, b) => a - b);
}

/** Mirrors hud::xp in src-tauri/src/overlay/render/tft/paint/hud.rs: gold minus cost, only when gold covers it. */
export function xpLines(gold: number, cost: number): { cost: number; gold: number; left: number | null } {
  return { cost, gold, left: gold >= cost ? gold - cost : null };
}

/** Mirrors mark() in src-tauri/src/overlay/render/tft/shop.rs: Shop marks gates the veil. */
export function shopVeilActive(shopMarks: boolean, shopVeil: boolean): boolean {
  return shopMarks && shopVeil;
}
