//! Riot's own scouting card. Its response is unverified, so every field is optional.
use super::{Enemy, Game, GameSource, Mastery, Queue, Rank, Role, TopChampion};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;

const PATH: &str = "/lol-summoner-profiles/v1/ranked-scouting-view";
const READ_FOR: Duration = Duration::from_secs(3);
const READ_EVERY: Duration = Duration::from_millis(300);
const MAX_ROWS: usize = 100;
const MAX_MASTERIES: usize = 200;

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Card {
    icon: Option<u64>,
    solo: Option<Rank>,
    flex: Option<Rank>,
    position_games: BTreeMap<Role, u64>,
    top_champions: Vec<TopChampion>,
    masteries: Vec<Mastery>,
    games: Vec<Game>,
}

pub(super) type RankedQueues = (Option<Rank>, Option<Rank>);

impl Card {
    pub(super) fn has_both_ranks(&self) -> bool {
        self.solo.is_some() && self.flex.is_some()
    }

    pub(super) fn apply(self, enemy: &mut Enemy) {
        if self.icon.is_some() { enemy.profile_icon_id = self.icon; }
        if self.solo.is_some() { enemy.solo = self.solo; }
        if self.flex.is_some() { enemy.flex = self.flex; }
        if !self.position_games.is_empty() { enemy.position_games = self.position_games; }
        if !self.top_champions.is_empty() { enemy.top_champions = self.top_champions; }
        if self.masteries.len() > enemy.masteries.len() { enemy.masteries = self.masteries; }
        enemy.add_games(self.games);
    }
}

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten().take(MAX_ROWS)
}

fn champion(row: &Value) -> Option<i64> {
    row["championId"].as_i64().filter(|id| *id > 0)
}

fn rank(value: &Value) -> Option<Rank> {
    const APEX: [&str; 3] = ["MASTER", "GRANDMASTER", "CHALLENGER"];
    const TIERS: [&str; 7] = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"];
    let tier = value["tier"].as_str()?.to_ascii_uppercase();
    let apex = APEX.contains(&tier.as_str());
    if !apex && !TIERS.contains(&tier.as_str()) {
        return None;
    }
    let division = value["division"].as_str().filter(|d| !apex && matches!(*d, "I" | "II" | "III" | "IV")).unwrap_or("");
    Some(Rank { division: division.into(), lp: value["leaguePoints"].as_u64().unwrap_or(0), tier })
}

fn parse_ranked(value: &Value) -> Option<RankedQueues> {
    let map = value["queueMap"].as_object();
    let queues = value["queues"].as_array();
    if map.is_none() && queues.is_none() {
        return None;
    }
    let parse_queue = |key: &str| {
        let queue = map.and_then(|map| map.get(key))
            .or_else(|| queues.and_then(|queues| queues.iter().find(|queue| queue["queueType"] == key)));
        match queue {
            None => Some(None),
            Some(queue) if matches!(queue["tier"].as_str(), Some("" | "NONE" | "UNRANKED")) => Some(None),
            Some(queue) => rank(queue).map(Some),
        }
    };
    Some((parse_queue("RANKED_SOLO_5x5")?, parse_queue("RANKED_FLEX_SR")?))
}

pub(super) async fn ranked(puuid: &str) -> Option<RankedQueues> {
    let client = crate::runes::lcu().await.ok()?;
    let value = crate::runes::lcu_get(&client, &format!("/lol-ranked/v1/ranked-stats/{puuid}")).await.ok()?;
    parse_ranked(&value)
}

fn parse_masteries(value: &Value) -> Option<Vec<Mastery>> {
    let mut list: Vec<Mastery> = value.as_array()?.iter().filter_map(|row| {
        let points = row["championPoints"].as_u64().filter(|p| *p > 0)?;
        Some(Mastery { champion_id: champion(row)?, points })
    }).collect();
    list.sort_by(|a, b| b.points.cmp(&a.points).then_with(|| a.champion_id.cmp(&b.champion_id)));
    list.truncate(MAX_MASTERIES);
    Some(list)
}

/// Full champion mastery from League Client, sorted highest first.
pub(super) async fn masteries(puuid: &str) -> Option<Vec<Mastery>> {
    let client = crate::runes::lcu().await.ok()?;
    let value = crate::runes::lcu_get::<Value>(&client, &format!("/lol-champion-mastery/v1/{puuid}/champion-mastery")).await.ok()?;
    parse_masteries(&value)
}

/// A recent match with a time, queue and id is a game; without them it only counts for the champion.
fn recent_game(row: &Value) -> Option<Game> {
    let at = ["gameCreation", "gameStartTimestamp", "timestamp"].iter().find_map(|key| row[*key].as_u64());
    Some(Game {
        id: row["gameId"].as_u64().filter(|id| *id > 0)?.to_string(),
        at: at.filter(|at| *at > 1_000_000_000_000)?,
        queue: Queue::from_id(row["queueId"].as_u64()?)?,
        role: Role::parse(row["position"].as_str().unwrap_or("")),
        champion_id: champion(row)?,
        win: row["win"].as_bool(),
        source: GameSource::Card,
    })
}

/// `None` when nothing in it is recognizable yet (the client may answer before the data is there).
fn parse(value: &Value) -> Option<Card> {
    let mut card = Card {
        icon: value["summonerIconId"].as_u64(),
        solo: rank(&value["soloRank"]),
        flex: rank(&value["flexRank"]),
        ..Card::default()
    };
    for row in rows(&value["positionStats"]) {
        let role = Role::parse(row["position"].as_str().unwrap_or(""));
        if let (true, Some(games)) = (role != Role::Unknown, row["games"].as_u64()) {
            *card.position_games.entry(role).or_default() += games;
        }
    }
    card.top_champions = rows(&value["topChampions"]).filter_map(|row| {
        let games = row["gameCount"].as_u64()?;
        Some(TopChampion { champion_id: champion(row)?, games, wins: row["winCount"].as_u64().unwrap_or(0).min(games) })
    }).collect();
    card.masteries = rows(&value["topMasteries"])
        .filter_map(|row| Some(Mastery { champion_id: champion(row)?, points: row["championPoints"].as_u64()? })).collect();
    let mut recent: Vec<TopChampion> = vec![];
    for row in rows(&value["recentMatches"]) {
        if let Some(game) = recent_game(row) {
            card.games.push(game);
            continue;
        }
        // The season totals already include recent games on a listed champion.
        let Some(id) = champion(row).filter(|id| card.top_champions.iter().all(|c| c.champion_id != *id)) else { continue };
        let wins = u64::from(row["win"] == true);
        match recent.iter_mut().find(|c| c.champion_id == id) {
            Some(known) => {
                known.games += 1;
                known.wins += wins;
            }
            None => recent.push(TopChampion { champion_id: id, games: 1, wins }),
        }
    }
    card.top_champions.extend(recent);
    let empty = Card { icon: card.icon, ..Card::default() };
    (card != empty).then_some(card)
}

/// Asks the client to load the cards; [`read`] then picks each one up.
pub(super) async fn request(puuids: &[&str]) -> bool {
    let Ok(client) = crate::runes::lcu().await else { return false };
    crate::runes::lcu_send(&client, reqwest::Method::POST, &format!("{PATH}/request"), Some(json!(puuids))).await.is_ok()
}

pub(super) async fn read(puuid: &str) -> Option<Card> {
    let client = crate::runes::lcu().await.ok()?;
    tokio::time::timeout(READ_FOR, async {
        loop {
            let value = crate::runes::lcu_get::<Value>(&client, &format!("{PATH}/{puuid}")).await.unwrap_or_default();
            // Never show one player's card as another's.
            if value["puuid"].as_str().is_none_or(|p| p == puuid) {
                if let Some(card) = parse(&value) {
                    return card;
                }
            }
            tokio::time::sleep(READ_EVERY).await;
        }
    }).await.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_current_solo_and_flex_ranks_from_the_ranked_endpoint() {
        let solo = Rank { tier: "DIAMOND".into(), division: "II".into(), lp: 40 };
        let flex = Rank { tier: "MASTER".into(), division: "".into(), lp: 120 };
        assert_eq!(parse_ranked(&json!({"queueMap": {
            "RANKED_SOLO_5x5": {"tier": "DIAMOND", "division": "II", "leaguePoints": 40},
            "RANKED_FLEX_SR": {"tier": "MASTER", "division": "I", "leaguePoints": 120}
        }})), Some((Some(solo), Some(flex.clone()))));
        assert_eq!(parse_ranked(&json!({"queues": [
            {"queueType": "RANKED_SOLO_5x5", "tier": "NONE"},
            {"queueType": "RANKED_FLEX_SR", "tier": "MASTER", "leaguePoints": 120}
        ]})), Some((None, Some(flex))));
        assert_eq!(parse_ranked(&json!({"queues": []})), Some((None, None)));
        assert_eq!(parse_ranked(&json!({"queueMap": {"RANKED_SOLO_5x5": {"tier": "UNKNOWN"}}})), None);
        assert_eq!(parse_ranked(&json!({"message": "unavailable"})), None);
    }

    #[test]
    fn reads_every_documented_field_and_invents_nothing() {
        let card = parse(&json!({
            "summonerIconId": 7,
            "soloRank": {"tier": "DIAMOND", "division": "II", "leaguePoints": 40},
            "flexRank": {"tier": "MASTER", "division": "I", "leaguePoints": 120},
            "positionStats": [{"position": "MIDDLE", "games": 30}, {"position": "UTILITY", "games": 2}, {"position": "BOTTOM", "games": 1}, {"position": "NONE", "games": 9}],
            "topChampions": [{"championId": 103, "gameCount": 20, "winCount": 12}, {"championId": 0, "gameCount": 9}],
            "topMasteries": [{"championId": 103, "championLevel": 20, "championPoints": 300000}],
            "recentMatches": [
                {"championId": 103, "win": true, "kills": 1}, {"championId": 99, "win": true}, {"championId": 99, "win": false},
                {"championId": 61, "win": false, "gameCreation": 1_790_000_000_000u64, "queueId": 710, "gameId": 5},
                {"championId": 62, "win": false, "gameCreation": 1_790_000_000_000u64}]
        })).unwrap();
        assert_eq!(card.icon, Some(7));
        assert_eq!(card.solo, Some(Rank { tier: "DIAMOND".into(), division: "II".into(), lp: 40 }));
        assert_eq!(card.flex, Some(Rank { tier: "MASTER".into(), division: "".into(), lp: 120 }));
        assert_eq!(card.position_games, BTreeMap::from([(Role::Mid, 30), (Role::Support, 2), (Role::Adc, 1)]));
        assert_eq!(card.top_champions, [(103, 20, 12), (99, 2, 1), (62, 1, 0)].map(|(champion_id, games, wins)| TopChampion { champion_id, games, wins }));
        assert_eq!(card.masteries, [Mastery { champion_id: 103, points: 300000 }]);
        assert_eq!(card.games.len(), 1);
        assert_eq!((card.games[0].role, card.games[0].queue), (Role::Unknown, Queue::Ranked5s));
    }

    #[test]
    fn an_empty_or_unexpected_card_is_not_an_answer() {
        for value in [json!(null), json!({}), json!([]), json!("x"), json!({"summonerIconId": 7}),
            json!({"positionStats": {"TOP": 1}, "soloRank": {"tier": "NONE"}, "topChampions": null})] {
            assert_eq!(parse(&value), None, "{value}");
        }
    }

    #[test]
    fn reads_champion_mastery_sorted_highest_first_and_rejects_non_arrays() {
        let parsed = parse_masteries(&json!([
            {"championId": 103, "championPoints": 85_000},
            {"championId": 0, "championPoints": 900_000},
            {"championId": 245, "championPoints": 640_000},
            {"championId": 111, "championPoints": 0}
        ])).unwrap();
        assert_eq!(parsed, [Mastery { champion_id: 245, points: 640_000 }, Mastery { champion_id: 103, points: 85_000 }]);
        assert_eq!(parse_masteries(&json!([])), Some(vec![]));
        assert_eq!(parse_masteries(&json!({"message": "unavailable"})), None);
    }

    #[test]
    fn applying_a_partial_card_preserves_already_fetched_ranks_and_masteries() {
        let mut enemy = Enemy::new("p1", "Example#EUW".into(), 1);
        enemy.solo = Some(Rank { tier: "MASTER".into(), division: "".into(), lp: 992 });
        enemy.masteries = vec![Mastery { champion_id: 245, points: 640_000 }, Mastery { champion_id: 103, points: 85_000 }];
        let partial = Card { top_champions: vec![TopChampion { champion_id: 245, games: 19, wins: 8 }], ..Card::default() };
        partial.apply(&mut enemy);
        assert_eq!(enemy.solo.as_ref().map(|r| r.lp), Some(992));
        assert_eq!(enemy.masteries.len(), 2);
        assert_eq!(enemy.top_champions.len(), 1);
    }
}
