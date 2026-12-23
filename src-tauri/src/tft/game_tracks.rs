//! Per-game gold, roll and shop economy tracks recorded by the TFT overlay.
use super::cache;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
    path::Path,
    sync::{mpsc, Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

const TRACKS_FILE: &str = "tft-game-tracks.json";
const MAX_GAMES: usize = 100;
static TRACKS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TrackShop {
    pub level: Option<u8>,
    pub units: [Option<String>; 5],
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TrackRound {
    pub round: String,
    pub level: Option<u8>,
    pub start_gold: Option<u16>,
    pub end_gold: Option<u16>,
    pub rolls: u32,
    pub xp_buys: u32,
    pub buys: u32,
    pub sells: u32,
    pub bought: Vec<String>,
    pub shops: Vec<TrackShop>,
    pub partial: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct GameTrack {
    pub version: u8,
    pub complete: bool,
    pub rounds: Vec<TrackRound>,
}

impl Default for GameTrack {
    fn default() -> Self {
        Self {
            version: 1,
            complete: false,
            rounds: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TrackEntry {
    /// Lowercased Riot ID, never a puuid.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub account: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_id: Option<String>,
    /// Epoch milliseconds of the client's match join line or fallback start.
    #[serde(default)]
    pub started_at: u64,
    /// Fallback starts moved into this match when the UUID arrived.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fallback_starts: Vec<u64>,
    pub track: GameTrack,
}

pub(crate) type TrackStore = BTreeMap<String, TrackEntry>;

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

fn round_order(label: &str) -> (u8, u8) {
    let mut parts = label.split('-');
    let stage = parts.next().and_then(|p| p.parse().ok()).unwrap_or(u8::MAX);
    let round = parts.next().and_then(|p| p.parse().ok()).unwrap_or(u8::MAX);
    (stage, round)
}

fn read(root: &Path) -> Result<Option<TrackStore>, String> {
    match fs::read(root.join(TRACKS_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|error| format!("TFT game tracks cache is corrupt: {error}")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Couldn't read TFT game tracks: {error}")),
    }
}

pub(crate) fn load_at(root: &Path) -> TrackStore {
    match read(root) {
        Ok(Some(store)) => store,
        Ok(None) => TrackStore::new(),
        Err(error) => {
            eprintln!("{error}");
            TrackStore::new()
        }
    }
}

pub(crate) fn load() -> TrackStore {
    super::cache_root().map(|root| load_at(&root)).unwrap_or_default()
}

fn writable(root: &Path) -> Option<TrackStore> {
    match read(root) {
        Ok(Some(store)) => Some(store),
        Ok(None) => Some(TrackStore::new()),
        Err(error) => {
            eprintln!("{error}; keeping the existing tracks file untouched");
            None
        }
    }
}

fn merge_round(dst: &mut TrackRound, src: TrackRound) {
    dst.level = src.level.or(dst.level);
    dst.start_gold = dst.start_gold.or(src.start_gold);
    dst.end_gold = src.end_gold.or(dst.end_gold);
    dst.rolls = dst.rolls.saturating_add(src.rolls);
    dst.xp_buys = dst.xp_buys.saturating_add(src.xp_buys);
    dst.buys = dst.buys.saturating_add(src.buys);
    dst.sells = dst.sells.saturating_add(src.sells);
    dst.bought.extend(src.bought);
    dst.shops.extend(src.shops);
    // Two separate fragments for one round label mean a restart or reconnect split it.
    dst.partial = true;
}

fn push_round(track: &mut GameTrack, round: TrackRound) {
    if round.round.trim().is_empty() {
        return;
    }
    if let Some(existing) = track.rounds.iter_mut().find(|r| r.round == round.round) {
        merge_round(existing, round);
    } else {
        track.rounds.push(round);
        track.rounds.sort_by_key(|r| round_order(&r.round));
    }
}

fn merge_track(dst: &mut GameTrack, src: GameTrack) {
    dst.version = 1;
    let had_rounds = !dst.rounds.is_empty();
    for round in src.rounds {
        push_round(dst, round);
    }
    if had_rounds && !src.complete {
        dst.complete = false;
    }
}

fn find_entry_key(
    store: &TrackStore,
    account: &str,
    match_id: Option<&str>,
    started_at: u64,
) -> String {
    if match_id.is_none() {
        if let Some(existing) = store.iter().find_map(|(k, entry)| {
            (entry.account == account
                && entry.match_id.is_some()
                && (entry.started_at == started_at || entry.fallback_starts.contains(&started_at)))
                .then(|| k.clone())
        }) {
            return existing;
        }
    }
    key(account, match_id, started_at)
}

fn prune(store: &mut TrackStore) {
    while store.len() > MAX_GAMES {
        let oldest = store
            .iter()
            .min_by_key(|(_, entry)| entry.started_at)
            .map(|(k, _)| k.clone());
        let Some(oldest) = oldest else { break };
        store.remove(&oldest);
    }
}

fn save(root: &Path, store: &TrackStore) {
    if let Err(error) = cache::save_json(&root.join(TRACKS_FILE), store) {
        eprintln!("Couldn't save TFT game tracks: {error}");
    }
}

fn absorb_pending(store: &mut TrackStore, account: &str, match_id: &str, started_at: u64) -> bool {
    let pending_key = key(account, None, started_at);
    let Some(pending) = store.remove(&pending_key) else {
        return false;
    };
    let target = key(account, Some(match_id), started_at);
    let entry = store.entry(target).or_insert_with(|| TrackEntry {
        account: account.to_owned(),
        match_id: Some(match_id.to_owned()),
        started_at,
        fallback_starts: Vec::new(),
        track: GameTrack::default(),
    });
    entry.account = account.to_owned();
    entry.match_id = Some(match_id.to_owned());
    if entry.started_at == 0 {
        entry.started_at = pending.started_at;
    }
    merge_track(&mut entry.track, pending.track);
    true
}

/// Persists one finished round fragment and updates completion when the game ends.
/// Pass `finished_complete = Some(complete)` only on end-of-game flush.
pub(crate) fn record_round_at(
    root: &Path,
    account: &str,
    match_id: Option<&str>,
    started_at: u64,
    round: Option<TrackRound>,
    finished_complete: Option<bool>,
) {
    let account = account_key(account);
    if account.is_empty() || (round.is_none() && finished_complete.is_none()) {
        return;
    }
    let match_id = match_id.map(str::trim).filter(|id| !id.is_empty());
    let started_at = if started_at == 0 { now_ms() } else { started_at };
    let _guard = TRACKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let Some(mut store) = writable(root) else { return };
    let mut changed = false;
    if let Some(id) = match_id {
        changed |= absorb_pending(&mut store, &account, id, started_at);
    }
    let k = find_entry_key(&store, &account, match_id, started_at);
    let entry = store.entry(k).or_insert_with(|| TrackEntry {
        account: account.clone(),
        match_id: match_id.map(str::to_owned),
        started_at,
        fallback_starts: Vec::new(),
        track: GameTrack::default(),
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
    let was_complete = entry.track.complete;
    if let Some(round) = round {
        push_round(&mut entry.track, round);
        changed = true;
    }
    match finished_complete {
        Some(complete) => {
            // Reconnecting onto an entry that already held a finished snapshot invalidates completeness.
            let next = complete && (!was_complete || entry.track.rounds.len() <= 1);
            if entry.track.complete != next {
                entry.track.complete = next;
                changed = true;
            }
        }
        None if was_complete => {
            // A later round arriving after a prior end-of-game flush means a reconnect.
            entry.track.complete = false;
            changed = true;
        }
        None => (),
    }
    if !changed {
        return;
    }
    prune(&mut store);
    save(root, &store);
}

/// Moves a fallback-start entry onto the now-known client match id.
pub(crate) fn reconcile_at(
    root: &Path,
    account: &str,
    old_started_at: u64,
    new_started_at: u64,
    match_id: &str,
) {
    let account = account_key(account);
    let match_id = match_id.trim();
    if account.is_empty() || match_id.is_empty() {
        return;
    }
    let _guard = TRACKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let Some(mut store) = writable(root) else { return };
    let old_key = key(&account, None, old_started_at);
    let pending = store.remove(&old_key);
    let started_at = if new_started_at != 0 {
        new_started_at
    } else {
        pending.as_ref().map_or(old_started_at, |entry| entry.started_at)
    };
    let new_key = key(&account, Some(match_id), started_at);
    let entry = store.entry(new_key).or_insert_with(|| TrackEntry {
        account: account.clone(),
        match_id: Some(match_id.to_owned()),
        started_at,
        fallback_starts: Vec::new(),
        track: GameTrack::default(),
    });
    entry.account.clone_from(&account);
    entry.match_id = Some(match_id.to_owned());
    entry.started_at = started_at;
    if old_started_at != started_at && !entry.fallback_starts.contains(&old_started_at) {
        entry.fallback_starts.push(old_started_at);
    }
    if let Some(pending) = pending {
        merge_track(&mut entry.track, pending.track);
    }
    prune(&mut store);
    save(root, &store);
}

enum Command {
    Record {
        account: String,
        match_id: Option<String>,
        started_at: u64,
        round: Option<TrackRound>,
        finished_complete: Option<bool>,
    },
    Reconcile {
        account: String,
        old_started_at: u64,
        new_started_at: u64,
        match_id: String,
    },
}

fn sender() -> Option<&'static mpsc::Sender<Command>> {
    static QUEUE: OnceLock<Option<mpsc::Sender<Command>>> = OnceLock::new();
    QUEUE
        .get_or_init(|| {
            let (tx, rx) = mpsc::channel::<Command>();
            std::thread::Builder::new()
                .name("tft-track-store".into())
                .spawn(move || {
                    for command in rx {
                        let Ok(root) = super::cache_root() else { continue };
                        match command {
                            Command::Record {
                                account,
                                match_id,
                                started_at,
                                round,
                                finished_complete,
                            } => {
                                record_round_at(
                                    &root,
                                    &account,
                                    match_id.as_deref(),
                                    started_at,
                                    round,
                                    finished_complete,
                                );
                            }
                            Command::Reconcile {
                                account,
                                old_started_at,
                                new_started_at,
                                match_id,
                            } => {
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

pub(crate) fn record_round(
    account: &str,
    match_id: Option<&str>,
    started_at: u64,
    round: Option<TrackRound>,
    finished_complete: Option<bool>,
) {
    if account.trim().is_empty() || (round.is_none() && finished_complete.is_none()) {
        return;
    }
    if let Some(tx) = sender() {
        let _ = tx.send(Command::Record {
            account: account.to_owned(),
            match_id: match_id.map(str::to_owned),
            started_at,
            round,
            finished_complete,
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

    fn sample_round(label: &str, start_gold: u16, end_gold: u16, rolls: u32) -> TrackRound {
        TrackRound {
            round: label.into(),
            level: Some(7),
            start_gold: Some(start_gold),
            end_gold: Some(end_gold),
            rolls,
            xp_buys: 0,
            buys: 1,
            sells: 0,
            bought: vec!["DA_Leona19".into()],
            shops: vec![TrackShop {
                level: Some(7),
                units: [
                    Some("DA_19_Ahri".into()),
                    Some("DA_Lux19".into()),
                    None,
                    Some("DA_Ekko19".into()),
                    Some("DA_Garen19".into()),
                ],
            }],
            partial: false,
        }
    }

    #[test]
    fn contract_json_keeps_snake_case_and_explicit_nulls() {
        let track = GameTrack {
            version: 1,
            complete: true,
            rounds: vec![TrackRound {
                round: "4-2".into(),
                level: None,
                start_gold: None,
                end_gold: Some(28),
                rolls: 17,
                xp_buys: 0,
                buys: 2,
                sells: 0,
                bought: vec!["DA_Leona19".into(), "DA_Alune19".into()],
                shops: vec![TrackShop {
                    level: None,
                    units: [Some("DA_19_Ahri".into()), None, None, None, None],
                }],
                partial: false,
            }],
        };
        let value = serde_json::to_value(&track).unwrap();
        assert_eq!(value["version"], 1);
        assert_eq!(value["complete"], true);
        let round = &value["rounds"][0];
        assert_eq!(round["round"], "4-2");
        assert!(round.get("level").is_some_and(serde_json::Value::is_null));
        assert!(round.get("start_gold").is_some_and(serde_json::Value::is_null));
        assert_eq!(round["end_gold"], 28);
        assert_eq!(round["rolls"], 17);
        assert_eq!(round["xp_buys"], 0);
        assert_eq!(round["buys"], 2);
        assert_eq!(round["sells"], 0);
        assert_eq!(round["partial"], false);
        assert!(round["shops"][0].get("level").is_some_and(serde_json::Value::is_null));
        assert_eq!(round["shops"][0]["units"].as_array().unwrap().len(), 5);
        assert!(round["shops"][0]["units"][1].is_null());
    }

    #[test]
    fn rounds_merge_across_reconnect_and_reconcile_fallback_start() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-{}", uuid::Uuid::new_v4()));
        let id = "00000000-0000-0000-0000-000000000009";
        record_round_at(&root, "Ada#EUW", None, 10_000, Some(sample_round("1-2", 6, 4, 0)), None);
        reconcile_at(&root, "Ada#EUW", 10_000, 12_000, id);
        // Late write carrying fallback start still lands on the UUID entry.
        record_round_at(&root, "ada#euw", None, 10_000, Some(sample_round("2-1", 10, 6, 1)), None);
        // Crash/end-of-game flush tentatively sets complete.
        record_round_at(&root, "ada#euw", Some(id), 12_000, Some(sample_round("3-2", 40, 28, 5)), Some(true));
        // Reconnect splits round 3-2 and adds 4-1: completeness flips to false and 3-2 merges as partial.
        record_round_at(&root, "ada#euw", Some(id), 12_000, Some(sample_round("3-2", 28, 18, 3)), None);
        record_round_at(&root, "ada#euw", Some(id), 12_000, Some(sample_round("4-1", 50, 30, 8)), None);

        let store = load_at(&root);
        assert_eq!(store.len(), 1);
        let entry = store.get(&format!("ada#euw|{id}")).unwrap();
        assert_eq!(entry.account, "ada#euw");
        assert_eq!(entry.started_at, 12_000);
        assert_eq!(entry.fallback_starts, [10_000]);
        assert!(!entry.track.complete);
        let rounds: Vec<_> = entry.track.rounds.iter().map(|r| r.round.as_str()).collect();
        assert_eq!(rounds, ["1-2", "2-1", "3-2", "4-1"]);
        let merged = &entry.track.rounds[2];
        assert_eq!(merged.start_gold, Some(40));
        assert_eq!(merged.end_gold, Some(18));
        assert_eq!(merged.rolls, 8);
        assert_eq!(merged.buys, 2);
        assert_eq!(merged.shops.len(), 2);
        assert!(merged.partial);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn pruning_keeps_newest_hundred_games() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-prune-{}", uuid::Uuid::new_v4()));
        for i in 1..=105u64 {
            let id = format!("00000000-0000-0000-0000-{i:012}");
            record_round_at(
                &root,
                "ada#euw",
                Some(&id),
                i * 10_000,
                Some(sample_round("2-1", 10, 8, 1)),
                Some(false),
            );
        }
        let store = load_at(&root);
        assert_eq!(store.len(), MAX_GAMES);
        assert!(!store.contains_key("ada#euw|00000000-0000-0000-0000-000000000001"));
        assert!(!store.contains_key("ada#euw|00000000-0000-0000-0000-000000000005"));
        assert!(store.contains_key("ada#euw|00000000-0000-0000-0000-000000000006"));
        assert!(store.contains_key("ada#euw|00000000-0000-0000-0000-000000000105"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn corrupt_or_unreadable_store_is_never_overwritten() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-corrupt-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join(TRACKS_FILE);
        let corrupt = b"{not json";
        fs::write(&path, corrupt).unwrap();
        record_round_at(&root, "ada#euw", None, 10_000, Some(sample_round("1-2", 6, 4, 0)), None);
        assert_eq!(fs::read(&path).unwrap(), corrupt);
        assert!(load_at(&root).is_empty());

        let broken = std::env::temp_dir().join(format!("swapper-game-tracks-dir-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(broken.join(TRACKS_FILE)).unwrap();
        record_round_at(&broken, "ada#euw", None, 20_000, Some(sample_round("1-2", 6, 4, 0)), None);
        assert!(broken.join(TRACKS_FILE).is_dir());
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(broken);
    }
}
