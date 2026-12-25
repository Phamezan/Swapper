use super::model::{BambooChampionItems, Catalog, Comp, Source, Unit};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) type HeldItems = BTreeMap<String, u8>;

pub(crate) const MAX_HELD: u8 = 9;

pub(crate) fn is_thiefs_gloves(id: &str) -> bool {
    matches!(id, "DA_ThiefsGloves" | "DA_ThiefsGlovesRadiant")
}

/// Thief's Gloves fills all three item slots, so it never shares a build.
pub(crate) fn sanitize_comp_items(comps: &mut [Comp]) {
    for comp in comps {
        for unit in comp.units.iter_mut().chain(comp.alt_builds.iter_mut()) {
            let Some(index) = unit.items.iter().position(|id| is_thiefs_gloves(id)) else {
                continue;
            };
            let gloves = unit.items[index].clone();
            unit.items = vec![gloves];
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, Ord, PartialEq, PartialOrd)]
pub(crate) enum ItemFamily {
    #[default]
    Components,
    Completed,
    Artifacts,
    Radiant,
    Emblems,
}

impl ItemFamily {
    pub(crate) const ALL: [Self; 5] = [
        Self::Components,
        Self::Completed,
        Self::Artifacts,
        Self::Radiant,
        Self::Emblems,
    ];

    pub(crate) const fn label(self) -> &'static str {
        match self {
            Self::Components => "Components",
            Self::Completed => "Completed",
            Self::Artifacts => "Artifacts",
            Self::Radiant => "Radiant",
            Self::Emblems => "Emblems",
        }
    }

    pub(crate) const fn icon_id(self) -> &'static str {
        match self {
            Self::Components => "DA_RandomComponent",
            Self::Completed => "DA_RandomCompletedItem",
            Self::Artifacts => "DA_AnvilArtifact",
            Self::Radiant => "DA_RandomRadiantItem",
            Self::Emblems => "DA_RandomEmblem",
        }
    }
}

impl Catalog {
    fn component_ids(&self) -> &BTreeSet<String> {
        self.component_ids.get_or_init(|| {
            self.assets
                .items
                .values()
                .flat_map(|item| item.composition.iter().cloned())
                .collect()
        })
    }
}

fn is_component(id: &str, catalog: &Catalog) -> bool {
    id.contains("_Component_") || catalog.component_ids().contains(id)
}

fn is_radiant(id: &str) -> bool {
    id.ends_with("Radiant") || id.ends_with("_Radiant")
}

/// A Radiant item answers to the completed item it upgrades.
pub(crate) fn base_item<'a>(id: &'a str, catalog: &Catalog) -> &'a str {
    // Mirrors radiantBase in src/full-app/tft/model.ts.
    let base = id
        .strip_suffix("_Radiant")
        .or_else(|| id.strip_suffix("Radiant"));
    base.filter(|base| catalog.assets.items.contains_key(*base))
        .unwrap_or(id)
}

pub(crate) fn item_family(id: &str, catalog: &Catalog) -> Option<ItemFamily> {
    let item = catalog.assets.items.get(id)?;
    if catalog.item_traits.contains_key(id) || id.ends_with("_Emblem") {
        Some(ItemFamily::Emblems)
    } else if is_radiant(id) {
        Some(ItemFamily::Radiant)
    } else if id.starts_with("DA_Artifact_") {
        Some(ItemFamily::Artifacts)
    } else if is_component(id, catalog) {
        Some(ItemFamily::Components)
    } else if !item.composition.is_empty() {
        Some(ItemFamily::Completed)
    } else {
        None
    }
}

/// Usable items for every non-empty family, in `ItemFamily::ALL` order. Each family's
/// ids keep `family_items` order: lowercase display name, catalog-key tiebreak.
pub(crate) fn usable_items_by_family(
    catalog: &Catalog,
    comps: &[&Comp],
) -> Vec<(ItemFamily, Vec<String>)> {
    let mut used_bases = BTreeSet::new();
    let mut used_parts = BTreeSet::new();
    for comp in comps {
        for unit in comp.units.iter().chain(comp.alt_builds.iter()) {
            for item in &unit.items {
                let base = base_item(item, catalog);
                used_bases.insert(base);
                if let Some(asset) = catalog.assets.items.get(base) {
                    for part in &asset.composition {
                        used_parts.insert(part.as_str());
                    }
                }
            }
        }
    }
    let mut by_family: BTreeMap<ItemFamily, Vec<String>> = BTreeMap::new();
    for id in catalog.assets.items.keys() {
        let Some(family) = item_family(id, catalog) else { continue };
        let base = base_item(id, catalog);
        if used_bases.contains(base) || (is_component(base, catalog) && used_parts.contains(base)) {
            by_family.entry(family).or_default().push(id.clone());
        }
    }
    for ids in by_family.values_mut() {
        ids.sort_by_key(|id| {
            catalog
                .assets
                .items
                .get(id)
                .map_or_else(String::new, |item| item.name.to_ascii_lowercase())
        });
    }
    ItemFamily::ALL
        .into_iter()
        .filter_map(|family| by_family.remove(&family).map(|ids| (family, ids)))
        .collect()
}

/// Carries whose alt build differs from their main build and can flip.
pub(crate) fn alt_build_carries(comp: &Comp) -> BTreeSet<String> {
    comp.alt_builds
        .iter()
        .filter(|alt| !alt.items.is_empty())
        .filter(|alt| {
            comp.units
                .iter()
                .any(|unit| unit.api_name == alt.api_name && !unit.items.is_empty())
        })
        .map(|alt| alt.api_name.clone())
        .collect()
}

pub(crate) fn carry_items<'a>(
    comp: &'a Comp,
    api_name: &str,
    alt: bool,
) -> Option<&'a [String]> {
    let unit = if alt {
        comp.alt_builds.iter().find(|unit| unit.api_name == api_name)
    } else {
        comp.units.iter().find(|unit| unit.api_name == api_name)
    }?;
    (!unit.items.is_empty()).then_some(unit.items.as_slice())
}

/// Alternative item build for a unit from the active comp's alt_builds or Bamboo's
/// per-unit alternatives. Mirrors unitAltBuild in src/full-app/tft/model.ts, which has no
/// planner and so always gets a comp.
pub(crate) fn unit_alt_build(
    comp: Option<&Comp>,
    api_name: &str,
    champion_items: Option<&BTreeMap<String, BambooChampionItems>>,
) -> Vec<String> {
    if let Some(alt) = comp
        .and_then(|comp| comp.alt_builds.iter().find(|unit| unit.api_name == api_name && !unit.items.is_empty()))
    {
        return alt.items.iter().take(3).cloned().collect();
    }
    if let Some(comp) = comp.filter(|comp| comp.source == Source::Bamboo) {
        if let Some(items) = comp.itemizations.get(api_name) {
            if !items.alt.is_empty() {
                return items.alt.iter().take(3).cloned().collect();
            }
        }
    }
    champion_items
        .and_then(|items| items.get(api_name))
        .map(|row| row.items.alt.iter().take(3).cloned().collect())
        .unwrap_or_default()
}

fn build_hits(held: &str, built: &str, catalog: &Catalog) -> bool {
    let held = base_item(held, catalog);
    let built = base_item(built, catalog);
    if held == built {
        return true;
    }
    let Some(item) = catalog.assets.items.get(built) else {
        return false;
    };
    is_component(held, catalog) && item.composition.iter().any(|part| part.as_str() == held)
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ItemStartMatch {
    /// Distinct held item types this comp can use.
    pub score: u32,
    pub item: String,
    /// The item listed on `unit` that `item` matches directly or builds into.
    pub target: String,
    pub unit: String,
    pub alt: bool,
}

fn better_match(
    next_item: &str,
    next_target: &str,
    next_alt: bool,
    prev: Option<&(String, String, String, bool)>,
) -> bool {
    let Some((prev_item, prev_target, _, prev_alt)) = prev else {
        return true;
    };
    if *prev_alt != next_alt {
        return !next_alt;
    }
    let next_direct = next_item == next_target;
    let prev_direct = prev_item == prev_target;
    next_direct && !prev_direct
}

fn builds(comp: &Comp) -> impl Iterator<Item = (&Unit, bool)> {
    comp.units
        .iter()
        .filter(|unit| !unit.items.is_empty())
        .map(|unit| (unit, false))
        .chain(
            comp.alt_builds
                .iter()
                .filter(|unit| !unit.items.is_empty())
                .map(|unit| (unit, true)),
        )
}

pub(crate) fn item_start_match(
    comp: &Comp,
    held: &HeldItems,
    catalog: &Catalog,
) -> Option<ItemStartMatch> {
    let mut matched = BTreeSet::new();
    let mut note: Option<(String, String, String, bool)> = None;
    for (unit, alt) in builds(comp) {
        for item in &unit.items {
            for held_id in held.keys() {
                if build_hits(held_id, item, catalog) {
                    matched.insert(held_id.clone());
                    if better_match(held_id, item, alt, note.as_ref()) {
                        note = Some((held_id.clone(), item.clone(), unit.api_name.clone(), alt));
                    }
                }
            }
        }
    }
    let (item, target, unit, alt) = note?;
    Some(ItemStartMatch {
        score: matched.len() as u32,
        item,
        target,
        unit,
        alt,
    })
}

#[cfg(test)]
mod tests {

    #[test]
    fn underscored_radiant_id_matches_base_item() {
        assert_eq!(base_item("DA_GuinsoosRageblade_Radiant", &catalog()), "DA_GuinsoosRageblade");
    }

    use super::*;

    fn catalog() -> Catalog {
        serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19,
                "champions": {},
                "items": {
                    "DA_Component_RecurveBow": {"name": "Recurve Bow"},
                    "DA_Component_BFSword": {"name": "B. F. Sword"},
                    "DA_GuinsoosRageblade": {"name": "Guinsoo's Rageblade",
                        "composition": ["DA_Component_RecurveBow", "DA_Component_RecurveBow"]},
                    "DA_InfinityEdge": {"name": "Infinity Edge",
                        "composition": ["DA_Component_BFSword", "DA_Component_RecurveBow"]},
                    "DA_GuinsoosRagebladeRadiant": {"name": "Radiant Guinsoo's Rageblade"},
                    "DA_Artifact_StatikkShiv": {"name": "Statikk Shiv"},
                    "DA_Jazz19_Emblem": {"name": "Jazz Emblem",
                        "composition": ["DA_Component_BFSword", "DA_Component_BFSword"]}
                },
                "augments": {}, "wisps": {}, "traits": {}
            },
            "champion_traits": {}, "trait_breakpoints": {},
            "item_traits": {"DA_Jazz19_Emblem": "DA_Jazz19"},
            "augment_tiers": {}, "legends": []
        }))
        .unwrap()
    }

    fn unit(api_name: &str, items: &[&str]) -> Unit {
        Unit {
            api_name: api_name.into(),
            stars: None,
            items: items.iter().map(|id| (*id).into()).collect(),
            board_index: None,
        }
    }

    fn comp(units: Vec<Unit>, alt: Vec<Unit>) -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": "c", "name": "Comp", "tier": "A", "source": "TFTAcademy",
            "source_url": "", "units": units, "alt_builds": alt
        }))
        .unwrap()
    }

    fn held(ids: &[&str]) -> HeldItems {
        ids.iter().map(|id| ((*id).into(), 1)).collect()
    }

    fn usable(catalog: &Catalog, comps: &[&Comp], family: ItemFamily) -> Vec<String> {
        usable_items_by_family(catalog, comps)
            .into_iter()
            .find(|(f, _)| *f == family)
            .map_or_else(Vec::new, |(_, ids)| ids)
    }

    #[test]
    fn thiefs_gloves_is_solo_in_main_and_alt_builds() {
        let mut comps = vec![comp(
            vec![unit("A", &["DA_ThiefsGloves", "DA_GuinsoosRageblade"])],
            vec![unit("A", &["DA_InfinityEdge", "DA_ThiefsGlovesRadiant"])],
        )];
        sanitize_comp_items(&mut comps);
        assert_eq!(comps[0].units[0].items, ["DA_ThiefsGloves"]);
        assert_eq!(comps[0].alt_builds[0].items, ["DA_ThiefsGlovesRadiant"]);
    }

    #[test]
    fn alt_toggle_needs_an_alt_build_on_a_main_carry() {
        let comp = comp(
            vec![unit("A", &["DA_InfinityEdge"]), unit("B", &[])],
            vec![
                unit("A", &["DA_GuinsoosRageblade"]),
                unit("B", &["DA_GuinsoosRageblade"]),
                unit("C", &["DA_GuinsoosRageblade"]),
            ],
        );
        assert_eq!(alt_build_carries(&comp).into_iter().collect::<Vec<_>>(), ["A"]);
    }

    #[test]
    fn unit_alt_build_prefers_comp_alt_builds_then_bamboo_alternatives() {
        let base = comp(
            vec![unit("A", &["DA_InfinityEdge"])],
            vec![unit("A", &["X", "Y", "Z", "W"])],
        );
        assert_eq!(unit_alt_build(Some(&base), "A", None), ["X", "Y", "Z"]);
        assert!(unit_alt_build(Some(&base), "B", None).is_empty());

        let bamboo: Comp = serde_json::from_value(serde_json::json!({
            "id": "b", "name": "Bamboo", "tier": "A", "source": "Bamboo",
            "source_url": "", "units": [],
            "itemizations": {"A": {"best": [], "alt": ["DA_GiantSlayer"], "radiant": [], "artifact": [], "emblem": []}}
        }))
        .unwrap();
        assert_eq!(unit_alt_build(Some(&bamboo), "A", None), ["DA_GiantSlayer"]);

        let plain = comp(vec![unit("A", &["DA_InfinityEdge"])], vec![]);
        let guide: BTreeMap<String, BambooChampionItems> = serde_json::from_value(serde_json::json!({
            "A": {"role": "", "best": [], "alt": ["DA_Guardbreaker"], "radiant": [], "artifact": [], "emblem": []}
        }))
        .unwrap();
        assert_eq!(unit_alt_build(Some(&plain), "A", Some(&guide)), ["DA_Guardbreaker"]);
        assert_eq!(unit_alt_build(None, "A", Some(&guide)), ["DA_Guardbreaker"]);
    }

    #[test]
    fn item_start_matches_components_completed_radiant_artifact_and_emblem() {
        let catalog = catalog();
        let base = comp(
            vec![
                unit("Vayne", &["DA_Component_RecurveBow", "DA_Artifact_StatikkShiv"]),
                unit("Jhin", &["DA_InfinityEdge", "DA_Jazz19_Emblem"]),
            ],
            vec![unit("Vayne", &["DA_GuinsoosRagebladeRadiant"])],
        );
        for (held_id, target_id, alt) in [
            ("DA_Component_BFSword", "DA_InfinityEdge", false),
            ("DA_InfinityEdge", "DA_InfinityEdge", false),
            ("DA_GuinsoosRageblade", "DA_GuinsoosRagebladeRadiant", true),
            ("DA_Artifact_StatikkShiv", "DA_Artifact_StatikkShiv", false),
            ("DA_Jazz19_Emblem", "DA_Jazz19_Emblem", false),
        ] {
            let hit = item_start_match(&base, &held(&[held_id]), &catalog)
                .unwrap_or_else(|| panic!("no match for {held_id}"));
            assert_eq!(hit.alt, alt, "{held_id}");
            assert_eq!(hit.target, target_id, "{held_id}");
            assert_eq!(hit.score, 1, "{held_id}");
        }
        assert!(item_start_match(&base, &held(&["DA_Component_ChainVest"]), &catalog).is_none());
        let no_artifacts = comp(vec![unit("Jhin", &["DA_InfinityEdge"])], vec![]);
        assert!(usable(&catalog, &[&no_artifacts], ItemFamily::Artifacts).is_empty());
        assert!(usable(&catalog, &[&no_artifacts], ItemFamily::Emblems).is_empty());
        assert_eq!(
            usable(&catalog, &[&no_artifacts], ItemFamily::Completed),
            vec!["DA_InfinityEdge"]
        );
        assert_eq!(
            usable(&catalog, &[&no_artifacts], ItemFamily::Components),
            vec!["DA_Component_BFSword", "DA_Component_RecurveBow"]
        );
        let all = item_start_match(
            &base,
            &held(&["DA_Component_BFSword", "DA_Artifact_StatikkShiv"]),
            &catalog,
        )
        .unwrap();
        assert_eq!(all.score, 2);
    }

    #[test]
    fn usable_items_by_family_matches_per_family_queries() {
        let catalog = catalog();
        let c = comp(
            vec![
                unit(
                    "Jhin",
                    &[
                        "DA_InfinityEdge",
                        "DA_Artifact_StatikkShiv",
                        "DA_Jazz19_Emblem",
                    ],
                ),
                unit("Vayne", &["DA_GuinsoosRageblade"]),
            ],
            vec![unit("Vayne", &["DA_GuinsoosRagebladeRadiant"])],
        );
        let grouped = usable_items_by_family(&catalog, &[&c]);
        let grouped: Vec<(ItemFamily, Vec<&str>)> = grouped
            .iter()
            .map(|(family, ids)| (*family, ids.iter().map(String::as_str).collect()))
            .collect();
        assert_eq!(
            grouped,
            vec![
                (
                    ItemFamily::Components,
                    vec!["DA_Component_BFSword", "DA_Component_RecurveBow"]
                ),
                (ItemFamily::Completed, vec!["DA_GuinsoosRageblade", "DA_InfinityEdge"]),
                (ItemFamily::Artifacts, vec!["DA_Artifact_StatikkShiv"]),
                (ItemFamily::Radiant, vec!["DA_GuinsoosRagebladeRadiant"]),
                (ItemFamily::Emblems, vec!["DA_Jazz19_Emblem"]),
            ]
        );
        let empty: [&Comp; 0] = [];
        assert!(usable_items_by_family(&catalog, &empty).is_empty());
    }

    #[test]
    fn item_families_separate_the_catalog() {
        let catalog = catalog();
        assert_eq!(item_family("DA_Component_RecurveBow", &catalog), Some(ItemFamily::Components));
        assert_eq!(item_family("DA_InfinityEdge", &catalog), Some(ItemFamily::Completed));
        assert_eq!(item_family("DA_Artifact_StatikkShiv", &catalog), Some(ItemFamily::Artifacts));
        assert_eq!(item_family("DA_GuinsoosRagebladeRadiant", &catalog), Some(ItemFamily::Radiant));
        assert_eq!(item_family("DA_Jazz19_Emblem", &catalog), Some(ItemFamily::Emblems));
    }
}
