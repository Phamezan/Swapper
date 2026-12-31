//! TFT rank and matches from public profiles: the signed-in account, merged with local saves,
//! or a player opened from a match lobby. Cached matches omit PUUIDs.

use super::cache::{self, Entry};
use futures_util::{stream, StreamExt, TryStreamExt};
use super::now;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{hash_map::DefaultHasher, BTreeMap, BTreeSet, HashMap},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::State;
use tokio::sync::OnceCell;

const API: &str = "https://tft.dakgg.io/api/v1";
const METATFT: &str = "https://api.metatft.com/public/profile/lookup_by_riotid";
const RANKED: u64 = 1100;
const DOUBLE_UP: u64 = 1160;
const RETIRED_HYPER_ROLL: u64 = 1130;
const LP_POINTS: u32 = 50;
const MATCH_PAGE: u64 = 20;
/// Tracked picks and the finished game start can differ by a few seconds.
const TRACKED_SAME_GAME_MS: i64 = 5 * 60 * 1000;
/// Short LoLCHESS cache age while a recent recorded game is still missing `last_round`.
const RECENT_MISSING_LAST_ROUND_WINDOW_SECS: u64 = 3 * 60 * 60;
const RECENT_MISSING_LAST_ROUND_TTL_SECS: u64 = 3 * 60;
const MAX_SHORT_RETRIES_PER_GAME: u8 = 5;
static HTTP: OnceCell<reqwest::Client> = OnceCell::const_new();
static SHORT_FETCH_COUNTS: std::sync::Mutex<BTreeMap<u64, u8>> =
    std::sync::Mutex::new(BTreeMap::new());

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
    #[serde(default, skip_serializing_if = "is_false")]
    pub partner: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub still_playing: bool,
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
    #[serde(default, alias = "goldLeft", skip_serializing_if = "Option::is_none")]
    pub gold_left: Option<u16>,
    #[serde(default, alias = "lastRound", skip_serializing_if = "Option::is_none")]
    pub last_round: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lp_delta: Option<i32>,
    /// Seconds, when the saved game recorded a length.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<u32>,
    /// Saved in Swapper's own tft-history folder; only these can trigger the match finish.
    #[serde(default, skip_serializing_if = "is_false")]
    pub local: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub units: Vec<Unit>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub traits: Vec<Trait>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub augments: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub track: Option<super::game_tracks::GameTrack>,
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
    pub matches_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matches_fetched_at: Option<u64>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub matches_stale: bool,
    /// "ok", "unavailable", "no_region", or "no_set".
    pub matches_status: &'static str,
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

/// Files for players opened from a lobby. Unlike the signed-in account's, they are cleared after a week.
const SEEN_FILES: &str = "tft-rank-seen-";
const SEEN_KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);

fn clear_seen_players(root: &Path, now: SystemTime) {
    for file in fs::read_dir(root).into_iter().flatten().flatten() {
        let old = file.metadata().and_then(|meta| meta.modified()).ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > SEEN_KEEP);
        if old && file.file_name().to_string_lossy().starts_with(SEEN_FILES) {
            let _ = fs::remove_file(file.path());
        }
    }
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
    let Some(list) = value.get("units").or_else(|| value.get("boardPieces")).and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|unit| {
            let api_name = text(unit, &["character_id", "characterId", "api_name", "championName"])?.to_owned();
            let stars = number(unit, &["tier", "stars", "starLevel"]).map(|n| n as u8).filter(|n| *n > 0);
            let items = strings(unit, &["itemNames", "items"]);
            Some(Unit { api_name, stars, items })
        })
        .collect()
}

fn traits_of(value: &Value) -> Vec<Trait> {
    let Some(list) = value.get("traits").and_then(Value::as_array) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|trait_| {
            if let Some(key) = trait_.as_str() {
                let (name, level) = key.rsplit_once('_')?;
                let level = level.parse::<u8>().ok()?;
                return Some(Trait { api_name: name.to_owned(), count: None, style: Some(level) });
            }
            let api_name = text(trait_, &["name", "api_name"])?.to_owned();
            Some(Trait {
                api_name,
                count: number(trait_, &["num_units", "numUnits", "count"]).map(|n| n as u8),
                style: number(trait_, &["style", "tier_current"]).map(|n| n as u8),
            })
        })
        .collect()
}

fn display_name(player: &Value) -> String {
    if let Some(riot) = text(player, &["riotId"]) {
        return riot.to_owned();
    }
    match (text(player, &["riotIdGameName", "gameName", "summonerName"]), text(player, &["riotIdTagLine", "tagLine"])) {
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
    let theirs = text(player, &["puuid", "PUUID"]);
    if let (Some(mine), Some(theirs)) = (who.puuid.as_deref(), theirs) {
        return mine == theirs;
    }
    same_riot(&display_name(player), &who.name, &who.tag)
}

fn lobby_player(player: &Value, who: &Who) -> Option<LobbyPlayer> {
    let placement = number(player, &["placement", "place", "ffaStanding"])? as u8;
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
        partner: false,
        still_playing: false,
    })
}

fn match_id(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.rsplit('_').next()?.parse().ok())
}

fn set_number(name: &str) -> Option<u32> {
    let suffix = name.strip_prefix("TFTSet").or_else(|| name.strip_prefix("set"))?;
    suffix.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

fn timestamp_ms(n: f64) -> i64 {
    let n = n as i64;
    if n.unsigned_abs() < 1_000_000_000_000 { n * 1000 } else { n }
}

fn parse_game(body: &Value, modified_ms: Option<i64>, who: &Who) -> Option<SavedGame> {
    let envelope = body;
    let body = envelope.get("info").unwrap_or(envelope);
    let id = ["gameId", "game_id", "matchId"].iter()
        .filter_map(|key| body.get(key))
        .chain(envelope.pointer("/metadata/match_id"))
        .find_map(match_id)?;
    let queue_id = number(body, &["queueId", "queue_id"]).map(|n| n as u64);
    if queue_id == Some(RETIRED_HYPER_ROLL) {
        return None;
    }
    let players = body
        .pointer("/statsBlock/players")
        .or_else(|| body.get("players"))
        .or_else(|| body.get("participants"))
        .and_then(Value::as_array)?;
    let mut entries: Vec<_> = players.iter().filter_map(|row| {
        Some((lobby_player(row, who)?, row["partnerGroupId"].as_i64().filter(|id| *id >= 0), row))
    }).collect();
    if queue_id == Some(DOUBLE_UP) {
        let group = entries.iter().find(|(player, _, _)| player.me)?.1.filter(|group| {
            entries.iter().filter(|(_, team, _)| *team == Some(*group)).count() == 2
        });
        // Client standings are individual. Order the teams by their best standing.
        let mut teams: Vec<_> = entries.iter().filter_map(|(player, team, _)| {
            team.map(|team| (player.placement, team))
        }).collect();
        teams.sort_unstable();
        let mut seen = BTreeSet::new();
        teams.retain(|(_, team)| seen.insert(*team));
        for (player, team, _) in &mut entries {
            player.partner = !player.me && group.is_some() && *team == group;
            if body.get("statsBlock").is_some() && teams.len() == 4 {
                if let Some(index) = teams.iter().position(|(_, id)| Some(*id) == *team) {
                    player.placement = index as u8 + 1;
                }
            }
        }
    }
    let has_health = players.iter().any(|row| row.get("health").and_then(Value::as_i64).is_some());
    if has_health {
        let is_alive = |row: &Value| row.get("health").and_then(Value::as_i64).is_some_and(|hp| hp > 0);
        let team_key = |idx: usize, team: Option<i64>| {
            if queue_id == Some(DOUBLE_UP) {
                if let Some(id) = team {
                    return (0usize, id as usize);
                }
            }
            (1usize, idx)
        };
        let mut alive_teams = BTreeSet::new();
        let mut me_team = None;
        for (idx, (player, team, row)) in entries.iter().enumerate() {
            let key = team_key(idx, *team);
            if player.me {
                me_team = Some(key);
            }
            if is_alive(row) {
                alive_teams.insert(key);
            }
        }
        if alive_teams.len() > 1 {
            let fallback_place = alive_teams.len() as u8;
            for (idx, (player, team, _)) in entries.iter_mut().enumerate() {
                let key = team_key(idx, *team);
                if Some(key) == me_team {
                    // User left while their team was alive: everyone else alive outlasts them,
                    // never better than the saved place. Never mark user or partner as still alive.
                    player.still_playing = false;
                    if alive_teams.contains(&key) {
                        player.placement = player.placement.max(fallback_place);
                    }
                } else if alive_teams.contains(&key) {
                    player.still_playing = true;
                }
            }
        }
    }
    let me_row = entries.iter().find(|(player, _, _)| player.me).map(|(_, _, row)| *row)?;
    let gold_left = number(me_row, &["goldLeft", "gold_left"])
        .filter(|n| n.is_finite() && *n >= 0.0 && *n <= f64::from(u16::MAX))
        .map(|n| n.round() as u16);
    let last_round = number(me_row, &["lastRound", "last_round"])
        .filter(|n| n.is_finite() && *n >= 1.0 && *n <= f64::from(u32::MAX))
        .map(|n| n.round() as u32);
    let mut lobby: Vec<_> = entries.into_iter().map(|(player, _, _)| player).collect();
    lobby.sort_by_key(|player| (!player.still_playing, player.placement));
    let me = lobby.iter().find(|player| player.me)?.clone();
    let start = number(body, &["gameStartTimestamp", "gameCreation", "gameCreatedAt", "game_datetime"]).map(timestamp_ms);
    let stats = &body["statsBlock"];
    let duration = number(body, &["gameLength", "game_length"])
        .or_else(|| number(stats, &["gameLengthSeconds"])).filter(|n| *n > 0.0);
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
        gold_left,
        last_round,
        lp_delta: number(body, &["lpDelta", "lpChange", "rankedRatingDelta"]).map(|n| n as i32),
        duration: duration.map(|n| n.round() as u32),
        set: number(body, &["set", "setNumber", "tft_set_number"]).map(|n| n as u32)
            .or_else(|| text(stats, &["setCoreName"]).or_else(|| text(body, &["season"])).and_then(set_number)),
        local: false,
        units: me.units,
        traits: me.traits,
        augments: me.augments,
        track: None,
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
    games
}

fn valid_provider_lobby(game: &SavedGame, min_len: usize) -> bool {
    if game.lobby.is_empty()
        || game.lobby.len() < min_len
        || game.lobby.iter().any(|player| player.still_playing)
        || game.lobby.iter().filter(|player| player.me).count() != 1
    {
        return false;
    }
    if game.queue == "double" {
        if game.lobby.len() != 8 {
            return false;
        }
        let mut counts = [0u8; 4];
        for player in &game.lobby {
            if !(1..=4).contains(&player.placement) {
                return false;
            }
            counts[(player.placement - 1) as usize] += 1;
        }
        counts == [2, 2, 2, 2]
    } else {
        let mut seen = BTreeSet::new();
        game.lobby.iter().all(|player| {
            (1..=8).contains(&player.placement) && seen.insert(player.placement)
        })
    }
}

fn merge_games(local: Vec<SavedGame>, remote: Vec<SavedGame>) -> Vec<SavedGame> {
    let mut games: HashMap<_, _> = remote.into_iter().map(|game| (game.id, game)).collect();
    for mut game in local {
        game.local = true;
        if let Some(backfill) = games.get(&game.id) {
            game.ended_at = game.ended_at.or(backfill.ended_at);
            game.at = game.ended_at.or(game.at).or(backfill.at);
            game.gold_left = game.gold_left.or(backfill.gold_left);
            game.last_round = game.last_round.or(backfill.last_round);
            game.lp_delta = game.lp_delta.or(backfill.lp_delta);
            let incomplete_lobby = game.lobby.iter().any(|player| player.still_playing);
            if incomplete_lobby && valid_provider_lobby(backfill, game.lobby.len()) {
                let local_me = game.lobby.iter().find(|player| player.me).cloned();
                let mut merged = backfill.lobby.clone();
                let mut me_place = None;
                for player in &mut merged {
                    player.still_playing = false;
                    if player.me {
                        if let Some(local_me) = &local_me {
                            player.level = player.level.or(local_me.level);
                            if player.units.is_empty() {
                                player.units.clone_from(&local_me.units);
                            }
                            if player.traits.is_empty() {
                                player.traits.clone_from(&local_me.traits);
                            }
                            if player.augments.is_empty() {
                                player.augments.clone_from(&local_me.augments);
                            }
                        }
                        me_place = Some(player.placement);
                        game.placement = player.placement;
                        game.level = player.level;
                        game.units.clone_from(&player.units);
                        game.traits.clone_from(&player.traits);
                        game.augments.clone_from(&player.augments);
                    }
                }
                if game.queue == "double" {
                    for player in &mut merged {
                        player.partner = !player.me && me_place == Some(player.placement);
                    }
                }
                merged.sort_by_key(|player| player.placement);
                game.lobby = merged;
            } else {
                for player in &mut game.lobby {
                    if player.me {
                        player.level = player.level.or(backfill.level);
                        if player.augments.is_empty() {
                            player.augments.clone_from(&backfill.augments);
                        }
                        continue;
                    }
                    if let Some(other) = backfill.lobby.iter().find(|other| {
                        !other.me && !player.name.is_empty() && player.name.eq_ignore_ascii_case(&other.name)
                    }) {
                        player.level = player.level.or(other.level);
                        if player.augments.is_empty() {
                            player.augments.clone_from(&other.augments);
                        }
                    }
                }
                if let Some(me) = game.lobby.iter().find(|player| player.me) {
                    game.level = me.level;
                    game.augments.clone_from(&me.augments);
                }
            }
        }
        games.insert(game.id, game);
    }
    let mut games: Vec<_> = games.into_values().collect();
    games.sort_by(|a, b| b.at.cmp(&a.at).then(b.id.cmp(&a.id)));
    games
}

fn tracked_game_start(game: &SavedGame) -> Option<i64> {
    let duration = game.duration?;
    game.ended_at.or(game.at).map(|end| end - i64::from(duration) * 1000)
}

fn numeric_id_mismatch(game_id: u64, match_id: Option<&str>) -> bool {
    match match_id.and_then(|s| s.parse::<u64>().ok()) {
        Some(entry_id) => entry_id != game_id,
        None => false,
    }
}

fn tracked_time_compatible(game: &SavedGame, match_id: Option<&str>, started_at: u64) -> bool {
    if numeric_id_mismatch(game.id, match_id) {
        return false;
    }
    let (Some(start), Ok(entry_start)) = (tracked_game_start(game), i64::try_from(started_at)) else {
        return false;
    };
    (entry_start - start).abs() <= TRACKED_SAME_GAME_MS
}

fn tracked_entry_compatible(game: &SavedGame, match_id: Option<&str>, started_at: u64) -> bool {
    let id = game.id.to_string();
    if match_id == Some(id.as_str()) {
        return true;
    }
    tracked_time_compatible(game, match_id, started_at)
}

/// A close start time alone is not proof. Levels never drop, so a recorded level above the final one
/// means the recording is from another game.
fn track_level_fits(game: &SavedGame, track: &super::game_tracks::GameTrack) -> bool {
    let Some(final_level) = game.level else { return true };
    track.rounds.iter()
        // Rounds after elimination were seen while spectating.
        .filter(|round| game.last_round.is_none_or(|last| {
            super::game_tracks::round_ordinal(&round.round).is_some_and(|ord| ord <= last)
        }))
        .filter_map(|round| round.level)
        .all(|level| level <= final_level)
}

fn apply_tracked_game_tracks(games: &mut [SavedGame], store: &super::game_tracks::TrackStore, account: &str) {
    let account = account.trim().to_ascii_lowercase();
    let entries: Vec<_> = store
        .values()
        .filter(|entry| {
            entry.account == account
                && entry.track.version == super::game_tracks::TRACK_VERSION
                && !entry.track.rounds.is_empty()
        })
        .collect();
    let mut game_claimed = vec![false; games.len()];
    let mut entry_claimed = vec![false; entries.len()];

    // Pass 1: exact match id (strictly one-to-one). Client ids are UUIDs and saved ids numeric,
    // so this only fires when both sides share the exact id; ambiguous exact ids do not fall back.
    let mut id_game_candidates = vec![Vec::new(); games.len()];
    let mut id_entry_candidates = vec![Vec::new(); entries.len()];
    for (gi, game) in games.iter().enumerate() {
        let id = game.id.to_string();
        for (ei, entry) in entries.iter().enumerate() {
            if entry.match_id.as_deref() == Some(id.as_str()) {
                id_game_candidates[gi].push(ei);
                id_entry_candidates[ei].push(gi);
            }
        }
    }
    let attach = |game: &mut SavedGame, entry: &super::game_tracks::TrackEntry| {
        if game.track.is_some() {
            return;
        }
        let mut track = entry.track.clone();
        match game.last_round {
            Some(last_round) => {
                // Trim rounds seen while spectating after elimination without modifying the store.
                track.rounds.retain(|round| {
                    super::game_tracks::round_ordinal(&round.round)
                        .is_some_and(|ord| ord <= last_round)
                });
                let last_ord = track
                    .rounds
                    .last()
                    .and_then(|round| super::game_tracks::round_ordinal(&round.round));
                let exact_end = last_ord == Some(last_round);
                track.complete = track.complete
                    && super::game_tracks::track_has_complete_span(&track)
                    && exact_end;
                if exact_end {
                    if let Some(gold_left) = game.gold_left {
                        if let Some(last) = track.rounds.last_mut() {
                            last.end_gold = Some(gold_left);
                        }
                    }
                }
            }
            None => {
                track.complete = false;
            }
        }
        if !track.rounds.is_empty() {
            game.track = Some(track);
        }
    };
    for gi in 0..games.len() {
        let cands = &id_game_candidates[gi];
        if !cands.is_empty() {
            game_claimed[gi] = true;
            if cands.len() == 1 && id_entry_candidates[cands[0]].len() == 1 {
                let ei = cands[0];
                entry_claimed[ei] = true;
                attach(&mut games[gi], entries[ei]);
            } else {
                for &ei in cands {
                    entry_claimed[ei] = true;
                }
            }
        }
    }

    // Pass 2: start-time matching (strictly one-to-one) across remaining unclaimed games and entries.
    let mut time_game_candidates = vec![Vec::new(); games.len()];
    let mut time_entry_candidates = vec![Vec::new(); entries.len()];
    for (gi, game) in games.iter().enumerate() {
        if game_claimed[gi] {
            continue;
        }
        for (ei, entry) in entries.iter().enumerate() {
            if entry_claimed[ei] {
                continue;
            }
            if tracked_time_compatible(game, entry.match_id.as_deref(), entry.started_at)
                && track_level_fits(game, &entry.track)
            {
                time_game_candidates[gi].push(ei);
                time_entry_candidates[ei].push(gi);
            }
        }
    }
    for (gi, candidates) in time_game_candidates.into_iter().enumerate() {
        if !game_claimed[gi] && candidates.len() == 1 && time_entry_candidates[candidates[0]].len() == 1 {
            attach(&mut games[gi], entries[candidates[0]]);
        }
    }
}

fn apply_tracked_augments(games: &mut [SavedGame], store: &super::augment_picks::PickStore, account: &str) {
    let account = account.trim().to_ascii_lowercase();
    let entries: Vec<_> = store
        .values()
        .filter(|entry| entry.account == account && !entry.augments.is_empty())
        .collect();
    let mut game_candidates = vec![Vec::new(); games.len()];
    let mut entry_candidates = vec![Vec::new(); entries.len()];
    for (gi, game) in games.iter().enumerate() {
        for (ei, entry) in entries.iter().enumerate() {
            if tracked_entry_compatible(game, entry.match_id.as_deref(), entry.started_at) {
                game_candidates[gi].push(ei);
                entry_candidates[ei].push(gi);
            }
        }
    }
    for (game, candidates) in games.iter_mut().zip(game_candidates) {
        let tracked = if candidates.len() == 1 && entry_candidates[candidates[0]].len() == 1 {
            Some(entries[candidates[0]].augments.as_slice())
        } else {
            None
        };
        if game.augments.is_empty() {
            if let Some(tracked) = tracked {
                game.augments = tracked.to_vec();
            }
        }
        for player in &mut game.lobby {
            if player.me && player.augments.is_empty() && !game.augments.is_empty() {
                player.augments.clone_from(&game.augments);
            }
        }
    }
}

fn board_traits(units: &[Unit], catalog: &super::model::BoardAssets) -> Vec<Trait> {
    let mut seen = BTreeSet::new();
    let mut counts = BTreeMap::<_, u32>::new();
    for unit in units.iter().filter(|unit| seen.insert(&unit.api_name)) {
        if let Some(traits) = catalog.champion_traits.get(&unit.api_name) {
            for (id, count) in traits {
                *counts.entry(id).or_default() += u32::from(*count);
            }
        }
        for id in unit.items.iter().filter_map(|item| catalog.item_traits.get(item)) {
            *counts.entry(id).or_default() += 1;
        }
    }
    let mut traits: Vec<_> = counts.into_iter().filter_map(|(id, count)| {
        let breaks = catalog.trait_breakpoints.get(id)?;
        let reached = breaks.iter().filter(|&&threshold| u32::from(threshold) <= count).max()?;
        let index = breaks.iter().position(|threshold| threshold == reached)?;
        let style = match catalog.assets.trait_colors.get(id).and_then(|colors| colors.get(index)) {
            Some(1) => 1,
            Some(3) => 2,
            Some(4) => 4,
            Some(5) => 3,
            Some(6) => 4,
            _ => (index + 1).min(4) as u8,
        };
        Some(Trait { api_name: id.clone(), count: u8::try_from(count).ok(), style: Some(style) })
    }).collect();
    traits.sort_by_key(|row| std::cmp::Reverse((row.style, row.count)));
    traits
}

fn derive_traits(game: &mut SavedGame, catalog: &super::model::BoardAssets) {
    for player in &mut game.lobby {
        if player.traits.is_empty() {
            player.traits = board_traits(&player.units, catalog);
        }
        if player.me && game.traits.is_empty() {
            game.traits.clone_from(&player.traits);
        }
    }
}

fn match_rows(body: &Value) -> Result<&[Value], String> {
    body.get("matches").and_then(Value::as_array).map(Vec::as_slice)
        .ok_or_else(|| "Match feed had no matches field".into())
}

fn dak_matches(body: &Value, who: &Who) -> Result<Vec<SavedGame>, String> {
    let rows = match_rows(body)?;
    let summoners: HashMap<_, _> = body["summoners"].as_array().into_iter().flatten()
        .filter_map(|row| Some((text(row, &["puuid"])?, display_name(row))))
        .collect();
    let mut games = Vec::new();
    for row in rows {
        let mut row = row.clone();
        if let Some(players) = row["participants"].as_array_mut() {
            for player in players {
                if let Some(name) = text(player, &["puuid"]).and_then(|id| summoners.get(id)) {
                    player["riotId"] = Value::String(name.clone());
                }
            }
        }
        if let Some(game) = parse_game(&row, None, who) {
            games.push(game);
        }
    }
    validate_matches(!rows.is_empty(), games)
}

fn meta_matches(body: &Value, who: &Who, set: u32) -> Result<Vec<SavedGame>, String> {
    let rows: Vec<_> = match_rows(body)?.iter().filter(|row| {
        text(row, &["tft_set"]).and_then(set_number) == Some(set)
            && row["queue_id"].as_u64() != Some(RETIRED_HYPER_ROLL)
    }).collect();
    let games: Vec<_> = rows.iter().filter_map(|row| {
        let mut player = row["summary"].as_object().cloned().unwrap_or_default();
        player.insert("placement".into(), row["placement"].clone());
        player.insert("riotId".into(), Value::String(format!("{}#{}", who.name, who.tag)));
        let mut game = parse_game(&serde_json::json!({
            "gameId": row["riot_match_id"],
            "queueId": row["queue_id"],
            "gameEndTimestamp": row["match_timestamp"],
            "gameLength": row["game_duration"],
            "set": set,
            "participants": [player],
        }), None, who)?;
        // The profile summary contains only the signed-in board.
        game.lobby.clear();
        Some(game)
    }).collect();
    validate_matches(!rows.is_empty(), games)
}

fn validate_matches(has_rows: bool, games: Vec<SavedGame>) -> Result<Vec<SavedGame>, String> {
    if games.is_empty() && has_rows {
        return Err("Match feed had no usable matches".into());
    }
    Ok(games)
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
    let mut response = HTTP.get_or_try_init(|| async { http() }).await?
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
        if body.len() + chunk.len() > super::MAX_BODY {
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
    assemble_dak(profile, logs)
}

fn assemble_dak(profile: Result<Value, String>, logs: Result<Value, String>) -> Result<Remote, String> {
    let (profile, logs) = (profile?, logs?);
    if !profile["summonerLeagues"].is_array() || !logs["summonerLeagueLogs"].is_array() {
        return Err("Couldn't read the LoLCHESS rank profile.".into());
    }
    let mut remote = parse_profile(&profile);
    remote.lp = parse_lp(&logs);
    if !useful(&remote) {
        return Err("Rank profile had no rank".into());
    }
    Ok(remote)
}

fn metatft_url(shard: &str, who: &Who, set: u32) -> String {
    format!(
        "{METATFT}/{shard}/{}/{}?source=full_profile&tft_set=TFTSet{set}",
        encode_component(&who.name),
        encode_component(&who.tag)
    )
}

fn dak_matches_url(shard: &str, who: &Who, set: u32, page: u64) -> String {
    let slug = encode_component(&who.slug);
    format!("{API}/summoners/{shard}/{slug}/matches?season=set{set}&page={page}&size={MATCH_PAGE}")
}

async fn fetch_dak_matches(shard: &str, who: &Who, set: u32) -> Result<Vec<SavedGame>, String> {
    let first = get_json(&dak_matches_url(shard, who, set, 1)).await?;
    let mut games = dak_matches(&first, who)?;
    if games.is_empty() {
        return Ok(games);
    }
    let total = first["meta"]["totalCount"].as_u64()
        .ok_or_else(|| "LoLCHESS match feed had no total count".to_owned())?;
    let pages = total.div_ceil(MATCH_PAGE);
    let mut rest = stream::iter(2..=pages).map(|page| async move {
        let body = get_json(&dak_matches_url(shard, who, set, page)).await?;
        dak_matches(&body, who)
    }).buffer_unordered(4);
    while let Some(page) = rest.try_next().await? {
        if page.is_empty() {
            return Err("LoLCHESS returned an incomplete match history".into());
        }
        games.extend(page);
    }
    Ok(games)
}

fn eligible_short_retry_ids(
    local: &[SavedGame],
    store: &super::game_tracks::TrackStore,
    account: &str,
    now_secs: u64,
) -> Vec<u64> {
    let account = account.trim().to_ascii_lowercase();
    local
        .iter()
        .filter(|game| {
            if game.last_round.is_some() {
                return false;
            }
            let Some(end_ms) = game.ended_at.or(game.at) else {
                return false;
            };
            let Ok(end_secs) = u64::try_from(end_ms / 1000) else {
                return false;
            };
            if now_secs.saturating_sub(end_secs) > RECENT_MISSING_LAST_ROUND_WINDOW_SECS {
                return false;
            }
            store.values().any(|entry| {
                entry.account == account
                    && entry.track.version == super::game_tracks::TRACK_VERSION
                    && !entry.track.rounds.is_empty()
                    && tracked_entry_compatible(game, entry.match_id.as_deref(), entry.started_at)
            })
        })
        .map(|game| game.id)
        .collect()
}

fn pick_short_retry_ttl(eligible: &[u64], counts: &BTreeMap<u64, u8>) -> u64 {
    if eligible
        .iter()
        .any(|id| counts.get(id).copied().unwrap_or(0) < MAX_SHORT_RETRIES_PER_GAME)
    {
        RECENT_MISSING_LAST_ROUND_TTL_SECS
    } else {
        cache::TTL
    }
}

async fn load_provider<T: serde::de::DeserializeOwned + Serialize>(
    path: &Path,
    now: u64,
    ttl: u64,
    fetch: impl std::future::Future<Output = Result<T, String>>,
) -> (Attempt, Option<Entry<T>>, bool) {
    let cached: Option<Entry<T>> = fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
    if cached.as_ref().is_some_and(|entry| {
        now.checked_sub(entry.fetched_at).is_some_and(|age| age < ttl)
    }) {
        return (Attempt::Fresh, cached, false);
    }
    match fetch.await {
        Ok(data) => {
            let entry = Entry::fresh(now, data);
            let _ = cache::save_json(path, &entry);
            (Attempt::Fresh, Some(entry), true)
        }
        Err(_) => (
            if cached.is_some() { Attempt::Stale } else { Attempt::Miss },
            cached,
            true,
        ),
    }
}

fn pick_match_outcome(
    dak: (Attempt, Option<Entry<Vec<SavedGame>>>, bool),
    meta: (Attempt, Option<Entry<Vec<SavedGame>>>, bool),
) -> (Option<(Entry<Vec<SavedGame>>, &'static str, bool, bool)>, &'static str) {
    let (dak_state, dak_entry, dak_fetched) = dak;
    let (meta_state, meta_entry, _) = meta;
    let dak_non_empty = matches!(dak_state, Attempt::Fresh) && dak_entry.as_ref().is_some_and(|e| !e.data.is_empty());
    let meta_non_empty = matches!(meta_state, Attempt::Fresh) && meta_entry.as_ref().is_some_and(|e| !e.data.is_empty());
    if dak_non_empty {
        return (dak_entry.map(|e| (e, "lolchess", false, dak_fetched)), "ok");
    }
    if meta_non_empty {
        return (meta_entry.map(|e| (e, "metatft", false, dak_fetched)), "ok");
    }
    if matches!(dak_state, Attempt::Fresh) || matches!(meta_state, Attempt::Fresh) {
        let picked = if matches!(dak_state, Attempt::Fresh) {
            dak_entry.map(|e| (e, "lolchess", false, dak_fetched))
        } else {
            meta_entry.map(|e| (e, "metatft", false, dak_fetched))
        };
        return (picked, "ok");
    }
    match (dak_state, meta_state) {
        (Attempt::Stale, _) => (dak_entry.map(|e| (e, "lolchess", true, dak_fetched)), "ok"),
        (_, Attempt::Stale) => (meta_entry.map(|e| (e, "metatft", true, dak_fetched)), "ok"),
        _ => (None, "unavailable"),
    }
}

async fn load_matches_providers(
    dak_path: PathBuf,
    meta_path: PathBuf,
    dak_ttl: u64,
    dak_fetch: impl std::future::Future<Output = Result<Vec<SavedGame>, String>>,
    meta_fetch: impl std::future::Future<Output = Result<Vec<SavedGame>, String>>,
) -> (Option<(Entry<Vec<SavedGame>>, &'static str, bool, bool)>, &'static str) {
    let now = now();
    let dak = load_provider(&dak_path, now, dak_ttl, dak_fetch).await;
    let meta = if matches!(dak.0, Attempt::Fresh) && dak.1.as_ref().is_some_and(|e| !e.data.is_empty()) {
        (Attempt::Miss, None, false)
    } else {
        load_provider(&meta_path, now, cache::TTL, meta_fetch).await
    };
    pick_match_outcome(dak, meta)
}

async fn providers<T: serde::de::DeserializeOwned + Serialize>(
    dak_path: PathBuf,
    meta_path: PathBuf,
    dak_ttl: u64,
    dak_fetch: impl std::future::Future<Output = Result<T, String>>,
    meta_fetch: impl std::future::Future<Output = Result<T, String>>,
) -> Option<(Entry<T>, &'static str, bool, bool)> {
    let now = now();
    let (dak_state, dak, dak_fetched) = load_provider(&dak_path, now, dak_ttl, dak_fetch).await;
    let (meta_state, meta, _) = if matches!(dak_state, Attempt::Fresh) {
        (Attempt::Miss, None, false)
    } else {
        load_provider(&meta_path, now, cache::TTL, meta_fetch).await
    };
    let (source, stale) = pick_source(dak_state, meta_state)?;
    let entry = if source == "lolchess" { dak } else { meta };
    Some((entry?, source, stale, dak_fetched))
}

fn active_account(state: &crate::AppState) -> Option<crate::vault::Account> {
    let config = state
        .config
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    config
        .active_id
        .and_then(|id| config.accounts.iter().find(|account| account.id == id).cloned())
}

/// The player `name#tag` on the signed-in account's server: lobbies never mix servers.
fn lobby_account(active: &crate::vault::Account, riot_id: &str) -> Option<crate::vault::Account> {
    let (name, tag) = riot_id.rsplit_once('#')?;
    let mut account = active.clone();
    account.game_name = Some(name.to_owned());
    account.tag_line = Some(tag.to_owned());
    account.puuid = None;
    Some(account)
}

/// A player from a match lobby, by Riot ID.
#[tauri::command]
pub(crate) async fn tft_player(state: State<'_, crate::AppState>, riot_id: String) -> Result<Dashboard, String> {
    let active = active_account(&state).ok_or("Sign in to an account first.")?;
    let account = lobby_account(&active, &riot_id).ok_or("This player's Riot ID isn't known.")?;
    let who = who_from(&account).ok_or("This player's Riot ID isn't known.")?;
    if who.shard.is_none() {
        return Err("Your account's region isn't known yet.".into());
    }
    if let Ok(root) = super::cache_root() {
        clear_seen_players(&root, SystemTime::now());
    }
    let set = super::current_set().await.map_err(|error| error.to_string())?;
    let mut dashboard = load(&who, Some(set), region_label(&account), Vec::new(), "seen-", Vec::new()).await;
    for game in &mut dashboard.games {
        game.gold_left = None;
        game.last_round = None;
    }
    Ok(dashboard)
}

#[tauri::command]
pub(crate) async fn tft_dashboard(state: State<'_, crate::AppState>) -> Result<Dashboard, String> {
    let account = active_account(&state);
    let set = super::current_set().await.ok();
    let region = account.as_ref().and_then(region_label);
    let Some(who) = account.as_ref().and_then(who_from) else {
        return Ok(Dashboard {
            fetched_at: now(),
            stale: false,
            set,
            region,
            source: None,
            matches_source: None,
            matches_fetched_at: None,
            matches_stale: false,
            matches_status: "ok",
            ranked: None,
            double_up: None,
            lp: Vec::new(),
            games: Vec::new(),
        });
    };
    let local = crate::vault::data_root().ok()
        .map(|dir| read_games(&dir.join("tft-history"), &who, set)).unwrap_or_default();
    let account_key = format!("{}#{}", who.name, who.tag).to_ascii_lowercase();
    let track_store = super::game_tracks::load();
    let retry_ids = eligible_short_retry_ids(&local, &track_store, &account_key, now());
    let mut dashboard = load(&who, set, region, local, "", retry_ids).await;
    apply_tracked_augments(&mut dashboard.games, &super::augment_picks::load(), &account_key);
    apply_tracked_game_tracks(&mut dashboard.games, &track_store, &account_key);
    Ok(dashboard)
}

fn unavailable_reason(shard: Option<&str>, set: Option<u32>) -> &'static str {
    if shard.is_none() {
        "no_region"
    } else if set.is_none() {
        "no_set"
    } else {
        "unavailable"
    }
}

/// `files` sets the cache files of players opened from a lobby apart (see `SEEN_FILES`).
async fn load(
    who: &Who,
    set: Option<u32>,
    region: Option<String>,
    mut local: Vec<SavedGame>,
    files: &str,
    short_retry_ids: Vec<u64>,
) -> Dashboard {
    let mut profile = Remote::default();
    let mut fetched_at = now();
    let mut stale = false;
    let mut source = None;
    let mut matches_source = None;
    let mut matches_fetched_at = None;
    let mut matches_stale = false;
    let mut matches_status = unavailable_reason(who.shard.as_deref(), set);
    let mut history = Vec::new();
    let matches_dak_ttl = {
        let counts = SHORT_FETCH_COUNTS.lock().unwrap_or_else(|e| e.into_inner());
        pick_short_retry_ttl(&short_retry_ids, &counts)
    };
    if let (Some(shard), Some(set), Ok(root)) = (who.shard.as_deref(), set, super::cache_root()) {
        let path = |kind: &str| root.join(cache_name(&format!("{files}{kind}"), shard, &who.slug, set));
        let meta_url = metatft_url(shard, who, set);
        let meta = OnceCell::new();
        let fetch_meta = || meta.get_or_init(|| get_json(&meta_url));
        let (rank, (matches, status), catalog) = tokio::join!(
            providers(path("lolchess"), path("metatft"), cache::TTL, fetch_dak(shard, &who.slug, set), async {
                let body = fetch_meta().await.as_ref().map_err(Clone::clone)?;
                let remote = parse_metatft(body, set);
                useful(&remote).then_some(remote).ok_or_else(|| "Rank profile had no rank".into())
            }),
            load_matches_providers(path("matches-lolchess-v2"), path("matches-metatft-v2"), matches_dak_ttl, fetch_dak_matches(shard, who, set), async {
                let body = fetch_meta().await.as_ref().map_err(Clone::clone)?;
                meta_matches(body, who, set)
            }),
            async {
                if local.iter().any(|game| game.lobby.iter().any(|player| {
                    player.traits.is_empty() && !player.units.is_empty()
                })) {
                    super::tft_assets(Some(set)).await.ok()
                } else {
                    None
                }
            }
        );
        if let Some((entry, provider, cached, _)) = rank {
            profile = entry.data;
            fetched_at = entry.fetched_at;
            stale = cached;
            source = Some(provider.to_owned());
        }
        matches_status = status;
        if let Some((entry, provider, cached, dak_fetched)) = matches {
            if dak_fetched && !short_retry_ids.is_empty() {
                let mut counts = SHORT_FETCH_COUNTS.lock().unwrap_or_else(|e| e.into_inner());
                for id in &short_retry_ids {
                    let count = counts.entry(*id).or_insert(0);
                    *count = count.saturating_add(1);
                }
            }
            history = entry.data;
            matches_source = Some(provider.to_owned());
            matches_fetched_at = Some(entry.fetched_at);
            matches_stale = cached;
        }
        if let Some(catalog) = catalog {
            for game in &mut local {
                derive_traits(game, &catalog);
            }
        }
    }
    Dashboard {
        fetched_at,
        stale,
        set,
        region,
        source,
        matches_source,
        matches_fetched_at,
        matches_stale,
        matches_status,
        ranked: profile.ranked,
        double_up: profile.double_up,
        lp: profile.lp,
        games: merge_games(local, history),
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn lolchess_partial_failure_cannot_replace_the_cached_profile() {
        let ranked = serde_json::json!({"summonerLeagues": [{"queueId": 1100, "tier": "GOLD", "rank": "II", "leaguePoints": 44}]});
        assert!(assemble_dak(Ok(ranked), Err("logs offline".into())).is_err());
        assert!(assemble_dak(Err("profile offline".into()), Ok(serde_json::json!({}))).is_err());
        let profile = serde_json::json!({"summonerLeagues": []});
        let logs = serde_json::json!({"summonerLeagueLogs": []});
        assert!(assemble_dak(Ok(profile.clone()), Ok(serde_json::json!({}))).is_err());
        assert!(assemble_dak(Ok(serde_json::json!({})), Ok(logs.clone())).is_err());
        // An empty answer is left to MetaTFT, then to the saved profile.
        assert!(assemble_dak(Ok(profile), Ok(logs.clone())).is_err());
        assert!(assemble_dak(Ok(serde_json::json!({"summonerLeagues": [null]})), Ok(logs.clone())).is_err());
        let ranked = serde_json::json!({"summonerLeagues": [{"queueId": 1100, "tier": "GOLD", "rank": "II", "leaguePoints": 44}]});
        assert!(assemble_dak(Ok(ranked), Ok(logs)).is_ok());
    }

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
    fn a_lobby_player_is_looked_up_on_the_signed_in_server_without_its_puuid() {
        let active: crate::vault::Account = serde_json::from_value(json!({
            "id": "11111111-1111-4111-8111-111111111111", "name": "Main",
            "vault_id": "11111111-1111-4111-8111-111111111111", "game_name": "Ada", "tag_line": "EUW", "region": "EUW", "puuid": "me-puuid"
        })).unwrap();
        let who = who_from(&lobby_account(&active, "Some One#DEMO").unwrap()).unwrap();
        assert_eq!((who.name.as_str(), who.tag.as_str(), who.shard.as_deref()), ("Some One", "DEMO", Some("euw1")));
        assert_eq!(who.puuid, None);
        assert!(lobby_account(&active, "No tag").is_none());
        assert!(who_from(&lobby_account(&active, "#DEMO").unwrap()).is_none());
    }

    #[test]
    fn only_old_files_of_players_opened_from_a_lobby_are_cleared() {
        let root = std::env::temp_dir().join(format!("swapper-seen-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let seen = cache_name("seen-lolchess", "euw1", "Ada-EUW", 19);
        let own = cache_name("lolchess", "euw1", "Ada-EUW", 19);
        assert!(seen.starts_with(SEEN_FILES) && !own.starts_with(SEEN_FILES));
        for name in [&seen, &own] {
            fs::write(root.join(name), "{}").unwrap();
        }
        clear_seen_players(&root, SystemTime::now());
        assert!(root.join(&seen).exists());
        clear_seen_players(&root, SystemTime::now() + SEEN_KEEP + Duration::from_secs(60));
        assert!(!root.join(&seen).exists() && root.join(&own).exists());
        fs::remove_dir_all(&root).unwrap();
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

    fn client_game() -> SavedGame {
        let body = serde_json::from_str(include_str!("../../tests/fixtures/tft-client-eog.json")).unwrap();
        parse_game(&body, Some(1_796_000_000_000), &who()).unwrap()
    }

    #[test]
    fn client_file_keeps_final_board_and_double_up_partner() {
        let mut game = client_game();
        assert_eq!(game.set, Some(19));
        assert_eq!(game.queue, "double");
        assert_eq!(game.placement, 4);
        assert_eq!(game.level, None);
        assert!(game.duration.is_some());
        assert_eq!(game.ended_at, None);
        assert_eq!(game.units[0].api_name, "DA_Ziggs19");
        assert_eq!(game.units[0].stars, Some(3));
        assert_eq!(game.units[0].items[0], "DA_GuinsoosRageblade");
        assert_eq!(game.lobby.len(), 8);
        assert!(game.lobby.iter().any(|player| player.me && player.name == "Ada#EUW"));
        assert!(game.lobby.iter().any(|player| player.partner && player.placement == 4));
        assert!(game.augments.is_empty());

        let catalog = super::super::model::BoardAssets {
            assets: serde_json::from_value(json!({
                "set": 19, "champions": {}, "items": {}, "augments": {}, "wisps": {}, "traits": {},
            })).unwrap(),
            champion_traits: BTreeMap::from([("DA_Ziggs19".into(), BTreeMap::from([("FixtureTrait".into(), 1)]))]),
            trait_breakpoints: BTreeMap::from([("FixtureTrait".into(), vec![1, 2])]),
            item_traits: BTreeMap::new(),
        };
        derive_traits(&mut game, &catalog);
        assert_eq!(game.traits, vec![Trait { api_name: "FixtureTrait".into(), count: Some(1), style: Some(1) }]);
        assert!(!serde_json::to_string(&game).unwrap().contains("puuid"));
    }

    #[test]
    fn backfill_dedupes_with_local_boards_and_fills_missing_fields() {
        let local = client_game();
        let mut remote = local.clone();
        remote.placement = 1;
        remote.units.clear();
        remote.lobby.clear();
        remote.level = Some(8);
        remote.augments = vec!["FixtureAugment".into()];
        remote.ended_at = Some(1_795_000_000_000);
        let mut other = remote.clone();
        other.id += 1;
        let games = merge_games(vec![local.clone()], vec![remote, other.clone(), other]);
        assert_eq!(games.len(), 2);
        let game = games.iter().find(|game| game.id == local.id).unwrap();
        assert_eq!(game.placement, local.placement);
        assert_eq!(game.units, local.units);
        assert_eq!(game.lobby.len(), local.lobby.len());
        assert_eq!(game.level, Some(8));
        assert_eq!(game.augments, ["FixtureAugment"]);
        assert_eq!(game.ended_at, Some(1_795_000_000_000));
        assert_eq!(game.at, game.ended_at);
        assert!(game.local);
        assert!(!games.iter().find(|game| game.id != local.id).unwrap().local);
    }

    #[test]
    fn tracked_augments_backfill_empty_game_uniquely_and_only_for_the_account() {
        let local = client_game();
        assert!(local.augments.is_empty());
        let root = std::env::temp_dir().join(format!("swapper-dashboard-picks-{}", uuid::Uuid::new_v4()));
        let started = tracked_game_start(&local).unwrap();
        for pick in ["~DA_PickOne19", "~DA_PickTwo19"] {
            super::super::augment_picks::record_at(&root, "Ada#EUW", None, (started + 4_000) as u64, pick);
        }
        let store = super::super::augment_picks::load_at(&root);
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_augments(&mut games, &store, "ada#euw");
        assert_eq!(games[0].augments, ["~DA_PickOne19", "~DA_PickTwo19"]);
        let me = games[0].lobby.iter().find(|player| player.me).unwrap();
        assert_eq!(me.augments, ["~DA_PickOne19", "~DA_PickTwo19"]);
        for player in games[0].lobby.iter().filter(|player| !player.me) {
            assert!(player.augments.is_empty(), "opponent picks must never be filled");
        }

        // Another account's pick at the same time never leaks.
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_augments(&mut games, &store, "other#euw");
        assert!(games[0].augments.is_empty());

        // Existing remote augments are never overwritten.
        let mut existing = local.clone();
        existing.augments = vec!["FeedAugment".into()];
        let mut games = merge_games(vec![existing], Vec::new());
        apply_tracked_augments(&mut games, &store, "ada#euw");
        assert_eq!(games[0].augments, ["FeedAugment"]);
        let me = games[0].lobby.iter().find(|player| player.me).unwrap();
        assert_eq!(me.augments, ["FeedAugment"]);

        // Two games near the same tracked start are ambiguous: fill neither.
        let mut second = client_game();
        second.id += 1;
        let mut games = merge_games(vec![local.clone(), second], Vec::new());
        apply_tracked_augments(&mut games, &store, "ada#euw");
        assert!(games.iter().all(|game| game.augments.is_empty()));

        // Two tracked entries near one game are ambiguous too.
        super::super::augment_picks::record_at(&root, "ada#euw", None, (started + 8_000) as u64, "~DA_Extra19");
        let store = super::super::augment_picks::load_at(&root);
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_augments(&mut games, &store, "ada#euw");
        assert!(games[0].augments.is_empty());

        // Match id exact match still works.
        let mut by_id = client_game();
        by_id.augments.clear();
        for player in &mut by_id.lobby {
            player.augments.clear();
        }
        let root = root.join("id-keyed");
        super::super::augment_picks::record_at(&root, "ada#euw", Some(&by_id.id.to_string()), 1, "~DA_ById19");
        let store = super::super::augment_picks::load_at(&root);
        let mut games = merge_games(vec![by_id], Vec::new());
        apply_tracked_augments(&mut games, &store, "ada#euw");
        assert_eq!(games[0].augments, ["~DA_ById19"]);
        let _ = fs::remove_dir_all(root.parent().unwrap());
    }

    #[test]
    fn tracked_game_tracks_match_uniquely_for_account_and_keep_old_games_loadable() {
        let local = client_game();
        assert!(local.track.is_none());
        let without_track = serde_json::to_value(&local).unwrap();
        assert!(without_track.get("track").is_none());
        let reloaded: SavedGame = serde_json::from_value(without_track).unwrap();
        assert!(reloaded.track.is_none());

        let round = super::super::game_tracks::TrackRound {
            round: "4-2".into(),
            level: Some(7),
            start_gold: Some(70),
            end_gold: Some(28),
            rolls: 17,
            xp_buys: 0,
            buys: 2,
            sells: 0,
            bought: vec!["DA_Leona19".into(), "DA_Alune19".into()],
            shops: Vec::new(),
            star_ups: Vec::new(),
            partial: false,
        };
        let root = std::env::temp_dir().join(format!("swapper-dashboard-tracks-{}", uuid::Uuid::new_v4()));
        let started = tracked_game_start(&local).unwrap();
        super::super::game_tracks::record_round_at(
            &root,
            "Ada#EUW",
            None,
            (started + 4_000) as u64,
            Some(round.clone()),
            Some(true),
        );
        let store = super::super::game_tracks::load_at(&root);

        // Double Up games match uniquely for the signed-in account.
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        assert_eq!(games[0].queue, "double");
        assert_eq!(games[0].track.as_ref().unwrap().rounds, [round.clone()]);

        // A recorded level above the game's final level belongs to another game.
        let mut lower = local.clone();
        lower.level = Some(6);
        let mut games = vec![lower];
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        assert!(games[0].track.is_none());

        // Another account never receives the track.
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_game_tracks(&mut games, &store, "other#euw");
        assert!(games[0].track.is_none());

        // Ambiguous two games near the same start match neither.
        let mut second = client_game();
        second.id += 1;
        let mut games = merge_games(vec![local.clone(), second], Vec::new());
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        assert!(games.iter().all(|game| game.track.is_none()));

        // Two track entries near the same game match neither.
        super::super::game_tracks::record_round_at(
            &root,
            "ada#euw",
            None,
            (started + 8_000) as u64,
            Some(round.clone()),
            Some(false),
        );
        let store = super::super::game_tracks::load_at(&root);
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        assert!(games[0].track.is_none());

        // Exact match id attaches unambiguously even when another UUID entry is near the same start time.
        let id_root = root.join("id-keyed");
        super::super::game_tracks::record_round_at(
            &id_root,
            "ada#euw",
            Some(&local.id.to_string()),
            1,
            Some(round.clone()),
            Some(true),
        );
        super::super::game_tracks::record_round_at(
            &id_root,
            "ada#euw",
            Some("00000000-0000-0000-0000-000000000099"),
            (started + 2_000) as u64,
            Some(super::super::game_tracks::TrackRound {
                round: "3-1".into(),
                ..round.clone()
            }),
            Some(false),
        );
        let store = super::super::game_tracks::load_at(&id_root);
        let mut games = merge_games(vec![local.clone()], Vec::new());
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        assert_eq!(games[0].track.as_ref().unwrap().rounds, [round.clone()]);
        assert!(!games[0].track.as_ref().unwrap().complete, "non-start round cannot stay complete");

        // Version 1 tracks are never attached to a saved game.
        let mut v1_store = super::super::game_tracks::TrackStore::new();
        v1_store.insert(
            format!("ada#euw|{}", local.id),
            super::super::game_tracks::TrackEntry {
                account: "ada#euw".into(),
                match_id: Some(local.id.to_string()),
                started_at: started as u64,
                fallback_starts: Vec::new(),
                track: super::super::game_tracks::GameTrack {
                    version: 1,
                    complete: true,
                    rounds: vec![round],
                },
            },
        );
        let mut games = merge_games(vec![local], Vec::new());
        apply_tracked_game_tracks(&mut games, &v1_store, "ada#euw");
        assert!(games[0].track.is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn lolchess_gold_left_and_last_round_drive_track_completion_without_mutating_store() {
        let parsed = dak_matches(&json!({
            "summoners": [
                {"puuid": "me-puuid", "gameName": "Ada", "tagLine": "EUW"},
                {"puuid": "other", "gameName": "Fixture", "tagLine": "001"},
            ],
            "matches": [{
                "season": "set19", "matchId": 77, "queueId": RANKED, "gameCreatedAt": 1796000000000_i64,
                "gameLength": 1800, "participants": [
                    {"puuid": "me-puuid", "placement": 4, "level": 8, "goldLeft": 44, "lastRound": 7},
                    {"puuid": "other", "placement": 1, "level": 9, "goldLeft": 3, "lastRound": 34},
                ],
            }],
        }), &who()).unwrap();
        assert_eq!(parsed[0].gold_left, Some(44));
        assert_eq!(parsed[0].last_round, Some(7));
        let serialized = serde_json::to_value(&parsed[0]).unwrap();
        assert!(serialized["lobby"].as_array().unwrap().iter().all(|p| p.get("gold_left").is_none() && p.get("last_round").is_none()));
        assert_ne!(
            cache_name("matches-lolchess-v2", "euw1", "Ada-EUW", 19),
            cache_name("matches-lolchess", "euw1", "Ada-EUW", 19),
        );

        // Old cached game JSON without gold_left/last_round still loads with None.
        let mut old_json = serialized.clone();
        old_json.as_object_mut().unwrap().remove("gold_left");
        old_json.as_object_mut().unwrap().remove("last_round");
        let old_game: SavedGame = serde_json::from_value(old_json).unwrap();
        assert_eq!(old_game.gold_left, None);
        assert_eq!(old_game.last_round, None);

        // camelCase aliases also deserialize cleanly.
        let mut camel = serde_json::to_value(&old_game).unwrap();
        camel["goldLeft"] = json!(25);
        camel["lastRound"] = json!(28);
        let camel_game: SavedGame = serde_json::from_value(camel).unwrap();
        assert_eq!(camel_game.gold_left, Some(25));
        assert_eq!(camel_game.last_round, Some(28));

        // Backfill onto a local game copies only missing fields.
        let mut local = client_game();
        local.id = 77;
        local.gold_left = None;
        local.last_round = None;
        let merged = merge_games(vec![local], parsed.clone());
        assert_eq!(merged[0].gold_left, Some(44));
        assert_eq!(merged[0].last_round, Some(7));

        let round = |label: &str, end_gold: u16| super::super::game_tracks::TrackRound {
            round: label.into(),
            level: Some(4),
            start_gold: Some(10),
            end_gold: Some(end_gold),
            rolls: 0,
            xp_buys: 0,
            buys: 0,
            sells: 0,
            bought: Vec::new(),
            shops: Vec::new(),
            star_ups: Vec::new(),
            partial: false,
        };
        let make_store = |rounds: Vec<super::super::game_tracks::TrackRound>, complete: bool| {
            let mut s = super::super::game_tracks::TrackStore::new();
            s.insert("ada#euw|77".into(), super::super::game_tracks::TrackEntry {
                account: "ada#euw".into(),
                match_id: Some("77".into()),
                started_at: 1,
                fallback_starts: Vec::new(),
                track: super::super::game_tracks::GameTrack {
                    version: super::super::game_tracks::TRACK_VERSION,
                    complete,
                    rounds,
                },
            });
            s
        };
        // Ordinals: 2-1=5, 2-2=6, 2-3=7, 2-4=8.
        let full_with_spectate = vec![round("2-1", 10), round("2-2", 16), round("2-3", 20), round("2-4", 99)];
        let store = make_store(full_with_spectate, true);

        // Spectated round 2-4 is cut; last round 2-3 gets end_gold from gold_left; complete is true.
        let mut games = merged.clone();
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        let attached = games[0].track.as_ref().unwrap();
        assert!(attached.complete);
        let labels: Vec<_> = attached.rounds.iter().map(|r| r.round.as_str()).collect();
        assert_eq!(labels, ["2-1", "2-2", "2-3"]);
        assert_eq!(attached.rounds.last().unwrap().end_gold, Some(44));
        // Store itself was never mutated.
        assert_eq!(store.get("ada#euw|77").unwrap().track.rounds.len(), 4);

        // Exact match with no spectating stays complete.
        let exact_store = make_store(vec![round("2-1", 10), round("2-2", 16), round("2-3", 12)], true);
        let mut games = merged.clone();
        apply_tracked_game_tracks(&mut games, &exact_store, "ada#euw");
        assert!(games[0].track.as_ref().unwrap().complete);
        assert_eq!(games[0].track.as_ref().unwrap().rounds.last().unwrap().end_gold, Some(44));

        // Crash mid-game (track ends at 2-2 before last_round 7) stays incomplete and keeps own end_gold.
        let crash_store = make_store(vec![round("2-1", 10), round("2-2", 16)], true);
        let mut games = merged.clone();
        apply_tracked_game_tracks(&mut games, &crash_store, "ada#euw");
        assert!(!games[0].track.as_ref().unwrap().complete);
        assert_eq!(games[0].track.as_ref().unwrap().rounds.last().unwrap().end_gold, Some(16));

        // Unknown last_round stays incomplete and leaves spectated rounds untouched.
        let mut no_last = merged;
        no_last[0].last_round = None;
        apply_tracked_game_tracks(&mut no_last, &store, "ada#euw");
        assert!(!no_last[0].track.as_ref().unwrap().complete);
        assert_eq!(no_last[0].track.as_ref().unwrap().rounds.len(), 4);
    }

    #[test]
    fn time_matching_rejects_missing_duration_and_mismatched_numeric_ids() {
        let mut game = client_game();
        game.id = 100;
        let started = tracked_game_start(&game).unwrap() as u64;
        assert!(tracked_time_compatible(&game, Some("uuid-abc"), started));
        assert!(tracked_time_compatible(&game, Some("100"), started));
        assert!(!tracked_time_compatible(&game, Some("200"), started));

        game.duration = None;
        assert_eq!(tracked_game_start(&game), None);
        assert!(!tracked_time_compatible(&game, None, game.at.unwrap() as u64));
    }

    #[test]
    fn short_lolchess_ttl_applies_only_to_recent_tracked_games_and_is_bounded() {
        let mut game = client_game();
        game.id = 555;
        game.last_round = None;
        let now_secs = 1_796_010_000_u64;
        game.ended_at = Some((now_secs - 600) as i64 * 1000);
        let started = tracked_game_start(&game).unwrap() as u64;
        let mut store = super::super::game_tracks::TrackStore::new();
        store.insert("ada#euw|uuid-555".into(), super::super::game_tracks::TrackEntry {
            account: "ada#euw".into(),
            match_id: Some("uuid-555".into()),
            started_at: started,
            fallback_starts: Vec::new(),
            track: super::super::game_tracks::GameTrack {
                version: super::super::game_tracks::TRACK_VERSION,
                complete: true,
                rounds: vec![super::super::game_tracks::TrackRound {
                    round: "2-1".into(),
                    level: Some(4),
                    start_gold: Some(10),
                    end_gold: Some(10),
                    rolls: 0, xp_buys: 0, buys: 0, sells: 0,
                    bought: Vec::new(), shops: Vec::new(), star_ups: Vec::new(), partial: false,
                }],
            },
        });
        let eligible = eligible_short_retry_ids(&[game.clone()], &store, "ada#euw", now_secs);
        assert_eq!(eligible, [555]);
        let mut counts = BTreeMap::new();
        assert_eq!(pick_short_retry_ttl(&eligible, &counts), RECENT_MISSING_LAST_ROUND_TTL_SECS);
        counts.insert(555, MAX_SHORT_RETRIES_PER_GAME);
        assert_eq!(pick_short_retry_ttl(&eligible, &counts), cache::TTL);

        // Old games past the window keep the normal 6h TTL.
        game.ended_at = Some((now_secs - RECENT_MISSING_LAST_ROUND_WINDOW_SECS - 10) as i64 * 1000);
        assert!(eligible_short_retry_ids(&[game], &store, "ada#euw", now_secs).is_empty());
    }

    #[test]
    fn clean_game_with_hidden_carousels_and_matching_last_round_is_complete() {
        let mut game = client_game();
        game.id = 888;
        game.last_round = Some(13); // 3-2 (2-1..2-7 = 5..11, 3-1 = 12, 3-2 = 13)
        game.gold_left = Some(9);
        let mk = |label: &str, partial: bool, gold: Option<u16>| super::super::game_tracks::TrackRound {
            round: label.into(), level: Some(5), start_gold: gold, end_gold: gold,
            rolls: 0, xp_buys: 0, buys: 0, sells: 0, bought: Vec::new(), shops: Vec::new(), star_ups: Vec::new(), partial,
        };
        let rounds = vec![
            mk("2-1", false, Some(10)), mk("2-2", false, Some(15)), mk("2-3", false, Some(20)),
            mk("2-4", true, None), // hidden carousel
            mk("2-5", false, Some(26)), mk("2-6", false, Some(32)), mk("2-7", false, Some(38)),
            mk("3-1", false, Some(44)), mk("3-2", false, Some(12)),
        ];
        let mut store = super::super::game_tracks::TrackStore::new();
        store.insert("ada#euw|888".into(), super::super::game_tracks::TrackEntry {
            account: "ada#euw".into(), match_id: Some("888".into()), started_at: 1, fallback_starts: Vec::new(),
            track: super::super::game_tracks::GameTrack {
                version: super::super::game_tracks::TRACK_VERSION, complete: true, rounds,
            },
        });
        let mut games = vec![game];
        apply_tracked_game_tracks(&mut games, &store, "ada#euw");
        let track = games[0].track.as_ref().unwrap();
        assert!(track.complete);
        assert_eq!(track.rounds.len(), 9);
        assert!(track.rounds[3].partial && track.rounds[3].start_gold.is_none());
        assert_eq!(track.rounds.last().unwrap().end_gold, Some(9));
    }

    #[test]
    fn public_feeds_parse_full_lobbies_and_account_summaries() {
        let prim = dak_matches(&json!({
            "summoners": [
                {"puuid": "me-puuid", "gameName": "Ada", "tagLine": "EUW"},
                {"puuid": "other", "gameName": "Fixture", "tagLine": "001"},
            ],
            "matches": [{
                "season": "set19", "matchId": 42, "queueId": RANKED, "gameCreatedAt": 1796000000000_i64,
                "gameLength": 1200, "participants": [
                    {"puuid": "me-puuid", "placement": 1, "level": 9, "units": [{"character_id": "DA_Ziggs19", "tier": 2}]},
                    {"puuid": "other", "placement": 2, "level": 8, "units": [{"character_id": "DA_Malzahar19", "tier": 1}]},
                ],
            }],
        }), &who()).unwrap();
        assert_eq!(prim[0].ended_at, Some(1_796_001_200_000));
        assert_eq!(prim[0].lobby[1].name, "Fixture#001");
        assert_eq!(prim[0].lobby[1].units.len(), 1);
        let fallback = meta_matches(&json!({
            "matches": [{
                "riot_match_id": "EUW1_42", "queue_id": RANKED, "tft_set": "TFTSet19",
                "placement": 1, "match_timestamp": 1796000000000_i64, "game_duration": 1200,
                "summary": {
                    "level": 9, "units": [{"character_id": "DA_Ziggs19", "tier": 2}],
                    "traits": ["DA_Arcanist19_1"], "augments": ["FixtureAugment"],
                },
            }],
        }), &who(), 19).unwrap();
        assert_eq!(fallback[0].id, prim[0].id);
        assert_eq!(fallback[0].ended_at, Some(1_796_000_000_000));
        assert_eq!(fallback[0].at, Some(1_796_000_000_000));
        assert_eq!(tracked_game_start(&fallback[0]), Some(1_795_998_800_000));
        assert_eq!(fallback[0].level, Some(9));
        assert_eq!(fallback[0].units, prim[0].units);
        assert_eq!(fallback[0].traits[0].api_name, "DA_Arcanist19");
        assert_eq!(fallback[0].augments, ["FixtureAugment"]);
        assert!(fallback[0].lobby.is_empty());
        assert_ne!(
            cache_name("matches-metatft-v2", "euw1", "Ada-EUW", 19),
            cache_name("matches-metatft", "euw1", "Ada-EUW", 19),
        );
    }

    #[test]
    fn metatft_end_time_attaches_saved_picks_after_merge() {
        let end_ms = 1_796_002_000_000_i64;
        let duration_s = 1997_u32;
        let start_ms = end_ms - i64::from(duration_s) * 1000;
        let mut local = client_game();
        local.duration = Some(duration_s);
        local.ended_at = None;
        local.augments.clear();
        for player in &mut local.lobby {
            player.augments.clear();
        }
        let remote = meta_matches(&json!({
            "matches": [{
                "riot_match_id": format!("EUW1_{}", local.id),
                "queue_id": DOUBLE_UP,
                "tft_set": "TFTSet19",
                "placement": local.placement,
                "match_timestamp": end_ms,
                "game_duration": duration_s,
                "summary": { "level": 8, "units": [] },
            }],
        }), &who(), 19).unwrap();
        assert_eq!(remote[0].ended_at, Some(end_ms));
        assert_eq!(tracked_game_start(&remote[0]), Some(start_ms));

        let mut games = merge_games(vec![local], remote);
        assert_eq!(games[0].ended_at, Some(end_ms));
        assert_eq!(tracked_game_start(&games[0]), Some(start_ms));

        let root = std::env::temp_dir().join(format!("swapper-metatft-picks-{}", uuid::Uuid::new_v4()));
        super::super::augment_picks::record_at(&root, "Ada#EUW", None, (start_ms + 3_000) as u64, "~DA_PickOne19");
        let store = super::super::augment_picks::load_at(&root);
        apply_tracked_augments(&mut games, &store, "ada#euw");
        assert_eq!(games[0].augments, ["~DA_PickOne19"]);
        let me = games[0].lobby.iter().find(|player| player.me).unwrap();
        assert_eq!(me.augments, ["~DA_PickOne19"]);
        for player in games[0].lobby.iter().filter(|player| !player.me) {
            assert!(player.augments.is_empty());
        }
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    #[ignore = "live profile contract; needs a public profile with matches on both providers"]
    async fn live_match_feeds_contract() {
        let current_set = super::super::current_set().await.expect("current TFT set");
        let mut who = who();
        who.name = std::env::var("SWAPPER_TFT_TEST_NAME").expect("public profile name");
        who.tag = std::env::var("SWAPPER_TFT_TEST_TAG").expect("public profile tag");
        who.slug = format!("{}-{}", who.name, who.tag);
        who.puuid = None;
        let shard = std::env::var("SWAPPER_TFT_TEST_SHARD").expect("public profile shard");
        let dak = get_json(&dak_matches_url(&shard, &who, current_set, 1)).await.unwrap();
        let meta = get_json(&metatft_url(&shard, &who, current_set)).await.unwrap();
        let games = dak_matches(&dak, &who).unwrap();
        assert!(!games.is_empty());
        assert!(games.len() <= MATCH_PAGE as usize);
        assert!(games.iter().any(|game| game.lobby.len() == 8 && game.lobby.iter().all(|player| !player.units.is_empty())));
        assert!(!meta_matches(&meta, &who, current_set).unwrap().is_empty());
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

    #[test]
    fn early_exit_handles_solo_double_up_mixed_health_and_no_health() {
        let me = who();
        // Solo: user dead at 6th, Bram dead at 7th, Cora & Daan alive.
        let body = json!({
            "gameId": 7001,
            "queueId": 1100,
            "statsBlock": {
                "gameLengthSeconds": 1400,
                "players": [
                    { "puuid": "me-puuid", "riotIdGameName": "Ada", "riotIdTagLine": "EUW", "ffaStanding": 6, "health": -3, "boardPieces": [] },
                    { "riotIdGameName": "Bram", "riotIdTagLine": "EUW", "ffaStanding": 7, "health": -9, "boardPieces": [] },
                    { "riotIdGameName": "Cora", "riotIdTagLine": "EUW", "ffaStanding": 1, "health": 44, "boardPieces": [] },
                    { "riotIdGameName": "Daan", "riotIdTagLine": "EUW", "ffaStanding": 2, "health": 22, "boardPieces": [] }
                ]
            }
        });
        let game = parse_game(&body, None, &me).unwrap();
        let still: Vec<&str> = game.lobby.iter().filter(|p| p.still_playing).map(|p| p.name.as_str()).collect();
        assert_eq!(still, vec!["Cora#EUW", "Daan#EUW"]);
        assert!(game.lobby.iter().find(|p| p.me).is_some_and(|p| !p.still_playing && p.placement == 6));
        assert!(game.lobby.iter().find(|p| p.name == "Bram#EUW").is_some_and(|p| !p.still_playing && p.placement == 7));

        // Solo: user left while alive (2nd of 3 alive) -> provisional place becomes 3 (never better than saved).
        let alive_exit = json!({
            "gameId": 7004,
            "queueId": 1100,
            "statsBlock": {
                "gameLengthSeconds": 1000,
                "players": [
                    { "puuid": "me-puuid", "riotIdGameName": "Ada", "riotIdTagLine": "EUW", "ffaStanding": 2, "health": 20, "boardPieces": [] },
                    { "riotIdGameName": "Cora", "riotIdTagLine": "EUW", "ffaStanding": 1, "health": 40, "boardPieces": [] },
                    { "riotIdGameName": "Daan", "riotIdTagLine": "EUW", "ffaStanding": 3, "health": 10, "boardPieces": [] },
                    { "riotIdGameName": "Bram", "riotIdTagLine": "EUW", "ffaStanding": 4, "health": -5, "boardPieces": [] }
                ]
            }
        });
        let alive_game = parse_game(&alive_exit, None, &me).unwrap();
        assert_eq!(alive_game.placement, 3);
        assert!(alive_game.lobby.iter().find(|p| p.me).is_some_and(|p| !p.still_playing && p.placement == 3));
        let alive_still: Vec<&str> = alive_game.lobby.iter().filter(|p| p.still_playing).map(|p| p.name.as_str()).collect();
        assert_eq!(alive_still, vec!["Cora#EUW", "Daan#EUW"]);

        // Double Up: mixed-health teammates (me=0, partner>0) => team is alive, user & partner share fallback place (3) and neither is marked still_playing.
        let duo_me_zero = json!({
            "gameId": 7005,
            "queueId": 1160,
            "statsBlock": {
                "gameLengthSeconds": 1200,
                "players": [
                    { "puuid": "me-puuid", "riotIdGameName": "Ada", "riotIdTagLine": "EUW", "ffaStanding": 1, "health": 0, "partnerGroupId": 1, "boardPieces": [] },
                    { "riotIdGameName": "Ely", "riotIdTagLine": "EUW", "ffaStanding": 2, "health": 15, "partnerGroupId": 1, "boardPieces": [] },
                    { "riotIdGameName": "Fay", "riotIdTagLine": "EUW", "ffaStanding": 3, "health": 30, "partnerGroupId": 2, "boardPieces": [] },
                    { "riotIdGameName": "Gus", "riotIdTagLine": "EUW", "ffaStanding": 4, "health": 30, "partnerGroupId": 2, "boardPieces": [] },
                    { "riotIdGameName": "Hana", "riotIdTagLine": "EUW", "ffaStanding": 5, "health": 10, "partnerGroupId": 3, "boardPieces": [] },
                    { "riotIdGameName": "Ivo", "riotIdTagLine": "EUW", "ffaStanding": 6, "health": 10, "partnerGroupId": 3, "boardPieces": [] },
                    { "riotIdGameName": "Jan", "riotIdTagLine": "EUW", "ffaStanding": 7, "health": -5, "partnerGroupId": 4, "boardPieces": [] },
                    { "riotIdGameName": "Kai", "riotIdTagLine": "EUW", "ffaStanding": 8, "health": -5, "partnerGroupId": 4, "boardPieces": [] }
                ]
            }
        });
        let dmz = parse_game(&duo_me_zero, None, &me).unwrap();
        assert_eq!(dmz.placement, 3);
        assert!(dmz.lobby.iter().find(|p| p.me).is_some_and(|p| !p.still_playing && p.placement == 3));
        assert!(dmz.lobby.iter().find(|p| p.name == "Ely#EUW").is_some_and(|p| p.partner && !p.still_playing && p.placement == 3));

        // Double Up: mixed-health teammates (me>0, partner=0) => same result.
        let duo_partner_zero = json!({
            "gameId": 7006,
            "queueId": 1160,
            "statsBlock": {
                "gameLengthSeconds": 1200,
                "players": [
                    { "puuid": "me-puuid", "riotIdGameName": "Ada", "riotIdTagLine": "EUW", "ffaStanding": 1, "health": 20, "partnerGroupId": 1, "boardPieces": [] },
                    { "riotIdGameName": "Ely", "riotIdTagLine": "EUW", "ffaStanding": 2, "health": 0, "partnerGroupId": 1, "boardPieces": [] },
                    { "riotIdGameName": "Fay", "riotIdTagLine": "EUW", "ffaStanding": 3, "health": 30, "partnerGroupId": 2, "boardPieces": [] },
                    { "riotIdGameName": "Gus", "riotIdTagLine": "EUW", "ffaStanding": 4, "health": 30, "partnerGroupId": 2, "boardPieces": [] },
                    { "riotIdGameName": "Hana", "riotIdTagLine": "EUW", "ffaStanding": 5, "health": 10, "partnerGroupId": 3, "boardPieces": [] },
                    { "riotIdGameName": "Ivo", "riotIdTagLine": "EUW", "ffaStanding": 6, "health": 10, "partnerGroupId": 3, "boardPieces": [] },
                    { "riotIdGameName": "Jan", "riotIdTagLine": "EUW", "ffaStanding": 7, "health": -5, "partnerGroupId": 4, "boardPieces": [] },
                    { "riotIdGameName": "Kai", "riotIdTagLine": "EUW", "ffaStanding": 8, "health": -5, "partnerGroupId": 4, "boardPieces": [] }
                ]
            }
        });
        let dpz = parse_game(&duo_partner_zero, None, &me).unwrap();
        assert_eq!(dpz.placement, 3);
        assert!(dpz.lobby.iter().find(|p| p.me).is_some_and(|p| !p.still_playing && p.placement == 3));
        assert!(dpz.lobby.iter().find(|p| p.name == "Ely#EUW").is_some_and(|p| p.partner && !p.still_playing && p.placement == 3));
        assert_eq!(dpz.lobby.iter().filter(|p| p.still_playing).count(), 4);

        // Files without health stay completely final.
        let no_health = json!({
            "gameId": 7003,
            "queueId": 1100,
            "statsBlock": {
                "gameLengthSeconds": 1400,
                "players": [
                    { "puuid": "me-puuid", "riotIdGameName": "Ada", "riotIdTagLine": "EUW", "ffaStanding": 6, "boardPieces": [] },
                    { "riotIdGameName": "Cora", "riotIdTagLine": "EUW", "ffaStanding": 1, "boardPieces": [] }
                ]
            }
        });
        assert!(parse_game(&no_health, None, &me).unwrap().lobby.iter().all(|p| !p.still_playing));
    }

    #[test]
    fn merge_games_takes_valid_whole_provider_roster_and_rejects_invalid_ones() {
        let seat = |name: &str, placement: u8, me: bool, still_playing: bool, unit: &str| LobbyPlayer {
            name: name.into(),
            placement,
            level: Some(8),
            units: if unit.is_empty() { vec![] } else { vec![Unit { api_name: unit.into(), stars: Some(2), items: vec![] }] },
            traits: vec![],
            augments: vec![],
            me,
            partner: false,
            still_playing,
        };
        let game = |id: u64, queue: &str, placement: u8, lobby: Vec<LobbyPlayer>| SavedGame {
            id, at: Some(1_000), ended_at: Some(1_000), queue: queue.into(), placement,
            level: Some(8), gold_left: None, last_round: None, lp_delta: None, duration: Some(1800),
            set: Some(19), local: false, units: vec![Unit { api_name: "local-me".into(), stars: Some(2), items: vec![] }],
            traits: vec![], augments: vec![], track: None, lobby,
        };
        // Solo unfinished local replaced by whole valid provider roster; provider place wins in game.placement too.
        let local = game(1, "ranked", 3, vec![
            seat("Cora#EUW", 1, false, true, "early-cora"),
            seat("Daan#EUW", 2, false, true, "early-daan"),
            seat("Ada#EUW", 3, true, false, "local-me"),
            seat("Bram#EUW", 4, false, false, "local-bram"),
        ]);
        let complete = game(1, "ranked", 2, vec![
            seat("Daan#EUW", 1, false, false, "final-daan"),
            seat("Ada#EUW", 2, true, false, ""),
            seat("Cora#EUW", 3, false, false, "final-cora"),
            seat("Bram#EUW", 4, false, false, "provider-bram"),
        ]);
        let merged = merge_games(vec![local.clone()], vec![complete]);
        assert_eq!(merged[0].lobby.len(), 4);
        assert_eq!(merged[0].placement, 2);
        let by_name = |name: &str| merged[0].lobby.iter().find(|p| p.name == name).unwrap();
        assert_eq!(by_name("Daan#EUW").placement, 1);
        assert_eq!(by_name("Bram#EUW").units[0].api_name, "provider-bram");
        assert_eq!(by_name("Ada#EUW").units[0].api_name, "local-me");
        assert_eq!(merged[0].units[0].api_name, "local-me");

        // Invalid solo provider copies (duplicate place, missing user, thinner lobby) leave local untouched.
        let dup_place = game(1, "ranked", 2, vec![
            seat("Daan#EUW", 1, false, false, "a"),
            seat("Cora#EUW", 1, false, false, "b"),
            seat("Ada#EUW", 2, true, false, "c"),
            seat("Bram#EUW", 4, false, false, "d"),
        ]);
        assert!(merge_games(vec![local.clone()], vec![dup_place])[0].lobby.iter().any(|p| p.still_playing));
        let missing_me = game(1, "ranked", 2, vec![
            seat("Daan#EUW", 1, false, false, "a"),
            seat("Cora#EUW", 2, false, false, "b"),
            seat("Ely#EUW", 3, false, false, "c"),
            seat("Bram#EUW", 4, false, false, "d"),
        ]);
        assert!(merge_games(vec![local.clone()], vec![missing_me])[0].lobby.iter().any(|p| p.still_playing));
        let thinner = game(1, "ranked", 2, vec![seat("Ada#EUW", 1, true, false, "a")]);
        assert!(merge_games(vec![local.clone()], vec![thinner])[0].lobby.iter().any(|p| p.still_playing));

        // MetaTFT has no lobby, but its level still fills the user's blank one.
        let mut no_level = local;
        no_level.level = None;
        no_level.lobby.iter_mut().for_each(|p| p.level = None);
        let summary = merge_games(vec![no_level], vec![game(1, "ranked", 3, vec![])]);
        assert_eq!(summary[0].level, Some(8));
        assert_eq!(summary[0].lobby.iter().filter(|p| p.still_playing).count(), 2);

        // Double Up: valid 4x2 roster assigns partner by shared place in provider copy.
        let duo_local = game(3, "double", 3, vec![
            seat("Fay#EUW", 1, false, true, "u1"), seat("Gus#EUW", 1, false, true, "u2"),
            seat("Hana#EUW", 2, false, true, "u3"), seat("Ivo#EUW", 2, false, true, "u4"),
            seat("Ada#EUW", 3, true, false, "local-me"), seat("Ely#EUW", 3, false, false, "u6"),
            seat("Jan#EUW", 4, false, false, "u7"), seat("Kai#EUW", 4, false, false, "u8"),
        ]);
        let duo_provider = game(3, "double", 1, vec![
            seat("Ada#EUW", 1, true, false, "p-me"), seat("Ely#EUW", 1, false, false, "p-ely"),
            seat("Fay#EUW", 2, false, false, "p-fay"), seat("Gus#EUW", 2, false, false, "p-gus"),
            seat("Hana#EUW", 3, false, false, "p-hana"), seat("Ivo#EUW", 3, false, false, "p-ivo"),
            seat("Jan#EUW", 4, false, false, "p-jan"), seat("Kai#EUW", 4, false, false, "p-kai"),
        ]);
        let duo_merged = merge_games(vec![duo_local.clone()], vec![duo_provider]);
        assert_eq!(duo_merged[0].placement, 1);
        assert!(duo_merged[0].lobby.iter().find(|p| p.name == "Ely#EUW").is_some_and(|p| p.partner && p.placement == 1));
        assert_eq!(duo_merged[0].lobby.iter().filter(|p| p.partner).count(), 1);

        // Double Up with wrong team counts leaves local untouched.
        let bad_duo = game(3, "double", 1, vec![
            seat("Ada#EUW", 1, true, false, "p-me"), seat("Ely#EUW", 1, false, false, "p-ely"),
            seat("Fay#EUW", 1, false, false, "p-fay"), seat("Gus#EUW", 2, false, false, "p-gus"),
            seat("Hana#EUW", 3, false, false, "p-hana"), seat("Ivo#EUW", 3, false, false, "p-ivo"),
            seat("Jan#EUW", 4, false, false, "p-jan"), seat("Kai#EUW", 4, false, false, "p-kai"),
        ]);
        assert!(merge_games(vec![duo_local], vec![bad_duo])[0].lobby.iter().any(|p| p.still_playing));
    }

    #[test]
    fn match_outcome_distinguishes_empty_failed_and_missing_context() {
        let empty = Entry::fresh(100, Vec::<SavedGame>::new());
        let (picked, status) = pick_match_outcome((Attempt::Fresh, Some(empty), true), (Attempt::Miss, None, false));
        assert_eq!(status, "ok");
        assert!(picked.is_some_and(|(e, _, stale, _)| !stale && e.data.is_empty()));
        let (none, failed) = pick_match_outcome((Attempt::Miss, None, true), (Attempt::Miss, None, true));
        assert!(none.is_none());
        assert_eq!(failed, "unavailable");
        assert_eq!(unavailable_reason(None, Some(19)), "no_region");
        assert_eq!(unavailable_reason(Some("euw1"), None), "no_set");
        assert_eq!(unavailable_reason(Some("euw1"), Some(19)), "unavailable");
    }
}
