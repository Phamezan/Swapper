//! View models for the Champion tab beyond matchups: the lane tier list and a
//! champion's overview with its most common build. Shared by the desktop
//! flyout and the phone remote.

use std::collections::{HashMap, HashSet};

use super::data;
use super::duos::{self, DuoList};
use super::items;
use super::lolalytics;
use super::overview::{self, Damage, Overview};
use super::provider::Sourced;
use super::tier_history;
use super::tierlist::{self, TierList, TierRow};
use super::view::{self, ItemView, KeystoneBuildView};

// ---------------------------------------------------------------------------
// Tier list
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TierRowView {
    pub champion_id: i64,
    pub name: String,
    /// Swapper's percentile tier label, "S+" to "D".
    pub tier: String,
    pub win_pct: f64,
    pub pick_pct: f64,
    pub ban_pct: f64,
    pub games: u64,
    /// The previous patch's tier label, when it had enough games on both patches.
    pub prev_tier: Option<String>,
    /// Win rate now minus about a week ago (same patch, enough games both times).
    pub week_win_delta: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TierListView {
    pub rows: Vec<TierRowView>,
    /// True when no list could be loaded.
    pub unavailable: bool,
    pub stale: bool,
    pub updated_at: Option<i64>,
}

/// The tier list for a Swapper role (`mid`, `adc`, ...) and rank bracket.
pub async fn tier_list_view(position: &str, tier: &str) -> TierListView {
    let lane = lolalytics::lane(position);
    let found = match lane {
        Some(lane) => tierlist::load(lane, tier).await.ok().flatten(),
        None => None,
    };
    let deltas = match (lane, &found) {
        (Some(lane), Some(found)) => match &found.value.patch {
            Some(info) => tier_history::week_deltas(lane, tier, &info.patch, &found.value.rows, tierlist::min_games(tier), found.stale),
            None => HashMap::new(),
        },
        _ => HashMap::new(),
    };
    let names = data::champion_names().await.unwrap_or_default();
    build_tier_list(found, &names, &deltas)
}

fn build_tier_list(found: Option<Sourced<TierList>>, names: &HashMap<i64, String>, deltas: &HashMap<i64, f64>) -> TierListView {
    let Some(sourced) = found else {
        return TierListView {
            rows: Vec::new(),
            unavailable: true,
            stale: false,
            updated_at: None,
        };
    };
    let rows = sourced
        .value
        .rows
        .iter()
        // A champion the client does not know yet has no name to show.
        .filter_map(|row| {
            Some(TierRowView {
                champion_id: row.champion_id,
                name: names.get(&row.champion_id)?.clone(),
                tier: row.label().to_string(),
                win_pct: row.win_pct,
                pick_pct: row.pick_pct,
                ban_pct: row.ban_pct,
                games: row.games,
                prev_tier: row.prev_tier.map(|tier| tierlist::tier_label(tier).to_string()),
                week_win_delta: deltas.get(&row.champion_id).copied(),
            })
        })
        .collect();
    TierListView {
        rows,
        unavailable: false,
        stale: sourced.stale,
        updated_at: sourced.fetched_at,
    }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuoRowView {
    pub adc_id: i64,
    pub adc_name: String,
    pub support_id: i64,
    pub support_name: String,
    pub tier: String,
    pub win_pct: f64,
    /// Current-patch games together; 0 when only the previous patch had it.
    pub games: u64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuoListView {
    pub rows: Vec<DuoRowView>,
    pub unavailable: bool,
    pub stale: bool,
    pub updated_at: Option<i64>,
}

/// The best ADC + Support pairs for a rank bracket, from u.gg.
pub async fn duo_list_view(tier: &str) -> DuoListView {
    let found = duos::load(tier).await;
    let names = data::champion_names().await.unwrap_or_default();
    build_duo_list(found, &names)
}

fn build_duo_list(found: Option<Sourced<DuoList>>, names: &HashMap<i64, String>) -> DuoListView {
    let Some(sourced) = found else {
        return DuoListView { rows: Vec::new(), unavailable: true, stale: false, updated_at: None };
    };
    let rows = sourced
        .value
        .duos
        .iter()
        .filter_map(|duo| {
            Some(DuoRowView {
                adc_id: duo.adc_id,
                adc_name: names.get(&duo.adc_id)?.clone(),
                support_id: duo.support_id,
                support_name: names.get(&duo.support_id)?.clone(),
                tier: tierlist::tier_label(duo.tier).to_string(),
                win_pct: duo.win_pct,
                games: duo.games,
            })
        })
        .collect();
    DuoListView { rows, unavailable: false, stale: sourced.stale, updated_at: sourced.fetched_at }
}

// ---------------------------------------------------------------------------
// Overview and build summary
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewStatsView {
    /// Our tier-list tier (`S+` to `D`); `None` when the champion is not in that lane's list.
    pub tier: Option<String>,
    pub win_pct: f64,
    pub avg_win_pct: f64,
    /// `win_pct` minus the champion's average win rate.
    pub delta: f64,
    pub pick_pct: f64,
    pub ban_pct: f64,
    pub games: u64,
    /// 1-based position in the tier list, with `rank_total` its length.
    pub rank: Option<u32>,
    pub rank_total: Option<u32>,
    pub patch: String,
}

/// Share of damage dealt by type, in percent.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DamageView {
    pub physical: f64,
    pub magic: f64,
    pub true_damage: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionRunesView {
    pub keystone: i64,
    pub primary_runes: Vec<i64>,
    pub secondary_runes: Vec<i64>,
    pub shards: Vec<i64>,
}

/// What the champion probably builds. Read-only; nothing applies from it.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionBuildView {
    pub runes: Option<ChampionRunesView>,
    pub spells: Vec<i64>,
    pub items: KeystoneBuildView,
    /// Ability order for levels 1-15.
    pub skill_order: Option<String>,
    /// The wider bracket this build came from when the chosen one had none.
    pub from_tier: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotItemStatView {
    pub id: i64,
    pub name: String,
    pub win_pct: f64,
    pub pick_pct: f64,
    pub games: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CorePathView {
    pub items: Vec<ItemView>,
    pub first_item_id: i64,
    pub win_pct: f64,
    pub pick_pct: f64,
    pub games: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionItemStatsView {
    pub cores2: Vec<CorePathView>,
    pub cores3: Vec<CorePathView>,
    pub first_items: Vec<ItemView>,
    pub boots: Vec<SlotItemStatView>,
    pub slots: [Vec<SlotItemStatView>; 5],
    pub from_tier: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildKeystoneView {
    pub id: i64,
    pub games: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampionOverviewView {
    pub champion_id: i64,
    /// The Swapper role the page is for, or empty if unknown.
    pub position: String,
    pub stats: Option<OverviewStatsView>,
    pub damage: Option<DamageView>,
    pub build: Option<ChampionBuildView>,
    pub item_stats: Option<ChampionItemStatsView>,
    pub keystones: Vec<BuildKeystoneView>,
    /// True when no overview could be loaded.
    pub unavailable: bool,
}

/// The overview for a champion. `position` is a Swapper role; without a valid
/// one lolalytics picks the champion's usual lane.
pub async fn champion_overview_view(
    champion_id: i64,
    position: Option<&str>,
    tier: &str,
) -> ChampionOverviewView {
    let names = data::champion_names().await.unwrap_or_default();
    let lane = position.and_then(lolalytics::lane);
    let found = match names.get(&champion_id).and_then(|name| lolalytics::champion_slug(name)) {
        Some(slug) if champion_id > 0 => overview::load(&slug, champion_id, lane, tier)
            .await
            .ok()
            .flatten(),
        _ => None,
    };
    // Cached by the tier list itself, so this is a second fetch only on a cold cache.
    let placed = match tier_lane(lane, found.as_ref().map(|sourced| &sourced.value)) {
        Some(lane) => tierlist::load(lane, tier).await.ok().flatten(),
        None => None,
    };
    let placement = placed.as_ref().and_then(|list| placement(&list.value, champion_id, &names));
    let item_names = match &found {
        Some(sourced) if sourced.value.build.is_some() || sourced.value.item_stats.is_some() || !sourced.value.core_sets.is_empty() => items::names().await,
        _ => Default::default(),
    };
    build_overview(champion_id, found, placement, &item_names)
}

/// The lane whose tier list the overview is placed in: the requested one, else the
/// lane lolalytics resolved the page to (a champion opened without a role).
fn tier_lane(requested: Option<&'static str>, found: Option<&Overview>) -> Option<&'static str> {
    requested.or_else(|| found.and_then(|overview| lolalytics::lane(&overview.lane)))
}

/// Our tier label, 1-based position and list length for a champion in a lane's tier list.
/// Counts only champions with a client name, matching the rows the tier list shows.
fn placement(list: &TierList, champion_id: i64, names: &HashMap<i64, String>) -> Option<Placement> {
    let shown: Vec<&TierRow> = list.rows.iter().filter(|row| names.contains_key(&row.champion_id)).collect();
    let index = shown.iter().position(|row| row.champion_id == champion_id)?;
    Some(Placement {
        tier: shown[index].label().to_string(),
        rank: index as u32 + 1,
        total: shown.len() as u32,
    })
}

struct Placement {
    tier: String,
    rank: u32,
    total: u32,
}

fn percent_split(damage: &Damage) -> DamageView {
    let total = damage.physical + damage.magic + damage.true_damage;
    DamageView {
        physical: damage.physical / total * 100.0,
        magic: damage.magic / total * 100.0,
        true_damage: damage.true_damage / total * 100.0,
    }
}

#[derive(Default)]
struct CoreTotals {
    order_games: HashMap<Vec<i64>, u64>,
    weighted_wins: f64,
    pick_pct: f64,
    games: u64,
}

/// LoLalytics uses `9999` as a placeholder sentinel (e.g. "No boots"); drop it
/// and any item missing from a loaded Data Dragon catalog.
fn is_real_item(id: i64, names: &HashMap<i64, String>) -> bool {
    id > 0 && id != 9999 && (names.len() <= 20 || names.contains_key(&id))
}

fn core_paths(
    rows: &[lolalytics::CoreBuildRow],
    strip_boots: bool,
    names: &HashMap<i64, String>,
) -> Vec<CorePathView> {
    let mut groups = HashMap::<Vec<i64>, CoreTotals>::new();
    for row in rows {
        if row.games == 0 || !row.win_pct.is_finite() || !row.pick_pct.is_finite()
            || row.items.iter().any(|id| !is_real_item(*id, names))
        {
            continue;
        }
        let order: Vec<_> = row.items.iter().copied()
            .filter(|id| !strip_boots || !items::is_known_boots(*id))
            .collect();
        let mut key = order.clone();
        key.sort_unstable();
        key.dedup();
        let expected = if strip_boots { 2 } else { 3 };
        if order.len() != expected || key.len() != expected {
            continue;
        }
        let totals = groups.entry(key).or_default();
        *totals.order_games.entry(order).or_default() += row.games;
        totals.weighted_wins += row.win_pct * row.games as f64;
        totals.pick_pct += row.pick_pct;
        totals.games += row.games;
    }

    let mut paths: Vec<_> = groups.into_iter().collect();
    paths.sort_by(|(left_key, left), (right_key, right)| {
        right.games.cmp(&left.games).then_with(|| left_key.cmp(right_key))
    });
    if !strip_boots && paths.first().is_some_and(|(_, row)| row.games >= 30) {
        paths.retain(|(_, row)| row.games >= 30);
    }
    paths.into_iter().filter_map(|(_, row)| {
        let (order, _) = row.order_games.into_iter().max_by(|(left, left_games), (right, right_games)| {
            left_games.cmp(right_games).then_with(|| right.cmp(left))
        })?;
        Some(CorePathView {
            first_item_id: *order.iter().find(|id| !items::is_known_boots(**id))?,
            items: order.iter().map(|id| named_item(*id, names)).collect(),
            win_pct: row.weighted_wins / row.games as f64,
            pick_pct: row.pick_pct,
            games: row.games,
        })
    }).take(24).collect()
}

fn named_item(id: i64, names: &HashMap<i64, String>) -> ItemView {
    ItemView { id, name: names.get(&id).cloned().unwrap_or_default() }
}

fn champion_item_stats(overview: &Overview, names: &HashMap<i64, String>) -> Option<ChampionItemStatsView> {
    let cores2 = core_paths(&overview.core_sets, true, names);
    let cores3 = core_paths(&overview.core_sets, false, names);
    if overview.item_stats.is_none() && cores2.is_empty() && cores3.is_empty() {
        return None;
    }

    let openings: Vec<_> = cores3.iter().chain(&cores2).map(|row| row.first_item_id).collect();
    let mut by_share: Vec<_> = overview.first_items.iter().filter(|row| openings.contains(&row.id)).collect();
    by_share.sort_by(|a, b| b.pick_pct.total_cmp(&a.pick_pct).then_with(|| b.games.cmp(&a.games)).then_with(|| a.id.cmp(&b.id)));
    let mut seen = HashSet::new();
    let first_items = by_share.into_iter().map(|row| row.id).chain(openings)
        .filter(|id| seen.insert(*id)).take(6).map(|id| named_item(id, names)).collect();
    let slots_view = |rows: &[lolalytics::SlotItemRow]| rows.iter()
        .filter(|row| is_real_item(row.id, names))
        .map(|row| SlotItemStatView {
            id: row.id,
            name: names.get(&row.id).cloned().unwrap_or_default(),
            win_pct: row.win_pct,
            pick_pct: row.pick_pct,
            games: row.games,
        })
        .collect();
    let (boots, slots) = overview.item_stats.as_ref().map(|stats| {
        (slots_view(&stats.boots), std::array::from_fn(|index| slots_view(&stats.slots[index])))
    }).unwrap_or_default();
    Some(ChampionItemStatsView { cores2, cores3, first_items, boots, slots, from_tier: overview.item_stats_tier.clone() })
}

fn build_overview(
    champion_id: i64,
    found: Option<Sourced<Overview>>,
    placement: Option<Placement>,
    item_names: &HashMap<i64, String>,
) -> ChampionOverviewView {
    let Some(sourced) = found else {
        return ChampionOverviewView {
            champion_id,
            position: String::new(),
            stats: None,
            damage: None,
            build: None,
            item_stats: None,
            keystones: Vec::new(),
            unavailable: true,
        };
    };
    let Sourced {
        value: overview,
        stale,
        fetched_at,
        ..
    } = sourced;
    let stats = &overview.stats;
    let item_stats = champion_item_stats(&overview, item_names);
    let keystones = overview.keystones.iter().map(|rune| BuildKeystoneView {
        id: rune.id,
        games: rune.games,
    }).collect();
    let build = overview.build.map(|build| ChampionBuildView {
        runes: overview.runes.map(|runes| ChampionRunesView {
            keystone: runes.keystone,
            primary_runes: runes.primary_runes,
            secondary_runes: runes.secondary_runes,
            shards: runes.shards,
        }),
        spells: overview.spells.map(|pair| pair.to_vec()).unwrap_or_default(),
        items: view::keystone_build_view(build, stale, fetched_at, item_names),
        skill_order: overview.skill_order,
        from_tier: overview.build_tier,
    });
    ChampionOverviewView {
        champion_id,
        position: super::counters_view::position_of(&overview.lane).to_string(),
        stats: Some(OverviewStatsView {
            tier: placement.as_ref().map(|placed| placed.tier.clone()),
            win_pct: stats.win_pct,
            avg_win_pct: stats.avg_win_pct,
            delta: stats.win_pct - stats.avg_win_pct,
            pick_pct: stats.pick_pct,
            ban_pct: stats.ban_pct,
            games: stats.games,
            rank: placement.as_ref().map(|placed| placed.rank),
            rank_total: placement.as_ref().map(|placed| placed.total),
            patch: stats.patch.clone(),
        }),
        damage: overview.damage.as_ref().map(percent_split),
        build,
        item_stats,
        keystones,
        unavailable: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runes::lolalytics::KeystoneBuild;
    use crate::runes::matchup::MatchupRunes;
    use crate::runes::overview::OverviewStats;
    use crate::runes::provider::Provider;
    use crate::runes::tierlist::TierRow;

    fn row(id: i64, tier: u8) -> TierRow {
        TierRow {
            champion_id: id,
            tier,
            win_pct: 52.0,
            pick_pct: 5.0,
            ban_pct: 3.0,
            games: 9000,
            score: 0.0,
            prev_tier: None,
        }
    }

    #[test]
    fn tier_rows_get_names_and_labels_and_unknown_champions_are_skipped() {
        let names = HashMap::from([(31, "Cho'Gath".to_string())]);
        let list = TierList {
            rows: vec![row(31, 0), row(9999, 1)],
            patch: None,
        };
        let view = build_tier_list(Some(Sourced::fresh(list, Provider::Lolalytics)), &names, &HashMap::from([(31, 1.5)]));
        assert_eq!(view.rows[0].week_win_delta, Some(1.5));
        assert_eq!(view.rows.len(), 1);
        assert_eq!((view.rows[0].name.as_str(), view.rows[0].tier.as_str()), ("Cho'Gath", "S+"));
        assert!(build_tier_list(None, &names, &HashMap::new()).unavailable);
    }

    fn list() -> TierList {
        TierList { rows: vec![row(77, 0), row(5, 0), row(22, 1), row(9, 3)], patch: None }
    }

    fn known() -> HashMap<i64, String> {
        HashMap::from([(5, "A".to_string()), (22, "B".to_string()), (9, "C".to_string())])
    }

    #[test]
    fn the_tier_lane_falls_back_to_the_page_lane() {
        assert_eq!(tier_lane(Some("top"), Some(&overview())), Some("top"));
        assert_eq!(tier_lane(None, Some(&overview())), Some("bottom"));
        assert_eq!(tier_lane(None, None), None);
    }

    #[test]
    fn placement_is_the_tier_list_position_or_nothing() {
        let found = placement(&list(), 9, &known()).expect("in list");
        assert_eq!((found.tier.as_str(), found.rank, found.total), ("B", 3, 3));
        assert!(placement(&list(), 1234, &known()).is_none());
        // An unnamed champion is not shown, so it is neither placed nor counted.
        assert!(placement(&list(), 77, &known()).is_none());
        // No lane means no list is loaded, so the view carries no tier or position.
        let view = build_overview(22, Some(Sourced::fresh(overview(), Provider::Lolalytics)), None, &HashMap::new());
        let stats = view.stats.expect("stats");
        assert!(stats.tier.is_none() && stats.rank.is_none() && stats.rank_total.is_none());
    }

    #[test]
    fn overview_placement_matches_the_percentile_tier_list() {
        let names: HashMap<_,_> = (1..=45).map(|id|(id,format!("Champion {id}"))).collect();
        let rows = (1..=45).map(|id| {
            let mut row = row(id,5);
            row.win_pct = 40.0 + id as f64 * 0.2;
            row
        }).collect();
        let list = tierlist::blend_tierlist(TierList {rows,patch:None},None,"emerald_plus",Default::default());
        let shown = build_tier_list(Some(Sourced::fresh(list.clone(),Provider::Ugg)),&names,&HashMap::new());
        for (index,row) in shown.rows.iter().enumerate() {
            let placed = placement(&list,row.champion_id,&names);
            let view = build_overview(row.champion_id,Some(Sourced::fresh(overview(),Provider::Ugg)),placed,&HashMap::new());
            let stats = view.stats.unwrap();
            assert_eq!(stats.tier.as_deref(),Some(row.tier.as_str()));
            assert_eq!((stats.rank,stats.rank_total),(Some(index as u32+1),Some(45)));
        }
    }

    fn overview() -> Overview {
        Overview {
            lane: "bottom".into(),
            stats: OverviewStats {
                tier: "A".into(),
                win_pct: 52.0,
                avg_win_pct: 50.5,
                pick_pct: 8.0,
                ban_pct: 2.0,
                games: 1000,
                rank: 7,
                rank_total: 40,
                patch: "16.20".into(),
            },
            damage: Some(Damage {
                physical: 75.0,
                magic: 25.0,
                true_damage: 0.0,
            }),
            build: Some(KeystoneBuild {
                items: vec![1, 2, 3],
                ..KeystoneBuild::default()
            }),
            win: None,
            build_tier: None,
            keystones: Vec::new(),
            first_items: Vec::new(),
            core_sets: Vec::new(),
            item_stats: None,
            item_stats_tier: None,
            runes: Some(MatchupRunes {
                keystone: 8112,
                ..MatchupRunes::default()
            }),
            spells: Some([4, 14]),
            skill_order: Some("QWEQQRQWQWRWWEE".into()),
            blend: None,
        }
    }

    #[test]
    fn the_overview_carries_delta_damage_shares_and_the_build() {
        let found = Some(Sourced::fresh(overview(), Provider::Lolalytics));
        let view = build_overview(22, found, placement(&list(), 22, &known()), &HashMap::new());
        assert_eq!(view.position, "adc");
        let stats = view.stats.expect("stats");
        assert!((stats.delta - 1.5).abs() < 1e-9);
        assert_eq!((stats.rank, stats.rank_total), (Some(2), Some(3)));
        assert_eq!(stats.tier.as_deref(), Some("S"));
        let damage = view.damage.expect("damage");
        assert!((damage.physical - 75.0).abs() < 1e-9 && damage.true_damage == 0.0);
        let build = view.build.expect("build");
        assert_eq!(build.spells, vec![4, 14]);
        assert_eq!(build.items.items.len(), 3);
        assert_eq!(build.runes.expect("runes").keystone, 8112);
    }

    #[test]
    fn core_paths_merge_orders_before_the_floor_and_strip_boots_across_choices() {
        let mut overview = overview();
        let core = |items, games, win_pct, pick_pct| lolalytics::CoreBuildRow { items, games, win_pct, pick_pct };
        overview.core_sets = vec![
            core([3009, 3083, 3742], 20, 60.0, 2.0),
            core([3742, 3083, 3009], 10, 30.0, 1.0),
            core([3742, 3047, 3083], 40, 50.0, 4.0),
            core([3047, 3083, 3742], 35, 50.0, 3.5),
            core([3009, 3047, 4401], 40, 60.0, 4.0),
            core([3009, 3083, 4401], 4, 25.0, 0.4),
        ];
        overview.first_items = vec![
            lolalytics::FirstItemShare { id: 3742, pick_pct: 10.0, win_pct: None, games: 100 },
            lolalytics::FirstItemShare { id: 3083, pick_pct: 40.0, win_pct: None, games: 400 },
        ];
        overview.item_stats = Some(lolalytics::ItemStats {
            boots: vec![
                lolalytics::SlotItemRow { id: 9999, win_pct: 40.0, pick_pct: 1.0, games: 500 },
                lolalytics::SlotItemRow { id: 3009, win_pct: 55.0, pick_pct: 50.0, games: 5000 },
            ],
            slots: Default::default(),
        });
        let stats = champion_item_stats(&overview, &HashMap::from([(3083, "Heartsteel".into())])).unwrap();
        assert_eq!(stats.boots.iter().map(|b| b.id).collect::<Vec<_>>(), [3009]);
        let swift = stats.cores3.iter().find(|row| row.games == 30).unwrap();
        assert_eq!(swift.items.iter().map(|item| item.id).collect::<Vec<_>>(), [3009, 3083, 3742]);
        assert_eq!((swift.first_item_id, swift.win_pct, swift.pick_pct), (3083, 50.0, 3.0));
        assert!(!stats.cores3.iter().any(|row| row.games == 4));
        assert_eq!(stats.cores2.len(), 2);
        let pair = &stats.cores2[0];
        assert_eq!(pair.items.iter().map(|item| item.id).collect::<Vec<_>>(), [3083, 3742]);
        assert_eq!((pair.first_item_id, pair.games, pair.win_pct, pair.pick_pct), (3083, 105, 50.0, 10.5));
        assert_eq!(stats.first_items.iter().map(|item| item.id).collect::<Vec<_>>(), [3083, 3742, 4401]);
        assert_eq!(stats.first_items[0].name, "Heartsteel");
    }

    #[test]
    fn a_missing_overview_is_unavailable() {
        let view = build_overview(22, None, None, &HashMap::new());
        assert!(view.unavailable && view.stats.is_none() && view.build.is_none());
    }
}
