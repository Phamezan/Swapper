//! Read-only full-window data from the existing LCU and rune catalogs.
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The wide page offers every reported opponent. The flyout keeps its two
/// existing fifteen-card strips and its sample-adjusted ordering.
#[tauri::command]
pub async fn full_app_matchups(
    champion_id: i64,
    position: String,
    tier: String,
) -> Result<crate::runes::ChampionCountersView, String> {
    use crate::runes::{counters, counters_view, data, lolalytics};
    let names = data::champion_names().await.map_err(|e| e.to_string())?;
    let name = names.get(&champion_id).cloned().ok_or("Unknown champion")?;
    let slug = lolalytics::champion_slug(&name).ok_or("Unknown champion")?;
    let lane = lolalytics::lane(&position);
    let found = counters::load(&slug, champion_id, lane, &tier)
        .await
        .map_err(|e| e.to_string())?;
    let Some(found) = found else {
        return Ok(crate::runes::champion_counters_view(champion_id, Some(&position), &tier).await);
    };
    let rows = found
        .value
        .rows
        .iter()
        .map(|row| counters_view::CounterRowView {
            champion_id: row.champion_id,
            name: names
                .get(&row.champion_id)
                .cloned()
                .unwrap_or_else(|| format!("Champion {}", row.champion_id)),
            win_pct: row.vs_win_pct,
            delta: row.vs_win_pct - row.all_win_pct,
            games: row.games,
            prev_games: row.prev_games,
            low_sample: row.games + row.prev_games < crate::runes::matchup::MIN_MATCHUP_GAMES,
        })
        .collect();
    Ok(crate::runes::ChampionCountersView {
        champion_id,
        champion_name: name,
        position,
        best_into: Vec::new(),
        beats: rows,
        unavailable: false,
        stale: found.stale,
        updated_at: found.fetched_at,
    })
}

#[derive(Serialize)]
pub struct RuneCatalog {
    trees: Vec<crate::runes::view::RuneTreeView>,
    shards: Vec<crate::runes::view::RuneRowView>,
}

#[tauri::command]
pub async fn full_app_item_names() -> Result<std::collections::HashMap<i64, String>, String> {
    let catalog = crate::runes::items::catalog().await.map_err(|e| e.to_string())?;
    Ok((*catalog.names()).clone())
}

#[tauri::command]
pub async fn full_app_item_details() -> Result<std::collections::HashMap<i64, crate::runes::items::ItemInfo>, String> {
    let catalog = crate::runes::items::catalog().await.map_err(|e| e.to_string())?;
    Ok((*catalog.details()).clone())
}

#[tauri::command]
pub async fn full_app_rune_catalog() -> Result<RuneCatalog, String> {
    let catalog = crate::runes::data::catalog()
        .await
        .map_err(|e| e.to_string())?;
    let stats = crate::runes::stats::Aggregate::default();
    Ok(RuneCatalog {
        trees: crate::runes::view::build_trees(&catalog, &stats),
        shards: crate::runes::view::build_shards(&catalog, &stats),
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftMember {
    champion_id: i64,
    position: String,
    local: bool,
    /// The pick is completed; otherwise `champion_id` is a hover or pick intent.
    locked: bool,
    /// -1 when League does not say.
    cell_id: i64,
    /// The pick intent or an unlocked hover; 0 if none.
    hover_id: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftTurn {
    id: i64,
    cell_id: i64,
    ally: bool,
    kind: &'static str,
    champion_id: i64,
    completed: bool,
    in_progress: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftTimer {
    phase: String,
    remaining_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub supported: Option<bool>,
    /// 0 until the gameflow session has named it.
    queue_id: i64,
    /// True for Ranked 5s, Clash, and SR custom/tournament drafts with visible enemies.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    scoutable: bool,
    #[serde(skip)]
    is_custom: bool,
    #[serde(skip)]
    has_custom_enemies: bool,
    local_cell_id: i64,
    /// Every ban and pick, in draft order.
    turns: Vec<DraftTurn>,
    allies: Vec<DraftMember>,
    enemies: Vec<DraftMember>,
    bans: Vec<i64>,
    ally_bans: Vec<i64>,
    enemy_bans: Vec<i64>,
    can_lock: bool,
    /// On your ban turn: the champion you are hovering to ban (0 for none yet).
    #[serde(skip_serializing_if = "Option::is_none")]
    ban_turn: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pickable: Option<Vec<i64>>,
    timer: Option<DraftTimer>,
}

pub(crate) fn draft_from(value: &Value) -> Draft {
    let local = value["localPlayerCellId"].as_i64();
    let actions = || {
        value["actions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_array)
            .flatten()
    };
    let picks = || actions().filter(|action| action["type"] == "pick");
    let locked = |member: &Value| picks().any(|action| {
        action["completed"] == true
            && member["cellId"].as_i64().is_some()
            && action["actorCellId"] == member["cellId"]
    });
    let members = |field: &str| {
        value[field]
            .as_array()
            .into_iter()
            .flatten()
            .map(|member| DraftMember {
                champion_id: Some(member["championId"].as_i64().unwrap_or(0))
                    .filter(|id| *id > 0)
                    .or(member["championPickIntent"].as_i64())
                    .unwrap_or(0)
                    .max(0),
                position: member["assignedPosition"]
                    .as_str()
                    .unwrap_or("")
                    .to_string(),
                local: field == "myTeam" && local.is_some() && member["cellId"].as_i64() == local,
                locked: locked(member),
                cell_id: member["cellId"].as_i64().unwrap_or(-1),
                hover_id: [&member["championPickIntent"], &member["championId"]]
                    .into_iter()
                    .find_map(|id| id.as_i64().filter(|id| *id > 0 && !locked(member)))
                    .unwrap_or(0),
            })
            .collect()
    };
    let turns = actions()
        .filter_map(|action| {
            let kind = match action["type"].as_str()? {
                "ban" => "ban",
                "pick" => "pick",
                _ => return None,
            };
            let cell_id = action["actorCellId"].as_i64()?;
            let on_my_team = || value["myTeam"].as_array().into_iter().flatten()
                .any(|member| member["cellId"].as_i64() == Some(cell_id));
            Some(DraftTurn {
                id: action["id"].as_i64().unwrap_or(0),
                cell_id,
                ally: action["isAllyAction"].as_bool().unwrap_or_else(on_my_team),
                kind,
                champion_id: action["championId"].as_i64().unwrap_or(0).max(0),
                completed: action["completed"] == true,
                in_progress: action["isInProgress"] == true,
            })
        })
        .collect();
    let bans = actions()
        .filter(|action| action["type"] == "ban" && action["completed"] == true)
        .filter_map(|action| action["championId"].as_i64())
        .filter(|id| *id > 0)
        .collect();
    let team_bans = |field: &str| {
        actions()
            .filter(|action| action["type"] == "ban" && action["completed"] == true)
            .filter(|action| {
                let actor = action["actorCellId"].as_i64();
                actor.is_some() && value[field].as_array().into_iter().flatten()
                    .any(|member| member["cellId"].as_i64() == actor)
            })
            .filter_map(|action| action["championId"].as_i64())
            .filter(|id| *id > 0)
            .collect()
    };
    let can_lock = local.is_some() && value["timer"]["phase"] == "BAN_PICK"
        && picks().any(|action| action["actorCellId"].as_i64() == local
            && action["completed"] != true && action["isInProgress"] == true);
    let ban_turn = (local.is_some() && value["timer"]["phase"] == "BAN_PICK")
        .then(|| actions().find(|action| action["type"] == "ban" && action["actorCellId"].as_i64() == local
            && action["completed"] != true && action["isInProgress"] == true))
        .flatten()
        .map(|action| action["championId"].as_i64().unwrap_or(0).max(0));
    let timer = value["timer"]["phase"].as_str().map(|phase| DraftTimer {
        phase: phase.to_string(),
        remaining_ms: value["timer"]["adjustedTimeLeftInPhase"]
            .as_i64()
            .unwrap_or(0)
            .max(0),
    });
    let queue_id = value["queueId"].as_i64().unwrap_or(0).max(0);
    let is_custom = value["isCustomGame"] == true || crate::ranked5s::is_custom_queue(queue_id);
    let has_custom_enemies = crate::ranked5s::has_visible_enemies(value, true);
    let scoutable = crate::ranked5s::is_scout_queue(queue_id) || (is_custom && has_custom_enemies);
    Draft {
        supported: None,
        queue_id,
        scoutable,
        is_custom,
        has_custom_enemies,
        local_cell_id: local.unwrap_or(-1),
        turns,
        allies: members("myTeam"),
        enemies: members("theirTeam"),
        bans,
        ally_bans: team_bans("myTeam"),
        enemy_bans: team_bans("theirTeam"),
        can_lock,
        ban_turn,
        pickable: None,
        timer,
    }
}

impl Draft {
    /// The parts of a draft only the gameflow session knows.
    pub(crate) fn set_gameflow(&mut self, gameflow: &Value) {
        let supported = crate::game_mode::supports_rift(gameflow);
        self.set_supported(Some(supported));
        let queue = crate::ranked5s::queue_of(gameflow);
        if queue > 0 {
            self.queue_id = queue;
        }
        if gameflow["gameData"]["isCustomGame"] == true {
            self.is_custom = true;
        }
        self.scoutable = supported && crate::ranked5s::is_scoutable_draft(gameflow, self.queue_id, self.is_custom, self.has_custom_enemies);
    }

    /// A pushed session may not name its queue; it is still the draft seen before.
    pub(crate) fn keep_queue(&mut self, last: Option<&Draft>) {
        if self.queue_id == 0 {
            self.queue_id = last.map_or(0, |draft| draft.queue_id);
        }
        if !self.is_custom {
            self.is_custom = last.is_some_and(|draft| draft.is_custom);
        }
        if self.supported != Some(false) {
            self.scoutable = crate::ranked5s::is_scout_queue(self.queue_id)
                || (self.is_custom && self.has_custom_enemies)
                || (last.is_some_and(|draft| draft.scoutable) && self.queue_id == 0 && self.has_custom_enemies);
        }
    }

    pub(crate) fn set_supported(&mut self, supported: Option<bool>) {
        self.supported = supported;
        if supported == Some(false) {
            self.scoutable = false;
            self.turns.clear();
            self.allies.clear();
            self.enemies.clear();
            self.bans.clear();
            self.ally_bans.clear();
            self.enemy_bans.clear();
            self.can_lock = false;
            self.ban_turn = None;
            self.pickable = None;
        }
    }
}

#[tauri::command]
pub async fn full_app_draft() -> Result<Draft, String> {
    let client = crate::runes::lcu().await.map_err(|e| e.to_string())?;
    let session: Value = crate::runes::lcu_get(&client, "/lol-champ-select/v1/session")
        .await
        .map_err(|e| e.to_string())?;
    let mut draft = draft_from(&session);
    draft.pickable = crate::runes::lcu_get(&client, "/lol-champ-select/v1/pickable-champion-ids")
        .await.ok();
    if let Ok(gameflow) = crate::runes::lcu_get::<Value>(&client, "/lol-gameflow/v1/session").await {
        draft.set_gameflow(&gameflow);
    }
    Ok(draft)
}

#[derive(Serialize, Deserialize)]
pub struct Ability {
    key: String,
    name: String,
    icon: Option<String>,
}

fn ability_path(spell: &Value) -> Option<&str> {
    let path = spell["abilityIconPath"].as_str()?;
    (path.starts_with("/lol-game-data/assets/") && !path.contains("..") && !path.contains('\\'))
        .then_some(path)
}

fn ability_entries(champion: &Value) -> Vec<(&'static str, String, Option<&str>)> {
    let mut entries = Vec::with_capacity(5);
    if let Some(passive) = champion.get("passive").filter(|p| p.is_object()) {
        entries.push((
            "P",
            passive["name"].as_str().unwrap_or("").into(),
            ability_path(passive),
        ));
    }
    for (index, spell) in champion["spells"].as_array().into_iter().flatten().take(4).enumerate() {
        entries.push((
            ["Q", "W", "E", "R"][index],
            spell["name"].as_str().unwrap_or("").into(),
            ability_path(spell),
        ));
    }
    entries
}

#[tauri::command]
pub async fn full_app_abilities(champion_id: i64) -> Result<Vec<Ability>, String> {
    if champion_id <= 0 {
        return Err("Unknown champion.".into());
    }
    let path = crate::vault::data_root()?
        .join("art")
        .join(format!("abilities-{champion_id}.json"));
    let cached_path = path.clone();
    let cached = tokio::task::spawn_blocking(move || {
        if std::fs::metadata(&cached_path).ok()?.len() > 1024 * 1024 {
            return None;
        }
        serde_json::from_slice::<Vec<Ability>>(&std::fs::read(cached_path).ok()?)
            .ok()
            .filter(|abilities| abilities.iter().any(|ability| ability.key == "P"))
    })
    .await
    .unwrap_or(None);
    if let Some(abilities) = cached {
        return Ok(abilities);
    }
    let champion: Value = crate::runes::game_data::json(&format!(
        "/lol-game-data/assets/v1/champions/{champion_id}.json"
    ))
    .await
    .map_err(|e| e.to_string())?;
    // Concurrent; game_data::fetch_bytes already bounds CDN requests. join_all keeps P/Q/W/E/R order.
    let abilities: Vec<Ability> = futures_util::future::join_all(
        ability_entries(&champion).into_iter().map(|(key, name, asset)| async move {
            let icon = match asset {
                Some(asset) => crate::runes::game_data::fetch_bytes(asset)
                    .await
                    .ok()
                    .filter(|bytes| bytes.len() <= 256 * 1024 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"))
                    .map(|bytes| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))),
                None => None,
            };
            Ability { key: key.into(), name, icon }
        }),
    )
    .await;
    if abilities.len() == 5 && abilities.iter().all(|ability| ability.icon.is_some()) {
        if let Ok(bytes) = serde_json::to_vec(&abilities) {
            let _ = tokio::task::spawn_blocking(move || {
                std::fs::create_dir_all(path.parent()?).ok()?;
                let pending = path.with_extension("tmp");
                std::fs::write(&pending, bytes).ok()?;
                std::fs::rename(pending, path).ok()
            })
            .await;
        }
    }
    Ok(abilities)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn draft_exposes_team_bans_and_only_the_local_pick_turn() {
        let mut session = json!({"localPlayerCellId": 2,
            "timer": {"phase": "BAN_PICK"},
            "myTeam": [{"cellId": 2}], "theirTeam": [{"cellId": 7}],
            "actions": [[
                {"actorCellId": 7, "type": "ban", "completed": true, "championId": 157},
                {"actorCellId": 2, "type": "ban", "completed": true, "championId": 777},
                {"actorCellId": 2, "type": "ban", "completed": false, "championId": 103},
                {"actorCellId": 2, "type": "pick", "completed": false, "isInProgress": true}
            ]]});
        let draft = draft_from(&session);
        assert_eq!(draft.ally_bans, vec![777]);
        assert_eq!(draft.enemy_bans, vec![157]);
        assert!(draft.can_lock);
        assert_eq!(draft.ban_turn, None, "a pending ban that isn't in progress is not your ban turn");
        let mut banning = session.clone();
        banning["actions"][0][2]["isInProgress"] = json!(true);
        banning["actions"][0][3]["isInProgress"] = json!(false);
        assert_eq!(draft_from(&banning).ban_turn, Some(103));
        assert!(!draft_from(&banning).can_lock, "a ban turn is not a pick turn");
        banning["actions"][0][2]["championId"] = json!(0);
        assert_eq!(draft_from(&banning).ban_turn, Some(0), "your ban turn before hovering anyone");
        for (field, value) in [("isInProgress", json!(false)), ("completed", json!(true)),
            ("type", json!("ban")), ("actorCellId", json!(7))] {
            let mut other = session.clone();
            other["actions"][0][3][field] = value;
            assert!(!draft_from(&other).can_lock, "{field}");
        }
        session["timer"]["phase"] = json!("PLANNING");
        assert!(!draft_from(&session).can_lock);
        session["timer"]["phase"] = json!("BAN_PICK");
        session["localPlayerCellId"] = Value::Null;
        assert!(!draft_from(&session).can_lock);
    }
    #[test]
    fn draft_preserves_hidden_slots_and_only_completed_bans() {
        let draft = draft_from(
            &json!({"localPlayerCellId": 2, "myTeam": [{"cellId":2,"championId":103,"assignedPosition":"middle"}], "theirTeam":[{"championId":0},{"championId":238}], "actions":[[{"type":"ban","completed":true,"championId":222},{"type":"ban","completed":false,"championId":23},{"type":"pick","completed":true,"championId":1}]]}),
        );
        assert!(draft.allies[0].local);
        assert_eq!(draft.enemies.len(), 2);
        assert_eq!(draft.enemies[0].champion_id, 0);
        assert_eq!(draft.bans, vec![222]);
        assert!(draft.timer.is_none());
        let hovering = draft_from(
            &json!({"localPlayerCellId": 1, "timer": {"phase": "BAN_PICK", "adjustedTimeLeftInPhase": 21500}, "myTeam": [{"cellId":1,"championId":0,"championPickIntent":103},{"cellId":2,"championId":64}], "actions":[[{"type":"pick","actorCellId":2,"completed":true,"championId":64},{"type":"pick","actorCellId":1,"completed":false,"championId":0}]]}),
        );
        assert_eq!(hovering.allies[0].champion_id, 103);
        assert!(!hovering.allies[0].locked);
        assert!(hovering.allies[1].locked);
        assert_eq!(hovering.timer.as_ref().map(|t| t.remaining_ms), Some(21500));
        assert!(draft_from(&json!({"myTeam":[{}]}))
            .allies
            .iter()
            .all(|member| !member.local));
    }
    #[test]
    fn a_ranked_5s_session_lists_every_turn_with_its_side() {
        // Your team sits on cells 5-9; League leaves every position empty.
        let member = |cell: i64| json!({"cellId": cell, "championId": 0, "championPickIntent": 0, "assignedPosition": "",
            "nameVisibilityType": "VISIBLE", "puuid": format!("invented-{cell}"), "gameName": "Example", "tagLine": "TAG"});
        let action = |id: i64, kind: &str| json!({"id": id, "actorCellId": id % 10, "type": kind, "championId": 0, "completed": false,
            "isInProgress": false, "isAllyAction": id % 10 >= 5});
        let mut session = json!({"localPlayerCellId": 7, "queueId": 0,
            "myTeam": (5..10).map(member).collect::<Vec<_>>(), "theirTeam": (0..5).map(member).collect::<Vec<_>>(),
            "actions": [
                (0..10).map(|id| action(id, "ban")).collect::<Vec<_>>(),
                [json!({"id": 100, "actorCellId": -1, "type": "ten_bans_reveal"}), json!({"id": 101, "actorCellId": -1, "type": "phase_transition"})],
                (10..20).map(|id| action(id, "pick")).collect::<Vec<_>>(),
            ]});
        let before = draft_from(&session);
        assert_eq!(before.turns.iter().map(|t| t.id).collect::<Vec<_>>(), (0..20).collect::<Vec<_>>());
        assert!(before.turns.iter().all(|t| t.ally == (t.cell_id >= 5)));
        assert_eq!(before.turns.iter().filter(|t| t.kind == "ban").count(), 10);
        assert_eq!(before.enemies.iter().map(|m| m.cell_id).collect::<Vec<_>>(), [0, 1, 2, 3, 4]);
        session["theirTeam"][1]["championPickIntent"] = json!(103);
        let intent = draft_from(&session);
        assert_ne!(before, intent, "a hover change is emitted");
        session["actions"][0][0]["isInProgress"] = json!(true);
        assert_ne!(intent, draft_from(&session), "a turn change is emitted");
        session["theirTeam"][2]["championId"] = json!(64);
        session["actions"][0][0].as_object_mut().unwrap().remove("isAllyAction");
        session["actions"][0][6].as_object_mut().unwrap().remove("isAllyAction");
        let mut draft = draft_from(&session);
        assert_eq!(draft.enemies.iter().map(|m| m.hover_id).collect::<Vec<_>>(), [0, 103, 64, 0, 0]);
        assert!(!draft.turns[0].ally && draft.turns[6].ally, "cell membership decides without isAllyAction");
        session["actions"][2][2]["completed"] = json!(true);
        assert_eq!(draft_from(&session).enemies[2].hover_id, 0, "a locked pick is not a hover");
        assert_eq!((draft.queue_id, draft.local_cell_id), (0, 7));
        draft.set_gameflow(&json!({"gameData": {"queue": {"id": 710, "mapId": 11}}}));
        let mut pushed = draft_from(&session);
        pushed.keep_queue(Some(&draft));
        let value = serde_json::to_value(&pushed).unwrap();
        assert_eq!(value["queueId"], 710);
        assert_eq!(value["scoutable"], true);
        assert_eq!(value["localCellId"], 7);
        assert_eq!(value["turns"][0], json!({"id": 0, "cellId": 0, "ally": false, "kind": "ban", "championId": 0, "completed": false, "inProgress": true}));
        assert_eq!(value["enemies"][1]["hoverId"], 103);
        assert_eq!(value["enemies"][1]["cellId"], 1);
    }
    #[test]
    fn clash_and_custom_tournament_drafts_mark_scoutable_without_affecting_soloq_or_practice_tool() {
        let enemy = json!({"cellId": 0, "championId": 0, "nameVisibilityType": "", "puuid": "invented-0", "gameName": "Enemy", "tagLine": "EUW"});
        let custom_session = json!({"localPlayerCellId": 5, "queueId": 0, "isCustomGame": true, "myTeam": [], "theirTeam": [enemy]});
        let mut custom = draft_from(&custom_session);
        assert!(custom.scoutable);
        custom.set_gameflow(&json!({"gameData": {"isCustomGame": true, "queue": {"id": 0, "mapId": 11, "gameMode": "CLASSIC"}}, "map": {"id": 11, "gameMode": "CLASSIC"}}));
        assert!(custom.scoutable);
        let mut pushed = draft_from(&json!({"localPlayerCellId": 5, "queueId": 0, "myTeam": [], "theirTeam": [enemy]}));
        pushed.keep_queue(Some(&custom));
        assert!(pushed.scoutable, "pushed updates keep custom scoutability");

        let mut clash = draft_from(&json!({"localPlayerCellId": 5, "queueId": 0, "myTeam": [], "theirTeam": []}));
        clash.set_gameflow(&json!({"gameData": {"queue": {"id": 700, "mapId": 11, "gameMode": "CLASSIC"}}}));
        assert!(clash.scoutable);

        let mut solo = draft_from(&json!({"localPlayerCellId": 5, "queueId": 0, "myTeam": [], "theirTeam": []}));
        solo.set_gameflow(&json!({"gameData": {"queue": {"id": 420, "mapId": 11, "gameMode": "CLASSIC"}}}));
        assert!(!solo.scoutable);

        let mut practice = draft_from(&custom_session);
        practice.set_gameflow(&json!({"gameData": {"isCustomGame": true, "queue": {"id": 3140, "mapId": 11, "gameMode": "PRACTICETOOL"}}, "map": {"id": 11, "gameMode": "PRACTICETOOL"}}));
        assert!(!practice.scoutable);
    }
    #[test]
    fn ability_paths_stay_in_game_data() {
        assert!(
            ability_path(&json!({"abilityIconPath":"/lol-game-data/assets/ASSETS/q.png"}))
                .is_some()
        );
        for path in [
            "https://example.com/q.png",
            "/lol-game-data/assets/../secret",
            "/lol-game-data/assets/\\secret",
        ] {
            assert!(ability_path(&json!({"abilityIconPath":path})).is_none());
        }
    }
    #[test]
    fn ability_entries_include_passive_first_and_validate_paths() {
        let champion = json!({
            "passive": { "name": "Staggering Blow", "abilityIconPath": "/lol-game-data/assets/p.png" },
            "spells": [
                { "name": "Dredge Line", "abilityIconPath": "/lol-game-data/assets/q.png" },
                { "name": "Titan's Wrath", "abilityIconPath": "https://bad.example/w.png" },
                { "name": "Riptide", "abilityIconPath": "/lol-game-data/assets/e.png" },
                { "name": "Depth Charge", "abilityIconPath": "/lol-game-data/assets/r.png" }
            ]
        });
        let entries = ability_entries(&champion);
        assert_eq!(entries.len(), 5);
        assert_eq!(entries[0], ("P", "Staggering Blow".to_string(), Some("/lol-game-data/assets/p.png")));
        assert_eq!(entries[1].0, "Q");
        assert_eq!(entries[2], ("W", "Titan's Wrath".to_string(), None));
        assert_eq!(entries[4].0, "R");
        let no_passive = json!({ "spells": [{ "name": "Q", "abilityIconPath": "/lol-game-data/assets/q.png" }] });
        let without_passive = ability_entries(&no_passive);
        assert_eq!(without_passive.len(), 1);
        assert_eq!(without_passive[0].0, "Q");
    }
}

/// One champion in the signed-in player's pool, from League Client's champion mastery (read-only).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolChampion {
    pub champion_id: i64,
    pub points: i64,
    /// Epoch ms of the last game on this champion (0 when unknown).
    pub last_played: i64,
}

/// The most-played champions (by mastery points), at most `limit`. Empty when the client is closed.
pub fn pool_from_mastery(value: &Value, limit: usize) -> Vec<PoolChampion> {
    let mut pool: Vec<PoolChampion> = value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            Some(PoolChampion {
                champion_id: entry["championId"].as_i64().filter(|id| *id > 0)?,
                points: entry["championPoints"].as_i64().unwrap_or(0),
                last_played: entry["lastPlayTime"].as_i64().unwrap_or(0),
            })
        })
        .collect();
    pool.sort_by(|a, b| b.points.cmp(&a.points));
    pool.truncate(limit);
    pool
}

#[tauri::command]
pub async fn full_app_champion_pool() -> Result<Vec<PoolChampion>, String> {
    let client = crate::runes::lcu().await.map_err(|e| e.to_string())?;
    let mastery: Value = crate::runes::lcu_get(&client, "/lol-champion-mastery/v1/local-player/champion-mastery")
        .await
        .map_err(|e| e.to_string())?;
    Ok(pool_from_mastery(&mastery, 12))
}

#[cfg(test)]
mod pool_tests {
    #[test]
    fn pool_is_top_mastery_with_last_played() {
        let value = serde_json::json!([
            {"championId": 266, "championPoints": 900, "lastPlayTime": 5},
            {"championId": 103, "championPoints": 5000, "lastPlayTime": 9},
            {"championId": 0, "championPoints": 99999},
            {"championId": 86, "championPoints": 10}
        ]);
        let pool = super::pool_from_mastery(&value, 2);
        assert_eq!(pool.iter().map(|c| c.champion_id).collect::<Vec<_>>(), vec![103, 266]);
        assert_eq!(pool[0].last_played, 9);
        assert!(super::pool_from_mastery(&serde_json::json!({}), 5).is_empty());
    }
}
