import { useRetryableSource } from "../../lib/retryReact";
import { RetryImg } from "../ui/RetryImg";
import { AUGMENT_TIERS, type AugmentTierName } from "./augmentOdds";
import buyXpIcon from "./cheatIcons/buy-xp.png";
import rollIcon from "./cheatIcons/roll.png";
import { SOURCE_ICONS } from "./model";
import { CHEAT_CODE_TIERS } from "./TftReferenceTables";
import { COST_ICONS } from "./toolIcons";
import { AUGMENT_LOOT } from "./augmentLootData";
import { EIGHT_BIT_ICON, GOLDEN_EGG_ICON, PRISMATIC_ICON, SMEECH_ICON, TRUE_DAMAGE_ICON } from "./toolsData";

const HEXCORE = "https://raw.communitydragon.org/16.23/game/assets/maps/tft/icons/augments/hexcore";
export const TIER_ICON: Record<AugmentTierName, string> = {
  Silver: `${HEXCORE}/silverdestiny_i.png`,
  Gold: `${HEXCORE}/goldendestiny_ii.png`,
  Prismatic: `${HEXCORE}/prismaticdestiny_iii.png`,
};

function SheetMark({ className, academy, fallback }: { className?: string; academy: string; fallback: string }) {
  const img = useRetryableSource([academy, fallback]);
  return img.src ? <img key={img.key} className={className} src={img.src} alt="" onError={img.onError} onLoad={img.onLoad} /> : null;
}

/** Art for one Tools table. The Tools page and the command palette both use it, so a new table needs its art here only. */
export function markFor(id: string, className?: string) {
  const sheet = AUGMENT_LOOT.find(entry => entry.id === id);
  if (sheet) return <SheetMark className={className} academy={`https://assets.tftacademy.com/augments/${sheet.apiName}.webp`} fallback={TIER_ICON[AUGMENT_TIERS[sheet.tier - 1]]} />;
  const marks: Record<string, string> = {
    // Same art as the overlay's sheet list (tools.json).
    shop: rollIcon, pool: COST_ICONS[2], xp: buyXpIcon,
    "player-damage": "https://assets.tftacademy.com/items/DA_SteadfastHeart.webp",
    recipes: "https://assets.tftacademy.com/items/DA_InfinityEdge.webp",
    // The palette's own list of the augment loot tables.
    "augment-loot": "https://assets.tftacademy.com/augments/DA_MagicRoll.webp",
    "augment-odds": TIER_ICON.Prismatic, "augment-list": TIER_ICON.Gold, "golden-egg": GOLDEN_EGG_ICON,
    "cheat-code": CHEAT_CODE_TIERS[0].icon,
    orbs: "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-gold.png",
    pve: "https://tftflow.com/wp-content/uploads/tftImages/items/icon/loot-orb-unreal-blue.png",
    "solo-1-costs": COST_ICONS[0],
    prismatic: PRISMATIC_ICON, "true-damage": TRUE_DAMAGE_ICON, "eight-bit": EIGHT_BIT_ICON,
    "smeech-unlock": SMEECH_ICON,
    "tech-vault": SOURCE_ICONS.Bamboo,
    encounters: "https://assets.tftacademy.com/champions/champion_icons/DA_Sona19.webp",
  };
  return <RetryImg className={className} src={marks[id]} alt="" />;
}
