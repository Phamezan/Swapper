const LOOT = "https://assets.tftacademy.com/loot";
const ITEMS = "https://assets.tftacademy.com/items";

export const COST_ICONS = ["One", "Two", "Three", "Four", "Five"].map(cost => `${LOOT}/DA_${cost}Cost.png`);

export const LOOT_ICONS = {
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
  gloves: `${ITEMS}/DA_ThiefsGloves.webp`,
  radiantGloves: `${ITEMS}/DA_ThiefsGlovesRadiant.webp`,
  reforger: `${ITEMS}/DA_Reforger.webp`,
};
