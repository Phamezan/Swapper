import { STYLE_ICONS } from "./model.ts";

const LOOT = "https://assets.tftacademy.com/loot";
const ITEMS = "https://assets.tftacademy.com/items";

export const COST_ICONS = ["One", "Two", "Three", "Four", "Five"].map(cost => `${LOOT}/DA_${cost}Cost.png`);

export const LOOT_ICONS = {
  golem: "https://assets.tftacademy.com/champions/champion_icons/TFT_BlueGolem.webp",
  gold: `${LOOT}/DA_GoldCoin.png`,
  component: `${LOOT}/DA_RandomComponent.png`,
  completed: `${LOOT}/DA_RandomCompletedItem.png`,
  radiant: `${LOOT}/DA_RandomRadiantItem.png`,
  chest: `${ITEMS}/DA_LuckyItemChest.webp`,
  radiantChest: `${ITEMS}/DA_RadiantLuckyItemChest.webp`,
  remover: `${ITEMS}/DA_Consumable_ItemRemover.webp`,
  goldenRemover: `${ITEMS}/DA_Consumable_GoldenItemRemover.webp`,
  duplicator: `${ITEMS}/DA_Consumable_ChampionDuplicator.webp`,
  lesserDuplicator: `${ITEMS}/DA_Consumable_LesserChampionDuplicator.webp`,
  tinyDuplicator: "https://cdn.metatft.com/file/metatft/items/t_consumable_tinychampionduplicator.png",
  gloves: `${ITEMS}/DA_ThiefsGloves.webp`,
  radiantGloves: `${ITEMS}/DA_ThiefsGlovesRadiant.webp`,
  reforger: `${ITEMS}/DA_Reforger.webp`,
  componentAnvil: `${LOOT}/DA_AnvilComponent.png`,
  completedAnvil: `${LOOT}/DA_AnvilCompletedItems.png`,
  artifactAnvil: `${LOOT}/DA_AnvilArtifact.png`,
  masterwork: `${ITEMS}/DA_MasterworkUpgrade.webp`,
  emblem: `${LOOT}/DA_RandomEmblem.png`,
  pan: `${ITEMS}/DA_Component_FryingPan.webp`,
  spatula: `${ITEMS}/DA_Component_Spatula.webp`,
  crown: `${ITEMS}/DA_TacticiansCrown.webp`,
  cape: `${ITEMS}/DA_TacticiansCape.webp`,
  egg: `${LOOT}/DA_GoldenEgg.png`,
  reroll: STYLE_ICONS.reroll,
  xp: STYLE_ICONS.boost,
};

const REWARD_LABELS = {
  gold: "Gold", component: "Random component", completed: "Random completed item",
  componentAnvil: "Component Anvil", completedAnvil: "Completed Item Anvil", artifactAnvil: "Artifact Anvil",
  masterwork: "Masterwork Upgrade", emblem: "Random Emblem", pan: "Frying Pan", spatula: "Spatula",
  chest: "Lucky Item Chest", radiantChest: "Radiant Lucky Item Chest", remover: "Magnetic Remover",
  gloves: "Thief’s Gloves", radiantGloves: "Radiant Thief’s Gloves", reforger: "Reforger",
  crown: "Tactician’s Crown", cape: "Tactician’s Cape", egg: "Golden Egg", reroll: "Shop reroll",
  lesserDuplicator: "Lesser Champion Duplicator", duplicator: "Champion Duplicator", tinyDuplicator: "Tiny Champion Duplicator",
  uniqueComponent: "Distinct component", xp: "XP", golem: "RNGolem",
  sameComponent: "Same random component", magicEgg: "Special Golden Egg", boardHealth: "Health per unit on the board",
};

export function lootReward(kind: string) {
  const champion = /^(champion|twoStarChampion)([1-5])$/.exec(kind);
  if (champion) {
    return { label: `${champion[1] === "twoStarChampion" ? "2-star" : "Random"} ${champion[2]}-cost champion`,
      icon: COST_ICONS[Number(champion[2]) - 1] };
  }
  const key = kind as keyof typeof REWARD_LABELS;
  return {
    label: REWARD_LABELS[key],
    icon: kind === "magicEgg" ? LOOT_ICONS.egg
      : kind === "uniqueComponent" || kind === "sameComponent" ? LOOT_ICONS.component
      : LOOT_ICONS[key as keyof typeof LOOT_ICONS],
  };
}
