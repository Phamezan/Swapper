use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub(crate) enum Source {
    #[serde(rename = "TFTAcademy", alias = "tftacademy")]
    TftAcademy,
    #[serde(rename = "La Casita", alias = "lacasita")]
    LaCasita,
    #[serde(rename = "MetaTFT", alias = "metatft")]
    MetaTft,
    #[serde(rename = "TFT Handbook", alias = "tfthandbook")]
    TftHandbook,
    #[serde(rename = "Experimental", alias = "experimental")]
    Experimental,
    #[serde(rename = "Bamboo", alias = "bamboo")]
    Bamboo,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Comp {
    pub id: String,
    pub name: String,
    pub tier: Option<String>,
    pub source: Source,
    pub source_url: String,
    pub set: Option<u32>,
    pub units: Vec<Unit>,
    #[serde(default)]
    pub traits: Vec<Trait>,
    #[serde(default)]
    pub augments: Vec<String>,
    #[serde(default)]
    pub stage_tips: Vec<StageTip>,
    #[serde(default)]
    pub style: Option<String>,
    #[serde(default)]
    pub difficulty: Option<String>,
    #[serde(default)]
    pub main_champion: Option<String>,
    // None uses main_champion (Academy and legacy caches). An empty list means
    // the provider named nobody, even if the display thumbnail uses unit one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide_carries: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide_tank: Option<String>,
    #[serde(default)]
    pub early_units: Vec<Unit>,
    #[serde(default)]
    pub carousel: Vec<String>,
    #[serde(default)]
    pub alt_builds: Vec<Unit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant_group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant_order: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<CompChange>,
    /// Per-carry alternative, radiant, artifact and emblem picks, keyed by unit api name.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub itemizations: BTreeMap<String, UnitItemization>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub special_items: Vec<SpecialItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variations: Vec<BambooVariation>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum CompChangeKind {
    New,
    Up,
    Down,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub(crate) struct CompChange {
    pub kind: CompChangeKind,
    pub prev_tier: Option<String>,
    pub since: u64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub(crate) struct LevelBoard {
    pub level: u8,
    pub avg: f32,
    pub share: f32,
    pub units: Vec<String>,
    pub added: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct LevelStep {
    pub label: String,
    pub level: u8,
    pub roll: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct LevelPack {
    pub boards: Vec<LevelBoard>,
    pub curve: Vec<LevelStep>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub(crate) struct ChampionStats {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hp: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ad: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub armor: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mr: Option<f32>,
    #[serde(default, rename = "as", skip_serializing_if = "Option::is_none")]
    pub attack_speed: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<u8>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub(crate) struct ChampionCard {
    pub role: Option<String>,
    pub ability_name: Option<String>,
    pub ability: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ability_icon: Option<String>,
    pub mana: Option<u16>,
    /// Starting mana. Absent when the catalog only sends the pool size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mana_start: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unlock: Option<String>,
    pub recommended: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stats: Option<ChampionStats>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub(crate) struct Unit {
    #[serde(alias = "champion")]
    pub api_name: String,
    #[serde(default)]
    pub stars: Option<u8>,
    #[serde(default)]
    pub items: Vec<String>,
    #[serde(default)]
    pub board_index: Option<u8>,
}

/// Per-carry best, alternative, radiant, artifact and emblem picks.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub(crate) struct UnitItemization {
    #[serde(default)]
    pub best: Vec<String>,
    #[serde(default)]
    pub alt: Vec<String>,
    #[serde(default)]
    pub radiant: Vec<String>,
    #[serde(default)]
    pub artifact: Vec<String>,
    #[serde(default)]
    pub emblem: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub(crate) struct SpecialItem {
    pub api_name: String,
    pub kind: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum TipKind {
    Unit,
    Augment,
    Item,
    Trait,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct BambooTip {
    pub category: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<TipKind>,
    pub date: String,
}

/// One champion's Bamboo item build from the site's `items1`..`items5` lists.
#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct BambooChampionItems {
    #[serde(default)]
    pub role: String,
    #[serde(flatten)]
    pub items: UnitItemization,
}

#[derive(Clone, Default, Serialize)]
pub(crate) struct BambooGuide {
    pub tips: Vec<BambooTip>,
    pub champion_items: BTreeMap<String, BambooChampionItems>,
    pub fetched_at: u64,
    pub stale: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub old_set: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure: Option<super::FailureKind>,
}

/// A board variation: what to take out and put in at a level or unlock.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct BambooVariation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removed: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removed_flags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added: Vec<BambooVariationAdd>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum BambooVariationAdd {
    Unit { api_name: String },
    Emblem { api_name: String, trait_name: Option<String> },
    Flag { value: String },
    Choice { options: Vec<BambooVariationAdd> },
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Trait {
    pub api_name: String,
    pub level: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct StageTip {
    pub stage: String,
    pub tip: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct AugmentRating {
    pub augment_api_name: String,
    pub provider: Source,
    pub source_url: String,
    pub tier: Option<String>,
    pub avg_placement: Option<f32>,
    pub pick_rate: Option<f32>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct ItemTier {
    pub item_api_name: String,
    pub category: String,
    pub tier: String,
    pub provider: Source,
    pub source_url: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Asset {
    pub name: String,
    pub icon_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier: Option<u8>,
    /// Hover card details: item recipe and stats, trait breakpoint texts, extra rule lines.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub composition: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub stats: BTreeMap<String, f32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rules: Vec<String>,
}

pub(crate) type AssetMap = BTreeMap<String, Asset>;

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Assets {
    pub set: u32,
    pub champions: AssetMap,
    pub items: AssetMap,
    pub augments: AssetMap,
    pub wisps: AssetMap,
    pub traits: AssetMap,
    #[serde(default)]
    pub champion_costs: BTreeMap<String, u8>,
    #[serde(default)]
    pub trait_colors: BTreeMap<String, Vec<u8>>,
    #[serde(default)]
    pub champion_cards: BTreeMap<String, ChampionCard>,
}

#[derive(Serialize)]
pub(crate) struct BoardAssets {
    #[serde(flatten)]
    pub assets: Assets,
    pub champion_traits: BTreeMap<String, BTreeMap<String, u8>>,
    pub trait_breakpoints: BTreeMap<String, Vec<u8>>,
    pub item_traits: BTreeMap<String, String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Catalog {
    pub assets: Assets,
    pub champion_traits: BTreeMap<String, BTreeMap<String, u8>>,
    pub trait_breakpoints: BTreeMap<String, Vec<u8>>,
    pub item_traits: BTreeMap<String, String>,
    pub augment_tiers: BTreeMap<String, u8>,
    pub legends: BTreeSet<String>,
    /// Every component id that appears in an item's recipe, filled on first lookup.
    #[serde(skip)]
    pub(crate) component_ids: std::sync::OnceLock<BTreeSet<String>>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct MetaComps {
    pub cluster_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patch: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub augments_unavailable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub augments_failure: Option<super::FailureKind>,
    pub comps: Vec<Comp>,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct PositionEntry {
    pub fetched_at: u64,
    pub positions: BTreeMap<String, u8>,
}

#[derive(Default, Deserialize, Serialize)]
pub(super) struct MetaPositionsCache {
    pub cluster_id: Option<u64>,
    pub entries: BTreeMap<String, PositionEntry>,
}
