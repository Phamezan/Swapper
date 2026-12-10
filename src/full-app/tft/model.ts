export const SOURCES = ["TFTAcademy", "MetaTFT"] as const;
export type Source = typeof SOURCES[number];
export const SOURCE_ICONS: Record<Source, string> = {
  TFTAcademy: "https://tftacademy.com/favicon.svg",
  MetaTFT: "https://www.metatft.com/MetaTFTLogo.png",
};

export type Unit = {
  api_name: string;
  stars: number | null;
  items: string[];
  board_index: number | null;
};

export type Comp = {
  id: string;
  name: string;
  tier: string | null;
  source: Source;
  source_url: string;
  set: number | null;
  units: Unit[];
  traits: { api_name: string; level: number }[];
  augments: string[];
  stage_tips: { stage: string; tip: string }[];
  style: string | null;
  difficulty: string | null;
  main_champion: string | null;
  early_units: Unit[];
  carousel: string[];
};

export type CompList = { data: Comp[]; fetched_at: number; stale: boolean };
export type Asset = { name: string; icon_url: string | null };
export type Assets = {
  set: number;
  champions: Record<string, Asset>;
  items: Record<string, Asset>;
  traits: Record<string, Asset>;
  augments: Record<string, Asset>;
  champion_costs: Record<string, number>;
  champion_traits: Record<string, Record<string, number>>;
  trait_breakpoints: Record<string, number[]>;
  trait_colors: Record<string, number[]>;
  item_traits: Record<string, string>;
};

export const TIERS = ["S", "A", "B", "C", "X"] as const;
export type Tier = typeof TIERS[number];

export function tierGroup(comp: Comp): Tier {
  const tier = comp.tier?.toUpperCase();
  return TIERS.find(value => value === tier) ?? "X";
}

export function tierLabel(tier: Tier, source: Source) {
  return tier !== "X" ? `${tier} tier` : source === "TFTAcademy" ? "Situational" : "Other comps";
}

export function assetName(id: string, asset?: Asset) {
  return asset?.name ?? (id.replace(/^(?:DA_(?:\d+_)?|TFT\d*_)/i, "").replace(/\d+$/, "").replace(/_/g, " ") || id);
}

export function carries(comp: Comp) {
  const main = comp.units.find(unit => unit.api_name === comp.main_champion);
  const itemized = comp.units.filter(unit => unit !== main && unit.items.length >= 2)
    .sort((a, b) => b.items.length - a.items.length);
  return (main ? [main, ...itemized] : itemized).slice(0, 3);
}

export function styleGroup(style: string | null) {
  if (!style) return "";
  if (/reroll/i.test(style)) return "Reroll";
  if (/fast\s*8/i.test(style)) return "Fast 8";
  if (/fast\s*9/i.test(style)) return "Fast 9";
  return style;
}

export function caption(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

const TRAIT_TONES: Record<number, string> = {
  1: "bronze", 3: "silver", 4: "unique", 5: "gold", 6: "prismatic",
};
const TRAIT_ORDER = ["inactive", "unique", "bronze", "silver", "gold", "prismatic"];

export type TraitRow = { id: string; count?: number; tone: string; active: boolean };

export function traitRows(comp: Comp, assets?: Assets): TraitRow[] {
  const counts = new Map<string, number>();
  const add = (id: string, value: number) => counts.set(id, (counts.get(id) ?? 0) + value);
  for (const [id, unit] of new Map(comp.units.map(unit => [unit.api_name, unit]))) {
    for (const [trait, value] of Object.entries(assets?.champion_traits[id] ?? {})) {
      if (value > 0) add(trait, value);
    }
    for (const item of unit.items) {
      const trait = assets?.item_traits[item];
      if (trait) add(trait, 1);
    }
  }

  const reported = new Map(comp.traits.map(trait => [trait.api_name, trait.level]));
  const ids = new Set([...counts.keys(), ...reported.keys()]);
  return Array.from(ids, id => {
    const count = counts.get(id);
    const breakpoints = assets?.trait_breakpoints[id];
    let level = (reported.get(id) ?? 0) - 1;
    if (breakpoints?.length && count != null) {
      level = -1;
      let reached = -1;
      // Repeated breakpoints have extra activation rules beyond the unit count.
      breakpoints.forEach((need, index) => {
        if (need > reached && need <= count) {
          level = index;
          reached = need;
        }
      });
    }
    const active = level >= 0;
    const color = assets?.trait_colors[id]?.[level];
    const tone = active ? TRAIT_TONES[color ?? [1, 3, 5, 6][level]] ?? "gold" : "inactive";
    return { id, count, tone, active };
  })
    .filter(row => row.active)
    .sort((a, b) => TRAIT_ORDER.indexOf(b.tone) - TRAIT_ORDER.indexOf(a.tone)
      || (b.count ?? 0) - (a.count ?? 0));
}

export function applyBoardPositions(comp: Comp, positions?: Record<string, number>): Comp {
  if (!positions) return comp;
  let changed = false;
  const units = comp.units.map(unit => {
    const index = positions[unit.api_name];
    if (index == null || unit.board_index === index) return unit;
    changed = true;
    return { ...unit, board_index: index };
  });
  return changed ? { ...comp, units } : comp;
}

export function dataAge(fetchedAt: number) {
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - fetchedAt) / 60));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} d ago`;
}
