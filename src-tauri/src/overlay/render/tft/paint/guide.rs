use super::super::bamboo::{row_items, ItemsTipsView, GuideStatus, ROW_LABELS};
use super::super::plan::{Action, CompTab};
use super::cards::distinct;
use super::*;

const CONTENT_X: i32 = 13;
const CONTENT_W: i32 = 400;
const BLOCK_HEADER_H: i32 = 34;
const ROW_H: i32 = 26;
const ITEM_ICON: i32 = 24;
const ITEM_ICON_X: i32 = 102;
const ITEM_GAP: i32 = 5;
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
const BAMBOO_AUTHOR: &str = "@ImpetuousPanda";
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

fn format_tip_date(value: &str) -> String {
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

#[test]
fn tip_dates_use_utc_calendar_days_without_the_time() {
    assert_eq!(format_tip_date("2026-12-07T14:13:53Z"), "Dec 7, 2026");
    assert_eq!(format_tip_date("bad"), "bad");
}

impl Canvas<'_> {
    pub(super) fn comp_tabs(&mut self, active: CompTab) -> Result<(), String> {
        self.segment(
            [CONTENT_X, 88, 56, 30],
            "Guide",
            Action::CompTabTo(CompTab::Guide),
            active == CompTab::Guide,
        )?;
        self.segment(
            [75, 88, 90, 30],
            "Items and tips",
            Action::CompTabTo(CompTab::Items),
            active == CompTab::Items,
        )
    }

    pub(super) fn bamboo_credit(&self, x: i32, y: i32) -> Result<(), String> {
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
                if !row_items(column.items.as_ref(), key).is_empty() {
                    height += ROW_H;
                }
            }
            height += BLOCK_GAP;
        }
        let show_vault = !view.tips.is_empty() || view.own;
        if show_vault {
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
                    if !row_items(column.items.as_ref(), key).is_empty() {
                        y += ROW_H;
                    }
                }
                y += BLOCK_GAP;
            }
            let show_vault = !view.tips.is_empty() || view.own;
            if show_vault && y < bottom {
                canvas.fill([CONTENT_X, y, CONTENT_W, 1], LINE)?;
                canvas.text([CONTENT_X, y, CONTENT_W, VAULT_HEAD_H], "Tech Vault", 15, true, INK, false)?;
                y += VAULT_HEAD_H;
                if view.tips.is_empty() {
                    match view.status {
                        GuideStatus::Failed if view.own => {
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
                        GuideStatus::Loading | GuideStatus::Idle if view.own => {
                            canvas.text(
                                [CONTENT_X, y, 350, STATUS_H],
                                "Loading Tech Vault tips.",
                                13,
                                false,
                                MUTED,
                                false,
                            )?;
                        }
                        _ if view.own => {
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
        if y + BLOCK_HEADER_H + ROW_H < top {
            return Ok(());
        }
        if y < bottom {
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
            if ry + ROW_H >= top && ry < bottom {
                self.text([CONTENT_X, ry, 86, ROW_H], ROW_LABELS[key], 12, false, MUTED, false)?;
                for (index, id) in distinct(ids).into_iter().take(8).enumerate() {
                    let x = ITEM_ICON_X + index as i32 * (ITEM_ICON + ITEM_GAP);
                    let b = [x, ry, ITEM_ICON, ITEM_ICON];
                    self.hit(b, Action::Detail(id.clone()));
                    self.icon(b, &id)?;
                }
            }
            ry += ROW_H;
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
