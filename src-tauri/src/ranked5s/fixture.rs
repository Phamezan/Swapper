//! Debug builds only: the simulator's enemies, from a private file that is never committed.
use super::{opgg, Enemy, Scout, SourceState, Sources};
use serde_json::Value;
use std::path::PathBuf;

const DEFAULT_TEAM: usize = 1;

fn path() -> PathBuf {
    std::env::var_os("SWAPPER_RANKED5S_FIXTURE").map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../docs/private/ranked5s-enemy-teams.json"))
}

fn scout(teams: &Value, team: usize) -> Option<Scout> {
    let mut parsed = vec![];
    let enemies = teams[team]["players"].as_array()?.iter().filter_map(|p| {
        let riot_id = format!("{}#{}", p["gameName"].as_str()?, p["tagLine"].as_str()?);
        let mut enemy = Enemy::new(p["puuid"].as_str()?, riot_id, p["cellId"].as_i64()?);
        let games = p["opgg"].as_str().and_then(opgg::parse);
        parsed.push(games.is_some());
        enemy.add_games(games.unwrap_or_default());
        Some(enemy)
    }).collect();
    let off = SourceState::Off;
    Some(Scout { game_id: team as u64 + 1, enemies, sources: Sources { card: off, opgg: SourceState::of(&parsed), ugg: off, client: off } })
}

#[tauri::command]
pub async fn ranked5s_fixture(team: Option<usize>) -> Option<Scout> {
    let teams = serde_json::from_slice(&std::fs::read(path()).ok()?).ok()?;
    scout(&teams, team.unwrap_or(DEFAULT_TEAM))
}

#[cfg(test)]
mod tests {
    use super::super::Queue;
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
    }

    /// Needs the private file, or `SWAPPER_RANKED5S_FIXTURE`.
    #[tokio::test]
    #[ignore = "private fixture file"]
    async fn private_teams_parse() {
        for team in 0..3 {
            let scout = ranked5s_fixture(Some(team)).await.expect("fixture missing");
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
