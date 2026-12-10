import { SOURCE_ICONS } from "./model";

export const TOOLS_PATCH = "19.1";

export type FactSource = "TFTAcademy" | "MetaTFT" | "Riot" | "LittleBuddyBot" | "TFT Flow" | "PivotTFT";
export const FACT_SOURCE_ICONS: Record<FactSource, string | null> = {
  TFTAcademy: SOURCE_ICONS.TFTAcademy,
  MetaTFT: SOURCE_ICONS.MetaTFT,
  Riot: "https://www.riotgames.com/favicon.ico",
  LittleBuddyBot: null,
  "TFT Flow": "https://tftflow.com/favicon.ico",
  PivotTFT: "https://www.pivottft.com/favicon.ico",
};

export type ToolTab = "odds" | "items" | "augments" | "loot" | "set19" | "explorer";
export const TOOL_TABS: { id: ToolTab; label: string }[] = [
  { id: "odds", label: "Odds" },
  { id: "items", label: "Items" },
  { id: "augments", label: "Augments" },
  { id: "loot", label: "Loot" },
  { id: "set19", label: "Set 19" },
  { id: "explorer", label: "MetaTFT Explorer" },
];

export type ToolTable = { id: string; tab: ToolTab; title: string; blurb: string; sources: FactSource[] };
export const TOOL_TABLES: ToolTable[] = [
  { id: "shop", tab: "odds", title: "Shop odds", blurb: "Shop slot chances by level, and a roll calculator.", sources: ["TFTAcademy", "MetaTFT"] },
  { id: "pool", tab: "odds", title: "Champion pool", blurb: "Copies per champion and the pool at each cost.", sources: ["TFTAcademy", "Riot"] },
  { id: "xp", tab: "odds", title: "XP to level", blurb: "XP to the next level and the total.", sources: ["TFTAcademy", "MetaTFT"] },
  { id: "recipes", tab: "items", title: "Item recipes", blurb: "Match a component from each axis.", sources: ["PivotTFT"] },
  { id: "augment-odds", tab: "augments", title: "Augment tier odds", blurb: "Pick 2-1 and 3-2. The 4-2 odds update.", sources: ["TFTAcademy", "MetaTFT", "LittleBuddyBot"] },
  { id: "augment-list", tab: "augments", title: "Augment tier list", blurb: "Live tier list. Switch the source here.", sources: ["TFTAcademy", "MetaTFT"] },
  { id: "golden-egg", tab: "augments", title: "The Golden Egg", blurb: "Hatches after 11 rounds. A player-combat win takes one round off. Since 19.1, a PvE win counts for 2.", sources: ["TFTAcademy", "MetaTFT", "Riot"] },
  { id: "orbs", tab: "loot", title: "Loot orb contents", blurb: "Open a tier and stage for its reward bundles.", sources: ["TFT Flow"] },
  { id: "pve", tab: "loot", title: "PvE loot distribution", blurb: "Loot rolls and boss checkpoints.", sources: ["TFT Flow"] },
  { id: "prismatic", tab: "set19", title: "Prismatic Tour", blurb: "A trait quest, three of its champions, and a bundle. Plus arrives later.", sources: ["TFTAcademy", "MetaTFT", "Riot"] },
  { id: "true-damage", tab: "set19", title: "True Damage cashouts", blurb: "Every 4 rounds, cash out Bling or keep rising. Cashout rolls one option from the highest checkpoint reached.", sources: ["MetaTFT", "TFTAcademy", "LittleBuddyBot"] },
  { id: "eight-bit", tab: "set19", title: "8-Bit high scores", blurb: "Team damage adds to the score. Miss Fortune's counts triple. Each checkpoint pays once.", sources: ["MetaTFT", "TFTAcademy"] },
  { id: "encounters", tab: "set19", title: "Opening encounters", blurb: "One encounter opens each game.", sources: ["TFTAcademy", "LittleBuddyBot"] },
];

export const META_EXPLORER = "https://www.metatft.com/explorer";

export type RewardRow = { chance: string; label: string; icons: string[] };
export type LootGroup = { id: string; title: string; icon?: string; rows: RewardRow[] };
export type Checkpoint = { id: string; value: string; note?: string; rows: RewardRow[] };

export const SHOP_COSTS = [1, 2, 3, 4, 5] as const;
export const SHOP_BAG = [30, 25, 18, 10, 9];
export const SHOP_LEVELS: { level: number; odds: (number | null)[]; xp: number | null }[] = [
  { level: 1, odds: [100, null, null, null, null], xp: 2 },
  { level: 2, odds: [100, null, null, null, null], xp: 2 },
  { level: 3, odds: [75, 25, null, null, null], xp: 6 },
  { level: 4, odds: [55, 30, 15, null, null], xp: 10 },
  { level: 5, odds: [45, 33, 20, 2, null], xp: 20 },
  { level: 6, odds: [30, 40, 25, 5, null], xp: 36 },
  { level: 7, odds: [16, 30, 43, 10, 1], xp: 60 },
  { level: 8, odds: [15, 20, 32, 30, 3], xp: 68 },
  { level: 9, odds: [10, 17, 25, 33, 15], xp: 68 },
  { level: 10, odds: [5, 10, 20, 40, 25], xp: null },
  { level: 11, odds: [1, 2, 12, 50, 35], xp: null },
];

export const POOL_ROWS: { cost: number; copies: number; units: number; unlocks: number; pool: number; max: number }[] = [
  { cost: 1, copies: 30, units: 14, unlocks: 1, pool: 420, max: 450 },
  { cost: 2, copies: 25, units: 13, unlocks: 5, pool: 325, max: 450 },
  { cost: 3, copies: 18, units: 14, unlocks: 2, pool: 252, max: 288 },
  { cost: 4, copies: 10, units: 13, unlocks: 9, pool: 130, max: 220 },
  { cost: 5, copies: 9, units: 8, unlocks: 11, pool: 72, max: 171 },
  { cost: 7, copies: 9, units: 0, unlocks: 4, pool: 0, max: 36 },
];

export const XP_ROWS: { level: number; gain: number; total: number; note?: string }[] = [
  { level: 2, gain: 2, total: 2 },
  { level: 3, gain: 2, total: 4 },
  { level: 4, gain: 6, total: 10 },
  { level: 5, gain: 10, total: 20 },
  { level: 6, gain: 20, total: 40 },
  { level: 7, gain: 36, total: 76 },
  { level: 8, gain: 60, total: 136, note: "was 56 before 19.1" },
  { level: 9, gain: 68, total: 204 },
  { level: 10, gain: 68, total: 272 },
];

export const RECIPE_COMPONENTS = [
  {
    "name": "Sword",
    "icon": "https://assets.tftacademy.com/items/DA_Component_BFSword.webp"
  },
  {
    "name": "Bow",
    "icon": "https://assets.tftacademy.com/items/DA_Component_RecurveBow.webp"
  },
  {
    "name": "Rod",
    "icon": "https://assets.tftacademy.com/items/DA_Component_NeedlesslyLargeRod.webp"
  },
  {
    "name": "Tear",
    "icon": "https://assets.tftacademy.com/items/DA_Component_TearOfTheGoddess.webp"
  },
  {
    "name": "Vest",
    "icon": "https://assets.tftacademy.com/items/DA_Component_ChainVest.webp"
  },
  {
    "name": "Cloak",
    "icon": "https://assets.tftacademy.com/items/DA_Component_NegatronCloak.webp"
  },
  {
    "name": "Belt",
    "icon": "https://assets.tftacademy.com/items/DA_Component_GiantsBelt.webp"
  },
  {
    "name": "Gloves",
    "icon": "https://assets.tftacademy.com/items/DA_Component_SparringGloves.webp"
  }
];
export const RECIPE_GRID: { name: string; icon: string }[][] = [[{"name":"Deathblade","icon":"https://assets.tftacademy.com/items/DA_Deathblade.webp"},{"name":"Giant Slayer","icon":"https://assets.tftacademy.com/items/DA_GiantSlayer.webp"},{"name":"Hextech Gunblade","icon":"https://assets.tftacademy.com/items/DA_HextechGunblade.webp"},{"name":"Spear of Shojin","icon":"https://assets.tftacademy.com/items/DA_SpearOfShojin.webp"},{"name":"Edge of Night","icon":"https://assets.tftacademy.com/items/DA_EdgeOfNight.webp"},{"name":"Bloodthirster","icon":"https://assets.tftacademy.com/items/DA_Bloodthirster.webp"},{"name":"Sterak's Gage","icon":"https://assets.tftacademy.com/items/DA_SteraksGage.webp"},{"name":"Infinity Edge","icon":"https://assets.tftacademy.com/items/DA_InfinityEdge.webp"}],[{"name":"Giant Slayer","icon":"https://assets.tftacademy.com/items/DA_GiantSlayer.webp"},{"name":"Red Buff","icon":"https://assets.tftacademy.com/items/DA_RedBuff.webp"},{"name":"Guinsoo's Rageblade","icon":"https://assets.tftacademy.com/items/DA_GuinsoosRageblade.webp"},{"name":"Void Staff","icon":"https://assets.tftacademy.com/items/DA_VoidStaff.webp"},{"name":"Titan's Resolve","icon":"https://assets.tftacademy.com/items/DA_TitansResolve.webp"},{"name":"Kraken's Fury","icon":"https://assets.tftacademy.com/items/DA_KrakensFury.webp"},{"name":"Nashor's Tooth","icon":"https://assets.tftacademy.com/items/DA_NashorsTooth.webp"},{"name":"Last Whisper","icon":"https://assets.tftacademy.com/items/DA_LastWhisper.webp"}],[{"name":"Hextech Gunblade","icon":"https://assets.tftacademy.com/items/DA_HextechGunblade.webp"},{"name":"Guinsoo's Rageblade","icon":"https://assets.tftacademy.com/items/DA_GuinsoosRageblade.webp"},{"name":"Rabadon's Deathcap","icon":"https://assets.tftacademy.com/items/DA_RabadonsDeathcap.webp"},{"name":"Archangel's Staff","icon":"https://assets.tftacademy.com/items/DA_ArchangelsStaff.webp"},{"name":"Crownguard","icon":"https://assets.tftacademy.com/items/DA_Crownguard.webp"},{"name":"Ionic Spark","icon":"https://assets.tftacademy.com/items/DA_IonicSpark.webp"},{"name":"Morellonomicon","icon":"https://assets.tftacademy.com/items/DA_Morellonomicon.webp"},{"name":"Jeweled Gauntlet","icon":"https://assets.tftacademy.com/items/DA_JeweledGauntlet.webp"}],[{"name":"Spear of Shojin","icon":"https://assets.tftacademy.com/items/DA_SpearOfShojin.webp"},{"name":"Void Staff","icon":"https://assets.tftacademy.com/items/DA_VoidStaff.webp"},{"name":"Archangel's Staff","icon":"https://assets.tftacademy.com/items/DA_ArchangelsStaff.webp"},{"name":"Blue Buff","icon":"https://assets.tftacademy.com/items/DA_BlueBuff.webp"},{"name":"Protector's Vow","icon":"https://assets.tftacademy.com/items/DA_ProtectorsVow.webp"},{"name":"Adaptive Helm","icon":"https://assets.tftacademy.com/items/DA_AdaptiveHelm.webp"},{"name":"Spirit Visage","icon":"https://assets.tftacademy.com/items/DA_SpiritVisage.webp"},{"name":"Hand Of Justice","icon":"https://assets.tftacademy.com/items/DA_HandOfJustice.webp"}],[{"name":"Edge of Night","icon":"https://assets.tftacademy.com/items/DA_EdgeOfNight.webp"},{"name":"Titan's Resolve","icon":"https://assets.tftacademy.com/items/DA_TitansResolve.webp"},{"name":"Crownguard","icon":"https://assets.tftacademy.com/items/DA_Crownguard.webp"},{"name":"Protector's Vow","icon":"https://assets.tftacademy.com/items/DA_ProtectorsVow.webp"},{"name":"Bramble Vest","icon":"https://assets.tftacademy.com/items/DA_BrambleVest.webp"},{"name":"Gargoyle Stoneplate","icon":"https://assets.tftacademy.com/items/DA_GargoyleStoneplate.webp"},{"name":"Sunfire Cape","icon":"https://assets.tftacademy.com/items/DA_SunfireCape.webp"},{"name":"Steadfast Heart","icon":"https://assets.tftacademy.com/items/DA_SteadfastHeart.webp"}],[{"name":"Bloodthirster","icon":"https://assets.tftacademy.com/items/DA_Bloodthirster.webp"},{"name":"Kraken's Fury","icon":"https://assets.tftacademy.com/items/DA_KrakensFury.webp"},{"name":"Ionic Spark","icon":"https://assets.tftacademy.com/items/DA_IonicSpark.webp"},{"name":"Adaptive Helm","icon":"https://assets.tftacademy.com/items/DA_AdaptiveHelm.webp"},{"name":"Gargoyle Stoneplate","icon":"https://assets.tftacademy.com/items/DA_GargoyleStoneplate.webp"},{"name":"Dragon's Claw","icon":"https://assets.tftacademy.com/items/DA_DragonsClaw.webp"},{"name":"Evenshroud","icon":"https://assets.tftacademy.com/items/DA_Evenshroud.webp"},{"name":"Quicksilver","icon":"https://assets.tftacademy.com/items/DA_Quicksilver.webp"}],[{"name":"Sterak's Gage","icon":"https://assets.tftacademy.com/items/DA_SteraksGage.webp"},{"name":"Nashor's Tooth","icon":"https://assets.tftacademy.com/items/DA_NashorsTooth.webp"},{"name":"Morellonomicon","icon":"https://assets.tftacademy.com/items/DA_Morellonomicon.webp"},{"name":"Spirit Visage","icon":"https://assets.tftacademy.com/items/DA_SpiritVisage.webp"},{"name":"Sunfire Cape","icon":"https://assets.tftacademy.com/items/DA_SunfireCape.webp"},{"name":"Evenshroud","icon":"https://assets.tftacademy.com/items/DA_Evenshroud.webp"},{"name":"Warmog's Armor","icon":"https://assets.tftacademy.com/items/DA_WarmogsArmor.webp"},{"name":"Striker's Flail","icon":"https://assets.tftacademy.com/items/DA_StrikersFlail.webp"}],[{"name":"Infinity Edge","icon":"https://assets.tftacademy.com/items/DA_InfinityEdge.webp"},{"name":"Last Whisper","icon":"https://assets.tftacademy.com/items/DA_LastWhisper.webp"},{"name":"Jeweled Gauntlet","icon":"https://assets.tftacademy.com/items/DA_JeweledGauntlet.webp"},{"name":"Hand Of Justice","icon":"https://assets.tftacademy.com/items/DA_HandOfJustice.webp"},{"name":"Steadfast Heart","icon":"https://assets.tftacademy.com/items/DA_SteadfastHeart.webp"},{"name":"Quicksilver","icon":"https://assets.tftacademy.com/items/DA_Quicksilver.webp"},{"name":"Striker's Flail","icon":"https://assets.tftacademy.com/items/DA_StrikersFlail.webp"},{"name":"Thief's Gloves","icon":"https://assets.tftacademy.com/items/DA_ThiefsGloves.webp"}]];

export const GOLDEN_EGG_ICON = "https://assets.tftacademy.com/augments/DA_GoldenEgg.webp";
export const GOLDEN_EGG: RewardRow[] = [
  {
    "chance": "15%",
    "label": "88 gold, Tactician's Crown",
    "icons": [
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp"
    ]
  },
  {
    "chance": "15%",
    "label": "2 Crowns, Thief's Gloves, 30 gold",
    "icons": [
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
      "https://assets.tftacademy.com/items/DA_ThiefsGloves.webp",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
    ]
  },
  {
    "chance": "15%",
    "label": "Crown, Radiant and normal Thief's Gloves, 25 gold",
    "icons": [
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
      "https://assets.tftacademy.com/items/DA_ThiefsGlovesRadiant.webp",
      "https://assets.tftacademy.com/items/DA_ThiefsGloves.webp",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
    ]
  },
  {
    "chance": "15%",
    "label": "2 random radiant items, Crown, 10 gold",
    "icons": [
      "https://assets.tftacademy.com/loot/DA_RandomRadiantItem.png",
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
    ]
  },
  {
    "chance": "10%",
    "label": "3 artifacts, Champion Duplicator, 2 Removers, 25 gold",
    "icons": [
      "https://assets.tftacademy.com/items/DA_Artifact_InfinityForce.webp",
      "https://assets.tftacademy.com/items/DA_Artifact_ZhonyasParadox.webp",
      "https://assets.tftacademy.com/items/DA_Artifact_TheIndomitable.webp",
      "https://assets.tftacademy.com/items/DA_Consumable_ChampionDuplicator.webp",
      "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
    ]
  },
  {
    "chance": "10%",
    "label": "Completed item, artifact, 10 gold, Remover, Crown, radiant item",
    "icons": [
      "https://assets.tftacademy.com/loot/DA_RandomCompletedItem.png",
      "https://assets.tftacademy.com/loot/DA_AnvilArtifact.png",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
      "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp",
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
      "https://assets.tftacademy.com/loot/DA_RandomRadiantItem.png"
    ]
  },
  {
    "chance": "10%",
    "label": "Crown, 2 Champion Duplicators, 4 random 5-costs, 30 gold",
    "icons": [
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
      "https://assets.tftacademy.com/items/DA_Consumable_ChampionDuplicator.webp",
      "https://assets.tftacademy.com/loot/DA_FiveCost.png",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
    ]
  },
  {
    "chance": "10%",
    "label": "5 completed items, Crown, Remover, 10 gold",
    "icons": [
      "https://assets.tftacademy.com/items/DA_InfinityEdge.webp",
      "https://assets.tftacademy.com/items/DA_JeweledGauntlet.webp",
      "https://assets.tftacademy.com/items/DA_StrikersFlail.webp",
      "https://assets.tftacademy.com/items/DA_HandOfJustice.webp",
      "https://assets.tftacademy.com/items/DA_Quicksilver.webp",
      "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
      "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp",
      "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
    ]
  }
];
export const ORB_GROUPS: LootGroup[] = [
  {
    "id": "prismatic-orb-stage-3-",
    "title": "Prismatic orb Stage 3+",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-prismatic.png",
    "rows": [
      {
        "chance": "15%",
        "label": "Item Remover, 2× Artifact Item Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_itemremover.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeyornn.png"
        ]
      },
      {
        "chance": "15%",
        "label": "Masterwork Upgrade, Item Remover, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_masterworkupgrade.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_itemremover.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "15%",
        "label": "24× Gold Coin, Masterwork Upgrade",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_masterworkupgrade.png"
        ]
      },
      {
        "chance": "15%",
        "label": "18× Gold Coin, Reforger, Completed Item Anvil, Component Anvil, Spatula",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycompleted.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_component_spatula.png"
        ]
      },
      {
        "chance": "10%",
        "label": "25× Gold Coin, Item Remover, Artifact Item Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_itemremover.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeyornn.png"
        ]
      },
      {
        "chance": "15%",
        "label": "Radiant Lucky Item Chest, 10× Gold Coin",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_luckyitemchest.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png"
        ]
      },
      {
        "chance": "15%",
        "label": "18× Gold Coin, Reforger, Completed Item Anvil, Component Anvil, Frying Pan",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycompleted.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_component_fryingpan.png"
        ]
      }
    ]
  },
  {
    "id": "gold-orb-stages-2-3",
    "title": "Gold orb Stages 2–3",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
    "rows": [
      {
        "chance": "20%",
        "label": "15× Gold Coin",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png"
        ]
      },
      {
        "chance": "15%",
        "label": "4× Gold Coin, Frying Pan or Spatula, Reforger",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_component_fryingpan.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png"
        ]
      },
      {
        "chance": "3%",
        "label": "Champion Duplicator, 6× Gold Coin",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_championduplicator.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png"
        ]
      },
      {
        "chance": "15%",
        "label": "6× Gold Coin, 2× Random 4-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_4c.png"
        ]
      },
      {
        "chance": "13%",
        "label": "2× Gold Coin, 4× Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "10%",
        "label": "Gold Coin, Thief's Gloves",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_thiefsgloves.png"
        ]
      },
      {
        "chance": "18%",
        "label": "Completed Item Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycompleted.png"
        ]
      },
      {
        "chance": "3%",
        "label": "Champion Duplicator, 2× Gold Coin, Lesser Champion Duplicator",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_championduplicator.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_lesserchampionduplicator.png"
        ]
      },
      {
        "chance": "3%",
        "label": "5× Gold Coin, 3× Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      }
    ]
  },
  {
    "id": "gold-orb-stage-4-",
    "title": "Gold orb Stage 4+",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
    "rows": [
      {
        "chance": "15.8%",
        "label": "10× Gold Coin, 2× Random 4-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_4c.png"
        ]
      },
      {
        "chance": "21.1%",
        "label": "13× Gold Coin, Random 5-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_5c.png"
        ]
      },
      {
        "chance": "21.1%",
        "label": "2× Gold Coin, 2× Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "15.8%",
        "label": "2× Gold Coin, Completed Item Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycompleted.png"
        ]
      },
      {
        "chance": "10.5%",
        "label": "3× Gold Coin, Thief's Gloves",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_thiefsgloves.png"
        ]
      },
      {
        "chance": "5.3%",
        "label": "Gold Coin, Frying Pan or Spatula, Reforger, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_component_fryingpan.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "5.3%",
        "label": "Champion Duplicator, 8× Gold Coin",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_championduplicator.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png"
        ]
      },
      {
        "chance": "5.3%",
        "label": "7× Gold Coin, 2× Random 5-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_5c.png"
        ]
      }
    ]
  },
  {
    "id": "blue-orb-stages-1-3",
    "title": "Blue orb Stages 1–3",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
    "rows": [
      {
        "chance": "31%",
        "label": "3× Gold Coin, Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "33%",
        "label": "2× Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "31%",
        "label": "3× Random 2-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_2c.png"
        ]
      },
      {
        "chance": "2%",
        "label": "Lesser Champion Duplicator, 2× Random 2-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_lesserchampionduplicator.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_2c.png"
        ]
      },
      {
        "chance": "1%",
        "label": "Champion Duplicator, Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_championduplicator.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "2%",
        "label": "6× Gold Coin, Reforger",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png"
        ]
      }
    ]
  },
  {
    "id": "blue-orb-stage-4-",
    "title": "Blue orb Stage 4+",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
    "rows": [
      {
        "chance": "49%",
        "label": "4× Gold Coin, Random 4-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_4c.png"
        ]
      },
      {
        "chance": "47%",
        "label": "2× Gold Coin, 2× Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "1%",
        "label": "Champion Duplicator, 3× Gold Coin",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_championduplicator.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png"
        ]
      },
      {
        "chance": "3%",
        "label": "8× Gold Coin, Reforger",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png"
        ]
      }
    ]
  },
  {
    "id": "silver-orb-stages-1-2",
    "title": "Silver orb Stages 1–2",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
    "rows": [
      {
        "chance": "48%",
        "label": "2× Random 1-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_1c.png"
        ]
      },
      {
        "chance": "47%",
        "label": "Random 2-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_2c.png"
        ]
      },
      {
        "chance": "1%",
        "label": "2× Gold Coin, Item Remover",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_itemremover.png"
        ]
      },
      {
        "chance": "3%",
        "label": "2× Gold Coin, Reforger",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png"
        ]
      },
      {
        "chance": "1%",
        "label": "Lesser Champion Duplicator",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_lesserchampionduplicator.png"
        ]
      }
    ]
  },
  {
    "id": "silver-orb-stage-3-4",
    "title": "Silver orb Stage 3–4",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
    "rows": [
      {
        "chance": "49%",
        "label": "Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "46%",
        "label": "Gold Coin, Random 2-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_2c.png"
        ]
      },
      {
        "chance": "1%",
        "label": "3× Gold Coin, Item Remover",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_itemremover.png"
        ]
      },
      {
        "chance": "3%",
        "label": "3× Gold Coin, Reforger",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png"
        ]
      },
      {
        "chance": "1%",
        "label": "Lesser Champion Duplicator",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_lesserchampionduplicator.png"
        ]
      }
    ]
  },
  {
    "id": "silver-orb-stage-5-",
    "title": "Silver orb Stage 5+",
    "icon": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
    "rows": [
      {
        "chance": "—",
        "label": "Random 3-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_3c.png"
        ]
      },
      {
        "chance": "90.2%",
        "label": "Gold Coin, Random 2-cost",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/doubleup_assistarmory_champ_2c.png"
        ]
      },
      {
        "chance": "2%",
        "label": "3× Gold Coin, Item Remover",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_itemremover.png"
        ]
      },
      {
        "chance": "5.9%",
        "label": "3× Gold Coin, Reforger",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistgivegold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_reforger.png"
        ]
      },
      {
        "chance": "2%",
        "label": "Lesser Champion Duplicator",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/t_consumable_lesserchampionduplicator.png"
        ]
      }
    ]
  }
];
export const PVE_GROUPS: LootGroup[] = [
  {
    "id": "stage-1-pve-rounds",
    "title": "Stage 1 PvE rounds",
    "rows": [
      {
        "chance": "31.9%",
        "label": "3× Silver Orb (Stages 1-2), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "31.9%",
        "label": "Blue Orb (Stages 1-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "12.4%",
        "label": "3× Silver Orb (Stages 1-2), Blue Orb (Stages 1-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "12.4%",
        "label": "2× Blue Orb (Stages 1-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "2.8%",
        "label": "3× Silver Orb (Stages 1-2), 5× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "2.8%",
        "label": "Blue Orb (Stages 1-3), 5× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "2.3%",
        "label": "Blue Orb (Stages 1-3), 4× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "2.3%",
        "label": "2× Blue Orb (Stages 1-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "1.1%",
        "label": "5× Silver Orb (Stages 1-2), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "0%",
        "label": "3× Silver Orb (Stages 1-2), 2× Blue Orb (Stages 1-3), Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      }
    ]
  },
  {
    "id": "stage-2-krugs",
    "title": "Stage 2 Krugs",
    "rows": [
      {
        "chance": "17.7%",
        "label": "Blue Orb (Stages 1-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "17.7%",
        "label": "Silver Orb (Stages 1-2), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "17.7%",
        "label": "Silver Orb (Stages 1-2), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "13.3%",
        "label": "2× Silver Orb (Stages 1-2), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "13.3%",
        "label": "Blue Orb (Stages 1-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "5%",
        "label": "3× Silver Orb (Stages 1-2), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "5%",
        "label": "Silver Orb (Stages 1-2), Gold Orb (Stages 2-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "4.4%",
        "label": "Silver Orb (Stages 1-2), Blue Orb (Stages 1-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "4.4%",
        "label": "2× Blue Orb (Stages 1-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "1.4%",
        "label": "Blue Orb (Stages 1-3), Gold Orb (Stages 2-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      }
    ]
  },
  {
    "id": "stage-3-wolves",
    "title": "Stage 3 Wolves",
    "rows": [
      {
        "chance": "17.7%",
        "label": "Silver Orb (Stage 3+), 4× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "17.7%",
        "label": "Silver Orb (Stage 3+), Blue Orb (Stages 1-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "17.7%",
        "label": "2× Silver Orb (Stage 3+), 4× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "13.3%",
        "label": "3× Silver Orb (Stage 3+), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "13.3%",
        "label": "2× Blue Orb (Stages 1-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "4.4%",
        "label": "2× Blue Orb (Stages 1-3), 2× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "4.4%",
        "label": "Blue Orb (Stages 1-3), 4× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "3.5%",
        "label": "Silver Orb (Stage 3+), Gold Orb (Stages 2-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "3.3%",
        "label": "Silver Orb (Stage 3+), 5× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "2.8%",
        "label": "Silver Orb (Stage 3+), Prismatic Orb (Stage 3+), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-prismatic.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "1.5%",
        "label": "Blue Orb (Stages 1-3), Gold Orb (Stages 2-3), 3× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      },
      {
        "chance": "0.2%",
        "label": "Silver Orb (Stage 3+), Gold Orb (Stages 2-3), 4× Random Component",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png"
        ]
      }
    ]
  },
  {
    "id": "stage-4-raptors",
    "title": "Stage 4 Raptors",
    "rows": [
      {
        "chance": "17.7%",
        "label": "Silver Orb (Stage 3+), Blue Orb (Stage 4+), 2× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "17.7%",
        "label": "2× Silver Orb (Stage 3+), Blue Orb (Stage 4+), 2× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "17.7%",
        "label": "2× Silver Orb (Stage 3+), 2× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "13.3%",
        "label": "Silver Orb (Stage 3+), 3× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "13.3%",
        "label": "3× Silver Orb (Stage 3+), 2× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "4.4%",
        "label": "2× Blue Orb (Stage 4+), Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "4.4%",
        "label": "Silver Orb (Stage 3+), 4× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "3.6%",
        "label": "Silver Orb (Stage 3+), Gold Orb (Stage 4+), 2× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "3.4%",
        "label": "Silver Orb (Stage 3+), Blue Orb (Stage 4+), 3× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "3.1%",
        "label": "2× Silver Orb (Stage 3+), Prismatic Orb (Stage 3+), Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-prismatic.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "0.9%",
        "label": "2× Blue Orb (Stage 4+), Gold Orb (Stage 4+), 2× Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      },
      {
        "chance": "0.3%",
        "label": "Gold Orb (Stage 4+), Prismatic Orb (Stage 3+), Random Component, Component Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-prismatic.png",
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/assistrandomcomponent.png",
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycomponent.png"
        ]
      }
    ]
  },
  {
    "id": "stage-5-dragon",
    "title": "Stage 5 Dragon",
    "rows": [
      {
        "chance": "66%",
        "label": "Silver Orb (Stage 3+)",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png"
        ]
      },
      {
        "chance": "33%",
        "label": "Blue Orb (Stage 4+)",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png"
        ]
      },
      {
        "chance": "0%",
        "label": "Completed Item Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycompleted.png"
        ]
      }
    ]
  },
  {
    "id": "stages-6-elder-dragon",
    "title": "Stages 6+ Elder Dragon",
    "rows": [
      {
        "chance": "66%",
        "label": "Silver Orb (Stage 3+)",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-silver.png"
        ]
      },
      {
        "chance": "33%",
        "label": "Blue Orb (Stage 4+)",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png"
        ]
      },
      {
        "chance": "0%",
        "label": "Completed Item Anvil",
        "icons": [
          "https://tftflow.com/wp-content/uploads/tftImages/loot/icon/t_armorykeycompleted.png"
        ]
      }
    ]
  }
];
export const TRUE_DAMAGE_ICON = "https://assets.tftacademy.com/items/DA_TrueDamage19_Emblem.webp";
export const TRUE_DAMAGE: Checkpoint[] = [
  {
    "id": "td-0",
    "value": "0+",
    "note": "2 options",
    "rows": [
      {
        "chance": "50%",
        "label": "Item Remover",
        "icons": [
          "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp"
        ]
      },
      {
        "chance": "50%",
        "label": "Reforger",
        "icons": [
          "https://assets.tftacademy.com/items/DA_Reforger.webp"
        ]
      }
    ]
  },
  {
    "id": "td-30",
    "value": "30+",
    "note": "3 options",
    "rows": [
      {
        "chance": "33.3%",
        "label": "2 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "33.3%",
        "label": "Random 2-cost",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_TwoCost.png"
        ]
      },
      {
        "chance": "33.3%",
        "label": "Qiyana",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Qiyana19.webp"
        ]
      }
    ]
  },
  {
    "id": "td-60",
    "value": "60+",
    "note": "3 options",
    "rows": [
      {
        "chance": "33.3%",
        "label": "Random 2-cost and 3-cost",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_TwoCost.png",
          "https://assets.tftacademy.com/loot/DA_ThreeCost.png"
        ]
      },
      {
        "chance": "33.3%",
        "label": "5 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "33.3%",
        "label": "Lesser Champion Duplicator",
        "icons": [
          "https://assets.tftacademy.com/items/DA_Consumable_LesserChampionDuplicator.webp"
        ]
      }
    ]
  },
  {
    "id": "td-100",
    "value": "100+",
    "note": "4 options",
    "rows": [
      {
        "chance": "25%",
        "label": "Random component",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png"
        ]
      },
      {
        "chance": "25%",
        "label": "9 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "25%",
        "label": "3 random 3-costs",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_ThreeCost.png"
        ]
      },
      {
        "chance": "25%",
        "label": "3 gold, 2 True Damage 3-costs",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/loot/DA_ThreeCost.png"
        ]
      }
    ]
  },
  {
    "id": "td-150",
    "value": "150+",
    "note": "4 options",
    "rows": [
      {
        "chance": "25%",
        "label": "6 gold, 2 random 3-costs",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/loot/DA_ThreeCost.png"
        ]
      },
      {
        "chance": "25%",
        "label": "5 gold, Lesser Duplicator",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_Consumable_LesserChampionDuplicator.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "Component, 4 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "25%",
        "label": "Qiyana, Ekko, component",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Qiyana19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Ekko19.webp",
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png"
        ]
      }
    ]
  },
  {
    "id": "td-225",
    "value": "225+",
    "note": "4 options",
    "rows": [
      {
        "chance": "25%",
        "label": "2 gold, random emblem",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/loot/DA_RandomEmblem.png"
        ]
      },
      {
        "chance": "25%",
        "label": "Component, random 4-cost, 4 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_FourCost.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "25%",
        "label": "2 components",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png"
        ]
      },
      {
        "chance": "25%",
        "label": "Component, 12 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  },
  {
    "id": "td-300",
    "value": "300+",
    "note": "4 options",
    "rows": [
      {
        "chance": "25%",
        "label": "2 components, 10 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "25%",
        "label": "2 random 4-costs, component, gold (amount unconfirmed)",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_FourCost.png",
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "25%",
        "label": "Completed item, 10 gold, Reforger",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomCompletedItem.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_Reforger.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "True Damage Emblem, 2 gold, component",
        "icons": [
          "https://assets.tftacademy.com/items/DA_TrueDamage19_Emblem.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png"
        ]
      }
    ]
  },
  {
    "id": "td-400",
    "value": "400+",
    "note": "5 options",
    "rows": [
      {
        "chance": "20%",
        "label": "4 components, 8 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "20%",
        "label": "2 random 4-costs, Lucky Item Chest, completed item",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_FourCost.png",
          "https://assets.tftacademy.com/items/DA_LuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_RandomCompletedItem.png"
        ]
      },
      {
        "chance": "20%",
        "label": "Spatula, Frying Pan, 15 gold",
        "icons": [
          "https://assets.tftacademy.com/items/DA_Component_Spatula.webp",
          "https://assets.tftacademy.com/items/DA_Component_FryingPan.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "20%",
        "label": "True Damage Emblem, 2 components, 2 random 5-costs",
        "icons": [
          "https://assets.tftacademy.com/items/DA_TrueDamage19_Emblem.webp",
          "https://assets.tftacademy.com/loot/DA_RandomComponent.png",
          "https://assets.tftacademy.com/loot/DA_FiveCost.png"
        ]
      },
      {
        "chance": "20%",
        "label": "Artifact Item Anvil, completed item, 4 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_AnvilArtifact.png",
          "https://assets.tftacademy.com/loot/DA_RandomCompletedItem.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  },
  {
    "id": "td-500",
    "value": "500+",
    "note": "4 options",
    "rows": [
      {
        "chance": "25%",
        "label": "55 gold, Radiant Lucky Item Chest",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "Tactician's Crown, 10 gold, Radiant Lucky Item Chest",
        "icons": [
          "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "2 random 5-costs, Radiant Lucky Item Chest, radiant item, Reforger",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_FiveCost.png",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_RandomRadiantItem.png",
          "https://assets.tftacademy.com/items/DA_Reforger.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "2 Completed Item Anvils, 8 gold, Radiant Lucky Item Chest",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_AnvilCompletedItems.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp"
        ]
      }
    ]
  },
  {
    "id": "td-600",
    "value": "600+",
    "note": "4 options",
    "rows": [
      {
        "chance": "25%",
        "label": "Crown, 25 gold, both chests, Remover",
        "icons": [
          "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_LuckyItemChest.webp",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp",
          "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "3 random 5-costs, 10 gold, Radiant chest, 3 items, Remover",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_FiveCost.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_RandomCompletedItem.png",
          "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "Yasuo, Yone, 3 items, 20 gold, 2 Removers",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Yasuo19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Yone19.webp",
          "https://assets.tftacademy.com/items/DA_HandOfJustice.webp",
          "https://assets.tftacademy.com/items/DA_SteraksGageRadiant.webp",
          "https://assets.tftacademy.com/items/DA_Quicksilver.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp"
        ]
      },
      {
        "chance": "25%",
        "label": "Akali, Radiant Infinity Edge, 2 Completed Item Anvils, 30 gold, Remover",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Akali_TrueDamage19.webp",
          "https://assets.tftacademy.com/items/DA_InfinityEdgeRadiant.webp",
          "https://assets.tftacademy.com/loot/DA_AnvilCompletedItems.png",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp"
        ]
      }
    ]
  },
  {
    "id": "td-800",
    "value": "800+",
    "note": "3 options",
    "rows": [
      {
        "chance": "33.3%",
        "label": "Nunu, 2 artifacts, 2 Crowns, 2 Radiant chests, 50 gold",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Nunu19.webp",
          "https://assets.tftacademy.com/items/DA_Artifact_Mittens.webp",
          "https://assets.tftacademy.com/items/DA_Item_Artifact_TalismanOfAscension.webp",
          "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
          "https://assets.tftacademy.com/items/DA_RadiantLuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "chance": "33.3%",
        "label": "5 radiant items, 6 Removers, 30 gold, 3 random 5-costs",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomRadiantItem.png",
          "https://assets.tftacademy.com/items/DA_Consumable_GoldenItemRemover.webp",
          "https://assets.tftacademy.com/items/DA_Consumable_ItemRemover.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/loot/DA_FiveCost.png"
        ]
      },
      {
        "chance": "33.3%",
        "label": "Vi, Akali, 3 radiant items, 45 gold, Crown",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Vi19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Akali_TrueDamage19.webp",
          "https://assets.tftacademy.com/items/DA_InfinityEdgeRadiant.webp",
          "https://assets.tftacademy.com/items/DA_HandOfJusticeRadiant.webp",
          "https://assets.tftacademy.com/items/DA_EdgeOfNightRadiant.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp"
        ]
      }
    ]
  },
  {
    "id": "td-1000",
    "value": "1,000+",
    "note": "2 options",
    "rows": [
      {
        "chance": "50%",
        "label": "100 gold, 8 Champion Duplicators, 3 radiant items, tactician's item",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png",
          "https://assets.tftacademy.com/items/DA_Consumable_ChampionDuplicator.webp",
          "https://assets.tftacademy.com/loot/DA_RandomRadiantItem.png",
          "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp"
        ]
      },
      {
        "chance": "50%",
        "label": "9 random 5-costs, tactician's item, Radiant Blue Buff",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_FiveCost.png",
          "https://assets.tftacademy.com/items/DA_TacticiansCrown.webp",
          "https://assets.tftacademy.com/items/DA_BlueBuffRadiant.webp"
        ]
      }
    ]
  }
];
export const EIGHT_BIT_ICON = "https://assets.tftacademy.com/champions/champion_icons/DA_MissFortune19.webp";
export const EIGHT_BIT: Checkpoint[] = [
  {
    "id": "bit-50k",
    "value": "50k",
    "rows": [
      {
        "chance": "",
        "label": "4 gold",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  },
  {
    "id": "bit-80k",
    "value": "80k",
    "rows": [
      {
        "chance": "",
        "label": "Lesser Champion Duplicator, 4 gold",
        "icons": [
          "https://assets.tftacademy.com/items/DA_Consumable_LesserChampionDuplicator.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  },
  {
    "id": "bit-125k",
    "value": "125k",
    "rows": [
      {
        "chance": "",
        "label": "Random 5-cost and 4-cost",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_FiveCost.png",
          "https://assets.tftacademy.com/loot/DA_FourCost.png"
        ]
      }
    ]
  },
  {
    "id": "bit-175k",
    "value": "175k",
    "rows": [
      {
        "chance": "",
        "label": "Thief's Gloves",
        "icons": [
          "https://assets.tftacademy.com/items/DA_ThiefsGloves.webp"
        ]
      }
    ]
  },
  {
    "id": "bit-275k",
    "value": "275k",
    "rows": [
      {
        "chance": "",
        "label": "Completed item, 2 Reforgers",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_RandomCompletedItem.png",
          "https://assets.tftacademy.com/items/DA_Reforger.webp"
        ]
      }
    ]
  },
  {
    "id": "bit-500k",
    "value": "500k",
    "rows": [
      {
        "chance": "",
        "label": "Artifact Item Anvil",
        "icons": [
          "https://assets.tftacademy.com/loot/DA_AnvilArtifact.png"
        ]
      }
    ]
  },
  {
    "id": "bit-700k",
    "value": "700k",
    "rows": [
      {
        "chance": "",
        "label": "Radiant Shojin, Infinity Edge and Deathblade, Golden Remover",
        "icons": [
          "https://assets.tftacademy.com/items/DA_SpearOfShojinRadiant.webp",
          "https://assets.tftacademy.com/items/DA_InfinityEdgeRadiant.webp",
          "https://assets.tftacademy.com/items/DA_DeathbladeRadiant.webp",
          "https://assets.tftacademy.com/items/DA_Consumable_GoldenItemRemover.webp"
        ]
      }
    ]
  },
  {
    "id": "bit-1M",
    "value": "1M",
    "rows": [
      {
        "chance": "",
        "label": "9 Champion Duplicators",
        "icons": [
          "https://assets.tftacademy.com/items/DA_Consumable_ChampionDuplicator.webp"
        ]
      }
    ]
  }
];
export type QuestBundle = { when: string; note: string; icons: string[] };
export type Quest = { id: string; name: string; stages: string[]; blurb: string; bundles: QuestBundle[] };
export const PRISMATIC_ICON = "https://assets.tftacademy.com/augments/DA_19_KDAPrismaticTour.webp";
export const PRISMATIC: Quest[] = [
  {
    "id": "heartsteel",
    "name": "Heartsteel",
    "stages": [
      "2-1",
      "3-2",
      "4-2"
    ],
    "blurb": "With 7 Heartsteel, have allies deal damage, block damage and heal. Dec 8: physical 125,000, magic 75,000, mitigated 130,000.",
    "bundles": [
      {
        "when": "2-1 Base",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Kayn19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Sett19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Ezreal19.webp",
          "https://assets.tftacademy.com/items/DA_LuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "when": "Plus 3-2, 4-2",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Ezreal19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Sett19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_KSante19.webp",
          "https://assets.tftacademy.com/items/DA_Component_NeedlesslyLargeRod.webp",
          "https://assets.tftacademy.com/items/DA_Component_RecurveBow.webp",
          "https://assets.tftacademy.com/items/DA_Component_ChainVest.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  },
  {
    "id": "ionic-spark",
    "name": "Ionic Spark",
    "stages": [
      "2-1",
      "3-2",
      "4-2"
    ],
    "blurb": "With 7 Ionic Spark, collect album signatures over 10 rounds, then field 10 Ionic Spark.",
    "bundles": [
      {
        "when": "2-1 Base",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Yunara19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Elise19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Annie19.webp",
          "https://assets.tftacademy.com/items/DA_LuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "when": "Plus 3-2, 4-2",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Annie19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Lux19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Briar19.webp",
          "https://assets.tftacademy.com/items/DA_Component_NeedlesslyLargeRod.webp",
          "https://assets.tftacademy.com/items/DA_Component_NegatronCloak.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  },
  {
    "id": "k-da",
    "name": "K/DA",
    "stages": [
      "2-1",
      "3-2"
    ],
    "blurb": "Reach 21 star levels of K/DA champions.",
    "bundles": [
      {
        "when": "2-1 Base",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Lillia19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Neeko19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Gragas19.webp",
          "https://cdn.metatft.com/file/metatft/items/championduplicator_i.png",
          "https://assets.tftacademy.com/items/DA_Consumable_LesserChampionDuplicator.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "when": "Plus 3-2",
        "note": "Sources disagree on the rest",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Lillia19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Neeko19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Gragas19.webp"
        ]
      }
    ]
  },
  {
    "id": "pentakill",
    "name": "Pentakill",
    "stages": [
      "2-1",
      "3-2",
      "4-2"
    ],
    "blurb": "With 7 Pentakill, have the Lightbringer get kills and reach level 10.",
    "bundles": [
      {
        "when": "2-1 Base",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Olaf19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Gnar19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Karthus19.webp",
          "https://assets.tftacademy.com/items/DA_LuckyItemChest.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      },
      {
        "when": "Plus 3-2, 4-2 plus gold",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Olaf19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Gnar19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Viego19.webp",
          "https://assets.tftacademy.com/items/DA_Component_BFSword.webp",
          "https://assets.tftacademy.com/items/DA_Component_ChainVest.webp"
        ]
      }
    ]
  },
  {
    "id": "true-damage-quest",
    "name": "True Damage",
    "stages": [
      "4-2"
    ],
    "blurb": "With 5 True Damage, hit the right sequence of wins and losses. No plus version.",
    "bundles": [
      {
        "when": "4-2 Base",
        "note": "",
        "icons": [
          "https://assets.tftacademy.com/champions/champion_icons/DA_Kennen19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Qiyana19.webp",
          "https://assets.tftacademy.com/champions/champion_icons/DA_Ekko19.webp",
          "https://assets.tftacademy.com/items/DA_Component_BFSword.webp",
          "https://assets.tftacademy.com/items/DA_Component_ChainVest.webp",
          "https://assets.tftacademy.com/items/DA_Component_SparringGloves.webp",
          "https://assets.tftacademy.com/loot/DA_GoldCoin.png"
        ]
      }
    ]
  }
];
export type Encounter = { name: string; icon: string | null };
export const ENCOUNTERS: { chance: string; rows: Encounter[] }[] = [
  {
    "chance": "6.02%",
    "rows": [
      {
        "name": "Augment Crescendo",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Malzahar19.webp"
      },
      {
        "name": "Cheaper Levels",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Janna19.webp"
      },
      {
        "name": "Golden Gala",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Mel19.webp"
      },
      {
        "name": "Scouting Party",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Yuumi19.webp"
      }
    ]
  },
  {
    "chance": "4.51%",
    "rows": [
      {
        "name": "Completed Item Anvil",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Ekko19.webp"
      },
      {
        "name": "Component Anvils",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Jinx19.webp"
      },
      {
        "name": "Gold Subscription",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Illaoi19.webp"
      },
      {
        "name": "Golden Finale",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Rell19.webp"
      },
      {
        "name": "Golden Prelude",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_19_Ahri.webp"
      },
      {
        "name": "Gwen's Gifts",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Gwen19.webp"
      },
      {
        "name": "Item Forge",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Alune19.webp"
      },
      {
        "name": "Reroll Subscription",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Teemo19.webp"
      },
      {
        "name": "Scuttle Party",
        "icon": null
      }
    ]
  },
  {
    "chance": "3.76%",
    "rows": [
      {
        "name": "2 Cost Start",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Qiyana19.webp"
      },
      {
        "name": "3 Cost Start",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Seraphine19_Indie.webp"
      },
      {
        "name": "Upgraded Start",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Kobuko19.webp"
      }
    ]
  },
  {
    "chance": "3.01%",
    "rows": [
      {
        "name": "Beat Drop",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Braum19.webp"
      },
      {
        "name": "Emblem Ensemble",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Smeech19.webp"
      },
      {
        "name": "Prismatic Finale",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Nunu19.webp"
      },
      {
        "name": "Prismatic Opener",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_AkaliKDA19.webp"
      },
      {
        "name": "Prismatic Party",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Rakan19.webp"
      },
      {
        "name": "Star Attraction",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_LeeSin19.webp"
      }
    ]
  },
  {
    "chance": "2.26%",
    "rows": [
      {
        "name": "Lucky Treasure",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_DrMundo19.webp"
      },
      {
        "name": "Prismatic Tour",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Sona19.webp"
      }
    ]
  },
  {
    "chance": "1.5%",
    "rows": [
      {
        "name": "Superstar",
        "icon": "https://assets.tftacademy.com/champions/champion_icons/DA_Xayah19.webp"
      }
    ]
  }
];

export const RATING_SOURCES = ["TFTAcademy", "MetaTFT", "TFT Handbook"] as const;
export type RatingSource = typeof RATING_SOURCES[number];
export const RATING_ICONS: Record<RatingSource, string> = {
  TFTAcademy: SOURCE_ICONS.TFTAcademy,
  MetaTFT: SOURCE_ICONS.MetaTFT,
  "TFT Handbook": "https://tfthandbook.com/favicon.ico",
};

export const COST_ICONS = [
  "https://assets.tftacademy.com/loot/DA_OneCost.png",
  "https://assets.tftacademy.com/loot/DA_TwoCost.png",
  "https://assets.tftacademy.com/loot/DA_ThreeCost.png",
  "https://assets.tftacademy.com/loot/DA_FourCost.png",
  "https://assets.tftacademy.com/loot/DA_FiveCost.png",
];
