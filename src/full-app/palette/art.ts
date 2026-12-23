import type { AugmentTierName } from "../tft/augmentOdds";
import { RECIPE_COMPONENTS } from "../tft/toolsData";
import buyXpIcon from "../tft/cheatIcons/buy-xp.png";
import rollIcon from "../tft/cheatIcons/roll.png";
import { COST_ICONS } from "../tft/toolIcons";
import { GOLDEN_EGG_ICON, SMEECH_ICON, PRISMATIC_ICON, TRUE_DAMAGE_ICON, EIGHT_BIT_ICON } from "../tft/toolsData";
import { SOURCE_ICONS } from "../tft/model";
import { CHEAT_CODE_TIERS } from "../tft/TftReferenceTables";
import type { ToolId } from "./model";

/** Same hexcore art as the Tools page picks for its tier rows. */
const HEXCORE = "https://raw.communitydragon.org/16.23/game/assets/maps/tft/icons/augments/hexcore";
export const TIER_ICON: Record<AugmentTierName, string> = {
  Silver: `${HEXCORE}/silverdestiny_i.png`,
  Gold: `${HEXCORE}/goldendestiny_ii.png`,
  Prismatic: `${HEXCORE}/prismaticdestiny_iii.png`,
};

const MARK: Partial<Record<ToolId, string>> = {
  "augment-odds": TIER_ICON.Prismatic,
  shop: rollIcon,
  xp: buyXpIcon,
  pool: COST_ICONS[2],
  "player-damage": "https://assets.tftacademy.com/items/DA_SteadfastHeart.webp",
  recipes: "https://assets.tftacademy.com/items/DA_InfinityEdge.webp",
  "augment-loot": "https://assets.tftacademy.com/augments/DA_MagicRoll.webp",
};

export const toolArt = (id: ToolId) => MARK[id] ?? "";

/** The Sets 19 table cards that open a Tools page from the palette overview. */
export const SHEET_ART: Record<string, string> = {
  "TFT Tools:augment-list": TIER_ICON.Gold,
  "TFT Tools:golden-egg": GOLDEN_EGG_ICON,
  "TFT Tools:cheat-code": CHEAT_CODE_TIERS[0].icon,
  "TFT Tools:orbs": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
  "TFT Tools:pve": "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
  "TFT Tools:solo-1-costs": COST_ICONS[0],
  "TFT Tools:smeech-unlock": SMEECH_ICON,
  "TFT Tools:prismatic": PRISMATIC_ICON,
  "TFT Tools:true-damage": TRUE_DAMAGE_ICON,
  "TFT Tools:eight-bit": EIGHT_BIT_ICON,
  "TFT Tools:tech-vault": SOURCE_ICONS.Bamboo,
  "TFT Tools:encounters": "https://assets.tftacademy.com/champions/champion_icons/DA_Sona19.webp",
};

/** CommunityDragon item art for a component index in RECIPE_COMPONENTS. */
export const componentArt = (index: number) => RECIPE_COMPONENTS[index]?.icon;
