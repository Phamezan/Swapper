//! OP.GG's MCP match list. Its answer is text: `class` lines give each type's
//! field order, then one nested constructor expression holds the data.
use super::{Game, GameSource, Queue, Role};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

const ENDPOINT: &str = "https://mcp-api.op.gg/mcp";
const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_BODY: usize = 512 * 1024;
const LIMIT: usize = 20;
const MAX_DEPTH: usize = 32;
const FIELDS: [&str; 3] = [
    "data.game_history[].{id,created_at,game_type,game_length_second}",
    "data.game_history[].participants[].{champion_id,position}",
    "data.game_history[].participants[].stats.{result}",
];
static HTTP: OnceLock<Option<reqwest::Client>> = OnceLock::new();
static TURNS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(5);

/// The League Client's region as OP.GG's MCP region code ("EUW").
pub(super) fn region(client_region: &str) -> Option<String> {
    crate::runes::region_slug(crate::runes::ugg_record::region_id(client_region)?).map(str::to_ascii_uppercase)
}

struct Reader<'a> {
    text: &'a str,
    at: usize,
    classes: HashMap<&'a str, Vec<&'a str>>,
}

impl<'a> Reader<'a> {
    fn peek(&mut self) -> Option<char> {
        let rest = &self.text[self.at..];
        self.at += rest.len() - rest.trim_start().len();
        self.text[self.at..].chars().next()
    }

    fn word(&mut self) -> &'a str {
        let rest = &self.text[self.at..];
        let end = rest.find(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '.' | '-' | '+'))).unwrap_or(rest.len());
        self.at += end;
        &rest[..end]
    }

    fn string(&mut self) -> Option<Value> {
        let rest = &self.text[self.at..];
        let mut escaped = false;
        let end = rest.char_indices().skip(1).find_map(|(i, c)| {
            let closes = c == '"' && !escaped;
            escaped = c == '\\' && !escaped;
            closes.then_some(i + 1)
        })?;
        self.at += end;
        serde_json::from_str(&rest[..end]).ok()
    }

    /// Comma-separated values up to `close`. An empty slot is a null, so later fields keep their place.
    fn items(&mut self, close: char, depth: usize) -> Option<Vec<Value>> {
        self.at += 1;
        let mut items = vec![];
        loop {
            match self.peek()? {
                c if c == close => {
                    self.at += 1;
                    return Some(items);
                }
                ',' => items.push(Value::Null),
                _ => items.push(self.value(depth + 1)?),
            }
            match self.peek()? {
                ',' => self.at += 1,
                c if c == close => {}
                _ => return None,
            }
        }
    }

    fn value(&mut self, depth: usize) -> Option<Value> {
        if depth > MAX_DEPTH {
            return None;
        }
        match self.peek()? {
            '"' => return self.string(),
            '[' => return self.items(']', depth).map(Value::Array),
            _ => {}
        }
        let word = self.word();
        if word.is_empty() {
            return None;
        }
        if self.peek() != Some('(') {
            return Some(match word {
                "true" | "True" => true.into(),
                "false" | "False" => false.into(),
                // null, None and anything unknown carry no value.
                _ => serde_json::from_str::<serde_json::Number>(word).map_or(Value::Null, Value::Number),
            });
        }
        let values = self.items(')', depth)?;
        let fields = self.classes.get(word).cloned().unwrap_or_default();
        Some(Value::Object(fields.into_iter().map(String::from).zip(values).collect::<Map<_, _>>()))
    }
}

/// The text as the JSON it stands for.
fn decode(text: &str) -> Option<Value> {
    let mut classes = HashMap::new();
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim();
        if let Some((name, fields)) = trimmed.strip_prefix("class ").and_then(|l| l.split_once(':')) {
            classes.insert(name.trim(), fields.split(',').map(str::trim).collect());
        } else if !trimmed.is_empty() {
            break;
        }
        at += line.len();
    }
    Reader { text, at, classes }.value(0)
}

fn game(value: &Value) -> Option<Game> {
    let queue = match value["game_type"].as_str()? {
        "RANKED" => Queue::Ranked5s,
        "SOLORANKED" => Queue::Solo,
        "FLEXRANKED" => Queue::Flex,
        "NORMAL" => Queue::Normal,
        _ => return None,
    };
    let player = &value["participants"][0];
    let win = match player["stats"]["result"].as_str()? {
        "WIN" => true,
        "LOSE" => false,
        _ => return None, // a remake
    };
    let ended = chrono::DateTime::parse_from_rfc3339(value["created_at"].as_str()?).ok()?.timestamp_millis();
    let length = value["game_length_second"].as_u64().unwrap_or(0).saturating_mul(1000);
    Some(Game {
        id: value["id"].as_str().filter(|id| !id.is_empty())?.into(),
        // OP.GG's created_at is when the game ended; the other sources give its start.
        at: u64::try_from(ended).ok()?.saturating_sub(length),
        queue,
        role: Role::parse(player["position"].as_str().unwrap_or("")),
        champion_id: player["champion_id"].as_i64().filter(|id| *id > 0)?,
        win: Some(win),
        source: GameSource::Opgg,
    })
}

/// `None` when the text is not a match list at all; unusable games are skipped.
pub(super) fn parse(text: &str) -> Option<Vec<Game>> {
    let value = decode(text)?;
    Some(value.pointer("/data/game_history")?.as_array()?.iter().take(LIMIT).filter_map(game).collect())
}

/// The tool's text from a JSON-RPC answer, plain or as a server-sent event.
fn tool_text(body: &str) -> Option<String> {
    let json = body.lines().find_map(|line| line.strip_prefix("data:")).unwrap_or(body);
    let value: Value = serde_json::from_str(json.trim()).ok()?;
    let result = &value["result"];
    if result["isError"] == true {
        return None;
    }
    result["content"][0]["text"].as_str().map(str::to_string)
}

pub(super) async fn fetch(riot_id: &str, region: &str) -> Option<Vec<Game>> {
    let (name, tag) = crate::full_app::search::riot_id(riot_id).ok()?;
    let _turn = TURNS.acquire().await.ok()?;
    let client = HTTP.get_or_init(|| reqwest::Client::builder().timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("Swapper/", env!("CARGO_PKG_VERSION"))).build().ok()).as_ref()?;
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "lol_list_summoner_matches", "arguments": {
            "game_name": name, "tag_line": tag, "region": region, "limit": LIMIT, "desired_output_fields": FIELDS } } });
    let mut response = client.post(ENDPOINT).header("Accept", "application/json, text/event-stream").json(&body)
        .send().await.ok()?.error_for_status().ok()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_BODY {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    parse(&tool_text(std::str::from_utf8(&bytes).ok()?)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"class LolListSummonerMatches: data
class Data: game_history
class GameHistory: game_type,id,created_at,participants,game_length_second,extra
class Participant: position,champion_id,stats
class Stats: result

LolListSummonerMatches(Data([
GameHistory("RANKED","g (1), \"a\"","2026-11-30T10:30:00+09:00",[Participant("MID",101,Stats("LOSE"))],1800,null),
GameHistory("SOLORANKED","g2","2026-11-29T01:00:00Z",[Participant(null,-1,Stats("WIN"))],1500),
GameHistory("SOLORANKED","g3","2026-11-29T01:00:00Z",[Participant(null,22,Stats("WIN"))]),
GameHistory("FLEXRANKED","g4","2026-11-29T01:00:00+00:00",[Participant("ADC",22,Stats("WIN"))],,Mystery(1,[2,None],true)),
GameHistory("NORMAL","g5","2026-11-29T01:00:00+00:00",[Participant("SUPPORT",12,Stats("LOSE"))],1),
GameHistory("NORMAL","g6","2026-11-29T01:00:00+00:00",[Participant("TOP",12,Stats("UNKNOWN"))],1),
GameHistory("ARAM","g7","2026-11-29T01:00:00+00:00",[Participant("TOP",12,Stats("WIN"))],1),
GameHistory("NEWMODE","g8","2026-11-29T01:00:00+00:00",[Participant("TOP",12,Stats("WIN"))],1),
GameHistory("RANKED","g9",null,[Participant("JUNGLE",12,Stats("WIN"))],1),
GameHistory("RANKED","g10","2026-11-29T01:00:00+00:00",[],1),
GameHistory(null)]))"#;

    #[test]
    fn reads_fields_by_the_declared_order_and_skips_unusable_games() {
        let games = parse(SAMPLE).unwrap();
        let row = |g: &Game| (g.id.clone(), g.queue, g.role, g.champion_id, g.win);
        assert_eq!(games.iter().map(row).collect::<Vec<_>>(), [
            ("g (1), \"a\"".into(), Queue::Ranked5s, Role::Mid, 101, Some(false)),
            ("g3".into(), Queue::Solo, Role::Unknown, 22, Some(true)),
            ("g4".into(), Queue::Flex, Role::Adc, 22, Some(true)),
            ("g5".into(), Queue::Normal, Role::Support, 12, Some(false)),
        ]);
        // 10:30 +09:00 is the end of a 30-minute game.
        assert_eq!(games[0].at, chrono::DateTime::parse_from_rfc3339("2026-11-30T01:00:00Z").unwrap().timestamp_millis() as u64);
        assert!(games.iter().all(|g| g.source == GameSource::Opgg));
    }

    #[test]
    fn a_broken_answer_is_a_failure_and_an_empty_one_is_not() {
        let head = "class LolListSummonerMatches: data\nclass Data: game_history\n\n";
        assert_eq!(parse(&format!("{head}LolListSummonerMatches(Data([]))")), Some(vec![]));
        for text in ["", "Player not found", "LolListSummonerMatches(", "X(\"open", "\u{e9}(\u{2028}", "LolListSummonerMatches(Data(null))"] {
            assert_eq!(parse(text), None, "{text}");
            assert_eq!(parse(&format!("{head}{text}")), None, "{text}");
        }
        assert_eq!(parse(&"[".repeat(100_000)), None, "deep nesting is refused, not a stack overflow");
        for end in (0..SAMPLE.len()).filter(|i| SAMPLE.is_char_boundary(*i)) {
            assert_eq!(parse(&SAMPLE[..end]), None, "a cut-off answer is not a match list");
        }
    }

    #[test]
    fn unwraps_plain_and_streamed_answers_and_tool_errors() {
        let ok = r#"{"result":{"content":[{"type":"text","text":"hi"}]}}"#;
        assert_eq!(tool_text(ok).as_deref(), Some("hi"));
        assert_eq!(tool_text(&format!("event: message\ndata: {ok}\n\n")).as_deref(), Some("hi"));
        assert_eq!(tool_text(r#"{"result":{"isError":true,"content":[{"text":"no"}]}}"#), None);
        assert_eq!(tool_text(r#"{"error":{"message":"x"}}"#), None);
    }

    #[test]
    fn maps_client_regions_to_opgg_codes() {
        for (client, code) in [("EUW", "EUW"), ("EUNE", "EUNE"), ("NA", "NA"), ("KR", "KR"), ("la2", "LAS"), ("OC1", "OCE"), ("ME", "ME"), ("VN", "VN")] {
            assert_eq!(region(client).as_deref(), Some(code));
        }
        assert_eq!(region("PBE"), None);
    }

    /// `SWAPPER_SCOUT_IDS="Example#TAG,Example2#TAG" SWAPPER_SCOUT_REGION=EUW`, run with `--ignored --nocapture`.
    #[tokio::test]
    #[ignore = "live OP.GG request"]
    async fn live_fetch() {
        let ids = std::env::var("SWAPPER_SCOUT_IDS").expect("SWAPPER_SCOUT_IDS");
        let region = region(&std::env::var("SWAPPER_SCOUT_REGION").unwrap_or("EUW".into())).unwrap();
        let started = std::time::Instant::now();
        let results = futures_util::future::join_all(ids.split(',').map(|id| {
            let region = &region;
            async move { (fetch(id, region).await, started.elapsed()) }
        })).await;
        for (i, (games, took)) in results.iter().enumerate() {
            let games = games.as_ref().expect("no answer");
            let ours = games.iter().filter(|g| g.queue == Queue::Ranked5s).count();
            let roles = games.iter().filter(|g| g.role != Role::Unknown).count();
            println!("E{}: {} games, {ours} Ranked 5s, {roles} with a role, {took:?}", i + 1, games.len());
            assert!(!games.is_empty());
        }
    }
}
