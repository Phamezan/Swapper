import { bugfixLines, changeSegments, classifyChange, sectionId, type ChangeKind } from "../PatchNotesModel.ts";

/** TFT patch notes as `tft::patch_notes` serializes them. Line shape matches League so the buff/nerf reader is shared. */
export type TftLine = { label: string | null; before: string | null; after: string | null; text: string | null; note?: string; cost?: boolean };
export type TftGroup = { title: string | null; lines: TftLine[] };
export type TftEntry = { name: string; context: string | null; groups: TftGroup[]; notes: string[]; cost?: number | null; prismatic?: boolean | null };
export type TftSection = { title: string; entries: TftEntry[]; paragraphs: string[] };
type BalanceUpdate = { date: string; ranges: Record<string, [number, number]>; bugFixes: number };
export type TftNotes = {
  patch: string; title: string; description: string; date: string | null;
  availablePatches: { version: string; bannerUrl: string | null }[];
  bannerUrl: string | null; articleUrl: string;
  sections: TftSection[]; stale: boolean; fetchedAt: number | null;
  source: { name: string; avatar: string | null } | null;
  balanceUpdate?: BalanceUpdate;
};

export type TftIcon = { url: string | null; cost: number | null };
export type TftOverviewLink = { anchor: string; name: string; cost: number | null; icon: string; prismatic: boolean; kind: ChangeKind };
export type TftOverview = {
  nerfs: TftOverviewLink[];
  buffs: TftOverviewLink[];
  adjusted: TftOverviewLink[];
  traits: TftOverviewLink[];
  items: TftOverviewLink[];
  augments: TftOverviewLink[];
  bugFixes: number;
};

const fold = (value: string) => value.normalize("NFKD").toLowerCase().replace(/\+/g, "plus").replace(/[^a-z0-9]/g, "");

type Named = { name: string; icon_url: string | null };
type PatchAssets = {
  champions: Record<string, Named>; traits: Record<string, Named>; items: Record<string, Named>; augments: Record<string, Named>;
  champion_costs?: Record<string, number>;
} | null;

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

function catalogEntry(section: string, entry: TftEntry, assets: PatchAssets) {
  const table = section === "Units" ? assets?.champions : section === "Traits" ? assets?.traits : section === "Items" ? assets?.items : section === "Augments" ? assets?.augments : null;
  const name = fold(entry.name);
  const label = entry.groups[0]?.lines[0]?.label;
  const alias = section === "Items" && name.startsWith("thecollector") ? "Gold Collector"
    : section === "Units" && name === "kruggs" ? "Krug"
    : entry.name;
  return matchNamed(alias, table ?? undefined)
    ?? (section === "Items" && /^radiant /i.test(alias) ? matchNamed(`${alias.slice(8)} Radiant`, table ?? undefined) : null)
    ?? (section === "Augments" && label ? matchNamed(`${entry.name} ${label}`, table ?? undefined) : null);
}

export function entryIcon(section: string, entry: TftEntry, assets: PatchAssets): TftIcon {
  const hit = catalogEntry(section, entry, assets);
  const name = fold(entry.name);
  const quest = (section === "Traits" || section === "Augments") && /^(prismatictraitquests?|prismatictour)$/.test(name)
    ? assets?.augments.DA_19_KDAPrismaticTour : undefined;
  const catalogCost = section === "Units" && hit ? assets?.champion_costs?.[hit.id] : undefined;
  return { url: hit?.asset.icon_url ?? quest?.icon_url ?? null, cost: catalogCost ?? entry.cost ?? null };
}

export function isPrismatic(entry: TftEntry) {
  return entry.prismatic === true || /prismatic/i.test(entry.name);
}

export const entryAnchor = (section: string, index: number) => `${sectionId(section)}-${index}`;

function comparableTftLine(line: TftLine, groupTitle: string | null): TftLine {
  const label = line.label ?? "";
  // The Prodigy Emblem spends this much mana for each 1% max health.
  const cost = line.cost || /\b(?:required|requirement|needed|mana per 1% hp)\b/i.test(label)
    || /\brequirements\b/i.test(groupTitle ?? "");
  const reward = /\b(?:gold chance|cashouts?|fame per cast)\b/i.test(label);
  const before = /^\d+(?:\/\d+)*$/.test(line.after ?? "") ? line.before?.replace(/\s(?:AD|AP)$/i, "") ?? null : line.before;
  return { ...line, label: reward ? `Bonus ${label}` : line.label, cost, before };
}

export function tftChangeSegments(line: TftLine, groupTitle: string | null) {
  return changeSegments(comparableTftLine(line, groupTitle));
}

export function classifyTftChange(entry: TftEntry): ChangeKind {
  const standard = entry.groups.filter(group => !/^double up\b/i.test(group.title ?? ""));
  const groups = (standard.length ? standard : entry.groups).map(group => ({
    ...group, lines: group.lines.map(line => comparableTftLine(line, group.title)),
  }));
  const verdicts = new Set(groups.flatMap(group => group.lines.map(line =>
    classifyChange({ ...entry, context: null, groups: [{ ...group, lines: [line] }] }),
  )));
  if (verdicts.has("buff") && verdicts.has("nerf")) return "adjust";
  return classifyChange({ ...entry, groups });
}

/** One tile per catalog entry. Separate articles and stat rows stay in the patch detail. */
export function tftOverview(sections: TftSection[], assets: PatchAssets, update?: BalanceUpdate): TftOverview {
  const overview: TftOverview = { nerfs: [], buffs: [], adjusted: [], traits: [], items: [], augments: [], bugFixes: update?.bugFixes ?? 0 };
  for (const section of sections) {
    const { title } = section;
    if (title === "Bugfixes") {
      if (!update) overview.bugFixes += bugfixLines(section).length;
      continue;
    }
    if (title !== "Units" && title !== "Traits" && title !== "Items" && title !== "Augments") continue;
    const [start, end] = update ? update.ranges[title] ?? [0, 0] : [0, section.entries.length];
    const grouped = new Map<string, { anchor: string; entry: TftEntry; icon: string; cost: number | null }>();
    for (let index = start; index < Math.min(end, section.entries.length); index++) {
      const entry = section.entries[index];
      const hit = catalogEntry(title, entry, assets);
      if (!hit?.asset.icon_url) continue;
      const existing = grouped.get(hit.id);
      if (existing) {
        existing.entry.groups.push(...entry.groups);
        continue;
      }
      const name = title === "Units" && !entry.name.includes("(") ? hit.asset.name : entry.name;
      const cost = title === "Units" ? assets?.champion_costs?.[hit.id] ?? entry.cost ?? null : null;
      grouped.set(hit.id, { anchor: entryAnchor(title, index), entry: { ...entry, name, groups: [...entry.groups] }, icon: hit.asset.icon_url, cost });
    }
    for (const { anchor, entry, icon, cost } of grouped.values()) {
      const kind = classifyTftChange(entry);
      const key = title === "Units" ? (kind === "nerf" ? "nerfs" : kind === "buff" ? "buffs" : "adjusted")
        : title === "Traits" ? "traits" : title === "Items" ? "items" : "augments";
      overview[key].push({ anchor, name: entry.name, cost, icon, kind, prismatic: isPrismatic(entry) });
    }
  }
  return overview;
}
