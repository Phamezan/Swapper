//! Reference data exported by scripts/build-tft-overlay-tools.mjs.
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::LazyLock,
};

/// Virtual sheet id for the live Bamboo Tech Vault, after `DATA.sheets`.
pub(super) const TECH_VAULT: usize = usize::MAX;

pub(super) static DATA: LazyLock<Tables> = LazyLock::new(|| {
    serde_json::from_str(include_str!("tools.json")).expect("generated overlay tables")
});

#[derive(Deserialize)]
pub(super) struct Tables {
    pub sheets: Vec<Sheet>,
    pub odds: Vec<Odds>,
    pub pools: Vec<Pool>,
    pub levels: Vec<Level>,
    pub xp: Vec<[usize; 3]>,
    pub damage: Vec<usize>,
    pub survivor: usize,
    pub art: std::collections::BTreeMap<String, String>,
}
#[derive(Deserialize)]
pub(super) struct Odds {
    pub tier: String,
    pub percent: u8,
    #[serde(default)]
    pub next: Vec<Odds>,
}
#[derive(Deserialize)]
pub(super) struct Sheet {
    pub id: String,
    pub category: String,
    pub title: String,
    pub tier: Option<u8>,
    pub sources: String,
    pub image: Option<String>,
    pub groups: Vec<Group>,
}
#[derive(Deserialize)]
pub(super) struct Group {
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub rows: Vec<Row>,
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(super) struct Reward {
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub qty: Option<String>,
    pub name: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(super) struct Goal {
    #[serde(default)]
    pub qty: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    pub text: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(super) struct Quest {
    pub title: String,
    #[serde(default)]
    pub goals: Vec<Goal>,
    #[serde(default)]
    pub reward: String,
}
#[derive(Deserialize)]
pub(super) struct Row {
    pub label: String,
    pub value: String,
    pub icons: Vec<String>,
    #[serde(default)]
    pub rewards: Vec<Reward>,
    #[serde(default)]
    pub condition: String,
    pub unit: Option<String>,
    pub stars: Option<usize>,
    #[serde(default)]
    pub quest: Option<Quest>,
    #[serde(default)]
    pub stage: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub host: Option<String>,
}
#[derive(Deserialize)]
pub(super) struct Level {
    pub level: usize,
    pub odds: [Option<u8>; 5],
}
#[derive(Clone, Copy, Deserialize)]
pub(super) struct Pool {
    pub cost: usize,
    pub copies: usize,
    pub pool: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Edit {
    Open(Option<usize>),
    Group(usize),
    Select(usize),
    Orb(usize),
    Odds(usize, usize),
    Calculator(bool),
    Unit(String),
    Cost(usize),
    Gold(usize),
    Step(usize, i32, usize),
    Level(usize),
    Reward(String),
    CheatTier(usize),
    Smeech(Option<String>),
    Vault(String),
    Encounter(usize),
}

pub(super) fn cheat_steps(label: &str) -> Vec<&str> {
    if label.contains('→') {
        label.split('→').map(str::trim).filter(|step| !step.is_empty()).collect()
    } else {
        label.split_whitespace().collect()
    }
}

pub(super) fn cheat_beats<'a>(steps: &'a [&'a str]) -> Vec<Vec<(usize, &'a str)>> {
    steps
        .chunks(4)
        .enumerate()
        .map(|(beat, slice)| {
            slice
                .iter()
                .enumerate()
                .map(|(offset, &step)| (beat * 4 + offset + 1, step))
                .collect()
        })
        .collect()
}

pub(super) struct OrbTier<'a> {
    pub name: &'a str,
    pub icon: Option<&'a str>,
    pub groups: Vec<(usize, &'a str)>,
}

pub(super) fn split_orb_title(title: &str) -> (&str, &str) {
    if let Some((tier, rest)) = title.split_once(" orb ") {
        let stage = rest
            .strip_prefix("Stages ")
            .or_else(|| rest.strip_prefix("Stage "))
            .unwrap_or(rest)
            .trim();
        (tier.trim(), stage)
    } else {
        (title.trim(), title.trim())
    }
}

pub(super) fn orb_tiers(sheet: &Sheet) -> Vec<OrbTier<'_>> {
    let mut tiers: Vec<OrbTier<'_>> = Vec::new();
    for (i, g) in sheet.groups.iter().enumerate() {
        let (name, stage) = split_orb_title(&g.title);
        if let Some(existing) = tiers.iter_mut().find(|t| t.name == name) {
            existing.groups.push((i, stage));
            if existing.icon.is_none() {
                existing.icon = g.icon.as_deref();
            }
        } else {
            tiers.push(OrbTier {
                name,
                icon: g.icon.as_deref(),
                groups: vec![(i, stage)],
            });
        }
    }
    tiers
}

pub(super) struct Tools {
    pub smeech: Option<crate::tft::smeech::Unlock>,
    pub smeech_version: u64,
    pub smeech_detail: Option<String>,
    pub sheet: Option<usize>,
    pub vault_expanded: Option<String>,
    pub encounter_selected: Option<usize>,
    #[cfg(test)]
    pub fixture: Option<Sheet>,
    pub expanded: BTreeSet<usize>,
    pub selected: BTreeMap<String, usize>,
    pub tiers: [usize; 2],
    pub cheat_tier: usize,
    pub calculator: bool,
    pub unit: Option<String>,
    pub cost: Option<usize>,
    pub inputs: [usize; 3],
}

impl Default for Tools {
    fn default() -> Self {
        Self {
            smeech: None,
            smeech_version: 0,
            smeech_detail: None,
            sheet: None,
            vault_expanded: None,
            encounter_selected: None,
            #[cfg(test)]
            fixture: None,
            expanded: BTreeSet::new(),
            selected: BTreeMap::new(),
            tiers: [0, 1],
            cheat_tier: 1,
            calculator: false,
            unit: None,
            cost: None,
            inputs: [8, 0, 30],
        }
    }
}

impl Tools {
    fn current_sheet(&self) -> Option<&Sheet> {
        #[cfg(test)]
        if let Some(s) = &self.fixture {
            return Some(s);
        }
        self.sheet.and_then(|i| DATA.sheets.get(i))
    }

    pub fn selected_group(&self, sheet: &Sheet) -> usize {
        self.selected
            .get(&sheet.id)
            .copied()
            .filter(|&i| i < sheet.groups.len())
            .unwrap_or(0)
    }

    pub fn edit(&mut self, edit: Edit) {
        match edit {
            Edit::Open(sheet) => {
                self.sheet = sheet;
                self.smeech_detail = None;
                self.calculator = false;
                self.expanded.clear();
                self.vault_expanded = None;
                self.encounter_selected = None;
                if sheet.is_some_and(|i| i != TECH_VAULT && DATA.sheets[i].groups.len() > 1) {
                    self.expanded.insert(0);
                }
            }
            Edit::Group(i) => {
                if !self.expanded.remove(&i) {
                    self.expanded.insert(i);
                }
            }
            Edit::Select(group) => {
                if let Some((id, len)) = self.current_sheet().map(|s| (s.id.clone(), s.groups.len())) {
                    if group < len {
                        self.selected.insert(id, group);
                    }
                }
            }
            Edit::Orb(tier_idx) => {
                let next = self.current_sheet().and_then(|sheet| {
                    let tiers = orb_tiers(sheet);
                    let tier = tiers.get(tier_idx)?;
                    let cur = self.selected_group(sheet);
                    if tier.groups.iter().any(|&(g, _)| g == cur) {
                        None
                    } else {
                        tier.groups.first().map(|&(first, _)| (sheet.id.clone(), first))
                    }
                });
                if let Some((id, first)) = next {
                    self.selected.insert(id, first);
                }
            }
            Edit::Odds(stage, i) => {
                self.tiers[stage] = i;
                if stage == 0 {
                    self.tiers[1] = 0;
                }
            }
            Edit::Calculator(on) => self.calculator = on,
            Edit::Gold(gold) => self.inputs[2] = gold,
            Edit::Cost(cost) => {
                self.cost = Some(cost);
                self.inputs[1] = 0;
            }
            Edit::Unit(id) => {
                self.cost = None;
                self.unit = Some(id);
                self.inputs[1] = 0;
            }
            Edit::Step(i, step, max) => {
                self.inputs[i] = self.inputs[i]
                    .saturating_add_signed(step as isize)
                    .clamp(usize::from(i == 0), max)
            }
            Edit::Level(level) => self.inputs[0] = level,
            Edit::Reward(_) => (),
            Edit::CheatTier(tier) => self.cheat_tier = tier.min(2),
            Edit::Smeech(id) => self.smeech_detail = id,
            Edit::Vault(key) => {
                if self.vault_expanded.as_deref() == Some(key.as_str()) {
                    self.vault_expanded = None;
                } else {
                    self.vault_expanded = Some(key);
                }
            }
            Edit::Encounter(row) => {
                self.encounter_selected = if self.encounter_selected == Some(row) {
                    None
                } else {
                    Some(row)
                };
            }
        }
    }
}

/// Mirrors `rollPoolSize` in `src/full-app/tft/rollOdds.ts`.
pub(super) fn effective_pool(pool: &Pool, target_is_unlock: bool) -> Pool {
    let mut adjusted = pool.clone();
    if target_is_unlock {
        adjusted.pool += adjusted.copies;
    }
    adjusted
}

// rollOdds.ts, folding the absorbing 3+ bucket into the last cell.
pub(super) fn chances(pool: &Pool, [level, owned, gold]: [usize; 3]) -> [f64; 3] {
    let chance = f64::from(DATA.levels[level - 1].odds[pool.cost - 1].unwrap_or(0)) / 100.;
    let mut dp = [1., 0., 0., 0.];
    for _ in 0..gold / 2 * 5 {
        for have in (0..3).rev() {
            let taken = owned + have;
            if taken >= pool.copies || taken >= pool.pool {
                continue;
            }
            let gain =
                dp[have] * chance * (pool.copies - taken) as f64 / (pool.pool - taken) as f64;
            dp[have] -= gain;
            dp[have + 1] += gain;
        }
    }
    std::array::from_fn(|i| (dp[i + 1..].iter().sum::<f64>() * 1000.).round() / 10.)
}

#[test]
fn odds_match_the_full_app() {
    let pool = &DATA.pools[3];
    assert_eq!(chances(pool, [8, 3, 46]), [85.3, 52.8, 22.2]);
    assert_eq!(chances(pool, [8, 10, 46]), [0.; 3]);
    assert_eq!(chances(pool, [8, 0, 1]), [0.; 3]);
    assert_eq!(chances(pool, [1, 0, 100]), [0.; 3]);
    assert_eq!(chances(pool, [8, 0, 2])[0], 11.0);
    let unlock_pool = effective_pool(pool, true);
    assert_eq!(unlock_pool.pool, 140);
    assert_eq!(chances(&unlock_pool, [8, 0, 2])[0], 10.3);
    assert!(DATA
        .odds
        .iter()
        .all(|o| !o.next.is_empty() && o.next.iter().all(|s| !s.next.is_empty())));
}

#[test]
fn row_rewards_deserialize_with_defaults() {
    let legacy: Row = serde_json::from_str(
        r#"{"label":"30 gold","value":"15%","icons":["assistgivegold"]}"#,
    )
    .unwrap();
    assert!(legacy.rewards.is_empty());

    let modern: Row = serde_json::from_str(
        r#"{
            "label": "4–6 gold, +250 HP per unit",
            "value": "25%",
            "icons": ["assistgivegold"],
            "rewards": [
                {"icon": "assistgivegold", "qty": "4–6", "name": "Gold"},
                {"icon": "DA_TacticiansCrown", "qty": null, "name": "Tactician's Crown"},
                {"icon": null, "qty": null, "name": "+250 HP per unit"}
            ]
        }"#,
    )
    .unwrap();
    assert_eq!(
        modern.rewards,
        vec![
            Reward {
                icon: Some("assistgivegold".into()),
                qty: Some("4–6".into()),
                name: "Gold".into(),
            },
            Reward {
                icon: Some("DA_TacticiansCrown".into()),
                qty: None,
                name: "Tactician's Crown".into(),
            },
            Reward {
                icon: None,
                qty: None,
                name: "+250 HP per unit".into(),
            },
        ]
    );
    let magic = DATA.sheets.iter().find(|s| s.id == "magic-roll").unwrap();
    assert!(magic.groups[0].rows.iter().all(|r| !r.rewards.is_empty()));
    assert!(magic.groups[0].rows[0].rewards[0].icon.is_none());
}

#[test]
fn prismatic_quest_and_stage_deserialize_with_defaults() {
    let legacy: Row = serde_json::from_str(
        r#"{"label":"With 7 Heartsteel","value":"","icons":[]}"#,
    )
    .unwrap();
    assert!(legacy.quest.is_none());
    assert!(legacy.stage.is_none());
    assert!(legacy.kind.is_none());

    let quest_row: Row = serde_json::from_str(
        r#"{
            "label": "With 7 Ionic Spark",
            "value": "",
            "icons": [],
            "quest": {
                "title": "With 7 Ionic Spark",
                "goals": [
                    {"qty": "10", "icon": "combat", "text": "with 10 Ionic Spark fielded"},
                    {"qty": null, "icon": "unknown-key", "text": "fallback goal"}
                ]
            }
        }"#,
    )
    .unwrap();
    let quest = quest_row.quest.unwrap();
    assert_eq!(quest.title, "With 7 Ionic Spark");
    assert_eq!(
        quest.goals,
        vec![
            Goal {
                qty: Some("10".into()),
                icon: Some("combat".into()),
                text: "with 10 Ionic Spark fielded".into(),
            },
            Goal {
                qty: None,
                icon: Some("unknown-key".into()),
                text: "fallback goal".into(),
            },
        ]
    );

    let stage_row: Row = serde_json::from_str(
        r#"{
            "label": "Plus 3-2, 4-2, 2 gold",
            "value": "",
            "icons": ["assistgivegold"],
            "stage": "3-2, 4-2",
            "kind": "plus",
            "rewards": [{"icon": "assistgivegold", "qty": "2", "name": "Gold"}]
        }"#,
    )
    .unwrap();
    assert_eq!(stage_row.stage.as_deref(), Some("3-2, 4-2"));
    assert_eq!(stage_row.kind.as_deref(), Some("plus"));

    let prismatic = DATA.sheets.iter().find(|s| s.id == "prismatic").unwrap();
    assert_eq!(prismatic.groups.len(), 5);
}

#[test]
fn cheat_code_steps_keep_numbers_and_four_step_beats() {
    let steps = cheat_steps("Buy → XP → Roll → Sell → Roll → Sell → Buy → XP → Sell → Roll");
    assert_eq!(steps, ["Buy", "XP", "Roll", "Sell", "Roll", "Sell", "Buy", "XP", "Sell", "Roll"]);
    let beats = cheat_beats(&steps);
    assert_eq!(beats.len(), 3);
    assert_eq!(beats.iter().map(Vec::len).collect::<Vec<_>>(), [4, 4, 2]);
    let numbers: Vec<usize> = beats.iter().flatten().map(|(n, _)| *n).collect();
    assert_eq!(numbers, (1..=10).collect::<Vec<_>>());
    assert_eq!(beats[1][0], (5, "Roll"));
    assert_eq!(beats[2][1], (10, "Roll"));
    let four = cheat_steps("Buy → XP → Roll → Sell");
    assert_eq!(cheat_beats(&four).len(), 1);
}

#[test]
fn encounter_host_deserializes_and_selection_toggles() {
    let row: Row = serde_json::from_str(
        r#"{"label":"Beat Drop","value":"","icons":["DA_Braum19"],"host":"DA_Braum19"}"#,
    )
    .unwrap();
    assert_eq!(row.host.as_deref(), Some("DA_Braum19"));
    let mut tools = Tools::default();
    tools.edit(Edit::Encounter(4));
    assert_eq!(tools.encounter_selected, Some(4));
    tools.edit(Edit::Encounter(4));
    assert_eq!(tools.encounter_selected, None);
    tools.edit(Edit::Encounter(1));
    tools.edit(Edit::Encounter(2));
    assert_eq!(tools.encounter_selected, Some(2));
}

#[test]
fn cheat_tier_pick_clamps_to_three_named_tiers() {
    let mut tools = Tools::default();
    assert_eq!(tools.cheat_tier, 1);
    tools.edit(Edit::CheatTier(0));
    assert_eq!(tools.cheat_tier, 0);
    tools.edit(Edit::CheatTier(2));
    assert_eq!(tools.cheat_tier, 2);
    tools.edit(Edit::CheatTier(9));
    assert_eq!(tools.cheat_tier, 2);
}
