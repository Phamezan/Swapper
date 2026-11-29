//! Per-champion role-vs-role matchup tables for adaptive draft picks.
//!
//! Queries lolalytics' `ep=counter` JSON endpoint (`lane` vs `vslane`), which
//! exposes `stats.avgWr` and `d2` (the matchup effect after both champions' own
//! win rates). Early in a patch, when a table has too few games, it falls back
//! cleanly to the finished previous patch (cached once per patch on disk) so
//! sample thresholds and `avgWr` stay mathematically coherent.

use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::cache::{self, LastGoodCache};
use super::data;
use super::health::{self, Source};
use super::lolalytics::{self, as_i64, as_u64, number, BuildCache, Cached, LolalyticsClient};
use super::opgg;
use super::patch::{self, Patches};
use super::provider::{DataKind, ProviderError};
use super::Flights;

/// Maximum JSON payload accepted from the untrusted endpoint (real tables are ~8-15 KB).
pub const MAX_RESPONSE_BYTES: usize = 256 * 1024;
/// Upper bound on counter rows parsed from a single table.
const MAX_ROWS: usize = 512;
/// Below this total game count across rows, try the finished previous patch.
pub const MIN_TABLE_GAMES: u64 = 10_000;
const LAST_GOOD_MAX_ENTRIES: usize = 256;
const LAST_GOOD_MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftMatchupRow {
    pub champion_id: i64,
    /// The queried champion's win rate (%) against this opponent.
    pub win_pct: f64,
    pub games: u64,
    /// Lolalytics `d2`: matchup delta after both champions' baseline strength.
    pub delta: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftMatchupTable {
    pub champion_id: i64,
    pub role: String,
    pub vs_role: String,
    pub avg_win_pct: f64,
    pub rows: Vec<DraftMatchupRow>,
}

static MEMORY_CACHE: OnceLock<Mutex<BuildCache<DraftMatchupTable>>> = OnceLock::new();
static FLIGHTS: OnceLock<Flights<String>> = OnceLock::new();
static FETCHES: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
static LAST_GOOD: OnceLock<LastGoodCache<DraftMatchupTable>> = OnceLock::new();

fn mem_cache() -> &'static Mutex<BuildCache<DraftMatchupTable>> {
    MEMORY_CACHE.get_or_init(|| Mutex::new(BuildCache::default()))
}

fn gate(key: &str) -> std::sync::Arc<tokio::sync::Mutex<()>> {
    FLIGHTS.get_or_init(Flights::new).gate(&key.to_string())
}

fn fetch_semaphore() -> &'static tokio::sync::Semaphore {
    FETCHES.get_or_init(|| tokio::sync::Semaphore::new(3))
}

fn last_good() -> &'static LastGoodCache<DraftMatchupTable> {
    LAST_GOOD.get_or_init(|| {
        LastGoodCache::open(
            cache::cache_path(DataKind::Counters)
                .map(|path| path.with_file_name("draft-matchups.json")),
            lolalytics::SUCCESS_TTL,
            LAST_GOOD_MAX_ENTRIES,
            LAST_GOOD_MAX_BYTES,
        )
    })
}

/// Validates inputs for `draft_matchups`: canonical Swapper role slugs, allow-listed tier.
pub fn validate_inputs(
    champion_id: i64,
    role: &str,
    vs_role: &str,
    tier: &str,
) -> Result<(&'static str, &'static str, &'static str), String> {
    if champion_id <= 0 {
        return Err("Unknown champion.".into());
    }
    let lane = lolalytics::lane(role).ok_or_else(|| "Unknown role.".to_string())?;
    let vs_lane = lolalytics::lane(vs_role).ok_or_else(|| "Unknown role.".to_string())?;
    let tier = opgg::tier_slug(tier).ok_or_else(|| "Unknown tier.".to_string())?;
    Ok((lane, vs_lane, tier))
}

pub fn swapper_role(lane: &str) -> &'static str {
    match lane {
        "top" => "top",
        "jungle" => "jungle",
        "middle" => "mid",
        "bottom" => "adc",
        "support" => "support",
        _ => "",
    }
}

pub fn counter_url(slug: &str, lane: &str, vs_lane: &str, tier: &str, patch: &str) -> String {
    format!(
        "https://a1.lolalytics.com/mega/?ep=counter&v=1&patch={patch}&c={slug}&lane={lane}&vslane={vs_lane}&tier={tier}&queue=ranked&region=all"
    )
}

pub fn cache_key(slug: &str, lane: &str, vs_lane: &str, tier: &str, patch: &str) -> String {
    format!("draft-v1|{patch}|{slug}|{lane}|{vs_lane}|{tier}")
}

/// Parses an untrusted `ep=counter` JSON response. Rejects oversized, malformed,
/// empty, or mismatched-champion payloads.
pub fn parse_counter_json(
    body: &str,
    champion_id: i64,
    role: &str,
    vs_role: &str,
) -> Option<DraftMatchupTable> {
    if body.is_empty() || body.len() > MAX_RESPONSE_BYTES {
        return None;
    }
    let root: Value = serde_json::from_str(body).ok()?;
    let stats = root.get("stats")?.as_object()?;
    if stats
        .get("cid")
        .and_then(as_i64)
        .is_some_and(|cid| cid != champion_id)
    {
        return None;
    }
    let avg_win_pct = stats
        .get("avgWr")
        .and_then(number)
        .filter(|v| v.is_finite() && (20.0..=80.0).contains(v))?;
    let counters = root.get("counters")?.as_array()?;
    if counters.is_empty() || counters.len() > MAX_ROWS {
        return None;
    }
    let rows: Vec<DraftMatchupRow> = counters
        .iter()
        .filter_map(|entry| {
            let cid = entry.get("cid").and_then(as_i64).filter(|id| *id > 0)?;
            let win_pct = entry
                .get("vsWr")
                .and_then(number)
                .filter(|v| v.is_finite() && (0.0..=100.0).contains(v))?;
            let games = entry.get("n").and_then(as_u64)?;
            let delta = entry
                .get("d2")
                .and_then(number)
                .filter(|v| v.is_finite() && (-100.0..=100.0).contains(v))?;
            Some(DraftMatchupRow {
                champion_id: cid,
                win_pct,
                games,
                delta,
            })
        })
        .collect();
    if rows.is_empty() {
        return None;
    }
    Some(DraftMatchupTable {
        champion_id,
        role: role.to_string(),
        vs_role: vs_role.to_string(),
        avg_win_pct,
        rows,
    })
}

pub fn total_games(table: &DraftMatchupTable) -> u64 {
    table
        .rows
        .iter()
        .fold(0u64, |sum, row| sum.saturating_add(row.games))
}

/// Early-patch rule: use the current patch once it has at least [`MIN_TABLE_GAMES`];
/// otherwise fall back to the finished previous patch if it has at least twice the
/// sample (or if the current patch returned nothing).
pub fn choose_patch_table(
    current: Option<DraftMatchupTable>,
    previous: Option<DraftMatchupTable>,
) -> Option<DraftMatchupTable> {
    match (current, previous) {
        (Some(now), Some(prev)) => {
            let now_games = total_games(&now);
            let prev_games = total_games(&prev);
            if now_games < MIN_TABLE_GAMES && prev_games >= now_games.saturating_mul(2) && prev_games > 0 {
                Some(prev)
            } else {
                Some(now)
            }
        }
        (Some(now), None) => Some(now),
        (None, Some(prev)) => Some(prev),
        (None, None) => None,
    }
}

async fn fetch_patch_table(
    client: &LolalyticsClient,
    slug: &str,
    champion_id: i64,
    lane: &str,
    vs_lane: &str,
    tier: &str,
    patch: &str,
) -> Result<Option<DraftMatchupTable>, ProviderError> {
    let url = counter_url(slug, lane, vs_lane, tier, patch);
    let body = client.json_bounded(url, MAX_RESPONSE_BYTES).await?;
    let parsed = parse_counter_json(
        &body,
        champion_id,
        swapper_role(lane),
        swapper_role(vs_lane),
    );
    if parsed.is_some() {
        health::ok(Source::Lolalytics);
    }
    Ok(parsed)
}

fn mem_lookup(key: &str) -> Cached<DraftMatchupTable> {
    mem_cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .lookup(key)
}

fn mem_store(key: String, table: DraftMatchupTable) {
    mem_cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .store(key, table);
}

fn mem_fail(key: String) {
    mem_cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .fail(key);
}

async fn load_with<F, Fut>(
    key: &str,
    base_key: &str,
    patches: &Patches,
    mem: &Mutex<BuildCache<DraftMatchupTable>>,
    disk: &LastGoodCache<DraftMatchupTable>,
    mut fetch_patch: F,
) -> Result<DraftMatchupTable, String>
where
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<Option<DraftMatchupTable>, ProviderError>>,
{
    let lookup_mem = || mem.lock().unwrap_or_else(|e| e.into_inner()).lookup(key);
    match lookup_mem() {
        Cached::Fresh(table) => return Ok(table),
        Cached::Unavailable => {
            return disk
                .lookup(key)
                .map(|c| c.value)
                .ok_or_else(|| "Matchup data is temporarily unavailable.".into());
        }
        Cached::Miss => {}
    }
    if let Some(found) = disk.fresh(key) {
        mem.lock()
            .unwrap_or_else(|e| e.into_inner())
            .store(key.to_string(), found.value.clone());
        return Ok(found.value);
    }
    let current_ok = fetch_patch(patches.current.clone()).await.ok().flatten();
    let need_prev = current_ok
        .as_ref()
        .is_none_or(|table| total_games(table) < MIN_TABLE_GAMES);
    let previous_ok = if need_prev {
        if let Some(prev_patch) = patches.previous.as_ref() {
            let prev_key = patch::prior_key(base_key, prev_patch);
            patch::prior(disk, &prev_key, fetch_patch(prev_patch.clone())).await
        } else {
            None
        }
    } else {
        None
    };
    if let Some(chosen) = choose_patch_table(current_ok, previous_ok) {
        mem.lock()
            .unwrap_or_else(|e| e.into_inner())
            .store(key.to_string(), chosen.clone());
        disk.store(key.to_string(), chosen.clone());
        Ok(chosen)
    } else {
        mem.lock()
            .unwrap_or_else(|e| e.into_inner())
            .fail(key.to_string());
        disk.lookup(key)
            .map(|c| c.value)
            .ok_or_else(|| "Matchup data unavailable.".into())
    }
}

/// Matchup table for `champion_id` in `role` against every opponent in `vs_role`.
#[tauri::command]
pub async fn draft_matchups(
    champion_id: i64,
    role: String,
    vs_role: String,
    tier: String,
) -> Result<DraftMatchupTable, String> {
    let (lane, vs_lane, tier) = validate_inputs(champion_id, &role, &vs_role, &tier)?;
    let names = data::champion_names().await.map_err(|e| e.to_string())?;
    let name = names
        .get(&champion_id)
        .ok_or_else(|| "Unknown champion.".to_string())?;
    let slug = lolalytics::champion_slug(name).ok_or_else(|| "Unknown champion.".to_string())?;
    let patches = patch::patches()
        .await
        .ok_or_else(|| "Could not determine current patch.".to_string())?;
    let key = cache_key(&slug, lane, vs_lane, tier, &patches.current);
    let base_key = format!("draft-v1|{slug}|{lane}|{vs_lane}|{tier}");

    match mem_lookup(&key) {
        Cached::Fresh(table) => return Ok(table),
        Cached::Unavailable => {
            return last_good()
                .lookup(&key)
                .map(|c| c.value)
                .ok_or_else(|| "Matchup data is temporarily unavailable.".into());
        }
        Cached::Miss => {}
    }

    let flight_gate = gate(&key);
    let _guard = flight_gate.lock().await;

    match mem_lookup(&key) {
        Cached::Fresh(table) => return Ok(table),
        Cached::Unavailable => {
            return last_good()
                .lookup(&key)
                .map(|c| c.value)
                .ok_or_else(|| "Matchup data is temporarily unavailable.".into());
        }
        Cached::Miss => {}
    }
    if let Some(found) = last_good().fresh(&key) {
        mem_store(key, found.value.clone());
        return Ok(found.value);
    }

    let _permit = fetch_semaphore()
        .acquire()
        .await
        .expect("draft matchup semaphore is never closed");
    let Ok(client) = LolalyticsClient::new() else {
        mem_fail(key.clone());
        return last_good()
            .lookup(&key)
            .map(|c| c.value)
            .ok_or_else(|| "Matchup data unavailable.".into());
    };

    load_with(
        &key,
        &base_key,
        &patches,
        mem_cache(),
        last_good(),
        |patch_str| {
            let client = &client;
            let slug = slug.clone();
            async move {
                fetch_patch_table(client, &slug, champion_id, lane, vs_lane, tier, &patch_str).await
            }
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    /// Small recorded excerpt from real `ep=counter` Malphite top vs middle, patch 16.23.
    const MALPHITE_FIXTURE: &str = r#"{
        "stats": {
            "defaultLane": "top",
            "cid": 54,
            "lane": "top",
            "vsLane": "middle",
            "avgWr": 51.66,
            "wr": "52.94"
        },
        "counters": [
            {"cid": 517, "vsWr": 48.13, "n": 5791, "d1": -1.62, "d2": -6.22, "allWr": 49.75},
            {"cid": 163, "vsWr": 50.06, "n": 1684, "d1": 1.12, "d2": -3.48, "allWr": 48.94},
            {"cid": 81, "vsWr": 60.01, "n": 2418, "d1": 4.77, "d2": 0.22, "allWr": 55.24}
        ]
    }"#;

    #[test]
    fn counter_url_formats_all_query_parameters() {
        let url = counter_url("malphite", "top", "middle", "emerald_plus", "16.23");
        assert_eq!(
            url,
            "https://a1.lolalytics.com/mega/?ep=counter&v=1&patch=16.23&c=malphite&lane=top&vslane=middle&tier=emerald_plus&queue=ranked&region=all"
        );
    }

    #[test]
    fn parses_recorded_real_response_accurately() {
        let table = parse_counter_json(MALPHITE_FIXTURE, 54, "top", "mid")
            .expect("fixture should parse");
        assert_eq!(table.champion_id, 54);
        assert_eq!(table.role, "top");
        assert_eq!(table.vs_role, "mid");
        assert!((table.avg_win_pct - 51.66).abs() < 1e-9);
        assert_eq!(table.rows.len(), 3);
        let sylas = table.rows.iter().find(|r| r.champion_id == 517).unwrap();
        assert!((sylas.win_pct - 48.13).abs() < 1e-9);
        assert_eq!(sylas.games, 5791);
        assert!((sylas.delta - -6.22).abs() < 1e-9);
    }

    #[test]
    fn bad_inputs_are_rejected_by_validation() {
        assert!(validate_inputs(0, "top", "mid", "emerald_plus").is_err());
        assert!(validate_inputs(-5, "top", "mid", "emerald_plus").is_err());
        assert!(validate_inputs(54, "river", "mid", "emerald_plus").is_err());
        assert!(validate_inputs(54, "top", "none", "emerald_plus").is_err());
        assert!(validate_inputs(54, "top", "mid", "iron_plus").is_err());
        assert!(validate_inputs(54, "top", "mid", "../etc").is_err());
        assert_eq!(
            validate_inputs(54, "top", "mid", "emerald_plus").unwrap(),
            ("top", "middle", "emerald_plus")
        );
        assert_eq!(
            validate_inputs(145, "adc", "support", "diamond_plus").unwrap(),
            ("bottom", "support", "diamond_plus")
        );
    }

    #[test]
    fn oversized_malformed_or_wrong_champion_responses_are_rejected() {
        let oversized = " ".repeat(MAX_RESPONSE_BYTES + 1);
        assert!(parse_counter_json(&oversized, 54, "top", "mid").is_none());
        assert!(parse_counter_json("not json", 54, "top", "mid").is_none());
        assert!(parse_counter_json(r#"{"stats":{"cid":54,"avgWr":51.66},"counters":[]}"#, 54, "top", "mid").is_none());
        assert!(parse_counter_json(MALPHITE_FIXTURE, 99, "top", "mid").is_none());
        let bad_wr = MALPHITE_FIXTURE.replace("51.66", "150.0");
        assert!(parse_counter_json(&bad_wr, 54, "top", "mid").is_none());
    }

    #[test]
    fn early_patch_rule_falls_back_when_current_sample_is_small() {
        let make = |games: u64, delta: f64| DraftMatchupTable {
            champion_id: 54,
            role: "top".into(),
            vs_role: "mid".into(),
            avg_win_pct: 51.66,
            rows: vec![DraftMatchupRow {
                champion_id: 517,
                win_pct: 48.13,
                games,
                delta,
            }],
        };
        // Small current patch (500 games) vs finished previous patch (20,000 games) -> use previous.
        let chosen = choose_patch_table(Some(make(500, -1.0)), Some(make(20_000, -6.22))).unwrap();
        assert_eq!(chosen.rows[0].games, 20_000);
        // Mature current patch (>= MIN_TABLE_GAMES) -> keep current even if previous had more.
        let chosen = choose_patch_table(Some(make(MIN_TABLE_GAMES, -5.0)), Some(make(50_000, -6.22))).unwrap();
        assert_eq!(chosen.rows[0].games, MIN_TABLE_GAMES);
        // Niche champion late in patch (6,000 vs 8,000, not 2x larger) -> keep current.
        let chosen = choose_patch_table(Some(make(6_000, -5.0)), Some(make(8_000, -6.22))).unwrap();
        assert_eq!(chosen.rows[0].games, 6_000);
        // Current missing -> use previous.
        let chosen = choose_patch_table(None, Some(make(15_000, -6.22))).unwrap();
        assert_eq!(chosen.rows[0].games, 15_000);
    }

    #[tokio::test]
    async fn caches_successes_remembers_failures_and_uses_previous_patch_once() {
        let mem = Mutex::new(BuildCache::default());
        let disk = LastGoodCache::open(None, Duration::from_secs(60), 16, 1 << 20);
        let patches = Patches {
            current: "16.23".into(),
            previous: Some("16.22".into()),
        };
        let fetches = AtomicUsize::new(0);
        let table = |games| DraftMatchupTable {
            champion_id: 54,
            role: "top".into(),
            vs_role: "mid".into(),
            avg_win_pct: 51.66,
            rows: vec![DraftMatchupRow {
                champion_id: 517,
                win_pct: 48.13,
                games,
                delta: -6.22,
            }],
        };

        // Failure is remembered in memory without hitting network again.
        let err = load_with("fail-key", "fail-base", &patches, &mem, &disk, |_| {
            fetches.fetch_add(1, Ordering::SeqCst);
            async { Err(ProviderError::Unavailable) }
        })
        .await;
        assert!(err.is_err());
        let after_first_fail = fetches.load(Ordering::SeqCst);
        let err2 = load_with("fail-key", "fail-base", &patches, &mem, &disk, |_| {
            fetches.fetch_add(1, Ordering::SeqCst);
            async { Ok(Some(table(20_000))) }
        })
        .await;
        assert!(err2.is_err());
        assert_eq!(fetches.load(Ordering::SeqCst), after_first_fail);

        // Small current patch falls back to previous patch, caches both, and second call skips network.
        let calls = AtomicUsize::new(0);
        for _ in 0..2 {
            let res = load_with("ok-key", "ok-base", &patches, &mem, &disk, |p| {
                calls.fetch_add(1, Ordering::SeqCst);
                async move { Ok(Some(if p == "16.23" { table(200) } else { table(25_000) })) }
            })
            .await
            .expect("should fall back to previous patch");
            assert_eq!(res.rows[0].games, 25_000);
        }
        assert_eq!(calls.load(Ordering::SeqCst), 2, "one current + one previous, then served from cache");
    }
}
