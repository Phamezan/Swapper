// Generate the native sheets from the same tables as TftTools.tsx.
import { writeFileSync } from "node:fs";
import * as T from "../src/full-app/tft/toolsData.ts";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "../src/full-app/tft/augmentLootData.ts";
import { AUGMENT_OPENING, secondTierOdds, thirdTierOdds } from "../src/full-app/tft/augmentOdds.ts";
import { CHEAT_CODE_STAGES } from "../src/full-app/tft/cheatCodeData.ts";
import { EMBLEMS } from "../src/full-app/tft/emblemData.ts";
import { LOOT_ICONS, lootReward } from "../src/full-app/tft/lootIcons.ts";

// TFTAcademy's loot PNG URLs serve AVIF. Use the same rewards from the
// desktop orb tables, which the native PNG/WebP decoder can read.
const lootArt = new Map([
  // Three AVIF-only rewards are bundled as WebP in the native renderer.
  [LOOT_ICONS.completed, "DA_RandomCompletedItem"],
  [LOOT_ICONS.emblem, "DA_RandomEmblem"],
  [LOOT_ICONS.radiant, "DA_RandomRadiantItem"],
  [LOOT_ICONS.egg, "DA_GoldenEgg"],
  [LOOT_ICONS.gold, "assistgivegold"],
  [LOOT_ICONS.component, "assistrandomcomponent"],
  [LOOT_ICONS.artifactAnvil, "t_armorykeyornn"],
  [LOOT_ICONS.completedAnvil, "t_armorykeycompleted"],
  [LOOT_ICONS.componentAnvil, "t_armorykeycomponent"],
  ...T.COST_ICONS.map((url, i) => [url, "doubleup_assistarmory_champ_" + (i + 1) + "c"]),
]);
const art = {};
function icon(url) {
  if (!url?.startsWith("https://")) return;
  if (url.startsWith("https://assets.tftacademy.com/loot/")) {
    const id = lootArt.get(url);
    if (!id) throw Error("Missing native loot icon for " + url);
    return id;
  }
  const id = url.split("/").pop().split(".")[0];
  art[id] = url;
  return id;
}
const group = (title, rows) => ({ title, rows });
const row = (label, value = "", icons = []) => ({ label, value, icons });
const prize = r => row(r.label, r.chance === "0%" ? "–" : r.chance, r.icons.map(icon).filter(Boolean));
const loot = groups => groups.map(g => group(g.title || [g.value, g.note].filter(Boolean).join(", "), g.rows.map(prize)));
function prizeIcons(entries) {
  return entries.map(({ kind, cost }) => icon(lootReward(kind === "champion" ? kind + cost : kind).icon)).filter(Boolean);
}
function rewards(entries) {
  return entries.map(({ kind, cost, count, maxCount }) => {
    const { label } = lootReward(kind === "champion" ? kind + cost : kind);
    if (!label) throw Error("Unknown reward " + kind);
    const qty = maxCount ? count + "–" + maxCount : count;
    if (kind === "gold") return qty + " gold";
    if (kind === "boardHealth") return "+" + qty + " HP per unit";
    return (qty === 1 ? "" : qty + "× ") + label;
  }).join(", ");
}

const tiers = Object.keys(AUGMENT_OPENING);
const odds = tiers.map(first => ({
  tier: first, percent: parseInt(AUGMENT_OPENING[first]),
  next: secondTierOdds(first).map(option => ({ ...option, next: thirdTierOdds(first, option.tier) })),
}));
// Set 19 rules cross-checked against the patch fixture and LoLCHESS opening encounters.
const encounters = {
  "Augment Crescendo": "Silver, then Gold, then Prismatic augments.",
  "Cheaper Levels": "Each level costs 2 less XP.",
  "Golden Gala": "Every augment is Gold.",
  "Scouting Party": "One extra augment reroll.",
  "Completed Item Anvil": "Start with a completed item anvil.",
  "Component Anvils": "Start with two component anvils.",
  "Gold Subscription": "Collect gold at each stage start.",
  "Golden Finale": "The last augment is Gold.",
  "Golden Prelude": "The first augment is Gold.",
  "Gwen's Gifts": "Gwen gives a component and scissors after the first two carousels.",
  "Item Forge": "Stage 3-3 grants two completed items and two Reforgers.",
  "Reroll Subscription": "Free shop rerolls each stage.",
  "Scuttle Party": "Scuttlecrabs replace PvE enemies and drop extra loot.",
  "2 Cost Start": "Start with a random 2-cost unit.",
  "3 Cost Start": "Start with a random 3-cost unit.",
  "Upgraded Start": "Your starting unit is 2-star.",
  "Beat Drop": "Collect a loot orb at 40 health.",
  "Emblem Ensemble": "Start with three random emblems.",
  "Prismatic Finale": "The last augment is Prismatic.",
  "Prismatic Opener": "The first augment is Prismatic.",
  "Prismatic Party": "Every augment is Prismatic.",
  "Star Attraction": "Gain a 5-cost with a recommended item. Field it from 4-6.",
  "Lucky Treasure": "Get a Radiant Lucky Item Chest at 3-5.",
  "Prismatic Tour": "All augments are Prismatic. Start with three different 1-cost Tour members.",
  "Superstar": "Get another copy of your starter every two combats.",
};

const groups = {
  shop: [], pool: [], xp: [], "player-damage": [], "augment-odds": [],
  "golden-egg": [group("Hatch rewards", T.GOLDEN_EGG.map(prize))],
  "cheat-code": CHEAT_CODE_STAGES.map(g => group("Stage " + g.stage, [
    ...g.codes.map(r => row(r.steps.map(s => s === "xp" ? "XP" : s[0].toUpperCase() + s.slice(1)).join(" → "), r.chance + "%")),
    ...g.rewards.map((r, i) => row(rewards(r), tiers[i], prizeIcons(r))),
  ])),
  orbs: loot(T.ORB_GROUPS), pve: loot(T.PVE_GROUPS),
  "true-damage": loot(T.TRUE_DAMAGE),
  "eight-bit": [group("", T.EIGHT_BIT.flatMap(g => g.rows.map(r => ({ ...prize(r), condition: g.value }))))],
  "solo-1-costs": SOLO_ROUNDS.map(g => group(g.stage, g.clears?.map(r => row(r.name, r.placement, [r.unit])) ?? [row("No recorded clears")])),
  encounters: T.ENCOUNTERS.map(g => group(g.chance, g.rows.map(r => {
    if (!encounters[r.name]) throw Error("Missing encounter rule for " + r.name);
    return row(r.name, encounters[r.name], [icon(r.icon)].filter(Boolean));
  }))),
  prismatic: T.PRISMATIC.map(g => group(g.name, [
    row(g.blurb.replace(/Dec 8: physical/, "Physical")),
    ...g.bundles.map(b => {
      const ids = b.icons.map(url => icon(url.endsWith("/championduplicator_i.png") ? LOOT_ICONS.duplicator : url));
      const extras = { DA_LuckyItemChest: "Lucky Item Chest", DA_Consumable_LesserChampionDuplicator: "Lesser Champion Duplicator" };
      return row([b.when, b.note, T.bundleQty(g.name, b.when), ...ids.map(id => extras[id])].filter(Boolean).join(", "), "", ids);
    }),
  ])),
};
for (const a of AUGMENT_LOOT) {
  groups[a.id] = a.groups.map(g => group("Stage " + g.stage, g.rows.map(r => {
    const emblem = EMBLEMS.find(e => e.id === r.emblem);
    const condition = a.id === "call-to-chaos" ? "" : r.condition.replace(/^Sum /, "").replace(/ traits$/, "").replace(/^unknown$/, "–");
    const label = emblem?.name || r.emblemName || rewards(r.rewards) || "Unknown";
    const chance = r.chance == null ? "" : (a.id === "call-to-chaos" ? "≈" : "") + Number(r.chance.toFixed(2)) + "%";
    const icons = r.emblem ? [icon(emblem?.icon) ?? r.emblem] : prizeIcons(r.rewards);
    return { ...row(label, chance, icons), condition, unit: r.unit, stars: r.stars };
  })));
}
const images = {
  encounters: icon(T.ENCOUNTERS[0].rows[0].icon),
  orbs: icon(T.ORB_GROUPS[0].icon),
  "golden-egg": icon(T.GOLDEN_EGG_ICON), "cheat-code": "DA_CheatCodeGold", "solo-1-costs": "DA_Kayle19",
  prismatic: icon(T.PRISMATIC_ICON), "true-damage": icon(T.TRUE_DAMAGE_ICON), "eight-bit": icon(T.EIGHT_BIT_ICON),
};
const buckets = { odds: "Odds and economy", loot: "Loot", augments: "Augment rewards", set19: "Set 19" };
const sheets = Object.entries(buckets).flatMap(([tab, category]) => T.TOOL_TABLES
  .filter(t => groups[t.id] && (t.id === "augment-odds" ? "odds" : t.tab) === tab)
  .map(({ id, title, sources }) => ({
    id, title, category, sources: sources.join(" / "), groups: groups[id],
    tier: AUGMENT_LOOT.find(a => a.id === id)?.tier ?? ({ "golden-egg": 3, "cheat-code": 2 })[id],
    image: AUGMENT_LOOT.find(a => a.id === id)?.apiName || images[id],
  })));
export const output = new URL("../src-tauri/src/overlay/render/tft/tools.json", import.meta.url);
export const data = JSON.stringify({
  sheets, odds, art, pools: T.POOL_ROWS.map(({ cost, copies, pool }) => ({ cost, copies, pool })),
  levels: T.SHOP_LEVELS, xp: T.XP_ROWS.map(({ level, gain, total }) => [level, gain, total]),
  damage: T.STAGE_DAMAGE, survivor: T.SURVIVOR_DAMAGE,
}) + "\n";
if (import.meta.main) writeFileSync(output, data);
