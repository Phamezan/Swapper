use super::{
    reference::{tier_order, tone},
    versions::Versions,
    *,
};
use crate::tft::items::{item_start_match, usable_items_by_family, ItemFamily};
use crate::tft::model::{CompChange, CompChangeKind};

fn grade(c: &Comp) -> &str {
    c.tier.as_deref().unwrap_or("X")
}

pub(super) fn is_tiered_source(source: Source) -> bool {
    source != Source::Experimental
}

/// Badge text and tone for a comp when shown alongside tiered sources (e.g. merged Explorer Teams or detail header).
pub(super) fn comp_badge_label(c: &Comp) -> Option<(&str, u32)> {
    if c.source == Source::Experimental {
        return Some(("Exp", MUTED));
    }
    c.tier.as_deref().map(|tier| (tier, tone(tier)))
}

fn order_comp_rows<'a>(
    rows: &mut Vec<&'a Comp>,
    provider: Source,
    catalog: Option<&crate::tft::model::Catalog>,
    held: &crate::tft::items::HeldItems,
) {
    let filtering = !held.is_empty() && catalog.is_some();
    if is_tiered_source(provider) {
        if filtering {
            if let Some(catalog) = catalog {
                let mut scored: Vec<(u32, &'a Comp)> = rows
                    .iter()
                    .filter_map(|&c| {
                        item_start_match(c, held, catalog).map(|m| (m.score, c))
                    })
                    .collect();
                scored.sort_by_key(|&(score, c)| {
                    (std::cmp::Reverse(score), tier_order(grade(c)))
                });
                *rows = scored.into_iter().map(|(_, c)| c).collect();
            }
        } else {
            rows.sort_by_key(|c| tier_order(grade(c)));
        }
    } else {
        let cmp_exp = |a: &Comp, b: &Comp| {
            let da = a.found_at.as_deref().filter(|s| !s.is_empty());
            let db = b.found_at.as_deref().filter(|s| !s.is_empty());
            db.cmp(&da).then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
        };
        if filtering {
            if let Some(catalog) = catalog {
                let mut scored: Vec<(u32, &'a Comp)> = rows
                    .iter()
                    .filter_map(|&c| {
                        item_start_match(c, held, catalog).map(|m| (m.score, c))
                    })
                    .collect();
                scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| cmp_exp(a.1, b.1)));
                *rows = scored.into_iter().map(|(_, c)| c).collect();
            }
        } else {
            rows.sort_by(|a, b| cmp_exp(a, b));
        }
    }
}

struct ChangeChip {
    label: String,
    icon: Option<Glyph>,
    color: u32,
}

/// The main carry first, then the units holding the most items.
fn lead_units(c: &Comp) -> Vec<&crate::tft::model::Unit> {
    let mut units: Vec<_> = c.units.iter().collect();
    units.sort_by_key(|u| std::cmp::Reverse((Some(&u.api_name) == c.main_champion.as_ref(), u.items.len())));
    units
}

fn change_chip(change: Option<&CompChange>) -> Option<ChangeChip> {
    let change = change?;
    match change.kind {
        CompChangeKind::New => Some(ChangeChip {
            label: "New".into(),
            icon: None,
            color: GOLD,
        }),
        CompChangeKind::Up | CompChangeKind::Down => {
            let prev = change.prev_tier.as_deref()?.trim().to_ascii_uppercase();
            if prev.is_empty() {
                return None;
            }
            let up = change.kind == CompChangeKind::Up;
            Some(ChangeChip {
                label: prev,
                icon: Some(if up { Glyph::Up } else { Glyph::Down }),
                color: if up { WIN } else { LOSS },
            })
        }
    }
}

const GRID_TOP: i32 = 137;
const FOOTER: i32 = 34;
const PIN_FAILED_W: i32 = 111;
const PIN_FAILED_GAP: i32 = 6;

fn pin_failed_box(width: i32) -> Box2 {
    [width - 13 - PIN_FAILED_W, 96, PIN_FAILED_W, 32]
}

/// `chips_end` is where the overview's filter chips stop, 0 without any.
fn comp_search_box(width: i32, overview: bool, chips_end: i32, pin_failed: bool) -> Box2 {
    let right = width - 13 - if pin_failed { PIN_FAILED_W + PIN_FAILED_GAP } else { 0 };
    let left = if overview && chips_end > 0 { chips_end + 18 } else { 13 };
    [left, if overview { 96 } else { 93 }, (right - left).max(80), 32]
}

fn grid(room: i32) -> (usize, i32) {
    (10, (room / (room / 81).max(1)).min(87))
}

const BIG_COLS: usize = 4;
const SMALL_COLS: usize = 6;
const BIG_H: (i32, i32) = (70, 84);
const SMALL_H: (i32, i32) = (46, 56);

/// Tile heights of the comps overview and how many tier ranks get the big tile.
/// `groups` holds each tier's rank (0 is the best) and comp count. Picks the most detail
/// that fits on one screen; `None` when even the smallest tiles have to scroll.
fn overview_sizes(groups: &[(usize, usize)], room: i32) -> Option<(usize, i32, i32)> {
    [2, 1, 0].into_iter().find_map(|top| {
        let lines = |big: bool| {
            let cols = if big { BIG_COLS } else { SMALL_COLS };
            groups.iter().filter(|(rank, _)| (*rank < top) == big).map(|(_, n)| n.div_ceil(cols)).sum::<usize>() as i32
        };
        let (big, small) = (lines(true), lines(false));
        if big * BIG_H.0 + small * SMALL_H.0 > room {
            return None;
        }
        let natural = big * BIG_H.1 + small * SMALL_H.1;
        let small_h = (SMALL_H.1 * room / natural.max(1)).clamp(SMALL_H.0, SMALL_H.1);
        let big_h = ((room - small * small_h) / big.max(1)).clamp(BIG_H.0, BIG_H.1);
        Some((top, big_h, small_h))
    })
}

/// Short name of how a comp is played. Mirrors `planLabel` in src/full-app/tft/model.ts.
pub(super) fn plan_label(c: &Comp) -> Option<String> {
    let style = c.style.as_deref()?.trim().to_ascii_lowercase();
    let squeezed: String = style.chars().filter(|ch| !ch.is_whitespace() && *ch != '-').collect();
    if squeezed.contains("fast9") {
        return Some("Fast 9".into());
    }
    if squeezed.contains("fast8") {
        return Some("Fast 8".into());
    }
    if style.contains("reroll") {
        let cost = squeezed.find("cost").and_then(|i| squeezed[..i].chars().last()).filter(char::is_ascii_digit);
        return Some(cost.map_or("Reroll".into(), |n| format!("{n}-cost reroll")));
    }
    let mut chars = style.chars();
    chars.next().map(|first| format!("{}{}", first.to_ascii_uppercase(), chars.as_str()))
}

/// Every plan in the list with its comp count: rerolls first, then the fast plans.
fn plans(rows: &[&Comp]) -> Vec<(String, usize)> {
    let mut counts = std::collections::BTreeMap::<(bool, String), usize>::new();
    for label in rows.iter().filter_map(|c| plan_label(c)) {
        *counts.entry((label.starts_with("Fast"), label)).or_default() += 1;
    }
    counts.into_iter().map(|((_, label), n)| (label, n)).collect()
}

// Comp search ranking. One rule for both surfaces; the app's copy is `searchRank` in
// src/full-app/tft/model.ts. Matching ignores case and punctuation. Highest first:
//   1. comp name: a word (or run of words) starting with the query, then any substring;
//   2. trait, weighted by how many of it the board fields (7 Heartsteel beats 1);
//   3. carry: the main champion or a unit holding two or more items;
//   4. any other unit or item.
// Equal relevance falls back to tier, then the list's usual order.
type Relevance = (u8, u32, bool, bool);

fn plain(value: &str) -> String {
    value.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

fn name_relevance(name: &str, query: &str) -> u8 {
    let words: Vec<String> = name.split(|c: char| c.is_whitespace() || c == '-').map(plain).collect();
    if (0..words.len()).any(|i| words[i..].concat().starts_with(query)) {
        2
    } else {
        u8::from(words.concat().contains(query))
    }
}

/// How well `c` answers `query` (already `plain`), or `None` when it does not.
fn relevance(p: &Panel, c: &Comp, query: &str) -> Option<Relevance> {
    let hit = |id: &str| plain(name(p, id)).contains(query);
    let mut counts = std::collections::BTreeMap::<&str, u32>::new();
    if let Some(catalog) = &p.catalog {
        let mut seen = std::collections::BTreeSet::new();
        for u in c.units.iter().filter(|u| seen.insert(u.api_name.as_str())) {
            for (id, n) in catalog.champion_traits.get(&u.api_name).into_iter().flatten() {
                *counts.entry(id).or_default() += u32::from(*n);
            }
            for id in u.items.iter().filter_map(|item| catalog.item_traits.get(item)) {
                *counts.entry(id).or_default() += 1;
            }
        }
    }
    for t in &c.traits {
        let n = counts.entry(&t.api_name).or_default();
        *n = (*n).max(t.count.unwrap_or(1));
    }
    let traits = counts.iter().filter(|(id, _)| hit(id)).map(|(_, &n)| n.max(1)).max().unwrap_or(0);
    let carry = c.units.iter().any(|u| {
        (c.main_champion.as_ref() == Some(&u.api_name) || u.items.len() >= 2) && hit(&u.api_name)
    });
    let other = c.units.iter().any(|u| hit(&u.api_name) || u.items.iter().any(|item| hit(item)));
    let found = (name_relevance(&c.name, query), traits, carry, other);
    (found != (0, 0, false, false)).then_some(found)
}

/// Keeps the comps that answer the search, best first. Returns false, leaving `rows`
/// alone, when nothing is being searched.
fn search_comps(p: &Panel, rows: &mut Vec<&Comp>, tiered: bool) -> bool {
    let query = plain(&p.query);
    if query.is_empty() {
        return false;
    }
    let mut found: Vec<_> = rows.iter().filter_map(|&c| Some((relevance(p, c, &query)?, c))).collect();
    found.sort_by_key(|&(score, c)| (std::cmp::Reverse(score), if tiered { tier_order(grade(c)) } else { 0 }));
    *rows = found.into_iter().map(|(_, c)| c).collect();
    true
}

/// Keeps a selected tier only while the current rows still carry it, mirroring
/// `activeTierFilter` in src/full-app/tft/TftComps.tsx.
fn reconcile_tier<'a>(selected: Option<&'a str>, rows: &[&Comp]) -> Option<&'a str> {
    selected.filter(|tier| rows.iter().any(|c| grade(c) == *tier))
}

impl Panel {
    /// Clears a comp tier filter the current source and search results no longer carry,
    /// mirroring `activeTierFilter` in src/full-app/tft/TftComps.tsx. Returns whether it cleared.
    pub(in super::super) fn reconcile_comp_tier(&mut self) -> bool {
        if self.tab != Tab::Comps || self.tier.is_none() {
            return false;
        }
        let tier = self.tier.clone().unwrap_or_default();
        let provider = self.comp_source.unwrap_or(Source::TftAcademy);
        let tiered = is_tiered_source(provider);
        let present = tiered && {
            let mut rows: Vec<&Comp> = self.comps.iter().filter(|c| c.source == provider).collect();
            order_comp_rows(&mut rows, provider, self.catalog.as_ref(), &self.held_items);
            search_comps(self, &mut rows, tiered);
            Versions::new(&self.comps.iter().filter(|c| c.source == provider).collect::<Vec<_>>()).fold(&mut rows);
            reconcile_tier(Some(tier.as_str()), &rows).is_some()
        };
        if present {
            false
        } else {
            self.tier = None;
            true
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CompRowFitLayout {
    held_icon: Box2,
    arrow: Box2,
    target_icon: Option<Box2>,
    label: Box2,
}

/// Holder label parts for an item opener fit line. Mirrors itemStartNote plus the separate
/// Alt badge in src/full-app/tft/TftStripRow.tsx.
fn item_start_holder(unit: &str, alt: bool) -> (String, Option<&'static str>) {
    (unit.to_owned(), alt.then_some("Alt"))
}

/// Line 3 of a comp list row when an item opener match replaces the lead's item strip.
/// Stays strictly inside `[text_x .. text_x + text_w]` (left of support portraits at x=284)
/// and below `comp_badge` (`y+25..y+43`).
fn comp_row_fit_layout(y: i32, text_x: i32, text_w: i32, indirect: bool) -> CompRowFitLayout {
    let held_icon = [text_x, y + 45, 16, 16];
    let arrow = [text_x + 18, y + 44, 12, 18];
    if indirect {
        let target_icon = [text_x + 32, y + 45, 16, 16];
        let label_x = text_x + 53;
        CompRowFitLayout {
            held_icon,
            arrow,
            target_icon: Some(target_icon),
            label: [label_x, y + 44, (text_x + text_w - label_x).max(0), 18],
        }
    } else {
        let label_x = text_x + 33;
        CompRowFitLayout {
            held_icon,
            arrow,
            target_icon: None,
            label: [label_x, y + 44, (text_x + text_w - label_x).max(0), 18],
        }
    }
}

/// Mirrors `failureCopy` in `src/full-app/tft/model.ts`.
pub(super) fn failure_copy(source_name: &str, kind: Option<crate::tft::FailureKind>) -> String {
    match kind {
        Some(crate::tft::FailureKind::Blocked) => format!("{source_name} blocked the request"),
        Some(crate::tft::FailureKind::RateLimited) => {
            format!("{source_name} is rate-limiting, try again in a minute")
        }
        Some(crate::tft::FailureKind::BadData) => format!("{source_name} sent data we couldn't read"),
        Some(crate::tft::FailureKind::Offline | crate::tft::FailureKind::Server) | None => {
            format!("Can't reach {source_name}")
        }
    }
}

/// Mirrors `dataAge` in `src/full-app/tft/model.ts`.
pub(super) fn data_age(fetched_at: u64) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let minutes = now.saturating_sub(fetched_at) / 60;
    if minutes < 1 {
        "just now".into()
    } else if minutes < 60 {
        format!("{minutes} min ago")
    } else if minutes < 1440 {
        format!("{} h ago", minutes / 60)
    } else {
        format!("{} d ago", minutes / 1440)
    }
}

fn feed_status_note(source_name: &str, meta: Option<super::super::plan::FeedMeta>) -> Option<(String, u32)> {
    let meta = meta?;
    if meta.bundled {
        return Some(("Bundled comps".into(), MUTED));
    }
    if meta.old_set {
        let set_label = meta.set.map(|set| format!("Set {set}, ")).unwrap_or_default();
        return Some((format!("Saved {set_label}{}", data_age(meta.fetched_at)), GOLD));
    }
    if meta.stale {
        return Some((
            format!("{}. Saved {}", failure_copy(source_name, meta.failure), data_age(meta.fetched_at)),
            GOLD,
        ));
    }
    None
}

impl Canvas<'_> {
    pub(super) fn comps(&mut self) -> Result<(), String> {
        let p = self.panel;
        let width = p.width();
        let provider = p.comp_source.unwrap_or(Source::TftAcademy);
        if let Some(id) = &p.comp_detail {
            self.action([10, 50, 30, 30], Glyph::Back, CompDetail(None))?;
            let Some(c) = p.comps.iter().find(|c| &c.id == id) else {
                if p.comp_unavailable(provider) {
                    return self.feed_failed(
                        100,
                        &failure_copy(source(provider), p.comp_failure(provider)),
                        "Retry or choose another source",
                        RetryTarget::Comps(provider),
                    );
                }
                return self.empty(100);
            };
            let mut title_x = 46;
            if let Some((label, color)) = comp_badge_label(c) {
                let w = self.badge([42, 53, 44, 24], label, None, color)?;
                title_x = 42 + w + 6;
            }
            self.text([title_x, 44, (249 - title_x).max(80), 42], &c.name, 16, true, INK, false)?;
            let action = if p.pin_failed { "Retry pin" } else { "Pin to planner" };
            if p.pin.as_ref() == Some(&c.id) && !p.pin_failed {
                self.badge([296, 52, 82, 26], "Pinned", Some(Glyph::Pin), MUTED)?;
            } else {
                self.choice([254, 52, 124, 26], action, Pin(c.id.clone()), true, INK)?;
            }
            let source_comps: Vec<&Comp> = p.comps.iter().filter(|other| other.source == c.source).collect();
            let versions_h = self.version_chips(&c.id, Versions::new(&source_comps).of(&c.id))?;
            let view = p.items_tips_view(c);
            let show_tabs = view.visible;
            if show_tabs {
                self.comp_tabs(88 + versions_h, p.comp_tab)?;
            }
            let mut top = versions_h + if show_tabs { 126 } else { 96 };
            if c.source == Source::LaCasita {
                let detail_note = if let Some(meta) = p.comp_detail_meta.get(id).filter(|m| m.stale) {
                    Some((format!("Board saved {}", data_age(meta.fetched_at)), GOLD))
                } else if p.comp_detail_failure.contains_key(id) {
                    Some(("Board unavailable, roster shown".into(), GOLD))
                } else {
                    None
                };
                if let Some((note, color)) = detail_note {
                    self.label([13, top, width - 26, 18], &note, 12, color, false)?;
                    top += 18;
                }
            }
            if show_tabs && p.comp_tab == super::super::plan::CompTab::Items {
                return self.items_tips(&view, top);
            }
            return self.guide(c, top, true);
        }
        if p.comps.is_empty()
            && (p.comp_loading(provider) || (!p.comps_loaded && !p.comp_failed(provider)))
        {
            let top = (self.height - 404) / 2 + 87;
            self.status_message(top, Miso::Busy, "Loading comps", "Syncing tier lists and boards")?;
            for i in 0..3 {
                let y = self.height - 146 + i * 48;
                self.fill([2, y, width-4, 1], LINE)?;
                self.slab([13,y+9,30,30], 3, 0x15ffffff, None)?;
                self.fill([53,y+13,230-i*17,8], 0x14ffffff)?;
                self.fill([53,y+27,166,8], 0x0dffffff)?;
            }
            return Ok(());
        }
        self.view_switch(p.overview)?;
        self.comp_list(provider, width)
    }

    pub(super) fn view_switch(&mut self, overview: bool) -> Result<(), String> {
        let width = self.panel.width();
        for (i, all) in [false, true].into_iter().enumerate() {
            let x = width - 102 + i as i32 * 30;
            let on = overview == all;
            self.switch_cell([x, 51, 30, 28], Overview(all), on)?;
            let color = if on { INK } else { MUTED };
            if all {
                for j in 0..4 {
                    self.slab(
                        [x + 8 + j % 2 * 9, 57 + j / 2 * 9, 6, 6],
                        1,
                        0,
                        Some(color),
                    )?;
                }
            } else {
                for j in 0..3 {
                    self.fill([x + 7, 59 + j * 5, 2, 2], color)?;
                    self.fill([x + 12, 59 + j * 5, 11, 2], color)?;
                }
            }
        }
        Ok(())
    }

    /// Switches between the versions of the open comp. Returns the height it takes, 0 when
    /// there is only one.
    fn version_chips(&mut self, open: &str, versions: &[&Comp]) -> Result<i32, String> {
        if versions.len() < 2 {
            return Ok(0);
        }
        let (mut x, mut y) = (13, 92);
        for c in versions {
            let w = (self.measure_text(&c.name, 13, true)? + 38).min(400);
            if x > 13 && x + w > 413 {
                x = 13;
                y += 32;
            }
            let b = [x, y, w, 28];
            let on = c.id == open;
            self.slab(b, 4, if on { 0x26ffffff } else { 0x0cffffff }, None)?;
            let hot = self.control(b, CompDetail(Some(c.id.clone())))?;
            self.text([x + 8, y, 16, 28], grade(c), 13, true, tone(grade(c)), true)?;
            self.text([x + 29, y, w - 34, 28], &c.name, 13, true, if on || hot { INK } else { MUTED }, false)?;
            x += w + 6;
        }
        Ok(y + 28 - 86)
    }

    fn item_start_drawer(&mut self, y: i32, width: i32, provider: Source) -> Result<i32, String> {
        let p = self.panel;
        let Some(catalog) = p.catalog.as_ref() else { return Ok(0) };
        let source_comps: Vec<&Comp> = p.comps.iter().filter(|c| c.source == provider).collect();
        let families: Vec<(ItemFamily, Vec<String>)> =
            usable_items_by_family(catalog, &source_comps);
        if families.is_empty() && p.held_items.is_empty() {
            return Ok(0);
        }
        let inner = width - 26;
        let gap = 4;
        let active = families
            .iter()
            .find(|(family, _)| *family == p.item_family)
            .or_else(|| families.first());
        let btn = 28;
        let mut right_x = 13;
        if !families.is_empty() {
            for (i, (family, _)) in families.iter().enumerate() {
                let b = [13 + i as i32 * (btn + gap), y, btn, btn];
                let selected = active.is_some_and(|(cur, _)| cur == family);
                self.icon_toggle(b, family.icon_id(), Family(*family), selected)?;
                right_x = b[0] + b[2];
            }
        }
        if !p.held_items.is_empty() {
            let n = p.held_items.len();
            let label_x = if families.is_empty() { 13 } else { right_x + 10 };
            let label_w = (width - 84 - label_x).max(40);
            self.label([label_x, y + 2, label_w, 24], &format!("Held {n}"), 12, SAGE, false)?;
            self.button([width - 80, y + 2, 67, 24], "Clear", ClearHeld, false)?;
        }
        let cy = y + btn + 6;
        let ids = active.map_or(&[][..], |(_, ids)| ids.as_slice());
        let cols = ((inner + gap) / 40).max(10) as usize;
        let cell = ((inner - gap * (cols as i32 - 1)) / cols as i32).max(24);
        let available_rows = (((self.height - cy - 3 * 68) / (cell + gap)).max(1) as usize).min(4);
        let total_rows = ids.len().div_ceil(cols);
        let limit = total_rows.saturating_sub(available_rows);
        let start = self.panel.item_start_offset.min(limit);
        let visible_rows = total_rows.min(available_rows);
        let region_h = (visible_rows as i32 * (cell + gap) + 4).max(1);
        let _ = self.hit([2, cy, width - 4, region_h], DrawerScroll(limit));
        if limit != 0 {
            let track = self.height - cy - 8;
            let h = (track * available_rows as i32 / total_rows as i32).max(22);
            let thumb_y = cy + (track - h) * start as i32 / limit as i32;
            self.scrollbar = Some(([self.panel.width() - 7, thumb_y, 4, h], limit));
        }
        let skip = start * cols;
        for (i, id) in ids.iter().enumerate().skip(skip).take(visible_rows * cols) {
            let j = i - skip;
            let col = j % cols;
            let row = j / cols;
            let b = [13 + col as i32 * (cell + gap), cy + row as i32 * (cell + gap), cell, cell];
            let on = p.held_items.contains_key(id);
            let hot = self.hit(b, HoldItem(id.clone()));
            self.slab(b, 3, if on { SAGE_FILL } else { RAIL }, Some(if on || hot { SAGE } else { LINE }))?;
            self.icon(inset(b, 4), id)?;
        }
        let rows = visible_rows as i32;
        let height = cy - y + rows * (cell + gap) + 4;
        self.fill([2, y + height - 1, width - 4, 1], LINE)?;
        Ok(height)
    }

    fn comp_list(&mut self, provider: Source, width: i32) -> Result<(), String> {
        let p = self.panel;
        if p.pin_failed {
            self.label(pin_failed_box(width), "Pin failed", 14, 0xffff7d76, true)?;
        }
        self.sources(provider)?;
        let item_btn = [width - 138, 51, 30, 28];
        let active_items = !p.held_items.is_empty();
        let item_hot = self.hit(item_btn, ItemStart(!p.item_start_open));
        let fill = if p.item_start_open {
            SAGE_FILL
        } else if item_hot || active_items {
            0x20ffffff
        } else {
            0
        };
        let edge = if p.item_start_open || active_items || item_hot { SAGE } else { LINE };
        self.slab(item_btn, 2, fill, Some(edge))?;
        self.icon([item_btn[0] + 6, item_btn[1] + 5, 18, 18], "DA_RandomComponent")?;
        if active_items {
            let badge = [item_btn[0] + 18, item_btn[1] + 16, 14, 14];
            self.slab(badge, 7, SAGE, None)?;
            self.text(badge, &p.held_items.len().to_string(), 11, true, RAIL, true)?;
        }
        let tiered = is_tiered_source(provider);
        let item_filtered = !p.held_items.is_empty() && p.catalog.is_some();
        let mut rows: Vec<_> = p.comps.iter().filter(|c| c.source == provider).collect();
        if p.comp_unavailable(provider) {
            return self.feed_failed(
                184,
                &failure_copy(source(provider), p.comp_failure(provider)),
                "Retry or choose another source",
                RetryTarget::Comps(provider),
            );
        }
        let status_note = feed_status_note(source(provider), p.comp_meta(provider));
        if p.comp_loading(provider) && rows.is_empty() {
            return self.label([13, 184, 400, 40], "Loading comps…", 16, MUTED, true);
        }
        let versions = Versions::new(&rows);
        order_comp_rows(&mut rows, provider, p.catalog.as_ref(), &p.held_items);
        // Every tier is on screen in the overview, so its chips pick a plan instead. Sources
        // without plans keep the tier chips.
        let plans = if p.overview { plans(&rows) } else { Vec::new() };
        let plan = p.comp_plan.as_deref().filter(|plan| plans.iter().any(|(label, _)| label == plan));
        // A search is one list in relevance order, so each row carries its own tier.
        let ranked = search_comps(p, &mut rows, tiered);
        versions.fold(&mut rows);
        let chips_end = if !plans.is_empty() {
            self.plan_chips(&plans, plan, &rows, &versions)?
        } else if tiered {
            467
        } else {
            0
        };
        self.search_at(comp_search_box(width, p.overview, chips_end, p.pin_failed))?;
        if tiered && plans.is_empty() {
            // Search first, then reconcile the tier filter against the results, mirroring
            // TftComps.tsx (src/full-app/tft/TftComps.tsx).
            let active = reconcile_tier(p.tier.as_deref(), &rows);
            self.filters(rows.iter().map(|c| grade(c).to_owned()), active)?;
            rows.retain(|c| active.is_none_or(|t| grade(c) == t));
        }
        let mut list_top = if p.overview { GRID_TOP } else if tiered { 168 } else { 134 };
        if !p.overview {
            if let Some((note, color)) = &status_note {
                self.label([13, list_top, width - 26, 20], note, 12, *color, false)?;
                list_top += 20;
            }
        }
        if p.item_start_open {
            list_top += if p.overview { 6 } else { 0 };
            list_top += self.item_start_drawer(list_top, width, provider)?;
        }
        if rows.is_empty() {
            return self.empty(list_top + 16);
        }
        if p.overview {
            if let Some((note, color)) = &status_note {
                self.label([76, 45, (width - 224).max(40), 40], note, 12, *color, false)?;
            }
            let grouped = tiered && !ranked && !item_filtered;
            return self.comp_overview(list_top, &rows, &versions, grouped, tiered, plan, provider == Source::Bamboo);
        } else {
            let footer = if provider == Source::Bamboo { 34 } else { 0 };
            let per = ((self.height - list_top - footer) / 68).max(1) as usize;
            let start = self.scroll_start(list_top, rows.len(), per);
            let mut last = None;
            for (j, c) in rows.iter().skip(start).take(per).enumerate() {
                let y = list_top + j as i32 * 68;
                if tiered {
                    let tier = grade(c);
                    self.tier_edge(y, 68, tier, ranked || last != Some(tier))?;
                    last = Some(tier);
                }
                self.comp_row(c, [2, y, 422, 68], tiered, versions.of(&c.id))?;
            }
            if footer > 0 {
                let foot = self.height - footer;
                self.fill([2, foot, width - 4, 1], LINE)?;
                self.bamboo_credit(13, foot + 6)?;
            }
        }
        Ok(())
    }

    /// Plan chips of the overview, counting the comps in `rows`. Sized for the whole list, so
    /// they hold still while typing a search. Returns where they end.
    fn plan_chips<'a>(&mut self, plans: &[(String, usize)], active: Option<&str>, rows: &[&'a Comp], versions: &Versions<'a>) -> Result<i32, String> {
        let mut x = 13;
        let all = std::iter::once((None, 99)).chain(plans.iter().map(|(label, n)| (Some(label.as_str()), *n)));
        for (plan, n) in all {
            let on = active == plan;
            let label = plan.unwrap_or("All plans");
            let count = rows.iter().filter(|c| plan.is_none_or(|plan| versions.with_plan(c, plan).is_some())).count().to_string();
            let label_w = self.measure_text(label, 13, true)?;
            let count_w = self.measure_text(if n > 9 { "00" } else { "0" }, 13, false)?;
            let w = label_w + count_w + 25;
            self.filter_chip([x, 97, w, 30], "", CompPlan(plan.map(str::to_owned)), None, on)?;
            self.text([x + 10, 97, label_w + 2, 30], label, 13, true, INK, false)?;
            self.text([x + 15 + label_w, 97, count_w + 2, 30], &count, 13, false, MUTED, false)?;
            x += w + 6;
        }
        Ok(x - 6)
    }

    /// All comps on one screen. `grouped` puts them in tier bands; otherwise they keep the
    /// order of `rows` and `tiered` marks each one with its own tier. Comps outside `plan` dim.
    #[allow(clippy::too_many_arguments)]
    fn comp_overview<'a>(
        &mut self, grid_top: i32, rows: &[&'a Comp], versions: &Versions<'a>, grouped: bool, tiered: bool, plan: Option<&str>, credit_footer: bool,
    ) -> Result<(), String> {
        let width = self.panel.width();
        let bands: Vec<&[&Comp]> = if grouped {
            rows.chunk_by(|a, b| grade(a) == grade(b)).collect()
        } else {
            vec![rows]
        };
        let rank = |band: &[&Comp]| if grouped { tier_order(grade(band[0])).saturating_sub(1) } else { 0 };
        let groups: Vec<_> = bands.iter().map(|band| (rank(band), band.len())).collect();
        let credit_h = if credit_footer { FOOTER } else { 0 };
        let full_room = self.height - grid_top - credit_h;
        let fits = overview_sizes(&groups, full_room);
        let foot_h = if fits.is_none() { FOOTER } else { 0 };
        let room = full_room - foot_h;
        let (top, big_h, small_h) = fits.unwrap_or((1, BIG_H.1, SMALL_H.1));

        // Each line is its band, its comps and its height.
        let mut lines: Vec<(usize, &[&Comp], bool, i32)> = Vec::new();
        for (i, band) in bands.iter().enumerate() {
            let big = groups[i].0 < top;
            let (cols, h) = if big { (BIG_COLS, big_h) } else { (SMALL_COLS, small_h) };
            lines.extend(band.chunks(cols).map(|chunk| (i, chunk, big, h)));
        }
        let take = |lines: &mut dyn Iterator<Item = i32>| {
            let mut left = room;
            lines.take_while(|h| { left -= h; left >= 0 }).count()
        };
        let last_page = take(&mut lines.iter().rev().map(|line| line.3)).max(1);
        let skip = self.scroll_start(grid_top, lines.len(), last_page);
        let shown = take(&mut lines[skip..].iter().map(|line| line.3));
        let first: usize = lines[..skip].iter().map(|line| line.1.len()).sum();
        let count: usize = lines[skip..skip + shown].iter().map(|line| line.1.len()).sum();

        let start = if grouped { 53 } else { 13 };
        let room_w = if grouped { width - 55 } else { width - 26 };
        let mut y = grid_top;
        self.fill([2, y, width - 4, 1], LINE)?;
        for band in lines[skip..skip + shown].chunk_by(|a, b| a.0 == b.0) {
            let h: i32 = band.iter().map(|line| line.3).sum();
            if grouped {
                self.tier_band(y, h, grade(band[0].1[0]), bands[band[0].0].len())?;
            }
            for (_, comps, big, line_h) in band {
                let cols = if *big { BIG_COLS } else { SMALL_COLS } as i32;
                let left = |col: i32| start + room_w * col / cols;
                for (col, c) in comps.iter().enumerate() {
                    let col = col as i32;
                    let b = [left(col), y, left(col + 1) - left(col), *line_h];
                    // A plan can belong to another version of this comp. That one takes the tile,
                    // with its own tier when it differs from the band.
                    let found = plan.map_or(Some(*c), |plan| versions.with_plan(c, plan));
                    let shown = found.unwrap_or(*c);
                    let graded = tiered && (!grouped || grade(shown) != grade(c));
                    self.comp_tile(shown, versions.of(&c.id), b, *big, graded, found.is_none())?;
                }
                y += line_h;
            }
        }
        if foot_h > 0 {
            self.range_footer(self.height - foot_h - credit_h, first, count, rows.len())?;
        }
        if credit_footer {
            self.credit_footer()?;
        }
        Ok(())
    }

    fn comp_tile(&mut self, c: &Comp, versions: &[&Comp], b: Box2, big: bool, graded: bool, dim: bool) -> Result<(), String> {
        let [x, y, w, h] = b;
        let hot = self.hit(b, Pin(c.id.clone()));
        let pinned = self.panel.pin.as_ref().is_some_and(|pin| *pin == c.id || versions.iter().any(|v| v.id == *pin));
        self.fill([x, y, 1, h], 0x16ffffff)?;
        self.fill([x, y + h - 1, w, 1], 0x14ffffff)?;
        if hot {
            self.fill([x + 1, y, w - 1, h - 1], 0x14ffffff)?;
        }
        let units = lead_units(c);
        let art = h - if big { 20 } else { 12 };
        if let Some(lead) = units.first() {
            self.cost_slot([x + 8, y + (h - art) / 2, art, art], &lead.api_name)?;
        }
        if graded {
            let tier = grade(c);
            let mark = [x + 5, y + (h - art) / 2 - 3, 16, 16];
            self.slab(mark, 3, tone(tier), None)?;
            self.text(mark, tier, 12, true, RAIL, true)?;
        }
        let tx = x + 8 + art + if big { 11 } else { 9 };
        let extra = versions.len().saturating_sub(1);
        let tw = x + w - tx - if pinned { 16 } else if extra > 0 && !big { 20 } else { 5 };
        let title = c.name.strip_prefix("How to play ").unwrap_or(&c.name);
        let plan = plan_label(c);
        let chip = change_chip(c.change.as_ref());
        // Text paints over the scrim below, so a dimmed tile mutes its own ink.
        let dim = dim && !hot;
        let (ink, plan_ink) = if dim { (0xff6c6c74, 0xff5c5c64) } else { (INK, 0xffd0d0d6) };
        // Held items explain the match instead, like a comp row in the list.
        let fit = self.panel.catalog.as_ref().filter(|_| !self.panel.held_items.is_empty())
            .and_then(|catalog| item_start_match(c, &self.panel.held_items, catalog));
        let has_plan = plan.is_some() || chip.is_some() || (fit.is_some() && !big) || (big && extra > 0);
        let (size, line_h, plan_h, gear) = if big { (15, 18, 18, 22) } else { (13, 15, 16, 0) };
        let mut names = if big { vec![title.to_owned()] } else { self.wrap(title, tw, size)? };
        if names.len() > 2 {
            names = vec![names[0].clone(), names[1..].join(" ")];
        }
        let text_h = names.len() as i32 * line_h + if has_plan { plan_h } else if big { 4 } else { 0 } + if big { gear + 6 } else { 0 };
        let mut ty = y + (h - text_h) / 2;
        for line in &names {
            self.text([tx, ty, tw, line_h], line, size, true, ink, false)?;
            ty += line_h;
        }
        if has_plan {
            let mut left = tx;
            if let Some(fit) = fit.as_ref().filter(|_| !big) {
                self.comp_tile_fit(fit, [tx, ty, tw, plan_h], 15, 12, plan_ink)?;
            } else if let Some(plan) = &plan {
                let plan_w = self.measure_text(plan, 12, false)?.min(tw);
                self.text([left, ty, plan_w + 2, plan_h], plan, 12, false, plan_ink, false)?;
                left += plan_w + 6;
            }
            if let Some(chip) = chip.as_ref().filter(|_| big || fit.is_none()) {
                left += self.badge([left, ty, (tx + tw - left).max(0), 16], &chip.label, chip.icon, if dim { plan_ink } else { chip.color })? + 6;
            }
            if big && extra > 0 {
                self.text([left, ty, (tx + tw - left).max(0), plan_h], &format!("{} versions", extra + 1), 12, false, if dim { plan_ink } else { MUTED }, false)?;
            }
            ty += plan_h;
        } else {
            ty += 4;
        }
        if let Some(fit) = fit.as_ref().filter(|_| big) {
            self.comp_tile_fit(fit, [tx, ty + 5, tw, gear], gear, 14, ink)?;
        } else if big {
            let mut left = tx;
            for id in units.first().into_iter().flat_map(|u| u.items.iter().take(3)) {
                self.icon([left, ty + 5, gear, gear], id)?;
                left += gear + 2;
            }
            left += if left > tx { 8 } else { 0 };
            for u in units.iter().skip(1).take(2) {
                self.cost_slot([left, ty + 2, 26, 26], &u.api_name)?;
                left += 28;
            }
        }
        if dim {
            self.fill([x + 1, y, w - 1, h - 1], 0xc8131316)?;
        }
        if pinned {
            self.glyph([x + w - 16, y + 5, 12, 12], Glyph::Pin, SAGE)?;
        } else if extra > 0 && !big {
            self.text([x + w - 21, y + 4, 18, 15], &format!("+{extra}"), 12, true, if dim { plan_ink } else { MUTED }, true)?;
        }
        Ok(())
    }

    /// Held item, what it builds into and who holds it.
    fn comp_tile_fit(&self, fit: &crate::tft::items::ItemStartMatch, b: Box2, icon: i32, size: i32, ink: u32) -> Result<(), String> {
        let [x, y, w, h] = b;
        let top = y + (h - icon) / 2;
        self.icon([x, top, icon, icon], &fit.item)?;
        let mut left = x + icon + 5;
        if fit.target != fit.item {
            self.text([left, y, 14, h], "→", 12, true, SAGE, true)?;
            self.icon([left + 18, top, icon, icon], &fit.target)?;
            left += 18 + icon + 6;
        }
        let (holder, alt) = item_start_holder(name(self.panel, &fit.unit), fit.alt);
        let holder_w = self.measure_text(&holder, size, false)?.min((x + w - left).max(0));
        self.text([left, y, holder_w + 2, h], &holder, size, false, ink, false)?;
        left += holder_w + 6;
        if let Some(alt) = alt.filter(|_| x + w - left >= 28) {
            self.badge([left, y + (h - 16) / 2, x + w - left, 16], alt, None, GOLD)?;
        }
        Ok(())
    }

    fn tier_band(&self, y: i32, h: i32, tier: &str, count: usize) -> Result<(), String> {
        let width = self.panel.width();
        let color = tone(tier);
        self.fill([2, y, 3, h], color)?;
        self.fill([5, y, 48, h], (color & 0xffffff) | 0x24000000)?;
        self.wash([53, y, width - 55, h], (color & 0xffffff) | 0x0d000000, 0, true)?;
        self.fill([2, y, width - 4, 1], LINE)?;
        let badge = [15, y + h / 2 - 22, 26, 26];
        self.slab(badge, 3, color, None)?;
        self.text(badge, tier, 16, true, RAIL, true)?;
        self.label([5, y + h / 2 + 6, 48, 18], &count.to_string(), 12, MUTED, true)
    }

    fn range_footer(&self, foot: i32, first: usize, shown: usize, total: usize) -> Result<(), String> {
        let width = self.panel.width();
        self.fill([2, foot, width - 4, 1], LINE)?;
        let range = format!("{}–{} of {total}", first + 1, first + shown);
        self.label([15, foot, 300, FOOTER], &range, 12, MUTED, false)?;
        if first + shown < total {
            let more = "Scroll for more ↓";
            let w = self.font()?.width(more, self.px(12)).map_err(|e| e.to_string())? / self.scale;
            self.label([width - 16 - w.ceil() as i32, foot, w.ceil() as i32 + 4, FOOTER], more, 12, MUTED, false)?;
        }
        Ok(())
    }

    fn credit_footer(&mut self) -> Result<(), String> {
        let credit = self.height - FOOTER;
        self.fill([2, credit, self.panel.width() - 4, 1], LINE)?;
        self.bamboo_credit(13, credit + 6)
    }

    pub(super) fn tier_edge(&self, y: i32, h: i32, tier: &str, first: bool) -> Result<(), String> {
        let color = tone(tier);
        self.fill([2, y, 3, h], color)?;
        self.fill([5, y, 32, h], (color & 0xffffff) | 0x18000000)?;
        self.wash([37, y, self.panel.width() - 42, h], (color & 0xffffff) | 0x0d000000, 0, true)?;
        if first {
            let b = [8, y + (h - 26) / 2, 26, 26];
            self.slab(b, 3, color, None)?;
            self.text(b, tier, 17, true, RAIL, true)?;
        }
        Ok(())
    }

    pub(super) fn overview<T>(
        &mut self, rows: &[T], grade: impl Fn(&T) -> &str,
        draw: impl Fn(&mut Self, &T, Box2) -> Result<(), String>,
    ) -> Result<(), String> {
        let width = self.panel.width();
        let groups = || rows.chunk_by(|a, b| grade(a) == grade(b));
        let full_room = self.height - GRID_TOP;
        let (cols, full_pitch) = grid(full_room);
        let lines = groups().map(|g| g.len().div_ceil(cols)).sum::<usize>();
        let foot_h = if lines > (full_room / full_pitch).max(1) as usize { FOOTER } else { 0 };
        let room = full_room - foot_h;
        let pitch = grid(room).1;
        let visible = (room / pitch).max(1) as usize;
        let mut skip = self.scroll_start(GRID_TOP, lines, visible);
        let mut y = GRID_TOP;
        let mut first = 0;
        let mut shown = 0usize;
        let left = |col: usize| 53 + (width - 55) * col as i32 / cols as i32;
        for group in groups() {
            let n = group.len();
            let skipped = (skip * cols).min(n);
            skip -= skipped.div_ceil(cols);
            first += skipped;
            let take = (n - skipped).min(((self.height - foot_h - y) / pitch).max(0) as usize * cols);
            if take == 0 { continue; }
            shown += take;
            let h = take.div_ceil(cols) as i32 * pitch;
            self.tier_band(y, h, grade(&group[0]), n)?;
            for (i, row) in group[skipped..skipped + take].iter().enumerate() {
                let col = i % cols;
                let top = y + (i / cols) as i32 * pitch;
                draw(self, row, [left(col), top, left(col+1)-left(col), pitch])?;
            }
            y += h;
        }
        if foot_h > 0 {
            self.range_footer(self.height - foot_h, first, shown, rows.len())?;
        }
        Ok(())
    }

    pub(super) fn tile(&self, b: Box2, hot: bool, selected: bool, title: &str) -> Result<(), String> {
        let [x, y, w, h] = b;
        self.fill([x, y, 1, h], 0x16ffffff)?;
        self.fill([x, y+h-1, w, 1], 0x14ffffff)?;
        if hot || selected {
            self.slab(b, 1, if selected { 0x26c6e697 } else { 0x10ffffff }, Some(if selected { SAGE } else { LINE }))?;
        }
        let color = INK;
        let lines = self.wrap(title, w - 10, 13)?;
        if let Some(line) = lines.first() {
            self.label([x+4, y+h-34, w-8, 16], line, 13, color, true)?;
            if lines.len() > 1 {
                self.label([x+4, y+h-19, w-8, 16], &lines[1..].join(" "), 13, color, true)?;
            }
        }
        Ok(())
    }

    fn comp_row(&mut self, c: &Comp, b: Box2, tiered: bool, versions: &[&Comp]) -> Result<(), String> {
        let [x, y, w, h] = b;
        let hot = self.hit(b, Pin(c.id.clone()));
        let p = self.panel;
        let pinned = p.pin.as_ref() == Some(&c.id);
        let units = lead_units(c);
        // Exclude the tier rail so hover/pin never paints over the tier letter.
        let highlight_x = if tiered { x + 35 } else { x };
        let highlight = [highlight_x, y, w - (highlight_x - x), h];
        if pinned || hot {
            self.fill(highlight, if hot { HOVER } else { RAISED })?;
        }
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(highlight), &Pin(c.id.clone()))?;
        }
        self.fill([highlight_x, y, w - (highlight_x - x), 1], 0x20ffffff)?;
        let lead_x = if tiered { 41 } else { 13 };
        let text_x = if tiered { 95 } else { 67 };
        let text_w = if tiered { 184 } else { 212 };
        let fit_hit = p
            .catalog
            .as_ref()
            .filter(|_| !p.held_items.is_empty())
            .and_then(|catalog| item_start_match(c, &p.held_items, catalog));
        if let Some(lead) = units.first() {
            self.cost_slot([lead_x, y+12, 44, 44], &lead.api_name)?;
            if fit_hit.is_none() {
                for (j, id) in lead.items.iter().take(3).enumerate() {
                    self.icon([text_x+j as i32*17, y+45, 15, 15], id)?;
                }
            }
        }
        for (j, u) in units.iter().skip(1).take(2).enumerate() {
            self.cost_slot([284 + j as i32*35, y+18, 31, 31], &u.api_name)?;
        }
        let name_color = if pinned { SAGE } else { INK };
        if let Some(chip) = change_chip(c.change.as_ref()) {
            let gap = 6;
            let chip_h = 19;
            let chip_w = self.badge_width(&chip.label, chip.icon, 64, chip_h)?;
            let room = (text_w - chip_w - gap).max(0);
            let width = self.font()?.width(&c.name, self.px(14)).map_err(|e| e.to_string())?;
            let drawn = ((width / self.scale).ceil() as i32).min(room);
            self.text([text_x, y+6, room, 20], &c.name, 14, true, name_color, false)?;
            self.badge([text_x + drawn + gap, y+6, 64, chip_h], &chip.label, chip.icon, chip.color)?;
        } else {
            self.text([text_x, y+6, text_w, 20], &c.name, 14, true, name_color, false)?;
        }
        let badge_w = self.comp_badge([text_x, y+25, text_w, 18], c)?;
        if versions.len() > 1 {
            let label = format!("{} versions", versions.len());
            self.text([text_x + badge_w + 8, y+25, (text_w - badge_w - 8).max(0), 18], &label, 12, false, MUTED, false)?;
        }
        if let Some(hit) = fit_hit {
            let indirect = hit.target != hit.item;
            let fit = comp_row_fit_layout(y, text_x, text_w, indirect);
            self.icon(fit.held_icon, &hit.item)?;
            self.text(fit.arrow, "→", 12, true, SAGE, true)?;
            if let Some(target_box) = fit.target_icon {
                self.icon(target_box, &hit.target)?;
            }
            let unit = name(p, &hit.unit);
            let (holder, alt_tag) = item_start_holder(unit, hit.alt);
            if let Some(tag) = alt_tag {
                let uw = (self.font()?.width(&holder, self.px(12)).map_err(|e| e.to_string())? / self.scale).ceil() as i32;
                let text_w = uw.min(fit.label[2]);
                self.label([fit.label[0], fit.label[1], text_w, fit.label[3]], &holder, 12, INK, false)?;
                let bx = fit.label[0] + text_w + 5;
                let room = fit.label[0] + fit.label[2] - bx;
                if room >= 24 {
                    self.badge([bx, fit.label[1], room, 18], tag, None, GOLD)?;
                }
            } else {
                self.label(fit.label, &holder, 12, INK, false)?;
            }
        }
        if pinned || hot {
            if !pinned { self.glyph([357, y+11, 14, 14], Glyph::Pin, SAGE)?; }
            self.text([if pinned { 353 } else { 360 }, y+5, 59, 26], if pinned { "Pinned" } else { "Pin" }, 12, true, SAGE, true)?;
        }
        self.action([363, y+31, 39, 31], Glyph::Next, CompDetail(Some(c.id.clone())))
    }

    pub(super) fn cost_slot(&self, b: Box2, id: &str) -> Result<(), String> {
        self.icon(b, id)?;
        self.fill([b[0], b[1]+b[3]-2, b[2], 2], self.cost(id))
    }

}

#[test]
fn item_opener_stays_open_in_both_views() {
    let mut p = Panel { tab: Tab::Comps, ..Default::default() };
    p.act(Overview(true), None, false);
    p.act(ItemStart(true), None, false);
    assert!(p.item_start_open && p.overview);
    p.act(Overview(false), None, false);
    assert!(p.item_start_open && !p.overview);
}

#[test]
fn switching_versions_keeps_the_way_back_to_the_list() {
    let mut p = Panel { tab: Tab::Explorer, ..Default::default() };
    p.act(CompDetail(Some("a".into())), None, false);
    p.list_offset = 4;
    p.act(CompDetail(Some("b".into())), None, false);
    assert_eq!((p.comp_detail.as_deref(), p.list_offset), (Some("b"), 4));
    p.act(CompDetail(None), None, false);
    assert!(p.tab == Tab::Explorer && p.comp_detail.is_none());
}

#[test]
fn pin_failed_message_leaves_search_uncovered() {
    for (width, overview, chips_end) in [
        (426, false, 467),
        (426, false, 0),
        (426, true, 0),
        (1160, true, 467),
        (1160, true, 720),
        (1160, true, 0),
    ] {
        let search = comp_search_box(width, overview, chips_end, true);
        let message = pin_failed_box(width);
        assert!(
            search[0] + search[2] + PIN_FAILED_GAP <= message[0],
            "overlap width={width} overview={overview} chips_end={chips_end}: {search:?} {message:?}"
        );
        assert_eq!(message[0] + message[2], width - 13);
        let full = comp_search_box(width, overview, chips_end, false);
        assert_eq!(full[0] + full[2], width - 13);
    }
}

#[test]
fn comp_change_chip_labels_previous_tier() {
    let comp = |change: Option<serde_json::Value>| -> Comp {
        let mut value = serde_json::json!({
            "id": "x", "name": "Test Comp", "tier": "S", "source": "TFTAcademy",
            "source_url": "", "units": []
        });
        if let Some(change) = change {
            value["change"] = change;
        }
        serde_json::from_value(value).unwrap()
    };
    let new = comp(Some(serde_json::json!({"kind": "new", "prev_tier": null, "since": 1})));
    let chip = change_chip(new.change.as_ref()).unwrap();
    assert_eq!(chip.label, "New");
    assert_eq!(chip.icon, None);
    assert_eq!(chip.color, GOLD);

    let up = comp(Some(serde_json::json!({"kind": "up", "prev_tier": "b", "since": 1})));
    let chip = change_chip(up.change.as_ref()).unwrap();
    assert_eq!(chip.label, "B");
    assert_eq!(chip.icon, Some(Glyph::Up));
    assert_eq!(chip.color, WIN);

    let down = comp(Some(serde_json::json!({"kind": "down", "prev_tier": "A", "since": 1})));
    let chip = change_chip(down.change.as_ref()).unwrap();
    assert_eq!(chip.label, "A");
    assert_eq!(chip.icon, Some(Glyph::Down));
    assert_eq!(chip.color, LOSS);

    let plain = comp(None);
    assert!(change_chip(plain.change.as_ref()).is_none());
    let missing = comp(Some(serde_json::json!({"kind": "up", "prev_tier": null, "since": 1})));
    assert!(change_chip(missing.change.as_ref()).is_none());
}

#[test]
fn item_start_holder_keeps_alt_as_a_separate_tag() {
    assert_eq!(item_start_holder("Vayne", false), ("Vayne".into(), None));
    assert_eq!(item_start_holder("Vayne", true), ("Vayne".into(), Some("Alt")));
    assert!(!item_start_holder("Vayne", true).0.contains('·'));
}

#[test]
fn comp_row_fit_layout_stays_clear_of_badge_icons_and_supports() {
    let row_y = 200;
    let badge_bottom = row_y + 25 + 18;
    let row_bottom = row_y + 68;
    let support_left = 284;

    for (tiered, text_x, text_w) in [(true, 95, 184), (false, 67, 212)] {
        for indirect in [false, true] {
            let fit = comp_row_fit_layout(row_y, text_x, text_w, indirect);
            let mut boxes = vec![fit.held_icon, fit.arrow];
            if let Some(target) = fit.target_icon {
                boxes.push(target);
            }
            boxes.push(fit.label);

            // Strictly ordered left-to-right with positive gap and staying clear of support portraits.
            for pair in boxes.windows(2) {
                assert!(
                    pair[0][0] + pair[0][2] < pair[1][0],
                    "overlap tiered={tiered} indirect={indirect}: {pair:?}"
                );
            }
            for b in &boxes {
                assert!(b[0] >= text_x, "left overflow: {b:?}");
                assert!(b[0] + b[2] <= support_left - 5, "collides with support portrait: {b:?}");
                assert!(b[1] >= badge_bottom + 1, "collides with style badge: {b:?}");
                assert!(b[1] + b[3] <= row_bottom - 4, "overflows row bottom: {b:?}");
            }
            assert!(fit.label[2] >= 131, "holder label too narrow: {:?}", fit.label);
        }
    }
}

#[test]
fn experimental_comps_order_flat_newest_first_and_badge_as_exp() {
    assert!(!is_tiered_source(Source::Experimental));
    assert!(is_tiered_source(Source::TftAcademy));

    let mk = |id: &str, name: &str, source: &str, tier: &str, found_at: Option<&str>| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "tier": tier, "source": source,
            "source_url": "", "units": [], "found_at": found_at
        }))
        .unwrap()
    };
    let comps = [
        mk("e1", "Zebra", "experimental", "X", Some("2026-04-10")),
        mk("e2", "Alpha Undated", "experimental", "X", None),
        mk("e3", "Beta Tie", "experimental", "X", Some("2026-04-14")),
        mk("e4", "Alpha Tie", "experimental", "X", Some("2026-04-14")),
        mk("e5", "Newest", "experimental", "X", Some("2026-04-15")),
    ];
    let mut rows: Vec<&Comp> = comps.iter().collect();
    order_comp_rows(&mut rows, Source::Experimental, None, &Default::default());
    let ids: Vec<&str> = rows.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["e5", "e4", "e3", "e1", "e2"]);

    assert_eq!(comp_badge_label(&comps[0]), Some(("Exp", MUTED)));
    let tiered_comp = mk("a1", "Jazz Jhin", "TFTAcademy", "S", None);
    assert_eq!(comp_badge_label(&tiered_comp), Some(("S", tone("S"))));
}

#[test]
fn overview_keeps_captions_readable_and_fits_a_screen_when_it_can() {
    assert_eq!(grid(649), (10, 81));
    for room in [369, 520, 625, 675] {
        assert!((68..=room).contains(&grid(room).1));
    }
    let used = |groups: &[(usize, usize)], (top, big, small): (usize, i32, i32)| {
        groups.iter().map(|&(rank, n)| if rank < top { n.div_ceil(4) as i32 * big } else { n.div_ceil(6) as i32 * small }).sum::<i32>()
    };
    // TFT Academy, then MetaTFT, whose 16 A comps only leave room for a big S tier.
    let academy = [(0, 2), (1, 7), (2, 22), (3, 16), (5, 10)];
    let meta = [(0, 2), (1, 16), (2, 15), (3, 12), (4, 23)];
    for room in [643, 713] {
        let sizes = overview_sizes(&academy, room).unwrap();
        assert_eq!(sizes.0, 2);
        assert!(used(&academy, sizes) <= room);
        let sizes = overview_sizes(&meta, room).unwrap();
        assert_eq!(sizes.0, 1);
        assert!(used(&meta, sizes) <= room);
    }
    assert_eq!(overview_sizes(&[(0, 3)], 643), Some((2, BIG_H.1, SMALL_H.1)));
    assert_eq!(overview_sizes(&[(0, 200)], 643), None);
}

#[test]
fn plans_name_and_count_every_way_to_play() {
    let comp = |style: Option<&str>| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": "x", "name": "Test", "tier": "S", "source": "TFTAcademy", "source_url": "", "units": [], "style": style,
        })).unwrap()
    };
    for (style, label) in [
        ("4-Cost Fast 8", "Fast 8"), ("Fast 9", "Fast 9"), ("3-Cost Reroll", "3-cost reroll"),
        ("Reroll", "Reroll"), ("lvl 6", "Lvl 6"), ("Standard", "Standard"),
    ] {
        assert_eq!(plan_label(&comp(Some(style))).as_deref(), Some(label), "{style}");
    }
    assert_eq!(plan_label(&comp(None)), None);
    let list = [Some("Fast 9"), Some("2-Cost Reroll"), None, Some("4-Cost Fast 8"), Some("1-Cost Reroll"), Some("Fast 8")].map(comp);
    let found = plans(&list.iter().collect::<Vec<_>>());
    let found: Vec<_> = found.iter().map(|(label, n)| (label.as_str(), *n)).collect();
    assert_eq!(found, [("1-cost reroll", 1), ("2-cost reroll", 1), ("Fast 8", 2), ("Fast 9", 1)]);

    let mut p = Panel { tab: Tab::Comps, ..Default::default() };
    p.act(CompPlan(Some("Fast 8".into())), None, false);
    assert_eq!(p.comp_plan.as_deref(), Some("Fast 8"));
    p.act(Provider(Source::MetaTft), None, false);
    assert_eq!(p.comp_plan, None);
}

#[test]
fn search_ranks_name_then_trait_count_then_carry_then_the_rest() {
    let mut p = Panel {
        catalog: Some(
            serde_json::from_value(serde_json::json!({
                "assets": {"set": 19, "augments": {}, "wisps": {},
                    "champions": {"a": {"name": "Aphelios"}, "b": {"name": "Sett"}, "h": {"name": "Heart"}},
                    "items": {"i": {"name": "Heartsteel Blade"}},
                    "traits": {"hs": {"name": "Heartsteel"}}},
                "champion_traits": {"a": {"hs": 1}, "b": {"hs": 1}},
                "trait_breakpoints": {}, "item_traits": {}, "legends": [], "augment_tiers": {}
            }))
            .unwrap(),
        ),
        ..Default::default()
    };
    let comp = |id: &str, name: &str, tier: &str, units: &[(&str, &[&str])], count: u32| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "tier": tier, "source": "La Casita", "source_url": "",
            "units": units.iter().map(|(u, items)| serde_json::json!({"api_name": u, "items": items})).collect::<Vec<_>>(),
            "traits": if count > 0 { serde_json::json!([{"api_name": "hs", "level": 1, "count": count}]) } else { serde_json::json!([]) }
        }))
        .unwrap()
    };
    let comps = [
        comp("item", "Poke", "S+", &[("x", &["i"])], 0),
        comp("one", "Qiyana", "S", &[("a", &[])], 1),
        comp("three", "JAXD", "A", &[("a", &[])], 3),
        comp("seven", "Sett Flex", "B", &[("b", &[])], 7),
        comp("inside", "Superheartsteel", "S+", &[("x", &[])], 0),
        comp("max", "Max Heartsteel", "C", &[("b", &[])], 7),
        comp("none", "Yummi", "S+", &[("x", &[])], 0),
    ];
    let ids = |p: &Panel| {
        let mut rows: Vec<&Comp> = comps.iter().collect();
        search_comps(p, &mut rows, true);
        rows.iter().map(|c| c.id.clone()).collect::<Vec<_>>().join(" ")
    };
    // No search: the list is left exactly as it was.
    assert_eq!(ids(&p), "item one three seven inside max none");
    p.query = "heartsteel".into();
    assert_eq!(ids(&p), "max inside seven three one item");
    // A carry beats a unit that is only on the board.
    p.query = "sett".into();
    assert_eq!(ids(&p), "seven max");
}

#[test]
fn search_reconciles_an_impossible_tier_filter() {
    let mk = |id: &str, name: &str, tier: &str| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "tier": tier, "source": "TFTAcademy",
            "source_url": "", "units": []
        }))
        .unwrap()
    };
    let comps = [mk("s", "Alpha", "S"), mk("a", "Beta", "A")];
    let mut rows: Vec<&Comp> = comps.iter().collect();
    // Searching first leaves only the A-tier comp, so an S-tier selection is cleared
    // and the A match stays visible (desktop activeTierFilter parity).
    let mut p = Panel { query: "beta".into(), ..Default::default() };
    assert!(search_comps(&p, &mut rows, true));
    assert_eq!(rows.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["a"]);
    assert_eq!(reconcile_tier(Some("S"), &rows), None);
    assert_eq!(reconcile_tier(Some("A"), &rows), Some("A"));
    assert_eq!(reconcile_tier(None, &rows), None);

    // Overlay state: searching clears an impossible S selection, and clearing
    // the search does not restore it.
    p.tab = Tab::Comps;
    p.comps = comps.to_vec();
    p.tier = Some("S".into());
    assert!(p.reconcile_comp_tier());
    assert_eq!(p.tier, None);
    p.query.clear();
    assert!(!p.reconcile_comp_tier());
    assert_eq!(p.tier, None);
    // An explicit tier that remains available stays selected.
    p.tier = Some("A".into());
    p.query = "beta".into();
    assert!(!p.reconcile_comp_tier());
    assert_eq!(p.tier.as_deref(), Some("A"));
    // A source whose results lack the tier also clears it.
    p.tier = Some("S".into());
    p.query.clear();
    p.comp_source = Some(Source::Experimental);
    assert!(p.reconcile_comp_tier());
    assert_eq!(p.tier, None);
}

#[test]
fn order_comp_rows_scores_held_items_once_in_both_branches() {
    let catalog: crate::tft::model::Catalog = serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19,
            "champions": {},
            "items": {
                "DA_Component_BFSword": {"name": "B. F. Sword"},
                "DA_Component_RecurveBow": {"name": "Recurve Bow"},
                "DA_InfinityEdge": {"name": "Infinity Edge",
                    "composition": ["DA_Component_BFSword", "DA_Component_RecurveBow"]},
                "DA_GuinsoosRageblade": {"name": "Guinsoo's Rageblade",
                    "composition": ["DA_Component_RecurveBow", "DA_Component_RecurveBow"]}
            },
            "augments": {}, "wisps": {}, "traits": {}
        },
        "champion_traits": {}, "trait_breakpoints": {},
        "item_traits": {}, "augment_tiers": {}, "legends": []
    }))
    .unwrap();
    let held: crate::tft::items::HeldItems = [
        ("DA_Component_BFSword".to_string(), 1),
        ("DA_Component_RecurveBow".to_string(), 1),
    ]
    .into_iter()
    .collect();
    let mk = |id: &str, name: &str, source: &str, tier: &str, found_at: Option<&str>, item: Option<&str>| -> Comp {
        let units: Vec<serde_json::Value> = item
            .into_iter()
            .map(|item| serde_json::json!({"api_name": "Jhin", "items": [item]}))
            .collect();
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "tier": tier, "source": source,
            "source_url": "", "units": units, "found_at": found_at
        }))
        .unwrap()
    };

    let tiered = [
        mk("p2", "Two", "TFTAcademy", "S", None, Some("DA_GuinsoosRageblade")),
        mk("p1", "One", "TFTAcademy", "S", None, Some("DA_InfinityEdge")),
        mk("p3", "Three", "TFTAcademy", "S", None, Some("DA_InfinityEdge")),
        mk("p5", "Five", "TFTAcademy", "A", None, None),
        mk("p4", "Four", "TFTAcademy", "S+", None, Some("DA_GuinsoosRageblade")),
    ];
    let mut rows: Vec<&Comp> = tiered.iter().collect();
    order_comp_rows(&mut rows, Source::TftAcademy, Some(&catalog), &held);
    assert_eq!(
        rows.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
        ["p1", "p3", "p4", "p2"]
    );

    let experimental = [
        mk("e1", "Beta", "experimental", "X", Some("2026-04-14"), Some("DA_InfinityEdge")),
        mk("e2", "Alpha", "experimental", "X", Some("2026-04-14"), Some("DA_InfinityEdge")),
        mk("e3", "Gamma", "experimental", "X", Some("2026-04-14"), Some("DA_GuinsoosRageblade")),
        mk("e4", "Delta", "experimental", "X", Some("2026-04-15"), Some("DA_GuinsoosRageblade")),
        mk("e5", "None", "experimental", "X", Some("2026-04-16"), None),
        mk("e6", "Alpha", "experimental", "X", Some("2026-04-14"), Some("DA_InfinityEdge")),
    ];
    let mut rows: Vec<&Comp> = experimental.iter().collect();
    order_comp_rows(&mut rows, Source::Experimental, Some(&catalog), &held);
    assert_eq!(
        rows.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
        ["e2", "e6", "e1", "e4", "e3"]
    );
}

#[test]
#[ignore]
fn timing_drawer_data_and_comp_order_with_400_items_120_comps() {
    let mut items = serde_json::Map::new();
    for i in 0..20 {
        items.insert(
            format!("DA_Component_C{i:02}"),
            serde_json::json!({"name": format!("Component {i:02}")}),
        );
    }
    let completed: Vec<String> = (0..180).map(|i| format!("DA_Completed_{i:03}")).collect();
    for (i, id) in completed.iter().enumerate() {
        items.insert(
            id.clone(),
            serde_json::json!({
                "name": format!("Completed {i:03}"),
                "composition": [
                    format!("DA_Component_C{:02}", i % 20),
                    format!("DA_Component_C{:02}", (i * 7 + 3) % 20),
                ]
            }),
        );
    }
    for i in 0..200 {
        items.insert(
            format!("DA_Plain_{i:03}"),
            serde_json::json!({"name": format!("Plain {i:03}")}),
        );
    }
    let catalog: crate::tft::model::Catalog = serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19, "champions": {}, "items": items, "augments": {},
            "wisps": {}, "traits": {}
        },
        "champion_traits": {}, "trait_breakpoints": {},
        "item_traits": {}, "augment_tiers": {}, "legends": []
    }))
    .unwrap();
    let comps: Vec<Comp> = (0..120)
        .map(|ci| {
            let units: Vec<serde_json::Value> = (0..9)
                .map(|uj| {
                    let items: Vec<String> = (0..3)
                        .map(|k| completed[(ci * 13 + uj * 3 + k) % completed.len()].clone())
                        .collect();
                    serde_json::json!({"api_name": format!("U{uj}"), "items": items})
                })
                .collect();
            serde_json::from_value(serde_json::json!({
                "id": format!("c{ci}"), "name": format!("Comp {ci}"),
                "tier": (["S", "A", "B"][ci % 3]), "source": "TFTAcademy",
                "source_url": "", "units": units
            }))
            .unwrap()
        })
        .collect();
    let held: crate::tft::items::HeldItems = [
        "DA_Component_C00",
        "DA_Component_C05",
        "DA_Component_C11",
    ]
    .into_iter()
    .map(|id| (id.to_owned(), 1))
    .collect();
    let source_comps: Vec<&Comp> = comps.iter().collect();
    let iterations = 20u32;
    let start = std::time::Instant::now();
    let mut rows_seen = 0usize;
    for _ in 0..iterations {
        let families = usable_items_by_family(&catalog, &source_comps);
        rows_seen += families.iter().map(|(_, ids)| ids.len()).sum::<usize>();
        let mut rows: Vec<&Comp> = comps.iter().collect();
        order_comp_rows(&mut rows, Source::TftAcademy, Some(&catalog), &held);
        rows_seen += rows.len();
    }
    let per_frame = start.elapsed().as_secs_f64() * 1000.0 / f64::from(iterations);
    println!(
        "drawer data + order_comp_rows: {per_frame:.3} ms/frame over {iterations} frames ({rows_seen} rows)"
    );
}
