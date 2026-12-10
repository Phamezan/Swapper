mod cache;
mod model;
mod parse;
#[cfg(test)]
mod tests;

use cache::{Cache, Entry};
use model::{AugmentRating, BoardAssets, Catalog, Comp, ItemTier, Source};
use serde_json::Value;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const ACADEMY_API: &str = "https://tftacademy.com/api";
const META_COMPS: &str = "https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100";
const META_COMP_AUGMENTS: &str = "https://api-hc.metatft.com/tft-comps-api/comp_augment_tiers";
const META_AUGMENTS: &str = "https://api-hc.metatft.com/tft-stat-api/augments_tiers";
const HANDBOOK_AUGMENTS: &str = "https://tfthandbook.com/api/airtable/s-tier-augments";
const MAX_BODY: usize = 2 * 1024 * 1024;
static HTTP: OnceLock<Result<reqwest::Client, reqwest::Error>> = OnceLock::new();
static ACADEMY_COMPS: Cache = Cache::new("tftacademy-comps.json");
static METATFT_COMPS: Cache = Cache::new("metatft-comps.json");
static ACADEMY_RATINGS: Cache = Cache::new("tftacademy-augments.json");
static META_RATINGS: Cache = Cache::new("metatft-augments.json");
static HANDBOOK_RATINGS: Cache = Cache::new("tfthandbook-augments.json");
static ITEMS: Cache = Cache::new("tftacademy-items.json");
static CATALOG: Cache = Cache::new("tftacademy-assets.json");

fn cache_root() -> Result<PathBuf, String> {
    Ok(crate::vault::data_root()?.join("tft-cache"))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

async fn get_json(url: &str) -> Result<Value, String> {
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
        .map_err(|error| format!("TFT HTTP client: {error}"))?;
    let failure = |error: reqwest::Error| format!("TFT request failed for {url}: {error}");
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(failure)?
        .error_for_status()
        .map_err(failure)?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failure)? {
        if body.len() + chunk.len() > MAX_BODY {
            return Err(format!("TFT response from {url} exceeds {MAX_BODY} bytes"));
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|error| format!("Invalid TFT JSON from {url}: {error}"))
}

async fn academy(path: &str) -> Result<Value, String> {
    get_json(&format!("{ACADEMY_API}/{path}")).await
}

async fn catalog(root: &Path, refresh: bool) -> Result<Catalog, String> {
    CATALOG
        .load(root, refresh, now(), async {
            let champions = academy("assets/champions").await?;
            let set = parse::academy_set(&champions)?;
            let items = format!("assets/items?set={set}");
            let augments = format!("assets/augments?set={set}");
            let traits = format!("assets/traits?set={set}");
            let (items, augments, wisps, traits) = tokio::try_join!(
                academy(&items),
                academy(&augments),
                academy("assets/wisps"),
                academy(&traits),
            )?;
            parse::catalog(set, &champions, &items, &augments, &wisps, &traits)
        })
        .await
}

async fn academy_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<Comp>>, String> {
    ACADEMY_COMPS
        .load_entry(root, refresh, now(), async {
            let (data, lookup) =
                tokio::join!(academy("tierlist/comps"), optional_catalog(root, refresh));
            parse::academy_comps(&data?, loaded.or(lookup.as_ref()))
        })
        .await
}

async fn meta_comps(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> Result<Entry<Vec<Comp>>, String> {
    METATFT_COMPS
        .load_entry(root, refresh, now(), async {
            let (data, lookup) =
                tokio::join!(get_json(META_COMPS), optional_catalog(root, refresh));
            let data = data?;
            let augments = match data["cluster_id"].as_u64() {
                Some(cluster) => get_json(&format!("{META_COMP_AUGMENTS}?cluster_id={cluster}"))
                    .await
                    .ok(),
                None => None,
            };
            parse::meta_comps(&data, augments.as_ref(), loaded.or(lookup.as_ref()))
        })
        .await
}

async fn optional_catalog(root: &Path, refresh: bool) -> Option<Catalog> {
    if refresh {
        None
    } else {
        catalog(root, false).await.ok()
    }
}

async fn item_tiers(root: &Path, refresh: bool) -> Result<Vec<ItemTier>, String> {
    ITEMS
        .load(root, refresh, now(), async {
            parse::academy_items(&academy("tierlist/items").await?)
        })
        .await
}

async fn provider_ratings(
    root: &Path,
    refresh: bool,
    loaded: Option<&Catalog>,
) -> [Result<Vec<AugmentRating>, String>; 3] {
    let lookup = tokio::sync::OnceCell::new();
    let lookup = || async {
        loaded.or(lookup
            .get_or_init(|| optional_catalog(root, refresh))
            .await
            .as_ref())
    };
    let (academy_rows, meta_rows, handbook_rows) = tokio::join!(
        ACADEMY_RATINGS.load(root, refresh, now(), async {
            let (data, catalog) = tokio::join!(academy("tierlist/augments"), lookup());
            parse::academy_ratings(&data?, catalog.map(|catalog| &catalog.legends))
        }),
        META_RATINGS.load(root, refresh, now(), async {
            let (data, catalog) = tokio::join!(get_json(META_AUGMENTS), lookup());
            parse::meta_ratings(&data?, catalog.map(|catalog| &catalog.legends))
        }),
        HANDBOOK_RATINGS.load(root, refresh, now(), async {
            let catalog = lookup()
                .await
                .ok_or("TFT Handbook augment ratings need TFTAcademy augment assets")?;
            parse::handbook_ratings(&get_json(HANDBOOK_AUGMENTS).await?, catalog)
        }),
    );
    [academy_rows, meta_rows, handbook_rows]
}

fn available<T, const N: usize>(sources: [Result<Vec<T>, String>; N]) -> Result<Vec<T>, String> {
    let mut data = Vec::new();
    let mut errors = Vec::new();
    for source in sources {
        match source {
            Ok(rows) => data.extend(rows),
            Err(error) => errors.push(error),
        }
    }
    if data.is_empty() && !errors.is_empty() {
        Err(errors.join("\n"))
    } else {
        Ok(data)
    }
}

#[tauri::command]
pub(crate) async fn tft_comps(source: Option<Source>) -> Result<Vec<Comp>, String> {
    let root = cache_root()?;
    match source {
        Some(Source::TftAcademy) => Ok(academy_comps(&root, false, None).await?.data),
        Some(Source::MetaTft) => Ok(meta_comps(&root, false, None).await?.data),
        Some(Source::TftHandbook) => Err("TFT Handbook comp data is unavailable".into()),
        None => {
            let (academy, meta) = tokio::join!(
                academy_comps(&root, false, None),
                meta_comps(&root, false, None),
            );
            available([academy.map(|entry| entry.data), meta.map(|entry| entry.data)])
        }
    }
}

#[tauri::command]
pub(crate) async fn tft_comp_list(source: Source) -> Result<Entry<Vec<Comp>>, String> {
    let root = cache_root()?;
    match source {
        Source::TftAcademy => academy_comps(&root, false, None).await,
        Source::MetaTft => meta_comps(&root, false, None).await,
        Source::TftHandbook => Err("TFT Handbook comp data is unavailable".into()),
    }
}

#[tauri::command]
pub(crate) async fn tft_augment_ratings() -> Result<Vec<AugmentRating>, String> {
    available(provider_ratings(&cache_root()?, false, None).await)
}

#[tauri::command]
pub(crate) async fn tft_item_tiers() -> Result<Vec<ItemTier>, String> {
    item_tiers(&cache_root()?, false).await
}

#[tauri::command]
pub(crate) async fn tft_assets() -> Result<BoardAssets, String> {
    let Catalog { assets, champion_traits, trait_breakpoints, item_traits, .. } =
        catalog(&cache_root()?, false).await?;
    Ok(BoardAssets { assets, champion_traits, trait_breakpoints, item_traits })
}

#[tauri::command]
pub(crate) fn tft_pinned_comp_get() -> Result<Option<String>, String> {
    let path = crate::vault::data_root()?.join("tft-pinned-comp.json");
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Invalid pinned TFT comp data: {error}")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Couldn't read pinned TFT comp: {error}")),
    }
}

#[tauri::command]
pub(crate) fn tft_pinned_comp_set(id: Option<String>) -> Result<(), String> {
    if id
        .as_ref()
        .is_some_and(|id| id.is_empty() || id.len() > 200 || id.chars().any(char::is_control))
    {
        return Err("Invalid pinned TFT comp ID".into());
    }
    cache::save_json(
        &crate::vault::data_root()?.join("tft-pinned-comp.json"),
        &id,
    )
}

#[tauri::command]
pub(crate) async fn tft_refresh() -> Result<(), String> {
    let root = cache_root()?;
    let assets = catalog(&root, true).await;
    let loaded = assets.as_ref().ok();
    let (academy, meta, items, [academy_ratings, meta_ratings, handbook_ratings]) = tokio::join!(
        academy_comps(&root, true, loaded),
        meta_comps(&root, true, loaded),
        item_tiers(&root, true),
        provider_ratings(&root, true, loaded),
    );
    let errors: Vec<_> = [
        assets.err(),
        academy.err(),
        meta.err(),
        items.err(),
        academy_ratings.err(),
        meta_ratings.err(),
        handbook_ratings.err(),
    ]
    .into_iter()
    .flatten()
    .collect();
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("\n"))
    }
}
