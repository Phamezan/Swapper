/** Pure Comp Counters logic: data lookup, filtering, trait grouping, lineup portrait resolution. No IO. */
import compCountersRaw from "./compCounters.json" with { type: "json" };
import type { CounterNeed, Role } from "./compsModel.ts";

export const TRAIT_HEADINGS = {
  dashes: "Against dashes",
  "engage-dash": "Against dash engages",
  mobility: "Against mobile champions",
  "projectile-ult": "Against projectile ultimates",
  attacks: "Against basic attackers",
  shields: "Against enchanter shields",
  "soft-cc": "Cleanses or ignores their crowd control",
  catch: "Blocks their catch",
} as const;

export type CounterTrait = keyof typeof TRAIT_HEADINGS;
export type CompCounterNeed = { support?: "enchanter" | number | string };

export type CompCounter = {
  id: string;
  pick: number;
  role: Role;
  text: string;
  against?: number[];
  trait?: CounterTrait;
  need?: CompCounterNeed;
};

export type CompCountersData = {
  counters: CompCounter[];
  comps: Record<string, string[]>;
  traits: Record<string, CounterTrait[]>;
};

export const COMP_COUNTERS_DATA: CompCountersData = compCountersRaw as CompCountersData;
export const COMP_COUNTER_BY_ID: ReadonlyMap<string, CompCounter> = new Map(
  COMP_COUNTERS_DATA.counters.map(entry => [entry.id, entry]),
);

/** Ordered counter entries for a comp id (empty array when none). */
export function compCountersFor(compId: string): CompCounter[] {
  const ids = COMP_COUNTERS_DATA.comps[compId] ?? [];
  const out: CompCounter[] = [];
  for (const id of ids) {
    const entry = COMP_COUNTER_BY_ID.get(id);
    if (entry) out.push(entry);
  }
  return out;
}

export type RoleFilter = "all" | Role;

/** Filters comp counters by role. */
export function filterCompCounters(
  counters: readonly CompCounter[],
  role: RoleFilter,
): CompCounter[] {
  return counters.filter(c => role === "all" || c.role === role);
}

/** Counts per role filter button. */
export function roleFilterCounts(
  counters: readonly CompCounter[],
): Record<RoleFilter, number> {
  const counts: Record<RoleFilter, number> = {
    all: counters.length,
    top: 0,
    jungle: 0,
    mid: 0,
    bot: 0,
    support: 0,
  };
  for (const c of counters) counts[c.role]++;
  return counts;
}

export type TraitGroup = {
  trait: CounterTrait;
  heading: string;
  items: CompCounter[];
};

/** Splits counters into specific ones first (data order) and trait-grouped ones below (first-seen trait order). */
export function groupSharedByTrait(counters: readonly CompCounter[]): {
  specific: CompCounter[];
  traitGroups: TraitGroup[];
} {
  const specific: CompCounter[] = [];
  const traitGroups: TraitGroup[] = [];
  const byTrait = new Map<CounterTrait, TraitGroup>();
  for (const c of counters) {
    if (!c.trait) {
      specific.push(c);
      continue;
    }
    let group = byTrait.get(c.trait);
    if (!group) {
      group = { trait: c.trait, heading: TRAIT_HEADINGS[c.trait], items: [] };
      byTrait.set(c.trait, group);
      traitGroups.push(group);
    }
    group.items.push(c);
  }
  return { specific, traitGroups };
}

/**
 * Lineup champion ids a counter applies to:
 * - specific counters keep their `against` list
 * - trait counters resolve against the currently shown 5-champion lineup (following swaps)
 */
export function counterTargetsForLineup(
  counter: CompCounter,
  shownLineupIds: readonly number[],
  traits: Readonly<Record<string, readonly CounterTrait[]>> = COMP_COUNTERS_DATA.traits,
): number[] {
  if (counter.trait) {
    return shownLineupIds.filter(id => (traits[String(id)] ?? []).includes(counter.trait!));
  }
  return counter.against ?? [];
}

/** Plain-word condition pill text for `need` (supports string champion names, champion ids, and "enchanter"). */
export function formatCounterNeed(
  need: CompCounterNeed | CounterNeed | undefined,
  names: ReadonlyMap<number, string>,
): string | null {
  const support = need?.support;
  if (support == null) return null;
  if (support === "enchanter") return "with an enchanter";
  if (typeof support === "number") return `with ${names.get(support) ?? `Champion ${support}`}`;
  return `with ${support}`;
}

/** Card footer counter label ("5 counters", "1 counter", or null when empty). */
export function compCounterCountLabel(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1 counter" : `${count} counters`;
}
