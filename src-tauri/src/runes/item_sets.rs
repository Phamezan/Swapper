//! Creates champion-specific item sets in the League Client's in-game shop.

use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::items::{self, Catalog};
use super::probuilds::is_trinket;
use super::{KeystoneBuildView, RuneError};

const CURRENT_SUMMONER_PATH: &str = "/lol-summoner/v1/current-summoner";
const ITEM_SETS_PATH: &str = "/lol-item-sets/v1/item-sets";
const MAX_ITEMS: usize = 7;
const MAX_BUY_FIRST: usize = 8;
const MAX_OPTIONS: usize = 7;
const MAX_OPTION_CANDIDATES: usize = 256;
const MAX_TITLE_CHARS: usize = 50;
/// The champion part of a title is clipped to this many characters.
const MAX_CHAMPION_CHARS: usize = 28;
/// Shop block names. The build list is a final inventory in no purchase order;
/// the first three items are one observed combination, the rest are the most
/// common pick per later slot.
const BUY_FIRST_BLOCK: &str = "Buy first";
const BUILD_BLOCK: &str = "Core + Popular Picks";
const BUILD_BLOCK_UNCORED: &str = "Popular Picks";
const SUGGESTED_BLOCK: &str = "Suggested next";
const ALTERNATIVES_BLOCK: &str = "Alternatives";
/// Every item set Swapper creates starts with this, which is how it finds its
/// own sets to replace or clean up without touching the player's.
const TITLE_PREFIX: &str = "Swapper: ";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CurrentSummoner {
    summoner_id: i64,
}

fn clean(value: &str, max_chars: usize) -> String {
    value
        .chars()
        .filter(|character| !character.is_control())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max_chars)
        .collect()
}

fn block(label: &str, items: Vec<Value>) -> Value {
    json!({
        "hideIfSummonerSpell": "",
        "items": items,
        "showIfSummonerSpell": "",
        "type": label
    })
}

fn item_entry(id: i64, count: u32) -> Value {
    json!({ "id": id.to_string(), "count": count })
}

fn item_set_body(
    champion_id: i64,
    champion_name: &str,
    blocks: Vec<Value>,
) -> Result<(String, Value), RuneError> {
    if !(1..=10_000).contains(&champion_id) {
        return Err(RuneError::conflict(
            "Pick a champion first, then import items.",
        ));
    }
    if blocks.is_empty() {
        return Err(RuneError::conflict(
            "This build has no items to import.",
        ));
    }
    let champion_name = clean(champion_name, MAX_CHAMPION_CHARS);
    let champion_name = if champion_name.is_empty() {
        "Champion"
    } else {
        champion_name.as_str()
    };
    let title = clean(
        &format!("{TITLE_PREFIX}{champion_name}"),
        MAX_TITLE_CHARS,
    );
    // POST .../sets takes the item set itself as the body. Wrapping it (for
    // example in {"itemSet": …}) is ignored and League saves a blank
    // "New Item Set" instead.
    let body = json!({
        "associatedChampions": [champion_id],
        "associatedMaps": [],
        "blocks": blocks,
        "map": "any",
        "mode": "any",
        "preferredItemSlots": [],
        "sortrank": 0,
        "startedFrom": "blank",
        "title": title,
        "type": "custom",
        "uid": Uuid::new_v4().to_string()
    });
    Ok((title, body))
}

fn validate_preset_build(build: &KeystoneBuildView) -> Result<(), RuneError> {
    if build.items.is_empty()
        || build.items.len() > MAX_ITEMS
        || build.items.iter().any(|item| item.id <= 0)
    {
        return Err(RuneError::conflict(
            "This build's items look wrong. Pick another build.",
        ));
    }
    if build.starters.len() > MAX_ITEMS
        || build
            .starters
            .iter()
            .any(|item| item.id <= 0 || !(1..=20).contains(&item.count))
    {
        return Err(RuneError::conflict(
            "This build's starting items look wrong. Pick another build.",
        ));
    }
    if build.buy_first.len() > MAX_BUY_FIRST || build.buy_first.iter().any(|item| item.id <= 0) {
        return Err(RuneError::conflict(
            "This build's early items look wrong. Pick another build.",
        ));
    }
    if build.options.len() > MAX_OPTION_CANDIDATES {
        return Err(RuneError::conflict(
            "This build has too many options. Pick another build.",
        ));
    }
    if let Some(suggestion) = &build.suggestion {
        if suggestion.items.len() > MAX_ITEMS || suggestion.items.iter().any(|item| item.id <= 0) {
            return Err(RuneError::conflict(
                "This build's suggested items look wrong. Pick another build.",
            ));
        }
        if suggestion.alternatives.len() > MAX_OPTIONS
            || suggestion.alternatives.iter().any(|item| item.id <= 0)
        {
            return Err(RuneError::conflict(
                "This build's suggested alternatives look wrong. Pick another build.",
            ));
        }
    }
    Ok(())
}

/// Moves boot items together after `boots_after` non-boot items (clamped),
/// leaving the relative order of every other item unchanged.
fn place_boots(ids: Vec<i64>, boots_after: Option<usize>, catalog: Option<&Catalog>) -> Vec<i64> {
    let Some(after) = boots_after else {
        return ids;
    };
    let is_boots = |id: i64| match catalog {
        Some(catalog) if catalog.has_boots() => catalog.is_boots(id),
        _ => items::is_known_boots(id),
    };
    let (boots, non_boots): (Vec<i64>, Vec<i64>) = ids.into_iter().partition(|&id| is_boots(id));
    if boots.is_empty() {
        return non_boots;
    }
    let pos = after.min(non_boots.len());
    let mut ordered = Vec::with_capacity(non_boots.len() + boots.len());
    ordered.extend_from_slice(&non_boots[..pos]);
    ordered.extend_from_slice(&boots);
    ordered.extend_from_slice(&non_boots[pos..]);
    ordered
}

fn alternative_items(
    build: &KeystoneBuildView,
    build_ids: &[i64],
    starter_ids: &[i64],
    suggested_ids: &[i64],
) -> Vec<Value> {
    // LoLalytics reports independent later-slot marginals. Round-robin their
    // highest-support alternatives so one slot cannot crowd out the other
    // two, then keep them all in one block.
    let by_slot: Vec<Vec<&super::view::ItemOptionView>> = (4..=6)
        .map(|slot| {
            let mut candidates: Vec<_> = build
                .options
                .iter()
                .filter(|candidate| candidate.slot == slot && !is_trinket(candidate.id))
                .collect();
            candidates.sort_by(|left, right| right.games.cmp(&left.games));
            candidates
        })
        .collect();
    let mut options: Vec<Value> = Vec::new();
    let mut used = Vec::new();
    let max_rounds = by_slot.iter().map(Vec::len).max().unwrap_or(0);
    'rounds: for index in 0..max_rounds {
        for candidates in &by_slot {
            let Some(option) = candidates.get(index) else {
                continue;
            };
            if option.id <= 0
                || is_trinket(option.id)
                || build_ids.contains(&option.id)
                || starter_ids.contains(&option.id)
                || suggested_ids.contains(&option.id)
                || used.contains(&option.id)
            {
                continue;
            }
            used.push(option.id);
            options.push(item_entry(option.id, 1));
            if options.len() == MAX_OPTIONS {
                break 'rounds;
            }
        }
    }
    if !suggested_ids.is_empty() {
        if let Some(suggestion) = &build.suggestion {
            for alt in &suggestion.alternatives {
                if options.len() == MAX_OPTIONS {
                    break;
                }
                if is_trinket(alt.id)
                    || build_ids.contains(&alt.id)
                    || starter_ids.contains(&alt.id)
                    || suggested_ids.contains(&alt.id)
                    || used.contains(&alt.id)
                {
                    continue;
                }
                used.push(alt.id);
                options.push(item_entry(alt.id, 1));
            }
        }
    }
    options
}

#[cfg(test)]
fn preset_item_set_body(
    champion_id: i64,
    champion_name: &str,
    build: &KeystoneBuildView,
) -> Result<(String, Value), RuneError> {
    preset_item_set_body_with_catalog(champion_id, champion_name, build, None)
}

fn preset_item_set_body_with_catalog(
    champion_id: i64,
    champion_name: &str,
    build: &KeystoneBuildView,
    catalog: Option<&Catalog>,
) -> Result<(String, Value), RuneError> {
    validate_preset_build(build)?;

    let starter_items: Vec<(i64, u32)> = build
        .starters
        .iter()
        .filter(|item| !is_trinket(item.id))
        .map(|item| (item.id, item.count))
        .collect();
    let starter_ids: Vec<i64> = starter_items.iter().map(|(id, _)| *id).collect();

    let mut buy_first_ids: Vec<i64> = Vec::new();
    for item in &build.buy_first {
        if !is_trinket(item.id) && !buy_first_ids.contains(&item.id) {
            buy_first_ids.push(item.id);
        }
    }

    let build_ids: Vec<i64> = build
        .items
        .iter()
        .map(|item| item.id)
        .filter(|id| !is_trinket(*id))
        .collect();
    if build_ids.is_empty() {
        return Err(RuneError::conflict(
            "This build's items look wrong. Pick another build.",
        ));
    }
    let ordered_build_ids = place_boots(build_ids, build.boots_after, catalog);

    // The ability max order rides on the first block's name: the shop has no
    // other place for it, and the set title stays just "Swapper: Champion".
    let skills = build_label(build.skill_priority.as_deref());
    let mut blocks = Vec::with_capacity(5);
    let mut push_block = |label: &str, items: Vec<Value>| {
        let name = if blocks.is_empty() {
            match &skills {
                Some(skills) => format!("{label} · {skills}"),
                None => label.to_string(),
            }
        } else {
            label.to_string()
        };
        blocks.push(block(&name, items));
    };

    if !starter_items.is_empty() {
        push_block(
            "Starter Items",
            starter_items
                .into_iter()
                .map(|(id, count)| item_entry(id, count))
                .collect(),
        );
    }
    if !buy_first_ids.is_empty() {
        push_block(
            BUY_FIRST_BLOCK,
            buy_first_ids
                .into_iter()
                .map(|id| item_entry(id, 1))
                .collect(),
        );
    }
    // `items` is a final inventory, not a purchase order, and only its leading
    // core was observed as one combination (see `KeystoneBuildView::core_len`).
    let build_name = if build.core_len > 0 { BUILD_BLOCK } else { BUILD_BLOCK_UNCORED };
    push_block(
        build_name,
        ordered_build_ids
            .iter()
            .map(|id| item_entry(*id, 1))
            .collect(),
    );

    let mut suggested_ids = Vec::new();
    if let Some(suggestion) = &build.suggestion {
        let mut suggested_items = Vec::new();
        for item in &suggestion.items {
            if is_trinket(item.id)
                || ordered_build_ids.contains(&item.id)
                || suggested_ids.contains(&item.id)
            {
                continue;
            }
            suggested_ids.push(item.id);
            suggested_items.push(item_entry(item.id, 1));
        }
        if !suggested_items.is_empty() {
            push_block(SUGGESTED_BLOCK, suggested_items);
        }
    }

    let options = alternative_items(build, &ordered_build_ids, &starter_ids, &suggested_ids);
    if !options.is_empty() {
        push_block(ALTERNATIVES_BLOCK, options);
    }

    item_set_body(champion_id, champion_name, blocks)
}

/// The ability max order as a block-name suffix ("Max Q > W > E"), when
/// lolalytics reported one.
fn build_label(skill_priority: Option<&str>) -> Option<String> {
    let steps: Vec<String> = skill_priority?
        .trim()
        .chars()
        .map(|ability| ability.to_ascii_uppercase().to_string())
        .collect();
    (!steps.is_empty()).then(|| format!("Max {}", steps.join(" > ")))
}

fn is_swapper_set(set: &Value) -> bool {
    set["title"]
        .as_str()
        .is_some_and(|title| title.starts_with(TITLE_PREFIX))
}

/// The player's item set list as League returned it, normalized so it always
/// has an `itemSets` array. Every other field (accountId, …) is kept as-is.
fn normalized(existing: Value) -> Value {
    let mut existing = if existing.is_object() { existing } else { json!({}) };
    if !existing["itemSets"].is_array() {
        existing["itemSets"] = json!([]);
    }
    existing
}

/// The player's list with `item_set` added and any earlier Swapper set
/// dropped, so imports never pile up. The player's own sets are kept.
fn with_item_set_appended(existing: Value, item_set: Value, now_ms: i64) -> Value {
    let mut updated = normalized(existing);
    let sets = updated["itemSets"].as_array_mut().expect("normalized to an array");
    sets.retain(|set| !is_swapper_set(set));
    sets.push(item_set);
    updated["timestamp"] = json!(now_ms);
    updated
}

/// The player's list without Swapper's sets, or `None` when there were none
/// (so nothing needs writing).
fn without_swapper_item_sets(existing: Value, now_ms: i64) -> Option<Value> {
    let mut updated = normalized(existing);
    let sets = updated["itemSets"].as_array_mut().expect("normalized to an array");
    let before = sets.len();
    sets.retain(|set| !is_swapper_set(set));
    if sets.len() == before {
        return None;
    }
    updated["timestamp"] = json!(now_ms);
    Some(updated)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

async fn item_sets_path(lcu: &super::Lcu) -> Result<String, RuneError> {
    let summoner: CurrentSummoner = super::lcu_get(lcu, CURRENT_SUMMONER_PATH).await?;
    if summoner.summoner_id <= 0 {
        return Err(RuneError::unavailable(
            "League didn't share your player ID. Reopen League and retry.",
        ));
    }
    Ok(format!("{ITEM_SETS_PATH}/{}/sets", summoner.summoner_id))
}

async fn put_item_sets(lcu: &super::Lcu, path: &str, sets: &Value) -> Result<(), RuneError> {
    let response = lcu.send(Method::PUT, path, Some(sets)).await?;
    if response.status().is_success() {
        return Ok(());
    }
    eprintln!("League refused item set: HTTP {}", response.status().as_u16());
    Err(RuneError::conflict("League refused that item set. Try again."))
}

/// Removes the item sets Swapper imported, e.g. once a game ends. The
/// player's own sets are left alone; nothing is written when there are none.
pub async fn remove_imported_sets() -> Result<(), RuneError> {
    let lcu = super::lcu().await?;
    let path = item_sets_path(&lcu).await?;
    let existing: Value = super::lcu_get(&lcu, &path).await?;
    match without_swapper_item_sets(existing, now_ms()) {
        Some(cleaned) => put_item_sets(&lcu, &path, &cleaned).await,
        None => Ok(()),
    }
}

/// Adds one item set to the player's list. League answers POST .../sets with
/// 204 but saves nothing, so Swapper reads the whole list, appends, and PUTs it
/// back — the same thing the client's own item set editor does.
async fn post_item_set(title: String, body: Value) -> Result<String, RuneError> {
    let lcu = super::lcu().await?;
    let path = item_sets_path(&lcu).await?;
    let existing: Value = super::lcu_get(&lcu, &path).await?;
    put_item_sets(&lcu, &path, &with_item_set_appended(existing, body, now_ms())).await?;
    Ok(title)
}

/// Imports a preset build as starter, buy-first, final-inventory and alternatives blocks.
pub async fn import_keystone_build(
    champion_id: i64,
    champion_name: &str,
    build: &KeystoneBuildView,
) -> Result<String, RuneError> {
    validate_preset_build(build)?;
    let catalog = if build.boots_after.is_some() {
        super::items::catalog().await.ok()
    } else {
        None
    };
    let (title, body) =
        preset_item_set_body_with_catalog(champion_id, champion_name, build, catalog.as_deref())?;
    post_item_set(title, body).await
}

#[cfg(test)]
mod tests;
