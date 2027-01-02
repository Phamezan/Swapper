use super::*;
use crate::tft::items::{alt_build_carries, carry_items, is_thiefs_gloves};

// Mutes inactive units: unmatched in the roster, or at their star target.
const DIM: u32 = 0xb70b0b0d;

/// (tier from the chosen source, augment id)
type TieredAugment<'a> = (Option<&'a str>, &'a str);

/// One row of the comp guide strip's augment list.
enum StripRow<'a> {
    Title(&'static str),
    /// `true` starts a new rarity, which the collapsed strip marks with a line.
    Icons(Vec<TieredAugment<'a>>, bool),
}

pub(super) fn metal(tone: u8) -> (u8, u32) {
    match tone {
        6 => (5, 0xffcfe9f2),
        5 => (4, 0xffe8c25a),
        4 => (3, 0xffe0855a),
        3 => (2, 0xffd5dee6),
        _ => (1, 0xffefac75),
    }
}

pub(super) fn metal_tone(color: u32) -> Option<u8> {
    match color {
        0xffcfe9f2 => Some(6),
        0xffe8c25a => Some(5),
        0xffe0855a => Some(4),
        0xffd5dee6 => Some(3),
        0xffefac75 => Some(1),
        _ => None,
    }
}

/// A fielded trait with its reached metal and next breakpoint.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct TraitRow {
    /// Metal rank; 0 when inactive.
    pub(super) rank: u8,
    pub(super) count: u16,
    pub(super) id: String,
    /// Metal colour; 0 when inactive.
    pub(super) color: u32,
    /// First breakpoint above the fielded count.
    pub(super) next: Option<u8>,
}

fn trait_breaks_and_colors<'a>(
    c: &'a crate::tft::model::Catalog,
    id: &str,
) -> (&'a [u8], &'a [u8]) {
    let fallback = c.assets.set == 19
        && id == super::plan::BEACH_POP_TRAIT
        && c.trait_breakpoints
            .get(id)
            .is_none_or(|b| b.iter().all(|&need| need == 0));
    if fallback {
        (&super::plan::BEACH_POP_BREAKPOINTS, &super::plan::BEACH_POP_COLORS)
    } else {
        (
            c.trait_breakpoints.get(id).map_or(&[], Vec::as_slice),
            c.assets.trait_colors.get(id).map_or(&[], Vec::as_slice),
        )
    }
}

/// Every trait fielded by `units`: active first (metal rank, then count, strongest first),
/// then inactive by fewest missing units to the first breakpoint, higher count, then name.
pub(super) fn all_traits<'a>(
    c: &crate::tft::model::Catalog,
    units: impl Iterator<Item = &'a Unit>,
) -> Vec<TraitRow> {
    let mut totals = BTreeMap::new();
    for u in units {
        let mut rows = c
            .champion_traits
            .get(&u.api_name)
            .cloned()
            .unwrap_or_default();
        for id in u.items.iter().filter_map(|id| c.item_traits.get(id)) {
            rows.entry(id.clone()).or_insert(1);
        }
        for (id, n) in rows {
            *totals.entry(id).or_insert(0u16) += n as u16;
        }
    }
    let mut active = Vec::new();
    let mut inactive = Vec::new();
    for (id, count) in totals {
        if count == 0 {
            continue;
        }
        let (breaks, colors) = trait_breaks_and_colors(c, &id);
        let mut reached = 0u8;
        let mut tone = 0u8;
        for (i, &need) in breaks.iter().enumerate() {
            if need > reached && u16::from(need) <= count {
                reached = need;
                tone = colors.get(i).copied().unwrap_or([1, 3, 5, 6][i.min(3)]);
            }
        }
        let next = breaks
            .iter()
            .copied()
            .filter(|&need| need > 0 && u16::from(need) > count)
            .min();
        if reached > 0 {
            let (rank, color) = metal(tone);
            active.push(TraitRow { rank, count, id, color, next });
        } else {
            let first = breaks.iter().copied().filter(|&need| need > 0).min();
            let missing = first.map_or(u16::MAX, |need| u16::from(need).saturating_sub(count));
            let label = c
                .assets
                .traits
                .get(&id)
                .map_or_else(|| id.clone(), |a| a.name.clone());
            inactive.push((
                missing,
                std::cmp::Reverse(count),
                label,
                TraitRow { rank: 0, count, id, color: 0, next },
            ));
        }
    }
    active.sort_by_key(|row| std::cmp::Reverse((row.rank, row.count)));
    inactive.sort_by(|a, b| (a.0, a.1, &a.2, &a.3.id).cmp(&(b.0, b.1, &b.2, &b.3.id)));
    active
        .into_iter()
        .chain(inactive.into_iter().map(|(_, _, _, row)| row))
        .collect()
}

/// Active traits as (rank, fielded count, id, metal colour), strongest first.
pub(super) fn active_traits<'a>(c: &crate::tft::model::Catalog, units: impl Iterator<Item = &'a Unit>) -> Vec<(u8, u16, String, u32)> {
    all_traits(c, units)
        .into_iter()
        .filter(|row| row.rank > 0)
        .map(|row| (row.rank, row.count, row.id, row.color))
        .collect()
}

const BOARD_TOP: i32 = 87;
const TRAIT_PAD: i32 = 5;
const TRAIT_ROW_HEIGHT: i32 = 30;
const TRAIT_ROW_PITCH: i32 = 34;
/// From the filter bar to the pool search, and from the search to the first pool row.
const POOL_TOP: i32 = 45;
const POOL_ROWS_TOP: i32 = 39;

/// Team size beside the planner title. An empty board needs no count.
fn unit_count(n: usize) -> Option<String> {
    match n {
        0 => None,
        1 => Some("1 unit".into()),
        n => Some(format!("{n} units")),
    }
}

/// Collapsed pin keeps item rows only for units the user starred (2 or 3 stars) in the plan.
fn folded_shows_items(u: &Unit) -> bool {
    u.stars.is_some_and(|s| s >= 2)
}

/// Hit box for the Done/Undo button on a planner portrait.
/// Collapsed strip uses the bottom-right corner (16x16, 1px overhang, clear of neighbours at 12 units).
/// Open planner board uses the free top-left corner so item slots (bottom) and unlock lock (top-right)
/// stay usable and the button stays strictly inside its own hex hit cell.
pub(super) fn done_button_box(b: Box2, edit: bool, row_step: Option<i32>) -> Box2 {
    let [x, y, w, h] = b;
    if edit {
        let d = if h >= 50 { 18 } else { 16 };
        let dy = match (row_step.is_some(), h >= 50) {
            (true, true) => 10,
            (true, false) => 8,
            (false, _) => 2,
        };
        [x, y + dy, d, d]
    } else {
        let d = 16;
        [x + w - d + 1, y + h - d + 1, d, d]
    }
}

pub(super) fn board_cell(center: i32, y: i32, i: u8, small: bool) -> (Box2, i32) {
    let (w, h, step) = if small { (37, 36, 39) } else { (49, 54, 48) };
    let origin = center - (w + 3) * 15 / 4;
    let row = i as i32 / 7;
    (
        [
            origin + (i as i32 % 7) * (w + 3) + (row % 2) * (w + 3) / 2,
            y + row * step,
            w,
            h,
        ],
        step,
    )
}

fn unit_slot(units: &[Unit], target: &Unit) -> (Option<u8>, usize) {
    let index = units
        .iter()
        .position(|u| std::ptr::eq(u, target))
        .unwrap_or_default();
    (target.board_index, index)
}

fn matches_done_hover(hover: Option<&Action>, slot: (Option<u8>, usize)) -> bool {
    matches!(hover, Some(ToggleDone(c, idx)) if match slot.0 {
        Some(_) => *c == slot.0,
        None => c.is_none() && *idx == slot.1,
    })
}

impl Canvas<'_> {
    fn draw_done_button(
        &mut self,
        b: Box2,
        u: &Unit,
        edit: bool,
        row_step: Option<i32>,
    ) -> Result<(), String> {
        let btn = done_button_box(b, edit, row_step);
        let slot = unit_slot(&self.panel.units, u);
        let btn_hot = self.hit(btn, ToggleDone(slot.0, slot.1));
        let fill = if btn_hot { 0xff34343c } else { HOVER };
        let edge = if btn_hot { 0x99ffffff } else { 0x55ffffff };
        self.slab(btn, 4, fill, Some(edge))?;
        let icon = if self.panel.reached(u) {
            Glyph::Undo
        } else {
            Glyph::Check
        };
        self.glyph(inset(btn, 3), icon, INK)
    }

    fn lock(&self, [x, y, w, _]: Box2, id: &str) -> Result<(), String> {
        if self
            .panel
            .catalog
            .as_ref()
            .and_then(|c| c.assets.champion_cards.get(id))
            .is_some_and(|card| card.unlock.is_some())
        {
            let d = (w / 3).clamp(10, 13);
            let b = [x + w - d, y, d, d];
            self.slab(b, d / 2, RAIL, None)?;
            self.glyph(inset(b, 1), Glyph::Lock, INK)?;
        }
        Ok(())
    }

    fn gear_slot(&mut self, b: Box2, u: &Unit, j: usize) -> Result<(), String> {
        if let Some(cell) = u.board_index {
            let hot = self.hit(b, ItemSlot(Some((cell,j))));
            self.slab(inset(b,-1), 2, RAIL, Some(if hot { SAGE } else { LINE }))?;
        }
        if let Some(id) = u.items.get(j) { self.icon(b,id) }
        else { self.glyph(inset(b,1), Glyph::Plus, MUTED) }
    }

    fn face(&mut self, b: Box2, u: &Unit, hot: bool, edit: bool, row_step: Option<i32>, show_items: bool) -> Result<(), String> {
        let [x, y, w, h] = b;
        self.portrait(b, &u.api_name, hot)?;
        if !self.panel.playable(&u.api_name) { return Ok(()); }
        if (edit || self.panel.folded) && self.panel.reached(u) { self.polygon(self.rect(b), DIM)?; }
        let stars = u.stars.filter(|&s| s > 0).map(|s| i32::from(s.clamp(1, 4)));
        // In staggered rows the portrait tips interlock. Reserve disjoint
        // horizontal bands for badges, including the item outline.
        let (top, d, bottom, size) = if let Some(step) = row_step {
            let d = (w / 5).min(10);
            if let Some(stars) = stars {
                self.slab([x + (w - stars*d)/2 - 2, y, stars*d + 4, d + 1], 3, RAIL, None)?;
            }
            (y, d, y + step.min(h) - 2, w / 4)
        } else {
            let d = (w / 3).min(11);
            (y - d + 2, d, y + h, (w / 3).min(16))
        };
        if let Some(stars) = stars {
            for j in 0..stars {
                self.glyph(
                    [x + (w - stars * d) / 2 + j * d, top, d, d],
                    Glyph::Star,
                    0xffffd477,
                )?;
            }
        }
        let btn_hot = edit && matches_done_hover(self.hover.as_ref(), unit_slot(&self.panel.units, u));
        let editing = edit
            && self.drag.is_none()
            && (hot
                || btn_hot
                || matches!(self.hover, Some(ItemSlot(Some((i,_)))) if Some(i) == u.board_index));
        let slots = if show_items || editing { (u.items.len() + usize::from(editing)).min(3) } else { 0 };
        let left = x + (w - size * slots as i32) / 2;
        for j in 0..slots {
            let slot = [left + j as i32 * size, bottom - size, size, size];
            if edit && self.drag.is_none() { self.gear_slot(slot, u, j)?; }
            else {
                self.fill(inset(slot, -1), RAIL)?;
                self.icon(slot, &u.items[j])?;
            }
        }
        self.lock([x, y + 8, w, h], &u.api_name)?;
        if edit && self.drag.is_none() && (hot || btn_hot) {
            self.draw_done_button(b, u, true, row_step)?;
        }
        Ok(())
    }

    pub(super) fn board(
        &mut self,
        center: i32,
        y: i32,
        units: &[Unit],
        editable: bool,
        small: bool,
    ) -> Result<(), String> {
        let cell = |i: u8| board_cell(center, y, i, small);
        // The ribbon under the editable board shows these units' items, so the board leaves
        // them out. Hovering one still brings up its item slots.
        let ribbon = if editable { ribbon_units(self.panel) } else { Vec::new() };
        for i in 0..28 {
            let (b, step) = cell(i);
            let w = b[2];
            let hot = editable && self.hit([b[0], b[1], w, step], Cell(i)) && self.drag.is_none();
            if let Some(u) = units.iter().find(|u| u.board_index == Some(i)) {
                let crowded = units.iter().filter_map(|other| other.board_index).any(|j| {
                    (i / 7).abs_diff(j / 7) == 1 && (cell(j).0[0] - b[0]).abs() < w
                });
                let in_ribbon = ribbon.iter().any(|r| std::ptr::eq(*r, u));
                self.face(b, u, hot, editable, crowded.then_some(step), !in_ribbon)?;
            } else {
                self.polygon(self.rect(b), if hot { SAGE } else { 0xff434954 })?;
                self.hex_pane(inset(b, 1), if hot { 0xff3c4734 } else { 0xff191e27 })?;
            }
        }
        if editable && self.drag.is_some() {
            if let Some(i) = self.drag.and_then(|d| d.target) {
                let (b, _) = cell(i);
                let points = hex_points(self.rect(b));
                #[cfg(feature = "d2d")]
                if let Target::Gpu(g) = self.surface {
                    let mut outline = points.to_vec();
                    outline.push(points[0]);
                    g.path(&outline, SAGE, Some(3. * self.scale))?;
                }
                #[allow(irrefutable_let_patterns)]
                if let Target::Gdi(s) = self.surface {
                    s.with_pen(SAGE, 3. * self.scale, |pen| unsafe {
                        GdipDrawPolygon(s.graphics, pen, points.as_ptr(), 6)
                    })?;
                }
                if self.panel.at(i).is_none() {
                    self.glyph(inset(b, 10), Glyph::Down, SAGE)?;
                }
            }
        }
        Ok(())
    }

    /// Returns the height added by trait rows past the first.
    pub(super) fn traits(&mut self, y: i32) -> Result<i32, String> {
        let p = self.panel;
        let Some(c) = &p.catalog else { return Ok(0) };
        let rows = active_traits(c, p.roll_units());
        if rows.is_empty() {
            self.label(
                [13, y, 400, 24],
                "Active traits appear here",
                12,
                MUTED,
                false,
            )?;
            return Ok(0);
        }
        let pitch = (400 / rows.len().min(12) as i32).clamp(32, 49);
        let extra = (rows.len() as i32 - 1) / 12 * 27;
        for (j, (_, n, id, color)) in rows.into_iter().enumerate() {
            let x = 13 + j as i32 % 12 * pitch;
            let b = [x, y + j as i32 / 12 * 27, pitch - if pitch < 44 { 3 } else { 6 }, 24];
            let hot = self.hit(b, Detail(id.clone()));
            let count = n.to_string();
            self.trait_chip(b, &id, name(p, &id), Some(&count), color, hot)?;
        }
        Ok(extra)
    }

    #[allow(clippy::too_many_arguments)]
    fn side_strip_shell(
        &mut self,
        width: i32,
        height: i32,
        collapsed: bool,
        limit: usize,
        item_hits: usize,
        toggle: Action,
        scrollbar: Option<(i32, i32, usize, usize, usize)>,
        draw_rows: impl FnOnce(&mut Self, i32, bool) -> Result<(), String>,
    ) -> Result<(), String> {
        let p = self.panel;
        let on_left = self.offset != 0;
        let x = if on_left { -width } else { p.width() };
        // Items come first in `hits`, then the handle. Keyboard focus on either shows the handle.
        let focused = self.focus.is_some_and(|i| (self.hits.len()..=self.hits.len() + item_hits).contains(&i));
        let handle_w = if p.side_strip_hot || focused { Panel::SIDE_STRIP_HANDLE } else { 0 };
        let handle = [if on_left { x - handle_w } else { x + width }, BOARD_TOP, handle_w, height];
        let strip = [x.min(handle[0]), BOARD_TOP, width + handle_w, height];
        self.side_strip = Some((strip, limit));
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.side_strip_backdrop(self.rect(strip), self.scale)?;
        }
        self.pane(strip, 6, 0xff141419, Some(LINE))?;
        draw_rows(self, x, collapsed)?;
        // Hidden, the handle keeps an empty hit so keyboard focus never shifts.
        let hot = self.hit(handle, toggle);
        if handle_w > 0 {
            let [hx, hy, hw, hh] = handle;
            if hot {
                self.slab([hx + 2, hy + 2, hw - 4, hh - 4], 4, HOVER, None)?;
            }
            self.fill([if on_left { hx + hw - 1 } else { hx }, hy + 1, 1, hh - 2], LINE)?;
            let arrow = if on_left == collapsed { Glyph::Back } else { Glyph::Next };
            self.glyph([hx + 1, hy + hh / 2 - 6, 12, 12], arrow, if hot { INK } else { MUTED })?;
        }
        if let Some((top, track, shown, total, first)) = scrollbar {
            if limit > 0 && shown > 0 && total > 0 {
                let thumb = (track * shown as i32 / total as i32).max(12).min(track);
                let y = top + (track - thumb) * first as i32 / limit as i32;
                self.slab([x + width - 6, y, 2, thumb], 1, 0xff696970, None)?;
            }
        }
        Ok(())
    }

    fn planner_trait_strip(&mut self) -> Result<(), String> {
        let p = self.panel;
        let width = p.planner_trait_width();
        if width == 0 || self.gutter == 0 { return Ok(()); }
        let Some(c) = &p.catalog else { return Ok(()) };
        let rows = all_traits(c, p.roll_units());
        let shown = ((self.height - BOARD_TOP - TRAIT_PAD * 2) / TRAIT_ROW_PITCH)
            .max(0) as usize;
        let shown = shown.min(rows.len());
        let limit = rows.len() - shown;
        let first = p.planner_trait_offset.min(limit);
        let height = TRAIT_PAD * 2 + shown as i32 * TRAIT_ROW_PITCH - (TRAIT_ROW_PITCH - TRAIT_ROW_HEIGHT);
        let top = BOARD_TOP + TRAIT_PAD;
        let collapsed = p.settings.planner_traits_collapsed;
        let pad = if collapsed { 3 } else { 5 };
        let row_width = width - pad * 2 - if limit == 0 { 0 } else { 4 };
        let track = shown as i32 * TRAIT_ROW_PITCH - 4;
        self.side_strip_shell(
            width,
            height,
            collapsed,
            limit,
            shown,
            TogglePlannerTraits,
            Some((top, track, shown, rows.len(), first)),
            |canvas, x, collapsed| {
                for (i, row) in rows.iter().skip(first).take(shown).enumerate() {
                    let b = [x + pad, top + i as i32 * TRAIT_ROW_PITCH, row_width, TRAIT_ROW_HEIGHT];
                    let action = Detail(row.id.clone());
                    if canvas.focus == Some(canvas.hits.len()) {
                        canvas.hover = Some(action.clone());
                    }
                    let hot = canvas.hit(b, action);
                    canvas.plan_trait_chip(b, name(canvas.panel, &row.id), row, hot, collapsed)?;
                }
                Ok(())
            },
        )
    }

    pub(super) fn comp_guide_strip(&mut self, comp: &Comp) -> Result<bool, String> {
        const PAD_X: i32 = 8;
        const PAD_Y: i32 = 6;
        const TITLE_H: i32 = 20;
        const HAIRLINE_H: i32 = 9;
        const ICON: i32 = 24;
        const CAR_ROW_H: i32 = 26;
        const CAR_RANK_W: i32 = 10;
        const CAR_GAP: i32 = 12;
        const CAR_ITEM_W: i32 = CAR_RANK_W + 2 + ICON + CAR_GAP;
        const AUG_MAX_PITCH: i32 = 28;
        const AUG_MIN_PITCH: i32 = 25;
        const TIER_W: i32 = 14;

        let p = self.panel;
        if p.comp_guide_strip_comp().is_none() {
            return Ok(false);
        }
        let need = Panel::COMP_GUIDE_STRIP_WIDTH + Panel::SIDE_STRIP_HANDLE;
        if self.gutter < need {
            return Ok(false);
        }
        let width = p.side_strip_width();
        let collapsed = p.settings.comp_guide_collapsed;
        let has_car = !comp.carousel.is_empty();
        let has_aug = !comp.augments.is_empty();
        let max_h = (self.height - BOARD_TOP).max(0);
        let car_cols = if collapsed {
            1
        } else {
            ((width - PAD_X * 2 + CAR_GAP) / CAR_ITEM_W).max(1) as usize
        };
        let car_rows = if has_car { comp.carousel.len().div_ceil(car_cols) } else { 0 };
        let car_row_pitch = if collapsed { 26 } else { 28 };
        let car_block_h = if has_car {
            (if collapsed { 0 } else { TITLE_H })
                + car_rows as i32 * car_row_pitch
                - (car_row_pitch - CAR_ROW_H)
        } else {
            0
        };
        let mid_h = if has_car && has_aug { HAIRLINE_H } else { 0 };
        let aug_top_rel = PAD_Y + car_block_h + mid_h;
        let avail_aug = (max_h - aug_top_rel - PAD_Y).max(0);
        let aug_cols = if collapsed { 2 } else { 1 };
        let mut aug_rows = Vec::new();
        for (gi, (title, group)) in comp_augment_groups(p, &comp.augments).into_iter().enumerate() {
            if !collapsed {
                aug_rows.push(StripRow::Title(title));
            }
            for (i, row) in group.chunks(aug_cols).enumerate() {
                aug_rows.push(StripRow::Icons(row.to_vec(), gi > 0 && i == 0));
            }
        }
        let aug_rows_total = aug_rows.len();
        let fit_rows = |pitch: i32| -> usize {
            let gap = pitch - ICON;
            ((avail_aug + gap) / pitch).max(0) as usize
        };
        let aug_pitch = if aug_rows_total == 0 {
            AUG_MAX_PITCH
        } else if fit_rows(AUG_MAX_PITCH) >= aug_rows_total {
            AUG_MAX_PITCH
        } else {
            let gap = AUG_MIN_PITCH - ICON;
            let ideal = if aug_rows_total > 1 {
                (avail_aug + gap) / aug_rows_total as i32
            } else {
                AUG_MAX_PITCH
            };
            ideal.clamp(AUG_MIN_PITCH, AUG_MAX_PITCH)
        };
        let shown_rows = if has_aug { fit_rows(aug_pitch).min(aug_rows_total) } else { 0 };
        let limit = aug_rows_total.saturating_sub(shown_rows);
        let first = p.comp_guide_offset.min(limit);
        let aug_block_h = if shown_rows > 0 {
            shown_rows as i32 * aug_pitch - (aug_pitch - ICON)
        } else {
            0
        };
        let height = (aug_top_rel + aug_block_h + PAD_Y).min(max_h);
        let shown_augs: usize = aug_rows
            .iter()
            .skip(first)
            .take(shown_rows)
            .map(|row| match row {
                StripRow::Title(_) => 0,
                StripRow::Icons(row, _) => row.len(),
            })
            .sum();
        let item_hits = comp.carousel.len() + shown_augs;
        let aug_top = BOARD_TOP + aug_top_rel;
        let aug_track = if shown_rows > 0 {
            shown_rows as i32 * aug_pitch - (aug_pitch - ICON)
        } else {
            0
        };
        let scrollbar = has_aug.then_some((aug_top, aug_track, shown_rows, aug_rows_total, first));
        self.side_strip_shell(
            width,
            height,
            collapsed,
            limit,
            item_hits,
            ToggleCompGuide,
            scrollbar,
            |canvas, x, collapsed| {
                let mut y = BOARD_TOP + PAD_Y;
                if has_car {
                    if !collapsed {
                        canvas.text([x + PAD_X, y, width - PAD_X * 2, TITLE_H], "Carousel", 13, true, INK, false)?;
                        y += TITLE_H;
                    }
                    for (ri, group) in comp.carousel.chunks(car_cols).enumerate() {
                        let ry = y + ri as i32 * car_row_pitch;
                        for (ci, id) in group.iter().enumerate() {
                            let idx = ri * car_cols + ci;
                            let ix = if collapsed {
                                x + (width - (CAR_RANK_W + 2 + ICON)) / 2
                            } else {
                                x + PAD_X + ci as i32 * CAR_ITEM_W
                            };
                            let hit_box = [ix, ry, CAR_RANK_W + 2 + ICON, CAR_ROW_H];
                            let action = Detail(id.clone());
                            if canvas.focus == Some(canvas.hits.len()) {
                                canvas.hover = Some(action.clone());
                            }
                            let hot = canvas.hit(hit_box, action);
                            if hot {
                                canvas.slab(inset(hit_box, -1), 4, HOVER, None)?;
                            }
                            canvas.text([ix, ry, CAR_RANK_W, CAR_ROW_H], &(idx + 1).to_string(), 12, true, SAGE, true)?;
                            canvas.icon([ix + CAR_RANK_W + 2, ry + 1, ICON, ICON], id)?;
                        }
                    }
                    y += car_rows as i32 * car_row_pitch - (car_row_pitch - CAR_ROW_H);
                }
                if has_car && has_aug {
                    let pad = if collapsed { 6 } else { PAD_X };
                    canvas.fill([x + pad, y + 4, width - pad * 2, 1], LINE)?;
                    y += HAIRLINE_H;
                }
                if has_aug {
                    let pad_x = if collapsed { if limit > 0 { 4 } else { 6 } } else { PAD_X };
                    let scroll_reserve = if limit > 0 { 4 } else { 0 };
                    let row_w = width - pad_x * 2 - scroll_reserve;
                    for (ri, row) in aug_rows.iter().skip(first).take(shown_rows).enumerate() {
                        let ry = y + ri as i32 * aug_pitch;
                        let (group, new_rarity) = match row {
                            StripRow::Title(title) => {
                                canvas.text([x + PAD_X, ry, width - PAD_X * 2, ICON], title, 13, true, INK, false)?;
                                continue;
                            }
                            StripRow::Icons(group, new_rarity) => (group, *new_rarity),
                        };
                        if collapsed && new_rarity && ri > 0 {
                            canvas.fill([x + 6, ry - (aug_pitch - ICON + 1) / 2, width - 12, 1], LINE)?;
                        }
                        for (ci, &(tier, id)) in group.iter().enumerate() {
                            let action = Detail(id.to_owned());
                            if canvas.focus == Some(canvas.hits.len()) {
                                canvas.hover = Some(action.clone());
                            }
                            if collapsed {
                                let bx = x + pad_x + ci as i32 * (ICON + 4);
                                let b = [bx, ry, ICON, ICON];
                                let hot = canvas.hit(b, action);
                                if hot {
                                    canvas.slab(inset(b, -1), 4, HOVER, None)?;
                                }
                                canvas.icon(b, id)?;
                            } else {
                                let b = [x + pad_x, ry, row_w, ICON];
                                let hot = canvas.hit(b, action);
                                if hot {
                                    canvas.slab([b[0] - 2, b[1] - 1, b[2] + 4, b[3] + 2], 4, HOVER, None)?;
                                }
                                let tone = reference::tone(tier.unwrap_or(""));
                                canvas.text([b[0], b[1], TIER_W, ICON], tier.unwrap_or("–"), 12, true, tone, true)?;
                                let ix = b[0] + TIER_W + 2;
                                canvas.icon([ix, b[1], ICON, ICON], id)?;
                                canvas.label([ix + ICON + 6, b[1], (row_w - TIER_W - ICON - 8).max(20), ICON], name(canvas.panel, id), 12, INK, false)?;
                            }
                        }
                    }
                }
                Ok(())
            },
        )?;
        Ok(true)
    }

    pub(super) fn folded(&mut self) -> Result<(), String> {
        let p = self.panel;
        if p.roll_units().next().is_none() {
            self.badge([318, 53, 70, 22], FOLD_CHORD, None, SAGE)?;
            self.hit([318, 53, 70, 22], Open(Tab::Plan));
            let mini = [394, 53, 22, 22];
            let mini_hot = self.hit(mini, ToggleMini);
            self.slab(
                mini,
                5,
                if mini_hot { HOVER } else { DEEP_WELL },
                Some(if mini_hot { SAGE } else { LINE_2 }),
            )?;
            self.glyph(inset(mini, 4), Glyph::Back, if mini_hot { SAGE } else { TEXT_3 })?;
            let label = "Open planner";
            self.label([12, 45, 296, 38], label, 14, SAGE, false)?;
            let w = self.measure_text(label, 14, false)?;
            self.hit([8, 45, w + 20, 38], Open(Tab::Plan));
            return Ok(());
        }
        let team = ranked_units(p);
        let pitch = (400 / team.len().clamp(1, 12) as i32).min(50);
        let mut hovered_done: Option<(Box2, &Unit)> = None;
        for (i, row) in team.chunks(12).enumerate() {
            for (j, u) in row.iter().enumerate() {
                let w = (pitch - 3).min(42);
                let b = [13 + j as i32 * pitch, 62 + i as i32 * 68, w, w + 4];
                let portrait_idx = self.hits.len();
                self.hit(b, Open(Tab::Plan));
                let portrait_hot = self.hover_index == Some(portrait_idx)
                    && self.hover == Some(Open(Tab::Plan));
                let btn_hot = matches_done_hover(self.hover.as_ref(), unit_slot(&p.units, u));
                if p.playable(&u.api_name) && (portrait_hot || btn_hot) {
                    hovered_done = Some((b, *u));
                }
                self.face(b, u, false, false, None, folded_shows_items(u))?;
            }
        }
        if let Some((b, u)) = hovered_done {
            self.draw_done_button(b, u, false, None)?;
        }
        let order = p.carousel();
        if !order.is_empty() {
            let y = self.height - 38;
            self.fill([2, y, 422, 1], LINE)?;
            self.hit([13, y, 64, 36], Open(Tab::Plan));
            self.label([13, y, 64, 36], "Carousel", 12, MUTED, false)?;
            let pitch = (314 / order.len() as i32).min(44);
            for (j, id) in order.iter().enumerate() {
                let x = 74 + j as i32 * pitch;
                self.hit([x, y + 2, (pitch - 2).clamp(20, 38), 34], Open(Tab::Plan));
                self.text([x, y, 15, 36], &(j+1).to_string(), 12, true,
                    if j == 0 { SAGE } else { MUTED }, true)?;
                self.icon([x+15, y+8, 21, 21], id)?;
            }
            self.hit([398, y + 10, 16, 16], Open(Tab::Plan));
            self.glyph([398, y+10, 16, 16], Glyph::Down, MUTED)?;
        }
        Ok(())
    }

    fn ribbon_slots(&mut self, b: Box2, items: &[String], editable: Option<&Unit>) -> Result<(), String> {
        let [x, y, _, _] = b;
        if let Some(glove) = items.iter().find(|id| is_thiefs_gloves(id)) {
            let b = [x, y, 92, 20];
            self.slab(b, 3, 0x1ef0b45a, Some(GOLD))?;
            self.icon([x + 2, y + 2, 16, 16], glove)?;
            self.text([x + 22, y, 26, 20], "TG", 12, true, GOLD, false)?;
            self.text([x + 52, y, 38, 20], "3/3", 12, true, MUTED, true)?;
            return Ok(());
        }
        for j in 0..3 {
            let slot = [x + j as i32 * 31, y, 24, 24];
            if let Some(u) = editable {
                if let Some(cell) = u.board_index {
                    let hot = self.hit(slot, ItemSlot(Some((cell, j))));
                    self.slab(slot, 2, RAIL, Some(if hot { SAGE } else { LINE }))?;
                }
                if let Some(id) = items.get(j) { self.icon(slot, id)?; }
                else { self.glyph(inset(slot, 2), Glyph::Plus, MUTED)?; }
            } else {
                self.slab(slot, 2, RAIL, Some(LINE))?;
                if let Some(id) = items.get(j) { self.icon(slot, id)?; }
                else { self.glyph(inset(slot, 2), Glyph::Plus, MUTED)?; }
            }
        }
        Ok(())
    }

    fn ribbon(&mut self, y: i32) -> Result<i32, String> {
        let p = self.panel;
        let alt_carries = p.guide.as_ref().map(alt_build_carries).unwrap_or_default();
        let height = if alt_carries.is_empty() { 48 } else { 72 };
        for (i, u) in ribbon_units(p).into_iter().enumerate() {
            let x = 2 + i as i32 * 141;
            let color = self.cost(&u.api_name);
            let hot = self.hit([x, y, 140, height], Detail(u.api_name.clone()));
            self.fill([x, y, 140, height], if hot { HOVER } else { RAISED })?;
            self.fill([x, y, 140, 2], if hot { SAGE } else { color })?;
            self.portrait([x+7, y+8, 29, 32], &u.api_name, hot)?;
            if p.reached(u) { self.polygon(self.rect([x+7, y+8, 29, 32]), DIM)?; }
            self.text([x+43, y+3, 94, 19], name(p, &u.api_name), 13, true, INK, false)?;
            let alt_items = p.guide.as_ref().and_then(|g| carry_items(g, &u.api_name, true));
            if alt_carries.contains(&u.api_name) && alt_items.is_some() {
                let alt_on = p.alt_carries.contains(&u.api_name);
                let items = alt_items.unwrap();
                // Under the items, so every card's items sit on one line; as wide as the 3 slots.
                self.filter_chip([x+43, y+51, 43, 17], "Main", CarryAlt(u.api_name.clone(), false), None, !alt_on)?;
                self.filter_chip([x+86, y+51, 43, 17], "Alt", CarryAlt(u.api_name.clone(), true), None, alt_on)?;
                self.ribbon_slots([x+43, y+23, 92, 20], if alt_on { items } else { &u.items }, (!alt_on).then_some(u))?;
            } else {
                self.ribbon_slots([x+43, y+23, 92, 20], &u.items, Some(u))?;
            }
        }
        Ok(height)
    }

    pub(super) fn planner(&mut self) -> Result<(), String> {
        let p = self.panel;
        if p.smeech_mode {
            return self.smeech_planner();
        }
        if let Some((cell,j)) = p.item_slot {
            self.action([10,49,32,32], Glyph::Back, ItemSlot(None))?;
            if let Some(unit) = p.at(cell) {
                let title = name(p, &unit.api_name);
                self.label([47,45,170,40], title, 15, INK, false)?;
                let left = 47 + self.measure_text(title, 15, false)?.min(170) + 10;
                self.label([left,46,56,40], &format!("Item {}", j+1), 13, MUTED, false)?;
                if let Some(id) = unit.items.get(j) {
                    self.icon([274,51,26,26], id)?;
                    self.button([306,49,72,30], "Remove", Equip(None), false)?;
                }
            }
            self.search(96,400)?;
            return self.item_picker(136);
        }
        let title = p.guide.as_ref().map_or(
            if p.pin.is_some() { "Pinned team" } else { "Custom team" },
            |g| g.name.as_str(),
        );
        let count = unit_count(p.roll_units().count());
        self.planner_header(title, count.as_deref(), false)?;
        let short = self.height < 650;
        let y = if short { 257 } else { 314 };
        self.pane([2, BOARD_TOP, 422, y - BOARD_TOP], 0, 0xff17171d, None)?;
        self.wash([2, BOARD_TOP, 422, y - BOARD_TOP], 0x343d3d4d, 0x6006060a, false)?;
        self.board(213, 100, &p.units, true, short)?;
        let ribbon = if p.roll_units().next().is_some() { self.ribbon(y)? } else { 0 };
        self.planner_trait_strip()?;
        let bar = y + ribbon;
        self.fill([2, bar, 422, 1], LINE)?;
        self.fill([2, bar+36, 422, 1], LINE)?;
        let guide = p.guide.as_ref().filter(|g| {
            !g.stage_tips.is_empty() || !g.carousel.is_empty() || !g.early_units.is_empty()
                || g.description.as_deref().is_some_and(|d| !d.trim().is_empty())
        });
        let augments = p.guide.as_ref().map(|g| g.augments.as_slice())
            .filter(|a| !a.is_empty());
        let ledger = augments.filter(|_| p.augments_open);
        let show = guide.is_some() && p.guide_open;
        self.segment([10, bar, 42, 36], "Units", Guide(false), !show && ledger.is_none())?;
        let mut x = 53;
        if guide.is_some() {
            self.segment([x, bar, 49, 36], "Guide", Guide(true), show)?;
            x += 50;
        }
        if augments.is_some() {
            self.segment([x, bar, 78, 36], "Augments", CompAugments, ledger.is_some())?;
            x += 79;
        }
        if let Some(g) = guide.filter(|_| show) {
            return self.guide(g, bar+43, false, true);
        }
        if let Some(ids) = ledger {
            return self.comp_augments(ids, bar);
        }
        let mut costs = vec![0];
        if let Some(c) = &p.catalog {
            costs.extend(c.assets.champion_costs.iter().filter_map(|(id,&n)| c.shop_champion(id).then_some(n)));
        }
        costs.sort_unstable();
        costs.dedup();
        let boxes = cost_filter_boxes(x, bar, costs.len());
        for (n, b) in costs.into_iter().zip(boxes) {
            let cost = (n != 0).then_some(n);
            let on = p.cost == cost;
            let label = cost.map_or_else(|| "All".into(), |n| n.to_string());
            self.filter_chip(b, &label, Cost(cost), cost.map(|n| cost_color(n as usize)), on)?;
        }
        self.roster(bar + POOL_TOP)
    }

    /// Reference list of the pinned comp's augments, best tier first.
    fn comp_augments(&mut self, ids: &[String], bar: i32) -> Result<(), String> {
        let p = self.panel;
        let label = format!("{} tiers", source(p.augment_source()));
        let w = self.font()?.width(&label, self.px(12)).map_err(|e| e.to_string())? / self.scale;
        let w = w.ceil() as i32 + 4;
        self.label([413 - w, bar, w, 36], &label, 12, MUTED, false)?;
        for (i, label) in reference::kind_labels(Tab::Augments).iter().enumerate() {
            let kind = (i > 0).then_some(i as u8);
            let b = [13 + i as i32 * 101, bar + 42, 97, 28];
            self.filter_chip(b, label, Kind(kind), None, p.kind == kind)?;
            if let Some(kind) = kind {
                self.rarity([b[0] + 7, b[1] + 7, 3, 14], kind)?;
            }
        }
        let rows = comp_augment_rows(p, ids);
        let top = bar + 76;
        if rows.is_empty() {
            return self.empty(top);
        }
        let visible = ((self.height - top - 4) / 32).max(1) as usize;
        let start = self.scroll_start(top, rows.len(), visible);
        let mut last = None;
        for (j, (tier, rarity, id)) in rows.into_iter().skip(start).take(visible).enumerate() {
            let y = top + j as i32 * 32;
            let b = [2, y, 422, 32];
            if self.hit(b, Detail(id.to_owned())) || p.detail.as_deref() == Some(id) {
                self.fill(b, HOVER)?;
            }
            self.fill([2, y, 422, 1], 0x20ffffff)?;
            self.tier_edge(y, 32, tier.unwrap_or(""), false)?;
            if last != Some(tier) {
                self.text([8, y, 26, 32], tier.unwrap_or("–"), 16, true, reference::tone(tier.unwrap_or("")), true)?;
            }
            last = Some(tier);
            self.rarity([42, y + 6, 3, 20], rarity)?;
            self.icon([54, y + 4, 24, 24], id)?;
            self.text([86, y, 320, 32], name(p, id), 13, true, INK, false)?;
        }
        Ok(())
    }

    pub(super) fn roster(&mut self, bar: i32) -> Result<(), String> {
        let p = self.panel;
        self.search(bar, 400)?;
        let list = pool(p);
        if list.is_empty() {
            return self.empty(bar + 55);
        }
        let top = bar + POOL_ROWS_TOP;
        let (cols, pitch) = (10, 40);
        let visible = pool_rows(self.height - top);
        let start = self.scroll_start(top, list.len().div_ceil(10), visible);
        let left = 213 - cols * pitch / 2;
        for (j, (id, _, _, matched)) in list.into_iter().skip(start * 10).take(visible * 10).enumerate() {
            let x = left + j as i32 % cols * pitch;
            let y = top + j as i32 / cols * pitch;
            let hot = self.hit([x, y, pitch, pitch], Add(id.clone()));
            let selected = p.tab == Tab::Plan && p.units.iter().any(|u| &u.api_name == id);
            let b = [x + 1, y + 1, pitch - 3, pitch - 3];
            let highlighted = !p.query.is_empty() && matched;
            if highlighted || selected {
                self.slab(inset(b, -1), 6, SAGE, None)?;
            }
            let edge = if hot || selected || highlighted { SAGE } else { self.cost(id) };
            self.slab(b, 3, edge, None)?;
            self.icon(inset(b, 2), id)?;
            self.lock(b, id)?;
            if !matched && !hot {
                self.slab(b, 5, DIM, None)?;
            }
        }
        Ok(())
    }

    fn placed_board(
        units: &[Unit],
        main: Option<&str>,
        catalog: Option<&crate::tft::model::Catalog>,
    ) -> Option<Vec<Unit>> {
        if !units.iter().any(|u| u.board_index.is_some_and(|i| i < 28)) {
            return None;
        }
        let mut team = units.to_vec();
        for unit in &mut team {
            if unit.board_index.is_some_and(|i| i >= 28) {
                unit.board_index = None;
            }
        }
        if team.iter().any(|u| u.board_index.is_none()) {
            crate::tft::auto_place(&mut team, main, catalog);
        }
        Some(team)
    }

    fn board_details(&mut self, center: i32, y: i32, units: &[Unit], small: bool) {
        for unit in units {
            let Some(i) = unit.board_index.filter(|&i| i < 28) else { continue };
            let (mut b, step) = board_cell(center, y, i, small);
            b[3] = step;
            let _ = self.hit(b, Detail(unit.api_name.clone()));
        }
    }

    pub(super) fn guide(&mut self, g: &Comp, y: i32, show_final: bool, show_side_sections: bool) -> Result<(), String> {
        const BOARD_H: i32 = 160;
        const GUIDE_STEP: i32 = 40;
        enum Row<'a> {
            Title(&'static str),
            Board(&'static str, Vec<Unit>),
            Units(&'a [Unit]),
            Parts(&'a [String], usize),
            Augments(Vec<TieredAugment<'a>>),
            Note(String),
            Tip(&'a str, String),
            Divider,
            Space,
        }
        let mut lines = Vec::new();
        if show_final && !g.units.is_empty() {
            if let Some(team) =
                Self::placed_board(&g.units, g.main_champion.as_deref(), self.panel.catalog.as_ref())
            {
                lines.push((Row::Board("Final board", team), 28 + BOARD_H));
            } else {
                lines.push((Row::Title("Lineup"), 28));
                for group in g.units.chunks(9) { lines.push((Row::Units(group), 51)); }
            }
        }
        if !g.early_units.is_empty() {
            if let Some(team) =
                Self::placed_board(&g.early_units, g.main_champion.as_deref(), self.panel.catalog.as_ref())
            {
                lines.push((Row::Board("Early board", team), 28 + BOARD_H));
            } else {
                lines.push((Row::Title("Early lineup"), 28));
                for group in g.early_units.chunks(9) { lines.push((Row::Units(group), 51)); }
            }
        }
        if show_side_sections && !g.carousel.is_empty() {
            lines.push((Row::Title("Carousel priority"), 28));
            for (i, group) in g.carousel.chunks(8).enumerate() {
                lines.push((Row::Parts(group, i * 8), 38));
            }
        }
        if show_side_sections && !g.augments.is_empty() {
            for (title, group) in comp_augment_groups(self.panel, &g.augments) {
                lines.push((Row::Title(title), 28));
                for row in group.chunks(2) { lines.push((Row::Augments(row.to_vec()), 32)); }
            }
        }
        if let Some(desc) = g.description.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
            // Same titles as `TftCompDetail.tsx`.
            let academy = g.source == crate::tft::model::Source::TftAcademy;
            lines.push((Row::Title(if academy { "General tips" } else { "Notes" }), 28));
            for line in self.wrap(desc, 396, 13)? {
                lines.push((Row::Note(line), 20));
            }
            lines.push((Row::Space, 8));
        }
        if !g.stage_tips.is_empty() { lines.push((Row::Title("Stage plan"), 28)); }
        for tip in &g.stage_tips {
            if matches!(lines.last(), Some((Row::Tip(..), _))) {
                lines.push((Row::Divider, 14));
            }
            for (i, line) in self.wrap(&tip.tip, 322, 13)?.into_iter().enumerate() {
                lines.push((Row::Tip(if i == 0 { &tip.stage } else { "" }, line), 20));
            }
        }
        let content_h: i32 = lines.iter().map(|(_, height)| *height).sum();
        let scroll_y = self.scroll_pixels(y, content_h, GUIDE_STEP);
        let bottom = self.height - 6;
        let viewport_top = y;
        self.clip_scroll(y, bottom, |canvas| {
            let mut top = y - scroll_y;
            for (row, height) in lines {
                if top + height > viewport_top && top < bottom {
                    match row {
                        Row::Title(title) => {
                            canvas.fill([13, top, 400, 1], LINE)?;
                            canvas.text([13, top, 396, height], title, 13, true, INK, false)?;
                        }
                        Row::Board(title, team) => {
                            let board_top = top + 28;
                            let sticky = top < viewport_top && board_top + BOARD_H > viewport_top;
                            if !sticky {
                                canvas.fill([13, top, 400, 1], LINE)?;
                                canvas.text([13, top, 396, 28], title, 13, true, INK, false)?;
                            }
                            canvas.board(213, board_top, &team, false, true)?;
                            canvas.board_details(213, board_top, &team, true);
                            if sticky {
                                canvas.fill([13, viewport_top, 400, 28], BASE)?;
                                canvas.fill([13, viewport_top, 400, 1], LINE)?;
                                canvas.text([13, viewport_top, 396, 28], title, 13, true, INK, false)?;
                            }
                        }
                        Row::Units(units) => for (i, u) in units.iter().enumerate() {
                            let b = [13+i as i32*45, top+2, 38, 42];
                            let hot = canvas.hit(b, Detail(u.api_name.clone()));
                            canvas.portrait(b, &u.api_name, hot)?;
                        },
                        Row::Parts(ids, offset) => for (i, id) in ids.iter().enumerate() {
                            let x = 13+i as i32*49;
                            canvas.label([x, top, 16, 30], &(offset+i+1).to_string(), 12, SAGE, true)?;
                            let b = [x+17, top+2, 26, 26];
                            canvas.hit(b, Detail(id.clone()));
                            canvas.icon(b, id)?;
                        },
                        Row::Augments(ids) => for (i, &(tier, id)) in ids.iter().enumerate() {
                            let x = 13+i as i32*200;
                            canvas.hit([x, top, 198, 29], Detail(id.to_owned()));
                            canvas.text([x, top, 14, 28], tier.unwrap_or("–"), 12, true, reference::tone(tier.unwrap_or("")), true)?;
                            canvas.icon([x+16, top+2, 24, 24], id)?;
                            canvas.label([x+46, top, 150, 28], name(canvas.panel, id), 12, INK, false)?;
                        },
                        Row::Divider => canvas.fill([13, top+7, 400, 1], 0x20ffffff)?,
                        Row::Space => (),
                        Row::Note(text) => {
                            canvas.label([13, top, 396, height], &text, 13, INK, false)?;
                        }
                        Row::Tip(stage, text) => {
                            if !stage.is_empty() { canvas.badge([13, top, 72, height], stage, None, GOLD)?; }
                            canvas.label([88, top, 322, height], &text, 13, INK, false)?;
                        }
                    }
                }
                top += height;
            }
            Ok(())
        })
    }
}

fn cost_filter_boxes(segments_end: i32, bar: i32, count: usize) -> impl Iterator<Item = Box2> {
    let pitch = ((417 - segments_end - 6) / count as i32).min(36);
    let start = 417 - pitch * count as i32;
    (0..count).map(move |i| [start + i as i32 * pitch, bar + 4, pitch - 4, 28])
}

#[test]
fn cost_filters_clear_the_planner_segments() {
    for end in [53, 103, 132, 182] {
        for count in 1..=8 {
            let boxes = cost_filter_boxes(end, 0, count).collect::<Vec<_>>();
            assert!(boxes[0][0] >= end + 6);
            assert!(boxes.iter().all(|b| b[2] >= 24 && b[0] + b[2] <= 417));
        }
    }
}

/// (tier from the chosen source, rarity, id), best tier first and unrated last.
fn comp_augment_rows<'a>(p: &'a Panel, ids: &'a [String]) -> Vec<(Option<&'a str>, u8, &'a str)> {
    let provider = p.augment_source();
    let mut rows: Vec<_> = ids
        .iter()
        .map(|id| {
            let tier = p.augment_grade(id, provider);
            let rarity = reference::augment_rarity(p, id);
            (tier, rarity, id.as_str())
        })
        .filter(|row| p.kind.is_none_or(|k| k == row.1))
        .collect();
    rows.sort_by_key(|row| row.0.map_or(usize::MAX, reference::tier_order));
    rows
}

/// The comp's augments under Silver, Gold and Prismatic titles, best tier of the chosen source
/// first and the guide's own order within a tier. Mirrors `groupCompAugments` in `compAugments.ts`.
fn comp_augment_groups<'a>(p: &'a Panel, ids: &'a [String]) -> Vec<(&'static str, Vec<TieredAugment<'a>>)> {
    let provider = p.augment_source();
    ["Silver augments", "Gold augments", "Prismatic augments"]
        .into_iter()
        .zip([1u8, 2, 3])
        .filter_map(|(title, rarity)| {
            let mut rows: Vec<TieredAugment> = ids
                .iter()
                .filter(|id| match reference::augment_rarity(p, id) {
                    known @ (1 | 3) => known == rarity,
                    _ => rarity == 2,
                })
                .map(|id| (p.augment_grade(id, provider), id.as_str()))
                .collect();
            rows.sort_by_key(|row| row.0.map_or(usize::MAX, reference::tier_order));
            (!rows.is_empty()).then_some((title, rows))
        })
        .collect()
}

fn ranked_units(p: &Panel) -> Vec<&Unit> {
    let carries = p.guide.as_ref().map_or(&[][..], |g| {
        g.guide_carries.as_deref().unwrap_or(g.main_champion.as_slice())
    });
    let costs = p.catalog.as_ref().map(|c| &c.assets.champion_costs);
    rank_board(&p.units, carries, costs).into_iter().filter(|u| p.playable(&u.api_name)).collect()
}

/// The units with a card in the ribbon under the plan board.
fn ribbon_units(p: &Panel) -> Vec<&Unit> {
    let mut units = ranked_units(p);
    units.truncate(3);
    units
}

fn rank_board<'a>(units: &'a [Unit], carries: &[String], costs: Option<&BTreeMap<String, u8>>) -> Vec<&'a Unit> {
    use std::cmp::Reverse;
    let mut ranked: Vec<_> = units.iter().collect();
    // Stable sort preserves placement order, even after dragging to another hex.
    ranked.sort_by_key(|u| {
        let priority = carries.iter().position(|id| id == &u.api_name).unwrap_or(usize::MAX);
        let cost = costs.and_then(|m| m.get(&u.api_name)).copied().unwrap_or(0);
        (priority, Reverse((u.items.len(), cost, u.stars.unwrap_or(1))))
    });
    ranked
}

fn pool(p: &Panel) -> Vec<(&String, u8, &str, bool)> {
    let Some(c) = &p.catalog else {
        return Vec::new();
    };
    let q = &p.query;
    let mut list: Vec<_> = c
        .assets
        .champion_costs
        .iter()
        .filter_map(|(id, &cost)| {
            if p.tab == Tab::Plan && p.cost.is_some_and(|n| n != cost) {
                return None;
            }
            let traits = c.champion_traits.get(id);
            if !c.shop_champion(id) {
                return None;
            }
            let n = name(p, id);
            if q.is_empty() { return Some((id, cost, n, true)); }
            let names = traits
                .into_iter()
                .flat_map(|m| m.keys())
                .map(|s| name(p, s))
                .collect::<Vec<_>>()
                .join(" ");
            let matched = matches_query(n, q) || matches_query(&names, q);
            Some((id, cost, n, matched))
        })
        .collect();
    list.sort_by_key(|row| (row.1, row.2));
    list
}

impl Panel {
    // Preserve the sorted grid and bring the first highlighted portrait into view.
    pub(in crate::overlay::render::tft) fn search_offset(&self) -> usize {
        if self.query.is_empty() || self.tab != Tab::Plan {
            return 0;
        }
        pool(self).iter().position(|row| row.3).unwrap_or_default() / 10
    }
}

fn pool_rows(room: i32) -> usize {
    ((room - 7) / 40).max(1) as usize
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ribbon_follows_named_carries_then_items_cost_stars_and_placement() {
        let costs = [1, 5, 4, 4, 4, 5].into_iter().enumerate()
            .map(|(i, cost)| (i.to_string(), cost)).collect();
        let mut units: Vec<_> = [(3, 2), (1, 2), (3, 2), (3, 3), (3, 3), (0, 3)]
            .into_iter().enumerate().map(|(i, (n, stars))| Unit {
                api_name: i.to_string(), items: vec!["item".into(); n], stars: Some(stars),
                board_index: Some(27 - i as u8),
            }).collect();
        let ids = |units: &[Unit], named: &[String]| rank_board(units, named, Some(&costs))
            .into_iter().take(3).map(|u| u.api_name.clone()).collect::<Vec<_>>();
        let named = ["5".into(), "1".into()];
        assert_eq!(ids(&units, &named), ["5", "1", "3"]);
        assert_eq!(ids(&units, &[]), ["3", "4", "2"]);
        for u in &mut units { u.items.clear(); }
        assert_eq!(ids(&units, &[]), ["5", "1", "3"]);
        units.pop();
        assert_eq!(ids(&units, &named), ["1", "3", "4"]);
    }
    #[test]
    fn comp_augments_rank_by_chosen_source_and_filter_by_rarity() {
        let catalog = serde_json::from_value(serde_json::json!({
            "assets": {"set": 19, "champions": {}, "items": {}, "traits": {}, "augments": {}, "wisps": {}},
            "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [],
            "augment_tiers": {"a": 1, "s": 3, "none": 1}
        }));
        let rating = |id: &str, provider: &str, tier: &str| serde_json::from_value(serde_json::json!(
            {"augment_api_name": id, "tier": tier, "provider": provider, "source_url": ""}
        )).unwrap();
        let mut p = Panel {
            catalog: Some(catalog.unwrap()),
            augments: vec![rating("a", "TFTAcademy", "A"), rating("s", "TFTAcademy", "S"), rating("none", "MetaTFT", "S")],
            ..Default::default()
        };
        let ids = ["none", "a", "s"].map(String::from);
        assert_eq!(comp_augment_rows(&p, &ids), [(Some("S"), 3, "s"), (Some("A"), 1, "a"), (None, 1, "none")]);
        p.kind = Some(1);
        assert_eq!(comp_augment_rows(&p, &ids), [(Some("A"), 1, "a"), (None, 1, "none")]);
    }
    #[test]
    fn comp_augment_groups_match_the_app() {
        let catalog = serde_json::from_value(serde_json::json!({
            "assets": {"set": 19, "champions": {}, "items": {}, "traits": {}, "augments": {}, "wisps": {}},
            "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [],
            "augment_tiers": {"pris": 3, "gold_a1": 2, "gold_a2": 2, "gold_s": 2, "silver": 1}
        }));
        let rating = |id: &str, tier: &str| serde_json::from_value(serde_json::json!(
            {"augment_api_name": id, "tier": tier, "provider": "TFTAcademy", "source_url": ""}
        )).unwrap();
        let p = Panel {
            catalog: Some(catalog.unwrap()),
            augments: vec![rating("pris", "B"), rating("gold_a1", "A"), rating("gold_a2", "A"), rating("gold_s", "S")],
            kind: Some(1), // the Augments tab's rarity filter must not hide rows here
            ..Default::default()
        };
        let ids = ["unknown", "pris", "gold_a1", "silver", "gold_a2", "gold_s"].map(String::from);
        assert_eq!(comp_augment_groups(&p, &ids), [
            ("Silver augments", vec![(None, "silver")]),
            ("Gold augments", vec![(Some("S"), "gold_s"), (Some("A"), "gold_a1"), (Some("A"), "gold_a2"), (None, "unknown")]),
            ("Prismatic augments", vec![(Some("B"), "pris")]),
        ]);
    }
    #[test]
    fn placed_board_keeps_positions_and_places_missing() {
        let positioned = [
            Unit { api_name: "a".into(), stars: Some(2), items: vec![], board_index: Some(5) },
            Unit { api_name: "b".into(), stars: None, items: vec![], board_index: None },
        ];
        let team = Canvas::placed_board(&positioned, Some("b"), None).unwrap();
        assert_eq!(team[0].board_index, Some(5));
        assert!(team[1].board_index.is_some());
        assert!(Canvas::placed_board(&[Unit { api_name: "a".into(), stars: None, items: vec![], board_index: None }], None, None).is_none());
    }

    #[test]
    fn strongest_metal_first() {
        let mut tones = [1, 3, 4, 5, 6];
        tones.sort_by_key(|&t| std::cmp::Reverse(metal(t).0));
        assert_eq!(tones, [6, 5, 4, 3, 1]);
    }

    fn test_catalog() -> crate::tft::model::Catalog {
        serde_json::from_value(serde_json::json!({
            "assets": {"set": 19, "champions": {}, "items": {}, "traits": {}, "augments": {}, "wisps": {}},
            "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [],
            "augment_tiers": {}
        })).unwrap()
    }

    fn add_trait(
        c: &mut crate::tft::model::Catalog,
        id: &str,
        name: &str,
        breaks: &[u8],
        colors: &[u8],
        count: u8,
    ) {
        c.assets.traits.insert(
            id.to_owned(),
            serde_json::from_value(serde_json::json!({"name": name})).unwrap(),
        );
        c.trait_breakpoints.insert(id.to_owned(), breaks.to_vec());
        c.assets.trait_colors.insert(id.to_owned(), colors.to_vec());
        c.champion_traits
            .entry("u".to_owned())
            .or_default()
            .insert(id.to_owned(), count);
    }

    fn trait_unit() -> Unit {
        Unit { api_name: "u".into(), items: vec![], stars: None, board_index: None }
    }

    fn ordered_catalog() -> crate::tft::model::Catalog {
        let mut c = test_catalog();
        add_trait(&mut c, "Bruiser", "Bruiser", &[2, 3], &[1, 5], 3);
        add_trait(&mut c, "Guild", "Guild", &[2, 4, 6], &[1, 3, 5], 4);
        add_trait(&mut c, "Duelist", "Duelist", &[3, 5], &[1, 5], 3);
        add_trait(&mut c, "Arcanist", "Arcanist", &[2, 4], &[1, 5], 2);
        add_trait(&mut c, "Mage", "Mage", &[2], &[1], 2);
        add_trait(&mut c, "Hunter", "Hunter", &[5, 7], &[1, 5], 4);
        add_trait(&mut c, "ZZ_ALPHA", "Alpha", &[4], &[3], 3);
        add_trait(&mut c, "AA_BETA", "Beta", &[4], &[3], 3);
        add_trait(&mut c, "SL", "Slayer", &[4, 6], &[1, 5], 3);
        add_trait(&mut c, "Warden", "Warden", &[6], &[1], 4);
        add_trait(&mut c, "NL", "Only One", &[], &[], 2);
        add_trait(&mut c, "ZL", "Zero", &[0], &[1], 1);
        add_trait(&mut c, "ZERO_COUNT", "Zero Count", &[2], &[1], 0);
        c
    }

    #[test]
    fn all_traits_order_active_then_inactive_with_next_breakpoint() {
        let c = ordered_catalog();
        let unit = trait_unit();
        let rows = all_traits(&c, std::iter::once(&unit));
        let actual: Vec<_> = rows
            .iter()
            .map(|r| (r.id.as_str(), r.rank, r.count, r.color, r.next))
            .collect();
        assert_eq!(
            actual,
            [
                ("Bruiser", 4, 3, metal(5).1, None),
                ("Guild", 2, 4, metal(3).1, Some(6)),
                ("Duelist", 1, 3, metal(1).1, Some(5)),
                ("Arcanist", 1, 2, metal(1).1, Some(4)),
                ("Mage", 1, 2, metal(1).1, None),
                ("Hunter", 0, 4, 0, Some(5)),
                ("ZZ_ALPHA", 0, 3, 0, Some(4)),
                ("AA_BETA", 0, 3, 0, Some(4)),
                ("SL", 0, 3, 0, Some(4)),
                ("Warden", 0, 4, 0, Some(6)),
                ("NL", 0, 2, 0, None),
                ("ZL", 0, 1, 0, None),
            ]
        );
    }

    #[test]
    fn active_traits_keep_the_old_order_and_skip_inactive() {
        let c = ordered_catalog();
        let unit = trait_unit();
        assert_eq!(
            active_traits(&c, std::iter::once(&unit)),
            [
                (4, 3, "Bruiser".to_owned(), metal(5).1),
                (2, 4, "Guild".to_owned(), metal(3).1),
                (1, 3, "Duelist".to_owned(), metal(1).1),
                (1, 2, "Arcanist".to_owned(), metal(1).1),
                (1, 2, "Mage".to_owned(), metal(1).1),
            ]
        );
    }

    #[test]
    fn planner_traits_keep_every_row_in_active_then_inactive_order() {
        let mut c = test_catalog();
        add_trait(&mut c, "Gold", "Gold", &[2], &[5], 2);
        add_trait(&mut c, "Silver", "Silver", &[2], &[3], 2);
        add_trait(&mut c, "Bronze", "Bronze", &[2], &[1], 2);
        for i in 1..=11 {
            let id = format!("I{i:02}");
            add_trait(&mut c, &id, &id, &[4], &[1], 1);
        }
        let unit = trait_unit();
        let rows = all_traits(&c, std::iter::once(&unit));
        assert_eq!(rows.len(), 14);
        assert_eq!(
            rows.iter().take(3).map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["Gold", "Silver", "Bronze"]
        );
        assert!(rows[3..].iter().all(|r| r.rank == 0));
        assert_eq!(rows.last().unwrap().id, "I11");
    }

    #[test]
    fn planner_trait_strip_routes_clicks_hover_and_scroll_on_both_docks() {
        let _renderer = Renderer::create(false).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1400, height: 540 };
        let mut catalog = test_catalog();
        catalog.assets.champion_costs.insert("u".into(), 1);
        catalog.assets.champions.insert("u".into(), serde_json::from_value(serde_json::json!({"name": "Unit"})).unwrap());
        for i in 0..14 {
            let id = format!("Trait {i:02}");
            add_trait(&mut catalog, &id, &id, &[2], &[1], u8::from(i != 0) + 1);
        }
        let mut panel = Panel { catalog: Some(catalog), units: vec![Unit { board_index: Some(0), ..trait_unit() }], ..Panel::default() };
        let paint = |panel: &Panel, input: &mut Input| {
            let l = layout_on(game, panel, |_, _| Some(game));
            let mut surface = Surface::new(l.window.width, l.window.height).unwrap();
            surface.tft_text = Some(Type::new().unwrap());
            paint_panel(Target::Gdi(&surface), panel, input, &l).unwrap();
            l
        };

        for side in [TftSide::Left, TftSide::Right] {
            panel.settings.side = side;
            panel.settings.planner_traits_collapsed = false;
            panel.planner_trait_offset = 0;
            let mut input = Input::default();
            let l = paint(&panel, &mut input);
            let (strip, limit) = input.side_strip.unwrap();
            let [x, y, w, h] = strip;
            assert_eq!((x, y, w), (if side == TftSide::Left { WIDTH } else { -170 }, BOARD_TOP, 170));
            assert!(limit > 0);
            assert!(input.hits.iter().any(|(b, a)| *a == TogglePlannerTraits && b[2] == 0));
            let px = |x: i32| ((x + l.offset) as f32 * l.scale).round() as i32;
            let py = |y: i32| (y as f32 * l.scale).round() as i32;
            let region = hit_region(&l, None, Some(strip));
            assert!(region_contains(&region, px(x + 2), py(y + 1)));
            assert!(!region_contains(&region, px(x + 2), py(y - 2)));
            assert!(!region_contains(&region, px(x + 2), py(y + h + 2)));
            let outside = if side == TftSide::Left { x + w + 4 } else { x - 4 };
            assert!(!region_contains(&region, px(outside), py(y + 8)));

            // Hovering adds the handle outside the rows and moves nothing else.
            let rows = |input: &Input| input.hits.iter().filter(|(_, a)| matches!(a, Detail(_))).cloned().collect::<Vec<_>>();
            let still = rows(&input);
            panel.side_strip_hot = true;
            let hovered = paint(&panel, &mut input);
            assert_eq!((hovered.x, hovered.gutter, hovered.offset), (l.x, l.gutter, l.offset));
            assert_eq!(rows(&input), still);
            assert_eq!(input.side_strip.unwrap().0[2], 170 + Panel::PLANNER_TRAIT_HANDLE);
            let (button, _) = input.hits.iter().find(|(_, a)| *a == TogglePlannerTraits).unwrap();
            assert_eq!((button[2], button[3]), (Panel::PLANNER_TRAIT_HANDLE, h));
            assert_eq!(button[0], if side == TftSide::Left { x + w } else { x - Panel::PLANNER_TRAIT_HANDLE });
            let click = input.click_at(&l, px(button[0] + 8), py(button[1] + h / 2));
            assert!(region_contains(&hit_region(&l, None, input.side_strip.map(|(b, _)| b)), px(outside), py(y + 8)));
            assert_eq!(click, (false, Some(TogglePlannerTraits)));
            assert_eq!(input.click_at(&l, px(x + 2), py(y + 1)), (true, None));
            let pool_offset = panel.offsets[Tab::Plan as usize];
            assert!(input.scroll_at(&mut panel, x + 20, y + 50, 100));
            assert_eq!(panel.planner_trait_offset, limit);
            assert_eq!(panel.offsets[Tab::Plan as usize], pool_offset);
            panel.act(click.1.unwrap(), None, false);
            panel.side_strip_hot = false;
            let l = paint(&panel, &mut input);
            assert!(panel.settings.planner_traits_collapsed);
            let (strip, _) = input.side_strip.unwrap();
            assert_eq!(strip[2], 64);
            let (row, action) = input.hits.iter().rev()
                .find(|(b, a)| in_box(&strip, b[0], b[1]) && matches!(a, Detail(_))).unwrap();
            assert_eq!(action, &Detail("Trait 00".into()));
            input.hover = input.resolve_at(row[0] + 5, row[1] + 5).1;
            assert_eq!(input.hover, Some(Detail("Trait 00".into())));
            paint(&panel, &mut input);
            let flyout = input.flyout.as_ref().unwrap();
            if side == TftSide::Left {
                assert!(flyout.rect[0] >= strip[0] + strip[2] + Panel::PLANNER_TRAIT_HANDLE + 6);
            } else {
                assert!(flyout.rect[0] + flyout.rect[2] <= strip[0] - Panel::PLANNER_TRAIT_HANDLE - 6);
            }
            assert!(l.gutter > strip[2]);
            input.nav = input.hits.iter().rposition(|(_, a)| *a == Detail("Trait 00".into()));
            let focused = input.nav.unwrap();
            input.key(&mut panel, 33);
            paint(&panel, &mut input);
            assert_eq!(panel.planner_trait_offset, 0);
            assert_ne!(input.hits[focused].1, Detail("Trait 00".into()));
            assert_eq!(input.side_strip.unwrap().0[2], 64 + Panel::PLANNER_TRAIT_HANDLE);
            assert_eq!(input.hover.as_ref(), Some(&input.hits[focused].1));
            assert_eq!(input.flyout.as_ref().map(|f| &f.action), input.hover.as_ref());
        }

        panel.folded = true;
        assert_eq!(panel.planner_trait_width(), 0);
        panel.folded = false;
        panel.minimized = true;
        assert_eq!(panel.planner_trait_width(), 0);
        panel.minimized = false;
        panel.tab = Tab::Comps;
        assert_eq!(panel.planner_trait_width(), 0);
        panel.tab = Tab::Plan;
        panel.smeech_mode = true;
        assert_eq!(panel.planner_trait_width(), 0);
        panel.smeech_mode = false;
        panel.item_slot = Some((0, 0));
        assert_eq!(panel.planner_trait_width(), 0);
        panel.item_slot = None;
        panel.units.clear();
        assert_eq!(panel.planner_trait_width(), 0);
    }

    #[test]
    fn team_size_says_what_it_counts() {
        assert_eq!(unit_count(0), None);
        assert_eq!(unit_count(1).as_deref(), Some("1 unit"));
        assert_eq!(unit_count(13).as_deref(), Some("13 units"));
    }

    #[test]
    fn planner_traits_leave_eight_unit_rows_with_the_full_ribbon() {
        let top = 314 + 72 + POOL_TOP + POOL_ROWS_TOP;
        assert_eq!(pool_rows(super::PLAN_HEIGHT - top), 8);
    }

    fn comp_strip_panel(carousel: usize, augments: usize) -> Panel {
        let mut catalog = test_catalog();
        for i in 0..carousel {
            let id = format!("car_{i}");
            catalog.assets.items.insert(id.clone(), serde_json::from_value(serde_json::json!({
                "name": format!("Item {i}")
            })).unwrap());
        }
        for i in 0..augments {
            let id = format!("aug_{i:02}");
            catalog.assets.augments.insert(id.clone(), serde_json::from_value(serde_json::json!({
                "name": format!("Augment Name {i:02}"), "tier": 2
            })).unwrap());
            catalog.augment_tiers.insert(id, 2);
        }
        let make_comp = |id: &str, name: &str, units: &[&str]| -> Comp {
            serde_json::from_value(serde_json::json!({
                "id": id,
                "name": name,
                "tier": "A",
                "source": "TFTAcademy",
                "source_url": "",
                "main_champion": "u0",
                "units": units.iter().map(|u| serde_json::json!({"api_name": u})).collect::<Vec<_>>(),
                "carousel": (0..carousel).map(|i| format!("car_{i}")).collect::<Vec<_>>(),
                "augments": (0..augments).map(|i| format!("aug_{i:02}")).collect::<Vec<_>>(),
                "description": "Play for Jax items.",
                "stage_tips": [{"stage": "Stage 2", "tip": "Roll early."}],
            })).unwrap()
        };
        let mut panel = Panel {
            tab: Tab::Comps,
            comp_detail: Some("c1".into()),
            comp_tab: super::super::plan::CompTab::Guide,
            catalog: Some(catalog),
            comps: vec![
                make_comp("c1", "JAXDD", &["u0", "u1", "u2"]),
                make_comp("c2", "JAXDD Alt", &["u0", "u1", "u2", "u3"]),
            ],
            ..Panel::default()
        };
        panel.bamboo.set_guide(crate::tft::model::BambooGuide::default());
        panel
    }

    #[test]
    fn comp_guide_strip_visibility_matches_tab_state_and_data() {
        let mut panel = comp_strip_panel(4, 16);
        assert_eq!(panel.side_strip_kind(), Some(super::super::plan::SideStrip::CompGuide));

        panel.comp_tab = super::super::plan::CompTab::Items;
        assert_eq!(panel.side_strip_kind(), None);
        panel.comp_tab = super::super::plan::CompTab::Guide;

        panel.folded = true;
        assert_eq!(panel.side_strip_kind(), None);
        panel.folded = false;

        panel.minimized = true;
        assert_eq!(panel.side_strip_kind(), None);
        panel.minimized = false;

        panel.comp_detail = None;
        panel.overview = true;
        assert_eq!(panel.side_strip_kind(), None);
        panel.overview = false;
        panel.comp_detail = Some("c1".into());

        // Carousel only or augments only still shows the strip; neither hides it.
        panel.comps[0].augments.clear();
        assert_eq!(panel.side_strip_kind(), Some(super::super::plan::SideStrip::CompGuide));
        panel.comps[0].augments = vec!["aug_00".into()];
        panel.comps[0].carousel.clear();
        assert_eq!(panel.side_strip_kind(), Some(super::super::plan::SideStrip::CompGuide));
        panel.comps[0].augments.clear();
        assert_eq!(panel.side_strip_kind(), None);

        // Planner's own Guide segment keeps in-panel content and does not trigger CompGuide strip.
        let _renderer = Renderer::create(false).unwrap();
        let mut surface = Surface::new(WIDTH, 700).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let g = comp_strip_panel(4, 4).comps.remove(0);
        let p = comp_strip_panel(4, 4);
        let mut canvas = Canvas::new(Target::Gdi(&surface), &p, 700);
        canvas.guide(&g, 100, false, true).unwrap();
        assert!(canvas.hits.iter().any(|(_, a)| *a == Detail("car_0".into())));
        assert!(canvas.hits.iter().any(|(_, a)| *a == Detail("aug_00".into())));
        assert!(canvas.side_strip.is_none());
    }

    #[test]
    fn comp_guide_strip_works_on_both_docks_scrolls_long_lists_and_clears_hover_cards() {
        let _renderer = Renderer::create(false).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let mut panel = comp_strip_panel(4, 30);
        let paint = |panel: &Panel, input: &mut Input| {
            let l = layout_on(game, panel, |_, _| Some(game));
            let mut surface = Surface::new(l.window.width, l.window.height).unwrap();
            surface.tft_text = Some(Type::new().unwrap());
            paint_panel(Target::Gdi(&surface), panel, input, &l).unwrap();
            l
        };

        for side in [TftSide::Left, TftSide::Right] {
            panel.settings.side = side;
            panel.settings.comp_guide_collapsed = false;
            panel.comp_guide_offset = 0;
            panel.offsets[Tab::Comps as usize] = 0;
            panel.comp_tab = super::super::plan::CompTab::Guide;
            let mut input = Input::default();
            let guide_l = paint(&panel, &mut input);
            let (strip, limit) = input.side_strip.expect("comp guide strip drawn");
            let [x, y, w, h] = strip;
            assert_eq!(x, if side == TftSide::Left { WIDTH } else { -Panel::COMP_GUIDE_STRIP_WIDTH });
            assert_eq!(y, BOARD_TOP);
            assert_eq!(w, Panel::COMP_GUIDE_STRIP_WIDTH);
            assert!(y + h <= guide_l.height, "strip must never extend below panel");
            assert!(limit > 0, "30 augments scroll inside the strip");
            for id in ["car_0", "aug_00"] {
                let shown = input.hits.iter().filter(|(_, a)| *a == Detail(id.into())).count();
                assert_eq!(shown, 1, "{id} is in the strip and not in the panel too");
            }
            // 20 augments fit at 1080p; the longest real guide (24) scrolls a few rows.
            let mut longest = Input::default();
            let mut real = comp_strip_panel(4, 20);
            real.settings.side = side;
            paint(&real, &mut longest);
            assert_eq!(longest.side_strip.unwrap().1, 0);

            // Switching to Items and back, or collapsing, must not move the panel sideways.
            panel.comp_tab = super::super::plan::CompTab::Items;
            let items_l = layout_on(game, &panel, |_, _| Some(game));
            assert_eq!(items_l.x, guide_l.x);
            panel.comp_tab = super::super::plan::CompTab::Guide;
            panel.act(ToggleCompGuide, None, false);
            assert!(panel.settings.comp_guide_collapsed);
            assert!(!panel.settings.planner_traits_collapsed);
            let collapsed_l = paint(&panel, &mut input);
            assert_eq!(collapsed_l.x, guide_l.x);
            assert_eq!(input.side_strip.unwrap().0[2], Panel::SIDE_STRIP_COLLAPSED_WIDTH);

            // Collapsed hover opens full Detail card past the strip (not tiny name-only pill).
            let cstrip = input.side_strip.unwrap().0;
            let (row, action) = input.hits.iter()
                .find(|(b, a)| in_box(&cstrip, b[0], b[1]) && matches!(a, Detail(id) if id == "aug_00"))
                .unwrap().clone();
            input.hover = input.resolve_at(row[0] + 4, row[1] + 4).1;
            assert_eq!(input.hover, Some(action));
            paint(&panel, &mut input);
            let flyout = input.flyout.as_ref().expect("detail card for collapsed augment");
            if side == TftSide::Left {
                assert!(flyout.rect[0] >= cstrip[0] + cstrip[2] + Panel::SIDE_STRIP_HANDLE + 6);
            } else {
                assert!(flyout.rect[0] + flyout.rect[2] <= cstrip[0] - Panel::SIDE_STRIP_HANDLE - 6);
            }

            // Wheel over strip scrolls strip only; wheel over panel scrolls guide only.
            panel.act(ToggleCompGuide, None, false);
            paint(&panel, &mut input);
            input.scroll_limit = 5;
            assert!(input.scroll_at(&mut panel, x + 12, y + 40, 1));
            assert_eq!(panel.comp_guide_offset, 1);
            assert_eq!(panel.offsets[Tab::Comps as usize], 0);
            assert!(input.scroll_at(&mut panel, 100, 300, 1));
            assert_eq!(panel.comp_guide_offset, 1);
            assert_eq!(panel.offsets[Tab::Comps as usize], 1);

            // Open versions menu clears strip hits and blocks wheel scrolling over strip.
            panel.act(CompVersionsMenu(true), None, false);
            paint(&panel, &mut input);
            assert!(!input.hits.iter().any(|(_, a)| matches!(a, Detail(_) | ToggleCompGuide)));
            assert!(!input.scroll_at(&mut panel, x + 12, y + 40, 1));
            assert_eq!(panel.comp_guide_offset, 1);
            panel.act(CompVersionsMenu(false), None, false);
        }
    }

    #[test]
    fn comp_guide_strip_has_room_wherever_the_panel_is_dragged() {
        let mut panel = comp_strip_panel(4, 4);
        let need = Panel::COMP_GUIDE_STRIP_WIDTH + Panel::SIDE_STRIP_HANDLE;
        // 1296p scales by 1.2, where a pixel limit and its layout units can round apart.
        let game = Bounds { x: 0, y: 0, width: 2304, height: 1296 };
        for left in 0..=10_000 {
            panel.settings.position = Some([left, 400]);
            let l = layout_on(game, &panel, |_, _| Some(game));
            assert!(l.gutter >= need, "position {left}: {l:?}");
        }
    }

    #[test]
    fn a_wheel_over_a_vanished_strip_leaves_the_planner_alone() {
        let mut panel = comp_strip_panel(4, 30);
        panel.planner_trait_offset = 2;
        let mut input = Input::default();
        input.side_strip = Some(([WIDTH, BOARD_TOP, 206, 400], 5));
        panel.comps.clear();
        input.scroll_at(&mut panel, WIDTH + 12, BOARD_TOP + 40, 1);
        assert_eq!((panel.planner_trait_offset, panel.comp_guide_offset), (2, 0));
    }

    #[test]
    fn comp_guide_falls_back_in_panel_when_no_room_on_either_side() {
        let _renderer = Renderer::create(false).unwrap();
        let mut panel = comp_strip_panel(2, 4);
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let narrow = Bounds { x: 0, y: 0, width: 580, height: 1080 };
        let l = layout_on(game, &panel, |_, _| Some(narrow));
        assert!(l.gutter < Panel::COMP_GUIDE_STRIP_WIDTH + Panel::SIDE_STRIP_HANDLE);
        let mut surface = Surface::new(l.window.width, l.window.height).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut input = Input::default();
        paint_panel(Target::Gdi(&surface), &panel, &mut input, &l).unwrap();
        assert!(input.side_strip.is_none());
        assert!(input.hits.iter().any(|(_, a)| *a == Detail("car_0".into())));
        assert!(input.hits.iter().any(|(_, a)| *a == Detail("aug_00".into())));
        panel.comp_tab = super::super::plan::CompTab::Items;
        let items_l = layout_on(game, &panel, |_, _| Some(narrow));
        assert_eq!(items_l.x, l.x);
    }

    #[test]
    fn collapsed_pin_shows_items_only_for_starred_units() {
        let unit = |stars: Option<u8>| Unit {
            api_name: "DA_Viego19".into(),
            stars,
            items: vec!["item".into(); 3],
            board_index: None,
        };
        assert!(!folded_shows_items(&unit(None)));
        assert!(!folded_shows_items(&unit(Some(1))));
        assert!(folded_shows_items(&unit(Some(2))));
        assert!(folded_shows_items(&unit(Some(3))));
    }

    #[test]
    fn pool_keeps_ten_columns_and_scrolls_by_whole_rows() {
        assert_eq!(pool_rows(696 - 484), 5);
        assert_eq!(pool_rows(540 - 427), 2);
        assert_eq!(pool_rows(540 - 431), 2);
    }

    fn rects_overlap(a: Box2, b: Box2) -> bool {
        a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
    }

    #[test]
    fn strip_done_button_is_easy_to_hit_and_never_steals_neighbours() {
        let mut p = Panel::default();
        p.folded = true;
        for i in 0..12 {
            p.units.push(Unit {
                api_name: format!("U{i}"),
                stars: Some(2),
                items: vec!["item".into(); 3],
                board_index: Some(i as u8),
            });
        }
        let pitch = (400 / p.units.len() as i32).min(50);
        let w = (pitch - 3).min(42);
        let boxes: Vec<Box2> = (0..12).map(|j| [13 + j * pitch, 62, w, w + 4]).collect();
        for j in 0..12 {
            let btn = done_button_box(boxes[j], false, None);
            assert!(btn[2] >= 16 && btn[3] >= 16, "button {j} too small: {btn:?}");
            assert!(rects_overlap(btn, boxes[j]), "button {j} must overlap its portrait");
            assert!(btn[0] + btn[2] <= WIDTH, "button {j} overflows panel");
            for k in 0..12 {
                if k == j { continue; }
                assert!(!rects_overlap(btn, boxes[k]), "button {j} steals portrait {k}");
                assert!(!rects_overlap(btn, done_button_box(boxes[k], false, None)));
            }
        }

        // Real paint + hit-test: button yields ToggleDone, rest of portrait yields Open(Plan).
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(WIDTH, 160).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut canvas = Canvas {
            surface: Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: 0,
            height: 160,
            focus: None,
            hover_index: Some(3),
            scrollbar: None,
            picker_hits: None,
            clip_y: None,
            hover: Some(Open(Tab::Plan)),
            drag: None,
            flyout: None,
            side_strip: None,
        };
        canvas.folded().unwrap();
        let mut input = Input::default();
        input.hits = canvas.hits;
        let btn = done_button_box(boxes[3], false, None);
        assert_eq!(input.resolve_at(btn[0] + btn[2] / 2, btn[1] + btn[3] / 2).1, Some(ToggleDone(Some(3), 3)));
        assert_eq!(input.resolve_at(boxes[3][0] + 6, boxes[3][1] + 10).1, Some(Open(Tab::Plan)));
        assert_eq!(input.resolve_at(boxes[4][0] + 6, boxes[4][1] + 10).1, Some(Open(Tab::Plan)));

        // Three copies of one unit in the strip: hovering the first copy's button keeps it on the first copy.
        let mut dup = Panel::default();
        dup.folded = true;
        dup.units = (0..3)
            .map(|i| Unit { api_name: "DA_Rakan19".into(), stars: Some(2), items: vec![], board_index: Some(i) })
            .collect();
        let mut cdup = Canvas {
            surface: Target::Gdi(&surface),
            panel: &dup,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: 0,
            height: 160,
            focus: None,
            hover_index: None,
            scrollbar: None,
            picker_hits: None,
            clip_y: None,
            hover: Some(ToggleDone(Some(0), 0)),
            drag: None,
            flyout: None,
            side_strip: None,
        };
        cdup.folded().unwrap();
        let btns: Vec<_> = cdup.hits.iter().filter(|(_, a)| matches!(a, ToggleDone(..))).collect();
        assert_eq!(btns.len(), 1);
        assert_eq!(btns[0].1, ToggleDone(Some(0), 0));
    }

    #[test]
    fn board_done_button_avoids_items_lock_and_neighbour_hexes() {
        for small in [false, true] {
            for crowded in [false, true] {
                let (b, step) = board_cell(213, 100, 8, small);
                let [x, y, w, h] = b;
                let row_step = crowded.then_some(step);
                let btn = done_button_box(b, true, row_step);
                assert!(btn[2] >= 16 && btn[3] >= 16);
                let cell_hit = [x, y, w, step];
                assert!(
                    btn[0] >= cell_hit[0]
                        && btn[1] >= cell_hit[1]
                        && btn[0] + btn[2] <= cell_hit[0] + cell_hit[2]
                        && btn[1] + btn[3] <= cell_hit[1] + cell_hit[3],
                    "button {btn:?} escapes hex cell {cell_hit:?} (small={small}, crowded={crowded})"
                );
                // Clear of all 3 item slots at bottom.
                let (bottom, size) = if let Some(s) = row_step {
                    (y + s.min(h) - 2, w / 4)
                } else {
                    (y + h, (w / 3).min(16))
                };
                let left = x + (w - size * 3) / 2;
                for j in 0..3 {
                    let slot = [left + j * size, bottom - size, size, size];
                    assert!(!rects_overlap(btn, slot), "button {btn:?} overlaps slot {j} {slot:?}");
                }
                // Clear of unlock lock icon at top-right.
                let lock_d = (w / 3).clamp(10, 13);
                let lock_box = [x + w - lock_d, y + 8, lock_d, lock_d];
                assert!(!rects_overlap(btn, lock_box), "button {btn:?} overlaps lock {lock_box:?}");
                // Clear of every other hex cell hit box.
                for other in 0u8..28 {
                    if other == 8 { continue; }
                    let (ob, ostep) = board_cell(213, 100, other, small);
                    assert!(!rects_overlap(btn, [ob[0], ob[1], ob[2], ostep]));
                }
            }
        }

        let mut p = Panel::default();
        p.units.push(Unit {
            api_name: "U0".into(),
            stars: Some(2),
            items: vec!["i1".into(), "i2".into(), "i3".into()],
            board_index: Some(8),
        });
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(WIDTH, 400).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut canvas = Canvas {
            surface: Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: 0,
            height: 400,
            focus: None,
            hover_index: None,
            scrollbar: None,
            picker_hits: None,
            clip_y: None,
            hover: Some(Cell(8)),
            drag: None,
            flyout: None,
            side_strip: None,
        };
        canvas.board(213, 100, &p.units, true, false).unwrap();
        let mut input = Input::default();
        input.hits = std::mem::take(&mut canvas.hits);
        let (b, _) = board_cell(213, 100, 8, false);
        let btn = done_button_box(b, true, None);
        assert_eq!(input.resolve_at(btn[0] + btn[2] / 2, btn[1] + btn[3] / 2).1, Some(ToggleDone(Some(8), 0)));
        assert_eq!(input.resolve_at(b[0] + 24, b[1] + 24).1, Some(Cell(8)));
        assert_eq!(input.resolve_at(b[0] + 40, b[1] + 46).1, Some(ItemSlot(Some((8, 2)))));

        // The ribbon shows this unit's items, so its board slots appear only on hover.
        canvas.hits = vec![];
        canvas.hover = None;
        canvas.board(213, 100, &p.units, true, false).unwrap();
        assert!(!canvas.hits.iter().any(|(_, a)| matches!(a, ItemSlot(_))));

        // Three copies on the board: hovering the first copy's button shows only one button, on that copy.
        let mut dup = Panel::default();
        dup.units = (0..3)
            .map(|i| Unit { api_name: "DA_Rakan19".into(), stars: Some(2), items: vec![], board_index: Some(i) })
            .collect();
        let mut cdup = Canvas {
            surface: Target::Gdi(&surface),
            panel: &dup,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: 0,
            height: 400,
            focus: None,
            hover_index: None,
            scrollbar: None,
            picker_hits: None,
            clip_y: None,
            hover: Some(ToggleDone(Some(0), 0)),
            drag: None,
            flyout: None,
            side_strip: None,
        };
        cdup.board(213, 100, &dup.units, true, false).unwrap();
        let btns: Vec<_> = cdup.hits.iter().filter(|(_, a)| matches!(a, ToggleDone(..))).collect();
        assert_eq!(btns.len(), 1);
        assert_eq!(btns[0].1, ToggleDone(Some(0), 0));

        // Read-only board (Smeech / comp preview) must never emit ToggleDone.
        let mut ro = Canvas {
            surface: Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: 0,
            height: 400,
            focus: None,
            hover_index: None,
            scrollbar: None,
            picker_hits: None,
            clip_y: None,
            hover: Some(Cell(8)),
            drag: None,
            flyout: None,
            side_strip: None,
        };
        ro.board(213, 100, &p.units, false, false).unwrap();
        assert!(!ro.hits.iter().any(|(_, a)| matches!(a, ToggleDone(..))));
    }
}
