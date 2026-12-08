use super::*;
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};

fn member(cell: i64) -> Value {
    json!({"cellId": cell, "puuid": format!("invented-{cell}"), "gameName": format!("Example{cell}"), "tagLine": "TAG",
        "nameVisibilityType": "VISIBLE", "assignedPosition": "", "championId": 0, "championPickIntent": 0})
}

fn scout(game_id: u64) -> Scout {
    Scout::new(game_id, vec![Enemy::new("invented-0", "Example0#TAG".into(), 0)], true)
}

fn game(source: GameSource, id: &str, at: u64) -> Game {
    Game { id: id.into(), at, queue: Queue::Flex, role: Role::Unknown, champion_id: 103, win: Some(true), source }
}

#[test]
fn only_visible_enemies_with_valid_ids_are_scouted() {
    let found = |members: Vec<Value>| visible_enemies(&json!({"myTeam": [member(9)], "theirTeam": members}))
        .into_iter().map(|e| (e.puuid, e.riot_id, e.cell_id)).collect::<Vec<_>>();
    assert_eq!(found(vec![member(0)]), [("invented-0".to_string(), "Example0#TAG".to_string(), 0)]);
    assert_eq!(found((0..5).map(member).collect()).len(), 5);
    for (field, value) in [
        ("nameVisibilityType", json!("HIDDEN")), ("nameVisibilityType", json!("UNHIDDEN")), ("nameVisibilityType", json!("")), ("nameVisibilityType", Value::Null),
        ("puuid", json!("")), ("puuid", Value::Null), ("puuid", json!("00000000-0000-0000-0000-000000000000")),
        ("puuid", json!("../../lol-login")), ("puuid", json!("a?b")), ("puuid", json!("a".repeat(129))),
        ("gameName", json!("")), ("gameName", json!("a\nb")), ("gameName", json!("a#b")), ("gameName", json!("a".repeat(65))), ("tagLine", json!("")),
    ] {
        let mut hidden = member(0);
        hidden[field] = value.clone();
        assert!(found(vec![hidden]).is_empty(), "{field} {value}");
    }
}

#[test]
fn ranked5s_clash_and_custom_drafts_with_visible_enemies_are_scouted() {
    for (id, scouted) in [(710, true), (700, true), (420, false), (440, false), (400, false), (450, false), (3140, false)] {
        assert_eq!(is_scoutable_draft(&json!({"gameData": {"queue": {"id": id, "mapId": 11}}}), id, false, true), scouted, "{id}");
    }
    // Custom tournament draft (queue 3130 or queue 0 + isCustomGame) is scouted when visible human enemies exist.
    let custom_3130 = json!({"gameData": {"isCustomGame": true, "queue": {"id": 3130, "mapId": 11, "gameMode": "CLASSIC"}}, "map": {"id": 11, "gameMode": "CLASSIC"}});
    let custom_0 = json!({"gameData": {"isCustomGame": true, "queue": {"id": 0, "mapId": 11, "gameMode": "CLASSIC"}}, "map": {"id": 11, "gameMode": "CLASSIC"}});
    assert!(is_scoutable_draft(&custom_3130, 3130, true, true));
    assert!(is_scoutable_draft(&custom_0, 0, true, true));
    assert!(!is_scoutable_draft(&custom_3130, 3130, true, false), "empty or bot-only custom lobby is not scouted");
    assert!(!is_scoutable_draft(&custom_0, 0, true, false));
    // Practice Tool and non-SR custom games are never scouted.
    let practice = json!({"gameData": {"isCustomGame": true, "queue": {"id": 3140, "mapId": 11, "gameMode": "PRACTICETOOL"}}, "map": {"id": 11, "gameMode": "PRACTICETOOL"}});
    let aram_custom = json!({"gameData": {"isCustomGame": true, "queue": {"id": 3130, "mapId": 12, "gameMode": "ARAM"}}, "map": {"id": 12, "gameMode": "ARAM"}});
    assert!(!is_scoutable_draft(&practice, 3140, true, true));
    assert!(!is_scoutable_draft(&aram_custom, 3130, true, true));
    // Custom lobbies accept empty/missing nameVisibilityType while still respecting HIDDEN.
    let mut custom_enemy = member(0);
    custom_enemy["nameVisibilityType"] = json!("");
    let custom_session = json!({"isCustomGame": true, "theirTeam": [custom_enemy]});
    assert_eq!(visible_enemies(&custom_session).len(), 1);
    let mut hidden_custom = member(0);
    hidden_custom["nameVisibilityType"] = json!("HIDDEN");
    assert!(visible_enemies(&json!({"isCustomGame": true, "theirTeam": [hidden_custom]})).is_empty());
}

#[test]
fn an_old_drafts_answer_is_never_published() {
    let mut current = Current { generation: 0, scout: None };
    let published = std::cell::RefCell::new(vec![]);
    let apply = |current: &mut Current, generation| current.apply(generation, |s| s.sources.card = SourceState::Ok, |s| published.borrow_mut().push(s.game_id));
    let first = current.begin(scout(1));
    assert!(apply(&mut current, first));
    let second = current.begin(scout(2));
    assert!(!apply(&mut current, first), "a new draft replaced it");
    assert_eq!(current.scout.as_ref().unwrap().0.sources.card, SourceState::Pending);
    assert!(apply(&mut current, second));
    current.end();
    assert!(!apply(&mut current, second), "the draft ended");
    current.begin(scout(2));
    assert!(!apply(&mut current, second), "the same game id again is a new lookup");
    assert_eq!(*published.borrow(), [1, 2]);
}

#[test]
fn a_repeated_command_joins_the_running_lookup_and_retries_failures_later() {
    let soon = Duration::from_secs(1);
    let late = RETRY_AFTER;
    let wanted = scout(1);
    let mut held = scout(1);
    assert!(held.answers(&wanted, late), "still running");
    held.sources = Sources { card: SourceState::Ok, opgg: SourceState::Ok, ugg: SourceState::Ok, client: SourceState::Ok };
    assert!(held.answers(&wanted, late));
    assert!(!held.answers(&scout(2), soon), "another game");
    assert!(!held.answers(&Scout::new(1, vec![], true), soon), "other enemies");
    assert!(!held.answers(&Scout::new(1, wanted.enemies.clone(), false), soon), "the setting was turned off");
    held.sources.opgg = SourceState::Partial;
    assert!(held.answers(&wanted, soon) && !held.answers(&wanted, late));
}

#[test]
fn a_game_seen_by_two_sources_is_kept_once_with_the_known_fields() {
    let mut enemy = Enemy::new("invented-0", "Example0#TAG".into(), 0);
    enemy.add_games([Game { role: Role::Mid, ..game(GameSource::Ugg, "77", 10_000_000) }]);
    enemy.add_games([game(GameSource::Opgg, "abc", 10_000_000 + 20_000)]);
    enemy.add_games([game(GameSource::Opgg, "abc", 10_000_000 + 20_000)]);
    assert_eq!(enemy.games.len(), 1);
    assert_eq!((enemy.games[0].id.as_str(), enemy.games[0].role, enemy.games[0].source), ("abc", Role::Mid, GameSource::Opgg));
    enemy.add_games([game(GameSource::Ugg, "78", 10_000_000 + SAME_GAME_MS + 20_000), Game { champion_id: 1, ..game(GameSource::Ugg, "79", 10_000_000) }]);
    assert_eq!(enemy.games.len(), 3);
    assert!(enemy.games[0].at > enemy.games[1].at, "newest first");
}

#[test]
fn past_games_become_local_games_and_met_from_your_side() {
    let past = |at, win| store::PastGame { at, queue: Queue::Ranked5s, win,
        enemies: vec![store::PastEnemy { puuid: "invented-0".into(), champion: 64, role: Role::Jungle }] };
    let mut enemy = Enemy::new("invented-0", "Example0#TAG".into(), 0);
    lookup::meet(&mut enemy, &BTreeMap::from([(7, past(1_000_000, true)), (8, past(9_000_000, false))]), GameSource::Local);
    assert_eq!(enemy.met, [Met { champion_id: 64, role: Role::Jungle, you_won: false, at: 9_000_000, queue: Queue::Ranked5s },
        Met { champion_id: 64, role: Role::Jungle, you_won: true, at: 1_000_000, queue: Queue::Ranked5s }]);
    assert_eq!(enemy.games.iter().map(|g| (g.win, g.source)).collect::<Vec<_>>(), [(Some(true), GameSource::Local), (Some(false), GameSource::Local)]);
    let mut other = Enemy::new("invented-1", "Example1#TAG".into(), 1);
    lookup::meet(&mut other, &BTreeMap::from([(7, past(1, true))]), GameSource::Local);
    assert!(other.met.is_empty() && other.games.is_empty());
}

#[test]
fn source_states_tell_whole_partial_and_failed_apart() {
    assert_eq!(SourceState::of(&[true, true]), SourceState::Ok);
    assert_eq!(SourceState::of(&[true, false]), SourceState::Partial);
    assert_eq!(SourceState::of(&[false, false]), SourceState::Failed);
    let off = Scout::new(1, vec![], false).sources;
    assert_eq!(off, Sources { card: SourceState::Pending, opgg: SourceState::Off, ugg: SourceState::Off, client: SourceState::Pending });
}

#[test]
fn the_scout_serializes_exactly_as_the_contract() {
    let mut value = scout(42);
    let enemy = &mut value.enemies[0];
    enemy.profile_icon_id = Some(5);
    enemy.solo = Some(Rank { tier: "GOLD".into(), division: "I".into(), lp: 3 });
    enemy.position_games = BTreeMap::from([(Role::Adc, 4)]);
    enemy.top_champions = vec![TopChampion { champion_id: 1, games: 2, wins: 1 }];
    enemy.masteries = vec![Mastery { champion_id: 1, points: 9 }];
    enemy.add_games([game(GameSource::Local, "7", 1)]);
    enemy.met = vec![Met { champion_id: 1, role: Role::Unknown, you_won: true, at: 1, queue: Queue::Solo }];
    assert_eq!(serde_json::to_value(&value).unwrap(), json!({"gameId": 42, "enemies": [{
        "puuid": "invented-0", "riotId": "Example0#TAG", "cellId": 0, "profileIconId": 5,
        "solo": {"tier": "GOLD", "division": "I", "lp": 3}, "flex": null, "rankChecked": null, "positionGames": {"adc": 4},
        "topChampions": [{"championId": 1, "games": 2, "wins": 1}], "masteries": [{"championId": 1, "points": 9}],
        "games": [{"id": "7", "at": 1, "queue": "flex", "role": "", "championId": 103, "win": true, "source": "local"}],
        "met": [{"championId": 1, "role": "", "youWon": true, "at": 1, "queue": "solo"}]}],
        "sources": {"card": "pending", "opgg": "pending", "ugg": "pending", "client": "pending"}}));
}

#[tokio::test]
async fn one_request_per_player_and_failures_are_not_cached() {
    let cache = lookup::Cache::<u8>::new();
    let calls = AtomicUsize::new(0);
    let fetch = |result| {
        let calls = &calls;
        async move {
            calls.fetch_add(1, Ordering::SeqCst);
            tokio::task::yield_now().await;
            result
        }
    };
    assert_eq!(cache.get_or("a", fetch(None)).await, None);
    assert_eq!(tokio::join!(cache.get_or("a", fetch(Some(1))), cache.get_or("a", fetch(Some(2)))), (Some(1), Some(1)));
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(cache.get_or("b", fetch(Some(3))).await, Some(3));
}
