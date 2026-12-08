//! Finished Ranked 5s games kept on this PC, per account: who the enemies were,
//! what they played and who won. Never uploaded.
use super::{Queue, Role};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const VERSION: u32 = 1;
const MAX_BYTES: u64 = 16 * 1024 * 1024;
/// Per account; the oldest games go first.
const MAX_GAMES: usize = 1000;
const FILE: &str = "ranked5s-games.json";
static DISK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct PastEnemy {
    pub puuid: String,
    pub champion: i64,
    pub role: Role,
}

/// `win` is the saved account's result.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct PastGame {
    pub at: u64,
    pub queue: Queue,
    pub win: bool,
    pub enemies: Vec<PastEnemy>,
}

type Accounts = BTreeMap<String, BTreeMap<u64, PastGame>>;

#[derive(Serialize, Deserialize)]
struct Store {
    version: u32,
    accounts: Accounts,
}

fn path() -> Option<PathBuf> {
    Some(crate::vault::data_root().ok()?.join(FILE))
}

/// A newer Swapper's file is an error: it is left alone.
fn read(path: &Path) -> Result<Option<Accounts>, String> {
    let size = match std::fs::metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Some(Accounts::new())),
        Err(e) => return Err(e.to_string()),
        Ok(meta) => meta.len(),
    };
    if size > MAX_BYTES {
        return Ok(None);
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let Ok(value) = serde_json::from_slice::<Value>(&bytes) else { return Ok(None) };
    if value["version"].as_u64().is_some_and(|version| version > u64::from(VERSION)) {
        return Err("They were saved by a newer Swapper.".into());
    }
    Ok(serde_json::from_value::<Store>(value).ok().map(|store| store.accounts))
}

fn save(path: &Path, accounts: Accounts) -> Result<(), String> {
    let bytes = serde_json::to_vec(&Store { version: VERSION, accounts }).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Too many saved games.".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let pending = path.with_extension("tmp");
    let result = std::fs::write(&pending, bytes).and_then(|_| std::fs::rename(&pending, path));
    let _ = std::fs::remove_file(pending);
    result.map_err(|e| e.to_string())
}

/// Saves `games` under their ids. A repeat of a saved game updates it, but never forgets a role it knew.
fn remember_at(path: &Path, own: &str, games: BTreeMap<u64, PastGame>) -> Result<(), String> {
    if games.is_empty() {
        return Ok(());
    }
    let _guard = super::lock(&DISK);
    let mut accounts = match read(path)? {
        Some(accounts) => accounts,
        None => {
            // Unreadable: kept as `.bad`, and not replaced if that copy fails.
            std::fs::copy(path, path.with_extension("bad")).map_err(|e| e.to_string())?;
            Accounts::new()
        }
    };
    let saved = accounts.entry(own.into()).or_default();
    for (id, game) in games {
        let known = |puuid: &str| saved.get(&id)?.enemies.iter().find(|e| e.puuid == puuid).map(|e| e.role);
        let enemies = game.enemies.into_iter().map(|enemy| {
            let role = if enemy.role == Role::Unknown { known(&enemy.puuid).unwrap_or(Role::Unknown) } else { enemy.role };
            PastEnemy { role, ..enemy }
        }).collect();
        saved.insert(id, PastGame { enemies, ..game });
    }
    while saved.len() > MAX_GAMES {
        let Some(oldest) = saved.iter().min_by_key(|(_, g)| g.at).map(|(id, _)| *id) else { break };
        saved.remove(&oldest);
    }
    save(path, accounts)
}

pub(super) fn remember(own: &str, games: BTreeMap<u64, PastGame>) {
    if let Some(Err(error)) = path().map(|path| remember_at(&path, own, games)) {
        eprintln!("Ranked 5s games not saved: {error}");
    }
}

fn saved_at(path: &Path, accounts: &[String]) -> BTreeMap<u64, PastGame> {
    let _guard = super::lock(&DISK);
    read(path).ok().flatten().unwrap_or_default().into_iter()
        .filter(|(own, _)| accounts.contains(own)).flat_map(|(_, games)| games).collect()
}

/// Every saved game of the given accounts.
pub(super) fn saved(accounts: &[String]) -> BTreeMap<u64, PastGame> {
    path().map(|path| saved_at(&path, accounts)).unwrap_or_default()
}

/// Called with the finished games matchup records import, and their file, which this store's sits beside.
pub(crate) fn import(records: &Path, own: &str, games: &[&Value]) {
    let games = games.iter().filter_map(|g| past_game(g, own)).filter(|(_, g)| matches!(g.queue, Queue::Ranked5s | Queue::Clash)).collect();
    if let Err(error) = remember_at(&records.with_file_name(FILE), own, games) {
        eprintln!("Ranked 5s games not saved: {error}");
    }
}

/// A ten-player game in match-history shape, seen from `own`'s side.
pub(super) fn past_game(game: &Value, own: &str) -> Option<(u64, PastGame)> {
    if game["mapId"] != 11 || game["gameDuration"].as_u64()? < 300 {
        return None;
    }
    let players = game["participants"].as_array()?;
    if players.len() != 10 || players.iter().any(|p| p["stats"]["gameEndedInEarlySurrender"] == true) {
        return None;
    }
    let puuid = |p: &Value| {
        let id = p["participantId"].as_u64()?;
        let identity = game["participantIdentities"].as_array()?.iter().find(|i| i["participantId"].as_u64() == Some(id))?;
        identity["player"]["puuid"].as_str()
    };
    let me = players.iter().find(|p| puuid(p) == Some(own))?;
    let enemies = players.iter().filter(|p| p["teamId"] != me["teamId"]).filter_map(|p| Some(PastEnemy {
        puuid: puuid(p).filter(|id| super::valid_puuid(id))?.into(),
        champion: p["championId"].as_i64().filter(|id| *id > 0)?,
        role: Role::parse(crate::matchup_records::position(p).unwrap_or("")),
    })).collect();
    let past = PastGame {
        at: game["gameCreation"].as_u64()?,
        queue: Queue::from_id(game["queueId"].as_u64()?)?,
        win: me["stats"]["win"].as_bool()?,
        enemies,
    };
    Some((game["gameId"].as_u64().filter(|id| *id > 0)?, past))
}

/// A game the dashboard already holds. Its own queue name merges Ranked 5s into Flex, so the caller gives it.
pub(super) fn from_cached(game: &crate::full_app::model::Game, queue: Queue) -> PastGame {
    let enemies = game.players.iter().filter(|p| !p.ally && super::valid_puuid(&p.puuid))
        .map(|p| PastEnemy { puuid: p.puuid.clone(), champion: p.champion_id, role: Role::parse(&p.role) }).collect();
    PastGame { at: game.created_at, queue, win: game.win, enemies }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("swapper-ranked5s-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> PathBuf { self.0.join(FILE) }
        fn import(&self, own: &str, games: &[&Value]) { import(&self.0.join("matchup-records.json"), own, games) }
        fn saved(&self, accounts: &[&str]) -> BTreeMap<u64, PastGame> {
            saved_at(&self.path(), &accounts.iter().map(|a| a.to_string()).collect::<Vec<_>>())
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }

    fn game(id: u64, queue: u64) -> Value {
        let lanes = [("TOP", "SOLO"), ("JUNGLE", "NONE"), ("MIDDLE", "SOLO"), ("BOTTOM", "DUO_CARRY"), ("BOTTOM", "DUO_SUPPORT")];
        json!({"gameId": id, "mapId": 11, "queueId": queue, "gameDuration": 1800, "gameCreation": 1000 + id,
            "participants": (0..10).map(|i| json!({"participantId": i + 1, "teamId": if i < 5 {100} else {200}, "championId": i + 1,
                "spell2Id": if i % 5 == 1 {11} else {14}, "timeline": {"lane": lanes[i % 5].0, "role": lanes[i % 5].1}, "stats": {"win": i < 5}})).collect::<Vec<_>>(),
            "participantIdentities": (0..10).map(|i| json!({"participantId": i + 1, "player": {"puuid": format!("invented-{i}")}})).collect::<Vec<_>>()})
    }

    #[test]
    fn saves_only_the_opponents_of_ranked_5s_games() {
        let dir = Dir::new();
        dir.import("invented-2", &[&game(7, 710), &game(8, 420)]);
        let saved = dir.saved(&["invented-2"]);
        assert_eq!(saved.keys().collect::<Vec<_>>(), [&7]);
        assert_eq!((saved[&7].at, saved[&7].win), (1007, true));
        let enemies: Vec<_> = saved[&7].enemies.iter().map(|e| (e.puuid.as_str(), e.champion, e.role)).collect();
        assert_eq!(enemies, [("invented-5", 6, Role::Top), ("invented-6", 7, Role::Jungle), ("invented-7", 8, Role::Mid),
            ("invented-8", 9, Role::Adc), ("invented-9", 10, Role::Support)]);
        let mut remake = game(9, 710);
        remake["participants"][3]["stats"]["gameEndedInEarlySurrender"] = json!(true);
        dir.import("invented-2", &[&remake, &json!(null)]);
        dir.import("stranger", &[&game(11, 710)]);
        assert_eq!(dir.saved(&["invented-2", "stranger"]).len(), 1);
    }

    #[test]
    fn saving_again_changes_nothing_and_keeps_known_roles() {
        let dir = Dir::new();
        dir.import("invented-2", &[&game(7, 710)]);
        let first = std::fs::read(dir.path()).unwrap();
        let mut provisional = game(7, 710);
        for p in provisional["participants"].as_array_mut().unwrap() {
            p["timeline"] = json!({"lane": "NONE", "role": "NONE"});
        }
        dir.import("invented-2", &[&game(7, 710)]);
        dir.import("invented-2", &[&provisional]);
        assert_eq!(dir.saved(&["invented-2"]).len(), 1);
        assert_eq!(std::fs::read(dir.path()).unwrap(), first);
    }

    #[test]
    fn accounts_stay_apart_and_only_the_asked_ones_come_back() {
        let dir = Dir::new();
        dir.import("invented-2", &[&game(7, 710)]);
        dir.import("invented-8", &[&game(8, 710)]);
        assert_eq!(dir.saved(&["invented-8"]).keys().collect::<Vec<_>>(), [&8]);
        assert!(!dir.saved(&["invented-8"])[&8].win);
        assert_eq!(dir.saved(&["invented-2", "invented-8"]).len(), 2);
        assert!(dir.saved(&["removed"]).is_empty());
    }

    #[test]
    fn a_corrupt_file_is_set_aside_and_a_newer_one_is_left_alone() {
        let dir = Dir::new();
        std::fs::write(dir.path(), b"broken").unwrap();
        assert!(dir.saved(&["invented-2"]).is_empty());
        dir.import("invented-2", &[&game(7, 710)]);
        assert_eq!(std::fs::read(dir.path().with_extension("bad")).unwrap(), b"broken");
        assert_eq!(dir.saved(&["invented-2"]).len(), 1);
        let newer = br#"{"version":2,"games":[]}"#;
        std::fs::write(dir.path(), newer).unwrap();
        dir.import("invented-2", &[&game(8, 710)]);
        assert_eq!(std::fs::read(dir.path()).unwrap(), newer);
    }

    #[test]
    fn the_oldest_games_make_room() {
        let dir = Dir::new();
        let games = (1..=MAX_GAMES as u64 + 5).map(|id| (id, PastGame { at: id, queue: Queue::Ranked5s, win: true, enemies: vec![] })).collect();
        remember_at(&dir.path(), "invented-2", games).unwrap();
        let saved = dir.saved(&["invented-2"]);
        assert_eq!((saved.len(), *saved.keys().next().unwrap()), (MAX_GAMES, 6));
    }
}
