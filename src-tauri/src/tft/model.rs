use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub(crate) enum Source {
    #[serde(rename = "TFTAcademy", alias = "tftacademy")]
    TftAcademy,
    #[serde(rename = "MetaTFT", alias = "metatft")]
    MetaTft,
    #[serde(rename = "TFT Handbook", alias = "tfthandbook")]
    TftHandbook,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Comp {
    pub id: String,
    pub name: String,
    pub tier: Option<String>,
    pub source: Source,
    pub source_url: String,
    pub set: Option<u32>,
    pub units: Vec<Unit>,
    pub traits: Vec<Trait>,
    pub augments: Vec<String>,
    pub stage_tips: Vec<StageTip>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Unit {
    pub api_name: String,
    pub stars: Option<u8>,
    pub items: Vec<String>,
    pub board_index: Option<u8>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Trait {
    pub api_name: String,
    pub level: u8,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct StageTip {
    pub stage: String,
    pub tip: String,
}

#[derive(Deserialize, Serialize)]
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

#[derive(Deserialize, Serialize)]
pub(crate) struct Asset {
    pub name: String,
    pub icon_url: Option<String>,
}

pub(super) type AssetMap = BTreeMap<String, Asset>;

#[derive(Deserialize, Serialize)]
pub(crate) struct Assets {
    pub set: u32,
    pub champions: AssetMap,
    pub items: AssetMap,
    pub augments: AssetMap,
    pub wisps: AssetMap,
    pub traits: AssetMap,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Catalog {
    pub assets: Assets,
    pub champion_traits: BTreeMap<String, BTreeMap<String, u8>>,
    pub trait_breakpoints: BTreeMap<String, Vec<u8>>,
    pub item_traits: BTreeMap<String, String>,
    pub augment_tiers: BTreeMap<String, u8>,
    pub legends: BTreeSet<String>,
}
