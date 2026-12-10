//! Player search merges saved data with optional, bounded online suggestions.
use super::{model, LABEL};
use base64::Engine;
use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::Manager;
use std::{collections::BTreeMap, path::PathBuf, sync::OnceLock, time::Duration};

mod online;
pub mod live;
pub mod season;

const LIMIT: usize = 8;
const CLOSED: &str = "Open League Client to load a profile. Showing saved players.";
static GATE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
static CACHE_GATE: OnceLock<std::sync::Mutex<()>> = OnceLock::new();
static ICON_CACHE: OnceLock<std::sync::Mutex<BTreeMap<u64, String>>> = OnceLock::new();
static SEARCH_QUERY: OnceLock<tokio::sync::watch::Sender<String>> = OnceLock::new();

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    riot_id: String,
    icon: Option<String>,
    level: Option<u64>,
    ally: Option<bool>,
    last_played: Option<u64>,
    #[serde(default)]
    // Fresh game presence only; resolving an identity is not evidence of a running game.
    live: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Search {
    connected: bool,
    players: Vec<Player>,
    message: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    player: Player,
    #[serde(default)]
    region: Option<String>,
    solo: Option<ProfileRank>,
    flex: Option<model::Rank>,
    #[serde(default)]
    profile_icons: BTreeMap<String, String>,
    games: Vec<model::Game>,
    // Existing profile contract: true when this profile was fetched from League Client.
    live: bool,
    /// "ugg" when League Client was closed and u.gg answered instead.
    #[serde(default)]
    source: Option<String>,
    fetched_at: i64,
    message: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileRank {
    #[serde(flatten)]
    rank: model::Rank,
    #[serde(default)]
    record_available: bool,
    /// Set to "ugg" when the record came from u.gg instead of the League Client.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    record_source: Option<String>,
}

/// Fills a missing client record from u.gg; the client's tier and LP are kept.
async fn fill_record(rank: &mut ProfileRank, riot_id: &str, region: Option<&str>) {
    let (Some(region), Ok((name, tag))) = (region, self::riot_id(riot_id)) else { return };
    if let Some((wins, losses)) = crate::runes::ugg_record::lookup_solo(name, tag, region, &rank.rank.tier).await {
        rank.rank.wins = wins;
        rank.rank.losses = losses;
        rank.record_available = true;
        rank.record_source = Some("ugg".into());
    }
}

fn profile_rank(value: &Value) -> Option<ProfileRank> {
    model::rank_with_record(value).map(|(rank, record_available)| ProfileRank {
        rank,
        record_available,
        record_source: None,
    })
}

fn participant_icons(detail: &Value) -> BTreeMap<String, u64> {
    detail["participantIdentities"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|identity| {
            let player = &identity["player"];
            let name = player["gameName"].as_str().filter(|s| !s.is_empty())?;
            let tag = player["tagLine"].as_str().filter(|s| !s.is_empty())?;
            Some((format!("{name}#{tag}").to_lowercase(), player["profileIcon"].as_u64()?))
        })
        .collect()
}

/// A saved game with its full match detail, so a revisit needn't download it again.
fn reusable(saved: &[model::Game], id: u64) -> Option<&model::Game> {
    saved.iter().find(|g| {
        g.id == id
            && g.metrics[1].is_some()
            && g.metrics[4].is_some()
            && !g.items.is_empty()
            && !g.players.is_empty()
            && g.players.iter().any(|p| !p.puuid.is_empty())
    })
}

pub(crate) fn riot_id(value: &str) -> Result<(&str, &str), String> {
    let (name, tag) = value
        .trim()
        .split_once('#')
        .ok_or("Enter a full Riot ID: Name#TAG.")?;
    if name.trim().is_empty()
        || tag.trim().is_empty()
        || name.len() > 64
        || tag.len() > 32
        || tag.contains('#')
        || value.chars().any(char::is_control)
    {
        return Err("Enter a full Riot ID: Name#TAG.".into());
    }
    Ok((name.trim(), tag.trim()))
}

pub(crate) fn valid_puuid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn prefix(name: &str, query: &str) -> bool {
    let query = query.trim().to_lowercase();
    !query.is_empty() && name.to_lowercase().starts_with(&query)
}

fn rank_players(players: &mut Vec<Player>, query: &str) {
    let query = query.trim().to_lowercase();
    players.sort_by_key(|p| {
        let id = p.riot_id.to_lowercase();
        let exact = id == query || id.split('#').next() == Some(query.as_str());
        (!exact, std::cmp::Reverse(p.last_played), id)
    });
    players.truncate(LIMIT);
}

fn account_players(accounts: &[crate::vault::Account], query: &str) -> Vec<Player> {
    accounts.iter().filter_map(|account| {
        let id = account.riot_id().or_else(|| riot_id(&account.name).ok().map(|_| account.name.clone()))?;
        (riot_id(&id).is_ok() && prefix(&id, query)).then_some(Player {
            riot_id: id, icon: None, level: None, ally: None, last_played: None, live: false,
        })
    }).collect()
}

fn path() -> Option<PathBuf> {
    Some(crate::vault::data_root().ok()?.join("search-profiles.json"))
}

fn read_at(path: &std::path::Path) -> Vec<Profile> {
    if std::fs::metadata(path).map_or(true, |m| m.len() > 2 * 1024 * 1024) {
        return vec![];
    }
    serde_json::from_slice::<Vec<Profile>>(&std::fs::read(path).unwrap_or_default())
        .unwrap_or_default()
        .into_iter()
        .filter(|p| p.games.len() <= 20 && riot_id(&p.player.riot_id).is_ok())
        .take(LIMIT)
        .collect()
}

fn read() -> Vec<Profile> {
    path().map(|p| read_at(&p)).unwrap_or_default()
}

/// Saved League Client region for `id`, when that profile was previously viewed.
pub(crate) fn saved_region(id: &str) -> Option<String> {
    read()
        .into_iter()
        .find(|p| p.player.riot_id.eq_ignore_ascii_case(id.trim()))
        .and_then(|p| p.region)
}

fn saved_snapshot() -> Option<model::Snapshot> {
    let mut snapshot = super::read_cache()?;
    for game in crate::match_detail::cached_games() {
        if !snapshot.games.iter().any(|g| g.id == game.id) {
            if let Some(game) = perspective(&game, &snapshot.summoner.riot_id) {
                snapshot.games.push(game);
            }
        }
    }
    Some(snapshot)
}

fn remember(profiles: &mut Vec<Profile>, profile: Profile) {
    profiles.retain(|p| {
        !p.player
            .riot_id
            .eq_ignore_ascii_case(&profile.player.riot_id)
    });
    profiles.insert(0, profile);
    profiles.truncate(LIMIT);
}

fn save(profile: Profile) {
    let Ok(_guard) = CACHE_GATE.get_or_init(Default::default).lock() else {
        return;
    };
    let Some(path) = path() else {
        return;
    };
    let mut profiles = read_at(&path);
    remember(&mut profiles, profile);
    let Ok(bytes) = serde_json::to_vec(&profiles) else {
        return;
    };
    if bytes.len() > 2 * 1024 * 1024 {
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let pending = path.with_extension("tmp");
    if std::fs::write(&pending, bytes).is_ok() {
        let _ = std::fs::rename(pending, path);
    }
}

fn saved_players(
    snapshot: Option<&model::Snapshot>,
    profiles: &[Profile],
    query: &str,
) -> Vec<Player> {
    if query.trim().is_empty() {
        return profiles
            .iter()
            .take(LIMIT)
            .map(|profile| Player {
                live: false,
                ..profile.player.clone()
            })
            .collect();
    }
    let mut players = BTreeMap::new();
    if let Some(snapshot) = snapshot {
        for game in &snapshot.games {
            for p in &game.players {
                if p.me || !prefix(&p.riot_id, query) {
                    continue;
                }
                let player = Player {
                    riot_id: p.riot_id.clone(),
                    icon: None,
                    level: None,
                    ally: Some(p.ally),
                    last_played: Some(game.created_at),
                    live: false,
                };
                let previous: Option<&Player> = players.get(&p.riot_id.to_lowercase());
                if previous.is_none_or(|p| p.last_played < player.last_played) {
                    players.insert(p.riot_id.to_lowercase(), player);
                }
            }
        }
    }
    for profile in profiles {
        if prefix(&profile.player.riot_id, query) {
            let key = profile.player.riot_id.to_lowercase();
            let previous = players.get(&key);
            let mut player = profile.player.clone();
            player.live = false;
            if let Some(previous) = previous {
                player.ally = previous.ally;
                player.last_played = previous.last_played;
            }
            players.insert(key, player);
        }
        // Cached details also contain participants whose own profile was never opened.
        for game in &profile.games {
            for p in &game.players {
                if prefix(&p.riot_id, query) {
                    players
                        .entry(p.riot_id.to_lowercase())
                        .or_insert_with(|| Player {
                            riot_id: p.riot_id.clone(),
                            icon: None,
                            level: None,
                            ally: None,
                            last_played: None,
                            live: false,
                        });
                }
            }
        }
    }
    let mut players: Vec<_> = players.into_values().collect();
    rank_players(&mut players, query);
    players
}

async fn get(client: &crate::runes::Lcu, path: &str) -> Result<Value, String> {
    tokio::time::timeout(Duration::from_secs(4), crate::runes::lcu_get(client, path))
        .await
        .map_err(|_| "League didn't answer. Wait a moment and try again.".to_string())?
        .map_err(|_| "League couldn't share that. Try again.".to_string())
}

async fn lookup(
    client: &crate::runes::Lcu,
    value: &str,
) -> Result<(model::Summoner, Value), String> {
    let (name, tag) = riot_id(value)?;
    let mut url = reqwest::Url::parse("https://localhost/lol-summoner/v1/alias/lookup").unwrap();
    url.query_pairs_mut()
        .append_pair("gameName", name)
        .append_pair("tagLine", tag);
    let alias = get(
        client,
        &format!("{}?{}", url.path(), url.query().unwrap_or_default()),
    )
    .await?;
    let puuid = alias["puuid"]
        .as_str()
        .filter(|p| valid_puuid(p))
        .ok_or("No player found for that ID.")?;
    let value = get(client, &format!("/lol-summoner/v2/summoners/puuid/{puuid}")).await?;
    let summoner = model::summoner(&value)
        .filter(|s| s.puuid == puuid)
        .ok_or("Couldn't load that profile. Try again.")?;
    Ok((summoner, value))
}

async fn icon(client: &crate::runes::Lcu, value: &Value) -> Option<String> {
    let id = value["profileIconId"].as_u64()?;
    let cache = ICON_CACHE.get_or_init(Default::default);
    if let Some(data) = cache.lock().ok()?.get(&id) {
        return Some(data.clone());
    }
    let bytes = tokio::time::timeout(
        Duration::from_secs(4),
        crate::runes::lcu_get_bytes(
            client,
            &format!("/lol-game-data/assets/v1/profile-icons/{id}.jpg"),
        ),
    )
    .await
    .ok()?
    .ok()?;
    let data = (bytes.len() <= 128 * 1024).then(|| {
        format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    })?;
    if let Ok(mut cache) = cache.lock() {
        if cache.len() >= 64 {
            cache.clear();
        }
        cache.insert(id, data.clone());
    }
    Some(data)
}

/// A profile icon from Community Dragon, for players found without League Client.
async fn remote_icon(id: Option<u64>) -> Option<String> {
    let id = id?;
    let cache = ICON_CACHE.get_or_init(Default::default);
    if let Some(data) = cache.lock().ok()?.get(&id) {
        return Some(data.clone());
    }
    let url = format!("https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/profile-icons/{id}.jpg");
    let client = reqwest::Client::builder().timeout(Duration::from_secs(4)).build().ok()?;
    let response = client.get(url).send().await.ok()?.error_for_status().ok()?;
    let bytes = response.bytes().await.ok().filter(|b| b.len() <= 128 * 1024)?;
    let data = format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes));
    if let Ok(mut cache) = cache.lock() {
        if cache.len() >= 64 {
            cache.clear();
        }
        cache.insert(id, data.clone());
    }
    Some(data)
}

/// Puts `hit` first, keeping what the saved entry knew about playing together.
fn put_first(players: &mut Vec<Player>, mut hit: Player) {
    if let Some(saved) = players.iter().find(|p| p.riot_id.eq_ignore_ascii_case(&hit.riot_id)) {
        hit.ally = saved.ally;
        hit.last_played = saved.last_played;
    }
    players.retain(|p| !p.riot_id.eq_ignore_ascii_case(&hit.riot_id));
    players.insert(0, hit);
    players.truncate(LIMIT);
}

fn ugg_player(found: &season::Identity, icon: Option<String>) -> Player {
    Player { riot_id: found.riot_id.clone(), icon, level: found.level, ally: None, last_played: None, live: live::known(&found.riot_id) }
}

fn player(summoner: &model::Summoner, icon: Option<String>) -> Player {
    Player {
        riot_id: summoner.riot_id.clone(),
        icon,
        level: Some(summoner.level),
        ally: None,
        last_played: None,
        live: live::known(&summoner.riot_id),
    }
}

fn check(app: &tauri::AppHandle, window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != LABEL || !super::enabled(app) {
        return Err("The full app is closed. Reopen it and try again.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn full_app_search_players(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    query: String,
    online: Option<bool>,
) -> Result<Search, String> {
    check(&app, &window)?;
    if query.len() > 128 || query.chars().any(char::is_control) {
        return Err("That search is too long. Shorten it and try again.".into());
    }
    let query = query.trim().to_string();
    let channel = SEARCH_QUERY.get_or_init(|| tokio::sync::watch::channel(String::new()).0);
    if !online.unwrap_or(false) { channel.send_replace(query.clone()); }
    let saved_query = query.clone();
    let mut players = tokio::task::spawn_blocking(move || {
        saved_players(saved_snapshot().as_ref(), &read(), &saved_query)
    })
    .await
    .unwrap_or_default();
    if !query.is_empty() {
        if let Ok(config) = app.state::<crate::AppState>().config.lock() {
            for account in account_players(&config.accounts, &query) {
                if !players.iter().any(|p| p.riot_id.to_lowercase() == account.riot_id.to_lowercase()) {
                    players.push(account);
                }
            }
        }
    }
    for friend in live::cached_friends().into_iter().filter(|p| prefix(&p.riot_id, &query)) {
        if !players.iter().any(|p| p.riot_id.to_lowercase() == friend.riot_id.to_lowercase()) { players.push(friend); }
    }
    for player in &mut players { player.live = live::known(&player.riot_id); }
    rank_players(&mut players, &query);
    if query.is_empty() || !online.unwrap_or(false) {
        return Ok(Search {
            connected: false,
            players,
            message: None,
        });
    }
    let known_region = app.state::<crate::AppState>().config.lock().ok()
        .and_then(|config| config.accounts.iter().find_map(|a| a.region.clone()));
    let mut current = channel.subscribe();
    if *current.borrow_and_update() != query { return Ok(Search { connected: false, players, message: None }); }
    tokio::select! {
        _ = current.changed() => Ok(Search { connected: false, players, message: None }),
        result = search_online(&query, players.clone(), known_region) => Ok(result),
    }
}

/// Without League Client: op.gg suggestions in a saved account's region, and an
/// exact Riot ID found through u.gg in whichever region it plays.
async fn search_offline(query: &str, mut players: Vec<Player>, region: Option<String>) -> Search {
    if let Some(region) = &region {
        for hit in online::autocomplete(region, query).await {
            if !players.iter().any(|p| p.riot_id.to_lowercase() == hit.riot_id.to_lowercase()) { players.push(hit); }
        }
    }
    rank_players(&mut players, query);
    let Ok((name, tag)) = riot_id(query) else {
        return Search { connected: false, players, message: region.is_none().then(|| CLOSED.into()) };
    };
    match season::identity(name, tag, None).await {
        Some(found) => {
            let icon = remote_icon(found.icon_id).await;
            put_first(&mut players, ugg_player(&found, icon));
            Search { connected: false, players, message: None }
        }
        None => Search { connected: false, players, message: Some("No player found for that ID. Try again in League Client.".into()) },
    }
}

async fn search_online(query: &str, mut players: Vec<Player>, known_region: Option<String>) -> Search {
    let Ok(client) = crate::runes::lcu().await else {
        return search_offline(query, players, known_region).await;
    };
    let (region, friends) = tokio::join!(get(&client, "/riotclient/region-locale"), live::friends(&client));
    for friend in friends.into_iter().filter(|p| prefix(&p.riot_id, query)) {
        if let Some(hit) = players.iter_mut().find(|p| p.riot_id.to_lowercase() == friend.riot_id.to_lowercase()) { hit.live |= friend.live; }
        else { players.push(friend); }
    }
    if let Some(region) = region.ok().and_then(|v| v["region"].as_str().map(str::to_string)) {
        for hit in online::autocomplete(&region, query).await {
            if !players.iter().any(|p| p.riot_id.to_lowercase() == hit.riot_id.to_lowercase()) { players.push(hit); }
        }
    }
    rank_players(&mut players, query);
    if riot_id(query).is_err() { return Search { connected: true, players, message: None }; }
    let Ok(_permit) = GATE.get_or_init(|| tokio::sync::Semaphore::new(2)).try_acquire() else {
        return Search { connected: true, players, message: None };
    };
    match lookup(&client, query).await {
        Ok((summoner, value)) => {
            put_first(&mut players, player(&summoner, icon(&client, &value).await));
            Search {
                connected: true,
                players,
                message: None,
            }
        }
        Err(message) => Search {
            connected: true,
            players,
            message: Some(message),
        },
    }
}

fn saved_profile(snapshot: Option<&model::Snapshot>, profiles: Vec<Profile>, id: &str) -> Profile {
    if let Some(mut profile) = profiles
        .iter()
        .find(|p| p.player.riot_id.eq_ignore_ascii_case(id))
        .cloned()
    {
        profile.live = false;
        profile.source = None;
        profile.player.live = false;
        profile.message = None;
        profile.flex = None;
        return profile;
    }
    let mut games = BTreeMap::new();
    for game in snapshot
        .into_iter()
        .flat_map(|s| &s.games)
        .chain(profiles.iter().flat_map(|p| &p.games))
    {
        if let Some(game) = perspective(game, id) {
            games.entry(game.id).or_insert(game);
        }
    }
    let mut games: Vec<_> = games.into_values().collect();
    games.sort_by_key(|g| std::cmp::Reverse(g.created_at));
    games.truncate(20);
    Profile {
        player: Player {
            riot_id: id.into(),
            icon: None,
            level: None,
            ally: None,
            last_played: None,
            live: false,
        },
        solo: None,
        flex: None,
        profile_icons: BTreeMap::new(),
        region: None,
        games,
        live: false,
        source: None,
        fetched_at: snapshot.map_or(0, |s| s.fetched_at),
        message: None,
    }
}

const APEX: [&str; 3] = ["MASTER", "GRANDMASTER", "CHALLENGER"];

/// Without League Client: who the player is and their Solo/Duo rank from u.gg.
/// Season totals follow through `full_app_player_summary`, games through `full_app_player_season`.
async fn ugg_profile(saved: Profile, id: &str) -> Profile {
    let Ok((name, tag)) = riot_id(id) else { return saved };
    let Some(found) = season::identity(name, tag, saved.region.as_deref()).await else {
        return Profile { message: Some("Couldn't find that player. Open League Client and try again.".into()), ..saved };
    };
    let (icon, ranks) = tokio::join!(remote_icon(found.icon_id), crate::runes::ugg_record::lookup(name, tag, found.region));
    let solo = ranks.unwrap_or_default().into_iter().find(|r| r.queue == "ranked_solo_5x5").map(|r| {
        let tier = r.tier.to_ascii_uppercase();
        ProfileRank {
            record_available: model::record_plausible(r.wins, r.losses),
            record_source: Some("ugg".into()),
            rank: model::Rank { division: if APEX.contains(&tier.as_str()) { String::new() } else { r.division }, tier, lp: r.lp, wins: r.wins, losses: r.losses },
        }
    });
    let profile = Profile {
        player: ugg_player(&found, icon.or(saved.player.icon)),
        region: Some(found.region.into()),
        solo,
        source: Some("ugg".into()),
        fetched_at: crate::runes::provider::now_ms(),
        ..saved
    };
    let cached = Profile { source: None, ..profile.clone() };
    let _ = tokio::task::spawn_blocking(move || save(cached)).await;
    profile
}

/// The player's latest 20 ranked games from u.gg, for when League Client has none.
#[tauri::command]
pub async fn full_app_player_season(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    riot_id: String,
    region: String,
) -> Result<Vec<model::Game>, String> {
    check(&app, &window)?;
    let (name, tag) = self::riot_id(&riot_id)?;
    // A saved, complete season comes back whole; the profile lists the latest page.
    Ok(season::page(name, tag, &region, 1).await?.games.into_iter().take(20).collect())
}

/// The player's ranked season totals from u.gg; see `season::summary`.
#[tauri::command]
pub async fn full_app_player_summary(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    riot_id: String,
    region: String,
) -> Result<season::Summary, String> {
    check(&app, &window)?;
    let (name, tag) = self::riot_id(&riot_id)?;
    season::summary(name, tag, &region).await
}

#[tauri::command]
pub async fn full_app_player_live(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    riot_id: String,
    details: Option<bool>,
) -> Result<live::LiveStatus, String> {
    check(&app, &window)?;
    self::riot_id(&riot_id)?;
    let client = crate::runes::lcu().await.map_err(|_| "Open League Client to check live games.")?;
    Ok(live::status(&client, riot_id.trim(), details.unwrap_or(false)).await)
}

fn perspective(game: &model::Game, id: &str) -> Option<model::Game> {
    let p = game
        .players
        .iter()
        .find(|p| p.riot_id.eq_ignore_ascii_case(id))?;
    if p.me {
        return Some(game.clone());
    }
    let mut game = game.clone();
    let p = p.clone();
    game.champion_id = p.champion_id;
    game.win = if p.ally { game.win } else { !game.win };
    game.kills = p.kills;
    game.deaths = p.deaths;
    game.assists = p.assists;
    game.cs = p.cs;
    game.role = p.role.clone();
    game.items = p.items;
    game.lp_change = None;
    game.spells.clear();
    game.keystone = 0;
    game.level = 0;
    game.placement = 0;
    game.opponent = None;
    game.metrics = [
        None,
        None,
        (game.duration > 0).then(|| p.cs as f64 / (game.duration as f64 / 60.0)),
        None,
        None,
        None,
    ];
    for other in &mut game.players {
        other.me = other.riot_id.eq_ignore_ascii_case(id);
        other.ally = other.ally == p.ally;
    }
    game.opponent = model::lane_opponent(&game.players);
    game.metrics[0] = Some((p.kills + p.assists) as f64 / p.deaths.max(1) as f64);
    Some(game)
}

/// The MMR estimate for a player whose profile was just loaded, from the games
/// saved with it. Separate from the profile so its rank lookups never delay it.
#[tauri::command]
pub async fn full_app_player_mmr(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    riot_id: String,
) -> Result<Option<super::mmr::Mmr>, String> {
    check(&app, &window)?;
    if riot_id.trim().is_empty() || riot_id.len() > 128 || riot_id.chars().any(char::is_control) {
        return Err("That name isn't valid. Check it and try again.".into());
    }
    let profiles = tokio::task::spawn_blocking(read).await.map_err(|_| "Couldn't load the saved profile. Try again.".to_string())?;
    let Some(profile) = profiles.into_iter().find(|p| p.player.riot_id.eq_ignore_ascii_case(riot_id.trim())) else {
        return Ok(None);
    };
    Ok(super::mmr::for_player(&profile.games).await)
}

#[tauri::command]
pub async fn full_app_player_profile(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    riot_id: String,
) -> Result<Profile, String> {
    check(&app, &window)?;
    if riot_id.trim().is_empty() || riot_id.len() > 128 || riot_id.chars().any(char::is_control) {
        return Err("That name isn't valid. Check it and try again.".into());
    }
    let id = riot_id.clone();
    let saved =
        tokio::task::spawn_blocking(move || saved_profile(saved_snapshot().as_ref(), read(), &id))
            .await
            .map_err(|_| "Couldn't load the saved profile. Try again.".to_string())?;
    let Ok(client) = crate::runes::lcu().await else {
        return Ok(ugg_profile(saved, &riot_id).await);
    };
    let _permit = GATE
        .get_or_init(|| tokio::sync::Semaphore::new(2))
        .try_acquire()
        .map_err(|_| "Player search is busy. Try again.".to_string())?;
    let (summoner, value) = match lookup(&client, &riot_id).await {
        Ok(value) => value,
        Err(message) => {
            return Ok(Profile {
                message: Some(message),
                ..saved
            })
        }
    };
    let rank_path = format!("/lol-ranked/v1/ranked-stats/{}", summoner.puuid);
    let history_path = format!(
        "/lol-match-history/v1/products/lol/{}/matches?begIndex=0&endIndex=19",
        summoner.puuid
    );
    let (ranked, history, profile_icon, region) = tokio::join!(
        get(&client, &rank_path),
        get(&client, &history_path),
        icon(&client, &value),
        get(&client, "/riotclient/region-locale")
    );
    let history_rows = history
        .as_ref()
        .ok()
        .and_then(|h| h["games"]["games"].as_array());
    let mut incomplete = ranked.as_ref().map_or(true, |r| {
        !r["queueMap"].is_object() && !r["queues"].is_array()
    }) || history_rows.is_none();
    let rows = history_rows.cloned().unwrap_or_default();
    let expected = rows.iter().take(20).filter(|r| model::eligible(r)).count();
    let games = stream::iter(
        rows.into_iter()
            .take(20)
            .filter(model::eligible)
            .map(|row| {
                let client = &client;
                let summoner = &summoner;
                let saved = &saved.games;
                async move {
                    let id = row["gameId"].as_u64()?;
                    if let Some(game) = reusable(saved, id) {
                        return Some((game.clone(), BTreeMap::new()));
                    }
                    let detail = get(client, &format!("/lol-match-history/v1/games/{id}"))
                        .await
                        .ok()
                        .filter(|d| d["gameId"].as_u64() == Some(id));
                    let detail = detail.as_ref().unwrap_or(&row);
                    model::game(detail, summoner).map(|game| (game, participant_icons(detail)))
                }
            }),
    )
    .buffer_unordered(3)
    .take_until(tokio::time::sleep(Duration::from_secs(8)))
    .filter_map(|g| async move { g })
    .collect::<Vec<_>>()
    .await;
    let history_incomplete = history_rows.is_none() || games.len() < expected;
    incomplete |= history_incomplete;
    let mut icon_ids = BTreeMap::new();
    let mut observed = games;
    observed.sort_by_key(|(game, _)| game.created_at);
    for (_, icons) in &observed {
        icon_ids.extend(icons.iter().map(|(id, icon)| (id.clone(), *icon)));
    }
    let mut games: BTreeMap<_, _> = observed.into_iter().map(|(g, _)| (g.id, g)).collect();
    if history_incomplete {
        for game in saved.games {
            games.entry(game.id).or_insert(game);
        }
    }
    let mut games: Vec<_> = games.into_values().collect();
    games.sort_by_key(|g| std::cmp::Reverse(g.created_at));
    games.truncate(20);
    let mut recurring = BTreeMap::<String, usize>::new();
    for game in &games {
        for p in game.players.iter().filter(|p| p.ally && !p.me) {
            *recurring.entry(p.riot_id.to_lowercase()).or_default() += 1;
        }
    }
    let icons = stream::iter(
        recurring.into_iter()
            .filter(|(_, count)| *count >= 2)
            .filter_map(|(id, _)| icon_ids.get(&id).copied().map(|icon_id| (id, icon_id)))
            .map(|(id, icon_id)| {
                let client = &client;
                async move {
                    icon(client, &serde_json::json!({"profileIconId": icon_id}))
                        .await
                        .map(|data| (id, data))
                }
            }),
    )
    .buffer_unordered(3)
    .take_until(tokio::time::sleep(Duration::from_secs(4)))
    .filter_map(|icon| async move { icon })
    .collect::<BTreeMap<_, _>>()
    .await;
    let mut profile_icons = saved.profile_icons;
    profile_icons.extend(icons);
    // Sampled other-player Flex records returned explicit zero losses; omit this queue.
    let region = region.ok().and_then(|r| r["region"].as_str().map(str::to_string));
    let mut solo = ranked.as_ref().ok().and_then(profile_rank);
    if let Some(rank) = solo.as_mut().filter(|r| !r.record_available) {
        fill_record(rank, &summoner.riot_id, region.as_deref()).await;
    }
    let profile = Profile { player: player(&summoner, profile_icon), region, solo, flex: None, profile_icons,
        games, live: true, source: None, fetched_at: crate::runes::provider::now_ms(), message: incomplete.then(|| "Some profile data couldn't load. Try again shortly.".into()) };
    let cached = profile.clone();
    let _ = tokio::task::spawn_blocking(move || save(cached)).await;
    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn exact_names_rank_before_more_recent_prefixes() {
        let mut players = vec![
            saved_profile(None, vec![], "Example Longer#TAG").player,
            saved_profile(None, vec![], "Example#TAG").player,
        ];
        players[0].last_played = Some(300);
        players[1].last_played = Some(100);
        rank_players(&mut players, " example ");
        assert_eq!(players[0].riot_id, "Example#TAG");
    }
    #[test]
    fn saved_account_names_are_searchable_without_matching_private_nicknames() {
        let accounts: Vec<crate::vault::Account> = serde_json::from_value(json!([
            {"id":"00000000-0000-0000-0000-000000000001","vault_id":"00000000-0000-0000-0000-000000000002",
                "name":"Legacy","game_name":"Example","tag_line":"TAG","nickname":"Private label"},
            {"id":"00000000-0000-0000-0000-000000000003","vault_id":"00000000-0000-0000-0000-000000000004",
                "name":"Example Older#TAG"}
        ])).unwrap();
        assert_eq!(account_players(&accounts, "EXAMPLE").len(), 2);
        assert!(account_players(&accounts, "Private").is_empty());
        assert_eq!(account_players(&accounts, "Example#ta")[0].riot_id, "Example#TAG");
        let summoner = model::summoner(&json!({"puuid":"fixture-player","gameName":"Example","tagLine":"TAG"})).unwrap();
        assert!(!player(&summoner, None).live);
    }
    #[tokio::test]
    #[ignore = "Requires League Client; read-only GETs, sanitised aggregate counts only."]
    async fn live_lcu_opponent_coverage() {
        let client = crate::runes::lcu().await.expect("Client unavailable");
        let current = get(&client, "/lol-summoner/v1/current-summoner").await.expect("Summoner unavailable");
        let me = model::summoner(&current).expect("Summoner schema");
        let history = get(&client, &format!("/lol-match-history/v1/products/lol/{}/matches?begIndex=0&endIndex=19", me.puuid)).await.expect("History unavailable");
        let rows = history["games"]["games"].as_array().expect("History rows");
        let (mut eligible, mut before, mut after, mut perspectives, mut viewed_after) = (0, 0, 0, 0, 0);
        for row in rows.iter().take(20) {
            let id = row["gameId"].as_u64().expect("Game id");
            let value = get(&client, &format!("/lol-match-history/v1/games/{id}")).await.expect("Game unavailable");
            let Some(game) = model::game(&value, &me) else { continue };
            eligible += 1;
            after += usize::from(game.opponent.is_some());
            let all = value["participants"].as_array().expect("Participants");
            let own_id = value["participantIdentities"].as_array().unwrap().iter().find(|i| i["player"]["puuid"] == me.puuid).unwrap()["participantId"].clone();
            let own = all.iter().find(|p| p["participantId"] == own_id).unwrap();
            let old_role = |p: &Value| {
                if ["spell1Id", "spell2Id"].iter().any(|k| p[*k] == 11) { return "jungle"; }
                if (0..7).any(|i| p["stats"][format!("item{i}")].as_i64().is_some_and(|id| [3865, 3866, 3867, 3869, 3877].contains(&id))) { return "support"; }
                match p["timeline"]["lane"].as_str() {
                    Some("TOP") => "top",
                    Some("BOTTOM") if matches!(p["timeline"]["role"].as_str(), Some("SUPPORT" | "DUO_SUPPORT")) => "support",
                    Some("BOTTOM") => "adc",
                    _ => "mid",
                }
            };
            let old = old_role(own);
            before += usize::from(all.iter().filter(|p| p["teamId"] == own["teamId"] && old_role(p) == old).count() == 1
                && all.iter().filter(|p| p["teamId"] != own["teamId"] && old_role(p) == old).count() == 1);
            for p in game.players.iter().filter(|p| !p.me && !p.riot_id.is_empty()) {
                let viewed = perspective(&game, &p.riot_id).expect("Perspective");
                perspectives += 1;
                viewed_after += usize::from(viewed.opponent.is_some());
                assert!(viewed.players.iter().find(|p| p.me).unwrap().ally);
                assert!(viewed.opponent.is_none_or(|i| !viewed.players[i as usize].ally));
            }
        }
        println!("Read-only sample: {} recent games; {} eligible Rift games; opponents before {before}/{eligible}, after {after}/{eligible}; searched perspectives after {viewed_after}/{perspectives}.", rows.len().min(20), eligible);
        assert!(eligible > 0);
        assert_eq!(after, eligible);
    }

    #[tokio::test]
    #[ignore = "Requires League Client; only GETs, no persistence or player logs."]
    async fn live_lcu_contract() {
        let client = crate::runes::lcu().await.expect("Client unavailable.");
        let current = get(&client, "/lol-summoner/v1/current-summoner")
            .await
            .expect("Current summoner unavailable.");
        let me = model::summoner(&current).expect("Summoner schema changed.");
        let (found, value) = lookup(&client, &me.riot_id)
            .await
            .expect("Alias or summoner schema changed.");
        assert!(found.puuid == me.puuid, "Lookup identity did not match.");
        assert!(
            value["profileIconId"].as_u64().is_some(),
            "Profile icon schema changed."
        );
        let ranked = get(
            &client,
            &format!("/lol-ranked/v1/ranked-stats/{}", me.puuid),
        )
        .await
        .expect("Ranked GET unavailable.");
        assert!(
            ranked["queueMap"].is_object() || ranked["queues"].is_array(),
            "Ranked schema changed."
        );
        let history = get(
            &client,
            &format!(
                "/lol-match-history/v1/products/lol/{}/matches?begIndex=0&endIndex=19",
                me.puuid
            ),
        )
        .await
        .expect("History GET unavailable.");
        assert!(
            history["games"]["games"].is_array(),
            "History schema changed."
        );
    }
    #[test]
    fn ids_and_prefixes_validate_without_accepting_path_segments() {
        assert_eq!(
            riot_id("  Player One#TEST  ").unwrap(),
            ("Player One", "TEST")
        );
        for value in ["", "Player", "#TAG", "Player#", "P#T#X", "P\n#T"] {
            assert!(riot_id(value).is_err());
        }
        assert!(!valid_puuid("../private"));
        assert!(!valid_puuid(""));
        assert!(valid_puuid("fixture-player_1"));
        assert!(prefix("Player One#TEST", " player"));
        assert!(!prefix("Player One#TEST", "one"));
        assert!(!prefix("Player", ""));
    }
    #[test]
    fn profile_rank_ignores_flex_in_both_queue_shapes() {
        let value = json!({"queueMap":{"RANKED_SOLO_5x5":{"tier":"GOLD","division":"II","leaguePoints":41},"RANKED_FLEX_SR":{"tier":"SILVER","division":"I","leaguePoints":12}}});
        assert_eq!(model::rank(&value).unwrap().tier, "GOLD");
        assert_eq!(profile_rank(&value).unwrap().rank.tier, "GOLD");
        assert!(profile_rank(&json!({"queues":[{"queueType":"RANKED_FLEX_SR","tier":"SILVER","wins":151,"losses":0}]})).is_none());
        assert!(profile_rank(&json!({})).is_none());
    }
    #[test]
    fn profile_rank_never_fabricates_a_missing_record() {
        for record in [json!({"wins":151}), json!({"losses":12}), json!({}), json!({"wins":151,"losses":null}), json!({"wins":151,"losses":-1})] {
            let mut queue = json!({"tier":"GOLD","division":"II","leaguePoints":41});
            queue.as_object_mut().unwrap().extend(record.as_object().unwrap().clone());
            let rank = profile_rank(&json!({"queueMap":{"RANKED_SOLO_5x5":queue}})).unwrap();
            assert_eq!(rank.rank.lp, 41);
            assert!(!rank.record_available);
        }
        let rank = profile_rank(&json!({"queues":[{"queueType":"RANKED_SOLO_5x5","tier":"GOLD","wins":6,"losses":0}]})).unwrap();
        assert!(rank.record_available);
        assert_eq!(rank.rank.losses, 0);
        // A long season with no recorded loss is the client's missing-losses gap (seen as 265W 0L).
        let rank = profile_rank(&json!({"queues":[{"queueType":"RANKED_SOLO_5x5","tier":"EMERALD","wins":265,"losses":0}]})).unwrap();
        assert!(!rank.record_available);
        let rank = profile_rank(&json!({"queues":[{"queueType":"RANKED_SOLO_5x5","tier":"MASTER","wins":103,"losses":83}]})).unwrap();
        assert!(rank.record_available);
    }

    #[test]
    fn saved_games_are_reused_only_when_complete() {
        let game = |id: u64, complete: bool| -> model::Game {
            let player = json!({"championId":1,"riotId":"A#B","puuid":"p","me":true,"ally":true,"role":"","kills":0,"deaths":0,"assists":0,"cs":0,"damage":0,"gold":0,"vision":0,"items":[]});
            serde_json::from_value(json!({"id":id,"queue":"solo","championId":1,"createdAt":1,"duration":1,"win":true,"kills":0,"deaths":0,"assists":0,
                "metrics":[null,1.0,null,null,1.0,null],"items":[1],"players":if complete {vec![player]} else {vec![]}})).unwrap()
        };
        let saved = [game(1, true), game(2, false)];
        assert_eq!(reusable(&saved, 1).map(|g| g.id), Some(1));
        assert!(reusable(&saved, 2).is_none(), "a game without players is fetched again");
        assert!(reusable(&saved, 3).is_none());
    }
    #[test]
    fn participant_icons_only_keep_observed_ids() {
        let detail = json!({"participantIdentities":[{"player":{"gameName":"Friend","tagLine":"TEST","profileIcon":29}},{"player":{"gameName":"Missing","tagLine":"TEST"}}]});
        let icons = participant_icons(&detail);
        assert_eq!(icons.get("friend#test"), Some(&29));
        assert!(!icons.contains_key("missing#test"));
    }
    #[test]
    fn recent_profiles_are_bounded_and_move_to_front() {
        let mut profiles = vec![];
        for index in 0..20 {
            remember(
                &mut profiles,
                saved_profile(None, vec![], &format!("Player {index}#TEST")),
            );
        }
        assert_eq!(profiles.len(), LIMIT);
        assert_eq!(profiles[0].player.riot_id, "Player 19#TEST");
        remember(&mut profiles, saved_profile(None, vec![], "player 17#test"));
        assert_eq!(profiles.len(), LIMIT);
        assert_eq!(profiles[0].player.riot_id, "player 17#test");
        assert_eq!(saved_players(None, &profiles, "PLAYER 17").len(), 1);
    }
    #[test]
    fn saved_games_keep_the_selected_player_perspective_and_latest_relationship() {
        let line = |name: &str, me: bool, ally: bool| {
            json!({"riotId":name,"championId":103,"me":me,"ally":ally,"role":"mid",
            "kills":5,"deaths":2,"assists":3,"cs":100,"damage":1000,"gold":1000,"vision":10,"items":[1]})
        };
        let game: model::Game = serde_json::from_value(json!({"id":42,"queue":"solo","championId":266,"createdAt":1000,"duration":1200,
            "win":true,"kills":1,"deaths":2,"assists":3,"metrics":[1,null,2,null,null,null],"lpChange":21,"placement":1,
            "spells":[4],"players":[line("You#TEST",true,true),line("Rival#TEST",false,false)]})).unwrap();
        let viewed = perspective(&game, "RIVAL#test").unwrap();
        assert!(!viewed.win);
        assert_eq!(viewed.champion_id, 103);
        assert_eq!(viewed.lp_change, None);
        assert_eq!(viewed.placement, 0);
        assert!(viewed.players[1].me);
        assert!(!viewed.players[0].ally);
        assert_eq!(viewed.metrics[2], Some(5.0));
        assert!(viewed.spells.is_empty());
        assert!(perspective(&game, "Missing#TEST").is_none());
        let mut cached = saved_profile(None, vec![], "Another#TEST");
        cached.games.push(game.clone());
        let selected = saved_profile(None, vec![cached], "Rival#TEST");
        assert_eq!(selected.games.len(), 1);
        assert!(!selected.live);
        assert!(!selected.games[0].win);
        let mut newer = game.clone();
        newer.created_at = 2000;
        newer.players[1].ally = true;
        let snapshot = model::Snapshot {
            summoner: model::summoner(
                &json!({"puuid":"fixture","gameName":"You","tagLine":"TEST"}),
            )
            .unwrap(),
            rank: None,
            tft_rank: None,
            fetched_at: 2000,
            games: vec![newer, game],
            summaries: Default::default(),
            champion_names: Default::default(),
            lp_history: vec![],
            mmr: None,
        };
        let hits = saved_players(Some(&snapshot), &[], "rival");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].ally, Some(true));
        assert_eq!(hits[0].last_played, Some(2000));
    }
    #[test]
    fn saved_opponents_follow_the_selected_players_role_and_team() {
        let roles = ["top", "jungle", "mid", "adc", "support"];
        let players: Vec<_> = (0..10).map(|i| json!({"riotId":format!("Player {i}#TEST"),"championId":i+1,"me":i==0,"ally":i<5,
            "role":roles[i%5],"kills":2,"deaths":1,"assists":4,"cs":120,"damage":1000,"gold":5000,"vision":10,"items":[]})).collect();
        let game: model::Game = serde_json::from_value(json!({"id":1,"queue":"solo","championId":1,"createdAt":1,"duration":1200,
            "win":true,"kills":2,"deaths":1,"assists":4,"metrics":[6,60,6,null,null,null],"players":players,"opponent":5})).unwrap();
        let viewed = perspective(&game, "Player 8#TEST").unwrap();
        assert_eq!(viewed.role, "adc");
        assert_eq!(viewed.opponent, Some(3));
        assert!(!viewed.players[3].ally);
        assert_eq!(viewed.metrics[0], Some(6.0));
    }
    #[test]
    fn corrupt_or_oversized_profile_cache_is_ignored() {
        let path = std::env::temp_dir().join(format!("search-test-{}.json", uuid::Uuid::new_v4()));
        std::fs::write(&path, b"broken").unwrap();
        assert!(read_at(&path).is_empty());
        std::fs::write(&path, vec![b' '; 2 * 1024 * 1024 + 1]).unwrap();
        assert!(read_at(&path).is_empty());
        std::fs::remove_file(path).unwrap();
    }
}
