//! Runs one draft's lookups: every source at once, each failing on its own.
use super::card::{self, Card, RankedQueues};
use super::store::PastGame;
use super::{history, is_current, opgg, publish, store, Enemy, Game, GameSource, Mastery, Met, Queue, Scout, SourceState};
use crate::runes::Flights;
use futures_util::future::{join_all, OptionFuture};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::future::Future;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const TTL: Duration = Duration::from_secs(10 * 60);
const CACHE_LIMIT: usize = 64;

/// One answer per player for ten minutes; callers asking meanwhile share its request. Failures are not kept.
pub(super) struct Cache<T> {
    entries: Mutex<HashMap<String, (Instant, T)>>,
    flights: Flights<String>,
}

impl<T: Clone> Cache<T> {
    pub(super) fn new() -> Self {
        Self { entries: Mutex::default(), flights: Flights::new() }
    }

    fn get(&self, key: &str) -> Option<T> {
        super::lock(&self.entries).get(key).filter(|(at, _)| at.elapsed() < TTL).map(|(_, value)| value.clone())
    }

    pub(super) async fn get_or(&self, key: &str, fetch: impl Future<Output = Option<T>>) -> Option<T> {
        let gate = self.flights.gate(&key.to_string());
        let _flight = gate.lock().await;
        if let Some(value) = self.get(key) {
            return Some(value);
        }
        let value = fetch.await?;
        let mut entries = super::lock(&self.entries);
        if entries.len() >= CACHE_LIMIT {
            entries.clear();
        }
        entries.insert(key.into(), (Instant::now(), value.clone()));
        Some(value)
    }
}

static CARDS: LazyLock<Cache<Card>> = LazyLock::new(Cache::new);
static RANKS: LazyLock<Cache<RankedQueues>> = LazyLock::new(Cache::new);
static MASTERIES: LazyLock<Cache<Vec<Mastery>>> = LazyLock::new(Cache::new);
static OPGG: LazyLock<Cache<Vec<Game>>> = LazyLock::new(Cache::new);
static UGG: LazyLock<Cache<Vec<Game>>> = LazyLock::new(Cache::new);
static CLIENT: LazyLock<Cache<Vec<Game>>> = LazyLock::new(Cache::new);
static CARD_REQUEST: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Run {
    app: tauri::AppHandle,
    generation: u64,
    enemies: Vec<Enemy>,
    online: bool,
}

impl Run {
    fn change(&self, change: impl FnOnce(&mut Scout)) {
        publish(&self.app, self.generation, change);
    }

    fn change_enemy(&self, enemy: &Enemy, change: impl FnOnce(&mut Enemy)) {
        self.change(|scout| {
            if let Some(found) = scout.enemies.iter_mut().find(|e| e.puuid == enemy.puuid) {
                change(found);
            }
        });
    }

    /// Whether this source answered for this player. Nothing is requested once the draft is over.
    async fn games(&self, cache: &Cache<Vec<Game>>, enemy: &Enemy, fetch: impl Future<Output = Option<Vec<Game>>>) -> bool {
        let found = cache.get_or(&enemy.puuid, async { if is_current(self.generation) { fetch.await } else { None } }).await;
        let ok = found.is_some();
        if let Some(games) = found {
            self.change_enemy(enemy, |e| e.add_games(games));
        }
        ok
    }

    async fn cards(&self) {
        let asked = {
            let _turn = CARD_REQUEST.lock().await;
            let missing: Vec<&str> = self.enemies.iter().map(|e| e.puuid.as_str()).filter(|p| CARDS.get(p).is_none()).collect();
            missing.is_empty() || (is_current(self.generation) && card::request(&missing).await)
        };
        let results = join_all(self.enemies.iter().map(|enemy| async move {
            let cached = CARDS.get(&enemy.puuid);
            // Fetch ranks and champion mastery immediately in parallel so an unavailable scouting card never delays or drops them.
            let card_fut = async {
                let found = if asked { CARDS.get_or(&enemy.puuid, card::read(&enemy.puuid)).await } else { cached.clone() };
                let ok = found.is_some();
                if let Some(card) = found {
                    self.change_enemy(enemy, |e| card.apply(e));
                }
                ok
            };
            let rank_fut = async {
                if cached.as_ref().is_some_and(Card::has_both_ranks) {
                    return true;
                }
                let ranks = RANKS.get_or(&enemy.puuid, async { if is_current(self.generation) { card::ranked(&enemy.puuid).await } else { None } }).await;
                let ok = ranks.is_some();
                self.change_enemy(enemy, |e| {
                    e.rank_checked = Some(ok);
                    if let Some((solo, flex)) = ranks {
                        e.solo = e.solo.take().or(solo);
                        e.flex = e.flex.take().or(flex);
                    }
                });
                ok
            };
            let mastery_fut = async {
                let found = MASTERIES.get_or(&enemy.puuid, async { if is_current(self.generation) { card::masteries(&enemy.puuid).await } else { None } }).await;
                let ok = found.is_some();
                if let Some(list) = found {
                    self.change_enemy(enemy, |e| {
                        if list.len() > e.masteries.len() {
                            e.masteries = list;
                        }
                    });
                }
                ok
            };
            let (card_ok, rank_ok, mastery_ok) = tokio::join!(card_fut, rank_fut, mastery_fut);
            card_ok || (rank_ok && mastery_ok)
        })).await;
        self.change(|s| s.sources.card = SourceState::of(&results));
    }

    async fn ugg(&self) {
        let results = join_all(self.enemies.iter().map(|e| self.games(&UGG, e, history::ugg(&e.riot_id, self.generation)))).await;
        self.change(|s| s.sources.ugg = SourceState::of(&results));
    }

    /// OP.GG for everyone, each failure replaced by the client's history at once. Returns those replacements' results.
    async fn opgg_or_client(&self) -> Vec<bool> {
        let region = if self.online { client_region().await.and_then(|r| opgg::region(&r)) } else { None };
        let answered = Mutex::new(vec![]);
        let fallbacks = join_all(self.enemies.iter().map(|enemy| {
            let (region, answered) = (region.as_deref(), &answered);
            async move {
                if self.online {
                    let ok = match region {
                        Some(region) => self.games(&OPGG, enemy, opgg::fetch(&enemy.riot_id, region)).await,
                        None => false,
                    };
                    let mut results = super::lock(answered);
                    results.push(ok);
                    if results.len() == self.enemies.len() {
                        self.change(|s| s.sources.opgg = SourceState::of(&results));
                    }
                    if ok {
                        return None;
                    }
                }
                Some(self.games(&CLIENT, enemy, history::client(&enemy.puuid)).await)
            }
        })).await;
        if self.online && self.enemies.is_empty() {
            self.change(|s| s.sources.opgg = SourceState::Ok);
        }
        fallbacks.into_iter().flatten().collect()
    }

    /// Past games against these enemies: the saved ones at once, then the client's own history.
    async fn met(&self) -> bool {
        let Some(own) = own_puuid().await else { return false };
        let mut accounts = crate::matchup_records::saved_accounts(&self.app);
        let is_saved = accounts.contains(&own);
        if !is_saved {
            accounts.push(own.clone());
        }
        let saved = tokio::task::spawn_blocking(move || store::saved(&accounts)).await.unwrap_or_default();
        self.add_met(&saved, GameSource::Local);
        if !is_current(self.generation) {
            return false;
        }
        let known: BTreeSet<u64> = saved.keys().copied().collect();
        let Some((games, complete)) = history::own_games(&own, &known).await else { return false };
        self.add_met(&games, GameSource::Client);
        // Ranked 5s games from before Swapper saved them.
        let backfill: BTreeMap<u64, PastGame> = games.into_iter().filter(|(_, g)| g.queue == Queue::Ranked5s).collect();
        if is_saved && !backfill.is_empty() {
            let _ = tokio::task::spawn_blocking(move || store::remember(&own, backfill)).await;
        }
        complete
    }

    fn add_met(&self, games: &BTreeMap<u64, PastGame>, source: GameSource) {
        self.change(|scout| {
            for enemy in &mut scout.enemies {
                meet(enemy, games, source);
            }
        });
    }
}

/// Adds every past game against `enemy`.
pub(super) fn meet(enemy: &mut Enemy, games: &BTreeMap<u64, PastGame>, source: GameSource) {
    for (id, game) in games {
        let Some(seen) = game.enemies.iter().find(|e| e.puuid == enemy.puuid) else { continue };
        let (champion_id, role, at, queue) = (seen.champion, seen.role, game.at, game.queue);
        enemy.met.push(Met { champion_id, role, you_won: game.win, at, queue });
        enemy.add_games([Game { id: id.to_string(), at, queue, role, champion_id, win: Some(!game.win), source }]);
    }
    enemy.met.sort_by_key(|m| std::cmp::Reverse(m.at));
}

async fn own_puuid() -> Option<String> {
    let client = crate::runes::lcu().await.ok()?;
    let me: Value = crate::runes::lcu_get(&client, "/lol-summoner/v1/current-summoner").await.ok()?;
    me["puuid"].as_str().filter(|p| super::valid_puuid(p)).map(str::to_string)
}

async fn client_region() -> Option<String> {
    let client = crate::runes::lcu().await.ok()?;
    let locale: Value = crate::runes::lcu_get(&client, "/riotclient/region-locale").await.ok()?;
    locale["region"].as_str().map(str::to_string)
}

pub(super) async fn run(app: tauri::AppHandle, generation: u64, enemies: Vec<Enemy>, online: bool) {
    let run = Run { app, generation, enemies, online };
    let client = async {
        let (mut results, met) = tokio::join!(run.opgg_or_client(), run.met());
        results.push(met);
        run.change(|s| s.sources.client = SourceState::of(&results));
    };
    let ugg = OptionFuture::from(online.then(|| run.ugg()));
    tokio::join!(run.cards(), ugg, client);
}
