use super::*;
use super::super::smeech_plan::{pick_key, picked_row, place_board, RankedRow};
use crate::tft::smeech::{ActiveTrait, SMEECH};
use std::collections::BTreeSet;

const FACE: i32 = 30;
const ROW_H: i32 = 53;
const PAGE_MAX: i32 = 5;

fn kept_total_label(total: usize) -> String {
    format!(" of {}, ", total)
}

fn plan_stays_text(units: usize) -> String {
    format!("Your plan stays as is, {} units", units)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FaceState {
    Plain,
    Shared,
    Add,
}

impl Canvas<'_> {
    pub(super) fn planner_header(
        &mut self,
        title: &str,
        count_badge: Option<usize>,
        count_text: Option<&str>,
        smeech: bool,
    ) -> Result<(), String> {
        let p = self.panel;
        self.fill([13, 57, 2, 16], if smeech { GOLD } else { SAGE })?;
        let has_pick = smeech
            && p.tools.smeech.as_ref().is_some_and(|unlock| {
                picked_row(&unlock.rows, p.smeech_pick.as_deref()).is_some()
            });
        let act = if smeech {
            if has_pick {
                let w = (self.measure_text("Clear pick", 12, true)? + 20).clamp(60, 78);
                Some(([380 - w, 52, w, 26], "Clear pick", SmeechClearPick, false))
            } else {
                None
            }
        } else if p.reset_until.is_some() {
            Some(([311, 52, 69, 26], "Confirm?", Clear, true))
        } else {
            Some(([330, 52, 50, 26], "Reset", Clear, false))
        };
        let mode_right = act.as_ref().map_or(380, |(b, _, _, _)| b[0]) - 8;
        let mode_left = self.mode_switch(mode_right, smeech)?;
        let count_reserve = if let Some(text) = count_text {
            self.measure_text(text, 12, false)?.min(120) + 2
        } else if count_badge.is_some() {
            40
        } else {
            0
        };
        let title_max = 150.min((mode_left - 4 - count_reserve - 6 - 23).max(60));
        let title_w = self.font()?.width(title, self.px(17)).map_err(|e| e.to_string())?;
        let w = ((title_w / self.scale).ceil() as i32 + 3).min(title_max);
        self.text([23, 44, w, 42], title, 17, true, INK, false)?;
        let badge_x = 23 + w + 6;
        let max_badge = (mode_left - 4 - badge_x).max(0);
        if !smeech && p.reset_pin_failed {
            if max_badge >= 16 {
                self.label([badge_x, 44, max_badge, 42], "Could not reset pin", 12, 0xffffaba4, false)?;
            }
        } else if let Some(n) = count_badge {
            let label = n.to_string();
            let with_icon = self.badge_width(&label, Some(Glyph::Group), i32::MAX, 22)?;
            let text_only = self.badge_width(&label, None, i32::MAX, 22)?;
            if max_badge >= with_icon {
                self.badge([badge_x, 54, max_badge, 22], &label, Some(Glyph::Group), MUTED)?;
            } else if max_badge >= text_only.min(max_badge) && max_badge >= 22 {
                self.badge([badge_x, 54, max_badge, 22], &label, None, MUTED)?;
            }
        } else if let Some(text) = count_text {
            if max_badge >= 12 {
                self.label([badge_x, 44, max_badge, 42], text, 12, MUTED, false)?;
            }
        }
        if let Some((b, label, action, on)) = act {
            self.button(b, label, action, on)?;
        }
        Ok(())
    }

    fn mode_switch(&mut self, right: i32, smeech: bool) -> Result<i32, String> {
        let plan_w = (self.measure_text("Plan", 12, true)? + 10).max(36);
        let smeech_w = (self.measure_text("Smeech", 12, true)? + 10).max(50);
        let total = plan_w + smeech_w + 6;
        let x = right - total;
        self.slab([x, 50, total, 28], 5, DEEP_WELL, Some(LINE_2))?;
        let plan_box = [x + 2, 52, plan_w, 24];
        let smeech_box = [x + 4 + plan_w, 52, smeech_w, 24];
        for (box_, active, action, text, color) in [
            (plan_box, !smeech, SmeechMode(false), "Plan", SAGE),
            (smeech_box, smeech, SmeechMode(true), "Smeech", GOLD),
        ] {
            let hot = self.hit(box_, action);
            if active {
                self.slab(box_, 3, WELL, None)?;
                self.fill([box_[0] + 4, box_[1] + box_[3] - 2, box_[2] - 8, 2], color)?;
            } else if hot {
                self.slab(box_, 3, HOVER, None)?;
            }
            let ink = if active { color } else if hot { INK } else { TEXT_3 };
            self.text(box_, text, 12, true, ink, true)?;
        }
        Ok(x)
    }

    pub(super) fn smeech_planner(&mut self) -> Result<(), String> {
        let p = self.panel;
        let selected = p.tools.smeech.as_ref().and_then(|unlock| picked_row(&unlock.rows, p.smeech_pick.as_deref()));
        let plan_ids: BTreeSet<String> = p.roll_units().map(|unit| unit.api_name.clone()).collect();
        let plan_empty = plan_ids.is_empty();
        let title = selected.map_or("Smeech unlock", |row| row.title.as_str());
        let count = if let Some(row) = selected {
            format!("{} units", row.units.len())
        } else if plan_empty {
            "no plan".to_owned()
        } else {
            format!("{} in plan", plan_ids.len())
        };
        self.planner_header(title, None, Some(&count), true)?;

        let short = self.height < 650;
        let y = if short { 257 } else { 314 };
        self.pane([2, 87, 422, y - 87], 0, 0xff17171d, None)?;
        self.wash([2, 87, 422, y - 87], 0x343d3d4d, 0x6006060a, false)?;
        let placed = selected.map(|row| place_board(&p.units, &row.units, p.catalog.as_ref()));
        let units = placed.as_ref().map_or(&p.units[..], |board| board.units.as_slice());
        self.board(213, 100, units, false, short)?;
        if let Some(board) = &placed {
            self.smeech_hex_marks(213, 100, &board.units, &board.shared, short)?;
        }

        if let Some(row) = selected {
            let kept = row.units.iter().filter(|unit| plan_ids.contains(&unit.api_name)).count();
            let to_add = row.units.len().saturating_sub(kept);
            let kept_label = kept.to_string();
            let total_label = kept_total_label(row.units.len());
            let add_label = to_add.to_string();
            let parts = [
                ("Keeps ", MUTED, false),
                (kept_label.as_str(), SAGE, true),
                (total_label.as_str(), MUTED, false),
                (add_label.as_str(), GOLD, true),
                (" to add", MUTED, false),
            ];
            self.phrase(13, y, 36, 13, &parts)?;
            self.smeech_legend(413, y, 36)?;
        } else if plan_empty {
            self.label(
                [13, y, 400, 36],
                "Plan a team and boards rank by how much you keep",
                13,
                MUTED,
                false,
            )?;
        } else {
            let text = plan_stays_text(plan_ids.len());
            self.label([13, y, 280, 36], &text, 13, MUTED, false)?;
            self.smeech_legend(413, y, 36)?;
        }

        let trait_y = y + 36;
        self.fill([2, trait_y, 422, 1], LINE)?;
        let plan_extra = p.catalog.as_ref().map_or(0, |catalog| {
            let n = super::planner::active_traits(catalog, p.roll_units()).len();
            if n == 0 { 0 } else { (n as i32 - 1) / 12 * 27 }
        });
        let trait_extra = if let Some(row) = selected {
            self.smeech_traits(trait_y, &row.traits)?;
            plan_extra
        } else {
            self.traits(trait_y + 7)?
        };
        let bar = trait_y + 38 + trait_extra;
        self.fill([2, bar, 422, 1], LINE)?;
        self.fill([2, bar + 36, 422, 1], LINE)?;
        let Some(unlock) = p.tools.smeech.as_ref() else {
            self.label([13, bar + 48, 400, 24], "Loading Smeech boards…", 13, MUTED, false)?;
            return Ok(());
        };
        let ranked = p
            .smeech_rank
            .borrow_mut()
            .ranked(p.tools.smeech_version, &unlock.rows, &plan_ids, p.smeech_filter);
        let list_top = bar + 36;
        let per_page = (((self.height - list_top - 4) / ROW_H).clamp(1, PAGE_MAX)) as usize;
        let pages = ranked.len().div_ceil(per_page).max(1);
        let page = p.smeech_page.min(pages - 1);
        self.smeech_controls(bar, ranked.len(), plan_empty, page, per_page, pages)?;
        if ranked.is_empty() {
            self.label([13, list_top + 10, 400, 24], "No Smeech boards match this filter", 13, MUTED, false)?;
            return Ok(());
        }
        for (i, entry) in ranked.iter().skip(page * per_page).take(per_page).enumerate() {
            let row_y = list_top + i as i32 * ROW_H;
            let picked = p.smeech_pick.as_deref() == Some(pick_key(entry.row).as_str());
            self.smeech_row(row_y, entry, &plan_ids, plan_empty, picked)?;
        }
        Ok(())
    }

    fn smeech_controls(
        &mut self,
        bar: i32,
        total: usize,
        plan_empty: bool,
        page: usize,
        per_page: usize,
        pages: usize,
    ) -> Result<(), String> {
        let p = self.panel;
        if plan_empty {
            self.text([13, bar, 140, 36], "Default order", 13, true, MUTED, false)?;
        } else {
            let lw = self.measure_text("Keeps at least", 12, true)?;
            self.text([13, bar, lw, 36], "Keeps at least", 12, true, MUTED, false)?;
            let mut x = 13 + lw + 8;
            for (label, value) in [("Any", 0u8), ("3", 3), ("5", 5), ("7", 7)] {
                let w = if value == 0 { 36 } else { 28 };
                let on = p.smeech_filter == value;
                self.filter_chip([x, bar + 4, w, 28], label, SmeechFilter(value), None, on)?;
                x += w + 4;
            }
        }
        if total == 0 {
            return Ok(());
        }
        let start = page * per_page + 1;
        let end = ((page + 1) * per_page).min(total);
        let label = format!("{start}–{end} of {total}");
        let tw = self.measure_text(&label, 12, false)?;
        let total_w = 16 + 4 + tw + 4 + 16;
        let x0 = 413 - total_w;
        let prev_box = [x0, bar + 4, 16, 28];
        let next_box = [x0 + total_w - 16, bar + 4, 16, 28];
        let prev_hot = page > 0 && self.hit(prev_box, SmeechPage(page - 1));
        let next_hot = page + 1 < pages && self.hit(next_box, SmeechPage(page + 1));
        self.text([x0 + 20, bar, tw + 2, 36], &label, 12, false, MUTED, false)?;
        self.glyph(
            [prev_box[0], prev_box[1], 16, 28],
            Glyph::Back,
            if prev_hot { SAGE } else if page > 0 { MUTED } else { TEXT_3 },
        )?;
        self.glyph(
            [next_box[0], next_box[1], 16, 28],
            Glyph::Next,
            if next_hot { SAGE } else if page + 1 < pages { MUTED } else { TEXT_3 },
        )?;
        Ok(())
    }

    fn smeech_row(
        &mut self,
        y: i32,
        entry: &RankedRow,
        plan_ids: &BTreeSet<String>,
        plan_empty: bool,
        picked: bool,
    ) -> Result<(), String> {
        let key = pick_key(entry.row);
        let hot = self.hit([2, y, 422, ROW_H], SmeechPick(key));
        if picked {
            self.fill([2, y, 422, ROW_H], RAISED)?;
            self.fill([2, y, 3, ROW_H], GOLD)?;
        } else if hot {
            self.fill([2, y, 422, ROW_H], HOVER)?;
        }
        self.fill([13, y, 400, 1], LINE)?;
        let right_w = if plan_empty {
            let label = source(entry.row.source);
            let w = self.measure_text(label, 12, false)?;
            self.label([413 - w, y + 2, w, 18], label, 12, MUTED, false)?;
            w
        } else {
            let kept = entry.kept.to_string();
            let total = kept_total_label(entry.row.units.len());
            let add = entry.to_add.to_string();
            let parts = [
                ("Keeps ", MUTED, false),
                (kept.as_str(), SAGE, true),
                (total.as_str(), MUTED, false),
                (add.as_str(), GOLD, true),
                (" to add", MUTED, false),
            ];
            self.phrase_right(413, y + 2, 18, 12, &parts)?
        };
        let tag_w = if picked {
            self.measure_text("On board", 12, true)? + 8
        } else {
            0
        };
        let title_max = (410 - 13 - right_w - tag_w - 8).max(30);
        let title = entry.row.title.as_str();
        let title_w = self.measure_text(title, 13, true)?.min(title_max);
        self.text([13, y + 2, title_w, 18], title, 13, true, INK, false)?;
        if picked {
            self.text([13 + title_w + 6, y + 3, 64, 16], "On board", 12, true, GOLD, false)?;
        }
        let faces = entry.row.units.len();
        for (i, unit) in entry.row.units.iter().enumerate() {
            let x = if faces <= 1 {
                13
            } else {
                13 + i as i32 * (400 - FACE) / (faces as i32 - 1)
            };
            let state = if plan_empty {
                FaceState::Plain
            } else if plan_ids.contains(&unit.api_name) {
                FaceState::Shared
            } else {
                FaceState::Add
            };
            self.smeech_face([x, y + 22, FACE, FACE], &unit.api_name, state)?;
        }
        Ok(())
    }

    fn smeech_traits(&mut self, top: i32, traits: &[ActiveTrait]) -> Result<(), String> {
        self.smeech_face_ring([13, top + 7, 24, 24], SMEECH, FaceState::Plain, cost_color(7))?;
        self.text([47, top + 4, 96, 16], "9 / 9 traits", 13, true, GOLD, false)?;
        self.label([47, top + 19, 96, 14], "Smeech unlocks", 12, MUTED, false)?;
        let n = traits.len().clamp(1, 9);
        let pitch = (264 / n as i32).min(24);
        for (i, trait_) in traits.iter().take(9).enumerate() {
            let x = 149 + i as i32 * pitch;
            self.metal_hex([x, top + 8, 20, 22], trait_.tone)?;
            self.icon([x + 3, top + 12, 14, 14], &trait_.id)?;
        }
        Ok(())
    }

    fn smeech_hex_marks(
        &self,
        center: i32,
        y: i32,
        units: &[Unit],
        shared: &BTreeSet<String>,
        small: bool,
    ) -> Result<(), String> {
        let (w, h, step) = if small { (37, 36, 39) } else { (49, 54, 48) };
        let origin = center - (w + 3) * 15 / 4;
        for unit in units {
            let Some(i) = unit.board_index else { continue };
            let row = i as i32 / 7;
            let b = [
                origin + (i as i32 % 7) * (w + 3) + (row % 2) * (w + 3) / 2,
                y + row * step,
                w,
                h,
            ];
            let pip = [b[0] + w * 78 / 100 - 7, b[1] + h * 17 / 100 - 7, 14, 14];
            if shared.contains(&unit.api_name) {
                self.pip(pip, SAGE)?;
            } else {
                self.polygon(self.rect(b), 0x800b0b0d)?;
                let pts = hex_points(self.rect(inset(b, 1)));
                self.dashed_polyline(&pts, true, GOLD, 1.5, 4.0, 3.0)?;
                self.plus_pip(pip)?;
            }
        }
        Ok(())
    }

    fn smeech_face(&self, b: Box2, id: &str, state: FaceState) -> Result<(), String> {
        self.smeech_face_ring(b, id, state, self.cost(id))
    }

    fn smeech_face_ring(&self, b: Box2, id: &str, state: FaceState, ring: u32) -> Result<(), String> {
        let [x, y, w, _] = b;
        let radius = (w / 5).max(3);
        self.slab(b, radius, DEEP_WELL, None)?;
        let inner = inset(b, 2);
        self.clip_rounded(inner, (radius - 1).max(1), || self.icon(inner, id))?;
        if state == FaceState::Add {
            self.slab(inner, (radius - 1).max(1), 0x800b0b0d, None)?;
            self.dashed_rounded_rect(inset(b, 1), (w as f32 / 6.0).max(3.0), GOLD, 1.5)?;
        } else {
            self.rounded(
                self.rect(inset(b, 1)),
                (w as f32 / 6.0).max(3.0) * self.scale,
                0,
                Some((ring, 1.5 * self.scale)),
            )?;
        }
        match state {
            FaceState::Plain => Ok(()),
            FaceState::Shared => self.pip([x + w - 12, y - 3, 14, 14], SAGE),
            FaceState::Add => self.plus_pip([x + w - 12, y - 3, 14, 14]),
        }
    }

    fn pip(&self, b: Box2, color: u32) -> Result<(), String> {
        let [_, _, w, _] = b;
        self.slab(inset(b, -2), w / 2 + 2, RAIL, None)?;
        self.slab(b, w / 2, color, None)?;
        let r = self.rect(b);
        let p = |u: f32, v: f32| PointF {
            X: r.X + u * r.Width,
            Y: r.Y + v * r.Height,
        };
        self.stroke_segments(
            &[
                [p(0.18, 0.52), p(0.42, 0.76)],
                [p(0.42, 0.76), p(0.84, 0.28)],
            ],
            BRAND_INK,
            2.0,
        )
    }

    fn plus_pip(&self, b: Box2) -> Result<(), String> {
        let [x, y, w, h] = b;
        self.slab(inset(b, -2), w / 2 + 2, RAIL, None)?;
        self.slab(b, w / 2, GOLD, None)?;
        self.glyph([x + 2, y + 2, w - 4, h - 4], Glyph::Plus, RAIL)
    }

    fn smeech_legend(&self, right: i32, top: i32, h: i32) -> Result<(), String> {
        let (first, second) = ("In your plan", "To add");
        let w1 = self.measure_text(first, 12, false)?;
        let w2 = self.measure_text(second, 12, false)?;
        let item1 = 11 + 5 + w1;
        let total = item1 + 12 + 11 + 5 + w2;
        let mut x = right - total;
        let y = top + (h - 11) / 2;
        self.slab([x, y, 11, 11], 3, SAGE, None)?;
        self.label([x + 16, top, w1 + 2, h], first, 12, MUTED, false)?;
        x += item1 + 12;
        self.dashed_rounded_rect([x, y, 11, 11], 3.0, GOLD, 1.5)?;
        self.label([x + 16, top, w2 + 2, h], second, 12, MUTED, false)
    }

    fn phrase(
        &self,
        x: i32,
        y: i32,
        h: i32,
        size: i32,
        parts: &[(&str, u32, bool)],
    ) -> Result<i32, String> {
        let mut left = x;
        for &(text, color, strong) in parts {
            let w = self.measure_text(text, size, strong)?;
            self.text([left, y, w, h], text, size, strong, color, false)?;
            left += w;
        }
        Ok(left - x)
    }

    fn phrase_right(
        &self,
        right: i32,
        y: i32,
        h: i32,
        size: i32,
        parts: &[(&str, u32, bool)],
    ) -> Result<i32, String> {
        let total = parts
            .iter()
            .map(|&(text, _, strong)| self.measure_text(text, size, strong))
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .sum::<i32>();
        self.phrase(right - total, y, h, size, parts)?;
        Ok(total)
    }

    fn stroke_segments(&self, segments: &[[PointF; 2]], color: u32, width: f32) -> Result<(), String> {
        if segments.is_empty() {
            return Ok(());
        }
        let width = width * self.scale;
        let s = gdi!(self, g => {
            for segment in segments {
                g.path(segment, color, Some(width))?;
            }
            Ok(())
        });
        s.with_pen(color, width, |pen| unsafe {
            GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
            GdipSetPenLineJoin(pen, LineJoinRound);
            let mut result = gp::Ok;
            for segment in segments {
                result = GdipDrawLines(s.graphics, pen, segment.as_ptr(), 2);
                if result != gp::Ok {
                    break;
                }
            }
            result
        })
    }

    fn rounded_rect_points(&self, b: Box2, radius: f32) -> Vec<PointF> {
        let [x, y, w, h] = b;
        let (x0, y0, x1, y1) = (x as f32, y as f32, (x + w) as f32, (y + h) as f32);
        let r = radius.min(w as f32 / 2.).min(h as f32 / 2.);
        let off = self.offset as f32;
        let scale = self.scale;
        let pt = |px: f32, py: f32| PointF {
            X: ((px + off) * scale).round(),
            Y: (py * scale).round(),
        };
        let corners = [
            (x1 - r, y0 + r, -90.0f32),
            (x1 - r, y1 - r, 0.0),
            (x0 + r, y1 - r, 90.0),
            (x0 + r, y0 + r, 180.0),
        ];
        let mut pts = Vec::with_capacity(20);
        for &(cx, cy, a0) in &corners {
            for step in 0..=4 {
                let a = (a0 + step as f32 * 22.5).to_radians();
                pts.push(pt(cx + r * a.cos(), cy + r * a.sin()));
            }
        }
        pts
    }

    fn dashed_rounded_rect(&self, b: Box2, radius: f32, color: u32, width: f32) -> Result<(), String> {
        let pts = self.rounded_rect_points(b, radius);
        self.dashed_polyline(&pts, true, color, width, 3.0, 2.0)
    }

    fn dashed_polyline(
        &self,
        pts: &[PointF],
        closed: bool,
        color: u32,
        width: f32,
        dash: f32,
        gap: f32,
    ) -> Result<(), String> {
        let n = pts.len();
        if n < 2 {
            return Ok(());
        }
        let (dash, gap) = (dash * self.scale, gap * self.scale);
        let mut segments: Vec<[PointF; 2]> = Vec::new();
        let edges = if closed { n } else { n - 1 };
        for i in 0..edges {
            let a = pts[i];
            let b = pts[(i + 1) % n];
            let (dx, dy) = (b.X - a.X, b.Y - a.Y);
            let len = (dx * dx + dy * dy).sqrt();
            if len < 0.01 {
                continue;
            }
            let (ux, uy) = (dx / len, dy / len);
            let mut t = 0.0;
            while t < len {
                let end = (t + dash).min(len);
                if end - t > 0.5 {
                    segments.push([
                        PointF { X: a.X + ux * t, Y: a.Y + uy * t },
                        PointF { X: a.X + ux * end, Y: a.Y + uy * end },
                    ]);
                }
                t += dash + gap;
            }
        }
        self.stroke_segments(&segments, color, width)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smeech_copy_uses_commas_instead_of_middle_dots() {
        assert_eq!(kept_total_label(5), " of 5, ");
        assert_eq!(plan_stays_text(4), "Your plan stays as is, 4 units");
        assert!(!kept_total_label(5).contains('\u{00b7}'));
        assert!(!plan_stays_text(4).contains('\u{00b7}'));
    }
}
