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
/// MetaTFT adds games all day. Half an hour keeps a session's answers comparable and its requests few.
const TTL: u64 = 30 * 60;
const MAX_ANSWERS: usize = 120;
const MAX_PARAMS: usize = 40;
const VIEWS: [&str; 6] = ["total", "items", "units_unique", "traits", "level", "rank"];
const UNIT_VIEWS: [&str; 3] = ["unit_builds", "unit_items_unique", "item_units_unique"];
/// No augment key on purpose: Riot does not allow augment win rates or placements, not even as a filter.
const PARAMS: [&str; 8] = [
    "rank", "days", "level", "trait", "unit_unique", "unit_tier_numitems_unique", "unit_item_unique", "item_unique",
];

static ANSWERS: LazyLock<Mutex<HashMap<String, Answer>>> = LazyLock::new(Mutex::default);
static RUNNING: LazyLock<Mutex<HashMap<String, oneshot::Sender<()>>>> = LazyLock::new(Mutex::default);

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

fn url(request: &Request) -> Result<String, Failure> {
    let known = VIEWS.contains(&request.path.as_str())
        || request.path.split_once('/').is_some_and(|(view, id)| UNIT_VIEWS.contains(&view) && is_id(id));
    let allowed = request.params.len() <= MAX_PARAMS
        && request.params.iter().all(|(key, value)| PARAMS.contains(&key.as_str()) && is_value(value));
    if !known || !allowed {
        return Err(Failure::Invalid);
    }
    // Match the explorer website's own request: current patch, ranked queue, and rank adjustment
    // allowed just as its default filters do. Its filter order is days, rank, then adjustment.
    let mut url = format!(
        "{EXPLORER}/{}?formatnoarray=true&compact=true&queue=1100&patch=current",
        request.path
    );
    for (key, value) in request.params.iter().filter(|(key, _)| key == "days" || key == "rank") {
        url.push_str(&format!("&{key}={}", value.replace('&', "%26")));
    }
    url.push_str("&permit_filter_adjustment=true");
    for (key, value) in &request.params {
        if key != "days" && key != "rank" {
            url.push_str(&format!("&{key}={}", value.replace('&', "%26")));
        }
    }
    Ok(url)
}

fn places(row: &Value) -> Option<[u32; 8]> {
    let counts = row["placement_count"].as_array()?;
    let counts: Option<Vec<u32>> = counts.iter().map(|count| u32::try_from(count.as_u64()?).ok()).collect();
    counts?.try_into().ok()
}

fn parse(body: &[u8], fetched_at: u64) -> Result<Answer, Failure> {
    let data: Value = serde_json::from_slice(body).map_err(|_| Failure::Changed)?;
    let rows = data["data"].as_array().ok_or(Failure::Changed)?.iter().map(|row| {
        let key = row.as_object()?.iter().filter(|(name, _)| !name.contains("placement"))
            .find_map(|(_, value)| value.as_str()).map(str::to_owned);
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
    if error.contains("HTTP status") { Failure::Refused } else if error.contains("exceeds") { Failure::Changed } else { Failure::Offline }
}

async fn answer(
    answers: &Mutex<HashMap<String, Answer>>, url: String, now: u64,
    fetch: impl Future<Output = Result<Vec<u8>, String>>,
) -> Result<Answer, Failure> {
    let saved = answers.lock().unwrap().get(&url).cloned();
    if let Some(answer) = saved.as_ref().filter(|answer| now.saturating_sub(answer.fetched_at) < TTL) {
        return Ok(answer.clone());
    }
    let fresh = match fetch.await {
        Ok(body) => parse(&body, now),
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
    answer(&ANSWERS, url.clone(), now(), get_bytes(&url)).await
}

#[tauri::command]
pub(crate) async fn tft_explorer(id: String, request: Request) -> Result<Answer, Failure> {
    let url = url(&request)?;
    let (stop, stopped) = oneshot::channel();
    RUNNING.lock().unwrap().insert(id.clone(), stop);
    let body = get_bytes(&url);
    let result = tokio::select! {
        result = answer(&ANSWERS, url.clone(), now(), body) => result,
        _ = stopped => Err(Failure::Cancelled),
    };
    RUNNING.lock().unwrap().remove(&id);
    result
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
    fn refuses_augments_and_anything_unknown() {
        for (path, params) in [
            ("augments", vec![]),
            ("total", vec![("augment", "DA_GlassCannon")]),
            ("total", vec![("augment1", "DA_GlassCannon")]),
            ("total", vec![("patch", "18.7")]),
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
        let answer = parse(KAYLE, 7).unwrap();
        assert_eq!(answer.rows[0].key.as_deref(), Some("DA_Kayle19&DA_RedBuff|DA_VoidStaff"));
        assert_eq!(answer.rows[0].places, [2165, 3310, 3519, 3423, 3151, 2660, 2131, 1290]);
        assert_eq!(answer.rows[1].key, None);
        assert_eq!((answer.patch.as_deref(), answer.ranks_used, answer.fetched_at), (Some("19.1c"), None, 7));
        let swapped = parse(br#"{"data":[],"filter_adjustment":{"override_applied":true,"new_rank_filter":"CHALLENGER,MASTER"}}"#, 7).unwrap();
        assert_eq!(swapped.ranks_used.as_deref(), Some("CHALLENGER,MASTER"));
    }

    #[test]
    fn says_changed_when_the_shape_is_unknown() {
        for body in [&b"<html>blocked</html>"[..], br#"{"rows":[]}"#, br#"{"data":[{"placement_count":[1,2]}]}"#, br#"{"data":[{"placement_count":[1,2,3,4,5,6,7,-8]}]}"#] {
            assert_eq!(parse(body, 0), Err(Failure::Changed));
        }
    }

    #[tokio::test]
    async fn asks_once_then_falls_back_to_the_last_answer() {
        let answers = Mutex::default();
        let ask = |now, result: Result<&[u8], &str>| {
            let result = result.map(<[u8]>::to_vec).map_err(str::to_owned);
            answer(&answers, "kayle".into(), now, async move { result })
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
