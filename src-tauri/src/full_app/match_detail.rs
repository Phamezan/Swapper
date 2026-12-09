use crate::full_app::{self, model, search};
use crate::runes::ugg_record::{self, SEASON_ID};
use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::OnceLock, time::Duration};
use tauri::{Emitter, Manager};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    participant_id: u64,
    team_id: u64,
    champion_id: i64,
    riot_id: String,
    me: bool,
    role: String,
    level: Option<u64>,
    spells: Vec<i64>,
    perks: Vec<i64>,
    keystone: Option<i64>,
    secondary_style: Option<i64>,
    kills: Option<u64>,
    deaths: Option<u64>,
    assists: Option<u64>,
    cs: Option<u64>,
    damage: Option<u64>,
    gold: Option<u64>,
    vision: Option<u64>,
    damage_taken: Option<u64>,
    wards_placed: Option<u64>,
    wards_killed: Option<u64>,
    items: Vec<i64>,
    placement: Option<u8>,
    score: Option<f64>,
    rank: Option<MatchRank>,
    rank_loaded: bool,
    stats: BTreeMap<String, Value>,
}

#[derive(Clone, Serialize, Deserialize)]
struct MatchRank {
    tier: String,
    division: String,
    lp: Option<u64>,
    queue: String,
}

fn rank_for_match(value: &Value, game_queue: &str) -> Option<MatchRank> {
    let solo = ("RANKED_SOLO_5x5", "Solo/Duo");
    let flex = ("RANKED_FLEX_SR", "Flex");
    let queues = if game_queue == "flex" {
        [flex, solo]
    } else {
        [solo, flex]
    };
    queues.into_iter().find_map(|(key, queue)| {
        let ranked = value["queueMap"][key]
            .as_object()
            .map(|_| &value["queueMap"][key])
            .or_else(|| {
                value["queues"]
                    .as_array()?
                    .iter()
                    .find(|q| q["queueType"] == key)
            })?;
        let tier = ranked["tier"].as_str()?;
        if !matches!(
            tier,
            "IRON"
                | "BRONZE"
                | "SILVER"
                | "GOLD"
                | "PLATINUM"
                | "EMERALD"
                | "DIAMOND"
                | "MASTER"
                | "GRANDMASTER"
                | "CHALLENGER"
        ) {
            return None;
        }
        let division = if matches!(tier, "MASTER" | "GRANDMASTER" | "CHALLENGER") {
            ""
        } else {
            ranked["division"]
                .as_str()
                .filter(|d| matches!(*d, "I" | "II" | "III" | "IV"))
                .unwrap_or("")
        };
        Some(MatchRank {
            tier: tier.into(),
            division: division.into(),
            lp: ranked["leaguePoints"].as_u64(),
            queue: queue.into(),
        })
    })
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Objective {
    label: String,
    kills: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    team_id: u64,
    win: Option<bool>,
    objectives: Vec<Objective>,
    /// Banned champion ids in pick order; empty for blind modes and older saves.
    #[serde(default)]
    bans: Vec<i64>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Detail {
    game: model::Game,
    players: Vec<Player>,
    teams: Vec<Team>,
    timeline: Option<Timeline>,
    /// Set to `"ugg"` when loaded via the online fallback instead of League Client.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<String>,
}

fn extract_stats(stats: &Value) -> BTreeMap<String, Value> {
    stats
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, value)| value.is_number() || value.is_boolean())
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Timeline {
    frames: Vec<TimelineFrame>,
    events: Vec<TimelineEvent>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineFrame {
    timestamp: u64,
    gold_diff: i64,
    blue_gold: i64,
    red_gold: i64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEvent {
    timestamp: u64,
    team_id: u64,
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    killer_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    victim_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<TimelinePosition>,
}

#[derive(Clone, Serialize, Deserialize)]
struct TimelinePosition {
    x: u64,
    y: u64,
}

fn timeline_position(value: &Value) -> Option<TimelinePosition> {
    let x = value["x"].as_u64().filter(|x| *x <= 15000)?;
    let y = value["y"].as_u64().filter(|y| *y <= 15000)?;
    Some(TimelinePosition { x, y })
}

fn timeline_from_participants(
    value: &Value,
    participants: &[Value],
    map_id: u64,
) -> Option<Timeline> {
    let sides: BTreeMap<_, _> = participants
        .iter()
        .filter_map(|p| Some((p["participantId"].as_u64()?, p["teamId"].as_u64()?)))
        .collect();
    if sides.len() != 10
        || sides.values().filter(|&&side| side == 100).count() != 5
        || sides.values().filter(|&&side| side == 200).count() != 5
    {
        return None;
    }
    let source = value["frames"].as_array()?;
    let frames: Vec<_> = source
        .iter()
        .map(|frame| {
            let mut totals = [0i64; 2];
            for (&id, &side) in &sides {
                let p = &frame["participantFrames"][id.to_string()];
                if p["participantId"].as_u64() != Some(id) {
                    return None;
                }
                let gold = p["totalGold"].as_i64().filter(|gold| *gold >= 0)?;
                let index = usize::from(side == 200);
                totals[index] = totals[index].checked_add(gold)?;
            }
            Some(TimelineFrame {
                timestamp: frame["timestamp"].as_u64()?,
                gold_diff: totals[0].checked_sub(totals[1])?,
                blue_gold: totals[0],
                red_gold: totals[1],
            })
        })
        .collect::<Option<Vec<_>>>()?;
    if frames.len() < 2
        || frames
            .windows(2)
            .any(|pair| pair[0].timestamp >= pair[1].timestamp)
    {
        return None;
    }
    let start = frames.first()?.timestamp;
    let end = frames.last()?.timestamp;
    let mut events: Vec<_> = source
        .iter()
        .filter_map(|f| f["events"].as_array())
        .flatten()
        .filter_map(|event| {
            let timestamp = event["timestamp"]
                .as_u64()
                .filter(|time| *time >= start && *time <= end)?;
            if event["type"].as_str()? == "CHAMPION_KILL" {
                let killer_id = event["killerId"].as_u64()?;
                let victim_id = event["victimId"].as_u64()?;
                let team_id = *sides.get(&killer_id)?;
                if team_id == *sides.get(&victim_id)? {
                    return None;
                }
                return Some(TimelineEvent {
                    timestamp,
                    team_id,
                    label: "Champion kill".into(),
                    killer_id: Some(killer_id),
                    victim_id: Some(victim_id),
                    position: (map_id == 11)
                        .then(|| timeline_position(&event["position"]))
                        .flatten(),
                });
            }
            let (label, team_id) = match event["type"].as_str()? {
                "BUILDING_KILL" => {
                    let label = match event["buildingType"].as_str()? {
                        "TOWER_BUILDING" => "Tower",
                        "INHIBITOR_BUILDING" => "Inhibitor",
                        _ => return None,
                    };
                    // The building's teamId is the side that LOST it, even for minion kills.
                    let team = match event["teamId"].as_u64()? {
                        100 => 200,
                        200 => 100,
                        _ => return None,
                    };
                    (label, team)
                }
                "ELITE_MONSTER_KILL" => {
                    let label = match event["monsterType"].as_str()? {
                        "DRAGON" if event["monsterSubType"] == "ELDER_DRAGON" => "Elder",
                        "DRAGON" => "Dragon",
                        "BARON_NASHOR" => "Baron",
                        "RIFTHERALD" => "Herald",
                        "HORDE" => "Grub",
                        _ => return None,
                    };
                    let team = event["killerTeamId"]
                        .as_u64()
                        .filter(|team| *team == 100 || *team == 200)
                        .or_else(|| {
                            event["killerId"]
                                .as_u64()
                                .and_then(|id| sides.get(&id).copied())
                        })?;
                    (label, team)
                }
                _ => return None,
            };
            Some(TimelineEvent {
                timestamp,
                team_id,
                label: label.into(),
                killer_id: None,
                victim_id: None,
                position: None,
            })
        })
        .collect();
    events.sort_by_key(|event| event.timestamp);
    Some(Timeline { frames, events })
}

fn objectives(team: &Value) -> Vec<Objective> {
    [
        ("Dragons", "dragonKills", "dragon"),
        ("Heralds", "riftHeraldKills", "riftHerald"),
        ("Grubs", "hordeKills", "horde"),
        ("Barons", "baronKills", "baron"),
        ("Towers", "towerKills", "tower"),
        ("Inhibitors", "inhibitorKills", "inhibitor"),
    ]
    .into_iter()
    .filter_map(|(label, legacy, nested)| {
        team[legacy]
            .as_u64()
            .or_else(|| team["objectives"][nested]["kills"].as_u64())
            .map(|kills| Objective {
                label: label.into(),
                kills,
            })
    })
    .collect()
}

/// A team's bans in pick order; a skipped ban (-1) is left out.
fn bans(team: &Value) -> Vec<i64> {
    let mut bans: Vec<(i64, i64)> = team["bans"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|ban| Some((ban["pickTurn"].as_i64().unwrap_or(0), ban["championId"].as_i64().filter(|id| *id > 0)?)))
        .collect();
    bans.sort_by_key(|(turn, _)| *turn);
    bans.into_iter().map(|(_, id)| id).collect()
}

fn parse(value: &Value, summoner: &model::Summoner) -> Result<Detail, String> {
    let game = model::game(value, summoner)
        .ok_or("This match isn't available for your account.")?;
    let participants = value["participants"]
        .as_array()
        .ok_or("Players couldn't load. Try again.")?;
    let identities = value["participantIdentities"]
        .as_array()
        .ok_or("Players couldn't load. Try again.")?;
    let scores = model::performance_scores(participants);
    // Same per-team assignment as the history rows, so labels and lane opponents agree.
    let roles = model::assigned_roles(value);
    let players: Vec<_> = participants
        .iter()
        .enumerate()
        .filter_map(|(index, p)| {
            let id = p["participantId"].as_u64()?;
            let identity = identities.iter().find(|i| i["participantId"] == id);
            let who = identity.map(|i| &i["player"]);
            let riot_id = who
                .map(|who| {
                    let name = who["gameName"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .or_else(|| who["summonerName"].as_str())
                        .unwrap_or("");
                    match who["tagLine"]
                        .as_str()
                        .filter(|s| !s.is_empty() && !name.is_empty())
                    {
                        Some(tag) => format!("{name}#{tag}"),
                        None => name.into(),
                    }
                })
                .unwrap_or_default();
            let me = who.is_some_and(|who| {
                who["puuid"] == summoner.puuid
                    || (who["puuid"].as_str().unwrap_or("").is_empty()
                        && summoner.summoner_id != 0
                        && who["summonerId"] == summoner.summoner_id)
            });
            let s = &p["stats"];
            let n = |key: &str| s[key].as_u64();
            let score = scores.as_ref().map(|scores| scores[index]);
            Some(Player {
                participant_id: id,
                team_id: p["teamId"].as_u64()?,
                champion_id: p["championId"].as_i64()?,
                riot_id,
                me,
                role: roles
                    .get(index)
                    .copied()
                    .filter(|role| !role.is_empty())
                    .unwrap_or_else(|| model::role(p))
                    .into(),
                level: n("champLevel"),
                spells: ["spell1Id", "spell2Id"]
                    .iter()
                    .filter_map(|key| p[*key].as_i64().filter(|id| *id > 0))
                    .collect(),
                perks: (0..9)
                    .filter_map(|i| s[format!("perk{i}")].as_i64().filter(|id| *id > 0))
                    .collect(),
                keystone: s["perk0"].as_i64().filter(|id| *id > 0),
                secondary_style: s["perkSubStyle"].as_i64().filter(|id| *id > 0),
                kills: n("kills"),
                deaths: n("deaths"),
                assists: n("assists"),
                cs: n("totalMinionsKilled")
                    .zip(n("neutralMinionsKilled"))
                    .map(|(a, b)| a + b),
                damage: n("totalDamageDealtToChampions"),
                gold: n("goldEarned"),
                vision: n("visionScore"),
                damage_taken: n("totalDamageTaken"),
                wards_placed: n("wardsPlaced"),
                wards_killed: n("wardsKilled"),
                items: (0..7)
                    .map(|i| s[format!("item{i}")].as_i64().unwrap_or(0))
                    .collect(),
                placement: score.map(|own| {
                    1 + scores
                        .as_ref()
                        .unwrap()
                        .iter()
                        .filter(|s| **s > own + 1e-7)
                        .count() as u8
                }),
                score,
                rank: None,
                rank_loaded: false,
                stats: extract_stats(s),
            })
        })
        .collect();
    let teams = [100, 200]
        .into_iter()
        .map(|team_id| {
            let team = value["teams"]
                .as_array()
                .and_then(|teams| teams.iter().find(|t| t["teamId"] == team_id));
            let participant = participants.iter().find(|p| p["teamId"] == team_id);
            Team {
                team_id,
                win: team
                    .and_then(|t| {
                        t["win"].as_bool().or_else(|| match t["win"].as_str() {
                            Some("Win") => Some(true),
                            Some("Fail") => Some(false),
                            _ => None,
                        })
                    })
                    .or_else(|| participant.and_then(|p| p["stats"]["win"].as_bool())),
                objectives: if participants.len() == 10 {
                    team.map(objectives).unwrap_or_default()
                } else {
                    Vec::new()
                },
                bans: team.map(bans).unwrap_or_default(),
            }
        })
        .collect();
    Ok(Detail {
        game,
        players,
        teams,
        timeline: None,
        source: None,
    })
}

const UGG_MATCH_QUERY: &str = "\
query FetchMatchDetail($matchId: String!, $regionId: String!, $riotUserName: String!, $riotTagLine: String!, $version: String!) {
  match(matchId: $matchId, regionId: $regionId, riotUserName: $riotUserName, riotTagLine: $riotTagLine, version: $version) {
    winningTeam
    matchSummary {
      matchId queueType matchCreationTime matchDuration win championId
      kills deaths assists cs jungleCs damage gold visionScore killParticipation
      level role items summonerSpells runes primaryStyle subStyle
    }
    allPlayerRanks {
      riotUserName riotTagLine
      rankScores { queueType tier rank lp wins losses seasonId }
    }
    historicalData {
      matchId queueType primaryStyle subStyle runes statShards
      teamOneOverview { bans baronKills dragonKills gold inhibitorKills kills riftHeraldKills towerKills }
      teamTwoOverview { bans baronKills dragonKills gold inhibitorKills kills riftHeraldKills towerKills }
      postGameData {
        teamId championId riotUserName riotTagLine summonerName role level
        kills deaths assists cs jungleCs damage damageTaken gold
        visionScore wardsPlaced items summonerSpells keystone subStyle
      }
      metricsData { pid timestamp totalGold riotUserName riotTagLine }
      timelineData {
        timestamp eventType teamId killerId victimId
        buildingType monsterType monsterSubtype position
        riotUserName riotTagLine victimRiotUserName victimRiotTagLine
      }
    }
  }
}";

fn ugg_riot_id(row: &Value) -> String {
    let name = row["riotUserName"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| row["summonerName"].as_str())
        .unwrap_or("");
    match row["riotTagLine"]
        .as_str()
        .filter(|t| !t.is_empty() && !name.is_empty())
    {
        Some(tag) => format!("{name}#{tag}"),
        None => name.to_string(),
    }
}

fn ugg_queue(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "ranked_solo_5x5" => "solo",
        "ranked_flex_sr" => "flex",
        "clash" => "clash",
        "ranked_5s" => "ranked5s",
        "normal_aram" | "aram" => "aram",
        _ => "normal",
    }
}

fn ugg_rank_for_match(scores: &[Value], game_queue: &str) -> Option<MatchRank> {
    let solo = ("ranked_solo_5x5", "Solo/Duo");
    let flex = ("ranked_flex_sr", "Flex");
    let queues = if game_queue == "flex" {
        [flex, solo]
    } else {
        [solo, flex]
    };
    queues.into_iter().find_map(|(key, queue)| {
        let pick = |only_current: bool| {
            scores.iter().find(|s| {
                s["queueType"].as_str().is_some_and(|q| q.eq_ignore_ascii_case(key))
                    && (!only_current || s["seasonId"].as_i64() == Some(SEASON_ID))
            })
        };
        let ranked = pick(true).or_else(|| pick(false))?;
        let tier = ranked["tier"].as_str()?.trim().to_ascii_uppercase();
        if !matches!(
            tier.as_str(),
            "IRON"
                | "BRONZE"
                | "SILVER"
                | "GOLD"
                | "PLATINUM"
                | "EMERALD"
                | "DIAMOND"
                | "MASTER"
                | "GRANDMASTER"
                | "CHALLENGER"
        ) {
            return None;
        }
        let division = if matches!(tier.as_str(), "MASTER" | "GRANDMASTER" | "CHALLENGER") {
            ""
        } else {
            ranked["rank"]
                .as_str()
                .filter(|d| matches!(*d, "I" | "II" | "III" | "IV"))
                .unwrap_or("")
        };
        Some(MatchRank {
            tier,
            division: division.into(),
            lp: ranked["lp"].as_u64(),
            queue: queue.into(),
        })
    })
}

fn ugg_timeline_position(value: &Value) -> Option<TimelinePosition> {
    if let Some(pos) = timeline_position(value) {
        return Some(pos);
    }
    let arr = value.as_array()?;
    if let Some(first) = arr.first().and_then(timeline_position) {
        return Some(first);
    }
    if arr.len() >= 2 {
        let x = arr[0].as_u64().filter(|x| *x <= 15000)?;
        let y = arr[1].as_u64().filter(|y| *y <= 15000)?;
        return Some(TimelinePosition { x, y });
    }
    None
}

fn parse_ugg_timeline(historical: &Value, players: &[Player]) -> Option<Timeline> {
    let sides: BTreeMap<u64, u64> = players
        .iter()
        .map(|p| (p.participant_id, p.team_id))
        .collect();
    if sides.len() != 10
        || sides.values().filter(|&&side| side == 100).count() != 5
        || sides.values().filter(|&&side| side == 200).count() != 5
    {
        return None;
    }
    let id_by_name: BTreeMap<String, u64> = players
        .iter()
        .filter(|p| !p.riot_id.is_empty())
        .map(|p| (p.riot_id.to_lowercase(), p.participant_id))
        .collect();
    let metrics = historical["metricsData"].as_array()?;
    let mut by_time: BTreeMap<u64, BTreeMap<u64, i64>> = BTreeMap::new();
    for row in metrics {
        let Some(ts) = row["timestamp"].as_u64() else { continue };
        let Some(gold) = row["totalGold"].as_i64().filter(|g| *g >= 0) else { continue };
        let pid = row["pid"]
            .as_u64()
            .filter(|id| sides.contains_key(id))
            .or_else(|| id_by_name.get(&ugg_riot_id(row).to_lowercase()).copied());
        if let Some(pid) = pid {
            by_time.entry(ts).or_default().insert(pid, gold);
        }
    }
    let mut frames = Vec::new();
    for (timestamp, golds) in by_time {
        if golds.len() != 10 {
            continue;
        }
        let mut totals = [0i64; 2];
        let mut complete = true;
        for (&id, &side) in &sides {
            let Some(&gold) = golds.get(&id) else {
                complete = false;
                break;
            };
            let idx = usize::from(side == 200);
            let Some(sum) = totals[idx].checked_add(gold) else {
                complete = false;
                break;
            };
            totals[idx] = sum;
        }
        if !complete {
            continue;
        }
        if let Some(gold_diff) = totals[0].checked_sub(totals[1]) {
            frames.push(TimelineFrame {
                timestamp,
                gold_diff,
                blue_gold: totals[0],
                red_gold: totals[1],
            });
        }
    }
    if frames.len() < 2
        || frames
            .windows(2)
            .any(|pair| pair[0].timestamp >= pair[1].timestamp)
    {
        return None;
    }
    let start = frames.first()?.timestamp;
    let end = frames.last()?.timestamp;
    let resolve_actor = |event: &Value, id_key: &str, name_key: &str, tag_key: &str| -> Option<u64> {
        event[id_key]
            .as_u64()
            .filter(|id| sides.contains_key(id))
            .or_else(|| {
                let name = event[name_key].as_str().filter(|s| !s.is_empty())?;
                let full = match event[tag_key].as_str().filter(|t| !t.is_empty()) {
                    Some(tag) => format!("{name}#{tag}"),
                    None => name.to_string(),
                };
                id_by_name.get(&full.to_lowercase()).copied()
            })
    };
    let mut events: Vec<TimelineEvent> = historical["timelineData"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|event| {
            let timestamp = event["timestamp"]
                .as_u64()
                .filter(|t| *t >= start && *t <= end)?;
            let kind = event["eventType"].as_str()?.to_ascii_lowercase();
            if kind == "champion_kill" {
                let killer_id = resolve_actor(event, "killerId", "riotUserName", "riotTagLine")?;
                let victim_id = resolve_actor(event, "victimId", "victimRiotUserName", "victimRiotTagLine")?;
                let team_id = *sides.get(&killer_id)?;
                if team_id == *sides.get(&victim_id)? {
                    return None;
                }
                return Some(TimelineEvent {
                    timestamp,
                    team_id,
                    label: "Champion kill".into(),
                    killer_id: Some(killer_id),
                    victim_id: Some(victim_id),
                    position: ugg_timeline_position(&event["position"]),
                });
            }
            if kind == "building_kill" {
                let label = match event["buildingType"].as_str()?.to_ascii_lowercase().as_str() {
                    "tower_building" => "Tower",
                    "inhibitor_building" => "Inhibitor",
                    _ => return None,
                };
                // On u.gg (as on LCU), teamId on a building_kill is the side that LOST the structure.
                let team_id = match event["teamId"].as_u64() {
                    Some(100) => 200,
                    Some(200) => 100,
                    _ => resolve_actor(event, "killerId", "riotUserName", "riotTagLine")
                        .and_then(|id| sides.get(&id).copied())?,
                };
                return Some(TimelineEvent {
                    timestamp,
                    team_id,
                    label: label.into(),
                    killer_id: None,
                    victim_id: None,
                    position: None,
                });
            }
            if kind == "monster_kill" || kind == "elite_monster_kill" {
                let monster = event["monsterType"].as_str()?.to_ascii_lowercase();
                let sub = event["monsterSubtype"].as_str().unwrap_or("").to_ascii_lowercase();
                let label = match monster.as_str() {
                    "dragon" if sub == "elder_dragon" => "Elder",
                    "dragon" => "Dragon",
                    "baron_nashor" => "Baron",
                    "riftherald" => "Herald",
                    "horde" => "Grub",
                    _ => return None,
                };
                let team_id = event["teamId"]
                    .as_u64()
                    .filter(|&t| t == 100 || t == 200)
                    .or_else(|| {
                        resolve_actor(event, "killerId", "riotUserName", "riotTagLine")
                            .and_then(|id| sides.get(&id).copied())
                    })?;
                return Some(TimelineEvent {
                    timestamp,
                    team_id,
                    label: label.into(),
                    killer_id: None,
                    victim_id: None,
                    position: None,
                });
            }
            None
        })
        .collect();
    events.sort_by_key(|event| event.timestamp);
    Some(Timeline { frames, events })
}

fn ugg_team_objectives(overview: &Value) -> Vec<Objective> {
    [
        ("Dragons", "dragonKills"),
        ("Heralds", "riftHeraldKills"),
        ("Barons", "baronKills"),
        ("Towers", "towerKills"),
        ("Inhibitors", "inhibitorKills"),
    ]
    .into_iter()
    .filter_map(|(label, key)| {
        overview[key].as_u64().map(|kills| Objective {
            label: label.into(),
            kills,
        })
    })
    .collect()
}

fn ugg_team_bans(overview: &Value) -> Vec<i64> {
    overview["bans"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|id| id.as_i64().filter(|n| *n > 0))
        .collect()
}

/// Parses a u.gg `match` GraphQL response into Swapper's `Detail` structure.
fn parse_ugg_detail(body: &Value, game_id: u64, perspective: &str) -> Result<Detail, String> {
    if body["errors"]
        .as_array()
        .is_some_and(|errors| !errors.is_empty())
    {
        return Err("u.gg couldn't load this match. Try again shortly.".into());
    }
    let matched = body
        .pointer("/data/match")
        .filter(|v| v.is_object())
        .ok_or("u.gg couldn't load this match. Try again shortly.")?;
    let historical = matched
        .get("historicalData")
        .filter(|v| v.is_object())
        .ok_or("Match details couldn't load from u.gg.")?;
    let summary = &matched["matchSummary"];
    let returned_id = summary["matchId"]
        .as_u64()
        .or_else(|| historical["matchId"].as_str().and_then(|s| s.parse::<u64>().ok()))
        .or_else(|| historical["matchId"].as_u64());
    if let Some(id) = returned_id {
        if id != game_id {
            return Err("That match changed. Go back and open it again.".into());
        }
    }
    let post = historical["postGameData"]
        .as_array()
        .filter(|rows| !rows.is_empty())
        .ok_or("Players couldn't load from u.gg. Try again.")?;
    let queue_raw = summary["queueType"]
        .as_str()
        .or_else(|| historical["queueType"].as_str())
        .unwrap_or("");
    let queue = ugg_queue(queue_raw);
    let duration = summary["matchDuration"]
        .as_u64()
        .filter(|d| *d > 0)
        .ok_or("Match details couldn't load from u.gg.")?;
    let created_at = summary["matchCreationTime"].as_u64().unwrap_or(0);
    let winning_team = matched["winningTeam"]
        .as_u64()
        .filter(|&t| t == 100 || t == 200);

    // Map Riot IDs to u.gg's 1..=10 participant IDs from metricsData so timeline events align.
    let mut pid_by_name: BTreeMap<String, u64> = BTreeMap::new();
    for row in historical["metricsData"].as_array().into_iter().flatten() {
        if let Some(pid) = row["pid"].as_u64().filter(|id| (1..=10).contains(id)) {
            let name = ugg_riot_id(row).to_lowercase();
            if !name.is_empty() {
                pid_by_name.entry(name).or_insert(pid);
            }
        }
    }
    let mut ranks_by_name: BTreeMap<String, Option<MatchRank>> = BTreeMap::new();
    for entry in matched["allPlayerRanks"].as_array().into_iter().flatten() {
        let name = ugg_riot_id(entry).to_lowercase();
        if name.is_empty() {
            continue;
        }
        let rank = entry["rankScores"]
            .as_array()
            .and_then(|scores| ugg_rank_for_match(scores, queue));
        ranks_by_name.insert(name, rank);
    }

    // Identify the viewed player, falling back to champion + winning side if renamed.
    let mut me_index = post
        .iter()
        .position(|p| ugg_riot_id(p).eq_ignore_ascii_case(perspective));
    if me_index.is_none() {
        if let Some(champ) = summary["championId"].as_i64() {
            let expected_team = summary["win"]
                .as_bool()
                .zip(winning_team)
                .map(|(win, w)| if win { w } else if w == 100 { 200 } else { 100 });
            let matches: Vec<usize> = post
                .iter()
                .enumerate()
                .filter(|(_, p)| {
                    p["championId"].as_i64() == Some(champ)
                        && expected_team.is_none_or(|t| p["teamId"].as_u64() == Some(t))
                })
                .map(|(i, _)| i)
                .collect();
            if matches.len() == 1 {
                me_index = Some(matches[0]);
            }
        }
    }
    let me_index = me_index.ok_or("That player isn't in this match.")?;

    // Compute performance scores using the exact same weighted formula as LCU matches.
    let synthetic: Vec<Value> = post
        .iter()
        .map(|p| {
            let mut stats = serde_json::Map::new();
            for (dst, src) in [
                ("kills", "kills"),
                ("deaths", "deaths"),
                ("assists", "assists"),
                ("totalDamageDealtToChampions", "damage"),
                ("totalMinionsKilled", "cs"),
                ("neutralMinionsKilled", "jungleCs"),
                ("visionScore", "visionScore"),
            ] {
                if let Some(v) = p[src].as_u64() {
                    stats.insert(dst.into(), json!(v));
                }
            }
            json!({ "stats": stats })
        })
        .collect();
    let scores = model::performance_scores(&synthetic);

    let me_runes: Vec<i64> = historical["runes"]
        .as_array()
        .or_else(|| summary["runes"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|id| id.as_i64().filter(|n| *n > 0))
        .chain(
            historical["statShards"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|id| id.as_i64().filter(|n| *n > 0)),
        )
        .collect();

    let mut used_pids = std::collections::BTreeSet::new();
    let mut players: Vec<Player> = post
        .iter()
        .enumerate()
        .filter_map(|(index, p)| {
            let team_id = p["teamId"].as_u64().filter(|&t| t == 100 || t == 200)?;
            let champion_id = p["championId"].as_i64()?;
            let riot_id = ugg_riot_id(p);
            let me = index == me_index;
            let pid = pid_by_name
                .get(&riot_id.to_lowercase())
                .copied()
                .filter(|id| used_pids.insert(*id))
                .unwrap_or_else(|| {
                    let next = (1..=20u64).find(|id| !used_pids.contains(id)).unwrap_or(index as u64 + 1);
                    used_pids.insert(next);
                    next
                });
            let n = |key: &str| p[key].as_u64();
            let lane_cs = n("cs");
            let jungle_cs = n("jungleCs");
            let cs = match (lane_cs, jungle_cs) {
                (Some(a), Some(b)) => Some(a + b),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                (None, None) => None,
            };
            let mut items: Vec<i64> = p["items"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|id| id.as_i64().unwrap_or(0))
                .collect();
            items.resize(7, 0);
            let spells: Vec<i64> = p["summonerSpells"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|id| id.as_i64().filter(|n| *n > 0))
                .collect();
            let mut keystone = p["keystone"].as_i64().filter(|id| *id > 0);
            let mut secondary_style = p["subStyle"].as_i64().filter(|id| *id > 0);
            let perks = if me {
                if keystone.is_none() {
                    keystone = me_runes.first().copied();
                }
                if secondary_style.is_none() {
                    secondary_style = historical["subStyle"]
                        .as_i64()
                        .or_else(|| summary["subStyle"].as_i64())
                        .filter(|id| *id > 0);
                }
                me_runes.clone()
            } else {
                Vec::new()
            };
            let score = scores.as_ref().map(|scores| scores[index]);
            let placement = score.map(|own| {
                1 + scores
                    .as_ref()
                    .unwrap()
                    .iter()
                    .filter(|s| **s > own + 1e-7)
                    .count() as u8
            });
            let (rank, rank_loaded) = match ranks_by_name.get(&riot_id.to_lowercase()) {
                Some(found) => (found.clone(), true),
                None => (None, false),
            };
            let mut stats = BTreeMap::new();
            for (dst, val) in [
                ("kills", n("kills")),
                ("deaths", n("deaths")),
                ("assists", n("assists")),
                ("champLevel", n("level")),
                ("totalDamageDealtToChampions", n("damage")),
                ("totalDamageTaken", n("damageTaken")),
                ("visionScore", n("visionScore")),
                ("wardsPlaced", n("wardsPlaced")),
                ("goldEarned", n("gold")),
                ("totalMinionsKilled", lane_cs),
                ("neutralMinionsKilled", jungle_cs),
            ] {
                if let Some(v) = val {
                    stats.insert(dst.into(), json!(v));
                }
            }
            Some(Player {
                participant_id: pid,
                team_id,
                champion_id,
                riot_id,
                me,
                role: search::season::role(&p["role"]).into(),
                level: n("level"),
                spells,
                perks,
                keystone,
                secondary_style,
                kills: n("kills"),
                deaths: n("deaths"),
                assists: n("assists"),
                cs,
                damage: n("damage"),
                gold: n("gold"),
                vision: n("visionScore"),
                damage_taken: n("damageTaken"),
                wards_placed: n("wardsPlaced"),
                wards_killed: None,
                items,
                placement,
                score,
                rank,
                rank_loaded,
                stats,
            })
        })
        .collect();
    players.sort_by_key(|p| (p.team_id, p.participant_id));

    let own = players
        .iter()
        .find(|p| p.me)
        .ok_or("That player isn't in this match.")?;
    let own_win = winning_team
        .map(|w| w == own.team_id)
        .or_else(|| summary["win"].as_bool())
        .unwrap_or(false);
    let teams: Vec<Team> = [(100u64, "teamOneOverview"), (200u64, "teamTwoOverview")]
        .into_iter()
        .map(|(team_id, key)| {
            let overview = &historical[key];
            let win = winning_team
                .map(|w| w == team_id)
                .or_else(|| summary["win"].as_bool().map(|w| if team_id == own.team_id { w } else { !w }));
            Team {
                team_id,
                win,
                objectives: if players.len() == 10 {
                    ugg_team_objectives(overview)
                } else {
                    Vec::new()
                },
                bans: ugg_team_bans(overview),
            }
        })
        .collect();

    let timeline = parse_ugg_timeline(historical, &players);

    // Build the summary `model::Game` from the viewed player's perspective.
    let minutes = duration as f64 / 60.0;
    let own_team_players: Vec<&Player> = players.iter().filter(|p| p.team_id == own.team_id).collect();
    let team_total = |extract: fn(&Player) -> Option<u64>| -> Option<f64> {
        if own_team_players.len() != 5 {
            return None;
        }
        let sum: u64 = own_team_players.iter().map(|p| extract(p)).sum::<Option<u64>>()?;
        (sum > 0).then_some(sum as f64)
    };
    let kills = own.kills.unwrap_or(0);
    let deaths = own.deaths.unwrap_or(0);
    let assists = own.assists.unwrap_or(0);
    let model_players: Vec<model::Player> = players
        .iter()
        .filter(|p| p.team_id == own.team_id)
        .chain(players.iter().filter(|p| p.team_id != own.team_id))
        .map(|p| model::Player {
            champion_id: p.champion_id,
            riot_id: p.riot_id.clone(),
            puuid: String::new(),
            me: p.me,
            ally: p.team_id == own.team_id,
            role: p.role.clone(),
            kills: p.kills.unwrap_or(0),
            deaths: p.deaths.unwrap_or(0),
            assists: p.assists.unwrap_or(0),
            cs: p.cs.unwrap_or(0),
            damage: p.damage.unwrap_or(0),
            gold: p.gold.unwrap_or(0),
            vision: p.vision.unwrap_or(0),
            items: p.items.clone(),
        })
        .collect();
    let opponent = model::lane_opponent(&model_players);
    let game = model::Game {
        id: game_id,
        queue: queue.into(),
        champion_id: own.champion_id,
        created_at,
        duration,
        win: own_win,
        kills,
        deaths,
        assists,
        metrics: [
            Some((kills + assists) as f64 / deaths.max(1) as f64),
            team_total(|p| p.kills).map(|total| (100.0 * (kills + assists) as f64 / total).min(100.0)),
            own.cs.map(|c| c as f64 / minutes),
            own.damage.map(|d| d as f64 / minutes),
            own.damage
                .zip(team_total(|p| p.damage))
                .map(|(d, total)| 100.0 * d as f64 / total),
            own.vision.map(|v| v as f64 / minutes),
        ],
        items: own.items.clone(),
        spells: own.spells.clone(),
        keystone: own.keystone.unwrap_or(0),
        cs: own.cs.unwrap_or(0),
        level: own.level.unwrap_or(0),
        role: own.role.clone(),
        placement: own.placement.unwrap_or(0),
        lp_change: None,
        opponent,
        players: model_players,
    };

    Ok(Detail {
        game,
        players,
        teams,
        timeline,
        source: Some("ugg".into()),
    })
}

async fn resolve_ugg_region(
    app: &tauri::AppHandle,
    perspective: &str,
    hint: Option<&str>,
) -> Option<&'static str> {
    if let Some(region) = hint.and_then(ugg_record::region_id) {
        return Some(region);
    }
    let id_for_saved = perspective.to_string();
    if let Ok(Some(saved)) = tokio::task::spawn_blocking(move || search::saved_region(&id_for_saved)).await {
        if let Some(region) = ugg_record::region_id(&saved) {
            return Some(region);
        }
    }
    if let Ok(config) = app.state::<crate::AppState>().config.lock() {
        for account in &config.accounts {
            let matches = account
                .riot_id()
                .is_some_and(|id| id.eq_ignore_ascii_case(perspective));
            if matches {
                if let Some(region) = account.region.as_deref().and_then(ugg_record::region_id) {
                    return Some(region);
                }
            }
        }
    }
    let (name, tag) = search::riot_id(perspective).ok()?;
    let found = search::season::identity(name, tag, None).await?;
    ugg_record::region_id(found.region)
}

async fn fetch_ugg_detail(
    app: &tauri::AppHandle,
    game_id: u64,
    perspective: &str,
    region_hint: Option<&str>,
) -> Result<Detail, String> {
    let (name, tag) = search::riot_id(perspective)
        .map_err(|_| "Open League Client to load this match.".to_string())?;
    let region_id = resolve_ugg_region(app, perspective, region_hint)
        .await
        .ok_or_else(|| "Couldn't find this player's region on u.gg. Open League Client and try again.".to_string())?;
    let version = search::season::match_version(name, tag, region_id, game_id)
        .await
        .ok_or_else(|| "This match isn't available on u.gg yet. Open League Client or try again shortly.".to_string())?;
    let body = search::season::post(json!({
        "query": UGG_MATCH_QUERY,
        "variables": {
            "matchId": game_id.to_string(),
            "regionId": region_id,
            "riotUserName": name,
            "riotTagLine": tag,
            "version": version,
        }
    }))
    .await?;
    parse_ugg_detail(&body, game_id, perspective)
}

async fn store_detail(key: (u64, String), detail: &Detail) {
    {
        let mut cache = CACHE.get_or_init(Default::default).lock().await;
        if cache.matches.len() >= 20 {
            cache.matches.clear();
        }
        cache.matches.insert(key.clone(), detail.clone());
    }
    if let Some(path) = saved_path() {
        let detail = detail.clone();
        let _ = tokio::task::spawn_blocking(move || save_detail_at(&path, &key, &detail)).await;
    }
}

#[derive(Default)]
struct Cache {
    owner: String,
    matches: BTreeMap<(u64, String), Detail>,
    // Solo/Duo and Flex choices, including their fallbacks; keep only display data.
    ranks: BTreeMap<String, [Option<MatchRank>; 2]>,
}

static CACHE: OnceLock<tokio::sync::Mutex<Cache>> = OnceLock::new();

/// Starts an empty cache when a different account is signed in.
fn reset_for(cache: &mut Cache, owner: &str) {
    if cache.owner != owner {
        *cache = Cache { owner: owner.to_string(), ..Default::default() };
    }
}

/// Waits for the cache lock, so call it from `spawn_blocking`, never from async code.
pub(crate) fn cached_games() -> Vec<model::Game> {
    CACHE
        .get()
        .map(|cache| cache.blocking_lock())
        .map(|cache| {
            cache
                .matches
                .values()
                .map(|detail| detail.game.clone())
                .collect()
        })
        .unwrap_or_default()
}

/// Opened matches are also kept on disk, so they load after a restart and with
/// League Client closed. Ranks and timeline stay as they were when first opened.
const SAVED_LIMIT: usize = 50;
const SAVED_MAX_BYTES: u64 = 8 * 1024 * 1024;
static SAVED_GATE: OnceLock<std::sync::Mutex<()>> = OnceLock::new();

#[derive(Serialize, Deserialize)]
struct Saved {
    game_id: u64,
    /// Lowercased Riot ID whose view of the match this is.
    perspective: String,
    detail: Detail,
}

fn saved_path() -> Option<std::path::PathBuf> {
    Some(crate::vault::data_root().ok()?.join("match-details.json"))
}

fn read_saved_at(path: &std::path::Path) -> Vec<Saved> {
    if std::fs::metadata(path).map_or(true, |m| m.len() > SAVED_MAX_BYTES) {
        return vec![];
    }
    let mut saved: Vec<Saved> =
        serde_json::from_slice(&std::fs::read(path).unwrap_or_default()).unwrap_or_default();
    saved.truncate(SAVED_LIMIT);
    saved
}

fn saved_detail_at(path: &std::path::Path, key: &(u64, String)) -> Option<Detail> {
    read_saved_at(path)
        .into_iter()
        .find(|s| s.game_id == key.0 && s.perspective == key.1)
        .map(|s| s.detail)
}

/// Newest first; a failed write only costs the offline copy, never the shown match.
fn save_detail_at(path: &std::path::Path, key: &(u64, String), detail: &Detail) {
    let Ok(_guard) = SAVED_GATE.get_or_init(Default::default).lock() else {
        return;
    };
    let mut saved = read_saved_at(path);
    saved.retain(|s| !(s.game_id == key.0 && s.perspective == key.1));
    saved.insert(
        0,
        Saved {
            game_id: key.0,
            perspective: key.1.clone(),
            detail: detail.clone(),
        },
    );
    saved.truncate(SAVED_LIMIT);
    let Ok(bytes) = serde_json::to_vec(&saved) else {
        return;
    };
    if bytes.len() as u64 > SAVED_MAX_BYTES {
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

fn valid_perspective(perspective: &str) -> Result<(), String> {
    if perspective.len() > 128 || perspective.chars().any(char::is_control) {
        return Err("That name isn't valid. Check it and try again.".into());
    }
    Ok(())
}

async fn get(client: &crate::runes::Lcu, path: &str) -> Result<Value, String> {
    tokio::time::timeout(Duration::from_secs(4), crate::runes::lcu_get(client, path))
        .await
        .map_err(|_| "League Client timed out.".to_string())?
        .map_err(|e| e.to_string())
}

/// The just-ended game's details, built from the end-of-game stats until match history files it.
static ENDED: std::sync::Mutex<Option<Detail>> = std::sync::Mutex::new(None);

/// Keeps `value` (a match-history-shaped game) as the just-ended game's details; false when it does not parse.
pub fn remember_ended(value: &Value, owner: &model::Summoner) -> bool {
    let Ok(detail) = parse(value, owner) else { return false };
    if let Ok(mut ended) = ENDED.lock() {
        *ended = Some(detail);
    }
    true
}

#[tauri::command]
pub async fn full_app_match_detail(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    game_id: u64,
    riot_id: Option<String>,
    region: Option<String>,
) -> Result<Detail, String> {
    if window.label() != full_app::LABEL || !full_app::enabled(&app) {
        return Err("The full app is closed. Reopen it and try again.".into());
    }
    // A match opened before loads without League Client. No Riot ID means the
    // dashboard owner, whose Riot ID the saved dashboard knows.
    let known = riot_id
        .clone()
        .or_else(|| full_app::read_cache().map(|snapshot| snapshot.summoner.riot_id));
    if let Some(perspective) = known.as_deref() {
        valid_perspective(perspective)?;
        let key = (game_id, perspective.to_lowercase());
        let remembered = CACHE.get_or_init(Default::default).lock().await.matches.get(&key).cloned();
        if let Some(detail) = remembered.or_else(|| saved_detail_at(&saved_path()?, &key)) {
            return Ok(detail);
        }
    }
    let client = match crate::runes::lcu().await {
        Ok(client) => client,
        Err(lcu_err) => {
            if let Some(perspective) = known {
                let key = (game_id, perspective.to_lowercase());
                let detail = fetch_ugg_detail(&app, game_id, &perspective, region.as_deref()).await?;
                store_detail(key, &detail).await;
                return Ok(detail);
            }
            return Err(lcu_err.to_string());
        }
    };
    let current = match get(&client, "/lol-summoner/v1/current-summoner").await {
        Ok(current) => current,
        Err(lcu_err) => {
            if let Some(perspective) = known {
                let key = (game_id, perspective.to_lowercase());
                let detail = fetch_ugg_detail(&app, game_id, &perspective, region.as_deref()).await?;
                store_detail(key, &detail).await;
                return Ok(detail);
            }
            return Err(lcu_err);
        }
    };
    let owner = match model::summoner(&current) {
        Some(owner) => owner,
        None => {
            if let Some(perspective) = known {
                let key = (game_id, perspective.to_lowercase());
                let detail = fetch_ugg_detail(&app, game_id, &perspective, region.as_deref()).await?;
                store_detail(key, &detail).await;
                return Ok(detail);
            }
            return Err("Open League Client to load this match.".into());
        }
    };
    let perspective = riot_id.unwrap_or_else(|| owner.riot_id.clone());
    valid_perspective(&perspective)?;
    let key = (game_id, perspective.to_lowercase());
    // The lock is held only to read and write the cache, never across League Client calls.
    let known_ranks = {
        let mut cache = CACHE.get_or_init(Default::default).lock().await;
        reset_for(&mut cache, &owner.puuid);
        if let Some(detail) = cache.matches.get(&key) {
            return Ok(detail.clone());
        }
        cache.ranks.clone()
    };
    let value = match get(&client, &format!("/lol-match-history/v1/games/{game_id}")).await {
        Ok(value) => value,
        // Not filed yet or on another shard: check the just-ended copy, then fall back to u.gg.
        Err(error) => {
            let ended = ENDED
                .lock()
                .ok()
                .and_then(|ended| ended.clone())
                .filter(|detail| detail.game.id == game_id);
            if let Some(detail) = ended.filter(|_| perspective.eq_ignore_ascii_case(&owner.riot_id)) {
                return Ok(detail);
            }
            if let Ok(detail) = fetch_ugg_detail(&app, game_id, &perspective, region.as_deref()).await {
                store_detail(key, &detail).await;
                return Ok(detail);
            }
            return Err(error);
        }
    };
    if value["gameId"].as_u64() != Some(game_id) {
        return Err("That match changed. Go back and open it again.".into());
    }
    let selected = value["participantIdentities"]
        .as_array()
        .and_then(|identities| {
            identities.iter().find_map(|i| {
                let player = &i["player"];
                let name = player["gameName"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| player["summonerName"].as_str())?;
                let tag = player["tagLine"].as_str().unwrap_or("");
                let id = if tag.is_empty() {
                    name.to_string()
                } else {
                    format!("{name}#{tag}")
                };
                id.eq_ignore_ascii_case(&perspective)
                    .then(|| model::Summoner {
                        puuid: player["puuid"].as_str().unwrap_or_default().into(),
                        summoner_id: player["summonerId"].as_u64().unwrap_or(0),
                        riot_id: id,
                        level: 0,
                        icon: None,
                    })
            })
        });
    let summoner = if perspective.eq_ignore_ascii_case(&owner.riot_id) {
        &owner
    } else {
        selected
            .as_ref()
            .ok_or("That player isn't in this match.")?
    };
    let mut detail = parse(&value, summoner)?;
    // Paint the scoreboard before remote rank lookups finish.
    let _ = app.emit_to(full_app::LABEL, "match_detail", &detail);
    let identities = value["participantIdentities"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let pending: std::collections::BTreeSet<_> = identities
        .iter()
        .filter_map(|identity| identity["player"]["puuid"].as_str())
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
        .filter(|id| !known_ranks.contains_key(*id))
        .map(str::to_string)
        .collect();
    let rank_requests = stream::iter(pending.into_iter().map(|puuid| {
        let client = &client;
        async move {
            let rank = get(client, &format!("/lol-ranked/v1/ranked-stats/{puuid}")).await;
            (puuid, rank)
        }
    }))
    .buffer_unordered(3)
    .collect::<Vec<_>>();
    let timeline_path = format!("/lol-match-history/v1/game-timelines/{game_id}");
    let (ranks, timeline) = tokio::join!(rank_requests, get(&client, &timeline_path));
    detail.timeline = timeline.ok().and_then(|timeline| {
        value["participants"].as_array().and_then(|participants| {
            timeline_from_participants(
                &timeline,
                participants,
                value["mapId"].as_u64().unwrap_or(0),
            )
        })
    });
    let mut cache = CACHE.get_or_init(Default::default).lock().await;
    reset_for(&mut cache, &owner.puuid);
    for (puuid, result) in ranks {
        if let Ok(value) = result {
            cache.ranks.insert(
                puuid,
                [
                    rank_for_match(&value, "solo"),
                    rank_for_match(&value, "flex"),
                ],
            );
        }
    }
    for player in &mut detail.players {
        let puuid = identities
            .iter()
            .find(|i| i["participantId"] == player.participant_id)
            .and_then(|i| i["player"]["puuid"].as_str());
        if let Some(rank) = puuid.and_then(|id| cache.ranks.get(id)) {
            player.rank = rank[usize::from(detail.game.queue == "flex")].clone();
            player.rank_loaded = true;
        }
    }
    if cache.matches.len() >= 20 {
        cache.matches.clear();
    }
    if cache.ranks.len() > 200 {
        cache.ranks.clear();
    }
    if let Some(path) = saved_path() {
        save_detail_at(&path, &key, &detail);
    }
    cache.matches.insert(key, detail.clone());
    Ok(detail)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn current_rank_uses_match_queue_and_preserves_lp() {
        let value = json!({"queueMap": {
            "RANKED_SOLO_5x5": {"tier": "MASTER", "division": "I", "leaguePoints": 200},
            "RANKED_FLEX_SR": {"tier": "DIAMOND", "division": "II", "leaguePoints": 45}
        }});
        let solo = serde_json::to_value(rank_for_match(&value, "solo")).unwrap();
        assert_eq!(solo["tier"], "MASTER");
        assert_eq!(solo["division"], "");
        assert_eq!(solo["lp"], 200);
        assert_eq!(solo["queue"], "Solo/Duo");
        let flex = serde_json::to_value(rank_for_match(&value, "flex")).unwrap();
        assert_eq!(flex["tier"], "DIAMOND");
        assert_eq!(flex["division"], "II");
        assert_eq!(flex["lp"], 45);
        assert_eq!(flex["queue"], "Flex");
        assert_eq!(
            serde_json::to_value(rank_for_match(&value, "normal")).unwrap(),
            solo
        );
    }

    #[test]
    fn current_rank_falls_back_across_queue_shapes_without_inventing_lp() {
        let queue = json!({"queueType": "RANKED_FLEX_SR", "tier": "GOLD", "division": "IV", "leaguePoints": 0});
        let mut value =
            json!({"queues": [queue], "queueMap": {"RANKED_SOLO_5x5": {"tier": "UNRANKED"}}});
        let fallback = serde_json::to_value(rank_for_match(&value, "solo")).unwrap();
        assert_eq!(fallback["queue"], "Flex");
        assert_eq!(fallback["lp"], 0);
        for missing in [json!(null), json!(-1), json!("45")] {
            value["queues"][0]["leaguePoints"] = missing;
            assert!(serde_json::to_value(rank_for_match(&value, "flex")).unwrap()["lp"].is_null());
        }
        for tier in ["NONE", "UNRANKED", "", "INVALID"] {
            value["queues"][0]["tier"] = json!(tier);
            assert!(rank_for_match(&value, "solo").is_none());
        }
        assert!(rank_for_match(&json!({}), "solo").is_none());
    }

    #[test]
    fn stat_extraction_preserves_zero_false_and_unknown_numeric_fields_only() {
        let stats = extract_stats(
            &json!({"kills": 0, "firstBloodKill": false, "newStat": 12.5,
            "missing": null, "text": "private", "object": {"x": 1}}),
        );
        assert_eq!(stats.len(), 3);
        assert_eq!(stats["kills"], 0);
        assert_eq!(stats["firstBloodKill"], false);
        assert_eq!(stats["newStat"], 12.5);
    }

    #[test]
    fn bans_follow_pick_order_and_skip_empty_ones() {
        let team = json!({"bans": [{"championId": 64, "pickTurn": 3}, {"championId": -1, "pickTurn": 2}, {"championId": 157, "pickTurn": 1}]});
        assert_eq!(bans(&team), vec![157, 64]);
        assert!(bans(&json!({})).is_empty());
    }

    #[test]
    fn timeline_uses_explicit_team_membership_and_damaged_building_side() {
        let participants: Vec<_> = (1..=10)
            .map(|id| {
                json!({"participantId": id,
            "teamId": if id % 2 == 0 {100} else {200}})
            })
            .collect();
        let frame = |timestamp, blue_gold, red_gold| {
            let entries: serde_json::Map<String, Value> = (1..=10).map(|id| (id.to_string(),
                json!({"participantId": id, "totalGold": if id % 2 == 0 {blue_gold} else {red_gold}}))).collect();
            json!({"timestamp": timestamp, "participantFrames": entries, "events": []})
        };
        let mut value = json!({"frames": [frame(0, 500, 500), frame(60000, 1500, 1000)]});
        value["frames"][1]["events"] = json!([
            {"type": "BUILDING_KILL", "timestamp": 30000, "teamId": 100, "killerId": 0, "buildingType": "TOWER_BUILDING"},
            {"type": "ELITE_MONSTER_KILL", "timestamp": 40000, "killerId": 2, "teamId": 0, "monsterType": "DRAGON", "monsterSubType": "ELDER_DRAGON"},
            {"type": "ELITE_MONSTER_KILL", "timestamp": 45000, "killerId": 0, "teamId": 0, "monsterType": "DRAGON"},
            {"type": "CHAMPION_KILL", "timestamp": 50000, "killerId": 2, "victimId": 1, "position": {"x": 2443, "y": 12747}},
            {"type": "CHAMPION_KILL", "timestamp": 51000, "killerId": 0, "victimId": 1},
            {"type": "CHAMPION_KILL", "timestamp": 52000, "killerId": 2, "victimId": 99},
            {"type": "CHAMPION_KILL", "timestamp": 53000, "killerId": 2, "victimId": 4}
        ]);
        let timeline = timeline_from_participants(&value, &participants, 11).unwrap();
        assert_eq!(timeline.frames[0].gold_diff, 0);
        assert_eq!(timeline.frames[1].gold_diff, 2500);
        assert_eq!(timeline.events.len(), 3);
        assert_eq!(timeline.events[0].team_id, 200);
        assert_eq!(timeline.events[1].team_id, 100);
        assert_eq!(timeline.events[1].label, "Elder");
        let serialized = serde_json::to_value(&timeline).unwrap();
        assert_eq!(serialized["frames"][1]["blueGold"], 7500);
        assert_eq!(serialized["frames"][1]["redGold"], 5000);
        assert_eq!(serialized["events"][2]["killerId"], 2);
        assert_eq!(serialized["events"][2]["victimId"], 1);
        assert_eq!(serialized["events"][2]["teamId"], 100);
        assert_eq!(
            serialized["events"][2]["position"],
            json!({"x": 2443, "y": 12747})
        );
        let other_map = timeline_from_participants(&value, &participants, 12).unwrap();
        assert_eq!(other_map.events.len(), 3);
        assert!(other_map
            .events
            .iter()
            .all(|event| event.position.is_none()));
        for position in [
            json!(null),
            json!({"x": -1, "y": 2}),
            json!({"x": 1}),
            json!({"x": 15001, "y": 1}),
        ] {
            let mut missing = value.clone();
            missing["frames"][1]["events"][3]["position"] = position;
            let parsed = timeline_from_participants(&missing, &participants, 11).unwrap();
            let serialized = serde_json::to_value(parsed).unwrap();
            assert!(serialized["events"][2].get("position").is_none());
        }
        assert!(serialized["events"][0].get("killerId").is_none());
        let mut invalid = value.clone();
        invalid["frames"][1]["timestamp"] = json!(0);
        assert!(timeline_from_participants(&invalid, &participants, 11).is_none());
        invalid = value.clone();
        invalid["frames"][1]["participantFrames"]["2"]["totalGold"] = json!(-1);
        assert!(timeline_from_participants(&invalid, &participants, 11).is_none());
        invalid = value.clone();
        invalid["frames"][1]["participantFrames"]["2"]["participantId"] = json!(3);
        assert!(timeline_from_participants(&invalid, &participants, 11).is_none());
        value["frames"][1]["participantFrames"]
            .as_object_mut()
            .unwrap()
            .remove("2");
        assert!(timeline_from_participants(&value, &participants, 11).is_none());
        assert!(timeline_from_participants(&value, &participants[..9], 11).is_none());
        assert!(timeline_from_participants(&json!({"frames": []}), &participants, 11).is_none());
    }

    #[test]
    fn objectives_keep_observed_zeroes_but_skip_unknowns() {
        let values = objectives(
            &json!({"dragonKills": 0, "baronKills": 2, "objectives": {"horde": {"kills": 3}}}),
        );
        assert_eq!(
            values
                .iter()
                .map(|o| (o.label.as_str(), o.kills))
                .collect::<Vec<_>>(),
            vec![("Dragons", 0), ("Grubs", 3), ("Barons", 2)]
        );
        assert!(objectives(&json!({})).is_empty());
    }

    #[test]
    fn performance_scores_share_placement_weights_and_require_all_ten() {
        let mut players: Vec<_> = (1..=10).map(|id| json!({"participantId": id, "stats": {"kills": 2, "deaths": 1, "assists": 3,
            "totalDamageDealtToChampions": 1000, "totalMinionsKilled": 100, "neutralMinionsKilled": 0, "visionScore": 20}})).collect();
        players[0]["stats"]["kills"] = json!(0);
        players[0]["stats"]["assists"] = json!(0);
        let scores = model::performance_scores(&players).unwrap();
        assert!((scores[0] - 65.0).abs() < 1e-7);
        assert!((scores[1] - 100.0).abs() < 1e-7);
        assert_eq!(model::placement(&players, &players[0]), 10);
        assert!(model::performance_scores(&players[..9]).is_none());
        players[3]["stats"]
            .as_object_mut()
            .unwrap()
            .remove("visionScore");
        assert!(model::performance_scores(&players).is_none());
    }

    #[test]
    fn opened_matches_load_again_from_disk_newest_first() {
        let owner = model::Summoner {
            puuid: "fixture-self".into(),
            summoner_id: 1,
            riot_id: "You#TEST".into(),
            level: 1,
            icon: None,
        };
        let participants: Vec<_> = (1..=10).map(|id| json!({
            "participantId": id, "teamId": if id <= 5 { 100 } else { 200 }, "championId": 103,
            "stats": { "win": id <= 5, "kills": 2, "deaths": 1, "assists": 3 }
        })).collect();
        let value = json!({ "gameId": 42, "mapId": 11, "queueId": 420, "gameDuration": 1200, "gameCreation": 1234,
            "participants": participants, "participantIdentities": [{"participantId": 1, "player": {"puuid": "fixture-self", "gameName": "You", "tagLine": "TEST"}}],
            "teams": [{"teamId": 100, "win": "Win", "dragonKills": 2}] });
        let detail = parse(&value, &owner).unwrap();
        let path = std::env::temp_dir().join(format!("match-details-test-{}.json", uuid::Uuid::new_v4()));
        let key = (42, "you#test".to_string());

        assert!(saved_detail_at(&path, &key).is_none());
        save_detail_at(&path, &key, &detail);
        for game_id in 100..100 + SAVED_LIMIT as u64 {
            save_detail_at(&path, &(game_id, key.1.clone()), &detail);
        }
        assert!(saved_detail_at(&path, &key).is_none(), "the oldest match drops past the limit");
        save_detail_at(&path, &key, &detail);

        let loaded = saved_detail_at(&path, &key).expect("saved match loads again");
        assert_eq!(loaded.players.len(), 10);
        assert!(loaded.players[0].me);
        assert!(saved_detail_at(&path, &(42, "someone#else".into())).is_none());
        assert_eq!(read_saved_at(&path).len(), SAVED_LIMIT);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn detail_maps_identity_loadout_and_missing_stats_without_defaults() {
        let owner = model::Summoner {
            puuid: "fixture-self".into(),
            summoner_id: 1,
            riot_id: "You#TEST".into(),
            level: 1,
            icon: None,
        };
        let participants: Vec<_> = (1..=10).map(|id| json!({
            "participantId": id, "teamId": if id <= 5 { 100 } else { 200 }, "championId": 103,
            "spell1Id": 4, "spell2Id": 12,
            "stats": { "win": id <= 5, "kills": 2, "deaths": 1, "assists": 3,
                "totalDamageDealtToChampions": 1000, "totalMinionsKilled": 100, "neutralMinionsKilled": 0,
                "visionScore": 20, "champLevel": 16, "perk0": 8112, "perk1": 8139, "perkSubStyle": 8200, "item0": 6653 }
        })).collect();
        let mut value = json!({ "gameId": 42, "mapId": 11, "queueId": 420, "gameDuration": 1200, "gameCreation": 1234,
            "participants": participants, "participantIdentities": [{"participantId": 1, "player": {"puuid": "fixture-self", "gameName": "You", "tagLine": "TEST"}}],
            "teams": [{"teamId": 100, "win": "Win", "dragonKills": 2}] });
        let detail = parse(&value, &owner).unwrap();
        assert_eq!(detail.players.len(), 10);
        assert!(detail.players[0].me);
        assert!(!detail.players[1].me);
        assert_eq!(detail.players[0].riot_id, "You#TEST");
        assert_eq!(detail.players[0].perks, vec![8112, 8139]);
        assert_eq!(detail.players[0].keystone, Some(8112));
        assert_eq!(detail.players[0].spells, vec![4, 12]);
        assert_eq!(detail.players[0].secondary_style, Some(8200));
        assert_eq!(detail.players[0].gold, None);
        assert_eq!(detail.players[0].wards_placed, None);
        assert_eq!(detail.players[0].stats["kills"], 2);
        assert!(!detail.players[0].stats.contains_key("goldEarned"));
        assert!(detail.timeline.is_none());
        assert_eq!(detail.teams[0].win, Some(true));
        assert_eq!(detail.teams[1].win, Some(false));
        assert!(detail.teams[1].objectives.is_empty());
        value["participants"][2]["stats"]
            .as_object_mut()
            .unwrap()
            .remove("visionScore");
        let partial = parse(&value, &owner).unwrap();
        assert!(partial
            .players
            .iter()
            .all(|p| p.score.is_none() && p.placement.is_none()));
        assert_eq!(partial.players[2].vision, None);
        value["participants"][2]["stats"]
            .as_object_mut()
            .unwrap()
            .remove("perk0");
        let missing_keystone = parse(&value, &owner).unwrap();
        assert_eq!(missing_keystone.players[2].keystone, None);
        assert_eq!(missing_keystone.players[2].perks, vec![8139]);
        value["participants"].as_array_mut().unwrap().truncate(1);
        let incomplete = parse(&value, &owner).unwrap();
        assert_eq!(incomplete.players.len(), 1);
        assert!(incomplete.players[0].score.is_none());
        assert!(incomplete
            .teams
            .iter()
            .all(|team| team.objectives.is_empty()));
    }

    fn ugg_fixture() -> Value {
        let mut post = Vec::new();
        let mut metrics = Vec::new();
        let mut ranks = Vec::new();
        // Deliberately order postGameData out of participantId order, just like live u.gg.
        let roles = [4u64, 1, 5, 3, 2];
        for i in 0..10usize {
            let team_id = if i < 5 { 100 } else { 200 };
            let pid = (i + 1) as u64;
            let name = format!("Player{pid}");
            let tag = "EUW";
            let role = roles[i % 5];
            let is_me = pid == 8;
            post.push(json!({
                "teamId": team_id,
                "championId": 100 + pid as i64,
                "riotUserName": name,
                "riotTagLine": tag,
                "summonerName": "",
                "role": role,
                "level": 14 + (pid % 4),
                "kills": if is_me { 9 } else { 3 },
                "deaths": if is_me { 2 } else { 4 },
                "assists": if is_me { 8 } else { 5 },
                "cs": 180 + pid * 5,
                "jungleCs": if role == 1 { 110 } else { 4 },
                "damage": if is_me { 28000 } else { 14000 },
                "damageTaken": 19000,
                "gold": 12000 + pid * 200,
                "visionScore": 24,
                "wardsPlaced": 9,
                "items": [3152, 3020, 4645, 0, 0, 0, 3364],
                "summonerSpells": [4, 12],
                "keystone": 8230,
                "subStyle": 8400,
            }));
            metrics.push(json!({
                "pid": pid, "timestamp": 0, "totalGold": 500,
                "riotUserName": name, "riotTagLine": tag
            }));
            metrics.push(json!({
                "pid": pid, "timestamp": 60000, "totalGold": if team_id == 100 { 1200 } else { 1500 },
                "riotUserName": name, "riotTagLine": tag
            }));
            if pid == 8 {
                ranks.push(json!({
                    "riotUserName": name, "riotTagLine": tag,
                    "rankScores": [
                        {"queueType": "ranked_solo_5x5", "tier": "challenger", "rank": "I", "lp": 1150, "wins": 90, "losses": 60, "seasonId": SEASON_ID},
                        {"queueType": "ranked_flex_sr", "tier": "diamond", "rank": "II", "lp": 40, "wins": 10, "losses": 5, "seasonId": SEASON_ID}
                    ]
                }));
            } else if pid == 1 {
                ranks.push(json!({
                    "riotUserName": name, "riotTagLine": tag,
                    "rankScores": [
                        {"queueType": "ranked_solo_5x5", "tier": "emerald", "rank": "III", "lp": 55, "wins": 20, "losses": 18, "seasonId": SEASON_ID}
                    ]
                }));
            } else if pid == 2 {
                // Present in allPlayerRanks with empty rankScores => Unranked, rank_loaded = true.
                ranks.push(json!({
                    "riotUserName": name, "riotTagLine": tag,
                    "rankScores": []
                }));
            }
        }
        post.reverse();
        json!({
            "data": {
                "match": {
                    "winningTeam": 200,
                    "matchSummary": {
                        "matchId": 8421752997u64,
                        "queueType": "ranked_solo_5x5",
                        "matchCreationTime": 1792168583474u64,
                        "matchDuration": 1800,
                        "win": true,
                        "championId": 108,
                        "kills": 9, "deaths": 2, "assists": 8,
                        "cs": 220, "jungleCs": 4, "damage": 28000, "gold": 13600,
                        "visionScore": 24, "level": 14, "role": 5,
                        "items": [3152, 3020, 4645, 0, 0, 0, 3364],
                        "summonerSpells": [4, 12],
                        "runes": [8230, 8226, 8210, 8237, 8444, 8242],
                        "primaryStyle": 8200,
                        "subStyle": 8400
                    },
                    "allPlayerRanks": ranks,
                    "historicalData": {
                        "matchId": "8421752997",
                        "queueType": "ranked_solo_5x5",
                        "primaryStyle": 8200,
                        "subStyle": 8400,
                        "runes": [8230, 8226, 8210, 8237, 8444, 8242],
                        "statShards": [5008, 5008, 5011],
                        "teamOneOverview": {
                            "bans": [76, -1, 157, 111, -1],
                            "baronKills": 0, "dragonKills": 1, "gold": 63000,
                            "inhibitorKills": 0, "kills": 15, "riftHeraldKills": 0, "towerKills": 2
                        },
                        "teamTwoOverview": {
                            "bans": [-1, 64, 78, 117, 236],
                            "baronKills": 1, "dragonKills": 3, "gold": 68000,
                            "inhibitorKills": 2, "kills": 21, "riftHeraldKills": 1, "towerKills": 9
                        },
                        "postGameData": post,
                        "metricsData": metrics,
                        "timelineData": [
                            {"timestamp": 15000, "eventType": "ward_placed", "riotUserName": "Player8", "riotTagLine": "EUW"},
                            {"timestamp": 30000, "eventType": "champion_kill", "riotUserName": "Player8", "riotTagLine": "EUW",
                             "victimId": 3, "victimRiotUserName": "Player3", "victimRiotTagLine": "EUW",
                             "position": [{"x": 7500, "y": 7500}]},
                            {"timestamp": 40000, "eventType": "monster_kill", "monsterType": "dragon", "monsterSubtype": "elder_dragon",
                             "riotUserName": "Player7", "riotTagLine": "EUW"},
                            {"timestamp": 50000, "eventType": "building_kill", "buildingType": "tower_building",
                             "teamId": 100, "killerId": 8}
                        ]
                    }
                }
            }
        })
    }

    #[test]
    fn parses_full_ugg_match_detail_with_ranks_objectives_bans_and_timeline() {
        let detail = parse_ugg_detail(&ugg_fixture(), 8421752997, "player8#euw").unwrap();
        assert_eq!(detail.source.as_deref(), Some("ugg"));
        assert_eq!(detail.game.id, 8421752997);
        assert_eq!(detail.game.queue, "solo");
        assert!(detail.game.win);
        assert_eq!(detail.game.champion_id, 108);
        assert_eq!(detail.game.role, "mid");
        assert_eq!(detail.players.len(), 10);
        // Players sorted by team (100 then 200), participant_id aligned with metricsData (1..=10).
        assert_eq!(
            detail.players.iter().map(|p| p.participant_id).collect::<Vec<_>>(),
            vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
        );
        let me = detail.players.iter().find(|p| p.me).unwrap();
        assert_eq!(me.participant_id, 8);
        assert_eq!(me.team_id, 200);
        assert_eq!(me.perks, vec![8230, 8226, 8210, 8237, 8444, 8242, 5008, 5008, 5011]);
        assert_eq!(me.keystone, Some(8230));
        assert_eq!(me.secondary_style, Some(8400));
        assert_eq!(me.placement, Some(1));
        assert!(me.score.is_some());
        assert!(me.rank_loaded);
        let me_rank = me.rank.as_ref().unwrap();
        assert_eq!((me_rank.tier.as_str(), me_rank.division.as_str(), me_rank.lp, me_rank.queue.as_str()),
            ("CHALLENGER", "", Some(1150), "Solo/Duo"));
        // Other players keep keystone/secondary_style for Scoreboard, empty perks, and proper rank_loaded state.
        let p1 = &detail.players[0];
        assert!(p1.perks.is_empty() && p1.keystone == Some(8230) && p1.secondary_style == Some(8400));
        assert!(p1.rank_loaded);
        assert_eq!(p1.rank.as_ref().unwrap().division, "III");
        let p2 = &detail.players[1];
        assert!(p2.rank_loaded && p2.rank.is_none());
        let p3 = &detail.players[2];
        assert!(!p3.rank_loaded && p3.rank.is_none());
        // Stats map exposes observed fields without inventing missing LCU-only fields.
        assert_eq!(me.stats["totalDamageDealtToChampions"], 28000);
        assert_eq!(me.stats["goldEarned"], 13600);
        assert!(!me.stats.contains_key("firstBloodKill"));
        // Teams carry win, objectives and non-skipped bans.
        assert_eq!(detail.teams[0].win, Some(false));
        assert_eq!(detail.teams[0].bans, vec![76, 157, 111]);
        assert_eq!(detail.teams[1].win, Some(true));
        assert_eq!(detail.teams[1].bans, vec![64, 78, 117, 236]);
        assert_eq!(detail.teams[1].objectives.iter().find(|o| o.label == "Towers").map(|o| o.kills), Some(9));
        // Timeline gold frames and events (kill with position, elder dragon, tower flipped to killer side 200).
        let tl = detail.timeline.as_ref().unwrap();
        assert_eq!(tl.frames.len(), 2);
        assert_eq!((tl.frames[1].blue_gold, tl.frames[1].red_gold, tl.frames[1].gold_diff), (6000, 7500, -1500));
        assert_eq!(tl.events.len(), 3);
        assert_eq!((tl.events[0].label.as_str(), tl.events[0].killer_id, tl.events[0].victim_id, tl.events[0].team_id),
            ("Champion kill", Some(8), Some(3), 200));
        assert_eq!(tl.events[0].position.as_ref().map(|p| (p.x, p.y)), Some((7500, 7500)));
        assert_eq!((tl.events[1].label.as_str(), tl.events[1].team_id), ("Elder", 200));
        assert_eq!((tl.events[2].label.as_str(), tl.events[2].team_id), ("Tower", 200));
        // Lane opponent on summary game resolves to blue mid (Player3, champ 103).
        let opp = detail.game.opponent.map(|i| detail.game.players[i as usize].champion_id);
        assert_eq!(opp, Some(103));
    }

    #[test]
    fn ugg_detail_degrades_gracefully_without_timeline_or_ranks_and_rejects_bad_payloads() {
        let mut partial = ugg_fixture();
        partial["data"]["match"]["historicalData"]["metricsData"] = Value::Null;
        partial["data"]["match"]["historicalData"]["timelineData"] = Value::Null;
        partial["data"]["match"]["allPlayerRanks"] = Value::Null;
        let detail = parse_ugg_detail(&partial, 8421752997, "Player8#EUW").unwrap();
        assert!(detail.timeline.is_none());
        assert_eq!(detail.players.len(), 10);
        assert!(detail.players.iter().all(|p| !p.rank_loaded && p.rank.is_none()));
        assert!(detail.players.iter().any(|p| p.me));

        // Mismatched match id, GraphQL errors, and missing player are cleanly rejected.
        assert!(parse_ugg_detail(&ugg_fixture(), 999999, "Player8#EUW").is_err());
        assert!(parse_ugg_detail(&json!({"errors": [{"message": "match_read_error"}]}), 8421752997, "Player8#EUW").is_err());
        let mut no_me = ugg_fixture();
        no_me["data"]["match"]["matchSummary"]["championId"] = json!(999);
        assert!(parse_ugg_detail(&no_me, 8421752997, "Missing#EUW").is_err());
    }
}
