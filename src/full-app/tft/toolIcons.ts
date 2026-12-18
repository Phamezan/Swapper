// Bundled local TFT cost and gold icons, shared by the tools UI and the overlay data build.
// Sources (CommunityDragon, latest):
//   DA_OneCost.png   https://raw.communitydragon.org/latest/game/assets/maps/particles/tft/item_icons/pairs/doubleup_assistarmory_champ_1c.png
//   DA_TwoCost.png   https://raw.communitydragon.org/latest/game/assets/maps/particles/tft/item_icons/pairs/doubleup_assistarmory_champ_2c.png
//   DA_ThreeCost.png https://raw.communitydragon.org/latest/game/assets/maps/particles/tft/item_icons/pairs/doubleup_assistarmory_champ_3c.png
//   DA_FourCost.png  https://raw.communitydragon.org/latest/game/assets/maps/particles/tft/item_icons/pairs/doubleup_assistarmory_champ_4c.png
//   DA_FiveCost.png  https://raw.communitydragon.org/latest/game/assets/maps/particles/tft/item_icons/pairs/doubleup_assistarmory_champ_5c.png
//   DA_GoldCoin.png  https://raw.communitydragon.org/latest/game/assets/maps/particles/tft/item_icons/pairs/assistgivegold.png
export const COST_ICONS = [
  new URL("../../assets/tft/DA_OneCost.png", import.meta.url).href,
  new URL("../../assets/tft/DA_TwoCost.png", import.meta.url).href,
  new URL("../../assets/tft/DA_ThreeCost.png", import.meta.url).href,
  new URL("../../assets/tft/DA_FourCost.png", import.meta.url).href,
  new URL("../../assets/tft/DA_FiveCost.png", import.meta.url).href,
];

export const GOLD_ICON = new URL("../../assets/tft/DA_GoldCoin.png", import.meta.url).href;
