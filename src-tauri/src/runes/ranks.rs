//! The League client's ranked mini-crest SVGs for the rank picker.
//!
//! The crests live in the client's `rcp-fe-lol-static-assets` plugin. They are
//! served from the running client when it exposes them and fall back to the
//! CommunityDragon mirror otherwise. Only a whitelisted tier is ever fetched,
//! so no caller-supplied path reaches the client or the network.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use super::asset_cache;
use super::RuneError;

const CDRAGON_BASE: &str =
    "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests";
const CDRAGON_EMBLEMS: &str =
    "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(4);

/// One gate per crest name so concurrent requests for a bracket share a fetch.
static RANK_FLIGHTS: OnceLock<super::Flights<String>> = OnceLock::new();

fn rank_gate(name: &str) -> Arc<tokio::sync::Mutex<()>> {
    RANK_FLIGHTS
        .get_or_init(super::Flights::new)
        .gate(&name.to_string())
}

/// Maps an op.gg tier slug to the crest asset name the client uses. The
/// broadest bracket has no tier of its own, so it borrows the unranked crest.
pub fn asset_name(tier: &str) -> Option<&'static str> {
    match tier.trim().to_ascii_lowercase().as_str() {
        "all" => Some("unranked"),
        "iron" => Some("iron"),
        "bronze" => Some("bronze"),
        "silver" => Some("silver"),
        "grandmaster" => Some("grandmaster"),
        "gold" | "gold_plus" => Some("gold"),
        "platinum" | "platinum_plus" => Some("platinum"),
        "emerald" | "emerald_plus" => Some("emerald"),
        "diamond" | "diamond_plus" => Some("diamond"),
        "master" | "master_plus" => Some("master"),
        "challenger" => Some("challenger"),
        _ => None,
    }
}

/// The LCU paths the plugin has been seen under, tried in order.
fn lcu_paths(name: &str) -> [String; 3] {
    [
        format!("/fe/lol-static-assets/global/default/images/ranked-mini-crests/{name}.svg"),
        format!("/lol-static-assets/global/default/images/ranked-mini-crests/{name}.svg"),
        format!("/lol-static-assets/images/ranked-mini-crests/{name}.svg"),
    ]
}

pub(super) fn looks_like_svg(bytes: &[u8]) -> bool {
    bytes.windows(4).any(|window| window == b"<svg")
}

fn looks_like_png(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n")
}

/// The full ranked emblem PNG for a tier (the art League shows on profiles),
/// from the running client or CommunityDragon, cached on disk. Unranked has none.
pub async fn emblem(tier: &str) -> Result<Vec<u8>, RuneError> {
    let name = asset_name(tier)
        .filter(|name| *name != "unranked")
        .ok_or_else(|| RuneError::not_found("Unknown rank tier."))?;
    if let Some(bytes) = asset_cache::read(asset_cache::Kind::Emblem, name) {
        return Ok(bytes);
    }
    let gate = rank_gate(&format!("emblem-{name}"));
    let _guard = gate.lock().await;
    if let Some(bytes) = asset_cache::read(asset_cache::Kind::Emblem, name) {
        return Ok(bytes);
    }
    let mut found = None;
    if let Ok(lcu) = super::lcu().await {
        for path in [
            format!("/fe/lol-static-assets/global/default/images/ranked-emblem/emblem-{name}.png"),
            format!("/lol-static-assets/global/default/images/ranked-emblem/emblem-{name}.png"),
            format!("/lol-static-assets/images/ranked-emblem/emblem-{name}.png"),
        ] {
            if let Ok(bytes) = super::lcu_get_bytes(&lcu, &path).await {
                if looks_like_png(&bytes) {
                    found = Some(bytes);
                    break;
                }
            }
        }
    }
    let bytes = match found {
        Some(bytes) => bytes,
        None => fetch(&format!("{CDRAGON_EMBLEMS}/emblem-{name}.png"), looks_like_png).await?,
    };
    asset_cache::write(asset_cache::Kind::Emblem, name, &bytes);
    Ok(bytes)
}

const CDRAGON_BORDERS: &str =
    "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/uikit/themed-borders";

/// League's level frame for a summoner level: one frame below 30, new ones at 30 and 50, then every 25 levels up
/// to the 21st at 500.
pub fn level_theme(level: u64) -> u8 {
    match level {
        0..=29 => 1,
        30..=49 => 2,
        _ => (3 + (level.min(500) - 50) / 25) as u8,
    }
}

/// The level frame PNG for a summoner level, from the running client or CommunityDragon, cached on disk.
pub async fn level_border(level: u64) -> Result<Vec<u8>, RuneError> {
    let name = format!("theme-{}", level_theme(level));
    if let Some(bytes) = asset_cache::read(asset_cache::Kind::LevelBorder, &name) {
        return Ok(bytes);
    }
    let gate = rank_gate(&format!("border-{name}"));
    let _guard = gate.lock().await;
    if let Some(bytes) = asset_cache::read(asset_cache::Kind::LevelBorder, &name) {
        return Ok(bytes);
    }
    let mut found = None;
    if let Ok(lcu) = super::lcu().await {
        for path in [
            format!("/fe/lol-static-assets/global/default/images/uikit/themed-borders/{name}-border.png"),
            format!("/lol-static-assets/global/default/images/uikit/themed-borders/{name}-border.png"),
        ] {
            if let Ok(bytes) = super::lcu_get_bytes(&lcu, &path).await {
                if looks_like_png(&bytes) {
                    found = Some(bytes);
                    break;
                }
            }
        }
    }
    let bytes = match found {
        Some(bytes) => bytes,
        None => fetch(&format!("{CDRAGON_BORDERS}/{name}-border.png"), looks_like_png).await?,
    };
    asset_cache::write(asset_cache::Kind::LevelBorder, &name, &bytes);
    Ok(bytes)
}

/// Returns the SVG bytes for a rank crest, cached in memory. `tier` must be one
/// of the op.gg bracket slugs; anything else is `NotFound`.
pub async fn icon(tier: &str) -> Result<Vec<u8>, RuneError> {
    let name = asset_name(tier).ok_or_else(|| RuneError::not_found("Unknown rank bracket."))?;
    if let Some(bytes) = super::shared().rank_icons.get(name) {
        return Ok(bytes.clone());
    }
    let gate = rank_gate(name);
    let _guard = gate.lock().await;
    if let Some(bytes) = super::shared().rank_icons.get(name) {
        return Ok(bytes.clone());
    }
    // A previous run's copy outlives the RAM cache, so an in-game client and a
    // down mirror no longer mean a blank crest on launch.
    if let Some(bytes) = asset_cache::read(asset_cache::Kind::Rank, name) {
        super::shared().rank_icons.insert(name.to_string(), bytes.clone());
        return Ok(bytes);
    }
    let from_lcu = match super::lcu().await {
        Ok(lcu) => {
            let mut found = None;
            for path in lcu_paths(name) {
                if let Ok(bytes) = super::lcu_get_bytes(&lcu, &path).await {
                    if looks_like_svg(&bytes) {
                        found = Some(bytes);
                        break;
                    }
                }
            }
            found
        }
        Err(_) => None,
    };
    let bytes = match from_lcu {
        Some(bytes) => bytes,
        None => from_cdragon(name).await?,
    };
    asset_cache::write(asset_cache::Kind::Rank, name, &bytes);
    super::shared().rank_icons.insert(name.to_string(), bytes.clone());
    Ok(bytes)
}

async fn from_cdragon(name: &str) -> Result<Vec<u8>, RuneError> {
    fetch(&format!("{CDRAGON_BASE}/{name}.svg"), looks_like_svg).await
}

/// One CommunityDragon download, kept only when `valid` recognises the body.
pub(super) async fn fetch(url: &str, valid: fn(&[u8]) -> bool) -> Result<Vec<u8>, RuneError> {
    let client = reqwest::Client::builder()
        .connect_timeout(REQUEST_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|_| RuneError::unavailable("Couldn't load images. Check your connection and try again."))?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|_| RuneError::unavailable("Couldn't load that image. Try again."))?;
    if !response.status().is_success() {
        return Err(RuneError::not_found("That image couldn't be loaded. Try again."));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| RuneError::unavailable("Couldn't load that image. Try again."))?;
    if !valid(&bytes) {
        return Err(RuneError::not_found("That image couldn't be loaded. Try again."));
    }
    Ok(bytes.to_vec())
}

#[cfg(test)]
mod tests {
    #[test]
    fn level_frames_change_at_30_50_and_every_25_levels_to_500() {
        let cases = [(1, 1), (29, 1), (30, 2), (49, 2), (50, 3), (74, 3), (75, 4), (100, 5), (475, 20), (499, 20), (500, 21), (1398, 21)];
        for (level, theme) in cases {
            assert_eq!(super::level_theme(level), theme, "level {level}");
        }
    }

    use super::*;

    #[test]
    fn whitelists_only_the_offered_brackets() {
        assert_eq!(asset_name("all"), Some("unranked"));
        assert_eq!(asset_name("gold_plus"), Some("gold"));
        assert_eq!(asset_name("PLATINUM_PLUS"), Some("platinum"));
        assert_eq!(asset_name("emerald_plus"), Some("emerald"));
        assert_eq!(asset_name("diamond_plus"), Some("diamond"));
        assert_eq!(asset_name("master_plus"), Some("master"));
        assert_eq!(asset_name("challenger"), Some("challenger"));
        // Bare tiers name a player's own rank (every tier has a crest).
        for rank in ["iron", "bronze", "silver", "gold", "platinum", "emerald", "diamond", "master", "grandmaster"] {
            assert_eq!(asset_name(rank), Some(rank));
        }
        assert_eq!(asset_name("grandmaster_plus"), None);
        // No arbitrary paths or traversal survive.
        assert_eq!(asset_name("../../secret"), None);
        assert_eq!(asset_name(""), None);
    }

    #[test]
    fn recognises_svg_bodies() {
        assert!(looks_like_svg(b"<svg xmlns=\"...\">"));
        assert!(looks_like_svg(b"<?xml?>\n<svg>"));
        assert!(!looks_like_svg(b"<html></html>"));
        assert!(!looks_like_svg(b""));
        assert!(looks_like_png(b"\x89PNG\r\n\x1a\n...."));
        assert!(!looks_like_png(b"<html></html>"));
    }
}
