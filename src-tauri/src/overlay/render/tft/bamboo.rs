//! Bamboo guide data and caching for the overlay's Comps "Items and tips" tab.
//! Column and tip filters mirror src/full-app/tft/bambooModel.ts; keep both sides in step.
use super::plan::Panel;
use crate::tft::model::{
    BambooChampionItems, BambooGuide, BambooTip, Comp, Source, TipKind, UnitItemization,
};
use std::collections::{BTreeMap, BTreeSet};
use tokio::sync::oneshot;

pub(super) const ROW_LABELS: [&str; 5] = [
    "Best items",
    "Alternatives",
    "Radiant",
    "Artifacts",
    "Emblems",
];

pub(super) fn row_items(items: Option<&UnitItemization>, key: usize) -> &[String] {
    let Some(items) = items else {
        return &[];
    };
    match key {
        0 => &items.best,
        1 => &items.alt,
        2 => &items.radiant,
        3 => &items.artifact,
        4 => &items.emblem,
        _ => &[],
    }
}

#[derive(Clone)]
pub(super) struct GuideColumn {
    pub api_name: String,
    pub role: String,
    pub items: Option<UnitItemization>,
}

pub(super) fn has_bamboo_data(comp: &Comp) -> bool {
    comp.source == Source::Bamboo
        && (!comp.itemizations.is_empty() || !comp.special_items.is_empty())
}

/// Mirrors `bambooColumns` in src/full-app/tft/bambooModel.ts.
pub(super) fn bamboo_columns(comp: &Comp) -> Vec<GuideColumn> {
    let itemizations = &comp.itemizations;
    let carries: Vec<&str> = comp
        .guide_carries
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .filter(|id| !id.is_empty())
        .map(String::as_str)
        .collect();
    let main = comp.main_champion.as_deref().or_else(|| carries.first().copied());
    let second = carries.iter().copied().find(|id| Some(*id) != main);
    let tank = itemizations
        .keys()
        .map(String::as_str)
        .find(|id| Some(*id) != main && Some(*id) != second);
    let roles = [
        ("main", "Main carry", main),
        ("second", "Second carry", second),
        ("tank", "Tank", tank),
    ];
    let mut seen = BTreeSet::new();
    let mut columns = Vec::new();
    for (_key, role, api_name) in roles {
        let Some(api_name) = api_name.filter(|id| !id.is_empty()) else {
            continue;
        };
        if !seen.insert(api_name.to_owned()) {
            continue;
        }
        columns.push(GuideColumn {
            api_name: api_name.to_owned(),
            role: role.to_owned(),
            items: itemizations.get(api_name).cloned(),
        });
    }
    columns
}

fn sentence_case(value: &str) -> String {
    let trimmed = value.trim();
    let mut chars = trimmed.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars.flat_map(char::to_lowercase)).collect(),
        None => String::new(),
    }
}

fn add_champion_column(
    columns: &mut Vec<GuideColumn>,
    seen: &mut BTreeSet<String>,
    champion_items: &BTreeMap<String, BambooChampionItems>,
    api_name: Option<&str>,
) {
    if columns.len() >= 3 {
        return;
    }
    let Some(api_name) = api_name.filter(|id| !id.is_empty()) else {
        return;
    };
    if seen.contains(api_name) {
        return;
    }
    let Some(entry) = champion_items.get(api_name) else {
        return;
    };
    if (0..ROW_LABELS.len()).all(|key| row_items(Some(&entry.items), key).is_empty()) {
        return;
    }
    seen.insert(api_name.to_owned());
    columns.push(GuideColumn {
        api_name: api_name.to_owned(),
        role: sentence_case(&entry.role),
        items: Some(entry.items.clone()),
    });
}

/// Mirrors `championColumns` in src/full-app/tft/bambooModel.ts.
pub(super) fn champion_columns(
    comp: &Comp,
    champion_items: Option<&BTreeMap<String, BambooChampionItems>>,
) -> Vec<GuideColumn> {
    let Some(champion_items) = champion_items else {
        return Vec::new();
    };
    let mut columns = Vec::new();
    let mut seen = BTreeSet::new();
    let carries: Vec<&str> = match &comp.guide_carries {
        Some(carries) => carries.iter().map(String::as_str).collect(),
        None => comp.main_champion.iter().map(String::as_str).collect(),
    };
    for id in carries {
        add_champion_column(&mut columns, &mut seen, champion_items, Some(id));
    }
    let mut holders: Vec<(std::cmp::Reverse<usize>, usize, &str)> = comp
        .units
        .iter()
        .enumerate()
        .filter(|(_, unit)| unit.items.len() >= 2)
        .map(|(index, unit)| (std::cmp::Reverse(unit.items.len()), index, unit.api_name.as_str()))
        .collect();
    holders.sort_by_key(|(len, index, _)| (*len, *index));
    for (_, _, id) in holders {
        add_champion_column(&mut columns, &mut seen, champion_items, Some(id));
    }
    columns
}

/// Row keys kept by `bambooRows` in src/full-app/tft/bambooModel.ts.
#[cfg(test)]
pub(super) fn visible_rows(columns: &[GuideColumn]) -> Vec<usize> {
    (0..ROW_LABELS.len())
        .filter(|&key| columns.iter().any(|column| !row_items(column.items.as_ref(), key).is_empty()))
        .collect()
}

/// Mirrors `matchingBambooTips` in src/full-app/tft/bambooModel.ts.
pub(super) fn matching_tips<'a>(
    tips: &'a [BambooTip],
    comp: &Comp,
    columns: &[GuideColumn],
) -> Vec<&'a BambooTip> {
    let units: BTreeSet<&str> = columns.iter().map(|column| column.api_name.as_str()).collect();
    let mut items: BTreeSet<&str> = BTreeSet::new();
    for column in columns {
        let Some(itemization) = &column.items else {
            continue;
        };
        for id in [
            &itemization.best,
            &itemization.alt,
            &itemization.radiant,
            &itemization.artifact,
            &itemization.emblem,
        ]
        .into_iter()
        .flatten()
        {
            items.insert(id.as_str());
        }
    }
    for unit in &comp.units {
        for id in &unit.items {
            items.insert(id.as_str());
        }
    }
    let augments: BTreeSet<&str> = comp.augments.iter().map(String::as_str).collect();
    tips.iter()
        .filter(|tip| {
            if tip.category.trim().eq_ignore_ascii_case("encounters") {
                return false;
            }
            let (Some(subject), Some(kind)) = (tip.subject.as_deref(), tip.kind) else {
                return false;
            };
            if subject.trim().is_empty() {
                return false;
            }
            match kind {
                TipKind::Unit => units.contains(subject),
                TipKind::Item => items.contains(subject),
                TipKind::Augment => augments.contains(subject),
                TipKind::Trait => false,
            }
        })
        .collect()
}

/// All Bamboo tips newest first, for the Tools Tech Vault sheet.
/// Mirrors `techVaultRows` in src/full-app/tft/ (bambooModel.ts or techVault.ts).
pub(super) fn tech_vault_rows(tips: &[BambooTip]) -> Vec<&BambooTip> {
    let mut rows: Vec<&BambooTip> = tips.iter().collect();
    rows.sort_by(|a, b| b.date.cmp(&a.date));
    rows
}

/// Filters the Tech Vault by subject, category or note text, ignoring ASCII/Unicode case.
/// Mirrors `searchTechVault` in src/full-app/tft/ (bambooModel.ts or techVault.ts).
pub(super) fn search_tech_vault<'a>(tips: &'a [BambooTip], query: &str) -> Vec<&'a BambooTip> {
    let query = query.trim().to_lowercase();
    let mut rows = tech_vault_rows(tips);
    if query.is_empty() {
        return rows;
    }
    rows.retain(|tip| {
        tip.subject.as_deref().is_some_and(|subject| subject.to_lowercase().contains(&query))
            || tip
                .subject_label
                .as_deref()
                .is_some_and(|label| label.to_lowercase().contains(&query))
            || tip.category.to_lowercase().contains(&query)
            || tip.text.to_lowercase().contains(&query)
    });
    rows
}

/// One Encounters note for an explicit encounter host unit id, newest first on collision.
/// Mirrors `encounterTip` in src/full-app/tft/bambooModel.ts.
pub(super) fn encounter_tip<'a>(tips: &'a [BambooTip], host_id: &str) -> Option<&'a BambooTip> {
    let host = host_id.trim();
    if host.is_empty() {
        return None;
    }
    tech_vault_rows(tips).into_iter().find(|tip| {
        tip.category.trim().eq_ignore_ascii_case("encounters")
            && tip.subject.as_deref().is_some_and(|subject| subject.trim() == host)
    })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub(super) enum GuideStatus {
    #[default]
    Idle,
    Loading,
    Ready,
    Failed,
}

#[derive(Default)]
pub(super) struct BambooState {
    pub status: GuideStatus,
    pub guide: Option<BambooGuide>,
    pub failure: Option<crate::tft::FailureKind>,
    pending: Option<oneshot::Receiver<Result<BambooGuide, crate::tft::TftFailure>>>,
    needs_fetch: bool,
    retry_refresh: bool,
}

impl BambooState {
    pub fn retry(&mut self) {
        // Keep the pending receiver so repeated clicks stay single-flight.
        if self.pending.is_some() {
            return;
        }
        if self.guide.is_none() || self.guide.as_ref().is_some_and(|g| g.stale) {
            if self.guide.is_none() {
                self.status = GuideStatus::Loading;
            }
            self.retry_refresh = true;
            self.needs_fetch = true;
        }
    }

    /// Starts the one cached fetch off the render thread and applies its result.
    /// Returns true only when the visible state changed, so idle renders do not repaint.
    pub fn sync(&mut self, active: bool) -> bool {
        let mut changed = false;
        if active
            && self.pending.is_none()
            && (self.needs_fetch || (self.guide.is_none() && self.status == GuideStatus::Idle))
        {
            self.needs_fetch = false;
            let force = std::mem::take(&mut self.retry_refresh);
            if self.guide.is_none() {
                self.status = GuideStatus::Loading;
            }
            let (tx, rx) = oneshot::channel();
            self.pending = Some(rx);
            tauri::async_runtime::spawn(async move {
                let result = crate::tft::tft_bamboo_tips(force.then_some(true)).await;
                let _ = tx.send(result);
            });
            changed = true;
        }
        if let Some(mut rx) = self.pending.take() {
            match rx.try_recv() {
                Ok(Ok(guide)) => {
                    self.failure = guide.failure;
                    self.guide = Some(guide);
                    self.status = GuideStatus::Ready;
                    changed = true;
                }
                Ok(Err(error)) => {
                    self.failure = Some(error.kind);
                    self.status = GuideStatus::Failed;
                    changed = true;
                }
                Err(oneshot::error::TryRecvError::Empty) => self.pending = Some(rx),
                Err(oneshot::error::TryRecvError::Closed) => {
                    self.failure = Some(crate::tft::FailureKind::Offline);
                    self.status = GuideStatus::Failed;
                    changed = true;
                }
            }
        }
        changed
    }

    #[cfg(test)]
    pub(super) fn set_guide(&mut self, guide: BambooGuide) {
        self.guide = Some(guide);
        self.status = GuideStatus::Ready;
        self.pending = None;
        self.needs_fetch = false;
        self.retry_refresh = false;
    }

    #[cfg(test)]
    pub(super) fn set_status(&mut self, status: GuideStatus) {
        self.status = status;
        self.pending = None;
        self.needs_fetch = false;
        self.retry_refresh = false;
        if status != GuideStatus::Ready {
            self.guide = None;
        }
    }
}

pub(super) struct ItemsTipsView {
    pub columns: Vec<GuideColumn>,
    pub tips: Vec<BambooTip>,
    pub own: bool,
    pub visible: bool,
    pub status: GuideStatus,
}

pub(super) fn items_tips_view(comp: &Comp, state: &BambooState) -> ItemsTipsView {
    let own = has_bamboo_data(comp);
    let guide = state.guide.as_ref();
    let columns = if own {
        bamboo_columns(comp)
    } else if state.status == GuideStatus::Ready {
        champion_columns(comp, guide.map(|guide| &guide.champion_items))
    } else {
        Vec::new()
    };
    let tips: Vec<BambooTip> = guide
        .map(|guide| {
            matching_tips(&guide.tips, comp, &columns)
                .into_iter()
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let has_rows = columns.iter().any(|column| {
        (0..ROW_LABELS.len()).any(|key| !row_items(column.items.as_ref(), key).is_empty())
    });
    let visible = state.status != GuideStatus::Ready || has_rows || !tips.is_empty();
    ItemsTipsView {
        columns,
        tips,
        own,
        visible,
        status: state.status,
    }
}

impl Panel {
    pub(super) fn items_tips_view(&self, comp: &Comp) -> ItemsTipsView {
        items_tips_view(comp, &self.bamboo)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn retry_keeps_pending_receiver_single_flight() {
        let mut state = BambooState::default();
        let (_tx, rx) = oneshot::channel();
        state.pending = Some(rx);
        state.retry();
        assert!(state.pending.is_some());
        assert!(!state.needs_fetch);
    }

    fn itemization(value: serde_json::Value) -> UnitItemization {
        let mut base = json!({
            "role": "Magic Tank", "best": [], "alt": [], "radiant": [], "artifact": [], "emblem": []
        });
        for (key, item) in value.as_object().unwrap() {
            base[key] = item.clone();
        }
        serde_json::from_value(base).unwrap()
    }

    fn unit(api_name: &str, items: &[&str]) -> serde_json::Value {
        json!({ "api_name": api_name, "stars": 2, "items": items, "board_index": null })
    }

    fn comp(overrides: serde_json::Value) -> Comp {
        let mut base = json!({
            "id": "lacasita:test", "name": "Test", "tier": "A", "source": "La Casita",
            "source_url": "https://lacasitatft.com", "set": 19,
            "units": [], "traits": [], "augments": [], "stage_tips": [],
            "style": null, "difficulty": null, "main_champion": null,
            "early_units": [], "carousel": []
        });
        for (key, value) in overrides.as_object().unwrap() {
            base[key] = value.clone();
        }
        serde_json::from_value(base).unwrap()
    }

    fn champion_items(value: serde_json::Value) -> BTreeMap<String, BambooChampionItems> {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn columns_put_carries_first_then_board_holders_max_three_skipping_missing_entries() {
        let entries = champion_items(json!({
            "carry": { "role": "Attack Marksman", "best": ["Sword"] },
            "holderA": { "role": "Magic Tank", "best": ["Warmog"] },
            "holderB": { "role": "Magic Caster", "best": ["Rod"] },
            "holderC": { "role": "Attack Fighter", "best": ["Bow"] },
            "oneItem": { "role": "Magic Tank", "best": ["Vest"] }
        }));
        let c = comp(json!({
            "guide_carries": ["carry"],
            "units": [
                unit("missingCarry", &["A", "B", "C"]),
                unit("holderB", &["A", "B"]),
                unit("holderA", &["A", "B", "C"]),
                unit("missingHolder", &["A", "B", "C", "D"]),
                unit("holderC", &["A", "B", "C", "D"]),
                unit("oneItem", &["A"])
            ]
        }));
        let columns = champion_columns(&c, Some(&entries));
        assert_eq!(
            columns.iter().map(|column| column.api_name.as_str()).collect::<Vec<_>>(),
            ["carry", "holderC", "holderA"]
        );
        assert_eq!(columns[0].role, "Attack marksman");
        assert_eq!(columns[1].role, "Attack fighter");
        assert_eq!(columns[2].role, "Magic tank");
        assert!(columns.iter().all(|column| column.items.is_some()));
    }

    #[test]
    fn columns_fall_back_to_main_champion_and_skip_units_without_a_bamboo_entry() {
        let entries = champion_items(json!({
            "main": { "role": "Magic Caster", "best": ["Rod"] },
            "big": { "role": "Magic Tank", "best": ["Vest"] }
        }));
        let c = comp(json!({
            "main_champion": "main",
            "units": [unit("big", &["A", "B"]), unit("small", &["A", "B", "C"]), unit("main", &[])]
        }));
        let columns = champion_columns(&c, Some(&entries));
        assert_eq!(
            columns.iter().map(|column| column.api_name.as_str()).collect::<Vec<_>>(),
            ["main", "big"]
        );
        assert!(champion_columns(&c, None).is_empty());
    }

    #[test]
    fn a_champion_whose_lists_are_all_empty_does_not_take_a_column() {
        let c = comp(json!({
            "guide_carries": ["empty"],
            "units": [unit("empty", &[]), unit("a", &["A", "B"]), unit("b", &["A", "B"]), unit("c", &["A", "B"])]
        }));
        let filled = || json!({ "role": "Magic Tank", "best": ["X"] });
        let entries = champion_items(json!({
            "empty": { "role": "Magic Tank" },
            "a": filled(), "b": filled(), "c": filled()
        }));
        let columns = champion_columns(&c, Some(&entries));
        assert_eq!(
            columns.iter().map(|column| column.api_name.as_str()).collect::<Vec<_>>(),
            ["a", "b", "c"]
        );
    }

    #[test]
    fn rows_drop_empty_rows_and_keep_their_fixed_order() {
        let entries = champion_items(json!({
            "a": { "role": "Magic Caster", "best": ["X"], "emblem": ["Y"] }
        }));
        let columns = champion_columns(&comp(json!({ "main_champion": "a" })), Some(&entries));
        let labels: Vec<&str> = visible_rows(&columns).into_iter().map(|key| ROW_LABELS[key]).collect();
        assert_eq!(labels, ["Best items", "Emblems"]);
        assert!(visible_rows(&[]).is_empty());
    }

    #[test]
    fn bamboo_comps_keep_their_own_comp_specific_columns() {
        let c = comp(json!({
            "source": "Bamboo",
            "main_champion": "main",
            "guide_carries": ["main", "second"],
            "units": [unit("main", &[]), unit("second", &[]), unit("tank", &[])],
            "itemizations": {
                "main": {}, "second": {}, "tank": {}, "unused": {}
            }
        }));
        assert!(has_bamboo_data(&c));
        let columns: Vec<(String, String)> = bamboo_columns(&c)
            .into_iter()
            .map(|column| (column.api_name, column.role))
            .collect();
        assert_eq!(
            columns.iter().map(|(api, role)| (api.as_str(), role.as_str())).collect::<Vec<_>>(),
            [("main", "Main carry"), ("second", "Second carry"), ("tank", "Tank")]
        );
        assert!(!has_bamboo_data(&comp(json!({}))));
        assert_eq!(itemization(json!({})).best.len(), 0);
    }

    #[test]
    fn tips_keep_only_column_units_guide_augments_and_shown_or_held_items_and_never_encounters() {
        let c = comp(json!({
            "main_champion": "carry",
            "guide_carries": ["carry", "column2"],
            "augments": ["AugGuide"],
            "units": [unit("carry", &[]), unit("other", &["HeldItem"]), unit("column2", &[])]
        }));
        let entries = champion_items(json!({
            "carry": { "role": "Attack Marksman", "best": ["TableItem"] },
            "column2": { "role": "Magic Caster", "best": ["OtherItem"] }
        }));
        let columns = champion_columns(&c, Some(&entries));
        assert_eq!(
            columns.iter().map(|column| column.api_name.as_str()).collect::<Vec<_>>(),
            ["carry", "column2"]
        );
        let tip = |category: &str, text: &str, subject: &str, kind: &str, date: &str| {
            json!({ "category": category, "text": text, "subject": subject, "kind": kind, "date": date })
        };
        let tips: Vec<BambooTip> = serde_json::from_value(json!([
            tip("Units", "carry tip", "carry", "unit", "1"),
            tip("Units", "column2 tip", "column2", "unit", "2"),
            tip("Units", "unrelated unit", "other", "unit", "3"),
            tip("Encounters", "encounter on carry", "carry", "unit", "4"),
            tip("Augments", "guide augment", "AugGuide", "augment", "5"),
            tip("Augments", "other augment", "OtherAug", "augment", "6"),
            tip("Items", "table item", "TableItem", "item", "7"),
            tip("Items", "held item", "HeldItem", "item", "8"),
            tip("Items", "unshown item", "UnshownItem", "item", "9"),
            tip("Traits", "trait tip", "SomeTrait", "trait", "10"),
            json!({ "category": "Units", "text": "missing subject", "kind": "unit", "date": "11" }),
            tip("Units", "empty subject", "", "unit", "12"),
            tip("Units", "blank subject", "   ", "unit", "13"),
            json!({ "category": "Units", "text": "missing kind", "subject": "carry", "date": "14" })
        ]))
        .unwrap();
        let kept: Vec<&str> = matching_tips(&tips, &c, &columns)
            .into_iter()
            .map(|tip| tip.text.as_str())
            .collect();
        assert_eq!(
            kept,
            ["carry tip", "column2 tip", "guide augment", "table item", "held item"]
        );
    }

    #[test]
    fn items_and_tips_tab_is_hidden_only_when_loaded_and_nothing_is_renderable() {
        let mut p = Panel::default();
        let other = comp(json!({ "units": [unit("carry", &["A", "B"])] }));
        assert!(p.items_tips_view(&other).visible, "loading shows the tab");
        p.bamboo.set_guide(BambooGuide { tips: vec![], champion_items: BTreeMap::new(), ..Default::default() });
        assert!(!p.items_tips_view(&other).visible, "ready with nothing to show hides it");
        p.bamboo.set_status(GuideStatus::Failed);
        assert!(p.items_tips_view(&other).visible, "failed shows the failed line and retry");
        p.bamboo.set_status(GuideStatus::Loading);
        assert!(p.items_tips_view(&other).visible, "loading shows the loading line");

        let bamboo = comp(json!({
            "source": "Bamboo",
            "main_champion": "main",
            "itemizations": { "main": { "best": ["Sword"] } }
        }));
        assert!(p.items_tips_view(&bamboo).visible);
        let role_only = comp(json!({
            "source": "Bamboo",
            "main_champion": "main",
            "itemizations": { "main": {} }
        }));
        let bare_bamboo = comp(json!({ "source": "Bamboo" }));
        p.bamboo.set_guide(BambooGuide { tips: vec![], champion_items: BTreeMap::new(), ..Default::default() });
        assert!(!p.items_tips_view(&role_only).visible, "role-only column does not count");
        assert!(!p.items_tips_view(&bare_bamboo).visible, "Bamboo without data uses champion lists");

        p.bamboo.set_status(GuideStatus::Failed);
        assert!(p.items_tips_view(&role_only).visible);
        let with_columns = champion_items(json!({
            "carry": { "role": "Attack Marksman", "best": ["Sword"] }
        }));
        p.bamboo.set_guide(BambooGuide { tips: vec![], champion_items: with_columns, ..Default::default() });
        assert!(p.items_tips_view(&other).visible);
        let bamboo_with_champion_list = comp(json!({
            "source": "Bamboo",
            "main_champion": "carry",
            "units": [unit("carry", &[])]
        }));
        p.bamboo.set_guide(BambooGuide {
            tips: vec![],
            champion_items: champion_items(json!({
                "carry": { "role": "Attack Marksman", "best": ["Sword"] }
            })),
            ..Default::default()
        });
        assert!(p.items_tips_view(&bamboo_with_champion_list).visible);
    }

    fn vault_tips() -> Vec<BambooTip> {
        let tip = |category: &str, text: &str, subject: Option<&str>, kind: Option<&str>, date: &str| {
            let mut value = json!({ "category": category, "text": text, "date": date });
            if let Some(subject) = subject { value["subject"] = json!(subject); }
            if let Some(kind) = kind { value["kind"] = json!(kind); }
            serde_json::from_value(value).unwrap()
        };
        vec![
            tip("Units", "Lulu targets the highest damage tie-break.", Some("DA_Lulu19"), Some("unit"), "2026-12-07T14:13:53Z"),
            tip("Augments", "Take Pilfer with Bonus Gifts.", Some("BonusGifts"), Some("augment"), "2026-12-19T16:30:50Z"),
            tip("Traits", "Bodyguard survives the first burst.", Some("DA_Bodyguard19"), Some("trait"), "2026-12-10T10:00:00Z"),
            tip("Encounters", "Cheaper Levels trims early hero options.", Some("DA_Janna19"), Some("unit"), "2026-12-11T08:00:00Z"),
            tip("Units", "Subjectless row stays visible.", None, None, "2026-12-07T14:13:30Z"),
        ]
    }

    #[test]
    fn tech_vault_rows_sort_newest_first_and_keep_subjectless_rows() {
        let tips = vault_tips();
        let dates: Vec<&str> = tech_vault_rows(&tips).iter().map(|tip| tip.date.as_str()).collect();
        assert_eq!(
            dates,
            [
                "2026-12-19T16:30:50Z",
                "2026-12-11T08:00:00Z",
                "2026-12-10T10:00:00Z",
                "2026-12-07T14:13:53Z",
                "2026-12-07T14:13:30Z",
            ]
        );
        assert!(tech_vault_rows(&tips).iter().any(|tip| tip.subject.is_none()));
    }

    #[test]
    fn search_tech_vault_matches_subject_category_and_text_case_insensitively() {
        let tips = vault_tips();
        let texts = |query: &str| -> Vec<&str> {
            search_tech_vault(&tips, query).into_iter().map(|tip| tip.text.as_str()).collect()
        };
        assert_eq!(texts("da_lulu19"), ["Lulu targets the highest damage tie-break."]);
        assert_eq!(texts("TRAITS"), ["Bodyguard survives the first burst."]);
        assert_eq!(texts("pilfer with bonus"), ["Take Pilfer with Bonus Gifts."]);
        assert_eq!(texts("  "), tech_vault_rows(&tips).iter().map(|tip| tip.text.as_str()).collect::<Vec<_>>());
        assert!(texts("nothing matches this").is_empty());
    }

    #[test]
    fn search_tech_vault_matches_source_subject_label() {
        let tips: Vec<BambooTip> = serde_json::from_value(json!([
            {
                "category": "Augments",
                "text": "Pilfer pairs well.",
                "subject": "DA_BonusGift",
                "subject_label": "Bonus Gifts",
                "kind": "augment",
                "date": "2026-12-19T16:30:50Z"
            }
        ]))
        .unwrap();
        let rows = search_tech_vault(&tips, "bonus gifts");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].subject.as_deref(), Some("DA_BonusGift"));
        assert!(search_tech_vault(&tips, "bonusgift").len() == 1);
    }

    #[test]
    fn search_tech_vault_keeps_trait_subject_kind() {
        let tips = vault_tips();
        let rows = search_tech_vault(&tips, "DA_Bodyguard19");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].kind, Some(TipKind::Trait));
        assert_eq!(rows[0].subject.as_deref(), Some("DA_Bodyguard19"));
        assert_eq!(rows[0].category, "Traits");
    }

    #[test]
    fn encounter_tip_matches_only_the_encounters_category_for_its_host() {
        let mut tips = vault_tips();
        tips.push(serde_json::from_value(json!({
            "category": "  encounters ",
            "text": "Braum reward variance.",
            "subject": "DA_Braum19",
            "kind": "unit",
            "date": "2026-12-12T00:00:00Z"
        })).unwrap());
        assert_eq!(
            encounter_tip(&tips, "DA_Janna19").map(|tip| tip.text.as_str()),
            Some("Cheaper Levels trims early hero options.")
        );
        assert_eq!(
            encounter_tip(&tips, "DA_Braum19").map(|tip| tip.text.as_str()),
            Some("Braum reward variance.")
        );
        // A non-encounter tip on the same host id never matches.
        assert_eq!(
            encounter_tip(&tips, "DA_Lulu19").map(|tip| tip.text.as_str()),
            None
        );
        assert!(encounter_tip(&tips, "DA_Missing").is_none());
        assert!(encounter_tip(&tips, "").is_none());
    }

    #[test]
    fn encounter_tip_ignores_kind_and_picks_newest_on_collision() {
        let mut tips: Vec<BambooTip> = serde_json::from_value(json!([
            {"category":"Encounters","text":"older note","subject":"DA_Teemo19","date":"2026-12-07T14:13:30Z"},
            {"category":" encounters ","text":"newest note","subject":"DA_Teemo19","date":"2026-12-19T16:30:50Z"},
            {"category":"Encounters","text":"middle note","subject":"DA_Teemo19","kind":"augment","date":"2026-12-11T08:00:00Z"},
            {"category":"Units","text":"non-encounter newer","subject":"DA_Teemo19","date":"2026-12-20T00:00:00Z"}
        ]))
        .unwrap();
        assert_eq!(
            encounter_tip(&tips, "DA_Teemo19").map(|tip| tip.text.as_str()),
            Some("newest note")
        );
        // Host match with no kind requirement.
        let no_kind: Vec<BambooTip> = serde_json::from_value(json!([
            {"category":"Encounters","text":"no kind","subject":"DA_Braum19","date":"2026-12-07T14:13:30Z"}
        ]))
        .unwrap();
        assert_eq!(
            encounter_tip(&no_kind, "DA_Braum19").map(|tip| tip.text.as_str()),
            Some("no kind")
        );
        tips.truncate(1);
        assert_eq!(
            encounter_tip(&tips, "DA_Teemo19").map(|tip| tip.text.as_str()),
            Some("older note")
        );
    }

    #[test]
    fn retry_moves_a_failed_guide_back_to_loading() {
        let mut state = BambooState::default();
        let mut p = Panel::default();
        p.bamboo.set_status(GuideStatus::Failed);
        p.bamboo.retry();
        assert_eq!(p.bamboo.status, GuideStatus::Loading);
        assert!(p.bamboo.needs_fetch);
        state.set_status(GuideStatus::Failed);
        assert!(!state.sync(false));
        assert_eq!(state.status, GuideStatus::Failed);
    }
}
