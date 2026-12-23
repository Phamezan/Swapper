//! MetaTFT's explorer: how boards that meet some conditions finished.
//! The webview says which conditions (`explorerQuery.ts`); this side checks them, asks and caches.

use super::{get_bytes, now};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    future::Future,
    sync::{LazyLock, Mutex},
};
use tokio::sync::oneshot;

const EXPLORER: &str = "https://api-hc.metatft.com/tft-explorer-api";
/// MetaTFT's explorer page reads its patch list from the same filter-values endpoint.
const PATCH_LIST: &str = "https://api-hc.metatft.com/tft-stat-api/games?days=7";
/// MetaTFT adds games all day. Half an hour keeps a session's answers comparable and its requests few.
const TTL: u64 = 30 * 60;
const MAX_ANSWERS: usize = 120;
// Five units and six excluded loadouts can each have four conditions.
const MAX_PARAMS: usize = 64;
/// Boards per unit, star level and item count, for every unit at once.
const UNIT_STARS: &str = "unit_tier_numitems_unique";
const VIEWS: [&str; 7] = ["total", "items", "units_unique", "traits", "level", "rank", UNIT_STARS];
const UNIT_VIEWS: [&str; 3] = ["unit_builds", "unit_items_unique", "item_units_unique"];
/// No augment key on purpose: Riot does not allow augment win rates or placements, not even as a filter.
const PARAMS: [&str; 10] = [
    "patch", "b_patch", "rank", "days", "level", "trait", "unit_unique", "unit_tier_numitems_unique", "unit_item_unique", "item_unique",
];

#[derive(Deserialize)]
pub(crate) struct BoardFields {
    pub counts: HashMap<String, String>,
    pub tags: HashMap<String, String>,
    pub types: HashMap<String, String>,
}

pub(crate) static BOARD: LazyLock<BoardFields> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/full-app/tft/explorerBoard.json")).expect("explorer board fields")
});

static ANSWERS: LazyLock<Mutex<HashMap<String, Answer>>> = LazyLock::new(Mutex::default);
static RUNNING: LazyLock<Mutex<HashMap<String, oneshot::Sender<()>>>> = LazyLock::new(Mutex::default);
static PATCHES: LazyLock<Mutex<Option<(u64, Vec<PatchInfo>)>>> = LazyLock::new(Mutex::default);

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct PatchInfo {
    pub patch: String,
    pub b_patch: String,
    /// First game in MetaTFT's seven-day patch list, as Unix seconds.
    pub start: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Row {
    /// MetaTFT's id for the row, e.g. `DA_Kayle19&DA_RedBuff|DA_VoidStaff`. The total has none.
    pub key: Option<String>,
    /// Boards that finished 1st to 8th.
    pub places: [u32; 8],
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Answer {
    pub rows: Vec<Row>,
    pub patch: Option<String>,
    /// Set when MetaTFT answered for other ranks than the ones asked for.
    pub ranks_used: Option<String>,
    pub fetched_at: u64,
    /// MetaTFT did not answer, so this is the last answer it gave.
    pub stale: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Failure {
    /// No connection, or no answer in time.
    Offline,
    /// MetaTFT answered with an error status.
    Refused,
    /// MetaTFT answered with something we cannot read.
    Changed,
    Cancelled,
    Invalid,
}

#[derive(Deserialize)]
pub(crate) struct Request {
    pub(crate) path: String,
    pub(crate) params: Vec<(String, String)>,
}

fn is_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 80 && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
}

fn is_value(value: &str) -> bool {
    !value.is_empty() && value.len() <= 1000
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_-,.*&!".contains(&byte))
}

fn is_patch_version(value: &str) -> bool {
    let Some((major, minor)) = value.split_once('.') else {
        return false;
    };
    !major.is_empty()
        && !minor.is_empty()
        && major.bytes().all(|byte| byte.is_ascii_digit())
        && minor.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_b_patch_version(value: &str) -> bool {
    value.is_empty() || (value.len() == 1 && value.bytes().all(|byte| byte.is_ascii_lowercase()))
}

// MetaTFT's negated AND groups are only needed for a unit with named items.
// Keep the inner keys as tightly restricted as the top-level allowlist.
fn is_loadout_key(key: &str) -> bool {
    let Some((group, rest)) = key.strip_prefix("sf[").and_then(|s| s.split_once("][!and][")) else { return false };
    let Some((index, field)) = rest.split_once("][") else { return false };
    matches!(group.as_bytes(), [b'0'..=b'5']) && matches!(index.as_bytes(), [b'0'..=b'3'])
        && matches!(field, "unit_item_unique]" | "unit_tier_numitems_unique]")
}

fn url(request: &Request) -> Result<String, Failure> {
    let known = VIEWS.contains(&request.path.as_str())
        || request.path.split_once('/').is_some_and(|(view, id)| UNIT_VIEWS.contains(&view) && is_id(id));
    let patch_count = request.params.iter().filter(|(key, _)| key == "patch").count();
    let b_patch_count = request.params.iter().filter(|(key, _)| key == "b_patch").count();
    let allowed = request.params.len() <= MAX_PARAMS
        && patch_count <= 1
        && b_patch_count <= 1
        && request.params.iter().all(|(key, value)| {
            match key.as_str() {
                "tags" => BOARD.tags.contains_key(value.strip_prefix('!').unwrap_or(value)),
                "unit_itemtype_counts" => value.split_once('|').is_some_and(|(unit, count)| {
                    is_value(unit) && is_value(count) && count.split_once('_').is_some_and(|(kind, _)|
                        BOARD.types.values().any(|name| name == kind))
                }),
                _ => (PARAMS.contains(&key.as_str()) || BOARD.counts.contains_key(key) || is_loadout_key(key))
                    && (key == "b_patch" || is_value(value)),
            }
        });
    if !known || !allowed {
        return Err(Failure::Invalid);
    }
    let patch = request.params.iter().find(|(key, _)| key == "patch").map(|(_, value)| value.as_str());
    let b_patch = request.params.iter().find(|(key, _)| key == "b_patch").map(|(_, value)| value.as_str());
    let (patch, b_patch) = match (patch, b_patch) {
        (None, None) | (Some("current"), None) => ("current", None),
        (Some(patch), Some(b_patch)) if is_patch_version(patch) && is_b_patch_version(b_patch) => (patch, Some(b_patch)),
        _ => return Err(Failure::Invalid),
    };
    // Match the explorer website's own request: ranked queue, its patch filters, days, rank, then
    // rank adjustment. A past patch is sent as two filters, e.g. patch=19.1&b_patch=c.
    let mut url = format!(
        "{EXPLORER}/{}?formatnoarray=true&compact=true&queue=1100&patch={patch}",
        request.path
    );
    if let Some(b_patch) = b_patch {
        url.push_str(&format!("&b_patch={b_patch}"));
    }
    for (key, value) in request.params.iter().filter(|(key, _)| key == "days" || key == "rank") {
        url.push_str(&format!("&{key}={}", value.replace('&', "%26")));
    }
    url.push_str("&permit_filter_adjustment=true");
    for (key, value) in &request.params {
        if !matches!(key.as_str(), "patch" | "b_patch" | "days" | "rank") {
            url.push_str(&format!("&{key}={}", value.replace('&', "%26").replace('|', "%7C")));
        }
    }
    Ok(url)
}

fn parse_patches(body: &[u8]) -> Result<Vec<PatchInfo>, Failure> {
    let data: Value = serde_json::from_slice(body).map_err(|_| Failure::Changed)?;
    let entries = data["patch"]["patch_data"].as_array().ok_or(Failure::Changed)?;
    let patches: Vec<PatchInfo> = entries.iter().filter_map(|entry| {
        let patch = entry["patch"].as_str()?;
        Some(PatchInfo {
            patch: patch.to_owned(),
            start: entry["start"].as_str().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()).map(|t| t.timestamp()),
            b_patch: entry["b_patch_version"].as_str().unwrap_or_default().to_owned(),
        })
    }).collect();
    if patches.is_empty() { Err(Failure::Changed) } else { Ok(patches) }
}

fn places(row: &Value) -> Option<[u32; 8]> {
    let counts = row["placement_count"].as_array()?;
    let counts: Option<Vec<u32>> = counts.iter().map(|count| u32::try_from(count.as_u64()?).ok()).collect();
    counts?.try_into().ok()
}

fn parse(path: &str, body: &[u8], fetched_at: u64) -> Result<Answer, Failure> {
    let data: Value = serde_json::from_slice(body).map_err(|_| Failure::Changed)?;
    let view = path.split('/').next().unwrap_or(path);
    let rows = data["data"].as_array().ok_or(Failure::Changed)?.iter().map(|row| {
        let key = if view == "units_unique" {
            row.get("units_unique")
                .or_else(|| row.get("unit_unique"))
                .and_then(Value::as_str)
                .map(str::to_owned)
        } else {
            row.get(view)
                .and_then(Value::as_str)
                .map(str::to_owned)
                .or_else(|| {
                    row.as_object()?
                        .iter()
                        .filter(|(name, _)| !name.contains("placement"))
                        .find_map(|(_, value)| value.as_str())
                        .map(str::to_owned)
                })
        };
        Some(Row { key, places: places(row)? })
    }).collect::<Option<Vec<_>>>().ok_or(Failure::Changed)?;
    let resolved = &data["resolved_patch"];
    let adjusted = &data["filter_adjustment"];
    Ok(Answer {
        rows,
        patch: resolved["patch"].as_str()
            .map(|patch| format!("{patch}{}", resolved["b_patch_version"].as_str().unwrap_or_default())),
        ranks_used: adjusted["override_applied"].as_bool().unwrap_or(false)
            .then(|| adjusted["new_rank_filter"].as_str().unwrap_or("other ranks").to_owned()),
        fetched_at,
        stale: false,
    })
}

fn failure(error: &str) -> Failure {
    if error.contains("HTTP 408") {
        Failure::Offline
    } else if error.contains("HTTP status")
        || error.contains("HTTP 4")
        || error.contains("HTTP 5")
        || error.contains("HTTP 3")
        || error.contains("blocked")
    {
        Failure::Refused
    } else if error.contains("exceeds") {
        Failure::Changed
    } else {
        Failure::Offline
    }
}

async fn answer(
    answers: &Mutex<HashMap<String, Answer>>, path: &str, url: String, now: u64,
    fetch: impl Future<Output = Result<Vec<u8>, String>>,
) -> Result<Answer, Failure> {
    let saved = answers.lock().unwrap().get(&url).cloned();
    if let Some(answer) = saved.as_ref().filter(|answer| now.saturating_sub(answer.fetched_at) < TTL) {
        return Ok(answer.clone());
    }
    let fresh = match fetch.await {
        Ok(body) => parse(path, &body, now),
        Err(error) => Err(failure(&error)),
    };
    match fresh {
        Ok(fresh) => {
            let mut answers = answers.lock().unwrap();
            if answers.len() >= MAX_ANSWERS {
                let oldest = answers.iter().min_by_key(|(_, answer)| answer.fetched_at).map(|(url, _)| url.clone());
                oldest.and_then(|url| answers.remove(&url));
            }
            answers.insert(url, fresh.clone());
            Ok(fresh)
        }
        Err(error) => saved.map(|answer| Answer { stale: true, ..answer }).ok_or(error),
    }
}

/// `id` names this request for `tft_explorer_cancel`.
/// The native overlay cancels by dropping the future, without a webview request id.
pub(crate) async fn query(request: Request) -> Result<Answer, Failure> {
    let url = url(&request)?;
    answer(&ANSWERS, &request.path, url.clone(), now(), get_bytes(&url)).await
}

#[tauri::command]
pub(crate) async fn tft_explorer(id: String, request: Request) -> Result<Answer, Failure> {
    let url = url(&request)?;
    let (stop, stopped) = oneshot::channel();
    RUNNING.lock().unwrap().insert(id.clone(), stop);
    let body = get_bytes(&url);
    let result = tokio::select! {
        result = answer(&ANSWERS, &request.path, url.clone(), now(), body) => result,
        _ = stopped => Err(Failure::Cancelled),
    };
    RUNNING.lock().unwrap().remove(&id);
    result
}

/// The star level each unit most often has on final boards while holding three items.
/// Keys look like `DA_Jax19-1_3_3`: unit, copy, stars, items.
fn common_stars(rows: &[Row]) -> HashMap<String, u8> {
    let mut best: HashMap<String, (u64, u8)> = HashMap::new();
    for row in rows {
        let Some((unit, stars)) = row.key.as_deref()
            .and_then(|key| key.strip_suffix("_3"))
            .and_then(|key| key.rsplit_once("-1_"))
            .and_then(|(unit, stars)| Some((unit, stars.parse::<u8>().ok()?)))
        else { continue };
        let found = (row.places.iter().map(|&count| u64::from(count)).sum(), stars);
        let kept = best.entry(unit.to_owned()).or_insert(found);
        *kept = (*kept).max(found);
    }
    best.into_iter().map(|(unit, (_, stars))| (unit, stars)).collect()
}

/// Star level a unit starts with in the explorer, for the app and the overlay. Uses the explorer's own
/// default scope (Diamond+, three days), and is kept as long as any other answer.
#[tauri::command]
pub(crate) async fn tft_explorer_common_stars() -> Result<HashMap<String, u8>, Failure> {
    let params = [("days", "3"), ("rank", "DIAMOND,MASTER,GRANDMASTER,CHALLENGER")];
    let request = Request { path: UNIT_STARS.into(), params: params.map(|(key, value)| (key.into(), value.into())).into() };
    Ok(common_stars(&query(request).await?.rows))
}

/// MetaTFT's recent patches, newest first. The explorer site uses the same list for its patch filter.
#[tauri::command]
pub(crate) async fn tft_explorer_patches() -> Result<Vec<PatchInfo>, Failure> {
    if let Some((fetched_at, patches)) = PATCHES.lock().unwrap().as_ref() {
        if now().saturating_sub(*fetched_at) < TTL {
            return Ok(patches.clone());
        }
    }
    let body = get_bytes(PATCH_LIST).await.map_err(|error| failure(&error))?;
    let patches = parse_patches(&body)?;
    *PATCHES.lock().unwrap() = Some((now(), patches.clone()));
    Ok(patches)
}

/// Drops the request, so MetaTFT is not asked for answers nobody will read.
#[tauri::command]
pub(crate) fn tft_explorer_cancel(id: String) {
    if let Some(stop) = RUNNING.lock().unwrap().remove(&id) {
        let _ = stop.send(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(path: &str, params: &[(&str, &str)]) -> Request {
        Request { path: path.into(), params: params.iter().map(|(key, value)| (key.to_string(), value.to_string())).collect() }
    }

    const KAYLE: &[u8] = br#"{"data":[{"unit_builds":"DA_Kayle19&DA_RedBuff|DA_VoidStaff","placement_count":[2165,3310,3519,3423,3151,2660,2131,1290]},{"unit_builds":null,"placement_count":[1,0,0,0,0,0,0,0]}],"filter_adjustment":{"override_applied":false,"rank_filter":"MASTER"},"resolved_patch":{"patch":"19.1","b_patch_version":"c"}}"#;

    #[test]
    fn common_stars_picks_the_star_level_with_the_most_three_item_boards() {
        let body = br#"{"data":[
            {"unit_tier_numitems_unique":null,"placement_count":[9,9,9,9,9,9,9,9]},
            {"unit_tier_numitems_unique":"DA_Jax19-1_2_3","placement_count":[467,730,1265,2196,3669,6548,11650,19578]},
            {"unit_tier_numitems_unique":"DA_Jax19-1_3_3","placement_count":[82405,67587,61031,57452,54301,53204,51115,40338]},
            {"unit_tier_numitems_unique":"DA_Jax19-1_2_0","placement_count":[900000,0,0,0,0,0,0,0]},
            {"unit_tier_numitems_unique":"DA_Jax19-10_2_3","placement_count":[900000,0,0,0,0,0,0,0]},
            {"unit_tier_numitems_unique":"DA_19_Ahri-1_2_3","placement_count":[5,5,5,5,5,5,5,5]},
            {"unit_tier_numitems_unique":"DA_19_Ahri-1_3_3","placement_count":[1,0,0,0,0,0,0,0]}
        ]}"#;
        let rows = parse(UNIT_STARS, body, 0).unwrap().rows;
        assert_eq!(common_stars(&rows), HashMap::from([("DA_Jax19".into(), 3), ("DA_19_Ahri".into(), 2)]));
        assert!(url(&request(UNIT_STARS, &[("days", "3")])).is_ok());
    }

    #[test]
    fn builds_the_url_metatft_expects() {
        let url = url(&request("unit_builds/DA_Kayle19", &[
            ("days", "3"), ("rank", "CHALLENGER,MASTER"), ("unit_tier_numitems_unique", "DA_Kayle19-1_2_3"),
            ("unit_item_unique", "DA_Kayle19-1&DA_GuinsoosRageblade-1"), ("trait", "!DA_Juggernaut19_2"),
        ])).unwrap();
        assert_eq!(url, "https://api-hc.metatft.com/tft-explorer-api/unit_builds/DA_Kayle19?formatnoarray=true&compact=true&queue=1100&patch=current&days=3&rank=CHALLENGER,MASTER&permit_filter_adjustment=true&unit_tier_numitems_unique=DA_Kayle19-1_2_3&unit_item_unique=DA_Kayle19-1%26DA_GuinsoosRageblade-1&trait=!DA_Juggernaut19_2");
    }

    #[test]
    fn builds_the_rank_counts_url() {
        assert_eq!(
            url(&request("rank", &[("days", "3")])).unwrap(),
            "https://api-hc.metatft.com/tft-explorer-api/rank?formatnoarray=true&compact=true&queue=1100&patch=current&days=3&permit_filter_adjustment=true"
        );
    }

    #[test]
    fn builds_a_previous_patch_url_like_the_site() {
        let previous = url(&request("total", &[
            ("patch", "19.1"), ("b_patch", "c"), ("days", "3"),
            ("rank", "DIAMOND,EMERALD,GOLD,PLATINUM"), ("unit_unique", "DA_Draven19-1"),
        ])).unwrap();
        assert_eq!(previous, "https://api-hc.metatft.com/tft-explorer-api/total?formatnoarray=true&compact=true&queue=1100&patch=19.1&b_patch=c&days=3&rank=DIAMOND,EMERALD,GOLD,PLATINUM&permit_filter_adjustment=true&unit_unique=DA_Draven19-1");
        // The full URL is the answer cache key, so each patch keeps its own cached answer.
        assert_ne!(previous, url(&request("total", &[
            ("days", "3"), ("rank", "DIAMOND,EMERALD,GOLD,PLATINUM"), ("unit_unique", "DA_Draven19-1"),
        ])).unwrap());
        assert_eq!(
            url(&request("total", &[("patch", "current"), ("days", "3")])).unwrap(),
            url(&request("total", &[("days", "3")])).unwrap(),
        );
        assert!(url(&request("total", &[("patch", "19.2"), ("b_patch", ""), ("days", "3")])).unwrap()
            .contains("?formatnoarray=true&compact=true&queue=1100&patch=19.2&b_patch=&days=3&permit_filter_adjustment=true"));
    }

    #[test]
    fn reads_recent_patch_versions() {
        let body = br#"{"patch":{"patch_data":[{"patch":"19.2","b_patch_version":"","start":"2026-12-18T20:05:47.525Z"},{"patch":"19.1","b_patch_version":"c"}]}}"#;
        assert_eq!(parse_patches(body).unwrap(), vec![
            PatchInfo { patch: "19.2".into(), b_patch: "".into(), start: Some(1797624347) },
            PatchInfo { patch: "19.1".into(), b_patch: "c".into(), start: None },
        ]);
        assert_eq!(parse_patches(br#"{"patch":{}}"#), Err(Failure::Changed));
    }

    #[test]
    fn grouped_loadout_url_only_allows_unit_conditions() {
        let query = request("total", &[("sf[0][!and][0][unit_item_unique]", "U-1&I-1")]);
        assert!(url(&query).unwrap().ends_with("&sf[0][!and][0][unit_item_unique]=U-1%26I-1"));
        for key in ["sf[0][!and][1][augment]", "sf[6][!and][0][unit_item_unique]", "sf[0][!and][0][unit_item_unique]&x"] {
            assert_eq!(url(&request("total", &[(key, "x")])), Err(Failure::Invalid));
        }
    }

    #[test]
    fn refuses_augments_and_anything_unknown() {
        for (path, params) in [
            ("augments", vec![]),
            ("total", vec![("augment", "DA_GlassCannon")]),
            ("total", vec![("augment1", "DA_GlassCannon")]),
            ("total", vec![("tags", "!DA_GlassCannon")]),
            ("total", vec![("unit_itemtype_counts", ".*|augment_1")]),
            ("total", vec![("patch", "18.7")]),
            ("total", vec![("patch", "19.1")]),
            ("total", vec![("b_patch", "c")]),
            ("total", vec![("patch", "current"), ("b_patch", "c")]),
            ("total", vec![("patch", "19.1"), ("b_patch", "C")]),
            ("total", vec![("patch", "19"), ("b_patch", "c")]),
            ("total", vec![("patch", "19.1"), ("b_patch", "c"), ("patch", "19.2")]),
            ("total", vec![("days", "3#x")]),
            ("total", vec![("days", "")]),
            ("unit_builds/../total", vec![]),
            ("unit_builds/DA_Kayle19?x=1", vec![]),
            ("unit_builds", vec![]),
        ] {
            assert_eq!(url(&request(path, &params)), Err(Failure::Invalid), "{path} {params:?}");
        }
    }

    #[test]
    fn reads_rows_patch_and_rank_swap() {
        let answer = parse("unit_builds/DA_Kayle19", KAYLE, 7).unwrap();
        assert_eq!(answer.rows[0].key.as_deref(), Some("DA_Kayle19&DA_RedBuff|DA_VoidStaff"));
        assert_eq!(answer.rows[0].places, [2165, 3310, 3519, 3423, 3151, 2660, 2131, 1290]);
        assert_eq!(answer.rows[1].key, None);
        assert_eq!((answer.patch.as_deref(), answer.ranks_used, answer.fetched_at), (Some("19.1c"), None, 7));
        let swapped = parse("total", br#"{"data":[],"filter_adjustment":{"override_applied":true,"new_rank_filter":"CHALLENGER,MASTER"}}"#, 7).unwrap();
        assert_eq!(swapped.ranks_used.as_deref(), Some("CHALLENGER,MASTER"));
    }

    #[test]
    fn parses_units_unique_key_explicitly() {
        let body = br#"{"data":[
            {"a_note":"ignore-me","units_unique":"DA_Draven19-1","placement_count":[1,2,3,4,5,6,7,8]},
            {"a_note":"also-ignore","placement_count":[1,0,0,0,0,0,0,0]}
        ]}"#;
        let parsed = parse("units_unique", body, 9).unwrap();
        assert_eq!(parsed.rows[0].key.as_deref(), Some("DA_Draven19-1"));
        assert_eq!(parsed.rows[1].key, None);
    }

    #[test]
    fn classifies_http_status_strings_from_fetcher() {
        assert_eq!(failure("TFT request failed: HTTP 403"), Failure::Refused);
        assert_eq!(failure("TFT request failed: HTTP 429 (retry after 10s)"), Failure::Refused);
        assert_eq!(failure("TFT request failed: HTTP 503"), Failure::Refused);
        assert_eq!(failure("TFT request failed: HTTP 408"), Failure::Offline);
        assert_eq!(failure("TFT request failed: blocked: challenge page"), Failure::Refused);
        assert_eq!(failure("timed out"), Failure::Offline);
        assert_eq!(failure("response exceeds 2097152 bytes"), Failure::Changed);
    }

    #[test]
    fn says_changed_when_the_shape_is_unknown() {
        for body in [&b"<html>blocked</html>"[..], br#"{"rows":[]}"#, br#"{"data":[{"placement_count":[1,2]}]}"#, br#"{"data":[{"placement_count":[1,2,3,4,5,6,7,-8]}]}"#] {
            assert_eq!(parse("total", body, 0), Err(Failure::Changed));
        }
    }

    #[tokio::test]
    async fn asks_once_then_falls_back_to_the_last_answer() {
        let answers = Mutex::default();
        let ask = |now, result: Result<&[u8], &str>| {
            let result = result.map(<[u8]>::to_vec).map_err(str::to_owned);
            answer(&answers, "unit_builds/DA_Kayle19", "kayle".into(), now, async move { result })
        };
        assert_eq!(ask(0, Err("timed out")).await, Err(Failure::Offline));
        assert_eq!(ask(0, Err("HTTP status client error (403 Forbidden)")).await, Err(Failure::Refused));
        assert!(!ask(100, Ok(KAYLE)).await.unwrap().stale);
        assert!(!ask(100 + TTL - 1, Err("timed out")).await.unwrap().stale);
        let old = ask(100 + TTL, Err("timed out")).await.unwrap();
        assert_eq!((old.stale, old.fetched_at), (true, 100));
    }

    #[tokio::test]
    #[ignore = "live: asks MetaTFT three questions"]
    async fn live_explorer() {
        let held = ("unit_item_unique", "DA_Kayle19-1&DA_GuinsoosRageblade-1");
        let params = [("days", "3"), ("rank", "DIAMOND,MASTER,GRANDMASTER,CHALLENGER"), ("unit_tier_numitems_unique", "DA_Kayle19-1_2_3"), held];
        let games = |answer: &Answer| answer.rows.iter().flat_map(|row| row.places).sum::<u32>();
        let total = tft_explorer("total".into(), request("total", &params)).await.unwrap();
        let builds = tft_explorer("builds".into(), request("unit_builds/DA_Kayle19", &params)).await.unwrap();
        println!("patch {:?}, {} games, {} in {} builds", total.patch, games(&total), games(&builds), builds.rows.len());
        // New games land between the two answers, so they only agree roughly.
        assert!(total.patch.is_some() && games(&builds) > 0 && games(&total).abs_diff(games(&builds)) < games(&total) / 20);
        let top = builds.rows.iter().max_by_key(|row| row.places.iter().sum::<u32>()).unwrap();
        assert!(top.key.as_ref().unwrap().contains("DA_GuinsoosRageblade"));

        let slow = tokio::spawn(tft_explorer("slow".into(), request("units_unique", &params)));
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        tft_explorer_cancel("slow".into());
        assert_eq!(slow.await.unwrap(), Err(Failure::Cancelled));
    }
}
