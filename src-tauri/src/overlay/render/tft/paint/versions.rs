//! Comps that are the same plan with a few units swapped show as one, with the others as its
//! versions. Mirrors `relatedComps` and `compGroups` in src/full-app/tft/model.ts.
use super::{comps::plan_label, reference::tier_order};
use crate::tft::model::{Catalog, Comp, Unit};
use std::collections::{BTreeMap, BTreeSet};

/// Same source and main carry, at least three shared units, and at least half the smaller board.
fn shares_board(a: &Comp, b: &Comp) -> bool {
    if a.source != b.source || a.main_champion.is_none() || a.main_champion != b.main_champion {
        return false;
    }
    let ids = |c: &Comp| -> BTreeSet<String> { c.units.iter().map(|u| u.api_name.clone()).collect() };
    let (mine, theirs) = (ids(a), ids(b));
    let shared = mine.intersection(&theirs).count();
    shared >= 3 && shared * 2 >= mine.len().min(theirs.len())
}

fn related<'a>(comp: &'a Comp, comps: &[&'a Comp]) -> Vec<&'a Comp> {
    // Two comps can also be linked through a third board that sits between them.
    let mut seen = BTreeSet::from([comp.id.as_str()]);
    let mut queue = vec![comp];
    while let Some(current) = queue.pop() {
        for other in comps {
            if !seen.contains(other.id.as_str()) && shares_board(current, other) {
                seen.insert(&other.id);
                queue.push(other);
            }
        }
    }
    comps.iter().filter(|c| seen.contains(c.id.as_str())).copied().collect()
}

/// Mirrors `pickGroupLead` in src/full-app/tft/model.ts: best tier wins, tie keeps existing order.
pub(super) fn pick_group_lead<'a>(members: &[&'a Comp]) -> Option<&'a Comp> {
    members.iter().copied().min_by_key(|c| tier_order(c.tier.as_deref().unwrap_or("X")))
}

/// Main version first, followed by the others in their existing order.
/// Mirrors `orderedVersions` in src/full-app/tft/model.ts.
pub(super) fn ordered_versions<'a>(main: &'a Comp, variants: &[&'a Comp]) -> Vec<&'a Comp> {
    let mut out = Vec::with_capacity(variants.len());
    out.extend(variants.iter().copied().filter(|v| v.id == main.id));
    out.extend(variants.iter().copied().filter(|v| v.id != main.id));
    out
}

/// Cost 0 with no traits is a board prop. Mirrors `isBoardChampion` / `isProp` in src/full-app/tft/model.ts.
fn is_prop(id: &str, catalog: Option<&Catalog>) -> bool {
    let Some(catalog) = catalog else {
        return false;
    };
    let cost = catalog.assets.champion_costs.get(id).copied();
    let has_traits = catalog.champion_traits.get(id).is_some_and(|traits| !traits.is_empty());
    cost == Some(0) && !has_traits
}

/// Champions in `from` beyond the copies `other` fields, item holders first.
fn extra_units<'a>(from: &'a Comp, other: &'a Comp, catalog: Option<&Catalog>) -> Vec<&'a Unit> {
    let mut copies: BTreeMap<&str, isize> = BTreeMap::new();
    for unit in &other.units {
        *copies.entry(unit.api_name.as_str()).or_default() += 1;
    }
    let mut extra: Vec<&Unit> = from
        .units
        .iter()
        .filter(|unit| !is_prop(&unit.api_name, catalog))
        .filter(|unit| {
            let entry = copies.entry(unit.api_name.as_str()).or_default();
            let left = *entry;
            *entry -= 1;
            left <= 0
        })
        .collect();
    extra.sort_by_key(|unit| std::cmp::Reverse(unit.items.len()));
    extra
}

pub(super) struct VariantDiff<'a> {
    pub(super) added_units: Vec<&'a Unit>,
    pub(super) removed_units: Vec<&'a Unit>,
}

/// Unit swaps between the main version and a variant.
/// Mirrors `variantDiff` in src/full-app/tft/model.ts.
pub(super) fn variant_diff<'a>(base: &'a Comp, variant: &'a Comp, catalog: Option<&Catalog>) -> VariantDiff<'a> {
    VariantDiff {
        added_units: extra_units(variant, base, catalog),
        removed_units: extra_units(base, variant, catalog),
    }
}

/// The version groups of one source's comps, main version first followed by existing order.
pub(super) struct Versions<'a> {
    groups: Vec<Vec<&'a Comp>>,
    index: BTreeMap<&'a str, usize>,
}

impl<'a> Versions<'a> {
    pub(super) fn new(comps: &[&'a Comp]) -> Self {
        // Like compGroups in src/full-app/tft/model.ts, explicit families claim their members first.
        let mut families: Vec<Vec<&Comp>> = Vec::new();
        for comp in comps {
            if let Some(family) = comp.variant_group.as_deref() {
                if let Some(members) = families.iter_mut().find(|members| {
                    members[0].source == comp.source && members[0].variant_group.as_deref() == Some(family)
                }) {
                    members.push(*comp);
                } else {
                    families.push(vec![*comp]);
                }
            }
        }
        let mut groups: Vec<Vec<&Comp>> = families.into_iter().filter(|family| family.len() > 1).collect();
        for group in &mut groups {
            group.sort_by_key(|comp| comp.variant_order.unwrap_or(0));
        }
        let mut claimed: BTreeSet<&str> = groups.iter().flatten().map(|c| c.id.as_str()).collect();
        let remaining: Vec<_> = comps.iter().copied().filter(|c| !claimed.contains(c.id.as_str())).collect();
        for comp in &remaining {
            if claimed.contains(comp.id.as_str()) {
                continue;
            }
            let group = related(comp, &remaining);
            claimed.extend(group.iter().map(|c| c.id.as_str()));
            groups.push(group);
        }
        let positions: BTreeMap<_, _> = comps.iter().enumerate().map(|(i, c)| (c.id.as_str(), i)).collect();
        groups.sort_by_key(|group| group.iter().map(|c| positions[c.id.as_str()]).min());
        let mut index = BTreeMap::new();
        for (i, group) in groups.iter_mut().enumerate() {
            if let Some(lead) = pick_group_lead(group) {
                *group = ordered_versions(lead, group);
            }
            for comp in group {
                index.insert(comp.id.as_str(), i);
            }
        }
        Self { groups, index }
    }

    /// Every version of this comp, itself included.
    pub(super) fn of(&self, id: &str) -> &[&'a Comp] {
        self.index.get(id).map_or(&[], |&i| &self.groups[i])
    }

    /// Keeps the first row of each group: the best tier, or the best match once `rows` is
    /// ordered by a search or by held items.
    pub(super) fn fold(&self, rows: &mut Vec<&'a Comp>) {
        let mut seen = BTreeSet::new();
        rows.retain(|c| self.index.get(c.id.as_str()).is_none_or(|i| seen.insert(*i)));
    }

    /// The version of `comp` that is played as `plan`, `comp` itself when it is.
    pub(super) fn with_plan(&self, comp: &'a Comp, plan: &str) -> Option<&'a Comp> {
        std::iter::once(&comp)
            .chain(self.of(&comp.id))
            .find(|c| plan_label(c).as_deref() == Some(plan))
            .copied()
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn explicit_family_claims_members_before_earlier_inferred_overlap() {
        let inferred = comp("first", "S", &["v", "a", "b"]);
        let mut a = comp("second", "A", &["v", "a", "b"]);
        let mut b = comp("third", "S", &["v", "c", "d"]);
        a.variant_group = Some("explicit".into());
        b.variant_group = a.variant_group.clone();
        let versions = Versions::new(&[&inferred, &a, &b]);
        assert_eq!(versions.groups.iter().map(Vec::len).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(versions.groups[0][0].id, "first");
        assert_eq!(versions.of("second").iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["third", "second"]);
    }

    use super::*;

    fn comp(id: &str, tier: &str, units: &[&str]) -> Comp {
        let units: Vec<_> = units.iter().map(|u| serde_json::json!({"api_name": u, "items": []})).collect();
        serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "tier": tier, "source": "TFTAcademy", "source_url": "",
            "units": units, "main_champion": "v",
        }))
        .unwrap()
    }

    fn folded(comps: &[Comp]) -> Vec<&str> {
        let mut rows: Vec<&Comp> = comps.iter().collect();
        let versions = Versions::new(&rows);
        rows.sort_by_key(|c| tier_order(c.tier.as_deref().unwrap()));
        versions.fold(&mut rows);
        rows.iter().map(|c| c.id.as_str()).collect()
    }

    // The same boards as the version tests in src/full-app/tft/model.test.mjs.
    #[test]
    fn same_carry_and_board_is_one_comp_in_its_best_tier() {
        let graves = comp("graves", "A", &["v", "g", "z", "k", "y"]);
        let juggs = comp("juggs", "A", &["v", "g", "z", "k", "m"]);
        let jazz = comp("jazz", "S", &["v", "g", "z", "y", "m"]);
        assert_eq!(folded(&[graves.clone(), juggs.clone()]), ["graves"]);
        assert_eq!(folded(&[graves, juggs, jazz]), ["jazz"]);
    }

    #[test]
    fn a_shared_carry_on_another_board_stays_its_own_comp() {
        let thin = [comp("a", "A", &["v", "1", "2", "3"]), comp("b", "B", &["v", "1", "9", "8"])];
        assert_eq!(folded(&thin), ["a", "b"]);
        let mut other = comp("meta", "A", &["v", "1", "2", "3"]);
        other.source = crate::tft::model::Source::MetaTft;
        assert_eq!(folded(&[thin[0].clone(), other]), ["a", "meta"]);
    }

    #[test]
    fn a_middle_board_links_versions_and_a_named_group_always_folds() {
        let chain = [
            comp("bridge", "A", &["v", "1", "2", "3"]),
            comp("side", "C", &["v", "1", "2", "9"]),
            comp("far", "A", &["v", "2", "9", "8"]),
        ];
        assert_eq!(folded(&chain), ["bridge"]);
        let mut named = [comp("one", "A", &["v", "1", "2", "3"]), comp("two", "S", &["v", "4", "5", "6"])];
        for c in &mut named {
            c.variant_group = Some("jax".into());
        }
        assert_eq!(folded(&named), ["two"]);
    }

    #[test]
    fn a_plan_finds_the_version_that_plays_it() {
        let mut fast8 = comp("a", "A", &["v", "1", "2", "3"]);
        fast8.style = Some("4-Cost Fast 8".into());
        let mut fast9 = comp("b", "B", &["v", "1", "2", "4"]);
        fast9.style = Some("Fast 9".into());
        let versions = Versions::new(&[&fast8, &fast9]);
        assert_eq!(versions.with_plan(&fast8, "Fast 9").map(|c| c.id.as_str()), Some("b"));
        assert_eq!(versions.with_plan(&fast8, "Fast 8").map(|c| c.id.as_str()), Some("a"));
        assert!(versions.with_plan(&fast8, "Reroll").is_none());
    }

    // Mirrors "orderedVersions puts the main version first and variantDiff reports added and removed units"
    // in src/full-app/tft/model.test.mjs.
    #[test]
    fn ordered_versions_and_variant_diff_match_app() {
        let mut v1 = comp("v1", "A", &["v", "a", "b"]);
        let mut v2 = comp("v2", "S", &["v", "a", "c"]);
        let mut v3 = comp("v3", "B", &["v", "d", "e"]);
        for (i, c) in [&mut v1, &mut v2, &mut v3].into_iter().enumerate() {
            c.variant_group = Some("g".into());
            c.variant_order = Some(i as u32);
        }
        let all = [&v1, &v2, &v3];
        let lead = pick_group_lead(&all).unwrap();
        assert_eq!(lead.id, "v2");
        assert_eq!(
            ordered_versions(lead, &all).iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
            ["v2", "v1", "v3"]
        );

        fn ids<'a>(units: Vec<&'a Unit>) -> Vec<&'a str> {
            units.into_iter().map(|u| u.api_name.as_str()).collect()
        }
        assert_eq!(ids(variant_diff(&v2, &v1, None).added_units), ["b"]);
        assert_eq!(ids(variant_diff(&v2, &v1, None).removed_units), ["c"]);
        assert_eq!(ids(variant_diff(&v1, &v2, None).added_units), ["c"]);
        assert_eq!(ids(variant_diff(&v1, &v2, None).removed_units), ["b"]);

        let catalog: Catalog = serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19, "champions": {}, "items": {}, "traits": {}, "augments": {}, "wisps": {},
                "champion_costs": { "prop": 0 }
            },
            "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {},
            "legends": [], "augment_tiers": {}
        }))
        .unwrap();
        let mut with_prop = v1.clone();
        with_prop.units.push(serde_json::from_value(serde_json::json!({"api_name": "prop", "items": []})).unwrap());
        assert_eq!(ids(variant_diff(&with_prop, &v2, Some(&catalog)).removed_units), ["b"]);

        let mut two_copies = v1.clone();
        two_copies.units.push(serde_json::from_value(serde_json::json!({"api_name": "b", "items": []})).unwrap());
        assert_eq!(ids(variant_diff(&two_copies, &v1, None).removed_units), ["b"]);
        assert_eq!(ids(variant_diff(&v1, &two_copies, None).added_units), ["b"]);
        assert_eq!(ids(variant_diff(&two_copies, &v2, None).removed_units), ["b", "b"]);
    }

    #[test]
    fn ordered_versions_keeps_non_main_order_on_mixed_tiers() {
        let mut v1 = comp("v1", "B", &["v", "a", "b"]);
        let mut v2 = comp("v2", "S", &["v", "a", "c"]);
        let mut v3 = comp("v3", "A", &["v", "d", "e"]);
        for (i, c) in [&mut v1, &mut v2, &mut v3].into_iter().enumerate() {
            c.variant_group = Some("g".into());
            c.variant_order = Some(i as u32);
        }
        let versions = Versions::new(&[&v1, &v2, &v3]);
        assert_eq!(
            versions.of("v1").iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
            ["v2", "v1", "v3"]
        );
    }
}
