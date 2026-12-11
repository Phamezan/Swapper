//! Signed-in TFT rank from the public lolchess profile, plus games saved locally.
//! The profile request is the only place a Riot ID leaves the machine. The cache
//! stores rank and LP, never the id or PUUID.

use super::cache::{self, Entry};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::State;

const API: &str = "https://tft.dakgg.io/api/v1";
const METATFT: &str = "https://api.metatft.com/public/profile/lookup_by_riotid";
const RANKED: u64 = 1100;
const DOUBLE_UP: u64 = 1160;
const RETIRED_HYPER_ROLL: u64 = 1130;
const MAX_BODY: usize = 1024 * 1024;
const LP_POINTS: u32 = 50;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Rank {
    pub tier: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub division: String,
    pub lp: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub games: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wins: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top4: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avg_place: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_rank: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_percent: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct LpPoint {
    pub at: i64,
    pub tier: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub division: String,
    pub lp: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Unit {
    pub api_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stars: Option<u8>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Trait {
    pub api_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<u8>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct LobbyPlayer {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub placement: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub units: Vec<Unit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub traits: Vec<Trait>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub augments: Vec<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub me: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct SavedGame {
    pub id: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    pub queue: String,
    pub placement: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lp_delta: Option<i32>,
    /// Seconds, when the saved game recorded a length.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub units: Vec<Unit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub traits: Vec<Trait>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub augments: Vec<String>,
    pub lobby: Vec<LobbyPlayer>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
struct Remote {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ranked: Option<Rank>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    double_up: Option<Rank>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    lp: Vec<LpPoint>,
}

#[derive(Serialize)]
pub(crate) struct Dashboard {
    pub fetched_at: u64,
    pub stale: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    /// "lolchess" or "metatft". Absent when no rank source answered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ranked: Option<Rank>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub double_up: Option<Rank>,
    pub lp: Vec<LpPoint>,
    pub games: Vec<SavedGame>,
}

struct Who {
    shard: Option<String>,
    slug: String,
    puuid: Option<String>,
    name: String,
    tag: String,
}

fn region_label(account: &crate::vault::Account) -> Option<String> {
    let region = account.region.as_deref().unwrap_or("").trim();
    if !region.is_empty() {
        return Some(region.to_ascii_uppercase());
    }
    shard_of(account.platform.as_deref(), None).and_then(|shard| {
        let label = shard.trim_end_matches(|c: char| c.is_ascii_digit());
        (!label.is_empty()).then(|| label.to_ascii_uppercase())
    })
}

fn is_false(value: &bool) -> bool {
    !*value
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn text<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| {
        value
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
    })
}

fn number(value: &Value, keys: &[&str]) -> Option<f64> {
    keys.iter().find_map(|key| match value.get(*key) {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(text)) => text.trim().parse().ok(),
        _ => None,
    })
}

fn encode_component(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn shard_of(platform: Option<&str>, region: Option<&str>) -> Option<String> {
    let platform = platform.unwrap_or("").trim();
    if (2..=8).contains(&platform.len()) && platform.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Some(platform.to_ascii_lowercase());
    }
    Some(
        match region.unwrap_or("").trim().to_ascii_uppercase().as_str() {
            "EUW" => "euw1",
            "EUNE" => "eun1",
            "NA" => "na1",
            "KR" => "kr",
            "BR" => "br1",
            "LAN" => "la1",
            "LAS" => "la2",
            "OCE" => "oc1",
            "TR" => "tr1",
            "RU" => "ru",
            "JP" => "jp1",
            "PH" => "ph2",
            "SG" => "sg2",
            "TH" => "th2",
            "TW" => "tw2",
            "VN" => "vn2",
            _ => return None,
        }
        .to_owned(),
    )
}

fn who_from(account: &crate::vault::Account) -> Option<Who> {
    let name = account.game_name.as_deref()?.trim();
    let tag = account.tag_line.as_deref()?.trim();
    if name.is_empty()
        || tag.is_empty()
        || name.len() + tag.len() > 80
        || name.chars().any(char::is_control)
        || tag.chars().any(char::is_control)
    {
        return None;
    }
    Some(Who {
        shard: shard_of(account.platform.as_deref(), account.region.as_deref()),
        slug: format!("{name}-{tag}"),
        puuid: account
            .puuid
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned),
        name: name.to_owned(),
        tag: tag.to_owned(),
    })
}

fn cache_name(kind: &str, shard: &str, slug: &str, set: u32) -> String {
    let mut hasher = DefaultHasher::new();
    kind.hash(&mut hasher);
    shard.hash(&mut hasher);
    slug.hash(&mut hasher);
    set.hash(&mut hasher);
    format!("tft-rank-{kind}-{:x}.json", hasher.finish())
}

fn queue_name(id: Option<u64>) -> String {
    match id {
        Some(RANKED) => "ranked",
        Some(DOUBLE_UP) => "double",
        _ => "other",
    }
    .to_owned()
}

fn rank_of(league: &Value) -> Option<Rank> {
    let tier = text(league, &["tier"])?.to_owned();
    if tier.eq_ignore_ascii_case("unranked") {
        return None;
    }
    let lp = number(league, &["leaguePoints", "lp"])?;
    let rating = league.get("rating").and_then(|rating| rating.get("tier"));
    Some(Rank {
        tier,
        division: text(league, &["rank", "division"])
            .unwrap_or("")
            .to_owned(),
        lp: lp.round() as i64,
        games: number(league, &["plays", "games"]).map(|n| n as u32),
        wins: number(league, &["wins"]).map(|n| n as u32),
        top4: number(league, &["tops", "top4"]).map(|n| n as u32),
        avg_place: number(league, &["avgPlacement", "avg_place"]),
        server_rank: rating.and_then(|row| number(row, &["rank"])).and_then(|n| {
            let rank = n.round() as u64;
            (rank > 0).then_some(rank)
        }),
        server_percent: rating.and_then(|row| number(row, &["percent"])),
    })
}

fn parse_profile(body: &Value) -> Remote {
    let leagues = body
        .get("summonerLeagues")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut remote = Remote::default();
    for league in leagues {
        let queue = number(&league, &["queueId"]).map(|n| n as u64);
        let rank = rank_of(&league);
        if queue == Some(RANKED) && remote.ranked.is_none() {
            remote.ranked = rank;
        } else if queue == Some(DOUBLE_UP) && remote.double_up.is_none() {
            remote.double_up = rank;
        }
    }
    remote
}

fn parse_lp(body: &Value) -> Vec<LpPoint> {
    let Some(rows) = body.get("summonerLeagueLogs").and_then(Value::as_array) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|row| {
            let row = row.as_array()?;
            let at = row.first().and_then(Value::as_i64)?;
            let tier = row.get(1).and_then(Value::as_str)?.trim();
            if tier.is_empty() || tier.eq_ignore_ascii_case("unranked") {
                return None;
            }
            let division = row.get(2).and_then(Value::as_str).unwrap_or("").trim();
            let lp = row.get(3)?.as_i64()?;
            let at = if at.abs() < 1_000_000_000_000 { at * 1000 } else { at };
            Some(LpPoint {
                at,
                tier: tier.to_owned(),
                division: division.to_owned(),
                lp,
            })
        })
        .take(LP_POINTS as usize)
        .collect()
}

fn strings(value: &Value, keys: &[&str]) -> Vec<String> {
    let Some(list) = keys.iter().find_map(|key| value.get(*key).and_then(Value::as_array)) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|item| match item {
            Value::String(text) => Some(text.trim().to_owned()).filter(|text| !text.is_empty()),
            Value::Object(_) => text(item, &["name", "apiName", "id"]).map(str::to_owned),
            _ => None,
        })
        .take(16)
        .collect()
}

fn units_of(value: &Value) -> Vec<Unit> {
    let Some(list) = value.get("units").and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|unit| {
            let api_name = text(unit, &["character_id", "characterId", "api_name"])?.to_owned();
            let stars = number(unit, &["tier", "stars"]).map(|n| n as u8).filter(|n| *n > 0);
            let items = strings(unit, &["itemNames", "items"]);
            Some(Unit { api_name, stars, items })
        })
        .take(12)
        .collect()
}

fn traits_of(value: &Value) -> Vec<Trait> {
    let Some(list) = value.get("traits").and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|trait_| {
            let api_name = text(trait_, &["name", "api_name"])?.to_owned();
            Some(Trait {
                api_name,
                count: number(trait_, &["num_units", "numUnits", "count"]).map(|n| n as u8),
                style: number(trait_, &["style", "tier_current"]).map(|n| n as u8),
            })
        })
        .take(12)
        .collect()
}

fn display_name(player: &Value) -> String {
    if let Some(riot) = text(player, &["riotId"]) {
        return riot.to_owned();
    }
    match (text(player, &["gameName", "summonerName"]), text(player, &["tagLine"])) {
        (Some(name), Some(tag)) if !name.contains('#') => format!("{name}#{tag}"),
        (Some(name), _) => name.to_owned(),
        _ => String::new(),
    }
}

fn same_riot(raw: &str, name: &str, tag: &str) -> bool {
    let raw = raw.trim();
    raw.eq_ignore_ascii_case(&format!("{name}#{tag}"))
        || raw.eq_ignore_ascii_case(&format!("{name}-{tag}"))
}

fn is_me(player: &Value, who: &Who) -> bool {
    let theirs = text(player, &["puuid"]);
    if let (Some(mine), Some(theirs)) = (who.puuid.as_deref(), theirs) {
        return mine.eq_ignore_ascii_case(theirs);
    }
    if who.puuid.is_some() && theirs.is_some() {
        return false;
    }
    same_riot(&display_name(player), &who.name, &who.tag)
}

fn lobby_player(player: &Value, who: &Who) -> Option<LobbyPlayer> {
    let placement = number(player, &["placement", "place"])? as u8;
    if !(1..=8).contains(&placement) {
        return None;
    }
    Some(LobbyPlayer {
        name: display_name(player),
        placement,
        level: number(player, &["level"]).map(|n| n as u8),
        units: units_of(player),
        traits: traits_of(player),
        augments: strings(player, &["augments"]),
        me: is_me(player, who),
    })
}

fn parse_game(body: &Value, modified_ms: Option<i64>, who: &Who) -> Option<SavedGame> {
    let id = number(body, &["gameId", "game_id"])? as u64;
    let queue_id = number(body, &["queueId", "queue_id"]).map(|n| n as u64);
    if queue_id == Some(RETIRED_HYPER_ROLL) {
        return None;
    }
    let players = body
        .pointer("/statsBlock/players")
        .or_else(|| body.get("players"))
        .and_then(Value::as_array)?;
    let mut lobby: Vec<LobbyPlayer> = players.iter().filter_map(|player| lobby_player(player, who)).collect();
    if !lobby.iter().any(|player| player.me) {
        return None;
    }
    lobby.sort_by_key(|player| player.placement);
    let me = lobby.iter().find(|player| player.me)?.clone();
    let timestamp_ms = |n: f64| {
        let n = n as i64;
        if n.unsigned_abs() < 1_000_000_000_000 { n * 1000 } else { n }
    };
    let start = number(body, &["gameStartTimestamp", "gameCreation", "game_datetime"]).map(timestamp_ms);
    let duration = number(body, &["gameLength", "game_length"]).filter(|n| *n > 0.0);
    // The local copy may have been saved after the game ended, so its mtime is display-only.
    let ended_at = number(body, &["gameEndTimestamp", "game_end_timestamp"])
        .filter(|value| *value > 0.0)
        .map(timestamp_ms)
        .or_else(|| {
            let (start, seconds) = start.zip(duration)?;
            start.checked_add((seconds * 1000.0).round() as i64)
        });
    Some(SavedGame {
        id,
        at: ended_at.or(start).or_else(|| number(body, &["timestamp"]).map(timestamp_ms)).or(modified_ms),
        ended_at,
        queue: queue_name(queue_id),
        placement: me.placement,
        level: me.level,
        lp_delta: number(body, &["lpDelta", "lpChange", "rankedRatingDelta"]).map(|n| n as i32),
        duration: duration.map(|n| n.round() as u32),
        set: number(body, &["set", "setNumber"]).map(|n| n as u32),
        units: me.units,
        traits: me.traits,
        augments: me.augments,
        lobby,
    })
}

fn read_games(dir: &Path, who: &Who, set: Option<u32>) -> Vec<SavedGame> {
    let files = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        });
    let mut games = Vec::new();
    for entry in files {
        let path = entry.path();
        let Ok(bytes) = fs::read(&path) else { continue };
        let Ok(body) = serde_json::from_slice::<Value>(&bytes) else { continue };
        let modified = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|time| time.as_millis() as i64);
        let Some(game) = parse_game(&body, modified, who) else { continue };
        if set.is_some_and(|set| game.set.is_some_and(|game_set| game_set != set)) {
            continue;
        }
        games.push(game);
    }
    games.sort_by(|a, b| b.at.cmp(&a.at).then(b.id.cmp(&a.id)));
    games
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .connect_timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::limited(3))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|_| "LoLCHESS request failed".to_owned())
}

async fn get_json(url: &str) -> Result<Value, String> {
    let mut response = http()?
        .get(url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|_| "Rank request failed".to_owned())?;
    if !response.status().is_success() {
        return Err("Rank request failed".into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Rank request failed".to_owned())? {
        if body.len() + chunk.len() > MAX_BODY {
            return Err("Rank response was too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "Rank response was not JSON".to_owned())
}

fn parse_rating_text(text: &str) -> Option<(String, String, i64)> {
    let parts: Vec<&str> = text.split_whitespace().collect();
    if parts.len() < 3 || !parts.last()?.eq_ignore_ascii_case("lp") {
        return None;
    }
    let lp = parts[parts.len() - 2].parse().ok()?;
    let tier = parts[0].to_owned();
    if tier.eq_ignore_ascii_case("unranked") {
        return None;
    }
    let division = if parts.len() >= 4 { parts[1].to_owned() } else { String::new() };
    Some((tier, division, lp))
}

fn parse_stamp(text: &str) -> Option<i64> {
    let trimmed = text.trim();
    let stamped = if trimmed.ends_with('Z') || trimmed.contains('+') {
        trimmed.to_owned()
    } else {
        format!("{trimmed}Z")
    };
    chrono::DateTime::parse_from_rfc3339(&stamped)
        .ok()
        .map(|time| time.timestamp_millis())
}

/// Public MetaTFT profile. Server rank is shown only when both rank and ladder size are present.
fn parse_metatft(body: &Value, set: u32) -> Remote {
    let mut remote = Remote::default();
    let rating = body.pointer("/ranked/rating_text").and_then(Value::as_str);
    if let Some((tier, division, lp)) = rating.and_then(parse_rating_text) {
        let games = body.pointer("/ranked/num_games").and_then(Value::as_f64);
        let places = body
            .pointer("/ranked_season_stats/1100/placements")
            .and_then(Value::as_array);
        let (wins, top4, avg) = match places {
            Some(list) if list.len() == 8 => {
                let counts: Vec<f64> = list.iter().filter_map(Value::as_f64).collect();
                if counts.len() == 8 {
                    let total: f64 = counts.iter().sum();
                    let top: f64 = counts.iter().take(4).sum();
                    let avg = if total > 0.0 {
                        Some(counts.iter().enumerate().map(|(i, n)| (i as f64 + 1.0) * n).sum::<f64>() / total)
                    } else {
                        None
                    };
                    (Some(counts[0] as u32), Some(top as u32), avg)
                } else {
                    (None, None, None)
                }
            }
            _ => (None, None, None),
        };
        let (server_rank, server_percent) = match (
            body.pointer("/server_rank/rank").and_then(Value::as_u64),
            body.pointer("/server_rank/total").and_then(Value::as_u64),
        ) {
            (Some(rank), Some(total)) if rank > 0 && total > 0 => {
                (Some(rank), Some(rank as f64 / total as f64 * 100.0))
            }
            _ => (None, None),
        };
        remote.ranked = Some(Rank {
            tier,
            division,
            lp,
            games: games.map(|n| n as u32),
            wins,
            top4,
            avg_place: avg,
            server_rank,
            server_percent,
        });
    }
    let set_name = format!("TFTSet{set}");
    if let Some(rows) = body.get("ranked_rating_changes").and_then(Value::as_array) {
        remote.lp = rows
            .iter()
            .filter(|row| {
                number(row, &["queue_id"]).is_none_or(|id| id as u64 == RANKED)
                    && text(row, &["tft_set_name"]).is_none_or(|name| name == set_name)
            })
            .filter_map(|row| {
                let (tier, division, lp) = parse_rating_text(text(row, &["rating_text"])?)?;
                let at = text(row, &["created_timestamp"]).and_then(parse_stamp)?;
                Some(LpPoint { at, tier, division, lp })
            })
            .take(LP_POINTS as usize)
            .collect();
    }
    remote
}

#[derive(Clone, Copy)]
enum Attempt {
    Fresh,
    Miss,
    Stale,
}

/// Dak first, then MetaTFT. A stale file is used only after both live answers fail.
fn pick_source(dak: Attempt, meta: Attempt) -> Option<(&'static str, bool)> {
    match (dak, meta) {
        (Attempt::Fresh, _) => Some(("lolchess", false)),
        (_, Attempt::Fresh) => Some(("metatft", false)),
        (Attempt::Stale, _) => Some(("lolchess", true)),
        (_, Attempt::Stale) => Some(("metatft", true)),
        (Attempt::Miss, Attempt::Miss) => None,
    }
}

fn useful(remote: &Remote) -> bool {
    remote.ranked.is_some() || remote.double_up.is_some() || !remote.lp.is_empty()
}

async fn fetch_dak(shard: &str, slug: &str, set: u32) -> Result<Remote, String> {
    let slug = encode_component(slug);
    // The public profile page reads these two JSON documents.
    let profile_url = format!("{API}/summoners/{shard}/{slug}/profile?season=set{set}");
    let logs_url = format!(
        "{API}/summoners/{}/{slug}/league-logs?queueId={RANKED}&season=set{set}&page=1&size={LP_POINTS}&sort=desc",
        shard
    );
    let (profile, logs) = tokio::join!(get_json(&profile_url), get_json(&logs_url));
    let mut remote = profile.map(|body| parse_profile(&body)).unwrap_or_default();
    if let Ok(body) = logs {
        remote.lp = parse_lp(&body);
    }
    if !useful(&remote) {
        return Err("Rank profile had no rank".into());
    }
    Ok(remote)
}

async fn fetch_metatft(shard: &str, name: &str, tag: &str, set: u32) -> Result<Remote, String> {
    let url = format!(
        "{METATFT}/{shard}/{}/{}?source=full_profile&tft_set=TFTSet{set}",
        encode_component(name),
        encode_component(tag)
    );
    let remote = parse_metatft(&get_json(&url).await?, set);
    if !useful(&remote) {
        return Err("Rank profile had no rank".into());
    }
    Ok(remote)
}

fn read_cache(path: &Path) -> Option<Entry<Remote>> {
    fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok())
}

fn is_fresh(entry: &Entry<Remote>, now: u64) -> bool {
    now.checked_sub(entry.fetched_at).is_some_and(|age| age < cache::TTL)
}

async fn load_provider(
    path: &Path,
    now: u64,
    fetch: impl std::future::Future<Output = Result<Remote, String>>,
) -> (Attempt, Option<Entry<Remote>>) {
    let cached = read_cache(path);
    if cached.as_ref().is_some_and(|entry| is_fresh(entry, now)) {
        return (Attempt::Fresh, cached);
    }
    match fetch.await {
        Ok(data) => {
            let entry = Entry { fetched_at: now, data, stale: false };
            let _ = cache::save_json(path, &entry);
            (Attempt::Fresh, Some(entry))
        }
        Err(_) => (
            if cached.is_some() { Attempt::Stale } else { Attempt::Miss },
            cached,
        ),
    }
}

async fn remote(root: &Path, who: &Who, set: u32) -> (Remote, u64, bool, Option<&'static str>) {
    let Some(shard) = who.shard.as_deref() else {
        return (Remote::default(), now(), false, None);
    };
    let now = now();
    let dak_path = root.join(cache_name("lolchess", shard, &who.slug, set));
    let meta_path = root.join(cache_name("metatft", shard, &who.slug, set));
    let (dak_state, dak) = load_provider(&dak_path, now, fetch_dak(shard, &who.slug, set)).await;
    let (meta_state, meta) = if matches!(dak_state, Attempt::Fresh) {
        (Attempt::Miss, None)
    } else {
        load_provider(&meta_path, now, fetch_metatft(shard, &who.name, &who.tag, set)).await
    };
    let Some((source, stale)) = pick_source(dak_state, meta_state) else {
        return (Remote::default(), now, false, None);
    };
    let entry = if source == "lolchess" { dak } else { meta };
    match entry {
        Some(entry) => (entry.data, entry.fetched_at, stale, Some(source)),
        None => (Remote::default(), now, false, None),
    }
}

#[tauri::command]
pub(crate) async fn tft_dashboard(state: State<'_, crate::AppState>) -> Result<Dashboard, String> {
    let account = {
        let config = state
            .config
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        config
            .active_id
            .and_then(|id| config.accounts.iter().find(|account| account.id == id).cloned())
    };
    let set = super::current_set().await.ok();
    let region = account.as_ref().and_then(region_label);
    let Some(who) = account.as_ref().and_then(who_from) else {
        return Ok(Dashboard {
            fetched_at: now(),
            stale: false,
            set,
            region,
            source: None,
            ranked: None,
            double_up: None,
            lp: Vec::new(),
            games: Vec::new(),
        });
    };
    let dir = crate::vault::data_root()?.join("tft-history");
    let games = read_games(&dir, &who, set);
    let (profile, fetched_at, stale, source) = match set {
        Some(set) => {
            let root = super::cache_root()?;
            remote(&root, &who, set).await
        }
        None => (Remote::default(), now(), false, None),
    };
    Ok(Dashboard {
        fetched_at,
        stale,
        set,
        region,
        source: source.map(str::to_owned),
        ranked: profile.ranked,
        double_up: profile.double_up,
        lp: profile.lp,
        games,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn who() -> Who {
        Who {
            shard: Some("euw1".into()),
            slug: "Ada-EUW".into(),
            puuid: Some("me-puuid".into()),
            name: "Ada".into(),
            tag: "EUW".into(),
        }
    }

    #[test]
    fn profile_keeps_ranked_rank_and_hides_a_missing_queue() {
        let remote = parse_profile(&json!({
            "summoner": { "puuid": "secret", "gameName": "Ada", "tagLine": "EUW" },
            "summonerLeagues": [
                {
                    "queueId": 1100, "tier": "DIAMOND", "rank": "IV", "leaguePoints": 41,
                    "plays": 86, "wins": 13, "tops": 55, "avgPlacement": "3.84",
                    "rating": { "tier": { "rank": 1784, "percent": 1.103 } }
                },
                { "queueId": 1160, "tier": "UNRANKED", "leaguePoints": 0 }
            ]
        }));
        let ranked = remote.ranked.clone().unwrap();
        assert_eq!(ranked.tier, "DIAMOND");
        assert_eq!(ranked.division, "IV");
        assert_eq!(ranked.lp, 41);
        assert_eq!(ranked.server_rank, Some(1784));
        assert_eq!(ranked.server_percent, Some(1.103));
        assert_eq!(ranked.avg_place, Some(3.84));
        assert!(remote.double_up.is_none());
        let saved = serde_json::to_string(&remote).unwrap();
        assert!(!saved.contains("puuid"));
        assert!(!saved.contains("Ada"));
    }

    #[test]
    fn lp_rows_skip_a_short_or_unranked_entry() {
        let points = parse_lp(&json!({
            "summonerLeagueLogs": [
                [1_796_000_000_000_i64, "DIAMOND", "IV", 41, 10, 4],
                [1_700_000_000_i64, "UNRANKED", "", 0],
                ["nope"],
                [1_795_000_000_i64, "PLATINUM", "I", 80]
            ]
        }));
        assert_eq!(points.len(), 2);
        assert_eq!(points[1].tier, "PLATINUM");
        assert_eq!(points[1].lp, 80);
    }

    #[test]
    fn saved_game_uses_the_signed_in_board_and_drops_puuids() {
        let game = parse_game(&json!({
            "gameId": 42, "queueId": 1100, "set": 19, "gameCreation": 1796000000, "gameLength": 1920, "lpDelta": 34,
            "localPlayer": { "puuid": "me-puuid" },
            "statsBlock": { "players": [
                {
                    "puuid": "other", "summonerName": "Other#EUW", "placement": 1, "level": 9,
                    "units": [{ "character_id": "TFT_Other", "tier": 2, "itemNames": ["TFT_Item_A"] }]
                },
                {
                    "puuid": "me-puuid", "summonerName": "Ada#EUW", "placement": 3, "level": 8,
                    "augments": ["TFT_Augment_A"],
                    "traits": [{ "name": "TFT_Trait", "num_units": 4, "style": 3 }],
                    "units": [{ "character_id": "TFT_Me", "tier": 3, "itemNames": ["TFT_Item_B"] }]
                }
            ]}
        }), None, &who()).unwrap();
        assert_eq!(game.placement, 3);
        assert_eq!(game.level, Some(8));
        assert_eq!(game.duration, Some(1920));
        assert_eq!(game.ended_at, Some(1_796_001_920_000));
        assert_eq!(game.lp_delta, Some(34));
        assert_eq!(game.queue, "ranked");
        assert_eq!(game.units[0].api_name, "TFT_Me");
        assert_eq!(game.lobby.len(), 2);
        assert!(game.lobby[1].me);
        let saved = serde_json::to_string(&game).unwrap();
        assert!(!saved.contains("puuid"));
        assert!(saved.contains("Ada#EUW"));
    }

    #[test]
    fn a_different_account_is_not_treated_as_the_player() {
        let body = json!({
            "gameId": 7,
            "statsBlock": { "players": [{ "puuid": "other", "summonerName": "Ada#EUW", "placement": 1 }] }
        });
        assert!(parse_game(&body, None, &who()).is_none());
    }

    #[test]
    fn file_time_is_display_only_and_retired_queue_is_hidden() {
        let mut body = json!({
            "gameId": 7,
            "queueId": RANKED,
            "statsBlock": { "players": [{ "puuid": "me-puuid", "placement": 1 }] }
        });
        let file_time = 1_796_000_000_000;
        let game = parse_game(&body, Some(file_time), &who()).unwrap();
        assert_eq!(game.at, Some(file_time));
        assert_eq!(game.ended_at, None);

        body["queueId"] = json!(RETIRED_HYPER_ROLL);
        assert!(parse_game(&body, Some(file_time), &who()).is_none());
    }

    #[test]
    fn shard_comes_from_the_platform_then_the_region_label() {
        assert_eq!(shard_of(Some("EUW1"), Some("NA")).as_deref(), Some("euw1"));
        assert_eq!(shard_of(None, Some("KR")).as_deref(), Some("kr"));
        assert!(shard_of(None, Some("TAG")).is_none());
    }

    #[test]
    fn metatft_profile_parses_rank_history_and_hides_a_missing_percentile() {
        let remote = parse_metatft(&json!({
            "summoner": { "puuid": "secret", "riot_id": "Ada#EUW" },
            "ranked": { "num_games": 91, "rating_text": "GRANDMASTER I 142 LP", "rating_numeric": 2994 },
            "ranked_rating_changes": [
                { "rating_text": "GRANDMASTER I 142 LP", "created_timestamp": "2026-12-10T18:00:00.000", "queue_id": 1100, "tft_set_name": "TFTSet19" },
                { "rating_text": "MASTER 80 LP", "created_timestamp": "2026-12-09T18:00:00.000", "queue_id": 1100, "tft_set_name": "TFTSet18" },
                { "rating_text": "DIAMOND IV 10 LP", "created_timestamp": "2026-12-08T18:00:00Z", "queue_id": 1160, "tft_set_name": "TFTSet19" }
            ],
            "ranked_season_stats": { "1100": { "placements": [17, 25, 18, 6, 8, 7, 6, 4] } },
            "server_rank": { "rank": 33, "total": 1000 }
        }), 19);
        let ranked = remote.ranked.clone().unwrap();
        assert_eq!(ranked.tier, "GRANDMASTER");
        assert_eq!(ranked.division, "I");
        assert_eq!(ranked.lp, 142);
        assert_eq!(ranked.games, Some(91));
        assert_eq!(ranked.wins, Some(17));
        assert_eq!(ranked.server_rank, Some(33));
        assert!((ranked.server_percent.unwrap() - 3.3).abs() < 0.01);
        assert_eq!(remote.lp.len(), 1);
        assert_eq!(remote.lp[0].tier, "GRANDMASTER");
        assert!(remote.double_up.is_none());
        let saved = serde_json::to_string(&remote).unwrap();
        assert!(!saved.contains("puuid"));
        assert!(!saved.contains("Ada"));

        let bare = parse_metatft(&json!({
            "ranked": { "rating_text": "DIAMOND IV 41 LP", "num_games": 4 }
        }), 19);
        assert!(bare.ranked.unwrap().server_rank.is_none());
        assert!(bare.lp.is_empty());
    }

    #[test]
    fn rank_source_uses_metatft_only_after_dak_fails_and_hides_when_both_fail() {
        assert_eq!(pick_source(Attempt::Fresh, Attempt::Miss).unwrap().0, "lolchess");
        assert_eq!(pick_source(Attempt::Miss, Attempt::Fresh).unwrap().0, "metatft");
        assert_eq!(pick_source(Attempt::Stale, Attempt::Fresh).unwrap(), ("metatft", false));
        assert_eq!(pick_source(Attempt::Stale, Attempt::Miss).unwrap(), ("lolchess", true));
        assert_eq!(pick_source(Attempt::Miss, Attempt::Stale).unwrap(), ("metatft", true));
        assert!(pick_source(Attempt::Miss, Attempt::Miss).is_none());
    }
}
