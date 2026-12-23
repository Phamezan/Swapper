// Generate the native sheets from the same tables as TftTools.tsx.
import { writeFileSync } from "node:fs";
import * as T from "../src/full-app/tft/toolsData.ts";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "../src/full-app/tft/augmentLootData.ts";
import { AUGMENT_OPENING, secondTierOdds, thirdTierOdds } from "../src/full-app/tft/augmentOdds.ts";
import { CHEAT_CODE_STAGES } from "../src/full-app/tft/cheatCodeData.ts";
import { EMBLEMS } from "../src/full-app/tft/emblemData.ts";
import { LOOT_ICONS, lootReward } from "../src/full-app/tft/lootIcons.ts";
import explorer from "../src/full-app/tft/explorerFixture.json" with { type: "json" };

const ACADEMY_AUGMENTS = "https://assets.tftacademy.com/augments";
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
const ART_NAMES = {
  assistgivegold: "Gold",
  assistrandomcomponent: "Random component",
  boost_default: "XP",
  reroll_default: "Shop reroll",
  TFT_BlueGolem: "RNGolem",
  DA_GoldenEgg: "Golden Egg",
  DA_LuckyItemChest: "Lucky Item Chest",
  DA_RadiantLuckyItemChest: "Radiant Lucky Item Chest",
  DA_MasterworkUpgrade: "Masterwork Upgrade",
  DA_RandomCompletedItem: "Random completed item",
  DA_RandomEmblem: "Random Emblem",
  DA_RandomRadiantItem: "Random radiant item",
  DA_Reforger: "Reforger",
  DA_TacticiansCrown: "Tactician's Crown",
  DA_Consumable_ChampionDuplicator: "Champion Duplicator",
  DA_Consumable_ItemRemover: "Magnetic Remover",
  DA_Consumable_LesserChampionDuplicator: "Lesser Champion Duplicator",
  "loot-orb-unreal-silver": "Silver Orb",
  "loot-orb-unreal-blue": "Blue Orb",
  "loot-orb-unreal-gold": "Gold Orb",
  "loot-orb-unreal-prismatic": "Prismatic Orb",
  t_armorykeycompleted: "Completed Item Anvil",
  t_armorykeycomponent: "Component Anvil",
  t_armorykeyornn: "Artifact Item Anvil",
  t_component_fryingpan: "Frying Pan",
  t_component_spatula: "Spatula",
  t_consumable_championduplicator: "Champion Duplicator",
  t_consumable_itemremover: "Item Remover",
  t_consumable_lesserchampionduplicator: "Lesser Champion Duplicator",
  t_consumable_tinychampionduplicator: "Tiny Champion Duplicator",
  t_luckyitemchest: "Lucky Item Chest",
  t_masterworkupgrade: "Masterwork Upgrade",
  t_reforger: "Reforger",
  t_thiefsgloves: "Thief's Gloves",
  ...Object.fromEntries([1, 2, 3, 4, 5].map(c => [`doubleup_assistarmory_champ_${c}c`, `Random ${c}-cost`])),
};
function artName(id) {
  const { catalog } = explorer;
  const name = ART_NAMES[id] ?? catalog.items[id]?.name ?? catalog.champions[id]?.name ?? catalog.traits[id]?.name;
  if (!name) throw Error("Missing display name for icon " + id);
  return name;
}
const art = {};
function icon(url) {
  if (!url) return;
  if (lootArt.has(url)) return lootArt.get(url);
  if (!url.startsWith("https://")) return;
  if (url.startsWith("https://assets.tftacademy.com/loot/")) {
    const id = lootArt.get(url);
    if (!id) throw Error("Missing native loot icon for " + url);
    return id;
  }
  const id = url.split("/").pop().split(".")[0];
  art[id] = url;
  return id;
}
const augmentIcon = id => icon(`${ACADEMY_AUGMENTS}/${id}.webp`);
const group = (title, rows, groupIcon) => (groupIcon ? { title, icon: groupIcon, rows } : { title, rows });
const row = (label, value = "", icons = [], rewardsList = []) => ({ label, value, icons, rewards: rewardsList });
const normQty = q => (!q || q === "1" ? null : String(q));
const KEEP_PHRASE = /\(Stage| or |^Radiant Lucky Item Chest$|^Artifact Item Anvil$|^Item Remover$/i;
function prizeRewards(label, icons) {
  const parts = label
    .split(/,\s*/)
    .flatMap(part => /^Frying Pan or Spatula$/i.test(part.trim())
      ? ["Frying Pan (or Spatula)", "Spatula (or Frying Pan)"]
      : [part]);
  if (parts.length === icons.length) {
    return icons.map((id, i) => {
      const part = parts[i].trim();
      const m = /^(\d+(?:–\d+)?)(?:×\s+|\s+)(.+)$/.exec(part);
      const qty = normQty(m?.[1]);
      const text = (m ? m[2] : part).trim();
      if (id === "assistgivegold") {
        return { icon: id, qty, name: /unconfirmed/i.test(part) ? "Gold (amount unconfirmed)" : "Gold" };
      }
      if (/^tactician's item$/i.test(text)) return { icon: id, qty, name: "Tactician's item" };
      if (/^2-star \d-cost$/i.test(text)) return { icon: id, qty: null, name: text };
      if (/^True Damage (\d)-costs?$/i.test(text)) {
        return { icon: id, qty, name: text.replace(/costs$/i, "cost") };
      }
      if (KEEP_PHRASE.test(text)) return { icon: id, qty, name: text };
      return { icon: id, qty, name: artName(id) };
    });
  }
  const qtys = new Map();
  for (const part of parts) {
    let m;
    if ((m = /^(\d+(?:–\d+)?)\s*gold$/i.exec(part))) qtys.set("assistgivegold", m[1]);
    else if ((m = /^(\d+)\s*Crowns?$/i.exec(part))) qtys.set("DA_TacticiansCrown", m[1]);
    else if ((m = /^(\d+)\s*Radiant chests?$/i.exec(part))) qtys.set("DA_RadiantLuckyItemChest", m[1]);
    else if ((m = /^(\d+)\s*Removers?$/i.exec(part))) {
      const hasGolden = icons.includes("DA_Consumable_GoldenItemRemover");
      qtys.set("DA_Consumable_ItemRemover", hasGolden ? String(Number(m[1]) - 1) : m[1]);
    } else if ((m = /^(\d+)\s*radiant items?$/i.exec(part)) && icons.includes("DA_RandomRadiantItem")) {
      qtys.set("DA_RandomRadiantItem", m[1]);
    } else if ((m = /^(\d+)\s*random\s+([1-5])-costs?$/i.exec(part))) {
      qtys.set(`doubleup_assistarmory_champ_${m[2]}c`, m[1]);
    }
  }
  return icons.map(id => ({ icon: id, qty: normQty(qtys.get(id)), name: artName(id) }));
}
const prize = r => {
  const icons = r.icons.map(icon).filter(Boolean);
  return row(r.label, r.chance === "0%" || r.chance === "—" ? "–" : r.chance, icons, prizeRewards(r.label, icons));
};
const loot = groups => groups.map(g => group(
  g.title || [g.value, g.note].filter(Boolean).join(", "),
  g.rows.map(prize),
  icon(g.icon),
));
function prizeIcons(entries) {
  return entries.map(({ kind, cost }) => icon(lootReward(kind === "champion" ? kind + cost : kind).icon)).filter(Boolean);
}
function rewardItems(entries) {
  return entries.map(({ kind, cost, count, maxCount }) => {
    const { icon: url, label } = lootReward(kind === "champion" ? kind + cost : kind);
    if (!label) throw Error("Unknown reward " + kind);
    const amount = maxCount ? count + "–" + maxCount : String(count);
    if (kind === "boardHealth") return { icon: null, qty: null, name: `+${amount} HP per unit` };
    return {
      icon: icon(url) ?? null,
      qty: !maxCount && count === 1 ? null : amount,
      name: kind === "gold" ? "Gold" : label,
    };
  });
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
  "Superstar": "Get another copy of your starter every 3 combats, including PvE.",
};

const GOAL_ICONS = new Set([
  "combat", "damage-physical", "damage-magic", "mitigated", "heal",
  "gold", "star", "signature", "units",
]);
// Verified against Riot Patch 19.2 (Dec 15 2026), LittleBuddyBot (Patch 19.1c, Dec 9 2026),
// MetaTFT Set 19 lookups (TFTSet19_latest_en_us.json), and TFTAcademy Set 19 API.
const PRISMATIC_QUESTS = {
  Heartsteel: {
    label: "With 7 Heartsteel (Heartsteel units only): deal 125,000 physical damage, 75,000 magic damage, mitigate 130,000 damage, and heal 32,000 health.",
    quest: {
      title: "Field 7 Heartsteel (members only)",
      goals: [
        { qty: "125,000", icon: "damage-physical", text: "physical damage" },
        { qty: "75,000", icon: "damage-magic", text: "magic damage" },
        { qty: "130,000", icon: "mitigated", text: "damage mitigated" },
        { qty: "32,000", icon: "heal", text: "health healed" },
      ],
      reward: "Bandwagon stuns all enemies (% max HP physical damage); band gains massive bonus stats",
    },
  },
  "Ionic Spark": {
    label: "With 7 Ionic Spark, collect 10 unique album signatures (a 2-star Ionic Spark member starts combat in the fansign hex), then field 10 Ionic Spark.",
    quest: {
      title: "Field 7 Ionic Spark",
      goals: [
        { qty: "10", icon: "signature", text: "unique album signatures (2-star Ionic Spark starts combat in fansign hex)" },
        { qty: "10", icon: "units", text: "Ionic Spark fielded after" },
      ],
      reward: "Fans rush the stage every 1.5s dealing 700 ramping magic damage (ignores 50% MR); band gains massive bonus HP",
    },
  },
  "K/DA": {
    label: "Reach 21 total star levels of K/DA champions.",
    quest: {
      title: "Upgrade K/DA champions",
      goals: [
        { qty: "21", icon: "star", text: "K/DA star levels fielded" },
      ],
      reward: "K/DA releases a new track: members ascend to 4-star every 2.5s",
    },
  },
  Pentakill: {
    label: "With 7 Pentakill, score a Pentakill to crown the Lightbringer, get 55 kills with them, and reach Level 10.",
    quest: {
      title: "Field 7 Pentakill",
      goals: [
        { qty: null, icon: "combat", text: "Score a Pentakill to crown the Lightbringer" },
        { qty: "55", icon: "combat", text: "kills by the Lightbringer" },
        { qty: null, icon: null, text: "Reach Level 10" },
      ],
      reward: "Ghouls form a mosh pit pulsing every 1s (% max HP physical damage to enemies, healing band)",
    },
  },
  "True Damage": {
    label: "With 5 True Damage, match the assigned 7-combat win/loss sequence. Offered at 4-2 at 40+ Tactician HP. No plus version.",
    quest: {
      title: "Field 5 True Damage (offered at 4-2 at 40+ Tactician HP)",
      goals: [
        { qty: "7", icon: "combat", text: "player combats in your assigned W/L order" },
      ],
      reward: "A-Side: true damage to all enemies every 4 beats; B-Side: band becomes GIANTS with bonus HP and % max HP heal",
    },
  },
};
function prismaticQuestRow(name) {
  const entry = PRISMATIC_QUESTS[name];
  if (!entry) throw Error("Missing prismatic quest for " + name);
  for (const goal of entry.quest.goals) {
    if (goal.icon !== null && !GOAL_ICONS.has(goal.icon)) {
      throw Error(`Invalid goal icon ${goal.icon} on ${name}`);
    }
  }
  return { ...row(entry.label), quest: entry.quest };
}
function prismaticStageMeta(when) {
  const stages = when.match(/\d+-\d+/g);
  if (!stages?.length) throw Error("Missing stage in prismatic bundle " + when);
  const kind = /^plus\b/i.test(when) ? "plus" : /\bbase\b/i.test(when) ? "base" : null;
  if (!kind) throw Error("Missing base/plus kind in prismatic bundle " + when);
  return { stage: stages.join(", "), kind };
}

const groups = {
  shop: [], pool: [], xp: [], "player-damage": [], "augment-odds": [],
  "golden-egg": [group("Hatch rewards", T.GOLDEN_EGG.map(prize))],
  "cheat-code": CHEAT_CODE_STAGES.map(g => group("Stage " + g.stage, [
    ...g.codes.map(r => row(r.steps.map(s => s === "xp" ? "XP" : s[0].toUpperCase() + s.slice(1)).join(" → "), Number(r.chance.toFixed(1)) + "%")),
    ...g.rewards.map((r, i) => row(rewards(r), tiers[i], prizeIcons(r), rewardItems(r))),
  ])),
  orbs: loot(T.ORB_GROUPS), pve: loot(T.PVE_GROUPS),
  "true-damage": loot(T.TRUE_DAMAGE),
  "eight-bit": [group("", T.EIGHT_BIT.flatMap(g => g.rows.map(r => ({ ...prize(r), condition: g.value }))))],
  "smeech-unlock": [],
  "solo-1-costs": SOLO_ROUNDS.map(g => group(g.stage, g.clears?.map(r => row(r.name, r.placement, [r.unit], [{ icon: r.unit, qty: null, name: r.name }])) ?? [row("No recorded clears")])),
  encounters: T.ENCOUNTERS.map(g => group(g.chance, g.rows.map(r => {
    if (!encounters[r.name]) throw Error("Missing encounter rule for " + r.name);
    const id = icon(r.icon);
    return {
      ...row(r.name, encounters[r.name], id ? [id] : [], [{ icon: id ?? null, qty: null, name: r.name }]),
      host: r.host,
    };
  }))),
  prismatic: T.PRISMATIC.map(g => group(g.name, [
    prismaticQuestRow(g.name),
    ...g.bundles.map(b => {
      const ids = b.icons.map(url => icon(url));
      const qtyText = T.bundleQty(g.name, b.when);
      const goldQty = normQty(/(\d+)\s*gold/i.exec(qtyText)?.[1]);
      const tinyDupQty = normQty(/(\d+)\s*tiny\s+(?:champion\s+)?duplicators?/i.exec(qtyText)?.[1]);
      const lesserDupQty = normQty(/(\d+)\s*lesser\s+(?:champion\s+)?duplicators?/i.exec(qtyText)?.[1]);
      const dupQty = normQty(/(\d+)\s*(?:champion\s+)?duplicators?/i.exec(qtyText)?.[1]);
      const rerollQty = normQty(/(\d+)\s*(?:free\s+)?(?:shop\s+)?rerolls?/i.exec(qtyText)?.[1]);
      const qtys = {
        assistgivegold: goldQty,
        t_consumable_tinychampionduplicator: tinyDupQty,
        DA_Consumable_LesserChampionDuplicator: lesserDupQty,
        DA_Consumable_ChampionDuplicator: dupQty,
        reroll_default: rerollQty,
      };
      const items = ids.map(id => ({
        icon: id,
        qty: qtys[id] ?? null,
        name: artName(id),
      }));
      if (b.note) items.push({ icon: null, qty: null, name: b.note });
      const extras = {
        DA_LuckyItemChest: "Lucky Item Chest",
        t_consumable_tinychampionduplicator: /tiny/i.test(qtyText) ? "" : "Tiny Champion Duplicator",
        DA_Consumable_LesserChampionDuplicator: /lesser/i.test(qtyText) ? "" : "Lesser Champion Duplicator",
      };
      return {
        ...row([b.when, b.note, qtyText, ...ids.map(id => extras[id])].filter(Boolean).join(", "), "", ids, items),
        ...prismaticStageMeta(b.when),
      };
    }),
  ])),
};
for (const a of AUGMENT_LOOT) {
  // Mirrors showOdds in src/full-app/tft/TftReferenceTables.tsx and has_odds in src-tauri/src/overlay/render/tft/paint/sheets.rs.
  // Owner's choice (2026-12-18): Expected Unexpectedness ("Sum unknown") hides Odds despite its 3% Jackpot rows.
  const showOdds = a.groups.every(g => g.rows.every(r => r.chance !== null && !/unknown/i.test(r.condition)));
  groups[a.id] = a.groups.map(g => group("Stage " + g.stage, g.rows.map(r => {
    const emblem = EMBLEMS.find(e => e.id === r.emblem);
    const condition = a.id === "call-to-chaos" ? "" : r.condition.replace(/^Sum /, "").replace(/ traits$/, "").replace(/^unknown$/, "–");
    const label = emblem?.name || r.emblemName || rewards(r.rewards) || "Unknown";
    const chance = !showOdds || r.chance == null ? "" : (a.id === "call-to-chaos" ? "≈" : "") + Number(r.chance.toFixed(2)) + "%";
    const icons = r.emblem ? [icon(emblem?.icon) ?? r.emblem] : prizeIcons(r.rewards);
    const items = r.emblem ? [{ icon: icons[0], qty: null, name: emblem?.name || r.emblemName }] : rewardItems(r.rewards);
    return { ...row(label, chance, icons, items), condition, unit: r.unit, stars: r.stars };
  })));
}
const images = {
  shop: icon(LOOT_ICONS.reroll),
  pool: icon("https://assets.tftacademy.com/champions/champion_icons/DA_19_Ahri.webp"),
  xp: icon(LOOT_ICONS.xp),
  "player-damage": icon("https://assets.tftacademy.com/items/DA_SteadfastHeart.webp"),
  "augment-odds": icon("https://raw.communitydragon.org/16.23/game/assets/maps/tft/icons/augments/hexcore/prismaticdestiny_iii.png"),
  encounters: icon(T.ENCOUNTERS[0].rows[0].icon),
  orbs: icon(T.ORB_GROUPS[0].icon),
  pve: icon(T.PVE_GROUPS[0].rows[1].icons[0]),
  "golden-egg": icon(T.GOLDEN_EGG_ICON), "cheat-code": augmentIcon("DA_CheatCodeGold"),
  "solo-1-costs": icon(T.COST_ICONS[0]),
  prismatic: icon(T.PRISMATIC_ICON), "true-damage": icon(T.TRUE_DAMAGE_ICON), "eight-bit": icon(T.EIGHT_BIT_ICON),
  "smeech-unlock": icon(T.SMEECH_ICON),
};
const buckets = { odds: "Odds and economy", loot: "Loot", augments: "Augment rewards", set19: "Set 19" };
const sheets = Object.entries(buckets).flatMap(([tab, category]) => T.TOOL_TABLES
  .filter(t => groups[t.id] && (t.id === "augment-odds" ? "odds" : t.tab) === tab)
  .map(({ id, title, sources }) => {
    const augment = AUGMENT_LOOT.find(a => a.id === id);
    return {
      id, title, category, sources: sources.join(" / "), groups: groups[id],
      tier: augment?.tier ?? ({ "golden-egg": 3, "cheat-code": 2 })[id],
      image: (augment ? augmentIcon(augment.apiName) : undefined) || images[id],
    };
  }));
export const output = new URL("../src-tauri/src/overlay/render/tft/tools.json", import.meta.url);
export const data = JSON.stringify({
  sheets, odds, art, pools: T.POOL_ROWS.map(({ cost, copies, pool }) => ({ cost, copies, pool })),
  levels: T.SHOP_LEVELS, xp: T.XP_ROWS.map(({ level, gain, total }) => [level, gain, total]),
  damage: T.STAGE_DAMAGE, survivor: T.SURVIVOR_DAMAGE,
}) + "\n";
if (import.meta.main) writeFileSync(output, data);
