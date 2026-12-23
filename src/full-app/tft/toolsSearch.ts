import { EMBLEMS } from "./emblemData.ts";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "./augmentLootData.ts";
import { lootReward } from "./lootIcons.ts";
import { assetName, type Assets, type Source, type Unit } from "./model.ts";
import {
  EIGHT_BIT, ENCOUNTERS, GOLDEN_EGG, ORB_GROUPS, PRISMATIC, PVE_GROUPS, RECIPE_COMPONENTS,
  RECIPE_GRID, TOOL_TABLES, TRAIT_ICONS, TRUE_DAMAGE, type ToolTable,
} from "./toolsData.ts";

export type ToolHit = { table: ToolTable; section: string; anchor?: string; label: string; group?: string; icon?: string; tier?: number | null };
export type SmeechRow = {
  id: string; comp_id: string; title: string; source: Source; source_url: string; units: Unit[];
  traits: { id: string; tone: number }[]; removed: string[]; added: string[]; emblems: { item: string; unit: string }[];
  note?: string | null;
};
export const smeechId = (id: string) => `smeech-${id}`;
export function smeechTerms(row: SmeechRow, assets?: Assets | null) {
  return [row.title, ...row.units.map(unit => assetName(unit.api_name, assets?.champions[unit.api_name])),
    ...row.traits.map(trait => assetName(trait.id, assets?.traits[trait.id])),
    ...row.emblems.map(({ item }) => assetName(item, assets?.items[item]))].join(" ");
}

export function filterSmeech(rows: readonly SmeechRow[], query: string, assets?: Assets | null) {
  const tokens = words(query);
  return rows.filter(row => {
    const terms = words(smeechTerms(row, assets));
    return tokens.every(token => terms.some(term => term.startsWith(token)));
  });
}

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Same rule as the overlay's Augments tab (`matches_query` in `src-tauri/src/overlay/render/tft/paint.rs`). */
export const matchesAugment = (name: string, query: string) => plain(name).includes(plain(query));

/** Section names that would otherwise read like the hit itself. */
const SECTIONS: Record<string, string> = { "augment-list": "Tier list", "cheat-code": "Cheat Code sheet" };

function words(value: string) {
  return value.toLowerCase().replace(/(?<=\d),(?=\d)/g, "").match(/\d+k?|[a-z]+/g) ?? [];
}

function normalizedWord(value: string) {
  return /^\d+k$/.test(value) ? String(Number(value.slice(0, -1)) * 1000) : value;
}

export const rewardId = (group: string, index: number) => `${group}-reward-${index}`;
export const encounterId = (band: string, index: number) => `encounter-${band}-${index}`;
export const recipeId = (row: number, column: number) => `recipe-${row}-${column}`;
export const augmentId = (id: string) => `augment-${id}`;
export const emblemId = (id: string) => `emblem-${id}`;
export const lootRowId = (id: string, stage: string, index: number) => `${id}-${stage}-${index}`;
export const soloRoundId = (stage: string) => `solo-round-${stage}`;

export function augmentIndex(assets: Assets["augments"] = {}, ratings: readonly { augment_api_name: string }[] = []) {
  const index = { ...assets };
  for (const { augment_api_name: id } of ratings) {
    if (index[id]?.name?.trim()) continue;
    // Keep variant suffixes in the label even if the asset feed is incomplete.
    const name = id.replace(/^(?:DA_(?:\d+_)?|TFT\d*_)/i, "").replace(/_/g, " ")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").trim();
    const icon_url = assets[id]?.icon_url ?? `https://cdn.metatft.com/file/metatft/augments/${id.toLowerCase()}.png`;
    index[id] = { ...assets[id], icon_url, name: name || id };
  }
  return index;
}

export function searchTools(query: string, augments: Assets["augments"] = {}, smeech: readonly SmeechRow[] = [], assets?: Assets | null): ToolHit[] {
  const tokens = words(query).map(normalizedWord);
  if (!tokens.length) return [];
  const match = (text: string) => {
    const candidates = words(text).map(normalizedWord);
    return tokens.every(token => candidates.some(word => /^\d/.test(token) ? word === token : word.startsWith(token)));
  };
  const hits: (Omit<ToolHit, "section"> & { section?: string })[] = [];
  for (const table of TOOL_TABLES) {
    const add = (label: string, anchor?: string, context = label, icon?: string, tier?: number | null) => {
      if (match(context)) hits.push({ table, label, anchor, icon, tier });
    };
    if (table.id === "cheat-code") {
      if (match("Cheat Code Silver Gold Prismatic I II III")) hits.push({ table, label: table.title, group: "Codes and rewards" });
    } else {
      const sheet = AUGMENT_LOOT.find(entry => entry.id === table.id);
      if (sheet) {
        add(table.title, undefined, `${table.title} loot table ${sheet.rounds.join(" ")}`, undefined, sheet.tier);
        if (!match(table.title)) for (const { stage, rows } of sheet.groups) rows.forEach((row, index) => {
          const names = row.rewards.map(reward => {
            const amount = "maxCount" in reward ? `${reward.count}–${reward.maxCount}` : reward.count;
            return `${amount} ${lootReward(reward.kind).label}`;
          }).join(", ");
          const payout = "emblemName" in row ? row.emblemName : names;
          if (payout) add(`${row.condition}, ${payout}`, lootRowId(sheet.id, stage, index),
            `${sheet.title} stage ${stage} ${row.condition} ${payout}`);
        });
      } else add(table.title, undefined, table.id === "tech-vault" ? `${table.title} Bamboo tips` : table.title);
      if (table.id === "shop") add("Roll odds calculator", "roll-calculator");
    }
    if (table.id === "solo-1-costs" && !match(table.title)) {
      for (const { stage, clears } of SOLO_ROUNDS) {
        const id = soloRoundId(stage);
        add(`Stage ${stage}`, id, `${table.title} PvE stage ${stage}`);
        for (const { unit, name, placement } of clears ?? []) {
          add(name, `${id}-${unit}`, `${table.title} ${stage} ${name} ${placement}`);
        }
      }
    }
    const reward = (group: string, name: string, rows: typeof GOLDEN_EGG) => {
      if (name !== table.title) add(name, group);
      rows.forEach((row, i) => {
        if (match(row.label) || (!match(name) && match(`${name} ${row.label}`))) {
          hits.push({ table, label: row.label, group: name, anchor: rewardId(group, i), icon: row.icons[0] });
        }
      });
    };
    if (table.id === "true-damage" || table.id === "eight-bit") {
      const truth = table.id === "true-damage";
      for (const row of truth ? TRUE_DAMAGE : EIGHT_BIT) reward(row.id, `${truth ? "True Damage" : "8-Bit"} ${row.value}`, row.rows);
    }
    if (table.id === "orbs" || table.id === "pve") {
      for (const group of table.id === "orbs" ? ORB_GROUPS : PVE_GROUPS) reward(group.id, group.title, group.rows);
    }
    if (table.id === "golden-egg") reward(table.id, table.title, GOLDEN_EGG);
    if (table.id === "prismatic") {
      for (const quest of PRISMATIC) add(quest.name, quest.id, `${quest.name} ${quest.blurb} ${quest.bundles.map(bundle => bundle.note).join(" ")}`, TRAIT_ICONS[quest.name]);
    }
    if (table.id === "encounters") {
      for (const band of ENCOUNTERS) band.rows.forEach((row, i) => add(row.name, encounterId(band.chance, i), row.name, row.icon ?? undefined));
    }
    if (table.id === "recipes") {
      // The grid is symmetric: index each item once.
      RECIPE_GRID.forEach((row, r) => row.forEach((item, c) => {
        if (c >= r) add(item.name, recipeId(r, c), `${item.name} ${RECIPE_COMPONENTS[r].name} ${RECIPE_COMPONENTS[c].name}`, item.icon);
      }));
      for (const emblem of EMBLEMS) {
        const section = emblem.kind === "origin" ? "Origin emblems" : "Class emblems";
        if (match([emblem.name, section, ...emblem.recipe.map(part => part.name)].join(" "))) {
          hits.push({ table, section, label: emblem.name, anchor: emblemId(emblem.id), icon: emblem.icon });
        }
      }
    }
    if (table.id === "smeech-unlock" && !match(table.title)) {
      for (const row of smeech) add(row.title, smeechId(row.id), smeechTerms(row, assets));
    }
    if (table.id === "augment-list") {
      for (const [id, asset] of Object.entries(augments)) {
        add(assetName(id, asset), augmentId(id), assetName(id, asset), asset.icon_url ?? `https://assets.tftacademy.com/augments/${id}.webp`, asset.tier);
      }
    }
  }
  // Names that begin with the query come first; the rest keep table order.
  const starts = (hit: { label: string }) => Number(words(hit.label).map(normalizedWord).join(" ").startsWith(tokens.join(" ")));
  return hits.sort((a, b) => starts(b) - starts(a))
    .map(hit => ({ ...hit, section: hit.section ?? SECTIONS[hit.table.id] ??
      (AUGMENT_LOOT.some(entry => entry.id === hit.table.id) ? `${hit.table.title} sheet` : hit.table.title) }));
}
