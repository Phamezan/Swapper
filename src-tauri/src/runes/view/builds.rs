//! Per-keystone item builds for the preset cards.

use super::*;

/// The 6-item build people build with one preset's keystone, for a champion,
/// role and bracket. Returns `None` (so the card shows nothing) when the
/// champion cannot be mapped, the mode has no lane, or lolalytics has no build;
/// a network problem is treated the same way unless a cached build exists.
pub async fn preset_build_view(
    champion_id: i64,
    position: &str,
    tier: &str,
    keystone: i64,
    most_played: Option<&super::super::RuneSelection>,
) -> Option<PresetBuildView> {
    if champion_id <= 0 || keystone <= 0 {
        return None;
    }
    let lane = lolalytics::lane(position)?;
    let names = data::champion_names().await.ok()?;
    let slug = lolalytics::champion_slug(names.get(&champion_id)?)?;
    let build_load = async {
        let keystone_page = data::keystone_build(&slug, lane, tier, keystone).await.ok().flatten();
        // A keystone page with few games has no build summaries, or no "Highest Win
        // Build"; the champion's own page (already loaded for its overview) usually has both.
        let overview = match &keystone_page {
            Some(page) if page.value.win.is_some() => None,
            _ => super::super::overview::load(&slug, champion_id, Some(lane), tier).await.ok().flatten(),
        };
        (keystone_page, overview)
    };
    let ((keystone_page, overview), item_catalog, pro_pool, catalog) = tokio::join!(
        build_load,
        items::catalog(),
        super::pro::stats_pro_pool(champion_id, position),
        data::catalog(),
    );
    let sourced = match (keystone_page, overview) {
        (Some(mut page), overview) => {
            if let Some(overview) = overview {
                page.value.win = page.value.win.or(overview.value.win);
            }
            page
        }
        (None, Some(overview)) => super::super::provider::Sourced {
            value: lolalytics::KeystoneBuilds { pick: overview.value.build?, win: overview.value.win, pick_runes: overview.value.runes, pick_spells: overview.value.spells },
            provider: overview.provider,
            stale: overview.stale,
            fetched_at: overview.fetched_at,
        },
        (None, None) => return None,
    };
    let item_catalog = item_catalog.unwrap_or_default();
    let item_names = item_catalog.names();
    let catalog = catalog.ok();
    let win_footwear = sourced
        .value
        .win
        .as_ref()
        .is_some_and(|w| super::super::pro_buys::matchup_runes_has_magical_footwear(&w.runes));
    let highest_win = catalog
        .as_ref()
        .ok_or(HighestWinOmission::Unavailable)
        .and_then(|catalog| {
            highest_win_view(
                &sourced.value,
                most_played,
                catalog,
                sourced.stale,
                sourced.fetched_at,
                &item_names,
            )
        })
        .map(|mut win| {
            apply_pro_buys(&mut win.build, position, &pro_pool, &item_catalog, win_footwear);
            win
        });
    let pick_footwear = most_played
        .map(super::super::pro_buys::selection_has_magical_footwear)
        .or_else(|| {
            sourced
                .value
                .pick_runes
                .as_ref()
                .map(super::super::pro_buys::matchup_runes_has_magical_footwear)
        })
        .unwrap_or(false);
    let pick_preset = catalog.as_ref().and_then(|catalog| {
        let selection = sourced.value.pick_runes.as_ref()?.selection(catalog)?;
        if selection.keystone != keystone {
            return None;
        }
        Some(PresetView {
            index: 0,
            title: catalog.name(keystone).unwrap_or_default().to_string(),
            primary_page_id: selection.primary_page_id,
            secondary_page_id: selection.secondary_page_id,
            keystone,
            primary_runes: selection.primary_runes,
            secondary_runes: selection.secondary_runes,
            shards: selection.shards,
            win_pct: sourced.value.pick.core_win_pct,
            play: sourced.value.pick.core_games,
            spells: sourced.value.pick_spells.map(|pair| pair.to_vec()).unwrap_or_default(),
        })
    });
    let mut pick = keystone_build_view(
        sourced.value.pick,
        sourced.stale,
        sourced.fetched_at,
        &item_names,
    );
    apply_pro_buys(&mut pick, position, &pro_pool, &item_catalog, pick_footwear);
    Some(PresetBuildView {
        pick,
        pick_preset,
        highest_win_matches_pick: matches!(highest_win, Err(HighestWinOmission::Duplicate)),
        highest_win: highest_win.ok(),
    })
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum HighestWinOmission {
    Unavailable,
    Duplicate,
}

pub(super) fn highest_win_view(
    builds: &lolalytics::KeystoneBuilds,
    most_played: Option<&super::super::RuneSelection>,
    catalog: &perks::PerkCatalog,
    stale: bool,
    updated_at: Option<i64>,
    item_names: &HashMap<i64, String>,
) -> Result<HighestWinView, HighestWinOmission> {
    let win = builds.win.as_ref().ok_or(HighestWinOmission::Unavailable)?;
    let selection = win
        .runes
        .selection(catalog)
        .ok_or(HighestWinOmission::Unavailable)?;
    super::super::page::validate(&selection, &catalog_index(catalog))
        .map_err(|_| HighestWinOmission::Unavailable)?;
    if most_played.is_some_and(|selection| win.matches_most_played(selection, &builds.pick)) {
        return Err(HighestWinOmission::Duplicate);
    }
    Ok(HighestWinView {
        preset: PresetView {
            index: 0,
            title: catalog
                .name(selection.keystone)
                .unwrap_or("Highest win rate")
                .to_string(),
            primary_page_id: selection.primary_page_id,
            secondary_page_id: selection.secondary_page_id,
            keystone: selection.keystone,
            primary_runes: selection.primary_runes,
            secondary_runes: selection.secondary_runes,
            shards: selection.shards,
            win_pct: win.build.core_win_pct,
            play: win.build.core_games,
            spells: win.spells.map(|pair| pair.to_vec()).unwrap_or_default(),
        },
        build: keystone_build_view(win.build.clone(), stale, updated_at, item_names),
    })
}

/// The display model for one lolalytics build.
pub(in crate::runes) fn keystone_build_view(
    build: lolalytics::KeystoneBuild,
    stale: bool,
    updated_at: Option<i64>,
    item_names: &HashMap<i64, String>,
) -> KeystoneBuildView {
    KeystoneBuildView {
        starters: build
            .starters
            .iter()
            .map(|stack| ItemStackView {
                id: stack.id,
                name: item_names
                    .get(&stack.id)
                    .cloned()
                    .unwrap_or_else(|| format!("Item {}", stack.id)),
                count: stack.count,
            })
            .collect(),
        items: item_views(&build.items, item_names),
        options: build
            .options
            .iter()
            .map(|candidate| {
                let name = item_names
                    .get(&candidate.id)
                    .cloned()
                    .unwrap_or_else(|| format!("Item {}", candidate.id));
                ItemOptionView {
                    id: candidate.id,
                    name,
                    slot: candidate.slot,
                    games: candidate.games,
                    win_pct: candidate.win_pct,
                }
            })
            .collect(),
        games: build.games,
        core_len: build.core_len,
        core_games: build.core_games,
        core_win_pct: build.core_win_pct,
        stale,
        updated_at,
        skill_priority: build.skill_priority,
        skill_order: build.skill_order,
        suggestion: None,
        buy_first: Vec::new(),
        boots_after: None,
    }
}

/// Fills `buy_first` and `boots_after` on a stats build from the same-role pro pool.
pub(in crate::runes) fn apply_pro_buys(
    view: &mut KeystoneBuildView,
    role: &str,
    pool: &[probuilds::ProMatch],
    catalog: &items::Catalog,
    magical_footwear: bool,
) {
    if pool.is_empty() {
        return;
    }
    let item_ids: Vec<i64> = view.items.iter().map(|item| item.id).collect();
    let refs: Vec<&probuilds::ProMatch> = pool.iter().collect();
    let buys = super::super::pro_buys::for_stats_build(
        &item_ids,
        role,
        &refs,
        catalog,
        magical_footwear,
    );
    let names = catalog.names();
    view.buy_first = item_views(&buys.buy_first, &names);
    view.boots_after = buys.boots_after;
}

/// Below this share of games a keystone or 1st item is too rare to suggest as an alternative.
const MIN_OTHER_PICK_PCT: f64 = 10.0;
/// Minimum completed games for a grouped 3-item alternative core.
const MIN_OTHER_CORE_GAMES: u64 = 50;

/// The most played keystone not in `exclude`, among those at
/// [`MIN_OTHER_PICK_PCT`] or more.
fn other_keystone(shares: &[lolalytics::KeystoneShare], exclude: &[i64], is_keystone: impl Fn(i64) -> bool) -> Option<i64> {
    shares
        .iter()
        .filter(|share| share.pick_pct >= MIN_OTHER_PICK_PCT && !exclude.contains(&share.id) && is_keystone(share.id))
        .max_by(|a, b| a.pick_pct.total_cmp(&b.pick_pct))
        .map(|share| share.id)
}

/// First non-boot item in a core path, used to identify a build's defining 1st item.
fn first_non_boot(items: &[i64], is_boots: impl Fn(i64) -> bool) -> Option<i64> {
    items.iter().copied().find(|id| *id > 0 && !is_boots(*id))
}

/// Most played non-boot 1st item not already shown, among those at
/// [`MIN_OTHER_PICK_PCT`] or more.
fn other_first_item(
    shares: &[lolalytics::FirstItemShare],
    shown_first: &[i64],
    is_boots: impl Fn(i64) -> bool,
) -> Option<i64> {
    shares
        .iter()
        .filter(|share| {
            share.pick_pct >= MIN_OTHER_PICK_PCT
                && share.id > 0
                && !is_boots(share.id)
                && !shown_first.contains(&share.id)
        })
        .max_by(|a, b| a.pick_pct.total_cmp(&b.pick_pct))
        .map(|share| share.id)
}

#[derive(Debug, Clone, PartialEq)]
struct GroupedCore {
    items: [i64; 3],
    games: u64,
    win_pct: f64,
}

/// Picks the most played 3-item core containing `alt_first` and none of
/// `excluded`, merging boot-order permutations of the same 3-item set.
fn best_core_for_first_item(
    rows: &[lolalytics::CoreBuildRow],
    alt_first: i64,
    excluded: &[i64],
) -> Option<GroupedCore> {
    struct Acc {
        best_order: [i64; 3],
        best_order_games: u64,
        games: u64,
        weighted_wr: f64,
    }
    let mut by_set: HashMap<[i64; 3], Acc> = HashMap::new();
    for row in rows {
        if row.games == 0
            || !row.items.contains(&alt_first)
            || row.items.iter().any(|id| excluded.contains(id))
        {
            continue;
        }
        let mut key = row.items;
        key.sort_unstable();
        let entry = by_set.entry(key).or_insert_with(|| Acc {
            best_order: row.items,
            best_order_games: 0,
            games: 0,
            weighted_wr: 0.0,
        });
        if row.games > entry.best_order_games {
            entry.best_order = row.items;
            entry.best_order_games = row.games;
        }
        entry.games += row.games;
        entry.weighted_wr += row.win_pct * row.games as f64;
    }
    by_set
        .into_values()
        .filter(|acc| acc.games >= MIN_OTHER_CORE_GAMES)
        .max_by(|a, b| {
            a.games
                .cmp(&b.games)
                .then_with(|| (a.weighted_wr / a.games as f64).total_cmp(&(b.weighted_wr / b.games as f64)))
        })
        .map(|acc| {
            let win_pct = ((acc.weighted_wr / acc.games as f64) * 100.0).round() / 100.0;
            GroupedCore {
                items: acc.best_order,
                games: acc.games,
                win_pct,
            }
        })
}

fn alt_item_build_view(
    overview: &super::super::provider::Sourced<super::super::overview::Overview>,
    selection: super::super::RuneSelection,
    position: &str,
    pro_pool: &[probuilds::ProMatch],
    item_catalog: &items::Catalog,
) -> Option<HighestWinView> {
    let base_build = overview.value.build.as_ref()?;
    let is_boots = |id: i64| {
        if item_catalog.has_boots() {
            item_catalog.is_boots(id)
        } else {
            items::is_known_boots(id)
        }
    };
    let mut shown_first = Vec::new();
    if let Some(first) = first_non_boot(&base_build.items, is_boots) {
        shown_first.push(first);
    }
    if let Some(win) = overview.value.win.as_ref() {
        if !win.matches_most_played(&selection, base_build) {
            if let Some(first) = first_non_boot(&win.build.items, is_boots) {
                if !shown_first.contains(&first) {
                    shown_first.push(first);
                }
            }
        }
    }
    let alt_first = other_first_item(&overview.value.first_items, &shown_first, is_boots)?;
    let core = best_core_for_first_item(&overview.value.core_sets, alt_first, &shown_first)?;
    let (items, options) = lolalytics::complete_core_path(core.items, &base_build.slots, &shown_first);
    let build = lolalytics::KeystoneBuild {
        starters: base_build.starters.clone(),
        items,
        options,
        games: base_build.games,
        core_len: 3,
        core_games: core.games,
        core_win_pct: Some(core.win_pct),
        skill_priority: base_build.skill_priority.clone(),
        skill_order: overview.value.skill_order.clone().or_else(|| base_build.skill_order.clone()),
        slots: base_build.slots.clone(),
        patch: base_build.patch.clone(),
    };
    let item_names = item_catalog.names();
    let title = item_names
        .get(&alt_first)
        .cloned()
        .unwrap_or_else(|| "Alternative".to_string());
    let footwear = super::super::pro_buys::selection_has_magical_footwear(&selection);
    let mut build_view = keystone_build_view(build, overview.stale, overview.fetched_at, &item_names);
    apply_pro_buys(&mut build_view, position, pro_pool, item_catalog, footwear);
    Some(HighestWinView {
        preset: PresetView {
            index: 0,
            title,
            primary_page_id: selection.primary_page_id,
            secondary_page_id: selection.secondary_page_id,
            keystone: selection.keystone,
            primary_runes: selection.primary_runes,
            secondary_runes: selection.secondary_runes,
            shards: selection.shards,
            win_pct: Some(core.win_pct),
            play: core.games,
            spells: overview.value.spells.map(|pair| pair.to_vec()).unwrap_or_default(),
        },
        build: build_view,
    })
}

enum OtherSource {
    Keystone {
        catalog: perks::PerkCatalog,
        page: super::super::provider::Sourced<lolalytics::KeystoneBuilds>,
        selection: super::super::RuneSelection,
    },
    ItemCore {
        overview: super::super::provider::Sourced<super::super::overview::Overview>,
        selection: super::super::RuneSelection,
    },
}

/// An alternative build beside `Most played` and `Highest WR`: prefers a common
/// second keystone (`>= 10%` pick rate, e.g. Phase Rush beside First Strike),
/// and falls back to a distinct 1st-item build path under the main keystone
/// (e.g. Hextech Rocketbelt beside Heartsteel on Cho'Gath) when one keystone
/// dominates.
pub async fn other_build_view(champion_id: i64, position: &str, tier: &str, exclude: &[i64]) -> Option<HighestWinView> {
    if champion_id <= 0 {
        return None;
    }
    let lane = lolalytics::lane(position)?;
    let names = data::champion_names().await.ok()?;
    let slug = lolalytics::champion_slug(names.get(&champion_id)?)?;
    let other_load = async {
        let catalog = data::catalog().await.ok()?;
        let overview = super::super::overview::load(&slug, champion_id, Some(lane), tier).await.ok().flatten()?;
        let keystones: Vec<i64> = catalog.trees().flat_map(|tree| catalog.keystones(tree.id)).collect();
        if let Some(keystone) = other_keystone(&overview.value.keystones, exclude, |id| keystones.contains(&id)) {
            if let Some(page) = data::keystone_build(&slug, lane, tier, keystone).await.ok().flatten() {
                if let Some(selection) = page.value.pick_runes.as_ref().and_then(|r| r.selection(&catalog)) {
                    if super::super::page::validate(&selection, &catalog_index(&catalog)).is_ok() {
                        return Some(OtherSource::Keystone { catalog, page, selection });
                    }
                }
            }
        }
        let selection = overview.value.runes.as_ref()?.selection(&catalog)?;
        super::super::page::validate(&selection, &catalog_index(&catalog)).ok()?;
        Some(OtherSource::ItemCore { overview, selection })
    };
    let (loaded, item_catalog, pro_pool) = tokio::join!(
        other_load,
        items::catalog(),
        super::pro::stats_pro_pool(champion_id, position),
    );
    let item_catalog = item_catalog.unwrap_or_default();
    match loaded? {
        OtherSource::Keystone { catalog, page, selection } => {
            let item_names = item_catalog.names();
            let build = page.value.pick;
            let core_win_pct = build.core_win_pct;
            let core_games = build.core_games;
            let footwear = super::super::pro_buys::selection_has_magical_footwear(&selection);
            let mut build_view = keystone_build_view(build, page.stale, page.fetched_at, &item_names);
            apply_pro_buys(&mut build_view, position, &pro_pool, &item_catalog, footwear);
            Some(HighestWinView {
                preset: PresetView {
                    index: 0,
                    title: catalog.name(selection.keystone).unwrap_or("Other").to_string(),
                    primary_page_id: selection.primary_page_id,
                    secondary_page_id: selection.secondary_page_id,
                    keystone: selection.keystone,
                    primary_runes: selection.primary_runes,
                    secondary_runes: selection.secondary_runes,
                    shards: selection.shards,
                    win_pct: core_win_pct,
                    play: core_games,
                    spells: page.value.pick_spells.map(|pair| pair.to_vec()).unwrap_or_default(),
                },
                build: build_view,
            })
        }
        OtherSource::ItemCore { overview, selection } => {
            alt_item_build_view(&overview, selection, position, &pro_pool, &item_catalog)
        }
    }
}

#[cfg(test)]
mod other_tests {
    use super::*;

    fn share(id: i64, pick_pct: f64) -> lolalytics::KeystoneShare {
        lolalytics::KeystoneShare { id, pick_pct, games: 100 }
    }

    fn first_share(id: i64, pick_pct: f64, games: u64) -> lolalytics::FirstItemShare {
        lolalytics::FirstItemShare { id, pick_pct, win_pct: Some(53.0), games }
    }

    fn core_row(items: [i64; 3], win_pct: f64, games: u64) -> lolalytics::CoreBuildRow {
        lolalytics::CoreBuildRow { items, win_pct, pick_pct: 3.0, games }
    }

    #[test]
    fn other_is_the_most_played_keystone_not_already_shown() {
        // Kha'Zix jungle, Diamond+: First Strike 48.7%, Phase Rush 29.6%, Dark Harvest 19.5%; 8105 is a minor rune.
        let shares = [share(8369, 48.7), share(8230, 29.6), share(8128, 19.5), share(8105, 60.0), share(8010, 0.8)];
        let keystone = |id: i64| id != 8105;
        assert_eq!(other_keystone(&shares, &[8369], keystone), Some(8230));
        assert_eq!(other_keystone(&shares, &[8369, 8230], keystone), Some(8128));
        assert_eq!(other_keystone(&shares, &[8369, 8230, 8128], keystone), None, "0.8% is too rare");
    }

    #[test]
    fn alt_first_item_skips_boots_shown_first_items_and_rare_picks() {
        // Cho'Gath jungle: Heartsteel 69.2%, Rocketbelt 27.2%, Dead Man's 1.0%.
        let shares = [
            first_share(3009, 59.8, 102_014),
            first_share(3084, 69.2, 117_943),
            first_share(3152, 27.2, 46_347),
            first_share(3742, 1.0, 1_755),
        ];
        assert_eq!(other_first_item(&shares, &[3084], items::is_known_boots), Some(3152));
        assert_eq!(other_first_item(&shares, &[3084, 3152], items::is_known_boots), None);
    }

    #[test]
    fn best_core_merges_boot_permutations_and_excludes_primary_first_item() {
        let rows = [
            core_row([3084, 3009, 3742], 56.54, 32_817),
            // Hybrid with Heartsteel must be excluded when Heartsteel is already shown.
            core_row([3152, 3009, 3084], 51.41, 15_000),
            // Rocketbelt + Swifties + Dead Man's in two boot orders: 6951 + 2922 = 9873.
            core_row([3152, 3009, 3742], 54.91, 6_951),
            core_row([3009, 3152, 3742], 53.32, 2_922),
            // Rocketbelt + Swifties + Riftmaker: 4991.
            core_row([3152, 3009, 4633], 54.74, 4_991),
        ];
        let best = best_core_for_first_item(&rows, 3152, &[3084]).unwrap();
        assert_eq!(best.items, [3152, 3009, 3742]);
        assert_eq!(best.games, 9_873);
        let expected_wr = (((54.91_f64 * 6951.0 + 53.32 * 2922.0) / 9873.0) * 100.0).round() / 100.0;
        assert_eq!(best.win_pct, expected_wr);
    }

    #[test]
    fn best_core_ignores_tiny_samples() {
        let rows = [core_row([3152, 3009, 4633], 70.0, 20)];
        assert!(best_core_for_first_item(&rows, 3152, &[3084]).is_none());
    }
}
