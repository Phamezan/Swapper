import { groupCompAugments, tierRank, type AugmentRating, type CompAugment } from "./compAugments.ts";
import type { Asset } from "./model.ts";

export type SceneUnit = { apiName: string; name: string; cost: number };
export type PlannedSceneUnit = SceneUnit & { cell: number; boardStars: number; targetStars: number };
export type ShopMark = "none" | "pin" | "veil";

export const PINNED_COMP_NAME = "Vayne Graves";

export const PLAN_UNITS: readonly PlannedSceneUnit[] = [
  { apiName: "DA_Vayne19", name: "Vayne", cost: 4, cell: 27, boardStars: 2, targetStars: 3 },
  { apiName: "DA_Graves19", name: "Graves", cost: 4, cell: 2, boardStars: 1, targetStars: 2 },
  { apiName: "DA_Zac19", name: "Zac", cost: 4, cell: 5, boardStars: 2, targetStars: 2 },
  { apiName: "DA_Viego19", name: "Viego", cost: 3, cell: 23, boardStars: 2, targetStars: 3 },
  { apiName: "DA_Yone19", name: "Yone", cost: 4, cell: 24, boardStars: 2, targetStars: 2 },
];

const FILLER_UNITS: readonly SceneUnit[] = [
  { apiName: "DA_Pyke19", name: "Pyke", cost: 5 },
  { apiName: "DA_KSante19", name: "K'Sante", cost: 3 },
  { apiName: "DA_Malzahar19", name: "Malzahar", cost: 3 },
  { apiName: "DA_Leona19", name: "Leona", cost: 4 },
  { apiName: "DA_Kayle19", name: "Kayle", cost: 4 },
  { apiName: "DA_Garen19", name: "Garen", cost: 4 },
  { apiName: "DA_Alune19", name: "Alune", cost: 4 },
  { apiName: "DA_Jax19", name: "Jax", cost: 2 },
  { apiName: "DA_Zeri19", name: "Zeri", cost: 5 },
  { apiName: "DA_Nasus19", name: "Nasus", cost: 2 },
  { apiName: "DA_Qiyana19", name: "Qiyana", cost: 2 },
  { apiName: "DA_Gragas19", name: "Gragas", cost: 2 },
];

export const ALL_SCENE_UNITS: readonly SceneUnit[] = [
  ...PLAN_UNITS.map(({ apiName, name, cost }) => ({ apiName, name, cost })),
  ...FILLER_UNITS,
];

export const PLAN_NAMES: ReadonlySet<string> = new Set(PLAN_UNITS.map(unit => unit.name));

/** Derived from PLAN_UNITS so board stars always agree with shop mark targets. */
export const BOARD_UNITS: readonly { apiName: string; name: string; cost: number; cell: number; stars: number }[] =
  PLAN_UNITS.map(unit => ({ apiName: unit.apiName, name: unit.name, cost: unit.cost, cell: unit.cell, stars: unit.boardStars }));

export const PANEL_CARRIES: readonly PlannedSceneUnit[] = PLAN_UNITS.slice(0, 3);

/** The names stand in until the catalog loads. */
const PINNED_AUGMENTS: Readonly<Record<string, string>> = {
  DA_19_PyramidScheme: "Pyramid Scheme",
  DA_TrueDamage19_PainIntoPassion: "Pain into Passion",
  DA_ExpectedUnexpectedness: "Expected Unexpectedness",
  DA_PandorasItemsIIMinus: "Pandora's Items II",
  DA_19_RareCollection: "Rare Collection",
  DA_19_DemonVisionCrown: "Rock Crown",
  DA_CommerceCore: "Commerce Core",
};
export const PINNED_AUGMENT_IDS: readonly string[] = Object.keys(PINNED_AUGMENTS);

export const PLAYER_HEALTH: readonly number[] = [92, 81, 74, 60, 52, 33, 18];

export const PANEL_SCALE: Record<80 | 100 | 125 | 150, number> = {
  80: 0.48,
  100: 0.62,
  125: 0.76,
  150: 0.9,
};

/** Mirrors star_target in src-tauri/src/overlay/render/tft/plan.rs. */
export function starTarget(unit: Pick<PlannedSceneUnit, "targetStars">): number {
  return unit.targetStars === 3 ? 3 : 2;
}

export function unitReached(unit: Pick<PlannedSceneUnit, "boardStars" | "targetStars">): boolean {
  return unit.boardStars >= starTarget(unit);
}

/** Mirrors mark() in src-tauri/src/overlay/render/tft/shop.rs. */
export function shopMarkFor(
  apiName: string,
  plan: readonly PlannedSceneUnit[],
  shopMarks: boolean,
  shopVeil: boolean,
): ShopMark {
  if (!shopMarks || plan.length === 0) return "none";
  const needsCopy = plan.some(unit => unit.apiName === apiName && !unitReached(unit));
  if (needsCopy) return "pin";
  return shopVeil ? "veil" : "none";
}

/** Shrinks all four steps alike in a narrow scene, so they stay distinct beside the free column (players and XP box). */
export function panelScaleFor(scale: 80 | 100 | 125 | 150, sceneWidth: number): number {
  const base = PANEL_SCALE[scale];
  if (sceneWidth <= 0) return base;
  const maxWidth = Math.max(0, sceneWidth - 38 - 170);
  return base * Math.min(1, maxWidth / (380 * PANEL_SCALE[150]));
}

/** Ranks pinned-comp augments using real provider ratings; unrated rows stay tierless. */
export function selectSceneAugments(
  ids: readonly string[],
  assets: Record<string, Asset> | undefined,
  ratings: readonly AugmentRating[],
  source: string,
  limit = 5,
): CompAugment[] {
  const groups = groupCompAugments(ids, assets, ratings, source);
  return groups
    .flatMap(group => group.items)
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.order - b.order)
    .slice(0, limit)
    .map(row => ({ ...row, name: assets?.[row.id]?.name ?? PINNED_AUGMENTS[row.id] ?? row.name }));
}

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

/** Five distinct cards, one or two of them marked. Odd and even rolls draw from separate halves, so no card repeats in the next shop. */
export function dealShop(round: number): SceneUnit[] {
  const rand = random(Math.imul(round + 1, 2654435761));
  const half = (_: unknown, index: number) => index % 2 === round % 2;
  const picks = PLAN_UNITS.filter(unit => !unitReached(unit)).filter(half);
  const pool = [...PLAN_UNITS.filter(unitReached), ...FILLER_UNITS].filter(half);
  const rest = shuffled(pool, rand).slice(0, 5 - picks.length);
  return shuffled([...picks, ...rest], rand).map(({ apiName, name, cost }) => ({ apiName, name, cost }));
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
