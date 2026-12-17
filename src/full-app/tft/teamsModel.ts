// Guide comps whose final board contains every selected unit (overlay stats::unit_teams).
import { assetName, tierGroup, type Assets, type Comp } from "./model.ts";

const TIER_ORDER = ["S", "A", "B", "C", "D", "X"] as const;
const SOURCE_ORDER = ["TFTAcademy", "MetaTFT", "TFT Handbook", "La Casita", "Experimental", "Bamboo"] as const;

export function plainWords(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function matches(query: string, comp: Comp, assets?: Assets) {
  if (!query) return true;
  const text = [
    comp.name,
    comp.source,
    ...comp.units.map(unit => assetName(unit.api_name, assets?.champions[unit.api_name])),
  ].map(plainWords);
  return text.some(line => line.includes(query));
}

/** Every unit must be on the final board; sorted by tier, source order, then name. */
export function unitTeams(comps: readonly Comp[], units: readonly string[], query = "", assets?: Assets): Comp[] {
  if (!units.length) return [];
  const needle = plainWords(query);
  const sourceRank = (comp: Comp) => SOURCE_ORDER.indexOf(comp.source);
  return comps
    .filter(comp => units.every(unit => comp.units.some(row => row.api_name === unit)))
    .filter(comp => matches(needle, comp, assets))
    .sort((a, b) =>
      TIER_ORDER.indexOf(tierGroup(a)) - TIER_ORDER.indexOf(tierGroup(b))
      || sourceRank(a) - sourceRank(b)
      || a.name.localeCompare(b.name));
}
