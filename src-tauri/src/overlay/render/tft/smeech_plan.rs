use crate::tft::model::{Catalog, Unit};
use crate::tft::smeech::Row;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub(super) struct RankedRow<'a> {
    pub row: &'a Row,
    pub kept: usize,
    pub to_add: usize,
}

/// Ranks Smeech boards by units kept from the plan (desc), fewer units to
/// add, then source order. An empty plan keeps source order.
#[cfg(test)]
pub(super) fn rank_rows<'a>(
    rows: &'a [Row],
    plan_ids: &BTreeSet<String>,
    min_kept: u8,
) -> Vec<RankedRow<'a>> {
    RankCache::default().ranked(0, rows, plan_ids, min_kept)
}

pub(super) struct PlacedBoard {
    pub units: Vec<Unit>,
    pub shared: BTreeSet<String>,
}

/// A Smeech board whose unit set, not just comp id, identifies the pick.
pub(super) fn pick_key(row: &Row) -> String {
    let mut names: Vec<&str> = row.units.iter().map(|unit| unit.api_name.as_str()).collect();
    names.sort_unstable();
    names.dedup();
    let mut hash = 0xcbf29ce484222325u64;
    for name in names {
        for byte in name.bytes() {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{}#{hash:016x}", row.comp_id)
}

pub(super) fn picked_row<'a>(rows: &'a [Row], pick: Option<&str>) -> Option<&'a Row> {
    let pick = pick?;
    rows.iter().find(|row| pick_key(row) == pick)
}

pub(super) fn prune_pick(pick: Option<String>, rows: &[Row]) -> Option<String> {
    pick.filter(|key| rows.iter().any(|row| pick_key(row) == *key))
}

#[derive(Clone, Copy, Debug)]
pub(super) struct RowRank {
    pub index: usize,
    pub kept: usize,
    pub to_add: usize,
}

#[derive(Default)]
pub(super) struct RankCache {
    version: u64,
    rows_len: usize,
    plan: Vec<String>,
    ready: bool,
    ranked: Vec<RowRank>,
}

impl RankCache {
    pub(super) fn ranked<'a>(
        &mut self,
        version: u64,
        rows: &'a [Row],
        plan_ids: &BTreeSet<String>,
        min_kept: u8,
    ) -> Vec<RankedRow<'a>> {
        let plan: Vec<String> = plan_ids.iter().cloned().collect();
        if !self.ready || self.version != version || self.rows_len != rows.len() || self.plan != plan {
            self.version = version;
            self.rows_len = rows.len();
            self.plan = plan;
            self.ready = true;
            self.ranked = rank_all(rows, plan_ids);
        }
        let empty_plan = plan_ids.is_empty();
        self.ranked
            .iter()
            .filter(|entry| empty_plan || entry.kept >= usize::from(min_kept))
            .map(|entry| RankedRow {
                row: &rows[entry.index],
                kept: entry.kept,
                to_add: entry.to_add,
            })
            .collect()
    }
}

fn rank_all(rows: &[Row], plan_ids: &BTreeSet<String>) -> Vec<RowRank> {
    let empty_plan = plan_ids.is_empty();
    let mut ranked: Vec<(usize, RowRank)> = rows
        .iter()
        .enumerate()
        .map(|(index, row)| {
            let kept = row
                .units
                .iter()
                .filter(|unit| plan_ids.contains(&unit.api_name))
                .count();
            let to_add = row.units.len().saturating_sub(kept);
            (index, RowRank { index, kept, to_add })
        })
        .collect();
    if empty_plan {
        ranked.sort_by_key(|(index, _)| *index);
    } else {
        ranked.sort_by_key(|(index, entry)| (std::cmp::Reverse(entry.kept), entry.to_add, *index));
    }
    ranked.into_iter().map(|(_, entry)| entry).collect()
}

/// Places a Smeech row on the planner hexes without touching the plan.
/// Shared units keep the row's items and only copy the plan hex and stars;
/// additions use their own free hex or the next free cell from the planner's
/// normal placement.
pub(super) fn place_board(
    plan: &[Unit],
    row_units: &[Unit],
    catalog: Option<&Catalog>,
) -> PlacedBoard {
    let plan_by_id: BTreeMap<&str, &Unit> = plan
        .iter()
        .map(|unit| (unit.api_name.as_str(), unit))
        .collect();
    let shared: BTreeSet<String> = row_units
        .iter()
        .filter(|unit| plan_by_id.contains_key(unit.api_name.as_str()))
        .map(|unit| unit.api_name.clone())
        .collect();
    let mut occupied = [false; 28];
    let mut shared_cells = vec![None; row_units.len()];
    // Shared hexes are reserved before additions so a colliding add moves.
    for (index, row_unit) in row_units.iter().enumerate() {
        if let Some(plan_unit) = plan_by_id.get(row_unit.api_name.as_str()) {
            if let Some(cell) = plan_unit
                .board_index
                .filter(|&cell| (cell as usize) < 28 && !occupied[cell as usize])
            {
                occupied[cell as usize] = true;
                shared_cells[index] = Some(cell);
            }
        }
    }
    let mut units: Vec<Unit> = row_units
        .iter()
        .enumerate()
        .map(|(index, row_unit)| {
            if let Some(plan_unit) = plan_by_id.get(row_unit.api_name.as_str()) {
                let mut unit = row_unit.clone();
                unit.board_index = shared_cells[index];
                unit.stars = plan_unit.stars;
                unit
            } else {
                let mut unit = row_unit.clone();
                let cell = unit
                    .board_index
                    .filter(|&cell| (cell as usize) < 28 && !occupied[cell as usize]);
                if let Some(cell) = cell {
                    occupied[cell as usize] = true;
                    unit.board_index = Some(cell);
                } else {
                    unit.board_index = None;
                }
                unit
            }
        })
        .collect();
    crate::tft::auto_place(&mut units, None, catalog);
    PlacedBoard { units, shared }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tft::model::Source;
    use crate::tft::smeech::Row;

    fn unit(id: &str, cell: Option<u8>) -> Unit {
        Unit {
            api_name: id.into(),
            stars: None,
            items: Vec::new(),
            board_index: cell,
        }
    }

    fn row(id: &str, units: &[(&str, Option<u8>)]) -> Row {
        Row {
            id: id.into(),
            comp_id: id.into(),
            title: id.into(),
            source: Source::TftAcademy,
            source_url: String::new(),
            units: units.iter().map(|(id, cell)| unit(id, *cell)).collect(),
            traits: Vec::new(),
            removed: Vec::new(),
            added: Vec::new(),
            emblems: Vec::new(),
            note: None,
        }
    }

    fn ids(ids: &[&str]) -> BTreeSet<String> {
        ids.iter().map(|id| (*id).to_string()).collect()
    }

    #[test]
    fn ranking_counts_kept_and_to_add_and_breaks_ties() {
        let rows = vec![
            row("a", &[("x", None), ("y", None), ("z", None), ("w", None)]),
            row("b", &[("x", None), ("y", None), ("z", None)]),
            row("c", &[("x", None), ("y", None), ("p", None)]),
        ];
        let ranked = rank_rows(&rows, &ids(&["x", "y"]), 0);
        // Every row keeps 2; b and c add 1 before a adds 2, source order holds ties.
        assert_eq!(
            ranked
                .iter()
                .map(|entry| (entry.row.id.as_str(), entry.kept, entry.to_add))
                .collect::<Vec<_>>(),
            [("b", 2, 1), ("c", 2, 1), ("a", 2, 2)]
        );
        let ranked = rank_rows(&rows, &ids(&["x", "y", "z"]), 0);
        // a and b keep 3; b adds 0, a adds 1.
        assert_eq!(
            ranked
                .iter()
                .map(|entry| entry.row.id.as_str())
                .collect::<Vec<_>>(),
            ["b", "a", "c"]
        );
    }

    #[test]
    fn ranking_empty_plan_uses_source_order_and_ignores_filter() {
        let rows = vec![
            row("short", &[("x", None)]),
            row("long", &[("x", None), ("y", None), ("z", None)]),
        ];
        let ranked = rank_rows(&rows, &BTreeSet::new(), 7);
        assert_eq!(
            ranked
                .iter()
                .map(|entry| (entry.row.id.as_str(), entry.kept, entry.to_add))
                .collect::<Vec<_>>(),
            [("short", 0, 1), ("long", 0, 3)]
        );
    }

    #[test]
    fn ranking_filters_by_units_kept_at_least() {
        let rows = vec![
            row("one", &[("a", None), ("x", None), ("y", None)]),
            row("three", &[("a", None), ("b", None), ("c", None)]),
            row("five", &[("a", None), ("b", None), ("c", None), ("d", None), ("e", None)]),
        ];
        let plan = ids(&["a", "b", "c", "d", "e"]);
        let ranked = rank_rows(&rows, &plan, 3);
        assert_eq!(
            ranked.iter().map(|entry| entry.row.id.as_str()).collect::<Vec<_>>(),
            ["five", "three"]
        );
        let ranked = rank_rows(&rows, &plan, 5);
        assert_eq!(ranked.len(), 1);
        assert_eq!(ranked[0].row.id, "five");
        assert_eq!(rank_rows(&rows, &plan, 0).len(), 3);
        assert_eq!(rank_rows(&rows, &plan, 7).len(), 0);
    }

    #[test]
    fn placement_keeps_shared_hex_and_moves_colliding_addition() {
        let plan = vec![
            unit("shared", Some(5)),
            unit("other", Some(9)),
        ];
        let row = row(
            "board",
            &[("shared", Some(0)), ("add", Some(5)), ("new", None)],
        );
        let placed = place_board(&plan, &row.units, None);
        assert_eq!(placed.units.len(), 3);
        assert_eq!(placed.units[0].api_name, "shared");
        assert_eq!(placed.units[0].board_index, Some(5));
        assert_eq!(placed.shared, ids(&["shared"]));
        let add = placed.units.iter().find(|u| u.api_name == "add").unwrap();
        assert_ne!(add.board_index, Some(5));
        assert_ne!(add.board_index, Some(9));
        let new = placed.units.iter().find(|u| u.api_name == "new").unwrap();
        assert!(new.board_index.is_some());
        let cells: BTreeSet<u8> = placed.units.iter().filter_map(|u| u.board_index).collect();
        assert_eq!(cells.len(), placed.units.len());
    }

    #[test]
    fn placement_handles_short_boards_and_unplaced_units() {
        let plan = vec![unit("shared", Some(1))];
        let row = row("short", &[("shared", None), ("free", None)]);
        let placed = place_board(&plan, &row.units, None);
        assert_eq!(placed.units.len(), 2);
        assert_eq!(placed.units[0].board_index, Some(1), "shared keeps plan hex");
        assert!(placed.units[1].board_index.is_some(), "None gets a free hex");
        assert_ne!(placed.units[1].board_index, placed.units[0].board_index);
    }

    #[test]
    fn placement_keeps_unlock_row_items_and_plan_hex_and_stars() {
        let mut plan_unit = unit("shared", Some(4));
        plan_unit.stars = Some(2);
        plan_unit.items = vec!["old".into()];
        let plan = vec![plan_unit];
        let mut row_unit = unit("shared", None);
        row_unit.items = vec!["emblem".into()];
        let mut row = row("board", &[]);
        row.units = vec![row_unit];
        let placed = place_board(&plan, &row.units, None);
        assert_eq!(placed.units[0].items, ["emblem"]);
        assert_eq!(placed.units[0].board_index, Some(4));
        assert_eq!(placed.units[0].stars, Some(2));
    }

    #[test]
    fn pick_key_tracks_comp_id_and_unit_set() {
        let original = row("comp", &[("a", None), ("b", None)]);
        let reordered = row("comp", &[("b", None), ("a", None)]);
        let changed = row("comp", &[("a", None), ("c", None)]);
        let other_comp = row("other", &[("a", None), ("b", None)]);
        assert_eq!(pick_key(&original), pick_key(&reordered));
        assert_ne!(pick_key(&original), pick_key(&changed));
        assert_ne!(pick_key(&original), pick_key(&other_comp));
        let key = pick_key(&original);
        assert!(picked_row(std::slice::from_ref(&original), Some(&key)).is_some());
        assert!(prune_pick(Some(key.clone()), std::slice::from_ref(&original)).is_some());
        assert!(prune_pick(Some("comp".into()), std::slice::from_ref(&original)).is_none());
        assert!(prune_pick(Some(pick_key(&changed)), std::slice::from_ref(&original)).is_none());
    }

    #[test]
    fn rank_cache_reuses_ranking_and_applies_filter() {
        let rows = vec![
            row("one", &[("a", None), ("x", None)]),
            row("two", &[("a", None), ("b", None)]),
        ];
        let plan = ids(&["a", "b"]);
        let mut cache = RankCache::default();
        let all = cache.ranked(1, &rows, &plan, 0);
        assert_eq!(
            all.iter().map(|entry| entry.row.id.as_str()).collect::<Vec<_>>(),
            ["two", "one"]
        );
        let filtered = cache.ranked(1, &rows, &plan, 2);
        assert_eq!(
            filtered.iter().map(|entry| entry.row.id.as_str()).collect::<Vec<_>>(),
            ["two"]
        );
        // Same version and plan reuses the cached rows even if the slice changes.
        let replacement = vec![
            row("one", &[("a", None)]),
            row("two", &[("a", None)]),
        ];
        let reused = cache.ranked(1, &replacement, &plan, 0);
        assert_eq!(
            reused.iter().map(|entry| entry.row.id.as_str()).collect::<Vec<_>>(),
            ["two", "one"]
        );
        let fresh = cache.ranked(2, &replacement, &plan, 0);
        assert_eq!(
            fresh.iter().map(|entry| entry.row.id.as_str()).collect::<Vec<_>>(),
            ["one", "two"]
        );
    }
}
