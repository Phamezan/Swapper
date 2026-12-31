import { SHOP_LEVELS } from "./toolsData";
import type { Asset, Assets, BambooChampionItems, BambooTip, Comp, CompList, SpecialItem, Unit, UnitItemization } from "./model";
import patchNotes from "./patchFixture.json";
import patchAssets from "./previewPatchAssets.json";
import explorer from "./explorerFixture.json";
import smeech from "./smeechPreview.json";
import { EMBLEMS } from "./emblemData";
import { emptyQuestion, patchKey, requestKey, type Request } from "./explorerQuery";
import { levelAddRequest } from "./levelAdds";

const icons = "https://assets.tftacademy.com";
const asset = (directory: string, id: string, name: string): Asset =>
  ({ name, icon_url: `${icons}/${directory}/${id}.webp` });
const catalog: Assets = {
  set: 19, champions: {}, items: {}, augments: {}, traits: {},
  champion_costs: {}, champion_traits: {}, trait_breakpoints: {}, trait_colors: {}, item_traits: {},
  champion_cards: {},
};

const unitIds = {
  Ahri: "DA_19_Ahri", Alune: "DA_Alune19", Garen: "DA_Garen19", Yone: "DA_Yone19",
  "K'Sante": "DA_KSante19", Viego: "DA_Viego19", Malzahar: "DA_Malzahar19", Leona: "DA_Leona19",
  Vayne: "DA_Vayne19", Graves: "DA_Graves19", Kayle: "DA_Kayle19", Zac: "DA_Zac19",
  Lux: "DA_Lux19", Elise: "DA_Elise19", Annie: "DA_Annie19", Ekko: "DA_Ekko19",
  Jax: "DA_Jax19", Nasus: "DA_Nasus19", Seraphine: "DA_Seraphine19_Indie",
  Kennen: "DA_Kennen19",
  Zeri: "DA_Zeri19", Mundo: "DA_DrMundo19", Nunu: "DA_Nunu19",
  Qiyana: "DA_Qiyana19", Gragas: "DA_Gragas19", Evelynn: "DA_Evelynn19",
  Pyke: "DA_Pyke19", Maracas: "TFT19_Maracas",
  Draven: "DA_Draven19", Gnar: "DA_Gnar19", Olaf: "DA_Olaf19", Braum: "DA_Braum19",
  Yorick: "DA_Yorick19", TwistedFate: "DA_TwistedFate19", Akali: "DA_AkaliKDA19", Ashe: "DA_Ashe19",
  Vi: "DA_Vi19", Lillia: "DA_Lillia19", Tibbers: "DA_Tibbers19",
};
type Champion = keyof typeof unitIds;
for (const [name, id] of Object.entries(unitIds)) catalog.champions[id] = asset("champions/champion_icons", id, name);
for (const name of ["Ahri", "Alune", "Garen", "Yone", "Vayne", "Graves", "Kayle", "Zac"] as const) {
  catalog.champion_costs[unitIds[name]] = 4;
}
for (const name of ["K'Sante", "Viego", "Malzahar", "Ekko", "Evelynn"] as const) catalog.champion_costs[unitIds[name]] = 3;
for (const name of ["Jax", "Nasus", "Seraphine", "Qiyana", "Gragas", "Lux", "Annie"] as const) catalog.champion_costs[unitIds[name]] = 2;
for (const name of ["Zeri", "Mundo", "Nunu", "Pyke"] as const) catalog.champion_costs[unitIds[name]] = 5;
catalog.champion_costs[unitIds.Maracas] = 0;
catalog.champion_costs[unitIds.Leona] = 4;
for (const [name, cost] of [["Vi", 5], ["Akali", 5], ["Tibbers", 3], ["Lillia", 1], ["Kennen", 1]] as const) {
  catalog.champion_costs[unitIds[name]] = cost;
}
for (const [key, name] of [
  ["SpearOfShojin", "Spear of Shojin"], ["RabadonsDeathcap", "Rabadon's Deathcap"],
  ["JeweledGauntlet", "Jeweled Gauntlet"], ["Morellonomicon", "Morellonomicon"],
  ["GargoyleStoneplate", "Gargoyle Stoneplate"], ["SteraksGage", "Sterak's Gage"],
  ["ThiefsGloves", "Thief's Gloves"], ["GuinsoosRageblade", "Guinsoo's Rageblade"],
  ["KrakensFury", "Kraken's Fury"], ["LastWhisper", "Last Whisper"],
  ["InfinityEdge", "Infinity Edge"], ["Bloodthirster", "Bloodthirster"], ["TitansResolve", "Titan's Resolve"],
  ["WarmogsArmor", "Warmog's Armor"], ["Crownguard", "Crownguard"], ["Artifact_StatikkShiv", "Statikk Shiv"],
  ["GiantSlayer", "Giant Slayer"], ["Bodyguard19_Emblem", "Bodyguard Emblem"], ["Heartsteel19_Emblem", "Heartsteel Emblem"],
  ["VoidStaff", "Void Staff"], ["HextechGunblade", "Hextech Gunblade"], ["BlueBuff", "Blue Buff"], ["RedBuff", "Red Buff"],
  ["BrambleVest", "Bramble Vest"], ["ArchangelsStaff", "Archangel's Staff"], ["IonicSpark", "Ionic Spark"], ["SunfireCape", "Sunfire Cape"],
  ["SpiritVisage", "Spirit Visage"], ["BloodthirsterRadiant", "Radiant Bloodthirster"], ["SpearOfShojinRadiant", "Radiant Spear of Shojin"],
  ["MorellonomiconRadiant", "Radiant Morellonomicon"], ["BlueBuffRadiant", "Radiant Blue Buff"],
  ["Artifact_LichBane", "Lich Bane"], ["Artifact_Dawncore", "Dawncore"], ["Artifact_WitsEnd", "Wit's End"],
  ["Artifact_BlightingJewel", "Blighting Jewel"], ["Artifact_LightshieldCrest", "Lightshield Crest"],
  ["KDA19_Emblem", "K/DA Emblem"], ["Mosher19_Emblem", "Slayer Emblem"], ["GlitterBomb19_Emblem", "Hyperpop Emblem"],
  ["Juggernaut19_Emblem", "Juggernaut Emblem"],
  ["Component_TearOfTheGoddess", "Tear of the Goddess"], ["Component_NeedlesslyLargeRod", "Needlessly Large Rod"],
]) {
  const id = `DA_${key}`;
  catalog.items[id] = asset("items", id, name);
}
// Recipes as TFTAcademy lists them for Set 19.
const component = (key: string) => `DA_Component_${key}`;
for (const [key, name] of [
  ["BFSword", "B.F. Sword"], ["RecurveBow", "Recurve Bow"], ["NeedlesslyLargeRod", "Needlessly Large Rod"],
  ["TearOfTheGoddess", "Tear of the Goddess"], ["ChainVest", "Chain Vest"], ["NegatronCloak", "Negatron Cloak"],
  ["GiantsBelt", "Giant's Belt"], ["SparringGloves", "Sparring Gloves"], ["Spatula", "Spatula"], ["FryingPan", "Frying Pan"],
]) catalog.items[component(key)] = asset("items", component(key), name);
for (const [key, first, second] of [
  ["SpearOfShojin", "TearOfTheGoddess", "BFSword"], ["RabadonsDeathcap", "NeedlesslyLargeRod", "NeedlesslyLargeRod"],
  ["JeweledGauntlet", "SparringGloves", "NeedlesslyLargeRod"], ["Morellonomicon", "GiantsBelt", "NeedlesslyLargeRod"],
  ["GargoyleStoneplate", "ChainVest", "NegatronCloak"], ["SteraksGage", "BFSword", "GiantsBelt"],
  ["ThiefsGloves", "SparringGloves", "SparringGloves"], ["GuinsoosRageblade", "RecurveBow", "NeedlesslyLargeRod"],
  ["KrakensFury", "RecurveBow", "NegatronCloak"], ["LastWhisper", "RecurveBow", "SparringGloves"],
  ["InfinityEdge", "BFSword", "SparringGloves"], ["Bloodthirster", "BFSword", "NegatronCloak"],
  ["TitansResolve", "RecurveBow", "ChainVest"], ["WarmogsArmor", "GiantsBelt", "GiantsBelt"],
  ["Crownguard", "NeedlesslyLargeRod", "ChainVest"], ["GiantSlayer", "RecurveBow", "BFSword"],
  ["Bodyguard19_Emblem", "FryingPan", "ChainVest"], ["Heartsteel19_Emblem", "Spatula", "ChainVest"],
]) catalog.items[`DA_${key}`].composition = [component(first), component(second)];
for (const [id, name] of [
  ["DA_GlassCannon_Gold", "Glass Cannon II"], ["DA_Staffsmith", "Staffsmith II"],
  ["DA_CasterApprentice", "Caster Apprentice"], ["DA_CyberneticUplink_Gold", "Cybernetic Uplink"],
  ["DA_CommerceCore", "Commerce Core"], ["DA_WandOverflow", "Wand Overflow"],
  ["DA_CryMeARiver", "Cry Me A River"], ["DA_HoldTheLine", "Hold the Line"],
]) catalog.augments[id] = asset("augments", id, name);
Object.assign(catalog.augments.DA_GlassCannon_Gold, { tier: 2, description: "Allies that start combat in the back row begin combat at 80% Health but gain 25% Damage Amp." });

function trait(id: string, name: string, breakpoints: number[], colors: number[], units: Champion[]) {
  traitAsset(id, name, breakpoints, colors);
  for (const champion of units) (catalog.champion_traits[unitIds[champion]] ??= {})[id] = 1;
}
trait("DA_Choreographer19", "Choreographer", [2, 3, 4, 5], [1, 3, 3, 5], ["Ahri", "Alune", "Leona"]);
trait("DA_Heartsteel19", "Heartsteel", [1, 3, 5, 7], [1, 3, 3, 5], ["K'Sante", "Yone", "Leona"]);
trait("DA_Bodyguard19", "Bodyguard", [2, 4, 6], [1, 3, 5], ["Garen", "Leona", "Zac"]);
trait("DA_Manager19", "Manager", [2, 3, 4], [1, 5, 5], ["Garen", "K'Sante"]);
trait("DA_Prodigy19", "Prodigy", [2, 3, 4, 5], [1, 3, 3, 5], ["Ahri", "Malzahar", "Lux"]);
trait("DA_KDA19", "K/DA", [3, 5, 7], [1, 3, 5], ["Ahri", "Alune"]);
trait("DA_Malzahar19_UniqueTrait", "Composer", [1], [4], ["Malzahar"]);
trait("DA_Renegade19", "Renegade", [2, 3, 4, 5], [1, 3, 3, 5], ["Qiyana", "Gragas", "Evelynn"]);
catalog.traits.DA_Jazz19 = asset("traits", "DA_Jazz19", "Jazz");
catalog.champion_traits[unitIds.Vayne] = { DA_Jazz19: 1 };
catalog.traits.DA_Marksman19 = asset("traits", "DA_Marksman19", "Marksman");
catalog.champion_traits[unitIds.Graves] = { DA_Marksman19: 1 };
catalog.traits.DA_DemonVision19 = asset("traits", "DA_DemonVision19", "Demon Vision");
catalog.champion_traits[unitIds.Pyke] = { DA_Renegade19: 1, DA_DemonVision19: 1 };

function traitAsset(id: string, name: string, breakpoints: number[], colors: number[]) {
  catalog.traits[id] = asset("traits", id, name);
  catalog.trait_breakpoints[id] = breakpoints;
  catalog.trait_colors[id] = colors;
}
traitAsset("DA_Indie19", "Indie", [1], [4]);
traitAsset("DA_EDM19", "EDM", [2], [5]);
traitAsset("DA_Swiftstriker19", "Swiftstriker", [2, 3, 4, 5], [1, 3, 3, 5]);
traitAsset("DA_Virtuosos19", "Classical", [2, 4, 6], [1, 3, 5]);
traitAsset("DA_Zeri19_UniqueTrait", "Goth", [1], [4]);
traitAsset("DA_Trickshot19", "Trickshot", [2, 3, 4], [1, 3, 5]);
traitAsset("DA_Juggernaut19", "Juggernaut", [2, 4, 6], [1, 3, 5]);
traitAsset("DA_DemonVision19", "Rock", [3, 4, 5, 7], [1, 3, 3, 5]);
traitAsset("DA_Pentakill19", "Pentakill", [3, 5, 7, 7], [1, 3, 5, 6]);
traitAsset("DA_Illbeats19", "Illbeats", [2, 3, 4], [1, 3, 5]);
traitAsset("DA_OceanSong19", "Beach Pop", [0], [1]);
traitAsset("DA_TwistedFate19_UniqueTrait", "Tango", [1], [4]);
const abilityIcon = (id: string) => `${icons}/champions/champion_abilities/${id}.webp`;
catalog.champion_cards![unitIds.Vayne] = {
  role: "Attack Marksman", ability_name: "Darkest Hour", ability_icon: abilityIcon(unitIds.Vayne), mana: 50, mana_start: 0,
  unlock: "Field 3 Jazz, then buy Vayne.",
  ability: 'Tumble and deal <stat type="ad">175/265/400</stat> physical damage plus <stat type="true">20%</stat> of the target\'s max Health.',
  recommended: ["DA_GuinsoosRageblade", "DA_KrakensFury", "DA_LastWhisper"],
  stats: { hp: 850, ad: 62, armor: 40, mr: 40, as: 0.8, range: 5 },
};
catalog.champion_cards![unitIds.Graves] = {
  role: "Attack Carry", ability_name: "Collateral Damage", ability_icon: abilityIcon(unitIds.Graves), mana: 40,
  ability: 'Fire a shell that deals <stat type="ad">150/220/400</stat> physical damage and knocks the target back.',
  recommended: ["DA_GargoyleStoneplate", "DA_SteraksGage"],
  stats: { hp: 800, ad: 70, armor: 35, mr: 35, as: 0.75, range: 3 },
};
catalog.champion_cards![unitIds.Pyke] = {
  role: "Attack Fighter", ability_name: "Execute Gon' Give it to Ya", ability_icon: abilityIcon(unitIds.Pyke), mana: 30,
  ability: 'Passive: Whenever an enemy drops below <stat type="ap">8%</stat> max Health, instantly cast on them.\n\nActive: Deal <stat type="ad">300/470/4000</stat> physical damage to the target.',
  recommended: ["DA_SteraksGage", "DA_Bloodthirster", "DA_GuinsoosRageblade", "DA_LastWhisper", "DA_GargoyleStoneplate"],
};
catalog.champion_cards![unitIds.Zac] = {
  role: "Tank", ability_name: "Stretch", ability_icon: abilityIcon(unitIds.Zac), mana: 60,
  ability: 'Split off a blob that stuns and deals <stat type="ap">200/300/500</stat> magic damage.',
  recommended: [],
  stats: { hp: 950, ad: 55, armor: 45, mr: 45, as: 0.6, range: 1 },
};

function unit(name: Champion, board_index: number | null, ...items: string[]): Unit {
  return { api_name: unitIds[name], stars: 2, board_index, items: items.map(value => `DA_${value}`) };
}
const ahri = unit("Ahri", 27, "SpearOfShojin", "RabadonsDeathcap", "JeweledGauntlet");
const alune = unit("Alune", 25, "Morellonomicon", "SpearOfShojin", "JeweledGauntlet");
const garen = unit("Garen", 4, "GargoyleStoneplate", "SteraksGage", "SteraksGage");
const vayne = unit("Vayne", 27, "GuinsoosRageblade", "KrakensFury", "LastWhisper");
const graves = unit("Graves", 2, "GargoyleStoneplate", "SteraksGage");
const kayle = unit("Kayle", 27, "GuinsoosRageblade", "KrakensFury", "JeweledGauntlet");
const zac = unit("Zac", 5, "GargoyleStoneplate", "SteraksGage", "SteraksGage");
const supporting = [unit("K'Sante", 22), unit("Viego", 23), unit("Yone", 24, "ThiefsGloves"), unit("Malzahar", 26), unit("Leona", 19)];

function comp(id: string, name: string, tier: string, style: string, ...core: Unit[]): Comp {
  return {
    id: `tftacademy:${id}`, name, tier, style, source: "TFTAcademy", set: 19,
    source_url: `https://tftacademy.com/tierlist/comps/set-19-${id}`, difficulty: "Easy",
    units: [...core, ...supporting.filter(unit => !core.some(carry => carry.api_name === unit.api_name))],
    main_champion: core[0].api_name, traits: [],
    early_units: [], stage_tips: [], carousel: [], augments: [],
  };
}

const academy = [
  {
    ...comp("vayne-graves", "Vayne Graves", "A", "4-Cost Fast 8", vayne, graves, zac, unit("Pyke", 18), unit("Maracas", 11)),
    difficulty: "Medium",
    description: "Play this with early AD items or an econ augment. Vayne holds the best items, and Graves takes the leftovers. Pyke is easy to swap if you miss him.",
    stage_tips: [
      { stage: "Stage 2", tip: "Open with a strong AD opener. Slam generic AD and tank items while you hold a win streak." },
      { stage: "Stage 3", tip: "Keep the upgraded frontline. If you are ahead, level to 7 early and look for Vayne." },
      { stage: "Stage 4", tip: "Roll at level 8 for Vayne and Graves. Push 9 only after the item holders are upgraded." },
    ],
    augments: [
      "DA_SwordSmith1", "DA_StaffSmith1", "DA_GoodForSomethingI",
      "DA_AdvancedLoan", "DA_19_RareCollection", "DA_PandorasItemsIIMinus", "DA_PandorasItemsIIPlusPlus",
      "DA_19_PyramidScheme", "DA_19_DemonVisionCrown", "DA_TrueDamage19_PainIntoPassion", "DA_ExpectedUnexpectedness",
    ],
    carousel: ["DA_GuinsoosRageblade", "DA_LastWhisper", "DA_GargoyleStoneplate", "DA_Bloodthirster"],
    early_units: [unit("Lux", null), unit("Elise", null), unit("Annie", null), unit("Ekko", null)],
    alt_builds: [unit("Vayne", null, "GuinsoosRageblade", "KrakensFury", "LastWhisper"), unit("Graves", null, "InfinityEdge", "LastWhisper")],
  },
  comp("ad-juggs", "AD Juggs (Vayne)", "A", "4-Cost Fast 8", { ...vayne, items: ["DA_GuinsoosRageblade", "DA_InfinityEdge", "DA_LastWhisper"] }, graves, zac, garen),
  comp("jazz-vayne", "Jazz Vayne", "A", "Fast 9", vayne, graves, alune),
  comp("lucky-kayle", "Lucky Kayle", "A", "4-Cost Fast 8", kayle, garen, alune),
  {
    ...comp("ahri-alune", "Ahri Alune", "A", "4-Cost Fast 8", ahri, alune, garen),
    early_units: [unit("Lux", null), unit("Elise", null), unit("Annie", null), unit("Ekko", null)],
    stage_tips: [
      { stage: "Stage 2", tip: "Start with an upgraded frontline. Give your AP items to Lux while you look for Ahri." },
      { stage: "Stage 3", tip: "Add Prodigy and keep enough gold to level. Use spare components on your frontline." },
      { stage: "Stage 4", tip: "Roll at level 8 for Ahri and upgraded tanks. Add Alune once the frontline can hold." },
    ],
    carousel: ["DA_JeweledGauntlet", "DA_GargoyleStoneplate", "DA_Component_TearOfTheGoddess", "DA_Component_NeedlesslyLargeRod"],
    augments: Object.keys(catalog.augments),
    alt_builds: [unit("Ahri", null, "SpearOfShojin", "JeweledGauntlet")],
  },
  comp("jaxdd", "JAXDD", "A", "2-Cost Reroll",
    { ...unit("Jax", 7, "TitansResolve", "Bloodthirster", "SpearOfShojin"), stars: 3 }, unit("Nasus", 1, "GargoyleStoneplate", "SteraksGage"),
    unit("Seraphine", 21, "Morellonomicon", "SpearOfShojin")),
  comp("goth-baddie", "Goth Baddie", "A", "Fast 9",
    unit("Zeri", 27, "SpearOfShojin", "InfinityEdge", "LastWhisper"), unit("Mundo", 5, "GargoyleStoneplate", "SteraksGage"),
    unit("Nunu", 13, "Morellonomicon", "SpearOfShojin")),
  comp("renegade-reroll", "Renegade Reroll", "A", "2-Cost Reroll",
    unit("Qiyana", 0, "Bloodthirster", "InfinityEdge"), unit("Gragas", 1, "GargoyleStoneplate", "SteraksGage"),
    unit("Evelynn", 14, "JeweledGauntlet", "RabadonsDeathcap")),
  comp("viego", "Viego Slayer", "A", "Reroll", { ...supporting[1], items: vayne.items }, garen),
  comp("graves-reroll", "Graves Reroll", "B", "Reroll", graves, zac, alune),
  comp("kayle-fast-9", "Kayle Fast 9", "C", "Fast 9", kayle, garen, graves),
  comp("alune-reroll", "Alune Reroll", "X", "Reroll", alune, zac, graves),
];

const metaPositions: Record<string, Record<string, number>> = {
  "metatft:430000": {
    [unitIds.Vayne]: 27, [unitIds.Garen]: 3, [unitIds.Alune]: 21,
    [unitIds["K'Sante"]]: 1, [unitIds.Viego]: 4, [unitIds.Yone]: 2,
    [unitIds.Malzahar]: 24, [unitIds.Leona]: 0,
  },
  "metatft:430008": {
    [unitIds.Kayle]: 21, [unitIds.Garen]: 3, [unitIds.Alune]: 22,
    [unitIds["K'Sante"]]: 0, [unitIds.Leona]: 1, [unitIds.Yone]: 2,
    [unitIds.Viego]: 4, [unitIds.Malzahar]: 27,
  },
};

const metaComps: Comp[] = [
  {
    ...comp("meta", "Virtuosos Vayne", "S", "Fast 8", vayne, garen, alune),
    id: "metatft:430000", source: "MetaTFT", source_url: "https://www.metatft.com/comps#row_430000",
    difficulty: null, units: [vayne, garen, alune, ...supporting].map(unit => ({ ...unit, board_index: null })),
    avg_place: 4.08, top4_rate: 57.6, pick_rate: 0.81,
  },
  {
    ...comp("meta-kayle", "Swiftstriker Kayle", "A", "Fast 8", kayle, garen, alune),
    id: "metatft:430008", source: "MetaTFT", source_url: "https://www.metatft.com/comps#row_430008",
    difficulty: null, units: [kayle, garen, alune, ...supporting].map(unit => ({ ...unit, board_index: null })),
    avg_place: 4.18, top4_rate: 57.3, pick_rate: 0.34,
  },
];

const casitaBoard = [
  unit("Jax", 7, "TitansResolve", "Bloodthirster", "SpearOfShojin"),
  unit("Vi", 3, "ThiefsGloves"), unit("Nasus", 1, "WarmogsArmor", "Crownguard", "GargoyleStoneplate"),
  unit("Lillia", 2), unit("K'Sante", 4), unit("Tibbers", 5), unit("Leona", 15),
  unit("Seraphine", 21, "SpearOfShojin", "Morellonomicon", "Artifact_StatikkShiv"), unit("Zeri", 23),
];
const casitaDetails: Record<string, Comp> = {
  "lacasita:edm-jax": {
    ...comp("casita-jax", "JAXD", "S", "2-Cost Reroll", ...casitaBoard),
    id: "lacasita:edm-jax", source: "La Casita", source_url: "https://lacasitadeltft.com/en/tierlist/comps/19/edm-jax",
    difficulty: "Easy", variant_group: "casita-jax", variant_order: 0,
    units: casitaBoard,
    traits: [
      { api_name: "DA_Bodyguard19", level: 3, count: 6 },
      { api_name: "DA_Heartsteel19", level: 1, count: 1 },
      { api_name: "DA_KDA19", level: 2, count: 5 },
      { api_name: "DA_EDM19", level: 1, count: 2 },
      { api_name: "DA_Swiftstriker19", level: 1, count: 2 },
      { api_name: "DA_Indie19", level: 1, count: 1 },
      { api_name: "DA_Zeri19_UniqueTrait", level: 1, count: 1 },
    ],
    augments: Object.keys(catalog.augments).slice(0, 4),
    early_units: [unit("Jax", null), unit("Nasus", null), unit("Lillia", null)],
    alt_builds: [unit("Jax", null, "TitansResolve", "Bloodthirster"), unit("Vi", null, "Bloodthirster", "SteraksGage")],
  },
  "lacasita:jax-bodyguard": {
    ...comp("casita-jax-alt", "Bodyguard Jax", "S", "Lvl 6",
      unit("Jax", null, "TitansResolve", "Bloodthirster"), unit("Nasus", null, "WarmogsArmor"), unit("K'Sante", null), unit("Seraphine", null)),
    id: "lacasita:jax-bodyguard", source: "La Casita", source_url: "https://lacasitadeltft.com/en/tierlist/comps/19/bodyguard-jax",
    difficulty: "Medium", variant_group: "casita-jax", variant_order: 1,
    units: [unit("Jax", null, "TitansResolve", "Bloodthirster"), unit("Nasus", null, "WarmogsArmor"), unit("K'Sante", null), unit("Seraphine", null)],
    traits: [{ api_name: "DA_Bodyguard19", level: 1, count: 3 }, { api_name: "DA_Seraphine19_SuperstarTrait", level: 1, count: null }],
  },
  "lacasita:kpop-seraphine": {
    ...comp("casita-kpop", "Kpop Seraphine", "A", "3-Cost Reroll", ahri, alune, garen),
    id: "lacasita:kpop-seraphine", source: "La Casita", source_url: "https://lacasitadeltft.com/en/tierlist/comps/19/kpop-seraphine",
    difficulty: "Medium", augments: Object.keys(catalog.augments).slice(2),
    units: [ahri, alune, garen],
    traits: [{ api_name: "DA_KDA19", level: 1, count: 3 }],
  },
  "lacasita:akali-crown": {
    ...comp("casita-akali", "Akali Crown", "X", "Fast 9", unit("Akali", 27, "JeweledGauntlet", "RabadonsDeathcap")),
    id: "lacasita:akali-crown", source: "La Casita", source_url: "https://lacasitadeltft.com/en/tierlist/comps/19/akali-crown",
    units: [unit("Akali", 27, "JeweledGauntlet", "RabadonsDeathcap")],
  },
};
const casita = Object.values(casitaDetails);

const handbookBoard = [
  unit("Vayne", 21, "GuinsoosRageblade", "LastWhisper", "GiantSlayer"),
  unit("Zac", 2, "GargoyleStoneplate"), unit("Draven", 16, "SpearOfShojin"),
  unit("Gnar", 3), unit("Olaf", 4), unit("Braum", 5), unit("Yorick", 14),
  unit("Pyke", 18), unit("TwistedFate", 27),
];

const handbookComps: Comp[] = [
  {
    ...comp("handbook-trick", "4 Trick 4 Jugg", "A", "Fast 8", vayne, zac),
    id: "tfthandbook:rec1", source: "TFT Handbook", source_url: "https://www.tfthandbook.com#4%20Trick%204%20Jugg",
    difficulty: null, main_champion: vayne.api_name, units: handbookBoard,
    traits: [
      { api_name: "DA_Trickshot19", level: 3, count: 4 },
      { api_name: "DA_Juggernaut19", level: 2, count: 4 },
      { api_name: "DA_DemonVision19", level: 1, count: 3 },
      { api_name: "DA_Pentakill19", level: 1, count: 3 },
      { api_name: "DA_Illbeats19", level: 1, count: 2 },
    ],
  },
  {
    ...comp("handbook-jinx", "Jazz Jinx", "A", "Fast 8", unit("Zeri", 27, "SpearOfShojin"), garen),
    id: "tfthandbook:rec2", source: "TFT Handbook", source_url: "https://www.tfthandbook.com#Jazz%20Jinx",
    units: [unit("Zeri", 27, "SpearOfShojin"), garen],
  },
  {
    ...comp("handbook-ashe", "Ashe Reroll", "X", "1-Cost Reroll", unit("Ashe", 27, "GuinsoosRageblade"), unit("Leona", 2)),
    id: "tfthandbook:rec3", source: "TFT Handbook", source_url: "https://www.tfthandbook.com#Ashe%20Reroll",
    units: [unit("Ashe", 27, "GuinsoosRageblade"), unit("Leona", 2)],
  },
];

function bambooItemization(best: string[], alt: string[], radiant: string[], artifact: string[], emblem: string[]): UnitItemization {
  return {
    best: best.map(id => `DA_${id}`),
    alt: alt.map(id => `DA_${id}`),
    radiant: radiant.map(id => `DA_${id}`),
    artifact: artifact.map(id => `DA_${id}`),
    emblem: emblem.map(id => `DA_${id}`),
  };
}

function bambooChampion(role: string, best: string[], alt: string[] = [], radiant: string[] = [], artifact: string[] = [], emblem: string[] = []): BambooChampionItems {
  return { role, ...bambooItemization(best, alt, radiant, artifact, emblem) };
}

const bambooChampionItems: Record<string, BambooChampionItems> = {
  [unitIds.Vayne]: bambooChampion("Attack Marksman",
    ["GuinsoosRageblade", "KrakensFury", "LastWhisper"], ["InfinityEdge", "GiantSlayer"], [], ["Artifact_StatikkShiv"], ["KDA19_Emblem", "Bodyguard19_Emblem"]),
  [unitIds.Zac]: bambooChampion("Magic Tank",
    ["GargoyleStoneplate", "WarmogsArmor", "Crownguard"], ["BrambleVest", "SpiritVisage", "SunfireCape"], [], [], ["Bodyguard19_Emblem"]),
  [unitIds.Graves]: bambooChampion("Attack Marksman",
    ["GargoyleStoneplate", "SteraksGage", "InfinityEdge"], ["Bloodthirster", "LastWhisper"], [], [], ["KDA19_Emblem"]),
  [unitIds.Jax]: bambooChampion("Attack Fighter",
    ["SpearOfShojin", "TitansResolve", "Bloodthirster"], ["HextechGunblade", "SteraksGage"], ["SpearOfShojinRadiant", "BloodthirsterRadiant"], ["Artifact_LichBane", "Artifact_WitsEnd"], ["KDA19_Emblem", "Mosher19_Emblem"]),
  [unitIds.Nasus]: bambooChampion("Magic Tank",
    ["Crownguard", "SpiritVisage", "WarmogsArmor"], ["GargoyleStoneplate", "BrambleVest"], [], ["Artifact_LightshieldCrest"], ["KDA19_Emblem", "Juggernaut19_Emblem"]),
  [unitIds.Seraphine]: bambooChampion("Magic Caster",
    ["SpearOfShojin", "VoidStaff", "Morellonomicon"], ["BlueBuff", "JeweledGauntlet", "RabadonsDeathcap"], ["MorellonomiconRadiant"], ["Artifact_BlightingJewel"], ["KDA19_Emblem"]),
};

function bambooComp(id: string, name: string, tier: string, main: Unit, tank: Unit, second: Unit, rest: Unit[],
  itemizations: Record<string, UnitItemization>, specialItems: SpecialItem[]): Comp {
  const mains = [main, tank, second];
  return {
    id: `bamboo:${id}`, name, tier, source: "Bamboo", set: 19,
    source_url: "https://bambootft.com/", style: null, difficulty: null,
    units: [...mains, ...rest.filter(unit => !mains.some(carry => carry.api_name === unit.api_name))],
    main_champion: main.api_name, guide_carries: [main.api_name, second.api_name],
    traits: [
      { api_name: "DA_Bodyguard19", level: 3, count: 6 },
      { api_name: "DA_KDA19", level: 2, count: 5 },
    ],
    itemizations,
    special_items: specialItems,
    variations: [{ level: "Lvl 9", title: "Smeech unlock", removed: ["DA_Jax19"], added: [{ kind: "unit", api_name: "DA_AkaliKDA19" }], note: "" }],
    early_units: [], stage_tips: [], carousel: [], augments: Object.keys(catalog.augments),
  };
}

const bambooComps: Comp[] = [
  bambooComp("jaxbodyguards", "Jax Bodyguards", "S",
    unit("Jax", 7, "SpearOfShojin", "TitansResolve", "Bloodthirster"),
    unit("Nasus", 1, "Crownguard", "SpiritVisage", "WarmogsArmor"),
    unit("Seraphine", 21, "Morellonomicon", "VoidStaff"),
    [unit("K'Sante", 3), unit("Vi", 4), unit("Kennen", 5), unit("Lillia", 6), unit("Leona", 14)],
    {
      [unitIds.Jax]: bambooItemization(["SpearOfShojin", "TitansResolve", "Bloodthirster"], ["HextechGunblade"], ["BloodthirsterRadiant", "SpearOfShojinRadiant"], ["Artifact_LichBane", "Artifact_Dawncore", "Artifact_WitsEnd"], ["KDA19_Emblem", "Mosher19_Emblem"]),
      [unitIds.Seraphine]: bambooItemization(["SpearOfShojin", "VoidStaff", "Morellonomicon"], ["BlueBuff", "RedBuff", "JeweledGauntlet", "RabadonsDeathcap"], ["MorellonomiconRadiant"], ["Artifact_BlightingJewel"], ["GlitterBomb19_Emblem", "KDA19_Emblem"]),
      [unitIds.Nasus]: bambooItemization(["IonicSpark", "SunfireCape", "SpiritVisage"], ["Crownguard", "TitansResolve", "BrambleVest", "ArchangelsStaff"], [], ["Artifact_LightshieldCrest"], ["KDA19_Emblem", "Juggernaut19_Emblem"]),
    },
    [
      { api_name: "DA_Artifact_BlightingJewel", kind: "Artifact" },
      { api_name: "DA_Artifact_Dawncore", kind: "Artifact" },
      { api_name: "DA_Artifact_LichBane", kind: "Artifact" },
      { api_name: "DA_BlueBuffRadiant", kind: "Radiant" },
      { api_name: "DA_SpearOfShojinRadiant", kind: "Radiant" },
      { api_name: "DA_Bodyguard19_Emblem", kind: "Emblem" },
    ]),
  bambooComp("verticalkda", "Vertical K/DA", "B",
    unit("Ahri", 27, "SpearOfShojin", "RabadonsDeathcap", "JeweledGauntlet"),
    unit("Leona", 1, "GargoyleStoneplate", "Crownguard", "WarmogsArmor"),
    unit("Ekko", 21, "Morellonomicon", "SpearOfShojin"),
    [unit("Garen", 3), unit("Lillia", 2), unit("Akali", 5), unit("Gragas", 4)],
    {
      [unitIds.Ahri]: bambooItemization(["SpearOfShojin", "RabadonsDeathcap", "JeweledGauntlet"], ["BlueBuff", "RabadonsDeathcap"], [], ["Artifact_LichBane"], ["KDA19_Emblem"]),
      [unitIds.Leona]: bambooItemization(["GargoyleStoneplate", "Crownguard", "WarmogsArmor"], ["Crownguard", "WarmogsArmor"], [], ["Artifact_LightshieldCrest"], ["Bodyguard19_Emblem"]),
      [unitIds.Ekko]: bambooItemization(["Morellonomicon", "SpearOfShojin"], ["BlueBuff", "Morellonomicon"], [], [], ["KDA19_Emblem"]),
    },
    [{ api_name: "DA_Artifact_StatikkShiv", kind: "Artifact" }, { api_name: "DA_Bodyguard19_Emblem", kind: "Emblem" }]),
  bambooComp("lilliahero", "Lillia Hero", "X",
    unit("Lillia", 27, "Bloodthirster", "TitansResolve", "GuinsoosRageblade"),
    unit("Gragas", 1, "GargoyleStoneplate", "WarmogsArmor"),
    unit("Zeri", 21, "SpearOfShojin", "Morellonomicon"),
    [unit("Leona", 3), unit("Jax", 4), unit("Kennen", 5), unit("Nasus", 0)],
    {
      [unitIds.Lillia]: bambooItemization(["Bloodthirster", "TitansResolve", "GuinsoosRageblade"], ["TitansResolve", "GuinsoosRageblade"], ["BloodthirsterRadiant"], ["Artifact_WitsEnd"], ["GlitterBomb19_Emblem"]),
      [unitIds.Gragas]: bambooItemization(["GargoyleStoneplate", "WarmogsArmor"], ["GargoyleStoneplate", "WarmogsArmor"], [], ["Artifact_LightshieldCrest"], ["Bodyguard19_Emblem"]),
      [unitIds.Zeri]: bambooItemization(["SpearOfShojin", "Morellonomicon"], ["RedBuff", "SpearOfShojin"], [], [], ["KDA19_Emblem"]),
    },
    [{ api_name: "DA_Bodyguard19_Emblem", kind: "Emblem" }, { api_name: "DA_GuinsoosRageblade", kind: "Item" }]),
];

const bambooTips: BambooTip[] = [
  {
    category: "Gameplay",
    text: "1-cost Kennen, Lillia, and Olaf can solo 1-3 while placed anywhere on the board. Only Kennen can solo 1-4.",
    subject: "DA_Kennen19", kind: "unit", date: "2026-12-07T14:13:58Z",
  },
  {
    category: "Items",
    text: "If 2-1 Blighting Jewel, hard force a Seraphine comp as it is the strongest artifact combo in the game.",
    subject: "DA_Artifact_BlightingJewel", kind: "item", date: "2026-12-07T14:13:35Z",
  },
  {
    category: "Units",
    text: "Ahri is not on the Jax Bodyguards board, so this tip stays out of its Tech Vault.",
    subject: "DA_19_Ahri", kind: "unit", date: "2026-12-07T14:13:54Z",
  },
];

// Tiny real MetaTFT units_unique slices for the Choreographer Ahri board, Gold–Diamond, 3 days.
const levelAddBoard = [unitIds.Ahri, unitIds.Alune, unitIds.Garen, unitIds["K'Sante"], unitIds.Leona, unitIds.Malzahar, unitIds.Viego, unitIds.Yone];
const levelAddQuestion = { ...emptyQuestion, rank: "gold_plus" };
const previousLevelAddQuestion = { ...levelAddQuestion, patch: patchKey({ patch: "19.1", b_patch: "c" }) };
type LevelFixtureRow = [string, number[]];
const levelAddFixtures: Record<string, LevelFixtureRow[]> = {
  [requestKey(levelAddRequest(levelAddQuestion, levelAddBoard, 9))]: [
    [`${unitIds.Ahri}-1`, [401, 549, 550, 374, 215, 149, 77, 31]],
    ["DA_DrMundo19-1", [136, 223, 245, 162, 90, 73, 40, 12]],
    ["DA_Nidalee19-1", [191, 229, 185, 140, 59, 36, 19, 8]],
  ],
  [requestKey(levelAddRequest(levelAddQuestion, levelAddBoard, 10))]: [
    [`${unitIds.Ahri}-1`, [307, 171, 96, 28, 12, 7, 1, 0]],
    ["DA_Nidalee19-1", [229, 128, 60, 19, 6, 1, 1, 0]],
    ["DA_DrMundo19-1", [213, 124, 68, 20, 8, 5, 0, 0]],
  ],
  [requestKey(levelAddRequest(previousLevelAddQuestion, levelAddBoard, 9))]: [
    [`${unitIds.Ahri}-1`, [15772, 20090, 21289, 14896, 9366, 5265, 2764, 1019]],
    ["DA_DrMundo19-1", [5817, 7933, 8701, 6375, 4120, 2334, 1220, 467]],
    ["DA_Nidalee19-1", [6963, 8175, 7751, 4915, 2811, 1473, 695, 223]],
  ],
  [requestKey(levelAddRequest(previousLevelAddQuestion, levelAddBoard, 10))]: [
    [`${unitIds.Ahri}-1`, [9662, 5926, 2898, 1012, 337, 136, 51, 17]],
    ["DA_Nidalee19-1", [7170, 4295, 1946, 629, 176, 57, 23, 4]],
    ["DA_DrMundo19-1", [6686, 4193, 1979, 712, 225, 92, 34, 10]],
  ],
};

const SMEECH_PREVIEW_UNLOCKS: Record<string, string> = {
  DA_AkaliKDA19: "12 unique star levels of K/DA without True Damage Akali unlocked.",
  DA_Akali_TrueDamage19: "Earn 320 True Damage Bling without K/DA Akali unlocked.",
  DA_Alistar19: "A Chain Vest equipped to a Caster or Marksman.",
  DA_Alune19: "4 unique Heartsteel or Prodigy champions.",
  DA_Aphelios19: "2-star Alune or Yone.",
  DA_Ashe19: "A Beach Pop champion with 2 items.",
  DA_BaronNashor19: "Collect all 5 members of Baron's ensemble. / Deal 60000 damage with your strongest Malzahar.",
  DA_Evelynn19: "3 unique K/DA or Renegade champions.",
  DA_Gwen19: "Ionic Spark fans cheer 250 times.",
  DA_Janna19: "Earn 25 interest while fielding Xayah.",
  DA_Jinx19: "3 items on an Ionic Spark or Hitmaker champion.",
  DA_Kayle19: "4 unique Pentakill or Swiftstriker champions.",
  DA_Kobuko19: "2-star Ziggs with 1 item.",
  DA_LeeSin19: "Deal 40 player damage while fielding Xayah.",
  DA_Lulu19: "Have your Hyperpop champions cast 10 times with the trait active.",
  DA_Mordekaiser19: "9 unique star levels of Pentakill.",
  DA_Pyke19: "Have 85 or more gold at the end of combat.",
  DA_Rakan19: "Win 4 combats in a row at Level 8+ / Lose 3 combats in a row at Level 8+.",
  DA_Samira19: "2 items on a Classical, Renegade, or Trickshot champion.",
  DA_Seraphine19_Indie: "Reroll 4 times before Stage 2 Carousel.",
  DA_Sona19: "Collab champions are inspired 20 times during player combat.",
  DA_Taliyah19: "A champion of each cost starts in a Beach Pop hex.",
  DA_Teemo19: "Collect 900 Hyperpop Hype.",
  DA_Thresh19: "Enemies spend 275 seconds Captivated by Classical.",
  DA_Tibbers19: "2-star Annie holding 1 item.",
  DA_Tristana19: "Get 5 kills with Hyperpop active.",
  DA_Vayne19: "5 unique star levels of Rock or Trickshot.",
  DA_Vladimir19: "Only 1 champion in the 2 front rows of the battlefield.",
  DA_Wukong19: "Allies deal 25000 damage while fielding Xayah.",
  DA_Yasuo19: "6 unique star levels of True Damage or Slayer champions.",
  DA_Zac19: "5 unique Beach Pop or Juggernaut champions.",
};

let smeechPreviewCatalog: Assets | null = null;
function getSmeechPreviewCatalog(): Assets {
  if (smeechPreviewCatalog) return smeechPreviewCatalog;
  const base = explorer.catalog as Assets;
  const traitByName = new Map(Object.entries(base.traits).map(([id, a]) => [a.name.toLowerCase(), id]));
  const item_traits: Record<string, string> = { ...base.item_traits };
  for (const emb of EMBLEMS) {
    const tid = traitByName.get(emb.name.replace(/\s+Emblem$/i, "").toLowerCase());
    if (tid && emb.id in base.items) item_traits[emb.id] = tid;
  }
  const champion_cards: Assets["champion_cards"] = { ...base.champion_cards };
  for (const [id, unlock] of Object.entries(SMEECH_PREVIEW_UNLOCKS)) {
    if (id in base.champions) champion_cards[id] = { ...champion_cards[id], unlock };
  }
  const trait_breakpoints = { ...base.trait_breakpoints };
  const trait_colors = { ...base.trait_colors };
  if (trait_breakpoints.DA_OceanSong19?.every(n => n === 0)) {
    trait_breakpoints.DA_OceanSong19 = [3, 5, 7];
    trait_colors.DA_OceanSong19 = [1, 3, 5];
  }
  smeechPreviewCatalog = { ...base, item_traits, champion_cards, trait_breakpoints, trait_colors };
  return smeechPreviewCatalog;
}

export function tftPreview(params: URLSearchParams) {
  let pinned: string | null = academy[1].id;
  const patchVersion = params.get("tft-patch") === "18.7" ? "18.7" : "19.1";
  const previewRatings = Object.entries(patchAssets.academyTiers).flatMap(([tier, ids]) => ids.map(augment_api_name => ({
    augment_api_name, tier, provider: "TFTAcademy", source_url: "https://tftacademy.com/tierlist/augments", avg_placement: null,
  })));
  return {
    tft_comp_list: async ({ source }: Record<string, unknown>): Promise<CompList> => {
      if (params.get("tft-state") === "loading") await new Promise(resolve => setTimeout(resolve, 3000));
      if (params.get("tft-state") === "offline") throw new Error("offline");
      return {
        data: params.get("tft-state") === "empty" ? []
          : source === "MetaTFT" ? metaComps
          : source === "La Casita" ? casita
          : source === "TFT Handbook" ? handbookComps
          : source === "Bamboo" ? bambooComps
          : params.get("tft-table") === "smeech-unlock" && !academy.some(c => c.id === smeech.rows[0].comp_id)
            ? [...academy, {
                ...academy[0],
                id: smeech.rows[0].comp_id,
                name: smeech.rows[0].title,
                source: "TFTAcademy" as const,
                source_url: smeech.rows[0].source_url,
                units: smeech.rows[0].units.filter(u => !smeech.rows[0].added.includes(u.api_name)),
              }]
            : academy,
        fetched_at: Math.floor(Date.now() / 1000) - 7200,
        stale: params.get("tft-state") === "stale",
      };
    },
    tft_comp_detail: ({ id }: Record<string, unknown>) => {
      const comp = casitaDetails[String(id ?? "")];
      return comp ? { data: comp, fetched_at: Math.floor(Date.now() / 1000) - 7200, stale: false, set: comp.set, old_set: false } : null;
    },
    tft_bamboo_tips: () => ({ tips: bambooTips, champion_items: bambooChampionItems, fetched_at: Math.floor(Date.now() / 1000) - 7200, stale: params.get("vault-state") === "unreadable", failure: params.get("vault-state") === "unreadable" ? "bad_data" : null }),
    tft_level_options: ({ id }: Record<string, unknown>) => {
      const key = String(id ?? "");
      const empty = { boards: [], curve: [] };
      if (key === "lacasita:jax-bodyguard") return { curve: [{ label: "3-1", level: 6, roll: false }], boards: [] };
      if (!key.includes("vayne") && !key.startsWith("metatft:")) return empty;
      return {
        curve: [
          { label: "2-1", level: 4, roll: false }, { label: "2-5", level: 5, roll: false },
          { label: "3-2", level: 6, roll: false }, { label: "3-5", level: 7, roll: false },
          { label: "4-2", level: 8, roll: true }, { label: "5-1", level: 9, roll: false },
        ],
        boards: [
          { level: 8, avg: 4.21, share: 0.363, units: [unitIds.Vayne, unitIds.Graves, unitIds.Zac, unitIds.Garen, unitIds.Leona], added: [] },
          { level: 9, avg: 3.47, share: 0.517, units: [unitIds.Vayne, unitIds.Graves, unitIds.Zac, unitIds.Garen, unitIds.Leona, unitIds.Kayle], added: [unitIds.Kayle] },
          { level: 10, avg: 1.82, share: 0.118, units: [unitIds.Vayne, unitIds.Graves, unitIds.Zac, unitIds.Garen, unitIds.Leona, unitIds.Kayle, unitIds["K'Sante"]], added: [unitIds.Kayle, unitIds["K'Sante"]] },
        ],
      };
    },
    tft_meta_positions: ({ ids }: Record<string, unknown>) => {
      const wanted = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
      return Object.fromEntries(wanted.filter(id => id in metaPositions).map(id => [id, metaPositions[id]]));
    },
    tft_assets: ({ set }: Record<string, unknown>) => {
      if (params.get("tft-assets") === "fail") throw new Error("Assets unavailable.");
      if (set === 18 || set === 19) return patchAssets[set];
      if (params.get("tft-table") === "smeech-unlock") return getSmeechPreviewCatalog();
      if (params.get("tft-tab") === "explorer" || params.get("page") === "TFT Stats explorer") return explorer.catalog;
      const withAugments = { ...catalog, augments: { ...catalog.augments, ...patchAssets[19].augments } };
      return withAugments;
    },
    // Real MetaTFT answers for a short list of questions (scripts/build-tft-explorer-fixture.mjs).
    // ?tft-state=offline, refused, changed, slow, stale or ranks shows the other states.
    tft_explorer: async ({ request }: Record<string, unknown>) => {
      const state = params.get("tft-state");
      if (state === "slow") await new Promise(resolve => setTimeout(resolve, 6000));
      if (state === "offline" || state === "refused" || state === "changed") throw state;
      const requestKeyValue = requestKey(request as Request);
      const levelFixture = levelAddFixtures[requestKeyValue];
      if (levelFixture) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        return {
          rows: levelFixture.map(([key, places]) => ({ key, places })), patch: "19.2",
          ranks_used: null, fetched_at: Math.floor(Date.now() / 1000) - 60, stale: false,
        };
      }
      const answer = (explorer.answers as Record<string, { patch: string; rows: unknown[][] }>)[requestKeyValue];
      if (!answer) {
        const dashMode = params.get("tft-dashboard") ?? "";
        if (dashMode.startsWith("recap")) {
          const recapPlaces = recapExplorerPlaces(requestKeyValue);
          if (recapPlaces) {
            await new Promise(resolve => setTimeout(resolve, 60));
            return {
              rows: [{ key: null, places: recapPlaces }], patch: "19.2",
              ranks_used: null, fetched_at: Math.floor(Date.now() / 1000) - 60, stale: false,
            };
          }
        }
        console.info("No captured answer for", requestKey(request as Request)); throw "offline";
      }
      await new Promise(resolve => setTimeout(resolve, 250));
      return {
        rows: answer.rows.map(([key, places]) => ({ key, places })), patch: answer.patch,
        ranks_used: state === "ranks" ? "CHALLENGER,GRANDMASTER,MASTER" : null,
        fetched_at: Math.floor(Date.now() / 1000) - (state === "stale" ? 7200 : 60), stale: state === "stale",
      };
    },
    tft_explorer_patches: () => [
      { patch: "19.2", b_patch: "", start: Date.now() / 1000 - 4 * 86400 },
      { patch: "19.1", b_patch: "c", start: Date.now() / 1000 - 8 * 86400 },
    ],
    tft_explorer_common_stars: () => ({ [unitIds.Jax]: 3 }),
    tft_explorer_cancel: () => null,
    tft_augment_ratings_feed: () => {
      const mode = params.get("tft-ratings");
      const nowSec = Math.floor(Date.now() / 1000);
      const baseRows = [
        ...previewRatings,
        ...[["DA_SwordSmith1", "A"], ["DA_StaffSmith1", "A"], ["DA_GoodForSomethingI", "B"], ["DA_AdvancedLoan", "A"]]
          .map(([id, tier]) => ({ augment_api_name: id, provider: "TFTAcademy", source_url: "https://tftacademy.com/tierlist/augments", tier, avg_placement: null, pick_rate: null })),
        ...[["DA_SwordSmith1", "A"], ["DA_StaffSmith1", "A"], ["DA_GoodForSomethingI", "B"], ["DA_AdvancedLoan", "A"], ["DA_19_RareCollection", "A"], ["DA_PandorasItemsIIMinus", "B"], ["DA_PandorasItemsIIPlusPlus", "B"], ["DA_19_PyramidScheme", "B"], ["DA_19_DemonVisionCrown", "C"], ["DA_TrueDamage19_PainIntoPassion", "S"], ["DA_ExpectedUnexpectedness", "A"]]
          .map(([id, tier]) => ({ augment_api_name: id, provider: "MetaTFT", source_url: "https://www.metatft.com/augments", tier, avg_placement: null, pick_rate: null })),
        { augment_api_name: "DA_GlassCannon_Gold", provider: "MetaTFT", source_url: "https://www.metatft.com/augments", tier: "S", avg_placement: 4.08, pick_rate: 0.05 },
        { augment_api_name: "DA_CommerceCore", provider: "TFT Handbook", source_url: "https://tfthandbook.com/augments", tier: "A", avg_placement: 4.2, pick_rate: null },
      ];
      if (mode === "stale") {
        return {
          rows: baseRows,
          sources: [
            { provider: "TFTAcademy", fetched_at: nowSec - 3 * 86400, stale: true, failure: "offline", available: true },
            { provider: "MetaTFT", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
            { provider: "TFT Handbook", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
          ],
        };
      }
      if (mode === "missing-metatft") {
        return {
          rows: baseRows.filter(row => row.provider !== "MetaTFT"),
          sources: [
            { provider: "TFTAcademy", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
            { provider: "MetaTFT", stale: false, failure: "offline", available: false },
            { provider: "TFT Handbook", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
          ],
        };
      }
      return {
        rows: baseRows,
        sources: [
          { provider: "TFTAcademy", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
          { provider: "MetaTFT", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
          { provider: "TFT Handbook", fetched_at: nowSec - 120, stale: false, failure: null, available: true },
        ],
      };
    },
    tft_patch_banner: ({ version }: Record<string, unknown>) => {
      const notes = version === "18.7" ? patchNotes["18.7"] : patchNotes["19.1"];
      return notes.bannerUrl;
    },
    newest_tft_patch_notes: () => patchVersion,
    tft_patch_notes: ({ version }: Record<string, unknown>) => {
      if (version != null && version !== "19.1" && version !== "18.7") throw new Error("Only the current and previous patches are available.");
      const notes = patchNotes[version === "18.7" || version === "19.1" ? version : patchVersion];
      return params.get("tft-patch") === "base" ? { ...notes, steps: [] } : notes;
    },
    tft_smeech_unlock: () => smeech,
    tft_pinned_comp_get: () => {
      if (params.get("smeech-pin") === "none") return null;
      if (params.get("smeech-pin") === "error") throw new Error("pin unavailable");
      if (params.get("smeech-pin") === "roster") return academy[1].id;
      return params.get("tft-table") === "smeech-unlock" ? smeech.rows[0].comp_id : pinned;
    },
    tft_pinned_comp_cas: ({ expected, wanted }: Record<string, unknown>) => {
      const exp = typeof expected === "string" ? expected : null;
      if (pinned === exp) {
        pinned = typeof wanted === "string" ? wanted : null;
      }
      return pinned;
    },
    tft_dashboard: () => dashboardFixture(params.get("tft-rank") === "hidden", params.get("tft-dashboard")),
    tft_player: ({ riotId }: Record<string, unknown>) => {
      const board = dashboardFixture(false);
      // The opened player trades seats with the demo account in every lobby.
      return { ...board, games: board.games.map(game => ({ ...game, lobby: game.lobby.map(seat =>
        ({ ...seat, name: seat.me ? String(riotId) : seat.name === riotId ? previewNames[0] : seat.name })) })) };
    },
    simulate_tft_cheat_code: () => null,
  };
}

const boardIds = Object.values(unitIds);
const previewNames = [
  "Swapper Demo#EUW",
  "Player 1#DEMO",
  "Player 2#DEMO",
  "Player 3#DEMO",
  "Player 4#DEMO",
  "Player 5#DEMO",
  "Player 6#DEMO",
  "Player 7#DEMO",
];

function previewBoard(shift: number, items: string[], level: number) {
  return Array.from({ length: level }, (_, index) => ({
    api_name: boardIds[(shift * 5 + index) % boardIds.length],
    stars: index === 0 && shift % 4 === 0 ? 3 : index % 4 === 0 ? 1 : 2,
    items: index < 2 ? items : [],
  }));
}

// Preview-only invented MetaTFT placement slices for recap screenshots.
function recapExplorerPlaces(key: string): number[] | null {
  if (!key.startsWith("total?")) return null;
  if (key.includes("DA_Seraphine19_Indie")) return [0, 0, 0, 0, 0, 0, 0, 0];
  if (key.includes("unit_tier_numitems_unique=DA_19_Ahri-1_2_3") && key.includes("level=8")) {
    return [18, 22, 28, 34, 42, 60, 120, 176]; // ~5.88 avg, 500 boards
  }
  if (key.includes("unit_tier_numitems_unique=DA_19_Ahri-1_1_3") && key.includes("level=8")) {
    return [2, 4, 8, 12, 22, 40, 112, 200]; // ~7.08 avg, 400 boards
  }
  if (key.includes("unit_item_unique=DA_19_Ahri-1")) {
    return [160, 150, 140, 120, 110, 95, 70, 55]; // ~4.26 avg, 900 boards
  }
  if (key.includes("level=8") && !key.includes("unit_")) {
    return [120, 150, 180, 210, 280, 390, 420, 450]; // ~5.38 avg, 2200 boards
  }
  if (key.includes("level=9") && !key.includes("unit_")) {
    return [280, 240, 190, 140, 80, 40, 20, 10]; // ~2.89 avg, 1000 boards
  }
  if (key.includes("unit_tier_numitems_unique=")) {
    return [60, 68, 72, 70, 66, 56, 44, 34]; // ~4.2 avg, 470 boards
  }
  if (key.includes("unit_item_unique=")) {
    return [45, 50, 52, 54, 48, 42, 34, 25];
  }
  return null;
}

/** Champions by cost. Repeats stand in for base 4-costs the preview catalog lacks, so odds stay near the real 13. */
const OTHER_4_COSTS = [unitIds.Vayne, unitIds.Graves, unitIds.Kayle, unitIds.Zac, unitIds.Yone];
const BOARD_4_COSTS = [unitIds.Garen, unitIds.Leona, unitIds.Alune];
const SHOP_FILLER = [
  [unitIds.Lillia, unitIds.Kennen],
  [unitIds.Lux, unitIds.Annie, unitIds.Jax, unitIds.Nasus, unitIds.Gragas, unitIds.Qiyana],
  [unitIds.Ekko, unitIds.Malzahar, unitIds.Viego, unitIds["K'Sante"], unitIds.Evelynn],
  [...BOARD_4_COSTS, ...OTHER_4_COSTS, ...OTHER_4_COSTS],
  [unitIds.Zeri, unitIds.Mundo, unitIds.Nunu, unitIds.Vi],
];

/** Repeatable 0-1 draw, so screenshots stay the same. */
function draw(seed: number) {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function previewShop(level: number, seed: number, carryId?: string): { level: number; units: (string | null)[] } {
  const odds = SHOP_LEVELS.find(row => row.level === level)!.odds;
  const units: (string | null)[] = Array.from({ length: 5 }, (_, slot) => {
    let roll = draw(seed * 10 + slot) * 100;
    const cost = Math.max(0, odds.findIndex(chance => (roll -= chance ?? 0) < 0));
    const pool = SHOP_FILLER[cost];
    return pool[Math.floor(draw(seed * 10 + slot + 5) * pool.length)];
  });
  if (carryId) units[seed % 5] = carryId;
  return { level, units };
}

function previewShops(count: number, level: number, seedBase: number, hitIndices: number[] = [], carryId = unitIds.Ahri) {
  return Array.from({ length: count }, (_, index) =>
    previewShop(level, seedBase + index, hitIndices.includes(index) ? carryId : undefined));
}

type RecapVariant = "gold" | "unlucky" | "shops25" | "good" | "double" | "usual" | "reroll";

function makeRecapTrack(variant: RecapVariant, finishGold = 9) {
  return { version: 2 as const, complete: true, rounds: recapRounds(variant, finishGold) };
}

function recapRounds(variant: RecapVariant, finishGold: number) {
  if (variant === "usual") {
    return [
      { round: "2-1", level: 4, start_gold: 6, end_gold: 2, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 4, 1), partial: false },
      { round: "3-2", level: 6, start_gold: 34, end_gold: 26, rolls: 0, xp_buys: 2, buys: 0, sells: 0, bought: [], shops: previewShops(1, 6, 3), partial: false },
      { round: "4-2", level: 7, start_gold: 60, end_gold: 46, rolls: 4, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(5, 7, 5), partial: false },
      { round: "4-5", level: 8, start_gold: 48, end_gold: 24, rolls: 2, xp_buys: 4, buys: 0, sells: 0, bought: [], shops: previewShops(3, 8, 9), partial: false },
      { round: "5-2", level: 8, start_gold: 26, end_gold: finishGold, rolls: 4, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(5, 8, 12), partial: false },
    ];
  }
  if (variant === "reroll") {
    // Finished units stop showing up, as in game.
    const without = (shops: ReturnType<typeof previewShops>, ids: string[]) => shops.map(shop => ({
      ...shop, units: shop.units.map(id => id && ids.includes(id) ? unitIds.Gragas : id),
    }));
    const rolldown = previewShops(14, 7, 18, [2, 6, 9], unitIds.Seraphine);
    return [
      { round: "2-1", level: 4, start_gold: 8, end_gold: 4, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 4, 1), partial: false },
      { round: "3-5", level: 6, start_gold: 46, end_gold: 34, rolls: 6, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(7, 6, 70, [1, 5], unitIds.Jax), star_ups: [{ unit: unitIds.Jax, stars: 3, shop: 5 }], partial: false },
      { round: "4-1", level: 7, start_gold: 50, end_gold: 54, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: without(previewShops(1, 7, 15), [unitIds.Jax]), partial: false },
      { round: "4-3", level: 7, start_gold: 58, end_gold: 32, rolls: 13, xp_buys: 0, buys: 0, sells: 0, bought: [],
        shops: [...without(rolldown.slice(0, 10), [unitIds.Jax]), ...without(rolldown.slice(10), [unitIds.Jax, unitIds.Seraphine])],
        star_ups: [{ unit: "DA_SeraphineIndie19", stars: 3, shop: 8 }], partial: false },
      { round: "4-5", level: null, start_gold: null, end_gold: null, rolls: 0, xp_buys: 0, buys: 5, sells: 0, bought: [unitIds.Nasus],
        shops: without(previewShops(1, 7, 80, [0], unitIds.Nasus), [unitIds.Jax, unitIds.Seraphine]),
        star_ups: [{ unit: unitIds.Nasus, stars: 3, shop: 0 }, { unit: unitIds.Lux, stars: 3, shop: 0 }], partial: true },
      { round: "4-6", level: 8, start_gold: 48, end_gold: 6, rolls: 16, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: without(previewShops(17, 8, 90), [unitIds.Jax, unitIds.Seraphine]), partial: false },
      { round: "5-2", level: 8, start_gold: 20, end_gold: 11, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: without(previewShops(1, 8, 120), [unitIds.Jax, unitIds.Seraphine]), partial: false },
    ];
  }
  if (variant === "unlucky") {
    // Half the board's 4-costs swapped for others: a cold but believable game.
    return [
      { round: "2-1", level: 4, start_gold: 8, end_gold: 4, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 4, 1), partial: false },
      { round: "3-2", level: 6, start_gold: 38, end_gold: 30, rolls: 0, xp_buys: 2, buys: 0, sells: 0, bought: [], shops: previewShops(1, 6, 4), partial: false },
      { round: "4-1", level: 7, start_gold: 74, end_gold: 77, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 8), partial: false },
      { round: "4-2", level: 8, start_gold: 77, end_gold: 29, rolls: 16, xp_buys: 4, buys: 0, sells: 0, bought: [], shops: previewShops(17, 8, 10, [11]), partial: false },
      { round: "4-5", level: 8, start_gold: 36, end_gold: 18, rolls: 12, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(13, 8, 30), partial: false },
      { round: "5-1", level: 8, start_gold: 28, end_gold: 2, rolls: 13, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(14, 8, 45), partial: false },
    ].map(round => ({ ...round, shops: round.shops.map((shop, index) => ({
      ...shop,
      units: shop.units.map((id, slot) => id && BOARD_4_COSTS.includes(id) && draw(index * 5 + slot) < .5 ? unitIds.Yone : id),
    })) }));
  }
  if (variant === "shops25") {
    return [
      { round: "2-1", level: 4, start_gold: 8, end_gold: 4, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 4, 2), partial: false },
      { round: "3-2", level: 6, start_gold: 36, end_gold: 28, rolls: 0, xp_buys: 2, buys: 0, sells: 0, bought: [], shops: previewShops(1, 6, 6), partial: false },
      { round: "3-5", level: 7, start_gold: 48, end_gold: 36, rolls: 0, xp_buys: 3, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 7), partial: false },
      { round: "4-1", level: 7, start_gold: 54, end_gold: 60, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 9), partial: false },
      { round: "4-2", level: 7, start_gold: 60, end_gold: 16, rolls: 24, xp_buys: 0, buys: 2, sells: 0, bought: [unitIds.Leona, unitIds.Alune], shops: previewShops(25, 7, 14, [3, 18]), partial: false },
      { round: "4-3", level: 7, start_gold: 16, end_gold: 22, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 42), partial: false },
    ];
  }
  if (variant === "good" || variant === "double") {
    return [
      { round: "2-1", level: 4, start_gold: 8, end_gold: 4, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 4, 3), partial: false },
      { round: "3-2", level: 6, start_gold: 42, end_gold: 34, rolls: 0, xp_buys: 2, buys: 0, sells: 0, bought: [], shops: previewShops(1, 6, 7), partial: false },
      { round: "4-1", level: 7, start_gold: 66, end_gold: 70, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 11), partial: false },
      { round: "4-2", level: 8, start_gold: 70, end_gold: 34, rolls: 6, xp_buys: 6, buys: 0, sells: 0, bought: [], shops: previewShops(7, 8, 15, [1, 4, 6]), partial: false },
      { round: "5-1", level: 9, start_gold: 60, end_gold: 32, rolls: 4, xp_buys: 5, buys: 0, sells: 0, bought: [], shops: previewShops(5, 9, 25, [0, 3]), partial: false },
    ];
  }
  // "gold" — eliminated with 26 gold unspent, 4-2 rolldown at level 7 with 17 rolls.
  return [
    { round: "2-1", level: 4, start_gold: 8, end_gold: 4, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 4, 1), partial: false },
    { round: "2-5", level: 5, start_gold: 20, end_gold: 16, rolls: 0, xp_buys: 1, buys: 0, sells: 0, bought: [], shops: previewShops(1, 5, 4), partial: false },
    { round: "3-2", level: 6, start_gold: 38, end_gold: 30, rolls: 0, xp_buys: 2, buys: 0, sells: 0, bought: [], shops: previewShops(1, 6, 8), partial: false },
    { round: "3-5", level: 7, start_gold: 48, end_gold: 32, rolls: 0, xp_buys: 4, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 12), partial: false },
    { round: "4-1", level: 7, start_gold: 50, end_gold: 58, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 15), partial: false },
    { round: "4-2", level: 7, start_gold: 58, end_gold: 28, rolls: 17, xp_buys: 0, buys: 2, sells: 0, bought: [unitIds.Leona, unitIds.Alune], shops: previewShops(18, 7, 18, [5, 14]), partial: false },
    { round: "4-3", level: 7, start_gold: 28, end_gold: 32, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 40), partial: false },
    { round: "4-4", level: 7, start_gold: 32, end_gold: 37, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 43), partial: false },
    { round: "4-5", level: 7, start_gold: 37, end_gold: 42, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 45), partial: false },
    { round: "4-6", level: 7, start_gold: 42, end_gold: 49, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 48), partial: false },
    { round: "4-7", level: 7, start_gold: 49, end_gold: 59, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 7, 50), partial: false },
    { round: "5-1", level: 8, start_gold: 54, end_gold: 22, rolls: 2, xp_buys: 6, buys: 0, sells: 0, bought: [], shops: previewShops(3, 8, 55, [2]), partial: false },
    { round: "5-2", level: 8, start_gold: 22, end_gold: 26, rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: [], shops: previewShops(1, 8, 60), partial: false },
  ];
}

function dashboardFixture(hideRank: boolean, mode?: string | null) {
  const now = Date.now();
  if (mode === "empty" || mode === "unavailable" || mode === "no-region" || mode === "no-set") {
    return {
      fetched_at: Math.floor(now / 1000) - 240,
      stale: false,
      set: mode === "no-set" ? null : 19,
      region: mode === "no-region" ? null : "EUW",
      source: null,
      matches_status: mode === "unavailable" ? "unavailable" : mode === "no-region" ? "no_region" : mode === "no-set" ? "no_set" : "ok",
      ranked: null,
      double_up: null,
      lp: [],
      games: [],
    };
  }
  const traits = ["DA_KDA19", "DA_Heartsteel19", "DA_Choreographer19", "DA_Prodigy19", "DA_Bodyguard19"];
  const items = ["DA_SpearOfShojin", "DA_RabadonsDeathcap", "DA_JeweledGauntlet"];
  const augments = ["DA_GlassCannon_Gold", "DA_Staffsmith", "DA_CommerceCore"];
  const recent = [2, 1, 4, 6, 3, 1, 5, 2, 8, 4, 3, 2, 7, 1, 4, 5, 2, 3, 6, 4];
  const spread = [13, 15, 14, 13, 10, 9, 7, 5];
  const earlier = spread.flatMap((count, index) =>
    Array<number>(count - recent.filter(place => place === index + 1).length).fill(index + 1));
  const placements = [...recent, ...earlier];
  const nowOffset = 38 * 60_000;
  const games = placements.map((standing, index) => {
    const finishModes = ["finish", "finish-no-lp", "finish-double", "finish-change", "finish-incomplete", "finish-worst", "finish-still-playing", "recap-entry"];
    const recapMode = index === 0 && (mode ?? "").startsWith("recap-") ? mode : null;
    const finish = index === 0 && finishModes.includes(mode ?? "");
    const finishNoLp = finish && mode === "finish-no-lp";
    const finishDouble = finish && mode === "finish-double";
    const finishIncomplete = finish && mode === "finish-incomplete";
    const finishWorst = finish && mode === "finish-worst";
    const stillPlayingMode = index === 0 && (mode === "still-playing" || mode === "finish-still-playing");
    const recapDouble = recapMode === "recap-double";
    const double = finishDouble || recapDouble || (!recapMode && [1, 10].includes(index % 11)) || (recapMode != null && [1, 10].includes(index % 11));
    const placement = recapMode === "recap-gold" || recapMode === "recap-shops25" || recapMode === "recap-untracked" || recapMode === "recap-entry"
      ? 6
      : recapMode === "recap-unlucky"
        ? 5
        : recapMode === "recap-good"
          ? 1
          : recapDouble
            ? 2
            : stillPlayingMode ? 5 : finishNoLp ? 4 : finishDouble || finishIncomplete || finishWorst ? 2 : double ? Math.ceil(standing / 2) : standing;
    const level = recapMode === "recap-good" ? 9 : recapMode != null ? 8 : finishWorst ? 10 : placement <= 3 ? 9 : placement === 8 ? 7 : 8;
    const comp = recapMode != null ? 0 : index % traits.length;
    const recapUnits = recapMode === "recap-reroll" ? [
      { api_name: unitIds.Jax, stars: 3, items },
      { api_name: unitIds.Seraphine, stars: 3, items: [] },
      { api_name: unitIds.Garen, stars: 2, items: [] },
      { api_name: unitIds.Leona, stars: 1, items: [] },
      { api_name: unitIds.Malzahar, stars: 2, items: [] },
      { api_name: unitIds.Lux, stars: 3, items: [] },
      { api_name: unitIds.Ekko, stars: 2, items: [] },
      { api_name: unitIds.Nasus, stars: 3, items: [] },
    ] : [
      { api_name: unitIds.Ahri, stars: recapMode === "recap-unlucky" ? 1 : 2, items },
      { api_name: unitIds.Alune, stars: 2, items: [] },
      { api_name: unitIds.Garen, stars: 2, items: [] },
      { api_name: unitIds.Leona, stars: 2, items: [] },
      { api_name: unitIds.Malzahar, stars: 2, items: [] },
      { api_name: unitIds.Lux, stars: 2, items: [] },
      { api_name: unitIds.Ekko, stars: 2, items: [] },
      { api_name: unitIds.Seraphine, stars: 2, items: [] },
      ...(recapMode === "recap-good" ? [{ api_name: unitIds.Viego, stars: 2, items: [] }] : []),
    ];
    const fullLobby = previewNames.map((name, seat) => {
      const unitCount = finishWorst ? 13 : seat === 0 ? level : 7 + (seat % 4);
      const board = recapMode != null && seat === 0
        ? recapUnits
        : finishWorst
          ? Array.from({ length: 13 }, (_, unitIndex) => ({
              api_name: boardIds[(comp + seat * 3 + unitIndex) % boardIds.length],
              stars: unitIndex === 0 ? 4 : unitIndex === 1 ? 3 : unitIndex % 3 === 0 ? 1 : 2,
              items: seat === 0 ? items : unitIndex < 2 ? items : [],
            }))
          : previewBoard(comp + seat, items, unitCount);
      return {
        name: finishWorst && seat > 0 ? `ShadowbladeDemo${seat}#EUW` : name,
        placement: double ? ((placement - 1 + Math.floor(seat / 2)) % 4) + 1 : ((placement + seat - 1) % 8) + 1,
        // Newest-but-one game mimics a client-file lobby: only your level is known.
        level: finishWorst ? 10 : seat === 0 ? level : index === 2 ? null : 7 + (seat % 4),
        me: seat === 0,
        partner: double && seat === 1,
        ...(stillPlayingMode && ((double ? ((placement - 1 + Math.floor(seat / 2)) % 4) + 1 : ((placement + seat - 1) % 8) + 1) <= 2) ? { still_playing: true } : {}),
        units: board,
        traits: finishWorst
          ? [...traits, "DA_Marksman19", "DA_Juggernaut19", "DA_Trickshot19", "DA_Swiftstriker19"].map((api_name, tIndex) => ({ api_name, count: 2 + tIndex, style: tIndex === 0 ? 3 : tIndex < 3 ? 2 : 1 }))
          : [
              { api_name: traits[(comp + seat) % traits.length], count: 5 + ((comp + seat) % 4), style: seat % 3 === 0 ? 2 : 3 },
              { api_name: traits[(comp + seat + 1) % traits.length], count: 2, style: 1 },
            ],
        augments: [0, 1, 2].map(step => augments[(index + seat + step) % augments.length]),
      };
    }).sort((a, b) => a.placement - b.placement);
    const me = fullLobby.find(player => player.me)!;
    const lobby = finishIncomplete
      ? [
          { placement: 1, level: null, me: false, units: [], traits: [], augments: [] },
          { name: "Player 2#DEMO", placement: 3, level: 8, me: false, units: previewBoard(2, items, 7), traits: [], augments: [] },
          { name: "Player 3#DEMO", placement: 4, level: null, me: false, units: previewBoard(3, items, 6), traits: [], augments: [] },
          { name: "Player 5#DEMO", placement: 5, level: 7, me: false, units: [], traits: [], augments: [] },
          { name: "Player 7#DEMO", placement: 7, level: 6, me: false, units: previewBoard(5, items, 5), traits: [], augments: [] },
        ]
      : fullLobby;
    const lpDelta = finishNoLp || finishIncomplete ? null : (double ? [40, 18, -18, -40] : [48, 34, 22, 10, -12, -24, -36, -46])[placement - 1];
    const recapTrack = recapMode === "recap-untracked" ? null
      : recapMode === "recap-unlucky" ? makeRecapTrack("unlucky")
      : recapMode === "recap-shops25" ? makeRecapTrack("shops25")
      : recapMode === "recap-reroll" ? makeRecapTrack("reroll")
      : recapMode === "recap-good" ? makeRecapTrack("good")
      : recapMode === "recap-double" ? makeRecapTrack("double")
      : recapMode != null ? makeRecapTrack("gold")
      : (!double && index >= 2 && index <= 8 ? makeRecapTrack("usual", [8, 9, 10, 7, 11, 9, 9][index - 2]) : null);
    return {
      id: 9000 + index, at: now - nowOffset - index * 3600_000, ended_at: now - nowOffset - index * 3600_000,
      queue: double ? "double" : "ranked",
      placement, level: finishIncomplete ? null : level,
      duration: finishIncomplete ? null : 2052 - index % 11 * 49,
      lp_delta: lpDelta, set: 19,
      ...(finish ? { local: true } : {}),
      units: mode === "partial" ? [] : finishIncomplete ? previewBoard(0, items, 4) : recapMode != null ? recapUnits : me.units,
      traits: me.traits, augments: me.augments, lobby,
      ...(recapTrack ? { track: recapTrack } : {}),
    };
  });
  const latestLp = mode === "near-promotion" ? 44 : 41;
  const scores = [8, 16, -8, 14, 8, 17, -4, 17, 47, 36, 46, 94, 60, 93, 115, 124, 80, 112, 100, 148, 170, 147, 205, 200 + latestLp];
  // Prove the counted finish: the prior snapshot is Diamond IV 7 LP, so +34 lands on 41.
  if (mode === "finish" || mode === "finish-worst") scores[scores.length - 2] = 207;
  const rankedGames = games.filter(game => game.queue === "ranked");
  const lp = scores.map((score, index) => {
    const gameIndex = scores.length - index - 1;
    const ended = rankedGames[gameIndex].ended_at;
    const nextEnd = rankedGames[gameIndex - 1]?.ended_at ?? now;
    const delay = Math.min([10, 25, 45, 70, 90][index % 5], (nextEnd - ended) / 60_000 - 10);
    // One poll has no saved result. The following poll can capture two games.
    const at = index === 18 ? rankedGames[gameIndex + 1].ended_at + 52 * 60_000
      : index === 10 ? ended - 10 * 60_000
      : ended + delay * 60_000;
    return {
      at,
      tier: score < 200 ? "EMERALD" : "DIAMOND",
      division: score < 0 ? "III" : score < 100 ? "II" : score < 200 ? "I" : "IV",
      lp: (score + 100) % 100,
    };
  }).reverse();
  return {
    fetched_at: Math.floor(now / 1000) - 240,
    stale: false,
    set: 19,
    region: "EUW",
    source: hideRank ? null : "lolchess",
    matches_status: "ok",
    ...(mode === "stale-matches" ? {
      matches_source: "lolchess",
      matches_fetched_at: Math.floor(now / 1000) - 7200,
      matches_stale: true,
    } : {}),
    ...(hideRank ? { ranked: null, double_up: null, lp: [], games } : {
      ranked: { tier: "DIAMOND", division: "IV", lp: latestLp, games: 86, wins: 13, top4: 55, avg_place: 3.84, server_rank: 1784, server_percent: 1.103 },
      double_up: { tier: "PLATINUM", division: "I", lp: 55, games: 14, top4: 8, avg_place: 2.29 },
      // ?tft-dashboard=no-lp | one | short shows 0, 1 or 4 snapshots; finish* modes mark a new local game.
      lp: mode === "no-lp" ? [] : mode === "one" ? lp.slice(0, 1) : mode === "short" ? lp.slice(0, 4) : lp, games,
    }),
  };
}
