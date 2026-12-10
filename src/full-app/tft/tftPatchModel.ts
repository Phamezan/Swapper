import { classifyChange, sectionId, type ChangeKind } from "../PatchNotesModel.ts";

/** TFT patch notes as `tft::patch_notes` serializes them. Line shape matches League so the buff/nerf reader is shared. */
export type TftLine = { label: string | null; before: string | null; after: string | null; text: string | null; note?: string; cost?: boolean };
export type TftGroup = { title: string | null; lines: TftLine[] };
export type TftEntry = { name: string; context: string | null; groups: TftGroup[]; notes: string[]; cost?: number | null; prismatic?: boolean | null };
export type TftSection = { title: string; entries: TftEntry[]; paragraphs: string[] };
export type TftNotes = {
  patch: string; title: string; description: string; date: string | null;
  availablePatches: { version: string; bannerUrl: string | null }[];
  bannerUrl: string | null; articleUrl: string;
  sections: TftSection[]; stale: boolean; fetchedAt: number | null;
  source: { name: string; avatar: string | null } | null;
};

export type TftIcon = { url: string | null; cost: number | null };
export type TftOverviewLink = { anchor: string; name: string; cost: number | null; icon: string | null; prismatic: boolean };
export type TftOverview = {
  nerfs: TftOverviewLink[];
  buffs: TftOverviewLink[];
  adjusted: TftOverviewLink[];
  traits: TftOverviewLink[];
  items: TftOverviewLink[];
  augments: TftOverviewLink[];
  systems: { anchor: string; name: string }[];
};

const fold = (value: string) => value.normalize("NFKD").toLowerCase().replace(/\+/g, "plus").replace(/[^a-z0-9]/g, "");

type Named = { name: string; icon_url: string | null };

/** Prefer a specific variant from the API name, then the catalog display name. */
export function matchNamed(name: string, rows: Record<string, Named> | undefined): { id: string; asset: Named } | null {
  if (!rows) return null;
  const wanted = fold(name);
  const prefixes = name.split(/[\s(:]+/).map((_, i, parts) => fold(parts.slice(0, i + 1).join(" ")));
  if (!wanted) return null;
  let best: { id: string; asset: Named; score: number } | null = null;
  for (const [id, asset] of Object.entries(rows)) {
    if (!asset.icon_url) continue;
    const key = fold(asset.name);
    const api = fold(id.replace(/^(?:DA_(?:\d+_)?|TFT\d*_)/i, "").replace(/(?<=[a-z])\d+(?=_|$)/ig, ""));
    const score = key === wanted ? 4 : api === wanted || fold(id) === wanted ? 3
      : key.length >= 3 && prefixes.includes(key) ? 2 : 0;
    if (score && (!best || score > best.score || (score === best.score && key.length > fold(best.asset.name).length))) {
      best = { id, asset, score };
    }
  }
  return best ? { id: best.id, asset: best.asset } : null;
}

export function entryIcon(section: string, entry: TftEntry, assets: {
  champions: Record<string, Named>; traits: Record<string, Named>; items: Record<string, Named>; augments: Record<string, Named>;
  champion_costs?: Record<string, number>;
} | null): TftIcon {
  const table = section === "Units" ? assets?.champions : section === "Traits" ? assets?.traits : section === "Items" ? assets?.items : section === "Augments" ? assets?.augments : null;
  const name = fold(entry.name);
  const label = entry.groups[0]?.lines[0]?.label;
  const composite = section === "Augments" && label ? matchNamed(`${entry.name} ${label}`, table ?? undefined) : null;
  const alias = section === "Items" && name.startsWith("thecollector") ? "Gold Collector"
    : section === "Units" && name === "kruggs" ? "Krug"
    : entry.name;
  const hit = matchNamed(alias, table ?? undefined) ?? composite;
  const quest = (section === "Traits" || section === "Augments") && /^(prismatictraitquests?|prismatictour)$/.test(name)
    ? assets?.augments.DA_19_KDAPrismaticTour : undefined;
  const catalogCost = section === "Units" && hit ? assets?.champion_costs?.[hit.id] : undefined;
  return { url: hit?.asset.icon_url ?? quest?.icon_url ?? null, cost: catalogCost ?? entry.cost ?? null };
}

export function isPrismatic(entry: TftEntry) {
  return entry.prismatic === true || /prismatic/i.test(entry.name);
}

export const entryAnchor = (section: string, index: number) => `${sectionId(section)}-${index}`;

export function tftCounts(sections: TftSection[]) {
  const counts = { buffs: 0, nerfs: 0, adjusts: 0 };
  const units = sections.find(section => section.title === "Units");
  for (const entry of units?.entries ?? []) {
    if (!entry.name) continue;
    const kind = classifyChange(entry);
    counts[kind === "buff" ? "buffs" : kind === "nerf" ? "nerfs" : "adjusts"]++;
  }
  return counts;
}

const link = (section: string, entry: TftEntry, index: number, assets: Parameters<typeof entryIcon>[2]): TftOverviewLink => {
  const icon = entryIcon(section, entry, assets);
  return { anchor: entryAnchor(section, index), name: entry.name, cost: icon.cost, icon: icon.url, prismatic: isPrismatic(entry) };
};

/** Units by verdict, then traits, items, augments, and the other sections. */
export function tftOverview(sections: TftSection[], assets: Parameters<typeof entryIcon>[2]): TftOverview {
  const overview: TftOverview = { nerfs: [], buffs: [], adjusted: [], traits: [], items: [], augments: [], systems: [] };
  for (const section of sections) {
    if (section.title === "Units") {
      section.entries.forEach((entry, index) => {
        if (!entry.name) return;
        const kind: ChangeKind = classifyChange(entry);
        overview[kind === "nerf" ? "nerfs" : kind === "buff" ? "buffs" : "adjusted"].push(link(section.title, entry, index, assets));
      });
    } else if (section.title === "Traits" || section.title === "Items" || section.title === "Augments") {
      const key = section.title === "Traits" ? "traits" : section.title === "Items" ? "items" : "augments";
      section.entries.forEach((entry, index) => { if (entry.name) overview[key].push(link(section.title, entry, index, assets)); });
    } else if (section.title === "Systems" && (section.entries.length || section.paragraphs.length)) {
      overview.systems.push({ anchor: sectionId(section.title), name: "Systems" });
    }
  }
  if (sections.some(section => /bug/i.test(section.title))) overview.systems.push({ anchor: sectionId("Bugfixes"), name: "Bug fixes" });
  return overview;
}
