export const SOURCES = ["TFTAcademy", "La Casita", "MetaTFT", "TFT Handbook", "Experimental", "Bamboo"] as const;
export type Source = typeof SOURCES[number];
// Mirrors source_icon in src-tauri/src/overlay/render/tft/paint.rs.
export const SOURCE_ICONS = {
  TFTAcademy: "/tft-sources/tftacademy.png",
  "La Casita": "/tft-sources/lacasita.png",
  MetaTFT: "https://www.metatft.com/MetaTFTLogo.png",
  "TFT Handbook": "/tft-sources/handbook.png",
  Experimental: "/tft-sources/experimental.png",
  Bamboo: "/tft-sources/bamboo.png",
  Riot: "/tft-sources/riot.png",
} satisfies Record<Source | "Riot", string>;

export type Unit = {
  api_name: string;
  stars: number | null;
  items: string[];
  board_index: number | null;
};

export type UnitItemization = {
  best: string[];
  alt: string[];
  radiant: string[];
  artifact: string[];
  emblem: string[];
};

export type SpecialItem = { api_name: string; kind: string };
export type TipKind = "unit" | "augment" | "item" | "trait";
export type BambooTip = {
  category: string;
  text: string;
  subject?: string | null;
  subject_label?: string | null;
  kind?: TipKind | null;
  date: string;
};
export type BambooChampionItems = UnitItemization & { role: string };
export type FailureKind = "offline" | "blocked" | "rate_limited" | "server" | "bad_data";
export type BambooGuide = {
  tips: BambooTip[];
  champion_items: Record<string, BambooChampionItems>;
  fetched_at?: number;
  stale?: boolean;
  old_set?: boolean;
  set?: number | null;
  failure?: FailureKind | null;
};

export type BambooVariationAdd =
  | { kind: "unit"; api_name: string }
  | { kind: "emblem"; api_name: string; trait_name: string | null }
  | { kind: "flag"; value: string }
  | { kind: "choice"; options: BambooVariationAdd[] };

export type BambooVariation = {
  level?: string | null;
  title: string;
  removed?: string[];
  added?: BambooVariationAdd[];
  note?: string;
};

export type CompChange = {
  kind: "new" | "up" | "down";
  prev_tier: string | null;
  since: number;
};

export type Comp = {
  id: string;
  name: string;
  tier: string | null;
  source: Source;
  source_url: string;
  set: number | null;
  units: Unit[];
  traits: { api_name: string; level: number; count?: number | null }[];
  augments: string[];
  stage_tips: { stage: string; tip: string }[];
  style: string | null;
  difficulty: string | null;
  main_champion: string | null;
  guide_carries?: string[] | null;
  early_units: Unit[];
  carousel: string[];
  alt_builds?: Unit[];
  variant_group?: string | null;
  variant_order?: number | null;
  description?: string | null;
  found_at?: string | null;
  change?: CompChange;
  avg_place?: number | null;
  top4_rate?: number | null;
  pick_rate?: number | null;
  itemizations?: Record<string, UnitItemization>;
  special_items?: SpecialItem[];
  variations?: BambooVariation[];
};

export type OverviewView = "cards" | "list" | "strip";

export type LevelBoard = {
  level: number;
  avg: number;
  share: number;
  units: string[];
  added: string[];
};

export type LevelStep = { label: string; level: number; roll: boolean };
export type LevelPack = { boards: LevelBoard[]; curve: LevelStep[] };

export type ChampionStats = {
  hp?: number | null;
  ad?: number | null;
  armor?: number | null;
  mr?: number | null;
  as?: number | null;
  range?: number | null;
};

export type ChampionCard = {
  role?: string | null;
  ability_name?: string | null;
  ability?: string | null;
  ability_icon?: string | null;
  mana?: number | null;
  mana_start?: number | null;
  unlock?: string | null;
  recommended?: string[];
  stats?: ChampionStats | null;
};

export type CompList = {
  data: Comp[];
  fetched_at: number;
  stale: boolean;
  set?: number | null;
  patch?: string | null;
  bundled?: boolean;
  old_set?: boolean;
  failure?: FailureKind | null;
  retry_after?: number | null;
};
export type CompDetail = {
  data: Comp;
  fetched_at: number;
  stale: boolean;
  set?: number | null;
  old_set?: boolean;
  failure?: FailureKind | null;
  retry_after?: number | null;
};
export type Asset = {
  name: string; icon_url: string | null; description?: string | null; tier?: number | null;
  composition?: string[]; stats?: Record<string, number>; effects?: string[]; rules?: string[];
};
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
  champion_cards?: Record<string, ChampionCard>;
};

export const TIERS = ["S", "A", "B", "C", "D", "X"] as const;
export type Tier = typeof TIERS[number];

export type CompChangeChipInfo = {
  kind: "new" | "up" | "down";
  label: string;
  ariaLabel: string;
  prevTier: string | null;
};

export function compChangeChip(comp: Pick<Comp, "change">): CompChangeChipInfo | null {
  const change = comp.change;
  if (!change) return null;
  if (change.kind === "new") {
    return { kind: "new", label: "New", ariaLabel: "New comp", prevTier: null };
  }
  const prev = change.prev_tier?.trim().toUpperCase();
  if (!prev) return null;
  if (change.kind === "up") {
    return { kind: "up", label: `↑ ${prev}`, ariaLabel: `Up from ${prev}`, prevTier: prev };
  }
  return { kind: "down", label: `↓ ${prev}`, ariaLabel: `Down from ${prev}`, prevTier: prev };
}

export function tierGroup(comp: Comp): Tier {
  const tier = comp.tier?.toUpperCase();
  return TIERS.find(value => value === tier) ?? "X";
}

export function isTieredSource(source: Source): boolean {
  return source !== "Experimental";
}

function foundAtTime(value?: string | null): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/** Flat sort for untiered Experimental comps: newest `found_at` first, then alphabetical by name. */
export function sortExperimentalGroups(groups: CompGroup[]): CompGroup[] {
  return [...groups].sort((a, b) => {
    const diff = foundAtTime(b.comp.found_at) - foundAtTime(a.comp.found_at);
    return diff !== 0 ? diff : a.comp.name.localeCompare(b.comp.name);
  });
}

export function tierLabel(tier: Tier, source: Source) {
  return tier !== "X" ? `${tier} tier` : source === "TFTAcademy" ? "Situational" : source === "Experimental" ? "Experimental" : "Other comps";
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

/** Itemized real champions for the quick-look panel: main carry first, then most items first. */
export function itemHolders(comp: Comp, assets?: Assets): Unit[] {
  const mainIndex = comp.units.findIndex(unit => unit.api_name === comp.main_champion);
  return comp.units
    .map((unit, index) => ({ unit, index }))
    .filter(({ unit }) => unit.items.length > 0 && !isProp(unit.api_name, assets))
    .sort((a, b) => {
      const aMain = a.index === mainIndex ? 0 : 1;
      const bMain = b.index === mainIndex ? 0 : 1;
      if (aMain !== bMain) return aMain - bMain;
      if (b.unit.items.length !== a.unit.items.length) return b.unit.items.length - a.unit.items.length;
      return a.index - b.index;
    })
    .map(({ unit }) => unit);
}

export const PLAY_STYLES = [
  { id: "all", label: "All" },
  { id: "fast8", label: "Fast 8" },
  { id: "fast9", label: "Fast 9" },
  { id: "reroll", label: "Reroll" },
] as const;
export type PlayStyle = typeof PLAY_STYLES[number]["id"];

const BOOST_ICON = "https://raw.communitydragon.org/latest/game/assets/ux/tft/shopbuttonicons/boost_default.png";
const REROLL_ICON = "https://raw.communitydragon.org/latest/game/assets/ux/tft/shopbuttonicons/reroll_default.png";
export const STYLE_ICONS = { boost: BOOST_ICON, reroll: REROLL_ICON };

export function styleIcon(comp: Comp) {
  const style = comp.style ?? "";
  return /reroll/i.test(style) && !/fast/i.test(style) ? STYLE_ICONS.reroll : STYLE_ICONS.boost;
}

/** Play styles a comp belongs to. Reroll covers every reroll style in the data. */
export function playStyleKeys(comp: Comp): PlayStyle[] {
  const style = comp.style ?? "";
  const keys: PlayStyle[] = [];
  if (/fast\s*8/i.test(style)) keys.push("fast8");
  if (/fast\s*9/i.test(style)) keys.push("fast9");
  if (/reroll/i.test(style)) keys.push("reroll");
  return keys;
}

export function matchesPlayStyle(comp: Comp, style: PlayStyle): boolean {
  return style === "all" || playStyleKeys(comp).includes(style);
}

export function planLabel(comp: Comp) {
  const style = comp.style ?? "";
  if (/fast\s*9/i.test(style)) return "Fast 9";
  if (/fast\s*8/i.test(style)) return "Fast 8";
  if (/reroll/i.test(style)) {
    const named = style.match(/(\d)\s*-?\s*cost/i);
    return named ? `${named[1]}-cost reroll` : "Reroll";
  }
  return style ? caption(style) : null;
}

export function difficultyLabel(difficulty: string | null) {
  const tone = difficultyTone(difficulty);
  if (tone === "easy") return "Easy";
  if (tone === "medium") return "Medium";
  if (tone === "hard") return "Hard";
  return null;
}

export function styleHint(comp: Comp) {
  const style = comp.style?.trim();
  if (!style) return null;
  if (/fast\s*8/i.test(style)) return "Fast 8. Level to 8, then roll for a 4-cost carry.";
  if (/fast\s*9/i.test(style)) return "Fast 9. Level to 9 for a 5-cost carry.";
  if (/reroll/i.test(style)) return `${caption(style)}. Stay at a low level and roll for copies of the carry.`;
  return caption(style);
}

export function difficultyTone(difficulty: string | null) {
  const value = difficulty?.toLowerCase() ?? "";
  if (value.includes("easy")) return "easy";
  if (value.includes("hard")) return "hard";
  if (value.includes("medium") || value.includes("med")) return "medium";
  return null;
}

const STAT_TONE: Record<string, string> = {
  ad: "ad", attackdamage: "ad", physical: "ad",
  ap: "ap", magic: "ap", abilitypower: "ap",
  true: "true",
  armor: "armor", ar: "armor",
  mr: "mr", magicresist: "mr",
  health: "health", hp: "health",
  as: "as", attackspeed: "as",
  mana: "mana",
  heal: "health", ov: "ov",
};

export type AbilityPart = { text: string; tone?: string };

/** Which `STATS` icon a toned number carries. Without it "25% or 25%" says nothing. True damage has none. */
export const TONE_STAT: Record<string, string> = {
  ad: "ad", ap: "ap", as: "as", armor: "ar", mr: "mr", health: "hp", mana: "mana", ov: "ov",
};

/** Drops runtime-only blocks, sentences whose numbers only the game knows (TFTCurveTable),
 *  and the bare number TFTAcademy sometimes leaves after a sentence or at the end. */
function cleanText(source: string) {
  return source.replace(/\r/g, "").replace(/<br\s*\/?>/gi, "\n")
    .split(/(?<=[.!?])(?=\s)|(?=\n)/).filter(sentence => !sentence.includes("<TFTCurveTable")).join("")
    .replace(/<TFTConditionalStyle[^>]*>[^<]*<\/>/g, "")
    .replace(/([.!?])[ \t]+\d+[ \t]*(?=\n|$)/g, "$1")
    .replace(/\n\s*\n\s*\d+\s*$/, "")
    .trim();
}

/** TFTAcademy wraps scaling numbers in `<stat type="ad">`. Anything else is plain text. */
export function abilityParts(raw: string): AbilityPart[] {
  const source = cleanText(raw);
  const parts: AbilityPart[] = [];
  const pattern = /<stat\s+type="([^"]*)">([^<]*)<\/stat>/gi;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ text: source.slice(cursor, index).replace(/<[^>]+>/g, "") });
    const tone = STAT_TONE[match[1].trim().toLowerCase()];
    parts.push({ text: match[2], tone });
    cursor = index + match[0].length;
  }
  if (cursor < source.length) parts.push({ text: source.slice(cursor).replace(/<[^>]+>/g, "") });
  return parts.filter(part => part.text.length > 0);
}

/** Cost or a trait means a real champion. Cost 0 with no traits is a board prop. */
export function isBoardChampion(id: string, assets?: Assets) {
  if ((assets?.champion_costs[id] ?? 0) > 0) return true;
  return Object.keys(assets?.champion_traits[id] ?? {}).length > 0;
}

/** `0/30` when start is known, `/30` when the catalog only sends the pool. */
export function manaLabel(start: number | null | undefined, total: number | null | undefined) {
  if (total == null || !Number.isFinite(total)) return null;
  // TFTAcademy omits manaStart when it is 0 (MetaTFT's initialMana confirms), so missing means 0.
  return `${start != null && Number.isFinite(start) ? start : 0}/${total}`;
}

const CDRAGON_CHARACTERS = "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters";
// MetaTFT's set originals are 4000 px wide; its CDN resizes them.
const SET_SPLASHES = "https://cdn.metatft.com/cdn-cgi/image/width=640,format=auto/file/metatft/championsplashes";

/** Splash candidates, best first: the set's own art for this unit, then the base League splash. */
export function unitSplashUrls(apiName: string, name: string): string[] {
  const urls: string[] = [];
  if (/^\w+$/.test(apiName)) urls.push(`${SET_SPLASHES}/${apiName.toLowerCase()}.png`);
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (slug) urls.push(`${CDRAGON_CHARACTERS}/${slug}/skins/base/images/${slug}_splash_centered_0.jpg`);
  return urls;
}

export const STATS: Record<string, { name: string; icon: string; percent?: boolean }> = {
  hp: { name: "Health", icon: "lol/statsicon/scalehealth" },
  ar: { name: "Armor", icon: "lol/statsicon/scalearmor" },
  mr: { name: "Magic Resist", icon: "lol/statsicon/scalemr" },
  ad: { name: "Attack Damage", icon: "lol/statsicon/scalead", percent: true },
  ap: { name: "Ability Power", icon: "lol/statsicon/scaleap", percent: true },
  as: { name: "Attack Speed", icon: "lol/statsicon/scaleas", percent: true },
  crit: { name: "Critical Strike Chance", icon: "lol/statsicon/scalecrit", percent: true },
  mana: { name: "Mana", icon: "lol/statsicon/scalemana" },
  manaRegen: { name: "Mana Regen", icon: "tft/tft_manaregenicon" },
  ov: { name: "Omnivamp", icon: "lol/statsicon/scalesv", percent: true },
  dr: { name: "Durability", icon: "lol/statsicon/scaledr", percent: true },
};

export function itemStats(stats?: Record<string, number>) {
  return Object.entries(stats ?? {}).flatMap(([key, value]) => {
    const stat = STATS[key];
    return stat && value ? [{ key, name: stat.name, icon: stat.icon, value: `${value}${stat.percent ? "%" : ""}` }] : [];
  });
}

/** `(2) text` rows. Falls back to bare breakpoints when the catalog sends no texts. */
export function effectRows(effects?: string[], breakpoints?: number[]): { need: number | null; text: string }[] {
  if (!effects?.length) return [...new Set(breakpoints ?? [])].map(need => ({ need, text: "" }));
  return effects.map(effect => {
    const match = /^\s*\((\d+)\)\s*([\s\S]*)$/.exec(effect);
    return match ? { need: Number(match[1]), text: match[2] } : { need: null, text: effect };
  });
}

/** Same source and main carry, at least three shared units, and at least half the smaller board. */
function sharesBoard(comp: Comp, other: Comp) {
  if (other.source !== comp.source || !comp.main_champion || other.main_champion !== comp.main_champion) return false;
  if (other.id === comp.id) return true;
  const mine = new Set(comp.units.map(unit => unit.api_name));
  const theirs = new Set(other.units.map(unit => unit.api_name));
  let shared = 0;
  for (const id of mine) if (theirs.has(id)) shared += 1;
  const smaller = Math.min(mine.size, theirs.size);
  return shared >= 3 && shared * 2 >= smaller;
}

/** Connected cluster inferred from boards that are still available. */
function inferredComps(comp: Comp, comps: Comp[]) {
  if (!comp.main_champion) return [];
  const pool = comps.filter(other => other.source === comp.source && other.main_champion === comp.main_champion);
  const rows = pool.some(other => other.id === comp.id) ? pool : [comp, ...pool];
  const seen = new Set<string>();
  const queue = [comp];
  const cluster: Comp[] = [];
  while (queue.length) {
    const current = queue.pop();
    if (!current || seen.has(current.id)) continue;
    seen.add(current.id);
    cluster.push(current);
    for (const other of rows) {
      if (!seen.has(other.id) && sharesBoard(current, other)) queue.push(other);
    }
  }
  if (cluster.length < 2) return [];
  const order = new Map(comps.map((row, index) => [row.id, index]));
  return cluster.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export type CompGroup = { comp: Comp; variants: Comp[] };

export function pinnedVariant(group: CompGroup, pinnedId: string | null): Comp | undefined {
  return group.variants.find(variant => variant.id === pinnedId);
}

/** Main carry: the named carry, else the most itemized unit, else the first unit. */
export function compCarry(comp: Comp): Unit | undefined {
  return carries(comp)[0] ?? comp.units[0];
}

/** Board units after the carry, in board order. A second copy of a unit keeps its own hex. */
export function restOfBoard(comp: Comp, assets?: Assets): Unit[] {
  const carry = compCarry(comp);
  return orderedBoardUnits(comp, assets).filter(unit => unit !== carry);
}

export type ListColumns = { tier: boolean; items: boolean; rest: boolean; traits: boolean; difficulty: boolean };

/** Columns with data somewhere in the source. A single missing value stays empty in its row. */
export function listColumns(comps: readonly Comp[], assetsOf: (comp: Comp) => Assets | undefined, tiered: boolean): ListColumns {
  const columns: ListColumns = { tier: tiered, items: false, rest: false, traits: false, difficulty: false };
  for (const comp of comps) {
    const assets = assetsOf(comp);
    if (!columns.items && (compCarry(comp)?.items.length ?? 0) > 0) columns.items = true;
    if (!columns.rest && restOfBoard(comp, assets).length > 0) columns.rest = true;
    if (!columns.traits && traitRows(comp, assets).length > 0) columns.traits = true;
    if (!columns.difficulty && difficultyLabel(comp.difficulty) != null) columns.difficulty = true;
    if (columns.items && columns.rest && columns.traits && columns.difficulty) break;
  }
  return columns;
}

export function pickGroupLead(members: readonly Comp[]): Comp {
  return members.reduce((pick, row) =>
    TIERS.indexOf(tierGroup(row)) < TIERS.indexOf(tierGroup(pick)) ? row : pick);
}

/** Main version first, followed by the other versions in their existing order. A filtered-out main is not added back. */
export function orderedVersions(main: Comp, variants: readonly Comp[]): Comp[] {
  return [...variants.filter(variant => variant.id === main.id), ...variants.filter(variant => variant.id !== main.id)];
}

/** The version that In and Out compare against. Search and item-start filters never change it. */
export function mainVersion(comp: Comp, comps: Comp[]): Comp {
  const family = relatedComps(comp, comps);
  return family.length ? pickGroupLead(family) : comp;
}

/** One overview row per variant cluster. Best tier wins. A tie keeps source order. */
export function compGroups(comps: Comp[]): CompGroup[] {
  // Like versions.rs, claim explicit families first, infer from the remaining boards, then emit in feed order.
  const explicit = new Map<string, Comp[]>();
  for (const comp of comps) {
    if (!comp.variant_group) continue;
    const key = JSON.stringify([comp.source, comp.variant_group]);
    const family = explicit.get(key);
    if (family) family.push(comp);
    else explicit.set(key, [comp]);
  }

  const byMember = new Map<string, CompGroup>();
  function claim(variants: Comp[]) {
    const group = { comp: pickGroupLead(variants), variants };
    for (const member of variants) byMember.set(member.id, group);
  }
  for (const family of explicit.values()) {
    if (family.length > 1) claim(family.sort((a, b) => (a.variant_order ?? 0) - (b.variant_order ?? 0)));
  }

  const remaining = comps.filter(comp => !byMember.has(comp.id));
  for (const comp of remaining) {
    if (byMember.has(comp.id)) continue;
    const members = inferredComps(comp, remaining);
    claim(members.length ? members : [comp]);
  }

  return [...new Set(comps.map(comp => byMember.get(comp.id)!))];
}

/** Versions from the same partition used by overview rows. */
export function relatedComps(comp: Comp, comps: Comp[]): Comp[] {
  const members = compGroups(comps).find(group => group.variants.some(member => member.id === comp.id))?.variants;
  return members && members.length > 1 ? members : [];
}

/** All comp groups for a tier, without default truncation. */
export function tierGroups(groups: readonly CompGroup[], tier: Tier): CompGroup[] {
  return groups.filter(group => tierGroup(group.comp) === tier);
}

/** Groups in the order the comps page draws them: by tier when tiered without a search. */
export function drawnCompGroups(groups: readonly CompGroup[], tiered: boolean, searching: boolean): CompGroup[] {
  return tiered && !searching ? TIERS.flatMap(tier => tierGroups(groups, tier)) : [...groups];
}

// Comp search ranking. One rule for both surfaces; the overlay's copy is `relevance` in
// src-tauri/src/overlay/render/tft/paint/comps.rs. Matching ignores case and punctuation. Highest first:
//   1. comp name: a word (or run of words) starting with the query, then any substring;
//   2. trait, weighted by how many of it the board fields (7 Heartsteel beats 1);
//   3. carry: the main champion or a unit holding two or more items;
//   4. any other unit or item.
// Equal relevance falls back to tier, then the list's usual order.
export type Relevance = [name: number, trait: number, carry: number, other: number];

export const plainQuery = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** How well `comp` answers `query` (already `plainQuery`), or null when it does not. */
export function searchRank(comp: Comp, query: string, assets?: Assets): Relevance | null {
  const words = comp.name.split(/[\s-]+/).map(plainQuery);
  const name = words.some((_, i) => words.slice(i).join("").startsWith(query)) ? 2 : words.join("").includes(query) ? 1 : 0;
  const hitUnit = (id: string) => plainQuery(assetName(id, assets?.champions[id])).includes(query);
  const counts = new Map<string, number>();
  const add = (id: string, value: number) => counts.set(id, (counts.get(id) ?? 0) + value);
  for (const [id, unit] of new Map(comp.units.map(unit => [unit.api_name, unit]))) {
    for (const [trait, value] of Object.entries(assets?.champion_traits[id] ?? {})) add(trait, value);
    for (const item of unit.items) {
      const trait = assets?.item_traits[item];
      if (trait) add(trait, 1);
    }
  }
  for (const trait of comp.traits) counts.set(trait.api_name, Math.max(counts.get(trait.api_name) ?? 0, trait.count ?? 1));
  let traits = 0;
  for (const [id, count] of counts) {
    if (plainQuery(assetName(id, assets?.traits[id])).includes(query)) traits = Math.max(traits, count, 1);
  }
  const carry = comp.units.some(unit => (unit.api_name === comp.main_champion || unit.items.length >= 2) && hitUnit(unit.api_name));
  const other = comp.units.some(unit => hitUnit(unit.api_name)
    || unit.items.some(item => plainQuery(assetName(item, assets?.items[item])).includes(query)));
  const rank: Relevance = [name, traits, Number(carry), Number(other)];
  return rank.some(Boolean) ? rank : null;
}

const compareRank = (a: Relevance, b: Relevance) => a.reduce((diff, value, i) => diff || value - b[i], 0);

/** Search results as one list, best first. A row leads with its best matching variant unless `keepHead`. */
export function rankGroups(groups: readonly CompGroup[], query: string, assetsOf: (comp: Comp) => Assets | undefined, keepHead = false): CompGroup[] {
  const none: Relevance = [0, 0, 0, 0];
  return groups.map(group => {
    let comp = group.comp;
    let rank = searchRank(comp, query, assetsOf(comp)) ?? none;
    for (const variant of group.variants) {
      const next = searchRank(variant, query, assetsOf(variant)) ?? none;
      if (compareRank(next, rank) > 0) [comp, rank] = [variant, next];
    }
    return { group: keepHead || comp === group.comp ? group : { ...group, comp }, rank };
  }).sort((a, b) => compareRank(b.rank, a.rank) || TIERS.indexOf(tierGroup(a.group.comp)) - TIERS.indexOf(tierGroup(b.group.comp)))
    .map(row => row.group);
}

export const CLOSED_PREVIEW = "";

export type PreviewSelection = { group: CompGroup; comp: Comp };

/** Keeps the selected comp when it is still visible, stays closed for `CLOSED_PREVIEW`,
 *  else selects the first visible group. */
export function previewSelection(groups: readonly CompGroup[], selectedId: string | null): PreviewSelection | null {
  if (selectedId === CLOSED_PREVIEW || !groups.length) return null;
  for (const group of groups) {
    if (selectedId && group.comp.id === selectedId) return { group, comp: group.comp };
    const variant = selectedId ? group.variants.find(row => row.id === selectedId) : undefined;
    if (variant) return { group, comp: variant };
  }
  return { group: groups[0], comp: groups[0].comp };
}

/** When closing the guide back to Strip view, select the shown version if it belongs to a visible group. */
export function returnPreviewId(groups: readonly CompGroup[], currentPreviewId: string | null, guideCompId: string): string | null {
  for (const group of groups) {
    if (group.variants.some(variant => variant.id === guideCompId)) return guideCompId;
  }
  return currentPreviewId;
}

/** Item-start match and fit level for a specific shown version (never borrowing the lead's note). */
export function versionFit(
  comp: Comp,
  held: Held,
  assets: Assets | undefined,
  topScore: number,
): { fit?: Fit; match?: ItemStartMatch } {
  if (!Object.keys(held).length) return {};
  const match = itemStartMatch(comp, held, assets);
  if (!match) return {};
  return { fit: topScore > 0 && match.score >= topScore ? "best" : "some", match };
}

/** The catalog lists board props at cost 0. A unit it does not list yet still shows, as on the board. */
function isProp(id: string, assets?: Assets) {
  return assets?.champion_costs[id] === 0 && !isBoardChampion(id, assets);
}

/** Comps with no board yet, every variant included: a card can switch to any of them. */
export function unplacedIds(groups: CompGroup[]): string[] {
  return groups.flatMap(group => group.variants)
    .filter(comp => comp.units.every(unit => unit.board_index == null))
    .map(comp => comp.id);
}

/** Loads comp pages two at a time (an opened comp is the third request). Stops after three failures in a row. */
export async function fillDetails(
  ids: string[], load: (id: string) => Promise<Comp | null>, apply: (comp: Comp) => void, active: () => boolean,
) {
  const queue = [...ids];
  let failures = 0;
  const worker = async () => {
    while (queue.length && failures < 3 && active()) {
      try {
        const next = await load(queue.shift()!);
        failures = 0;
        if (next && active()) apply(next);
      } catch {
        failures += 1;
      }
    }
  };
  await Promise.all([worker(), worker()]);
}

/** Real champions in board order (front-to-back, left-to-right), then unplaced units in source order. */
export function orderedBoardUnits(comp: Comp, assets?: Assets): Unit[] {
  const real = comp.units.filter(unit => !isProp(unit.api_name, assets));
  const placed: { unit: Unit; index: number }[] = [];
  const unplaced: Unit[] = [];
  for (const unit of real) {
    if (unit.board_index != null && unit.board_index >= 0 && unit.board_index < 28) {
      placed.push({ unit, index: unit.board_index });
    } else {
      unplaced.push(unit);
    }
  }
  placed.sort((a, b) => a.index - b.index);
  return [...placed.map(entry => entry.unit), ...unplaced];
}

/** Units that carry items lead. Each group keeps its incoming order. */
export function itemsFirst(units: Unit[]): Unit[] {
  return [...units.filter(unit => unit.items.length > 0), ...units.filter(unit => unit.items.length === 0)];
}

export type VariantDiff = {
  addedUnits: Unit[];
  removedUnits: Unit[];
  itemChanges: { unit: Unit; addedItems: string[] }[];
  styleChanged: boolean;
  summary: string[];
};

/** Champions in `from` beyond the copies `other` fields, item holders first. */
function extraUnits(from: Comp, other: Comp, assets?: Assets): Unit[] {
  const copies = new Map<string, number>();
  for (const unit of other.units) copies.set(unit.api_name, (copies.get(unit.api_name) ?? 0) + 1);
  return from.units
    .filter(unit => !isProp(unit.api_name, assets))
    .filter(unit => {
      const left = copies.get(unit.api_name) ?? 0;
      copies.set(unit.api_name, left - 1);
      return left <= 0;
    })
    .sort((a, b) => b.items.length - a.items.length);
}

/** Concise diff between the family's lead comp and a variant (units, items, style). */
export function variantDiff(base: Comp, variant: Comp, assets?: Assets): VariantDiff {
  const baseById = new Map(base.units.map(unit => [unit.api_name, unit]));
  const realUnits = variant.units.filter(unit => !isProp(unit.api_name, assets));
  const addedUnits = extraUnits(variant, base, assets);
  const removedUnits = extraUnits(base, variant, assets);

  const itemChanges: { unit: Unit; addedItems: string[] }[] = [];
  for (const unit of realUnits) {
    const prev = baseById.get(unit.api_name);
    if (!prev || !unit.items.length) continue;
    const prevItems = new Set(prev.items);
    const addedItems = unit.items.filter(item => !prevItems.has(item));
    if (addedItems.length) itemChanges.push({ unit, addedItems });
  }

  const basePlan = planLabel(base);
  const nextPlan = planLabel(variant);
  const styleChanged = Boolean(nextPlan && nextPlan !== basePlan);

  const parts: string[] = [];
  if (addedUnits.length) {
    parts.push(addedUnits.slice(0, 2).map(unit => `+${assetName(unit.api_name, assets?.champions[unit.api_name])}`).join(", "));
  }
  if (itemChanges.length && !addedUnits.length) {
    const first = itemChanges[0];
    const champ = assetName(first.unit.api_name, assets?.champions[first.unit.api_name]);
    const item = assetName(first.addedItems[0], assets?.items[first.addedItems[0]]);
    parts.push(`${champ}: ${item}`);
  }
  if (styleChanged && nextPlan) parts.push(nextPlan);
  if (!parts.length && variant.units.length !== base.units.length) {
    parts.push(`${variant.units.length} units`);
  }
  return { addedUnits, removedUnits, itemChanges, styleChanged, summary: parts };
}

/** Component id to how many the player holds. */
export type Held = Record<string, number>;

export function isThiefsGloves(id: string) {
  return id === "DA_ThiefsGloves" || id === "DA_ThiefsGlovesRadiant";
}

/** Thief's Gloves locks all three slots, so it is shown alone. */
export function buildItems(items: string[]): string[] {
  const gloves = items.find(isThiefsGloves);
  return gloves ? [gloves] : items;
}

export type ItemFamily = "components" | "completed" | "artifacts" | "radiant" | "emblems";
export const ITEM_FAMILIES: { id: ItemFamily; label: string }[] = [
  { id: "components", label: "Components" },
  { id: "completed", label: "Completed" },
  { id: "artifacts", label: "Artifacts" },
  { id: "radiant", label: "Radiant" },
  { id: "emblems", label: "Emblems" },
];

function isRadiantItem(id: string) {
  return /_?Radiant$/.test(id);
}

export function radiantBase(id: string, assets?: Assets): string {
  const base = id.replace(/_?Radiant$/, "");
  return base !== id && assets?.items[base] ? base : id;
}

export function isComponentItem(id: string, assets?: Assets): boolean {
  if (id.includes("_Component_")) return true;
  return Object.values(assets?.items ?? {}).some(item => item.composition?.includes(id));
}

export function itemFamily(id: string, assets?: Assets): ItemFamily | null {
  const item = assets?.items[id];
  if (!item) return null;
  if (assets?.item_traits[id] || id.endsWith("_Emblem")) return "emblems";
  if (isRadiantItem(id)) return "radiant";
  if (id.startsWith("DA_Artifact_")) return "artifacts";
  if (isComponentItem(id, assets)) return "components";
  if (item.composition?.length) return "completed";
  return null;
}

export function itemFamilyIds(family: ItemFamily, assets?: Assets): string[] {
  return Object.keys(assets?.items ?? {})
    .filter(id => itemFamily(id, assets) === family)
    .sort((a, b) => (assets?.items[a]?.name ?? a).localeCompare(assets?.items[b]?.name ?? b));
}

/** Carries that have an alt build to flip to, keyed to their main unit. */
export function carryBuildOptions(comp: Comp): { unit: Unit; alt: Unit }[] {
  return (comp.alt_builds ?? []).flatMap(alt => {
    if (!alt.items.length) return [];
    const unit = comp.units.find(row => row.api_name === alt.api_name && row.items.length);
    return unit ? [{ unit, alt }] : [];
  });
}

/** Alternative item build for a unit from the active comp's alt_builds or Bamboo's
 *  per-unit alternatives. Mirrors unit_alt_build in src-tauri/src/tft/items.rs. */
export function unitAltBuild(comp: Comp | null | undefined, unitId: string, bambooChampionItems?: Record<string, BambooChampionItems> | null): string[] {
  if (!comp) return [];
  const alt = comp.alt_builds?.find(unit => unit.api_name === unitId && unit.items.length);
  if (alt?.items.length) return alt.items.slice(0, 3);
  const own = comp.source === "Bamboo" ? comp.itemizations?.[unitId]?.alt : undefined;
  if (own?.length) return own.slice(0, 3);
  const guide = bambooChampionItems?.[unitId]?.alt;
  return guide?.length ? guide.slice(0, 3) : [];
}

export type ItemStartMatch = {
  score: number;
  item: string;
  /** The listed item on `unit` that `item` directly matches or builds into. */
  target: string;
  unit: string;
  alt: boolean;
};

function buildHits(held: string, built: string, assets?: Assets): boolean {
  const heldBase = radiantBase(held, assets);
  const builtBase = radiantBase(built, assets);
  if (heldBase === builtBase) return true;
  if (!isComponentItem(heldBase, assets)) return false;
  return assets?.items[builtBase]?.composition?.includes(heldBase) ?? false;
}

function betterMatch(
  next: { item: string; target: string; alt: boolean },
  prev: { item: string; target: string; alt: boolean } | null,
): boolean {
  if (!prev) return true;
  if (prev.alt !== next.alt) return !next.alt;
  const nextDirect = next.item === next.target;
  const prevDirect = prev.item === prev.target;
  return nextDirect && !prevDirect;
}

/** Comps that can use any held item on a main or alt carry build. */
export function itemStartMatch(comp: Comp, held: Held, assets?: Assets): ItemStartMatch | null {
  const ids = Object.keys(held);
  if (!ids.length) return null;
  const builds: { unit: Unit; alt: boolean }[] = [
    ...comp.units.filter(unit => unit.items.length).map(unit => ({ unit, alt: false })),
    ...(comp.alt_builds ?? []).filter(unit => unit.items.length).map(unit => ({ unit, alt: true })),
  ];
  const matched = new Set<string>();
  let note: { item: string; target: string; unit: string; alt: boolean } | null = null;
  for (const { unit, alt } of builds) {
    for (const item of unit.items) {
      for (const heldId of ids) {
        if (!buildHits(heldId, item, assets)) continue;
        matched.add(heldId);
        const candidate = { item: heldId, target: item, unit: unit.api_name, alt };
        if (betterMatch(candidate, note)) note = candidate;
      }
    }
  }
  return note ? { score: matched.size, ...note } : null;
}

export function itemStartNote(match: ItemStartMatch, assets?: Assets): string {
  const item = assetName(match.item, assets?.items[match.item]);
  const unit = assetName(match.unit, assets?.champions[match.unit]);
  if (match.target && match.target !== match.item) {
    const target = assetName(match.target, assets?.items[match.target]);
    return `${item} → ${target} (${unit})`;
  }
  return `${item} → ${unit}`;
}

/** Items in `family` that at least one comp in `comps` can actually use via `itemStartMatch`. */
export function availableFamilyIds(family: ItemFamily, comps: readonly Comp[], assets?: Assets): string[] {
  if (!assets || !comps.length) return [];
  const usedBases = new Set<string>();
  const usedParts = new Set<string>();
  for (const comp of comps) {
    for (const unit of [...comp.units, ...(comp.alt_builds ?? [])]) {
      for (const item of unit.items) {
        const base = radiantBase(item, assets);
        usedBases.add(base);
        for (const part of assets.items[base]?.composition ?? []) usedParts.add(part);
      }
    }
  }
  return itemFamilyIds(family, assets).filter(id => {
    const base = radiantBase(id, assets);
    return usedBases.has(base) || (isComponentItem(base, assets) && usedParts.has(base));
  });
}

/** Non-empty item-start tabs for the current source's comps. */
export function availableItemFamilies(
  comps: readonly Comp[],
  assets?: Assets,
): { id: ItemFamily; label: string; ids: string[] }[] {
  return ITEM_FAMILIES
    .map(family => ({ ...family, ids: availableFamilyIds(family.id, comps, assets) }))
    .filter(family => family.ids.length > 0);
}

/** Filters groups by held items and promotes the best-matching variant so cards/rows never show an unrelated lead. */
export function matchCompGroups(
  groups: readonly CompGroup[],
  held: Held,
  assetsOf: (comp: Comp) => Assets | undefined,
): { groups: CompGroup[]; matches: Map<string, ItemStartMatch>; fits: Map<string, Fit> } {
  const entries: { group: CompGroup; match: ItemStartMatch }[] = [];
  for (const group of groups) {
    let best: ItemStartMatch | null = null;
    let bestVariant = group.comp;
    for (const variant of group.variants) {
      const hit = itemStartMatch(variant, held, assetsOf(variant));
      if (!hit) continue;
      const better = !best
        || hit.score > best.score
        || (hit.score === best.score && betterMatch(hit, best));
      if (better) {
        best = hit;
        bestVariant = variant;
      }
    }
    if (!best) continue;
    const promoted = bestVariant.id === group.comp.id
      ? group
      : { ...group, comp: bestVariant };
    entries.push({ group: promoted, match: best });
  }
  entries.sort((a, b) => b.match.score - a.match.score);
  const top = entries.reduce((max, row) => Math.max(max, row.match.score), 0);
  const matches = new Map(entries.map(row => [row.group.comp.id, row.match]));
  const fits = new Map<string, Fit>(entries.map(row => [row.group.comp.id, row.match.score === top ? "best" : "some"]));
  return { groups: entries.map(row => row.group), matches, fits };
}

// In-game bench order. Anything the catalog adds later sorts after these.
const COMPONENT_ORDER = ["BFSword", "RecurveBow", "NeedlesslyLargeRod", "TearOfTheGoddess", "ChainVest", "NegatronCloak", "GiantsBelt", "SparringGloves", "Spatula", "FryingPan"];

/** Every part some item recipe names. */
export function componentIds(assets?: Assets | null): string[] {
  const rank = (id: string) => {
    const index = COMPONENT_ORDER.findIndex(name => id.endsWith(name));
    return index < 0 ? COMPONENT_ORDER.length : index;
  };
  const ids = new Set(Object.values(assets?.items ?? {}).flatMap(item => item.composition ?? []));
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** How many held components (copies included) the comp's recommended items use. */
export function componentOverlap(comp: Comp, held: Held, assets?: Assets): number {
  const parts = new Set(componentIds(assets));
  const needed: Held = {};
  for (const item of comp.units.flatMap(unit => unit.items)) {
    // A bare component in a build counts as itself.
    for (const part of parts.has(item) ? [item] : assets?.items[item]?.composition ?? []) {
      needed[part] = (needed[part] ?? 0) + 1;
    }
  }
  return Object.entries(held).reduce((sum, [id, count]) => sum + Math.min(count, needed[id] ?? 0), 0);
}

/** `none` shares no held component, `best` ties for the top overlap, `some` is the rest. */
export type Fit = "best" | "some" | "none";

/** Per row, the best overlap over its variants. Empty when nothing is held. */
export function componentFits(groups: CompGroup[], held: Held, assetsOf: (comp: Comp) => Assets | undefined): Map<string, Fit> {
  const scores = new Map(groups.map(group =>
    [group.comp.id, Math.max(...group.variants.map(variant => componentOverlap(variant, held, assetsOf(variant))))] as const));
  const top = Math.max(0, ...scores.values());
  return new Map([...scores].map(([id, score]) => [id, score === 0 ? "none" : score === top ? "best" : "some"]));
}

export function readStored(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeStored(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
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

// Set 19 Beach Pop (DA_OceanSong19): 3 -> 1 instrument, 5 -> 2 instruments, 7 -> still 2 (Ocean Breeze).
export const BEACH_POP_TRAIT = "DA_OceanSong19";
export const BEACH_POP_EMBLEM = "DA_Oceansong19_Emblem";
export const BEACH_POP_BREAKPOINTS = [3, 5, 7] as const;
export const BEACH_POP_COLORS = [1, 3, 5] as const;
export const BEACH_POP_INSTRUMENTS = [
  "TFT19_Maracas",
  "TFT19_Ukelele",
  "TFT19_Bongos",
  "TFT19_Panflute",
  "TFT19_Rainstick",
  "TFT19_Steeldrum",
] as const;
const BEACH_POP_DEFAULTS = ["TFT19_Maracas", "TFT19_Ukelele"] as const;
const BEACH_POP_SET = new Set<string>(BEACH_POP_INSTRUMENTS);

export function isBeachPopInstrument(id: string): boolean {
  return BEACH_POP_SET.has(id);
}

export function beachPopInstrumentTarget(count: number): number {
  return count >= 5 ? 2 : count >= 3 ? 1 : 0;
}

export function beachPopCount(units: readonly Unit[], assets?: Assets): number {
  if (assets && assets.set !== 19) return 0;
  const seen = new Set<string>();
  let count = 0;
  for (const unit of units) {
    if (isBeachPopInstrument(unit.api_name) || seen.has(unit.api_name)) continue;
    seen.add(unit.api_name);
    const innate = assets?.champion_traits[unit.api_name]?.[BEACH_POP_TRAIT] ?? 0;
    if (innate > 0) {
      count += innate;
    } else if (unit.items.some(item => item === BEACH_POP_EMBLEM || assets?.item_traits[item] === BEACH_POP_TRAIT)) {
      count += 1;
    }
  }
  return count;
}

export function syncBeachPopInstruments(units: readonly Unit[], assets?: Assets): Unit[] {
  if (assets && assets.set !== 19) return [...units];
  const target = beachPopInstrumentTarget(beachPopCount(units, assets));
  const current = units.filter(unit => isBeachPopInstrument(unit.api_name));
  if (current.length === target) return [...units];
  if (current.length > target) {
    let drop = current.length - target;
    const next = [...units];
    for (let i = next.length - 1; i >= 0 && drop > 0; i--) {
      if (isBeachPopInstrument(next[i].api_name)) {
        next.splice(i, 1);
        drop--;
      }
    }
    return next;
  }
  const next = [...units];
  const occupied = new Set(
    next.map(unit => unit.board_index).filter((index): index is number => index != null && index >= 0 && index < 28),
  );
  const present = new Set(current.map(unit => unit.api_name));
  const freeHex = () => {
    for (let row = 3; row >= 0; row--) {
      for (let col = 0; col < 7; col++) {
        const index = row * 7 + col;
        if (!occupied.has(index)) {
          occupied.add(index);
          return index;
        }
      }
    }
    return null;
  };
  let need = target - current.length;
  for (const id of [...BEACH_POP_DEFAULTS, ...BEACH_POP_INSTRUMENTS]) {
    if (need <= 0) break;
    if (present.has(id)) continue;
    const board_index = freeHex();
    if (board_index == null) break;
    present.add(id);
    next.push({ api_name: id, stars: null, items: [], board_index });
    need--;
  }
  return next;
}

export type TraitRow = { id: string; count?: number; tone: string; active: boolean };

export function traitRows(comp: Comp, assets?: Assets): TraitRow[] {
  const counts = new Map<string, number>();
  const add = (id: string, value: number) => counts.set(id, (counts.get(id) ?? 0) + value);
  for (const [id, unit] of new Map(comp.units.map(unit => [unit.api_name, unit]))) {
    if (isBeachPopInstrument(id)) continue;
    const seen = new Set<string>();
    for (const [trait, value] of Object.entries(assets?.champion_traits[id] ?? {})) {
      if (value > 0) {
        add(trait, value);
        seen.add(trait);
      }
    }
    for (const item of unit.items) {
      const trait = assets?.item_traits[item] ?? (item === BEACH_POP_EMBLEM ? BEACH_POP_TRAIT : undefined);
      if (trait && !seen.has(trait)) {
        add(trait, 1);
        seen.add(trait);
      }
    }
  }

  const reported = new Map(comp.traits.map(trait => [trait.api_name, trait]));
  const ids = comp.traits.length > 0 ? new Set(reported.keys()) : new Set(counts.keys());
  return Array.from(ids, id => {
    const report = reported.get(id);
    const reportedCount = report?.count ?? counts.get(id);
    const rawBreaks = assets?.trait_breakpoints[id];
    const beachPopFallback = assets?.set === 19 && id === BEACH_POP_TRAIT && (!rawBreaks?.length || rawBreaks.every(n => n === 0));
    const breakpoints = beachPopFallback ? BEACH_POP_BREAKPOINTS : rawBreaks;
    let level = (report?.level ?? 0) - 1;
    if (!report && breakpoints?.length && reportedCount != null) {
      level = -1;
      let reached = -1;
      // Repeated breakpoints have extra activation rules beyond the unit count.
      breakpoints.forEach((need, index) => {
        if (need > reached && need <= reportedCount) {
          level = index;
          reached = need;
        }
      });
    }
    const active = level >= 0;
    // Some reported traits (for example Seraphine's Superstar) have no unit contributor.
    // Show the reached breakpoint count instead of dropping the number from the chip.
    const count = reportedCount ?? (active ? breakpoints?.[Math.max(0, level)] : undefined);
    const color = (beachPopFallback ? BEACH_POP_COLORS : assets?.trait_colors[id])?.[level];
    const tone = active ? breakpointTone(color, level) : "inactive";
    return { id, count, tone, active };
  })
    .filter(row => row.active)
    .sort((a, b) => TRAIT_ORDER.indexOf(b.tone) - TRAIT_ORDER.indexOf(a.tone)
      || (b.count ?? 0) - (a.count ?? 0));
}

/** Style colour of one trait breakpoint, falling back to the usual bronze to prismatic ladder. */
export function breakpointTone(color: number | undefined, level: number) {
  return TRAIT_TONES[color ?? [1, 3, 5, 6][level]] ?? "gold";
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

// Mirrors failure_copy in src-tauri/src/overlay/render/tft/paint/comps.rs.
export function failureCopy(source: string, kind?: FailureKind | null): string {
  switch (kind) {
    case "blocked":
      return `${source} blocked the request`;
    case "rate_limited":
      return `${source} is rate-limiting, try again in a minute`;
    case "bad_data":
      return `${source} sent data we couldn't read`;
    case "server":
    case "offline":
    default:
      return `Can't reach ${source}`;
  }
}

export function failureKindOf(error: unknown): FailureKind | null {
  if (!error) return null;
  if (typeof error === "object" && "kind" in error) {
    const kind = (error as { kind?: unknown }).kind;
    if (kind === "offline" || kind === "blocked" || kind === "rate_limited" || kind === "server" || kind === "bad_data") {
      return kind;
    }
  }
  const text = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (text.includes("blocked") || text.includes("403")) return "blocked";
  if (text.includes("rate") || text.includes("429")) return "rate_limited";
  if (text.includes("set mismatch") || text.includes("invalid") || text.includes("empty")) return "bad_data";
  if (text.includes("500") || text.includes("502") || text.includes("503") || text.includes("504")) return "server";
  return "offline";
}

export function compListAgeLabel(list: Pick<CompList, "fetched_at" | "stale" | "bundled" | "old_set" | "set">): string {
  if (list.bundled) return "Bundled comps";
  if (list.old_set && list.set != null) return `Saved from Set ${list.set} (${dataAge(list.fetched_at)})`;
  if (list.stale) return `Saved ${dataAge(list.fetched_at)}`;
  return `Updated ${dataAge(list.fetched_at)}`;
}

// Mirrors recheck_comp_sets in src-tauri/src/overlay/render/tft/data.rs.
export function recheckCompListSet(list: CompList, currentSet?: number | null): CompList {
  if (currentSet == null) return list;
  const feedSet = list.set ?? list.data.find(comp => comp.set != null)?.set;
  if (feedSet == null || feedSet === currentSet) return list;
  return {
    ...list,
    set: feedSet,
    old_set: true,
    stale: true,
  };
}

export function shouldAutoRefetch(failure?: FailureKind | null): boolean {
  return failure !== "blocked" && failure !== "rate_limited";
}

export function retryAfterMs(error: unknown): number {
  if (!error || typeof error !== "object" || !("retry_after" in error)) return 0;
  const secs = Number((error as { retry_after?: unknown }).retry_after);
  if (!Number.isFinite(secs) || secs <= 0) return 0;
  return Math.min(secs, 60) * 1000;
}

/** True only when the active source has a fresh, non-stale, error-free list. */
export function isCompListReady(input: {
  result?: Pick<CompList, "stale" | "failure">;
  isPending: boolean;
  isFetching: boolean;
  hasError: boolean;
}): boolean {
  return Boolean(
    input.result
    && !input.result.stale
    && !input.result.failure
    && !input.isPending
    && !input.isFetching
    && !input.hasError,
  );
}

export function mergeDetailMap(
  prev: Record<string, Comp>,
  next: readonly Comp[],
  replace = false,
): Record<string, Comp> | null {
  const incoming = replace ? next : next.filter(comp => !(comp.id in prev));
  if (!incoming.length) return null;
  return { ...prev, ...Object.fromEntries(incoming.map(comp => [comp.id, comp])) };
}
