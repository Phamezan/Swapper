use super::super::item_users::{self, Column, HoverView, UserRow, UserSort};
use super::*;

const STATUS_LIGHT: u32 = 0xfff2dfb6;
const AVG_HEADER_RIGHT: i32 = 329;
const AVG_VALUE_RIGHT: i32 = 324;
const GAMES_HEADER_RIGHT: i32 = 408;
const GAMES_VALUE_RIGHT: i32 = 406;

pub(super) struct ItemHeaderLayout {
    stats: Vec<(&'static str, String, i32, i32, i32)>,
    pub stat_rows: i32,
    pub lines: Vec<String>,
}

impl ItemHeaderLayout {
    pub fn meta_height(&self) -> i32 {
        self.stat_rows * 28
    }

    pub fn content_height(&self) -> i32 {
        51 + self.meta_height() + self.lines.len() as i32 * 20
    }
}

impl Canvas<'_> {
    pub(super) fn item_header(&mut self) -> Result<(), String> {
        let p = self.panel;
        if p.item_page_open() {
            self.action([10, 49, 32, 32], Glyph::Back, ItemPage)?;
            self.label([48, 44, 330 - 48, 42], "Item tiers", 16, INK, false)
        } else {
            self.segment([10, 44, 60, 42], "Recipes", Recipes(true), !p.item_list)?;
            self.segment([74, 44, 68, 42], "Item tiers", Recipes(false), p.item_list)
        }
    }

    pub(super) fn items(&mut self) -> Result<(), String> {
        if self.panel.item_page_open() {
            self.item_page()
        } else if !self.panel.item_list {
            self.recipes()
        } else {
            self.rankings()
        }
    }

    pub(super) fn item_header_layout(
        &self,
        id: &str,
        inner_w: i32,
    ) -> Result<ItemHeaderLayout, String> {
        let Some(asset) = self.panel.catalog.as_ref().and_then(|c| c.assets.items.get(id)) else {
            return Ok(ItemHeaderLayout {
                stats: vec![],
                stat_rows: 0,
                lines: vec![],
            });
        };
        let stats = super::cards::stat_chips(&asset.stats);
        let mut layout = Vec::with_capacity(stats.len());
        let mut stat_rows = 0;
        if !stats.is_empty() {
            let (mut sx, mut sy) = (0, 0);
            stat_rows = 1;
            for (icon_id, value) in &stats {
                let tw = (self
                    .font()?
                    .measure(value, self.px(13), true)
                    .map_err(|e| e.to_string())?
                    / self.scale)
                    .ceil() as i32;
                let w = (25 + tw + 9).max(56).min(inner_w);
                if sx > 0 && sx + w > inner_w {
                    sx = 0;
                    sy += 28;
                    stat_rows += 1;
                }
                layout.push((*icon_id, value.clone(), sx, sy, w));
                sx += w + 6;
            }
        }
        let lines = match &asset.description {
            Some(desc) => {
                let mut in_tag = false;
                let plain: String = desc
                    .chars()
                    .filter(|&ch| match ch {
                        '<' => {
                            in_tag = true;
                            false
                        }
                        '>' => {
                            in_tag = false;
                            false
                        }
                        _ => !in_tag,
                    })
                    .collect();
                self.wrap(&plain, inner_w - 12, 14)?
            }
            None => vec![],
        };
        Ok(ItemHeaderLayout {
            stats: layout,
            stat_rows,
            lines,
        })
    }

    pub(super) fn draw_item_header(
        &self,
        x: i32,
        y: i32,
        id: &str,
        inner_w: i32,
        layout: &ItemHeaderLayout,
        lines: &[String],
    ) -> Result<(), String> {
        let name = self.panel.catalog.as_ref().and_then(|c| c.assets.items.get(id))
            .map_or(id, |a| a.name.as_str());
        self.icon([x + 12, y + 10, 34, 34], id)?;
        self.label([x + 54, y + 9, inner_w - 40, 36], name, 16, INK, false)?;
        let top = y + 51;
        for (icon_id, value, sx, sy, w) in &layout.stats {
            let b = [x + 12 + sx, top + sy, *w, 24];
            self.slab(b, 4, WELL, Some(LINE))?;
            self.icon([b[0] + 7, b[1] + 5, 14, 14], icon_id)?;
            self.text([b[0] + 25, b[1], b[2] - 31, b[3]], value, 13, true, INK, false)?;
        }
        let mut line_y = top + layout.meta_height();
        for line in lines {
            self.rich_line(x + 12, line_y, 20, line)?;
            line_y += 20;
        }
        Ok(())
    }

    pub(super) fn draw_item_users(
        &self,
        x: i32,
        top: i32,
        view: HoverView<'_>,
    ) -> Result<(), String> {
        self.fill([x + 12, top + 10, 296, 1], LINE)?;
        self.text([x + 12, top + 17, 296, 20], "Top users", 13, true, INK, false)?;
        match view {
            HoverView::Loading => {
                self.text([x + 12, top + 47, 296, 20], "Loading users…", 13, false, STATUS_LIGHT, false)
            }
            HoverView::Loaded(rows) => {
                for (i, row) in rows.iter().take(item_users::CARD_USERS).enumerate() {
                    let b = [x + 12 + i as i32 * 39, top + 43, 32, 32];
                    self.cost_slot(b, &row.id)?;
                }
                Ok(())
            }
        }
    }

    fn right_text(
        &self,
        right: i32,
        y: i32,
        h: i32,
        text: &str,
        size: i32,
        strong: bool,
        color: u32,
    ) -> Result<(), String> {
        let tw = (self
            .font()?
            .width(text, self.px(size))
            .map_err(|e| e.to_string())?
            / self.scale)
            .ceil() as i32;
        self.text([right - tw - 2, y, tw + 4, h], text, size, strong, color, false)
    }

    fn item_sort_header(&mut self, y: i32, h: i32) -> Result<(), String> {
        let sort = self
            .panel
            .item_users
            .page
            .as_ref()
            .map_or(UserSort::default(), |p| p.sort);
        for (x0, w, right, title, col) in [
            (247, 80, AVG_HEADER_RIGHT, "Avg. place", Column::Avg),
            (337, 76, GAMES_HEADER_RIGHT, "Games", Column::Games),
        ] {
            let b = [x0, y, w, h];
            if self.hit(b, SortUsers(col)) {
                self.slab([x0 + 1, y + 3, w - 2, 22], 3, HOVER, None)?;
            }
            let active = sort.column == col;
            let color = if active { STATUS_LIGHT } else { INK };
            let tw = (self
                .font()?
                .width(title, self.px(12))
                .map_err(|e| e.to_string())?
                / self.scale)
                .ceil() as i32;
            if active {
                let caret = 9;
                let gap = 2;
                let left = right - tw - gap - caret;
                self.text([left, y, tw + 2, h], title, 12, true, color, false)?;
                self.glyph(
                    [left + tw + gap, y + (h - caret) / 2, caret, caret],
                    if sort.ascending { Glyph::Up } else { Glyph::Down },
                    color,
                )?;
            } else {
                self.text([right - tw - 2, y, tw + 4, h], title, 12, true, color, false)?;
            }
        }
        self.text([17, y, 190, h], "Champion", 12, true, INK, false)
    }

    fn item_user_row(&mut self, y: i32, row: &UserRow) -> Result<(), String> {
        let p = self.panel;
        let thin = row.thin;
        let _ = self.hit([13, y, 400, 32], HoverUser(row.id.clone()));
        let portrait = [17, y + 3, 26, 26];
        let cost = self.cost(&row.id);
        self.slab(portrait, 3, if thin { stats::dim_color(cost) } else { cost }, None)?;
        self.icon(inset(portrait, 2), &row.id)?;
        if thin {
            self.slab(portrait, 3, 0x660b0b0d, None)?;
        }
        let name_color = if thin { stats::dim_color(INK) } else { INK };
        self.text([51, y, 190, 32], name(p, &row.id), 13, true, name_color, false)?;
        let avg = format!("{:.2}", row.avg);
        let avg_color = stats::place_color(row.avg);
        let avg_color = if thin { stats::dim_color(avg_color) } else { avg_color };
        self.right_text(AVG_VALUE_RIGHT, y, 32, &avg, 14, true, avg_color)?;
        let games = super::explorer::count(row.games);
        let games_color = if thin { stats::dim_color(INK) } else { INK };
        self.right_text(GAMES_VALUE_RIGHT, y, 32, &games, 13, false, games_color)?;
        self.fill([13, y + 32, 400, 1], LINE)
    }

    pub(super) fn item_page(&mut self) -> Result<(), String> {
        let p = self.panel;
        let Some(page) = &p.item_users.page else {
            return Ok(());
        };
        let layout = self.item_header_layout(&page.item, 400)?;
        let x = 1;
        let y = 88;
        self.draw_item_header(x, y, &page.item, 400, &layout, &layout.lines)?;
        let top = y + layout.content_height();
        self.text([13, top + 10, 400, 20], "Users", 13, true, INK, false)?;
        if page.stale {
            self.badge([312, top + 7, 101, 19], "Cached", None, GOLD)?;
        }
        let table_top = top + 36;
        self.fill([13, table_top, 400, 1], LINE)?;
        let header_h = 32;
        self.item_sort_header(table_top, header_h)?;
        self.fill([13, table_top + header_h, 400, 1], LINE)?;
        let rows_top = table_top + header_h;
        if page.loading {
            return self.text([13, rows_top + 10, 400, 20], "Loading users…", 13, false, STATUS_LIGHT, false);
        }
        if page.failed {
            self.text(
                [13, rows_top + 14, 360, 32],
                "Couldn't load item users.",
                13,
                false,
                STATUS_LIGHT,
                false,
            )?;
            let b = [385, rows_top + 17, 28, 30];
            let hot = self.hit(b, ItemUsersRetry);
            self.pane(b, 4, if hot { HOVER } else { WELL }, Some(if hot { SAGE } else { LINE }))?;
            return self.glyph(inset(b, 7), Glyph::Retry, STATUS_LIGHT);
        }
        if page.rows.is_empty() {
            return self.text([13, rows_top + 10, 400, 20], "No users for this item.", 13, false, INK, false);
        }
        let list = item_users::sorted_users(&page.rows, page.sort);
        let visible = ((self.height - rows_top - 5) / 32).max(1) as usize;
        let start = self.scroll_start(rows_top, list.len(), visible);
        for (j, row) in list.into_iter().skip(start).take(visible).enumerate() {
            self.item_user_row(rows_top + j as i32 * 32, row)?;
        }
        Ok(())
    }
}
