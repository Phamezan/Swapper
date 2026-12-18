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
pub(super) fn rank_rows<'a>(
    rows: &'a [Row],
    plan_ids: &BTreeSet<String>,
    min_kept: u8,
) -> Vec<RankedRow<'a>> {
    let empty_plan = plan_ids.is_empty();
    let mut ranked: Vec<_> = rows
        .iter()
        .enumerate()
        .filter_map(|(source, row)| {
            let kept = row
                .units
                .iter()
                .filter(|unit| plan_ids.contains(&unit.api_name))
                .count();
            let to_add = row.units.len().saturating_sub(kept);
            if !empty_plan && kept < usize::from(min_kept) {
                return None;
            }
            Some((source, RankedRow { row, kept, to_add }))
        })
        .collect();
    if empty_plan {
        ranked.sort_by_key(|(source, _)| *source);
    } else {
        ranked.sort_by_key(|(source, entry)| (std::cmp::Reverse(entry.kept), entry.to_add, *source));
    }
    ranked.into_iter().map(|(_, entry)| entry).collect()
}

pub(super) struct PlacedBoard {
    pub units: Vec<Unit>,
    pub shared: BTreeSet<String>,
}

/// Places a Smeech row on the planner hexes without touching the plan.
/// Shared units keep their plan hex; additions use their own free hex or the
/// next free cell from the planner's normal placement.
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
                let mut unit = (*plan_unit).clone();
                unit.board_index = shared_cells[index];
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
    fn placement_keeps_plan_unit_items_on_shared_hex() {
        let mut shared = unit("shared", Some(4));
        shared.items = vec!["emblem".into()];
        let plan = vec![shared];
        let row = row("board", &[("shared", None)]);
        let placed = place_board(&plan, &row.units, None);
        assert_eq!(placed.units[0].items, ["emblem"]);
        assert_eq!(placed.units[0].board_index, Some(4));
    }
}
