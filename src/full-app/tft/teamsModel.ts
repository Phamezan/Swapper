// Guide comps whose final board contains every selected unit (overlay stats::unit_teams).
import { assetName, failureKindOf, SOURCES, tierGroup, type Assets, type Comp, type CompList, type FailureKind, type Source } from "./model.ts";

const TIER_ORDER = ["S", "A", "B", "C", "D", "X"] as const;
const SOURCE_ORDER = ["TFTAcademy", "MetaTFT", "TFT Handbook", "La Casita", "Experimental", "Bamboo"] as const;

export type GuideSourceFailure = {
  source: Source;
  kind: FailureKind | null;
  fetchedAt?: number;
  stale?: boolean;
  oldSet?: boolean;
  set?: number | null;
};
export type GuideCompsState = {
  comps: Comp[];
  pending: Source[];
  failed: GuideSourceFailure[];
  stale: GuideSourceFailure[];
  listVersions: Partial<Record<Source, string>>;
  done: boolean;
};

// Mirrors casita_detail_key in src-tauri/src/tft/mod.rs, plus the list version for cache invalidation.
export function casitaDetailKey(comp: Pick<Comp, "id" | "set">, listVersion = ""): string {
  return `${comp.set ?? ""}:${listVersion}:${comp.id}`;
}

// Mirrors the provider prefix match in guide() (src-tauri/src/overlay/render/tft/data.rs).
export function sourceOf(id: string): Source {
  if (id.startsWith("tftacademy:")) return "TFTAcademy";
  if (id.startsWith("lacasita:")) return "La Casita";
  if (id.startsWith("metatft:")) return "MetaTFT";
  if (id.startsWith("tfthandbook:")) return "TFT Handbook";
  if (id.startsWith("bamboo:")) return "Bamboo";
  return "Experimental";
}

/** Reports guide rows from each source as it settles, keeping per-source failure and freshness metadata. */
export async function loadGuideCompsProgressWith(
  loader: (source: Source) => Promise<CompList>,
  onUpdate: (state: GuideCompsState) => void,
  sources: readonly Source[] = SOURCES,
): Promise<Comp[]> {
  const bySource = new Map<Source, Comp[]>();
  const pending = new Set<Source>(sources);
  const failed: GuideSourceFailure[] = [];
  const stale: GuideSourceFailure[] = [];
  const listVersions: Partial<Record<Source, string>> = {};
  const snapshot = (): GuideCompsState => ({
    comps: sources.flatMap(source => bySource.get(source) ?? []),
    pending: sources.filter(source => pending.has(source)),
    failed: [...failed],
    stale: [...stale],
    listVersions: { ...listVersions },
    done: pending.size === 0,
  });
  await Promise.all(sources.map(source =>
    loader(source).then(
      list => {
        bySource.set(source, list.data);
        listVersions[source] = `${list.set ?? ""}:${list.fetched_at}`;
        if (list.stale || list.old_set) {
          stale.push({
            source,
            kind: list.failure ?? null,
            fetchedAt: list.fetched_at,
            stale: list.stale,
            oldSet: list.old_set,
            set: list.set,
          });
        }
      },
      (error: unknown) => {
        failed.push({ source, kind: failureKindOf(error) });
      },
    ).finally(() => {
      pending.delete(source);
      onUpdate(snapshot());
    }),
  ));
  const finalState = snapshot();
  if (finalState.failed.length === sources.length) throw new Error("No guide source answered");
  return finalState.comps;
}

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
