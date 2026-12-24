//! Per-game gold, roll and shop economy tracks recorded by the TFT overlay.
use super::cache;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const TRACKS_FILE: &str = "tft-game-tracks.json";
const MAX_GAMES: usize = 100;
pub(crate) const TRACK_VERSION: u8 = 2;
static TRACKS_LOCK: Mutex<()> = Mutex::new(());
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static WRITER_STARTED: AtomicBool = AtomicBool::new(false);
static EOG_SEQ: AtomicU64 = AtomicU64::new(0);
static EOG_NOTICE: Mutex<Option<EogNotice>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct EogNotice {
    pub seq: u64,
    pub game_id: u64,
    pub approx_start_ms: Option<u64>,
    pub saved_at_ms: u64,
}

pub(crate) fn init(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

fn emit_saved() {
    if let Some(app) = APP.get() {
        if let Err(error) = tauri::Emitter::emit(app, "tft_track_saved", ()) {
            eprintln!("TFT track save notification failed: {error}");
        }
    }
}

pub(crate) fn notify_eog_saved(game_id: u64, approx_start_ms: Option<u64>, saved_at_ms: u64) {
    let seq = EOG_SEQ.fetch_add(1, Ordering::AcqRel) + 1;
    let mut slot = EOG_NOTICE.lock().unwrap_or_else(|error| error.into_inner());
    *slot = Some(EogNotice {
        seq,
        game_id,
        approx_start_ms,
        saved_at_ms,
    });
}

pub(crate) fn latest_eog() -> Option<EogNotice> {
    *EOG_NOTICE.lock().unwrap_or_else(|error| error.into_inner())
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TrackShop {
    pub level: Option<u8>,
    pub units: [Option<String>; 5],
    /// Shown by a free reroll, so it is not part of `rolls`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub free: bool,
}

/// A star-up from the client log. `unit` is the log's id when the catalog has no match.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TrackStarUp {
    pub unit: String,
    pub stars: u8,
    /// Newest of the round's `shops` recorded by then. Rolls are saved a moment late, so it can lag.
    pub shop: Option<u32>,
    /// Earlier round of the last copy, when the merge had to wait for combat or the carousel to end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_round: Option<String>,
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
    /// Gold rises of unknown source (loot orbs, win/streak gold, and actual sales).
    pub sells: u32,
    pub bought: Vec<String>,
    pub shops: Vec<TrackShop>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub star_ups: Vec<TrackStarUp>,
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
            version: TRACK_VERSION,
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
    if parts.next().is_some() {
        return (u8::MAX, u8::MAX);
    }
    (stage, round)
}

/// Converts a round label (e.g. "2-1") into Riot's `lastRound` ordinal.
/// 1-1 = 1, stage 1 has 4 rounds, later stages have 7 (2-1 = 5, 5-7 = 32, 6-1 = 33).
pub(crate) fn round_ordinal(label: &str) -> Option<u32> {
    let (stage, round) = round_order(label);
    if stage == u8::MAX || round == u8::MAX || stage == 0 || round == 0 {
        return None;
    }
    if stage == 1 {
        (round <= 4).then_some(u32::from(round))
    } else {
        (round <= 7).then_some(4 + u32::from(stage - 2) * 7 + u32::from(round))
    }
}

pub(crate) fn is_start_round(label: (u8, u8)) -> bool {
    label.0 == 1 || (label.0 == 2 && label.1 == 1)
}

pub(crate) fn round_skipped(prev: (u8, u8), next: (u8, u8)) -> bool {
    if next.0 < prev.0 || (next.0 == prev.0 && next.1 <= prev.1) {
        return false;
    }
    if next.0 == prev.0 {
        return next.1 > prev.1 + 1;
    }
    if next.0 > prev.0 + 1 || next.1 > 1 {
        return true;
    }
    let expected_last = if prev.0 == 1 { 4 } else { 7 };
    prev.1 < expected_last
}

/// Checks version, start round, and label continuity. Does not verify the tail.
pub(crate) fn track_has_complete_span(track: &GameTrack) -> bool {
    if track.version != TRACK_VERSION || track.rounds.is_empty() {
        return false;
    }
    let mut prev: Option<(u8, u8)> = None;
    for round in &track.rounds {
        let label = round_order(&round.round);
        if label.0 == u8::MAX || label.1 == u8::MAX {
            return false;
        }
        match prev {
            None => {
                if !is_start_round(label) {
                    return false;
                }
            }
            Some(old) => {
                if round_skipped(old, label) {
                    return false;
                }
            }
        }
        prev = Some(label);
    }
    true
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

fn same_shop(a: &TrackShop, b: &TrackShop) -> bool {
    a.units == b.units
        && a.units.iter().any(Option::is_some)
        && (a.level.is_none() || b.level.is_none() || a.level == b.level)
}

fn clamp_bought(round: &mut TrackRound) {
    if round.bought.len() > round.buys as usize {
        round.bought.truncate(round.buys as usize);
        round.partial = true;
    }
}

fn merge_round(dst: &mut TrackRound, mut src: TrackRound) {
    dst.level = src.level;
    dst.start_gold = dst.start_gold.or(src.start_gold);
    // A later reconnect fragment's unknown end_gold must replace an earlier exact one.
    dst.end_gold = src.end_gold;
    dst.rolls = dst.rolls.saturating_add(src.rolls);
    dst.xp_buys = dst.xp_buys.saturating_add(src.xp_buys);
    dst.buys = dst.buys.saturating_add(src.buys);
    dst.sells = dst.sells.saturating_add(src.sells);
    dst.bought.extend(src.bought);
    clamp_bought(dst);
    // Drop the overlapping first shop of a reconnect fragment when it repeats the last visible shop.
    let drop_first = matches!((dst.shops.last(), src.shops.first()), (Some(last), Some(first)) if same_shop(last, first));
    if drop_first {
        src.shops.remove(0);
    }
    let offset = (dst.shops.len() as u32).saturating_sub(u32::from(drop_first));
    dst.star_ups.extend(src.star_ups.into_iter().map(|up| TrackStarUp { shop: up.shop.map(|shop| shop + offset), ..up }));
    dst.shops.extend(src.shops);
    // Two separate fragments for one round label mean a restart or reconnect split it.
    dst.partial = true;
}

fn push_round(track: &mut GameTrack, mut round: TrackRound) {
    if round.round.trim().is_empty() {
        return;
    }
    clamp_bought(&mut round);
    if let Some(existing) = track.rounds.iter_mut().find(|r| r.round == round.round) {
        merge_round(existing, round);
    } else {
        track.rounds.push(round);
        track.rounds.sort_by_key(|r| round_order(&r.round));
    }
}

fn merge_track(dst: &mut GameTrack, src: GameTrack) {
    dst.version = TRACK_VERSION;
    let had_rounds = !dst.rounds.is_empty();
    for round in src.rounds {
        push_round(dst, round);
    }
    if (had_rounds && !src.complete) || !track_has_complete_span(dst) {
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

fn save(root: &Path, store: &TrackStore) -> bool {
    match cache::save_json(&root.join(TRACKS_FILE), store) {
        Ok(()) => true,
        Err(error) => {
            eprintln!("Couldn't save TFT game tracks: {error}");
            false
        }
    }
}

/// Takes a fallback entry out of the store. One from an older version keeps its known errors,
/// so it is never merged into a current track.
fn take_pending(store: &mut TrackStore, pending_key: &str) -> Option<TrackEntry> {
    if store.get(pending_key)?.track.version != TRACK_VERSION { return None; }
    store.remove(pending_key)
}

fn absorb_pending(store: &mut TrackStore, account: &str, match_id: &str, started_at: u64) -> bool {
    let pending_key = key(account, None, started_at);
    let Some(pending) = take_pending(store, &pending_key) else {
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
/// Returns `true` only when a write reached disk.
pub(crate) fn record_round_at(
    root: &Path,
    account: &str,
    match_id: Option<&str>,
    started_at: u64,
    round: Option<TrackRound>,
    finished_complete: Option<bool>,
) -> bool {
    let account = account_key(account);
    if account.is_empty() || (round.is_none() && finished_complete.is_none()) {
        return false;
    }
    let match_id = match_id.map(str::trim).filter(|id| !id.is_empty());
    let started_at = if started_at == 0 { now_ms() } else { started_at };
    let _guard = TRACKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let Some(mut store) = writable(root) else { return false };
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
    if entry.track.version != TRACK_VERSION {
        return false;
    }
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
            let next = complete
                && (!was_complete || entry.track.rounds.len() <= 1)
                && track_has_complete_span(&entry.track);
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
        return false;
    }
    prune(&mut store);
    save(root, &store)
}

/// Moves a fallback-start entry onto the now-known client match id.
/// Returns `true` only when a write reached disk.
pub(crate) fn reconcile_at(
    root: &Path,
    account: &str,
    old_started_at: u64,
    new_started_at: u64,
    match_id: &str,
) -> bool {
    let account = account_key(account);
    let match_id = match_id.trim();
    if account.is_empty() || match_id.is_empty() {
        return false;
    }
    let _guard = TRACKS_LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let Some(mut store) = writable(root) else { return false };
    let old_key = key(&account, None, old_started_at);
    let pending = take_pending(&mut store, &old_key);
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
    if entry.track.version != TRACK_VERSION {
        return false;
    }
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
    save(root, &store)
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
    Flush(mpsc::SyncSender<()>),
}

fn should_emit_on_record(wrote: bool, finished_complete: Option<bool>) -> bool {
    wrote && finished_complete.is_some()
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
                        match command {
                            Command::Record {
                                account,
                                match_id,
                                started_at,
                                round,
                                finished_complete,
                            } => {
                                let Ok(root) = super::cache_root() else { continue };
                                let wrote = record_round_at(
                                    &root,
                                    &account,
                                    match_id.as_deref(),
                                    started_at,
                                    round,
                                    finished_complete,
                                );
                                if should_emit_on_record(wrote, finished_complete) {
                                    emit_saved();
                                }
                            }
                            Command::Reconcile {
                                account,
                                old_started_at,
                                new_started_at,
                                match_id,
                            } => {
                                let Ok(root) = super::cache_root() else { continue };
                                if reconcile_at(&root, &account, old_started_at, new_started_at, &match_id) {
                                    emit_saved();
                                }
                            }
                            Command::Flush(done) => {
                                let _ = done.send(());
                            }
                        }
                    }
                })
                .ok()
                .map(|_| {
                    // Mark started before any caller can send, so a flush right after the first record drains it.
                    WRITER_STARTED.store(true, Ordering::Release);
                    tx
                })
        })
        .as_ref()
}

pub(crate) fn flush(timeout: Duration) {
    if !WRITER_STARTED.load(Ordering::Acquire) {
        return;
    }
    let Some(tx) = sender() else { return };
    let (done_tx, done_rx) = mpsc::sync_channel(1);
    if tx.send(Command::Flush(done_tx)).is_ok() {
        let _ = done_rx.recv_timeout(timeout);
    }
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
                free: false,
            }],
            star_ups: Vec::new(),
            partial: false,
        }
    }

    #[test]
    fn contract_json_keeps_snake_case_and_explicit_nulls() {
        let track = GameTrack {
            version: TRACK_VERSION,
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
                    free: false,
                }],
                star_ups: Vec::new(),
                partial: false,
            }],
        };
        let value = serde_json::to_value(&track).unwrap();
        assert_eq!(value["version"], 2);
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
        assert_eq!(entry.track.version, TRACK_VERSION);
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
        // Overlapping first shop of the reconnect fragment is dropped.
        assert_eq!(merged.shops.len(), 1);
        assert!(merged.partial);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn reconnect_keeps_different_shop_and_rejects_incomplete_span() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-span-{}", uuid::Uuid::new_v4()));
        let id = "00000000-0000-0000-0000-0000000000aa";
        let mut second = sample_round("3-2", 28, 18, 2);
        second.shops[0].units[0] = Some("DA_Jinx19".into());
        assert!(record_round_at(&root, "ada#euw", Some(id), 12_000, Some(sample_round("2-1", 40, 28, 1)), None));
        assert!(record_round_at(&root, "ada#euw", Some(id), 12_000, Some(sample_round("3-2", 40, 28, 1)), None));
        assert!(record_round_at(&root, "ada#euw", Some(id), 12_000, Some(second), Some(true)));
        let store = load_at(&root);
        let entry = store.get(&format!("ada#euw|{id}")).unwrap();
        assert!(!entry.track.complete, "missing rounds between 2-1 and 3-2 clear complete");
        assert_eq!(entry.track.rounds[1].shops.len(), 2);
        assert!(entry.track.rounds[1].partial);

        // Corrupt file returns false so callers never emit tft_track_saved.
        let corrupt = std::env::temp_dir().join(format!("swapper-game-tracks-emit-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&corrupt).unwrap();
        fs::write(corrupt.join(TRACKS_FILE), b"{bad").unwrap();
        assert!(!record_round_at(&corrupt, "ada#euw", None, 10_000, Some(sample_round("2-1", 10, 8, 0)), None));
        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(corrupt);
    }

    #[test]
    fn round_ordinal_and_emit_gate_match_contract() {
        assert_eq!(round_ordinal("1-1"), Some(1));
        assert_eq!(round_ordinal("1-4"), Some(4));
        assert_eq!(round_ordinal("2-1"), Some(5));
        assert_eq!(round_ordinal("5-3"), Some(28));
        assert_eq!(round_ordinal("5-6"), Some(31));
        assert_eq!(round_ordinal("5-7"), Some(32));
        assert_eq!(round_ordinal("6-1"), Some(33));
        assert_eq!(round_ordinal("6-2"), Some(34));
        assert_eq!(round_ordinal("1-5"), None);
        assert_eq!(round_ordinal("2-8"), None);
        assert_eq!(round_ordinal("bad"), None);

        // Emit only on finished-game flushes that actually reached disk.
        assert!(!should_emit_on_record(true, None));
        assert!(!should_emit_on_record(false, Some(true)));
        assert!(!should_emit_on_record(false, Some(false)));
        assert!(should_emit_on_record(true, Some(true)));
        assert!(should_emit_on_record(true, Some(false)));
    }

    #[test]
    fn star_ups_keep_pointing_at_their_shop_when_a_round_is_joined() {
        let shop = |unit: &str| TrackShop { level: Some(7), units: std::array::from_fn(|_| Some(unit.to_string())), free: false };
        let part = |shops: Vec<TrackShop>| TrackRound {
            star_ups: vec![TrackStarUp { unit: "x".into(), stars: 3, shop: Some(1), copy_round: None }], shops, ..sample_round("4-2", 40, 20, 1)
        };
        for (second, expected) in [(["B", "C"], 2), (["C", "D"], 3)] {
            let mut round = part(vec![shop("A"), shop("B")]);
            merge_round(&mut round, part(second.map(shop).to_vec()));
            let stars: Vec<_> = round.star_ups.iter().map(|up| up.shop).collect();
            assert_eq!(stars, [Some(1), Some(expected)]);
            assert_eq!(round.shops[expected as usize], shop(second[1]));
        }
    }

    #[test]
    fn reconnect_null_end_gold_replaces_earlier_exact_gold() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-null-end-{}", uuid::Uuid::new_v4()));
        let id = "00000000-0000-0000-0000-0000000000bb";
        assert!(record_round_at(&root, "ada#euw", Some(id), 12_000, Some(sample_round("3-2", 40, 28, 1)), None));
        let mut later = sample_round("3-2", 28, 0, 1);
        later.start_gold = None;
        later.end_gold = None;
        assert!(record_round_at(&root, "ada#euw", Some(id), 12_000, Some(later), Some(false)));
        let store = load_at(&root);
        let merged = &store.get(&format!("ada#euw|{id}")).unwrap().track.rounds[0];
        assert_eq!(merged.start_gold, Some(40));
        assert_eq!(merged.end_gold, None);
        assert!(merged.partial);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn v1_entry_is_left_untouched_in_store() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-v1-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let v1 = TrackEntry {
            account: "ada#euw".into(),
            match_id: Some("old-v1".into()),
            started_at: 10_000,
            fallback_starts: Vec::new(),
            track: GameTrack {
                version: 1,
                complete: true,
                rounds: vec![sample_round("2-1", 10, 8, 0)],
            },
        };
        let mut initial = TrackStore::new();
        initial.insert("ada#euw|old-v1".into(), v1);
        cache::save_json(&root.join(TRACKS_FILE), &initial).unwrap();
        assert!(!record_round_at(&root, "ada#euw", Some("old-v1"), 10_000, Some(sample_round("2-2", 16, 12, 0)), None));
        let store = load_at(&root);
        assert_eq!(store.get("ada#euw|old-v1").unwrap().track.version, 1);
        assert_eq!(store.get("ada#euw|old-v1").unwrap().track.rounds.len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn v1_fallback_entry_is_never_promoted_into_a_v2_game() {
        let root = std::env::temp_dir().join(format!("swapper-game-tracks-promote-{}", uuid::Uuid::new_v4()));
        let id = "00000000-0000-0000-0000-0000000000bb";
        record_round_at(&root, "ada#euw", None, 10_000, Some(sample_round("1-2", 6, 4, 0)), None);
        let mut store = load_at(&root);
        store.values_mut().for_each(|entry| entry.track.version = 1);
        assert!(save(&root, &store));

        reconcile_at(&root, "ada#euw", 10_000, 12_000, id);
        record_round_at(&root, "ada#euw", Some(id), 10_000, Some(sample_round("2-1", 10, 6, 1)), None);

        let store = load_at(&root);
        let rounds = |entry: &TrackEntry| entry.track.rounds.iter().map(|r| r.round.clone()).collect::<Vec<_>>();
        assert_eq!(rounds(&store[&format!("ada#euw|{id}")]), ["2-1"]);
        assert_eq!(store[&key("ada#euw", None, 10_000)].track.version, 1);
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
