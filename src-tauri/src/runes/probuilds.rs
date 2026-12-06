//! probuildstats / u.gg GraphQL client for pros' solo-queue builds.
//!
//! probuildstats.com is run by the same company as u.gg and serves pros' SOLO
//! QUEUE games, not pro play. The site is a React app that talks to an
//! undocumented GraphQL endpoint; the query below is the `ChampionMatchList`
//! operation taken verbatim from its `main.*.js` bundle, trimmed to the fields
//! the rune screen needs.
//!
//! Because the endpoint is undocumented it is treated as best-effort: a short
//! timeout, a per-champion cache, a short negative cache, and defensive parsing
//! that drops any match it cannot turn into a rune page instead of failing the
//! whole list.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::provider::ProviderError;

/// The GraphQL endpoint. The same API also answers at `https://u.gg/api`.
pub const ENDPOINT: &str = "https://u.gg/api";
/// Matches the API returns for one page.
pub const PAGE_SIZE: usize = 20;
/// A successful lookup is reused for this long, so one champion select makes a
/// single request per champion (plus explicit "load more").
pub const SUCCESS_TTL: Duration = Duration::from_secs(10 * 60);
/// A failed or unavailable lookup is remembered this long before retrying.
pub const FAILURE_TTL: Duration = Duration::from_secs(60);

/// u.gg answers in about three seconds, so a tighter limit fails on ordinary days.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(8);

/// The verified `ChampionMatchList` operation. The argument names, the paging
/// variable `$pageNumber` (1-based) and the role values come from the bundle.
pub const QUERY: &str = "\
query ChampionMatchList($championId: Int!, $role: String, $pageNumber: Int, $isOtp: Boolean) {
  getProChampionMatchList(championId: $championId, role: $role, pageNumber: $pageNumber, isOtp: $isOtp) {
    matchList {
      matchId
      normalizedName
      proLeague
      currentTeam
      calculatedRole
      version
      win
      matchTimestamp
      opponentChampionId
      matchDuration
      totalKills
      totalDeaths
      totalAssists
      proInfo { officialName league currentTeam }
      runes { perk0 perk1 perk2 perk3 perk4 perk5 primaryStyle subStyle }
      statShards
      summonerSpells
      finalBuild
      completedItems
      itemPath { itemId timestamp type }
      skillOrders
    }
  }
}";

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProInfo {
    #[serde(default)]
    pub official_name: String,
    #[serde(default)]
    pub league: String,
    #[serde(default)]
    pub current_team: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProRunes {
    #[serde(default)]
    pub perk0: Option<i64>,
    #[serde(default)]
    pub perk1: Option<i64>,
    #[serde(default)]
    pub perk2: Option<i64>,
    #[serde(default)]
    pub perk3: Option<i64>,
    #[serde(default)]
    pub perk4: Option<i64>,
    #[serde(default)]
    pub perk5: Option<i64>,
    #[serde(default)]
    pub primary_style: Option<i64>,
    #[serde(default)]
    pub sub_style: Option<i64>,
}

/// One purchase in a game's item path, with the game-time it happened.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemPathEntry {
    #[serde(default)]
    pub item_id: i64,
    /// Milliseconds since the game started.
    #[serde(default)]
    pub timestamp: i64,
    /// The API's event code: 1 for a purchase, 2 for a sale.
    #[serde(default, rename = "type")]
    pub kind: i64,
}

/// One pro solo-queue game, as the API reports it.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProMatch {
    #[serde(default)]
    pub match_id: i64,
    #[serde(default)]
    pub normalized_name: String,
    #[serde(default)]
    pub pro_league: String,
    #[serde(default)]
    pub current_team: String,
    #[serde(default)]
    pub calculated_role: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub win: bool,
    /// Milliseconds since the Unix epoch.
    #[serde(default)]
    pub match_timestamp: i64,
    #[serde(default)]
    pub opponent_champion_id: Option<i64>,
    /// Game length in seconds.
    #[serde(default)]
    pub match_duration: Option<u64>,
    #[serde(default)]
    pub total_kills: i64,
    #[serde(default)]
    pub total_deaths: i64,
    #[serde(default)]
    pub total_assists: i64,
    #[serde(default)]
    pub pro_info: ProInfo,
    #[serde(default)]
    pub runes: ProRunes,
    #[serde(default)]
    pub stat_shards: Vec<i64>,
    /// The pro's summoner spell ids, `[D, F]`, when the API reports them.
    #[serde(default, rename = "summonerSpells")]
    pub summoner_spells: Vec<i64>,
    /// The seven final inventory slots, trinket last, `0` for an empty slot.
    #[serde(default)]
    pub final_build: Vec<i64>,
    /// The items the pro completed, in the order the API lists them.
    #[serde(default)]
    pub completed_items: Vec<i64>,
    /// Every recorded purchase, with its game-time.
    #[serde(default)]
    pub item_path: Vec<ItemPathEntry>,
    /// The ability levelled at each level, one letter per level, e.g.
    /// `"EQWQQRQEQEREEWWR"`.
    #[serde(default)]
    pub skill_orders: Option<String>,
}

/// The trinket item ids. There is no trinket flag in the API, but the final
/// build includes the trinket in its last slot, so these are moved to the end
/// for display and drawn smaller.
pub fn is_trinket(item_id: i64) -> bool {
    matches!(item_id, 3340 | 3363 | 3364 | 3330)
}

impl ProMatch {
    /// The nine-id page the match used, or `None` when any part is missing so a
    /// malformed match can be skipped.
    pub fn selection(&self) -> Option<super::RuneSelection> {
        let keystone = self.runes.perk0?;
        let primary_runes = vec![self.runes.perk1?, self.runes.perk2?, self.runes.perk3?];
        let secondary_runes = vec![self.runes.perk4?, self.runes.perk5?];
        if self.stat_shards.len() != 3 {
            return None;
        }
        Some(super::RuneSelection {
            primary_page_id: self.runes.primary_style?,
            secondary_page_id: self.runes.sub_style?,
            keystone,
            primary_runes,
            secondary_runes,
            shards: self.stat_shards.clone(),
        })
    }

    /// The final build's item ids, empty slots dropped and the trinket last.
    pub fn final_items(&self) -> Vec<i64> {
        let mut items: Vec<i64> = self
            .final_build
            .iter()
            .copied()
            .filter(|id| *id > 0)
            .collect();
        if let Some(position) = items.iter().position(|id| is_trinket(*id)) {
            let trinket = items.remove(position);
            items.push(trinket);
        }
        items
    }

    /// The completed items in build order, with the finished items the API
    /// leaves out of `completedItems` taken from the final build: an upgrade
    /// (Seraph's, Diadem) takes the slot of the completed item that builds into
    /// it, anything else (support quest items) goes last. Completed items that
    /// are not in the final build were sold and are dropped; at most six remain.
    pub fn built_items(&self, catalog: &super::items::Catalog) -> Vec<i64> {
        let source = if self.completed_items.is_empty() { &self.final_build } else { &self.completed_items };
        let mut items: Vec<i64> = source.iter().copied().filter(|id| *id > 0 && !is_trinket(*id)).collect();
        if self.completed_items.is_empty() {
            return items;
        }
        let finished = catalog.finished();
        for id in self.final_build.iter().copied() {
            if finished.contains(&id) && !is_trinket(id) && !items.contains(&id) {
                let old = items
                    .iter()
                    .position(|old| !self.final_build.contains(old) && catalog.builds_into(*old, id));
                match old {
                    Some(slot) => items[slot] = id,
                    None => items.push(id),
                }
            }
        }
        if !self.final_build.is_empty() {
            items.retain(|id| self.final_build.contains(id));
        }
        items.truncate(6);
        items
    }

    /// The recorded purchases as whole minutes: `(minute, [(item id, count)])`.
    ///
    /// Only purchase events (`type: 1`) are kept; sells and undos are dropped.
    /// Purchases in the same minute form one group in purchase order, and
    /// repeated item ids inside a group collapse to one entry with a count.
    pub fn item_path_groups(&self) -> Vec<(i64, Vec<(i64, u32)>)> {
        let mut purchases: Vec<&ItemPathEntry> = self
            .item_path
            .iter()
            .filter(|entry| entry.kind == 1 && entry.item_id > 0)
            .collect();
        purchases.sort_by_key(|entry| entry.timestamp);
        let mut groups: Vec<(i64, Vec<(i64, u32)>)> = Vec::new();
        for entry in purchases {
            let minute = entry.timestamp.max(0) / 60_000;
            if groups.last().map(|(minute, _)| *minute) != Some(minute) {
                groups.push((minute, Vec::new()));
            }
            let items = &mut groups.last_mut().expect("a group was just pushed").1;
            match items.iter_mut().find(|(id, _)| *id == entry.item_id) {
                Some((_, count)) => *count += 1,
                None => items.push((entry.item_id, 1)),
            }
        }
        groups
    }

    /// The ability levelled at each level, as `Q`/`W`/`E`/`R`. Unknown letters
    /// are dropped and the order is capped at the 18 levels a game has.
    pub fn skill_order(&self) -> Vec<char> {
        self.skill_orders
            .as_deref()
            .unwrap_or("")
            .chars()
            .map(|letter| letter.to_ascii_uppercase())
            .filter(|letter| matches!(*letter, 'Q' | 'W' | 'E' | 'R'))
            .take(18)
            .collect()
    }

    /// The name to show, preferring the pro's display name.
    pub fn display_name(&self) -> &str {
        if self.pro_info.official_name.trim().is_empty() {
            &self.normalized_name
        } else {
            &self.pro_info.official_name
        }
    }
}

/// op.gg/League position to the role value the API expects. `None` means send
/// no role, which returns recent games across every role.
pub fn role_arg(position: &str) -> Option<&'static str> {
    match position.trim().to_ascii_lowercase().as_str() {
        "top" => Some("top"),
        "jungle" => Some("jungle"),
        "mid" | "middle" => Some("mid"),
        "adc" | "bottom" | "bot" => Some("adc"),
        // The API spells support `supp`.
        "support" | "supp" | "utility" => Some("supp"),
        _ => None,
    }
}

/// Human label for a `calculatedRole` value from the API.
pub fn role_label(role: &str) -> &str {
    match role {
        "top" => "Top",
        "jungle" => "Jungle",
        "mid" => "Mid",
        "adc" => "Bot",
        "supp" | "support" => "Support",
        "all" => "All roles",
        other => other,
    }
}

/// Whether a `currentTeam` value means the game is an OTP entry rather than a
/// real team. The API reports "One Trick Pony" for those.
pub fn is_otp(team: &str) -> bool {
    team.trim().eq_ignore_ascii_case("one trick pony")
}

/// The region a `proLeague` value belongs to, for the card's coloured badge.
///
/// The map is deliberately one flat list so a new league is a one-line change.
/// An unknown league returns its own code, which the card shows in a neutral
/// pill rather than hiding the league entirely.
pub fn region_for_league(league: &str) -> &str {
    let trimmed = league.trim();
    match trimmed.to_ascii_uppercase().as_str() {
        // EMEA Masters and the European regional leagues.
        "LEC" | "EMEA" | "LFL" | "PRM" | "SL" | "NLC" | "EBL" | "LIT" | "HLL" | "TCL" => "EU",
        "LCS" | "NACL" | "LTAN" | "LTA NORTH" => "NA",
        "LCK" | "LCKC" | "LCK CL" => "KR",
        "LPL" | "LDL" => "CN",
        "LCP" | "PCS" | "LJL" => "APAC",
        "VCS" => "VN",
        "CBLOL" | "LTAS" | "LTA SOUTH" => "BR",
        _ => trimmed,
    }
}

/// Cache key for one champion, role, page and source list. The source is part
/// of the key so the Pro and OTP lists can never serve each other's games.
pub fn cache_key(champion_id: i64, role: Option<&str>, page: u32, is_otp: bool) -> String {
    format!(
        "{champion_id}|{}|{page}|{}",
        role.unwrap_or("all"),
        if is_otp { "otp" } else { "pro" }
    )
}

/// Parses a GraphQL response into the matches that map to a valid rune page.
///
/// A match list that is empty is a valid answer (no recent games), not an
/// error. Individual malformed matches and entries are dropped.
pub fn parse(body: &str) -> Result<Vec<ProMatch>, ProviderError> {
    let value: Value = serde_json::from_str(body).map_err(|_| ProviderError::Format)?;
    if let Some(errors) = value.get("errors").and_then(Value::as_array) {
        if !errors.is_empty() {
            return Err(ProviderError::Unavailable);
        }
    }
    let list = value
        .pointer("/data/getProChampionMatchList/matchList")
        .and_then(Value::as_array)
        .ok_or(ProviderError::Format)?;
    let mut matches = Vec::with_capacity(list.len());
    let mut unreadable = 0;
    for entry in list {
        let Ok(parsed) = serde_json::from_value::<ProMatch>(entry.clone()) else {
            unreadable += 1;
            continue;
        };
        if parsed.match_id <= 0 || parsed.selection().is_none() {
            continue;
        }
        matches.push(parsed);
    }
    // Every entry failing to deserialize means the response shape changed, not
    // that there are no games; report it instead of showing an empty list.
    if !list.is_empty() && unreadable == list.len() {
        return Err(ProviderError::Format);
    }
    Ok(matches)
}

/// A cached lookup result.
pub enum Cached {
    Fresh(Vec<ProMatch>),
    Unavailable,
    Miss,
}

/// Successes and failures for pro build lookups, kept per champion/role/page.
#[derive(Default)]
pub struct MatchCache {
    success: HashMap<String, (Instant, Vec<ProMatch>)>,
    failures: HashMap<String, Instant>,
}

impl MatchCache {
    pub fn lookup(&self, key: &str) -> Cached {
        self.lookup_at(key, Instant::now())
    }

    pub fn lookup_at(&self, key: &str, now: Instant) -> Cached {
        if let Some((at, matches)) = self.success.get(key) {
            if now.saturating_duration_since(*at) < SUCCESS_TTL {
                return Cached::Fresh(matches.clone());
            }
        }
        if let Some(at) = self.failures.get(key) {
            if now.saturating_duration_since(*at) < FAILURE_TTL {
                return Cached::Unavailable;
            }
        }
        Cached::Miss
    }

    pub fn store(&mut self, key: String, matches: Vec<ProMatch>) {
        self.store_at(key, matches, Instant::now());
    }

    pub fn store_at(&mut self, key: String, matches: Vec<ProMatch>, now: Instant) {
        self.failures.remove(&key);
        self.success.insert(key, (now, matches));
    }

    pub fn fail(&mut self, key: String) {
        self.fail_at(key, Instant::now());
    }

    pub fn fail_at(&mut self, key: String, now: Instant) {
        self.failures.insert(key, now);
    }
}

pub struct ProBuildsClient {
    client: reqwest::Client,
    endpoint: String,
}

impl ProBuildsClient {
    pub fn new() -> Result<Self, ProviderError> {
        let client = reqwest::Client::builder()
            .connect_timeout(REQUEST_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|_| ProviderError::Unavailable)?;
        Ok(Self {
            client,
            endpoint: ENDPOINT.to_string(),
        })
    }

    /// The JSON body for one `ChampionMatchList` request.
    pub fn body(champion_id: i64, role: Option<&str>, page: u32, is_otp: bool) -> Value {
        let mut variables = serde_json::Map::new();
        variables.insert("championId".into(), json!(champion_id));
        if let Some(role) = role {
            variables.insert("role".into(), json!(role));
        }
        variables.insert("pageNumber".into(), json!(page.max(1)));
        variables.insert("isOtp".into(), json!(is_otp));
        json!({ "query": QUERY, "variables": variables })
    }

    async fn fetch(
        &self,
        champion_id: i64,
        role: Option<&str>,
        page: u32,
        is_otp: bool,
    ) -> Result<Vec<ProMatch>, ProviderError> {
        let response = self
            .client
            .post(&self.endpoint)
            .json(&Self::body(champion_id, role, page, is_otp))
            .send()
            .await
            .map_err(|e| ProviderError::from_reqwest(&e))?;
        if !response.status().is_success() {
            return Err(ProviderError::from_status(response.status()));
        }
        let body = response
            .text()
            .await
            .map_err(|_| ProviderError::Unavailable)?;
        parse(&body)
    }

    /// [`Self::fetch`] with its outcome recorded for Swapper Doctor.
    pub async fn matches(
        &self,
        champion_id: i64,
        role: Option<&str>,
        page: u32,
        is_otp: bool,
    ) -> Result<Vec<ProMatch>, ProviderError> {
        let found = self.fetch(champion_id, role, page, is_otp).await;
        super::health::record(super::health::Source::ProBuilds, "pro match list", &found);
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runes::page::{validate, CatalogIndex};
    use std::collections::HashMap;

    const FIXTURE: &str = include_str!("../../tests/fixtures/probuilds-ahri-mid.json");

    /// A catalog covering the rune trees the Ahri fixture uses (Domination
    /// 8100 and Sorcery 8200) plus the standard shard rows.
    fn catalog() -> CatalogIndex {
        let mut keystones = HashMap::new();
        keystones.insert(8112, 8100);
        keystones.insert(8124, 8100);
        keystones.insert(8214, 8200);
        let mut rows = HashMap::new();
        rows.insert(
            8100,
            vec![vec![8124, 8139], vec![8140, 8137], vec![8106, 8135]],
        );
        rows.insert(8200, vec![vec![8226, 8210], vec![8237, 8233], vec![8236]]);
        CatalogIndex {
            keystones,
            rows,
            shard_rows: vec![
                vec![5008, 5005, 5007],
                vec![5008, 5010, 5001],
                vec![5011, 5013, 5001],
            ],
        }
    }

    #[test]
    fn parses_matches_from_a_saved_response() {
        let matches = parse(FIXTURE).expect("fixture should parse");
        assert_eq!(matches.len(), PAGE_SIZE);
        let first = &matches[0];
        assert_eq!(first.match_id, 7994828910);
        assert_eq!(first.calculated_role, "mid");
        assert_eq!(first.pro_info.official_name, "TTV ROSEHAN LOL");
        assert_eq!(first.display_name(), "TTV ROSEHAN LOL");
        assert!(first.match_timestamp > 0);
        assert_eq!(first.runes.perk0, Some(8112));
        assert_eq!(first.opponent_champion_id, None);
        assert_eq!(first.match_duration, None);
    }

    #[test]
    fn reads_reported_opponent_and_game_duration() {
        let mut body: Value = serde_json::from_str(FIXTURE).unwrap();
        let first = &mut body["data"]["getProChampionMatchList"]["matchList"][0];
        first["opponentChampionId"] = json!(157);
        first["matchDuration"] = json!(1417);
        let matches = parse(&body.to_string()).unwrap();
        assert_eq!(matches[0].opponent_champion_id, Some(157));
        assert_eq!(matches[0].match_duration, Some(1417));
    }

    #[test]
    fn maps_a_pro_match_to_a_selection_that_passes_validation() {
        let matches = parse(FIXTURE).unwrap();
        let selection = matches[0].selection().expect("fixture has a full page");
        assert_eq!(selection.primary_page_id, 8100);
        assert_eq!(selection.secondary_page_id, 8200);
        assert_eq!(selection.keystone, 8112);
        assert_eq!(selection.primary_runes, vec![8139, 8140, 8106]);
        assert_eq!(selection.secondary_runes, vec![8237, 8226]);
        assert_eq!(selection.shards, vec![5005, 5008, 5011]);
        validate(&selection, &catalog()).expect("a real pro page should validate");
    }

    #[test]
    fn keeps_the_league_order_of_the_nine_ids() {
        let selection = parse(FIXTURE).unwrap()[0].selection().unwrap();
        assert_eq!(
            selection.perk_ids(),
            vec![8112, 8139, 8140, 8106, 8237, 8226, 5005, 5008, 5011]
        );
    }

    #[test]
    fn skips_malformed_entries_without_failing_the_list() {
        let body = r#"{"data":{"getProChampionMatchList":{"matchList":[
            {"matchId":1,"runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},"statShards":[5005,5008,5011]},
            {"matchId":0,"runes":{}},
            {"matchId":2,"runes":{"perk0":8112},"statShards":[]},
            {"matchId":3,"statShards":[]},
            {"matchId":4,"runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},"statShards":[5005,5008]}
        ]}}}"#;
        let matches = parse(body).unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].match_id, 1);
    }

    #[test]
    fn parses_a_live_match_with_numeric_item_path_types() {
        // Captured from the live API: `itemPath[].type` is a number there.
        let body = include_str!("../../tests/fixtures/probuilds-live-match.json");
        let matches = parse(body).expect("a live response should parse");
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].item_path[0].kind, 1);
        assert!(!matches[0].final_build.is_empty());
    }

    #[test]
    fn an_unrecognised_response_shape_is_an_error_not_an_empty_list() {
        let body = r#"{"data":{"getProChampionMatchList":{"matchList":[{"matchId":"not a number"}]}}}"#;
        assert!(parse(body).is_err());
    }

    #[test]
    fn an_empty_match_list_is_a_valid_answer() {
        let body = r#"{"data":{"getProChampionMatchList":{"matchList":[]}}}"#;
        assert!(parse(body).unwrap().is_empty());
    }

    #[test]
    fn reads_spells_and_recognises_otp_teams() {
        let body = r#"{"data":{"getProChampionMatchList":{"matchList":[{
            "matchId":1,
            "currentTeam":"One Trick Pony",
            "proInfo":{"currentTeam":"One Trick Pony","officialName":"Someone"},
            "runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},
            "statShards":[5005,5008,5011],
            "summonerSpells":[4,14]
        }]}}}"#;
        let matches = parse(body).unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].summoner_spells, vec![4, 14]);
        assert!(is_otp(&matches[0].pro_info.current_team));
        assert!(is_otp("one trick pony"));
        assert!(!is_otp("Gen.G Esports"));
        assert!(!is_otp(""));
    }

    #[test]
    fn reads_the_final_build_dropping_empty_slots_and_moving_the_trinket_last() {
        let matches = parse(FIXTURE).unwrap();
        assert_eq!(
            matches[0].final_items(),
            vec![6653, 3020, 4645, 3157, 3089, 3340]
        );
        // A trinket anywhere in the row is moved to the end.
        let body = r#"{"data":{"getProChampionMatchList":{"matchList":[{
            "matchId":1,
            "runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},
            "statShards":[5005,5008,5011],
            "finalBuild":[3340,6653,3157,0,0,0,0]
        }]}}}"#;
        assert_eq!(parse(body).unwrap()[0].final_items(), vec![6653, 3157, 3340]);
        assert!(is_trinket(3340) && is_trinket(3363) && is_trinket(3364) && is_trinket(3330));
        assert!(!is_trinket(6653) && !is_trinket(0));
    }

    #[test]
    fn groups_item_path_purchases_by_whole_minute() {
        let matches = parse(FIXTURE).unwrap();
        assert_eq!(
            matches[0].item_path_groups(),
            vec![
                (0, vec![(1056, 1), (2003, 1)]),
                (7, vec![(6653, 1)]),
                (9, vec![(3020, 1)]),
                (13, vec![(3157, 1)]),
                (17, vec![(4645, 1)]),
                (25, vec![(3089, 1)]),
            ]
        );
    }

    #[test]
    fn stacks_repeated_items_drops_non_purchases_and_splits_the_minute_at_60_000ms() {
        let match_json = r#"{"data":{"getProChampionMatchList":{"matchList":[{
            "matchId":1,
            "runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},
            "statShards":[5005,5008,5011],
            "itemPath":[
                {"itemId":1001,"timestamp":59999,"type":1},
                {"itemId":1001,"timestamp":59999,"type":1},
                {"itemId":1002,"timestamp":60000,"type":1},
                {"itemId":1001,"timestamp":30000,"type":2},
                {"itemId":1003,"timestamp":60001,"type":0}
            ]
        }]}}}"#;
        // Two buys at 59.999s stack in minute 0; 60.000s is minute 1. The sale
        // (type 2) and the type-0 entry are dropped.
        assert_eq!(
            parse(match_json).unwrap()[0].item_path_groups(),
            vec![(0, vec![(1001, 2)]), (1, vec![(1002, 1)])]
        );
    }

    #[test]
    fn parses_the_skill_order_dropping_unknown_letters_and_capping_at_18() {
        let match_json = r#"{"data":{"getProChampionMatchList":{"matchList":[{
            "matchId":1,
            "runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},
            "statShards":[5005,5008,5011],
            "skillOrders":"EQWQQRQEQEREEWWR"
        }]}}}"#;
        assert_eq!(
            parse(match_json).unwrap()[0].skill_order(),
            "EQWQQRQEQEREEWWR".chars().collect::<Vec<_>>()
        );
        // Unknown letters are ignored, lowercase is accepted, and the order
        // stops at 18 levels even when the API sends more.
        let match_json = r#"{"data":{"getProChampionMatchList":{"matchList":[{
            "matchId":1,
            "runes":{"perk0":8112,"perk1":8139,"perk2":8137,"perk3":8106,"perk4":8444,"perk5":8242,"primaryStyle":8100,"subStyle":8400},
            "statShards":[5005,5008,5011],
            "skillOrders":"q-ewxQEREEWWRQQEWWRQQ"
        }]}}}"#;
        assert_eq!(
            parse(match_json).unwrap()[0].skill_order(),
            "QEWQEREEWWRQQEWWRQ".chars().collect::<Vec<_>>()
        );
        // A missing field is an empty order, not an error.
        assert!(parse(FIXTURE).unwrap()[0].skill_order().is_empty());
    }

    #[test]
    fn rejects_graphql_errors_and_missing_data() {
        assert!(parse(r#"{"errors":[{"message":"nope"}]}"#).is_err());
        assert!(parse(r#"{"data":{}}"#).is_err());
        assert!(parse("not json").is_err());
    }

    #[test]
    fn a_changed_response_shape_is_a_format_error_not_an_outage() {
        assert_eq!(parse("not json"), Err(ProviderError::Format));
        assert_eq!(parse(r#"{"data":{}}"#), Err(ProviderError::Format));
        assert_eq!(
            parse(r#"{"errors":[{"message":"nope"}]}"#),
            Err(ProviderError::Unavailable)
        );
    }

    #[test]
    fn maps_positions_to_api_role_values() {
        assert_eq!(role_arg("top"), Some("top"));
        assert_eq!(role_arg("JUNGLE"), Some("jungle"));
        assert_eq!(role_arg("mid"), Some("mid"));
        assert_eq!(role_arg("adc"), Some("adc"));
        assert_eq!(role_arg("support"), Some("supp"));
        assert_eq!(role_arg("none"), None);
        assert_eq!(role_arg(""), None);
    }

    #[test]
    fn builds_a_graphql_body_with_only_the_needed_variables() {
        let body = ProBuildsClient::body(103, Some("mid"), 2, false);
        assert_eq!(body["variables"]["championId"], 103);
        assert_eq!(body["variables"]["role"], "mid");
        assert_eq!(body["variables"]["pageNumber"], 2);
        assert_eq!(body["variables"]["isOtp"], false);
        // No role means the API returns recent games across every role.
        let body = ProBuildsClient::body(103, None, 0, false);
        assert!(body["variables"].get("role").is_none());
        // Pages are clamped to the API's 1-based numbering.
        assert_eq!(body["variables"]["pageNumber"], 1);
    }

    #[test]
    fn caches_successes_for_ten_minutes_and_failures_for_one() {
        let now = Instant::now();
        let mut cache = MatchCache::default();
        let key = cache_key(103, Some("mid"), 1, false);
        assert!(matches!(cache.lookup_at(&key, now), Cached::Miss));

        cache.store_at(key.clone(), vec![ProMatch::default()], now);
        assert!(matches!(cache.lookup_at(&key, now), Cached::Fresh(_)));
        // Still fresh just under the TTL, stale after it.
        assert!(matches!(cache.lookup_at(&key, now + SUCCESS_TTL / 2), Cached::Fresh(_)));
        assert!(matches!(
            cache.lookup_at(&key, now + SUCCESS_TTL + Duration::from_secs(1)),
            Cached::Miss
        ));

        // A failed key is negative-cached for a minute.
        let failed = cache_key(103, Some("top"), 1, false);
        cache.fail_at(failed.clone(), now);
        assert!(matches!(cache.lookup_at(&failed, now + Duration::from_secs(30)), Cached::Unavailable));
        assert!(matches!(
            cache.lookup_at(&failed, now + FAILURE_TTL + Duration::from_secs(1)),
            Cached::Miss
        ));
    }

    #[test]
    fn a_new_success_clears_a_previous_failure() {
        let now = Instant::now();
        let mut cache = MatchCache::default();
        let key = cache_key(103, None, 1, false);
        cache.fail_at(key.clone(), now);
        cache.store_at(key.clone(), vec![ProMatch::default()], now);
        assert!(matches!(cache.lookup_at(&key, now), Cached::Fresh(_)));
    }

    #[test]
    fn distinguishes_role_page_and_source_in_the_cache_key() {
        assert_ne!(cache_key(103, Some("mid"), 1, false), cache_key(103, Some("mid"), 2, false));
        assert_ne!(cache_key(103, Some("mid"), 1, false), cache_key(103, Some("top"), 1, false));
        // The Pro and OTP lists must never share a cache slot.
        assert_ne!(cache_key(103, Some("mid"), 1, false), cache_key(103, Some("mid"), 1, true));
        assert_eq!(cache_key(103, None, 1, false), "103|all|1|pro");
        assert_eq!(cache_key(103, None, 1, true), "103|all|1|otp");
    }

    #[test]
    fn maps_leagues_to_their_regions() {
        for eu in ["LEC", "EMEA", "LFL", "NLC", "TCL"] {
            assert_eq!(region_for_league(eu), "EU");
        }
        assert_eq!(region_for_league("NACL"), "NA");
        assert_eq!(region_for_league("lcs"), "NA");
        assert_eq!(region_for_league("LTAN"), "NA");
        assert_eq!(region_for_league("LCKC"), "KR");
        assert_eq!(region_for_league("LPL"), "CN");
        assert_eq!(region_for_league("LJL"), "APAC");
        assert_eq!(region_for_league("VCS"), "VN");
        assert_eq!(region_for_league("CBLOL"), "BR");
        // An unknown league falls back to its own code, and blanks stay blank.
        assert_eq!(region_for_league("CD"), "CD");
        assert_eq!(region_for_league(""), "");
    }
}
