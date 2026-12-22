use super::super::bamboo::{row_items, ItemsTipsView, GuideStatus, ROW_LABELS};
use super::super::plan::{Action, CompTab};
use super::*;

const CONTENT_X: i32 = 13;
const CONTENT_W: i32 = 400;
const BLOCK_HEADER_H: i32 = 34;
const ROW_H: i32 = 26;
const ITEM_ICON: i32 = 24;
const ITEM_ICON_X: i32 = 102;
const ITEM_GAP: i32 = 5;
const ITEMS_PER_LINE: usize =
    ((CONTENT_W - (ITEM_ICON_X - CONTENT_X) + ITEM_GAP) / (ITEM_ICON + ITEM_GAP)) as usize;
const BLOCK_GAP: i32 = 14;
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

fn item_lines(count: usize) -> i32 {
    count.max(1).div_ceil(ITEMS_PER_LINE) as i32
}

fn item_row_height(count: usize) -> i32 {
    item_lines(count) * ROW_H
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
    pub(super) fn comp_tabs(&mut self, active: CompTab) -> Result<(), String> {
        let guide_w = self.measure_text("Guide", 13, true)? + TAB_PAD * 2;
        let items_w = self.measure_text("Items and tips", 13, true)? + TAB_PAD * 2;
        let y = 88;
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
            height += BLOCK_HEADER_H;
            for key in 0..ROW_LABELS.len() {
                let ids = row_items(column.items.as_ref(), key);
                if !ids.is_empty() {
                    height += item_row_height(ids.len());
                }
            }
            height += BLOCK_GAP;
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
                canvas.comp_item_block(column, y, top)?;
                y += BLOCK_HEADER_H;
                for key in 0..ROW_LABELS.len() {
                    let ids = row_items(column.items.as_ref(), key);
                    if !ids.is_empty() {
                        y += item_row_height(ids.len());
                    }
                }
                y += BLOCK_GAP;
            }
            if shows_vault(view) && y < bottom {
                canvas.fill([CONTENT_X, y, CONTENT_W, 1], LINE)?;
                canvas.text([CONTENT_X, y, 220, VAULT_HEAD_H], "Tech Vault", 15, true, INK, false)?;
                if view.status == GuideStatus::Ready {
                    if let Some(guide) = canvas.panel.bamboo.guide.as_ref().filter(|g| g.stale) {
                        let note = format!("Saved · {}", super::comps::data_age(guide.fetched_at));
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

    fn comp_item_block(&mut self, column: &super::super::bamboo::GuideColumn, y: i32, top: i32) -> Result<(), String> {
        let bottom = self.height - 8;
        if y + BLOCK_HEADER_H >= top && y < bottom {
            let portrait = [CONTENT_X, y + 2, 26, 30];
            let hot = self.hit([CONTENT_X, y, 32, BLOCK_HEADER_H], Action::Detail(column.api_name.clone()));
            self.portrait(portrait, &column.api_name, hot)?;
            self.text([46, y, 250, 18], name(self.panel, &column.api_name), 14, true, INK, false)?;
            self.text([46, y + 17, 250, 14], &column.role, 12, false, MUTED, false)?;
        }
        let mut ry = y + BLOCK_HEADER_H;
        for key in 0..ROW_LABELS.len() {
            let ids = row_items(column.items.as_ref(), key);
            if ids.is_empty() {
                continue;
            }
            let height = item_row_height(ids.len());
            if ry + height >= top && ry < bottom {
                self.text([CONTENT_X, ry, 86, ROW_H], ROW_LABELS[key], 12, false, MUTED, false)?;
                for (index, id) in ids.iter().enumerate() {
                    let line = index / ITEMS_PER_LINE;
                    let col = index % ITEMS_PER_LINE;
                    let line_y = ry + line as i32 * ROW_H;
                    if line_y + ROW_H < top || line_y >= bottom {
                        continue;
                    }
                    let x = ITEM_ICON_X + col as i32 * (ITEM_ICON + ITEM_GAP);
                    let b = [x, line_y, ITEM_ICON, ITEM_ICON];
                    self.hit(b, Action::Detail(id.clone()));
                    self.icon(b, id)?;
                }
            }
            ry += height;
        }
        Ok(())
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
        p.offsets[Tab::Comps as usize] = 3;
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(426, 300).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
        let mut canvas = test_canvas(&p, &surface, 300);
        canvas.items_tips(&view, 126).unwrap();
        assert!(canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Aart".into())));
        assert!(canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Aemb".into())));
        assert!(canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Bbest".into())));
        assert!(!canvas.hits.iter().any(|(_, a)| *a == Action::Detail("Abest".into())));
    }

    #[test]
    fn long_item_rows_wrap_onto_a_second_line_and_keep_repeats() {
        let mut best: Vec<String> = vec!["item0".into(), "item0".into()];
        best.extend((1..11).map(|i| format!("item{i}")));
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
        let last = canvas.hits.iter().find(|(_, a)| *a == Action::Detail("item10".into())).unwrap().0;
        assert_eq!(last[1], first[1] + ROW_H);
        assert_eq!(last[0], first[0] + 1 * (ITEM_ICON + ITEM_GAP));
    }

    #[test]
    fn tabs_are_sized_from_measured_text_at_80_percent() {
        let mut p = ready_panel(json!({}));
        p.settings.scale = 80;
        let _running = Renderer::create(false).unwrap();
        let mut surface = Surface::new(426, 300).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
        let mut canvas = Canvas {
            surface: Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 0.82,
            offset: 0,
            gutter: 0,
            height: 300,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        canvas.comp_tabs(CompTab::Items).unwrap();
        let items = canvas.hits.iter().find(|(_, a)| *a == Action::CompTabTo(CompTab::Items)).unwrap().0;
        let guide = canvas.hits.iter().find(|(_, a)| *a == Action::CompTabTo(CompTab::Guide)).unwrap().0;
        let measured = canvas.measure_text("Items and tips", 13, true).unwrap();
        assert_eq!(items[2], measured + TAB_PAD * 2);
        assert_eq!(items[0], guide[0] + guide[2] + TAB_GAP);
    }
}
