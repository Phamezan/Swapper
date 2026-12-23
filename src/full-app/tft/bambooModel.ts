import { assetName, type Asset, type Assets, type BambooChampionItems, type BambooTip, type Comp, type TipKind, type Unit, type UnitItemization } from "./model.ts";

export type BambooRowKey = "best" | "alt" | "radiant" | "artifact" | "emblem";
export type BambooColumn = {
  key: string;
  role: string;
  apiName: string;
  unit?: Unit;
  itemization?: UnitItemization;
};

export const BAMBOO_ROWS: { key: BambooRowKey; label: string }[] = [
  { key: "best", label: "Best items" },
  { key: "alt", label: "Alternatives" },
  { key: "radiant", label: "Radiant" },
  { key: "artifact", label: "Artifacts" },
  { key: "emblem", label: "Emblems" },
];

export function hasBambooData(comp: Comp) {
  if (comp.source !== "Bamboo") return false;
  return Object.keys(comp.itemizations ?? {}).length > 0 || (comp.special_items?.length ?? 0) > 0;
}

// Mirrored by bamboo_columns in src-tauri/src/overlay/render/tft/bamboo.rs.
export function bambooColumns(comp: Comp): BambooColumn[] {
  const itemizations = comp.itemizations ?? {};
  const carries = (comp.guide_carries ?? []).filter((id): id is string => Boolean(id));
  const mainId = comp.main_champion ?? carries[0] ?? null;
  const secondId = carries.find(id => id !== mainId) ?? null;
  const tankId = Object.keys(itemizations).find(id => id !== mainId && id !== secondId) ?? null;
  const roles: [string, string, string | null][] = [
    ["main", "Main carry", mainId],
    ["second", "Second carry", secondId],
    ["tank", "Tank", tankId],
  ];
  const seen = new Set<string>();
  return roles.flatMap(([key, role, apiName]) => {
    if (!apiName || seen.has(apiName)) return [];
    seen.add(apiName);
    return [{
      key, role, apiName,
      unit: comp.units.find(unit => unit.api_name === apiName),
      itemization: itemizations[apiName],
    }];
  });
}

function sentenceCase(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

// Mirrored by champion_columns in src-tauri/src/overlay/render/tft/bamboo.rs.
export function championColumns(
  comp: Comp,
  championItems: Record<string, BambooChampionItems> | undefined,
): BambooColumn[] {
  if (!championItems) return [];
  const columns: BambooColumn[] = [];
  const seen = new Set<string>();
  const add = (apiName: string | null | undefined) => {
    if (columns.length >= 3 || !apiName || seen.has(apiName)) return;
    const entry = championItems[apiName];
    if (!entry || BAMBOO_ROWS.every(row => entry[row.key].length === 0)) return;
    seen.add(apiName);
    columns.push({
      key: `champion-${columns.length}`,
      role: sentenceCase(entry.role),
      apiName,
      unit: comp.units.find(unit => unit.api_name === apiName),
      itemization: entry,
    });
  };
  const carries = comp.guide_carries != null
    ? comp.guide_carries
    : comp.main_champion ? [comp.main_champion] : [];
  for (const id of carries) add(id);
  const holders = comp.units
    .map((unit, index) => ({ unit, index }))
    .filter(({ unit }) => unit.items.length >= 2)
    .sort((a, b) => b.unit.items.length - a.unit.items.length || a.index - b.index);
  for (const { unit } of holders) add(unit.api_name);
  return columns;
}

export function bambooRowItems(column: BambooColumn, key: BambooRowKey): string[] {
  return column.itemization?.[key] ?? [];
}

export function bambooRows(columns: BambooColumn[]) {
  return BAMBOO_ROWS
    .map(row => ({ ...row, cells: columns.map(column => bambooRowItems(column, row.key)) }))
    .filter(row => row.cells.some(cell => cell.length > 0));
}

// Mirrored by matching_tips in src-tauri/src/overlay/render/tft/bamboo.rs.
export function matchingBambooTips(tips: BambooTip[], comp: Comp, columns: BambooColumn[]): BambooTip[] {
  const units = new Set(columns.map(column => column.apiName));
  const items = new Set<string>();
  for (const column of columns) {
    const itemization = column.itemization;
    if (!itemization) continue;
    for (const id of [
      ...itemization.best, ...itemization.alt, ...itemization.radiant,
      ...itemization.artifact, ...itemization.emblem,
    ]) items.add(id);
  }
  for (const unit of comp.units) unit.items.forEach(id => items.add(id));
  const augments = new Set(comp.augments);
  return tips.filter(tip => {
    if (tip.category.trim().toLowerCase() === "encounters") return false;
    if (!tip.subject || !tip.kind) return false;
    if (tip.kind === "unit") return units.has(tip.subject);
    if (tip.kind === "item") return items.has(tip.subject);
    if (tip.kind === "augment") return augments.has(tip.subject);
    return false;
  });
}

export const TECH_VAULT_CATEGORIES = ["Units", "Augments", "Items", "Traits", "Encounters", "Gameplay"] as const;

function tipTime(date: string) {
  const time = Date.parse(date);
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

// Mirrored by tech_vault_rows in src-tauri/src/overlay/render/tft/bamboo.rs and src-tauri/src/overlay/render/tft/tools.rs.
export function techVaultRows(tips: readonly BambooTip[]): BambooTip[] {
  return [...tips].sort((a, b) => {
    const diff = tipTime(b.date) - tipTime(a.date);
    return Number.isNaN(diff) ? 0 : diff;
  });
}

// Mirrored by tip_subject in src-tauri/src/overlay/render/tft/bamboo.rs and src-tauri/src/overlay/render/tft/tools.rs.
export function bambooTipSubject(tip: BambooTip, assets?: Assets | null): { kind: TipKind; id: string; name: string; asset?: Asset } | null {
  const id = tip.subject?.trim();
  if (!id || !tip.kind) return null;
  const table = tip.kind === "unit" ? assets?.champions : tip.kind === "item" ? assets?.items : tip.kind === "augment" ? assets?.augments : assets?.traits;
  const asset = table?.[id];
  // Unresolved ids prefer Bamboo's own label (mirrors the vault label fallback in src-tauri/src/overlay/render/tft/paint/sheets.rs).
  return { kind: tip.kind, id, name: asset ? assetName(id, asset) : tip.subject_label?.trim() || assetName(id), asset };
}

export type VaultSection = { id: string; title: string; tips: { id: string; tip: BambooTip }[]; stops: { id: string; label: string; icon: { url: string | null; cost: number | null }; trait: boolean }[] };

/** Tips grouped by category in tab order. A category Bamboo adds later goes last. Each subject gets one stop, at its first tip. */
export function techVaultSections(rows: readonly BambooTip[], assets?: Assets | null): VaultSection[] {
  const order: string[] = [...TECH_VAULT_CATEGORIES];
  const groups = new Map<string, BambooTip[]>();
  for (const tip of rows) {
    const raw = tip.category.trim();
    const title = order.find(name => name.toLowerCase() === raw.toLowerCase()) ?? raw;
    if (!order.includes(title)) order.push(title);
    groups.set(title, [...groups.get(title) ?? [], tip]);
  }
  return order.filter(title => groups.has(title)).map(title => {
    const id = `vault-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const tips = groups.get(title)!.map((tip, index) => ({ id: `${id}-${index}`, tip }));
    const seen = new Set<string>();
    const stops = tips.flatMap(({ id, tip }) => {
      const subject = bambooTipSubject(tip, assets);
      if (!subject || seen.has(subject.id)) return [];
      seen.add(subject.id);
      const cost = subject.kind === "unit" ? assets?.champion_costs?.[subject.id] ?? null : null;
      return [{ id, label: subject.name, icon: { url: subject.asset?.icon_url ?? null, cost }, trait: subject.kind === "trait" }];
    });
    return { id, title, tips, stops };
  });
}

// Mirrored by search_tech_vault in src-tauri/src/overlay/render/tft/bamboo.rs and src-tauri/src/overlay/render/tft/tools.rs.
export function searchTechVault(
  tips: readonly BambooTip[],
  query: string,
  category?: string | null,
  assets?: Assets | null,
): BambooTip[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const scope = category?.trim().toLowerCase();
  const wanted = scope && scope !== "all" ? scope : null;
  return tips.filter(tip => {
    if (wanted && tip.category.trim().toLowerCase() !== wanted) return false;
    if (!tokens.length) return true;
    const subject = bambooTipSubject(tip, assets);
    const haystack = [tip.category, tip.text, tip.subject ?? "", subject?.name ?? ""].join("\n").toLowerCase();
    return tokens.every(token => haystack.includes(token));
  });
}

// Mirrored by encounter_tip in src-tauri/src/overlay/render/tft/bamboo.rs and src-tauri/src/overlay/render/tft/tools.rs.
export function encounterTip(tips: readonly BambooTip[], host: string | null | undefined): BambooTip | null {
  const id = host?.trim();
  if (!id) return null;
  return techVaultRows(tips).find(tip =>
    tip.category.trim().toLowerCase() === "encounters"
    && tip.subject?.trim() === id) ?? null;
}
