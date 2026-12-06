//! The pro builds list: probuildstats/u.gg matches as cards.

use super::*;

/// Riot public patch label, used only by the pro-build view.
pub(super) fn patch_label(version: &str) -> String {
    let version = version.trim();
    if version.is_empty() {
        "–".to_string()
    } else {
        let normalized = version.replace('_', ".");
        let parts: Vec<_> = normalized.split('.').collect();
        if parts.len() < 2 || parts.iter().any(|part| part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit())) {
            return normalized;
        }
        let major = parts[0].parse::<u32>().unwrap_or(0);
        if (15..=19).contains(&major) {
            format!("{}.{}", major + 10, parts[1])
        } else {
            format!("{}.{}", parts[0], parts[1])
        }
    }
}

/// A short "how long ago" string from millisecond timestamps.
pub(super) fn played_ago(now_ms: i64, at_ms: i64) -> String {
    let seconds = ((now_ms - at_ms).max(0)) / 1000;
    if seconds < 60 {
        "just now".to_string()
    } else if seconds < 3600 {
        format!("{}m ago", seconds / 60)
    } else if seconds < 86_400 {
        format!("{}h ago", seconds / 3600)
    } else {
        format!("{}d ago", seconds / 86_400)
    }
}

pub(super) fn now_ms() -> i64 {
    super::super::provider::now_ms()
}

/// Fewer finished items than this, boots aside, is a remake or early surrender, not a build to copy.
const MIN_CORE_ITEMS: usize = 2;
/// Short cap on the stats prior so suggestions never noticeably delay the pro list.
const STATS_PRIOR_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);
/// Short cap on the pro pool load so stats builds never noticeably wait on u.gg.
const PRO_POOL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

/// Best-effort same-role pro pool for buy-first and boots-timing hints on stats builds.
pub(in crate::runes) async fn stats_pro_pool(
    champion_id: i64,
    position: &str,
) -> Vec<probuilds::ProMatch> {
    if champion_id <= 0 || probuilds::role_arg(position).is_none() {
        return Vec::new();
    }
    let role = position.to_string();
    // Detached: a load slower than the cap still fills the cache for the next call.
    let load = tokio::spawn(async move { mixed_pages(champion_id, &role, 1).await });
    // Buying habits outlive the cache, so older games beat waiting on u.gg.
    let saved = data::saved_pro_builds(champion_id, position, 1..=PRO_API_PAGES_PER_PAGE);
    if !saved.is_empty() {
        return saved;
    }
    tokio::time::timeout(PRO_POOL_TIMEOUT, load)
        .await
        .ok()
        .and_then(Result::ok)
        .and_then(Result::ok)
        .map(|page| page.matches)
        .unwrap_or_default()
}

pub(super) fn pro_build_view(
    matched: &probuilds::ProMatch,
    now: i64,
    catalog: &items::Catalog,
    pool: &[&probuilds::ProMatch],
    stats_slots: &[lolalytics::ItemCandidate],
) -> Option<ProBuildView> {
    let selection = matched.selection()?;
    let built = matched.built_items(catalog);
    // With no completed items `built` is the raw inventory, where potions and starters must not count.
    let finished = catalog.finished();
    let counts = |id: &i64| !catalog.is_boots(*id) && (!matched.completed_items.is_empty() || finished.contains(id));
    if built.iter().filter(|id| counts(id)).count() < MIN_CORE_ITEMS {
        return None;
    }
    let names = &*catalog.names();
    let suggestion = super::super::pro_completion::suggest(matched, pool, stats_slots, catalog)
        .map(|completion| BuildSuggestionView {
            items: item_views(&completion.items, names),
            alternatives: item_views(&completion.alternatives, names),
            similar_games: completion.similar_games,
        });
    let buys = super::super::pro_buys::for_pro_build(matched, &built, pool, catalog);
    let team = if matched.pro_info.current_team.trim().is_empty() {
        matched.current_team.trim()
    } else {
        matched.pro_info.current_team.trim()
    };
    Some(ProBuildView {
        match_id: matched.match_id,
        match_timestamp: matched.match_timestamp,
        opponent_champion_id: matched.opponent_champion_id.filter(|id| *id > 0),
        match_duration: matched.match_duration.filter(|duration| *duration > 0),
        pro_name: matched.display_name().to_string(),
        team: team.to_string(),
        league: matched.pro_league.clone(),
        region: probuilds::region_for_league(&matched.pro_league).to_string(),
        role: matched.calculated_role.clone(),
        role_label: probuilds::role_label(&matched.calculated_role).to_string(),
        win: matched.win,
        played_ago: played_ago(now, matched.match_timestamp),
        patch: patch_label(&matched.version),
        keystone: selection.keystone,
        primary_page_id: selection.primary_page_id,
        secondary_page_id: selection.secondary_page_id,
        primary_runes: selection.primary_runes,
        secondary_runes: selection.secondary_runes,
        shards: selection.shards,
        kills: matched.total_kills,
        deaths: matched.total_deaths,
        assists: matched.total_assists,
        spells: matched
            .summoner_spells
            .iter()
            .copied()
            .filter(|id| *id > 0)
            .take(2)
            .collect(),
        final_items: item_views(&matched.final_items(), names),
        completed_items: item_views(&built, names),
        item_path: matched
            .item_path_groups()
            .into_iter()
            .map(|(minute, items)| ItemPathGroupView {
                minute,
                items: items
                    .into_iter()
                    .map(|(id, count)| ItemStackView {
                        id,
                        name: item_name(names, id),
                        count,
                    })
                    .collect(),
            })
            .collect(),
        skill_order: matched
            .skill_order()
            .into_iter()
            .map(|letter| letter.to_string())
            .collect(),
        otp: probuilds::is_otp(team),
        suggestion,
        buy_first: item_views(&buys.buy_first, names),
        boots_after: buys.boots_after,
    })
}

async fn stats_prior_slots(champion_id: i64, position: &str) -> Vec<lolalytics::ItemCandidate> {
    let Some(lane) = lolalytics::lane(position) else {
        return Vec::new();
    };
    let load = async {
        let names = data::champion_names().await.ok()?;
        let slug = lolalytics::champion_slug(names.get(&champion_id)?)?;
        let overview = super::super::overview::load(
            &slug,
            champion_id,
            Some(lane),
            lolalytics::DEFAULT_TIER,
        )
        .await
        .ok()??;
        Some(overview.value.build?.slots)
    };
    tokio::time::timeout(STATS_PRIOR_TIMEOUT, load)
        .await
        .ok()
        .flatten()
        .unwrap_or_default()
}

pub(super) fn unavailable_pro_builds(champion_id: i64, position: &str, role: &str, page: u32, message: &str) -> ProBuildsView {
    ProBuildsView {
        champion_id,
        position: position.to_string(),
        role: role.to_string(),
        page,
        has_more: false,
        matches: Vec::new(),
        unavailable: true,
        message: Some(message.to_string()),
        stale: false,
        updated_at: None,
    }
}

/// Builds the Pro builds tab for a champion and role. The frontend calls this
/// once when the tab opens and again for each explicit "load more". `is_otp`
/// selects the OTP list instead of the pro list.
pub async fn pro_builds_view(champion_id: i64, position: &str, page: u32, is_otp: bool) -> ProBuildsView {
    let role = probuilds::role_arg(position).unwrap_or("all");
    let page = page.max(1);
    if champion_id <= 0 {
        return ProBuildsView {
            champion_id,
            position: position.to_string(),
            role: role.to_string(),
            page,
            has_more: false,
            matches: Vec::new(),
            unavailable: false,
            message: Some("Pick a champion to load pro builds.".to_string()),
            stale: false,
            updated_at: None,
        };
    }
    let (page_result, stats_slots) = tokio::join!(
        pro_page(champion_id, position, page, is_otp),
        stats_prior_slots(champion_id, position),
    );
    match page_result {
        Ok(ProPage { matches, has_more, stale, fetched_at }) => {
            let now = now_ms();
            if matches.is_empty() {
                return ProBuildsView {
                    champion_id,
                    position: position.to_string(),
                    role: role.to_string(),
                    page,
                    has_more,
                    matches: Vec::new(),
                    unavailable: false,
                    message: None,
                    stale,
                    updated_at: fetched_at,
                };
            }
            // Names come from the client's item catalog; empty when unavailable,
            // in which case each icon falls back to "Item <id>".
            // Mixed page 1 is already cached for Pros page 1 and best-effort otherwise.
            let (catalog, mixed_pool) = tokio::join!(
                items::catalog(),
                mixed_pages(champion_id, position, 1),
            );
            let catalog = catalog.ok().unwrap_or_default();
            let mixed_matches = mixed_pool.map(|found| found.matches).unwrap_or_default();
            let pool: Vec<&probuilds::ProMatch> =
                mixed_matches.iter().chain(matches.iter()).collect();
            let views: Vec<ProBuildView> = matches
                .iter()
                .filter_map(|entry| pro_build_view(entry, now, &catalog, &pool, &stats_slots))
                .collect();
            ProBuildsView {
                champion_id,
                position: position.to_string(),
                role: role.to_string(),
                page,
                has_more,
                matches: views,
                unavailable: false,
                message: None,
                stale,
                updated_at: fetched_at,
            }
        }
        Err(error) => unavailable_pro_builds(
            champion_id,
            position,
            role,
            page,
            error.message(),
        ),
    }
}

/// u.gg API pages read for one "Pros" page. The unfiltered list is mostly
/// one-trick games for some champions (Graves jungle: 2-5 pros per 20 rows),
/// so one API page alone can leave the tab nearly empty.
pub(super) const PRO_API_PAGES_PER_PAGE: u32 = 3;

pub(super) struct ProPage {
    matches: Vec<probuilds::ProMatch>,
    has_more: bool,
    stale: bool,
    fetched_at: Option<i64>,
}

pub(super) fn is_otp_entry(entry: &probuilds::ProMatch) -> bool {
    probuilds::is_otp(&entry.current_team) || probuilds::is_otp(&entry.pro_info.current_team)
}

/// One page of the Pros or OTPs list. u.gg's `isOtp: false` list is every
/// recent game, pros and one-tricks mixed, so "Pros" filters the one-tricks out
/// of it. `isOtp: true` is the one-trick list; when it is empty (u.gg tracks no
/// one-trick for that champion and role) the first page falls back to the
/// one-trick games found in the mixed list.
pub(super) async fn pro_page(champion_id: i64, position: &str, page: u32, is_otp: bool) -> Result<ProPage, super::super::RuneError> {
    if is_otp {
        let sourced = data::pro_builds(champion_id, position, page, true).await?;
        if !sourced.value.is_empty() || page > 1 {
            return Ok(ProPage {
                has_more: sourced.value.len() >= probuilds::PAGE_SIZE,
                matches: sourced.value,
                stale: sourced.stale,
                fetched_at: sourced.fetched_at,
            });
        }
        let mut mixed = mixed_pages(champion_id, position, 1).await?;
        mixed.matches.retain(is_otp_entry);
        mixed.has_more = false;
        return Ok(mixed);
    }
    let mut mixed = mixed_pages(champion_id, position, page).await?;
    mixed.matches.retain(|entry| !is_otp_entry(entry));
    Ok(mixed)
}

/// The mixed (pros and one-tricks) games behind one tab page: up to
/// [`PRO_API_PAGES_PER_PAGE`] API pages, stopping at the end of the list. Only
/// a failure on the first API page is an error; a later one ends the page early.
pub(super) async fn mixed_pages(champion_id: i64, position: &str, page: u32) -> Result<ProPage, super::super::RuneError> {
    let first = (page - 1) * PRO_API_PAGES_PER_PAGE + 1;
    let mut out = ProPage { matches: Vec::new(), has_more: true, stale: false, fetched_at: None };
    // The API pages are independent requests: fetch them together, then read them in order.
    let pages = futures_util::future::join_all(
        (first..first + PRO_API_PAGES_PER_PAGE).map(|api_page| data::pro_builds(champion_id, position, api_page, false)),
    )
    .await;
    for (api_page, result) in (first..).zip(pages) {
        let sourced = match result {
            Ok(sourced) => sourced,
            Err(error) if api_page == first => return Err(error),
            Err(_) => break,
        };
        let full = sourced.value.len() >= probuilds::PAGE_SIZE;
        out.stale |= sourced.stale;
        out.fetched_at = out.fetched_at.or(sourced.fetched_at);
        out.matches.extend(sourced.value);
        if !full {
            out.has_more = false;
            break;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod live_pro_page_check {
    /// Network: Graves jungle's mixed list is mostly one-tricks and Gnar top has
    /// no u.gg one-trick list, so both exercise the filter and the fallback.
    #[tokio::test]
    #[ignore = "network: hits u.gg"]
    async fn pros_exclude_one_tricks_and_otps_fall_back_to_the_mixed_list() {
        for (id, pos) in [(104, "jungle"), (150, "top")] {
            let pros = super::pro_page(id, pos, 1, false).await.unwrap();
            assert!(!pros.matches.is_empty(), "{id} {pos}: no pros");
            assert!(!pros.matches.iter().any(super::is_otp_entry), "{id} {pos}: one-trick in Pros");
            let otps = super::pro_page(id, pos, 1, true).await.unwrap();
            assert!(otps.matches.iter().all(super::is_otp_entry), "{id} {pos}: pro in OTPs");
        }
    }
}
