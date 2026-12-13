// Generate the native sheets from the same tables as TftTools.tsx.
import { writeFileSync } from "node:fs";
import * as T from "../src/full-app/tft/toolsData.ts";
import { AUGMENT_LOOT, SOLO_ROUNDS } from "../src/full-app/tft/augmentLootData.ts";
import { AUGMENT_OPENING, AUGMENT_PATHS, secondTierOdds, thirdTierOdds } from "../src/full-app/tft/augmentOdds.ts";
import { CHEAT_CODE_STAGES } from "../src/full-app/tft/cheatCodeData.ts";
import { EMBLEMS } from "../src/full-app/tft/emblemData.ts";
import { lootReward } from "../src/full-app/tft/lootIcons.ts";

const icon = url => url?.split("/").pop().split(".")[0];
const group = (title, rows) => ({ title, rows });
const row = (label, value = "", icons = []) => ({ label, value, icons });
const prize = r => row(r.label, r.chance, r.icons.map(icon).filter(id => id?.startsWith("DA_")));
const loot = groups => groups.map(g => group(g.title || [g.value, g.note].filter(Boolean).join("   "), g.rows.map(prize)));
function rewards(entries) {
  return entries.map(({ kind, cost, count, maxCount }) => {
    const { label } = lootReward(kind === "champion" ? kind + cost : kind);
    if (!label) throw Error("Unknown reward " + kind);
    return (maxCount ? count + "–" + maxCount : count) + " × " + label;
  }).join(", ");
}

const tiers = Object.keys(AUGMENT_OPENING);
const odds = tiers.map(first => ({
  tier: first, percent: parseInt(AUGMENT_OPENING[first]),
  next: secondTierOdds(first).map(option => ({ ...option, next: thirdTierOdds(first, option.tier) })),
}));
const groups = {
  shop: [group("Level / 1–5 cost", [])],
  pool: [group("Cost / copies per unit / pool", T.POOL_ROWS.map(r => row(r.cost + "-cost", r.copies + " copies    " + r.pool + "–" + r.max)))],
  xp: [group("Level / XP needed / total", T.XP_ROWS.map(r => row("Level " + r.level, r.gain + " XP    " + r.total + " total")))],
  "player-damage": [group("Stage / base damage", T.STAGE_DAMAGE.map((n, i) => row("Stage " + (i + 1), n + " + " + T.SURVIVOR_DAMAGE + " per survivor")))],
  "augment-odds": [
    group("Opening", tiers.map(t => row(t, AUGMENT_OPENING[t]))),
    group("2-1 / 3-2 / 4-2", AUGMENT_PATHS.map(r => row([r.first, r.second, r.third].join(" → "), r.chance))),
  ],
  "golden-egg": [group("Hatch rewards", T.GOLDEN_EGG.map(prize))],
  "cheat-code": CHEAT_CODE_STAGES.map(g => group("Stage " + g.stage, [
    ...g.codes.map(r => row(r.steps.map(s => s === "xp" ? "XP" : s[0].toUpperCase() + s.slice(1)).join(" → "), r.chance + "%")),
    ...g.rewards.map((r, i) => row(rewards(r), tiers[i])),
  ])),
  orbs: loot(T.ORB_GROUPS), pve: loot(T.PVE_GROUPS),
  "true-damage": loot(T.TRUE_DAMAGE), "eight-bit": loot(T.EIGHT_BIT),
  "solo-1-costs": SOLO_ROUNDS.map(g => group(g.stage, g.clears?.map(r => row(r.name, r.placement, [r.unit])) ?? [row("No recorded clears")])),
  encounters: T.ENCOUNTERS.map(g => group(g.chance, g.rows.map(r => row(r.name)))),
  prismatic: T.PRISMATIC.map(g => group(g.name, [
    row(g.blurb),
    ...g.bundles.map(b => {
      const ids = b.icons.map(icon);
      const extras = { DA_LuckyItemChest: "Lucky Item Chest", DA_Consumable_LesserChampionDuplicator: "Lesser Champion Duplicator" };
      return row([b.when, b.note, T.bundleQty(g.name, b.when), ...ids.map(id => extras[id])].filter(Boolean).join("   "), "",
        ids.filter(id => !extras[id] && id !== "DA_GoldCoin" && id !== "championduplicator_i"));
    }),
  ])),
};
for (const a of AUGMENT_LOOT) {
  groups[a.id] = a.groups.map(g => group("Stage " + g.stage, g.rows.map(r => {
    const emblem = EMBLEMS.find(e => e.id === r.emblem);
    const title = [r.condition, r.stars && r.stars + "-star", "→", emblem?.name || r.emblemName || rewards(r.rewards) || "Unknown"].filter(Boolean).join(" ");
    return row(title, r.chance == null ? "Unknown" : (a.id === "call-to-chaos" ? "≈" : "") + Number(r.chance.toFixed(2)) + "%", [r.unit, r.emblem].filter(Boolean));
  })));
}
const images = {
  "golden-egg": icon(T.GOLDEN_EGG_ICON), "cheat-code": "DA_CheatCodeGold", "solo-1-costs": "DA_Kayle19",
  prismatic: icon(T.PRISMATIC_ICON), "true-damage": icon(T.TRUE_DAMAGE_ICON), "eight-bit": icon(T.EIGHT_BIT_ICON),
};
const buckets = { odds: "Odds and economy", loot: "Loot", augments: "Augment rewards", set19: "Set 19" };
const sheets = Object.entries(buckets).flatMap(([tab, category]) => T.TOOL_TABLES
  .filter(t => groups[t.id] && (t.id === "augment-odds" ? "odds" : t.tab) === tab)
  .map(({ id, title, blurb, sources }) => ({
    id, title, blurb, category, sources: sources.join(" / "), groups: groups[id],
    image: AUGMENT_LOOT.find(a => a.id === id)?.apiName || images[id],
  })));
export const output = new URL("../src-tauri/src/overlay/render/tft/tools.json", import.meta.url);
export const data = JSON.stringify({ sheets, odds, pools: T.POOL_ROWS, levels: T.SHOP_LEVELS }) + "\n";
if (import.meta.main) writeFileSync(output, data);
