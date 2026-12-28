use super::*;
use stats::{Edit, Exclusion, Entry, ItemTarget, ItemType, Picker, Rank, SearchHit, SearchKind, Verdict, View};

/// A champion card in the rail: name row, star picker and item count menu, item slots, divider.
const UNIT_CARD_H: i32 = 118;
const LEFT_X: i32 = 10;
const LEFT_W: i32 = 180;
const RIGHT_X: i32 = 196;
const RIGHT_W: i32 = 528;
const SCROLLBAR_X: i32 = RIGHT_X + RIGHT_W - 7;
const HEADER_TOP: i32 = 90;
const HEADER_H: i32 = 42;
const BODY_Y: i32 = HEADER_TOP + HEADER_H + 8;
const LEDGER_ITEM_X: i32 = RIGHT_X + 10;
const LEDGER_ITEM_W: i32 = 145;
const LEDGER_END_X: i32 = RIGHT_X + 468;
const EXCLUDE_X: i32 = RIGHT_X + 474;
const EXPAND_X: i32 = RIGHT_X + 498;

struct FlyoutRow {
    icon: Option<String>,
    label: String,
    action: Action,
    selected: bool,
}

#[derive(Clone, Copy)]
struct LedgerColumn {
    x: i32,
    w: i32,
    title: &'static str,
    sort: stats::SortColumn,
}

// Mirrors COLUMNS in src/full-app/tft/TftExplorerAnswer.tsx. Each heading,
// value and sort target uses the same bounds, including the stacked Frequency cell.
const LEDGER_COLUMNS: [LedgerColumn; 5] = [
    LedgerColumn { x: RIGHT_X + 155, w: 54, title: "Avg place", sort: stats::SortColumn::AvgPlace },
    LedgerColumn { x: RIGHT_X + 209, w: 66, title: "Place change", sort: stats::SortColumn::Change },
    LedgerColumn { x: RIGHT_X + 275, w: 56, title: "Top 4 rate", sort: stats::SortColumn::Top4 },
    LedgerColumn { x: RIGHT_X + 331, w: 55, title: "Win rate", sort: stats::SortColumn::Win },
    LedgerColumn { x: RIGHT_X + 386, w: 82, title: "Frequency", sort: stats::SortColumn::Frequency },
];

pub(super) fn count(n: u64) -> String {
    if n < 1000 {
        n.to_string()
    } else {
        format!("{},{:03}", count(n / 1000), n % 1000)
    }
}

fn games_count(n: u64) -> String {
    match n {
        0..=9_999 => count(n),
        10_000..=999_949 => format!("{:.1}k", n as f64 / 1e3),
        999_950..=999_949_999 => format!("{:.1}M", n as f64 / 1e6),
        _ => format!("{:.1}B", n as f64 / 1e9),
    }
}

#[test]
fn summary_counts_fit_the_games_column() {
    assert_eq!(games_count(852), "852");
    assert_eq!(games_count(164_810), "164.8k");
    assert_eq!(games_count(999_999), "1.0M");
}

/// A champion picked from the search. Without a typed star level, `Edit::AddUnit` picks the
/// champion's most common one.
fn unit_hit_edit(id: &str, stars: Option<u8>, up: bool) -> Edit {
    if up && stars.is_some() {
        Edit::AddUnitRange(id.to_owned(), stars)
    } else {
        Edit::AddUnit(id.to_owned(), stars)
    }
}

#[test]
fn searched_champion_leaves_the_star_level_to_the_common_one() {
    assert_eq!(unit_hit_edit("DA_Jax19", None, false), Edit::AddUnit("DA_Jax19".into(), None));
    assert_eq!(unit_hit_edit("DA_Jax19", Some(1), false), Edit::AddUnit("DA_Jax19".into(), Some(1)));
    assert_eq!(unit_hit_edit("DA_Jax19", Some(2), true), Edit::AddUnitRange("DA_Jax19".into(), Some(2)));
}

fn star_edit(idx: usize, excluded: bool, unit: &stats::UnitTerm, stars: Option<stats::Step>) -> Edit {
    if excluded {
        Edit::RefineUnit(idx, stats::UnitTerm { stars, ..unit.clone() })
    } else {
        Edit::Stars(idx, stars)
    }
}

fn count_edit(idx: usize, excluded: bool, unit: &stats::UnitTerm, counts: &'static [u8]) -> Edit {
    if excluded {
        Edit::RefineUnit(idx, stats::UnitTerm { counts, ..unit.clone() })
    } else {
        Edit::ItemCount(idx, counts)
    }
}

impl Canvas<'_> {
    fn text_width(&self, text: &str, size: i32) -> Result<i32, String> {
        Ok((self.font()?.width(text, self.px(size)).map_err(|e| e.to_string())? / self.scale).ceil() as i32)
    }

    pub(super) fn explorer_header(&mut self) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let width = p.width();
        let mut x = width - 46;
        for (text, edit, visible) in [
            ("Reset", Edit::Reset, !s.question.is_empty()),
            ("Undo", Edit::Undo, !s.history.is_empty()),
        ] {
            if visible {
                x -= 60;
                self.segment([x, 49, 56, 32], text, Explore(edit), false)?;
            }
        }
        Ok(())
    }

    fn rank_crest(&self, b: Box2, rank: Rank, dimmed: bool) -> Result<(), String> {
        let loaded = rank
            .icon_key()
            .filter(|k| self.panel.icons.get(*k).is_some_and(Option::is_some));
        if let Some(key) = loaded {
            self.icon(b, key)?;
            if dimmed {
                self.slab(b, 3, 0x480c0c0f, None)?;
            }
            Ok(())
        } else {
            let tone = if dimmed {
                stats::dim_color(rank.accent())
            } else {
                rank.accent()
            };
            self.glyph(inset(b, 1), Glyph::Crest, tone)
        }
    }

    fn emblem(&self, id: &str) -> bool {
        id.ends_with("_Emblem") || self.panel.catalog.as_ref().is_some_and(|c| c.item_traits.contains_key(id))
    }

    fn item_targets(&mut self, y: i32, emblems_only: bool) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let selected = s.item_target(emblems_only);
        let units = &s.question.units;
        let x = RIGHT_X + 11;
        self.label([x,y,30,28], "On:", 13, MUTED, false)?;
        let units_x = x + 32;
        let space = RIGHT_X + RIGHT_W - 8 - 80 - 8 - units_x;
        let w = (space / units.len().max(1) as i32).clamp(1, 134);
        let any_x = units_x + w * units.len() as i32 + 8;
        for (i, u) in units.iter().enumerate() {
            let b = [units_x + i as i32*w, y, w-5, 28];
            let on = selected == ItemTarget::Unit(i);
            let full = u.items.len() >= stats::MAX_ITEMS;
            let hot = !full && self.hit(b, Explore(Edit::Target(ItemTarget::Unit(i))));
            if on { self.fill([b[0], y + 27, b[2], 2], SAGE)?; }
            let portrait = [b[0]+if w < 90 { (w-25)/2 } else { 5 }, y+4, 20, 20];
            self.icon(portrait, &u.id)?;
            if w >= 90 {
                self.label([b[0]+29,y,w-37,28], name(p, &u.id), 12, if on || hot { SAGE_INK } else { INK }, false)?;
            }
            if full { self.slab(b, 4, 0x99000000, None)?; }
        }
        self.segment([any_x,y,80,28], "Any unit", Explore(Edit::Target(ItemTarget::Any)), selected == ItemTarget::Any)
    }

    fn draw_search_hits(&mut self, x: i32, w: i32, y_start: i32, hits: &[SearchHit], empty_msg: &str) -> Result<(), String> {
        let p = self.panel;
        let q = &p.stats.question;
        if hits.is_empty() {
            return self.label([x, y_start, w, 38], empty_msg, 14, TEXT_3, false);
        }
        let visible = ((self.height - y_start - 6) / 38).max(1) as usize;
        let start = self.scroll_start_at(y_start, hits.len(), visible, x + w - 7);
        let hit_start = self.hits.len();
        let mut y = y_start;
        for hit in hits.iter().skip(start).take(visible) {
            let up = p.query.contains('+');
            let edit = match hit.kind {
                SearchKind::Unit if hit.three_items => Edit::AddUnitThreeItems(hit.id.clone(), hit.at, up),
                SearchKind::Unit => unit_hit_edit(&hit.id, hit.at, up),
                SearchKind::Board(key) => Edit::AddBoard(hit.board_term(key)),
                SearchKind::Trait => Edit::AddTrait(hit.id.clone(), hit.at.map(|at| stats::Step { at, up })),
                SearchKind::Item => p.stats.item_edit(&hit.id, self.emblem(&hit.id)),
                SearchKind::Level if up => Edit::LevelUp(hit.at.unwrap_or(8)),
                SearchKind::Level => Edit::AddLevel(hit.at.unwrap_or(8)),
            };
            let capped = hit.kind == SearchKind::Unit && !q.can_add_unit(&hit.id);
            let hot = !capped && self.hit([x, y, w, 38], Explore(edit));
            if hot || (q.is_empty() && y == y_start && self.hover.is_none() && self.focus.is_none()) {
                self.wash([x,y,w,38], 0x383c986f, 0x091b5939, true)?;
                self.fill([x,y,3,38], SAGE)?;
            }

            let icon_b = [x + 5, y + 5, 28, 28];
            match hit.kind {
                SearchKind::Unit => {
                    self.slab(inset(icon_b, -1), 4, self.cost(&hit.id), None)?;
                    self.icon(icon_b, &hit.id)?;
                }
                SearchKind::Trait => match (hit.at, &p.catalog) {
                    (Some(at), Some(c)) => {
                        self.metal_hex(icon_b, stats::breakpoint_tone(c, &hit.id, at))?;
                        self.icon(inset(icon_b, 6), &hit.id)?;
                    }
                    _ => {
                        self.icon_tinted(inset(icon_b, 2), &hit.id, INK)?;
                    }
                },
                SearchKind::Item => {
                    self.icon(icon_b, &hit.id)?;
                }
                SearchKind::Board(_) => {}
                SearchKind::Level => {
                    self.slab(icon_b, 4, WELL, Some(LINE))?;
                    let text = hit.at.map_or_else(String::new, |at| at.to_string());
                    self.label(icon_b, &text, 13, INK, true)?;
                }
            }
            let color = if hit.kind == SearchKind::Unit {
                self.cost(&hit.id)
            } else {
                INK
            };
            let label = hit.label(up);
            // Art and name already say what a result is, as in the app's explorer search.
            self.text([x + 43, y, w - if capped { 130 } else { 53 }, 38], &label, 14, true, color, false)?;
            if capped { self.label([x + w - 74, y, 64, 38], "5/5 full", 12, GOLD, true)?; }
            y += 38;
        }
        self.picker_hits = Some(PickerHits { start: hit_start, end: self.hits.len(), popup: None });
        Ok(())
    }

    fn explorer_start(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let width = p.width() - 2 * LEFT_X;
        self.search_at([LEFT_X, y, width, 32])?;
        let Some(c) = &p.catalog else { return self.empty(y + 50); };
        let results_y = y + 40;
        if !p.query.trim().is_empty() {
            let hits = stats::search_catalog(c, &p.query);
            return self.draw_search_hits(LEFT_X, width, results_y, &hits, "No matches. Try “board” for more filters.");
        }
        let space = self.height - results_y;
        if space >= 140 {
            let top = results_y + (space - 132) / 2;
            self.miso(top, Miso::Sit)?;
            self.label([LEFT_X, top + 110, width, 22], "Type a unit, trait, item or level to query placement deltas", 12, MUTED, true)?;
        }
        Ok(())
    }

    pub(super) fn item_picker(&mut self, mut y: i32) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let planner = p.item_slot.is_some();
        let Some(c) = &p.catalog else { return self.empty(y) };
        // Mirrors the app's ItemPicker search, aliases included (`searchTerms` in explorerQuery.ts).
        if !planner && s.item_use_loading() && p.query.trim().is_empty() {
            return self.label([RIGHT_X, y, RIGHT_W, 40], "Loading items", 14, MUTED, false);
        }
        // Most used on this champion first, like ItemPicker in src/full-app/tft/TftExplorerQuestion.tsx.
        let nothing = Default::default();
        let used = if planner { &nothing } else { &s.item_use };
        let list = stats::picker_items(c, &p.query, used);
        let only_emblems = !list.is_empty() && list.iter().all(|id| self.emblem(id));
        let excluded = if let Some(Picker::ExcludedItem(i)) = s.picker { Some(i) } else { None };
        if !planner && excluded.is_none() {
            self.item_targets(y, only_emblems)?;
            y += 34;
        }
        let (x, w) = if planner {
            (LEFT_X, p.width() - 2 * LEFT_X)
        } else {
            (RIGHT_X, RIGHT_W)
        };
        if list.is_empty() {
            return self.label([x, y, w, 40], "No matches", 14, MUTED, false);
        }
        let (games_x, change_x) = (x + w - 262, x + w - 186);
        if !used.is_empty() {
            self.label([games_x, y, 66, 22], "Games", 12, MUTED, true)?;
            self.label([change_x, y, 94, 22], "Place change", 12, MUTED, true)?;
            y += 24;
        }
        let visible = ((self.height - y - 6) / 38).max(1) as usize;
        let start = self.scroll_start_at(y, list.len(), visible, x + w - 7);
        let hit_start = self.hits.len();
        for id in list.iter().map(String::as_str).skip(start).take(visible) {
            if self.hit(
                [x, y, w, 38],
                if planner { Equip(Some(id.to_owned())) }
                else if let Some(i) = excluded {
                    let Some(Exclusion::Unit(unit)) = s.question.exclusions.get(i) else { return Ok(()) };
                    let mut next = unit.clone();
                    next.hold(id.to_owned());
                    Explore(Edit::RefineUnit(i, next))
                } else { Explore(s.item_edit(id, self.emblem(id))) },
            ) {
                self.pane([x, y, w, 38], 4, HOVER, None)?;
            }
            self.icon([x + 2, y + 5, 28, 28], id)?;
            let name_w = if used.is_empty() { w - 132 } else { w - 310 };
            self.label([x + 40, y, name_w, 38], name(p, id), 14, INK, false)?;
            if let Some(item) = used.get(id) {
                self.label([games_x, y, 66, 38], &games_count(item.games), 14, INK, true)?;
                if let Some(change) = item.change {
                    let ink = if change < -0.005 { WIN } else if change > 0.005 { LOSS } else { MUTED };
                    self.label([change_x, y, 94, 38], &format!("{change:+.2}"), 14, ink, true)?;
                }
            }
            if !planner && excluded.is_none() && !only_emblems && s.item_target(false) != s.item_target(self.emblem(id)) {
                self.label([x + w - 80, y, 76, 38], "Any unit", 12, SAGE_INK, true)?;
            }
            y += 38;
        }
        self.picker_hits = Some(PickerHits { start: hit_start, end: self.hits.len(), popup: None });
        Ok(())
    }

    /// One of the two menus on a champion card. Returns the ink for its value.
    fn card_menu(&mut self, b: Box2, picker: Picker) -> Result<u32, String> {
        let open = self.panel.stats.picker.as_ref() == Some(&picker);
        let hot = self.hit(b, Explore(Edit::Pick(picker)));
        self.pane(b, 4, if hot || open { HOVER } else { WELL }, None)?;
        self.glyph([b[0] + b[2] - 14, b[1] + 9, 8, 8], if open { Glyph::Up } else { Glyph::Down }, MUTED)?;
        Ok(INK)
    }

    // Shared by filters and exclusions, like UnitCard in src/full-app/tft/TftExplorerQuestion.tsx.
    fn unit_card(&mut self, u: &stats::UnitTerm, idx: usize, excluded: bool, y: i32) -> Result<(), String> {
        const BRONZE: u32 = 0xffcd8b52;
        const SILVER: u32 = 0xffc9ced6;
        let p = self.panel;
        let q = &p.stats.question;
        let (lx, lw) = (LEFT_X, LEFT_W);
        let selectable = !excluded && q.units.len() > 1;
        let x = lx + if selectable { 8 } else { 0 };
        // The marked card is the one whose items the table shows.
        let mut name_ink = INK;
        if selectable {
            if self.hit([lx, y, lw, UNIT_CARD_H - 8], Explore(Edit::FocusUnit(idx))) { name_ink = SAGE; }
            if idx == q.active.min(q.units.len() - 1) {
                self.fill([lx, y + 4, 2, UNIT_CARD_H - 18], SAGE)?;
            }
        }

        let portrait = [x + 1, y + 5, 28, 28];
        self.hit(portrait, ExplorerPortrait(idx, excluded));
        self.slab(inset(portrait, -1), 4, self.cost(&u.id), None)?;
        self.icon(portrait, &u.id)?;
        if !excluded {
            let swap = [lx + lw - 46, y + 8, 22, 22];
            if self.hit(swap, Explore(Edit::Pick(Picker::ReplaceUnit(idx)))) { self.pane(swap, 4, HOVER, None)?; }
            self.glyph(inset(swap, 4), Glyph::Brand, MUTED)?;
        }
        let name_right = lx + lw - if excluded { 26 } else { 50 };
        self.text([x + 38, y + 4, (name_right - (x + 38)).max(8), 30], name(p, &u.id), 14, true, name_ink, false)?;
        let rm = [lx + lw - 22, y + 8, 22, 22];
        let rm_hot = self.hit(rm, Explore(if excluded { Edit::ClearExclusion(idx) } else { Edit::RemoveUnit(idx) }));
        if rm_hot { self.pane(rm, 4, HOVER, None)?; }
        self.glyph(inset(rm, 5), Glyph::Cross, if rm_hot { SAGE } else { MUTED })?;

        let row = y + 42;
        // Mirrors StarPips in src/full-app/tft/TftExplorerQuestion.tsx.
        let mut sx = x;
        let widths = if selectable { [38, 33, 43, 54] } else { [40, 35, 45, 56] };
        for (at, width) in (0u8..=3).zip(widths) {
            let b = [sx, row, width, 26];
            let on = if at == 0 { u.stars.is_none_or(|step| step.at == 4) } else { u.stars.is_some_and(|step| step.at == at) };
            let next = if at == 0 { None } else { stats::next_step(u.stars, at) };
            let hot = self.hit(b, Explore(star_edit(idx, excluded, u, next)));
            self.pane(b, 3, if on { LINE } else if hot { HOVER } else { WELL }, None)?;
            if at == 0 {
                let label = if u.stars.is_some_and(|step| step.at == 4) { "4★" } else { "Any" };
                self.label(b, label, 12, INK, true)?;
            } else {
                let up = on && u.stars.is_some_and(|step| step.up);
                let stars_w = i32::from(at) * 11;
                let start = sx + (width - stars_w - if up { 8 } else { 0 }) / 2;
                let tone = [BRONZE, SILVER, GOLD][usize::from(at - 1)];
                for k in 0..i32::from(at) {
                    self.glyph([start + k * 11, row + 6, 13, 13], Glyph::Star, tone)?;
                }
                if up { self.glyph([start + stars_w + 2, row + 8, 9, 9], Glyph::Plus, INK)?; }
            }
            sx += width;
        }

        let Some(&(label, _)) = stats::ITEM_COUNTS.iter().find(|(_, values)| *values == u.counts) else {
            return Err("Unknown item count filter".into());
        };
        let count = [x + 104, y + 76, match label { "Any" | "0–1" | "0–2" => 62, "1+" | "2+" => 54, _ => 46 }, 26];
        let ink = self.card_menu(count, Picker::ItemCount(idx, excluded))?;
        self.glyph([count[0] + 4, count[1] + 6, 13, 13], Glyph::Box, MUTED)?;
        self.label([count[0] + 20, count[1], count[2] - 32, 26], label, 12, ink, false)?;

        let picker = if excluded { Picker::ExcludedItem(idx) } else { Picker::Item(idx) };
        let picking_here = p.stats.picker.as_ref() == Some(&picker);
        for slot in 0..stats::MAX_ITEMS {
            let sb = [x + slot as i32 * 33, y + 75, 29, 29];
            if let Some(item_id) = u.items.get(slot) {
                let hot = self.hit(sb, Explore(if excluded {
                    let mut next = u.clone();
                    next.items.remove(slot);
                    Edit::RefineUnit(idx, next)
                } else { Edit::RemoveItem(idx, slot) }));
                self.slab(inset(sb, -1), 4, if hot { SAGE } else { SLAB_LINE }, None)?;
                self.icon(sb, item_id)?;
                if hot {
                    self.slab(sb, 3, 0x990b0b0d, None)?;
                    self.glyph(inset(sb, 7), Glyph::Cross, INK)?;
                }
            } else {
                let hot = self.hit(sb, Explore(Edit::Pick(picker.clone())));
                self.pane(sb, 4, if hot { HOVER } else { DEEP_WELL }, Some(if hot || picking_here { SAGE_BORDER } else { SLAB_LINE }))?;
                self.glyph(inset(sb, 8), Glyph::Plus, if hot || picking_here { SAGE } else { TEXT_3 })?;
            }
        }
        // Between champions only, like .xp-filters-list in src/full-app/tft/tft-explorer.css.
        if !excluded && idx + 1 < q.units.len() {
            self.fill([lx, y + UNIT_CARD_H - 7, lw, 1], LINE_1)?;
        }
        Ok(())
    }

    /// Every value stays visible under its stop, like .xp-min-games in src/full-app/tft/tft-explorer.css.
    fn min_games_slider(&mut self, y: i32) -> Result<(), String> {
        const THUMB: i32 = 14;
        let value = self.panel.stats.min_games;
        let choices = &stats::MIN_GAMES_CHOICES;
        let (x, w) = (LEFT_X + 72, LEFT_W - 76);
        let stop = |i: usize| x + THUMB / 2 + (w - THUMB) * i as i32 / (choices.len() as i32 - 1);
        let step = stop(1) - stop(0);
        self.label([LEFT_X, y, 70, 24], "Min games", 12, MUTED, false)?;
        self.slab([x, y + 10, w, 4], 2, LINE_3, None)?;
        let at = choices.iter().position(|&choice| choice == value).unwrap_or(0);
        self.slab([x, y + 10, stop(at) - x, 4], 2, TEXT_3, None)?;
        for (i, &choice) in choices.iter().enumerate() {
            let b = [stop(i) - step / 2, y, step, 44];
            let hot = self.hit(b, Explore(Edit::MinGames(choice)));
            if i == at {
                self.slab([stop(i) - THUMB / 2, y + 5, THUMB, THUMB], THUMB / 2, INK, None)?;
            }
            let ink = if i == at || hot { INK } else { MUTED };
            self.text([b[0], y + 24, step, 20], &choice.to_string(), 12, i == at, ink, true)?;
        }
        Ok(())
    }

    fn explorer_left(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        if p.catalog.is_none() { return self.empty(y); }

        // The rail scrolls independently from the answer. clip_scroll applies the
        // same bounds to paint and pointer targets.
        let rows = q.board.len() + q.traits.len() + usize::from(q.level.is_some()) + q.board_items.len();
        let mut content = 2 * (24 + 32 + 21) + 38 + rows as i32 * 28 + q.units.len() as i32 * UNIT_CARD_H;
        for ex in &q.exclusions {
            content += match ex {
                Exclusion::Unit(_) => UNIT_CARD_H,
                Exclusion::Item(_, owner) if owner.is_some() || !q.units.is_empty() => 56,
                _ => 28,
            };
        }
        if q.units.len() < stats::MAX_UNITS && !s.suggestions.is_empty() {
            content += 22 + s.suggestions.len() as i32 * 30;
        }
        let bottom = self.height - 8;
        let height = bottom - y;
        if content <= height {
            return self.explorer_terms(y);
        }
        let limit = (content - height) as usize;
        let offset = s.rail_offset.min(limit) as i32;
        self.hit([LEFT_X, y, RIGHT_X - LEFT_X, height], RailScroll(limit));
        let thumb = (height * height / content).max(22);
        let top = y + (height - thumb) * offset / limit as i32;
        self.slab([RIGHT_X - 5, top, 3, thumb], 1, TEXT_3, None)?;
        self.clip_scroll(y, bottom, |this| this.explorer_terms(y - offset))
    }

    fn explorer_terms(&mut self, mut y: i32) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        let lx = LEFT_X;
        let lw = LEFT_W;
        // One list for every condition, like the "Filters" block in src/full-app/tft/TftExplorer.tsx.
        self.text([lx, y, 90, 22], "Filters", 13, true, INK, false)?;
        let clear_b = [lx + lw - 58, y, 58, 22];
        let clear_hot = self.hit(clear_b, Explore(Edit::Reset));
        if clear_hot { self.pane(clear_b, 4, HOVER, None)?; }
        self.label(clear_b, "Clear all", 12, if clear_hot { SAGE } else { MUTED }, true)?;
        y += 24;
        for (i, unit) in q.units.iter().enumerate() {
            self.unit_card(unit, i, false, y)?;
            y += UNIT_CARD_H;
        }
        for (i, term) in q.board.iter().enumerate() {
            let b = [lx, y, lw, 26];
            let hot = self.hit(b, Explore(Edit::RemoveBoard(i)));
            if hot { self.pane(b, 4, HOVER, None)?; }
            self.label([lx + 8, y, lw - 34, 26], &term.name, 12, INK, false)?;
            self.glyph([lx + lw - 20, y + 7, 12, 12], Glyph::Cross, if hot { SAGE } else { MUTED })?;
            y += 28;
        }
        for (i, (id, at)) in q.traits.iter().enumerate() {
            let b = [lx, y, lw, 26];
            let hot = self.hit(b, Explore(Edit::RemoveTrait(i)));
            if hot { self.pane(b, 4, HOVER, None)?; }
            if let Some(c) = &p.catalog {
                if let Some(at) = at {
                    self.metal_hex([lx + 4, y + 4, 18, 18], stats::breakpoint_tone(c, id, at.at))?;
                    self.icon([lx + 7, y + 7, 12, 12], id)?;
                } else {
                    self.slab([lx + 4, y + 4, 18, 18], 3, MUTED, None)?;
                    self.icon([lx + 6, y + 6, 14, 14], id)?;
                }
            }
            let label = match (at, &p.catalog) {
                (Some(at), Some(c)) => format!("{}{} {}", stats::breakpoint_label(c, id, at.at), if at.up { "+" } else { "" }, name(p, id)),
                _ => name(p, id).to_owned(),
            };
            self.label([lx + 26, y, lw - 50, 26], &label, 12, INK, false)?;
            self.glyph([lx + lw - 20, y + 7, 12, 12], Glyph::Cross, if hot { SAGE } else { MUTED })?;
            y += 28;
        }
        if let Some(level) = q.level {
            let b = [lx, y, lw, 26];
            let cycle = [b[0], b[1], lw - 26, 26];
            let cycle_hot = self.hit(cycle, Explore(Edit::LevelStep(level.at)));
            let rm_hot = self.hit([b[0] + lw - 24, b[1] + 2, 22, 22], Explore(Edit::RemoveLevel));
            if cycle_hot || rm_hot { self.pane(b, 4, HOVER, None)?; }
            let label = format!("Level {}{}", level.at, if level.up { "+" } else { "" });
            self.label([b[0] + 8, b[1], lw - 34, 26], &label, 12, INK, false)?;
            self.glyph([b[0] + lw - 20, b[1] + 7, 12, 12], Glyph::Cross, if rm_hot { SAGE } else { MUTED })?;
            y += 28;
        }
        for (i, id) in q.board_items.iter().enumerate() {
            let b = [lx, y, lw, 26];
            let hot = self.hit(b, Explore(Edit::RemoveBoardItem(i)));
            if hot { self.pane(b, 4, HOVER, None)?; }
            self.icon([lx + 4, y + 4, 18, 18], id)?;
            self.label([lx + 26, y, lw - 50, 26], name(p, id), 12, INK, false)?;
            self.glyph([lx + lw - 20, y + 7, 12, 12], Glyph::Cross, if hot { SAGE } else { MUTED })?;
            y += 28;
        }
        self.search_field([lx, y, lw, 32], Explore(Edit::Pick(Picker::Add)), "Add filter", s.picker == Some(Picker::Add))?;
        y += 32 + 21;

        // Exclude list with Add exclusion and Clear all.
        self.text([lx, y, 90, 22], "Exclude", 13, true, INK, false)?;
        let clear = [lx + lw - 58, y, 58, 22];
        let has_exclusions = !q.exclusions.is_empty();
        let clear_hot = has_exclusions && self.hit(clear, Explore(Edit::ClearExclusions));
        if clear_hot { self.pane(clear, 4, HOVER, None)?; }
        let clear_ink = if !has_exclusions { stats::dim_color(MUTED) } else if clear_hot { SAGE } else { MUTED };
        self.label(clear, "Clear all", 12, clear_ink, true)?;
        y += 24;
        for (k, ex) in q.exclusions.iter().enumerate() {
            if let Exclusion::Unit(u) = ex {
                self.unit_card(u, k, true, y)?;
                y += UNIT_CARD_H;
                continue;
            }
            if !matches!(ex, Exclusion::Level(_) | Exclusion::Board(_)) {
                if let (Exclusion::Trait(id, step), Some(c)) = (ex, &p.catalog) {
                    if let Some(step) = step {
                        self.metal_hex([lx + 4, y + 4, 18, 18], stats::breakpoint_tone(c, id, step.at))?;
                        self.icon([lx + 7, y + 7, 12, 12], id)?;
                    } else {
                        self.icon_tinted([lx + 4, y + 4, 18, 18], id, INK)?;
                    }
                } else {
                    self.icon([lx + 4, y + 4, 18, 18], ex.id())?;
                }
            }
            let label = match ex {
                Exclusion::Trait(id, Some(step)) => {
                    let count = p.catalog.as_ref().map(|c| stats::breakpoint_label(c, id, step.at)).unwrap_or_default();
                    format!("{count}{} {}", if step.up { "+" } else { "" }, name(p, id))
                }
                Exclusion::Board(term) => term.name.clone(),
                Exclusion::Level(step) => format!("Level {}{}", step.at, if step.up { "+" } else { "" }),
                _ => name(p, ex.id()).to_owned(),
            };
            self.label([lx + 26, y, lw - 50, 26], &label, 12, INK, false)?;
            let rm = [lx + lw - 22, y + 2, 22, 22];
            let rm_hot = self.hit(rm, Explore(Edit::ClearExclusion(k)));
            if rm_hot { self.pane(rm, 4, HOVER, None)?; }
            self.glyph([lx + lw - 17, y + 7, 12, 12], Glyph::Cross, if rm_hot { SAGE } else { MUTED })?;
            y += 28;
            match ex {
                Exclusion::Item(_, owner) if owner.is_some() || !q.units.is_empty() => {
                    let hot = self.hit([lx + 26, y, lw - 26, 26], Explore(Edit::Pick(Picker::ExclusionHolder(k))));
                    let label = owner.as_ref().map_or_else(|| "Any unit".into(), |id| format!("On {}", name(p, id)));
                    self.label([lx + 26, y, lw - 46, 26], &label, 12, if hot { SAGE } else { MUTED }, false)?;
                    self.glyph([lx + lw - 18, y + 8, 10, 10], Glyph::Down, MUTED)?;
                    y += 28;
                }
                _ => {}
            }
        }
        if q.exclusions.len() < stats::MAX_EXCLUSIONS {
            self.search_field([lx, y, lw, 32], Explore(Edit::Pick(Picker::Exclude)), "Add exclusion", s.picker == Some(Picker::Exclude))?;
        } else {
            self.label([lx, y, lw, 32], "Exclusions full", 12, MUTED, false)?;
        }
        y += 32 + 21;

        self.min_games_slider(y)?;
        y += 52;

        // Suggested filters: hidden until they have loaded.
        if q.units.len() < stats::MAX_UNITS && !s.suggestions.is_empty() {
            self.label([lx, y, 106, 18], "Suggested filters", 12, MUTED, false)?;
            self.label([lx + lw - 73, y, 56, 18], "Avg place", 12, MUTED, true)?;
            y += 22;
            for (id, avg) in &s.suggestions {
                if y + 28 > self.height - 8 {
                    break;
                }
                let b = [lx, y, lw, 28];
                let hot = self.hit(b, Explore(Edit::AddUnit(id.clone(), None)));
                if hot { self.pane(b, 4, HOVER, None)?; }
                self.icon([lx + 4, y + 4, 20, 20], id)?;
                self.label([lx + 30, y, lw - 91, 28], name(p, id), 12, INK, false)?;
                self.label([lx + lw - 65, y, 40, 28], &format!("{avg:.2}"), 12, stats::place_color(*avg), true)?;
                self.glyph([lx + lw - 18, y + 8, 12, 12], Glyph::Plus, MUTED)?;
                y += 30;
            }
        }
        Ok(())
    }

    pub(super) fn explorer(&mut self) -> Result<(), String> {
        self.explorer_top_bar(HEADER_TOP)?;
        let p = self.panel;
        let q = &p.stats.question;
        if q.is_empty() {
            self.explorer_start(BODY_Y)?;
        } else {
            self.fill([RIGHT_X, BODY_Y, 1, self.height - BODY_Y - 10], LINE_1)?;
            self.explorer_left(BODY_Y)?;
            self.explorer_right(BODY_Y)?;
        }
        let Some(picker) = p.stats.picker.as_ref().filter(|k| k.is_menu() || **k == Picker::Exclude) else {
            return Ok(());
        };
        let Some(trigger) = self.picker_trigger(picker) else { return Ok(()) };
        self.flush()?;
        self.scrollbar = None;
        if picker.is_menu() {
            // Outside presses dismiss the menu. Leave the triggers available for toggling or switching.
            self.hits.retain(|(_, a)| matches!(a, Explore(Edit::Pick(kind)) if kind.is_menu()));
        }
        if *picker == Picker::Filter {
            self.rank_sheet(trigger, q.rank)
        } else {
            self.picker_flyout(trigger)
        }
    }

    fn explorer_top_bar(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        let width = p.width();
        let patch = q.patch.as_ref().map_or_else(
            || s.patches.first().map_or("Current".to_owned(), |p| format!("{}{}", p.patch, p.b_patch)),
            |p| format!("{}{}", p.patch, p.b_patch),
        );
        let now = chrono::Utc::now().timestamp();
        let days = s.effective_days(now);
        let mut cells: Vec<(&str, String, Action, bool, bool)> = vec![
            ("Rank", q.rank.label().to_owned(), Explore(Edit::Pick(Picker::Filter)), s.picker == Some(Picker::Filter), true),
            ("Patch", patch, Explore(Edit::Pick(Picker::Patch)), s.picker == Some(Picker::Patch), false),
        ];
        if s.date_options(now).len() > 1 {
            cells.push((s.date_label(), if days == 1 { "1 day".into() } else { format!("{days} days") }, Explore(Edit::Pick(Picker::Days)), s.picker == Some(Picker::Days), false));
        }
        let outer_w = width - 2 * LEFT_X;
        self.fill([LEFT_X, y + HEADER_H, outer_w, 1], LINE)?;
        let mut x = LEFT_X + 2;
        for (i, (label, value, action, on, rank)) in cells.into_iter().enumerate() {
            // Keep the three groups content-sized, like .xp-globals in tft-explorer.css.
            let w = self.text_width(label, 12)?.max(self.text_width(&value, 13)? + if rank { 24 } else { 0 }) + 52;
            let b = [x, y + 1, w, HEADER_H - 2];
            if i > 0 {
                self.fill([x, y + 8, 1, HEADER_H - 16], LINE)?;
            }
            let hot = self.hit(b, action);
            if on || hot {
                self.slab([x + 4, y + 4, w - 8, HEADER_H - 8], 4, if on { WELL } else { HOVER }, on.then_some(SAGE_BORDER))?;
            }
            self.label([x + 12, y + 4, w - 24, 14], label, 12, if on { SAGE_INK } else { MUTED }, false)?;
            let value_x = if rank {
                self.rank_crest([x + 12, y + 20, 18, 18], q.rank, false)?;
                x + 36
            } else {
                x + 12
            };
            let chevron_x = x + w - 24;
            let value_w = (chevron_x - value_x - 4).max(8);
            self.text([value_x, y + 19, value_w, 20], &value, 13, true, if on { SAGE_INK } else { INK }, false)?;
            self.glyph([chevron_x, y + 24, 12, 12], if on { Glyph::Up } else { Glyph::Down }, if on { SAGE } else { TEXT_3 })?;
            x += w;
        }
        Ok(())
    }

    fn explorer_right(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        let Some(c) = &p.catalog else {
            return self.empty(130);
        };
        let mut y = y;

        // Summary: Avg place, Top 4, Win, Games + 8-bar placement histogram.
        let report = s.totals();
        let mut status_lines: Vec<(String, u32)> = Vec::new();
        if let Some(r) = report {
            if r.stale { status_lines.push(("Cached".into(), GOLD)); }
            if r.ranks_used.is_some() {
                status_lines.push((format!("Used {}", stats::format_ranks_used(r.ranks_used.as_deref().unwrap_or_default())), GOLD));
            }
        }
        let strip_h = 94 + status_lines.len() as i32 * 18;
        let games_text = report.map_or("-".into(), |r| games_count(r.games));
        let (avg_text, avg_color) = match report {
            Some(r) if r.games > 0 => (format!("{:.2}", r.avg), stats::place_color(r.avg)),
            _ => ("-".into(), TEXT_3),
        };
        let top4_text = report.filter(|r| r.games > 0).map_or("-".into(), |r| format!("{:.1}%", r.top4() * 100.));
        let win_text = report.filter(|r| r.games > 0).map_or("-".into(), |r| format!("{:.1}%", r.win() * 100.));
        self.label([RIGHT_X + 14, y + 17, 91, 18], "Avg place", 13, MUTED, false)?;
        self.text([RIGHT_X + 12, y + 31, 98, 45], &avg_text, 34, true, avg_color, false)?;
        for (i, (label, value)) in [("Top 4", top4_text), ("Win", win_text), ("Games", games_text)].iter().enumerate() {
            let top = y + 9 + i as i32 * 25;
            self.label([RIGHT_X + 118, top, 54, 24], label, 12, MUTED, false)?;
            self.text([RIGHT_X + 174, top, 70, 24], value, 15, true, INK, false)?;
        }
        if let Some(r) = report {
            let peak = r.places.iter().copied().max().unwrap_or(0).max(1);
            let base = y + 70;
            let count_label = |n: u64| match n {
                0..=999 => n.to_string(),
                1_000..=99_999 => format!("{:.1}k", n as f64 / 1e3),
                100_000..=999_999 => format!("{:.0}k", n as f64 / 1e3),
                _ => format!("{:.1}M", n as f64 / 1e6),
            };
            for (i, &count) in r.places.iter().enumerate() {
                let bx = RIGHT_X + 249 + i as i32 * 33;
                let h = ((count as f64 / peak as f64) * 45.).round().max(2.) as i32;
                self.label([bx, base - h - 19, 33, 17], &count_label(count as u64), 12, MUTED, true)?;
                let tone = stats::placement_bar_color(i);
                self.slab([bx + 6, base - h, 21, h], 2, tone, None)?;
                let suffix = match i { 0 => "st", 1 => "nd", 2 => "rd", _ => "th" };
                self.label([bx, base + 3, 33, 16], &format!("{}{}", i + 1, suffix), 12, TEXT_3, true)?;
            }
        }
        for (i, (status, color)) in status_lines.iter().enumerate() {
            self.label([RIGHT_X + 12, y + 92 + i as i32 * 18, RIGHT_W - 24, 18], status, 12, *color, false)?;
        }
        y += strip_h + 9;
        // Inline catalog pickers.
        match &s.picker {
            Some(Picker::Add) => {
                self.action([RIGHT_X + 13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.label([RIGHT_X + 55, y, RIGHT_W - 59, 32], "Filter #2", 14, INK, false)?;
                y += 40;
                let hits = stats::search_catalog(c, &p.query);
                if !q.units.is_empty() && hits.iter().any(|h| h.kind == SearchKind::Item) {
                    let mut items = hits.iter().filter(|h| h.kind == SearchKind::Item);
                    self.item_targets(y, items.all(|h| self.emblem(&h.id)))?;
                    y += 34;
                }
                if p.query.trim().is_empty() {
                    return self.label(
                        [RIGHT_X, y, RIGHT_W, 38],
                        "Type a unit, trait, item or level to add",
                        13,
                        TEXT_3,
                        false,
                    );
                }
                return self.draw_search_hits(RIGHT_X, RIGHT_W, y, &hits, "No matches. Try “board” for more filters.");
            }
            Some(Picker::ReplaceUnit(idx)) => {
                let idx = *idx;
                self.action([RIGHT_X + 13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.search_at([RIGHT_X + 55, y, RIGHT_W - 59, 32])?;
                y += 40;
                let mut list: Vec<_> = c.assets.champions.keys()
                    .filter(|id| c.shop_champion(id) && matches_query(name(p, id), &p.query))
                    .collect();
                list.sort_by_key(|id| name(p, id));
                if list.is_empty() {
                    return self.label([RIGHT_X, y, RIGHT_W, 40], "No matches", 14, MUTED, false);
                }
                let visible = ((self.height - y - 6) / 38).max(1) as usize;
                let start = self.scroll_start_at(y, list.len(), visible, SCROLLBAR_X);
                let hit_start = self.hits.len();
                for id in list.iter().map(|id| id.as_str()).skip(start).take(visible) {
                    if self.hit([RIGHT_X, y, RIGHT_W, 38], Explore(Edit::ReplaceUnit(idx, id.to_owned()))) {
                        self.pane([RIGHT_X, y, RIGHT_W, 38], 4, HOVER, None)?;
                    }
                    self.icon([RIGHT_X + 2, y + 5, 28, 28], id)?;
                    self.label([RIGHT_X + 40, y, RIGHT_W - 40, 38], name(p, id), 14, self.cost(id), false)?;
                    y += 38;
                }
                self.picker_hits = Some(PickerHits { start: hit_start, end: self.hits.len(), popup: None });
                return Ok(());
            }
            Some(Picker::Item(_) | Picker::ExcludedItem(_)) => {
                self.action([RIGHT_X + 13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.search_at([RIGHT_X + 55, y, RIGHT_W - 59, 32])?;
                y += 40;
                return self.item_picker(y);
            }
            Some(Picker::Exclude | Picker::ExclusionHolder(_) | Picker::ItemCount(..)) => {}
            None | Some(Picker::Filter | Picker::Patch | Picker::Days) => {}
        }

        self.results(y + 4)
    }

    fn picker_trigger(&self, picker: &Picker) -> Option<Box2> {
        self.hits
            .iter()
            .find(|(_, action)| matches!(action, Explore(Edit::Pick(open)) if open == picker))
            .map(|(b, _)| *b)
    }

    fn picker_flyout(&mut self, trigger: Box2) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        let Some(picker) = s.picker.clone() else {
            return Ok(());
        };
        let mut rows: Vec<FlyoutRow> = Vec::new();
        let mut empty = "No options";
        match &picker {
            Picker::Exclude => {
                empty = "Unit, trait, item, level or “board”";
                if !p.query.trim().is_empty() {
                    let up = p.query.contains('+');
                    if let Some(c) = &p.catalog {
                        for hit in stats::search_catalog(c, &p.query) {
                            let mut add = |owner: Option<&str>, label| {
                                let ex = hit.exclusion(up, owner.map(str::to_owned));
                                if q.allows_exclusion(&ex) {
                                    rows.push(FlyoutRow {
                                        icon: (!matches!(hit.kind, SearchKind::Level | SearchKind::Board(_))).then(|| hit.id.clone()),
                                        label,
                                        action: Explore(Edit::Exclude(ex)),
                                        selected: false,
                                    });
                                }
                            };
                            if hit.kind == SearchKind::Item && !q.units.is_empty() {
                                for unit in q.active_unit().into_iter().chain(q.units.iter().filter(|u| Some(*u) != q.active_unit())) {
                                    add(Some(&unit.id), format!("{} on {}", hit.name, name(p, &unit.id)));
                                }
                                add(None, format!("{} (Any unit)", hit.name));
                            } else {
                                add(None, hit.label(up));
                            }
                        }
                    }
                    if rows.is_empty() { empty = "No matches. Try “board” for filters."; }
                }
            }
            Picker::ItemCount(idx, excluded) => {
                if let Some(unit) = q.card_unit(*idx, *excluded) {
                    for &(label, counts) in stats::ITEM_COUNTS {
                        rows.push(FlyoutRow {
                            icon: None,
                            label: label.into(),
                            action: Explore(count_edit(*idx, *excluded, unit, counts)),
                            selected: counts == unit.counts,
                        });
                    }
                }
            }
            Picker::ExclusionHolder(i) => {
                if let Some(Exclusion::Item(item, owner)) = q.exclusions.get(*i) {
                    let mut owners: Vec<_> = q.units.iter().map(|u| Some(u.id.clone())).collect();
                    if owner.is_some() && !owners.contains(owner) { owners.push(owner.clone()); }
                    owners.push(None);
                    for on in owners {
                        let selected = on == *owner;
                        if selected || q.allows_exclusion(&Exclusion::Item(item.clone(), on.clone())) {
                            rows.push(FlyoutRow {
                                icon: on.clone(),
                                label: on.as_ref().map_or_else(|| "Any unit".into(), |id| name(p, id).to_owned()),
                                action: Explore(Edit::ExclusionHolder(*i, on)),
                                selected,
                            });
                        }
                    }
                }
            }
            Picker::Patch => {
                let current = s
                    .patches
                    .first()
                    .map(|patch| format!("{}{}", patch.patch, patch.b_patch));
                let current_label = current.unwrap_or_else(|| "Current".to_owned());
                rows.push(FlyoutRow {
                    icon: None,
                    label: current_label,
                    action: Explore(Edit::Patch(None)),
                    selected: q.patch.is_none(),
                });
                for patch in s.patches.iter().skip(1).take(1) {
                    rows.push(FlyoutRow {
                        icon: None,
                        label: format!("{}{}", patch.patch, patch.b_patch),
                        action: Explore(Edit::Patch(Some(patch.clone()))),
                        selected: q.patch.as_ref().is_some_and(|p| p.patch == patch.patch && p.b_patch == patch.b_patch),
                    });
                }
            }
            Picker::Days => {
                let now = chrono::Utc::now().timestamp();
                let selected = s.effective_days(now);
                for days in s.date_options(now) {
                    let label = match days {
                        1 => "1 day".to_owned(),
                        3 => "3 days".to_owned(),
                        _ => "7 days".to_owned(),
                    };
                    rows.push(FlyoutRow {
                        icon: None,
                        label,
                        action: Explore(Edit::Days(days)),
                        selected: selected == days,
                    });
                }
            }
            _ => {}
        }
        let w = match picker {
            Picker::ItemCount(..) => 78,
            Picker::Exclude => 300,
            Picker::ExclusionHolder(_) => 200,
            Picker::Patch | Picker::Days => 164,
            _ => 144,
        };
        self.explorer_menu(trigger, w, &rows, empty, picker == Picker::Exclude)
    }

    fn explorer_menu(&mut self, trigger: Box2, w: i32, rows: &[FlyoutRow], empty: &str, anchored: bool) -> Result<(), String> {
        let header = 6;
        let below = trigger[1] + trigger[3] + 6;
        let room = self.height - below - 6;
        let above = anchored && room < 130 && trigger[1] > room;
        let max_h = if above { trigger[1] - 12 } else if anchored { room.min(282) } else if trigger[1] < BODY_Y { room } else { self.height - 8 };
        let visible_cap = (((max_h - 2 * header) / 38).max(1)) as usize;
        let visible = rows.len().max(1).min(visible_cap);
        let h = 2 * header + visible as i32 * 38;
        let rect = if trigger[1] < BODY_Y {
            [trigger[0], below, w, h]
        } else if anchored {
            let x = if trigger[0] == LEFT_X { LEFT_X } else { trigger[0] + trigger[2] - w };
            [x, if above { trigger[1] - 6 - h } else { below }, w, h]
        } else {
            cards::flyout(trigger, EXPLORER_WIDTH, self.height, 0, 0, w, h)
        };
        self.flush()?;
        self.popover(rect, SLAB, SLAB_LINE)?;
        // Keep partially covered controls reachable outside the popup. Input::hit_index
        // restricts pointer hits inside it to the painted rows, even for an empty menu.
        let popup = Some(rect);
        if anchored {
            let [x, y, w, h] = rect;
            self.hits.retain(|([l, t, width, height], _)| {
                *l < x || *t < y || l + width > x + w || t + height > y + h
            });
        }
        let hit_start = self.hits.len();
        let rows_top = rect[1] + header;
        if rows.is_empty() {
            self.picker_hits = Some(PickerHits { start: hit_start, end: hit_start, popup });
            self.label([rect[0] + 12, rows_top, rect[2] - 24, 38], empty, 13, MUTED, false)?;
            return Ok(());
        }
        let limit = rows.len().saturating_sub(visible);
        let start = if limit > 0 {
            self.panel.stats.menu_offset.min(limit)
        } else {
            0
        };
        if limit > 0 {
            let track = visible as i32 * 38;
            let th = (track * visible as i32 / rows.len() as i32).max(22);
            let ty = rows_top + (track - th) * start as i32 / limit as i32;
            self.scrollbar = Some(([rect[0] + rect[2] - 7, ty, 3, th], limit));
        }
        let mut y = rows_top;
        for row in rows.iter().skip(start).take(visible) {
            let b = [rect[0] + 6, y, rect[2] - 12, 38];
            let q = &self.panel.stats.question;
            let count = match &row.action {
                Explore(Edit::ItemCount(idx, counts)) => q.units.get(*idx).map(|unit| (*counts, unit.items.len())),
                Explore(Edit::RefineUnit(_, unit)) if matches!(self.panel.stats.picker, Some(Picker::ItemCount(..))) => Some((unit.counts, unit.items.len())),
                _ => None,
            };
            let disabled = count.is_some_and(|(counts, held)| counts.last().is_some_and(|&max| usize::from(max) < held));
            let hot = !disabled && self.hit(b, row.action.clone());
            // Like rank_sheet below and the app's menus: selection uses text colour, no boxed row.
            if hot {
                self.slab(b, 4, HOVER, None)?;
            }
            let compact = matches!(self.panel.stats.picker, Some(Picker::ItemCount(..)));
            let ink = if disabled { MUTED } else if row.selected && !compact { SAGE_INK } else { INK };
            if compact && row.selected {
                self.glyph([rect[0] + rect[2] - 25, y + 13, 12, 12], Glyph::Check, MUTED)?;
            }
            if let Some(icon) = &row.icon {
                let b = [rect[0] + 10, y + 5, 28, 28];
                if let (Explore(Edit::Exclude(Exclusion::Trait(_, step))), Some(c)) = (&row.action, &self.panel.catalog) {
                    if let Some(step) = step {
                        self.metal_hex(b, stats::breakpoint_tone(c, icon, step.at))?;
                        self.icon(inset(b, 6), icon)?;
                    } else {
                        self.icon_tinted(inset(b, 2), icon, INK)?;
                    }
                } else {
                    self.icon(b, icon)?;
                }
                self.label([rect[0] + 44, y, rect[2] - 68, 38], &row.label, 14, ink, false)?;
            } else {
                self.text([rect[0] + 16, y, rect[2] - 32, 38], &row.label, 13, row.selected, ink, false)?;
            }
            y += 38;
        }
        self.picker_hits = Some(PickerHits { start: hit_start, end: self.hits.len(), popup });
        Ok(())
    }

    // Like .xp-rank-option in src/full-app/tft/tft-explorer.css, selection uses text colour.
    fn rank_sheet(&mut self, trigger: Box2, selected: Rank) -> Result<(), String> {
        let (x, y) = (LEFT_X - 2, trigger[1] + trigger[3] + 6);
        let rect = [x, y, 404, 106];
        self.popover(rect, SLAB, SLAB_LINE)?;
        let start = self.hits.len();
        let preview = match self.hover {
            Some(Explore(Edit::Rank(r))) => r,
            _ => selected,
        };
        let label = 13;
        #[cfg(feature = "d2d")]
        let label = match self.surface { Target::Gpu(_) => gpu::ui::LABEL, _ => label };
        for (i, rank) in Rank::ALL[1..].iter().copied().chain([Rank::All]).enumerate() {
            let all = rank == Rank::All;
            let b = if all { [x + 10, y + 76, 80, 24] } else {
                [x + 10 + i as i32 % 3 * 128, y + 7 + i as i32 / 3 * 32, 128, 32]
            };
            let hot = self.hit(b, Explore(Edit::Rank(rank)));
            let on = rank == selected;
            if hot { self.slab(b, 4, HOVER, None)?; }
            if !all {
                self.rank_crest([b[0] + 8, b[1] + 7, 20, 20], rank, !on && rank.order() < preview.order())?;
            }
            let text = if all { b } else { [b[0] + 34, b[1], 91, 32] };
            self.text(text, rank.label(), label, on, if on { SAGE_INK } else { INK }, all)?;
        }
        self.picker_hits = Some(PickerHits { start, end: self.hits.len(), popup: Some(rect) });
        self.label([x + 101, y + 76, 290, 24], preview.range_label(), 12, INK, false)
    }

    fn results(&mut self, mut y: i32) -> Result<(), String> {
        let p = self.panel;
        let q = &p.stats.question;
        let Some(c) = &p.catalog else { return self.empty(y) };
        let report = p.stats.result.as_ref().and_then(|r| r.as_ref().ok());
        let active_unit = q.active_unit();
        let active_full = active_unit.is_none_or(|u| u.items.len() >= stats::MAX_ITEMS);
        let held: &[String] = active_unit.map(|u| u.items.as_slice()).unwrap_or(&[]);
        // An item with no unit: Holders takes the place of the unit's two tabs, as in the React explorer.
        let tabs: &[(View, &str, i32)] = if q.has_holders() {
            &[
                (View::Holders, "Holders", 58),
                (View::Units, "Units", 42),
                (View::Traits, "Traits", 44),
                (View::Levels, "Levels", 46),
                (View::Teams, "Teams", 42),
            ]
        } else {
            &[
                (View::Items, "Items", 42),
                (View::Builds, "Builds", 46),
                (View::Units, "Units", 42),
                (View::Traits, "Traits", 44),
                (View::Levels, "Levels", 46),
                (View::Teams, "Teams", 42),
            ]
        };
        let mut x = RIGHT_X + 13;
        for &(v, title, w) in tabs {
            let b = [x, y, w, 30];
            x += w + 9;
            let disabled = (active_full && matches!(v, View::Items | View::Builds))
                || (q.units.is_empty() && v == View::Teams);
            if disabled {
                self.label(b, title, 13, MUTED, true)?;
            } else {
                self.segment(b, title, Explore(Edit::View(v)), q.view == v)?;
            }
        }
        let search_w = 176;
        let search = [RIGHT_X + RIGHT_W - 10 - search_w, y, search_w, 30];
        // The rail owns its query while open. The table keeps its
        // own scope, like rowFilter in src/full-app/tft/TftExplorer.tsx.
        let owns_query = p.stats.picker != Some(Picker::Exclude);
        let query = if owns_query { p.query.as_str() } else { "" };
        let hint = match q.view {
            View::Items => "Search items",
            View::Teams => "Find a team",
            _ => "Search results",
        };
        self.search_field(search, Search, hint, owns_query)?;
        y += 38;

        if q.view == View::Teams {
            return self.explorer_teams(y, query);
        }

        let Some(r) = report else {
            return self.stats_status(y);
        };
        let mut list = stats::filter_min_games(
            r.rows
                .iter()
                .filter(|row| {
                    row.ids.iter().all(|id| match q.view {
                        View::Units | View::Holders => c.shop_champion(id),
                        View::Traits => c.assets.traits.contains_key(id) && !stats::is_own_trait(c, id),
                        View::Levels => id.parse::<u8>().is_ok(),
                        _ => c.assets.items.contains_key(id),
                    })
                })
                .filter(|row| match q.view {
                    View::Traits => {
                        let id = &row.ids[0];
                        let at = row.at.unwrap_or(0);
                        matches_query(
                            &format!("{} {}", name(p, id), stats::breakpoint_label(c, id, at)),
                            query,
                        )
                    }
                    View::Levels => matches_query(&format!("Level {}", row.at.unwrap_or(0)), query),
                    View::Builds => row.ids.iter().chain(held.iter()).any(|id| matches_query(name(p, id), query)),
                    _ => row.ids.iter().any(|id| matches_query(name(p, id), query)),
                }),
            p.stats.min_games,
        );
        // Item family filter: all five chips on a unit's Items and Builds views.
        // Rows are counted after row search and Min games, one count per row.
        // Mirrors `resultFamilyChoices` / `buildMatchesItemType` in `src/full-app/tft/explorerQuery.ts`.
        let item_choices = (matches!(q.view, View::Items | View::Builds) && active_unit.is_some())
            .then(|| {
                let present = if q.view == View::Builds {
                    stats::build_type_choices(
                        list.iter().map(|row| {
                            row.ids.iter().chain(held.iter()).map(String::as_str)
                        }),
                        c,
                    )
                } else {
                    stats::item_type_choices(
                        list.iter().filter_map(|row| row.ids.first().map(String::as_str)),
                        c,
                    )
                }
                .unwrap_or_default();
                std::iter::once(ItemType::All)
                    .chain(ItemType::TYPES)
                    .map(|kind| {
                        let count = present
                            .iter()
                            .find(|(k, _)| *k == kind)
                            .map_or(0, |(_, n)| *n);
                        (kind, count)
                    })
                    .collect::<Vec<_>>()
            });
        let selected_type = item_choices.as_ref().map_or(ItemType::All, |choices| {
            (p.stats.item_filter != ItemType::All
                && choices.iter().any(|(kind, _)| *kind == p.stats.item_filter))
                .then_some(p.stats.item_filter)
                .unwrap_or(ItemType::All)
        });
        if let Some(choices) = &item_choices {
            self.item_type_filter(y, choices, selected_type)?;
            y += 40;
        }
        if selected_type != ItemType::All {
            list.retain(|row| {
                if q.view == View::Builds {
                    stats::build_matches_item_type(
                        c,
                        row.ids.iter().chain(held.iter()).map(String::as_str),
                        selected_type,
                    )
                } else {
                    row.ids
                        .first()
                        .is_some_and(|id| stats::item_type_matches(c, id, selected_type))
                }
            });
        }
        let suggest_items = q.view == View::Items && p.stats.picker.is_none() && p.search && !query.trim().is_empty();
        if list.is_empty() {
            if suggest_items {
                return self.explorer_menu(search, 244, &[], "No matching items", true);
            }
            let msg = if r.games == 0 { "No games for this question" } else { "No matching results" };
            return self.status_message(y+12, Miso::Loaf, msg, "Try changing the filters");
        }
        if let Some(sort) = p.stats.sort {
            stats::sort_rows(&mut list, sort);
        }
        self.fill([RIGHT_X + 13, y + 35, RIGHT_W - 23, 1], LINE_2)?;
        let title = match q.view {
            View::Items if q.active_unit().is_none() => "Item",
            View::Items | View::Holders => "Unit & Item",
            View::Units => "Unit",
            View::Builds => "Build",
            View::Traits => "Trait",
            View::Levels => "Level",
            View::Teams => "Team",
        };
        self.label([LEDGER_ITEM_X, y, LEDGER_ITEM_W, 36], title, 12, MUTED, false)?;
        for column in LEDGER_COLUMNS {
            let hot = self.hit([column.x, y, column.w, 36], Explore(Edit::Sort(column.sort)));
            let active = p.stats.sort.filter(|s| s.column == column.sort);
            if hot {
                self.slab([column.x + 1, y + 1, column.w - 2, 33], 3, HOVER, None)?;
            }
            let ink = if active.is_some() || hot { INK } else { MUTED };
            let w = column.w - if active.is_some() { 10 } else { 0 };
            if let Some((top, bottom)) = column.title.rsplit_once(' ') {
                self.label([column.x, y + 2, w, 15], top, 12, ink, true)?;
                self.label([column.x, y + 17, w, 15], bottom, 12, ink, true)?;
            } else {
                self.label([column.x, y, w, 36], column.title, 12, ink, true)?;
            }
            if let Some(sort) = active {
                self.glyph([column.x + w, y + 13, 9, 9], if sort.ascending { Glyph::Up } else { Glyph::Down }, SAGE)?;
            }
        }
        y += 36;
        let view_bottom = self.height - 6;
        let peak = list.iter().map(|row| row.games).max().unwrap_or(0);
        let expanded = p.stats.expanded.as_deref();
        let heights: Vec<i32> = list.iter().map(|row| stats::row_height(row, expanded)).collect();
        let content_h: i32 = heights.iter().sum();
        let scroll_y = self.scroll_pixels_between(y, view_bottom, content_h, stats::ROW_HEIGHT);
        self.clip_scroll(y, view_bottom, |this| {
            let mut row_y = y - scroll_y;
            for (row, height) in list.iter().zip(&heights) {
                if row_y + *height > y && row_y < view_bottom {
                    let color = match row.verdict {
                        Verdict::Better => stats::BETTER_COLOR,
                        Verdict::Even => INK,
                        Verdict::Worse => stats::WORSE_COLOR,
                        Verdict::Thin => MUTED,
                    };
                    this.stat_row(row_y, *row, color, peak, r.games)?;
                }
                row_y += *height;
            }
            Ok(())
        })?;
        if suggest_items {
            // Complete the row filter from these item results, never from the mixed catalog.
            let mut rows = Vec::new();
            for id in list.iter().filter_map(|row| row.ids.first()) {
                let label = name(p, id);
                if rows.iter().any(|row: &FlyoutRow| row.label == label) { continue; }
                rows.push(FlyoutRow {
                    icon: Some(id.clone()),
                    label: label.to_owned(),
                    action: SearchItem(label.to_owned()),
                    selected: false,
                });
            }
            self.scrollbar = None;
            self.explorer_menu(search, 244, &rows, "No matching items", true)?;
        }
        Ok(())
    }

    fn item_type_filter(
        &mut self,
        y: i32,
        choices: &[(ItemType, usize)],
        selected: ItemType,
    ) -> Result<(), String> {
        let avail = RIGHT_W - 26;
        let mut labels: Vec<(ItemType, usize, i32, Option<&'static str>)> = Vec::new();
        for &(kind, count) in choices {
            let text_w = self.text_width(kind.label(), 12)?;
            labels.push((kind, count, text_w, kind.icon()));
        }
        let n = labels.len() as i32;
        let mut pad = 10;
        let mut gap = 4;
        let mut widths: Vec<i32>;
        loop {
            widths = labels
                .iter()
                .map(|(_, _, text_w, icon)| text_w + if icon.is_some() { 23 } else { 0 } + pad * 2)
                .collect();
            let total: i32 = widths.iter().sum::<i32>() + gap * (n - 1).max(0);
            if total <= avail || (pad <= 4 && gap <= 2) {
                break;
            }
            if pad > 6 {
                pad -= 2;
            } else if gap > 2 {
                gap -= 1;
            } else {
                pad -= 1;
            }
        }
        let total: i32 = widths.iter().sum::<i32>() + gap * (n - 1).max(0);
        if total < avail && n > 0 {
            let extra = (avail - total) / n;
            for w in &mut widths {
                *w += extra;
            }
            if let Some(last) = widths.last_mut() {
                *last += avail - total - extra * n;
            }
        }
        let mut x = RIGHT_X + 13;
        for ((kind, count, text_w, icon), w) in labels.into_iter().zip(widths) {
            let bx = x;
            x += w + gap;
            let b = [bx, y, w, 32];
            let on = kind == selected;
            let hot = self.hit(b, Explore(Edit::ItemFilter(kind, count)));
            let ink = if on { SAGE_INK } else if hot { INK } else { MUTED };
            let content_w = text_w + if icon.is_some() { 23 } else { 0 };
            let mut tx = bx + (w - content_w).max(0) / 2;
            if let Some(id) = icon {
                self.icon([tx, y + 7, 18, 18], id)?;
                tx += 23;
            }
            self.text([tx, y, (bx + w - tx - 2).max(8), 32], kind.label(), 12, true, ink, false)?;
        }
        Ok(())
    }

    fn explorer_teams(&mut self, mut y: i32, query: &str) -> Result<(), String> {
        let p = self.panel;
        let q = &p.stats.question;
        let unit_ids: Vec<String> = q.units.iter().map(|u| u.id.clone()).collect();
        let teams = stats::unit_teams(&p.comps, &unit_ids, query, |id| name(p, id));
        let (failed, partial, stale) = explorer_teams_notes(p);
        let unavailable_count = super::super::plan::COMP_SOURCES
            .into_iter()
            .filter(|&s| p.comp_unavailable(s))
            .count();
        let note_text = [failed, partial, stale].into_iter().flatten().collect::<Vec<_>>().join(". ");
        if teams.is_empty() {
            let msg = if !p.comps_loaded {
                "Loading comps…"
            } else if !query.is_empty() {
                "No matching teams"
            } else if unavailable_count == super::super::plan::COMP_SOURCES.len() {
                "Couldn't load guide comps"
            } else {
                "No guide teams include these units"
            };
            let pose = if p.comps_loaded { Miso::Loaf } else { Miso::Busy };
            return self.status_message(y+12, pose, msg, &note_text);
        }
        if !note_text.is_empty() {
            self.label([RIGHT_X + 13, y, RIGHT_W - 26, 18], &note_text, 12, GOLD, false)?;
            y += 18;
        }
        let row_h = 84;
        let visible = ((self.height - y - 5) / row_h).max(1) as usize;
        let start = self.scroll_start_at(y, teams.len(), visible, SCROLLBAR_X);
        for comp in teams.into_iter().skip(start).take(visible) {
            let b = [RIGHT_X, y, RIGHT_W, row_h];
            let hot = self.hit(b, Pin(comp.id.clone()));
            let pinned = p.pin.as_ref() == Some(&comp.id);
            if pinned || hot {
                self.pane(b, 0, if hot { HOVER } else { WELL }, None)?;
                self.fill([RIGHT_X, y, 2, row_h], SAGE)?;
            }
            self.fill([RIGHT_X + 13, y, RIGHT_W - 24, 1], LINE)?;
            let mut name_x = RIGHT_X + 13;
            if let Some((label, color)) = comps::comp_badge_label(comp) {
                let w = self.badge([RIGHT_X + 13, y + 4, 44, 22], label, None, color)?;
                name_x = RIGHT_X + 13 + w + 5;
            }
            self.text(
                [name_x, y + 5, RIGHT_X + 266 - name_x, 20],
                &comp.name,
                14,
                true,
                if pinned { SAGE } else { INK },
                false,
            )?;
            self.action([RIGHT_X + 382,y+1,32,28], Glyph::Next, CompDetail(Some(comp.id.clone())))?;
            let icon = [RIGHT_X + 270,y+7,16,16];
            self.icon(icon, source(comp.source))?;
            self.label([RIGHT_X + 290, y+5, 92, 20], source(comp.source), 12, MUTED, false)?;

            let mut units: Vec<_> = comp.units.iter().filter(|u| p.playable(&u.api_name)).collect();
            units.sort_by_key(|u| {
                let cost = p
                    .catalog
                    .as_ref()
                    .and_then(|c| c.assets.champion_costs.get(&u.api_name))
                    .copied()
                    .unwrap_or_default();
                std::cmp::Reverse((
                    unit_ids.contains(&u.api_name),
                    Some(&u.api_name) == comp.main_champion.as_ref(),
                    u.items.len(),
                    cost,
                ))
            });
            for (idx, u) in units.into_iter().take(9).enumerate() {
                let ux = RIGHT_X + 13 + idx as i32 * 44;
                let uy = y + 36;
                if u.stars == Some(3) {
                    for s in 0..3 {
                        self.glyph([ux + 3 + s * 9, uy - 9, 8, 8], Glyph::Star, GOLD)?;
                    }
                }
                let frame = [ux, uy, 34, 34];
                let edge = if unit_ids.contains(&u.api_name) {
                    SAGE
                } else {
                    self.cost(&u.api_name)
                };
                self.slab(frame, 4, edge, None)?;
                self.icon(inset(frame, 2), &u.api_name)?;
                for (k, item) in u.items.iter().take(3).enumerate() {
                    let slot = [ux + 1 + k as i32 * 11, uy + 24, 11, 11];
                    self.fill(inset(slot, -1), RAIL)?;
                    self.icon(slot, item)?;
                }
            }
            y += row_h;
        }
        Ok(())
    }

    pub(super) fn stats_status(&mut self, y: i32) -> Result<(), String> {
        use crate::tft::explorer::Failure;
        let msg = match &self.panel.stats.result {
            Some(Err(Failure::Offline)) => "Explorer offline. No cached query available.",
            Some(Err(Failure::Refused)) => "MetaTFT refused this request",
            Some(Err(_)) => "Could not read matching samples",
            _ => return self.status_message(y+8, Miso::Busy, "Loading MetaTFT data…", ""),
        };
        self.wash([RIGHT_X + 2,y,RIGHT_W - 4,36], 0x42db9a43, 0x08db9a43, true)?;
        self.fill([RIGHT_X + 2,y,3,36], GOLD)?;
        self.label([RIGHT_X + 14,y,RIGHT_W - 110,36], msg, 13, INK, false)?;
        if self.height - y < 288 {
            return self.button([RIGHT_X + RIGHT_W - 89, y+2, 76, 32], "Retry", Explore(Edit::Retry), false);
        }
        let top = y + 42 + (self.height - y - 288) / 3;
        self.status_message(top, Miso::Sad, "Could not reach stats feed", &format!("{} then R to retry", nav_chord(self.panel.settings)))?;
        self.button([RIGHT_X + RIGHT_W / 2 - 32, top+174, 64, 28], "Retry", Explore(Edit::Retry), false)
    }

    fn stat_row(&mut self, y: i32, row: &Entry, color: u32, peak: u64, total_games: u64) -> Result<i32, String> {
        let p = self.panel;
        let q = &p.stats.question;
        let id = &row.ids[0];
        let view = q.view;
        let unit = view.is_unit_view();
        let trait_row = view == View::Traits;
        let level_row = view == View::Levels;
        let thin = row.verdict == Verdict::Thin;
        let can_add_unit = q.can_add_unit(id);
        let can_exclude = q.exclusions.len() < stats::MAX_EXCLUSIONS;
        let edit = if unit {
            if q.is_holders_view() {
                Edit::AssignBoardItemsToUnit(id.clone())
            } else {
                Edit::AddUnit(id.clone(), None)
            }
        } else if trait_row {
            let at = row.at.map(stats::Step::exact);
            match (at, q.traits.iter().position(|(t, _)| t == id)) {
                (Some(at), Some(pos)) if q.traits[pos].1 == Some(at) => Edit::RemoveTrait(pos),
                _ => Edit::AddTrait(id.clone(), at),
            }
        } else if level_row {
            Edit::AddLevel(row.at.unwrap_or(8))
        } else {
            Edit::AddItems(q.active, row.ids.clone())
        };
        // Mirrors `excludeRow` in `src/full-app/tft/explorerQuery.ts`: a Holders row
        // excludes the subject item on that holder, not the champion.
        let holder_subject = (view == View::Holders)
            .then(|| q.board_items.first().cloned())
            .flatten();
        let holder_blocked = holder_subject
            .as_ref()
            .is_some_and(|item| stats::holder_carries_item(q, id, item));
        let exclusion = match holder_subject {
            Some(item) if !holder_blocked => Some(Exclusion::Item(item, Some(id.clone()))),
            Some(_) => None,
            None if trait_row => Some(Exclusion::Trait(id.clone(), row.at.map(stats::Step::exact))),
            None if level_row => row.at.map(|at| Exclusion::Level(stats::Step::exact(at))),
            None if unit => Some(Exclusion::Unit(stats::UnitTerm::new(id.clone(), None, false))),
            None if view == View::Items => Some(Exclusion::Item(id.clone(), q.active_unit().map(|u| u.id.clone()))),
            None => None,
        };
        let exclude_action = exclusion.filter(|ex| can_exclude && q.allows_exclusion(ex))
            .map(|ex| Explore(Edit::Exclude(ex)));
        // Build rows show held items as static icons; each other icon adds only that item
        // (mirrors the build row in `src/full-app/tft/TftExplorerAnswer.tsx`).
        let mut ids: Vec<(String, bool)> = row.ids.iter().map(|id| (id.clone(), false)).collect();
        if view == View::Builds {
            if let Some(u) = q.active_unit() {
                ids = stats::build_row_ids(&row.ids, &u.items);
            }
        }
        let row_left = if view == View::Builds && ids.len() > 1 {
            RIGHT_X + 13 + ids.len() as i32 * 30
        } else {
            RIGHT_X + 10
        };
        if (!unit || can_add_unit) && self.hit([row_left, y, LEDGER_END_X - row_left, 38], Explore(edit.clone())) {
            self.pane([row_left, y, (LEDGER_END_X - 6 - row_left).max(0), 38], 3, HOVER, None)?;
        }
        if trait_row || level_row {
            let b = [RIGHT_X + 13, y + 7, 24, 24];
            if trait_row {
                let at = row.at.unwrap_or(1);
                if let Some(c) = &p.catalog {
                    self.metal_hex(b, stats::breakpoint_tone(c, id, at))?;
                } else {
                    self.slab(b, 3, WELL, Some(LINE))?;
                }
                self.icon(inset(b, 6), id)?;
            } else {
                self.slab(b, 3, WELL, Some(LINE))?;
                let at = row.at.unwrap_or(0).to_string();
                self.label(b, &at, 12, INK, true)?;
            }
        } else {
            for (i, (item, held)) in ids.iter().enumerate() {
                let b = [RIGHT_X + 13 + i as i32 * 30, y + 5, 28, 28];
                if !held && ids.len() > 1 {
                    self.hit(b, BuildItem(item.clone(), row.ids.clone()));
                }
                self.icon(b, item)?;
                if thin {
                    // Keep low-sample icons readable instead of nearly blacking them out.
                    self.slab(b, 3, 0x330b0b0d, None)?;
                }
            }
        }
        if ids.len() == 1 && view != View::Builds {
            let title = if trait_row {
                let at = row.at.unwrap_or(1);
                let label = p.catalog.as_ref().map_or_else(|| format!("Tier {at}"), |c| stats::breakpoint_label(c, id, at));
                format!("{label} {}", name(p, id))
            } else if level_row {
                format!("Level {}", row.at.unwrap_or(0))
            } else {
                match row.copy {
                    2 => format!("2nd {}", name(p, id)),
                    3 => format!("3rd {}", name(p, id)),
                    _ => name(p, id).to_owned(),
                }
            };
            // Low-sample names keep their normal contrast; only confidence colour is dropped.
            let text_color = if unit { self.cost(id) } else { INK };
            let low_sample = thin;
            let secondary = if unit && !can_add_unit {
                Some("5/5 units")
            } else if low_sample {
                Some("Low sample")
            } else {
                None
            };
            let name_x = RIGHT_X + 48;
            let name_w = LEDGER_ITEM_X + LEDGER_ITEM_W - 4 - name_x;
            if let Some(note) = secondary {
                self.label([name_x, y + 2, name_w, 18], &title, 12, text_color, false)?;
                self.label([name_x, y + 20, name_w, 16], note, 12, MUTED, false)?;
            } else {
                self.text([name_x, y, name_w, 38], &title, 12, true, text_color, false)?;
            }
            if let Some(action) = &exclude_action {
                let b = [EXCLUDE_X, y + 2, 22, 28];
                let hot = self.hit(b, action.clone());
                if hot { self.slab(b, 4, HOVER, None)?; }
                self.glyph([EXCLUDE_X + 5, y + 10, 12, 12], Glyph::Exclude, MUTED)?;
            }
        }
        let [avg_col, change_col, top4_col, win_col, freq_col] = LEDGER_COLUMNS;
        let avg_color = if thin { MUTED } else { stats::place_color(row.avg) };
        self.text([avg_col.x, y, avg_col.w, 38], &format!("{:.2}", row.avg), 14, true, avg_color, true)?;
        for (col, rate) in [(top4_col, row.top4), (win_col, row.win)] {
            self.label([col.x, y, col.w, 38], &format!("{:.1}%", rate * 100.), 13, INK, true)?;
        }
        let games = if row.games >= 1_000_000 { games_count(row.games) } else { count(row.games) };
        self.label([freq_col.x, y, freq_col.w, 16], &games, 13, if thin { GOLD } else { INK }, true)?;
        let share = stats::frequency_share(row.games, total_games);
        self.label([freq_col.x, y + 15, freq_col.w, 15], &format!("{:.1}%", share * 100.), 12, MUTED, true)?;
        self.fill([freq_col.x + 13, y + 32, 56, 2], LINE_2)?;
        let bar = ((stats::frequency_bar(row.games, peak) * 56.).round() as i32).max(1);
        self.fill([freq_col.x + 13, y + 32, bar, 2], if thin { MUTED } else { SAGE_INK })?;
        if !thin {
            self.label(
                [change_col.x, y, change_col.w, 38],
                &row.change.map_or("–".into(), |v| format!("{v:+.2}")),
                17,
                color,
                true,
            )?;
        }
        let key = stats::row_key(row);
        let expanded = p.stats.expanded.as_deref() == Some(key.as_str());
        let toggle = [EXPAND_X, y + 4, 26, 30];
        let toggle_hot = self.hit(toggle, Explore(Edit::Expand(key.clone())));
        if toggle_hot { self.slab(toggle, 4, HOVER, None)?; }
        self.glyph([EXPAND_X + 7, y + 11, 12, 12], if expanded { Glyph::Up } else { Glyph::Down }, if toggle_hot { SAGE } else { MUTED })?;
        if !expanded {
            return Ok(stats::ROW_HEIGHT);
        }
        // Mirrors AnswerRows in src/full-app/tft/TftExplorerAnswer.tsx.
        let sy = y + stats::ROW_HEIGHT;
        let left = RIGHT_X + 48;
        self.label([left, sy + 4, 196, 16], "99% range for avg place", 12, MUTED, false)?;
        self.text([left, sy + 22, 96, 20], &format!("{:.2} – {:.2}", row.low, row.high), 15, true, INK, false)?;
        if thin {
            self.label([left + 98, sy + 22, 88, 20], "Low sample", 12, GOLD, false)?;
        }
        let right = RIGHT_X + RIGHT_W - 12;
        let add_right = if let Some(action) = exclude_action {
            let b = [right - 92, sy + 8, 92, 30];
            let hot = self.hit(b, action);
            self.slab(b, 3, if hot { HOVER } else { 0 }, Some(LINE_3))?;
            self.glyph([b[0] + 10, b[1] + 8, 14, 14], Glyph::Exclude, INK)?;
            self.text([b[0] + 30, b[1], b[2] - 34, b[3]], "Exclude", 13, true, INK, false)?;
            b[0] - 8
        } else {
            right
        };
        let b = [add_right - 100, sy + 8, 100, 30];
        let hot = self.hit(b, Explore(edit));
        self.slab(b, 3, if hot { 0x33c5e39e } else { SAGE_FILL }, Some(if hot { SAGE } else { SAGE_BORDER }))?;
        self.glyph([b[0] + 10, b[1] + 8, 14, 14], Glyph::Plus, SAGE_INK)?;
        self.text([b[0] + 30, b[1], b[2] - 34, b[3]], "Add filter", 13, true, SAGE_INK, false)?;
        self.fill([LEDGER_ITEM_X, y + stats::EXPANDED_ROW_HEIGHT - 5, right - LEDGER_ITEM_X, 1], LINE_2)?;
        Ok(stats::EXPANDED_ROW_HEIGHT)
    }
}

// Mirrors failed/partial/saved source notices in src/full-app/tft/TftExplorerTeams.tsx.
pub(super) fn explorer_teams_notes(
    p: &Panel,
) -> (Vec<String>, Vec<String>, Vec<String>) {
    let mut failed = Vec::new();
    let mut partial = Vec::new();
    let mut stale = Vec::new();
    if p.pin_failed {
        failed.push("Pin failed".into());
    }
    for s in super::super::plan::COMP_SOURCES {
        let meta = p.comp_meta(s);
        if p.comp_failed(s) {
            failed.push(super::comps::failure_copy(source(s), p.comp_failure(s)));
        } else if meta.is_some_and(|m| m.stale || m.old_set) {
            let label = match meta.and_then(|m| m.failure) {
                Some(kind) => format!(
                    "Saved {} ({})",
                    source(s),
                    super::comps::failure_copy(source(s), Some(kind))
                ),
                None => format!("Saved {}", source(s)),
            };
            stale.push(label);
        } else if meta.is_some_and(|m| m.failure.is_some()) {
            partial.push(format!(
                "Partial ({})",
                super::comps::failure_copy(source(s), meta.and_then(|m| m.failure))
            ));
        }
    }
    (failed, partial, stale)
}

#[cfg(test)]
mod tests {

    #[test]
    fn explorer_teams_reports_a_failed_pin() {
        let mut panel = Panel::default();
        assert!(!explorer_teams_notes(&panel).0.iter().any(|note| note == "Pin failed"));
        panel.pin_failed = true;
        assert!(explorer_teams_notes(&panel).0.iter().any(|note| note == "Pin failed"));
    }

    use super::*;
    use crate::overlay::render::tft::data::Update;
    use crate::overlay::render::tft::plan::{FeedMeta, RetryTarget};

    #[test]
    fn explorer_teams_notes_shows_failed_refresh_and_partial_metadata() {
        let comp = |id: &str, src: Source| -> Comp {
            serde_json::from_value(serde_json::json!({
                "id": id, "name": id, "tier": "S", "source": src, "source_url": "", "units": []
            }))
            .unwrap()
        };
        let mut p = Panel::default();
        p.receive(Update::CompSource(
            Source::MetaTft,
            vec![comp("metatft:a", Source::MetaTft)],
            FeedMeta { fetched_at: 100, stale: false, old_set: false, bundled: false, set: Some(19), failure: None },
        ));
        p.receive(Update::Failed(RetryTarget::Comps(Source::MetaTft), crate::tft::FailureKind::Offline));
        p.receive(Update::CompSource(
            Source::TftAcademy,
            vec![comp("tftacademy:b", Source::TftAcademy)],
            FeedMeta {
                fetched_at: 100, stale: false, old_set: false, bundled: false, set: Some(19),
                failure: Some(crate::tft::FailureKind::RateLimited),
            },
        ));
        p.receive(Update::CompSource(
            Source::LaCasita,
            vec![comp("lacasita:c", Source::LaCasita)],
            FeedMeta { fetched_at: 100, stale: true, old_set: false, bundled: false, set: Some(19), failure: Some(crate::tft::FailureKind::Offline) },
        ));
        let (failed, partial, stale) = explorer_teams_notes(&p);
        assert_eq!(failed, vec!["Can't reach MetaTFT"]);
        assert_eq!(partial, vec!["Partial (TFTAcademy is rate-limiting, try again in a minute)"]);
        assert_eq!(stale, vec!["Saved La Casita (Can't reach La Casita)"]);
    }

    #[test]
    fn empty_item_slots_all_open_the_item_picker() {
        let mut p = Panel::default();
        let mut filtered = stats::UnitTerm::new("DA_Kayle19".into(), Some(2), false);
        filtered.items.push("DA_GuinsoosRageblade".into());
        p.stats.question.units.push(filtered);
        let excluded = stats::UnitTerm::new("DA_Braum19".into(), None, false);
        p.stats.question.exclusions.push(Exclusion::Unit(excluded.clone()));

        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(EXPLORER_WIDTH, 600).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut canvas = Canvas::new(Target::Gdi(&surface), &p, 600);
        canvas.unit_card(&p.stats.question.units[0], 0, false, 0).unwrap();
        let filter_slots = canvas
            .hits
            .iter()
            .filter(|(_, a)| *a == Explore(Edit::Pick(Picker::Item(0))))
            .count();
        assert_eq!(filter_slots, 2, "two empty slots on a 1-item filter card should both open the picker");

        canvas.hits.clear();
        canvas.unit_card(&excluded, 0, true, 0).unwrap();
        let excl_slots = canvas
            .hits
            .iter()
            .filter(|(_, a)| *a == Explore(Edit::Pick(Picker::ExcludedItem(0))))
            .count();
        assert_eq!(excl_slots, 3, "all three empty slots on an exclusion card should open the picker");
    }

    #[test]
    fn min_games_slider_offers_every_value_at_once() {
        let p = Panel::default();
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(EXPLORER_WIDTH, 600).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut canvas = Canvas::new(Target::Gdi(&surface), &p, 600);
        canvas.min_games_slider(0).unwrap();
        let actions: Vec<_> = canvas.hits.iter().map(|(_, a)| a.clone()).collect();
        assert_eq!(actions, stats::MIN_GAMES_CHOICES.map(|value| Explore(Edit::MinGames(value))));
        for pair in canvas.hits.windows(2) {
            assert!(pair[0].0[0] + pair[0].0[2] <= pair[1].0[0], "stops must not overlap");
        }
    }

    #[test]
    fn exclude_clear_all_has_no_hit_target_when_empty() {
        let mut p = Panel::default();
        p.stats.question.units.push(stats::UnitTerm::new("DA_Kayle19".into(), None, false));
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(EXPLORER_WIDTH, 600).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut canvas = Canvas::new(Target::Gdi(&surface), &p, 600);
        canvas.explorer_terms(0).unwrap();
        assert!(
            !canvas.hits.iter().any(|(_, a)| *a == Explore(Edit::ClearExclusions)),
            "Clear all beside Exclude must have no hit target when there are no exclusions"
        );

        p.stats.question.exclusions.push(Exclusion::Unit(stats::UnitTerm::new("DA_Braum19".into(), None, false)));
        let mut canvas = Canvas::new(Target::Gdi(&surface), &p, 600);
        canvas.explorer_terms(0).unwrap();
        assert_eq!(
            canvas.hits.iter().filter(|(_, a)| *a == Explore(Edit::ClearExclusions)).count(),
            1,
            "Clear all beside Exclude should have one hit target when exclusions exist"
        );
    }
}
