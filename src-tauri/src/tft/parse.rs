use super::model::*;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

const ACADEMY: &str = "https://tftacademy.com";
const META: &str = "https://www.metatft.com";
const HANDBOOK: &str = "https://tfthandbook.com";
const CASITA: &str = "https://lacasitadeltft.com";
const BAMBOO: &str = "https://bambootft.com/";
const ICONS: &str = "https://assets.tftacademy.com";

/// Riot's 12-bit Set 19 team planner codes. CommunityDragon's team planner
/// export still stops at Set 18, so this mirrors the Set 19 mapping the client
/// uses (verified against the TFT Handbook codes). `000` is an empty slot.
const TEAM_PLANNER_SET: u32 = 19;
const TEAM_PLANNER: &[(u16, &str)] = &[
    (1001, "Ahri"),
    (1002, "True Damage Akali"),
    (1004, "K/DA Akali"),
    (1005, "Alistar"),
    (1006, "Alune"),
    (1007, "Amumu"),
    (1008, "Annie"),
    (1009, "Aphelios"),
    (1010, "Ashe"),
    (1011, "Aurora"),
    (1012, "Bard"),
    (1013, "Baron Nashor"),
    (1014, "Braum"),
    (1015, "Briar"),
    (1016, "Camille"),
    (1018, "Draven"),
    (1019, "Dr. Mundo"),
    (1020, "Ekko"),
    (1021, "Elise"),
    (1022, "Evelynn"),
    (1023, "Ezreal"),
    (1024, "Galio"),
    (1025, "Garen"),
    (1026, "Gnar"),
    (1027, "Gragas"),
    (1028, "Gwen"),
    (1029, "Illaoi"),
    (1030, "Janna"),
    (1031, "Jax"),
    (1032, "Jhin"),
    (1033, "Jinx"),
    (1034, "Kai'Sa"),
    (1035, "Karthus"),
    (1036, "Katarina"),
    (1037, "Kayle"),
    (1038, "Kayn"),
    (1039, "Kennen"),
    (1040, "Kobuko"),
    (1041, "K'Sante"),
    (1042, "Leona"),
    (1043, "Lillia"),
    (1044, "Locke"),
    (1045, "Lucian"),
    (1046, "Lulu"),
    (1047, "Lux"),
    (1048, "Malzahar"),
    (1049, "Mel"),
    (1050, "Miss Fortune"),
    (1052, "Neeko"),
    (1053, "Nidalee"),
    (1054, "Nunu & Willump"),
    (1056, "Pyke"),
    (1057, "Qiyana"),
    (1058, "Rell"),
    (1059, "Renata Glasc"),
    (1060, "Renekton"),
    (1061, "Samira"),
    (1062, "Senna"),
    (1063, "Seraphine"),
    (1064, "Sett"),
    (1065, "Shyvana"),
    (1066, "Smeech"),
    (1068, "Sona"),
    (1069, "Swain"),
    (1070, "Syndra"),
    (1071, "Taliyah"),
    (1072, "Taric"),
    (1073, "Teemo"),
    (1074, "Thresh"),
    (1075, "Tibbers"),
    (1076, "Tristana"),
    (1077, "Twisted Fate"),
    (1078, "Varus"),
    (1079, "Vayne"),
    (1080, "Vi"),
    (1081, "Viego"),
    (1082, "Vladimir"),
    (1083, "Wukong"),
    (1084, "Xayah"),
    (1085, "Yasuo"),
    (1086, "Yone"),
    (1087, "Yorick"),
    (1088, "Yunara"),
    (1089, "Yuumi"),
    (1090, "Zac"),
    (1091, "Zeri"),
    (1092, "Ziggs"),
    (1093, "Zoe"),
    (1095, "Olaf"),
    (1096, "Rakan"),
    (1097, "Graves"),
    (1098, "Nasus"),
    (1099, "Mordekaiser"),
    (1103, "Lee Sin"),
];

fn text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn identifier(value: &Value) -> Option<&str> {
    text(value).filter(|id| {
        id.len() <= 160
            && id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    })
}

fn ids(value: &Value) -> impl Iterator<Item = &str> {
    list(value).iter().filter_map(identifier)
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn number<T: TryFrom<u64>>(value: &Value) -> Option<T> {
    value.as_u64().and_then(|n| T::try_from(n).ok())
}

fn nonempty<T>(rows: Vec<T>, label: &str) -> Result<Vec<T>, String> {
    if rows.is_empty() {
        Err(format!("{label} returned no usable rows"))
    } else {
        Ok(rows)
    }
}

const PREFIXES: &[&str] = &[
    "tft_item_", "tft_", "set19_", "da_", "augment-", "augment_", "trait-", "trait_",
    "artifact_", "radiant_", "item_",
];

fn plus_key(value: &str) -> String {
    value
        .chars()
        .filter_map(|character| {
            if character.is_ascii_alphanumeric() {
                Some(character.to_ascii_lowercase())
            } else if character == '+' {
                Some('+')
            } else {
                None
            }
        })
        .collect()
}

fn token_key(value: &str) -> String {
    let mut tokens: Vec<String> = value
        .split(|character: char| !character.is_ascii_alphanumeric())
        .filter(|token| !token.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();
    tokens.sort();
    tokens.concat()
}

fn with_plus(value: &str) -> String {
    value
        .to_ascii_lowercase()
        .replace("-plus-plus", "++")
        .replace("_plus_plus", "++")
        .replace(" plus plus", "++")
        .replace("-plus", "+")
        .replace("_plus", "+")
        .replace(" plus", "+")
}

fn strip_prefixes(value: &str) -> String {
    let mut text = value.to_ascii_lowercase();
    loop {
        let mut changed = false;
        for prefix in PREFIXES {
            if let Some(rest) = text.strip_prefix(prefix) {
                text = rest.to_owned();
                changed = true;
            }
        }
        if !changed {
            return text;
        }
    }
}

fn resolve_name(map: &BTreeMap<String, String>, raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    let stripped = strip_prefixes(raw);
    for candidate in [raw.to_owned(), with_plus(raw), stripped.clone(), with_plus(&stripped)] {
        for key in [plus_key(&candidate), token_key(&candidate)] {
            if let Some(id) = map.get(&key) {
                return Some(id.clone());
            }
        }
    }
    None
}

/// Riot keeps an item's old `TFT_Item_` id when it renames the item, and La Casita
/// publishes those ids. Names from CommunityDragon's `cdragon/tft/en_us.json`.
const RENAMED_ITEMS: [(&str, &str); 20] = [
    ("Artifact_NavoriFlickerblades", "Flickerblades"),
    ("Chalice", "Chalice of Power"),
    ("ForceOfNature", "Tactician's Crown"),
    ("FrozenHeart", "Protector's Vow"),
    ("GuardianAngel", "Edge of Night"),
    ("Leviathan", "Nashor's Tooth"),
    ("MadredsBloodrazor", "Giant Slayer"),
    ("NightHarvester", "Steadfast Heart"),
    ("PowerGauntlet", "Striker's Flail"),
    ("RapidFireCannon", "Red Buff"),
    ("RedBuff", "Sunfire Cape"),
    ("Redemption", "Spirit Visage"),
    ("RunaansHurricane", "Kraken's Fury"),
    ("SeraphsEmbrace", "Blue Buff"),
    ("SpectralGauntlet", "Evenshroud"),
    ("StatikkShiv", "Void Staff"),
    ("TacticiansRing", "Tactician's Cape"),
    ("TacticiansScepter", "Tactician's Shield"),
    ("TitanicHydra", "Zz'Rot Portal"),
    ("UnstableConcoction", "Hand Of Justice"),
];

fn renamed_item(id: &str) -> Option<&'static str> {
    RENAMED_ITEMS.iter().find(|(old, _)| *old == id).map(|(_, name)| *name)
}

#[derive(Default)]
pub(super) struct CatalogIndex {
    champions: BTreeMap<String, String>,
    items: BTreeMap<String, String>,
    augments: BTreeMap<String, String>,
    traits: BTreeMap<String, String>,
}

fn index_assets(map: &mut BTreeMap<String, String>, assets: &AssetMap) {
    for (api_name, asset) in assets {
        map.entry(plus_key(&asset.name)).or_insert_with(|| api_name.clone());
        map.entry(token_key(&asset.name)).or_insert_with(|| api_name.clone());
    }
}

impl CatalogIndex {
    pub(super) fn new(catalog: &Catalog) -> Self {
        let mut index = Self::default();
        index_assets(&mut index.champions, &catalog.assets.champions);
        for (api_name, asset) in &catalog.assets.items {
            if asset.icon_url.is_none() {
                continue;
            }
            index.items.entry(plus_key(&asset.name)).or_insert_with(|| api_name.clone());
            index.items.entry(token_key(&asset.name)).or_insert_with(|| api_name.clone());
        }
        index_assets(&mut index.augments, &catalog.assets.augments);
        index_assets(&mut index.traits, &catalog.assets.traits);
        for (key, api_name) in [
            ("akalikda", "DA_AkaliKDA19"),
            ("kdakali", "DA_AkaliKDA19"),
            ("akalitruedamage", "DA_Akali_TrueDamage19"),
            ("truedamageakali", "DA_Akali_TrueDamage19"),
            // Bamboo writes the True Damage Akali as "Akali (TD)".
            ("akalitd", "DA_Akali_TrueDamage19"),
            ("tdakali", "DA_Akali_TrueDamage19"),
            // Bamboo drops "& Willump" from Nunu's display name.
            ("nunu", "DA_Nunu19"),
            // Bamboo names the Beach Pop prop "Beach Pop Maracas"; the catalog calls it Maracas.
            ("beachpopmaracas", "TFT19_Maracas"),
        ] {
            if catalog.assets.champions.contains_key(api_name) {
                index.champions.insert(key.into(), api_name.into());
            }
        }
        if catalog.assets.augments.contains_key("DA_BlindBoxII") {
            index.augments.insert("blindboxiigolddavipaccessii".into(), "DA_BlindBoxII".into());
        }
        index
    }

    pub(super) fn champion(&self, raw: &str) -> Option<String> {
        resolve_name(&self.champions, raw)
    }

    pub(super) fn item(&self, raw: &str) -> Option<String> {
        let raw = raw.trim();
        if raw == "TFT4_Item_OrnnTheCollector" {
            return resolve_name(&self.items, "Gold Collector");
        }
        if let Some(name) = raw.strip_prefix("TFT_Item_").and_then(renamed_item) {
            return resolve_name(&self.items, name);
        }
        if let Some(id) = raw.strip_prefix("TFT5_Item_").and_then(|id| id.strip_suffix("Radiant")) {
            return resolve_name(&self.items, &format!("Radiant {}", renamed_item(id).unwrap_or(id)));
        }
        resolve_name(&self.items, raw)
    }

    pub(super) fn augment(&self, raw: &str) -> Option<String> {
        resolve_name(&self.augments, raw)
    }

    #[allow(dead_code)] // Kept for guide/trait names and mapping coverage tests.
    pub(super) fn trait_name(&self, raw: &str) -> Option<String> {
        resolve_name(&self.traits, raw)
    }
}

pub(super) fn team_planner_set(code: &str) -> Option<u32> {
    let code = code.trim();
    let split = code.find("TFTSet")?;
    code[split + "TFTSet".len()..].parse().ok()
}

pub(super) fn decode_team_planner(code: &str) -> Option<(u32, Vec<&'static str>)> {
    let code = code.trim();
    let split = code.find("TFTSet")?;
    let payload = &code[..split];
    if !payload.starts_with("02") || payload.len() != 32 {
        return None;
    }
    let set = code[split + "TFTSet".len()..].parse().ok()?;
    if set != TEAM_PLANNER_SET {
        return None;
    }
    let hex = payload.get(2..)?;
    let mut names = Vec::new();
    for chunk in hex.as_bytes().chunks_exact(3) {
        let text = std::str::from_utf8(chunk).ok()?;
        let id = u16::from_str_radix(text, 16).ok()?;
        if id == 0 {
            continue;
        }
        if let Some((_, name)) = TEAM_PLANNER.iter().find(|(code, _)| *code == id) {
            names.push(*name);
        }
    }
    Some((set, names))
}

/// Extracts the inline `ng-state` JSON document from a La Casita page.
pub(super) fn ng_state(html: &str) -> Result<Value, String> {
    let marker = html
        .find("id=\"ng-state\"")
        .ok_or("La Casita page has no ng-state data")?;
    let open = html[marker..]
        .find('>')
        .ok_or("La Casita ng-state tag is incomplete")?;
    let from = marker + open + 1;
    let end = html[from..]
        .find("</script>")
        .ok_or("La Casita ng-state script is incomplete")?;
    serde_json::from_str(&html[from..from + end])
        .map_err(|error| format!("Invalid La Casita ng-state JSON: {error}"))
}

fn auto_role(unit: &Unit, catalog: Option<&Catalog>) -> String {
    catalog
        .and_then(|catalog| catalog.assets.champion_cards.get(&unit.api_name))
        .and_then(|card| card.role.as_deref())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

/// Places units without a source position. Tanks and fighters take the front
/// row, carries the back corners, and everyone else fills the middle.
pub(crate) fn auto_place(units: &mut [Unit], main: Option<&str>, catalog: Option<&Catalog>) {
    const FRONT: [u8; 28] = [
        3, 2, 4, 1, 5, 0, 6, 10, 9, 11, 8, 12, 7, 13, 17, 16, 18, 15, 19, 14, 20, 24, 23, 25, 22,
        26, 21, 27,
    ];
    const CARRY: [u8; 28] = [
        21, 27, 14, 20, 22, 26, 15, 19, 23, 25, 16, 18, 24, 17, 7, 13, 0, 6, 8, 12, 1, 5, 9, 11,
        2, 4, 10, 3,
    ];
    const MIDDLE: [u8; 28] = [
        24, 23, 25, 17, 16, 18, 22, 26, 21, 27, 15, 19, 14, 20, 10, 9, 11, 8, 12, 7, 13, 3, 2, 4,
        1, 5, 0, 6,
    ];
    let mut occupied = [false; 28];
    for unit in units.iter() {
        if let Some(index) = unit.board_index.filter(|&index| index < 28) {
            occupied[index as usize] = true;
        }
    }
    let mut order: Vec<usize> = units
        .iter()
        .enumerate()
        .filter(|(_, unit)| unit.board_index.is_none())
        .map(|(index, _)| index)
        .collect();
    let rank = |unit: &Unit| -> u8 {
        if main.is_some_and(|main| main == unit.api_name) {
            return 0;
        }
        let role = auto_role(unit, catalog);
        if role.contains("marksman") || role.contains("caster") || role.contains("specialist") {
            1
        } else if role.contains("tank") || role.contains("fighter") {
            2
        } else {
            3
        }
    };
    order.sort_by_key(|&index| rank(&units[index]));
    for index in order {
        let unit = &units[index];
        let role = auto_role(unit, catalog);
        let preferred = if role.contains("tank") || role.contains("fighter") {
            FRONT
        } else if main.is_some_and(|main| main == unit.api_name)
            || role.contains("marksman")
            || role.contains("caster")
            || role.contains("specialist")
        {
            CARRY
        } else {
            MIDDLE
        };
        let cell = preferred
            .iter()
            .copied()
            .find(|&cell| !occupied[cell as usize])
            .unwrap_or_else(|| (0..28u8).find(|&cell| !occupied[cell as usize]).unwrap_or(0));
        occupied[cell as usize] = true;
        units[index].board_index = Some(cell);
    }
}

fn casita_page(state: &Value) -> Option<&Value> {
    state.get("casita-composition-page-v1")
}

/// The list's `mainChampionItems` are not that champion's items: on 39 of 82 live comps no
/// detail row holds them (hyper-pop-roll puts Blue Buff and Shojin on tank Taric). Only the
/// champion is trusted; the real items come from the comp page's `champions` rows.
fn casita_main(comp: &Value, index: Option<&CatalogIndex>) -> Option<String> {
    let main = &comp["mainChampion"];
    match index {
        Some(index) => index.champion(text(&main["displayName"]).or_else(|| text(&main["apiName"]))?),
        None => identifier(&main["apiName"]).map(str::to_owned),
    }
}

fn casita_list_units(comp: &Value, index: Option<&CatalogIndex>) -> Vec<Unit> {
    let mut units = Vec::new();
    let mut seen = BTreeSet::new();
    if let Some(api_name) = casita_main(comp, index) {
        seen.insert(api_name.clone());
        units.push(Unit { api_name, stars: None, items: Vec::new(), board_index: None });
    }
    let count = number::<usize>(&comp["unitCount"]).unwrap_or(8).max(1);
    for pair in list(&comp["searchUnits"]).chunks(2) {
        if units.len() >= count {
            break;
        }
        let name = pair.get(1).and_then(text).or_else(|| pair.first().and_then(text));
        let Some(api_name) = name.and_then(|name| index?.champion(name)) else {
            continue;
        };
        if seen.insert(api_name.clone()) {
            units.push(Unit { api_name, stars: None, items: Vec::new(), board_index: None });
        }
    }
    units
}

fn casita_detail_units(comp: &Value, index: Option<&CatalogIndex>) -> Vec<Unit> {
    casita_detail_units_counted(comp, index).0
}

fn casita_detail_units_counted(
    comp: &Value,
    index: Option<&CatalogIndex>,
) -> (Vec<Unit>, usize, usize) {
    let mut units: Vec<Unit> = Vec::new();
    let mut unresolved = 0usize;
    let mut duplicates = 0usize;
    for row in list(&comp["champions"]) {
        // When no matching catalog exists (e.g. older saved set), keep validated native ids.
        let Some(api_name) = (match index {
            Some(index) => text(&row["apiName"])
                .or_else(|| text(&row["displayName"]))
                .and_then(|raw| index.champion(raw)),
            None => identifier(&row["apiName"]).map(str::to_owned),
        }) else {
            unresolved += 1;
            continue;
        };
        let items: Vec<String> = list(&row["items"])
            .iter()
            .filter_map(|item| match index {
                Some(index) => index.item(text(item)?),
                None => identifier(item).map(str::to_owned),
            })
            .collect();
        // Double-trouble comps list a champion twice; the copy that holds the items wins.
        if let Some(prev) = units.iter_mut().find(|unit| unit.api_name == api_name) {
            duplicates += 1;
            if prev.items.is_empty() && !items.is_empty() {
                prev.items = items;
                prev.stars = number(&row["stars"]).filter(|&stars| stars > 0);
                prev.board_index = number(&row["boardIndex"]).filter(|&index| index < 28);
            }
            continue;
        }
        units.push(Unit {
            api_name,
            stars: number(&row["stars"]).filter(|&stars| stars > 0),
            items,
            board_index: number(&row["boardIndex"]).filter(|&index| index < 28),
        });
    }
    (units, unresolved, duplicates)
}

fn casita_early_units(comp: &Value, index: Option<&CatalogIndex>) -> Vec<Unit> {
    list(&comp["earlyUnits"])
        .iter()
        .filter_map(|row| {
            let champion = &row["champion"];
            let api_name = index?.champion(
                text(&champion["apiName"]).or_else(|| text(&champion["displayName"]))?,
            )?;
            Some(Unit {
                api_name,
                stars: number(&champion["stars"]).filter(|&stars| stars > 0),
                items: list(&row["items"])
                    .iter()
                    .filter_map(|item| index?.item(text(item)?))
                    .collect(),
                board_index: None,
            })
        })
        .collect()
}

fn casita_alt_builds(comp: &Value, index: Option<&CatalogIndex>) -> Vec<Unit> {
    list(&comp["alternativeBuilds"])
        .iter()
        .filter_map(|row| {
            let champion = &row["champion"];
            let api_name = index?.champion(
                text(&champion["apiName"]).or_else(|| text(&champion["displayName"]))?,
            )?;
            Some(Unit {
                api_name,
                stars: number(&champion["stars"]).filter(|&stars| stars > 0),
                items: list(&row["items"])
                    .iter()
                    .filter_map(|item| index?.item(text(item)?))
                    .collect(),
                board_index: None,
            })
        })
        .collect()
}

fn casita_augments(comp: &Value, index: Option<&CatalogIndex>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    ["augments", "mainChampionAugments"]
        .into_iter()
        .flat_map(|key| list(&comp[key]))
        .filter_map(|augment| index?.augment(text(augment)?))
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

fn casita_guide_traits(
    guide: Option<&Value>,
    index: Option<&CatalogIndex>,
    catalog: Option<&Catalog>,
) -> Vec<Trait> {
    let (Some(guide), Some(index)) = (guide, index) else {
        return Vec::new();
    };
    let mut seen = BTreeSet::new();
    list(&guide["traits"])
        .iter()
        .filter(|row| row["isActive"].as_bool() != Some(false))
        .filter_map(|row| {
            let count = number::<u32>(&row["count"]).filter(|&count| count > 0)?;
            let api_name = index
                .trait_name(text(&row["name"])?)
                .or_else(|| index.trait_name(text(&row["traitId"])?))?;
            let breakpoints: Vec<u32> = list(&row["breakpoints"]).iter().filter_map(number).collect();
            let level = if breakpoints.is_empty() {
                catalog?
                    .trait_breakpoints
                    .get(&api_name)?
                    .iter()
                    .filter(|&&threshold| u32::from(threshold) <= count)
                    .count()
            } else {
                breakpoints.iter().filter(|&&threshold| threshold <= count).count()
            };
            (level > 0).then(|| Trait {
                api_name,
                level: level as u8,
                count: Some(count),
            })
        })
        .filter(|row| seen.insert(row.api_name.clone()))
        .collect()
}

fn casita_comp(
    comp: &Value,
    tier: &str,
    set: Option<u32>,
    index: Option<&CatalogIndex>,
    catalog: Option<&Catalog>,
    detail: bool,
    guide: Option<&Value>,
) -> Option<Comp> {
    let slug = identifier(&comp["slug"])?;
    let mut units = if detail {
        // Detail payloads missing `champions` must not fall back to the sparse list
        // roster and overwrite a richer saved board.
        let units = casita_detail_units(comp, index);
        if units.is_empty() {
            return None;
        }
        units
    } else {
        casita_list_units(comp, index)
    };
    if units.is_empty() {
        return None;
    }
    let named = casita_main(comp, index);
    let main_champion = named.clone()
        .or_else(|| units.first().map(|unit| unit.api_name.clone()));
    auto_place(&mut units, main_champion.as_deref(), catalog);
    let traits = {
        let guide_traits = casita_guide_traits(guide, index, catalog);
        if guide_traits.is_empty() {
            catalog.map_or_else(Vec::new, |catalog| board_traits(&units, catalog))
        } else {
            guide_traits
        }
    };
    Some(Comp {
        id: format!("lacasita:{slug}"),
        name: text(&comp["name"])?.into(),
        tier: Some(tier.into()),
        source: Source::LaCasita,
        source_url: format!(
            "{CASITA}/en/tierlist/comps/{}/{slug}",
            set.unwrap_or(19)
        ),
        set,
        units,
        traits,
        augments: casita_augments(comp, index),
        stage_tips: Vec::new(),
        style: text(&comp["playstyle"]).map(str::to_owned),
        difficulty: text(&comp["difficulty"]).map(str::to_owned),
        main_champion,
        guide_carries: Some(named.into_iter().collect()),
        guide_tank: None,
        early_units: detail.then(|| casita_early_units(comp, index)).unwrap_or_default(),
        carousel: Vec::new(),
        alt_builds: detail.then(|| casita_alt_builds(comp, index)).unwrap_or_default(),
        variant_group: text(&comp["variantGroupId"]).map(str::to_owned),
        variant_order: number(&comp["variantOrder"]),
        description: None,
        found_at: None,
        change: None,
        itemizations: BTreeMap::new(),
        special_items: Vec::new(),
        variations: Vec::new(),
    })
}

pub(super) fn casita_list_unit_counts(state: &Value) -> (Option<u32>, BTreeMap<String, usize>) {
    let Some(page) = casita_page(state) else {
        return (None, BTreeMap::new());
    };
    let set = number::<u32>(&page["setId"]);
    let mut counts = BTreeMap::new();
    for row in list(&page["tiers"]) {
        for comp in row.get(1).map(list).unwrap_or(&[]) {
            if let (Some(slug), Some(count)) = (
                identifier(&comp["slug"]),
                number::<usize>(&comp["unitCount"]).filter(|&n| n > 0),
            ) {
                counts.insert(slug.to_owned(), count);
            }
        }
    }
    (set, counts)
}

pub(super) fn casita_detail_counts(
    state: &Value,
    slug: &str,
    expected_set: Option<u32>,
    catalog: Option<&Catalog>,
) -> (Option<usize>, usize, usize) {
    let Some(page) = casita_page(state) else {
        return (None, 0, 0);
    };
    let set = number::<u32>(&page["setId"]);
    let catalog = catalog.filter(|catalog| {
        set.is_none_or(|have| catalog.assets.set == have)
            && expected_set.is_none_or(|want| catalog.assets.set == want)
    });
    let index = catalog.map(CatalogIndex::new);
    for row in list(&page["tiers"]) {
        for comp in row.get(1).map(list).unwrap_or(&[]) {
            if identifier(&comp["slug"]) == Some(slug) {
                let declared = number::<usize>(&comp["unitCount"]).filter(|&n| n > 0);
                let (_, unresolved, duplicates) =
                    casita_detail_units_counted(comp, index.as_ref());
                return (declared, unresolved, duplicates);
            }
        }
    }
    (None, 0, 0)
}

pub(super) fn casita_comps(state: &Value, catalog: Option<&Catalog>) -> Result<Vec<Comp>, String> {
    let page = casita_page(state).ok_or("La Casita comps missing the composition page")?;
    let set = number::<u32>(&page["setId"]);
    if let (Some(set), Some(catalog)) = (set, catalog) {
        if set != catalog.assets.set {
            return Err(format!(
                "La Casita set mismatch: expected set {}, got set {set}",
                catalog.assets.set
            ));
        }
    }
    let index = catalog.map(CatalogIndex::new);
    let mut comps = Vec::new();
    for row in list(&page["tiers"]) {
        let Some(tier) = text(row.get(0).unwrap_or(&Value::Null)) else {
            continue;
        };
        for comp in row.get(1).map(list).unwrap_or(&[]) {
            if let Some(comp) = casita_comp(comp, tier, set, index.as_ref(), catalog, false, None) {
                comps.push(comp);
            }
        }
    }
    nonempty(comps, "La Casita comps")
}

pub(super) fn casita_detail(
    state: &Value,
    slug: &str,
    catalog: Option<&Catalog>,
) -> Result<Comp, String> {
    casita_detail_for_set(state, slug, catalog.map(|catalog| catalog.assets.set), catalog)
}

pub(super) fn casita_detail_for_set(
    state: &Value,
    slug: &str,
    expected_set: Option<u32>,
    catalog: Option<&Catalog>,
) -> Result<Comp, String> {
    let page = casita_page(state).ok_or("La Casita detail missing the composition page")?;
    let set = number::<u32>(&page["setId"]);
    if let (Some(want), Some(have)) = (expected_set, set) {
        if have != want {
            return Err(format!(
                "La Casita set mismatch: expected set {want}, got set {have}"
            ));
        }
    }
    let catalog = catalog.filter(|catalog| {
        set.is_none_or(|have| catalog.assets.set == have)
            && expected_set.is_none_or(|want| catalog.assets.set == want)
    });
    let index = catalog.map(CatalogIndex::new);
    let guide = page.get("selectedGuideMetadata");
    for row in list(&page["tiers"]) {
        let Some(tier) = text(row.get(0).unwrap_or(&Value::Null)) else {
            continue;
        };
        for comp in row.get(1).map(list).unwrap_or(&[]) {
            if identifier(&comp["slug"]).is_some_and(|candidate| candidate == slug) {
                return casita_comp(comp, tier, set, index.as_ref(), catalog, true, guide)
                    .ok_or_else(|| format!("La Casita detail for {slug} is missing champions"));
            }
        }
    }
    Err(format!("La Casita comp {slug} was not found"))
}

fn airtable_text(value: &Value) -> Option<&str> {
    value.as_array().and_then(|rows| rows.first()).and_then(text).or_else(|| text(value))
}

fn airtable_item(fields: &Value, champion: u8, slot: u8) -> Option<&str> {
    let key = format!("Item Name (from C{champion} Item {slot})");
    airtable_text(fields.get(key.as_str())?)
}

fn handbook_tier(value: Option<&str>) -> Option<String> {
    match value? {
        tier @ ("S" | "A" | "B" | "C" | "D") => Some(tier.into()),
        _ => Some("X".into()),
    }
}

pub(super) fn handbook_comps(data: &Value, catalog: Option<&Catalog>) -> Result<Vec<Comp>, String> {
    let index = catalog
        .map(CatalogIndex::new)
        .ok_or("TFT Handbook comps need TFTAcademy assets")?;
    let rows = data.as_array().ok_or("TFT Handbook comps are not records")?;
    let mut comps = Vec::new();
    let mut skipped_unsupported_set = 0usize;
    for row in rows {
        let id = text(&row["id"]).filter(|id| valid_id(id));
        let fields = &row["fields"];
        let Some(name) = text(&fields["Comp Name"]) else {
            continue;
        };
        let Some(id) = id else {
            continue;
        };
        let Some(code) = text(&fields["Team Planner Code"]) else {
            continue;
        };
        let Some((set, names)) = decode_team_planner(code) else {
            if team_planner_set(code).is_some_and(|set| set != TEAM_PLANNER_SET) {
                skipped_unsupported_set += 1;
            }
            continue;
        };
        if catalog.is_some_and(|catalog| catalog.assets.set != set) {
            skipped_unsupported_set += 1;
            continue;
        }
        let mut seen = BTreeSet::new();
        let mut units: Vec<Unit> = names
            .into_iter()
            .filter_map(|name| index.champion(name))
            .filter(|api_name| seen.insert(api_name.clone()))
            .map(|api_name| Unit { api_name, stars: None, items: Vec::new(), board_index: None })
            .collect();
        if units.is_empty() {
            continue;
        }
        for champion in 1..=3u8 {
            let key = format!("Champ Name (from Champion {champion})");
            let Some(api_name) = airtable_text(fields.get(key.as_str()).unwrap_or(&Value::Null))
                .and_then(|name| index.champion(name))
            else {
                continue;
            };
            let Some(unit) = units.iter_mut().find(|unit| unit.api_name == api_name) else {
                continue;
            };
            for slot in 1..=3u8 {
                if let Some(item) = airtable_item(fields, champion, slot).and_then(|name| index.item(name)) {
                    if !unit.items.contains(&item) {
                        unit.items.push(item);
                    }
                }
            }
        }
        let featured = &fields["Champ Name (from Featured Champion)"];
        let carries: Vec<_> = featured.as_array().map(Vec::as_slice)
            .unwrap_or_else(|| std::slice::from_ref(featured))
            .iter().filter_map(text).filter_map(|name| index.champion(name)).collect();
        let main_champion = carries.first().cloned()
            .or_else(|| units.first().map(|unit| unit.api_name.clone()));
        auto_place(&mut units, main_champion.as_deref(), catalog);
        comps.push(Comp {
            id: format!("tfthandbook:{id}"),
            name: name.into(),
            tier: handbook_tier(text(&fields["Comp Tier"])),
            source: Source::TftHandbook,
            source_url: text(&fields["href"]).map(str::to_owned).unwrap_or_else(|| HANDBOOK.into()),
            set: Some(set),
            traits: catalog.map_or_else(Vec::new, |catalog| board_traits(&units, catalog)),
            units,
            augments: Vec::new(),
            stage_tips: Vec::new(),
            style: None,
            difficulty: None,
            main_champion,
            guide_carries: Some(carries),
            guide_tank: None,
            early_units: Vec::new(),
            carousel: Vec::new(),
            alt_builds: Vec::new(),
            variant_group: None,
            variant_order: None,
            description: None,
            found_at: None,
            change: None,
            itemizations: BTreeMap::new(),
            special_items: Vec::new(),
            variations: Vec::new(),
        });
    }
    if skipped_unsupported_set > 0 {
        eprintln!("TFT Handbook: skipped {skipped_unsupported_set} comps with unsupported team planner set");
        if comps.is_empty() {
            return Err(format!(
                "TFT Handbook set mismatch: skipped {skipped_unsupported_set} comps with unsupported set"
            ));
        }
    }
    nonempty(comps, "TFT Handbook comps")
}

/// Extracts the inline `<script id="data" type="application/json">` document from a Bamboo page.
pub(super) fn bamboo_data(html: &str) -> Result<Value, String> {
    let marker = html.find("id=\"data\"").ok_or("Bamboo page has no inline data")?;
    let open = html[marker..].find('>').ok_or("Bamboo data tag is incomplete")?;
    let from = marker + open + 1;
    let end = html[from..].find("</script>").ok_or("Bamboo data script is incomplete")?;
    serde_json::from_str(&html[from..from + end])
        .map_err(|error| format!("Invalid Bamboo inline JSON: {error}"))
}

fn bamboo_slug(name: &str) -> String {
    name.chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn bamboo_tier(raw: &str) -> Option<String> {
    match raw {
        "S" | "A" | "B" | "C" => Some(raw.into()),
        "H" | "X" => Some("X".into()),
        _ => None,
    }
}

fn bamboo_champion(entry: &Value, index: &CatalogIndex, skipped: &mut usize) -> Option<String> {
    match text(&entry[0]).and_then(|name| index.champion(name)) {
        Some(api_name) => Some(api_name),
        None => {
            *skipped += 1;
            None
        }
    }
}

fn bamboo_items(rows: &Value, index: &CatalogIndex, skipped: &mut usize) -> Vec<String> {
    let mut items = Vec::new();
    for entry in list(rows) {
        if entry.is_null() {
            continue;
        }
        match text(&entry[0]).and_then(|name| index.item(name)) {
            Some(api_name) => items.push(api_name),
            None => *skipped += 1,
        }
    }
    items
}

fn dedup_items(items: Vec<String>) -> Vec<String> {
    let mut seen = BTreeSet::new();
    items.into_iter().filter(|id| seen.insert(id.clone())).collect()
}

fn bamboo_itemization(entry: &Value, index: &CatalogIndex, skipped: &mut usize) -> UnitItemization {
    UnitItemization {
        best: bamboo_items(&entry["bis"], index, skipped),
        alt: dedup_items(bamboo_items(&entry["alt"], index, skipped)),
        radiant: dedup_items(bamboo_items(&entry["rad"], index, skipped)),
        artifact: dedup_items(bamboo_items(&entry["art"], index, skipped)),
        emblem: dedup_items(bamboo_items(&entry["emb"], index, skipped)),
    }
}

fn bamboo_champion_items(
    data: &Value,
    index: &CatalogIndex,
    skipped: &mut usize,
) -> BTreeMap<String, BambooChampionItems> {
    let mut items = BTreeMap::new();
    for key in ["items1", "items2", "items3", "items4", "items5"] {
        for entry in list(&data[key]) {
            if entry.is_null() || entry["hero"].as_bool() == Some(true) {
                continue;
            }
            let Some(name) = entry.get("u").and_then(|unit| unit.get(0)).and_then(text) else {
                *skipped += 1;
                continue;
            };
            let Some(api_name) = index.champion(name) else {
                *skipped += 1;
                continue;
            };
            let role = text(&entry["role"]).unwrap_or_default().to_owned();
            let mut itemization = bamboo_itemization(entry, index, skipped);
            itemization.alt.retain(|id| !itemization.best.contains(id));
            items.entry(api_name).or_insert(BambooChampionItems { role, items: itemization });
        }
    }
    items
}

/// The final board from `xv[i].b`: real row/column positions, items and stars.
fn bamboo_board(board: &Value, index: &CatalogIndex, skipped: &mut usize) -> Vec<Unit> {
    let mut units = Vec::new();
    let mut seen = BTreeSet::new();
    let mut used = [false; 28];
    let mut displaced = Vec::new();
    for entry in list(board) {
        let name = entry
            .get("u")
            .and_then(|unit| unit.get(0))
            .and_then(text)
            .or_else(|| text(&entry["s"]));
        let Some(name) = name else { continue };
        let Some(api_name) = index.champion(name) else {
            *skipped += 1;
            continue;
        };
        if !seen.insert(api_name.clone()) {
            continue;
        }
        // r is the front-to-back row (front at the top), q the column; board index is r*7+q.
        let mut board_index = number::<u8>(&entry["r"])
            .filter(|&row| row < 4)
            .zip(number::<u8>(&entry["q"]).filter(|&column| column < 7))
            .map(|(row, column)| row * 7 + column);
        if let Some(cell) = board_index {
            if used[cell as usize] {
                displaced.push(units.len());
                board_index = None;
            }
            used[cell as usize] = true;
        }
        let items = bamboo_items(&entry["i"], index, skipped);
        let stars = number::<u8>(&entry["st"]).filter(|&stars| stars > 0);
        units.push(Unit { api_name, stars, items, board_index });
    }
    // Moved only after every claimed hex is known, so a later unit keeps its real spot.
    for (unit, cell) in displaced.into_iter().zip((0..28u8).filter(|&cell| !used[cell as usize])) {
        units[unit].board_index = Some(cell);
    }
    units
}

/// The team-planner roster, used only when the real board is missing.
fn bamboo_roster_units(comp: &Value, index: &CatalogIndex, skipped: &mut usize) -> Vec<Unit> {
    let mut units = Vec::new();
    let mut seen = BTreeSet::new();
    let mut push = |api_name: String, units: &mut Vec<Unit>| {
        if seen.insert(api_name.clone()) {
            units.push(Unit { api_name, stars: None, items: Vec::new(), board_index: None });
        }
    };
    if let Some(code) = text(&comp["tc"]) {
        if let Some((_, names)) = decode_team_planner(code) {
            for unit_name in names {
                match index.champion(unit_name) {
                    Some(api_name) => push(api_name, &mut units),
                    None => *skipped += 1,
                }
            }
        } else if team_planner_set(code).is_some_and(|set| set != TEAM_PLANNER_SET) {
            // Leave native `un` units eligible when the planner code uses an unsupported set.
            *skipped += 1;
            eprintln!("Bamboo: planner code uses unsupported set; trying native units");
        }
    }
    if units.is_empty() {
        for entry in list(&comp["un"]) {
            if let Some(api_name) = bamboo_champion(entry, index, skipped) {
                push(api_name, &mut units);
            }
        }
    }
    units
}

fn is_unit_tuple(value: &Value) -> bool {
    value
        .as_array()
        .and_then(|entries| entries.first())
        .and_then(text)
        .is_some()
}

fn collapsed_whitespace(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn bamboo_variations(variations: &Value, index: &CatalogIndex, skipped: &mut usize) -> Vec<BambooVariation> {
    let rows: Vec<&Value> = match variations {
        Value::Array(entries) => entries.iter().collect(),
        Value::Object(_) => vec![variations],
        _ => Vec::new(),
    };
    rows.into_iter()
        .filter_map(|variation| {
            let mut removed = Vec::new();
            let mut removed_flags = Vec::new();
            let mut added = Vec::new();
            let mut incomplete = false;
            bamboo_variation_removed(&variation["o"], index, &mut removed, &mut removed_flags, &mut incomplete);
            bamboo_variation_add(&variation["n"], index, &mut added, &mut incomplete);
            if incomplete {
                *skipped += 1;
                return None;
            }
            Some(BambooVariation {
                level: text(&variation["l"]).map(str::to_owned),
                title: text(&variation["t"]).unwrap_or_default().to_owned(),
                removed,
                removed_flags,
                added,
                note: text(&variation["note"]).map(collapsed_whitespace).unwrap_or_default(),
            })
        })
        .collect()
}

fn bamboo_variation_removed(
    value: &Value,
    index: &CatalogIndex,
    out: &mut Vec<String>,
    flags: &mut Vec<String>,
    incomplete: &mut bool,
) {
    if let Some(flag) = value.get("x").and_then(text) {
        flags.push(flag.to_owned());
        return;
    }
    if let Some(name) = value.as_str() {
        match index.champion(name) {
            Some(api_name) => out.push(api_name),
            None => *incomplete = true,
        }
        return;
    }
    if is_unit_tuple(value) {
        if let Some(name) = value.as_array().and_then(|entries| entries.first()).and_then(text) {
            match index.champion(name) {
                Some(api_name) => out.push(api_name),
                None => *incomplete = true,
            }
        }
        return;
    }
    if !value.is_null() && !value.is_array() {
        *incomplete = true;
    }
    for entry in list(value) {
        // Removed entries are unit tuples; flags such as {"x":"+2"} carry no unit.
        if let Some(flag) = entry.get("x").and_then(text) {
            flags.push(flag.to_owned());
            continue;
        }
        if let Some(name) = entry.as_array().and_then(|entries| entries.first()).and_then(text) {
            match index.champion(name) {
                Some(api_name) => out.push(api_name),
                None => *incomplete = true,
            }
        } else {
            *incomplete = true;
        }
    }
}

fn bamboo_variation_add(
    value: &Value,
    index: &CatalogIndex,
    out: &mut Vec<BambooVariationAdd>,
    incomplete: &mut bool,
) {
    if value.is_null() {
        return;
    }
    // `[name, sprite, cost]` - a unit to add. A bare tuple is one addition; an
    // array of arrays is a list of additions.
    if is_unit_tuple(value) {
        if let Some(name) = value.as_array().and_then(|entries| entries.first()).and_then(text) {
            match index.champion(name) {
                Some(api_name) => out.push(BambooVariationAdd::Unit { api_name }),
                None => *incomplete = true,
            }
        }
        return;
    }
    if let Some(entries) = value.as_array() {
        for entry in entries {
            bamboo_variation_add(entry, index, out, incomplete);
        }
        return;
    }
    // `{e: [emblem, kind, sprite], tn}` - resolved as an item here; Smeech unlock
    // variations read it as a unit with that trait.
    if let Some(emblem) = value.get("e") {
        let name = emblem.get(0).and_then(text).or_else(|| text(emblem));
        match name.and_then(|name| index.item(name)) {
            Some(api_name) => out.push(BambooVariationAdd::Emblem {
                api_name,
                trait_name: text(&value["tn"]).map(str::to_owned),
            }),
            None => *incomplete = true,
        }
        return;
    }
    // `{x: "+1" | "Free unlock"}` - a free-unit flag.
    if let Some(flag) = value.get("x").and_then(text) {
        out.push(BambooVariationAdd::Flag { value: flag.to_owned() });
        return;
    }
    // `{a: [...]}` - one of these additions, kept together as a choice.
    if let Some(nested) = value.get("a") {
        let mut options = Vec::new();
        for entry in list(nested) {
            bamboo_variation_add(entry, index, &mut options, incomplete);
        }
        if options.is_empty() {
            *incomplete = true;
        } else {
            out.push(BambooVariationAdd::Choice { options });
        }
        return;
    }
    // A shape we don't know may change the board, so the note can't be trusted.
    *incomplete = true;
}

fn bamboo_declared_set(data: &Value) -> Option<u32> {
    if let Some(set) = number::<u32>(&data["set"]).filter(|&set| set > 0) {
        return Some(set);
    }
    if let Some(set) = text(&data["set"])
        .and_then(|value| value.strip_prefix("TFTSet").or(Some(value)))
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|&set| set > 0)
    {
        return Some(set);
    }
    let sets: BTreeSet<u32> = list(&data["comps"])
        .iter()
        .filter_map(|comp| text(&comp["tc"]).and_then(team_planner_set))
        .collect();
    (sets.len() == 1).then(|| *sets.iter().next().unwrap())
}

fn bamboo_comp(
    comp: &Value,
    xv: Option<&Value>,
    payload_set: Option<u32>,
    index: &CatalogIndex,
    catalog: &Catalog,
    skipped: &mut usize,
) -> Option<Comp> {
    let name = text(&comp["n"])?.to_owned();
    let tier = bamboo_tier(text(&comp["t"])?)?;
    let tc_set = text(&comp["tc"]).and_then(team_planner_set);
    if let Some(code_set) = tc_set.filter(|&set| set != catalog.assets.set) {
        *skipped += 1;
        eprintln!("Bamboo: skipped {name} with mismatched team planner set {code_set}");
        return None;
    }
    let set = tc_set.or(payload_set);

    let main = bamboo_champion(&comp["c"], index, skipped);
    let k2 = bamboo_champion(&comp["k2"], index, skipped);
    let tk = bamboo_champion(&comp["tk"], index, skipped);

    // Per-carry itemization (alt/radiant/artifact/emblem) from it/k2/tk.
    let main_entry = list(&comp["it"]).first();
    let k2_entry = list(&comp["k2"][3]).first();
    let tk_entry = list(&comp["tk"][3]).first();
    let mut itemizations = BTreeMap::new();
    for (api, entry) in [(main.as_deref(), main_entry), (k2.as_deref(), k2_entry), (tk.as_deref(), tk_entry)] {
        let (Some(api), Some(entry)) = (api, entry) else {
            continue;
        };
        itemizations.insert(api.to_owned(), bamboo_itemization(entry, index, skipped));
    }

    // The final board: `xv[i].b` when present, else the team-planner roster auto-placed.
    let mut units = Vec::new();
    if let Some(xv) = xv {
        let board = xv.get("b").filter(|board| !list(board).is_empty());
        if let Some(board) = board {
            units = bamboo_board(board, index, skipped);
        }
        if units.is_empty() {
            // Existing xv with an empty or unusable board still falls back to the unplaced roster.
            *skipped += 1;
        }
    }
    if units.is_empty() {
        units = bamboo_roster_units(comp, index, skipped);
        if units.is_empty() {
            return None;
        }
        // Without the real board, the carry, second carry and tank hold the BIS items.
        for (api, entry) in [(main.as_deref(), main_entry), (k2.as_deref(), k2_entry), (tk.as_deref(), tk_entry)] {
            let (Some(api), Some(entry)) = (api, entry) else {
                continue;
            };
            if let Some(unit) = units.iter_mut().find(|unit| unit.api_name == api) {
                unit.items = bamboo_items(&entry["bis"], index, skipped);
            }
        }
        if xv.is_none() {
            auto_place(&mut units, main.as_deref(), Some(catalog));
        }
    }

    let main_champion = main.clone().or_else(|| units.first().map(|unit| unit.api_name.clone()));
    let carries: Vec<String> = [main.clone(), k2.clone()].into_iter().flatten().collect();
    let traits = board_traits(&units, catalog);

    let augments: Vec<String> = ["a", "xa"]
        .into_iter()
        .flat_map(|key| list(&comp[key]))
        .filter_map(|entry| match text(&entry[0]).and_then(|name| index.augment(name)) {
            Some(api_name) => Some(api_name),
            None => {
                *skipped += 1;
                None
            }
        })
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();

    let special_items: Vec<SpecialItem> = list(&comp["sp"])
        .iter()
        .filter_map(|entry| {
            let kind = text(&entry[1])?.to_owned();
            match text(&entry[0]).and_then(|name| index.item(name)) {
                Some(api_name) => Some(SpecialItem { api_name, kind }),
                None => {
                    *skipped += 1;
                    None
                }
            }
        })
        .collect();

    let variations = xv
        .and_then(|xv| xv.get("v"))
        .map(|variations| bamboo_variations(variations, index, skipped))
        .unwrap_or_default();

    Some(Comp {
        id: format!("bamboo:{}", bamboo_slug(&name)),
        name,
        tier: Some(tier),
        source: Source::Bamboo,
        source_url: BAMBOO.into(),
        set,
        units,
        traits,
        augments,
        stage_tips: Vec::new(),
        style: None,
        difficulty: None,
        main_champion,
        guide_carries: Some(carries),
        guide_tank: tk,
        early_units: Vec::new(),
        carousel: Vec::new(),
        alt_builds: Vec::new(),
        variant_group: None,
        variant_order: None,
        description: None,
        found_at: text(&comp["upd"]).map(str::to_owned),
        change: None,
        itemizations,
        special_items,
        variations,
    })
}

fn bracketed_id(name: &str) -> Option<&str> {
    let open = name.rfind('[')?;
    let close = name.rfind(']')?;
    (open < close).then(|| name[open + 1..close].trim()).filter(|id| !id.is_empty())
}

fn bamboo_tips(
    tips: &Value,
    index: &CatalogIndex,
    catalog: &Catalog,
    skipped: &mut usize,
) -> Vec<BambooTip> {
    list(tips)
        .iter()
        .filter_map(|tip| {
            let category = text(&tip[0])?.to_owned();
            let text_tip = text(&tip[1])?.to_owned();
            let date = text(&tip[5])?.to_owned();
            let subject_name = text(&tip[3]);
            let subject_label = subject_name.map(str::to_owned);
            let kind = match text(&tip[4]) {
                Some("c") => Some(TipKind::Unit),
                Some("a") => Some(TipKind::Augment),
                Some("i") => Some(TipKind::Item),
                Some("t") => Some(TipKind::Trait),
                _ => None,
            };
            let resolved = kind.and_then(|kind| {
                let resolved = subject_name.and_then(|name| match kind {
                    TipKind::Unit => index.champion(name),
                    TipKind::Item => index.item(name),
                    TipKind::Trait => index.trait_name(name),
                    // Augment names sometimes carry their api id in brackets.
                    TipKind::Augment => index
                        .augment(name)
                        .or_else(|| {
                            bracketed_id(name)
                                .filter(|id| catalog.assets.augments.contains_key(*id))
                                .map(str::to_owned)
                        }),
                });
                if resolved.is_none() {
                    *skipped += 1;
                }
                resolved
            });
            // Keep explicit subject ids on kindless tips so encounter hosts still match.
            let subject = resolved.or_else(|| {
                (kind.is_none()).then(|| identifier(&tip[3])).flatten().map(str::to_owned)
            });
            Some(BambooTip { category, text: text_tip, subject, subject_label, kind, date })
        })
        .collect()
}

pub(super) fn bamboo(
    data: &Value,
    catalog: &Catalog,
) -> Result<(Vec<Comp>, Vec<BambooTip>, BTreeMap<String, BambooChampionItems>), String> {
    let payload_set = bamboo_declared_set(data);
    if let Some(set) = payload_set {
        if set != catalog.assets.set {
            return Err(format!(
                "Bamboo set mismatch: expected set {}, got set {set}",
                catalog.assets.set
            ));
        }
    }
    let index = CatalogIndex::new(catalog);
    let mut skipped = 0usize;
    let comps: Vec<Comp> = list(&data["comps"])
        .iter()
        .enumerate()
        .filter_map(|(position, row)| {
            let xv = data["xv"].get(position.to_string());
            bamboo_comp(row, xv, payload_set, &index, catalog, &mut skipped)
        })
        .collect();
    let tips = bamboo_tips(&data["tips"], &index, catalog, &mut skipped);
    let champion_items = bamboo_champion_items(data, &index, &mut skipped);
    if skipped > 0 {
        eprintln!(
            "Bamboo: skipped {skipped} unresolvable names across {} comps, {} tips and {} champion lists",
            comps.len(),
            tips.len(),
            champion_items.len()
        );
    }
    nonempty(comps, "Bamboo comps").map(|comps| (comps, tips, champion_items))
}

pub(super) fn experimental_comps(data: &Value) -> Result<Vec<Comp>, String> {
    let rows = data
        .as_array()
        .ok_or_else(|| "Experimental comps payload is not a JSON array".to_string())?;
    let mut comps = Vec::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        match serde_json::from_value::<Comp>(row.clone()) {
            // The scout writes this file; never let it label rows as another provider.
            Ok(comp) => comps.push(Comp { source: Source::Experimental, change: None, ..comp }),
            Err(error) => {
                eprintln!("Skipping invalid experimental comp at index {index}: {error}");
            }
        }
    }
    Ok(comps)
}

pub(super) fn academy_set(champions: &Value) -> Result<u32, String> {
    // The unqualified champions endpoint defaults to the live set and labels each row.
    list(&champions["champions"])
        .iter()
        .find_map(|row| number(&row["set"]).filter(|&set| set > 0))
        .ok_or_else(|| "TFTAcademy champions did not identify the live set".into())
}

fn asset_map(rows: &[Value], directory: &str) -> AssetMap {
    rows.iter()
        .filter_map(|row| {
            let api_name = identifier(&row["apiName"])?;
            let augment = directory == "augments";
            Some((
                api_name.into(),
                Asset {
                    name: text(&row["name"])?.into(),
                    icon_url: (!directory.is_empty())
                        .then(|| format!("{ICONS}/{directory}/{api_name}.webp")),
                    description: clip(&row["description"], 2000),
                    tier: augment.then(|| number(&row["tier"])).flatten(),
                    composition: ids(&row["composition"]).take(3).map(str::to_owned).collect(),
                    stats: row["stats"]
                        .as_object()
                        .filter(|_| directory == "items")
                        .into_iter()
                        .flatten()
                        .filter_map(|(key, _)| Some((key.clone(), stat_num(&row["stats"], key)?)))
                        .collect(),
                    effects: lines(&row["effects"]),
                    rules: lines(&row["rules"]),
                },
            ))
        })
        .collect()
}

pub(super) fn catalog(
    set: u32,
    champions: &Value,
    items: &Value,
    augments: &Value,
    wisps: &Value,
    traits: &Value,
) -> Result<Catalog, String> {
    let champions = list(&champions["champions"]);
    let items = list(&items["items"]);
    let augments = list(&augments["augments"]);
    let traits = list(&traits["traits"]);
    let assets = Assets {
        set,
        champions: asset_map(champions, "champions/champion_icons"),
        items: asset_map(items, "items"),
        augments: asset_map(augments, "augments"),
        wisps: asset_map(list(&wisps["wisps"]), ""),
        traits: asset_map(traits, "traits"),
        champion_costs: champions
            .iter()
            .filter_map(|row| Some((identifier(&row["apiName"])?.into(), number(&row["cost"])?)))
            .collect(),
        trait_colors: traits
            .iter()
            .filter_map(|row| {
                Some((
                    identifier(&row["apiName"])?.into(),
                    list(&row["colors"]).iter().filter_map(number).collect(),
                ))
            })
            .collect(),
        champion_cards: champions
            .iter()
            .filter_map(|row| Some((identifier(&row["apiName"])?.into(), champion_card(row))))
            .collect(),
    };
    if assets.champions.is_empty()
        || assets.items.is_empty()
        || assets.augments.is_empty()
        || assets.traits.is_empty()
        || !wisps["wisps"].is_array()
    {
        return Err("TFTAcademy returned an incomplete asset catalog".into());
    }

    let champion_traits = champions
        .iter()
        .filter_map(|row| {
            let api_name = identifier(&row["apiName"])?;
            let traits = row["traitContributions"]
                .as_object()?
                .iter()
                .filter_map(|(id, count)| Some((id.clone(), number(count)?)))
                .collect();
            Some((api_name.into(), traits))
        })
        .collect();
    let trait_breakpoints = traits
        .iter()
        .filter_map(|row| {
            let api_name = identifier(&row["apiName"])?;
            Some((
                api_name.into(),
                list(&row["breakpoints"])
                    .iter()
                    .filter_map(number)
                    .collect(),
            ))
        })
        .collect();
    let item_traits = items
        .iter()
        .filter_map(|row| {
            Some((
                identifier(&row["apiName"])?.into(),
                identifier(&row["trait"])?.into(),
            ))
        })
        .collect();
    let augment_tiers = augments
        .iter()
        .filter_map(|row| Some((identifier(&row["apiName"])?.into(), number(&row["tier"])?)))
        .collect();
    let legends = augments
        .iter()
        .filter_map(|row| {
            let id = identifier(&row["apiName"])?;
            is_legend(id, row, None).then(|| id.to_ascii_lowercase())
        })
        .collect();

    Ok(Catalog {
        assets,
        champion_traits,
        trait_breakpoints,
        item_traits,
        augment_tiers,
        legends,
        component_ids: std::sync::OnceLock::new(),
    })
}

fn clip(value: &Value, max_chars: usize) -> Option<String> {
    let text = text(value)?;
    let clipped: String = text.chars().take(max_chars).collect();
    let clipped = clipped.trim().to_owned();
    (!clipped.is_empty()).then_some(clipped)
}

fn lines(value: &Value) -> Vec<String> {
    list(value).iter().take(12).filter_map(|line| clip(line, 400)).collect()
}

fn stat_num(stats: &Value, key: &str) -> Option<f32> {
    let number = stats.get(key)?.as_f64().filter(|number| number.is_finite())?;
    (0.0..=100_000.0).contains(&number).then_some(number as f32)
}

fn champion_stats(stats: &Value) -> Option<ChampionStats> {
    if !stats.is_object() {
        return None;
    }
    let range = stat_num(stats, "range").filter(|range| (0.0..=30.0).contains(range));
    let parsed = ChampionStats {
        hp: stat_num(stats, "hp"),
        ad: stat_num(stats, "ad"),
        armor: stat_num(stats, "ar"),
        mr: stat_num(stats, "mr"),
        attack_speed: stat_num(stats, "as"),
        range: range.map(|range| range.round() as u8),
    };
    (parsed != ChampionStats::default()).then_some(parsed)
}

fn mana_stat(stats: &Value, key: &str) -> Option<u16> {
    stats[key]
        .as_f64()
        .filter(|mana| mana.is_finite() && (0.0..=10_000.0).contains(mana))
        .map(|mana| mana.round() as u16)
}

// Some rated augments have a different API name in TFTAcademy's assets.
pub(super) fn augment_fallbacks(lookup: &Value) -> AssetMap {
    list(&lookup["augments"]).iter().take(1000).filter_map(|row| {
        let id = identifier(&row["apiName"])?;
        let name = text(&row["name"]).filter(|s| s.len() <= 120 && !s.chars().any(char::is_control))?;
        let tier = match text(&row["rarity"])? {
            "Silver" => 1,
            "Gold" => 2,
            "Prismatic" => 3,
            _ => return None,
        };
        let icon_url = identifier(&row["icon"]).map(|icon| {
            format!("https://cdn.metatft.com/file/metatft/augments/{}.png", icon.to_ascii_lowercase())
        });
        Some((id.into(), Asset {
            name: name.into(), icon_url, tier: Some(tier), description: augment_description(row),
            composition: vec![], stats: BTreeMap::new(), effects: vec![], rules: vec![],
        }))
    }).collect()
}

// Only substitute constant values. A varying curve needs live game state.
fn augment_description(row: &Value) -> Option<String> {
    let mut parts = text(&row["desc"])?.split("<TFTCurveTable ");
    let mut out = parts.next()?.to_owned();
    for part in parts {
        let (tag, rest) = part.split_once("/>")?;
        let key = tag.split_once("row=\"")?.1.split_once('"')?.0;
        let values = row["curveValues"][key].as_array()?;
        let value = values.first()?[1].as_f64()?;
        if value.abs() > 100_000. || values.iter().any(|pair| pair[1].as_f64() != Some(value)) {
            return None;
        }
        let number = match tag.split_once("format=\"").and_then(|(_, s)| s.split_once('"')) {
            Some(("percent", _)) => value * 100.,
            Some(("percentMinusOne", _)) => (value - 1.) * 100.,
            Some(("invertedPercent", _)) => (1. - value) * 100.,
            Some(_) => return None,
            None => value,
        };
        out.push_str(&((number * 100.).round() / 100.).to_string());
        if tag.contains("format=") {
            out.push('%');
        }
        out.push_str(rest);
        if out.len() > 2000 { return None; }
    }
    (out.len() <= 2000).then_some(out)
}

pub(super) fn unlocks(lookup: &Value) -> Result<BTreeMap<String, String>, String> {
    let mut rows = BTreeMap::new();
    for unit in list(&lookup["units"]) {
        let Some(condition) = unit["unlock"]["manual_conditions"].as_str() else { continue };
        let Some(id) = identifier(&unit["apiName"]) else { continue };
        if condition.len() > 320 || condition.trim().is_empty()
            || condition.contains(['<', '>']) || condition.chars().any(char::is_control)
        {
            continue;
        }
        if rows.insert(id.to_owned(), condition.trim().to_owned()).is_some() {
            return Err("Duplicate TFT unlock".into());
        }
    }
    if rows.is_empty() {
        return Err("No TFT unlocks found".into());
    }
    Ok(rows)
}

fn unlock_text(row: &Value) -> Option<String> {
    ["unlockCondition", "unlock", "unlockText"]
        .iter()
        .find_map(|key| clip(&row[key], 400))
}

fn champion_card(row: &Value) -> ChampionCard {
    let ability_name = clip(&row["abilityName"], 80);
    let ability = clip(&row["ability"], 2000);
    let ability_icon = (ability_name.is_some() || ability.is_some())
        .then(|| identifier(&row["apiName"]))
        .flatten()
        .map(|id| format!("{ICONS}/champions/champion_abilities/{id}.webp"));
    ChampionCard {
        role: clip(&row["role"], 80),
        ability_name,
        ability,
        ability_icon,
        mana: mana_stat(&row["stats"], "mana"),
        mana_start: mana_stat(&row["stats"], "manaStart"),
        unlock: unlock_text(row),
        recommended: ids(&row["recommendedItems"]).take(12).map(str::to_owned).collect(),
        stats: champion_stats(&row["stats"]),
    }
}

fn academy_units(value: &Value) -> Vec<Unit> {
    list(value)
        .iter()
        .filter_map(|unit| {
            Some(Unit {
                api_name: identifier(&unit["apiName"])?.into(),
                // TFTAcademy's editor defaults every unedited unit to stars: 1.
                stars: number(&unit["stars"]).filter(|&stars| stars >= 2),
                items: ids(&unit["items"]).map(str::to_owned).collect(),
                board_index: number(&unit["boardIndex"]),
            })
        })
        .collect()
}

pub(super) fn academy_comps(data: &Value, catalog: Option<&Catalog>) -> Result<Vec<Comp>, String> {
    academy_comps_with_saved(data, catalog, None)
}

pub(super) fn academy_comps_with_saved(
    data: &Value,
    catalog: Option<&Catalog>,
    saved: Option<&[Comp]>,
) -> Result<Vec<Comp>, String> {
    let comps = list(&data["guides"])
        .iter()
        .filter_map(|row| {
            let slug = identifier(&row["compSlug"])?;
            let id = format!("tftacademy:{slug}");
            let set = number(&row["set"]);
            let catalog = catalog.filter(|catalog| Some(catalog.assets.set) == set);
            let units = academy_units(&row["finalComp"]);
            if units.is_empty() {
                // Keep a previously saved row for the same set and slug instead of dropping it.
                return saved.and_then(|rows| {
                    rows.iter()
                        .find(|comp| comp.id == id && comp.set == set && !comp.units.is_empty())
                        .cloned()
                });
            }
            let stage_tips = list(&row["tips"])
                .iter()
                .filter_map(|tip| {
                    Some(StageTip {
                        stage: text(&tip["stage"])?.into(),
                        tip: tip["tip"].as_str().filter(|tip| !tip.trim().is_empty())?.into(),
                    })
                })
                .collect();
            let mut seen = BTreeSet::new();
            let augments = ["augments", "overlayAugments"]
                .into_iter()
                .flat_map(|key| list(&row[key]))
                .filter(|row| row["disabled"].as_bool() != Some(true))
                .filter_map(|row| identifier(&row["apiName"]))
                .filter(|id| seen.insert(*id))
                .map(str::to_owned)
                .collect();
            Some(Comp {
                id,
                name: text(&row["title"])?.into(),
                tier: text(&row["tier"]).map(str::to_owned),
                source: Source::TftAcademy,
                source_url: format!("{ACADEMY}/tierlist/comps/{slug}"),
                set,
                traits: catalog.map_or_else(Vec::new, |catalog| board_traits(&units, catalog)),
                units,
                augments,
                stage_tips,
                style: text(&row["style"]).map(str::to_owned),
                difficulty: text(&row["difficulty"]).map(str::to_owned),
                guide_carries: None,
                guide_tank: None,
                main_champion: identifier(&row["mainChampion"]["apiName"]).map(str::to_owned),
                early_units: academy_units(&row["earlyComp"]),
                carousel: list(&row["carousel"])
                    .iter()
                    .filter_map(|item| identifier(&item["apiName"]).map(str::to_owned))
                    .collect(),
                alt_builds: academy_units(&row["altBuilds"]),
                variant_group: None,
                variant_order: None,
                // The site shows this field as "General Tips".
                description: clip(&row["augmentsTip"], 2000),
                found_at: None,
                change: None,
                itemizations: BTreeMap::new(),
                special_items: Vec::new(),
                variations: Vec::new(),
            })
        })
        .collect();
    nonempty(comps, "TFTAcademy comps")
}

fn board_traits(units: &[Unit], catalog: &Catalog) -> Vec<Trait> {
    let mut counts = BTreeMap::<_, u32>::new();
    let mut seen = BTreeSet::new();
    for unit in units.iter().filter(|unit| seen.insert(&unit.api_name)) {
        if let Some(traits) = catalog.champion_traits.get(&unit.api_name) {
            for (id, count) in traits {
                *counts.entry(id).or_default() += u32::from(*count);
            }
        }
        for trait_id in unit
            .items
            .iter()
            .filter_map(|item| catalog.item_traits.get(item))
        {
            *counts.entry(trait_id).or_default() += 1;
        }
    }
    counts
        .into_iter()
        .filter_map(|(id, count)| {
            let level = catalog
                .trait_breakpoints
                .get(id)?
                .iter()
                .filter(|&&threshold| u32::from(threshold) <= count)
                .count();
            (level > 0).then(|| Trait {
                api_name: id.clone(),
                level: level as u8,
                count: Some(count),
            })
        })
        .collect()
}

fn csv(value: &Value) -> impl Iterator<Item = &str> {
    value
        .as_str()
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
}

pub(super) fn meta_augments_valid(data: &Value, augments: &Value) -> bool {
    let data_cluster = data["cluster_id"].as_u64();
    data_cluster.is_some()
        && augments["cluster_id"].as_u64() == data_cluster
        && augments["tft_set"] == data["tft_set"]
        && augments["results"]
            .as_object()
            .is_some_and(|map| !map.is_empty())
}

pub(super) fn meta_comps(
    data: &Value,
    augment_data: Option<&Value>,
    catalog: Option<&Catalog>,
) -> Result<Vec<Comp>, String> {
    let set = text(&data["tft_set"])
        .and_then(|set| set.strip_prefix("TFTSet"))
        .and_then(|set| set.parse().ok());
    let catalog = catalog.filter(|catalog| Some(catalog.assets.set) == set);
    let augment_data = augment_data.filter(|augments| meta_augments_valid(data, augments));
    let rows = data
        .pointer("/results/data/cluster_details")
        .and_then(Value::as_object)
        .ok_or("MetaTFT comps missing cluster details")?;
    let comps = rows
        .iter()
        .filter_map(|(cluster, row)| {
            cluster.parse::<u64>().ok()?;
            let name = list(&row["name"])
                .iter()
                .filter_map(|part| {
                    let id = identifier(&part["name"])?;
                    let asset = catalog.and_then(|catalog| {
                        catalog
                            .assets
                            .champions
                            .get(id)
                            .or_else(|| catalog.assets.traits.get(id))
                            .or_else(|| catalog.assets.augments.get(id))
                    });
                    Some(asset.map_or(id, |asset| asset.name.as_str()))
                })
                .collect::<Vec<_>>()
                .join(" ");
            let name = if name.is_empty() {
                text(&row["name_string"])?.into()
            } else {
                name
            };
            let stars = ids(&row["stars"]).collect::<BTreeSet<_>>();
            let four_stars = ids(&row["stars_4"]).collect::<BTreeSet<_>>();
            let units = csv(&row["units_string"])
                .map(|id| {
                    let items = list(&row["builds"])
                        .iter()
                        .filter(|build| identifier(&build["unit"]) == Some(id))
                        .map(|build| {
                            ids(&build["buildName"])
                                .map(str::to_owned)
                                .collect::<Vec<_>>()
                        })
                        .find(|items| !items.is_empty())
                        .unwrap_or_default();
                    let stars = if four_stars.contains(id) {
                        Some(4)
                    } else if stars.contains(id) {
                        Some(3)
                    } else {
                        None
                    };
                    Unit {
                        api_name: id.into(),
                        stars,
                        items,
                        board_index: None,
                    }
                })
                .collect();
            let traits = csv(&row["traits_string"])
                .filter_map(|part| {
                    let (id, level) = part.rsplit_once('_')?;
                    let level: u8 = level.parse().ok()?;
                    (level > 0).then(|| Trait {
                        api_name: id.into(),
                        level,
                        count: None,
                    })
                })
                .collect();
            // MetaTFT's site uses these thresholds with its selected average placement.
            let tier = row["overall"]["avg"].as_f64().map(|avg| {
                match avg {
                    p if p < 4.25 => "S",
                    p if p < 4.5 => "A",
                    p if p < 4.75 => "B",
                    p if p < 5.0 => "C",
                    _ => "D",
                }
                .into()
            });
            let augments = list(&row["top_augments"])
                .iter()
                .filter_map(|row| identifier(&row["aug"]));
            let recommendations = augment_data.into_iter().flat_map(|data| {
                list(&data["results"][cluster.as_str()]["augments"])
                    .iter()
                    .filter_map(|row| identifier(&row["id"]))
            });
            let carries: Vec<_> = list(&row["name"])
                .iter()
                .filter(|part| part["type"] == "unit")
                .filter_map(|part| identifier(&part["name"]).map(str::to_owned))
                .collect();
            Some(Comp {
                id: format!("metatft:{cluster}"),
                name,
                tier,
                source: Source::MetaTft,
                source_url: format!("{META}/comps#row_{cluster}"),
                set,
                units,
                traits,
                augments: augments
                    .chain(recommendations)
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .map(str::to_owned)
                    .collect(),
                stage_tips: Vec::new(),
                style: text(&row["levelling"]).map(str::to_owned),
                difficulty: None,
                main_champion: carries.first().cloned(),
                guide_carries: Some(carries),
                guide_tank: None,
                early_units: Vec::new(),
                carousel: Vec::new(),
                alt_builds: Vec::new(),
                variant_group: None,
                variant_order: None,
                description: None,
                found_at: None,
                change: None,
                itemizations: BTreeMap::new(),
                special_items: Vec::new(),
                variations: Vec::new(),
            })
        })
        .collect();
    nonempty(comps, "MetaTFT comps")
}

/// Maps MetaTFT's 1-indexed bottom-to-top hex cell (`cell_1`..=`cell_28`)
/// to our 0-indexed front-to-back board index (`0`..=`27`):
/// `m = (n - 1) / 7`, `g = (n - 1) % 7 + 1`, `27 - ((1 + m) * 7 - g) == (3 - m) * 7 + (n - 1) % 7`.
pub(super) fn meta_cell_to_board_index(cell: &str) -> Option<u8> {
    let n: u8 = cell.strip_prefix("cell_")?.parse().ok()?;
    if !(1..=28).contains(&n) {
        return None;
    }
    let zero = n - 1;
    Some((3 - zero / 7) * 7 + zero % 7)
}

pub(super) fn meta_positions(
    detail: &Value,
    units: &[Unit],
    catalog: Option<&Catalog>,
) -> BTreeMap<String, u8> {
    let Some(units_pos) = detail
        .pointer("/results/positioning/units")
        .and_then(Value::as_object)
    else {
        return BTreeMap::new();
    };
    let build_rank: BTreeMap<&str, usize> = list(&detail["results"]["builds"])
        .iter()
        .filter_map(|row| identifier(&row["unit"]))
        .enumerate()
        .fold(BTreeMap::new(), |mut map, (index, id)| {
            map.entry(id).or_insert(index);
            map
        });
    let mut order: Vec<usize> = (0..units.len()).collect();
    order.sort_by_key(|&idx| {
        let unit = &units[idx];
        let build = build_rank.get(unit.api_name.as_str()).copied();
        let has_items = !unit.items.is_empty();
        let cost = catalog
            .and_then(|cat| cat.assets.champion_costs.get(&unit.api_name).copied())
            .unwrap_or(0);
        (
            build.is_none(),
            build.unwrap_or(usize::MAX),
            !has_items,
            std::cmp::Reverse(cost),
            idx,
        )
    });
    let mut occupied = [false; 28];
    let mut placed = BTreeMap::new();
    for idx in order {
        let api_name = &units[idx].api_name;
        let Some(entry) = units_pos.get(api_name) else {
            continue;
        };
        let mut candidates: Vec<(u64, u8)> = list(&entry["positions"])
            .iter()
            .filter_map(|row| {
                let board_index = meta_cell_to_board_index(row["cell"].as_str()?)?;
                let count = row["count"].as_u64().unwrap_or(0);
                Some((count, board_index))
            })
            .collect();
        candidates.sort_by(|a, b| b.0.cmp(&a.0));
        if let Some((_, board_index)) = candidates
            .into_iter()
            .find(|&(_, index)| !occupied[index as usize])
        {
            occupied[board_index as usize] = true;
            placed.insert(api_name.clone(), board_index);
        }
    }
    placed
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 160
        && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn unit_list(value: &Value) -> Vec<String> {
    value
        .as_str()
        .unwrap_or_default()
        .split('&')
        .map(str::trim)
        .filter(|id| valid_id(id))
        .map(str::to_owned)
        .collect()
}

fn level_number(value: &Value) -> Option<u8> {
    value
        .as_u64()
        .and_then(|level| u8::try_from(level).ok())
        .or_else(|| text(value)?.parse().ok())
}

/// Best board at levels 8, 9 and 10. Share comes from `final_levels` (players who
/// end the game at that level). The board and its average placement come from the
/// most-played row in `options`. Units added at 9 and 10 are those missing from
/// the level 8 board.
pub(super) fn meta_level_boards(detail: &Value) -> Vec<LevelBoard> {
    let results = &detail["results"];
    let finals = list(&results["final_levels"]);
    let total: f64 = finals.iter().filter_map(|row| row["count"].as_f64()).sum();
    let options = results["options"].as_object();
    let mut base = BTreeSet::new();
    let mut boards = Vec::new();
    for level in [8u8, 9, 10] {
        let key = level.to_string();
        let rows = options
            .and_then(|options| options.get(&key))
            .map(list)
            .unwrap_or(&[]);
        let Some(best) = rows.iter().max_by(|left, right| {
            let count = |row: &&Value| row["count"].as_f64().unwrap_or(0.0);
            count(left).total_cmp(&count(right))
        }) else {
            continue;
        };
        let units = unit_list(&best["units_list"]);
        if units.is_empty() {
            continue;
        }
        let played = finals.iter().find(|row| level_number(&row["level"]) == Some(level));
        let count = played.and_then(|row| row["count"].as_f64()).unwrap_or(0.0);
        let avg = best["avg"]
            .as_f64()
            .or_else(|| played.and_then(|row| row["avg"].as_f64()))
            .filter(|avg| avg.is_finite())
            .unwrap_or(0.0) as f32;
        let added = if level == 8 {
            base = units.iter().cloned().collect();
            Vec::new()
        } else {
            units.iter().filter(|id| !base.contains(*id)).cloned().collect()
        };
        boards.push(LevelBoard {
            level,
            avg,
            share: if total > 0.0 { (count / total) as f32 } else { 0.0 },
            units,
            added,
        });
    }
    boards
}

/// Most common level at each stage-round in `results.levels`. Repeated levels are dropped.
/// The first step at level 8 or higher is the roll point.
pub(super) fn meta_level_curve(detail: &Value) -> Vec<LevelStep> {
    let mut best: BTreeMap<(u8, u8), (u64, u8)> = BTreeMap::new();
    for row in list(&detail["results"]["levels"]) {
        let Some(stage) = level_number(&row["stage"]) else { continue };
        let Some(round) = level_number(&row["round"]) else { continue };
        let Some(level) = level_number(&row["level"]) else { continue };
        if !(2..=6).contains(&stage) || !(1..=10).contains(&level) {
            continue;
        }
        let count = row["count"].as_u64().unwrap_or(0);
        best.entry((stage, round))
            .and_modify(|slot| { if count > slot.0 { *slot = (count, level); } })
            .or_insert((count, level));
    }
    let mut last = None;
    let steps: Vec<(u8, u8, u8)> = best
        .into_iter()
        .filter_map(|((stage, round), (_, level))| {
            if last == Some(level) { return None; }
            last = Some(level);
            Some((stage, round, level))
        })
        .take(6)
        .collect();
    let roll = steps.iter().find(|(_, _, level)| *level >= 8).map(|(_, _, level)| *level);
    steps.into_iter().map(|(stage, round, level)| LevelStep {
        label: format!("{stage}-{round}"),
        roll: roll == Some(level),
        level,
    }).collect()
}

/// Same main carry, then the comp whose board shares the most units.
/// Needs at least half of the smaller board and three units, so a shared carry alone does not match.
pub(super) fn best_meta_cluster<'a>(main: Option<&str>, units: &[&str], comps: &'a [Comp]) -> Option<&'a str> {
    let wanted: BTreeSet<&str> = units.iter().copied().collect();
    if wanted.is_empty() {
        return None;
    }
    comps
        .iter()
        .filter(|comp| main.is_none_or(|main| comp.main_champion.as_deref() == Some(main)))
        .filter_map(|comp| {
            let theirs: BTreeSet<&str> = comp.units.iter().map(|unit| unit.api_name.as_str()).collect();
            let shared = wanted.intersection(&theirs).count();
            let smaller = wanted.len().min(theirs.len());
            (shared >= 3 && shared * 2 >= smaller).then_some((shared, comp))
        })
        .max_by_key(|(shared, comp)| (*shared, std::cmp::Reverse(comp.id.as_str())))
        .and_then(|(_, comp)| comp.id.strip_prefix("metatft:"))
}

fn legend_label(value: &Value) -> bool {
    text(value).is_some_and(|text| text.eq_ignore_ascii_case("Legend"))
}

fn is_legend(id: &str, row: &Value, legends: Option<&BTreeSet<String>>) -> bool {
    let id = id.to_ascii_lowercase();
    id.starts_with("tft9_legend_augment_")
        || legend_label(&row["rarity"])
        || legend_label(&row["tier"])
        || legend_label(&row["augmenttier"])
        || legends.is_some_and(|legends| legends.contains(&id))
}

fn rating(id: &str, tier: &str, provider: Source, source_url: &str) -> AugmentRating {
    AugmentRating {
        augment_api_name: id.into(),
        provider,
        source_url: source_url.into(),
        tier: Some(tier.into()),
        avg_placement: None,
        pick_rate: None,
    }
}

fn latest<'a, K: Ord>(
    rows: &'a [Value],
    group: impl Fn(&'a Value) -> Option<K>,
) -> BTreeMap<K, &'a Value> {
    let mut latest = BTreeMap::<_, &Value>::new();
    for row in rows {
        if let Some(key) = group(row) {
            if row["tier"].is_object()
                && latest
                    .get(&key)
                    .is_none_or(|prior| text(&prior["updated"]) < text(&row["updated"]))
            {
                latest.insert(key, row);
            }
        }
    }
    latest
}

fn tiers(row: &Value) -> impl Iterator<Item = (&str, &str)> {
    row["tier"]
        .as_object()
        .into_iter()
        .flatten()
        .flat_map(|(tier, rows)| ids(rows).map(move |id| (tier.as_str(), id)))
}

pub(super) fn academy_ratings(
    data: &Value,
    legends: Option<&BTreeSet<String>>,
) -> Result<Vec<AugmentRating>, String> {
    let groups = latest(list(&data["augments_tierlists"]), |row| {
        (row["stage"].as_str() == Some("All"))
            .then(|| number::<u8>(&row["augmenttier"]))
            .flatten()
    });
    let rows = groups
        .into_values()
        .flat_map(|row| {
            tiers(row)
                .filter(|(_, id)| !is_legend(id, row, legends))
                .map(|(tier, id)| {
                    rating(
                        id,
                        tier,
                        Source::TftAcademy,
                        "https://tftacademy.com/tierlist/augments",
                    )
                })
        })
        .collect();
    nonempty(rows, "TFTAcademy augment tiers")
}

pub(super) fn academy_items(data: &Value) -> Result<Vec<ItemTier>, String> {
    let groups = latest(list(&data["items_tierlists"]), |row| text(&row["type"]));
    let rows = groups
        .into_iter()
        .flat_map(|(category, row)| {
            tiers(row).map(move |(tier, id)| ItemTier {
                item_api_name: id.into(),
                category: category.into(),
                tier: tier.into(),
                provider: Source::TftAcademy,
                source_url: format!("{ACADEMY}/tierlist/items"),
            })
        })
        .collect();
    nonempty(rows, "TFTAcademy item tiers")
}

pub(super) fn meta_ratings(
    data: &Value,
    legends: Option<&BTreeSet<String>>,
) -> Result<Vec<AugmentRating>, String> {
    let tiers = list(&data["content"]["content"]["tierList"]);
    let rows = tiers
        .iter()
        .filter_map(|row| Some((text(&row["label"])?, list(&row["content"]))))
        .flat_map(|(tier, rows)| {
            rows.iter().filter_map(move |row| {
                let id = identifier(&row["id"])?;
                (row["type"].as_str() == Some("augment") && !is_legend(id, row, legends)).then(
                    || {
                        rating(
                            id,
                            tier,
                            Source::MetaTft,
                            "https://www.metatft.com/augments",
                        )
                    },
                )
            })
        })
        .collect();
    nonempty(rows, "MetaTFT augment tiers")
}

pub(super) fn handbook_ratings(
    data: &Value,
    catalog: &Catalog,
) -> Result<Vec<AugmentRating>, String> {
    let mut indexed = BTreeMap::new();
    for (id, asset) in &catalog.assets.augments {
        if let Some(rarity) = catalog.augment_tiers.get(id) {
            let key = (*rarity, asset.name.to_lowercase());
            indexed
                .entry(key)
                .and_modify(|id| *id = None)
                .or_insert(Some(id.as_str()));
        }
    }
    let mut seen = BTreeSet::new();
    let rows = list(data)
        .iter()
        .filter_map(|row| {
            let fields = &row["fields"];
            let rarity = match fields["Name"].as_str()? {
                "S Tier Silver Augments" => 1,
                "S Tier Gold Augments" => 2,
                "S Tier Prismatic Augments" => 3,
                _ => return None,
            };
            Some((rarity, list(&fields["Augment Name (from S Tier Augments)"])))
        })
        .flat_map(|(rarity, rows)| {
            rows.iter()
                .filter_map(move |row| Some((rarity, text(row)?.to_lowercase())))
        })
        .filter_map(|key| {
            let id = indexed.get(&key).copied().flatten()?;
            (!is_legend(id, &Value::Null, Some(&catalog.legends)) && seen.insert(id)).then(|| {
                rating(
                    id,
                    "S",
                    Source::TftHandbook,
                    &format!("{HANDBOOK}/augments"),
                )
            })
        })
        .collect();
    nonempty(rows, "TFT Handbook augment tiers")
}
