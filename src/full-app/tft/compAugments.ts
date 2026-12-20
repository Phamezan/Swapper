import { abilityParts, assetName, type Asset } from "./model.ts";

export type AugmentRarity = "Silver" | "Gold" | "Prismatic";
export const AUGMENT_RARITIES: readonly AugmentRarity[] = ["Silver", "Gold", "Prismatic"];
export type AugmentRatingSource = "TFTAcademy" | "MetaTFT";
export const AUGMENT_RATING_SOURCES: readonly AugmentRatingSource[] = ["TFTAcademy", "MetaTFT"];
export type AugmentRating = { augment_api_name: string; provider: string; tier?: string | null };
export type CompAugment = {
  id: string; name: string; iconUrl: string | null; description: string;
  rarity: AugmentRarity; tier: string | null; order: number; asset?: Asset;
};
export type CompAugmentGroup = { rarity: AugmentRarity; items: CompAugment[] };

const TIER_ORDER = ["S+", "S", "A", "B", "C", "D"];
const RARITY_FALLBACK: AugmentRarity = "Gold";
export const TOP_AUGMENTS = 10;

export function rarityOf(asset?: Asset): AugmentRarity {
  return asset?.tier === 1 ? "Silver" : asset?.tier === 3 ? "Prismatic" : RARITY_FALLBACK;
}

export function tierLetter(tier: string | null | undefined): string | null {
  const value = tier?.trim().toUpperCase();
  if (!value || value === "X" || value === "UNRATED" || value === "-") return null;
  return value;
}

export function tierRank(letter: string | null): number {
  if (letter == null) return TIER_ORDER.length;
  const index = TIER_ORDER.indexOf(letter.toUpperCase());
  return index < 0 ? TIER_ORDER.length : index;
}

/** Catalog description as plain one-line copy: tags, curve placeholders and stray trailing numbers removed. */
export function augmentDescription(asset?: Asset): string {
  return abilityParts(asset?.description ?? "").map(part => part.text).join("").replace(/\s+/g, " ").trim();
}

export function augmentCount(ids: readonly string[]): number {
  return new Set(ids).size;
}

/** Display-row identity; mirrors augment_identity in the overlay's paint/reference.rs. */
export function augmentIdentity(id: string, asset?: Asset): string {
  const art = asset?.icon_url || `missing:${id}`;
  const rarity = asset?.tier ?? 0;
  const effect = augmentDescription(asset).toLowerCase();
  return `${assetName(id, asset).trim().toLowerCase()}|${art}|${rarity}|${effect}`;
}

/**
 * All of a comp's augments grouped Silver / Gold / Prismatic, each rarity sorted by the
 * selected source's tier letter (best first) with unrated augments last. Duplicate ids are ignored.
 */
export function groupCompAugments(
  ids: readonly string[], assets: Record<string, Asset> | undefined,
  ratings: readonly AugmentRating[], source: string,
): CompAugmentGroup[] {
  const letters = new Map<string, string | null>();
  for (const row of ratings) {
    if (row.provider === source && !letters.has(row.augment_api_name)) letters.set(row.augment_api_name, row.tier ?? null);
  }
  const seen = new Set<string>();
  const items: CompAugment[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const asset = assets?.[id];
    items.push({
      id, name: assetName(id, asset), iconUrl: asset?.icon_url ?? null, description: augmentDescription(asset),
      rarity: rarityOf(asset), tier: tierLetter(letters.get(id)), order: items.length, asset,
    });
  }
  return AUGMENT_RARITIES.map(rarity => ({
    rarity,
    items: items.filter(item => item.rarity === rarity)
      .sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.order - b.order),
  })).filter(group => group.items.length > 0);
}

/** Compact panel view: up to ten augments ranked by the selected source's tier letter,
 *  then Silver -> Gold -> Prismatic, then the guide's order. */
export function topCompAugments(groups: readonly CompAugmentGroup[], limit = TOP_AUGMENTS): CompAugment[] {
  const rarityRank = new Map(AUGMENT_RARITIES.map((rarity, index) => [rarity, index]));
  return groups.flatMap(group => group.items)
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier)
      || (rarityRank.get(a.rarity) ?? 0) - (rarityRank.get(b.rarity) ?? 0)
      || a.order - b.order)
    .slice(0, limit);
}

export function totalCompAugments(groups: readonly CompAugmentGroup[]): number {
  return groups.reduce((sum, group) => sum + group.items.length, 0);
}
