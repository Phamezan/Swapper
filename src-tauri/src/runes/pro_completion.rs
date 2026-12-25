//! Suggests finishing items for incomplete pro solo-queue builds.
//!
//! Most solo-queue games end at 2-3 finished items besides boots. Given a
//! target match, this module scores later-slot items from same-role games of
//! the same champion (weighted by item overlap, counting only items bought
//! after the target's current build length) blended with a lolalytics
//! later-slot stats prior.

use std::collections::{HashMap, HashSet};

use super::items;
use super::lolalytics;
use super::probuilds;

/// Target number of non-boot finished items (`have + suggested`).
const TARGET_NON_BOOT_ITEMS: usize = 5;
/// Number of alternative items returned after the primary suggestions.
const MAX_ALTERNATIVES: usize = 3;
/// Minimum pool games sharing at least one item required when no stats prior exists.
const MIN_SHARING_GAMES_WITHOUT_STATS: usize = 3;
/// Shared items that make a pool game the same kind of build (bruiser, lethality, ...).
const CLOSE_SHARED_ITEMS: usize = 2;
/// With at least this many close games, stats may only rank items seen in them.
const MIN_CLOSE_GAMES: usize = 3;
/// Prior strength blending pool evidence with the stats prior.
const PRIOR_WEIGHT: f64 = 3.0;

/// Support quest upgrades that non-supports (or completed support builds)
/// should never receive as late-slot suggestions.
pub(crate) const SUPPORT_QUEST_ITEMS: &[i64] = &[3869, 3870, 3871, 3876, 3877];

// Source: CommunityDragon items.cdtb.bin.json mItemGroups (max one per group).
const EXCLUSIVE_GROUPS: &[&[i64]] = &[
    // Hydra/cleave
    &[6698, 6631, 3074, 3748],
    // Last Whisper (Black Cleaver 3071 belongs to this group)
    &[3071, 3302, 3033, 3036, 6694],
    // Void pen
    &[3302, 3137, 8010, 3135],
    // Immolate
    &[6664, 3068],
    // Tear and upgraded forms
    &[3119, 3003, 3004, 3121, 3040, 3042],
    // Lifeline
    &[2525, 3156, 3053, 6673, 3003, 3040],
    // Spellblade
    &[3078, 3877, 2510, 6662, 3508, 3100],
    // Spell shield
    &[3814, 3102],
];

/// Pure output of completion ranking for one pro game.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Completion {
    pub items: Vec<i64>,
    pub alternatives: Vec<i64>,
    pub similar_games: usize,
}

/// Purchase-ordered finished non-boot items for a match, deduplicated in order.
pub fn finished_non_boots(matched: &probuilds::ProMatch, catalog: &items::Catalog) -> Vec<i64> {
    let finished = catalog.finished();
    let mut out = Vec::new();
    for id in matched.built_items(catalog) {
        if finished.contains(&id) && !catalog.is_boots(id) && !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

pub(super) fn is_support_quest(id: i64) -> bool {
    SUPPORT_QUEST_ITEMS.contains(&id)
}

/// Returns true if `candidate` can be added alongside `existing` without
/// exceeding any exclusive item group's limit of one.
fn respects_exclusive_groups(candidate: i64, existing: &[i64]) -> bool {
    for group in EXCLUSIVE_GROUPS {
        if group.contains(&candidate) && existing.iter().any(|id| group.contains(id)) {
            return false;
        }
    }
    true
}

fn stats_prior(
    slots: &[lolalytics::ItemCandidate],
    have: &[i64],
    catalog: &items::Catalog,
) -> HashMap<i64, f64> {
    let denom: u64 = slots
        .iter()
        .filter(|candidate| candidate.slot == 4)
        .map(|candidate| candidate.games)
        .sum();
    if denom == 0 {
        return HashMap::new();
    }
    let finished = catalog.finished();
    let mut games_by_item: HashMap<i64, u64> = HashMap::new();
    for candidate in slots {
        if !(4..=6).contains(&candidate.slot)
            || candidate.games == 0
            || catalog.is_boots(candidate.id)
            || !finished.contains(&candidate.id)
            || have.contains(&candidate.id)
        {
            continue;
        }
        *games_by_item.entry(candidate.id).or_insert(0) += candidate.games;
    }
    games_by_item
        .into_iter()
        .map(|(id, games)| (id, games as f64 / denom as f64))
        .collect()
}

/// Suggests finishing items and alternatives for `target`, using `pool`
/// (same-champion pro and OTP games) and optional later-slot `stats_slots`.
pub fn suggest(
    target: &probuilds::ProMatch,
    pool: &[&probuilds::ProMatch],
    stats_slots: &[lolalytics::ItemCandidate],
    catalog: &items::Catalog,
) -> Option<Completion> {
    let have = finished_non_boots(target, catalog);
    let needed = TARGET_NON_BOOT_ITEMS.saturating_sub(have.len());
    if have.is_empty() || needed == 0 {
        return None;
    }

    let (score, total, sharing_games, similar_games) = score_pool(target, &have, pool, catalog);
    let mut prior = stats_prior(stats_slots, &have, catalog);
    // The stats page mixes a champion's build types, so it must not add a lethality
    // item to a bruiser build that similar games never finish that way.
    if let Some(seen) = close_game_items(target, &have, pool, catalog) {
        prior.retain(|id, _| seen.contains(id));
    }
    if sharing_games < MIN_SHARING_GAMES_WITHOUT_STATS && prior.is_empty() {
        return None;
    }

    let ranked = rank_candidates(&score, &prior, total);
    let (items, alternatives) = pick_legal(&ranked, &have, needed);
    if items.is_empty() {
        return None;
    }

    Some(Completion {
        items,
        alternatives,
        similar_games,
    })
}

/// The items bought in the pool games close to `have`, or `None` when too few are close.
fn close_game_items(
    target: &probuilds::ProMatch,
    have: &[i64],
    pool: &[&probuilds::ProMatch],
    catalog: &items::Catalog,
) -> Option<HashSet<i64>> {
    let needed = have.len().min(CLOSE_SHARED_ITEMS);
    let mut seen_matches = HashSet::from([target.match_id]);
    let close: Vec<Vec<i64>> = pool
        .iter()
        .filter(|other| seen_matches.insert(other.match_id))
        .filter(|other| other.calculated_role.eq_ignore_ascii_case(&target.calculated_role))
        .map(|other| finished_non_boots(other, catalog))
        .filter(|items| items.iter().filter(|id| have.contains(id)).count() >= needed)
        .collect();
    (close.len() >= MIN_CLOSE_GAMES).then(|| close.into_iter().flatten().collect())
}

fn score_pool(
    target: &probuilds::ProMatch,
    have: &[i64],
    pool: &[&probuilds::ProMatch],
    catalog: &items::Catalog,
) -> (HashMap<i64, f64>, f64, usize, usize) {
    let mut seen_matches = HashSet::new();
    seen_matches.insert(target.match_id);

    let mut score: HashMap<i64, f64> = HashMap::new();
    let mut total = 0.0;
    let mut sharing_games = 0usize;
    let mut similar_games = 0usize;

    for other_match in pool {
        if !seen_matches.insert(other_match.match_id) {
            continue;
        }
        if !other_match
            .calculated_role
            .eq_ignore_ascii_case(&target.calculated_role)
        {
            continue;
        }
        let other = finished_non_boots(other_match, catalog);
        let shared = other.iter().filter(|id| have.contains(id)).count();
        if shared == 0 {
            continue;
        }
        sharing_games += 1;
        if shared == have.len() {
            similar_games += 1;
        }
        let weight = (shared as f64 / have.len() as f64).powi(2);
        total += weight;
        for (pos, &item) in other.iter().enumerate() {
            if !have.contains(&item) && pos >= have.len() {
                *score.entry(item).or_insert(0.0) += weight;
            }
        }
    }

    (score, total, sharing_games, similar_games)
}

fn rank_candidates(
    score: &HashMap<i64, f64>,
    prior: &HashMap<i64, f64>,
    total: f64,
) -> Vec<(i64, f64)> {
    let mut ids: HashSet<i64> = score.keys().copied().collect();
    ids.extend(prior.keys().copied());

    let mut ranked: Vec<(i64, f64)> = ids
        .into_iter()
        .map(|id| {
            let s = score.get(&id).copied().unwrap_or(0.0);
            let b = prior.get(&id).copied().unwrap_or(0.0);
            let value = (s + PRIOR_WEIGHT * b) / (total + PRIOR_WEIGHT);
            (id, value)
        })
        .collect();
    ranked.sort_by(|(id_a, score_a), (id_b, score_b)| {
        score_b.total_cmp(score_a).then_with(|| id_a.cmp(id_b))
    });
    ranked
}

fn pick_legal(ranked: &[(i64, f64)], have: &[i64], needed: usize) -> (Vec<i64>, Vec<i64>) {
    let mut suggested = Vec::with_capacity(needed);
    let mut taken: Vec<i64> = have.to_vec();

    for &(id, _) in ranked {
        if suggested.len() >= needed {
            break;
        }
        if is_support_quest(id) || taken.contains(&id) || !respects_exclusive_groups(id, &taken) {
            continue;
        }
        suggested.push(id);
        taken.push(id);
    }

    let mut alternatives = Vec::with_capacity(MAX_ALTERNATIVES);
    for &(id, _) in ranked {
        if alternatives.len() >= MAX_ALTERNATIVES {
            break;
        }
        if is_support_quest(id)
            || have.contains(&id)
            || suggested.contains(&id)
            || !respects_exclusive_groups(id, have)
        {
            continue;
        }
        alternatives.push(id);
    }

    (suggested, alternatives)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_catalog(finished: &[i64], boots: &[i64]) -> items::Catalog {
        let mut entries: Vec<items::Item> = finished
            .iter()
            .map(|&id| items::Item {
                id,
                name: format!("Item {id}"),
                icon_path: "/lol-game-data/assets/item.png".into(),
                from: vec![1],
                categories: if boots.contains(&id) {
                    vec!["Boots".into()]
                } else {
                    vec![]
                },
                ..Default::default()
            })
            .collect();
        for &id in boots {
            if !finished.contains(&id) {
                entries.push(items::Item {
                    id,
                    name: format!("Boots {id}"),
                    icon_path: "/lol-game-data/assets/boots.png".into(),
                    from: vec![1],
                    categories: vec!["Boots".into()],
                    ..Default::default()
                });
            }
        }
        items::Catalog::build(entries)
    }

    fn pro_match(match_id: i64, role: &str, items: &[i64]) -> probuilds::ProMatch {
        probuilds::ProMatch {
            match_id,
            calculated_role: role.to_string(),
            completed_items: items.to_vec(),
            final_build: items.to_vec(),
            ..Default::default()
        }
    }

    fn slot_candidate(id: i64, slot: u8, games: u64, win_pct: f64) -> lolalytics::ItemCandidate {
        lolalytics::ItemCandidate {
            id,
            slot,
            games,
            win_pct: Some(win_pct),
        }
    }

    #[test]
    fn stats_never_add_another_build_types_item_when_enough_similar_games_exist() {
        // Arrange: a bruiser Jarvan build; the stats page is dominated by lethality's Bastionbreaker (2520).
        let catalog = test_catalog(&[3071, 6333, 3110, 3026, 3156, 2520], &[]);
        let target = pro_match(100, "jungle", &[3071, 6333, 3110, 3026]);
        let g1 = pro_match(101, "jungle", &[3071, 6333, 3156]);
        let g2 = pro_match(102, "jungle", &[3071, 6333, 3026]);
        let g3 = pro_match(103, "jungle", &[3071, 6333]);
        let stats = [slot_candidate(2520, 4, 15105, 56.5), slot_candidate(3156, 4, 6478, 56.8)];

        // Act
        let guarded = suggest(&target, &[&g1, &g2, &g3], &stats, &catalog).expect("should suggest");
        let too_few = suggest(&target, &[&g1, &g2], &stats, &catalog).expect("should suggest");

        // Assert
        assert_eq!(guarded.items, vec![3156]);
        assert!(!guarded.alternatives.contains(&2520));
        assert_eq!(too_few.items, vec![2520], "with too few similar games the stats still decide");
    }

    #[test]
    fn jarvan_cleaver_deaths_dance_suggests_late_items_never_rush_items() {
        // Arrange: Jarvan IV jungle with Black Cleaver (3071) + Death's Dance (6333) + Steelcaps (3047).
        // Pool has games with Eclipse (6692) / Profane Hydra (6698) bought early (slot 0),
        // and late items Guardian Angel (3026), Endless Hunger (2517), Frozen Heart (3110), Maw (3156).
        let catalog = test_catalog(
            &[3071, 6333, 6692, 6698, 3026, 2517, 3110, 3156, 3053],
            &[3047],
        );
        let target = pro_match(100, "jungle", &[3047, 3071, 6333]);
        let g1 = pro_match(101, "jungle", &[6692, 3071, 6333]);
        let g2 = pro_match(102, "jungle", &[6698, 3071, 6333]);
        let g3 = pro_match(103, "jungle", &[3071, 6333, 3026]);
        let g4 = pro_match(104, "jungle", &[3071, 6333, 2517, 3026]);
        let g5 = pro_match(105, "jungle", &[3071, 6333, 3026, 3110, 3156]);
        let pool = vec![&g1, &g2, &g3, &g4, &g5];

        // Act
        let result = suggest(&target, &pool, &[], &catalog).expect("should suggest");

        // Assert: GA is top suggestion; Eclipse and Profane Hydra never appear in suggestions or alternatives.
        assert_eq!(result.items.len(), 3);
        assert_eq!(result.items[0], 3026);
        assert!(!result.items.contains(&6692));
        assert!(!result.items.contains(&6698));
        assert!(!result.alternatives.contains(&6692));
        assert!(!result.alternatives.contains(&6698));
        assert_eq!(result.similar_games, 5);
    }

    #[test]
    fn last_whisper_item_is_never_suggested_alongside_black_cleaver() {
        // Arrange: target owns Black Cleaver (3071); pool and stats heavily push LDR (3036)
        // alongside Guardian Angel (3026) and Sterak's (3053).
        let catalog = test_catalog(&[3071, 6333, 3036, 3026, 3053, 3110], &[3047]);
        let target = pro_match(1, "jungle", &[3071, 6333]);
        let g1 = pro_match(2, "jungle", &[3071, 6333, 3036, 3026]);
        let g2 = pro_match(3, "jungle", &[3071, 6333, 3036, 3053]);
        let g3 = pro_match(4, "jungle", &[3071, 6333, 3036, 3110]);
        let stats = vec![
            slot_candidate(3036, 4, 5000, 58.0),
            slot_candidate(3026, 4, 1000, 52.0),
            slot_candidate(3053, 5, 900, 51.0),
        ];

        // Act
        let result = suggest(&target, &[&g1, &g2, &g3], &stats, &catalog).expect("should suggest");

        // Assert: 3036 (Lord Dominik's Regards) conflicts with 3071 (Black Cleaver) in Last Whisper group.
        assert!(!result.items.contains(&3036));
        assert!(!result.alternatives.contains(&3036));
        assert!(result.items.contains(&3026));
    }

    #[test]
    fn lifeline_conflict_is_excluded_from_suggestions_but_allowed_as_alternative() {
        // Arrange: target has no Lifeline item; Sterak's (3053) is top-ranked and Maw (3156) is second.
        let catalog = test_catalog(&[3071, 6333, 3053, 3156, 3026, 3110, 3065], &[]);
        let target = pro_match(1, "top", &[3071, 6333]);
        let g1 = pro_match(2, "top", &[3071, 6333, 3053, 3026, 3110]);
        let g2 = pro_match(3, "top", &[3071, 6333, 3053, 3026, 3110]);
        let g3 = pro_match(4, "top", &[3071, 6333, 3156, 3065]);

        // Act
        let result = suggest(&target, &[&g1, &g2, &g3], &[], &catalog).expect("should suggest");

        // Assert: Sterak's is suggested, Maw cannot also be suggested (Lifeline),
        // but Maw IS legal as an alternative because it replaces a suggestion and does not conflict with `have`.
        assert!(result.items.contains(&3053));
        assert!(!result.items.contains(&3156));
        assert!(result.alternatives.contains(&3156));
    }

    #[test]
    fn full_build_with_five_non_boot_items_gives_no_suggestion() {
        // Arrange
        let catalog = test_catalog(&[3071, 6333, 3026, 3053, 3110, 3065], &[3047]);
        let target = pro_match(1, "top", &[3047, 3071, 6333, 3026, 3053, 3110]);
        let stats = vec![slot_candidate(3065, 4, 1000, 52.0)];

        // Act
        let result = suggest(&target, &[], &stats, &catalog);

        // Assert
        assert_eq!(result, None);
    }

    #[test]
    fn fewer_than_three_sharing_pool_games_and_no_stats_gives_no_suggestion() {
        // Arrange
        let catalog = test_catalog(&[3071, 6333, 3026], &[]);
        let target = pro_match(1, "jungle", &[3071, 6333]);
        let g1 = pro_match(2, "jungle", &[3071, 6333, 3026]);
        let g2 = pro_match(3, "jungle", &[3071, 6333, 3026]);

        // Act
        let result = suggest(&target, &[&g1, &g2], &[], &catalog);

        // Assert
        assert_eq!(result, None);
    }

    #[test]
    fn stats_only_fallback_suggests_by_pick_share_not_win_rate() {
        // Arrange: empty pool; stats has high-pick Sterak's (3053) and low-pick high-win GA (3026).
        let catalog = test_catalog(&[3071, 6333, 3053, 3026, 3110, 3065, 3870], &[3047]);
        let target = pro_match(1, "jungle", &[3071, 6333]);
        let stats = vec![
            slot_candidate(3053, 4, 2000, 50.0),
            slot_candidate(3110, 4, 1500, 49.0),
            slot_candidate(3026, 4, 500, 68.0),
            slot_candidate(3065, 5, 1200, 51.0),
            slot_candidate(3047, 4, 9000, 60.0), // boots skipped
            slot_candidate(3870, 4, 9000, 60.0), // support quest skipped
        ];

        // Act
        let result = suggest(&target, &[], &stats, &catalog).expect("stats prior should suffice");

        // Assert: ordered by slot 4-6 games (3053: 2000, 3110: 1500, 3065: 1200), alt: 3026 (500).
        assert_eq!(result.items, vec![3053, 3110, 3065]);
        assert_eq!(result.alternatives, vec![3026]);
        assert_eq!(result.similar_games, 0);
    }

    #[test]
    fn target_game_is_excluded_from_its_own_pool_and_duplicates_deduplicated() {
        // Arrange: target itself appears in pool, plus a duplicate of g1.
        let catalog = test_catalog(&[3071, 6333, 3026, 3110], &[]);
        let target = pro_match(10, "jungle", &[3071, 6333, 3110]);
        let g1 = pro_match(11, "jungle", &[3071, 6333, 3110, 3026]);
        let g2 = pro_match(12, "jungle", &[3071, 6333, 3110, 3026]);

        // Act: pool has target + g1 + g1 (dup) + g2 => only 2 unique non-target games, no stats -> None.
        let result = suggest(&target, &[&target, &g1, &g1, &g2], &[], &catalog);

        // Assert
        assert_eq!(result, None);
    }

    #[test]
    fn other_roles_are_ignored_in_the_pool() {
        // Arrange: 3 matching builds in "top" must not inform a "jungle" game.
        let catalog = test_catalog(&[3071, 6333, 3026], &[]);
        let target = pro_match(1, "jungle", &[3071, 6333]);
        let g1 = pro_match(2, "top", &[3071, 6333, 3026]);
        let g2 = pro_match(3, "top", &[3071, 6333, 3026]);
        let g3 = pro_match(4, "top", &[3071, 6333, 3026]);

        // Act
        let result = suggest(&target, &[&g1, &g2, &g3], &[], &catalog);

        // Assert
        assert_eq!(result, None);
    }

    #[test]
    fn ties_are_broken_deterministically_by_item_id() {
        // Arrange: three items with identical pool scores and no stats prior.
        let catalog = test_catalog(&[3071, 6333, 4003, 4001, 4002, 4004], &[]);
        let target = pro_match(1, "mid", &[3071, 6333]);
        let g1 = pro_match(2, "mid", &[3071, 6333, 4003]);
        let g2 = pro_match(3, "mid", &[3071, 6333, 4001]);
        let g3 = pro_match(4, "mid", &[3071, 6333, 4002]);
        let g4 = pro_match(5, "mid", &[3071, 6333, 4004]);

        // Act
        let result = suggest(&target, &[&g1, &g2, &g3, &g4], &[], &catalog).expect("should suggest");

        // Assert: ascending item id order for tied scores.
        assert_eq!(result.items, vec![4001, 4002, 4003]);
        assert_eq!(result.alternatives, vec![4004]);
    }
}
