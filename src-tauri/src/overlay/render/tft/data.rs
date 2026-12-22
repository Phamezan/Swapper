use super::plan::{AUGMENT_SOURCES, COMP_SOURCES, FeedMeta, LoadState, Panel, RetryTarget};
use crate::tft::{self, model::*};
use futures_util::{stream, StreamExt};
use image::RgbaImage;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::time::Duration;

/// Backoff for failed overlay asset loads. Mirrors `RETRY_DELAYS_MS` in
/// `src/lib/retry.ts` (the desktop app retries on `online` plus this backoff).
pub(super) const RETRY_DELAYS_MS: [u64; 4] = [1_500, 4_000, 10_000, 30_000];
pub(super) const MAX_FEED_RETRIES: usize = 3;
pub(super) const MAX_ICON_RETRIES: usize = 3;
const RECOVERY_RETRY_SECS: u64 = 60;

fn is_recoverable_failure(kind: tft::FailureKind) -> bool {
    matches!(
        kind,
        tft::FailureKind::Offline | tft::FailureKind::RateLimited | tft::FailureKind::Server
    )
}

fn feed_meta(entry: &tft::Entry<Vec<Comp>>) -> FeedMeta {
    FeedMeta {
        fetched_at: entry.fetched_at,
        stale: entry.stale,
        old_set: entry.old_set,
        bundled: entry.bundled,
        set: entry.set,
        failure: entry.failure,
    }
}

pub(super) fn retry_delay_ms(attempt: usize) -> u64 {
    RETRY_DELAYS_MS[attempt.min(RETRY_DELAYS_MS.len() - 1)]
}

pub(super) enum Update {
    Catalog(Box<Catalog>),
    Guide(String, Option<Comp>),
    #[cfg(test)]
    Comps(Vec<Comp>),
    CompSource(Source, Vec<Comp>, FeedMeta),
    Smeech(u64, tft::smeech::Unlock),
    SmeechDone(u64),
    CompDetail(Box<Comp>, FeedMeta),
    CompDetailFailed(String, tft::FailureKind),
    RatingSource(Source, Vec<AugmentRating>),
    Items(Vec<ItemTier>),
    Failed(RetryTarget, tft::FailureKind),
    Icons(Vec<(String, Option<RgbaImage>)>),
    Loaded,
}

impl Catalog {
    // Keep summons and special pieces available for guide art, never for shop picks.
    pub(super) fn shop_champion(&self, id: &str) -> bool {
        self.assets.champion_costs.get(id).is_some_and(|&cost| cost > 0)
            && self.assets.champions.contains_key(id)
            && self.champion_traits.get(id).is_some_and(|traits| {
                traits.iter().any(|(key, &n)| n > 0 && self.assets.traits.contains_key(key))
            })
    }
}

#[test]
fn shop_pickers_require_positive_cost_and_a_known_positive_trait() {
    let mut c: Catalog = serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19, "champions": {"unit": {"name": "Unit"}},
            "traits": {"trait": {"name": "Trait"}}, "items": {}, "augments": {}, "wisps": {}
        },
        "champion_traits": {"unit": {"trait": 1}}, "trait_breakpoints": {},
        "item_traits": {}, "augment_tiers": {}, "legends": []
    })).unwrap();
    assert!(!c.shop_champion("unit"));
    for cost in 0..=7 {
        c.assets.champion_costs.insert("unit".into(), cost);
        assert_eq!(c.shop_champion("unit"), cost > 0);
    }
    c.assets.champion_costs.insert("unit".into(), 3);
    for contributions in [serde_json::json!({}), serde_json::json!({"trait": 0}), serde_json::json!({"unknown": 1})] {
        c.champion_traits.insert("unit".into(), serde_json::from_value(contributions).unwrap());
        assert!(!c.shop_champion("unit"));
    }
}

impl Panel {
    pub fn receive(&mut self, update: Update) {
        match update {
            Update::Catalog(c) => {
                self.catalog_state = LoadState::Loaded;
                self.catalog_failure = None;
                self.retrying.remove(&RetryTarget::Catalog);
                self.recovery_at.remove(&RetryTarget::Catalog);
                self.retry_ready = None;
                self.catalog = Some(*c);
                self.smeech_gen = self.smeech_gen.wrapping_add(1);
                self.smeech_dirty = !self.comps.is_empty();
                self.recheck_comp_sets();
                self.recanonicalize_stars();
                self.sync_beach_pop();
                self.reconcile_comp_tier();
            }
            Update::Guide(id, Some(guide)) if self.pin.as_ref() == Some(&id) => {
                let keep = self.edited || (!self.units.is_empty() && guide.units.is_empty());
                self.guide = Some(guide);
                if !keep {
                    self.restore();
                }
            }
            Update::Guide(..) => (),
            Update::CompDetail(comp, meta) => {
                let id = comp.id.clone();
                if let Some(row) = self.comps.iter_mut().find(|c| c.id == id) {
                    let change = row.change.take();
                    *row = *comp;
                    row.change = change;
                }
                self.comp_detail_meta.insert(id.clone(), meta);
                self.comp_detail_failure.remove(&id);
                self.reconcile_comp_tier();
            }
            Update::CompDetailFailed(id, kind) => {
                self.comp_detail_failure.insert(id, kind);
            }
            #[cfg(test)]
            Update::Comps(rows) => {
                self.comps = rows;
                self.comps_loaded = true;
                for source in COMP_SOURCES {
                    self.comp_state.insert(source, LoadState::Loaded);
                    self.comp_failure.remove(&source);
                    self.retrying.remove(&RetryTarget::Comps(source));
                }
                self.retry_ready = None;
                self.smeech_gen = self.smeech_gen.wrapping_add(1);
                self.smeech_dirty = !self.comps.is_empty() && self.catalog.is_some();
                self.refresh_pin_guide();
                self.reconcile_comp_tier();
            }
            Update::CompSource(source, rows, meta) => {
                self.comp_state.insert(source, LoadState::Loaded);
                self.comp_meta.insert(source, meta);
                self.comp_failure.remove(&source);
                self.waiting_for_catalog.remove(&RetryTarget::Comps(source));
                self.comps_loaded =
                    COMP_SOURCES.iter().all(|source| self.comp_state.contains_key(source));
                self.retrying.remove(&RetryTarget::Comps(source));
                if meta.stale && meta.failure.is_some_and(is_recoverable_failure) {
                    self.recovery_at.insert(
                        RetryTarget::Comps(source),
                        std::time::Instant::now() + Duration::from_secs(RECOVERY_RETRY_SECS),
                    );
                } else {
                    self.recovery_at.remove(&RetryTarget::Comps(source));
                }
                self.retry_ready = None;
                self.comps.retain(|comp| comp.source != source);
                let has_rows = !rows.is_empty();
                self.comps.extend(rows);
                self.recheck_comp_sets();
                // Mark Smeech dirty regardless of `Loaded` so late feeds and cold-start
                // catalog retries always converge on one up-to-date solver run.
                self.smeech_gen = self.smeech_gen.wrapping_add(1);
                if !self.comps.is_empty() && (has_rows || self.catalog.is_some()) {
                    self.smeech_dirty = true;
                }
                self.refresh_pin_guide();
                self.reconcile_comp_tier();
            }
            Update::Smeech(gen, unlock) => {
                if self.smeech_in_flight == Some(gen) {
                    self.smeech_in_flight = None;
                }
                if gen != self.smeech_gen {
                    if self.catalog.is_some() && !self.comps.is_empty() {
                        self.smeech_dirty = true;
                    }
                    return;
                }
                self.smeech_pick = super::smeech_plan::prune_pick(self.smeech_pick.take(), &unlock.rows);
                self.tools.smeech_version = self.tools.smeech_version.wrapping_add(1);
                self.tools.smeech = Some(unlock);
            }
            Update::SmeechDone(gen) => {
                if self.smeech_in_flight == Some(gen) {
                    self.smeech_in_flight = None;
                }
                if gen != self.smeech_gen && self.catalog.is_some() && !self.comps.is_empty() {
                    self.smeech_dirty = true;
                }
            }
            Update::RatingSource(source, rows) => {
                self.add_missing_augments(&rows);
                self.augment_state.insert(source, LoadState::Loaded);
                self.augment_failure.remove(&source);
                self.waiting_for_catalog.remove(&RetryTarget::Ratings(source));
                self.retrying.remove(&RetryTarget::Ratings(source));
                self.recovery_at.remove(&RetryTarget::Ratings(source));
                self.retry_ready = None;
                self.augments.retain(|row| row.provider != source);
                self.augments.extend(rows);
            }
            Update::Items(rows) => {
                self.items_state = LoadState::Loaded;
                self.items_failure = None;
                self.retrying.remove(&RetryTarget::Items);
                self.recovery_at.remove(&RetryTarget::Items);
                self.retry_ready = None;
                self.items = rows;
            }
            Update::Failed(target, kind) => {
                self.retrying.remove(&target);
                self.retry_ready =
                    Some(std::time::Instant::now() + super::plan::RETRY_COOLDOWN);
                if is_recoverable_failure(kind) {
                    self.recovery_at.insert(
                        target,
                        std::time::Instant::now() + Duration::from_secs(RECOVERY_RETRY_SECS),
                    );
                } else {
                    self.recovery_at.remove(&target);
                }
                match target {
                    RetryTarget::Catalog => {
                        // A catalog failure must not stop or wipe independent provider feeds.
                        self.catalog_state = LoadState::Failed;
                        self.catalog_failure = Some(kind);
                    }
                    RetryTarget::Comps(source) => {
                        self.comp_state.insert(source, LoadState::Failed);
                        self.comp_failure.insert(source, kind);
                        if self.catalog.is_none()
                            && kind == tft::FailureKind::BadData
                            && matches!(source, Source::TftHandbook | Source::Bamboo)
                        {
                            self.waiting_for_catalog.insert(target);
                        } else {
                            self.waiting_for_catalog.remove(&target);
                        }
                        self.comps_loaded =
                            COMP_SOURCES.iter().all(|source| self.comp_state.contains_key(source));
                    }
                    RetryTarget::Ratings(source) => {
                        self.augment_state.insert(source, LoadState::Failed);
                        self.augment_failure.insert(source, kind);
                        if self.catalog.is_none()
                            && kind == tft::FailureKind::BadData
                            && source == Source::TftHandbook
                        {
                            self.waiting_for_catalog.insert(target);
                        } else {
                            self.waiting_for_catalog.remove(&target);
                        }
                    }
                    RetryTarget::Items => {
                        self.items_state = LoadState::Failed;
                        self.items_failure = Some(kind);
                    }
                }
            }
            Update::Icons(batch) => self.icons.extend(batch),
            Update::Loaded => self.loaded = true,
        }
    }

    // Mirrors recheckCompListSet in src/full-app/tft/model.ts.
    fn recheck_comp_sets(&mut self) {
        let Some(catalog_set) = self.catalog.as_ref().map(|c| c.assets.set) else {
            return;
        };
        for source in COMP_SOURCES {
            if let Some(meta) = self.comp_meta.get_mut(&source) {
                let feed_set = meta.set.or_else(|| {
                    self.comps.iter().find(|c| c.source == source).and_then(|c| c.set)
                });
                if let Some(have) = feed_set {
                    if have != catalog_set {
                        meta.set = Some(have);
                        meta.old_set = true;
                        meta.stale = true;
                    }
                }
            }
        }
    }

    fn add_missing_augments(&mut self, rows: &[AugmentRating]) {
        if let Some(catalog) = &mut self.catalog {
            for rating in rows {
                let id = &rating.augment_api_name;
                catalog.assets.augments.entry(id.clone()).or_insert_with(|| Asset {
                    name: rating_label(id),
                    description: Some("Description unavailable".into()),
                    icon_url: Some(rating_icon(id)), tier: None, composition: vec![], stats: Default::default(),
                    effects: vec![], rules: vec![],
                });
            }
        }
    }

    fn refresh_pin_guide(&mut self) {
        if self.guide.is_some() || self.pin.is_none() {
            return;
        }
        let Some(found) = self
            .pin
            .as_ref()
            .and_then(|id| self.comps.iter().find(|comp| &comp.id == id))
            .cloned()
        else {
            return;
        };
        if !self.edited && self.units.is_empty() {
            self.load_pin(self.pin.clone());
        } else {
            self.guide = Some(found);
        }
    }
}

const META_ART: &str = "https://cdn.metatft.com/file/metatft/augments/";

fn rating_icon(id: &str) -> String {
    format!("{META_ART}{}.png", id.to_ascii_lowercase())
}

const ACADEMY_ART: &str = "https://assets.tftacademy.com/augments/";

// MetaTFT serves the game's channel mask. Red is coverage, blue is glow.
// Full-colour transparent art (TFTAcademy) carries Riot's metallic shading and is left as is.
// The loader has already converted RGBA to BGRA.
fn tint_augment(pixels: &mut RgbaImage, tier: Option<u8>, mask: bool) {
    // Some sources bake the glyph into an opaque dark tile (Big Grab Bag).
    let baked = !mask && pixels.pixels().all(|px| px[3] > 16);
    if !mask && !baked {
        return;
    }
    let floor = if baked { pixels.pixels().map(|px| px[2]).min().unwrap_or(0).clamp(32, 96) } else { 0 };
    for (x, y, px) in pixels.enumerate_pixels_mut() {
        let alpha = if baked {
            (u16::from(px[2].saturating_sub(floor)) * 255 / u16::from(255 - floor)) as u8
        } else { px[2] };
        let [r, g, b] = match tier {
            Some(2) => [248, 197, 62],
            Some(3) => {
                let t = (x + y).saturating_sub(32).min(64);
                [(255 - 142 * t / 64) as u8, (145 + 67 * t / 64) as u8, (216 + 39 * t / 64) as u8]
            }
            _ => [150, 164, 180],
        };
        px.0 = [b, g, r, alpha];
    }
}

#[test]
fn rarity_tints_masks_and_baked_tiles_but_not_full_colour_art() {
    let mut tile = RgbaImage::from_pixel(64, 64, image::Rgba([29, 29, 29, 255]));
    tint_augment(&mut tile, Some(2), false);
    assert_eq!(tile[(0, 0)][3], 0);
    let mut tile = RgbaImage::from_pixel(64, 64, image::Rgba([0, 0, 42, 111]));
    tile[(1, 1)] = image::Rgba([0, 0, 255, 255]);
    tint_augment(&mut tile, Some(3), false);
    assert_eq!((tile[(0, 0)][3], tile[(1, 1)][3]), (0, 255));
    let mut mask = RgbaImage::from_pixel(64, 64, image::Rgba([0, 0, 92, 176]));
    tint_augment(&mut mask, Some(2), true);
    assert_eq!(mask[(0, 0)].0, [62, 197, 248, 92]);
    let mut mask = RgbaImage::from_pixel(64, 64, image::Rgba([0, 0, 92, 176]));
    tint_augment(&mut mask, Some(3), true);
    assert_eq!(mask[(63, 63)].0, [255, 212, 113, 92]);
    let mut silver = RgbaImage::from_pixel(64, 64, image::Rgba([0, 0, 92, 176]));
    tint_augment(&mut silver, Some(1), true);
    assert!(silver[(0, 0)].0[..3].iter().all(|&c| c < 200), "silver mask fallback must not read white");
    // Transparent shaded art keeps its exact colour.
    let mut shaded = RgbaImage::from_pixel(64, 64, image::Rgba([181, 154, 132, 255]));
    shaded[(0, 0)] = image::Rgba([0, 0, 0, 0]);
    tint_augment(&mut shaded, Some(1), false);
    assert_eq!(shaded[(32, 32)].0, [181, 154, 132, 255]);
    assert_eq!(shaded[(0, 0)].0, [0, 0, 0, 0]);
}

// Like the desktop augment index, keep unresolved variant IDs searchable.
fn rating_label(id: &str) -> String {
    let raw = id.strip_prefix("DA_").unwrap_or(id);
    let mut label = String::new();
    let mut lower = false;
    for ch in raw.trim_start_matches(|c: char| c.is_ascii_digit() || c == '_').chars() {
        if lower && ch.is_ascii_uppercase() {
            label.push(' ');
        }
        label.push(if ch == '_' { ' ' } else { ch });
        lower = ch.is_ascii_lowercase();
    }
    if label.is_empty() { id.into() } else { label }
}

#[test]
fn missing_augment_label_keeps_the_variant() {
    assert_eq!(rating_label("DA_19_HundredPercentChanceOfSlay"), "Hundred Percent Chance Of Slay");
    assert_eq!(rating_icon("DA_19_HundredPercentChanceOfSlay"),
        "https://cdn.metatft.com/file/metatft/augments/da_19_hundredpercentchanceofslay.png");
}

pub(super) async fn guide(tx: Sender<Update>, id: String) {
    let provider = match id.split_once(':').map(|pair| pair.0) {
        Some("tftacademy") => Some(Source::TftAcademy),
        Some("metatft") => Some(Source::MetaTft),
        Some("tfthandbook") => Some(Source::TftHandbook),
        Some("lacasita") => Some(Source::LaCasita),
        Some("experimental") => Some(Source::Experimental),
        Some("bamboo") => Some(Source::Bamboo),
        _ => None,
    };
    let comp = match tft::tft_comp_detail(id.clone(), None).await {
        Ok(Some(entry)) => Some(entry.data),
        _ => tft::tft_comps(provider)
            .await
            .unwrap_or_default()
            .into_iter()
            .find(|c| c.id == id),
    };
    let _ = tx.send(Update::Guide(id, comp));
}

pub(super) struct StatIcon {
    pub(super) key: &'static str,
    pub(super) icon_id: &'static str,
    pub(super) percent: bool,
    pub(super) bytes: &'static [u8],
}

/// Official Riot TFT stat icons bundled from CommunityDragon (`texticons`).
pub(super) const STAT_ICONS: &[StatIcon] = &[
    StatIcon { key: "hp",        icon_id: "stat:hp",        percent: false, bytes: include_bytes!("stats/hp.png") },
    StatIcon { key: "ad",        icon_id: "stat:ad",        percent: true,  bytes: include_bytes!("stats/ad.png") },
    StatIcon { key: "ap",        icon_id: "stat:ap",        percent: true,  bytes: include_bytes!("stats/ap.png") },
    StatIcon { key: "as",        icon_id: "stat:as",        percent: true,  bytes: include_bytes!("stats/as.png") },
    StatIcon { key: "crit",      icon_id: "stat:crit",      percent: true,  bytes: include_bytes!("stats/crit.png") },
    StatIcon { key: "ar",        icon_id: "stat:ar",        percent: false, bytes: include_bytes!("stats/ar.png") },
    StatIcon { key: "mr",        icon_id: "stat:mr",        percent: false, bytes: include_bytes!("stats/mr.png") },
    StatIcon { key: "mana",      icon_id: "stat:mana",      percent: false, bytes: include_bytes!("stats/mana.png") },
    StatIcon { key: "manaRegen", icon_id: "stat:manaRegen", percent: false, bytes: include_bytes!("stats/manaRegen.png") },
    StatIcon { key: "ov",        icon_id: "stat:ov",        percent: true,  bytes: include_bytes!("stats/ov.png") },
    StatIcon { key: "dr",        icon_id: "stat:dr",        percent: true,  bytes: include_bytes!("stats/dr.png") },
];

/// Keeps trying the catalog when the network is down instead of leaving the
/// overlay on empty assets for the whole match. The desktop app does the same
/// on its `online` event (`src/lib/retry.ts`).
async fn retryable_catalog(tx: &Sender<Update>) -> Result<Catalog, tft::FailureKind> {
    retryable_catalog_with(tx, tft::overlay_catalog).await
}

async fn retryable_catalog_with<F, Fut>(
    tx: &Sender<Update>,
    mut fetch: F,
) -> Result<Catalog, tft::FailureKind>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<Catalog, tft::TftError>>,
{
    let mut attempt = 0usize;
    loop {
        match fetch().await {
            Ok(catalog) => return Ok(catalog),
            Err(error) => {
                if !error.retryable() || attempt >= MAX_FEED_RETRIES {
                    return Err(error.kind());
                }
                // Probe the channel so a closed panel ends the retry task.
                if tx.send(Update::Icons(Vec::new())).is_err() {
                    return Err(error.kind());
                }
                let wait_ms = error
                    .retry_after_secs()
                    .map(|secs| secs.min(tft::MAX_RETRY_AFTER_SECS) * 1000)
                    .unwrap_or_else(|| retry_delay_ms(attempt));
                tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                attempt += 1;
            }
        }
    }
}

pub(super) async fn smeech(tx: Sender<Update>, gen: u64, catalog: Catalog, comps: Vec<Comp>) {
    if comps.is_empty() {
        let _ = tx.send(Update::SmeechDone(gen));
        return;
    }
    match tokio::task::spawn_blocking(move || tft::smeech::Unlock::new(&catalog, &comps)).await {
        Ok(unlock) => {
            let _ = tx.send(Update::Smeech(gen, unlock));
        }
        Err(_) => {
            let _ = tx.send(Update::SmeechDone(gen));
        }
    }
}

async fn fetch_with_retries<F, Fut, T, D>(fetch: F, delay: D) -> Result<T, tft::TftError>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, tft::TftError>>,
    D: Fn(usize) -> u64,
{
    fetch_with_retries_sleep(fetch, delay, |ms| async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
    })
    .await
}

async fn fetch_with_retries_sleep<F, Fut, T, D, S, SFut>(
    mut fetch: F,
    delay: D,
    mut sleep: S,
) -> Result<T, tft::TftError>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, tft::TftError>>,
    D: Fn(usize) -> u64,
    S: FnMut(u64) -> SFut,
    SFut: std::future::Future<Output = ()>,
{
    let mut attempt = 0usize;
    loop {
        match fetch().await {
            Ok(value) => return Ok(value),
            Err(error) if !error.retryable() => return Err(error),
            Err(error) if attempt >= MAX_FEED_RETRIES => return Err(error),
            Err(error) => {
                let wait_ms = error
                    .retry_after_secs()
                    .map(|secs| secs.min(tft::MAX_RETRY_AFTER_SECS) * 1000)
                    .unwrap_or_else(|| delay(attempt));
                sleep(wait_ms).await;
                attempt += 1;
            }
        }
    }
}

async fn load_comp_sources_with<F, Fut>(tx: &Sender<Update>, fetch: F) -> Vec<Comp>
where
    F: Fn(Source) -> Fut,
    Fut: std::future::Future<Output = Result<tft::Entry<Vec<Comp>>, tft::TftError>>,
{
    let results = stream::iter(COMP_SOURCES.into_iter().map(|source| {
        let tx = tx.clone();
        let fetch = &fetch;
        async move {
            match fetch_with_retries(|| fetch(source), retry_delay_ms).await {
                Ok(entry) => {
                    let meta = feed_meta(&entry);
                    let rows = entry.data;
                    if tx.send(Update::CompSource(source, rows.clone(), meta)).is_err() {
                        return None;
                    }
                    Some(rows)
                }
                Err(error) => {
                    let _ = tx.send(Update::Failed(RetryTarget::Comps(source), error.kind()));
                    None
                }
            }
        }
    }))
    .buffer_unordered(COMP_SOURCES.len())
    .collect::<Vec<_>>()
    .await;
    results.into_iter().flatten().flatten().collect()
}

pub(super) async fn load(tx: Sender<Update>) {
    let mut embedded: Vec<(String, Option<RgbaImage>)> = [
        ("DA_RandomComponent", include_bytes!("loot/RandomComponent.webp").as_slice()),
        ("DA_RandomCompletedItem", include_bytes!("loot/RandomCompletedItem.webp").as_slice()),
        ("DA_AnvilArtifact", include_bytes!("loot/AnvilArtifact.webp").as_slice()),
        ("DA_RandomEmblem", include_bytes!("loot/RandomEmblem.webp").as_slice()),
        ("DA_RandomRadiantItem", include_bytes!("loot/RandomRadiantItem.webp").as_slice()),
        ("cheat_xp", include_bytes!("../../../../../src/full-app/tft/cheatIcons/buy-xp.png").as_slice()),
        ("cheat_buy", include_bytes!("../../../../../src/full-app/tft/cheatIcons/buy-champion.png").as_slice()),
        ("cheat_roll", include_bytes!("../../../../../src/full-app/tft/cheatIcons/roll.png").as_slice()),
        ("DA_CheatCode", include_bytes!("loot/DA_CheatCode.webp").as_slice()),
        ("DA_CheatCodeGold", include_bytes!("loot/DA_CheatCodeGold.webp").as_slice()),
        ("DA_CheatCodePrismatic", include_bytes!("loot/DA_CheatCodePrismatic.webp").as_slice()),
        (
            "MetaTFT",
            include_bytes!("../../../../../public/tft-sources/metatft.png").as_slice(),
        ),
        (
            "TFTAcademy",
            include_bytes!("../../../../../public/tft-sources/tftacademy.png").as_slice(),
        ),
        (
            "Experimental",
            include_bytes!("../../../../../public/tft-sources/experimental.png").as_slice(),
        ),
        (
            "La Casita",
            include_bytes!("../../../../../public/tft-sources/lacasita.png").as_slice(),
        ),
        (
            "TFT Handbook",
            include_bytes!("../../../../../public/tft-sources/handbook.png").as_slice(),
        ),
        (
            "Bamboo",
            include_bytes!("../../../../../public/tft-sources/bamboo.png").as_slice(),
        ),
    ]
    .into_iter()
    .map(|(id, bytes)| (id.into(), decode(bytes, false)))
    .collect();
    embedded.extend(STAT_ICONS.iter().map(|s| (s.icon_id.into(), decode_stat(s.bytes))));
    let _ = tx.send(Update::Icons(embedded));
    let icon_dir = crate::vault::data_root().map(|root| root.join("tft-cache").join("overlay-icons"));
    let fetch_icons = |wanted: Vec<Job>| {
        let icon_dir = &icon_dir;
        let tx = tx.clone();
        async move {
            if let Ok(dir) = icon_dir {
                if !wanted.is_empty() {
                    icons(tx, dir, wanted).await;
                }
            }
        }
    };
    // Independent provider lists start immediately without waiting for the Academy catalog.
    let cat_tx = tx.clone();
    let (icon_tx, icon_rx) = tokio::sync::oneshot::channel();
    let catalog_work = Box::pin(async move {
        match Box::pin(retryable_catalog(&cat_tx)).await {
            Ok(catalog) => {
                let a = &catalog.assets;
                let wanted: Vec<Job> = [&a.champions, &a.traits, &a.items]
                    .into_iter()
                    .flatten()
                    .filter_map(|(id, asset)| Some(Job::plain(id.clone(), asset.icon_url.clone()?)))
                    .chain(a.augments.iter().filter_map(|(id, asset)| {
                        let tier = catalog.augment_tiers.get(id).copied().or(asset.tier);
                        Some(Job::augment(id.clone(), asset.icon_url.clone()?, tier))
                    }))
                    .chain(super::tools::DATA.art.iter()
                        .filter(|(id, _)| !a.champions.contains_key(*id) && !a.items.contains_key(*id) && !a.augments.contains_key(*id))
                        .map(|(id, url)| Job::plain(id.clone(), url.clone())))
                    .collect();
                let sent = catalog.clone();
                if cat_tx.send(Update::Catalog(Box::new(sent))).is_err() {
                    return None;
                }
                let _ = icon_tx.send(wanted);
                Some(catalog)
            }
            Err(kind) => {
                let _ = cat_tx.send(Update::Failed(RetryTarget::Catalog, kind));
                None
            }
        }
    });
    let comps_tx = tx.clone();
    let comps_work = Box::pin(async move {
        load_comp_sources_with(&comps_tx, |source| Box::pin(tft::overlay_comps(source))).await
    });
    let ratings_tx = tx.clone();
    let ratings_work = Box::pin(async move {
        let (outcomes, items) = tokio::join!(
            Box::pin(
                stream::iter(AUGMENT_SOURCES.into_iter().map(|source| async move {
                    let result = fetch_with_retries(
                        || Box::pin(tft::overlay_ratings(source)),
                        retry_delay_ms,
                    )
                    .await;
                    (source, result)
                }))
                .buffer_unordered(AUGMENT_SOURCES.len())
                .collect::<Vec<_>>()
            ),
            Box::pin(fetch_with_retries(
                || Box::pin(tft::overlay_item_tiers()),
                retry_delay_ms,
            )),
        );
        let mut received = Vec::new();
        for (source, result) in outcomes {
            match result {
                Ok(rows) => {
                    received.push((source, rows.clone()));
                    let _ = ratings_tx.send(Update::RatingSource(source, rows));
                }
                Err(error) => {
                    let _ = ratings_tx.send(Update::Failed(RetryTarget::Ratings(source), error.kind()));
                }
            }
        }
        match items {
            Ok(rows) => { let _ = ratings_tx.send(Update::Items(rows)); }
            Err(error) => { let _ = ratings_tx.send(Update::Failed(RetryTarget::Items, error.kind())); }
        }
        received
    });
    let emblems = Box::pin(load_emblems(tx.clone()));
    // Icons can wait out rate limits for minutes, so `Loaded` never waits for them.
    let icons_work = Box::pin(async {
        if let Ok(wanted) = icon_rx.await {
            fetch_icons(wanted).await;
        }
    });
    let data_work = Box::pin(async {
        let (catalog, _rows, received_ratings, _) =
            tokio::join!(catalog_work, comps_work, ratings_work, emblems);
        if let Some(catalog) = catalog {
            let legends = catalog.legends.clone();
            let mut known_augments: std::collections::BTreeSet<_> =
                catalog.assets.augments.keys().cloned().collect();
            let mut extra = Vec::new();
            for (source, mut rating_rows) in received_ratings {
                rating_rows.retain(|r| {
                    r.tier.is_some() && !legends.contains(&r.augment_api_name.to_ascii_lowercase())
                });
                for row in &rating_rows {
                    let id = &row.augment_api_name;
                    if known_augments.insert(id.clone()) {
                        extra.push(Job::augment(id.clone(), rating_icon(id), None));
                    }
                }
                let _ = tx.send(Update::RatingSource(source, rating_rows));
            }
            let _ = tx.send(Update::Loaded);
            Box::pin(fetch_icons(extra)).await;
        } else {
            let _ = tx.send(Update::Loaded);
        }
    });
    tokio::join!(data_work, icons_work);
}

#[test]
fn feed_failure_stays_distinct_from_empty_data() {
    let mut p = Panel::default();
    p.receive(Update::Failed(RetryTarget::Comps(Source::TftAcademy), tft::FailureKind::Offline));
    assert!(p.comp_failed(Source::TftAcademy));
    assert!(!p.comp_failed(Source::MetaTft));
    assert!(p.comp_unavailable(Source::TftAcademy));
    p.receive(Update::CompSource(Source::TftAcademy, vec![], FeedMeta::default()));
    assert!(!p.comp_failed(Source::TftAcademy));
    assert!(!p.comp_unavailable(Source::TftAcademy));
    p.receive(Update::Failed(RetryTarget::Ratings(Source::TftAcademy), tft::FailureKind::Offline));
    assert!(p.augment_failed(Source::TftAcademy));
    assert!(!p.augment_failed(Source::MetaTft));
    assert!(p.augment_unavailable(Source::TftAcademy));
    p.receive(Update::Failed(RetryTarget::Items, tft::FailureKind::Offline));
    assert!(p.items_failed() && p.items_unavailable());
    p.receive(Update::Items(vec![]));
    assert!(!p.items_failed());
}

#[test]
fn catalog_failure_does_not_block_independent_overlay_providers() {
    let comp = |id: &str, source: Source| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "tier": "S", "source": source, "source_url": "", "units": []
        }))
        .unwrap()
    };
    let (tx, rx) = std::sync::mpsc::channel();
    let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
    rt.block_on(async {
        let _ = tx.send(Update::Failed(RetryTarget::Catalog, tft::FailureKind::Blocked));
        load_comp_sources_with(&tx, |source| {
            let meta = comp("metatft:a", Source::MetaTft);
            let exp = comp("experimental:b", Source::Experimental);
            async move {
                match source {
                    Source::MetaTft => Ok(tft::Entry::fresh(100, vec![meta])),
                    Source::Experimental => Ok(tft::Entry::fresh(0, vec![exp])),
                    _ => Err(tft::TftError::from(tft::FetchError::Status(403))),
                }
            }
        })
        .await;
    });
    let mut p = Panel::default();
    while let Ok(update) = rx.try_recv() {
        p.receive(update);
    }
    assert!(p.catalog_failed());
    assert_eq!(p.catalog_failure, Some(tft::FailureKind::Blocked));
    assert_eq!(p.comp_state(Source::MetaTft), LoadState::Loaded);
    assert_eq!(p.comp_state(Source::Experimental), LoadState::Loaded);
    assert_eq!(p.comp_failure(Source::TftAcademy), Some(tft::FailureKind::Blocked));
    assert_eq!(p.comps.len(), 2);
}

#[test]
fn catalog_recovery_resumes_only_feeds_waiting_on_catalog() {
    let comp = |id: &str, source: Source| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "tier": "S", "source": source, "source_url": "", "units": []
        }))
        .unwrap()
    };
    let catalog: Catalog = serde_json::from_value(serde_json::json!({
        "assets": { "set": 19, "champions": {}, "items": {}, "augments": {}, "wisps": {}, "traits": {} },
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
    }))
    .unwrap();
    let mut p = Panel::default();
    p.receive(Update::Failed(RetryTarget::Catalog, tft::FailureKind::Offline));
    p.receive(Update::CompSource(Source::MetaTft, vec![comp("metatft:a", Source::MetaTft)], FeedMeta::default()));
    p.receive(Update::Failed(RetryTarget::Comps(Source::LaCasita), tft::FailureKind::Blocked));
    p.receive(Update::Failed(RetryTarget::Comps(Source::TftHandbook), tft::FailureKind::BadData));
    assert_eq!(p.take_catalog_resumes(), Vec::<RetryTarget>::new());
    p.receive(Update::Catalog(Box::new(catalog)));
    assert_eq!(p.take_catalog_resumes(), vec![RetryTarget::Comps(Source::TftHandbook)]);
    assert_eq!(p.take_catalog_resumes(), Vec::<RetryTarget>::new());
}

#[test]
fn provider_failure_keeps_cached_rows_and_survives_filter_misses() {
    let comp = |id: &str, source: Source| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "tier": "S", "source": source, "source_url": "", "units": []
        }))
        .unwrap()
    };
    let mut p = Panel::default();
    p.receive(Update::CompSource(Source::MetaTft, vec![comp("metatft:a", Source::MetaTft)], FeedMeta::default()));
    p.receive(Update::Failed(RetryTarget::Comps(Source::MetaTft), tft::FailureKind::Offline));
    assert!(p.comp_failed(Source::MetaTft));
    assert!(!p.comp_unavailable(Source::MetaTft));
    assert_eq!(p.comps.len(), 1);
    p.receive(Update::Failed(RetryTarget::Comps(Source::LaCasita), tft::FailureKind::Blocked));
    assert!(p.comp_unavailable(Source::LaCasita));
    assert!(!p.comp_unavailable(Source::MetaTft));

    let rating = |provider: Source| -> AugmentRating {
        AugmentRating {
            augment_api_name: "aug".into(),
            provider,
            tier: Some("S".into()),
            source_url: String::new(),
            avg_placement: None,
            pick_rate: None,
        }
    };
    p.receive(Update::RatingSource(Source::MetaTft, vec![rating(Source::MetaTft)]));
    p.receive(Update::Failed(RetryTarget::Ratings(Source::MetaTft), tft::FailureKind::Offline));
    assert!(p.augment_failed(Source::MetaTft));
    assert!(!p.augment_unavailable(Source::MetaTft));
    p.receive(Update::Failed(RetryTarget::Ratings(Source::TftAcademy), tft::FailureKind::Offline));
    assert!(p.augment_unavailable(Source::TftAcademy));
}

#[test]
fn terminal_feed_errors_stop_retrying_and_429_honours_retry_after() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    assert!(!tft::TftError::from(tft::FetchError::Status(404)).retryable());
    assert!(!tft::TftError::from(tft::FetchError::Status(403)).retryable());
    assert!(!tft::TftError::from(tft::FetchError::Blocked("challenge".into())).retryable());
    assert!(!tft::TftError::from("parse failed").retryable());
    assert!(tft::TftError::from(tft::FetchError::Status(408)).retryable());
    assert!(tft::TftError::from(tft::FetchError::Status(429)).retryable());
    assert!(tft::TftError::from(tft::FetchError::RateLimited { retry_after: Some(12) }).retryable());
    assert!(tft::TftError::from(tft::FetchError::Status(503)).retryable());
    assert!(tft::TftError::from(tft::FetchError::Transport("timeout".into())).retryable());

    let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let fetch = {
        let calls = calls.clone();
        move || {
            let calls = calls.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                Err::<Vec<u32>, tft::TftError>(tft::TftError::from(tft::FetchError::Status(403)))
            }
        }
    };
    let result = rt.block_on(fetch_with_retries(fetch, |_| 0));
    assert!(result.is_err());
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    let waits = Arc::new(Mutex::new(Vec::new()));
    let rate_calls = Arc::new(AtomicUsize::new(0));
    let rate_result = rt.block_on(fetch_with_retries_sleep(
        {
            let rate_calls = rate_calls.clone();
            move || {
                let n = rate_calls.fetch_add(1, Ordering::SeqCst);
                async move {
                    if n == 0 {
                        Err(tft::TftError::from(tft::FetchError::RateLimited { retry_after: Some(12) }))
                    } else if n == 1 {
                        Err(tft::TftError::from(tft::FetchError::RateLimited { retry_after: Some(999) }))
                    } else {
                        Ok(vec![1u32])
                    }
                }
            }
        },
        |_| 100,
        {
            let waits = waits.clone();
            move |ms| {
                waits.lock().unwrap().push(ms);
                async {}
            }
        },
    ));
    assert_eq!(rate_result.unwrap(), vec![1u32]);
    assert_eq!(*waits.lock().unwrap(), vec![12_000, 60_000]);
}

pub(super) async fn retry_catalog(tx: Sender<Update>) {
    retry_catalog_with(tx, tft::overlay_catalog, true).await;
}

async fn retry_catalog_with<F, Fut>(
    tx: Sender<Update>,
    fetch: F,
    fetch_icons: bool,
)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<Catalog, tft::TftError>>,
{
    let icon_dir = crate::vault::data_root().map(|root| root.join("tft-cache").join("overlay-icons"));
    match retryable_catalog_with(&tx, fetch).await {
        Ok(catalog) => {
            let a = &catalog.assets;
            let wanted: Vec<Job> = [&a.champions, &a.traits, &a.items]
                .into_iter()
                .flatten()
                .filter_map(|(id, asset)| Some(Job::plain(id.clone(), asset.icon_url.clone()?)))
                .chain(a.augments.iter().filter_map(|(id, asset)| {
                    let tier = catalog.augment_tiers.get(id).copied().or(asset.tier);
                    Some(Job::augment(id.clone(), asset.icon_url.clone()?, tier))
                }))
                .chain(super::tools::DATA.art.iter()
                    .filter(|(id, _)| !a.champions.contains_key(*id) && !a.items.contains_key(*id) && !a.augments.contains_key(*id))
                    .map(|(id, url)| Job::plain(id.clone(), url.clone())))
                .collect();
            if tx.send(Update::Catalog(Box::new(catalog))).is_ok() && fetch_icons {
                if let Ok(dir) = &icon_dir {
                    if !wanted.is_empty() {
                        icons(tx, dir, wanted).await;
                    }
                }
            }
        }
        Err(kind) => {
            let _ = tx.send(Update::Failed(RetryTarget::Catalog, kind));
        }
    }
}

#[test]
fn catalog_fails_then_recovers_generates_smeech_boards() {
    let comp: Comp = serde_json::from_value(serde_json::json!({
        "id": "metatft:a", "name": "A", "tier": "S", "source": "MetaTFT", "source_url": "",
        "set": 19, "units": [{"api_name": "DA_Vayne19", "stars": 2, "items": [], "board_index": 21}]
    }))
    .unwrap();
    let catalog: Catalog = serde_json::from_value(serde_json::json!({
        "assets": { "set": 19, "champions": {"DA_Vayne19": {"name": "Vayne"}}, "items": {}, "augments": {}, "wisps": {}, "traits": {} },
        "champion_traits": {"DA_Vayne19": {}}, "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
    }))
    .unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let mut p = Panel::default();
    p.receive(Update::Failed(RetryTarget::Catalog, tft::FailureKind::Offline));
    assert!(p.comps.is_empty());

    // Retry succeeds with zero comps loaded yet.
    let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
    let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    rt.block_on(retry_catalog_with(
        tx.clone(),
        {
            let calls = calls.clone();
            let catalog = catalog.clone();
            move || {
                let calls = calls.clone();
                let catalog = catalog.clone();
                async move {
                    calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Ok(catalog)
                }
            }
        },
        false,
    ));
    while let Ok(update) = rx.try_recv() {
        p.receive(update);
    }
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    assert!(p.catalog.is_some());
    assert!(p.take_smeech_refresh().is_none());

    // A slow comp feed arrives before `Loaded`; Smeech must still be scheduled.
    assert!(!p.loaded);
    p.receive(Update::CompSource(Source::MetaTft, vec![comp.clone()], FeedMeta::default()));
    let (gen, _, _) =
        p.take_smeech_refresh().expect("smeech must run for feed arriving before Loaded");
    // Only one solver job runs at a time.
    assert!(p.take_smeech_refresh().is_none());
    // Comps change while that job runs: its result is discarded and Smeech stays dirty.
    p.receive(Update::CompSource(Source::MetaTft, vec![comp], FeedMeta::default()));
    assert!(p.take_smeech_refresh().is_none());
    p.receive(Update::Smeech(gen, tft::smeech::Unlock { rule: None, rows: vec![] }));
    assert!(p.tools.smeech.is_none());
    let (gen, solver_cat, solver_comps) =
        p.take_smeech_refresh().expect("superseded result must leave smeech dirty");
    rt.block_on(smeech(tx, gen, solver_cat, solver_comps));
    while let Ok(update) = rx.try_recv() {
        p.receive(update);
    }
    assert!(p.tools.smeech.is_some());
    assert!(p.take_smeech_refresh().is_none());
}

#[test]
fn old_set_feed_before_catalog_becomes_old_set_stale_without_refetch() {
    let old_comp: Comp = serde_json::from_value(serde_json::json!({
        "id": "metatft:old", "name": "Old 18", "tier": "S", "source": "MetaTFT", "source_url": "",
        "set": 18, "units": []
    }))
    .unwrap();
    let catalog: Catalog = serde_json::from_value(serde_json::json!({
        "assets": { "set": 19, "champions": {}, "items": {}, "augments": {}, "wisps": {}, "traits": {} },
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
    }))
    .unwrap();
    let mut p = Panel::default();
    p.receive(Update::CompSource(
        Source::MetaTft,
        vec![old_comp],
        FeedMeta { fetched_at: 100, set: Some(18), stale: false, old_set: false, bundled: false, failure: None },
    ));
    let before = p.comp_meta(Source::MetaTft).unwrap();
    assert!(!before.old_set && !before.stale);

    p.receive(Update::Catalog(Box::new(catalog)));
    let after = p.comp_meta(Source::MetaTft).unwrap();
    assert!(after.old_set && after.stale);
    assert_eq!(after.set, Some(18));
    assert_eq!(p.take_feed_retry(), None);
    assert!(p.take_catalog_resumes().is_empty());
    assert_eq!(p.take_recovery_retry(), None);
}

pub(super) async fn retry_feed(tx: Sender<Update>, catalog: Option<Catalog>, target: RetryTarget) {
    match target {
        RetryTarget::Comps(source) => {
            match fetch_with_retries(|| tft::overlay_comps(source), retry_delay_ms).await {
                Ok(entry) => {
                    let meta = feed_meta(&entry);
                    let _ = tx.send(Update::CompSource(source, entry.data, meta));
                }
                Err(error) => {
                    let _ = tx.send(Update::Failed(RetryTarget::Comps(source), error.kind()));
                }
            }
        }
        RetryTarget::Ratings(source) => {
            match fetch_with_retries(|| tft::overlay_ratings(source), retry_delay_ms).await {
                Ok(mut rows) => {
                    if let Some(catalog) = catalog.as_ref() {
                        rows.retain(|r| {
                            r.tier.is_some()
                                && !catalog.legends.contains(&r.augment_api_name.to_ascii_lowercase())
                        });
                        let known: std::collections::BTreeSet<_> =
                            catalog.assets.augments.keys().cloned().collect();
                        let extra: Vec<Job> = rows
                            .iter()
                            .map(|r| &r.augment_api_name)
                            .filter(|id| !known.contains(*id))
                            .cloned()
                            .map(|id| Job::augment(id.clone(), rating_icon(&id), None))
                            .collect();
                        let _ = tx.send(Update::RatingSource(source, rows));
                        if !extra.is_empty() {
                            if let Ok(dir) = crate::vault::data_root()
                                .map(|root| root.join("tft-cache").join("overlay-icons"))
                            {
                                icons(tx.clone(), &dir, extra).await;
                            }
                        }
                    } else {
                        rows.retain(|r| r.tier.is_some());
                        let _ = tx.send(Update::RatingSource(source, rows));
                    }
                }
                Err(error) => {
                    let _ = tx.send(Update::Failed(RetryTarget::Ratings(source), error.kind()));
                }
            }
        }
        RetryTarget::Items => match fetch_with_retries(|| tft::overlay_item_tiers(), retry_delay_ms).await {
            Ok(rows) => { let _ = tx.send(Update::Items(rows)); }
            Err(error) => { let _ = tx.send(Update::Failed(RetryTarget::Items, error.kind())); }
        },
        RetryTarget::Catalog => (),
    }
}

async fn load_emblems(tx: Sender<Update>) {
    let tiers = ["gold", "platinum", "emerald", "diamond", "master", "challenger"];
    let mut batch = Vec::with_capacity(tiers.len());
    for tier in tiers {
        let bytes = crate::runes::ranks::emblem(tier).await.ok();
        batch.push((format!("rank:{tier}"), bytes.as_deref().and_then(decode_emblem)));
    }
    let _ = tx.send(Update::Icons(batch));
}

/// Crops transparent padding around a Riot ranked emblem PNG so the crest fills 64x64 BGRA.
fn decode_emblem(bytes: &[u8]) -> Option<RgbaImage> {
    let img = image::load_from_memory(bytes).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (w, h, 0u32, 0u32);
    for (x, y, px) in img.enumerate_pixels() {
        if px.0[3] > 20 {
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
    }
    if min_x > max_x || min_y > max_y {
        return None;
    }
    let cw = max_x - min_x + 1;
    let ch = max_y - min_y + 1;
    let side = cw.max(ch);
    let mut square = RgbaImage::new(side, side);
    let ox = (side - cw) / 2;
    let oy = (side - ch) / 2;
    for y in 0..ch {
        for x in 0..cw {
            square.put_pixel(ox + x, oy + y, *img.get_pixel(min_x + x, min_y + y));
        }
    }
    let mut out = image::imageops::resize(&square, 64, 64, image::imageops::FilterType::Triangle);
    for px in out.pixels_mut() {
        px.0.swap(0, 2);
    }
    Some(out)
}

/// Letterboxes non-square stat icons (e.g. 24x20 Mana Regen) into 64x64 BGRA without stretching.
fn decode_stat(bytes: &[u8]) -> Option<RgbaImage> {
    let img = image::load_from_memory(bytes).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    let side = w.max(h);
    let mut square = RgbaImage::new(side, side);
    let ox = (side - w) / 2;
    let oy = (side - h) / 2;
    for y in 0..h {
        for x in 0..w {
            square.put_pixel(ox + x, oy + y, *img.get_pixel(x, y));
        }
    }
    let mut pixels = image::imageops::resize(&square, 64, 64, image::imageops::FilterType::Triangle);
    for px in pixels.pixels_mut() {
        let a = u16::from(px.0[3]);
        if a != 0 && a != 255 {
            for c in &mut px.0[..3] {
                *c = ((u16::from(*c) * 255 + a / 2) / a).min(255) as u8;
            }
        }
        px.0.swap(0, 2);
    }
    Some(pixels)
}

/// 64 px BGRA. Trait art is a mask for the metal chips.
fn decode(bytes: &[u8], mask: bool) -> Option<RgbaImage> {
    decode_art(bytes, mask, !mask)
}

// The resize weights colour by alpha, so soft edges come out premultiplied.
// `straighten` undoes that; the GPU upload premultiplies exactly once.
// MetaTFT channel masks keep their raw channels.
fn decode_art(bytes: &[u8], mask: bool, straighten: bool) -> Option<RgbaImage> {
    let img = image::load_from_memory(bytes).ok()?;
    // A 64 px source is copied, not resized, so its colour is already straight.
    let straighten = straighten && (img.width(), img.height()) != (64, 64);
    let mut pixels = img.thumbnail_exact(64, 64).to_rgba8();
    for px in pixels.pixels_mut() {
        if mask {
            px.0[..3].fill(10);
        } else {
            let a = u16::from(px.0[3]);
            if straighten && a != 0 && a != 255 {
                for c in &mut px.0[..3] {
                    *c = ((u16::from(*c) * 255 + a / 2) / a).min(255) as u8;
                }
            }
            px.0.swap(0, 2);
        }
    }
    Some(pixels)
}

fn cache_path(dir: &Path, url: &str) -> PathBuf {
    let hash = <sha2::Sha256 as sha2::Digest>::digest(url.as_bytes());
    dir.join(format!("{hash:x}.webp"))
}

fn is_mask(url: &str) -> bool {
    url.contains("/traits/")
}

#[cfg(test)]
pub(super) fn cached_tool_art(dir: &Path, url: &str) -> Option<RgbaImage> {
    let bytes = std::fs::read(cache_path(dir, url)).ok()?;
    decode(&bytes, is_mask(url))
}

/// One icon to load: the first URL that decodes wins. Augments with only a
/// MetaTFT mask try the full-colour Academy art first.
#[derive(Clone)]
pub(super) struct Job {
    id: String,
    pub(super) urls: Vec<String>,
    /// Some(tier) for augments: masks and baked tiles get that tint.
    augment: Option<Option<u8>>,
}

impl Job {
    fn plain(id: String, url: String) -> Self {
        Self { id, urls: vec![url], augment: None }
    }

    pub(super) fn augment(id: String, url: String, tier: Option<u8>) -> Self {
        let urls = if url.starts_with(META_ART) {
            vec![format!("{ACADEMY_ART}{id}.webp"), url]
        } else {
            vec![url]
        };
        Self { id, urls, augment: Some(tier) }
    }

    pub(super) fn decode(&self, url: &str, bytes: &[u8]) -> Option<RgbaImage> {
        let meta = url.starts_with(META_ART);
        let mut pixels = decode_art(bytes, is_mask(url), !meta && !is_mask(url))?;
        if let Some(tier) = self.augment {
            tint_augment(&mut pixels, tier, meta);
        }
        Some(pixels)
    }
}

/// Loads every icon before a page needs it: one update for all that is on
/// disk, then one per group of downloads, so rows never fill one by one.
/// Network failures are retried on the shared backoff instead of sticking as
/// missing for the rest of the match.
async fn icons(tx: Sender<Update>, dir: &Path, wanted: Vec<Job>) {
    icons_with(
        tx,
        dir,
        wanted,
        |dir, url, job| async move { download(&dir, &url, &job).await },
        retry_delay_ms,
    )
    .await;
}

async fn icons_with<F, Fut, D>(
    tx: Sender<Update>,
    dir: &Path,
    wanted: Vec<Job>,
    fetch: F,
    delay: D,
) where
    F: Fn(PathBuf, String, Job) -> Fut,
    Fut: std::future::Future<Output = Fetch>,
    D: Fn(usize) -> u64,
{
    const READERS: usize = 4;
    const GROUP: usize = 120;
    let readers: Vec<_> = wanted
        .chunks(wanted.len().div_ceil(READERS).max(1))
        .map(|part| {
            let (dir, part) = (dir.to_owned(), part.to_vec());
            tauri::async_runtime::spawn_blocking(move || {
                part.into_iter()
                    .map(|job| {
                        let pixels = job.urls.iter().find_map(|url| {
                            let bytes = std::fs::read(cache_path(&dir, url)).ok()?;
                            job.decode(url, &bytes)
                        });
                        (job, pixels)
                    })
                    .collect::<Vec<_>>()
            })
        })
        .collect();
    let mut cached = Vec::new();
    let mut pending = Vec::new();
    for reader in readers {
        for (job, pixels) in reader.await.unwrap_or_default() {
            if pixels.is_some() {
                cached.push((job.id, pixels));
            } else {
                pending.push(job);
            }
        }
    }
    if tx.send(Update::Icons(cached)).is_err() {
        return;
    }
    let mut attempt = 0usize;
    let mut retry_counts = std::collections::HashMap::<String, usize>::new();
    while !pending.is_empty() {
        let mut retry = Vec::new();
        let mut cooldown_wait_ms = 0u64;
        let mut saw_retryable = false;
        for group in pending.chunks(GROUP) {
            let outcomes = stream::iter(group.to_vec())
                .map(|job| {
                    let fetch = &fetch;
                    async move {
                        let mut pixels = None;
                        let mut retryable = false;
                        let mut cooldown_secs = None::<u64>;
                        let mut rate_limit_secs = None::<u64>;
                        for url in &job.urls {
                            match fetch(dir.to_owned(), url.clone(), job.clone()).await {
                                Fetch::Loaded(image) => {
                                    pixels = Some(image);
                                    retryable = false;
                                    cooldown_secs = None;
                                    rate_limit_secs = None;
                                    break;
                                }
                                Fetch::Cooldown(secs) => {
                                    cooldown_secs =
                                        Some(cooldown_secs.map_or(secs, |cur| cur.max(secs)));
                                }
                                Fetch::RateLimited(secs) => {
                                    retryable = true;
                                    if let Some(secs) = secs {
                                        rate_limit_secs =
                                            Some(rate_limit_secs.map_or(secs, |cur| cur.max(secs)));
                                    }
                                }
                                Fetch::Retryable => retryable = true,
                                Fetch::Missing => {}
                            }
                        }
                        (job, pixels, retryable, cooldown_secs, rate_limit_secs)
                    }
                })
                .buffer_unordered(8)
                .collect::<Vec<_>>()
                .await;
            let mut batch = Vec::with_capacity(outcomes.len());
            for (job, pixels, retryable, cooldown_secs, rate_limit_secs) in outcomes {
                batch.push((job.id.clone(), pixels));
                let wait_ms = cooldown_secs
                    .max(rate_limit_secs)
                    .map_or(0, |secs| secs.clamp(1, tft::MAX_RETRY_AFTER_SECS) * 1000);
                if retryable {
                    let failures = retry_counts.entry(job.id.clone()).or_default();
                    *failures += 1;
                    if *failures <= MAX_ICON_RETRIES {
                        saw_retryable = true;
                        cooldown_wait_ms = cooldown_wait_ms.max(wait_ms);
                        retry.push(job);
                    }
                } else if cooldown_secs.is_some() {
                    // Only a local cooldown skip (no request made) waits without spending a retry.
                    cooldown_wait_ms = cooldown_wait_ms.max(wait_ms);
                    retry.push(job);
                }
            }
            if tx.send(Update::Icons(batch)).is_err() {
                return;
            }
        }
        if retry.is_empty() {
            break;
        }
        if cooldown_wait_ms > 0 {
            let wait_ms = if saw_retryable {
                cooldown_wait_ms.max(delay(attempt))
            } else {
                cooldown_wait_ms
            };
            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
            if saw_retryable {
                attempt += 1;
            }
        } else {
            tokio::time::sleep(Duration::from_millis(delay(attempt))).await;
            attempt += 1;
        }
        pending = retry;
    }
}

enum Fetch {
    Loaded(RgbaImage),
    /// The URL is not an allowed asset host, or its bytes cannot decode.
    Missing,
    /// A transient network failure; retry on the shared backoff.
    Retryable,
    /// A real HTTP 429 response; counts against the retry budget and respects Retry-After.
    RateLimited(Option<u64>),
    /// Active local cooldown skip (no request made); wait without using up a retry.
    Cooldown(u64),
}

fn allowed_icon_url(url: &str) -> bool {
    url.starts_with("https://assets.tftacademy.com/")
        || url == tft::BIG_GRAB_BAG
        || url.starts_with(tft::META_CHAMPIONS)
        || url.starts_with(META_ART)
        || super::tools::DATA.art.values().any(|embedded| embedded == url)
}

async fn download(dir: &Path, url: &str, job: &Job) -> Fetch {
    if !allowed_icon_url(url) {
        return Fetch::Missing;
    }
    let bytes = match tft::fetch_bytes(url).await {
        Ok(bytes) => bytes,
        Err(tft::FetchError::Cooldown { retry_after }) => {
            return Fetch::Cooldown(retry_after.clamp(1, tft::MAX_RETRY_AFTER_SECS));
        }
        Err(tft::FetchError::RateLimited { retry_after }) => {
            return Fetch::RateLimited(retry_after.map(|secs| secs.clamp(1, tft::MAX_RETRY_AFTER_SECS)));
        }
        Err(error) if error.retryable() => return Fetch::Retryable,
        Err(_) => return Fetch::Missing,
    };
    let Some(pixels) = job.decode(url, &bytes) else {
        return Fetch::Missing;
    };
    if std::fs::create_dir_all(dir).is_ok() {
        let _ = std::fs::write(cache_path(dir, url), &bytes);
    }
    Fetch::Loaded(pixels)
}

#[test]
fn cached_icons_arrive_in_one_batch() {
    let dir = std::env::temp_dir().join(format!("swapper-icons-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let url = |id: &str| format!("https://example.invalid/items/{id}.webp");
    let mut wanted: Vec<_> = (0..9)
        .map(|i| Job::plain(i.to_string(), url(&i.to_string())))
        .collect();
    for job in &wanted {
        RgbaImage::from_pixel(2, 2, image::Rgba([1, 2, 3, 255]))
            .save_with_format(cache_path(&dir, &job.urls[0]), image::ImageFormat::Png)
            .unwrap();
    }
    wanted.push(Job::plain("gone".into(), url("gone")));
    let (tx, rx) = std::sync::mpsc::channel();
    tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap()
        .block_on(icons(tx, &dir, wanted));
    std::fs::remove_dir_all(&dir).unwrap();
    let mut p = Panel::default();
    p.receive(rx.recv().unwrap());
    assert_eq!(p.icons.len(), 9);
    assert_eq!(p.icons["4"].as_ref().unwrap()[(0, 0)].0, [3, 2, 1, 255]);
    // A failed download is known to be missing, so it stops being a placeholder.
    p.receive(rx.recv().unwrap());
    assert!(p.icons["gone"].is_none());
    assert!(rx.recv().is_err());
}

#[test]
fn always_429_icons_stop_after_retry_budget() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    let dir = std::env::temp_dir().join(format!("swapper-icons-429-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let wanted = vec![Job::plain("rl".into(), "https://example.invalid/items/rl.webp".into())];
    let calls = Arc::new(AtomicUsize::new(0));
    let fetch = {
        let calls = calls.clone();
        move |_dir: PathBuf, _url: String, _job: Job| {
            let calls = calls.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                Fetch::RateLimited(Some(60))
            }
        }
    };
    let (tx, _rx) = std::sync::mpsc::channel();
    tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build()
        .unwrap()
        .block_on(icons_with(tx, &dir, wanted, fetch, |_| 0));
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), MAX_ICON_RETRIES + 1);
}

#[test]
fn a_cooldown_on_one_host_does_not_make_429s_on_the_other_free() {
    let dir = std::env::temp_dir().join(format!("swapper-icons-mixed-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut job = Job::plain("mixed".into(), "https://a.invalid/items/a.webp".into());
    job.urls.push("https://b.invalid/items/b.webp".into());
    let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let fetch = {
        let calls = calls.clone();
        move |_dir: PathBuf, url: String, _job: Job| {
            let calls = calls.clone();
            async move {
                if url.contains("a.invalid") {
                    return Fetch::Cooldown(60);
                }
                let made = calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                assert!(made <= MAX_ICON_RETRIES, "the retry budget must end the loop");
                Fetch::RateLimited(Some(5))
            }
        }
    };
    let (tx, _rx) = std::sync::mpsc::channel();
    tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .start_paused(true)
        .build()
        .unwrap()
        .block_on(icons_with(tx, &dir, vec![job], fetch, |_| 0));
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), MAX_ICON_RETRIES + 1);
}

#[test]
fn transient_network_icon_failures_are_retried_until_they_load() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    let dir = std::env::temp_dir().join(format!("swapper-icons-retry-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let wanted = vec![Job::plain("retry".into(), "https://example.invalid/items/retry.webp".into())];
    let calls = Arc::new(AtomicUsize::new(0));
    let fetch = {
        let calls = calls.clone();
        move |_dir: PathBuf, _url: String, _job: Job| {
            let calls = calls.clone();
            async move {
                if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                    Fetch::Retryable
                } else {
                    Fetch::Loaded(RgbaImage::from_pixel(2, 2, image::Rgba([4, 5, 6, 255])))
                }
            }
        }
    };
    let (tx, rx) = std::sync::mpsc::channel();
    tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .unwrap()
        .block_on(icons_with(tx, &dir, wanted, fetch, |_| 0));
    std::fs::remove_dir_all(&dir).unwrap();
    let mut p = Panel::default();
    // The cached batch is empty, then the fallback marks it missing, then the retry delivers the pixels.
    p.receive(rx.recv().unwrap());
    assert!(p.icons.get("retry").is_none());
    p.receive(rx.recv().unwrap());
    assert!(p.icons.get("retry").is_some_and(Option::is_none));
    p.receive(rx.recv().unwrap());
    assert_eq!(p.icons["retry"].as_ref().unwrap()[(0, 0)].0, [4, 5, 6, 255]);
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert!(rx.recv().is_err());
    assert_eq!(retry_delay_ms(0), RETRY_DELAYS_MS[0]);
    assert_eq!(retry_delay_ms(99), RETRY_DELAYS_MS[RETRY_DELAYS_MS.len() - 1]);
}

#[test]
fn retryable_network_errors_are_capped() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    assert!(!tft::FetchError::Status(301).retryable());
    assert_eq!(retry_delay_ms(0), RETRY_DELAYS_MS[0]);
    assert_eq!(retry_delay_ms(99), RETRY_DELAYS_MS[RETRY_DELAYS_MS.len() - 1]);

    let calls = Arc::new(AtomicUsize::new(0));
    let fetch = {
        let calls = calls.clone();
        move || {
            let calls = calls.clone();
            async move {
                calls.fetch_add(1, Ordering::SeqCst);
                Err::<Vec<u32>, tft::TftError>(tft::TftError::from(tft::FetchError::Status(503)))
            }
        }
    };
    let result = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .unwrap()
        .block_on(fetch_with_retries(fetch, |_| 0));
    assert!(result.is_err());
    assert_eq!(calls.load(Ordering::SeqCst), MAX_FEED_RETRIES + 1);
}

#[test]
fn resized_soft_edges_keep_straight_colour() {
    let mut img = RgbaImage::from_pixel(256, 256, image::Rgba([0, 0, 0, 0]));
    for y in 66..190 {
        for x in 66..190 {
            img.put_pixel(x, y, image::Rgba([200, 150, 100, 255]));
        }
    }
    let mut png = std::io::Cursor::new(vec![]);
    img.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let out = decode(png.get_ref(), false).unwrap();
    let edge = out[(16, 32)];
    assert!(edge[3] > 0 && edge[3] < 255);
    assert!(edge[0].abs_diff(100) <= 2 && edge[1].abs_diff(150) <= 2 && edge[2].abs_diff(200) <= 2, "{edge:?}");
}

#[test]
fn bundled_stat_icons_decode_to_64x64() {
    for stat in STAT_ICONS {
        let img = decode_stat(stat.bytes).unwrap_or_else(|| panic!("Failed to decode stat icon {}", stat.key));
        assert_eq!(img.dimensions(), (64, 64), "{}", stat.key);
        assert!(img.pixels().any(|px| px.0[3] > 0), "blank stat icon {}", stat.key);
    }
}
