//! Games from u.gg and the League Client's match history.
use super::store::PastGame;
use super::{Game, GameSource, Queue, Role};
use futures_util::{stream, StreamExt};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::future::Future;
use std::time::Duration;

/// 20 games each.
const UGG_PAGES: usize = 3;
const DETAILS_FOR: Duration = Duration::from_secs(8);

/// Nothing more is requested once the draft is over.
pub(super) async fn ugg(riot_id: &str, generation: u64) -> Option<Vec<Game>> {
    let rows = ugg_pages(|page| async move {
        if super::is_current(generation) { crate::live_game::quick_page(riot_id, page).await } else { None }
    }).await?;
    Some(ugg_games(&rows))
}

/// Page after page until one is short. A later page that fails keeps the earlier ones.
async fn ugg_pages<F: Future<Output = Option<Vec<Value>>>>(fetch: impl Fn(usize) -> F) -> Option<Vec<Value>> {
    let mut rows = fetch(1).await?;
    let mut last = rows.len();
    for page in 2..=UGG_PAGES {
        if last < crate::live_game::QUICK_PAGE_SIZE {
            break;
        }
        let Some(more) = fetch(page).await else { break };
        last = more.len();
        rows.extend(more);
    }
    Some(rows)
}

pub(super) fn ugg_games(rows: &[Value]) -> Vec<Game> {
    rows.iter().filter_map(ugg_game).collect()
}

fn ugg_game(row: &Value) -> Option<Game> {
    let game = crate::live_game::model::ugg_game(row)?;
    let queue = match game.queue.as_str() {
        "solo" => Queue::Solo,
        "flex" => Queue::Flex,
        _ => Queue::Normal,
    };
    Some(Game {
        id: game.id.to_string(),
        at: game.created_at,
        queue,
        role: Role::parse(&game.role),
        champion_id: game.champion_id,
        win: Some(game.win),
        source: GameSource::Ugg,
    })
}

/// An enemy's games from the client, when OP.GG has none.
pub(super) async fn client(puuid: &str) -> Option<Vec<Game>> {
    Some(crate::live_game::history(puuid).await?.iter().filter_map(|row| client_game(row, puuid)).collect())
}

fn client_game(row: &Value, puuid: &str) -> Option<Game> {
    let queue = Queue::from_id(row["queueId"].as_u64()?)?;
    if row["mapId"] != 11 || row["gameDuration"].as_u64()? < 300 {
        return None;
    }
    let own = row["participantIdentities"].as_array()?.iter().find(|i| i["player"]["puuid"] == puuid)?;
    let player = row["participants"].as_array()?.iter().find(|p| p["participantId"] == own["participantId"])?;
    if player["stats"]["gameEndedInEarlySurrender"] == true {
        return None;
    }
    Some(Game {
        id: row["gameId"].as_u64()?.to_string(),
        at: row["gameCreation"].as_u64()?,
        queue,
        role: Role::parse(crate::matchup_records::position(player).unwrap_or("")),
        champion_id: player["championId"].as_i64().filter(|id| *id > 0)?,
        win: player["stats"]["win"].as_bool(),
        source: GameSource::Client,
    })
}

/// The local player's recent games with their opponents, without the `known`
/// ids (the local store has those). `false` when some games could not be read.
pub(super) async fn own_games(puuid: &str, known: &BTreeSet<u64>) -> Option<(BTreeMap<u64, PastGame>, bool)> {
    let rows = crate::live_game::history(puuid).await?;
    let owner = puuid.to_string();
    let cached = tokio::task::spawn_blocking(move || crate::full_app::read_cache().filter(|s| s.summoner.puuid == owner))
        .await.ok().flatten().map(|s| s.games).unwrap_or_default();
    let client = crate::runes::lcu().await.ok()?;
    let wanted: Vec<Value> = rows.into_iter().filter(|row| client_game(row, puuid).is_some()
        && row["gameId"].as_u64().is_some_and(|id| !known.contains(&id))).collect();
    let total = wanted.len();
    let (cached, client) = (&cached, &client);
    let games: BTreeMap<_, _> = stream::iter(wanted.into_iter().map(|row| async move {
        let id = row["gameId"].as_u64()?;
        let queue = Queue::from_id(row["queueId"].as_u64()?)?;
        // Dashboard roles are estimates. Ranked 5s games are saved, so those use the real detail.
        let dashboard = cached.iter().find(|g| g.id == id && g.players.iter().any(|p| !p.puuid.is_empty()));
        if let Some(game) = dashboard.filter(|_| queue != Queue::Ranked5s) {
            return Some((id, super::store::from_cached(game, queue)));
        }
        let detail: Value = crate::runes::lcu_get(client, &format!("/lol-match-history/v1/games/{id}")).await.ok()?;
        super::store::past_game(&detail, puuid).filter(|(found, _)| *found == id)
    }))
    .buffer_unordered(3)
    .take_until(tokio::time::sleep(DETAILS_FOR))
    .filter_map(|game| async move { game })
    .collect()
    .await;
    let complete = games.len() == total;
    Some((games, complete))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ugg_rows_map_queue_and_role_codes() {
        let row = |queue: &str, role: i64| json!({"matchId": "9", "matchCreationTime": 5, "matchDuration": 1800, "queueType": queue,
            "role": role, "championId": 64, "win": true, "kills": 1, "deaths": 1, "assists": 1});
        for (code, role) in [(1, Role::Jungle), (2, Role::Support), (3, Role::Adc), (4, Role::Top), (5, Role::Mid), (6, Role::Unknown)] {
            assert_eq!(ugg_game(&row("ranked_solo_5x5", code)).unwrap().role, role);
        }
        assert_eq!(ugg_game(&row("ranked_solo_5x5", 1)).unwrap().queue, Queue::Solo);
        assert_eq!(ugg_game(&row("ranked_flex_sr", 1)).unwrap().queue, Queue::Flex);
        assert_eq!(ugg_game(&row("normal_draft_5x5", 1)).unwrap().queue, Queue::Normal);
        assert!(ugg_game(&row("normal_aram", 1)).is_none());
    }

    #[tokio::test]
    async fn ugg_pages_stop_at_a_short_page_and_keep_what_loaded_before_a_failure() {
        // Each entry is a page's row count, `None` a failed page.
        async fn load(pages: &[Option<usize>]) -> (Option<usize>, usize) {
            let asked = std::cell::Cell::new(0);
            let rows = ugg_pages(|page| {
                asked.set(page);
                async move { pages[page - 1].map(|n| vec![json!(page); n]) }
            }).await;
            (rows.map(|rows| rows.len()), asked.get())
        }
        assert_eq!(load(&[Some(20), Some(20), Some(20), Some(20)]).await, (Some(60), 3));
        assert_eq!(load(&[Some(20), Some(7), Some(20)]).await, (Some(27), 2));
        assert_eq!(load(&[Some(20), Some(0), Some(20)]).await, (Some(20), 2));
        assert_eq!(load(&[Some(7), Some(20)]).await, (Some(7), 1));
        assert_eq!(load(&[Some(20), None, Some(20)]).await, (Some(20), 2));
        assert_eq!(load(&[Some(20), Some(20), None]).await, (Some(40), 3));
        assert_eq!(load(&[None, Some(20)]).await, (None, 1));
    }

    #[test]
    fn client_rows_keep_rift_games_of_that_player_only() {
        let row = json!({"gameId": 3, "queueId": 710, "mapId": 11, "gameDuration": 1800, "gameCreation": 9,
            "participantIdentities": [{"participantId": 1, "player": {"puuid": "invented-1"}}],
            "participants": [{"participantId": 1, "championId": 64, "spell2Id": 11, "stats": {"win": false}}]});
        let game = client_game(&row, "invented-1").unwrap();
        assert_eq!((game.id.as_str(), game.queue, game.role, game.win), ("3", Queue::Ranked5s, Role::Jungle, Some(false)));
        assert!(client_game(&row, "invented-2").is_none());
        for (field, value) in [("queueId", json!(450)), ("queueId", json!(1700)), ("mapId", json!(12)), ("gameDuration", json!(200))] {
            let mut other = row.clone();
            other[field] = value;
            assert!(client_game(&other, "invented-1").is_none(), "{field}");
        }
    }
}
