//! Debug builds only: the simulator's enemies, from a private file that is never committed.
use super::{history, opgg, Enemy, Game, Mastery, Met, Queue, Rank, Role, Scout, SourceState, Sources, SAME_GAME_MS};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;

const DEFAULT_TEAM: usize = 1;

fn path() -> PathBuf {
    std::env::var_os("SWAPPER_RANKED5S_FIXTURE").map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../docs/private/ranked5s-enemy-teams.json"))
}

#[derive(Deserialize)]
struct SavedRank { tier: String, division: String, lp: u64 }

impl From<SavedRank> for Rank {
    fn from(saved: SavedRank) -> Self {
        Self { tier: saved.tier, division: saved.division, lp: saved.lp }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedMet { champion_id: i64, role: String, you_won: bool, at: u64, queue: Queue }

impl From<SavedMet> for Met {
    fn from(saved: SavedMet) -> Self {
        Self { champion_id: saved.champion_id, role: Role::parse(&saved.role), you_won: saved.you_won, at: saved.at, queue: saved.queue }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedMastery { champion_id: i64, points: u64 }

impl From<SavedMastery> for Mastery {
    fn from(saved: SavedMastery) -> Self {
        Self { champion_id: saved.champion_id, points: saved.points }
    }
}

/// An optional field of the private file; missing or odd values are nothing.
fn field<T: serde::de::DeserializeOwned>(player: &Value, name: &str) -> Option<T> {
    serde_json::from_value(player[name].clone()).ok()
}

/// The simulated draft is the draft of the met game, so that game is not evidence yet.
fn is_own_game(game: &Game, met: &[Met]) -> bool {
    met.iter().any(|own| own.champion_id == game.champion_id && own.at.abs_diff(game.at) < SAME_GAME_MS)
}

fn scout(teams: &Value, team: usize) -> Option<Scout> {
    let (mut parsed, mut ugg) = (vec![], vec![]);
    let enemies = teams[team]["players"].as_array()?.iter().filter_map(|p| {
        let riot_id = format!("{}#{}", p["gameName"].as_str()?, p["tagLine"].as_str()?);
        let mut enemy = Enemy::new(p["puuid"].as_str()?, riot_id, p["cellId"].as_i64()?);
        enemy.solo = field::<SavedRank>(p, "solo").map(Rank::from);
        enemy.flex = field::<SavedRank>(p, "flex").map(Rank::from);
        enemy.rank_checked = Some(true);
        enemy.met = field::<Vec<SavedMet>>(p, "met").unwrap_or_default().into_iter().map(Met::from).collect();
        enemy.masteries = field::<Vec<SavedMastery>>(p, "masteries").unwrap_or_default().into_iter().map(Mastery::from).collect();
        let games = p["opgg"].as_str().and_then(opgg::parse);
        parsed.push(games.is_some());
        let rows = p["ugg"].as_array().map(|rows| history::ugg_games(rows));
        ugg.push(rows.is_some());
        let evidence: Vec<Game> = games.into_iter().chain(rows).flatten().filter(|game| !is_own_game(game, &enemy.met)).collect();
        enemy.add_games(evidence);
        Some(enemy)
    }).collect();
    let off = SourceState::Off;
    Some(Scout { game_id: team as u64 + 1, enemies, sources: Sources { card: off, opgg: SourceState::of(&parsed), ugg: if ugg.contains(&true) { SourceState::of(&ugg) } else { off }, client: off } })
}

/// The scout, plus the champion each player really locked (`championId`), which only the simulator reads.
fn fixture(teams: &Value, team: usize) -> Option<Value> {
    let mut value = serde_json::to_value(scout(teams, team)?).ok()?;
    for enemy in value["enemies"].as_array_mut()? {
        let saved = teams[team]["players"].as_array()?.iter().find(|p| p["puuid"] == enemy["puuid"])?;
        enemy["championId"] = json!(saved["championId"].as_i64().unwrap_or(0));
    }
    Some(value)
}

#[tauri::command]
pub async fn ranked5s_fixture(team: Option<usize>) -> Option<Value> {
    let teams = serde_json::from_slice(&std::fs::read(path()).ok()?).ok()?;
    fixture(&teams, team.unwrap_or(DEFAULT_TEAM))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_team_is_read_through_the_real_parser() {
        let opgg = "class R: data\nclass D: game_history\nclass G: id,created_at,game_type,participants\nclass P: champion_id,position,stats\nclass S: result\n\nR(D([G(\"a\",\"2026-11-30T10:00:00+09:00\",\"RANKED\",[P(101,\"MID\",S(\"WIN\"))])]))";
        let teams = serde_json::json!([{"players": [{"puuid": "invented-1", "gameName": "Example", "tagLine": "TAG", "cellId": 3, "opgg": opgg}]}]);
        let value = serde_json::to_value(scout(&teams, 0)).unwrap();
        assert_eq!(value["enemies"][0]["riotId"], "Example#TAG");
        assert_eq!(value["enemies"][0]["games"][0]["queue"], "ranked5s");
        assert_eq!(value["sources"]["opgg"], "ok");
        assert!(scout(&teams, 1).is_none());
        assert_eq!(value["enemies"][0]["solo"], Value::Null, "the added fields are optional");
        assert_eq!(value["enemies"][0]["met"], json!([]));
        assert_eq!(value["enemies"][0]["masteries"], json!([]));
        assert_eq!(fixture(&teams, 0).unwrap()["enemies"][0]["championId"], 0);
    }

    #[test]
    fn rank_and_met_pass_through_and_the_met_game_is_not_evidence() {
        let opgg = concat!("class R: data
class D: game_history
class G: id,created_at,game_type,participants
class P: champion_id,position,stats
class S: result

",
            "R(D([G(\"own\",\"2026-11-30T10:00:00+00:00\",\"RANKED\",[P(101,\"MID\",S(\"WIN\"))]),",
            "G(\"other-champion\",\"2026-11-30T10:00:00+00:00\",\"RANKED\",[P(102,\"MID\",S(\"WIN\"))]),",
            "G(\"earlier\",\"2026-11-30T09:00:00+00:00\",\"RANKED\",[P(101,\"MID\",S(\"WIN\"))])]))");
        let at = 1_796_032_800_000_u64;
        let teams = json!([{"players": [{"puuid": "invented-1", "gameName": "Example", "tagLine": "TAG", "cellId": 3, "opgg": opgg, "championId": 101,
            "solo": {"tier": "DIAMOND", "division": "II", "lp": 40}, "flex": null,
            "masteries": [{"championId": 102, "points": 640_000}],
            "met": [{"championId": 101, "role": "mid", "youWon": true, "at": at, "queue": "ranked5s"}]}]}]);
        let value = fixture(&teams, 0).unwrap();
        let enemy = &value["enemies"][0];
        assert_eq!(enemy["solo"], json!({"tier": "DIAMOND", "division": "II", "lp": 40}));
        assert_eq!(enemy["flex"], Value::Null);
        assert_eq!(enemy["masteries"], teams[0]["players"][0]["masteries"]);
        assert_eq!(enemy["met"], teams[0]["players"][0]["met"]);
        assert_eq!(enemy["championId"], 101);
        let ids: Vec<_> = enemy["games"].as_array().unwrap().iter().map(|g| g["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["other-champion", "earlier"]);
    }

    #[test]
    fn ugg_rows_are_read_through_the_real_parser_without_the_own_game() {
        let at = 1_796_032_800_000_u64;
        let row = |id: u64, champion: i64, at: u64| json!({"matchId": id, "matchCreationTime": at, "matchDuration": 1800, "queueType": "ranked_solo_5x5",
            "role": 5, "championId": champion, "win": true, "kills": 1, "deaths": 1, "assists": 1, "cs": 1, "jungleCs": 1});
        let met = json!([{"championId": 101, "role": "mid", "youWon": true, "at": at, "queue": "ranked5s"}]);
        let teams = json!([{"players": [{"puuid": "invented-1", "gameName": "Example", "tagLine": "TAG", "cellId": 3, "met": met,
            "ugg": [row(1, 101, at + 20_000), row(2, 102, at), row(3, 101, at - 86_400_000), {"odd": true}]}]}]);
        let value = fixture(&teams, 0).unwrap();
        let games = value["enemies"][0]["games"].as_array().unwrap();
        assert_eq!(games.iter().map(|g| g["id"].as_str().unwrap()).collect::<Vec<_>>(), ["2", "3"]);
        assert!(games.iter().all(|g| g["source"] == "ugg" && g["queue"] == "solo" && g["role"] == "mid"));
        assert_eq!(value["sources"]["ugg"], "ok");
    }

    /// Needs the private file, or `SWAPPER_RANKED5S_FIXTURE`.
    #[tokio::test]
    #[ignore = "private fixture file"]
    async fn private_teams_parse() {
        for team in 0..3 {
            let teams: Value = serde_json::from_slice(&std::fs::read(path()).expect("fixture missing")).unwrap();
            let scout = scout(&teams, team).unwrap();
            assert_eq!((scout.enemies.len(), scout.sources.opgg), (5, SourceState::Ok));
            for (i, enemy) in scout.enemies.iter().enumerate() {
                let count = |q| enemy.games.iter().filter(|g| g.queue == q).count();
                println!("team {team} E{}: {} games ({} 5s, {} flex, {} solo, {} normal)", i + 1, enemy.games.len(),
                    count(Queue::Ranked5s), count(Queue::Flex), count(Queue::Solo), count(Queue::Normal));
                assert!(!enemy.games.is_empty());
            }
        }
    }
}
