//! Early component buy order ("Buy first") and tier 2 boots timing from pro games.
//!
//! Given a same-role pool of pro/OTP games, this pure module derives:
//! 1. The components pros buy on the way to the build's first finished item, in
//!    purchase order (with tier 1 boots inserted when pros buy them early and
//!    Magical Footwear is not taken).
//! 2. The median number of finished non-boot items completed before tier 2 boots,
//!    so the shop item set places boots where pros actually buy them.

use std::collections::{HashMap, HashSet};

use super::items::Catalog;
use super::matchup::MatchupRunes;
use super::page::RuneSelection;
use super::pro_completion::SUPPORT_QUEST_ITEMS;
use super::probuilds::{self, ItemPathEntry, ProMatch};

const TIER1_BOOTS: i64 = 1001;
const MAGICAL_FOOTWEAR_BOOTS: i64 = 2422;
const MAGICAL_FOOTWEAR_PERK: i64 = 8304;
const MIN_POOL_GAMES: usize = 5;
const MIN_INDIRECT_PRICE: i64 = 800;
const MAX_BUY_FIRST: usize = 6;
/// Games whose last purchase is before 14:00 are ignored for boots timing.
const MIN_BOOTS_GAME_MS: i64 = 14 * 60 * 1000;
/// Games that never buy tier 2 boots count as buying them after 3 finished items.
const NEVER_BOUGHT_BOOTS_AFTER: usize = 3;

/// Early component order and boots placement for one build.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProBuys {
    pub buy_first: Vec<i64>,
    pub boots_after: Option<usize>,
}

/// Whether a pro match's rune page includes Magical Footwear (perk 8304).
pub fn match_has_magical_footwear(matched: &ProMatch) -> bool {
    let r = &matched.runes;
    [r.perk0, r.perk1, r.perk2, r.perk3, r.perk4, r.perk5]
        .into_iter()
        .flatten()
        .any(|id| id == MAGICAL_FOOTWEAR_PERK)
}

/// Whether a rune selection includes Magical Footwear (perk 8304).
pub fn selection_has_magical_footwear(selection: &RuneSelection) -> bool {
    selection.primary_runes.contains(&MAGICAL_FOOTWEAR_PERK)
        || selection.secondary_runes.contains(&MAGICAL_FOOTWEAR_PERK)
}

/// Whether a lolalytics rune set includes Magical Footwear (perk 8304).
pub fn matchup_runes_has_magical_footwear(runes: &MatchupRunes) -> bool {
    runes.primary_runes.contains(&MAGICAL_FOOTWEAR_PERK)
        || runes.secondary_runes.contains(&MAGICAL_FOOTWEAR_PERK)
}

/// Derives `buy_first` and `boots_after` for a pro game, including that game
/// in the same-role pool and falling back to its own purchases when fewer than
/// 5 pool games share its first item.
pub fn for_pro_build(
    target: &ProMatch,
    built: &[i64],
    pool: &[&ProMatch],
    catalog: &Catalog,
) -> ProBuys {
    let role_pool = same_role_pool(Some(target), pool, &target.calculated_role);
    let first_item = first_item_of_match(target, catalog)
        .map(|(_, id)| id)
        .filter(|id| built.contains(id))
        .or_else(|| first_non_boot_item(built, catalog));
    let buy_first = match first_item {
        Some(item) => buy_first_for(
            item,
            &role_pool,
            Some(target),
            catalog,
            match_has_magical_footwear(target),
        ),
        None => Vec::new(),
    };
    ProBuys {
        buy_first,
        boots_after: boots_after_for(&role_pool, catalog),
    }
}

/// Derives `buy_first` and `boots_after` for a stats build from the same-role
/// pro pool. Returns empty fields for an unknown role or empty catalog.
pub fn for_stats_build(
    items: &[i64],
    role: &str,
    pool: &[&ProMatch],
    catalog: &Catalog,
    magical_footwear: bool,
) -> ProBuys {
    if probuilds::role_arg(role).is_none() {
        return ProBuys::default();
    }
    let role_pool = same_role_pool(None, pool, role);
    let buy_first = match first_non_boot_item(items, catalog) {
        Some(item) => buy_first_for(item, &role_pool, None, catalog, magical_footwear),
        None => Vec::new(),
    };
    ProBuys {
        buy_first,
        boots_after: boots_after_for(&role_pool, catalog),
    }
}

fn is_support_quest(id: i64) -> bool {
    SUPPORT_QUEST_ITEMS.contains(&id)
}

fn is_finished_non_boot(id: i64, finished: &HashSet<i64>, catalog: &Catalog) -> bool {
    finished.contains(&id)
        && !catalog.is_boots(id)
        && !probuilds::is_trinket(id)
        && !is_support_quest(id)
}

fn is_tier2_boots(id: i64, catalog: &Catalog) -> bool {
    catalog.is_boots(id) && id != TIER1_BOOTS && id != MAGICAL_FOOTWEAR_BOOTS
}

fn same_role(left: &str, right: &str) -> bool {
    match (probuilds::role_arg(left), probuilds::role_arg(right)) {
        (Some(a), Some(b)) => a == b,
        _ => !left.is_empty() && left.eq_ignore_ascii_case(right),
    }
}

fn same_role_pool<'a>(
    target: Option<&'a ProMatch>,
    pool: &[&'a ProMatch],
    role: &str,
) -> Vec<&'a ProMatch> {
    let mut seen = HashSet::new();
    target
        .into_iter()
        .chain(pool.iter().copied())
        .filter(|m| same_role(&m.calculated_role, role) && seen.insert(m.match_id))
        .collect()
}

/// Chronological purchase events (kind 1, positive id). Stable sort keeps
/// same-timestamp batch order intact.
fn purchases_in_order(matched: &ProMatch) -> Vec<&ItemPathEntry> {
    let mut purchases: Vec<&ItemPathEntry> = matched
        .item_path
        .iter()
        .filter(|entry| entry.kind == 1 && entry.item_id > 0)
        .collect();
    purchases.sort_by_key(|entry| entry.timestamp);
    purchases
}

/// Index in `purchases_in_order` and item id of a game's first finished non-boot item.
fn first_item_of_match(matched: &ProMatch, catalog: &Catalog) -> Option<(usize, i64)> {
    let finished = catalog.finished();
    let purchases = purchases_in_order(matched);
    purchases
        .iter()
        .enumerate()
        .find(|(_, entry)| is_finished_non_boot(entry.item_id, &finished, catalog))
        .map(|(index, entry)| (index, entry.item_id))
}

fn first_non_boot_item(items: &[i64], catalog: &Catalog) -> Option<i64> {
    items
        .iter()
        .copied()
        .find(|&id| id > 0 && !catalog.is_boots(id) && !probuilds::is_trinket(id) && !is_support_quest(id))
}

struct ComponentStat {
    id: i64,
    pos_sum: usize,
    count: usize,
}

fn buy_first_for(
    first_item: i64,
    role_pool: &[&ProMatch],
    fallback_target: Option<&ProMatch>,
    catalog: &Catalog,
    magical_footwear: bool,
) -> Vec<i64> {
    let recipe = catalog.recipe_components(first_item);
    if recipe.is_empty() {
        return Vec::new();
    }
    let direct: HashSet<i64> = catalog.direct_components(first_item).iter().copied().collect();
    let keep = |id: i64| direct.contains(&id) || catalog.price(id) >= MIN_INDIRECT_PRICE;
    let x_games: Vec<(Vec<&ItemPathEntry>, usize)> = role_pool
        .iter()
        .filter_map(|matched| {
            let purchases = purchases_in_order(matched);
            let (idx, id) = first_item_in_purchases(&purchases, catalog)?;
            (id == first_item).then_some((purchases, idx))
        })
        .collect();

    let wants_boots = !magical_footwear && should_suggest_tier1_boots(role_pool, catalog);
    if x_games.len() >= MIN_POOL_GAMES {
        return consensus_buy_first(&x_games, &recipe, keep, wants_boots);
    }
    match fallback_target {
        Some(target) => fallback_buy_first(target, first_item, &recipe, keep, wants_boots),
        None => Vec::new(),
    }
}

fn first_item_in_purchases(purchases: &[&ItemPathEntry], catalog: &Catalog) -> Option<(usize, i64)> {
    let finished = catalog.finished();
    purchases
        .iter()
        .enumerate()
        .find(|(_, entry)| is_finished_non_boot(entry.item_id, &finished, catalog))
        .map(|(index, entry)| (index, entry.item_id))
}

fn consensus_buy_first(
    x_games: &[(Vec<&ItemPathEntry>, usize)],
    recipe: &HashSet<i64>,
    keep: impl Fn(i64) -> bool,
    wants_boots: bool,
) -> Vec<i64> {
    let total = x_games.len();
    let mut stats: HashMap<i64, (usize, usize)> = HashMap::new();
    let mut boots_pos_sum = 0usize;
    let mut boots_count = 0usize;

    for (purchases, x_idx) in x_games {
        let mut seen: Vec<i64> = Vec::new();
        let mut boots_recorded = false;
        for entry in &purchases[..*x_idx] {
            if entry.item_id == TIER1_BOOTS && !boots_recorded {
                boots_pos_sum += seen.len();
                boots_count += 1;
                boots_recorded = true;
            }
            if recipe.contains(&entry.item_id) && !seen.contains(&entry.item_id) {
                let pos = seen.len();
                seen.push(entry.item_id);
                let slot = stats.entry(entry.item_id).or_insert((0, 0));
                slot.0 += pos;
                slot.1 += 1;
            }
        }
    }

    let mut ranked: Vec<ComponentStat> = stats
        .into_iter()
        .filter(|&(id, (_, count))| count * 4 >= total && keep(id))
        .map(|(id, (pos_sum, count))| ComponentStat { id, pos_sum, count })
        .collect();
    ranked.sort_by(|a, b| {
        let avg_cmp = (a.pos_sum as u128 * b.count as u128).cmp(&(b.pos_sum as u128 * a.count as u128));
        avg_cmp.then_with(|| b.count.cmp(&a.count)).then_with(|| a.id.cmp(&b.id))
    });

    let mut ids: Vec<i64> = ranked.iter().map(|stat| stat.id).collect();
    if wants_boots && !ids.is_empty() && !ids.contains(&TIER1_BOOTS) {
        let insert_at = if boots_count > 0 {
            ranked
                .iter()
                .position(|stat| {
                    stat.pos_sum as u128 * boots_count as u128
                        >= boots_pos_sum as u128 * stat.count as u128
                })
                .unwrap_or(ids.len())
        } else {
            ids.len()
        };
        ids.insert(insert_at, TIER1_BOOTS);
    }
    ids.truncate(MAX_BUY_FIRST);
    ids
}

fn fallback_buy_first(
    target: &ProMatch,
    first_item: i64,
    recipe: &HashSet<i64>,
    keep: impl Fn(i64) -> bool,
    wants_boots: bool,
) -> Vec<i64> {
    let purchases = purchases_in_order(target);
    let Some(x_idx) = purchases.iter().position(|entry| entry.item_id == first_item) else {
        return Vec::new();
    };
    let mut ids: Vec<i64> = Vec::new();
    let mut boots_at: Option<usize> = None;
    for entry in &purchases[..x_idx] {
        if entry.item_id == TIER1_BOOTS && boots_at.is_none() {
            boots_at = Some(ids.len());
        }
        if recipe.contains(&entry.item_id) && keep(entry.item_id) && !ids.contains(&entry.item_id) {
            ids.push(entry.item_id);
        }
    }
    if wants_boots && !ids.is_empty() && !ids.contains(&TIER1_BOOTS) {
        ids.insert(boots_at.unwrap_or(ids.len()), TIER1_BOOTS);
    }
    ids.truncate(MAX_BUY_FIRST);
    ids
}

fn should_suggest_tier1_boots(role_pool: &[&ProMatch], catalog: &Catalog) -> bool {
    let mut total = 0usize;
    let mut with_boots = 0usize;
    for matched in role_pool {
        let purchases = purchases_in_order(matched);
        let Some((first_idx, _)) = first_item_in_purchases(&purchases, catalog) else {
            continue;
        };
        total += 1;
        if purchases[..first_idx]
            .iter()
            .any(|entry| entry.item_id == TIER1_BOOTS)
        {
            with_boots += 1;
        }
    }
    total >= MIN_POOL_GAMES && with_boots * 2 >= total
}

fn boots_after_for(role_pool: &[&ProMatch], catalog: &Catalog) -> Option<usize> {
    let finished = catalog.finished();
    let mut samples: Vec<usize> = Vec::new();
    for matched in role_pool {
        let purchases = purchases_in_order(matched);
        if purchases.last().is_none_or(|entry| entry.timestamp < MIN_BOOTS_GAME_MS) {
            continue;
        }
        let n = match purchases
            .iter()
            .position(|entry| is_tier2_boots(entry.item_id, catalog))
        {
            Some(boots_idx) => {
                let mut distinct = HashSet::new();
                for entry in &purchases[..boots_idx] {
                    if is_finished_non_boot(entry.item_id, &finished, catalog) {
                        distinct.insert(entry.item_id);
                    }
                }
                distinct.len()
            }
            None => NEVER_BOUGHT_BOOTS_AFTER,
        };
        samples.push(n);
    }
    if samples.len() < MIN_POOL_GAMES {
        return None;
    }
    samples.sort_unstable();
    Some(samples[(samples.len() - 1) / 2])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runes::items::{Catalog, Item};
    use crate::runes::probuilds::{ItemPathEntry, ProRunes};

    fn catalog_entry(id: i64, from: &[i64], to: &[i64], price_total: i64, boots: bool) -> Item {
        Item {
            id,
            name: format!("Item {id}"),
            icon_path: "/lol-game-data/assets/item.png".into(),
            from: from.to_vec(),
            to: to.to_vec(),
            price_total,
            categories: if boots { vec!["Boots".into()] } else { vec![] },
            ..Default::default()
        }
    }

    /// Jarvan IV recipes: Black Cleaver (3071), Eclipse (6692), Profane Hydra (6698),
    /// Death's Dance (6333), Guardian Angel (3026), boots (1001, 2422, 3047, 3111),
    /// and support quest item Dream Maker (3870).
    fn jarvan_catalog() -> Catalog {
        Catalog::build(vec![
            // Base / cheap components
            catalog_entry(1036, &[], &[3044, 3133, 3077, 6692], 350, false), // Long Sword
            catalog_entry(1028, &[], &[3044, 3067], 400, false),             // Ruby Crystal
            catalog_entry(2022, &[], &[3067, 3133, 2020], 250, false),       // Glowing Mote
            // Mid components
            catalog_entry(1037, &[], &[3071, 6692, 3077, 2020], 875, false), // Pickaxe
            catalog_entry(3067, &[1028, 2022], &[3071], 800, false),         // Kindlegem
            catalog_entry(3044, &[1036, 1028], &[3071], 1100, false),        // Phage
            catalog_entry(3133, &[1036, 2022], &[6692], 1050, false),        // Caulfield's
            catalog_entry(2020, &[1037, 2022], &[6698], 1337, false),        // The Brutalizer
            catalog_entry(3077, &[1036, 1037], &[6698], 1200, false),        // Tiamat
            // Finished items
            catalog_entry(3071, &[1037, 3067, 3044], &[], 3000, false),      // Black Cleaver
            catalog_entry(6692, &[1037, 1036, 3133], &[], 2900, false),      // Eclipse
            catalog_entry(6698, &[3077, 2020], &[], 3200, false),            // Profane Hydra
            catalog_entry(6333, &[1037], &[], 3300, false),                  // Death's Dance
            catalog_entry(3026, &[1037], &[], 3200, false),                  // Guardian Angel
            // Support quest item (excluded explicitly even though finished by catalog rule)
            catalog_entry(3870, &[3867], &[], 400, false),
            // Boots
            catalog_entry(1001, &[], &[3047, 3111], 300, true),
            catalog_entry(2422, &[], &[3047, 3111], 300, true),
            catalog_entry(3047, &[1001], &[], 1200, true),
            catalog_entry(3111, &[1001], &[], 1250, true),
        ])
    }

    fn buy(item_id: i64, minute: i64) -> ItemPathEntry {
        ItemPathEntry {
            item_id,
            timestamp: minute * 60_000,
            kind: 1,
        }
    }

    fn sell(item_id: i64, minute: i64) -> ItemPathEntry {
        ItemPathEntry {
            item_id,
            timestamp: minute * 60_000,
            kind: 2,
        }
    }

    fn game(match_id: i64, role: &str, path: Vec<ItemPathEntry>, magical_footwear: bool) -> ProMatch {
        ProMatch {
            match_id,
            calculated_role: role.into(),
            runes: ProRunes {
                perk0: Some(8010),
                perk4: Some(if magical_footwear { 8304 } else { 8347 }),
                ..Default::default()
            },
            item_path: path,
            ..Default::default()
        }
    }

    #[test]
    fn jarvan_cleaver_consensus_orders_pickaxe_kindlegem_phage_and_drops_cheap_indirects() {
        // Arrange: 5 Jarvan jungle games rushing Black Cleaver (3071) with Ruby Crystal / Long Sword along the way.
        let catalog = jarvan_catalog();
        let games: Vec<ProMatch> = (1..=5)
            .map(|id| {
                game(
                    id,
                    "jungle",
                    vec![
                        buy(1101, 0),  // jungle pet (not in recipe)
                        buy(2003, 0),  // potion (not in recipe)
                        buy(3340, 0),  // stealth ward (not in recipe)
                        buy(1037, 4),  // Pickaxe
                        buy(1028, 6),  // Ruby Crystal (indirect, 400g -> excluded)
                        buy(3067, 7),  // Kindlegem
                        buy(1036, 9),  // Long Sword (indirect, 350g -> excluded)
                        buy(3044, 10), // Phage
                        buy(3071, 12), // Black Cleaver
                        buy(6333, 20), // Death's Dance
                    ],
                    true,
                )
            })
            .collect();
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act
        let result = for_stats_build(&[3071, 6333, 3047], "jungle", &pool, &catalog, true);

        // Assert
        assert_eq!(result.buy_first, vec![1037, 3067, 3044]);
    }

    #[test]
    fn direct_cheap_components_are_kept_while_indirect_cheap_components_are_excluded() {
        // Arrange: Eclipse (6692) has direct Long Sword (350g); Profane Hydra (6698) has indirect Long Sword (350g)
        // and indirect Pickaxe (875g >= 800g).
        let catalog = jarvan_catalog();
        let eclipse_games: Vec<ProMatch> = (1..=5)
            .map(|id| {
                game(
                    id,
                    "jungle",
                    vec![
                        buy(1037, 4),  // Pickaxe
                        buy(1036, 5),  // Long Sword (direct to Eclipse -> kept)
                        buy(2022, 6),  // Glowing Mote (indirect 250g -> excluded)
                        buy(3133, 7),  // Caulfield's
                        buy(6692, 11), // Eclipse
                        buy(6333, 18),
                    ],
                    true,
                )
            })
            .collect();
        let profane_games: Vec<ProMatch> = (10..=14)
            .map(|id| {
                game(
                    id,
                    "jungle",
                    vec![
                        buy(1037, 4),  // Pickaxe (indirect 875g >= 800 -> kept)
                        buy(1036, 5),  // Long Sword (indirect 350g < 800 -> excluded)
                        buy(2020, 7),  // The Brutalizer (direct -> kept)
                        buy(3077, 9),  // Tiamat (direct -> kept)
                        buy(6698, 12), // Profane Hydra
                        buy(6333, 18),
                    ],
                    true,
                )
            })
            .collect();

        // Act
        let eclipse_pool: Vec<&ProMatch> = eclipse_games.iter().collect();
        let profane_pool: Vec<&ProMatch> = profane_games.iter().collect();
        let eclipse = for_stats_build(&[6692, 6333], "jungle", &eclipse_pool, &catalog, true);
        let profane = for_stats_build(&[6698, 6333], "jungle", &profane_pool, &catalog, true);

        // Assert
        assert_eq!(eclipse.buy_first, vec![1037, 1036, 3133]);
        assert_eq!(profane.buy_first, vec![1037, 2020, 3077]);
        assert!(!profane.buy_first.contains(&1036));
    }

    #[test]
    fn share_threshold_drops_components_bought_in_fewer_than_a_quarter_of_games() {
        // Arrange: 5 games; Pickaxe in 5/5 (100%), Kindlegem in 2/5 (40% >= 25%), Phage in 1/5 (20% < 25%).
        let catalog = jarvan_catalog();
        let games = [
            game(1, "jungle", vec![buy(1037, 4), buy(3067, 6), buy(3044, 8), buy(3071, 11)], true),
            game(2, "jungle", vec![buy(1037, 4), buy(3067, 6), buy(3071, 11)], true),
            game(3, "jungle", vec![buy(1037, 4), buy(3071, 11)], true),
            game(4, "jungle", vec![buy(1037, 4), buy(3071, 11)], true),
            game(5, "jungle", vec![buy(1037, 4), buy(3071, 11)], true),
        ];
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act
        let result = for_stats_build(&[3071], "jungle", &pool, &catalog, true);

        // Assert
        assert_eq!(result.buy_first, vec![1037, 3067]);
    }

    #[test]
    fn fewer_than_five_games_falls_back_to_pro_purchases_and_gives_stats_nothing() {
        // Arrange: only 4 games total (including target).
        let catalog = jarvan_catalog();
        let target = game(
            1,
            "jungle",
            vec![buy(3044, 4), buy(1028, 5), buy(1037, 6), buy(3071, 11)],
            true,
        );
        let others: Vec<ProMatch> = (2..=4)
            .map(|id| game(id, "jungle", vec![buy(1037, 4), buy(3067, 6), buy(3071, 11)], true))
            .collect();
        let pool: Vec<&ProMatch> = std::iter::once(&target).chain(others.iter()).collect();

        // Act
        let pro = for_pro_build(&target, &[3071, 6333], &pool, &catalog);
        let stats = for_stats_build(&[3071, 6333], "jungle", &pool, &catalog, true);

        // Assert: pro uses its own order (Phage then Pickaxe, dropping cheap indirect Ruby Crystal); stats gets nothing.
        assert_eq!(pro.buy_first, vec![3044, 1037]);
        assert!(stats.buy_first.is_empty());
        assert_eq!(pro.boots_after, None);
        assert_eq!(stats.boots_after, None);
    }

    #[test]
    fn other_roles_are_ignored_in_buy_first_and_boots_timing() {
        // Arrange: 5 top games, 0 jungle games.
        let catalog = jarvan_catalog();
        let top_games: Vec<ProMatch> = (1..=5)
            .map(|id| {
                game(
                    id,
                    "top",
                    vec![buy(1037, 4), buy(3067, 6), buy(3071, 11), buy(3047, 15)],
                    false,
                )
            })
            .collect();
        let pool: Vec<&ProMatch> = top_games.iter().collect();

        // Act
        let jungle = for_stats_build(&[3071, 3047], "jungle", &pool, &catalog, false);
        let top = for_stats_build(&[3071, 3047], "top", &pool, &catalog, false);

        // Assert
        assert!(jungle.buy_first.is_empty());
        assert_eq!(jungle.boots_after, None);
        assert_eq!(top.buy_first, vec![1037, 3067]);
        assert_eq!(top.boots_after, Some(1));
    }

    #[test]
    fn sales_and_purchases_after_first_item_are_ignored_while_same_batch_before_is_kept() {
        // Arrange: kind 2 sales before X, same-timestamp purchase before X (kept),
        // same-timestamp purchase after X (ignored), and later purchase after X (ignored).
        let catalog = jarvan_catalog();
        let games: Vec<ProMatch> = (1..=5)
            .map(|id| {
                game(
                    id,
                    "jungle",
                    vec![
                        sell(3044, 3), // sale (kind 2) -> ignored
                        buy(1037, 5),  // strictly before X -> kept
                        ItemPathEntry { item_id: 3067, timestamp: 600_000, kind: 1 }, // same batch before X -> kept
                        ItemPathEntry { item_id: 3071, timestamp: 600_000, kind: 1 }, // X
                        ItemPathEntry { item_id: 3044, timestamp: 600_000, kind: 1 }, // same batch AFTER X -> ignored
                        buy(3044, 14), // strictly after X -> ignored
                    ],
                    true,
                )
            })
            .collect();
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act
        let result = for_stats_build(&[3071], "jungle", &pool, &catalog, true);

        // Assert
        assert_eq!(result.buy_first, vec![1037, 3067]);
    }

    #[test]
    fn tier1_boots_are_inserted_at_fifty_percent_share_and_never_with_magical_footwear() {
        // Arrange: 6 same-role games; 3 buy 1001 after Pickaxe and before Kindlegem (50% share).
        let catalog = jarvan_catalog();
        let games: Vec<ProMatch> = (1..=6)
            .map(|id| {
                let mut path = vec![buy(1037, 4)];
                if id <= 3 {
                    path.push(buy(1001, 5));
                }
                path.extend([buy(3067, 7), buy(3044, 9), buy(3071, 12)]);
                game(id, "top", path, false)
            })
            .collect();
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act
        let without_footwear = for_stats_build(&[3071], "top", &pool, &catalog, false);
        let with_footwear = for_stats_build(&[3071], "top", &pool, &catalog, true);
        let pro_with_footwear = for_pro_build(
            &game(99, "top", vec![buy(1037, 4), buy(3067, 7), buy(3071, 12)], true),
            &[3071, 6333],
            &pool,
            &catalog,
        );

        // Assert: 1001 sits right between Pickaxe (pos 0) and Kindlegem (pos 1); never shown with perk 8304.
        assert_eq!(without_footwear.buy_first, vec![1037, 1001, 3067, 3044]);
        assert_eq!(with_footwear.buy_first, vec![1037, 3067, 3044]);
        assert_eq!(pro_with_footwear.buy_first, vec![1037, 3067, 3044]);
    }

    #[test]
    fn tier1_boots_threshold_uses_the_whole_same_role_pool_and_appends_when_position_is_unclear() {
        // Arrange: 5 Cleaver games (none buy 1001) + 5 Eclipse games (all 5 buy 1001) => 5/10 = 50% of role pool.
        let catalog = jarvan_catalog();
        let mut games = Vec::new();
        for id in 1..=5 {
            games.push(game(id, "top", vec![buy(1037, 4), buy(3067, 6), buy(3071, 11)], false));
        }
        for id in 6..=10 {
            games.push(game(id, "top", vec![buy(1001, 3), buy(1037, 4), buy(6692, 11)], false));
        }
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act: Cleaver games never bought 1001 before Cleaver, so 1001 appends at the end.
        let cleaver = for_stats_build(&[3071], "top", &pool, &catalog, false);

        // Assert
        assert_eq!(cleaver.buy_first, vec![1037, 3067, 1001]);
    }

    #[test]
    fn boots_median_counts_never_bought_as_three_uses_lower_median_and_ignores_short_games() {
        // Arrange:
        // - 6 qualifying games (>= 14 min): N = [0, 1, 1, 2, 2, 3 (never bought)] -> lower median at idx 2 = 1.
        // - 3 short games (< 14 min) buying tier 2 boots at 0 items that would skew median to 0 if included.
        // - Tier 1 boots (1001) and Magical Footwear (2422) do not count as tier 2 boots.
        let catalog = jarvan_catalog();
        let games = vec![
            game(1, "jungle", vec![buy(3047, 8), buy(3071, 15)], false),                       // N = 0
            game(2, "jungle", vec![buy(3071, 10), buy(3047, 14)], false),                      // N = 1
            game(3, "jungle", vec![buy(1001, 5), buy(3071, 10), buy(3111, 15)], false),        // N = 1
            game(4, "jungle", vec![buy(2422, 10), buy(3071, 11), buy(6333, 18), buy(3047, 20)], true), // N = 2
            game(5, "jungle", vec![buy(3071, 11), buy(6333, 18), buy(3047, 21)], false),       // N = 2
            game(6, "jungle", vec![buy(2422, 10), buy(3071, 12), buy(6333, 20)], true),        // never bought -> N = 3
            // Short games (last purchase before 14:00 = 840_000 ms) -> ignored:
            game(7, "jungle", vec![buy(3047, 10), buy(3071, 13)], false),
            game(8, "jungle", vec![buy(3047, 9), buy(3071, 12)], false),
            game(9, "jungle", vec![buy(3047, 8), buy(3071, 11)], false),
        ];
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act
        let result = for_stats_build(&[3071, 6333, 3047], "jungle", &pool, &catalog, false);

        // Assert
        assert_eq!(result.boots_after, Some(1));
    }

    #[test]
    fn boots_median_for_five_never_bought_games_is_three() {
        // Arrange: 5 long games that only ever have Magical Footwear (2422), never tier 2 boots.
        let catalog = jarvan_catalog();
        let games: Vec<ProMatch> = (1..=5)
            .map(|id| game(id, "jungle", vec![buy(2422, 10), buy(3071, 15)], true))
            .collect();
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act
        let result = for_stats_build(&[3071, 3047], "jungle", &pool, &catalog, true);

        // Assert
        assert_eq!(result.boots_after, Some(3));
    }

    #[test]
    fn ties_in_average_position_break_by_higher_share_then_ascending_id() {
        // Arrange: 6 games where 3067 (Kindlegem) and 3044 (Phage) both have avg pos 0.0,
        // while 3044 has higher share (4/6 vs 2/6); and two equal-share items tie-break by id.
        let catalog = jarvan_catalog();
        let games = [
            game(1, "top", vec![buy(3044, 4), buy(3071, 12)], false),
            game(2, "top", vec![buy(3044, 4), buy(3071, 12)], false),
            game(3, "top", vec![buy(3044, 4), buy(3071, 12)], false),
            game(4, "top", vec![buy(3044, 4), buy(3071, 12)], false),
            game(5, "top", vec![buy(3067, 4), buy(3071, 12)], false),
            game(6, "top", vec![buy(3067, 4), buy(3071, 12)], false),
        ];
        let pool: Vec<&ProMatch> = games.iter().collect();
        let by_share = for_stats_build(&[3071], "top", &pool, &catalog, false);
        assert_eq!(by_share.buy_first, vec![3044, 3067]);

        // Equal avg pos (0.0) and equal share (3/6 each): lower id (1037) comes before higher id (3067).
        let tied = [
            game(1, "top", vec![buy(3067, 4), buy(3071, 12)], false),
            game(2, "top", vec![buy(3067, 4), buy(3071, 12)], false),
            game(3, "top", vec![buy(3067, 4), buy(3071, 12)], false),
            game(4, "top", vec![buy(1037, 4), buy(3071, 12)], false),
            game(5, "top", vec![buy(1037, 4), buy(3071, 12)], false),
            game(6, "top", vec![buy(1037, 4), buy(3071, 12)], false),
        ];
        let tied_pool: Vec<&ProMatch> = tied.iter().collect();
        let by_id = for_stats_build(&[3071], "top", &tied_pool, &catalog, false);
        assert_eq!(by_id.buy_first, vec![1037, 3067]);
    }

    #[test]
    fn support_quest_items_are_excluded_as_first_item() {
        // Arrange: support buys Dream Maker (3870) before Black Cleaver (3071).
        let catalog = jarvan_catalog();
        let games: Vec<ProMatch> = (1..=5)
            .map(|id| {
                game(
                    id,
                    "supp",
                    vec![buy(3870, 8), buy(1037, 9), buy(3067, 10), buy(3071, 14)],
                    false,
                )
            })
            .collect();
        let pool: Vec<&ProMatch> = games.iter().collect();

        // Act: build starts with support quest 3870 then 3071, role passed as "support".
        let result = for_stats_build(&[3870, 3071], "support", &pool, &catalog, false);

        // Assert: 3870 is skipped in both build and pool games, so X = 3071 and components are found.
        assert_eq!(result.buy_first, vec![1037, 3067]);
    }
}
