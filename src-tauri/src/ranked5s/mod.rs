//! Ranked 5s enemy scouting: what the five enemies in a Ranked 5s draft play,
//! from the Riot card, OP.GG, u.gg, the client's match history and Swapper's
//! own saved games. Outside requests carry one Riot ID and its region, nothing
//! else. Names and PUUIDs are never logged.
mod card;
#[cfg(debug_assertions)]
pub mod fixture;
mod history;
mod lookup;
mod opgg;
pub mod store;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

/// The queues with enemy scouting (710 is Ranked 5s).
const QUEUES: [i64; 1] = [710];
const EVENT: &str = "ranked5s_scout_changed";
/// Asking again this soon after a lookup started never repeats its failed sources.
const RETRY_AFTER: Duration = Duration::from_secs(30);
/// Two sources' start times for one game differ by seconds; a player's next game starts later than this.
const SAME_GAME_MS: u64 = 5 * 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Top,
    Jungle,
    Mid,
    Adc,
    Support,
    #[serde(rename = "")]
    Unknown,
}

impl Role {
    /// Riot, OP.GG and Swapper position names.
    fn parse(name: &str) -> Self {
        match name.to_ascii_uppercase().as_str() {
            "TOP" => Self::Top,
            "JUNGLE" => Self::Jungle,
            "MID" | "MIDDLE" => Self::Mid,
            "ADC" | "BOTTOM" | "BOT" => Self::Adc,
            "SUPPORT" | "UTILITY" => Self::Support,
            _ => Self::Unknown,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Queue { Ranked5s, Flex, Solo, Normal }

impl Queue {
    fn from_id(id: u64) -> Option<Self> {
        Some(match id {
            710 => Self::Ranked5s,
            440 => Self::Flex,
            420 => Self::Solo,
            400 | 430 | 480 | 490 => Self::Normal,
            _ => return None,
        })
    }
}

/// In order of trust: the first one to report a game decides its id and fields.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GameSource { Local, Opgg, Client, Ugg, Card }

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Rank { tier: String, division: String, lp: u64 }

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Game { id: String, at: u64, queue: Queue, role: Role, champion_id: i64, win: Option<bool>, source: GameSource }

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Met { champion_id: i64, role: Role, you_won: bool, at: u64, queue: Queue }

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopChampion { champion_id: i64, games: u64, wins: u64 }

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mastery { champion_id: i64, points: u64 }

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Enemy {
    puuid: String,
    riot_id: String,
    cell_id: i64,
    profile_icon_id: Option<u64>,
    solo: Option<Rank>,
    flex: Option<Rank>,
    rank_checked: Option<bool>,
    position_games: BTreeMap<Role, u64>,
    top_champions: Vec<TopChampion>,
    masteries: Vec<Mastery>,
    games: Vec<Game>,
    met: Vec<Met>,
}

impl Enemy {
    fn new(puuid: &str, riot_id: String, cell_id: i64) -> Self {
        Self {
            puuid: puuid.into(), riot_id, cell_id, profile_icon_id: None, solo: None, flex: None, rank_checked: None,
            position_games: BTreeMap::new(), top_champions: vec![], masteries: vec![], games: vec![], met: vec![],
        }
    }

    /// Adds games, keeping one seen by two sources once.
    fn add_games(&mut self, new: impl IntoIterator<Item = Game>) {
        let mut all = std::mem::take(&mut self.games);
        all.extend(new);
        all.sort_by_key(|g| g.source);
        for game in all {
            let seen = self.games.iter_mut().find(|known| if known.source == game.source {
                known.id == game.id
            } else {
                known.queue == game.queue && known.champion_id == game.champion_id && known.at.abs_diff(game.at) < SAME_GAME_MS
            });
            match seen {
                Some(known) => {
                    if known.role == Role::Unknown { known.role = game.role; }
                    known.win = known.win.or(game.win);
                }
                None => self.games.push(game),
            }
        }
        self.games.sort_by_key(|g| std::cmp::Reverse(g.at));
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceState { Pending, Ok, Partial, Failed, Off }

impl SourceState {
    fn of(results: &[bool]) -> Self {
        match results.iter().filter(|ok| **ok).count() {
            n if n == results.len() => Self::Ok,
            0 => Self::Failed,
            _ => Self::Partial,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Sources { card: SourceState, opgg: SourceState, ugg: SourceState, client: SourceState }

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scout { game_id: u64, enemies: Vec<Enemy>, sources: Sources }

impl Scout {
    fn new(game_id: u64, enemies: Vec<Enemy>, online: bool) -> Self {
        let outside = if online { SourceState::Pending } else { SourceState::Off };
        Self { game_id, enemies, sources: Sources { card: SourceState::Pending, opgg: outside, ugg: outside, client: SourceState::Pending } }
    }

    /// Whether a repeated command can be answered with this lookup instead of a new one.
    fn answers(&self, wanted: &Scout, age: Duration) -> bool {
        let Sources { card, opgg, ugg, client } = self.sources;
        let states = [card, opgg, ugg, client];
        let players = |s: &Scout| s.enemies.iter().map(|e| (e.puuid.clone(), e.cell_id)).collect::<Vec<_>>();
        let same = self.game_id == wanted.game_id && players(self) == players(wanted)
            && (opgg == SourceState::Off) == (wanted.sources.opgg == SourceState::Off);
        let done = states.iter().all(|s| matches!(s, SourceState::Ok | SourceState::Off));
        same && (done || states.contains(&SourceState::Pending) || age < RETRY_AFTER)
    }
}

/// The draft being scouted. `generation` moves whenever the draft ends or a new
/// lookup starts, so a slow answer for an old draft can never be published.
struct Current { generation: u64, scout: Option<(Scout, Instant)> }

static CURRENT: Mutex<Current> = Mutex::new(Current { generation: 0, scout: None });

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl Current {
    fn begin(&mut self, scout: Scout) -> u64 {
        self.generation += 1;
        self.scout = Some((scout, Instant::now()));
        self.generation
    }

    fn end(&mut self) {
        self.generation += 1;
        self.scout = None;
    }

    /// Changes and publishes the scout, unless `generation` is an old draft's.
    /// Publishing happens under the lock: an old emit cannot follow a new draft's.
    fn apply(&mut self, generation: u64, change: impl FnOnce(&mut Scout), publish: impl FnOnce(&Scout)) -> bool {
        if self.generation != generation {
            return false;
        }
        let Some((scout, _)) = self.scout.as_mut() else { return false };
        change(scout);
        publish(scout);
        true
    }
}

/// Called by the champion-select watcher with every phase.
pub fn observe(phase: &str) {
    if phase != "ChampSelect" {
        lock(&CURRENT).end();
    }
}

fn valid_puuid(puuid: &str) -> bool {
    crate::full_app::search::valid_puuid(puuid) && puuid.bytes().any(|b| b != b'0' && b != b'-')
}

/// The enemies whose names League itself shows. Anyone hidden stays hidden.
fn visible_enemies(session: &Value) -> Vec<Enemy> {
    session["theirTeam"].as_array().into_iter().flatten().filter_map(|member| {
        if member["nameVisibilityType"] != "VISIBLE" {
            return None;
        }
        let puuid = member["puuid"].as_str().filter(|p| valid_puuid(p))?;
        let id = format!("{}#{}", member["gameName"].as_str()?, member["tagLine"].as_str()?);
        let (name, tag) = crate::full_app::search::riot_id(&id).ok()?;
        Some(Enemy::new(puuid, format!("{name}#{tag}"), member["cellId"].as_i64()?))
    }).take(5).collect()
}

pub(crate) fn queue_of(gameflow: &Value) -> i64 {
    crate::runes::session::parse_gameflow(&gameflow.to_string()).map_or(0, |info| info.queue_id)
}

/// Starts the lookup and returns what is known so far; `ranked5s_scout_changed`
/// carries the rest. `None` outside a Ranked 5s champion select.
#[tauri::command]
pub async fn ranked5s_scout(app: tauri::AppHandle) -> Result<Option<Scout>, String> {
    let before = lock(&CURRENT).generation;
    let Ok(client) = crate::runes::lcu().await else { return Ok(None) };
    let Ok(gameflow) = crate::runes::lcu_get::<Value>(&client, "/lol-gameflow/v1/session").await else { return Ok(None) };
    if gameflow["phase"] != "ChampSelect" || !QUEUES.contains(&queue_of(&gameflow)) {
        return Ok(None);
    }
    let session: Value = crate::runes::lcu_get(&client, "/lol-champ-select/v1/session").await.map_err(|e| e.to_string())?;
    let game_id = [&session["gameId"], &gameflow["gameData"]["gameId"]].into_iter()
        .find_map(|id| id.as_u64().filter(|id| *id > 0)).ok_or("This draft couldn't load. Try again.")?;
    let online = app.state::<crate::AppState>().ranked5s_lookup();
    let wanted = Scout::new(game_id, visible_enemies(&session), online);
    let generation = {
        let mut current = lock(&CURRENT);
        // The draft ended, or another call started a lookup, while this one read the session.
        if current.generation != before {
            return Ok(current.scout.as_ref().map(|(scout, _)| scout.clone()));
        }
        if let Some((scout, started)) = &current.scout {
            if scout.answers(&wanted, started.elapsed()) {
                return Ok(Some(scout.clone()));
            }
        }
        current.begin(wanted.clone())
    };
    tauri::async_runtime::spawn(lookup::run(app, generation, wanted.enemies.clone(), online));
    Ok(Some(wanted))
}

fn publish(app: &tauri::AppHandle, generation: u64, change: impl FnOnce(&mut Scout)) {
    lock(&CURRENT).apply(generation, change, |scout| {
        let _ = app.emit(EVENT, scout);
    });
}

fn is_current(generation: u64) -> bool {
    lock(&CURRENT).generation == generation
}

#[cfg(test)]
mod tests;
