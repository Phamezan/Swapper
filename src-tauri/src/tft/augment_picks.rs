//! Augment picks seen in the in-game overlay, keyed for the finished game.
use super::cache;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const PICKS_FILE: &str = "tft-augment-picks.json";
const MAX_GAMES: usize = 100;
const MAX_PICKS: usize = 3;
static PICKS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct PickEntry {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_id: Option<String>,
    /// Epoch milliseconds of the client's match join line.
    #[serde(default)]
    pub started_at: u64,
    #[serde(default)]
    pub augments: Vec<String>,
}

pub(crate) type PickStore = BTreeMap<String, PickEntry>;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn key(match_id: Option<&str>, started_at: u64) -> String {
    match match_id {
        Some(id) => id.to_owned(),
        None => format!("start:{started_at}"),
    }
}

fn read(root: &Path) -> PickStore {
    fs::read(root.join(PICKS_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub(crate) fn load_at(root: &Path) -> PickStore {
    read(root)
}

pub(crate) fn load() -> PickStore {
    super::cache_root().map(|root| load_at(&root)).unwrap_or_default()
}

/// Records one own augment pick in pick order. The key is the client match id
/// when the log named one, otherwise the match start time in milliseconds.
pub(crate) fn record_at(root: &Path, match_id: Option<&str>, started_at: u64, augment: &str) {
    let augment = augment.trim();
    if augment.is_empty() {
        return;
    }
    let match_id = match_id.map(str::trim).filter(|id| !id.is_empty());
    let started_at = if started_at == 0 { now_ms() } else { started_at };
    let _guard = PICKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let mut store = read(root);
    let changed = {
        let entry = store
            .entry(key(match_id, started_at))
            .or_insert_with(|| PickEntry {
                match_id: match_id.map(str::to_owned),
                started_at,
                augments: Vec::new(),
            });
        if entry.match_id.is_none() {
            entry.match_id = match_id.map(str::to_owned);
        }
        if entry.started_at == 0 {
            entry.started_at = started_at;
        }
        if entry.augments.len() < MAX_PICKS && !entry.augments.iter().any(|id| id == augment) {
            entry.augments.push(augment.to_owned());
            true
        } else {
            false
        }
    };
    if !changed {
        return;
    }
    while store.len() > MAX_GAMES {
        let oldest = store
            .iter()
            .min_by_key(|(_, entry)| entry.started_at)
            .map(|(key, _)| key.clone());
        let Some(oldest) = oldest else { break };
        store.remove(&oldest);
    }
    if let Err(error) = cache::save_json(&root.join(PICKS_FILE), &store) {
        eprintln!("Couldn't save TFT augment picks: {error}");
    }
}

pub(crate) fn record(match_id: Option<&str>, started_at: u64, augment: &str) {
    if let Ok(root) = super::cache_root() {
        record_at(&root, match_id, started_at, augment);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_round_trip_in_order_and_cap_at_three() {
        let root = std::env::temp_dir().join(format!("swapper-augment-picks-{}", uuid::Uuid::new_v4()));
        let id = Some("00000000-0000-0000-0000-000000000007");
        record_at(&root, id, 10_000, "DA_First");
        record_at(&root, id, 10_000, "DA_First");
        record_at(&root, id, 10_000, "DA_Second");
        record_at(&root, id, 10_000, "DA_Third");
        record_at(&root, id, 10_000, "DA_Fourth");
        let store = load_at(&root);
        assert_eq!(store.len(), 1);
        let entry = store.get("00000000-0000-0000-0000-000000000007").unwrap();
        assert_eq!(entry.match_id.as_deref(), id);
        assert_eq!(entry.started_at, 10_000);
        assert_eq!(entry.augments, ["DA_First", "DA_Second", "DA_Third"]);

        record_at(&root, None, 20_000, "DA_Other");
        let store = load_at(&root);
        let other = store.get("start:20000").unwrap();
        assert_eq!(other.match_id, None);
        assert_eq!(other.augments, ["DA_Other"]);
        let _ = fs::remove_dir_all(root);
    }
}
