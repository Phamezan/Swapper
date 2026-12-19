//! Augment picks seen in the in-game overlay, keyed for the finished game.
use super::cache;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
    path::Path,
    sync::{mpsc, Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

const PICKS_FILE: &str = "tft-augment-picks.json";
const MAX_GAMES: usize = 100;
const MAX_PICKS: usize = 3;
static PICKS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct PickEntry {
    /// Lowercased Riot ID, never a puuid.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub account: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_id: Option<String>,
    /// Epoch milliseconds of the client's match join line.
    #[serde(default)]
    pub started_at: u64,
    /// Fallback starts moved into this match when the UUID arrived.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fallback_starts: Vec<u64>,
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

fn account_key(account: &str) -> String {
    account.trim().to_ascii_lowercase()
}

fn key(account: &str, match_id: Option<&str>, started_at: u64) -> String {
    match match_id {
        Some(id) => format!("{account}|{id}"),
        None => format!("{account}|start:{started_at}"),
    }
}

fn read(root: &Path) -> Result<Option<PickStore>, String> {
    match fs::read(root.join(PICKS_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|error| format!("TFT augment picks cache is corrupt: {error}")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Couldn't read TFT augment picks: {error}")),
    }
}

pub(crate) fn load_at(root: &Path) -> PickStore {
    match read(root) {
        Ok(Some(store)) => store,
        Ok(None) => PickStore::new(),
        Err(error) => {
            eprintln!("{error}");
            PickStore::new()
        }
    }
}

pub(crate) fn load() -> PickStore {
    super::cache_root().map(|root| load_at(&root)).unwrap_or_default()
}

fn writable(root: &Path) -> Option<PickStore> {
    match read(root) {
        Ok(Some(store)) => Some(store),
        Ok(None) => Some(PickStore::new()),
        Err(error) => {
            eprintln!("{error}; keeping the existing picks file untouched");
            None
        }
    }
}

fn push_pick(entry: &mut PickEntry, augment: &str) -> bool {
    if entry.augments.len() < MAX_PICKS && !entry.augments.iter().any(|id| id == augment) {
        entry.augments.push(augment.to_owned());
        true
    } else {
        false
    }
}

fn prune(store: &mut PickStore) {
    while store.len() > MAX_GAMES {
        let oldest = store
            .iter()
            .min_by_key(|(_, entry)| entry.started_at)
            .map(|(key, _)| key.clone());
        let Some(oldest) = oldest else { break };
        store.remove(&oldest);
    }
}

fn save(root: &Path, store: &PickStore) {
    if let Err(error) = cache::save_json(&root.join(PICKS_FILE), store) {
        eprintln!("Couldn't save TFT augment picks: {error}");
    }
}

/// Records one own augment pick in pick order. The key is the account plus the
/// client match id when known, otherwise a stable per-match start time.
pub(crate) fn record_at(root: &Path, account: &str, match_id: Option<&str>, started_at: u64, augment: &str) {
    let account = account_key(account);
    let augment = augment.trim();
    if account.is_empty() || augment.is_empty() {
        return;
    }
    let match_id = match_id.map(str::trim).filter(|id| !id.is_empty());
    let started_at = if started_at == 0 { now_ms() } else { started_at };
    let _guard = PICKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let Some(mut store) = writable(root) else { return };
    let mut changed = false;
    let mut k = key(&account, match_id, started_at);
    if match_id.is_none() {
        if let Some(existing) = store.iter().find_map(|(key, entry)| {
            (entry.account == account
                && entry.match_id.is_some()
                && (entry.started_at == started_at || entry.fallback_starts.contains(&started_at)))
                .then(|| key.clone())
        }) {
            k = existing;
        }
    }
    if let Some(id) = match_id {
        let pending_key = key(&account, None, started_at);
        if let Some(pending) = store.remove(&pending_key) {
            let target = key(&account, Some(id), started_at);
            let entry = store.entry(target).or_insert_with(|| PickEntry {
                account: account.clone(),
                match_id: Some(id.to_owned()),
                started_at,
                fallback_starts: Vec::new(),
                augments: Vec::new(),
            });
            entry.account.clone_from(&account);
            entry.match_id = Some(id.to_owned());
            if entry.started_at == 0 {
                entry.started_at = pending.started_at;
            }
            for pick in pending.augments {
                changed |= push_pick(entry, &pick);
            }
            changed = true;
        }
    }
    let entry = store.entry(k).or_insert_with(|| PickEntry {
        account: account.clone(),
        match_id: match_id.map(str::to_owned),
        started_at,
        fallback_starts: Vec::new(),
        augments: Vec::new(),
    });
    if entry.account.is_empty() {
        entry.account.clone_from(&account);
    }
    if entry.match_id.is_none() {
        entry.match_id = match_id.map(str::to_owned);
    }
    if entry.started_at == 0 {
        entry.started_at = started_at;
    }
    changed |= push_pick(entry, augment);
    if !changed {
        return;
    }
    prune(&mut store);
    save(root, &store);
}

/// Moves a fallback-start entry onto the now-known client match id.
pub(crate) fn reconcile_at(root: &Path, account: &str, old_started_at: u64, new_started_at: u64, match_id: &str) {
    let account = account_key(account);
    let match_id = match_id.trim();
    if account.is_empty() || match_id.is_empty() {
        return;
    }
    let _guard = PICKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let Some(mut store) = writable(root) else { return };
    let old_key = key(&account, None, old_started_at);
    let pending = store.remove(&old_key);
    let started_at = if new_started_at != 0 {
        new_started_at
    } else {
        pending.as_ref().map_or(old_started_at, |entry| entry.started_at)
    };
    let new_key = key(&account, Some(match_id), started_at);
    let entry = store.entry(new_key).or_insert_with(|| PickEntry {
        account: account.clone(),
        match_id: Some(match_id.to_owned()),
        started_at,
        fallback_starts: Vec::new(),
        augments: Vec::new(),
    });
    entry.account.clone_from(&account);
    entry.match_id = Some(match_id.to_owned());
    entry.started_at = started_at;
    if old_started_at != started_at && !entry.fallback_starts.contains(&old_started_at) {
        entry.fallback_starts.push(old_started_at);
    }
    if let Some(pending) = pending {
        for pick in pending.augments {
            push_pick(entry, &pick);
        }
    }
    prune(&mut store);
    save(root, &store);
}

/// Active signed-in Riot ID, without the puuid.
pub(crate) fn active_account() -> Option<String> {
    let config = crate::vault::load().ok()?;
    let id = config.active_id?;
    let account = config.accounts.iter().find(|account| account.id == id)?;
    account.riot_id().map(|id| account_key(&id))
}

enum Command {
    Record { account: String, match_id: Option<String>, started_at: u64, augment: String },
    Reconcile { account: String, old_started_at: u64, new_started_at: u64, match_id: String },
}

fn sender() -> Option<&'static mpsc::Sender<Command>> {
    static QUEUE: OnceLock<Option<mpsc::Sender<Command>>> = OnceLock::new();
    QUEUE
        .get_or_init(|| {
            let (tx, rx) = mpsc::channel::<Command>();
            std::thread::Builder::new()
                .name("tft-pick-store".into())
                .spawn(move || {
                    for command in rx {
                        let Ok(root) = super::cache_root() else { continue };
                        match command {
                            Command::Record { account, match_id, started_at, augment } => {
                                record_at(&root, &account, match_id.as_deref(), started_at, &augment);
                            }
                            Command::Reconcile { account, old_started_at, new_started_at, match_id } => {
                                reconcile_at(&root, &account, old_started_at, new_started_at, &match_id);
                            }
                        }
                    }
                })
                .ok()
                .map(|_| tx)
        })
        .as_ref()
}

/// Queues a pick write for the background store thread.
pub(crate) fn record(account: &str, match_id: Option<&str>, started_at: u64, augment: &str) {
    if account.trim().is_empty() || augment.trim().is_empty() {
        return;
    }
    if let Some(tx) = sender() {
        let _ = tx.send(Command::Record {
            account: account.to_owned(),
            match_id: match_id.map(str::to_owned),
            started_at,
            augment: augment.to_owned(),
        });
    }
}

pub(crate) fn reconcile(account: &str, old_started_at: u64, new_started_at: u64, match_id: &str) {
    if account.trim().is_empty() || match_id.trim().is_empty() {
        return;
    }
    if let Some(tx) = sender() {
        let _ = tx.send(Command::Reconcile {
            account: account.to_owned(),
            old_started_at,
            new_started_at,
            match_id: match_id.to_owned(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_round_trip_in_order_and_cap_at_three() {
        let root = std::env::temp_dir().join(format!("swapper-augment-picks-{}", uuid::Uuid::new_v4()));
        let account = "Ada#EUW";
        let id = Some("00000000-0000-0000-0000-000000000007");
        record_at(&root, account, id, 10_000, "DA_First");
        record_at(&root, account, id, 10_000, "DA_First");
        record_at(&root, account, id, 10_000, "DA_Second");
        record_at(&root, account, id, 10_000, "DA_Third");
        record_at(&root, account, id, 10_000, "DA_Fourth");
        let store = load_at(&root);
        assert_eq!(store.len(), 1);
        let entry = store.get("ada#euw|00000000-0000-0000-0000-000000000007").unwrap();
        assert_eq!(entry.account, "ada#euw");
        assert_eq!(entry.match_id.as_deref(), id);
        assert_eq!(entry.started_at, 10_000);
        assert_eq!(entry.augments, ["DA_First", "DA_Second", "DA_Third"]);

        record_at(&root, "ada#euw", None, 20_000, "DA_Other");
        record_at(&root, "other#Euw", None, 20_000, "DA_OtherAccount");
        let store = load_at(&root);
        assert_eq!(store.get("ada#euw|start:20000").unwrap().augments, ["DA_Other"]);
        assert_eq!(store.get("other#euw|start:20000").unwrap().augments, ["DA_OtherAccount"]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn fallback_start_entry_reconciles_when_match_id_arrives() {
        let root = std::env::temp_dir().join(format!("swapper-augment-picks-{}", uuid::Uuid::new_v4()));
        record_at(&root, "ada#euw", None, 10_000, "DA_First");
        reconcile_at(&root, "ada#euw", 10_000, 12_000, "00000000-0000-0000-0000-000000000009");
        // A late capture carrying the fallback key still lands on the UUID entry.
        record_at(&root, "ada#euw", None, 10_000, "DA_Late");
        record_at(&root, "ada#euw", Some("00000000-0000-0000-0000-000000000009"), 12_000, "DA_Third");
        let store = load_at(&root);
        assert_eq!(store.len(), 1);
        let entry = store.get("ada#euw|00000000-0000-0000-0000-000000000009").unwrap();
        assert_eq!(entry.started_at, 12_000);
        assert_eq!(entry.fallback_starts, [10_000]);
        assert_eq!(entry.augments, ["DA_First", "DA_Late", "DA_Third"]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn corrupt_or_unreadable_store_is_never_overwritten() {
        let root = std::env::temp_dir().join(format!("swapper-augment-picks-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join(PICKS_FILE);
        let corrupt = b"{not json";
        fs::write(&path, corrupt).unwrap();
        record_at(&root, "ada#euw", None, 10_000, "DA_First");
        assert_eq!(fs::read(&path).unwrap(), corrupt);
        assert!(load_at(&root).is_empty());

        let broken = std::env::temp_dir().join(format!("swapper-augment-picks-dir-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(broken.join(PICKS_FILE)).unwrap();
        record_at(&broken, "ada#euw", None, 20_000, "DA_Second");
        assert!(broken.join(PICKS_FILE).is_dir());
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(broken);
    }
}
