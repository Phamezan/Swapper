//! Set 19 level-nine boards for Smeech's unlock.
use super::model::{Catalog, Comp, Source, Unit};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const SIZE: usize = 9;
const REQUIRED: usize = 9;
const MAX_SWAPS: usize = 2;
const MAX_EMBLEMS: usize = 2;
pub(crate) const SMEECH: &str = "DA_Smeech19";

#[derive(Debug, Serialize)]
pub(crate) struct Unlock {
    pub rule: Option<String>,
    pub rows: Vec<Row>,
}

impl Unlock {
    pub(crate) fn new(catalog: &Catalog, comps: &[Comp]) -> Self {
        Self {
            rule: catalog.assets.champion_cards.get(SMEECH).and_then(|card| card.unlock.clone()),
            rows: boards(catalog, comps),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Row {
    pub id: String,
    pub comp_id: String,
    pub title: String,
    pub source: Source,
    pub source_url: String,
    pub units: Vec<Unit>,
    pub traits: Vec<ActiveTrait>,
    pub removed: Vec<String>,
    pub added: Vec<String>,
    pub emblems: Vec<Emblem>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct ActiveTrait { pub id: String, pub tone: u8 }

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Emblem { pub item: String, pub unit: String }

struct Rules<'a> {
    catalog: &'a Catalog,
    traits: Vec<(&'a str, &'a [u8])>,
    indices: BTreeMap<&'a str, usize>,
    emblems: Vec<(usize, &'a str)>,
}

impl<'a> Rules<'a> {
    fn new(catalog: &'a Catalog) -> Self {
        let traits: Vec<_> = catalog.trait_breakpoints.iter().filter(|(id, steps)| {
            steps.first().is_some_and(|&n| n > 0) && catalog.assets.traits.contains_key(*id)
                && !catalog.assets.trait_colors.get(*id).is_some_and(|colors| colors.first() == Some(&4))
        }).map(|(id, steps)| (id.as_str(), steps.as_slice())).collect();
        let indices: BTreeMap<_, _> = traits.iter().enumerate().map(|(i, &(id, _))| (id, i)).collect();
        let emblems = catalog.item_traits.iter().filter_map(|(item, id)| {
            (catalog.assets.items.contains_key(item)).then_some((*indices.get(id.as_str())?, item.as_str()))
        }).collect();
        Self { catalog, traits, indices, emblems }
    }

    fn piece(&self, unit: Unit, cost: u8) -> Piece {
        let mut contributions = BTreeMap::<usize, i16>::new();
        for (id, n) in self.catalog.champion_traits.get(&unit.api_name).into_iter().flatten() {
            if let Some(&i) = self.indices.get(id.as_str()) { *contributions.entry(i).or_default() += i16::from(*n); }
        }
        for item in &unit.items {
            if let Some(i) = self.catalog.item_traits.get(item).and_then(|id| self.indices.get(id.as_str())) {
                *contributions.entry(*i).or_default() += 1;
            }
        }
        Piece { unit, cost, contributions: contributions.into_iter().collect() }
    }
}

struct Piece { unit: Unit, cost: u8, contributions: Vec<(usize, i16)> }

struct Counts { values: Vec<i16>, active: usize }

impl Counts {
    fn change(&mut self, rules: &Rules, piece: &Piece, sign: i16) {
        for &(i, value) in &piece.contributions {
            let threshold = i16::from(rules.traits[i].1[0]);
            let before = self.values[i] >= threshold;
            self.values[i] += value * sign;
            let after = self.values[i] >= threshold;
            self.active = self.active + usize::from(after) - usize::from(before);
        }
    }
}

struct Solution {
    score: (usize, usize, u16),
    kept: Vec<usize>,
    added: Vec<usize>,
    emblems: Vec<Emblem>,
}

struct Search<'a> {
    rules: &'a Rules<'a>,
    base: Vec<Piece>,
    candidates: Vec<&'a Piece>,
    widest: usize,
    replaceable: Vec<usize>,
    counts: Counts,
    best: Option<Solution>,
}

impl Search<'_> {
    fn remove(&mut self, start: usize, left: usize, removed: &mut Vec<usize>, add: usize) {
        if left == 0 {
            let kept: Vec<_> = (0..self.base.len()).filter(|i| !removed.contains(i)).collect();
            self.add(0, add, 0, &kept, &mut Vec::with_capacity(add));
            return;
        }
        for at in start..self.replaceable.len() {
            let i = self.replaceable[at];
            removed.push(i);
            self.counts.change(self.rules, &self.base[i], -1);
            self.remove(at + 1, left - 1, removed, add);
            self.counts.change(self.rules, &self.base[i], 1);
            removed.pop();
        }
    }

    fn add(&mut self, start: usize, left: usize, cost: u16, kept: &[usize], added: &mut Vec<usize>) {
        let swaps = self.base.len() - kept.len();
        // Even the widest additions cannot beat the best board from here.
        let floor = REQUIRED.saturating_sub(self.counts.active + left * self.widest);
        if floor > MAX_EMBLEMS || self.best.as_ref().is_some_and(|best| best.score <= (floor, swaps, cost)) { return; }
        if left == 0 {
            let needed = REQUIRED.saturating_sub(self.counts.active);
            if needed > MAX_EMBLEMS { return; }
            let score = (needed, swaps, cost);
            if self.best.as_ref().is_some_and(|best| best.score <= score) { return; }
            let mut emblems = Vec::new();
            if needed != 0 {
                let board: Vec<_> = kept.iter().map(|&i| &self.base[i])
                    .chain(added.iter().map(|&i| self.candidates[i])).collect();
                if !self.place_emblems(&board, 0, needed, &mut emblems) { return; }
            }
            self.best = Some(Solution { score, kept: kept.to_vec(), added: added.clone(), emblems });
            return;
        }
        for i in start..self.candidates.len() {
            let piece = &self.candidates[i];
            let next_cost = cost + u16::from(piece.cost);
            // Candidates are sorted by cost. Later branches cannot improve a
            // board that already works without emblems at this swap count.
            if self.best.as_ref().is_some_and(|best| best.score <= (0, swaps, next_cost)) { break; }
            self.counts.change(self.rules, piece, 1);
            added.push(i);
            self.add(i + 1, left - 1, next_cost, kept, added);
            added.pop();
            self.counts.change(self.rules, &self.candidates[i], -1);
        }
    }

    fn place_emblems(&self, board: &[&Piece], start: usize, needed: usize, out: &mut Vec<Emblem>) -> bool {
        if needed == 0 { return true; }
        for (n, &(i, item)) in self.rules.emblems.iter().enumerate().skip(start) {
            if self.counts.values[i] + 1 != i16::from(self.rules.traits[i].1[0]) { continue; }
            for piece in board {
                let unit = &piece.unit;
                let assigned = out.iter().filter(|e| e.unit == unit.api_name).count();
                if unit.items.len() + assigned >= 3 || unit.items.iter().any(|id| super::items::is_thiefs_gloves(id))
                    || piece.contributions.iter().any(|&(key, n)| key == i && n > 0) { continue; }
                out.push(Emblem { item: item.into(), unit: unit.api_name.clone() });
                let next = n + 1 + self.rules.emblems[n+1..].iter().take_while(|&&(key, _)| key == i).count();
                if self.place_emblems(board, next, needed - 1, out) { return true; }
                out.pop();
            }
        }
        false
    }
}

pub(crate) fn boards(catalog: &Catalog, comps: &[Comp]) -> Vec<Row> {
    if catalog.assets.set != 19 || !catalog.assets.champions.contains_key(SMEECH) { return Vec::new(); }
    let mut rules = Rules::new(catalog);
    // Keep alternative IDs for a trait adjacent so it can only earn one unlock credit.
    rules.emblems.sort_unstable();
    let mut candidates: Vec<_> = catalog.assets.champion_costs.iter().filter(|(id, cost)| {
        **cost > 0 && id.as_str() != SMEECH && catalog.assets.champions.contains_key(*id)
            && catalog.champion_traits.get(*id).is_some_and(|traits| !traits.is_empty())
    }).map(|(id, &cost)| rules.piece(Unit { api_name: id.clone(), stars: None, items: Vec::new(), board_index: None }, cost)).collect();
    candidates.sort_by_key(|piece| piece.cost);
    let mut seen = BTreeSet::new();
    let mut rows: Vec<_> = comps.iter().filter(|comp| seen.insert(comp.id.as_str()))
        .filter_map(|comp| solve(&rules, &candidates, comp)).collect();
    // Easiest unlocks first; guide order holds within a tier.
    rows.sort_by_key(|&(emblems, _)| emblems);
    rows.into_iter().map(|(_, row)| row).collect()
}

/// The new emblems a board needs, and the board.
fn solve(rules: &Rules, candidates: &[Piece], comp: &Comp) -> Option<(usize, Row)> {
    let mut seen = BTreeSet::new();
    // Smeech cannot be on the board that unlocks him, so he is neither a unit nor a swap.
    let base: Vec<_> = comp.units.iter().filter(|u| u.api_name != SMEECH && seen.insert(&u.api_name))
        .filter(|u| rules.catalog.assets.champion_costs.get(&u.api_name).is_some_and(|&cost| cost > 0))
        .map(|u| rules.piece(u.clone(), 0)).collect();
    if !(SIZE - 1..=SIZE + MAX_SWAPS).contains(&base.len()) { return None; }
    let keep = |id: &str| match &comp.guide_carries {
        Some(carries) => carries.iter().any(|carry| carry == id),
        None => comp.main_champion.as_deref() == Some(id),
    };
    let replaceable = base.iter().enumerate().filter(|(_, p)| !keep(&p.unit.api_name)).map(|(i, _)| i).collect();
    let mut counts = Counts { values: vec![0; rules.traits.len()], active: 0 };
    for piece in &base { counts.change(rules, piece, 1); }
    let candidates: Vec<_> = candidates.iter().filter(|piece| !seen.contains(&piece.unit.api_name)).collect();
    let widest = candidates.iter().map(|piece| piece.contributions.len()).max().unwrap_or(0);
    let mut search = Search { rules, base, candidates, widest, replaceable, counts, best: None };
    for remove in search.base.len().saturating_sub(SIZE)..=MAX_SWAPS {
        search.remove(0, remove, &mut Vec::with_capacity(remove), SIZE + remove - search.base.len());
        if search.best.as_ref().is_some_and(|best| best.score.0 == 0) { break; }
    }
    let best = search.best?;
    let removed = search.base.iter().enumerate().filter(|(i, _)| !best.kept.contains(i)).map(|(_, p)| p.unit.api_name.clone()).collect();
    let added: Vec<_> = best.added.iter().map(|&i| search.candidates[i].unit.api_name.clone()).collect();
    let mut units: Vec<_> = best.kept.iter().map(|&i| search.base[i].unit.clone())
        .chain(best.added.iter().map(|&i| search.candidates[i].unit.clone())).collect();
    let mut emblems: Vec<_> = units.iter().flat_map(|u| u.items.iter().filter_map(|item| {
        rules.catalog.item_traits.get(item).filter(|id| rules.indices.contains_key(id.as_str()))?;
        Some(Emblem { item: item.clone(), unit: u.api_name.clone() })
    })).collect();
    for emblem in best.emblems {
        units.iter_mut().find(|u| u.api_name == emblem.unit)?.items.push(emblem.item.clone());
        emblems.push(emblem);
    }
    let mut counts = Counts { values: vec![0; rules.traits.len()], active: 0 };
    for unit in &units { counts.change(rules, &rules.piece(unit.clone(), 0), 1); }
    let traits = rules.traits.iter().zip(counts.values).filter_map(|(&(id, steps), count)| {
        let level = steps.iter().filter(|&&threshold| i16::from(threshold) <= count).count().checked_sub(1)?;
        let tone = rules.catalog.assets.trait_colors.get(id).and_then(|styles| styles.get(level)).copied().unwrap_or(1);
        Some(ActiveTrait { id: id.into(), tone })
    }).collect();
    Some((best.score.0, Row { id: comp.id.clone(), comp_id: comp.id.clone(), title: comp.name.clone(), source: comp.source,
        source_url: comp.source_url.clone(), units, traits, removed, added, emblems }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> (Catalog, Comp) {
        let names = ["carry", "b", "c", "d", "e", "f", "g", "h", "cheap", "mid", "last", "pricey", SMEECH];
        let mut catalog: Catalog = serde_json::from_value(json!({
            "assets": {"set":19,"champions":{},"items":{"emblem":{"name":"F Emblem"}},"traits":{},"augments":{},"wisps":{}},
            "champion_traits":{},"trait_breakpoints":{},"item_traits":{"emblem":"f"},"augment_tiers":{},"legends":[]
        })).unwrap();
        for id in names {
            let cost = if id == "pricey" { 5 } else { 1 };
            catalog.assets.champion_costs.insert(id.into(), cost);
            catalog.assets.champions.insert(id.into(), serde_json::from_value(json!({"name":id})).unwrap());
            catalog.assets.traits.insert(id.into(), serde_json::from_value(json!({"name":id})).unwrap());
            catalog.champion_traits.insert(id.into(), [(id.to_string(), 1)].into());
            catalog.trait_breakpoints.insert(id.into(), vec![1]);
            catalog.assets.trait_colors.insert(id.into(), vec![if matches!(id, "g" | "h" | SMEECH) { 4 } else { 1 }]);
        }
        let comp = serde_json::from_value(json!({
            "id":"test","name":"Fixture","source":"TFTAcademy","source_url":"","main_champion":"carry",
            "units":names[..8].iter().map(|id| json!({"api_name":id})).collect::<Vec<_>>()
        })).unwrap();
        (catalog, comp)
    }

    #[test]
    fn smeech_excludes_unique_traits_and_keeps_carries_within_two_swaps() {
        let (mut catalog, mut comp) = fixture();
        let rows = boards(&catalog, std::slice::from_ref(&comp));
        let [row] = rows.as_slice() else { panic!("expected one viable 9-unit board") };
        assert_eq!(row.units.len(), 9);
        assert_eq!(row.traits.len(), 9);
        assert_eq!(row.removed, ["g", "h"]);
        assert_eq!(row.added, ["cheap", "last", "mid"]);
        assert!(row.units.iter().any(|u| u.api_name == "carry"));
        assert!(!row.traits.iter().any(|t| matches!(t.id.as_str(), "g" | "h")));
        catalog.item_traits.clear();
        catalog.assets.trait_colors.insert("f".into(), vec![4]);
        // A third unique slot would have to be removed to reach nine with cheap replacements.
        assert!(boards(&catalog, std::slice::from_ref(&comp)).is_empty());
        catalog.assets.trait_colors.insert("f".into(), vec![1]);
        comp.guide_carries = Some(vec!["g".into(), "carry".into()]);
        assert!(boards(&catalog, &[comp]).is_empty());
    }

    #[test]
    fn smeech_allows_two_swaps_but_not_three() {
        let (mut catalog, comp) = fixture();
        catalog.item_traits.clear();
        assert_eq!(boards(&catalog, std::slice::from_ref(&comp))[0].removed.len(), MAX_SWAPS);
        catalog.assets.trait_colors.insert("f".into(), vec![4]);
        catalog.assets.trait_colors.insert("cheap".into(), vec![1]);
        // f, g and h are now all unique: reaching nine would take a third swap.
        assert!(boards(&catalog, &[comp]).is_empty());
    }

    #[test]
    fn smeech_in_a_final_board_is_not_a_swap() {
        let (catalog, mut comp) = fixture();
        let without = boards(&catalog, std::slice::from_ref(&comp));
        comp.units.push(Unit { api_name: SMEECH.into(), stars: None, items: Vec::new(), board_index: None });
        let with = boards(&catalog, &[comp]);
        assert_eq!(with[0].removed, without[0].removed);
        assert_eq!(with[0].added, without[0].added);
    }

    #[test]
    fn smeech_activates_at_first_breakpoint_and_places_a_real_emblem() {
        let (mut catalog, comp) = fixture();
        catalog.trait_breakpoints.insert("f".into(), vec![2, 4]);
        catalog.assets.trait_colors.insert("f".into(), vec![1, 5]);
        let rows = boards(&catalog, std::slice::from_ref(&comp));
        let row = &rows[0];
        assert_eq!(row.emblems.len(), 1);
        let emblem = &row.emblems[0];
        assert_eq!(emblem.item, "emblem");
        assert_ne!(emblem.unit, "f");
        assert_eq!(row.traits.iter().filter(|t| t.id == "f").count(), 1);
        assert_eq!(row.traits.iter().find(|t| t.id == "f").unwrap().tone, 1);
        catalog.item_traits.clear();
        assert!(boards(&catalog, &[comp]).is_empty());
    }
}
