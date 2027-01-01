use super::super::bamboo::{row_items, GuideStatus, ItemsTipsView};
use super::super::plan::{Action, CompTab};
use super::*;

const CONTENT_X: i32 = 13;
const CONTENT_W: i32 = 400;
const CARD_PAD: i32 = 14;
const INNER_X: i32 = CONTENT_X + CARD_PAD;
const INNER_W: i32 = CONTENT_W - CARD_PAD * 2;
const PORTRAIT_W: i32 = 38;
const PORTRAIT_H: i32 = 42;
const HEADER_H: i32 = PORTRAIT_H;
const SECTION_GAP: i32 = 12;
const BEST_HEAD_H: i32 = 20;
const BEST_HEAD_GAP: i32 = 6;
const BEST_COLS: usize = 3;
const BEST_GAP: i32 = 8;
const BEST_TILE_W: i32 = (INNER_W - BEST_GAP * (BEST_COLS as i32 - 1)) / BEST_COLS as i32;
const BEST_ICON: i32 = 44;
const BEST_NAME_LINE_H: i32 = 15;
const BEST_TILE_H: i32 = 10 + BEST_ICON + 6 + BEST_NAME_LINE_H * 2 + 8;
const SMALL_HEAD_H: i32 = 18;
const SMALL_HEAD_GAP: i32 = 6;
const SMALL_ICON: i32 = 30;
const SMALL_GAP: i32 = 7;
const PAIR_GAP: i32 = 16;
const PAIR_COL_W: i32 = (INNER_W - PAIR_GAP) / 2;
const BLOCK_GAP: i32 = 12;
const VAULT_HEAD_H: i32 = 28;
const TIP_ICON: i32 = 28;
const TIP_TEXT_X: i32 = 52;
const TIP_TEXT_W: i32 = 354;
const TIP_HEAD_H: i32 = 22;
const TIP_LINE_H: i32 = 18;
const TIP_GAP: i32 = 14;
const STATUS_H: i32 = 26;
const CREDIT_H: i32 = 40;
const SCROLL_STEP: i32 = 44;
const TAB_PAD: i32 = 10;
const TAB_GAP: i32 = 6;
const BAMBOO_AUTHOR: &str = "@ImpetuousPanda";
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

pub(super) fn format_tip_date(value: &str) -> String {
    let Some(date) = value.get(..10) else {
        return value.to_owned();
    };
    let mut parts = date.split('-');
    let (Some(year), Some(month), Some(day)) = (parts.next(), parts.next(), parts.next()) else {
        return value.to_owned();
    };
    let (Ok(year), Ok(month), Ok(day)) = (
        year.parse::<i32>(),
        month.parse::<usize>(),
        day.parse::<u32>(),
    ) else {
        return value.to_owned();
    };
    let Some(name) = MONTHS.get(month.saturating_sub(1)) else {
        return value.to_owned();
    };
    format!("{name} {day}, {year}")
}

fn best_rows(count: usize) -> i32 {
    count.div_ceil(BEST_COLS) as i32
}

fn best_section_height(count: usize) -> i32 {
    if count == 0 {
        return 0;
    }
    let rows = best_rows(count);
    BEST_HEAD_H + BEST_HEAD_GAP + rows * BEST_TILE_H + (rows - 1) * BEST_GAP
}

fn small_per_row(col_w: i32) -> usize {
    ((col_w + SMALL_GAP) / (SMALL_ICON + SMALL_GAP)).max(1) as usize
}

fn small_grid_height(count: usize, col_w: i32) -> i32 {
    if count == 0 {
        return 0;
    }
    let rows = count.div_ceil(small_per_row(col_w)) as i32;
    rows * SMALL_ICON + (rows - 1) * SMALL_GAP
}

fn small_section_height(count: usize, col_w: i32) -> i32 {
    if count == 0 {
        return 0;
    }
    SMALL_HEAD_H + SMALL_HEAD_GAP + small_grid_height(count, col_w)
}

/// Exact pixel height of one carry card, shared by drawing and `items_content_height`.
fn carry_card_height(items: Option<&crate::tft::model::UnitItemization>) -> i32 {
    let best = row_items(items, 0).len();
    let alt = row_items(items, 1).len();
    let rad = row_items(items, 2).len();
    let art = row_items(items, 3).len();
    let emb = row_items(items, 4).len();
    let mut h = CARD_PAD + HEADER_H;
    let best_h = best_section_height(best);
    if best_h > 0 {
        h += SECTION_GAP + best_h;
    }
    let alt_h = small_section_height(alt, INNER_W);
    if alt_h > 0 {
        h += SECTION_GAP + alt_h;
    }
    let pair_h = match (rad > 0, art > 0) {
        (true, true) => small_section_height(rad, PAIR_COL_W).max(small_section_height(art, PAIR_COL_W)),
        (true, false) => small_section_height(rad, INNER_W),
        (false, true) => small_section_height(art, INNER_W),
        (false, false) => 0,
    };
    if pair_h > 0 {
        h += SECTION_GAP + pair_h;
    }
    let emb_h = small_section_height(emb, INNER_W);
    if emb_h > 0 {
        h += SECTION_GAP + emb_h;
    }
    h + CARD_PAD
}

fn clamp_two_lines(mut lines: Vec<String>) -> Vec<String> {
    if lines.len() <= 2 {
        return lines;
    }
    lines.truncate(2);
    if let Some(last) = lines.last_mut() {
        let trimmed = last.trim_end_matches(|c: char| c.is_whitespace() || c == '.');
        *last = format!("{trimmed}…");
    }
    lines
}

fn shows_vault(view: &ItemsTipsView) -> bool {
    !view.tips.is_empty()
        || view.own
        || matches!(
            view.status,
            GuideStatus::Loading | GuideStatus::Idle | GuideStatus::Failed
        )
}

#[test]
fn tip_dates_use_utc_calendar_days_without_the_time() {
    assert_eq!(format_tip_date("2026-12-07T14:13:53Z"), "Dec 7, 2026");
    assert_eq!(format_tip_date("bad"), "bad");
}

impl Canvas<'_> {
    pub(super) fn comp_tabs(&mut self, y: i32, active: CompTab) -> Result<(), String> {
        let guide_w = self.measure_text("Guide", 13, true)? + TAB_PAD * 2;
        let items_w = self.measure_text("Items and tips", 13, true)? + TAB_PAD * 2;
        self.segment(
            [CONTENT_X, y, guide_w, 30],
            "Guide",
            Action::CompTabTo(CompTab::Guide),
            active == CompTab::Guide,
        )?;
        self.segment(
            [CONTENT_X + guide_w + TAB_GAP, y, items_w, 30],
            "Items and tips",
            Action::CompTabTo(CompTab::Items),
            active == CompTab::Items,
        )
    }

    pub(super) fn bamboo_credit(&mut self, x: i32, y: i32) -> Result<(), String> {
        let _ = self.hit([x, y, 200, 24], Action::BambooCredit);
        self.icon([x, y + 2, 20, 20], "Bamboo")?;
        let label_w = (self
            .font()?
            .width("Bamboo", self.px(13))
            .map_err(|e| e.to_string())?
            / self.scale)
            .ceil() as i32;
        self.text([x + 26, y, label_w + 4, 24], "Bamboo", 13, true, INK, false)?;
        self.text(
            [x + 26 + label_w + 6, y, 150, 24],
            BAMBOO_AUTHOR,
            12,
            false,
            MUTED,
            false,
        )
    }

    fn items_content_height(&self, view: &ItemsTipsView) -> Result<i32, String> {
        let mut height = 0;
        for column in &view.columns {
            height += carry_card_height(column.items.as_ref()) + BLOCK_GAP;
        }
        if shows_vault(view) {
            height += VAULT_HEAD_H;
            if view.tips.is_empty() {
                height += STATUS_H;
            } else {
                for tip in &view.tips {
                    let lines = self.wrap(&tip.text, TIP_TEXT_W, 13)?.len().max(1) as i32;
                    height += TIP_HEAD_H + lines * TIP_LINE_H + TIP_GAP;
                }
            }
        }
        Ok(height + CREDIT_H)
    }

    pub(super) fn items_tips(&mut self, view: &ItemsTipsView, top: i32) -> Result<(), String> {
        let content_h = self.items_content_height(view)?;
        let scroll_y = self.scroll_pixels(top, content_h, SCROLL_STEP);
        let bottom = self.height - 8;
        self.clip_scroll(top, bottom, |canvas| {
            let mut y = top - scroll_y;
            for column in &view.columns {
                if y >= bottom {
                    break;
                }
                let card_h = carry_card_height(column.items.as_ref());
                if y + card_h >= top {
                    canvas.comp_item_block(column, y, card_h, top)?;
                }
                y += card_h + BLOCK_GAP;
            }
            if shows_vault(view) && y < bottom {
                canvas.fill([CONTENT_X, y, CONTENT_W, 1], LINE)?;
                canvas.text([CONTENT_X, y, 220, VAULT_HEAD_H], "Tech Vault", 15, true, INK, false)?;
                if view.status == GuideStatus::Ready {
                    if let Some(guide) = canvas.panel.bamboo.guide.as_ref().filter(|g| g.stale) {
                        let note = format!("Saved {}", super::comps::data_age(guide.fetched_at));
                        canvas.text(
                            [CONTENT_X + 220, y, CONTENT_W - 220, VAULT_HEAD_H],
                            &note,
                            12,
                            false,
                            GOLD,
                            false,
                        )?;
                    }
                }
                y += VAULT_HEAD_H;
                if view.tips.is_empty() {
                    match view.status {
                        GuideStatus::Failed => {
                            canvas.text(
                                [CONTENT_X, y, 350, STATUS_H],
                                "Couldn't load Tech Vault tips.",
                                13,
                                false,
                                MUTED,
                                false,
                            )?;
                            let retry = [385, y + 1, 28, 24];
                            let hot = canvas.hit(retry, Action::BambooGuideRetry);
                            canvas.slab(retry, 4, if hot { HOVER } else { WELL }, Some(if hot { SAGE } else { LINE }))?;
                            canvas.glyph(inset(retry, 6), Glyph::Retry, MUTED)?;
                        }
                        GuideStatus::Loading | GuideStatus::Idle => {
                            canvas.text(
                                [CONTENT_X, y, 350, STATUS_H],
                                "Loading Tech Vault tips.",
                                13,
                                false,
                                MUTED,
                                false,
                            )?;
                        }
                        GuideStatus::Ready if view.own => {
                            canvas.text(
                                [CONTENT_X, y, CONTENT_W, STATUS_H],
                                "No Tech Vault tips mention this comp yet.",
                                13,
                                false,
                                MUTED,
                                false,
                            )?;
                        }
                        _ => (),
                    }
                    y += STATUS_H;
                } else {
                    for tip in &view.tips {
                        if y >= bottom {
                            break;
                        }
                        y += canvas.bamboo_tip(tip, y, top)?;
                    }
                }
            }
            let credit_y = y.max(top - scroll_y);
            if credit_y < bottom {
                canvas.fill([CONTENT_X, credit_y, CONTENT_W, 1], LINE)?;
                canvas.bamboo_credit(CONTENT_X, credit_y + 8)?;
            }
            Ok(())
        })
    }

    fn comp_item_block(
        &mut self,
        column: &super::super::bamboo::GuideColumn,
        y: i32,
        card_h: i32,
        top: i32,
    ) -> Result<(), String> {
        let bottom = self.height - 8;
        self.slab([CONTENT_X, y, CONTENT_W, card_h], 8, SLAB, Some(SLAB_LINE))?;
        let mut cy = y + CARD_PAD;
        if cy + HEADER_H >= top && cy < bottom {
            let portrait = [INNER_X, cy, PORTRAIT_W, PORTRAIT_H];
            let hot = self.hit(portrait, Action::Detail(column.api_name.clone()));
            self.portrait(portrait, &column.api_name, hot)?;
            self.text(
                [INNER_X + PORTRAIT_W + 10, cy + 1, INNER_W - PORTRAIT_W - 10, 22],
                name(self.panel, &column.api_name),
                15,
                true,
                INK,
                false,
            )?;
            self.text(
                [INNER_X + PORTRAIT_W + 10, cy + 22, INNER_W - PORTRAIT_W - 10, 18],
                &column.role,
                13,
                false,
                MUTED,
                false,
            )?;
        }
        cy += HEADER_H;

        let best = row_items(column.items.as_ref(), 0);
        if !best.is_empty() {
            cy += SECTION_GAP;
            if cy + BEST_HEAD_H >= top && cy < bottom {
                self.text([INNER_X, cy, INNER_W, BEST_HEAD_H], "Best items", 13, true, INK, false)?;
            }
            cy += BEST_HEAD_H + BEST_HEAD_GAP;
            let row_offset = (INNER_W - (BEST_TILE_W * BEST_COLS as i32 + BEST_GAP * (BEST_COLS as i32 - 1))) / 2;
            for (index, id) in best.iter().enumerate() {
                let row = (index / BEST_COLS) as i32;
                let col = (index % BEST_COLS) as i32;
                let tx = INNER_X + row_offset + col * (BEST_TILE_W + BEST_GAP);
                let ty = cy + row * (BEST_TILE_H + BEST_GAP);
                if ty + BEST_TILE_H < top || ty >= bottom {
                    continue;
                }
                let tile = [tx, ty, BEST_TILE_W, BEST_TILE_H];
                let hot = self.hit(tile, Action::Detail(id.clone()));
                self.slab(
                    tile,
                    6,
                    if hot { HOVER } else { DEEP_WELL },
                    Some(if hot { SAGE } else { SLAB_LINE }),
                )?;
                let ix = tx + (BEST_TILE_W - BEST_ICON) / 2;
                let iy = ty + 10;
                self.icon([ix, iy, BEST_ICON, BEST_ICON], id)?;
                let lines = clamp_two_lines(self.wrap(name(self.panel, id), BEST_TILE_W - 12, 12)?);
                let name_top = iy + BEST_ICON + 6 + (BEST_NAME_LINE_H * 2 - lines.len() as i32 * BEST_NAME_LINE_H) / 2;
                for (li, line) in lines.iter().enumerate() {
                    self.text(
                        [tx + 6, name_top + li as i32 * BEST_NAME_LINE_H, BEST_TILE_W - 12, BEST_NAME_LINE_H],
                        line,
                        12,
                        true,
                        INK,
                        true,
                    )?;
                }
            }
            let rows = best_rows(best.len());
            cy += rows * BEST_TILE_H + (rows - 1) * BEST_GAP;
        }

        let alt = row_items(column.items.as_ref(), 1);
        if !alt.is_empty() {
            cy += SECTION_GAP;
            cy += self.small_item_group("Alternatives", alt, INNER_X, cy, INNER_W, top, bottom)?;
        }

        let rad = row_items(column.items.as_ref(), 2);
        let art = row_items(column.items.as_ref(), 3);
        match (!rad.is_empty(), !art.is_empty()) {
            (true, true) => {
                cy += SECTION_GAP;
                let h1 = self.small_item_group("Radiant", rad, INNER_X, cy, PAIR_COL_W, top, bottom)?;
                let h2 = self.small_item_group(
                    "Artifacts",
                    art,
                    INNER_X + PAIR_COL_W + PAIR_GAP,
                    cy,
                    PAIR_COL_W,
                    top,
                    bottom,
                )?;
                cy += h1.max(h2);
            }
            (true, false) => {
                cy += SECTION_GAP;
                cy += self.small_item_group("Radiant", rad, INNER_X, cy, INNER_W, top, bottom)?;
            }
            (false, true) => {
                cy += SECTION_GAP;
                cy += self.small_item_group("Artifacts", art, INNER_X, cy, INNER_W, top, bottom)?;
            }
            (false, false) => {}
        }

        let emb = row_items(column.items.as_ref(), 4);
        if !emb.is_empty() {
            cy += SECTION_GAP;
            let _ = self.small_item_group("Emblems", emb, INNER_X, cy, INNER_W, top, bottom)?;
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn small_item_group(
        &mut self,
        label: &str,
        ids: &[String],
        x: i32,
        y: i32,
        col_w: i32,
        top: i32,
        bottom: i32,
    ) -> Result<i32, String> {
        if y + SMALL_HEAD_H >= top && y < bottom {
            self.text([x, y, col_w, SMALL_HEAD_H], label, 12, false, MUTED, false)?;
        }
        let gy = y + SMALL_HEAD_H + SMALL_HEAD_GAP;
        let per_row = small_per_row(col_w);
        for (index, id) in ids.iter().enumerate() {
            let row = (index / per_row) as i32;
            let col = (index % per_row) as i32;
            let ix = x + col * (SMALL_ICON + SMALL_GAP);
            let iy = gy + row * (SMALL_ICON + SMALL_GAP);
            if iy + SMALL_ICON < top || iy >= bottom {
                continue;
            }
            let b = [ix, iy, SMALL_ICON, SMALL_ICON];
            let hot = self.hit(b, Action::Detail(id.clone()));
            self.slab(b, 4, DEEP_WELL, Some(if hot { SAGE } else { SLAB_LINE }))?;
            self.icon(inset(b, 1), id)?;
        }
        Ok(small_section_height(ids.len(), col_w))
    }

    fn bamboo_tip(&mut self, tip: &crate::tft::model::BambooTip, y: i32, top: i32) -> Result<i32, String> {
        let bottom = self.height - 8;
        let lines = self.wrap(&tip.text, TIP_TEXT_W, 13)?;
        let height = TIP_HEAD_H + lines.len().max(1) as i32 * TIP_LINE_H + TIP_GAP;
        if y + height < top {
            return Ok(height);
        }
        if y < bottom {
            let subject = tip.subject.as_deref().unwrap_or_default();
            let icon = [CONTENT_X, y + 1, TIP_ICON, TIP_ICON];
            if !subject.is_empty() {
                self.hit(icon, Action::Detail(subject.to_owned()));
                self.icon(icon, subject)?;
            }
            if !subject.is_empty() {
                self.text([TIP_TEXT_X, y, 220, 20], name(self.panel, subject), 13, true, INK, false)?;
            }
            let date = format_tip_date(&tip.date);
            let width = (self
                .font()?
                .width(&date, self.px(12))
                .map_err(|e| e.to_string())?
                / self.scale)
                .ceil() as i32;
            self.text(
                [CONTENT_X + CONTENT_W - width - 2, y, width + 4, 20],
                &date,
                12,
                false,
                MUTED,
                false,
            )?;
            for (index, line) in lines.iter().enumerate() {
                self.text(
                    [TIP_TEXT_X, y + TIP_HEAD_H + index as i32 * TIP_LINE_H, TIP_TEXT_W, TIP_LINE_H],
                    line,
                    13,
                    false,
                    INK,
                    false,
                )?;
            }
        }
        Ok(height)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tft::model::BambooGuide;
    use serde_json::json;
    use std::collections::BTreeMap;

    fn comp() -> crate::tft::model::Comp {
        serde_json::from_value(json!({
            "id": "tftacademy:test", "name": "Test", "tier": "A", "source": "TFTAcademy",
            "source_url": "", "set": 19,
            "units": [
                { "api_name": "champA", "stars": 2, "items": ["A", "B"], "board_index": 0 },
                { "api_name": "champB", "stars": 2, "items": ["C", "D"], "board_index": 1 }
            ],
            "guide_carries": ["champA", "champB"]
        }))
        .unwrap()
    }

    fn test_canvas<'a>(p: &'a Panel, surface: &'a Surface, height: i32) -> Canvas<'a> {
        Canvas {
            surface: Target::Gdi(surface),
            panel: p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: 0,
            height,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
            planner_traits: None,
        }
    }

    fn ready_panel(champion_items: serde_json::Value) -> Panel {
        let mut p = Panel::default();
        p.tab = Tab::Comps;
        p.bamboo.set_guide(BambooGuide {
            tips: vec![],
            champion_items: serde_json::from_value::<BTreeMap<_, _>>(champion_items).unwrap(),
            ..Default::default()
        });
        p
    }

    #[test]
    fn a_partly_scrolled_block_still_draws_its_visible_rows_and_hits() {
        let guide = json!({
            "champA": { "role": "Magic Tank", "best": ["Abest"], "alt": ["Aalt"], "radiant": ["Arad"], "artifact": ["Aart"], "emblem": ["Aemb"] },
            "champB": { "role": "Magic Tank", "best": ["Bbest"], "alt": ["Balt"], "radiant": ["Brad"], "artifact": ["Bart"], "emblem": ["Bemb"] }
        });
        let mut p = ready_panel(guide);
        let c = comp();
        let view = p.items_tips_view(&c);
        assert!(view.visible);
        p.offsets[Tab::Comps as usize] = 6;
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(426, 420).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
        let mut canvas = test_canvas(&p, &surface, 420);
        canvas.items_tips(&view, 126).unwrap();
        assert!(canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Aart".into())));
        assert!(canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Aemb".into())));
        assert!(canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Bbest".into())));
        assert!(!canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Abest".into())));
    }

    #[test]
    fn long_item_rows_wrap_onto_a_second_line_and_keep_repeats() {
        let mut best: Vec<String> = vec!["item0".into(), "item0".into()];
        best.extend((1..4).map(|i| format!("item{i}")));
        let guide = json!({
            "champA": {
                "role": "Magic Tank", "best": best, "alt": [], "radiant": [], "artifact": [], "emblem": []
            }
        });
        let mut p = ready_panel(guide);
        let c = comp();
        let view = p.items_tips_view(&c);
        p.offsets[Tab::Comps as usize] = 0;
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(426, 500).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
        let mut canvas = test_canvas(&p, &surface, 500);
        canvas.items_tips(&view, 126).unwrap();
        let repeats = canvas.hits.iter().filter(|(_, a)| *a == Action::Detail("item0".into())).count();
        assert_eq!(repeats, 2, "repeated best items stay");
        let first = canvas.hits.iter().find(|(_, a)| *a == Action::Detail("item0".into())).unwrap().0;
        let fourth = canvas.hits.iter().find(|(_, a)| *a == Action::Detail("item2".into())).unwrap().0;
        assert_eq!(fourth[1], first[1] + BEST_TILE_H + BEST_GAP);
        assert_eq!(fourth[0], first[0]);
        let fifth = canvas.hits.iter().find(|(_, a)| *a == Action::Detail("item3".into())).unwrap().0;
        assert_eq!(fifth[1], fourth[1]);
        assert_eq!(fifth[0], first[0] + BEST_TILE_W + BEST_GAP);
    }

    #[test]
    fn empty_item_groups_leave_no_hole_and_measured_height_matches_drawn() {
        let full = json!({
            "champA": {
                "role": "Magic marksman",
                "best": ["b1", "b2", "b3", "b4"],
                "alt": ["a1", "a2", "a3"],
                "radiant": ["r1", "r2", "r3", "r4", "r5", "r6"],
                "artifact": ["f1", "f2", "f3", "f4", "f5", "f6"],
                "emblem": ["e1", "e2"]
            }
        });
        let sparse = json!({
            "champA": {
                "role": "Magic tank",
                "best": ["b1", "b2", "b3"],
                "alt": [],
                "radiant": [],
                "artifact": [],
                "emblem": ["e1"]
            }
        });
        let p_full = ready_panel(full);
        let p_sparse = ready_panel(sparse);
        let c = comp();
        let v_full = p_full.items_tips_view(&c);
        let v_sparse = p_sparse.items_tips_view(&c);
        let h_full = carry_card_height(v_full.columns[0].items.as_ref());
        let h_sparse = carry_card_height(v_sparse.columns[0].items.as_ref());
        let expected_sparse = CARD_PAD + HEADER_H + SECTION_GAP + best_section_height(3) + SECTION_GAP + small_section_height(1, INNER_W) + CARD_PAD;
        assert_eq!(h_sparse, expected_sparse);
        assert!(h_full > h_sparse);

        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(426, 900).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
        let mut canvas = test_canvas(&p_full, &surface, 900);
        let measured = canvas.items_content_height(&v_full).unwrap();
        canvas.items_tips(&v_full, 126).unwrap();
        let credit_box = canvas.hits.iter().find(|(_, a)| *a == Action::BambooCredit).unwrap().0;
        let expected_bottom = 126 + measured - CREDIT_H + 8 + credit_box[3];
        assert_eq!(credit_box[1] + credit_box[3], expected_bottom);

        // Radiant (6 items, 2 rows) and Artifacts (6 items, 2 rows) never overlap horizontally.
        let r_hits: Vec<Box2> = canvas.hits.iter().filter(|(_, a)| matches!(a, Action::Detail(id) if id.starts_with('r'))).map(|(b, _)| *b).collect();
        let f_hits: Vec<Box2> = canvas.hits.iter().filter(|(_, a)| matches!(a, Action::Detail(id) if id.starts_with('f'))).map(|(b, _)| *b).collect();
        assert_eq!(r_hits.len(), 6);
        assert_eq!(f_hits.len(), 6);
        for rb in &r_hits {
            assert!(rb[0] + rb[2] <= INNER_X + PAIR_COL_W);
            for fb in &f_hits {
                assert!(fb[0] >= INNER_X + PAIR_COL_W + PAIR_GAP);
            }
        }
    }

    #[test]
    fn tabs_are_sized_from_measured_text_at_80_percent() {
        let mut p = ready_panel(json!({}));
        p.settings.scale = 80;
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(426, 300).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
        let mut canvas = Canvas { scale: 0.82, ..test_canvas(&p, &surface, 300) };
        canvas.comp_tabs(88, CompTab::Items).unwrap();
        let items = canvas.hits.iter().find(|(_, a)| *a == Action::CompTabTo(CompTab::Items)).unwrap().0;
        let guide = canvas.hits.iter().find(|(_, a)| *a == Action::CompTabTo(CompTab::Guide)).unwrap().0;
        let measured = canvas.measure_text("Items and tips", 13, true).unwrap();
        assert_eq!(items[2], measured + TAB_PAD * 2);
        assert_eq!(items[0], guide[0] + guide[2] + TAB_GAP);
    }
}
