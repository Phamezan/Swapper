export type AugmentTierName = "Silver" | "Gold" | "Prismatic";
export const AUGMENT_TIERS: AugmentTierName[] = ["Silver", "Gold", "Prismatic"];
export const AUGMENT_OPENING: Record<AugmentTierName, string> = { Silver: "26%", Gold: "65%", Prismatic: "9%" };
export const AUGMENT_PATHS: { first: AugmentTierName; second: AugmentTierName; third: AugmentTierName; chance: string }[] = [
  { first: "Silver", second: "Silver", third: "Gold", chance: "4.59%" },
  { first: "Silver", second: "Silver", third: "Prismatic", chance: "4.59%" },
  { first: "Silver", second: "Gold", third: "Gold", chance: "11.01%" },
  { first: "Silver", second: "Gold", third: "Prismatic", chance: "4.59%" },
  { first: "Silver", second: "Prismatic", third: "Prismatic", chance: "0.92%" },
  { first: "Gold", second: "Silver", third: "Gold", chance: "16.51%" },
  { first: "Gold", second: "Silver", third: "Prismatic", chance: "1.83%" },
  { first: "Gold", second: "Gold", third: "Gold", chance: "20.18%" },
  { first: "Gold", second: "Gold", third: "Prismatic", chance: "11.01%" },
  { first: "Gold", second: "Prismatic", third: "Silver", chance: "5.5%" },
  { first: "Gold", second: "Prismatic", third: "Gold", chance: "9.17%" },
  { first: "Gold", second: "Prismatic", third: "Prismatic", chance: "0.92%" },
  { first: "Prismatic", second: "Silver", third: "Gold", chance: "3.67%" },
  { first: "Prismatic", second: "Silver", third: "Prismatic", chance: "0.92%" },
  { first: "Prismatic", second: "Gold", third: "Gold", chance: "1.83%" },
  { first: "Prismatic", second: "Gold", third: "Prismatic", chance: "0.92%" },
  { first: "Prismatic", second: "Prismatic", third: "Gold", chance: "0.92%" },
  { first: "Prismatic", second: "Prismatic", third: "Prismatic", chance: "0.92%" },
];

function weightOf(chance: string) {
  return Number(chance.replace("%", ""));
}

/** Whole percents, rounded on their own, matching the published 3-2 line (36 / 61 / 4). */
export function wholePercents(weights: Partial<Record<AugmentTierName, number>>) {
  const total = AUGMENT_TIERS.reduce((sum, tier) => sum + (weights[tier] ?? 0), 0);
  if (!total) return [];
  return AUGMENT_TIERS.flatMap((tier) => {
    const percent = Math.round(((weights[tier] ?? 0) / total) * 100);
    return percent > 0 ? [{ tier, percent }] : [];
  });
}

export function secondTierOdds(first: AugmentTierName) {
  const weights: Partial<Record<AugmentTierName, number>> = {};
  for (const path of AUGMENT_PATHS) {
    if (path.first !== first) continue;
    weights[path.second] = (weights[path.second] ?? 0) + weightOf(path.chance);
  }
  return wholePercents(weights);
}

export function thirdTierOdds(first: AugmentTierName, second: AugmentTierName) {
  const weights: Partial<Record<AugmentTierName, number>> = {};
  for (const path of AUGMENT_PATHS) {
    if (path.first !== first || path.second !== second) continue;
    weights[path.third] = (weights[path.third] ?? 0) + weightOf(path.chance);
  }
  return wholePercents(weights);
}
