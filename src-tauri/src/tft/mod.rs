pub(crate) mod augment_picks;
mod cache;
pub(crate) mod dashboard;
pub(crate) mod explorer;
pub(crate) mod game_tracks;
mod history;
pub(crate) mod items;
pub(crate) mod model;
pub(crate) use parse::auto_place;
mod parse;
mod patch_notes;
pub(crate) mod smeech;
#[cfg(test)]
mod tests;

pub(crate) use cache::Entry;
use cache::Cache;
use futures_util::stream::{self, StreamExt};
use model::{
    AugmentRating, BambooChampionItems, BambooGuide, BambooTip, BoardAssets, Catalog, Comp,
    ItemTier, LevelPack, MetaComps, MetaPositionsCache, PositionEntry, Source, Unit,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    future::Future,
    io,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const ACADEMY_API: &str = "https://tftacademy.com/api";
const META_COMPS: &str = "https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100";
const META_COMP_DETAILS: &str = "https://api-hc.metatft.com/tft-comps-api/comp_details";
const META_COMP_AUGMENTS: &str = "https://api-hc.metatft.com/tft-comps-api/comp_augment_tiers";
const META_AUGMENTS: &str = "https://api-hc.metatft.com/tft-stat-api/augments_tiers";
const HANDBOOK_AUGMENTS: &str = "https://tfthandbook.com/api/airtable/s-tier-augments";
const HANDBOOK_COMPS: &str = "https://tfthandbook.com/api/airtable/comps";
const CASITA_COMPS: &str = "https://lacasitadeltft.com/en/tierlist/comps";
const BAMBOO_COMPS: &str = "https://bambootft.com/";
const EXPERIMENTAL_COMPS: &str = "https://raw.githubusercontent.com/Phamezan/Swapper/main/src-tauri/resources/tft/experimental-comps.json";
const BUNDLED_EXPERIMENTAL_COMPS: &str = include_str!("../../resources/tft/experimental-comps.json");
// Bamboo's page alone passed 2 MB on 2026-12-23.
const MAX_BODY: usize = 16 * 1024 * 1024;
pub(crate) const MAX_RETRY_AFTER_SECS: u64 = 60;
const MAX_POSITION_BATCH: usize = 24;
const POSITION_CONCURRENCY: usize = 6;
const META_POSITIONS_FILE: &str = "metatft-positions.json";
const CASITA_DETAILS_FILE: &str = "lacasita-details.json";
const CASITA_UNIT_COUNTS_FILE: &str = "lacasita-unit-counts.json";
static HTTP: OnceLock<Result<reqwest::Client, reqwest::Error>> = OnceLock::new();
static COOLDOWNS: OnceLock<std::sync::Mutex<BTreeMap<String, std::time::Instant>>> = OnceLock::new();
static ACADEMY_COMPS: Cache = Cache::new("tftacademy-comps.json").declaring_set();
// La Casita publishes comps and moves tiers during the day, so its list expires sooner.
const CASITA_LIST_TTL: u64 = 30 * 60;
static CASITA_COMPS_CACHE: Cache = Cache::with_ttl("lacasita-comps.json", CASITA_LIST_TTL).declaring_set();
// Bamboo updates its list and tier moves just as often; set/tc are optional in Bamboo payloads.
static BAMBOO_CACHE: Cache = Cache::with_ttl("bamboo-comps-v2.json", CASITA_LIST_TTL);
static HANDBOOK_COMPS_CACHE: Cache = Cache::new("tfthandbook-comps.json").declaring_set();
static METATFT_COMPS: Cache = Cache::new("metatft-comps.json").declaring_set();
static EXPERIMENTAL_COMPS_CACHE: Cache = Cache::new("experimental-comps.json").declaring_set();
static META_POSITIONS_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static CASITA_DETAIL_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static ACADEMY_RATINGS: Cache = Cache::new("tftacademy-augments.json");
static META_RATINGS: Cache = Cache::new("metatft-augments.json");
static HANDBOOK_RATINGS: Cache = Cache::new("tfthandbook-augments.json");
static ITEMS: Cache = Cache::new("tftacademy-items.json");
static CATALOG: Cache = Cache::new("tftacademy-assets-v4.json");

fn cache_root() -> Result<PathBuf, String> {
    Ok(crate::vault::data_root()?.join("tft-cache"))
}

fn failure_root() -> Result<PathBuf, TftFailure> {
    cache_root().map_err(|message| TftFailure {
        kind: FailureKind::BadData,
        message,
        retry_after: None,
    })
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FailureKind {
    Offline,
    Blocked,
    RateLimited,
    Server,
    BadData,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct TftFailure {
    pub kind: FailureKind,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_after: Option<u64>,
}

#[derive(Debug)]
pub(crate) enum FetchError {
    Client(String),
    Transport(String),
    Status(u16),
    RateLimited { retry_after: Option<u64> },
    /// Local cooldown skip where no network request was sent.
    Cooldown { retry_after: u64 },
    Blocked(String),
    TooLarge(usize),
}

impl FetchError {
    /// 403/404, blocked challenge pages and other client errors are final;
    /// timeouts/rate limits and server errors are worth retrying.
    pub(crate) fn retryable(&self) -> bool {
        match self {
            Self::Status(code) => *code == 408 || *code == 429 || *code >= 500,
            Self::RateLimited { .. } | Self::Cooldown { .. } | Self::Transport(_) => true,
            Self::Client(_) | Self::Blocked(_) | Self::TooLarge(_) => false,
        }
    }

    pub(crate) fn kind(&self) -> FailureKind {
        match self {
            Self::Status(403) | Self::Blocked(_) => FailureKind::Blocked,
            Self::Status(429) | Self::RateLimited { .. } | Self::Cooldown { .. } => {
                FailureKind::RateLimited
            }
            Self::Status(408) | Self::Transport(_) | Self::Client(_) => FailureKind::Offline,
            Self::Status(code) if *code >= 500 => FailureKind::Server,
            Self::Status(_) | Self::TooLarge(_) => FailureKind::BadData,
        }
    }

    pub(crate) fn retry_after_secs(&self) -> Option<u64> {
        match self {
            Self::RateLimited { retry_after } => retry_after.map(|secs| secs.min(MAX_RETRY_AFTER_SECS)),
            Self::Cooldown { retry_after } => Some((*retry_after).min(MAX_RETRY_AFTER_SECS)),
            _ => None,
        }
    }
}

#[derive(Debug)]
pub(crate) enum TftError {
    Fetch(FetchError),
    Final(String),
    Context(String, Box<TftError>),
}

impl TftError {
    pub(crate) fn retryable(&self) -> bool {
        match self {
            Self::Fetch(error) => error.retryable(),
            Self::Final(_) => false,
            Self::Context(_, error) => error.retryable(),
        }
    }

    pub(crate) fn kind(&self) -> FailureKind {
        match self {
            Self::Fetch(error) => error.kind(),
            Self::Final(_) => FailureKind::BadData,
            Self::Context(_, error) => error.kind(),
        }
    }

    pub(crate) fn retry_after_secs(&self) -> Option<u64> {
        match self {
            Self::Fetch(error) => error.retry_after_secs(),
            Self::Final(_) => None,
            Self::Context(_, error) => error.retry_after_secs(),
        }
    }

    pub(crate) fn to_failure(&self) -> TftFailure {
        TftFailure {
            kind: self.kind(),
            message: self.to_string(),
            retry_after: self.retry_after_secs(),
        }
    }

    pub(crate) fn context(self, message: impl Into<String>) -> Self {
        Self::Context(message.into(), Box::new(self))
    }
}

impl From<FetchError> for TftError {
    fn from(error: FetchError) -> Self {
        Self::Fetch(error)
    }
}

impl From<String> for TftError {
    fn from(message: String) -> Self {
        Self::Final(message)
    }
}

impl From<&str> for TftError {
    fn from(message: &str) -> Self {
        Self::Final(message.to_owned())
    }
}

impl std::fmt::Display for TftError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Fetch(error) => std::fmt::Display::fmt(error, formatter),
            Self::Final(message) => formatter.write_str(message),
            Self::Context(context, error) => write!(formatter, "{context}: {error}"),
        }
    }
}

impl std::fmt::Display for FetchError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Client(error) => write!(formatter, "TFT HTTP client: {error}"),
            Self::Transport(error) => formatter.write_str(error),
            Self::Status(code) => write!(formatter, "HTTP {code}"),
            Self::RateLimited { retry_after: Some(secs) } => {
                write!(formatter, "HTTP 429 (retry after {secs}s)")
            }
            Self::RateLimited { retry_after: None } => formatter.write_str("HTTP 429"),
            Self::Cooldown { retry_after } => {
                write!(formatter, "HTTP 429 (retry after {retry_after}s)")
            }
            Self::Blocked(message) => write!(formatter, "blocked: {message}"),
            Self::TooLarge(limit) => write!(formatter, "response exceeds {limit} bytes"),
        }
    }
}

pub(crate) fn parse_retry_after(header: Option<&str>, now_secs: u64) -> Option<u64> {
    let raw = header?.trim();
    if let Ok(secs) = raw.parse::<u64>() {
        return Some(secs.min(MAX_RETRY_AFTER_SECS));
    }
    let until = chrono::DateTime::parse_from_rfc2822(raw).ok()?.timestamp();
    let delta = until.saturating_sub(i64::try_from(now_secs).unwrap_or(i64::MAX)).max(0) as u64;
    Some(delta.min(MAX_RETRY_AFTER_SECS))
}

pub(crate) fn looks_like_html_or_challenge(body: &[u8]) -> bool {
    let prefix = String::from_utf8_lossy(&body[..body.len().min(2048)]);
    let lower = prefix.trim_start().to_ascii_lowercase();
    lower.starts_with("<!doctype html")
        || lower.starts_with("<html")
        || lower.starts_with("<head")
        || lower.starts_with("<body")
        || (lower.starts_with('<') && is_challenge_page_bytes(body))
}

pub(crate) fn is_challenge_page_bytes(bytes: &[u8]) -> bool {
    let prefix = String::from_utf8_lossy(&bytes[..bytes.len().min(8192)]);
    let lower = prefix.to_ascii_lowercase();
    lower.contains("cf-browser-verification")
        || lower.contains("cf_chl_opt")
        || lower.contains("just a moment...")
        || lower.contains("attention required! | cloudflare")
        || lower.contains("enable javascript and cookies to continue")
}

pub(crate) fn is_challenge_page(html: &str) -> bool {
    is_challenge_page_bytes(html.as_bytes())
}

fn cooldown_map() -> &'static std::sync::Mutex<BTreeMap<String, std::time::Instant>> {
    COOLDOWNS.get_or_init(|| std::sync::Mutex::new(BTreeMap::new()))
}

fn provider_host(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, after)| after).unwrap_or(url);
    rest.split(['/', '?', '#'])
        .next()
        .unwrap_or(rest)
        .to_ascii_lowercase()
}

fn check_cooldown_in(
    map: &std::sync::Mutex<BTreeMap<String, std::time::Instant>>,
    key: &str,
    now_at: std::time::Instant,
) -> Result<(), FetchError> {
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(&until) = guard.get(key) {
        if now_at < until {
            let d = until.saturating_duration_since(now_at);
            let remaining = (d.as_secs() + u64::from(d.subsec_nanos() > 0))
                .clamp(1, MAX_RETRY_AFTER_SECS);
            return Err(FetchError::Cooldown {
                retry_after: remaining,
            });
        }
        guard.remove(key);
    }
    Ok(())
}

fn record_cooldown_in(
    map: &std::sync::Mutex<BTreeMap<String, std::time::Instant>>,
    key: &str,
    now_at: std::time::Instant,
    retry_after: Option<u64>,
) {
    let wait = retry_after
        .unwrap_or(MAX_RETRY_AFTER_SECS)
        .clamp(1, MAX_RETRY_AFTER_SECS);
    let candidate = now_at + Duration::from_secs(wait);
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    // Never let a shorter Retry-After shorten an active longer cooldown.
    guard
        .entry(key.to_owned())
        .and_modify(|existing| {
            if candidate > *existing {
                *existing = candidate;
            }
        })
        .or_insert(candidate);
}

async fn fetch_bytes_with_cooldown<F, Fut, N>(
    map: &std::sync::Mutex<BTreeMap<String, std::time::Instant>>,
    url: &str,
    now_fn: N,
    send: F,
) -> Result<Vec<u8>, FetchError>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<Vec<u8>, FetchError>>,
    N: Fn() -> std::time::Instant,
{
    let key = provider_host(url);
    check_cooldown_in(map, &key, now_fn())?;
    // The cooldown mutex is released before any network await.
    let result = send().await;
    if let Err(FetchError::RateLimited { retry_after }) = &result {
        record_cooldown_in(map, &key, now_fn(), *retry_after);
    }
    result
}

pub(crate) async fn fetch_bytes(url: &str) -> Result<Vec<u8>, FetchError> {
    // Type-erased: every loader awaits this, and the nested type is too deep for the compiler's `Send` check.
    let request: futures_util::future::BoxFuture<'_, _> = Box::pin(fetch_bytes_with_cooldown(cooldown_map(), url, std::time::Instant::now, || async {
        let client = HTTP
            .get_or_init(|| {
                reqwest::Client::builder()
                    .timeout(Duration::from_secs(8))
                    .connect_timeout(Duration::from_secs(4))
                    .redirect(reqwest::redirect::Policy::none())
                    .user_agent("Mozilla/5.0 Swapper/1.0")
                    .build()
            })
            .as_ref()
            .map_err(|error| FetchError::Client(error.to_string()))?;
        let transport = |error: reqwest::Error| FetchError::Transport(error.to_string());
        let mut response = client.get(url).send().await.map_err(transport)?;
        let status = response.status();
        if status.as_u16() == 429 {
            let retry_after = parse_retry_after(
                response.headers().get(reqwest::header::RETRY_AFTER).and_then(|v| v.to_str().ok()),
                now(),
            );
            return Err(FetchError::RateLimited { retry_after });
        }
        if !status.is_success() {
            return Err(FetchError::Status(status.as_u16()));
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(transport)? {
            if body.len() + chunk.len() > MAX_BODY {
                return Err(FetchError::TooLarge(MAX_BODY));
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }));
    request.await
}

pub(crate) async fn get_bytes(url: &str) -> Result<Vec<u8>, String> {
    fetch_bytes(url)
        .await
        .map_err(|error| format!("TFT request failed for {url}: {error}"))
}

async fn get_bytes_typed(url: &str) -> Result<Vec<u8>, TftError> {
    fetch_bytes(url)
        .await
        .map_err(|error| TftError::from(error).context(format!("TFT request failed for {url}")))
}

pub(crate) fn parse_json_body(url: &str, body: &[u8]) -> Result<Value, TftError> {
    if looks_like_html_or_challenge(body) {
        return Err(TftError::Fetch(FetchError::Blocked(format!(
            "HTML or challenge page from {url}"
        ))));
    }
    serde_json::from_slice(body)
        .map_err(|error| TftError::Final(format!("Invalid TFT JSON from {url}: {error}")))
}

async fn get_json(url: &str) -> Result<Value, TftError> {
    let body = get_bytes_typed(url).await?;
    parse_json_body(url, &body)
}

async fn get_html(url: &str) -> Result<String, TftError> {
    let body = get_bytes_typed(url).await?;
    let html = String::from_utf8(body)
        .map_err(|error| TftError::Final(format!("Invalid TFT page from {url}: {error}")))?;
    if is_challenge_page(&html) {
        return Err(TftError::Fetch(FetchError::Blocked(format!(
            "challenge page from {url}"
        ))));
    }
    Ok(html)
}

async fn academy(path: &str) -> Result<Value, TftError> {
    get_json(&format!("{ACADEMY_API}/{path}")).await
}

pub(super) async fn current_set() -> Result<u32, TftError> {
    Ok(catalog(&cache_root()?, false).await?.assets.set)
}

pub(crate) async fn overlay_catalog() -> Result<Catalog, TftError> {
    let root = cache_root()?;
    Box::pin(load_catalog(&root, false, None, true)).await
}

async fn catalog(root: &Path, refresh: bool) -> Result<Catalog, TftError> {
    Box::pin(load_catalog(root, refresh, None, false)).await
}

static LOOKUP: Cache = Cache::new("metatft-lookup-19.json");

pub(crate) const BIG_GRAB_BAG: &str = "https://raw.communitydragon.org/16.23/game/assets/maps/tft/icons/augments/hexcore/grab-bag-ii.png";
pub(crate) const META_CHAMPIONS: &str = "https://cdn.metatft.com/file/metatft/champions/";

// Academy lists these variants but has no corresponding WebP. Apply after
// cache reads so existing catalogs get the same art as fresh downloads.
fn fix_augment_icons(augments: &mut model::AssetMap) {
    for (id, url) in [
        ("DA_PandorasItemsIIMinus", "https://assets.tftacademy.com/augments/DA_PandorasItemsIIPlus.webp"),
        ("DA_PandorasItemsIIPlusPlus", "https://assets.tftacademy.com/augments/DA_PandorasItemsIIPlus.webp"),
        ("DA_Augment19_Manager_ManagementTrackPlus", "https://assets.tftacademy.com/augments/DA_Augment19_Manager_ManagementTrack.webp"),
        // The Plus image is a translucent Academy placeholder.
        ("DA_19_PentakillPrismaticTourPlus", "https://assets.tftacademy.com/augments/DA_19_PentakillPrismaticTour.webp"),
        ("DA_BigGrabBag", BIG_GRAB_BAG),
    ] {
        if let Some(asset) = augments.get_mut(id) {
            asset.icon_url = Some(url.into());
        }
    }
}

async fn load_catalog(root: &Path, refresh: bool, set: Option<u32>, overlay: bool) -> Result<Catalog, TftError> {
    Box::pin(async {
    let mut catalog = Box::pin(cached_catalog(root, refresh, set)).await?;
    if catalog.assets.set == 19 {
        for id in ["TFT19_Bongos", "TFT19_Panflute", "TFT19_Rainstick", "TFT19_Steeldrum"] {
            if let Some(asset) = catalog.assets.champions.get_mut(id) {
                asset.icon_url = Some(format!("{META_CHAMPIONS}{}.png", id.to_ascii_lowercase()));
            }
        }
        if catalog
            .trait_breakpoints
            .get("DA_OceanSong19")
            .is_none_or(|b| b.iter().all(|&n| n == 0))
        {
            catalog
                .trait_breakpoints
                .insert("DA_OceanSong19".into(), vec![3, 5, 7]);
            catalog
                .assets
                .trait_colors
                .insert("DA_OceanSong19".into(), vec![1, 3, 5]);
            if let Some(trait_asset) = catalog.assets.traits.get_mut("DA_OceanSong19") {
                if trait_asset.effects.is_empty()
                    || trait_asset.effects.iter().any(|e| e.contains("Placeholder"))
                {
                    trait_asset.effects = vec![
                        "(3) 1 Instrument; 25% Attack Speed, 5 Mana".into(),
                        "(5) 2 Instruments; 45% Attack Speed, 9 Mana".into(),
                        "(7) Every 10s, an ocean breeze heals Beach Pop champions for 20% Health and grants 30 Mana".into(),
                    ];
                }
            }
        }
        let fetch = async {
            let lookup = get_json("https://data.metatft.com/lookups/TFTSet19_latest_en_us.json").await?;
            Ok::<_, TftError>((parse::unlocks(&lookup)?, parse::augment_fallbacks(&lookup)))
        };
        if let Ok((rows, augments)) = Box::pin(LOOKUP.load(root, refresh, now(), fetch)).await {
            if overlay {
                for (id, asset) in augments {
                    if let std::collections::btree_map::Entry::Vacant(slot) = catalog.assets.augments.entry(id) {
                        if let Some(tier) = asset.tier {
                            catalog.augment_tiers.insert(slot.key().clone(), tier);
                        }
                        slot.insert(asset);
                    }
                }
            }
            for (id, condition) in rows {
                if let Some(card) = catalog.assets.champion_cards.get_mut(&id) {
                    card.unlock = Some(condition);
                }
            }
        }
    }
    fix_augment_icons(&mut catalog.assets.augments);
    Ok(catalog)
    }).await
}

async fn cached_catalog(root: &Path, refresh: bool, set: Option<u32>) -> Result<Catalog, TftError> {
    let result: Result<Catalog, TftError> =
        CATALOG.load(root, refresh, now(), Box::pin(fetch_catalog(set))).await;
    if refresh {
        return result;
    }
    // Keep saved assets usable offline until the catalog with hover card details loads.
    result.or_else(|error| {
        legacy_catalog(root)
            .filter(|catalog| set.is_none_or(|set| set == catalog.assets.set))
            .ok_or(error)
    })
}

async fn fetch_catalog(set: Option<u32>) -> Result<Catalog, TftError> {
    Box::pin(async {
        let path = set.map_or_else(|| "assets/champions".into(), |set| format!("assets/champions?set={set}"));
        let champions = academy(&path).await?;
        let found = parse::academy_set(&champions)?;
        if set.is_some_and(|set| set != found) {
            return Err(TftError::Final(format!("TFTAcademy returned set {found} for a different set")));
        }
        let items = format!("assets/items?set={found}");
        let augments = format!("assets/augments?set={found}");
        let traits = format!("assets/traits?set={found}");
        let (items, augments, wisps, traits) = tokio::try_join!(
            Box::pin(academy(&items)),
            Box::pin(academy(&augments)),
            Box::pin(academy("assets/wisps")),
            Box::pin(academy(&traits)),
        )?;
        Ok(parse::catalog(found, &champions, &items, &augments, &wisps, &traits)?)
    }).await
}

fn comps_set(comps: &[Comp]) -> Option<u32> {
    comps.iter().find_map(|comp| comp.set)
}

fn comps_meta(comps: &[Comp]) -> (Option<u32>, Option<String>) {
    (comps_set(comps), None)
}

fn known_set(root: &Path, loaded: Option<&Catalog>) -> Option<u32> {
    loaded
        .map(|catalog| catalog.assets.set)
        .or_else(|| peek_catalog(root).map(|catalog| catalog.assets.set))
}

fn peek_catalog(root: &Path) -> Option<Catalog> {
    CATALOG
        .peek::<Catalog>(root)
        .map(|entry| entry.data)
        .or_else(|| legacy_catalog(root))
}

fn legacy_catalog(root: &Path) -> Option<Catalog> {
    ["tftacademy-assets-v3.json", "tftacademy-assets-v2.json"].iter()
        .find_map(|file| fs::read(root.join(file)).ok())
        .and_then(|bytes| serde_json::from_slice::<Entry<Catalog>>(&bytes).ok())
        .map(|entry| entry.data)
}

async fn academy_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<Comp>>, TftError> {
    Box::pin(async {
        let now_secs = now();
        let expected_set = known_set(root, loaded);
        let prior = ACADEMY_COMPS.peek::<Vec<Comp>>(root);
        let result: Result<Entry<Vec<Comp>>, TftError> = ACADEMY_COMPS
            .load_entry_for_set(root, refresh, now_secs, expected_set, |comps| comps_meta(comps), async {
                let data = academy("tierlist/comps").await?;
                let lookup = loaded.cloned().or_else(|| (!refresh).then(|| peek_catalog(root)).flatten());
                let comps = parse::academy_comps_with_saved(
                    &data,
                    lookup.as_ref(),
                    prior.as_ref().map(|entry| entry.data.as_slice()),
                )?;
                history::record(root, Source::TftAcademy, &comps, now_secs);
                Ok(comps)
            })
            .await;
        let mut entry = result?;
        for comp in &mut entry.data {
            for unit in comp
                .units
                .iter_mut()
                .chain(&mut comp.early_units)
                .chain(&mut comp.alt_builds)
            {
                if unit.stars == Some(1) {
                    unit.stars = None;
                }
            }
        }
        history::apply(root, Source::TftAcademy, &mut entry.data, now());
        Ok(entry)
    }).await
}

async fn meta_comps_raw(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<MetaComps>, TftError> {
    Box::pin(async {
        let now_secs = now();
        let expected_set = known_set(root, loaded);
        // Native MetaTFT ids only read cached catalog data for display names; never wait on Academy's lock.
        let lookup = loaded.cloned().or_else(|| (!refresh).then(|| peek_catalog(root)).flatten());
        meta_comps_with(root, refresh, now_secs, expected_set, async {
            let data = get_json(META_COMPS).await?;
            let cluster_id = data["cluster_id"].as_u64();
            let augments = match cluster_id {
                Some(cluster) => match get_json(&format!("{META_COMP_AUGMENTS}?cluster_id={cluster}")).await {
                    Ok(json) => Ok(json),
                    Err(error) => Err(error.kind()),
                },
                None => Err(FailureKind::BadData),
            };
            Ok::<_, TftError>((data, augments, lookup))
        })
        .await
    }).await
}

async fn meta_comps_with<F, E>(
    root: &Path,
    refresh: bool,
    now_secs: u64,
    expected_set: Option<u32>,
    fetch: F,
) -> Result<Entry<MetaComps>, E>
where
    F: Future<Output = Result<(Value, Result<Value, FailureKind>, Option<Catalog>), E>>,
    E: cache::CacheError,
{
    let prior = METATFT_COMPS.peek::<MetaComps>(root);
    METATFT_COMPS
        .load_entry_for_set_if(
            root,
            refresh,
            now_secs,
            expected_set,
            |meta| (comps_set(&meta.comps), meta.patch.clone()),
            |meta| !meta.augments_unavailable,
            async {
                let (data, augments_res, lookup) = fetch.await?;
                let cluster_id = data["cluster_id"].as_u64();
                let patch = data["patch"]
                    .as_str()
                    .or_else(|| data["resolved_patch"]["patch"].as_str())
                    .map(str::to_owned);
                let (valid_augments, augments_failure) = match augments_res {
                    Ok(aug) if parse::meta_augments_valid(&data, &aug) => (Some(aug), None),
                    Ok(_) => (None, Some(FailureKind::BadData)),
                    Err(kind) => (None, cluster_id.map(|_| kind)),
                };
                let augments_unavailable = cluster_id.is_some() && valid_augments.is_none();
                let mut comps =
                    parse::meta_comps(&data, valid_augments.as_ref(), lookup.as_ref())?;
                // Never overwrite last-good augments with empty lists when the augment request fails or mismatches.
                if augments_unavailable {
                    let new_set = comps_set(&comps);
                    if let Some(prev) = prior.as_ref().filter(|entry| {
                        entry.data.cluster_id == cluster_id
                            && entry.set.or_else(|| comps_set(&entry.data.comps)) == new_set
                    }) {
                        for comp in &mut comps {
                            if let Some(old) = prev.data.comps.iter().find(|row| row.id == comp.id) {
                                if !old.augments.is_empty() {
                                    comp.augments = old.augments.clone();
                                }
                            }
                        }
                    }
                }
                history::record(root, Source::MetaTft, &comps, now_secs);
                Ok(MetaComps {
                    cluster_id,
                    patch,
                    augments_unavailable,
                    augments_failure,
                    comps,
                })
            },
        )
        .await
}

fn read_positions_cache(root: &Path) -> MetaPositionsCache {
    cache::read_json(&root.join(META_POSITIONS_FILE))
}

fn apply_positions(comp: &mut Comp, positions: &BTreeMap<String, u8>) {
    for unit in &mut comp.units {
        if let Some(&index) = positions.get(&unit.api_name) {
            unit.board_index = Some(index);
        }
    }
}

async fn meta_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<Comp>>, TftError> {
    let mut entry = meta_comps_raw(root, refresh, loaded).await?;
    let mut comps = std::mem::take(&mut entry.data.comps);
    for comp in &mut comps {
        for unit in &mut comp.units {
            if unit.stars.is_some_and(|s| s < 3) {
                unit.stars = None;
            }
        }
    }
    if let Some(cluster_id) = entry.data.cluster_id {
        let _guard = META_POSITIONS_LOCK.lock().await;
        let cached = read_positions_cache(root);
        if cached.cluster_id == Some(cluster_id) {
            for comp in &mut comps {
                if let Some(cluster) = comp.id.strip_prefix("metatft:") {
                    if let Some(pos) = cached.entries.get(cluster) {
                        apply_positions(comp, &pos.positions);
                    }
                }
            }
        }
    }
    history::apply(root, Source::MetaTft, &mut comps, now());
    let augments_failure = entry.data.augments_failure;
    let mut out = entry.with_data(comps);
    if out.set.is_none() {
        out.set = comps_set(&out.data);
    }
    if out.failure.is_none() {
        out.failure = augments_failure;
    }
    Ok(out)
}

#[derive(Default, Deserialize, Serialize)]
struct CasitaDetails {
    entries: BTreeMap<String, Entry<Comp>>,
}

fn casita_detail_key(set: Option<u32>, slug: &str) -> String {
    match set {
        Some(set) => format!("{set}:{slug}"),
        None => slug.to_owned(),
    }
}

/// Shared set-checked lookup for both reads and write guards so legacy slug-only
/// entries are never shadowed by truncated refreshes or leaked across sets.
fn find_casita_detail_key(
    entries: &BTreeMap<String, Entry<Comp>>,
    set: Option<u32>,
    slug: &str,
) -> Option<String> {
    let key = casita_detail_key(set, slug);
    if entries
        .get(&key)
        .is_some_and(|entry| set.is_none_or(|want| entry.set.or(entry.data.set) == Some(want)))
    {
        return Some(key);
    }
    if key != slug
        && entries
            .get(slug)
            .is_some_and(|entry| entry.set.or(entry.data.set) == set)
    {
        return Some(slug.to_owned());
    }
    None
}

fn casita_detail_incomplete(
    existing: &Comp,
    incoming: &Comp,
    expected_units: Option<usize>,
    counts: Option<(usize, usize)>,
) -> bool {
    if incoming.units.is_empty()
        || incoming.name.trim().is_empty()
        || incoming.units.iter().any(|u| u.api_name.trim().is_empty())
    {
        return true;
    }
    let existing_placed = existing.units.iter().any(|u| u.board_index.is_some());
    let incoming_placed = incoming.units.iter().any(|u| u.board_index.is_some());
    if existing_placed && !incoming_placed {
        return true;
    }
    let (unresolved, duplicates) = counts.unwrap_or((0, 0));
    // Same-set reply with unresolved rows must not replace a larger saved board.
    if unresolved > 0 && incoming.units.len() < existing.units.len() {
        return true;
    }
    if let Some(expected) = expected_units.filter(|&n| n > 0) {
        if incoming.units.len() + duplicates < expected {
            return true;
        }
    }
    false
}

fn read_casita_details(root: &Path) -> CasitaDetails {
    cache::read_json(&root.join(CASITA_DETAILS_FILE))
}

fn read_casita_unit_counts(root: &Path) -> BTreeMap<String, usize> {
    cache::read_json(&root.join(CASITA_UNIT_COUNTS_FILE))
}

fn save_casita_unit_counts(
    root: &Path,
    set: Option<u32>,
    counts: BTreeMap<String, usize>,
) -> Result<(), String> {
    if counts.is_empty() {
        return Ok(());
    }
    let mut stored = read_casita_unit_counts(root);
    for (slug, count) in counts {
        stored.insert(casita_detail_key(set, &slug), count);
    }
    cache::save_json(&root.join(CASITA_UNIT_COUNTS_FILE), &stored)
}

fn save_casita_detail_checked(
    root: &Path,
    set: Option<u32>,
    slug: &str,
    comp: &Comp,
    expected_units: Option<usize>,
    counts: Option<(usize, usize)>,
    now_secs: u64,
) -> Result<Option<Entry<Comp>>, String> {
    let mut details = read_casita_details(root);
    let target = set.or(comp.set);
    let key = casita_detail_key(target, slug);
    if let Some(existing) = find_casita_detail_key(&details.entries, target, slug)
        .and_then(|found| details.entries.get(&found))
    {
        if casita_detail_incomplete(&existing.data, comp, expected_units, counts) {
            let mut preserved = existing.clone();
            preserved.stale = true;
            preserved.failure = Some(FailureKind::BadData);
            preserved.retry_after = None;
            return Ok(Some(preserved));
        }
    }
    details.entries.insert(
        key,
        Entry {
            fetched_at: now_secs,
            data: comp.clone(),
            set: target,
            patch: None,
            stale: false,
            bundled: false,
            old_set: false,
            failure: None,
            retry_after: None,
        },
    );
    cache::save_json(&root.join(CASITA_DETAILS_FILE), &details)?;
    Ok(None)
}

/// La Casita's tier list has only the carry's items, no stars and no cells.
/// The comp pages have the real board, so every cached one replaces its list row's.
fn apply_casita_details(root: &Path, comps: &mut [Comp]) {
    let mut cached = read_casita_details(root).entries;
    for comp in comps {
        let Some(slug) = comp.id.strip_prefix("lacasita:") else {
            continue;
        };
        let Some(entry) = find_casita_detail_key(&cached, comp.set, slug)
            .and_then(|found| cached.remove(&found))
        else {
            continue;
        };
        let detail = entry.data;
        if detail.set != comp.set {
            continue;
        }
        comp.units = detail.units;
        comp.traits = detail.traits;
        comp.main_champion = detail.main_champion;
        comp.guide_carries = detail.guide_carries;
        comp.augments = detail.augments;
        comp.early_units = detail.early_units;
        comp.alt_builds = detail.alt_builds;
    }
}

async fn casita_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<Comp>>, TftError> {
    Box::pin(async {
        let expected_set = known_set(root, loaded);
        let parsed_counts = std::sync::Mutex::new(None::<(Option<u32>, BTreeMap<String, usize>)>);
        let entry = casita_comps_with(root, refresh, now(), expected_set, async {
            let (html, lookup) = tokio::join!(
                Box::pin(get_html(CASITA_COMPS)),
                Box::pin(optional_catalog(root, refresh)),
            );
            let state = parse::ng_state(&html?)?;
            let comps = parse::casita_comps(&state, loaded.or(lookup.as_ref()))?;
            let counts = parse::casita_list_unit_counts(&state);
            *parsed_counts.lock().unwrap_or_else(|e| e.into_inner()) = Some(counts);
            Ok::<_, TftError>(comps)
        })
        .await?;
        if !entry.stale && !entry.old_set {
            if let Some((set, counts)) = parsed_counts.into_inner().unwrap_or_else(|e| e.into_inner()) {
                let _ = save_casita_unit_counts(root, set.or(entry.set), counts);
            }
        }
        Ok(entry)
    }).await
}

async fn casita_comps_with<F, E>(
    root: &Path,
    refresh: bool,
    now_secs: u64,
    expected_set: Option<u32>,
    fetch: F,
) -> Result<Entry<Vec<Comp>>, E>
where
    F: std::future::Future<Output = Result<Vec<Comp>, E>>,
    E: cache::CacheError,
{
    let mut entry: Entry<Vec<Comp>> = CASITA_COMPS_CACHE
        .load_entry_for_set(
            root,
            refresh,
            now_secs,
            expected_set,
            |comps| comps_meta(comps),
            async {
                let comps = fetch.await?;
                history::record(root, Source::LaCasita, &comps, now_secs);
                Ok::<_, E>(comps)
            },
        )
        .await?;
    apply_casita_details(root, &mut entry.data);
    history::apply(root, Source::LaCasita, &mut entry.data, now_secs);
    Ok(entry)
}

/// A comp page is cached longer than the list, and pages replace list rows in the
/// app and overlay. Tier, name and badge therefore always come from the list.
fn follow_casita_list(root: &Path, mut comp: Comp, now_secs: u64) -> Comp {
    let row = CASITA_COMPS_CACHE
        .peek::<Vec<Comp>>(root)
        .and_then(|entry| {
            entry
                .data
                .into_iter()
                .find(|row| row.id == comp.id && row.set == comp.set)
        });
    if let Some(row) = row {
        comp.name = row.name;
        comp.tier = row.tier;
        comp.variant_group = row.variant_group;
        comp.variant_order = row.variant_order;
    }
    history::apply(root, Source::LaCasita, std::slice::from_mut(&mut comp), now_secs);
    comp
}

#[derive(Deserialize, Serialize)]
struct BambooData {
    comps: Vec<Comp>,
    tips: Vec<BambooTip>,
    #[serde(default)]
    champion_items: BTreeMap<String, BambooChampionItems>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tips_fetched_at: Option<u64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    tips_stale: bool,
}

async fn bamboo_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<BambooData>, TftError> {
    Box::pin(async {
        let expected_set = known_set(root, loaded);
        bamboo_comps_with(root, refresh, now(), expected_set, fetch_bamboo(root, refresh, loaded))
        .await
    }).await
}

async fn fetch_bamboo(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<(Vec<Comp>, Vec<BambooTip>, BTreeMap<String, BambooChampionItems>), TftError> {
    let (html, lookup) = tokio::join!(
        Box::pin(get_html(BAMBOO_COMPS)),
        Box::pin(optional_catalog(root, refresh)),
    );
    let data = parse::bamboo_data(&html?)?;
    let catalog = loaded.or(lookup.as_ref()).ok_or("Bamboo comps need TFTAcademy assets")?;
    Ok(parse::bamboo(&data, catalog)?)
}

async fn bamboo_comps_with<F, E>(
    root: &Path,
    refresh: bool,
    now_secs: u64,
    expected_set: Option<u32>,
    fetch: F,
) -> Result<Entry<BambooData>, E>
where
    F: std::future::Future<
        Output = Result<
            (Vec<Comp>, Vec<BambooTip>, BTreeMap<String, BambooChampionItems>),
            E,
        >,
    >,
    E: cache::CacheError,
{
    let prior = BAMBOO_CACHE.peek::<BambooData>(root);
    let mut entry: Entry<BambooData> = BAMBOO_CACHE
        .load_entry_for_set(
            root,
            refresh,
            now_secs,
            expected_set,
            |data| comps_meta(&data.comps),
            async {
                let (comps, mut tips, champion_items) = fetch.await?;
                let new_set = comps_set(&comps);
                let mut tips_fetched_at = Some(now_secs);
                let mut tips_stale = false;
                // A missing or empty tips field must not wipe saved Tech Vault tips.
                if tips.is_empty() {
                    if let Some(saved) = prior.as_ref().filter(|entry| {
                        !entry.data.tips.is_empty()
                            && entry.set.or_else(|| comps_set(&entry.data.comps)) == new_set
                    }) {
                        tips = saved.data.tips.clone();
                        tips_fetched_at = saved.data.tips_fetched_at.or(Some(saved.fetched_at));
                        tips_stale = true;
                    }
                }
                history::record(root, Source::Bamboo, &comps, now_secs);
                Ok::<_, E>(BambooData {
                    comps,
                    tips,
                    champion_items,
                    tips_fetched_at,
                    tips_stale,
                })
            },
        )
        .await?;
    history::apply(root, Source::Bamboo, &mut entry.data.comps, now_secs);
    Ok(entry)
}

async fn handbook_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<Comp>>, TftError> {
    Box::pin(async {
        let now_secs = now();
        let expected_set = known_set(root, loaded);
        let result: Result<Entry<Vec<Comp>>, TftError> = HANDBOOK_COMPS_CACHE
            .load_entry_for_set(
                root,
                refresh,
                now_secs,
                expected_set,
                |comps| comps_meta(comps),
                async {
                    let (data, lookup) = tokio::join!(
                        Box::pin(get_json(HANDBOOK_COMPS)),
                        Box::pin(optional_catalog(root, refresh)),
                    );
                    let comps = parse::handbook_comps(&data?, loaded.or(lookup.as_ref()))?;
                    history::record(root, Source::TftHandbook, &comps, now_secs);
                    Ok(comps)
                },
            )
            .await;
        let mut entry = result?;
        history::apply(root, Source::TftHandbook, &mut entry.data, now());
        Ok(entry)
    }).await
}

fn bundled_experimental_comps() -> Result<Vec<Comp>, String> {
    let data: Value = serde_json::from_str(BUNDLED_EXPERIMENTAL_COMPS)
        .map_err(|error| format!("Invalid bundled experimental TFT comps: {error}"))?;
    parse::experimental_comps(&data)
}

async fn experimental_comps(root: &Path, refresh: bool) -> Result<Entry<Vec<Comp>>, TftError> {
    Box::pin(experimental_comps_with(root, refresh, now(), known_set(root, None), get_json(EXPERIMENTAL_COMPS))).await
}

async fn experimental_comps_with<F, E>(
    root: &Path,
    refresh: bool,
    now_secs: u64,
    expected_set: Option<u32>,
    fetch: F,
) -> Result<Entry<Vec<Comp>>, E>
where
    F: std::future::Future<Output = Result<Value, E>>,
    E: cache::CacheError,
{
    let result: Result<Entry<Vec<Comp>>, E> = EXPERIMENTAL_COMPS_CACHE
        .load_entry_for_set(
            root,
            refresh,
            now_secs,
            expected_set,
            |comps| comps_meta(comps),
            async {
                let data = fetch.await?;
                let comps = parse::experimental_comps(&data)?;
                history::record(root, Source::Experimental, &comps, now_secs);
                Ok(comps)
            },
        )
        .await;
    // Optional source: bundled copy is marked bundled (never "fetched now");
    // a previously cached remote fetch keeps its saved age via load_entry_for_set.
    let mut entry = result.or_else(|error| {
        let failure = error.failure_kind();
        bundled_experimental_comps()
            .map(|data| {
                let set = comps_set(&data);
                let old_set = expected_set.is_some_and(|want| set.is_some_and(|have| have != want));
                Entry {
                    fetched_at: 0,
                    set,
                    patch: None,
                    data,
                    stale: old_set,
                    bundled: true,
                    old_set,
                    failure,
                    retry_after: None,
                }
            })
            .map_err(|bundled_error| E::from(format!("{error}. {bundled_error}")))
    })?;
    history::apply(root, Source::Experimental, &mut entry.data, now_secs);
    Ok(entry)
}

fn casita_list_row(root: &Path, slug: &str, set: Option<u32>) -> Option<Comp> {
    let id = format!("lacasita:{slug}");
    CASITA_COMPS_CACHE
        .peek::<Vec<Comp>>(root)
        .and_then(|entry| {
            entry
                .data
                .into_iter()
                .find(|row| row.id == id && set.is_none_or(|want| row.set == Some(want)))
        })
}

async fn casita_detail(
    root: &Path,
    slug: &str,
    requested_set: Option<u32>,
) -> Result<Entry<Comp>, TftError> {
    Box::pin(async {
        let list_row = casita_list_row(root, slug, requested_set);
        let row_set = list_row.as_ref().and_then(|row| row.set);
        let row_units = list_row.as_ref().map(|row| row.units.len()).filter(|&n| n > 0);
        let catalog = Box::pin(catalog(root, false)).await.ok();
        let target_set = requested_set
            .or(row_set)
            .or_else(|| catalog.as_ref().map(|catalog| catalog.assets.set));
        let list_declared = read_casita_unit_counts(root)
            .get(&casita_detail_key(target_set, slug))
            .copied();
        let fallback_expected = list_declared.or(row_units);
        let matching_catalog = catalog
            .as_ref()
            .filter(|catalog| target_set.is_none_or(|want| catalog.assets.set == want));
        let set = target_set.unwrap_or(19);
        casita_detail_with_counts(root, slug, target_set, fallback_expected, now(), async {
            let html = get_html(&format!("{CASITA_COMPS}/{set}/{slug}")).await?;
            let state = parse::ng_state(&html)?;
            let (payload_declared, unresolved, duplicates) =
                parse::casita_detail_counts(&state, slug, target_set, matching_catalog);
            let comp = parse::casita_detail_for_set(&state, slug, target_set, matching_catalog)?;
            Ok::<_, TftError>((comp, payload_declared, Some((unresolved, duplicates))))
        })
        .await
    }).await
}

#[cfg(test)]
async fn casita_detail_with<F>(
    root: &Path,
    slug: &str,
    target_set: Option<u32>,
    expected_units: Option<usize>,
    now_secs: u64,
    fetch: F,
) -> Result<Entry<Comp>, TftError>
where
    F: Future<Output = Result<Comp, TftError>>,
{
    casita_detail_with_counts(root, slug, target_set, expected_units, now_secs, async {
        Ok((fetch.await?, None, None))
    })
    .await
}

async fn casita_detail_with_counts<F>(
    root: &Path,
    slug: &str,
    target_set: Option<u32>,
    fallback_expected_units: Option<usize>,
    now_secs: u64,
    fetch: F,
) -> Result<Entry<Comp>, TftError>
where
    F: Future<Output = Result<(Comp, Option<usize>, Option<(usize, usize)>), TftError>>,
{
    let mut entries = read_casita_details(root).entries;
    let existing = find_casita_detail_key(&entries, target_set, slug)
        .and_then(|found| entries.remove(&found));
    if let Some(entry) = existing.as_ref().filter(|entry| {
        now_secs
            .checked_sub(entry.fetched_at)
            .is_some_and(|age| age < cache::TTL)
            && target_set.is_none_or(|want| entry.set.or(entry.data.set) == Some(want))
    }) {
        return Ok(entry.clone());
    }
    match Box::pin(fetch).await {
        Ok((comp, payload_declared, counts)) => {
            let expected_units = match (payload_declared, fallback_expected_units) {
                (Some(a), Some(b)) => Some(a.max(b)),
                (a, b) => a.or(b),
            };
            if let (Some(want), Some(have)) = (target_set, comp.set) {
                if have != want {
                    let mismatch = TftError::Final(format!(
                        "La Casita set mismatch: expected set {want}, got set {have}"
                    ));
                    return existing
                        .map(|mut entry| {
                            let cached_set = entry.set.or(entry.data.set);
                            entry.set = cached_set;
                            entry.stale = true;
                            entry.old_set = cached_set != Some(want);
                            entry.failure = Some(FailureKind::BadData);
                            entry.retry_after = None;
                            entry
                        })
                        .ok_or(mismatch);
                }
            }
            let _guard = CASITA_DETAIL_LOCK.lock().await;
            if let Some(preserved) = save_casita_detail_checked(
                root,
                target_set,
                slug,
                &comp,
                expected_units,
                counts,
                now_secs,
            )
            .map_err(TftError::from)?
            {
                return Ok(preserved);
            }
            Ok(Entry {
                fetched_at: now_secs,
                set: comp.set.or(target_set),
                patch: None,
                data: comp,
                stale: false,
                bundled: false,
                old_set: false,
                failure: None,
                retry_after: None,
            })
        }
        Err(error) => {
            let failure = error.kind();
            let retry_after = error.retry_after_secs();
            existing
                .map(|mut entry| {
                    let cached_set = entry.set.or(entry.data.set);
                    entry.set = cached_set;
                    entry.stale = true;
                    entry.old_set = target_set.is_some_and(|want| cached_set != Some(want));
                    entry.failure = Some(failure);
                    entry.retry_after = retry_after;
                    entry
                })
                .ok_or_else(|| error.context("No cached La Casita comp available"))
        }
    }
}

async fn load_meta_positions<F, Fut>(
    root: &Path,
    cluster_id: u64,
    targets: Vec<(String, Vec<Unit>)>,
    catalog: Option<&Catalog>,
    now_secs: u64,
    fetch_detail: F,
) -> Result<BTreeMap<String, BTreeMap<String, u8>>, String>
where
    F: Fn(u64, String) -> Fut,
    Fut: Future<Output = Result<Value, String>>,
{
    let mut resolved = BTreeMap::new();
    let mut stale_fallbacks: BTreeMap<String, BTreeMap<String, u8>> = BTreeMap::new();
    let mut to_fetch: Vec<(String, Vec<Unit>)> = Vec::new();

    {
        let _guard = META_POSITIONS_LOCK.lock().await;
        let cached = read_positions_cache(root);
        let matching = cached.cluster_id == Some(cluster_id);
        for (cluster, units) in targets {
            let entry = matching
                .then(|| cached.entries.get(&cluster))
                .flatten();
            if let Some(entry) = entry {
                let fresh = now_secs
                    .checked_sub(entry.fetched_at)
                    .is_some_and(|age| age < cache::TTL);
                if fresh {
                    resolved.insert(format!("metatft:{cluster}"), entry.positions.clone());
                    continue;
                }
                stale_fallbacks.insert(cluster.clone(), entry.positions.clone());
            }
            to_fetch.push((cluster, units));
        }
    }

    if to_fetch.is_empty() {
        return Ok(resolved);
    }

    let fetched: Vec<(String, Result<BTreeMap<String, u8>, String>)> = stream::iter(to_fetch)
        .map(|(cluster, units)| {
            let fut = fetch_detail(cluster_id, cluster.clone());
            async move {
                let parsed = fut
                    .await
                    .map(|detail| parse::meta_positions(&detail, &units, catalog));
                (cluster, parsed)
            }
        })
        .buffer_unordered(POSITION_CONCURRENCY)
        .collect()
        .await;

    let mut fresh_entries: Vec<(String, BTreeMap<String, u8>)> = Vec::new();
    for (cluster, result) in fetched {
        match result {
            Ok(positions) if !positions.is_empty() => {
                resolved.insert(format!("metatft:{cluster}"), positions.clone());
                fresh_entries.push((cluster, positions));
            }
            _ => {
                if let Some(stale) = stale_fallbacks.remove(&cluster) {
                    resolved.insert(format!("metatft:{cluster}"), stale);
                }
            }
        }
    }

    if !fresh_entries.is_empty() {
        let _guard = META_POSITIONS_LOCK.lock().await;
        let mut cache = read_positions_cache(root);
        if cache.cluster_id != Some(cluster_id) {
            cache = MetaPositionsCache {
                cluster_id: Some(cluster_id),
                entries: BTreeMap::new(),
            };
        }
        for (cluster, positions) in fresh_entries {
            cache.entries.insert(
                cluster,
                PositionEntry {
                    fetched_at: now_secs,
                    positions,
                },
            );
        }
        cache::save_json(&root.join(META_POSITIONS_FILE), &cache)?;
    }

    Ok(resolved)
}

async fn optional_catalog(root: &Path, refresh: bool) -> Option<Catalog> {
    if refresh {
        None
    } else {
        Box::pin(catalog(root, false)).await.ok()
    }
}

async fn item_tiers(root: &Path, refresh: bool) -> Result<Entry<Vec<ItemTier>>, TftError> {
    Box::pin(ITEMS.load_entry_keep_stale(root, refresh, now(), async {
        Ok(parse::academy_items(&academy("tierlist/items").await?)?)
    }))
    .await
}

async fn academy_ratings(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<AugmentRating>>, TftError> {
    Box::pin(async {
        let lookup = loaded.cloned().or_else(|| (!refresh).then(|| peek_catalog(root)).flatten());
        ACADEMY_RATINGS
            .load_entry_keep_stale(root, refresh, now(), async {
                let data = academy("tierlist/augments").await?;
                Ok(parse::academy_ratings(&data, lookup.as_ref().map(|catalog| &catalog.legends))?)
            })
            .await
    }).await
}

async fn meta_ratings(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<AugmentRating>>, TftError> {
    Box::pin(async {
        let lookup = loaded.cloned().or_else(|| (!refresh).then(|| peek_catalog(root)).flatten());
        META_RATINGS
            .load_entry_keep_stale(root, refresh, now(), async {
                let data = get_json(META_AUGMENTS).await?;
                Ok(parse::meta_ratings(&data, lookup.as_ref().map(|catalog| &catalog.legends))?)
            })
            .await
    }).await
}

async fn handbook_ratings(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<AugmentRating>>, TftError> {
    Box::pin(HANDBOOK_RATINGS.load_entry_keep_stale(root, refresh, now(), async {
        let (data, lookup) = tokio::join!(
            Box::pin(get_json(HANDBOOK_AUGMENTS)),
            Box::pin(optional_catalog(root, refresh)),
        );
        let catalog = loaded
            .or(lookup.as_ref())
            .ok_or("TFT Handbook augment ratings need TFTAcademy augment assets")?;
        Ok(parse::handbook_ratings(&data?, catalog)?)
    }))
    .await
}

#[derive(Clone, Serialize)]
pub(crate) struct RatingSourceStatus {
    pub provider: Source,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fetched_at: Option<u64>,
    pub stale: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<FailureKind>,
    pub available: bool,
}

#[derive(Clone, Serialize)]
pub(crate) struct AugmentRatingsFeed {
    pub rows: Vec<AugmentRating>,
    pub sources: Vec<RatingSourceStatus>,
}

fn assemble_ratings_feed(
    entries: [(Source, Result<Entry<Vec<AugmentRating>>, TftError>); 3],
) -> AugmentRatingsFeed {
    let mut rows = Vec::new();
    let mut sources = Vec::with_capacity(3);
    for (provider, result) in entries {
        match result {
            Ok(entry) => {
                sources.push(RatingSourceStatus {
                    provider,
                    fetched_at: Some(entry.fetched_at),
                    stale: entry.stale,
                    failure: entry.failure,
                    available: true,
                });
                rows.extend(entry.data);
            }
            Err(error) => {
                sources.push(RatingSourceStatus {
                    provider,
                    fetched_at: None,
                    stale: false,
                    failure: Some(error.kind()),
                    available: false,
                });
            }
        }
    }
    AugmentRatingsFeed { rows, sources }
}

pub(crate) async fn overlay_ratings(source: Source, refresh: bool) -> Result<Entry<Vec<AugmentRating>>, TftError> {
    let root = cache_root()?;
    match source {
        Source::TftAcademy => academy_ratings(&root, refresh, None).await,
        Source::MetaTft => meta_ratings(&root, refresh, None).await,
        Source::TftHandbook => handbook_ratings(&root, refresh, None).await,
        _ => Err(TftError::Final(format!("No augment ratings provider for {source:?}"))),
    }
}

pub(crate) async fn overlay_item_tiers(refresh: bool) -> Result<Entry<Vec<ItemTier>>, TftError> {
    let root = cache_root()?;
    item_tiers(&root, refresh).await
}

async fn comps_for(root: &Path, source: Option<Source>) -> Result<Vec<Comp>, TftError> {
    let mut comps = match source {
        Some(Source::TftAcademy) => academy_comps(root, false, None).await?.data,
        Some(Source::LaCasita) => casita_comps(root, false, None).await?.data,
        Some(Source::MetaTft) => meta_comps(root, false, None).await?.data,
        Some(Source::TftHandbook) => handbook_comps(root, false, None).await?.data,
        Some(Source::Experimental) => experimental_comps(root, false).await?.data,
        Some(Source::Bamboo) => bamboo_comps(root, false, None).await?.data.comps,
        None => {
            let (academy, casita, meta, handbook, experimental, bamboo) = tokio::join!(
                Box::pin(academy_comps(root, false, None)),
                Box::pin(casita_comps(root, false, None)),
                Box::pin(meta_comps(root, false, None)),
                Box::pin(handbook_comps(root, false, None)),
                Box::pin(experimental_comps(root, false)),
                Box::pin(bamboo_comps(root, false, None)),
            );
            available([
                academy.map(|entry| entry.data),
                casita.map(|entry| entry.data),
                meta.map(|entry| entry.data),
                handbook.map(|entry| entry.data),
                experimental.map(|entry| entry.data),
                bamboo.map(|entry| entry.data.comps),
            ])?
        }
    };
    items::sanitize_comp_items(&mut comps);
    Ok(comps)
}

async fn comp_entry_for(root: &Path, source: Source) -> Result<Entry<Vec<Comp>>, TftError> {
    let mut entry = match source {
        Source::TftAcademy => academy_comps(root, false, None).await?,
        Source::LaCasita => casita_comps(root, false, None).await?,
        Source::MetaTft => meta_comps(root, false, None).await?,
        Source::TftHandbook => handbook_comps(root, false, None).await?,
        Source::Experimental => experimental_comps(root, false).await?,
        Source::Bamboo => {
            let entry = bamboo_comps(root, false, None).await?;
            let comps = entry.data.comps.clone();
            entry.with_data(comps)
        }
    };
    items::sanitize_comp_items(&mut entry.data);
    Ok(entry)
}

pub(crate) async fn overlay_comps(source: Source) -> Result<Entry<Vec<Comp>>, TftError> {
    let root = cache_root()?;
    comp_entry_for(&root, source).await
}

#[tauri::command]
pub(crate) async fn tft_comps(source: Option<Source>) -> Result<Vec<Comp>, String> {
    let root = cache_root()?;
    comps_for(&root, source).await.map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn tft_smeech_unlock() -> Result<smeech::Unlock, String> {
    let root = cache_root()?;
    let (catalog, comps) = tokio::join!(
        Box::pin(catalog(&root, false)),
        Box::pin(comps_for(&root, None)),
    );
    let (catalog, comps) = (
        catalog.map_err(|error| error.to_string())?,
        comps.map_err(|error| error.to_string())?,
    );
    tokio::task::spawn_blocking(move || smeech::Unlock::new(&catalog, &comps)).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn tft_comp_detail(
    id: String,
    set: Option<u32>,
) -> Result<Option<Entry<Comp>>, TftFailure> {
    let Some(slug) = id.strip_prefix("lacasita:") else {
        return Ok(None);
    };
    let root = failure_root()?;
    let entry = casita_detail(&root, slug, set)
        .await
        .map_err(|error| error.to_failure())?;
    let comp = follow_casita_list(&root, entry.data.clone(), now());
    Ok(Some(entry.with_data(comp)))
}

#[tauri::command]
pub(crate) async fn tft_comp_list(source: Source) -> Result<Entry<Vec<Comp>>, TftFailure> {
    let root = failure_root()?;
    comp_entry_for(&root, source).await.map_err(|error| error.to_failure())
}

async fn bamboo_tips_with<F>(
    root: &Path,
    refresh: bool,
    now_secs: u64,
    expected_set: Option<u32>,
    fetch: F,
) -> Result<BambooGuide, TftError>
where
    F: Future<
        Output = Result<
            (Vec<Comp>, Vec<BambooTip>, BTreeMap<String, BambooChampionItems>),
            TftError,
        >,
    >,
{
    let entry = match bamboo_comps_with(root, refresh, now_secs, expected_set, fetch).await {
        Ok(entry) => entry,
        Err(error) if refresh => {
            let Some(mut saved) = BAMBOO_CACHE.peek::<BambooData>(root) else {
                return Err(error);
            };
            let saved_set = saved.set.or_else(|| comps_set(&saved.data.comps));
            saved.set = saved_set;
            saved.stale = true;
            saved.old_set = expected_set.is_some_and(|want| saved_set != Some(want));
            saved.failure = Some(error.kind());
            saved.retry_after = error.retry_after_secs();
            saved
        }
        Err(error) => return Err(error),
    };
    let no_tips = entry.data.tips.is_empty();
    let failure = if no_tips && entry.failure.is_none() {
        Some(FailureKind::BadData)
    } else {
        entry.failure
    };
    let stale = entry.stale || entry.data.tips_stale || no_tips;
    Ok(BambooGuide {
        tips: entry.data.tips,
        champion_items: entry.data.champion_items,
        fetched_at: entry.data.tips_fetched_at.unwrap_or(entry.fetched_at),
        stale,
        old_set: entry.old_set,
        set: entry.set,
        failure,
    })
}

#[tauri::command]
pub(crate) async fn tft_bamboo_tips(refresh: Option<bool>) -> Result<BambooGuide, TftFailure> {
    Box::pin(async {
        let root = failure_root()?;
        let force = refresh.unwrap_or(false);
        let expected_set = known_set(&root, None);
        bamboo_tips_with(&root, force, now(), expected_set, fetch_bamboo(&root, false, None))
        .await
        .map_err(|error| error.to_failure())
    }).await
}

#[tauri::command]
pub(crate) async fn tft_meta_positions(
    ids: Vec<String>,
) -> Result<BTreeMap<String, BTreeMap<String, u8>>, String> {
    let root = cache_root()?;
    let (meta, lookup) = tokio::join!(
        Box::pin(meta_comps_raw(&root, false, None)),
        Box::pin(optional_catalog(&root, false)),
    );
    let meta = meta.map_err(|error| error.to_string())?.data;
    let Some(cluster_id) = meta.cluster_id else {
        return Ok(BTreeMap::new());
    };
    let mut wanted = BTreeSet::new();
    let mut targets = Vec::new();
    for id in ids {
        if targets.len() >= MAX_POSITION_BATCH {
            break;
        }
        let Some(cluster) = id.strip_prefix("metatft:") else {
            continue;
        };
        if cluster.parse::<u64>().is_err() || !wanted.insert(cluster.to_owned()) {
            continue;
        }
        if let Some(comp) = meta.comps.iter().find(|comp| comp.id == id) {
            targets.push((cluster.to_owned(), comp.units.clone()));
        }
    }
    if targets.is_empty() {
        return Ok(BTreeMap::new());
    }
    load_meta_positions(
        &root,
        cluster_id,
        targets,
        lookup.as_ref(),
        now(),
        |cid, cluster| async move {
            get_json(&format!("{META_COMP_DETAILS}?comp={cluster}&cluster_id={cid}"))
                .await
                .map_err(|error| error.to_string())
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn tft_level_options(
    id: String,
    main: Option<String>,
    units: Vec<String>,
) -> Result<LevelPack, String> {
    let empty = LevelPack { boards: Vec::new(), curve: Vec::new() };
    let root = cache_root()?;
    let meta = meta_comps_raw(&root, false, None)
        .await
        .map_err(|error| error.to_string())?
        .data;
    let Some(cluster_id) = meta.cluster_id else {
        return Ok(empty);
    };
    let cluster = if let Some(cluster) = id.strip_prefix("metatft:") {
        if cluster.parse::<u64>().is_err() {
            return Ok(empty);
        }
        cluster.to_owned()
    } else {
        let refs: Vec<&str> = units.iter().map(String::as_str).collect();
        match parse::best_meta_cluster(main.as_deref(), &refs, &meta.comps) {
            Some(cluster) => cluster.to_owned(),
            None => return Ok(empty),
        }
    };
    let detail = get_json(&format!("{META_COMP_DETAILS}?comp={cluster}&cluster_id={cluster_id}"))
        .await
        .map_err(|error| error.to_string())?;
    Ok(LevelPack {
        boards: parse::meta_level_boards(&detail),
        curve: parse::meta_level_curve(&detail),
    })
}

fn available<T, const N: usize>(sources: [Result<Vec<T>, TftError>; N]) -> Result<Vec<T>, TftError> {
    let mut data = Vec::new();
    let mut errors = Vec::new();
    for source in sources {
        match source {
            Ok(rows) => data.extend(rows),
            Err(error) => errors.push(error.to_string()),
        }
    }
    if data.is_empty() && !errors.is_empty() {
        Err(TftError::Final(errors.join("\n")))
    } else {
        Ok(data)
    }
}

#[tauri::command]
pub(crate) async fn tft_augment_ratings_feed(refresh: Option<Source>) -> Result<AugmentRatingsFeed, String> {
    let root = cache_root()?;
    let (academy, meta, handbook) = tokio::join!(
        Box::pin(academy_ratings(&root, refresh == Some(Source::TftAcademy), None)),
        Box::pin(meta_ratings(&root, refresh == Some(Source::MetaTft), None)),
        Box::pin(handbook_ratings(&root, refresh == Some(Source::TftHandbook), None)),
    );
    Ok(assemble_ratings_feed([
        (Source::TftAcademy, academy),
        (Source::MetaTft, meta),
        (Source::TftHandbook, handbook),
    ]))
}

#[cfg(test)]
mod ratings_feed_tests {
    use super::*;

    #[test]
    fn ratings_feed_keeps_stale_age_and_single_source_failure() {
        let mut stale = Entry::fresh(1_700_000_000, vec![AugmentRating {
            augment_api_name: "DA_Test".into(),
            provider: Source::TftAcademy,
            tier: Some("S".into()),
            source_url: String::new(),
            avg_placement: None,
            pick_rate: None,
        }]);
        stale.stale = true;
        stale.failure = Some(FailureKind::Offline);
        let feed = assemble_ratings_feed([
            (Source::TftAcademy, Ok(stale)),
            (Source::MetaTft, Err(TftError::Fetch(FetchError::Transport("offline".into())))),
            (Source::TftHandbook, Ok(Entry::fresh(1_700_000_100, vec![]))),
        ]);
        assert_eq!(feed.rows.len(), 1);
        let academy = feed.sources.iter().find(|s| s.provider == Source::TftAcademy).unwrap();
        assert!(academy.available && academy.stale);
        assert_eq!(academy.fetched_at, Some(1_700_000_000));
        assert_eq!(academy.failure, Some(FailureKind::Offline));
        let meta = feed.sources.iter().find(|s| s.provider == Source::MetaTft).unwrap();
        assert!(!meta.available && !meta.stale);
        assert_eq!(meta.failure, Some(FailureKind::Offline));
        let handbook = feed.sources.iter().find(|s| s.provider == Source::TftHandbook).unwrap();
        assert!(handbook.available && !handbook.stale);
    }

    #[test]
    fn pin_compare_and_set_refuses_stale_expected_and_updates_when_matched() {
        crate::vault::with_test_data(|_| {
            tft_pinned_comp_set(Some("comp-a".into())).unwrap();
            let rejected = tft_pinned_comp_cas(Some("comp-old".into()), Some("comp-c".into())).unwrap();
            assert_eq!(rejected, Some("comp-a".into()));
            assert_eq!(tft_pinned_comp_get().unwrap(), Some("comp-a".into()));

            let cleared = tft_pinned_comp_cas(Some("comp-a".into()), None).unwrap();
            assert_eq!(cleared, None);
            assert_eq!(tft_pinned_comp_get().unwrap(), None);

            let stale_unpin = tft_pinned_comp_cas(Some("comp-a".into()), None).unwrap();
            assert_eq!(stale_unpin, None);

            tft_pinned_comp_set(Some("comp-b".into())).unwrap();
            let refused_unpin = tft_pinned_comp_cas(Some("comp-a".into()), None).unwrap();
            assert_eq!(refused_unpin, Some("comp-b".into()));
            assert_eq!(tft_pinned_comp_get().unwrap(), Some("comp-b".into()));
        });
    }

    #[test]
    fn keep_stale_refresh_preserves_saved_rows_date_and_records_new_failure() {
        let root = std::env::temp_dir().join(format!("swapper-stale-{}", uuid::Uuid::new_v4()));
        let cache = cache::Cache::new("ratings-keep-stale.json");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let first = cache.load_entry_keep_stale(&root, false, 1_000, async {
                Ok::<_, TftError>(vec!["row-1".to_owned()])
            }).await.unwrap();
            assert!(!first.stale && first.fetched_at == 1_000);

            let failed = cache.load_entry_keep_stale(&root, true, 2_000, async {
                Err::<Vec<String>, TftError>(TftError::Fetch(FetchError::Transport("offline".into())))
            }).await.unwrap();
            assert!(failed.stale);
            assert_eq!(failed.fetched_at, 1_000);
            assert_eq!(failed.data, vec!["row-1".to_owned()]);
            assert_eq!(failed.failure, Some(FailureKind::Offline));
        });
        let _ = std::fs::remove_dir_all(root);
    }
}

#[tauri::command]
pub(crate) async fn tft_assets(set: Option<u32>) -> Result<BoardAssets, String> {
    let root = cache_root()?;
    let live = catalog(&root, false).await;
    let catalog = match set {
        Some(set) if !live.as_ref().is_ok_and(|catalog| catalog.assets.set == set) => {
            load_catalog(&root.join(format!("set-{set}")), false, Some(set), false)
                .await
                .map_err(|error| error.to_string())?
        }
        _ => live.map_err(|error| error.to_string())?,
    };
    let Catalog { assets, champion_traits, trait_breakpoints, item_traits, .. } =
        catalog;
    Ok(BoardAssets { assets, champion_traits, trait_breakpoints, item_traits })
}

static PIN_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn read_pinned_comp_locked() -> Result<Option<String>, String> {
    let path = crate::vault::data_root()?.join("tft-pinned-comp.json");
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Invalid pinned TFT comp data: {error}")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Couldn't read pinned TFT comp: {error}")),
    }
}

#[tauri::command]
pub(crate) fn tft_pinned_comp_get() -> Result<Option<String>, String> {
    let _guard = PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    read_pinned_comp_locked()
}

/// The saved pin with the revision that wrote it. Read apart, a change in between would pair
/// one pin with another's explicit bit.
pub(crate) fn tft_pinned_comp_with_revision() -> Result<(Option<String>, u64), String> {
    let _guard = PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    Ok((read_pinned_comp_locked()?, PIN_REVISION.load(std::sync::atomic::Ordering::Acquire)))
}

/// Monotonic pin change counter: `(seq << 1) | explicit`.
/// Low bit 1 = explicit user pin/unpin (app or overlay); 0 = automatic expiry (EoG).
pub(crate) static PIN_REVISION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub(crate) fn pin_revision_explicit(revision: u64) -> bool {
    (revision & 1) != 0
}

fn validate_pin_id(id: Option<&str>) -> Result<(), String> {
    if id.is_some_and(|id| id.is_empty() || id.len() > 200 || id.chars().any(char::is_control)) {
        return Err("Invalid pinned TFT comp ID".into());
    }
    Ok(())
}

fn write_pinned_comp_locked(id: Option<String>, explicit: bool) -> Result<(), String> {
    validate_pin_id(id.as_deref())?;
    cache::save_json(
        &crate::vault::data_root()?.join("tft-pinned-comp.json"),
        &id,
    )?;
    let _ = PIN_REVISION.fetch_update(
        std::sync::atomic::Ordering::Release,
        std::sync::atomic::Ordering::Relaxed,
        |prev| Some((((prev >> 1).wrapping_add(1)) << 1) | u64::from(explicit)),
    );
    Ok(())
}

fn set_pinned_comp(id: Option<String>, explicit: bool) -> Result<(), String> {
    {
        let _guard = PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        write_pinned_comp_locked(id.clone(), explicit)?;
    }
    crate::overlay::emit_pin_changed(id.as_deref());
    Ok(())
}

pub(crate) fn tft_pinned_comp_set(id: Option<String>) -> Result<(), String> {
    set_pinned_comp(id, true)
}

/// Compare-and-set pin update under `PIN_LOCK`, returning the resulting persisted pin.
/// Never overwrites a pin that differs from `expected`.
#[tauri::command]
pub(crate) fn tft_pinned_comp_cas(
    expected: Option<String>,
    wanted: Option<String>,
) -> Result<Option<String>, String> {
    validate_pin_id(wanted.as_deref())?;
    let (result, changed) = {
        let _guard = PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let current = read_pinned_comp_locked()?;
        if current == expected {
            let changed = current != wanted;
            if changed {
                write_pinned_comp_locked(wanted.clone(), true)?;
            }
            (wanted, changed)
        } else {
            (current, false)
        }
    };
    if changed {
        crate::overlay::emit_pin_changed(result.as_deref());
    }
    Ok(result)
}

/// Clears the persisted pin automatically (e.g. end-of-game stats write) without
/// signaling an explicit user unpin.
pub(crate) fn tft_pinned_comp_expire() -> Result<(), String> {
    let cleared = {
        let _guard = PIN_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if read_pinned_comp_locked().ok().flatten().is_none() {
            false
        } else {
            write_pinned_comp_locked(None, false)?;
            true
        }
    };
    if cleared {
        crate::overlay::emit_pin_changed(None);
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn tft_patch_notes(force: Option<bool>, version: Option<String>) -> Result<patch_notes::TftNotes, String> {
    patch_notes::latest(force.unwrap_or(false), version).await
}

#[tauri::command]
pub(crate) async fn newest_tft_patch_notes() -> Result<String, String> {
    patch_notes::newest_patch().await
}

#[tauri::command]
pub(crate) async fn tft_patch_banner(version: String) -> Result<String, String> {
    patch_notes::banner(&version).await
}
