import { bugfixLines, sectionId, type ChangeKind, type ChangeSegment } from "../PatchNotesModel.ts";
import { COST_ICONS, LOOT_ICONS } from "./lootIcons.ts";

/** TFT patch notes as `tft::patch_notes` serializes them. */
export type TftLine = { label: string | null; before: string | null; after: string | null; text: string | null };
export type TftGroup = { title: string | null; lines: TftLine[] };
export type TftEntry = { name: string; context: string | null; groups: TftGroup[]; notes: string[]; cost?: number | null; prismatic?: boolean | null;
  heading?: string; verdict?: "buff" | "nerf"; editorial?: boolean; names?: string[]; devNotes?: DevNote[];
};
export type DevNote = { text: string; designer?: string };
export type TftSection = { title: string; entries: TftEntry[]; paragraphs: string[]; devNotes?: DevNote[] };
type PatchChoice = { version: string; bannerUrl: string | null };
type PatchStep = { version: string; date: string; sections: TftSection[] };
export type TftNotes = {
  patch: string; title: string; description: string; date: string | null;
  availablePatches: PatchChoice[];
  bannerUrl: string | null; articleUrl: string;
  sections: TftSection[]; stale: boolean; fetchedAt: number | null;
  source: { name: string; avatar: string | null } | null;
  steps?: PatchStep[];
};

export function tftPatchTabs(article: TftNotes): PatchChoice[] {
  if (!article.steps?.length || article.patch !== article.availablePatches[0]?.version) {
    return article.availablePatches;
  }
  const [base] = article.availablePatches;
  return [...article.steps.map(({ version }) => ({ ...base, version })), base];
}

export function tftPatchView(article: TftNotes, version?: string): TftNotes {
  const step = version === article.patch ? undefined : version
    ? article.steps?.find(step => step.version === version)
    : article.patch === article.availablePatches[0]?.version ? article.steps?.[0] : undefined;
  return step ? { ...article, patch: step.version, date: step.date, sections: step.sections } : article;
}

export type TftIcon = { url: string | null; cost: number | null; id?: string; description?: string };
export type TftOverviewLink = { anchor: string; id?: string; name: string; cost: number | null; icon: string | null; description?: string; prismatic: boolean; kind: ChangeKind };
export type TftOverview = {
  nerfs: TftOverviewLink[];
  buffs: TftOverviewLink[];
  adjusted: TftOverviewLink[];
  traits: TftOverviewLink[];
  items: TftOverviewLink[];
  augments: TftOverviewLink[];
  bugFixes: number;
  counts: Record<ChangeKind, number>;
};

const fold = (value: string) => value.normalize("NFKD").toLowerCase().replace(/\+/g, "plus").replace(/[^a-z0-9]/g, "");

type Named = { name: string; icon_url: string | null; description?: string | null };
type PatchAssets = {
  champions: Record<string, Named>; traits: Record<string, Named>; items: Record<string, Named>; augments: Record<string, Named>;
  champion_costs?: Record<string, number>;
  champion_cards?: Record<string, { ability?: string | null }>;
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

function catalogEntry(section: string, entry: Pick<TftEntry, "name"> & Partial<Pick<TftEntry, "groups">>, assets: PatchAssets) {
  const table = section === "Units" ? assets?.champions : section === "Traits" ? assets?.traits : section === "Items" ? assets?.items : section === "Augments" ? assets?.augments : null;
  const name = fold(entry.name);
  const label = entry.groups?.[0]?.lines[0]?.label;
  const alias = section === "Items" && name.startsWith("thecollector") ? "Gold Collector"
    : section === "Units" && name === "kruggs" ? "Krug"
    : entry.name;
  return matchNamed(alias, table ?? undefined)
    ?? (section === "Items" && /^radiant /i.test(alias) ? matchNamed(`${alias.slice(8)} Radiant`, table ?? undefined) : null)
    ?? (section === "Augments" && label ? matchNamed(`${entry.name} ${label}`, table ?? undefined) : null);
}

export function entryIcon(section: string, entry: Pick<TftEntry, "name"> & Partial<TftEntry>, assets: PatchAssets): TftIcon {
  if (entry.editorial && section !== "Traits") return { url: null, cost: null };
  const hit = catalogEntry(section, entry, assets);
  const name = fold(entry.name);
  const quest = (section === "Traits" || section === "Augments") && /^(prismatictraitquests?|prismatictour)$/.test(name)
    ? assets?.augments.DA_19_KDAPrismaticTour : undefined;
  const catalogCost = section === "Units" && hit ? assets?.champion_costs?.[hit.id] : undefined;
  const description = (section === "Units" && hit ? assets?.champion_cards?.[hit.id]?.ability || hit.asset.description
    : hit?.asset.description ?? quest?.description)?.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").trim();
  const id = hit?.id ?? (quest ? "DA_19_KDAPrismaticTour" : undefined);
  return { url: hit?.asset.icon_url ?? quest?.icon_url ?? null, cost: catalogCost ?? entry.cost ?? null, ...(id ? { id } : {}), ...(description ? { description } : {}) };
}

export function isPrismatic(entry: TftEntry) {
  return entry.prismatic === true || /prismatic/i.test(entry.name);
}

export const entryAnchor = (section: string, index: number) => `${sectionId(section)}-${index}`;

const LOWER_IS_BETTER = /\b(?:cost|cooldown|delay|damage taken|(?:reroll|xp) price|requirements?|required|needed|penalty|minimum hp)\b|\b(?:total |max(?:imum)? |base )?mana(?:$| per 1% hp\b)/i;
const STARTING_MANA = /\b(?:starting|initial) mana\b/i;
const MANA_PAIR = /^(?:base )?mana$/i;
const NUMERIC_VALUE = /[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)%?/;
const SERIES = new RegExp(`^\\s*(${NUMERIC_VALUE.source}(?:\\s*/\\s*(?:${NUMERIC_VALUE.source})?)*)(.*)$`);

function statParts(value: string) {
  const match = SERIES.exec(value);
  if (!match || /\d|,|\+|^x\b/.test(match[2].trim())) return null;
  const positions = match[1].split("/").map(part => part.trim());
  return { positions, suffix: match[2], values: positions.map(part => part ? Number(part.replace(/[,%]/g, "")) : null) };
}

/** `group` is the heading the line sits under. */
function lineChange(line: TftLine, group?: string | null): { kind: ChangeKind; segments: ChangeSegment[] } {
  const neutral: ChangeSegment[] = [{ text: line.after ?? "", tone: "neutral" }];
  const after = statParts(line.after ?? "");
  const old = line.before ?? "";
  const prefix = statParts(old) ? null : /^([^\d,]+?)\s+([-+.\d].*)$/.exec(old);
  const before = statParts(prefix?.[2] ?? old);
  if (!before || (!after && line.after !== "") || !line.before || [...before.values, ...(after?.values ?? [])].some(Number.isNaN)) {
    return { kind: "adjust", segments: neutral };
  }
  const label = (line.label ?? prefix?.[1] ?? "").trim();
  const lower = !STARTING_MANA.test(label) && (/\brequirements?\b/i.test(group ?? "") || LOWER_IS_BETTER.test(label) || LOWER_IS_BETTER.test(prefix?.[1] ?? ""));
  // "40/180" is starting/total mana: more to start with and less to fill are both buffs.
  const manaPair = MANA_PAIR.test(label) && before.values.length === 2;
  const next = after?.values ?? [];
  const tones = Array.from({ length: Math.max(before.values.length, next.length) }, (_, index): ChangeSegment["tone"] => {
    const a = before.values[index], b = next[index];
    if (a == null && b == null || a === b) return "neutral";
    if (b == null) return "nerf";
    if (a == null) return "buff";
    return (b > a) !== (lower && !(manaPair && index === 0)) ? "buff" : "nerf";
  });
  const changed = new Set(tones.filter(tone => tone !== "neutral"));
  let index = 0;
  const segments = after ? [...(line.after ?? "").matchAll(new RegExp(NUMERIC_VALUE.source, "g"))].flatMap(match => {
    if (match.index >= (line.after?.length ?? 0) - after.suffix.length) return [];
    const start = index;
    index = match.index + match[0].length;
    const position = line.after!.slice(0, match.index).split("/").length - 1;
    return [
      ...(match.index > start ? [{ text: line.after!.slice(start, match.index), tone: "neutral" as const }] : []),
      { text: match[0], tone: tones[position] },
    ];
  }) : [];
  if (line.after && index < line.after.length) segments.push({ text: line.after.slice(index), tone: "neutral" });
  return { kind: changed.size === 1 ? changed.has("buff") ? "buff" : "nerf" : "adjust", segments };
}

export function tftChangeSegments(line: TftLine, group?: string | null) {
  return lineChange(line, group).segments;
}

export function classifyTftChange(entry: TftEntry): ChangeKind {
  if (entry.verdict) return entry.verdict;
  const verdicts = new Set(entry.groups.flatMap(group => group.lines.map(line => lineChange(line, group.title).kind)));
  return verdicts.size === 1 ? (verdicts.has("buff") ? "buff" : verdicts.has("nerf") ? "nerf" : "adjust") : "adjust";
}

export type StatKey = "hp" | "ar" | "mr" | "ad" | "ap" | "as" | "crit" | "mana" | "manaRegen" | "ov" | "dr";

const UNIT_STATS: Record<string, StatKey[]> = { ad: ["ad"], ap: ["ap"], hp: ["hp"], as: ["as"], "ad/ap": ["ad", "ap"], "ad or ap": ["ad", "ap"] };
const NAMED_STATS: [RegExp, StatKey[]][] = [
  [/\bresists\b|\bresist bonus$|^ar & mr$/i, ["ar", "mr"]],
  [/^(?:base )?armou?r$/i, ["ar"]],
  [/^magic resist\b/i, ["mr"]],
  [/^(?:base |max )?health\b/i, ["hp"]],
  [/^base ad$/i, ["ad"]],
  [/\bmana regen\b/i, ["manaRegen"]],
  [/^(?:base |total |starting )?mana$/i, ["mana"]],
  [/^(?:base )?attack speed$/i, ["as"]],
  [/\bomnivamp$/i, ["ov"]],
  [/\b(?:damage reduction|durability)$/i, ["dr"]],
  [/\bcrit(?:ical strike)? chance$/i, ["crit"]],
];

/** The stat a change label names. A "(AP)" tail gives way to its icon; a bare "AD/AP" is the whole label, so it stays. */
export function labelStats(label: string): { text: string; stats: StatKey[] } {
  const tail = /\s*\((AD or AP|AD\/AP|AD|AP|HP)\)\s*$/i.exec(label);
  if (tail) return { text: label.slice(0, tail.index), stats: UNIT_STATS[tail[1].toLowerCase()] };
  if (/^(?:AD|AP|AS|AD\/AP)$/.test(label)) return { text: label, stats: UNIT_STATS[label.toLowerCase()] };
  return { text: label, stats: NAMED_STATS.find(([pattern]) => pattern.test(label))?.[1] ?? [] };
}

/** Splits the trailing "AD" / "AP" off a value so it can be drawn as the stat icon. */
export function splitUnit(value: string): { value: string; stats: StatKey[] } {
  const unit = /\s+(AD\/AP|AD|AP)\s*$/.exec(value);
  return unit ? { value: value.slice(0, unit.index), stats: UNIT_STATS[unit[1].toLowerCase()] } : { value, stats: [] };
}

const REWARDS: [string, string][] = [
  ["\\d+\\s*(?:gold|g)", LOOT_ICONS.gold],
  ["radiant lucky item chests?", LOOT_ICONS.radiantChest],
  ["lucky item chests?", LOOT_ICONS.chest],
  ["golden (?:item )?removers?", LOOT_ICONS.goldenRemover],
  ["(?:item )?removers?", LOOT_ICONS.remover],
  ["reforgers?", LOOT_ICONS.reforger],
  ["tiny (?:champion )?duplicators?", LOOT_ICONS.tinyDuplicator],
  ["lesser (?:champion )?duplicators?", LOOT_ICONS.lesserDuplicator],
  ["champion duplicators?", LOOT_ICONS.duplicator],
  ["radiant (?:tg|thief['’]s gloves)", LOOT_ICONS.radiantGloves],
  ["(?:tg|thief['’]s gloves)", LOOT_ICONS.gloves],
  ["(?:random )?radiant items?", LOOT_ICONS.radiant],
  ["(?:random )?completed items?", LOOT_ICONS.completed],
  ["(?:random )?components?", LOOT_ICONS.component],
  ...COST_ICONS.map((icon, index): [string, string] => [`(?:\\d+\\s*[x×]\\s*)?${index + 1}[ -]costs?(?: champions?)?`, icon]),
];
const REWARD_PATTERN = new RegExp(`\\b(?:${REWARDS.map(([pattern]) => `(${pattern})`).join("|")})\\b`, "gi");

export function rewardParts(text: string): { text: string; icon?: string; cost?: number }[] {
  const parts: { text: string; icon?: string; cost?: number }[] = [];
  let end = 0;
  for (const match of text.matchAll(REWARD_PATTERN)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    const icon = REWARDS[match.findIndex((value, index) => index > 0 && value != null) - 1][1];
    const cost = COST_ICONS.indexOf(icon) + 1;
    parts.push({ text: match[0], icon, cost: cost || undefined });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** Units grouped by cost tier. A note with no card leads its tier, or the whole list when it names no tier. */
export function unitOrder(entries: TftEntry[], assets: PatchAssets): { entry: TftEntry; index: number; tier: number }[] {
  const card = (entry: TftEntry) => !!entry.name && !entry.editorial && entry.groups.length > 0;
  const tier = (entry: TftEntry) => Math.min(card(entry)
    ? entryIcon("Units", entry, assets).cost ?? 5
    : entry.cost ?? Number(/([1-5])[ -]*cost|tier[ :]*([1-5])/i.exec(entry.name)?.slice(1).find(Boolean) ?? 0), 5);
  return entries.map((entry, index) => ({ entry, index, tier: tier(entry) }))
    .sort((a, b) => a.tier - b.tier || Number(card(a.entry)) - Number(card(b.entry)));
}

/** The width a card asks for, in px: its longest stat row decides and extra rows add a little. A long list takes its own line. */
export function cardWidth(entry: TftEntry, unit: boolean): number {
  const lines = entry.groups.flatMap(group => group.lines);
  if (lines.length > 8) return 2000;
  // A unit stacks label over change, leaving room beside the first label for the note button.
  const button = entry.context || entry.devNotes?.length ? 12 : 0;
  const chars = lines.map(line => {
    if (line.before == null || line.after == null) return Math.min((line.text ?? line.after ?? "").length, 36);
    const pair = line.before.length + line.after.length + 5;
    return unit ? Math.max(pair, (line.label?.length ?? 0) + button) : pair + (line.label?.length ?? 0);
  });
  return Math.min(Math.max(Math.round(Math.max(0, ...chars) * 7.6) + 30 + (lines.length - 1) * 12, 250), 520);
}

/** Flex bases that break a run of cards into the fewest, most even lines, so no card is left stretched on its own. */
export function fitLines(widths: number[], room: number, gap: number): number[] {
  if (room <= 0) return widths;
  // best[i] lays out cards i onward: [lines, summed squared slack, end of its first line].
  const best: [number, number, number][] = [];
  best[widths.length] = [0, 0, widths.length];
  for (let i = widths.length - 1; i >= 0; i--) {
    let used = -gap;
    for (let j = i; j < widths.length; j++) {
      used += widths[j] + gap;
      if (used > room && j > i) break;
      const [lines, cost] = best[j + 1];
      const next: [number, number, number] = [lines + 1, cost + Math.max(0, room - used) ** 2, j + 1];
      if (!best[i] || next[0] < best[i][0] || (next[0] === best[i][0] && next[1] < best[i][1])) best[i] = next;
    }
  }
  const bases: number[] = [];
  for (let i = 0; i < widths.length; i = best[i][2]) {
    const line = widths.slice(i, best[i][2]);
    const total = line.reduce((sum, width) => sum + width, 0);
    bases.push(...line.map(width => Math.floor((room - gap * (line.length - 1)) * width / total)));
  }
  return bases;
}

export type TftRailStop = { id: string; label: string; icon: TftIcon | null; trait: boolean };
export type TftRailSection = TftRailStop & { children: TftRailStop[] };

/** Sections in page order. Units nest by cost, every other section by named entry. */
export function tftRail(sections: TftSection[], assets: PatchAssets): TftRailSection[] {
  return sections.map(section => {
    const { title } = section;
    const trait = title === "Traits";
    let children: TftRailStop[] = section.entries.flatMap((entry, index) => entry.name
      ? [{ id: entryAnchor(title, index), label: entry.name, icon: entryIcon(title, entry, assets), trait: trait && !isPrismatic(entry) }]
      : []);
    if (title === "Units") {
      const costs = new Map<number, TftRailStop>();
      section.entries.forEach((entry, index) => {
        if (!entry.name || entry.editorial) return;
        const icon = entryIcon(title, entry, assets);
        const cost = Math.min(icon.cost ?? 5, 5);
        if (!costs.has(cost)) costs.set(cost, { id: entryAnchor(title, index), label: cost === 5 ? "5-cost +" : `${cost}-cost`, icon, trait: false });
      });
      children = [...costs].sort(([a], [b]) => a - b).map(([, stop]) => stop);
    }
    const lead = children.find(child => child.icon?.url);
    return {
      id: sectionId(title), label: title === "Bugfixes" ? "Bug fixes" : title,
      icon: lead?.icon ?? null, trait: lead?.trait ?? false, children,
    };
  });
}

/** One tile per catalog entry. Separate articles and stat rows stay in the patch detail. */
export function tftOverview(sections: TftSection[], assets: PatchAssets): TftOverview {
  const overview: TftOverview = { nerfs: [], buffs: [], adjusted: [], traits: [], items: [], augments: [], bugFixes: 0, counts: { buff: 0, nerf: 0, adjust: 0 } };
  for (const section of sections) {
    const { title } = section;
    if (title === "Bugfixes") {
      overview.bugFixes += bugfixLines(section).length;
      continue;
    }
    if (title !== "Units" && title !== "Traits" && title !== "Items" && title !== "Augments") continue;
    const grouped = new Map<string, { anchor: string; entry: TftEntry; icon: TftIcon }>();
    for (const [index, entry] of section.entries.entries()) {
      if (!entry.name || entry.editorial || entry.groups.length === 0) continue;
      const hit = catalogEntry(title, entry, assets);
      const id = hit?.id ?? fold(entry.name);
      const existing = grouped.get(id);
      if (existing) {
        existing.entry.groups.push(...entry.groups);
        existing.entry.verdict ??= entry.verdict;
        continue;
      }
      const name = title === "Units" && hit && !entry.name.includes("(") ? hit.asset.name : entry.name;
      grouped.set(id, { anchor: entryAnchor(title, index), entry: { ...entry, name, groups: [...entry.groups] }, icon: entryIcon(title, entry, assets) });
    }
    for (const { anchor, entry, icon } of grouped.values()) {
      const kind = classifyTftChange(entry);
      overview.counts[kind]++;
      const key = title === "Units" ? (kind === "nerf" ? "nerfs" : kind === "buff" ? "buffs" : "adjusted")
        : title === "Traits" ? "traits" : title === "Items" ? "items" : "augments";
      overview[key].push({ anchor, id: icon.id, name: entry.name, cost: icon.cost, icon: icon.url, description: icon.description, kind, prismatic: isPrismatic(entry) });
    }
  }
  return overview;
}
