use super::cache;
use super::model::{Comp, CompChange, CompChangeKind, Source};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::Path,
    sync::Mutex,
};

const HISTORY_FILE: &str = "tft-comp-history.json";
const BADGE_TTL: u64 = 3 * 24 * 60 * 60;
const COMEBACK_WINDOW: u64 = 14 * 24 * 60 * 60;
const RETENTION: u64 = 30 * 24 * 60 * 60;

static HISTORY_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub(super) struct HistoryEntry {
    #[serde(default)]
    pub tier: Option<String>,
    pub first_seen: u64,
    pub changed_at: u64,
    pub prev_tier: Option<String>,
    #[serde(default)]
    pub last_seen: u64,
}

type History = BTreeMap<Source, BTreeMap<String, HistoryEntry>>;

fn read_history(root: &Path) -> History {
    fs::read(root.join(HISTORY_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn tier_name(tier: Option<&str>) -> String {
    tier.unwrap_or("X").trim().to_ascii_uppercase()
}

fn rank(tier: Option<&str>) -> Option<u8> {
    match tier_name(tier).as_str() {
        "S" => Some(4),
        "A" => Some(3),
        "B" => Some(2),
        "C" => Some(1),
        "D" => Some(0),
        _ => None,
    }
}

fn badge(entry: &HistoryEntry, now: u64) -> Option<CompChange> {
    let since = if entry.prev_tier.is_none() {
        entry.first_seen
    } else {
        entry.changed_at
    };
    if now.saturating_sub(since) >= BADGE_TTL {
        return None;
    }
    let Some(prev) = entry.prev_tier.as_deref() else {
        return Some(CompChange {
            kind: CompChangeKind::New,
            prev_tier: None,
            since,
        });
    };
    let (Some(prev_rank), Some(curr_rank)) = (rank(Some(prev)), rank(entry.tier.as_deref())) else {
        return None;
    };
    let kind = match curr_rank.cmp(&prev_rank) {
        std::cmp::Ordering::Greater => CompChangeKind::Up,
        std::cmp::Ordering::Less => CompChangeKind::Down,
        std::cmp::Ordering::Equal => return None,
    };
    Some(CompChange {
        kind,
        prev_tier: Some(prev.to_owned()),
        since,
    })
}

fn new_entry(tier: Option<String>, now: u64) -> HistoryEntry {
    HistoryEntry {
        tier,
        first_seen: now,
        changed_at: now,
        prev_tier: None,
        last_seen: now,
    }
}

fn updated_entry(old: &HistoryEntry, tier: Option<String>, now: u64) -> HistoryEntry {
    if tier_name(old.tier.as_deref()) == tier_name(tier.as_deref()) {
        return HistoryEntry {
            last_seen: now,
            ..old.clone()
        };
    }
    let (old_rank, new_rank) = (rank(old.tier.as_deref()), rank(tier.as_deref()));
    let prev_tier = match (old_rank, new_rank) {
        (Some(_), Some(_)) => old.tier.clone(),
        _ => Some(tier_name(tier.as_deref())),
    };
    HistoryEntry {
        tier,
        first_seen: old.first_seen,
        changed_at: now,
        prev_tier,
        last_seen: now,
    }
}

#[cfg(test)]
pub(super) fn diff(
    history: &BTreeMap<String, HistoryEntry>,
    fresh: &[Comp],
    now: u64,
) -> (BTreeMap<String, HistoryEntry>, BTreeMap<String, CompChange>) {
    diff_with(history, fresh, now, history.is_empty())
}

fn diff_with(
    history: &BTreeMap<String, HistoryEntry>,
    fresh: &[Comp],
    now: u64,
    seed_only: bool,
) -> (BTreeMap<String, HistoryEntry>, BTreeMap<String, CompChange>) {
    let mut next = BTreeMap::new();
    let mut changes = BTreeMap::new();
    let mut present = std::collections::BTreeSet::new();

    for comp in fresh {
        present.insert(comp.id.as_str());
        let entry = if seed_only {
            HistoryEntry {
                tier: comp.tier.clone(),
                first_seen: now,
                changed_at: now,
                prev_tier: Some(tier_name(comp.tier.as_deref())),
                last_seen: now,
            }
        } else if let Some(old) = history.get(&comp.id) {
            if now.saturating_sub(old.last_seen) > COMEBACK_WINDOW {
                new_entry(comp.tier.clone(), now)
            } else {
                updated_entry(old, comp.tier.clone(), now)
            }
        } else {
            new_entry(comp.tier.clone(), now)
        };
        if let Some(change) = badge(&entry, now) {
            changes.insert(comp.id.clone(), change);
        }
        next.insert(comp.id.clone(), entry);
    }

    if !seed_only {
        for (id, entry) in history {
            if !present.contains(id.as_str()) && now.saturating_sub(entry.last_seen) <= RETENTION
            {
                next.insert(id.clone(), entry.clone());
            }
        }
    }

    (next, changes)
}

pub(super) fn record(root: &Path, source: Source, comps: &[Comp], now: u64) {
    let _guard = HISTORY_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let mut history = read_history(root);
    let existing = history.get(&source).cloned().unwrap_or_default();
    // Scout comps are new by definition, so the first Experimental batch is badged, not seeded.
    let seed = existing.is_empty() && source != Source::Experimental;
    let (updated, _changes) = diff_with(&existing, comps, now, seed);
    history.insert(source, updated);
    if let Err(error) = cache::save_json(&root.join(HISTORY_FILE), &history) {
        eprintln!("Couldn't save TFT comp history: {error}");
    }
}

pub(super) fn apply(root: &Path, source: Source, comps: &mut [Comp], now: u64) {
    let history = read_history(root);
    let entries = history.get(&source);
    for comp in comps {
        comp.change = entries
            .and_then(|entries| entries.get(&comp.id))
            .and_then(|entry| badge(entry, now));
    }
}

#[cfg(test)]
mod tests {
    use super::super::model::{Comp, CompChangeKind, Source};
    use super::*;

    fn comp(id: &str, tier: Option<&str>) -> Comp {
        Comp {
            id: id.into(),
            name: id.into(),
            tier: tier.map(str::to_owned),
            source: Source::TftAcademy,
            source_url: String::new(),
            set: Some(19),
            units: Vec::new(),
            traits: Vec::new(),
            augments: Vec::new(),
            stage_tips: Vec::new(),
            style: None,
            difficulty: None,
            main_champion: None,
            guide_carries: None,
            guide_tank: None,
            early_units: Vec::new(),
            carousel: Vec::new(),
            alt_builds: Vec::new(),
            variant_group: None,
            variant_order: None,
            description: None,
            found_at: None,
            change: None,
            itemizations: BTreeMap::new(),
            special_items: Vec::new(),
            variations: Vec::new(),
        }
    }

    const DAY: u64 = 24 * 60 * 60;

    #[test]
    fn first_experimental_batch_is_badged_new() {
        let (_, changes) = diff_with(&BTreeMap::new(), &[comp("scout", Some("X"))], 1_000, false);
        assert!(matches!(changes.get("scout"), Some(c) if c.kind == CompChangeKind::New));
    }

    #[test]
    fn first_seen_seeds_silently_then_keeps_quiet() {
        let now = 1_000;
        let fresh = vec![comp("a", Some("A")), comp("b", Some("S"))];
        let (history, changes) = diff(&BTreeMap::new(), &fresh, now);
        assert!(changes.is_empty());
        assert_eq!(history.len(), 2);
        assert_eq!(history["a"].first_seen, now);
        assert_eq!(history["a"].prev_tier.as_deref(), Some("A"));

        let (history, changes) = diff(&history, &fresh, now + DAY);
        assert!(changes.is_empty());
        assert_eq!(history["a"].changed_at, now);
    }

    #[test]
    fn new_comp_gets_new_badge() {
        let now = 1_000;
        let (mut history, _) = diff(&BTreeMap::new(), &[comp("a", Some("A"))], now);
        let fresh = vec![comp("a", Some("A")), comp("b", Some("B"))];
        let (_history, changes) = diff(&history, &fresh, now + DAY);
        let change = changes.get("b").unwrap();
        assert_eq!(change.kind, CompChangeKind::New);
        assert_eq!(change.prev_tier, None);
        assert_eq!(change.since, now + DAY);
        assert!(!changes.contains_key("a"));

        // Same tier keeps the NEW badge until it expires.
        let (_, changes) = diff(&_history, &fresh, now + 2 * DAY);
        assert_eq!(changes.get("b").unwrap().kind, CompChangeKind::New);
        history = _history;
        assert_eq!(history["b"].first_seen, now + DAY);
    }

    #[test]
    fn tier_up_and_down_badges() {
        let now = 1_000;
        let (history, _) = diff(&BTreeMap::new(), &[comp("a", Some("C"))], now);
        let (history, changes) = diff(&history, &[comp("a", Some("A"))], now + DAY);
        let change = changes.get("a").unwrap();
        assert_eq!(change.kind, CompChangeKind::Up);
        assert_eq!(change.prev_tier.as_deref(), Some("C"));
        assert_eq!(change.since, now + DAY);

        // Same tier keeps the UP badge until 3 days after the change.
        let (history, changes) = diff(&history, &[comp("a", Some("A"))], now + 2 * DAY);
        assert_eq!(changes.get("a").unwrap().kind, CompChangeKind::Up);
        let (_, changes) = diff(&history, &[comp("a", Some("A"))], now + DAY + BADGE_TTL);
        assert!(!changes.contains_key("a"));

        let (_, changes) = diff(&history, &[comp("a", Some("B"))], now + 2 * DAY);
        let change = changes.get("a").unwrap();
        assert_eq!(change.kind, CompChangeKind::Down);
        assert_eq!(change.prev_tier.as_deref(), Some("A"));
    }

    #[test]
    fn unranked_transitions_give_no_arrow() {
        let now = 1_000;
        let (history, _) = diff(&BTreeMap::new(), &[comp("a", Some("A"))], now);
        let (history, changes) = diff(&history, &[comp("a", Some("X"))], now + DAY);
        assert!(!changes.contains_key("a"));
        assert_eq!(history["a"].tier.as_deref(), Some("X"));

        let (history, changes) = diff(&history, &[comp("a", Some("S"))], now + 2 * DAY);
        assert!(!changes.contains_key("a"));
        assert_eq!(history["a"].tier.as_deref(), Some("S"));

        let (history, _) = diff(&BTreeMap::new(), &[comp("a", None)], now);
        let (_, changes) = diff(&history, &[comp("a", Some("B"))], now + DAY);
        assert!(!changes.contains_key("a"));
    }

    #[test]
    fn badge_expires_after_three_days() {
        let now = 1_000;
        let (mut history, _) = diff(&BTreeMap::new(), &[comp("seed", Some("A"))], now);
        let (up_history, changes) = diff(
            &history,
            &[comp("seed", Some("A")), comp("new", Some("B"))],
            now,
        );
        assert_eq!(changes.get("new").unwrap().kind, CompChangeKind::New);
        history = up_history;

        let fresh = vec![comp("seed", Some("A")), comp("new", Some("B"))];
        let (_, changes) = diff(&history, &fresh, now + BADGE_TTL - 1);
        assert!(changes.contains_key("new"));
        let (_, changes) = diff(&history, &fresh, now + BADGE_TTL);
        assert!(!changes.contains_key("new"));
    }

    #[test]
    fn comeback_within_fourteen_days_is_not_new_but_after_is() {
        let now = 1_000;
        let (history, _) = diff(&BTreeMap::new(), &[comp("a", Some("A"))], now);
        // Dropped from the list: entry kept.
        let (history, changes) = diff(&history, &[comp("other", Some("B"))], now + DAY);
        assert!(changes.contains_key("other"));
        assert!(history.contains_key("a"));

        // Back after 10 days: not NEW, same tier gives no badge.
        let (history, changes) = diff(&history, &[comp("a", Some("A"))], now + 10 * DAY);
        assert!(!changes.contains_key("a"));
        assert_eq!(history["a"].first_seen, now);

        // Gone > 14 days: treated as NEW.
        let (history, changes) = diff(&history, &[comp("a", Some("A"))], now + 25 * DAY);
        let change = changes.get("a").unwrap();
        assert_eq!(change.kind, CompChangeKind::New);
        assert_eq!(history["a"].first_seen, now + 25 * DAY);
    }

    #[test]
    fn dropped_entries_prune_after_thirty_days() {
        let now = 1_000;
        let (history, _) = diff(&BTreeMap::new(), &[comp("a", Some("A"))], now);
        let (kept, _) = diff(&history, &[comp("b", Some("B"))], now + 29 * DAY);
        assert!(kept.contains_key("a"));
        let (pruned, _) = diff(&kept, &[comp("b", Some("B"))], now + 31 * DAY);
        assert!(!pruned.contains_key("a"));
        assert!(pruned.contains_key("b"));
    }

    #[test]
    fn history_round_trips_with_source_keys() {
        let root = std::env::temp_dir().join(format!("swapper-comp-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let now = 1_000;
        record(&root, Source::TftAcademy, &[comp("a", Some("A"))], now);
        let second = vec![comp("a", Some("A")), comp("b", Some("B"))];
        record(&root, Source::TftAcademy, &second, now + DAY);
        let mut served = second.clone();
        apply(&root, Source::TftAcademy, &mut served, now + DAY);
        assert!(served[0].change.is_none());
        assert_eq!(served[1].change.as_ref().unwrap().kind, CompChangeKind::New);

        let mut fresh = vec![comp("a", Some("S")), comp("b", Some("B"))];
        record(&root, Source::TftAcademy, &fresh, now + 2 * DAY);
        apply(&root, Source::TftAcademy, &mut fresh, now + 2 * DAY);
        assert_eq!(fresh[0].change.as_ref().unwrap().kind, CompChangeKind::Up);
        assert_eq!(fresh[1].change.as_ref().unwrap().kind, CompChangeKind::New);
        let _ = fs::remove_dir_all(&root);
    }
}
