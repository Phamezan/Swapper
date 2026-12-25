//! Current and previous Teamfight Tactics patch notes from Riot's official site.
//!
//! Same discovery shape as League: the game-updates listing is newest-first, and
//! its first two `teamfight-tactics-patch-<major>-<minor>` articles supply the
//! base notes and mid-patch steps. The article is `__NEXT_DATA__` (masthead plus rich text
//! and `characterChanges` blades).
//! Last-good disk cache, six hours, stale fallback.

use std::sync::OnceLock;
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::runes::cache::LastGoodCache;
use crate::runes::patch_notes::{self, PatchLine};
use crate::runes::provider::now_ms;

const LISTING_URL: &str = "https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates/";
const ARTICLE_BASE: &str = "https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates";
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_LISTING_BYTES: usize = 2 * 1024 * 1024;
const MAX_ARTICLE_BYTES: usize = 6 * 1024 * 1024;
const CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const CACHE_KEY: &str = "latest";
const MAX_ENTRIES: usize = 160;
const MAX_LINES: usize = 80;
const MAX_PROSE: usize = 2000;

type PatchLink = (String, String, Option<String>);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TftGroup {
    pub title: Option<String>,
    pub lines: Vec<PatchLine>,
}

/// Riot designer commentary, kept apart from patch text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevNote {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub designer: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TftEntry {
    pub name: String,
    pub context: Option<String>,
    pub groups: Vec<TftGroup>,
    pub notes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prismatic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heading: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verdict: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub editorial: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub names: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dev_notes: Vec<DevNote>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TftSection {
    pub title: String,
    pub entries: Vec<TftEntry>,
    pub paragraphs: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dev_notes: Vec<DevNote>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TftChoice {
    pub version: String,
    pub banner_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TftSource {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchStep {
    pub version: String,
    pub date: String,
    pub sections: Vec<TftSection>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TftNotes {
    pub patch: String,
    #[serde(default)]
    pub available_patches: Vec<TftChoice>,
    pub title: String,
    pub description: String,
    pub date: Option<String>,
    pub banner_url: Option<String>,
    pub article_url: String,
    pub sections: Vec<TftSection>,
    pub stale: bool,
    pub fetched_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<TftSource>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<PatchStep>,
}

const ORDER: [&str; 6] = ["Traits", "Units", "Augments", "Items", "Systems", "Bugfixes"];

fn cache() -> &'static LastGoodCache<TftNotes> {
    static CACHE: OnceLock<LastGoodCache<TftNotes>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let path = crate::vault::data_root().ok().map(|root| root.join("tft-cache").join("patch-notes.json"));
        LastGoodCache::open(path, CACHE_TTL, 3, 2 * 1024 * 1024)
    })
}

fn listing_cache() -> &'static LastGoodCache<[PatchLink; 2]> {
    static CACHE: OnceLock<LastGoodCache<[PatchLink; 2]>> = OnceLock::new();
    CACHE.get_or_init(|| {
        let path = crate::vault::data_root().ok().map(|root| root.join("tft-cache").join("patch-notes-index.json"));
        LastGoodCache::open(path, CACHE_TTL, 1, 4096)
    })
}

fn client() -> Result<reqwest::Client, String> {
    static HTTP: OnceLock<Result<reqwest::Client, reqwest::Error>> = OnceLock::new();
    HTTP.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(TIMEOUT)
            .user_agent("Swapper/1.0 (patch notes reader)")
            .build()
    })
    .as_ref()
    .map_err(|_| "Could not build the patch notes client.".to_string())
    .cloned()
}

async fn get_bytes(url: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut response = client()?
        .get(url)
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "Patch notes timed out.".to_string()
            } else {
                "Couldn't load patch notes. Check your connection and try again.".to_string()
            }
        })?;
    if !response.status().is_success() {
        return Err("Couldn't load patch notes. Check your connection and try again.".to_string());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Couldn't load patch notes. Check your connection and try again.".to_string())? {
        if bytes.len() + chunk.len() > max_bytes {
            return Err("Patch notes look different than expected. Try again later.".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn get_text(url: &str, max_bytes: usize) -> Result<String, String> {
    String::from_utf8(get_bytes(url, max_bytes).await?).map_err(|_| "Patch notes look different than expected. Try again later.".to_string())
}

fn banner_path(version: &str) -> Option<std::path::PathBuf> {
    let safe = !version.is_empty() && version.len() <= 8 && version.bytes().all(|b| b.is_ascii_digit() || b == b'.');
    safe.then(|| crate::vault::data_root().ok().map(|root| root.join("tft-cache").join("patch-banners").join(format!("{version}.img")))).flatten()
}

/// Listing key art for one of the two patches, as a data URL. The webview CSP blocks the CDN.
pub async fn banner(version: &str) -> Result<String, String> {
    let path = banner_path(version).ok_or("Unknown patch.")?;
    if let Some(bytes) = std::fs::read(&path).ok().filter(|bytes| image_kind(bytes).is_some()) {
        return Ok(data_url(&bytes));
    }
    let (links, _) = patch_links(false).await?;
    let article = cached_article(version).and_then(|hit| hit.value.banner_url);
    let url = article.or_else(|| links.iter().find(|link| link.0 == version).and_then(|link| link.2.clone())).ok_or("This patch has no key art.")?;
    let sized = format!("{url}{}w=1920&fm=jpg&q=92", if url.contains('?') { "&" } else { "?" });
    let bytes = get_bytes(&sized, 2 * 1024 * 1024).await?;
    let kind = image_kind(&bytes).ok_or("Patch art couldn't be loaded. Try again later.")?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
        let _ = std::fs::write(&path, &bytes);
    }
    Ok(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

fn data_url(bytes: &[u8]) -> String {
    let kind = image_kind(bytes).unwrap_or("application/octet-stream");
    format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

fn image_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() > 8 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub async fn newest_patch() -> Result<String, String> {
    let ([newest, _], _) = patch_links(false).await?;
    Ok(newest.0)
}

pub async fn latest(force: bool, version: Option<String>) -> Result<TftNotes, String> {
    let (links, index_stale) = patch_links(force).await?;
    let index = match version.as_deref() {
        None => 0,
        Some(version) => links.iter().position(|link| link.0 == version).ok_or("Only the current and previous patches are available.")?,
    };
    let (patch, slug, _) = &links[index];
    let mut notes = cached(patch, index == 0, force, || fetch_patch(patch, slug)).await?;
    notes.available_patches = links.iter().map(|link| TftChoice { version: link.0.clone(), banner_url: link.2.clone() }).collect();
    notes.stale |= index_stale;
    Ok(notes)
}

async fn cached<F, Fut>(patch: &str, current: bool, force: bool, fetch: F) -> Result<TftNotes, String>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<TftNotes, String>>,
{
    let cache = cache();
    let key = article_key(patch);
    if let Some(hit) = cache.lookup(&key) {
        if !current || (hit.fresh && !force) {
            return Ok(hit.value);
        }
    }
    match fetch().await {
        Ok(notes) => {
            cache.store(key, notes.clone());
            Ok(notes)
        }
        Err(error) => match cached_article(patch) {
            Some(hit) => {
                let mut notes = hit.value;
                notes.stale = true;
                notes.fetched_at = Some(hit.fetched_at);
                Ok(notes)
            }
            None => Err(error),
        },
    }
}

// Reparse saved articles when online, while keeping legacy notes available offline.
fn article_key(patch: &str) -> String {
    format!("v8:{patch}")
}

fn cached_article(patch: &str) -> Option<crate::runes::cache::Cached<TftNotes>> {
    cache().lookup(&article_key(patch))
        .or_else(|| cache().lookup(&format!("v7:{patch}")))
        .or_else(|| cache().lookup(&format!("v6:{patch}")))
        .or_else(|| cache().lookup(&format!("v5:{patch}")))
        .or_else(|| cache().lookup(&format!("v4:{patch}")))
        .or_else(|| cache().lookup(&format!("v3:{patch}")))
        .or_else(|| cache().lookup(&format!("v2:{patch}")))
        .or_else(|| cache().lookup(patch))
}

async fn patch_links(force: bool) -> Result<([PatchLink; 2], bool), String> {
    let cache = listing_cache();
    if !force {
        if let Some(hit) = cache.lookup(CACHE_KEY).filter(|hit| hit.fresh) {
            return Ok((hit.value, false));
        }
    }
    match fetch_links().await {
        Ok(links) => {
            cache.store(CACHE_KEY.to_string(), links.clone());
            Ok((links, false))
        }
        Err(error) => cache.lookup(CACHE_KEY).map(|hit| (hit.value, true)).ok_or(error),
    }
}

async fn fetch_links() -> Result<[PatchLink; 2], String> {
    let listing = get_text(LISTING_URL, MAX_LISTING_BYTES).await?;
    let mut links = latest_patch_links(&listing).ok_or("Patch notes look different than expected. Try again later.")?;
    let data = patch_notes::next_data(&listing);
    for link in &mut links {
        link.2 = data.as_ref().and_then(|data| listing_banner(data, &link.1));
    }
    Ok(links)
}

fn listing_banner(listing: &serde_json::Value, slug: &str) -> Option<String> {
    fn find<'a>(value: &'a serde_json::Value, slug: &str) -> Option<&'a serde_json::Value> {
        match value {
            serde_json::Value::Object(map) => {
                let url = map.get("action").and_then(|a| a["payload"]["url"].as_str());
                if url.is_some_and(|url| url.trim_end_matches('/').ends_with(slug)) {
                    return Some(value);
                }
                map.values().find_map(|v| find(v, slug))
            }
            serde_json::Value::Array(items) => items.iter().find_map(|v| find(v, slug)),
            _ => None,
        }
    }
    let item = find(listing, slug)?;
    let url = item["media"]["url"].as_str().or_else(|| item["imageMedia"]["url"].as_str())?;
    (url.starts_with("https://") && url.len() <= 512).then(|| url.to_string())
}

async fn fetch_patch(patch: &str, slug: &str) -> Result<TftNotes, String> {
    let article_url = format!("{ARTICLE_BASE}/{slug}/");
    let article = get_text(&article_url, MAX_ARTICLE_BYTES).await?;
    let mut notes = parse_article(&article, patch, &article_url).ok_or("Patch notes look different than expected. Try again later.")?;
    if let Some(source) = notes.source.as_mut() {
        if let Some(url) = source.avatar.clone() {
            source.avatar = avatar_data(&url).await;
        }
    }
    Ok(notes)
}

async fn avatar_data(url: &str) -> Option<String> {
    if !url.starts_with("https://cmsassets.rgpub.io/") || url.len() > 512 {
        return None;
    }
    let bytes = get_bytes(url, 400 * 1024).await.ok()?;
    image_kind(&bytes).is_some().then(|| data_url(&bytes))
}

pub fn latest_patch_links(listing_html: &str) -> Option<[PatchLink; 2]> {
    const MARKER: &str = "teamfight-tactics-patch-";
    let mut rest = listing_html;
    let mut links: Vec<PatchLink> = Vec::new();
    while let Some(at) = rest.find(MARKER) {
        let tail = &rest[at + MARKER.len()..];
        let mut parts = tail.split('-');
        let (Some(major), Some(minor_raw)) = (parts.next(), parts.next()) else {
            rest = tail;
            continue;
        };
        let minor = minor_raw.chars().take_while(|c| c.is_ascii_digit()).collect::<String>();
        let digits = |part: &str| !part.is_empty() && part.len() <= 3 && part.bytes().all(|b| b.is_ascii_digit());
        if digits(major) && digits(&minor) {
            let major: u32 = major.parse().ok()?;
            let minor: u32 = minor.parse().ok()?;
            if (10..=40).contains(&major) && (1..=30).contains(&minor) {
                let patch = format!("{major}.{minor}");
                if !links.iter().any(|link| link.0 == patch) {
                    links.push((patch, format!("teamfight-tactics-patch-{major}-{minor}"), None));
                    if links.len() == 2 {
                        break;
                    }
                }
            }
        }
        rest = tail;
    }
    links.try_into().ok()
}

pub fn parse_article(html: &str, patch: &str, article_url: &str) -> Option<TftNotes> {
    let data = patch_notes::next_data(html)?;
    let page = data.get("props")?.get("pageProps")?.get("page")?;
    let blades = page.get("blades")?.as_array()?;
    let mut title = String::new();
    let mut description = String::new();
    let mut date = None;
    let mut banner_url = None;
    let mut doc = Doc::default();
    let mut updates = Vec::new();
    let mut current: Option<(String, Option<u8>, Doc)> = None;
    let push_update = |updates: &mut Vec<(String, Option<u8>, Vec<TftSection>)>, current: &mut Option<(String, Option<u8>, Doc)>| {
        if let Some((when, letter, mut update)) = current.take() {
            update.finish();
            if !update.sections.is_empty() {
                updates.push((when, letter, update.sections));
            }
        }
    };
    for blade in blades {
        push_update(&mut updates, &mut current);
        match blade.get("type").and_then(|t| t.as_str()) {
            Some("articleMasthead") => {
                title = blade.get("title").and_then(|t| t.as_str()).unwrap_or_default().to_string();
                description = blade.get("description").and_then(|d| d.get("body")).and_then(|b| b.as_str()).map(|html| patch_notes::clean_text(&strip_tags(html))).unwrap_or_default();
                date = blade.get("publishDate").and_then(|d| d.as_str()).map(str::to_string);
                banner_url = blade.get("banner").and_then(|b| b.get("url")).and_then(|u| u.as_str()).filter(|u| u.starts_with("https://")).map(|u| cap(u, 500));
                if let Some(body) = blade.pointer("/description/body").and_then(|b| b.as_str()) {
                    doc.note_source(body);
                }
            }
            Some("patchNotesRichText") => {
                if let Some(body) = blade.pointer("/richText/body").and_then(|b| b.as_str()) {
                    doc.note_source(body);
                    doc.feed(body);
                }
            }
            Some("characterChanges") => {
                let blade_title = blade.get("title").and_then(|t| t.as_str()).unwrap_or("");
                if skipped_title(blade_title) {
                    continue;
                }
                let mid_patch = alnum(blade_title).contains("midpatch");
                let Some(characters) = blade.get("characters").and_then(|c| c.as_array()) else { continue };
                for character in characters {
                    let Some(changes) = character.get("changes").and_then(|c| c.as_array()) else { continue };
                    for change in changes {
                        let change_title = change.get("title").and_then(|t| t.as_str()).unwrap_or("");
                        if skipped_title(change_title) {
                            continue;
                        }
                        let body = change.pointer("/description/body").and_then(|b| b.as_str()).unwrap_or("");
                        let has_heading = body_has_heading(body);
                        if mid_patch {
                            let Some(when) = titled_date(change_title, date.as_deref()) else {
                                if current.is_none() {
                                    current = Some((date.clone().unwrap_or_default(), patch_letter(blade_title, patch), Doc::default()));
                                }
                                let Some((_, _, update)) = current.as_mut() else { continue };
                                let bucket = if change_title.is_empty() { Bucket::Systems } else { classify(change_title) };
                                if !change_title.is_empty() && bucket == Bucket::Skip {
                                    continue;
                                }
                                update.commentary = true;
                                if has_heading {
                                    if !change_title.is_empty() {
                                        update.bucket = Some(bucket);
                                        update.heading = None;
                                    }
                                    update.feed(body);
                                } else if !change_title.is_empty() {
                                    update.bucket = Some(bucket);
                                    update.heading = None;
                                    update.pending_title = None;
                                    update.feed(body);
                                } else {
                                    update.feed(body);
                                }
                                continue;
                            };
                            push_update(&mut updates, &mut current);
                            let letter = patch_letter(change_title, patch).or_else(|| patch_letter(blade_title, patch));
                            let mut update = Doc::default();
                            if has_heading {
                                // Mid-patch bodies carry no blockquote: their paragraphs under a heading are the designers' reasoning.
                                update.commentary = true;
                                update.feed(body);
                            } else if date_only_title(change_title) {
                                update.intro(change_title, body);
                            } else {
                                update.prose_entry(change_title, body);
                            }
                            current = Some((when, letter, update));
                        } else if has_heading {
                            if !change_title.is_empty() {
                                doc.bucket = Some(classify(change_title));
                                doc.heading = None;
                            }
                            doc.feed(body);
                        } else if !change_title.is_empty() {
                            doc.prose_entry(change_title, body);
                        } else if !blade_title.is_empty() {
                            doc.prose_entry(blade_title, body);
                        } else {
                            doc.feed(body);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    push_update(&mut updates, &mut current);
    doc.finish();
    if doc.sections.is_empty() && updates.is_empty() {
        return None;
    }
    if title.is_empty() {
        title = format!("Teamfight Tactics patch {patch}");
    }
    Some(TftNotes {
        patch: patch.to_string(),
        available_patches: Vec::new(),
        title: cap(&title, 200),
        description: cap(&description, 400),
        date,
        banner_url,
        article_url: article_url.to_string(),
        sections: doc.sections,
        stale: false,
        fetched_at: Some(now_ms()),
        source: doc.source,
        steps: patch_steps(patch, updates),
    })
}

fn patch_letter(title: &str, patch: &str) -> Option<u8> {
    title.split(|c: char| !c.is_ascii_alphanumeric() && c != '.').find_map(|word| {
        let [letter] = word.trim_end_matches('.').strip_prefix(patch)?.as_bytes() else { return None };
        let letter = letter.to_ascii_uppercase();
        (b'B'..=b'Z').contains(&letter).then_some(letter)
    })
}

fn patch_steps(patch: &str, mut updates: Vec<(String, Option<u8>, Vec<TftSection>)>) -> Vec<PatchStep> {
    updates.sort_by(|a, b| a.0.cmp(&b.0));
    let mut steps: Vec<PatchStep> = Vec::new();
    let mut letter = b'A';
    for (date, explicit, sections) in updates {
        // A bug-only follow-up belongs to the active patch unless Riot labels it separately.
        let bug_only = sections.iter().all(|section| section.title == "Bugfixes");
        let same_day = steps.last().is_some_and(|step| step.date == date);
        let next = explicit.unwrap_or_else(|| {
            if letter > b'A' && (bug_only || same_day) { letter } else { letter + 1 }
        });
        if next > b'Z' {
            break;
        }
        let version = format!("{patch}{}", char::from(next));
        if let Some(step) = steps.iter_mut().find(|step| step.version == version) {
            for mut section in sections {
                if let Some(existing) = step.sections.iter_mut().find(|existing| existing.title == section.title) {
                    existing.entries.append(&mut section.entries);
                    existing.paragraphs.append(&mut section.paragraphs);
                    existing.dev_notes.append(&mut section.dev_notes);
                } else {
                    step.sections.push(section);
                }
            }
        } else {
            steps.push(PatchStep { version, date, sections });
        }
        letter = letter.max(next);
    }
    steps.reverse();
    steps
}

const MONTHS: [&str; 12] = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

fn titled_date(title: &str, published: Option<&str>) -> Option<String> {
    let lower = title.to_ascii_lowercase();
    let (index, month) = MONTHS.iter().enumerate().find(|(_, month)| lower.contains(*month))?;
    let after = &lower[lower.find(month)? + month.len()..];
    let digits: String = after.trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    let day: u32 = digits.parse().ok()?;
    if !(1..=31).contains(&day) {
        return None;
    }
    let mut year = published.and_then(|d| d.get(..4)?.parse::<u32>().ok()).unwrap_or(2026);
    let published_month = published.and_then(|d| d.get(5..7)?.parse::<usize>().ok());
    if published_month == Some(12) && index == 0 {
        year += 1;
    }
    Some(format!("{year}-{:02}-{day:02}T00:00:00.000Z", index + 1))
}

fn date_only_title(title: &str) -> bool {
    if titled_date(title, Some("2000")).is_none() {
        return false;
    }
    let lower = title.to_ascii_lowercase();
    let Some(month) = MONTHS.iter().find(|month| lower.contains(**month)) else { return false };
    let rest = lower.replacen(month, "", 1);
    let mut tokens = rest.split(|c: char| !c.is_ascii_alphanumeric()).filter(|token| !token.is_empty());
    let any = tokens.clone().next().is_some();
    any && tokens.all(|token| {
        let suffix = token.trim_start_matches(|c: char| c.is_ascii_digit());
        let digits = &token[..token.len() - suffix.len()];
        !digits.is_empty() && (suffix.is_empty()
            || matches!(suffix, "st" | "nd" | "rd" | "th")
            || (suffix.len() == 1 && suffix.as_bytes()[0].is_ascii_alphabetic()))
    })
}

fn skipped_title(title: &str) -> bool {
    let l = title.to_ascii_lowercase();
    l.contains("cosmetic") || l.contains("known issue") || l.contains("/dev") || l.contains("appreciation")
        || l.contains("3rd party") || l.contains("third-party") || l.contains("third party")
}

fn body_has_heading(html: &str) -> bool {
    let l = html.to_ascii_lowercase();
    l.contains("<h2") || l.contains("<h3") || l.contains("<h4")
}

#[derive(Clone, Copy, PartialEq)]
enum Bucket {
    Traits,
    Units(Option<u8>),
    Augments,
    Items,
    Systems,
    Bugfixes,
    Mixed,
    Skip,
}

impl Bucket {
    fn title(self) -> Option<&'static str> {
        Some(match self {
            Bucket::Traits => "Traits",
            Bucket::Units(_) | Bucket::Mixed => "Units",
            Bucket::Augments => "Augments",
            Bucket::Items => "Items",
            Bucket::Systems => "Systems",
            Bucket::Bugfixes => "Bugfixes",
            Bucket::Skip => return None,
        })
    }
}

fn classify(heading: &str) -> Bucket {
    let l = heading.to_ascii_lowercase();
    if l.contains("known issue") || l.contains("cosmetic") || l.contains("highlight") || l.contains("macos") || l.contains("cinematic") || l.contains("trailer") || l.trim().is_empty() {
        return Bucket::Skip;
    }
    if l.contains("bug") {
        return Bucket::Bugfixes;
    }
    if l.contains("trait") {
        return Bucket::Traits;
    }
    if l.contains("augment") {
        return Bucket::Augments;
    }
    if l.contains("item") || l.contains("artifact") || l.contains("radiant") {
        return Bucket::Items;
    }
    if l.contains("unit") || l.contains("champion") || l.contains("cost") {
        return Bucket::Units(cost_of(&l));
    }
    if l.contains("balance") {
        return Bucket::Mixed;
    }
    Bucket::Systems
}

fn cost_of(heading: &str) -> Option<u8> {
    if heading.contains('+') {
        return None;
    }
    let source = heading.split("tier").nth(1).filter(|_| heading.contains("tier")).unwrap_or(heading);
    if !heading.contains("tier") && !heading.contains("cost") {
        return None;
    }
    let digits: String = source.chars().skip_while(|c| !c.is_ascii_digit()).take_while(|c| c.is_ascii_digit()).collect();
    let n: u8 = digits.parse().ok()?;
    (1..=7).contains(&n).then_some(n)
}

struct Para {
    text: String,
    dev: bool,
    designer: Option<String>,
}

impl Para {
    fn note(&self) -> DevNote {
        DevNote { text: self.text.clone(), designer: self.designer.clone() }
    }
}

#[derive(Default)]
struct Doc {
    sections: Vec<TftSection>,
    bucket: Option<Bucket>,
    pending: Vec<Para>,
    commentary: bool,
    pending_title: Option<String>,
    heading: Option<String>,
    source: Option<TftSource>,
    intro: Vec<DevNote>,
}

impl Doc {
    fn note_source(&mut self, html: &str) {
        if self.source.is_some() {
            return;
        }
        let Some(at) = html.find("context-designer") else { return };
        let rest = &html[at..];
        let Some(gt) = rest.find('>') else { return };
        let body = &rest[gt + 1..];
        let body = body.split("</span>").next().unwrap_or(body);
        let slice = &body[..body.floor_char_boundary(body.len().min(500))];
        let src = slice.find("src=\"").and_then(|i| {
            let rest = &slice[i + 5..];
            let end = rest.find('"')?;
            Some(rest[..end].to_string())
        });
        let name = patch_notes::clean_text(&strip_tags(slice));
        let name = name.trim().trim_start_matches(|c: char| !c.is_alphabetic()).to_string();
        if name.is_empty() {
            return;
        }
        self.source = Some(TftSource { name: cap(&name, 80), avatar: src.filter(|u| u.starts_with("https://")) });
    }

    fn intro(&mut self, title: &str, html: &str) {
        self.commentary = true;
        let mut rest = Vec::new();
        for node in parse_nodes(html) {
            if matches!(&node, Node::El { name, .. } if name == "p") {
                self.walk(&node);
                self.intro.extend(self.pending.drain(..).map(|para| para.note()));
            } else {
                rest.push(node);
            }
        }
        if !rest.is_empty() {
            self.commentary = false;
            self.prose_entry_nodes(title, &rest);
        }
    }

    fn feed(&mut self, html: &str) {
        self.feed_nodes(&parse_nodes(html));
    }

    fn feed_nodes(&mut self, nodes: &[Node]) {
        self.walk_siblings(nodes);
        self.flush_pending();
    }

    fn prose_entry(&mut self, title: &str, html: &str) {
        self.prose_entry_nodes(title, &parse_nodes(html));
    }

    fn prose_entry_nodes(&mut self, title: &str, nodes: &[Node]) {
        self.flush_pending();
        let name = title.trim().trim_end_matches(':').trim();
        if name.is_empty() || skipped_title(name) {
            return;
        }
        let bucket = classify(name);
        if bucket == Bucket::Skip {
            return;
        }
        self.bucket = Some(bucket);
        let category = bucket.title().is_some_and(|title| same(title, name))
            || name.eq_ignore_ascii_case("radiant items") || name.eq_ignore_ascii_case("artifacts");
        self.heading = category.then(|| name.to_string()).filter(|name| !bucket.title().is_some_and(|title| same(title, name)));
        self.pending_title = (!category && bucket != Bucket::Bugfixes).then(|| name.to_string());
        self.feed_nodes(nodes);
    }

    fn finish(&mut self) {
        self.flush_pending();
        self.sections.retain(|section| !section.entries.is_empty() || !section.paragraphs.is_empty() || !section.dev_notes.is_empty());
        self.sections.sort_by_key(|section| ORDER.iter().position(|title| *title == section.title).unwrap_or(9));
        if !self.intro.is_empty() {
            if self.sections.is_empty() {
                self.section_mut("Systems");
            }
            let notes = std::mem::take(&mut self.intro);
            self.sections[0].dev_notes.splice(0..0, notes);
        }
    }

    fn walk_siblings(&mut self, nodes: &[Node]) {
        let mut elements = nodes.iter().filter(|node| matches!(node, Node::El { .. })).peekable();
        while let Some(node) = elements.next() {
            if matches!(self.bucket, Some(Bucket::Augments | Bucket::Items))
                && matches!(node, Node::El { name, .. } if name == "p")
                && matches!(elements.peek(), Some(Node::El { name, .. }) if name == "ul" || name == "ol")
            {
                let label = patch_notes::clean_text(&text_in(node));
                let title = label.trim_end_matches(':').trim();
                if short_name(title) || label.ends_with(':') {
                    self.flush_pending();
                    self.pending_title = Some(title.to_string());
                    continue;
                }
            }
            self.walk(node);
        }
    }

    fn walk(&mut self, node: &Node) {
        let Node::El { name, children, class } = node else { return };
        if matches!(name.as_str(), "h2" | "h3" | "h4") {
            self.on_heading(&text_in(node), name != "h2");
            return;
        }
        if matches!(name.as_str(), "p" | "blockquote") {
            let quoted = name == "blockquote" && has_class(class, "context");
            let mut designers = Vec::new();
            let text = if quoted { quote_text(node, &mut designers) } else { text_in(node) };
            let designer = (!designers.is_empty()).then(|| cap(&designers.join(", "), 80));
            let dev = quoted || self.commentary;
            self.pending.extend(text.split('\n').map(patch_notes::clean_text).filter(|text| !text.is_empty())
                .map(|text| Para { text: cap_prose(&text), dev, designer: designer.clone() }));
            return;
        }
        if name == "ul" || name == "ol" {
            self.on_list(node);
            return;
        }
        self.walk_siblings(children);
    }

    fn on_heading(&mut self, raw: &str, subordinate: bool) {
        self.flush_pending();
        let text = patch_notes::clean_text(raw);
        if text.is_empty() {
            return;
        }
        let (head, suffix) = text.split_once(':').map(|(a, b)| (a.trim(), b.trim())).unwrap_or((text.as_str(), ""));
        let full = if skipped_title(&text) { Bucket::Skip } else { classify(&text) };
        if full == Bucket::Skip {
            self.bucket = Some(Bucket::Skip);
            self.pending_title = None;
            self.heading = None;
            return;
        }
        let suffix_l = suffix.to_ascii_lowercase();
        // "UNITS: TIER 1" keeps the cost on the suffix. "SYSTEMS: REFORGERS" stays Systems.
        let stat_heading = suffix.is_empty() || suffix_l.contains("tier") || suffix_l.contains("cost");
        self.bucket = Some(if full == Bucket::Systems && (subordinate || riot_verdict(&text).is_some() || name_list_heading(&text)) {
            self.bucket.filter(|bucket| *bucket != Bucket::Skip).unwrap_or(full)
        } else if stat_heading {
            full
        } else {
            classify(head)
        });
        self.heading = self.bucket.and_then(Bucket::title).filter(|title| !same(title, &text)).map(|_| cap(&text, 100));
        self.pending_title = (!stat_heading && riot_verdict(&text).is_none() && !name_list_heading(suffix)).then(|| cap(suffix, 100));
    }

    fn on_list(&mut self, node: &Node) {
        let Some(bucket) = self.bucket else {
            self.pending.clear();
            return;
        };
        if bucket == Bucket::Skip {
            self.pending.clear();
            return;
        }
        let items = list_items(node);
        if let Some(title) = self.pending_title.take() {
            if items.iter().all(|item| item.nested.is_empty()) {
                self.add_titled_list(bucket, &title, items);
                return;
            }
        }
        if matches!(bucket, Bucket::Bugfixes) {
            for item in items {
                let text = patch_notes::clean_text(&item.text);
                if !text.is_empty() {
                    self.section_mut("Bugfixes").paragraphs.push(cap_prose(&text));
                }
            }
            let notes: Vec<_> = self.pending.drain(..).filter(|para| para.dev).map(|para| para.note()).collect();
            if !notes.is_empty() {
                self.section_mut("Bugfixes").dev_notes.extend(notes);
            }
            return;
        }
        if matches!(bucket, Bucket::Augments | Bucket::Items)
            && self.heading.as_deref().is_some_and(name_list_heading)
            && items.iter().all(|item| item.nested.is_empty())
        {
            let heading = self.heading.clone().unwrap();
            self.add_titled_list(bucket, &heading, items);
            return;
        }
        let mut flat_prose = Vec::new();
        let start = bucket.title().map_or(0, |title| self.section_len(title));
        for item in items {
            if item.nested.is_empty() {
                let text = patch_notes::clean_text(&item.text);
                if outside_quotes(&text, "⇒→➔➜").is_some() || (bucket == Bucket::Mixed && text.starts_with("Collab: ")) {
                    self.add_flat(bucket, &text);
                } else if !text.is_empty() {
                    flat_prose.push(text);
                }
            } else {
                self.add_nested(bucket, &item);
            }
        }
        self.flush_prose(bucket, start, flat_prose);
    }

    fn add_titled_list(&mut self, bucket: Bucket, title: &str, items: Vec<Li>) {
        let mut entry = blank_entry(title, target_cost(bucket));
        self.drain_into(&mut entry);
        let entity_bucket = matches!(bucket, Bucket::Augments | Bucket::Items);
        let lines: Vec<_> = items.iter().map(|item| patch_notes::clean_text(&item.text))
            .filter(|text| !text.is_empty()).take(MAX_LINES).collect();
        let names: Vec<_> = lines.iter().flat_map(|text| text.split(',').map(str::trim)).collect();
        if entity_bucket && !names.is_empty() && names.iter().all(|name| short_name(name))
            && (names.len() > 1 || name_list_heading(title)) {
            entry.editorial = true;
            entry.names = names.into_iter().map(str::to_string).collect();
        } else if entity_bucket {
            // Riot put Quicksilver's heading inside the preceding item's list.
            for (index, text) in lines.iter().enumerate() {
                if index > 0 && index + 1 < lines.len() && text == "Quicksilver" && title.starts_with("Protector") {
                    self.push_entry(bucket, entry, false);
                    entry = blank_entry(text, None);
                } else if text.ends_with(" piece reward") && text.chars().next().is_some_and(|ch| ch.is_ascii_digit())
                    && lines.get(index + 1).is_some_and(|next| outside_quotes(next, "⇒→➔➜").is_some())
                {
                    entry.groups.push(TftGroup { title: Some(text.clone()), lines: Vec::new() });
                } else if let Some(line) = line_of(text) {
                    push_line(&mut entry, line);
                }
            }
        } else {
            entry.editorial = true;
            for text in lines {
                if let Some(line) = line_of(&text).filter(|line| line.before.is_some()) {
                    push_line(&mut entry, line);
                } else {
                    entry.notes.push(cap_prose(&text));
                }
            }
        }
        self.push_entry(bucket, entry, false);
    }

    fn flush_prose(&mut self, bucket: Bucket, start: usize, flat: Vec<String>) {
        let heading = self.heading.clone();
        let content_bucket = if bucket == Bucket::Mixed { Bucket::Systems } else { bucket };
        let Some(title) = content_bucket.title() else { return };
        let mut paragraphs = std::mem::take(&mut self.pending);
        // A paragraph goes whole onto every card it is about. Balance lists file their units under "Units".
        let cards = bucket.title().unwrap_or(title);
        let tier = target_cost(bucket);
        if let Some(section) = self.sections.iter_mut().find(|section| section.title == cards) {
            paragraphs.retain(|para| {
                let targets = about(&para.text, &section.entries, cards != "Systems");
                // Units sharing a tier would print it twice side by side; it reads once under the tier title.
                if tier.is_some() && targets.len() > 1 && targets.iter().all(|&index| section.entries[index].cost == tier) {
                    return true;
                }
                for &index in &targets {
                    let notes = &mut section.entries[index].dev_notes;
                    if !notes.iter().any(|note| note.text == para.text) {
                        notes.push(para.note());
                    }
                }
                targets.is_empty()
            });
        }
        // Beside cards, a paragraph about none of them is a quiet note, never a card of its own.
        let has_cards = self.sections.iter().any(|section| section.title == title && section.entries.iter().any(is_card));
        let (dev, plain): (Vec<_>, Vec<_>) = paragraphs.into_iter().partition(|para| para.dev || has_cards);
        let mut dev: Vec<_> = dev.iter().map(Para::note).collect();
        let mut plain: Vec<_> = plain.into_iter().map(|para| para.text).chain(flat)
            .filter(|text| !text.trim().is_empty()).collect();
        // With no sub-heading or cost tier the commentary belongs to the section itself, not to a card named after it.
        if heading.is_none() && tier.is_none() && !dev.is_empty() {
            self.section_mut(title).dev_notes.append(&mut dev);
        }
        if plain.is_empty() && dev.is_empty() {
            return;
        }
        let tier_name = tier.map(|cost| format!("{cost}-cost units"));
        if let Some(name) = heading.or(tier_name).or_else(|| (bucket != Bucket::Bugfixes).then(|| title.to_string())) {
            let mut entry = blank_entry(&name, tier);
            entry.editorial = true;
            entry.notes = plain.into_iter().take(MAX_LINES).map(|p| cap_prose(p.trim())).collect();
            entry.dev_notes = dev;
            let section = self.section_mut(title);
            if section.entries.len() < MAX_ENTRIES {
                section.entries.insert(start.min(section.entries.len()), entry);
            }
        } else {
            self.section_mut(title).paragraphs.append(&mut plain);
        }
    }

    /// Everything waiting above a titled list or heading belongs to that entry.
    fn drain_into(&mut self, entry: &mut TftEntry) {
        let (dev, plain): (Vec<_>, Vec<_>) = self.pending.drain(..).partition(|para| para.dev);
        entry.dev_notes = dev.iter().map(Para::note).collect();
        let mut plain = plain.into_iter().map(|para| para.text);
        entry.context = plain.next();
        entry.notes = plain.take(MAX_LINES).collect();
    }

    fn add_flat(&mut self, bucket: Bucket, text: &str) {
        let text = patch_notes::clean_text(text);
        if text.is_empty() {
            return;
        }
        if bucket == Bucket::Mixed {
            if let Some(change) = text.strip_prefix("Collab: ") {
                self.append_flat_change(Bucket::Traits, "Collab", line_of(change).unwrap());
                return;
            }
        }
        let Some(line) = line_of(&text) else { return };
        let label = line.label.clone().unwrap_or_else(|| text.clone());
        let (name, rest) = peel_name(&label, bucket == Bucket::Mixed);
        let target = if bucket == Bucket::Mixed { Bucket::Units(None) } else { bucket };
        let mut entry_line = line;
        if !rest.is_empty() {
            entry_line.label = Some(rest);
        } else if let Some((stat, value)) = entry_line.before.as_deref().and_then(|before| before.split_once(':')) {
            entry_line.label = Some(stat.trim().to_string());
            entry_line.before = Some(value.trim().to_string());
        }
        self.append_flat_change(target, &name, entry_line);
    }

    fn append_flat_change(&mut self, bucket: Bucket, name: &str, line: PatchLine) {
        let Some(title) = bucket.title() else { return };
        if let Some(existing) = self.section_mut(title).entries.iter_mut().find(|entry| same(&entry.name, name)) {
            push_line(existing, line);
            return;
        }
        let mut entry = blank_entry(name, target_cost(bucket));
        entry.groups.push(TftGroup { title: None, lines: vec![line] });
        self.push_entry(bucket, entry, false);
    }

    fn add_nested(&mut self, bucket: Bucket, item: &Li) {
        let name = patch_notes::clean_text(&item.text);
        if name.is_empty() {
            return;
        }
        let target = if bucket == Bucket::Mixed { Bucket::Units(None) } else { bucket };
        let mut groups = Vec::new();
        let mut lines = Vec::new();
        for child in &item.nested {
            if child.nested.is_empty() {
                if let Some(line) = line_of(&child.text) {
                    lines.push(line);
                }
            } else {
                let mut nested = Vec::new();
                for leaf in &child.nested {
                    if leaf.nested.is_empty() {
                        nested.extend(line_of(&leaf.text));
                        continue;
                    }
                    // "Gold Per Kill:" heads its own values one level further down.
                    let head = patch_notes::clean_text(&leaf.text);
                    let head = head.trim_end_matches(':').trim();
                    // A full sentence with sub-points is its own line, not their heading.
                    if head.ends_with(['.', '!', '?']) {
                        nested.extend(line_of(&leaf.text));
                        nested.extend(leaf.nested.iter().filter_map(|deep| line_of(&deep.text)));
                        continue;
                    }
                    for mut line in leaf.nested.iter().filter_map(|deep| line_of(&deep.text)) {
                        match &line.text {
                            Some(text) => line.text = Some(format!("{head}: {text}")),
                            None => line.label = Some(line.label.map_or_else(|| head.to_string(), |label| format!("{head}, {label}"))),
                        }
                        nested.push(line);
                    }
                }
                if !nested.is_empty() {
                    groups.push(TftGroup { title: Some(cap(&patch_notes::clean_text(&child.text), 80)), lines: nested });
                }
            }
        }
        if !lines.is_empty() {
            groups.insert(0, TftGroup { title: None, lines });
        }
        if groups.is_empty() {
            return;
        }
        let mut entry = blank_entry(&name, target_cost(target));
        entry.groups = groups;
        self.push_entry(target, entry, true);
    }

    fn flush_pending(&mut self) {
        if let Some(bucket) = self.bucket {
            if let Some(title) = self.pending_title.take().filter(|_| !self.pending.is_empty()) {
                let mut entry = blank_entry(&title, None);
                entry.editorial = true;
                self.drain_into(&mut entry);
                self.push_entry(bucket, entry, false);
            }
            self.flush_prose(bucket, bucket.title().map_or(0, |title| self.section_len(title)), Vec::new());
        }
        self.pending.clear();
    }

    fn push_entry(&mut self, bucket: Bucket, mut entry: TftEntry, first_wins: bool) {
        let Some(title) = bucket.title() else { return };
        if entry.name.is_empty() || self.section_len(title) >= MAX_ENTRIES {
            return;
        }
        entry.verdict = entry.verdict.or_else(|| self.heading.as_deref().and_then(riot_verdict).map(str::to_string));
        entry.heading = self.heading.clone().filter(|heading| !same(heading, &entry.name));
        let section = self.section_mut(title);
        if first_wins && matches!(title, "Traits" | "Units" | "Augments" | "Items") && section.entries.iter().any(|old| same(&old.name, &entry.name)) {
            return;
        }
        section.entries.push(entry);
    }

    fn section_len(&self, title: &str) -> usize {
        self.sections.iter().find(|section| section.title == title).map(|section| section.entries.len()).unwrap_or(0)
    }

    fn section_mut(&mut self, title: &str) -> &mut TftSection {
        if let Some(index) = self.sections.iter().position(|section| section.title == title) {
            return &mut self.sections[index];
        }
        self.sections.push(TftSection { title: title.to_string(), entries: Vec::new(), paragraphs: Vec::new(), dev_notes: Vec::new() });
        self.sections.last_mut().unwrap()
    }
}

fn target_cost(bucket: Bucket) -> Option<u8> {
    match bucket {
        Bucket::Units(cost) => cost,
        _ => None,
    }
}

fn blank_entry(name: &str, cost: Option<u8>) -> TftEntry {
    let name = cap(&patch_notes::clean_text(name), 80);
    let (name, verdict) = name.rsplit_once(" (").and_then(|(name, suffix)| {
        Some((name.to_string(), riot_verdict(suffix.strip_suffix(')')?)?))
    }).map_or((name, None), |(name, verdict)| (name, Some(verdict.to_string())));
    let prismatic = name.to_ascii_lowercase().contains("prismatic").then_some(true);
    TftEntry { name, context: None, groups: Vec::new(), notes: Vec::new(), cost, prismatic,
        heading: None, verdict, editorial: false, names: Vec::new(), dev_notes: Vec::new() }
}

fn push_line(entry: &mut TftEntry, line: PatchLine) {
    if entry.groups.is_empty() {
        entry.groups.push(TftGroup { title: None, lines: Vec::new() });
    }
    if let Some(group) = entry.groups.last_mut() {
        if group.lines.len() < MAX_LINES {
            group.lines.push(line);
        }
    }
}

fn line_of(text: &str) -> Option<PatchLine> {
    let text = patch_notes::clean_text(text);
    if text.is_empty() {
        return None;
    }
    if let Some((at, arrow)) = outside_quotes(&text, "⇒→➔➜") {
        let left = text[..at].trim();
        let after = text[at + arrow.len_utf8()..].trim();
        let (label, before) = outside_quotes(left, ":").map_or((None, left), |(at, _)| {
            (Some(cap(left[..at].trim(), 100)), left[at + 1..].trim())
        });
        return Some(PatchLine { label, before: Some(cap(before, 300)), after: Some(cap(after, 300)), text: None });
    }
    Some(PatchLine { label: None, before: None, after: None, text: Some(cap_prose(&text)) })
}

fn outside_quotes(text: &str, separators: &str) -> Option<(usize, char)> {
    let mut quote = None;
    let mut previous = ' ';
    for (at, ch) in text.char_indices() {
        if quote == Some(ch) && !(matches!(ch, '\'' | '’') && previous.is_alphanumeric()
            && text[at + ch.len_utf8()..].chars().next().is_some_and(char::is_alphanumeric))
        {
            quote = None;
        } else if quote.is_none() {
            quote = match ch {
                '“' => Some('”'),
                '‘' => Some('’'),
                '"' => Some('"'),
                '\'' if !previous.is_alphanumeric() => Some('\''),
                _ => None,
            };
            if separators.contains(ch) {
                return Some((at, ch));
            }
        }
        previous = ch;
    }
    None
}

fn short_name(text: &str) -> bool {
    text.chars().count() <= 60 && text.chars().next().is_some_and(char::is_uppercase)
        && !text.contains(['.', '!', '?', ':', ',', '→', '⇒', '➜', '➔'])
}

fn name_list_heading(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    let text = text.split_once(':').map_or(text.as_str(), |(_, suffix)| suffix.trim());
    ["returning", "reenabled", "re-enabled", "removed", "disabled", "added", "the following"]
        .iter().any(|prefix| text.starts_with(prefix))
}

fn riot_verdict(text: &str) -> Option<&'static str> {
    let lower = text.trim().trim_end_matches(':').to_ascii_lowercase();
    let label = lower.rsplit_once(':').map_or(lower.as_str(), |(_, label)| label.trim());
    let label = ["unit ", "champion ", "trait ", "item ", "augment ", "units ", "traits ", "items ", "augments "]
        .iter().find_map(|prefix| label.strip_prefix(prefix)).unwrap_or(label);
    match label {
        "buff" | "buffs" => Some("buff"),
        "nerf" | "nerfs" => Some("nerf"),
        _ => None,
    }
}

fn peel_name(label: &str, mixed: bool) -> (String, String) {
    const STOP: &[&str] = &[
        "ad", "ap", "hp", "gold", "chance", "damage", "health", "mana", "shield", "armor", "armour",
        "healing", "regen", "ratio", "duration", "amount", "bonus", "base", "spell", "ability", "proc",
        "drop", "max", "resists", "resist", "stack", "stacks",
    ];
    let words: Vec<&str> = label.split_whitespace().collect();
    if words.is_empty() {
        return (label.to_string(), String::new());
    }
    let stop = |word: &str| {
        let token = word.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '\'').to_ascii_lowercase();
        word.starts_with('(') || token.chars().next().is_some_and(|c| c.is_ascii_digit()) || STOP.contains(&token.as_str())
            || (mixed && (word == "%" || matches!(token.as_str(), "foxfire" | "primary" | "kda" | "total")))
    };
    let second = words.get(1).copied().unwrap_or("");
    let particle = matches!(second.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '\'').to_ascii_lowercase().as_str(), "sin" | "fate" | "mundo" | "yi" | "iv" | "zhao" | "fortune" | "kench" | "sol" | "on" | "of" | "the");
    let mut n = 1;
    if words.len() > 1 && !stop(second) && (words[0].ends_with('.') || particle || second.chars().next().is_some_and(|c| c.is_uppercase())) {
        n = 2;
    }
    // "The Collector (Artifact) Gold Chance" keeps both name words and stops at the parenthesis.
    if n == 2 && words.len() > 2 && words[0].eq_ignore_ascii_case("the") && !stop(words[2]) && !words[2].starts_with('(') {
        n = 3;
    }
    let name = words.iter().take(n.min(words.len())).copied().collect::<Vec<_>>().join(" ");
    let rest = label[name.len()..].trim().to_string();
    (name, rest)
}

fn same(a: &str, b: &str) -> bool {
    alnum(a) == alnum(b) && !alnum(a).is_empty()
}

fn alnum(text: &str) -> String {
    text.chars().filter(|c| c.is_ascii_alphanumeric()).flat_map(|c| c.to_lowercase()).collect()
}

fn is_card(entry: &TftEntry) -> bool {
    !entry.editorial && !entry.groups.is_empty()
}

fn words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).map(str::to_lowercase).collect()
}

/// "Makeshift Armor" also names "Makeshift Armor II".
fn is_named(name: &str, label: &str) -> bool {
    let (name, label) = (words(name), words(label));
    !label.is_empty() && name.strip_prefix(label.as_slice())
        .is_some_and(|rest| rest.iter().all(|word| matches!(word.as_str(), "i" | "ii" | "iii" | "plus")))
}

/// Cards a paragraph is about: the "Name:" or "A and B:" it opens with, otherwise every card it names.
fn about(text: &str, entries: &[TftEntry], mentions: bool) -> Vec<usize> {
    let cards = || entries.iter().enumerate().filter(|(_, entry)| is_card(entry));
    if let Some((label, _)) = text.split_once(':').filter(|(label, _)| label.len() <= 60) {
        let list = label.replace(" and ", ",").replace(" & ", ",");
        let parts: Vec<&str> = std::iter::once(label).chain(list.split(',')).collect();
        let hits: Vec<_> = cards().filter(|(_, entry)| {
            std::iter::once(entry.name.as_str()).chain(entry.groups.iter().filter_map(|group| group.title.as_deref()))
                .any(|name| parts.iter().any(|part| is_named(name, part)))
        }).map(|(index, _)| index).collect();
        if !hits.is_empty() {
            return hits;
        }
    }
    if !mentions {
        return Vec::new();
    }
    let said = words(text);
    cards().filter(|(_, entry)| {
        let name = words(&entry.name);
        !name.is_empty() && said.windows(name.len()).any(|window| window == name)
    }).map(|(index, _)| index).collect()
}

fn has_class(class: &str, wanted: &str) -> bool {
    class.split_whitespace().any(|name| name == wanted)
}

/// Dev note text with one line per block; designer credits are collected, not quoted.
fn quote_text(node: &Node, designers: &mut Vec<String>) -> String {
    match node {
        Node::Text(value) => value.clone(),
        Node::El { class, .. } if has_class(class, "context-designer") => {
            let name = patch_notes::clean_text(&text_in(node));
            if !name.is_empty() {
                designers.push(name);
            }
            String::new()
        }
        Node::El { name, children, .. } => {
            let text: String = children.iter().map(|child| quote_text(child, designers)).collect();
            if matches!(name.as_str(), "p" | "li") { format!("\n{text}\n") } else { text }
        }
    }
}

struct Li {
    text: String,
    nested: Vec<Li>,
}

fn list_items(node: &Node) -> Vec<Li> {
    let Node::El { children, .. } = node else { return Vec::new() };
    children.iter().filter(|child| matches!(child, Node::El { name, .. } if name == "li")).map(li_of).collect()
}

fn li_of(node: &Node) -> Li {
    let Node::El { children, .. } = node else { return Li { text: String::new(), nested: Vec::new() } };
    let mut text = String::new();
    let mut nested = Vec::new();
    for child in children {
        match child {
            Node::Text(value) => text.push_str(value),
            Node::El { name, .. } if name == "ul" || name == "ol" => nested.extend(list_items(child)),
            Node::El { name, .. } if name == "br" => text.push('\n'),
            Node::El { children, .. } => {
                if children.iter().any(|child| matches!(child, Node::El { name, .. } if name == "ul" || name == "ol")) {
                    nested.extend(list_items(&first_list(child)));
                    text.push_str(&text_before_list(child));
                } else {
                    text.push_str(&text_in(child));
                }
            }
        }
    }
    Li { text, nested }
}

fn first_list(node: &Node) -> Node {
    let Node::El { children, .. } = node else { return node.clone() };
    children.iter().find(|child| matches!(child, Node::El { name, .. } if name == "ul" || name == "ol")).cloned().unwrap_or_else(|| node.clone())
}

fn text_before_list(node: &Node) -> String {
    let Node::El { children, .. } = node else { return String::new() };
    let mut text = String::new();
    for child in children {
        if matches!(child, Node::El { name, .. } if name == "ul" || name == "ol") {
            break;
        }
        text.push_str(&text_in(child));
    }
    text
}

fn text_in(node: &Node) -> String {
    match node {
        Node::Text(value) => value.clone(),
        Node::El { name, .. } if name == "ul" || name == "ol" => String::new(),
        Node::El { name, .. } if name == "br" => "\n".into(),
        Node::El { children, .. } => children.iter().map(text_in).collect(),
    }
}

#[derive(Clone)]
enum Node {
    Text(String),
    El { name: String, class: String, children: Vec<Node> },
}

fn parse_nodes(html: &str) -> Vec<Node> {
    let mut stack: Vec<(String, String, Vec<Node>)> = vec![("root".into(), String::new(), Vec::new())];
    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let Some(end) = html[i..].find('>') else { break };
            let tag = &html[i + 1..i + end];
            let closing = tag.starts_with('/');
            let raw_name = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
            let name = raw_name.to_ascii_lowercase();
            let void = matches!(name.as_str(), "br" | "hr" | "img" | "meta" | "source" | "link");
            if closing {
                while stack.len() > 1 {
                    let (open, class, children) = stack.pop().unwrap();
                    let matched = open == name;
                    stack.last_mut().unwrap().2.push(Node::El { name: open, class, children });
                    if matched {
                        break;
                    }
                }
            } else if void {
                if name == "br" {
                    stack.last_mut().unwrap().2.push(Node::Text("\n".into()));
                }
            } else if !name.is_empty() && name != "script" && name != "style" {
                let class = tag.split_once("class=\"").and_then(|(_, rest)| rest.split_once('"')).map_or("", |(class, _)| class);
                stack.push((name, class.to_string(), Vec::new()));
            }
            i += end + 1;
        } else {
            let next = html[i..].find('<').unwrap_or(html.len() - i);
            let text = html[i..i + next].to_string();
            if !text.is_empty() {
                stack.last_mut().unwrap().2.push(Node::Text(text));
            }
            i += next;
        }
    }
    while stack.len() > 1 {
        let (open, class, children) = stack.pop().unwrap();
        stack.last_mut().unwrap().2.push(Node::El { name: open, class, children });
    }
    stack.pop().map(|(_, _, children)| children).unwrap_or_default()
}

fn strip_tags(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn cap(text: &str, max: usize) -> String {
    if text.chars().count() <= max { text.to_string() } else { text.chars().take(max).collect() }
}

/// Prose is cut only between words, and says so.
fn cap_prose(text: &str) -> String {
    if text.chars().count() <= MAX_PROSE {
        return text.to_string();
    }
    let head = cap(text, MAX_PROSE);
    format!("{}…", head.rsplit_once(' ').map_or(head.as_str(), |(head, _)| head).trim_end())
}

#[cfg(test)]
mod tests {

    #[test]
    fn january_mid_patch_update_follows_the_december_masthead() {
        assert_eq!(
            titled_date("January 2", Some("2026-12-16T00:00:00.000Z")).as_deref(),
            Some("2027-01-02T00:00:00.000Z"),
        );
    }

    use super::*;

    #[test]
    fn flat_stat_lists_keep_riot_item_and_augment_names() {
        let mut doc = Doc::default();
        doc.prose_entry("AUGMENTS", "<p>Advanced Loan:&nbsp;</p><ul><li>Gold 22 → 24</li></ul>");
        doc.prose_entry("ITEMS", "<p>Bloodthirster</p><ul><li>AD/AP: 18% → 15%</li><li>Shield HP Ratio: 30% → 25%</li></ul>");
        let augment = &doc.sections[0].entries[0];
        let item = &doc.sections[1].entries[0];
        assert_eq!(augment.name, "Advanced Loan");
        assert_eq!(augment.groups[0].lines[0].after.as_deref(), Some("24"));
        assert_eq!(item.name, "Bloodthirster");
        assert_eq!(item.groups[0].lines.len(), 2);
        assert_eq!(item.groups[0].lines[1].before.as_deref(), Some("30%"));
    }

    #[test]
    fn riot19_splits_base_and_balance_patches() {
        let html = include_str!("../../../tests/fixtures/riot19.html");
        let notes = parse_article(html, "19.1", "https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates/teamfight-tactics-patch-19-1/").unwrap();
        let excluded = ["adap", "shield", "mana", "health", "ap", "ad", "hp", "armor", "gold", "proc", "all", "drop", "max", "healing", "2x", "8", "resists"];
        for section in notes.sections.iter().filter(|s| matches!(s.title.as_str(), "Augments" | "Items")) {
            for entry in &section.entries {
                assert!(!excluded.contains(&alnum(&entry.name).as_str()), "{}: {}", section.title, entry.name);
            }
        }
        fn find<'a>(sections: &'a [TftSection], section: &str, name: &str) -> &'a TftEntry {
            sections.iter().find(|s| s.title == section).unwrap()
                .entries.iter().find(|entry| entry.name == name).unwrap()
        }
        assert_eq!(notes.date.as_deref(), Some("2026-12-01T19:00:00.000Z"));
        let [c, b] = notes.steps.as_slice() else { panic!("Expected two balance patches") };
        assert_eq!((&*c.version, &*c.date), ("19.1C", "2026-12-08T00:00:00.000Z"));
        assert_eq!((&*b.version, &*b.date), ("19.1B", "2026-12-02T00:00:00.000Z"));
        let counts = |sections: &[TftSection]| -> [usize; 5] {
            ["Units", "Traits", "Items", "Augments", "Bugfixes"].map(|title| {
                sections.iter().find(|section| section.title == title).map_or(0, |section| {
                    if title == "Bugfixes" { section.paragraphs.len() } else { section.entries.iter().filter(|entry| !entry.editorial).count() }
                })
            })
        };
        assert_eq!(counts(&c.sections), [14, 4, 2, 2, 10]);
        assert_eq!(counts(&b.sections), [5, 1, 0, 0, 19]);
        assert_eq!(counts(&notes.sections), [0, 0, 29, 13, 67]);
        assert_eq!(find(&b.sections, "Units", "Yone").groups[0].lines.len(), 3);
        assert_eq!(find(&b.sections, "Traits", "Collab").groups[0].lines.len(), 2);
        let lines = &find(&notes.sections, "Items", "Bloodthirster").groups[0].lines;
        assert!(lines.iter().any(|line| line.label.as_deref() == Some("AD/AP")
            && line.before.as_deref() == Some("18%") && line.after.as_deref() == Some("15%")));
        let line = &find(&c.sections, "Items", "Prodigy Emblem").groups[0].lines[0];
        assert_eq!(line.label.as_deref(), Some("Mana Per 1% HP"));
        assert_eq!(line.before.as_deref(), Some("10"));
        assert_eq!(line.after.as_deref(), Some("15"));
        let lines = &find(&notes.sections, "Augments", "Bonus Gifts").groups[0].lines;
        assert!(lines.iter().any(|line| line.after.as_deref() == Some("35%")));
        let unlocks = find(&notes.sections, "Units", "Set Mechanic: Unlockable Champions Core Rules");
        assert!(unlocks.editorial && unlocks.context.as_ref().unwrap().contains("core rules"));
        assert_eq!(unlocks.notes.len(), 8);
        assert_eq!(find(&notes.sections, "Systems", "Carousel").notes.len(), 3);
        assert_eq!(find(&notes.sections, "Systems", "Removed encounters").notes, ["No encounter"]);
        assert_eq!(find(&notes.sections, "Systems", "Item Forge").heading.as_deref(), Some("Adjusted encounters"));
        assert_eq!(find(&notes.sections, "Items", "Returning").names, ["Cappa Juice", "Death’s Defiance"]);
        assert_eq!(find(&notes.sections, "Augments", "The following augments now list the name of the champion granted by its effect").names, ["Caretaker’s Ally", "FOURcing"]);
        assert_eq!(find(&notes.sections, "Items", "Quicksilver").groups[0].lines.len(), 1);
        assert_eq!(find(&notes.sections, "Augments", "Trait Ladder").groups[2].title.as_deref(), Some("13 piece reward"));
        for name in ["Archangel’s Staff", "Radiant Archangel’s Staff"] {
            let line = &find(&notes.sections, "Items", name).groups[0].lines[0];
            assert!(line.label.is_none() && line.before.is_none() && line.after.is_none());
            assert!(line.text.as_ref().unwrap().starts_with("Removed “Combat Start:”"));
        }
        assert!(!serde_json::to_string(&notes.sections).unwrap().contains("TFTips.app"));
    }

    #[test]
    fn keeps_quoted_separators_and_explicit_verdicts() {
        for text in [r#"Removed "A: 1 → 2" from tooltip."#, "Removed ‘Combat Start:’ from tooltip.", "Tooltip: plain prose"] {
            let line = line_of(text).unwrap();
            assert_eq!(line.text.as_deref(), Some(text));
        }
        let line = line_of(r#"Damage against "Stage: 1": 10 → 20"#).unwrap();
        assert_eq!(line.label.as_deref(), Some(r#"Damage against "Stage: 1""#));
        assert_eq!(line.before.as_deref(), Some("10"));
        let mut doc = Doc::default();
        doc.feed("<h2>Items</h2><h3>Nerfs</h3><p>Blue Buff</p><ul><li>Mana: 10 → 5</li></ul>");
        let entry = &doc.sections[0].entries[0];
        assert_eq!(entry.verdict.as_deref(), Some("nerf"));
        assert_eq!(entry.heading.as_deref(), Some("Nerfs"));
    }

    #[test]
    fn named_stat_list_inside_a_formatted_section() {
        let mut doc = Doc::default();
        doc.feed("<div><h2>ITEMS</h2>\n<p>Bloodthirster</p>\n<ul><li>AD/AP: 18% → 15%</li></ul></div>");
        assert_eq!(doc.sections[0].entries[0].name, "Bloodthirster");
    }

    #[test]
    fn listing_keeps_the_first_two_patch_articles() {
        let html = r#"<a href="/en-us/news/game-updates/teamfight-tactics-patch-19-1">19.1</a>
            <a href="/en-us/news/game-updates/teamfight-tactics-patch-18-7">18.7</a>
            <a href="/en-us/news/game-updates/teamfight-tactics-patch-18-6">18.6</a>"#;
        let links = latest_patch_links(html).unwrap();
        assert_eq!(links[0].0, "19.1");
        assert_eq!(links[1].0, "18.7");
        assert_eq!(links[0].1, "teamfight-tactics-patch-19-1");
    }

    #[test]
    fn parses_explicit_patch_letters_and_keeps_repeated_unit_changes_separate() {
        let html = r#"<script id="__NEXT_DATA__" type="application/json">{
            "props":{"pageProps":{"page":{"blades":[
                {"type":"articleMasthead","title":"Teamfight Tactics patch 19.1","publishDate":"2026-12-01T19:00:00.000Z","description":{"body":"<p>Launch.</p>"},"banner":{"url":"https://example.com/a.jpg"}},
                {"type":"patchNotesRichText","richText":{"body":"<blockquote class=\"blockquote context\"><span class=\"context-designer\"><img src=\"https://cmsassets.rgpub.io/sanity/images/designer.png\"> Rodger \"Riot Prism\" Caudill</span></blockquote>"}},
                {"type":"characterChanges","title":"MID-PATCH UPDATES","characters":[{"changes":[
                    {"title":"DECEMBER 8TH (19.1D)","description":{"type":"html","body":"<h2>TRAITS</h2><p>Illbeats: The four-piece is too loud.</p><ul><li>Illbeats<ul><li>4-Piece Enhanced Bonuses: 65% → 50%</li></ul></li><li>K/DA<ul><li>3-Star Level Mana Reduction: 10% → 8%</li></ul></li></ul><h2>2-COST UNITS</h2><p>Seraphine: Easier to hit.</p><ul><li>Seraphine<ul><li>Ability Damage: 30 → 36</li></ul></li></ul><h2>BUG FIXES</h2><ul><li>Vayne no longer keeps a ghost arrow.</li></ul>"}},
                    {"title":"DECEMBER 2ND","description":{"type":"html","body":"<h2>BALANCE CHANGES</h2><ul><li>Seraphine 3-star Ability Damage: 40 → 30</li><li>Collab: Reward value lowered on Stage 3.</li></ul>"}}
                ]}]},
                {"type":"characterChanges","title":"COSMETICS CONVERTED","characters":[{"changes":[{"title":"Old","description":{"body":"<p>Skip me.</p>"}}]}]}
            ]}}}
        }</script>"#;
        let notes = parse_article(html, "19.1", "https://example.com/19-1/").unwrap();
        assert_eq!(notes.date.as_deref(), Some("2026-12-01T19:00:00.000Z"));
        assert_eq!(notes.source.as_ref().unwrap().name, "Rodger \"Riot Prism\" Caudill");
        assert!(notes.source.as_ref().unwrap().avatar.as_ref().unwrap().contains("cmsassets.rgpub.io"));
        let [new, old] = notes.steps.as_slice() else { panic!("Expected two balance patches") };
        assert_eq!(new.version, "19.1D");
        assert_eq!(old.version, "19.1B");
        let traits = new.sections.iter().find(|s| s.title == "Traits").unwrap();
        assert_eq!(traits.entries[0].name, "Illbeats");
        assert_eq!(traits.entries[0].groups[0].lines[0].before.as_deref(), Some("65%"));
        assert_eq!(traits.entries[0].groups[0].lines[0].after.as_deref(), Some("50%"));
        assert!(traits.entries[0].dev_notes[0].text.contains("four-piece"));
        let units = new.sections.iter().find(|s| s.title == "Units").unwrap();
        assert_eq!(units.entries.len(), 1);
        assert_eq!(units.entries[0].cost, Some(2));
        assert_eq!(units.entries[0].groups[0].lines[0].after.as_deref(), Some("36"));
        let old_units = old.sections.iter().find(|s| s.title == "Units").unwrap();
        assert_eq!(old_units.entries[0].groups[0].lines[0].after.as_deref(), Some("30"));
        let bugs = new.sections.iter().find(|s| s.title == "Bugfixes").unwrap();
        assert!(bugs.paragraphs[0].contains("ghost arrow"));
        assert!(notes.sections.iter().all(|s| s.title != "COSMETICS CONVERTED"));
    }

    #[test]
    fn mid_patch_undated_changes_join_the_last_dated_update() {
        let html = r#"<script id="__NEXT_DATA__" type="application/json">{
            "props":{"pageProps":{"page":{"blades":[
                {"type":"articleMasthead","title":"Teamfight Tactics patch 19.2","publishDate":"2026-12-01T19:00:00.000Z","description":{"body":"<p>Launch.</p>"},"banner":{"url":"https://example.com/a.jpg"}},
                {"type":"characterChanges","title":"MID-PATCH UPDATES","characters":[{"changes":[
                    {"title":"DECEMBER 18TH","description":{"type":"html","body":"<p><meta></p><p>Since we won't be patching again until January 6th we wanted to get in one small balance patch to make sure the next couple weeks aren't dominated by our most successful reroll comps.&nbsp;</p>"}},
                    {"title":"2-COST UNITS","description":{"type":"html","body":"<p>While the Jax nerf may not need context with it showing up in most lobbies, the Annie nerf may. Annie is the most over-performing part of the Annie/Ashe/Lulu reroll line, tanking more damage than anyone should tank, especially if they're a little Ionic Spark evil-girly-pop child.&nbsp;</p><p>When supertanks and drain tanks dominate the meta, they severely limit the viability of many comps, as you have to have very high backline damage or very high single-target damage to have a chance, making it harder for AOE front to back carries, or bursty melee carries to find success.</p><ul><li>Annie Shield: 325/375/525 AP → 300/350/475 AP</li><li>Jax Ability Empowered Attack Damage: 200/300/480 AP → 190/285/450 AP</li></ul>"}},
                    {"title":"BUG FIXES","description":{"type":"html","body":"<p>These fixes went live before our balance focused nerfs to 2-cost reroll but we are adding them here for posterity.</p><ul><li>Smeech once again counts R&amp;B towards his unlock condition. This was bugged for the first day of 19.2 but was fixed shortly after.</li><li>Fixed a server crash observed in some situations where Locke fought against Yuumi and Draven during combat.</li><li>Double Up - Invisible untargetable Beach Pop instrument prop spawns on player's board after reinforcing</li></ul>"}}
                ]}]}
            ]}}}
        }</script>"#;
        let notes = parse_article(html, "19.2", "https://example.com/19-2/").unwrap();
        let [step] = notes.steps.as_slice() else { panic!("Expected one mid-patch step") };
        assert_eq!((&*step.version, &*step.date), ("19.2B", "2026-12-18T00:00:00.000Z"));
        assert!(step.sections.iter().all(|section| section.title != "Systems"));
        let units = step.sections.iter().find(|section| section.title == "Units").unwrap();
        assert!(units.dev_notes.iter().any(|note| note.text.contains("Since we won't be patching again until January 6th")));
        let annie = units.entries.iter().find(|entry| entry.name == "Annie").unwrap();
        assert_eq!(annie.cost, Some(2));
        let line = &annie.groups[0].lines[0];
        assert_eq!(line.label.as_deref(), Some("Shield"));
        assert_eq!(line.before.as_deref(), Some("325/375/525 AP"));
        assert_eq!(line.after.as_deref(), Some("300/350/475 AP"));
        let tier = units.entries.iter().find(|entry| entry.editorial).unwrap();
        assert_eq!(tier.cost, Some(2));
        assert!(tier.dev_notes.iter().any(|note| note.text.contains("over-performing")));
        assert!(tier.dev_notes.iter().any(|note| note.text.contains("supertanks")));
        let jax = units.entries.iter().find(|entry| entry.name == "Jax").unwrap();
        assert_eq!(jax.cost, Some(2));
        let line = &jax.groups[0].lines[0];
        assert_eq!(line.label.as_deref(), Some("Ability Empowered Attack Damage"));
        assert_eq!(line.before.as_deref(), Some("200/300/480 AP"));
        assert_eq!(line.after.as_deref(), Some("190/285/450 AP"));
        let bugs = step.sections.iter().find(|section| section.title == "Bugfixes").unwrap();
        assert_eq!(bugs.paragraphs.len(), 3);
        assert!(bugs.paragraphs[0].contains("R&B"));
        assert!(bugs.paragraphs[1].contains("Locke"));
        assert!(bugs.paragraphs[2].contains("Beach Pop"));
    }

    #[test]
    fn mid_patch_date_entry_keeps_bullet_lists_out_of_the_intro() {
        let html = r#"<script id="__NEXT_DATA__" type="application/json">{
            "props":{"pageProps":{"page":{"blades":[
                {"type":"articleMasthead","title":"Teamfight Tactics patch 19.2","publishDate":"2026-12-01T19:00:00.000Z","description":{"body":"<p>Launch.</p>"}},
                {"type":"characterChanges","title":"MID-PATCH UPDATES","characters":[{"changes":[
                    {"title":"DECEMBER 18TH","description":{"type":"html","body":"<p>Intro sentence.</p><ul><li>Reforger Gold: 2 → 3</li></ul>"}}
                ]}]}
            ]}}}
        }</script>"#;
        let notes = parse_article(html, "19.2", "https://example.com/19-2/").unwrap();
        let [step] = notes.steps.as_slice() else { panic!("Expected one mid-patch step") };
        let first = &step.sections[0];
        assert_eq!(first.dev_notes.iter().map(|note| note.text.as_str()).collect::<Vec<_>>(), ["Intro sentence."]);
        let line = step.sections.iter().flat_map(|section| &section.entries).flat_map(|entry| &entry.groups)
            .flat_map(|group| &group.lines).find(|line| line.label.as_deref() == Some("Reforger Gold")).unwrap();
        assert_eq!(line.before.as_deref(), Some("2"));
        assert_eq!(line.after.as_deref(), Some("3"));
    }

    #[test]
    fn mid_patch_blades_do_not_share_an_update() {
        let html = r#"<script id="__NEXT_DATA__" type="application/json">{
            "props":{"pageProps":{"page":{"blades":[
                {"type":"articleMasthead","title":"Teamfight Tactics patch 19.2","publishDate":"2026-12-01T19:00:00.000Z","description":{"body":"<p>Launch.</p>"}},
                {"type":"characterChanges","title":"MID-PATCH UPDATES (19.2B)","characters":[{"changes":[
                    {"title":"DECEMBER 18TH","description":{"type":"html","body":"<p>First blade intro.</p>"}},
                    {"title":"2-COST UNITS","description":{"type":"html","body":"<ul><li>Annie Shield: 325 → 300</li></ul>"}}
                ]}]},
                {"type":"characterChanges","title":"MID-PATCH UPDATES (19.2C)","characters":[{"changes":[
                    {"title":"BUG FIXES","description":{"type":"html","body":"<ul><li>Second blade bug fix.</li></ul>"}}
                ]}]}
            ]}}}
        }</script>"#;
        let notes = parse_article(html, "19.2", "https://example.com/19-2/").unwrap();
        let step_b = notes.steps.iter().find(|step| step.version == "19.2B").unwrap();
        let step_c = notes.steps.iter().find(|step| step.version == "19.2C").unwrap();
        assert_eq!(step_c.date, "2026-12-01T19:00:00.000Z");
        assert!(step_b.sections.iter().any(|section| section.title == "Units"));
        assert!(step_b.sections.iter().find(|section| section.title == "Bugfixes").is_none());
        assert!(step_c.sections.iter().all(|section| section.title == "Bugfixes"));
        assert!(step_c.sections[0].paragraphs.iter().any(|text| text.contains("Second blade bug fix")));
    }

    #[test]
    fn dev_notes_come_from_context_quotes_at_section_and_entry_level() {
        let html = r#"<script id="__NEXT_DATA__" type="application/json">{
            "props":{"pageProps":{"page":{"blades":[
                {"type":"articleMasthead","title":"Teamfight Tactics patch 18.7","publishDate":"2026-11-17T19:00:00.000Z"},
                {"type":"patchNotesRichText","richText":{"body":"<h4>AUGMENTS</h4><blockquote class=\"blockquote context\"><p>A few focused adjustments.</p><span class=\"context-designer\"><img src=\"x.png\"> Riot Prism</span></blockquote><ul><li>Advanced Loan: Gold: 20 → 22</li></ul><h4>UNITS: TIER 4</h4><blockquote class=\"blockquote context\"><p>Aphelios: Dead silent.<br><br>These two need help.</p></blockquote><p>Plain patch text.</p><ul><li>Aphelios<ul><li>Damage: 450 → 500</li></ul></li></ul>"}}
            ]}}}
        }</script>"#;
        let notes = parse_article(html, "18.7", "https://example.com/18-7/").unwrap();
        let augments = notes.sections.iter().find(|s| s.title == "Augments").unwrap();
        assert_eq!(augments.dev_notes, [DevNote { text: "A few focused adjustments.".into(), designer: Some("Riot Prism".into()) }]);
        assert_eq!(augments.entries.len(), 1);
        let units = notes.sections.iter().find(|s| s.title == "Units").unwrap();
        let aphelios = units.entries.iter().find(|entry| entry.name == "Aphelios").unwrap();
        assert_eq!(aphelios.dev_notes, [DevNote { text: "Aphelios: Dead silent.".into(), designer: None }]);
        assert!(aphelios.context.is_none());
        let heading = units.entries.iter().find(|entry| entry.editorial).unwrap();
        assert_eq!(heading.cost, Some(4));
        assert_eq!(heading.dev_notes.iter().map(|note| note.text.as_str()).collect::<Vec<_>>(), ["These two need help.", "Plain patch text."]);
        assert!(heading.notes.is_empty());
    }

    #[test]
    fn tier_headings_and_change_indicator_become_unit_lines() {
        let html = r#"<script id="__NEXT_DATA__" type="application/json">{
            "props":{"pageProps":{"page":{"blades":[
                {"type":"articleMasthead","title":"Teamfight Tactics patch 18.7","publishDate":"2026-11-17T19:00:00.000Z"},
                {"type":"patchNotesRichText","richText":{"body":"<h2>LARGE CHANGES</h2><h4 class=\"change-detail-title\">UNITS: TIER 1</h4><ul><li>Cinderling<ul><li>Spell Damage AD: 310 <span class=\"change-indicator\">⇒</span> 330</li></ul></li></ul><h4 class=\"change-detail-title\">AUGMENTS</h4><p>Prismatic Ticket: A louder capstone.</p><ul><li>Prismatic Ticket<ul><li>Gold: 2 → 4</li></ul></li></ul>"}}
            ]}}}
        }</script>"#;
        let notes = parse_article(html, "18.7", "https://example.com/18-7/").unwrap();
        let units = notes.sections.iter().find(|s| s.title == "Units").unwrap();
        assert_eq!(units.entries[0].name, "Cinderling");
        assert_eq!(units.entries[0].cost, Some(1));
        assert_eq!(units.entries[0].groups[0].lines[0].after.as_deref(), Some("330"));
        let augments = notes.sections.iter().find(|s| s.title == "Augments").unwrap();
        assert_eq!(augments.entries[0].prismatic, Some(true));
    }

    #[test]
    fn tier_paragraphs_land_whole_on_the_units_they_are_about() {
        let mut doc = Doc::default();
        doc.prose_entry("CHAMPIONS: TIER 2", "<p>Ashe and Lulu: The Lulu Ashe relationship is a bit complex. With her bug fix, she now applies 60%.</p>\
            <p>Renata Glasc: Reroll Renata Glasc is largely dependent on Jax. With a bit more damage, maybe this baroness will finesse her way.</p>\
            <p>Do not sleep on Camille this patch.</p><p>Some of these comps needed a hand.</p>\
            <ul><li>Ashe<ul><li>On-Hit effectiveness: 60% → 45%</li></ul></li><li>Camille<ul><li>Ability Damage: 180 → 195</li></ul></li>\
            <li>Jax<ul><li>EDM Laser Damage: 50 → 42</li></ul></li><li>Lulu<ul><li>On-hit damage from Whimsy now properly respects multipliers.</li></ul></li>\
            <li>Renata Glasc<ul><li>Ability Damage: 160 → 175</li></ul></li></ul>");
        doc.finish();
        let entries = &doc.sections[0].entries;
        let notes = |name: &str| entries.iter().find(|entry| entry.name == name).unwrap()
            .dev_notes.iter().map(|note| note.text.as_str()).collect::<Vec<_>>();
        let shared = "Ashe and Lulu: The Lulu Ashe relationship is a bit complex. With her bug fix, she now applies 60%.";
        assert!(notes("Ashe").is_empty() && notes("Lulu").is_empty());
        assert_eq!(notes("Camille"), ["Do not sleep on Camille this patch."]);
        assert!(notes("Jax").is_empty());
        assert!(notes("Renata Glasc")[0].ends_with("maybe this baroness will finesse her way."));
        let tier: Vec<_> = entries.iter().filter(|entry| entry.editorial).collect();
        assert_eq!(tier.len(), 1);
        assert_eq!(tier[0].cost, Some(2));
        assert_eq!(tier[0].dev_notes.iter().map(|note| note.text.as_str()).collect::<Vec<_>>(), [shared, "Some of these comps needed a hand."]);
        assert!(entries.iter().all(|entry| entry.context.is_none() && entry.notes.is_empty()));
    }

    #[test]
    fn a_shared_name_reaches_each_variant_and_unmatched_text_stays_a_section_note() {
        let mut doc = Doc::default();
        doc.prose_entry("AUGMENTS", "<p>Makeshift Armor: This is a Rock buff!</p><p>Cloaks feel bad.</p>\
            <ul><li>Makeshift Armor I<ul><li>Resists: 30 → 35</li></ul></li><li>Makeshift Armor II<ul><li>Resists: 40 → 45</li></ul></li></ul>");
        doc.finish();
        let section = &doc.sections[0];
        assert_eq!(section.entries.len(), 2);
        assert!(section.entries.iter().all(|entry| entry.dev_notes.len() == 1));
        assert_eq!(section.dev_notes[0].text, "Cloaks feel bad.");
    }

    #[test]
    fn long_paragraphs_are_kept_whole_and_never_cut_mid_word() {
        let long = "Lulu had a bug where she was not respecting on-hit effectiveness ratios. ".repeat(10);
        let mut doc = Doc::default();
        doc.prose_entry("CHAMPIONS: TIER 2", &format!("<p>Lulu: {long}</p><ul><li>Lulu<ul><li>Shield: 1 → 2</li></ul></li></ul>"));
        assert_eq!(doc.sections[0].entries[0].dev_notes[0].text, format!("Lulu: {}", long.trim()));
        let capped = cap_prose(&"word ".repeat(MAX_PROSE));
        assert!(capped.ends_with("word…") && capped.chars().count() <= MAX_PROSE + 1);
    }

    #[test]
    fn values_three_lists_deep_keep_their_heading() {
        let mut doc = Doc::default();
        doc.prose_entry("TRAITS", "<ul><li>Illbeats<ul><li>Gold Outputs<ul><li>Gold Chance: 0-18% → 0-24%</li>\
            <li>Gold Per Kill:<ul><li>Stage 4: 2 → 1</li><li>Stage 6+: 3/4/6 → 2</li></ul></li></ul></li></ul></li></ul>");
        let lines = &doc.sections[0].entries[0].groups[0].lines;
        assert_eq!(lines.iter().filter_map(|line| line.label.as_deref()).collect::<Vec<_>>(), ["Gold Chance", "Gold Per Kill, Stage 4", "Gold Per Kill, Stage 6+"]);
        assert_eq!(lines[1].after.as_deref(), Some("1"));

        let mut doc = Doc::default();
        doc.prose_entry("SYSTEMS", "<ul><li>Augments<ul><li>Pandora's Bench<ul><li>Odds now match the pool.:<ul>\
            <li>Empty units can no longer be rolled.</li></ul></li></ul></li></ul></li></ul>");
        let texts = doc.sections[0].entries[0].groups[0].lines.iter().filter_map(|line| line.text.as_deref()).collect::<Vec<_>>();
        assert_eq!(texts, ["Odds now match the pool.:", "Empty units can no longer be rolled."]);
    }
}
